import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { canonical, digest, ProcessingBudget, ProcessingLimitError } from "./model.js"
import { OID, locator, integer, sourceNumber, repoKey, commitPin, ciPin, documentPin, withinDocumentRoot, isDocumentPin, parseGitHubPin, validateGitHubPin, type GitHubRepo, type CommitKey, type GitHubCommitPin, type GitHubCIPin, type GitHubDocumentPin, type GitHubResolvedPin } from "./semantic-github-pin.js"
export type { GitHubCommitPin, GitHubCIPin, GitHubResolvedPin } from "./semantic-github-pin.js"
import { semanticNativeReadRequest, isRecoverableSemanticReadRefusal } from "./semantic-native-request.js"
import { SemanticReadInvalidated, SemanticReaderUnavailable } from "./semantic-reader.js"
import type { LedgerReadAuthority } from "./semantic-domain.js"
import type { SemanticReadBudget, FutureReadWork } from "./semantic-read-budget.js"
import type { EvaluationSourceRef } from "./evaluation-store.js"
import type { RetrospectiveSourceRequest, RetrospectiveSourceResolution } from "./retrospective-populations.js"

/** Narrow reads through the operator's existing GitHub CLI integration. No
 * account setup, credential persistence, shell, arbitrary URL or archive reader. */
export const EXTERNAL_ORIGINAL_LIMITS = Object.freeze({ apiBytes: 1048576, originalBytes: 524288,
  responseBytes: 1048576, calls: 8, timeoutMs: 20000 })
/** Fixed forward window of one unpinned CI query: the run list plus this many
 * attempts, each with its membership (1 + 2 * pairs bounded decisions). Depth
 * is a property of the request, not of what other units left over. A pinned
 * replay follows its own published steps and is not limited by this. */
export const FORWARD_ATTEMPT_PAIRS = 2
const VIEW = "github-original/v1"
const githubResource = (repository:string,path:string,recipient:string) =>
  `loom:evidence:external:github:${repository}:GET:${encodeURIComponent(path)}:recipient:${encodeURIComponent(recipient)}`
type GapStatus = "missing" | "changed" | "unsupported" | "unresolved"
export class SourceGap extends Error {
  constructor(readonly status: GapStatus, readonly code: string, readonly detail: string) { super(code) }
}
const gap = (status: GapStatus, code: string, detail: string): never => { throw new SourceGap(status, code, detail) }
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return gap("unresolved", "invalid-owner-response", "The source owner did not return a supported complete representation.")
  return value as Record<string, unknown>
}
const text = (value: unknown): string => {
  if (typeof value !== "string") return gap("unresolved", "invalid-owner-response", "The source owner omitted a required original field.")
  return value
}
const oid = (value: unknown): string => {
  const result = text(value)
  if (!OID.test(result)) return gap("unresolved", "unresolved-git-object", "The source owner did not establish a complete Git object identity.")
  return result
}
export function externalOriginalDescriptor(source: EvaluationSourceRef): { source_store_id: string; permitted_view: string; source: EvaluationSourceRef } | undefined {
  const selected = locator(source)
  if (!selected) return
  const base = `https://github.com/${selected.repository}/`
  const id = base + (selected.kind === "commit" ? `commit/${selected.commit}`
    : selected.kind === "blob" ? `blob/${selected.commit}/${selected.path}`
    : selected.kind === "attempt" ? `actions/runs/${selected.run}/attempts/${selected.attempt}`
    : selected.kind === "job" ? `actions/runs/${selected.run}/job/${selected.job}`
    : `actions/runs/${selected.run}/artifacts/${selected.artifact}`)
  const declared = selected.kind === "job" && selected.attempt !== undefined
    ? `run:${selected.run}:attempt:${selected.attempt}:job:${selected.job}` : undefined
  if (declared !== undefined && source.revision !== undefined && source.revision !== declared) return
  return { source_store_id: "github-" + digest({ host: "github.com", repository: selected.repository }), permitted_view: VIEW,
    source: { ...source, id, ...(declared !== undefined ? { revision: declared } : {}) } }
}

export type ExternalOriginalTransport = (endpoint: string, options: {
  directory: string; signal: AbortSignal; maxBytes: number;
}) => Promise<{ status: number; body: Uint8Array }>
export type ExternalOriginalOptions = { signal: AbortSignal; directory: string;
  authorize: (resources: string[], phase: "acquire" | "revalidate") => Promise<void>;
  /** Expected numeric identity from a retained exact semantic reference. */
  expectedRepositoryID?: number;
  /** Retained documentary identity must be reconciled before blob acquisition. */
  expectedBlobID?: string;
  semanticExact?: boolean;
  assertSemanticHead?:(repo:GitHubRepo,run:number,attempt:number,head:string)=>void;
  assertSemanticConclusion?:(repo:GitHubRepo,run:number,attempt:number,reported:string,job?:number)=>void;
  visitSemanticMember?:()=>void;
  /** Controlled owner/transport qualification seam; production uses existing gh. */
  transport?: ExternalOriginalTransport }

type CLIOptions = { directory: string; signal: AbortSignal; maxBytes: number; timeoutMs?: number;
  executable: string; environment?: NodeJS.ProcessEnv }
const runGH = (args: string[], options: CLIOptions): Promise<{ status: number; body: Uint8Array }> => new Promise((resolve, reject) => {
  options.signal.throwIfAborted()
  // Credentials remain with gh. Prevent diagnostics, paging, prompts and TTY
  // formatting from becoming another output/secret channel. All stdout is piped;
  // raw terminal escapes never reach an actual terminal through this transport.
  const env: NodeJS.ProcessEnv = { ...(options.environment ?? process.env), GH_PROMPT_DISABLED: "1", GH_PAGER: "", PAGER: "", NO_COLOR: "1" }
  delete env.GH_DEBUG
  delete env.DEBUG
  delete env.GH_FORCE_TTY
  delete env.CLICOLOR_FORCE
  execFile(options.executable, args, { cwd: options.directory, encoding: "buffer", maxBuffer: options.maxBytes,
    timeout: options.timeoutMs ?? EXTERNAL_ORIGINAL_LIMITS.timeoutMs, signal: options.signal, env }, (error, stdout, stderr) => {
    if (options.signal.aborted) { reject(options.signal.reason); return }
    if (error) {
      if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
        reject(new SourceGap("unresolved", "processing-limit", "The complete original exceeds the bounded read; no excerpt was substituted.")); return
      }
      // Never return CLI diagnostics, paths, HTTP URLs or credential material.
      const status = /\bHTTP (401|403|404|410|429|5[0-9]{2})\b/.exec(stderr.toString("utf8"))?.[1]
      if (status) { resolve({ status: Number(status), body: new Uint8Array() }); return }
      reject(new SourceGap(error.code === "ENOENT" ? "unsupported" : "unresolved", "github-cli-unavailable",
        "The existing authenticated GitHub CLI could not complete this bounded read. No account or credentials were created.")); return
    }
    resolve({ status: 200, body: stdout })
  })
})

const apiArguments = (endpoint: string, explicitRaw: boolean) => ["api", "--hostname", "github.com", "--method", "GET",
  ...(explicitRaw ? ["--allow-escape-sequences"] : []), "--header", "X-GitHub-Api-Version: 2022-11-28", endpoint]

/** Flagless CLIs must demonstrate byte-preserving nonterminal output. The
 * only URLs admitted here are generated loopback probe URLs, with synthetic
 * bodies and a disposable credential-free configuration. No owner endpoint or
 * operator credentials enter this test. It is a capability test for a trusted
 * installed executable, not a sandbox for an adversarial executable. */
async function qualifyFlaglessCLI(options: CLIOptions): Promise<void> {
  let directory: string | undefined, stop: (() => void | Promise<void>) | undefined
  try {
    options.signal.throwIfAborted()
    directory = await mkdtemp(join(tmpdir(), "loom-gh-byte-probe-"))
    const textBytes = Buffer.from("\ufeffloom byte probe\r\n\x1b[31mred\x1b[0m\x1b]0;probe\x07\t\n")
    const binaryBytes = Uint8Array.from({ length: 256 }, (_, i) => i)
    const server = Bun.serve({
      hostname: "127.0.0.1", port: 0,
      fetch(request) {
        // A capability probe has no authorization to receive real credentials.
        if (request.method !== "GET" || request.headers.has("authorization")) return new Response(null, { status: 400 })
        const path = new URL(request.url).pathname
        if (path === "/text") return new Response(textBytes, { headers: { "content-type": "text/plain" } })
        if (path === "/redirect") return new Response(null, { status: 302, headers: { location: "/binary" } })
        if (path === "/binary") return new Response(binaryBytes, { headers: { "content-type": "application/octet-stream" } })
        return new Response(null, { status: 404 })
      }
    })
    stop = () => server.stop(true)
    // Construct a minimal environment, never copy the operator's token, proxy,
    // config, keyring or other credential-bearing environment into the probe.
    const environment: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: directory, USERPROFILE: directory,
      XDG_CONFIG_HOME: directory, XDG_CACHE_HOME: directory, XDG_DATA_HOME: directory, XDG_STATE_HOME: directory,
      GH_CONFIG_DIR: directory, GH_TOKEN: "loom-local-probe-not-a-credential",
      GH_NO_UPDATE_NOTIFIER: "1", GH_NO_EXTENSION_UPDATE_NOTIFIER: "1" }
    for (const [path, expected] of [["text", textBytes], ["redirect", binaryBytes]] as const) {
      const response = await runGH(apiArguments(new URL(path, server.url).href, false), {
        ...options, directory, environment, maxBytes: 4096, timeoutMs: 5000
      })
      if (response.status !== 200 || !Buffer.from(response.body).equals(Buffer.from(expected)))
        throw new Error("byte mismatch")
    }
  } catch {
    options.signal.throwIfAborted()
    return gap("unsupported", "github-cli-byte-output-unqualified",
      "The flagless GitHub CLI could not prove exact nonterminal text and redirected binary output using the isolated local probe. No GitHub owner read was attempted. Ensure loopback is available or put a GitHub CLI with --allow-escape-sequences on PATH; check gh --version and gh api --help.")
  } finally {
    let cleanupFailed = false
    try { await stop?.() } catch { cleanupFailed = true }
    try { if (directory !== undefined) await rm(directory, { recursive: true, force: true }) } catch { cleanupFailed = true }
    options.signal.throwIfAborted()
    if (cleanupFailed) return gap("unsupported", "github-cli-byte-output-unqualified",
      "GitHub CLI local qualification could not release its temporary resources. No GitHub owner read was attempted.")
  }
}

/** Qualify byte output once per source read, before any remote owner read.
 * Prefer the CLI's explicit raw-output capability; otherwise require a
 * successful local nonterminal byte probe, not a version claim. Use the same
 * resolved executable for help, qualification and owner reads. */
function githubCLITransport(): ExternalOriginalTransport {
  let qualified: Promise<{ executable: string; explicitRaw: boolean }> | undefined
  return async (endpoint, options) => {
    qualified ??= (async () => {
      const executable = Bun.which("gh", { PATH: process.env.PATH, cwd: options.directory })
      if (!executable) return gap("unsupported", "github-cli-unavailable",
        "The existing authenticated GitHub CLI could not be found on PATH. No account or credentials were created.")
      const help = await runGH(["api", "--help"], { ...options, executable, maxBytes: 32768, timeoutMs: 5000 })
      if (help.status !== 200) return gap("unsupported", "github-cli-byte-output-unqualified", "GitHub CLI byte-output support could not be established. Check gh api --help.")
      // Recent help renders booleans as --flag[=true|false], not just
      // --flag followed by whitespace. Match the option, not its prose.
      const explicitRaw = /^[ \t]*--allow-escape-sequences(?:[ \t=]|\[=|$)/m.test(decode(help.body))
      if (!explicitRaw) await qualifyFlaglessCLI({ ...options, executable })
      return { executable, explicitRaw }
    })()
    const { executable, explicitRaw } = await qualified
    return runGH(apiArguments(endpoint, explicitRaw), { ...options, executable })
  }
}

function same(actual: unknown, expected: unknown) {
  if (actual !== expected) gap("changed", "source-identity-mismatch", "The source owner returned another source identity; no replacement was released.")
}
const bytesHash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")
const decode = (bytes: Uint8Array) => {
  try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) }
  catch { return gap("unsupported", "unsupported-original-encoding", "This permitted text view requires a complete valid UTF-8 original.") }
}
const base64 = (value: unknown): Uint8Array => {
  const encoded = text(value).replace(/\n/g, "")
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded))
    return gap("unresolved", "invalid-original-encoding", "The source owner returned an invalid original encoding.")
  const bytes = Buffer.from(encoded, "base64")
  if (bytes.toString("base64") !== encoded) return gap("unresolved", "invalid-original-encoding", "The source owner returned a noncanonical original encoding.")
  return bytes
}
const selected = (value: Record<string, unknown>, names: string[]) => Object.fromEntries(names.filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]]))

/** Returned hashes qualify this permitted view only. They do not attest a native
 * invocation, actual checkout, test event, protected transfer or retained copy. */
export async function resolveExternalOriginal(request: RetrospectiveSourceRequest, options: ExternalOriginalOptions): Promise<RetrospectiveSourceResolution> {
  if(options.expectedRepositoryID!==undefined&&!integer(options.expectedRepositoryID))throw new Error("Invalid expected repository identity")
  const target = locator(request.source), descriptor = externalOriginalDescriptor(request.source)
  if (!target || !descriptor) return { ...request, status: "unsupported", gap: { code: "unsupported-external-reference",
    detail: "Supported originals require a complete GitHub commit/blob, explicit CI attempt/job, or exact artifact locator." } }
  if (request.source_store_id !== descriptor.source_store_id || request.permitted_view !== descriptor.permitted_view)
    throw new Error("External source owner or permitted view mismatch")
  options.signal.throwIfAborted()
  const resources = new Set<string>(), transport = options.transport ?? githubCLITransport()
  const prefix = `/repos/${target.repository}`
  let calls = 0
  const read = async (path: string, maxBytes: number = EXTERNAL_ORIGINAL_LIMITS.apiBytes) => {
    if (++calls > EXTERNAL_ORIGINAL_LIMITS.calls) return gap("unresolved", "processing-limit", "The complete original exceeds the bounded owner-read budget.")
    const resource = githubResource(target.repository,path,request.recipient_session_id)
    resources.add(resource)
    await options.authorize([resource], "acquire")
    options.signal.throwIfAborted()
    const response = await transport(path, { directory: options.directory, signal: options.signal, maxBytes })
    options.signal.throwIfAborted()
    // Test transports must satisfy the same size boundary as the subprocess.
    if (response.body.byteLength > maxBytes) return gap("unresolved", "processing-limit", "The complete original exceeds the bounded read; no excerpt was substituted.")
    if (response.status === 401 || response.status === 403) {
      if(options.semanticExact)return gap("unresolved","source-owner-unavailable","Exact source access unavailable.")
      throw new Error("External source access denied")
    }
    if (response.status === 404 || response.status === 410) return gap("missing", "source-missing", "The exact original is not available from its owner.")
    if (response.status !== 200) return gap("unresolved", "source-owner-unavailable", "The source owner did not complete this exact original read.")
    return response.body
  }
  const json = async (path: string) => {
    const bytes = await read(path)
    try { return object(JSON.parse(decode(bytes))) }
    catch (error) { if (error instanceof SourceGap) throw error; return gap("unresolved", "invalid-owner-response", "The source owner returned an unsupported JSON representation.") }
  }
  let repoIdentity:GitHubRepo|undefined
  const repository = async () => {
    const value = await json(prefix)
    same(text(value.full_name).toLowerCase(), target.repository)
    if (!integer(value.id)) return gap("unresolved", "repository-identity-unavailable", "The source owner did not establish the repository's numeric identity.")
    if(options.expectedRepositoryID!==undefined)same(value.id,options.expectedRepositoryID)
    repoIdentity=repoKey(requiredNumber(value.id))
    return { host: "github.com", repository: target.repository, repository_id: value.id }
  }
  const commit = async (id: string) => {
    const value = await json(`${prefix}/git/commits/${id}`)
    same(value.sha, id)
    oid(object(value.tree).sha)
    if (!Array.isArray(value.parents) || value.parents.length > 100) return gap("unresolved", "invalid-owner-response", "The Git commit parent coverage is incomplete or unsupported.")
    return { object_type: "commit", commit_sha: id, tree_sha: object(value.tree).sha,
      message: text(value.message), author: object(value.author), committer: object(value.committer),
      parents: value.parents.map(parent => ({ commit_sha: oid(object(parent).sha) })),
      representation: "source-owner Git commit field projection; not raw serialized Git object bytes",
      transport_qualification: "GitHub CLI JSON presentation may neutralize terminal control characters" }
  }
  const attempt = async (run: number, number: number) => {
    const value = await json(`${prefix}/actions/runs/${run}/attempts/${number}`)
    same(value.id, run); same(value.run_attempt, number)
    if (value.repository !== undefined) same(text(object(value.repository).full_name).toLowerCase(), target.repository)
    oid(value.head_sha)
    if(options.semanticExact){
      if(!repoIdentity)return gap("unresolved","repository-identity-unavailable","Repository identity unavailable.")
      const head=validateRunIdentity(value,repoIdentity)
      options.assertSemanticHead?.(repoIdentity,run,number,head)
    }
    if (value.status !== "completed") return gap("unresolved", "incomplete-source", "The selected CI attempt is not complete; its later result is not substituted.")
    if(options.semanticExact&&repoIdentity)options.assertSemanticConclusion?.(repoIdentity,run,number,conclusion(value.conclusion))
    return { run_id: run, run_attempt: number, workflow_head_sha: value.head_sha,
      ...selected(value, ["workflow_id", "event", "status", "conclusion", "name", "path", "created_at", "run_started_at"]),
      tested_revision: "unknown; a workflow head is not proof of any job's actual checkout",
      test_event_coverage: "unknown; a suite-level conclusion is not a named test event" }
  }
  try {
    const owner = await repository()
    let original: Record<string, unknown>, revision: string
    if (target.kind === "commit") {
      original = await commit(target.commit); revision = `commit:${target.commit}`
    } else if (target.kind === "blob") {
      const resolvedCommit = await commit(target.commit)
      // Contents endpoints may dereference symlinks. Follow the commit's exact
      // Git trees instead, and admit only the requested regular blob entry.
      let treeID = oid(resolvedCommit.tree_sha), entry: Record<string, unknown> = {}
      const segments = target.path.split("/")
      for (let index = 0; index < segments.length; index++) {
        const tree = await json(`${prefix}/git/trees/${treeID}`)
        same(tree.sha, treeID)
        if (tree.truncated !== false || !Array.isArray(tree.tree))
          return gap("unresolved", "incomplete-git-tree", "The owner did not return a complete bounded directory tree.")
        const matches = tree.tree.map(item=>{
          options.visitSemanticMember?.()
          return object(item)
        }).filter(item => item.path === segments[index])
        if (!matches.length) return gap("missing", "git-path-missing", "The exact path is absent from the selected commit's tree.")
        if (matches.length !== 1) return gap("unresolved", "invalid-owner-response", "The owner returned an ambiguous tree entry.")
        entry = matches[0]!
        if (index + 1 < segments.length) {
          if (entry.type !== "tree" || entry.mode !== "040000")
            return gap("unsupported", "unsupported-git-entry", "The exact path crosses a non-directory Git entry.")
          treeID = oid(entry.sha)
        }
      }
      if (entry.type !== "blob" || !["100644", "100755"].includes(String(entry.mode)))
        return gap("unsupported", "unsupported-git-entry", "This view resolves a regular Git file, not a symlink or submodule target.")
      const blobID = oid(entry.sha)
      if(options.expectedBlobID!==undefined)same(blobID,options.expectedBlobID)
      const blob = await json(`${prefix}/git/blobs/${blobID}`)
      same(blob.sha, blobID); same(blob.encoding, "base64")
      const bytes = base64(blob.content)
      if (bytes.byteLength > EXTERNAL_ORIGINAL_LIMITS.originalBytes) return gap("unresolved", "processing-limit", "The exact file exceeds the bounded original size.")
      same(blob.size, bytes.byteLength)
      if (entry.size !== undefined) same(entry.size, bytes.byteLength)
      const actual = createHash(blobID.length === 40 ? "sha1" : "sha256").update(`blob ${bytes.byteLength}\0`).update(bytes).digest("hex")
      same(actual, blobID)
      original = { object_type: "blob", commit_sha: target.commit, tree_sha: resolvedCommit.tree_sha, path: target.path,
        blob_sha: blobID, content_sha256: bytesHash(bytes), byte_length: bytes.byteLength, representation: "complete original Git blob bytes",
        ...(isUTF8(bytes) ? { encoding: "utf8", content: decode(bytes) } : { encoding: "base64", content: Buffer.from(bytes).toString("base64") }),
        coverage: "complete selected file; no claim of complete commit diff" }
      revision = `commit:${target.commit}:blob:${blobID}`
    } else if (target.kind === "attempt") {
      original = await attempt(target.run, target.attempt); if(options.semanticExact)await commit(oid(original.workflow_head_sha)); revision = `run:${target.run}:attempt:${target.attempt}`
    } else if (target.kind === "job") {
      const job = await json(`${prefix}/actions/jobs/${target.job}`)
      same(job.id, target.job); same(job.run_id, target.run)
      // New preview canonicalizes locator aliases. The explicit attempt remains
      // an asserted revision; a frozen canonical reference retains it too.
      // Only a complete matching tuple can restore the exact-attempt fallback.
      const declared = /^run:([0-9]+):attempt:([0-9]+):job:([0-9]+)$/.exec(request.source.revision ?? "")
      const asserted = target.attempt ?? (declared && sourceNumber(declared[1]!) === target.run
        && sourceNumber(declared[3]!) === target.job ? sourceNumber(declared[2]!) : undefined)
      // Normal GitHub job links omit the attempt. Resolve it from this exact
      // job's owner metadata, never from a run's current/latest attempt.
      const number = asserted ?? integer(job.run_attempt)
      if (number === undefined) return gap("unresolved", "job-attempt-unavailable", "The owner did not establish this exact job's attempt; latest-run data was not substituted.")
      revision = `run:${target.run}:attempt:${number}:job:${target.job}`
      if (request.source.revision !== undefined && request.source.revision !== revision)
        return gap("changed", "source-version-changed", "The exact job's attempt differs from its frozen identity; no later attempt or log was retrieved.")
      if (job.run_attempt !== undefined) same(job.run_attempt, number)
      const run = await attempt(target.run, number)
      // run_attempt may be absent on older owners. An exact attempt jobs endpoint
      // can establish it without ever reading the latest-attempt collection.
      if (options.semanticExact||job.run_attempt === undefined) {
        const jobs = await json(`${prefix}/actions/runs/${target.run}/attempts/${number}/jobs?per_page=100`)
        let exact:Record<string,unknown>|undefined
        if(options.semanticExact){
          const head=oid(run.workflow_head_sha)
          exact=validateSemanticJobMembership(jobs,target.run,number,head,true,options.visitSemanticMember).get(target.job)
          validateJobIdentity(job,target.run,number,head)
        }else{
          if (!Array.isArray(jobs.jobs) || !Number.isSafeInteger(jobs.total_count) || (jobs.total_count as number) !== jobs.jobs.length)
            return gap("unresolved", "incomplete-attempt-job-coverage", "The bounded attempt jobs response is incomplete; latest jobs are not substituted.")
          exact=jobs.jobs.map(object).find(item=>item.id===target.job)
        }
        if (!exact) return gap("changed", "job-attempt-mismatch", "The selected job does not belong to the exact CI attempt.")
        same(exact.run_id, target.run); same(exact.head_sha, job.head_sha)
        if(options.semanticExact){
          // Compare the same completed selected job, not its containing attempt.
          same(conclusion(job.conclusion),conclusion(exact.conclusion))
          if(!repoIdentity)return gap("unresolved","repository-identity-unavailable","Repository identity unavailable.")
          options.assertSemanticConclusion?.(repoIdentity,target.run,number,conclusion(job.conclusion),target.job)
          await commit(oid(run.workflow_head_sha))
        }
      }
      if (job.status !== "completed") return gap("unresolved", "incomplete-source", "The selected CI job is not complete.")
      const log = await read(`${prefix}/actions/jobs/${target.job}/logs`, EXTERNAL_ORIGINAL_LIMITS.originalBytes)
      original = { run, job: { job_id: target.job, run_id: target.run, run_attempt: number, workflow_head_sha: oid(job.head_sha),
        ...selected(job, ["name", "status", "conclusion", "started_at", "completed_at", "steps"]),
        tested_revision: "unknown; inspect the original checkout/test evidence", test_event_coverage: "not inferred from job or step conclusions" },
        log: { representation: "complete source-owner job log; GitHub masking may already redact runner content",
          encoding: "utf8", content: decode(log), byte_length: log.byteLength, content_sha256: bytesHash(log),
          coverage: "complete returned job log, not an assertion that the owner retained every runner event" } }
    } else {
      const artifact = await json(`${prefix}/actions/artifacts/${target.artifact}`)
      same(artifact.id, target.artifact); same(object(artifact.workflow_run).id, target.run)
      if (artifact.expired === true) return gap("missing", "artifact-expired", "The exact artifact has expired at its source owner.")
      if (typeof artifact.digest !== "string" || !/^sha256:[0-9a-f]{64}$/.test(artifact.digest))
        return gap("unresolved", "artifact-digest-unavailable", "The owner did not supply the artifact archive digest required to verify these originals.")
      const bytes = await read(`${prefix}/actions/artifacts/${target.artifact}/zip`, EXTERNAL_ORIGINAL_LIMITS.originalBytes)
      if (artifact.digest !== `sha256:${bytesHash(bytes)}`) return gap("changed", "artifact-digest-mismatch", "The downloaded archive does not match its owner's digest; no content was released.")
      original = { artifact_id: target.artifact, run_id: target.run, name: text(artifact.name),
        workflow: selected(object(artifact.workflow_run), ["id", "repository_id", "head_repository_id", "head_sha"]),
        run_attempt: "unknown; artifact metadata does not establish a CI attempt", job_id: "unknown", tested_revision: "unknown",
        representation: "complete verified original artifact archive; no extraction or test-event interpretation", encoding: "base64",
        content: Buffer.from(bytes).toString("base64"), byte_length: bytes.byteLength, archive_sha256: bytesHash(bytes),
        reported_size_in_bytes: Number.isSafeInteger(artifact.size_in_bytes) && (artifact.size_in_bytes as number) >= 0 ? artifact.size_in_bytes : null,
        test_event_coverage: "uninspected; suite outcomes and named test events remain distinct" }
      revision = `run:${target.run}:artifact:${target.artifact}`
    }
    const value = { format: "loom-external-original/v1", owner, locator: descriptor.source.id, permitted_view: VIEW,
      original, coverage: { selected_original: "complete", broader_source: "not claimed" },
      authority: "current caller inspection through existing GitHub integration; no atomic revocation or protected-transfer claim" }
    const serialized = canonical(value, new ProcessingBudget(EXTERNAL_ORIGINAL_LIMITS.responseBytes, 100000))
    if (Buffer.byteLength(serialized) > EXTERNAL_ORIGINAL_LIMITS.responseBytes)
      return gap("unresolved", "processing-limit", "The complete permitted source view exceeds the response bound.")
    // Recheck every selected owner resource after all async reads. This observes
    // current permission; gh/GitHub do not offer an atomic native release fence.
    await options.authorize([...resources], "revalidate")
    options.signal.throwIfAborted()
    const sha256 = digest(value, new ProcessingBudget(EXTERNAL_ORIGINAL_LIMITS.responseBytes, 100000))
    if (request.source.revision !== undefined && request.source.revision !== revision
      || request.source.sha256 !== undefined && request.source.sha256 !== sha256)
      return { ...request, status: "changed", gap: { code: "source-version-changed", detail: "The exact frozen source view changed; its replacement was withheld." } }
    return { ...request, source: { ...request.source, revision, sha256 }, status: "available", value }
  } catch (error) {
    if (error instanceof SourceGap || error instanceof ProcessingLimitError) {
      // A failed independently selected documentary unit releases no owner
      // bytes and contributes no material. Do not reassert a refused endpoint.
      if(!(options.semanticExact&&target.kind==="blob"))await options.authorize([...resources], "revalidate")
      options.signal.throwIfAborted()
      return error instanceof SourceGap ? { ...request, status: error.status, gap: { code: error.code, detail: error.detail } }
        : { ...request, status: "unresolved", gap: { code: "processing-limit", detail: "The complete original exceeds the bounded representation; no excerpt was substituted." } }
    }
    throw error
  }
}

function isUTF8(bytes: Uint8Array): boolean {
  try { new TextDecoder("utf-8", { fatal: true }).decode(bytes); return true } catch { return false }
}

// T06 owner-local staging. These pins are private resolution data, not a
// public response, a retained Store reference, or an authorization receipt.
export type GitHubCIReference = Readonly<{pin:GitHubCIPin; workflow_head:CommitKey; head_repository:GitHubRepo;
  conclusion:string; basis:readonly (GitHubCommitPin|GitHubCIPin)[]; qualification:"owner-established"}>
/** Private, process-local description of the forward proof that actually
 * contributed. Neither a native authorization receipt nor an exact-original
 * membership receipt. Query modes are fixed by the discriminants. */
type CIFrontierStep=Readonly<{kind:"attempt";run:number;attempt:number}>|
  Readonly<{kind:"bounded-membership";run:number;attempt:number;totalCount:number}>|
  Readonly<{kind:"complete-membership";run:number;attempt:number;totalCount:number;membersDigest:string}>
type CIMembershipStep=Exclude<CIFrontierStep,{kind:"attempt"}>
export type GitHubCIFrontier=Readonly<{kind:"bounded-ci-frontier";totalCount:number;
  runs:readonly Readonly<{run:number;through:number}>[];steps:readonly CIFrontierStep[];
  /** Private. Runs whose head-qualified run-list row established a completed
   * latest attempt beyond the last staged one, without an extra read. */
  latest?:readonly Readonly<{run:number;attempt:number}>[]}>
export function validCIFrontier(value:unknown):value is GitHubCIFrontier{
  const plain=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v)&&
    [Object.prototype,null].includes(Object.getPrototypeOf(v))
  const count=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0
  const positive=(v:unknown):v is number=>count(v)&&v>0
  if(!plain(value)||(Object.keys(value).length!==4&&!(Object.keys(value).length===5&&"latest" in value))||value.kind!=="bounded-ci-frontier"||
    !count(value.totalCount)||!Array.isArray(value.runs)||value.runs.length>10||
    value.totalCount<value.runs.length||value.totalCount>value.runs.length&&value.runs.length<10||
    !Array.isArray(value.steps)||value.steps.length>=EXTERNAL_ORIGINAL_LIMITS.calls)return false
  const runs:{run:number;through:number}[]=[],seen=new Set<number>()
  for(const row of value.runs){
    if(!plain(row)||Object.keys(row).length!==2||!positive(row.run)||!positive(row.through)||seen.has(row.run))return false
    seen.add(row.run);runs.push({run:row.run,through:row.through})
  }
  let index=0,attempt=1,membership=false
  for(const step of value.steps){
    const run=runs[index]
    if(!run||!plain(step)||step.run!==run.run||step.attempt!==attempt)return false
    if(!membership){
      if(Object.keys(step).length!==3||step.kind!=="attempt")return false
      membership=true
    }else{
      if(!count(step.totalCount))return false
      if(step.kind==="bounded-membership"){if(Object.keys(step).length!==4)return false}
      else if(step.kind==="complete-membership"){
        if(Object.keys(step).length!==5||step.totalCount>100||typeof step.membersDigest!=="string"||! /^[a-f0-9]{64}$/.test(step.membersDigest))return false
      }else return false
      membership=false
      if(attempt===run.through){index++;attempt=1}else attempt++
    }
  }
  if("latest" in value){
    if(!Array.isArray(value.latest))return false
    // Last staged attempt per run; only runs with staged steps qualify.
    const last=new Map<number,number>()
    for(const step of value.steps as readonly {run:number;attempt:number}[])last.set(step.run,Math.max(last.get(step.run)??0,step.attempt))
    let cursor=-1
    for(const entry of value.latest){
      if(!plain(entry)||Object.keys(entry).length!==2||!positive(entry.run)||!positive(entry.attempt))return false
      const at=runs.findIndex(r=>r.run===entry.run)
      const staged=last.get(entry.run)
      if(at<=cursor||staged===undefined||entry.attempt!==runs[at]!.through||entry.attempt<=staged)return false
      cursor=at
    }
  }
  return true
}
export type GitHubCIStage = Readonly<{subject:GitHubCommitPin|null;pin:GitHubResolvedPin|null; references:readonly GitHubCIReference[];
  resources:readonly string[]; coverage:"partial"|"inconsistent"|"exact"|"unavailable";frontier?:GitHubCIFrontier;
  /** Containing attempt observed during an exact job proof; not a projected reference. */
  observedAttempt?:Readonly<{pin:GitHubCIPin;conclusion:string}>;
  /** Complete validated membership from the exact identity path, not a forward page. */
  observedMembership?:Readonly<{path:string;memberCount:number}>}>
/** A bounded explicit change receipt, not an inferred Git rename or a
 * documentary authority grant. The trusted owner evaluates this exact pair
 * against independently established evidence; no source I/O or native
 * permission assertions are permitted inside the callback. */
export type DocumentContinuityEvidence=Readonly<{old:GitHubDocumentPin;next:GitHubDocumentPin;basis:GitHubCommitPin;changeMessage:string}>
export type DocumentContinuity=Readonly<{old:GitHubDocumentPin;next:GitHubDocumentPin;basis:GitHubCommitPin;scope:string}>
export type CIStageOptions = Readonly<{directory:string; budget:SemanticReadBudget;
  authority:Pick<LedgerReadAuthority,"invocation"|"assertRoute"|"assertAudience"|"assertNative">;
  transport?:ExternalOriginalTransport; assertRepository?:(name:string)=>void|Promise<void>;
  /** Trusted corpus binding: establish the numeric repository for this exact
   * root in the actual caller context. A model-supplied root is not a grant. */
  assertDocumentCorpus?:(name:string,root:string)=>number|Promise<number>;
  qualifyDocumentContinuity?:(proof:DocumentContinuityEvidence)=>string|undefined|Promise<string|undefined>}>

function exactPin(value:unknown){return parseGitHubPin(value)??gap("changed","source-identity-mismatch","The retained GitHub identity does not match the exact locator.")}
const requiredNumber=(value:unknown):number=>integer(value)??gap("unresolved","invalid-owner-response","The owner omitted a positive exact identity.")
function validateRunIdentity(value:Record<string,unknown>,repo:GitHubRepo,head?:string):string{
  same(object(value.repository).id,repo.repository_id)
  same(object(value.head_repository).id,repo.repository_id)
  const actual=oid(value.head_sha)
  if(head!==undefined)same(actual,head)
  return actual
}
const conclusion=(value:unknown)=>typeof value==="string"&&["success","failure","cancelled","skipped","neutral","timed_out","action_required","stale","startup_failure"].includes(value)?value:"unknown"
function validateJobIdentity(value:Record<string,unknown>,run:number,attempt:number,head:string):number{
  const job=requiredNumber(value.id)
  same(value.run_id,run)
  // The exact attempt-specific collection establishes membership when the
  // job representation omits run_attempt; never consult the latest jobs.
  if(value.run_attempt!==undefined)same(value.run_attempt,attempt)
  same(oid(value.head_sha),head)
  if(value.status!=="completed")return gap("unresolved","incomplete-source","The exact CI job is not complete.")
  return job
}

/** Shared semantic membership contract. Validate the whole bounded owner
 * response, including nonselected members, before using any membership fact.
 * Complete membership is required for a known job/original; forward discovery
 * may establish only its qualified bounded first page. */
function validateSemanticJobMembership(row:Record<string,unknown>,run:number,attempt:number,head:string,
  complete:boolean,visit:()=>void=()=>{}):Map<number,Record<string,unknown>>{
  const limit=complete?100:10
  if(!Array.isArray(row.jobs)||row.jobs.length>limit||typeof row.total_count!=="number"||
    !Number.isSafeInteger(row.total_count)||row.total_count<row.jobs.length||
    row.total_count>row.jobs.length&&(complete||row.jobs.length<limit))
    return gap("unresolved","invalid-owner-response","The bounded job response is incomplete or invalid.")
  const members=new Map<number,Record<string,unknown>>()
  for(const raw of row.jobs){
    visit()
    const member=object(raw),id=validateJobIdentity(member,run,attempt,head)
    if(members.has(id))return gap("unresolved","invalid-owner-response","The bounded job response contains duplicate identities.")
    members.set(id,member)
  }
  return members
}

/** Stages fixed owner lookups using the existing transport and the caller's
 * single invocation budget. No raw continuation, total, original content,
 * separate policy, or inferred checkout/verification. The caller must admit
 * the returned resource union with the actual serialized result, preserve
 * the parent/dependency authority, and re-resolve on subsequent requests.
 * This owner-local primitive is intentionally not a registered reader. */
type IdentityReads=Readonly<{prior:ReadonlyMap<string,Uint8Array>;acquired:Map<string,Uint8Array>}>
type IdentityAdmission="candidate"|"required"
type OwnerResponse=Awaited<ReturnType<ExternalOriginalTransport>>
type OwnerRead=Readonly<{path:string;maxBytes:number}>
type OwnerStage=Readonly<{kind:"read";reads:readonly OwnerRead[];order:number}>|Readonly<{kind:"decision";resources:readonly string[]}>
type GroupIO=Readonly<{read(reads:readonly OwnerRead[],order:number):Promise<readonly OwnerResponse[]>;decide(resources:readonly string[]):Promise<void>}>
type GroupLane=Readonly<{sourceID:string;run(io:GroupIO):Promise<void>}>
type LaneEvent={kind:"stage";stage:OwnerStage}|{kind:"done"}|{kind:"failed";error:unknown}
function deferred<T>(){
  let resolve!:(value:T)=>void,reject!:(error:unknown)=>void
  const promise=new Promise<T>((r,j)=>{resolve=r;reject=j})
  return {promise,resolve,reject}
}
/** Cooperative owner-local staging. Only the coordinator performs actual
 * permission and transport operations. Each lane runs until its next exact
 * prerequisite is known, then suspends; validation is serial, no competing
 * native awaits, speculative path derivation or retained authorization. */
async function groupedOwnerStages(options:CIStageOptions,repository:string,specs:readonly GroupLane[]){
  const {authority,budget}=options,invocation=Object.freeze({...authority.invocation})
  const transport=options.transport??githubCLITransport()
  const lanes=specs.map(spec=>{
    let event=deferred<LaneEvent>(),pending:ReturnType<typeof deferred<readonly OwnerResponse[]>>|undefined
    let cancelled:{error:unknown}|undefined,task:Promise<void>|undefined
    const exchange=(stage:OwnerStage)=>{
      if(cancelled)throw cancelled.error
      if(pending)throw new SemanticReadInvalidated()
      pending=deferred<readonly OwnerResponse[]>()
      event.resolve({kind:"stage",stage})
      return pending.promise
    }
    const io:GroupIO={read:(reads,order)=>exchange({kind:"read",reads,order}),decide:async resources=>{await exchange({kind:"decision",resources})}}
    return {sourceID:spec.sourceID,
      start(){task=Promise.resolve().then(()=>spec.run(io)).then(()=>event.resolve({kind:"done"}),error=>event.resolve({kind:"failed",error}));return event.promise},
      resume(values:readonly OwnerResponse[]){
        if(!pending)throw new SemanticReadInvalidated()
        const current=pending;pending=undefined;event=deferred<LaneEvent>();current.resolve(values);return event.promise
      },
      cancel(error:unknown){cancelled={error};pending?.reject(error);pending=undefined},
      async finish(){await task}
    }
  })
  const events:LaneEvent[]=[]
  try{
    for(const lane of lanes){const event=await lane.start();if(event.kind==="failed")throw event.error;events.push(event)}
    while(events.some(e=>e.kind==="stage")){
      budget.check()
      if(canonical(authority.invocation)!==canonical(invocation))throw new SemanticReadInvalidated()
      const ready=events.flatMap((event,index)=>event.kind==="stage"?[{index,stage:event.stage}]:[])
      // Revalidation is a separate stage, including at the exact GET ceiling.
      const reads=ready.filter(e=>e.stage.kind==="read")
      const order=Math.min(...reads.map(e=>e.stage.kind==="read"?e.stage.order:Infinity))
      const group=reads.length?reads.filter(e=>e.stage.kind==="read"&&e.stage.order===order):ready
      const acquisitions=new Map<string,{maxBytes:number;sources:Set<string>}>()
      const resources=new Set<string>()
      for(const {index,stage} of group){
        if(stage.kind==="decision"){
          for(const resource of stage.resources)resources.add(resource)
        }else{
          if(!stage.reads.length)throw new SemanticReadInvalidated()
          for(const read of stage.reads){
            if(!read.path.startsWith("/repos/"+repository+"/")&&read.path!=="/repos/"+repository)throw new SemanticReadInvalidated()
            const prior=acquisitions.get(read.path)
            if(prior){prior.maxBytes=Math.min(prior.maxBytes,read.maxBytes);prior.sources.add(lanes[index]!.sourceID)}
            else acquisitions.set(read.path,{maxBytes:read.maxBytes,sources:new Set([lanes[index]!.sourceID])})
            resources.add(githubResource(repository,read.path,invocation.sessionID))
          }
        }
      }
      if(acquisitions.size)budget.requireExternalGroup([...acquisitions.values()].map(a=>[...a.sources]))
      const req=semanticNativeReadRequest(invocation,[...resources])
      // The entire exact stage is indivisible. Refusal is terminal, without
      // splitting, retrying members, or interpreting a partial grant.
      await budget.permission(req.resources,"common",0,()=>authority.assertAudience(req),()=>authority.assertNative(req))
      const responses=new Map<string,OwnerResponse>()
      for(const [path,acquisition] of acquisitions){
        const acquired=await budget.external<{response:OwnerResponse}|{error:SourceGap}>([...acquisition.sources],"api",async bound=>{
          const maxBytes=Math.min(bound.maxBytes,acquisition.maxBytes)
          try{
            const response=await transport(path,{directory:options.directory,signal:bound.signal,maxBytes})
            return {value:{response},bytes:response.body.byteLength}
          }catch(error){
            bound.signal.throwIfAborted()
            if(!(error instanceof SourceGap))throw error
            return {value:{error},bytes:maxBytes}
          }
        })
        if("error" in acquired)throw acquired.error
        responses.set(path,acquired.response)
      }
      // Resume and validate one lane at a time until its next prerequisite.
      // No further stage is authorized until all active lanes have qualified.
      for(const {index,stage} of group){
        const event=await lanes[index]!.resume(stage.kind==="read"?stage.reads.map(r=>responses.get(r.path)!):[])
        if(event.kind==="failed")throw event.error
        events[index]=event
      }
    }
  }catch(error){
    for(const lane of lanes)lane.cancel(new SemanticReadInvalidated())
    throw error
  }finally{for(const lane of lanes)await lane.finish()}
}
function knownOriginalInput(input:Record<string,unknown>){
  if(typeof input.locator!=="string")return undefined
  if(input.kind==="github"&&Object.keys(input).length===2)return {url:input.locator,root:undefined}
  if(input.kind==="github"&&Object.keys(input).length===3&&typeof input.corpus_root==="string")return {url:input.locator,root:input.corpus_root}
  if(input.kind==="document"&&Object.keys(input).length===3&&typeof input.root==="string")return {url:input.locator,root:input.root}
}
function documentaryInput(value:unknown){
  const input=object(value),known=knownOriginalInput(input)
  const url=known?.url??(typeof input.locator==="string"?input.locator:
    input.resolution&&typeof input.resolution==="object"?object(input.resolution).locator:undefined)
  return input.kind==="document"||Object.hasOwn(input,"corpus_root")||
    typeof url==="string"&&locator({kind:"external-ref",id:url,required:true})?.kind==="blob"
}

const identityReadKey=(repo:GitHubRepo,path:string)=>canonical({repo,path})
async function stageGitHubCI(value:unknown,options:CIStageOptions,direction:"forward"|"reverse"|"identity",verified?:GitHubCommitPin,reads?:IdentityReads,admission:IdentityAdmission="required",pinned?:GitHubCIFrontier,grouped?:GroupIO,completeMembership=false,pairs=FORWARD_ATTEMPT_PAIRS):Promise<GitHubCIStage>{
  const {authority,budget}=options
  const resources=new Set<string>(), references:GitHubCIReference[]=[]
  let subject:GitHubCommitPin|null=null, selected:GitHubResolvedPin|null=null
  let completedResources:readonly string[]=[],validatedRepo:GitHubRepo|undefined
  let runPage:Pick<GitHubCIFrontier,"totalCount"|"runs">|undefined
  const steps:CIFrontierStep[]=[]
  let latest:readonly Readonly<{run:number;attempt:number}>[]=[]
  // Set once the run list is validated: every partial exit after it, the
  // error exit included, derives the latest attempt through the same closure.
  let finishPartial:(()=>GitHubCIStage)|undefined
  const result=(coverage:GitHubCIStage["coverage"]):GitHubCIStage=>({
    subject,pin:selected,references:Object.freeze([...references]),resources:Object.freeze([...resources]),coverage,
    ...(runPage?{frontier:Object.freeze({kind:"bounded-ci-frontier" as const,...runPage,steps:Object.freeze([...steps]),
      ...(latest.length?{latest:Object.freeze([...latest])}:{})})}:{})
  })
  if(pinned&&(!validCIFrontier(pinned)||direction!=="forward"||!verified))throw new SemanticReadInvalidated()
  try{
    // A known locator can request initial owner establishment. A retained
    // pin additionally binds the expected numeric repository and exact tuple.
    const input=object(value)
    const known=input.kind==="github"&&Object.keys(input).length===2&&typeof input.locator==="string"
    const expected=known?undefined:exactPin(input.kind==="pin"&&Object.keys(input).length===3?
      {...object(input.pin),resolution:{kind:"github",locator:input.locator}}:value).pin
    const target=locator({kind:"external-ref",id:known?text(input.locator):expected!.resolution.locator,required:true})
    if(!target||target.kind!=="commit"&&target.kind!=="attempt"&&!(target.kind==="job"&&target.attempt!==undefined))
      return result("unavailable")
    if(direction==="forward"&&target.kind!=="commit"||direction==="reverse"&&target.kind==="commit")
      return result("unavailable")
    const repository=target.repository,prefix=`/repos/${repository}`,transport=options.transport??githubCLITransport()
    // An exact owner identity and its matching collection share one ceiling.
    const sourceID=target.kind==="commit"?`${prefix}/commit/${target.commit}`:
      `${prefix}/actions/runs/${target.run}/attempts/${target.attempt}`+(target.kind==="job"?`/jobs/${target.job}`:"")
    const invocation=Object.freeze({...authority.invocation})
    // Owner-local ceilings are subordinate to, not replacements for, the
    // invocation-wide owner, byte, elapsed-time and native decision budget.
    const recoverAudience=!pinned&&(direction==="forward"||direction==="identity"&&admission==="candidate")
    let calls=0
    const available=()=>calls<EXTERNAL_ORIGINAL_LIMITS.calls&&
      budget.canForward(sourceID)
    const readMany=async(paths:readonly string[])=>{
      if(!grouped||calls+paths.length>EXTERNAL_ORIGINAL_LIMITS.calls)throw new SemanticReadInvalidated()
      budget.check()
      if(canonical(authority.invocation)!==canonical(invocation))throw new SemanticReadInvalidated()
      const order=(path:string)=>path===prefix?0:path.startsWith(prefix+"/git/commits/")?1:
        path.startsWith(prefix+"/actions/runs?")?2:path.includes("/jobs?")?4:path.startsWith(prefix+"/actions/jobs/")?5:3
      const phase=order(paths[0]!)
      if(paths.some(path=>order(path)!==phase))throw new SemanticReadInvalidated()
      const responses=await grouped.read(paths.map(path=>({path,maxBytes:EXTERNAL_ORIGINAL_LIMITS.apiBytes})),phase)
      calls+=paths.length
      return paths.map((path,index)=>{
        const response=responses[index]
        if(!response||response.status!==200)return gap("unresolved","source-owner-unavailable","The selected owner is unavailable.")
        resources.add(githubResource(repository,path,invocation.sessionID))
        const value=object(JSON.parse(decode(response.body)))
        if(reads&&validatedRepo)reads.acquired.set(identityReadKey(validatedRepo,path),Uint8Array.from(response.body))
        return value
      })
    }
    const read=async(path:string)=>{
      budget.check()
      if(canonical(authority.invocation)!==canonical(invocation))
        return gap("unresolved","recipient-changed","The selected owner is unavailable.")
      const resource=githubResource(repository,path,invocation.sessionID)
      const req=semanticNativeReadRequest(invocation,[resource])
      // Reuse only already admitted, full-SHA immutable commit metadata
      // within this invocation and the freshly verified numeric repository.
      // No new owner/native call occurred. Recheck audience and include the
      // exact original resource in the current selection/final decision.
      const retained=validatedRepo&&path.startsWith(prefix+"/git/commits/")?
        reads?.prior.get(identityReadKey(validatedRepo,path)):undefined
      if(retained){
        await authority.assertAudience(req);budget.check()
        resources.add(resource)
        return object(JSON.parse(decode(retained)))
      }
      if(grouped)return (await readMany([path]))[0]!
      if(direction==="forward"&&!pinned){
        if(!available())return gap("unresolved","processing-limit","The bounded owner selection is incomplete.")
      }else budget.requireExternalStage(sourceID)
      let denied=false
      const eligible=await budget.permission(req.resources,"common",0,()=>authority.assertAudience(req),async()=>{
        try{await authority.assertNative(req)}
        catch(error){
          budget.signal.throwIfAborted()
          if(!isRecoverableSemanticReadRefusal(error))throw error
          denied=true
        }
      },recoverAudience)
      if(!eligible){await authority.assertRoute();budget.check();return gap("unresolved","source-owner-unavailable","The independently attempted owner unit is unavailable.")}
      if(denied)return gap("unresolved","source-owner-unavailable","The selected owner is unavailable.")
      resources.add(resource)
      calls++
      const acquired=await budget.external<{response:{status:number;body:Uint8Array}}|{error:SourceGap}>(sourceID,"api",async bound=>{
        try{
          const response=await transport(path,{directory:options.directory,...bound})
          return {value:{response} as const,bytes:response.body.byteLength}
        }catch(error){
          bound.signal.throwIfAborted()
          if(!(error instanceof SourceGap))throw error
          // The failed subprocess may already have consumed its whole bound.
          return {value:{error} as const,bytes:bound.maxBytes}
        }
      })
      if("error" in acquired)throw acquired.error
      const response=acquired.response
      if(response.status!==200)return gap("unresolved","source-owner-unavailable","The selected owner is unavailable.")
      try{
        const value=object(JSON.parse(decode(response.body)))
        if(reads&&validatedRepo)reads.acquired.set(identityReadKey(validatedRepo,path),Uint8Array.from(response.body))
        return value
      }
      catch(error){if(error instanceof SourceGap)throw error;return gap("unresolved","invalid-owner-response","The selected owner returned invalid data.")}
    }
    await authority.assertRoute();budget.check()
    await options.assertRepository?.(repository);budget.check()
    const owner=verified?null:await read(prefix)
    if(owner){
      same(text(owner.full_name).toLowerCase(),repository)
      if(expected)same(owner.id,expected.key.repo.repository_id)
    }
    const repo=verified?verified.key.repo:repoKey(requiredNumber(owner?.id))
    validatedRepo=repo
    if(verified&&(!expected||canonical(expected)!==canonical(verified)||direction!=="forward"))
      return result("unavailable")
    const resolveCommit=async(head:string)=>{
      const commit=await read(`${prefix}/git/commits/${head}`)
      same(commit.sha,head);oid(object(commit.tree).sha)
      return commitPin(repository,repo,head)
    }
    const attemptPath=(run:number,attempt:number)=>`${prefix}/actions/runs/${run}/attempts/${attempt}`
    const membershipPath=(run:number,attempt:number,complete=false)=>attemptPath(run,attempt)+"/jobs?"+(complete?"per_page=100":"per_page=10&page=1")
    const parseAttempt=(row:Record<string,unknown>,run:number,attempt:number,head?:string)=>{
      same(row.id,run);same(row.run_attempt,attempt)
      const actual=validateRunIdentity(row,repo,head)
      if(row.status!=="completed")return gap("unresolved","incomplete-source","The exact CI attempt is not complete.")
      return {pin:ciPin(repository,repo,run,attempt),head:actual,conclusion:conclusion(row.conclusion)}
    }
    const exactAttempt=async(run:number,attempt:number,head?:string)=>parseAttempt(await read(attemptPath(run,attempt)),run,attempt,head)
    const parseJobs=(row:Record<string,unknown>,run:number,attempt:number,head:string,complete=false)=>{
      const members=validateSemanticJobMembership(row,run,attempt,head,complete,()=>budget.preflight(0,1))
      const totalCount=row.total_count
      if(typeof totalCount!=="number")return gap("unresolved","invalid-owner-response","Missing membership count.")
      return {members,totalCount}
    }
    const jobs=async(run:number,attempt:number,head:string,complete=false)=>parseJobs(await read(membershipPath(run,attempt,complete)),run,attempt,head,complete)
    const membershipProof=(kind:CIMembershipStep["kind"],run:number,attempt:number,membership:ReturnType<typeof parseJobs>):CIMembershipStep=>{
      const {totalCount,members}=membership
      return kind==="complete-membership"?{kind,run,attempt,totalCount,
        membersDigest:digest([...members].map(([job,member])=>({job,conclusion:conclusion(member.conclusion)})))}:
        {kind,run,attempt,totalCount}
    }
    const add=(pin:GitHubCIPin,head:GitHubCommitPin,reported:string,attempt?:GitHubCIPin)=>{
      references.push({pin,workflow_head:head.key,head_repository:repo,conclusion:reported,
        basis:Object.freeze(attempt?[head,attempt,pin]:[head,pin]),qualification:"owner-established"})
      completedResources=Object.freeze([...resources])
    }
    if(target.kind==="commit"){
      subject=verified??await resolveCommit(target.commit)
      selected=subject
      if(expected)same(canonical(selected),canonical(expected))
      if(direction==="identity")return result("exact")
      const row=await read(`${prefix}/actions/runs?head_sha=${subject.key.commit}&per_page=10&page=1`)
      if(!Array.isArray(row.workflow_runs)||row.workflow_runs.length>10||typeof row.total_count!=="number"||
        !Number.isSafeInteger(row.total_count)||row.total_count<row.workflow_runs.length||row.total_count>row.workflow_runs.length&&row.workflow_runs.length<10)
        return gap("unresolved","invalid-owner-response","The bounded run response is incomplete or invalid.")
      const seen=new Set<number>(),runs:{run:number;through:number}[]=[]
      const facts=new Map<number,{status:unknown;conclusion:unknown}>()
      for(const raw of row.workflow_runs){
        budget.preflight(0,1)
        const run=object(raw), id=requiredNumber(run.id), ceiling=requiredNumber(run.run_attempt)
        validateRunIdentity(run,repo,subject.key.commit)
        if(seen.has(id))return gap("unresolved","invalid-owner-response","The bounded run response contains duplicate identities.")
        seen.add(id);runs.push(Object.freeze({run:id,through:ceiling}))
        facts.set(id,{status:run.status,conclusion:run.conclusion})
      }
      // The head-qualified page is itself part of the proof (including an
      // empty page). Later attempts of an existing run are outside the
      // bound frontier. Changed run membership/order or loss of a required
      // attempt invalidates, rather than substituting a different proof.
      if(pinned&&(pinned.totalCount!==row.total_count||pinned.runs.length!==runs.length||
        pinned.runs.some((r,i)=>r.run!==runs[i]?.run||r.through>(runs[i]?.through??0))))
        throw new SemanticReadInvalidated()
      runPage={totalCount:row.total_count,runs:pinned?.runs??Object.freeze(runs)}
      completedResources=Object.freeze([...resources])
      // The head-qualified row is validated like the attempt endpoint and,
      // when completed, establishes its own latest attempt: no extra read,
      // no step, no pair. Earlier attempts outside the window stay unread.
      // An unpinned query derives; a replay may only re-derive the published
      // entries and requires them to be unchanged (fail closed).
      const runsNow=new Map(runs.map(r=>[r.run,r.through]))
      const finish=():GitHubCIStage=>{
        const staged=new Map<number,number>()
        for(const step of steps)staged.set(step.run,Math.max(staged.get(step.run)??0,step.attempt))
        const derived:{run:number;attempt:number}[]=[]
        if(!pinned){
          // Validate every conclusion before any reference is added, so a
          // failure cannot leave a partly derived result.
          const pending:{run:number;attempt:number;reported:string}[]=[]
          for(const {run:id,through} of runs){
            const last=staged.get(id)
            if(last===undefined||through<=last)continue
            const fact=facts.get(id)
            if(fact?.status!=="completed")continue
            pending.push({run:id,attempt:through,reported:conclusion(fact.conclusion)})
          }
          for(const {run:id,attempt,reported} of pending){
            add(ciPin(repository,repo,id,attempt),subject!,reported)
            derived.push({run:id,attempt})
          }
        }
        if(pinned){
          for(const entry of pinned.latest??[]){
            const current=runsNow.get(entry.run),fact=facts.get(entry.run)
            if(current!==entry.attempt||fact?.status!=="completed")throw new SemanticReadInvalidated()
            add(ciPin(repository,repo,entry.run,entry.attempt),subject!,conclusion(fact.conclusion))
            derived.push({run:entry.run,attempt:entry.attempt})
          }
        }
        latest=Object.freeze(derived)
        return result("partial")
      }
      finishPartial=finish
      const proceed=(kind:CIFrontierStep["kind"],run:number,attempt:number)=>{
        if(!pinned)return available()
        const next=pinned.steps[steps.length]
        if(!next)return false
        if(next.kind!==kind||next.run!==run||next.attempt!==attempt)throw new SemanticReadInvalidated()
        return true
      }
      const complete=(step:CIFrontierStep)=>{
        if(pinned&&canonical(step)!==canonical(pinned.steps[steps.length]))throw new SemanticReadInvalidated()
        steps.push(Object.freeze(step));completedResources=Object.freeze([...resources])
      }
      if(pinned&&grouped){
        const attemptSteps=pinned.steps.filter(s=>s.kind==="attempt")
        const membershipSteps=pinned.steps.filter(s=>s.kind!=="attempt")
        const initialResources=[...resources]
        const attempts=attemptSteps.length?await readMany(attemptSteps.map(s=>attemptPath(s.run,s.attempt))):[]
        const validatedAttempts=new Map(attemptSteps.map((s,i)=>[attemptPath(s.run,s.attempt),parseAttempt(attempts[i]!,s.run,s.attempt,subject!.key.commit)]))
        // All exact attempts are now validated, before any membership GET.
        const membershipEndpoint=(s:CIMembershipStep)=>membershipPath(s.run,s.attempt,s.kind==="complete-membership")
        const memberships=membershipSteps.length?await readMany(membershipSteps.map(membershipEndpoint)):[]
        const validatedMemberships=new Map(membershipSteps.map((s,i)=>[membershipEndpoint(s),parseJobs(memberships[i]!,s.run,s.attempt,subject!.key.commit,s.kind==="complete-membership")]))
        // Transport order is not contribution order. Reconstruct the exact
        // previously published proof and resource array, without a new rank.
        resources.clear();for(const resource of initialResources)resources.add(resource)
        for(const step of pinned.steps){
          const attempt=validatedAttempts.get(attemptPath(step.run,step.attempt))
          if(!attempt)throw new SemanticReadInvalidated()
          if(step.kind==="attempt"){
            resources.add(githubResource(repository,attemptPath(step.run,step.attempt),invocation.sessionID))
            add(attempt.pin,subject,attempt.conclusion);complete(step)
          }else{
            const path=membershipEndpoint(step),membership=validatedMemberships.get(path)
            if(!membership)throw new SemanticReadInvalidated()
            const proof=membershipProof(step.kind,step.run,step.attempt,membership)
            if(canonical(proof)!==canonical(step))throw new SemanticReadInvalidated()
            resources.add(githubResource(repository,path,invocation.sessionID))
            for(const [job,member] of [...membership.members].slice(0,10))
              add(ciPin(repository,repo,step.run,step.attempt,job),subject,conclusion(member.conclusion),attempt.pin)
            complete(proof)
          }
        }
        return finish()
      }
      for(const {run:id,through:ceiling} of runPage.runs){
        for(let number=1;number<=ceiling;number++){
          if(!pinned&&steps.reduce((n,step)=>n+(step.kind==="attempt"?1:0),0)>=pairs)return finish()
          if(!proceed("attempt",id,number))return finish()
          const attempt=await exactAttempt(id,number,subject.key.commit)
          add(attempt.pin,subject,attempt.conclusion)
          complete({kind:"attempt",run:id,attempt:number})
          const next=pinned?.steps[steps.length]
          const kind:CIMembershipStep["kind"]=next&&next.kind!=="attempt"?next.kind:completeMembership?"complete-membership":"bounded-membership"
          if(!proceed(kind,id,number))return finish()
          const membership=await jobs(id,number,subject.key.commit,kind==="complete-membership")
          for(const [job,member] of [...membership.members].slice(0,10))
            add(ciPin(repository,repo,id,number,job),subject,conclusion(member.conclusion),attempt.pin)
          complete(membershipProof(kind,id,number,membership))
        }
      }
      if(pinned&&steps.length!==pinned.steps.length)throw new SemanticReadInvalidated()
      // The live GitHub collection does not establish a stable continuation
      // or complete historical coverage, even if this first page is short.
      return finish()
    }
    const {run}=target,attempt=requiredNumber(target.attempt)
    const selectedAttempt=await exactAttempt(run,attempt)
    let reported=selectedAttempt.conclusion
    let observedMembership:GitHubCIStage["observedMembership"]
    if(target.kind==="job"){
      const {members}=await jobs(run,attempt,selectedAttempt.head,true)
      const member=members.get(target.job)
      if(!member)return result("unavailable")
      const exact=await read(`${prefix}/actions/jobs/${target.job}`)
      same(validateJobIdentity(exact,run,attempt,selectedAttempt.head),target.job)
      reported=conclusion(exact.conclusion)
      same(reported,conclusion(member.conclusion))
      observedMembership={path:membershipPath(run,attempt,true),memberCount:members.size}
    }
    subject=await resolveCommit(selectedAttempt.head)
    selected=ciPin(repository,repo,run,attempt,target.kind==="job"?target.job:undefined)
    if(expected)same(canonical(selected),canonical(expected))
    add(selected,subject,reported,target.kind==="job"?selectedAttempt.pin:undefined)
    return {...result("exact"),...(target.kind==="job"?{observedAttempt:{pin:selectedAttempt.pin,conclusion:selectedAttempt.conclusion}}:{}),
      ...(observedMembership?{observedMembership}:{})}
  }catch(error){
    budget.signal.throwIfAborted()
    if(!(error instanceof SourceGap))throw error
    // A later incomplete/refused independent attempt does not revoke the
    // earlier complete exact facts. Never include failed-unit resources.
    if(direction==="forward"&&!pinned&&subject&&references.length&&error.status==="unresolved"&&
      ["incomplete-source","source-owner-unavailable","processing-limit"].includes(error.code)){
      resources.clear();for(const resource of completedResources)resources.add(resource)
      // The failed unit is not part of the proof, but the completed run-list
      // row still establishes the latest attempt (no read, no resource).
      if(runPage&&finishPartial){
        try{return finishPartial()}
        catch(derivation){if(!(derivation instanceof SourceGap))throw derivation}
      }
      return result("partial")
    }
    // No established equality survives an inconsistent owner response.
    // This also avoids returning an invalidated earlier association as a
    // successful partial view. Independently admitted Store data is separate.
    subject=null;selected=null;references.length=0
    return result(error.status==="changed"?"inconsistent":"unavailable")
  }
}
export function stageGitHubCommitEvidence(subject:unknown,options:CIStageOptions):Promise<GitHubCIStage>{
  return stageGitHubCI(subject,options,"forward")
}
export function stageGitHubWorkflowHead(source:unknown,options:CIStageOptions):Promise<GitHubCIStage>{
  return stageGitHubCI(source,options,"reverse")
}

/** One private invocation-scoped owner. A resolved identity is reused only
 * within its actual budget/recipient; callers must include all selected
 * resources in the final release. Nothing survives the invocation. */
export function githubSemanticAccess(options:CIStageOptions){
  const admitted=new Map<string,GitHubCIStage>(),forward=new Map<string,GitHubCIStage>(),identityReads=new Map<string,Uint8Array>()
  // A completed exact original establishes its immutable head commit in the
  // same read invocation. Retain that fact, not a reusable permission grant.
  const originalHeadProofs=new Map<string,GitHubCIStage>()
  const completeMemberships=new Map<string,Readonly<{subject:GitHubCommitPin;step:Extract<CIFrontierStep,{kind:"complete-membership"}>;bytes:Uint8Array}>>()
  // The exact job identity path validates complete membership too. Associate
  // its count with that successful identity and the actual retained bytes.
  // If another acquisition replaces those bytes, this receipt cannot price it.
  const exactIdentityMemberships=new Map<string,Readonly<{subject:GitHubCommitPin;path:string;memberCount:number;bytes:Uint8Array}>>()
  // Canonical attempt identity, independent of slug or job representation.
  // Every exact job also establishes its containing attempt's head.
  const heads=new Map<string,string>(),documents=new Map<string,string>(),conclusions=new Map<string,string>()
  const attemptKey=(repo:GitHubRepo,run:number,attempt:number)=>canonical({repo,run,attempt})
  const checkHead=(repo:GitHubRepo,run:number,attempt:number,head:string)=>{
    const old=heads.get(attemptKey(repo,run,attempt))
    if(old!==undefined&&old!==head)throw new SemanticReadInvalidated()
  }
  const conclusionKey=(repo:GitHubRepo,run:number,attempt:number,job?:number)=>canonical({repo,run,attempt,...(job===undefined?{}:{job})})
  const checkConclusion=(repo:GitHubRepo,run:number,attempt:number,reported:string,job?:number)=>{
    const old=conclusions.get(conclusionKey(repo,run,attempt,job))
    if(old!==undefined&&old!==reported)throw new SemanticReadInvalidated()
  }
  const reconcile=(stage:GitHubCIStage)=>{
    const next=new Map<string,string>(),nextConclusions=new Map<string,string>()
    const addConclusion=(pin:GitHubCIPin,reported:string)=>{
      const k=pin.key,job=k.kind==="ci-job"?k.job:undefined,id=conclusionKey(k.repo,k.run,k.attempt,job)
      checkConclusion(k.repo,k.run,k.attempt,reported,job)
      const prior=nextConclusions.get(id)
      if(prior!==undefined&&prior!==reported)throw new SemanticReadInvalidated()
      nextConclusions.set(id,reported)
    }
    for(const ref of stage.references){
      const k=ref.pin.key,head=ref.workflow_head
      if(canonical(k.repo)!==canonical(head.repo)||!stage.subject||
        canonical(stage.subject.key)!==canonical(head))throw new SemanticReadInvalidated()
      const id=attemptKey(k.repo,k.run,k.attempt),prior=next.get(id)
      checkHead(k.repo,k.run,k.attempt,head.commit)
      if(prior!==undefined&&prior!==head.commit)throw new SemanticReadInvalidated()
      next.set(id,head.commit)
      addConclusion(ref.pin,ref.conclusion)
    }
    if(stage.observedAttempt)addConclusion(stage.observedAttempt.pin,stage.observedAttempt.conclusion)
    // Commit only after the entire staged fact set is consistent.
    for(const [id,head] of next)heads.set(id,head)
    for(const [id,reported] of nextConclusions)conclusions.set(id,reported)
  }
  const identity=async(value:unknown,admission:IdentityAdmission="required",freshKnownDocumentUse=false,grouped?:GroupIO,
    unavailableDocumentCandidates?:Set<string>):Promise<GitHubCIStage>=>{
    const exact=validateGitHubPin(value)
    const key=canonical(exact??value)
    const candidateDocument=admission==="candidate"&&!grouped&&exact!==undefined&&isDocumentPin(exact)
    if(candidateDocument&&unavailableDocumentCandidates?.has(key)){
      options.budget.check()
      return {subject:null,pin:null,references:[],resources:[],coverage:"unavailable"}
    }
    const prior=admitted.get(key)
    const reauthorizeDocument=freshKnownDocumentUse&&documentaryInput(value)&&knownOriginalInput(object(value))!==undefined
    if(prior&&!reauthorizeDocument){options.budget.check();return prior}
    const headProof=exact?.key.kind==="git-commit"?originalHeadProofs.get(key):undefined
    if(headProof){
      // The original's completed acquisition and current union assertion
      // already included these exact resources. Recheck this use's current
      // route, repository and audience after local containing-unit admission.
      // The consumer still includes them in its actual final native union.
      const {authority,budget}=options
      await authority.assertRoute();budget.check()
      await options.assertRepository?.(exactPin(exact).repository);budget.check()
      try{
        await authority.assertAudience(semanticNativeReadRequest(authority.invocation,headProof.resources))
        budget.check()
      }catch(error){
        budget.signal.throwIfAborted()
        if(admission!=="candidate"||!isRecoverableSemanticReadRefusal(error))throw error
        return {subject:null,pin:null,references:[],resources:[],coverage:"unavailable"}
      }
      admitted.set(key,headProof);return headProof
    }
    if(documentaryInput(value)){
      try{
        const selected=await original(value,"git-blob",undefined,undefined,admission,reauthorizeDocument,grouped)
        admitted.set(key,selected.proof)
        return selected.proof
      }catch(error){
        options.budget.signal.throwIfAborted()
        if(!(error instanceof SourceGap)&&!(admission==="candidate"&&error instanceof SemanticReaderUnavailable&&!(error instanceof SemanticReadInvalidated)))throw error
        // Cancellation, invalidation and terminal budget failure must escape
        // before any negative result can be retained. Changed identity is not
        // a recoverably unavailable exact dependency and is not memoized.
        options.budget.check()
        const coverage=error instanceof SourceGap&&error.status==="changed"?"inconsistent":"unavailable"
        if(candidateDocument&&coverage==="unavailable")unavailableDocumentCandidates?.add(key)
        return {subject:null,pin:null,references:[],resources:[],coverage}
      }
    }
    const acquired=new Map<string,Uint8Array>()
    const stage=await stageGitHubCI(value,options,"identity",undefined,{prior:identityReads,acquired},admission,undefined,grouped)
    if(stage.coverage==="exact"&&stage.pin){
      reconcile(stage)
      // Publish acquired metadata only after the whole exact identity proof
      // succeeds. Never reuse pending, failed or broad collection data.
      if(stage.pin.key.kind==="ci-job"&&stage.observedMembership&&stage.subject){
        const {path,memberCount}=stage.observedMembership
        const bytes=acquired.get(identityReadKey(stage.pin.key.repo,path))
        if(!bytes||!stage.resources.includes(githubResource(exactPin(stage.pin).repository,path,options.authority.invocation.sessionID)))throw new SemanticReadInvalidated()
        exactIdentityMemberships.set(canonical(stage.pin),{subject:stage.subject,path,memberCount,bytes})
      }
      for(const [key,bytes] of acquired)identityReads.set(key,bytes)
      admitted.set(key,stage);admitted.set(canonical(stage.pin),stage)
    }
    return stage
  }
  // Negative documentary qualification belongs to one candidate-selection
  // scan, not every independently bound parent sharing this invocation.
  // Retain only complete validated pin identities, never bytes or grants.
  // Each new scan may independently qualify the required owner; completed
  // positive proofs and all actual accounting still share this invocation.
  const candidateScanIdentity=()=>{
    const unavailableDocumentCandidates=new Set<string>()
    return (value:unknown)=>identity(value,"candidate",false,undefined,unavailableDocumentCandidates)
  }
  const findCommitEvidence=async(value:GitHubCommitPin,pinned?:GitHubCIFrontier,grouped?:GroupIO,completeMembership=false,pairs=FORWARD_ATTEMPT_PAIRS)=>{
    const key=canonical(pinned?[value,pinned]:completeMembership?[value,"complete-membership"]:value),prior=forward.get(key)
    if(prior){options.budget.check();return prior}
    // A fresh unpinned query is the planned owner: its identity (unless an
    // earlier required dependency already established it) and bounded forward
    // window spend the capacity planned for them. A replay is not planned.
    const planned=!pinned&&!grouped
    const spend=<T>(work:()=>Promise<T>)=>planned?options.budget.plannedForward(work):work()
    const proof=await spend(()=>identity(value,"required",false,grouped))
    if(proof.coverage!=="exact"||!proof.subject)return proof
    const acquired=new Map<string,Uint8Array>()
    const stage=await spend(()=>stageGitHubCI(value,options,"forward",proof.subject!,{prior:identityReads,acquired},"required",pinned,grouped,completeMembership,pairs))
    if(pinned&&(!stage.frontier||canonical(stage.frontier)!==canonical(pinned)))throw new SemanticReadInvalidated()
    const result={...stage,resources:Object.freeze([...new Set([...proof.resources,...stage.resources])])}
    if(result.subject&&(result.coverage==="partial"||result.coverage==="exact")){
      reconcile(result)
      // An exact attempt and attempt-specific job identity were established
      // by the actual owner query. This is invocation-local metadata only.
      for(const ref of result.references){
        // A latest attempt derived from the run-list row was not read at its
        // own endpoint, so it is not an admitted exact attempt.
        const k=ref.pin.key
        if(k.kind==="ci-attempt"&&result.frontier?.latest?.some(l=>l.run===k.run&&l.attempt===k.attempt))continue
        const id=canonical(ref.pin),previous=admitted.get(id)
        if(previous&&canonical(previous.subject?.key)!==canonical(result.subject.key))throw new SemanticReadInvalidated()
        if(!previous)admitted.set(id,{subject:result.subject,pin:ref.pin,references:[ref],coverage:"exact",resources:result.resources})
      }
      // Only a whole validated complete membership can serve the exact
      // child. Never retain a short page, runs page, failed or incomplete
      // collection as an exact membership receipt.
      const prefix="/repos/"+exactPin(value).repository
      for(const step of stage.frontier?.steps??[])if(step.kind==="complete-membership"){
        const key=identityReadKey(value.key.repo,prefix+"/actions/runs/"+step.run+"/attempts/"+step.attempt+"/jobs?per_page=100")
        const bytes=acquired.get(key)
        if(!bytes)throw new SemanticReadInvalidated()
        completeMemberships.set(key,{subject:value,step,bytes})
      }
      forward.set(key,result)
    }
    return result
  }
  const resourcesFor=(pin:GitHubResolvedPin)=>admitted.get(canonical(pin))?.resources??[]
  const assertCurrent=async(pin:GitHubResolvedPin)=>{
    const {repository}=exactPin(pin)
    await options.assertRepository?.(repository);options.budget.check()
    if(isDocumentPin(pin)){
      if(!options.assertDocumentCorpus)return gap("unresolved","document-corpus-unavailable","Exact document corpus unavailable.")
      same(await options.assertDocumentCorpus(repository,pin.key.root),pin.key.repo.repository_id)
      options.budget.check()
    }
  }
  /** Exact original is independently selected, not a grant from metadata.
   * Reuse the existing original reader, charging every actual call and
   * assertion to the same invocation. Preserve the existing authorized
   * owner envelope and its digest; never serialize a private ResolvedPin. */
  const originals=new Map<string,{pin:GitHubResolvedPin;subject:GitHubCommitPin|GitHubDocumentPin;representation_sha256:string;value:Record<string,unknown>;resources:readonly string[];proof:GitHubCIStage}>()
  const original=async(value:unknown,representation:string,expectedRevision?:string,expectedHash?:string,admission:IdentityAdmission="required",freshKnownDocumentUse=false,grouped?:GroupIO)=>{
    const {authority,budget}=options
    const input=object(value),known=knownOriginalInput(input)
    const expected=known?undefined:exactPin(input.kind==="pin"&&Object.keys(input).length===3?
      {...object(input.pin),resolution:{kind:"github",locator:input.locator}}:value).pin
    const url=known?.url??expected!.resolution.locator
    const target=locator({kind:"external-ref",id:url,required:true})
    if(!target||target.kind!=="commit"&&target.kind!=="blob"&&target.kind!=="attempt"&&!(target.kind==="job"&&target.attempt!==undefined)||
      representation!==(target.kind==="blob"?"git-blob":target.kind==="job"?"owner-original":"owner-fields")||expected&&expected.representation!==representation||
      target.kind!=="blob"&&(known?.root!==undefined||input.kind==="document"))
      return gap("unsupported","invalid-owner-reference","Unsupported exact semantic source.")
    const documentRoot=target.kind==="blob"?(expected&&isDocumentPin(expected)?expected.key.root:known?.root??""):undefined
    if(target.kind==="blob"&&(!withinDocumentRoot(documentRoot,target.path)||!options.assertDocumentCorpus))
      return gap("unresolved","document-corpus-unavailable","Exact document corpus unavailable.")
    if(expected){
      const previous=originals.get(canonical(expected))
      if(previous){
        if(expectedRevision&&expectedRevision!==previous.pin.revision||expectedHash&&expectedHash!==previous.representation_sha256)
          return gap("changed","source-version-changed","Exact representation changed.")
        budget.check();return previous
      }
    }
    const sourceID=target.kind==="commit"?`/repos/${target.repository}/commit/${target.commit}`:
      target.kind==="blob"?`/repos/${target.repository}/blob/${target.commit}/${target.path}`:
      `/repos/${target.repository}/actions/runs/${target.run}/attempts/${target.attempt}`+(target.kind==="job"?`/jobs/${target.job}`:"")
    const descriptor=externalOriginalDescriptor({kind:"external-ref",id:url,required:true,...(expected||expectedRevision?{revision:expected?.revision??expectedRevision}:{})})
    if(!descriptor||expected&&expectedRevision&&expected.revision!==expectedRevision)return gap("changed","source-version-changed","Exact source revision mismatch.")
    await authority.assertRoute();await options.assertRepository?.(target.repository);budget.check()
    const corpusRepositoryID=documentRoot!==undefined?
      requiredNumber(await options.assertDocumentCorpus!(target.repository,documentRoot)):undefined
    if(corpusRepositoryID!==undefined&&expected)same(corpusRepositoryID,expected.key.repo.repository_id)
    budget.check()
    // An authored known citation following parent replay can consume the
    // completed immutable original, not its prior authorization. Rebuild
    // the exact pin from the currently qualified numeric corpus, full commit,
    // root and path; a different mapping or scope cannot hit this entry.
    if(freshKnownDocumentUse&&known&&target.kind==="blob"&&corpusRepositoryID!==undefined){
      const repo=repoKey(corpusRepositoryID),blob=documents.get(canonical({repo,commit:target.commit,path:target.path}))
      const pin=blob===undefined?undefined:documentPin(target.repository,repo,documentRoot!,target.commit,target.path,blob)
      const previous=pin&&originals.get(canonical(pin))
      if(previous){
        if(expectedRevision!==undefined&&expectedRevision!==previous.pin.revision||expectedHash!==undefined&&expectedHash!==previous.representation_sha256)
          return gap("changed","source-version-changed","Exact representation changed.")
        const req=semanticNativeReadRequest(authority.invocation,previous.resources)
        let denied=false
        await budget.permission(req.resources,"common",0,()=>authority.assertAudience(req),async()=>{
          try{await authority.assertNative(req)}catch(error){
            budget.signal.throwIfAborted()
            if(!isRecoverableSemanticReadRefusal(error))throw error
            denied=true
          }
        })
        if(denied)return gap("unresolved","source-owner-unavailable","Exact document unavailable.")
        budget.check();return previous
      }
    }
    const resources=new Set<string>(),transport=options.transport??githubCLITransport()
    const reusable=new Map<string,Uint8Array>(),reuseResources=new Set<string>()
    let reuseCompleteMembership=false,reuseAuthorized=false,treeDepth=0
    // Original resolution can consume already admitted exact metadata
    // instead of reacquiring the same source past its eight-call cap.
    // Always re-query repository and exact attempt, including the head
    // consistency check, before obtaining any job log. Broad forward
    // collection responses never populate this exact-metadata cache.
    if(expected&&target.kind!=="blob"){
      const prefix="/repos/"+target.repository,repo=expected.key.repo
      const head=target.kind==="commit"?target.commit:heads.get(attemptKey(repo,target.run,requiredNumber(target.attempt)))
      const membershipPath=target.kind==="job"?prefix+"/actions/runs/"+target.run+"/attempts/"+target.attempt+"/jobs?per_page=100":undefined
      const complete=membershipPath?completeMemberships.get(identityReadKey(repo,membershipPath)):undefined
      reuseCompleteMembership=!!complete&&complete.subject.key.commit===head&&canonical(complete.subject.key.repo)===canonical(repo)
      const paths=[...(head?[prefix+"/git/commits/"+head]:[]),
        ...(target.kind==="job"?[...(!reuseCompleteMembership?[prefix+"/actions/jobs/"+target.job]:[]),membershipPath!]:[])]
      for(const path of paths){
        const bytes=reuseCompleteMembership&&path===membershipPath?complete!.bytes:identityReads.get(identityReadKey(repo,path))
        if(bytes){reusable.set(path,bytes);reuseResources.add(githubResource(target.repository,path,authority.invocation.sessionID))}
      }
    }
    const result=await resolveExternalOriginal({...descriptor,source:{...descriptor.source,id:url},recipient_session_id:authority.invocation.sessionID,purpose:"inspect"},{
      directory:options.directory,signal:budget.signal,semanticExact:true,expectedRepositoryID:corpusRepositoryID??expected?.key.repo.repository_id,
      ...(expected&&isDocumentPin(expected)?{expectedBlobID:expected.key.blob}:{}),assertSemanticHead:checkHead,assertSemanticConclusion:checkConclusion,
      visitSemanticMember:()=>budget.preflight(0,1),
      authorize:async (selected,phase)=>{
        if(!selected.length)return
        if(grouped){
          if(target.kind!=="blob"||admission!=="required")throw new SemanticReadInvalidated()
          if(phase==="revalidate")await grouped.decide(selected)
          for(const resource of selected)resources.add(resource)
          return
        }
        const req=semanticNativeReadRequest(authority.invocation,selected)
        if(phase==="acquire"&&selected.length===1&&reuseResources.has(selected[0]!)){
          if(reuseCompleteMembership){
            // The fresh repository, direct job and exact attempt have
            // qualified before this complete membership and immutable head
            // metadata can be consumed by the child. This is one current
            // native decision over the exact metadata resources, not a grant
            // from the parent or a substitution of a short-page endpoint.
            if(!reuseAuthorized){
              const current=semanticNativeReadRequest(authority.invocation,[...reuseResources])
              await budget.permission(current.resources,"common",0,()=>authority.assertAudience(current),()=>authority.assertNative(current))
              reuseAuthorized=true
            }
            budget.check()
          }else{await authority.assertAudience(req);budget.check()}
        }else if(target.kind==="blob"){
          // An uncached required endpoint must have shared acquisition
          // capacity before any audience/native authorization can refuse it.
          // Final union revalidation acquires no bytes and remains legal
          // when the last permitted owner call has already completed.
          if(phase==="acquire")budget.requireExternalStage(sourceID)
          let denied=false
          const allowed=await budget.permission(req.resources,"common",0,()=>authority.assertAudience(req),async()=>{
            try{await authority.assertNative(req)}catch(error){
              budget.signal.throwIfAborted()
              if(!isRecoverableSemanticReadRefusal(error))throw error
              denied=true
            }
          },admission==="candidate")
          if(!allowed||denied)return gap("unresolved","source-owner-unavailable","Exact document unavailable.")
        }else{
          if(phase==="acquire")budget.requireExternalStage(sourceID)
          await budget.permission(req.resources,"common",0,()=>authority.assertAudience(req),()=>authority.assertNative(req))
        }
        for(const resource of selected)resources.add(resource)
      },
      transport:async(path,transportOptions)=>{
        if(grouped){
          const phase=path==="/repos/"+target.repository?0:path.includes("/git/commits/")?1:path.includes("/git/trees/")?2+treeDepth++:2+treeDepth
          return (await grouped.read([{path,maxBytes:transportOptions.maxBytes}],phase))[0]!
        }
        const cached=reusable.get(path)
        if(cached){budget.check();return {status:200,body:cached}}
        if(target.kind==="blob"){
          const acquired=await budget.external<{response:{status:number;body:Uint8Array}}|{error:SourceGap}>(sourceID,"api",async bound=>{
            try{
              const response=await transport(path,{...transportOptions,...bound,maxBytes:Math.min(bound.maxBytes,transportOptions.maxBytes)})
              return {value:{response},bytes:response.body.byteLength}
            }catch(error){
              bound.signal.throwIfAborted()
              if(!(error instanceof SourceGap))throw error
              return {value:{error},bytes:bound.maxBytes}
            }
          })
          if("error" in acquired)throw acquired.error
          return acquired.response
        }
        return budget.external(sourceID,path.endsWith("/logs")?"original":"api",async bound=>{
          const response=await transport(path,{...transportOptions,...bound,maxBytes:Math.min(bound.maxBytes,transportOptions.maxBytes)})
          return {value:response,bytes:response.body.byteLength}
        })
      }
    })
    if(result.status!=="available"||!result.value)return gap(result.status==="changed"?"changed":"unresolved","source-owner-unavailable","Exact original unavailable.")
    const owner=object(result.value.owner),repo=repoKey(requiredNumber(owner.repository_id)),body=object(result.value.original)
    if(target.kind==="blob"){
      const selected=documentPin(target.repository,repo,documentRoot!,target.commit,target.path,oid(body.blob_sha))
      same(body.path,target.path);same(body.commit_sha,target.commit);same(selected.revision,result.source.revision)
      if(expected)same(canonical(selected),canonical(expected))
      const representation_sha256=result.source.sha256
      if(!representation_sha256||digest(result.value,new ProcessingBudget(EXTERNAL_ORIGINAL_LIMITS.responseBytes,100000))!==representation_sha256||
        expectedHash!==undefined&&expectedHash!==representation_sha256)return gap("changed","source-version-changed","Exact representation changed.")
      const documentIdentity=canonical({repo,commit:target.commit,path:target.path})
      const priorBlob=documents.get(documentIdentity)
      if(priorBlob!==undefined&&priorBlob!==selected.key.blob)throw new SemanticReadInvalidated()
      documents.set(documentIdentity,selected.key.blob)
      const proof:GitHubCIStage={subject:null,pin:selected,references:[],coverage:"exact",resources:Object.freeze([...resources])}
      const exact={pin:selected,subject:selected,representation_sha256,value:result.value,resources:proof.resources,proof}
      admitted.set(canonical(selected),proof);originals.set(canonical(selected),exact);return exact
    }
    const selected=target.kind==="commit"?commitPin(target.repository,repo,target.commit):ciPin(target.repository,repo,target.run,requiredNumber(target.attempt),target.kind==="job"?target.job:undefined)
    same(selected.revision,result.source.revision)
    if(expected)same(canonical(selected),canonical(expected))
    const subject=target.kind==="commit"?commitPin(target.repository,repo,target.commit):
      commitPin(target.repository,repo,oid(target.kind==="job"?object(body.run).workflow_head_sha:body.workflow_head_sha))
    const representation_sha256=result.source.sha256
    if(!representation_sha256||digest(result.value,new ProcessingBudget(EXTERNAL_ORIGINAL_LIMITS.responseBytes,100000))!==representation_sha256)return gap("changed","source-version-changed","Exact representation digest mismatch.")
    if(expectedHash!==undefined&&expectedHash!==representation_sha256)return gap("changed","source-version-changed","Exact representation changed.")
    const proof:GitHubCIStage={subject,pin:selected,coverage:"exact",resources:Object.freeze([...resources]),
      ...(target.kind==="job"?{observedAttempt:{pin:ciPin(target.repository,repo,target.run,requiredNumber(target.attempt)),conclusion:conclusion(object(body.run).conclusion)}}:{}),
      references:selected.key.kind==="git-commit"?[]:[{
      pin:selected as GitHubCIPin,workflow_head:subject.key,head_repository:repo,
      conclusion:conclusion(target.kind==="job"?object(body.job).conclusion:body.conclusion),basis:target.kind==="job"?[subject,ciPin(target.repository,repo,target.run,requiredNumber(target.attempt)),selected]:[subject,selected],qualification:"owner-established"}]}
    reconcile(proof)
    if(selected.key.kind!=="git-commit"){
      const prefix="/repos/"+target.repository
      const headResources=Object.freeze([githubResource(target.repository,prefix,authority.invocation.sessionID),
        githubResource(target.repository,prefix+"/git/commits/"+subject.key.commit,authority.invocation.sessionID)])
      // Only the exact successful original, not a partial collection or a
      // failed original, can establish this already validated subject.
      if(!headResources.every(resource=>resources.has(resource)))throw new SemanticReadInvalidated()
      originalHeadProofs.set(canonical(subject),{subject,pin:subject,references:[],resources:headResources,coverage:"exact"})
    }
    admitted.set(canonical(selected),proof)
    const exact={pin:selected,subject,representation_sha256,value:result.value,resources:proof.resources,proof}
    originals.set(canonical(selected),exact);return exact
  }
  // Continuity is optional and only considered over already admitted exact
  // material. No search for an undisclosed endpoint, no rename heuristic,
  // and no additional external transport. Both endpoint originals have
  // already passed the Git tree/blob and numeric repository checks.
  const continuities=new Map<string,DocumentContinuity|undefined>()
  const rechecks:Array<()=>Promise<void>>=[]
  const qualifyContinuity=async(old:GitHubDocumentPin,next:GitHubDocumentPin,basis:GitHubCommitPin)=>{
    const {budget}=options,owner=options.qualifyDocumentContinuity
    if(!owner)return
    budget.check()
    const key=canonical([old,next,basis])
    if(continuities.has(key))return continuities.get(key)
    if(canonical(old.key.repo)!==canonical(next.key.repo)||canonical(old.key.repo)!==canonical(basis.key.repo)||
      old.key.root!==next.key.root||old.key.commit===next.key.commit||next.key.commit!==basis.key.commit||
      !originals.has(canonical(old))||!originals.has(canonical(next))||!admitted.has(canonical(basis)))return
    const parsed=exactPin(basis),path="/repos/"+parsed.repository+"/git/commits/"+basis.key.commit
    const metadata=identityReads.get(identityReadKey(basis.key.repo,path))
    // For the bounded direct-change case require the actual owner response,
    // including its parent and explicit change description. A hash or
    // author-supplied description alone is insufficient.
    const value=metadata?object(JSON.parse(decode(metadata))):originals.get(canonical(basis))?.value.original
    if(!value)return
    const commit=object(value),parents=commit.parents
    const nextOriginal=object(originals.get(canonical(next))!.value.original)
    const receiptTree=commit.tree===undefined?commit.tree_sha:object(commit.tree).sha
    if(receiptTree!==nextOriginal.tree_sha)throw new SemanticReadInvalidated()
    if((commit.sha??commit.commit_sha)!==basis.key.commit||!Array.isArray(parents)||parents.length!==1||
      (object(parents[0]).sha??object(parents[0]).commit_sha)!==old.key.commit||typeof commit.message!=="string")return
    const evidence:DocumentContinuityEvidence=Object.freeze({old,next,basis,changeMessage:commit.message})
    // Optional qualification may leave an independently useful exact
    // source available. A previously bound positive proof must requalify.
    // Chosen from the decision view; paid from the spend view (sticky on shortfall).
    if(!budget.canOptional(2))return
    let scope:string|undefined
    await budget.optionalDecision(async()=>{
      try{scope=await owner(evidence)}
      catch(error){if(!(error instanceof SemanticReaderUnavailable)||error instanceof SemanticReadInvalidated)throw error}
    })
    budget.check()
    if(scope===undefined){continuities.set(key,undefined);return}
    if(typeof scope!=="string"||!scope.trim()||scope.length>1000)throw new SemanticReadInvalidated()
    const fact:DocumentContinuity=Object.freeze({old,next,basis,scope})
    const permit=budget.reservePermit()
    rechecks.push(async()=>{await permit(async()=>{
      if(await owner(evidence)!==fact.scope)throw new SemanticReadInvalidated()
    });budget.check()})
    continuities.set(key,fact);return fact
  }
  const revalidateContinuity=async()=>{for(const check of rechecks)await check()}
  type PinnedForward=Readonly<{subject:GitHubCommitPin;frontier:GitHubCIFrontier;digest:string}>
  // Only a previously published indivisible local closure may select this
  // schedule. Other owner combinations retain their established reader.
  const supportsPinnedGroup=(pins:readonly GitHubResolvedPin[],proofs:readonly PinnedForward[])=>{
    if(!pins.some(isDocumentPin)||!pins.some(p=>p.key.kind==="git-commit")||!proofs.length&&!pins.some(p=>p.key.kind==="ci-job"||p.key.kind==="ci-attempt"))return false
    const parsed=pins.map(exactPin),owner=parsed[0]
    return !!owner&&parsed.every(p=>p.repository===owner.repository&&canonical(p.pin.key.repo)===canonical(owner.pin.key.repo))&&
      proofs.every(p=>pins.some(pin=>canonical(pin)===canonical(p.subject))&&validCIFrontier(p.frontier))
  }
  /** Plan the existing pinned group's acquisition phases from admitted exact
   * paths and the proposed bound frontier. No transport, permission, or
   * speculative path discovery occurs. The plan charges each participating
   * source even when a same-phase acquisition is shared. */
  const planPinnedGroup=(pins:readonly GitHubResolvedPin[],proofs:readonly PinnedForward[]):FutureReadWork|undefined=>{
    if(!supportsPinnedGroup(pins,proofs))return
    const repository=exactPin(pins[0]!).repository,prefix="/repos/"+repository
    const resource=(path:string)=>githubResource(repository,path,options.authority.invocation.sessionID)
    type PlannedStage={order:number;resources:readonly string[];acquire:boolean}
    const lanes:{source:string;stages:PlannedStage[]}[]=[]
    const commitHeads=new Set(pins.flatMap(p=>p.key.kind==="git-commit"?[p.key.commit]:[]))
    for(const pin of pins){
      const k=pin.key
      const source=k.kind==="git-document"?prefix+"/blob/"+k.commit+"/"+k.path:k.kind==="git-commit"?prefix+"/commit/"+k.commit:
        prefix+"/actions/runs/"+k.run+"/attempts/"+k.attempt+(k.kind==="ci-job"?"/jobs/"+k.job:"")
      const stages:PlannedStage[]=[]
      const read=(order:number,...paths:string[])=>{if(paths.length)stages.push({order,resources:paths.map(resource),acquire:true})}
      if(k.kind==="git-document"){
        const actual=resourcesFor(pin)
        // Each immutable tree step contributes one actual endpoint in order.
        // Do not extrapolate a chain from path depth alone.
        if(actual.length!==3+k.path.split("/").length||actual[0]!==resource(prefix)||
          actual[1]!==resource(prefix+"/git/commits/"+k.commit)||
          actual.at(-1)!==resource(prefix+"/git/blobs/"+k.blob))return
        for(const [order,r] of actual.entries())stages.push({order,resources:[r],acquire:true})
        stages.push({order:Infinity,resources:actual,acquire:false})
      }else if(k.kind==="git-commit"){
        read(0,prefix);read(1,prefix+"/git/commits/"+k.commit)
        for(const {frontier} of proofs.filter(p=>canonical(p.subject)===canonical(pin))){
          read(2,prefix+"/actions/runs?head_sha="+k.commit+"&per_page=10&page=1")
          const attemptPath=(step:CIFrontierStep)=>prefix+"/actions/runs/"+step.run+"/attempts/"+step.attempt
          read(3,...frontier.steps.filter(step=>step.kind==="attempt").map(attemptPath))
          read(4,...frontier.steps.filter(step=>step.kind!=="attempt").map(step=>attemptPath(step)+"/jobs?"+(step.kind==="complete-membership"?"per_page=100":"per_page=10&page=1")))
        }
      }else{
        const head=heads.get(attemptKey(k.repo,k.run,k.attempt))
        if(!head)return
        const attempt=prefix+"/actions/runs/"+k.run+"/attempts/"+k.attempt
        read(0,prefix);read(3,attempt)
        if(k.kind==="ci-job"){read(4,attempt+"/jobs?per_page=100");read(5,prefix+"/actions/jobs/"+k.job)}
        // The base commit lanes complete before any CI attempt lane. Other
        // possible immutable-head reuse is conservatively charged in full.
        if(!commitHeads.has(head))read(1,prefix+"/git/commits/"+head)
      }
      lanes.push({source,stages})
    }
    const decisions:string[][]=[],exactCalls=new Map<string,number>()
    let ownerCalls=0
    while(lanes.some(l=>l.stages.length)){
      const order=Math.min(...lanes.flatMap(l=>l.stages.length?[l.stages[0]!.order]:[]))
      const resources=new Set<string>(),acquisitions=new Map<string,Set<string>>()
      for(const lane of lanes){
        if(lane.stages[0]?.order!==order)continue
        const stage=lane.stages.shift()!
        for(const r of stage.resources){
          resources.add(r)
          if(stage.acquire){
            const sources=acquisitions.get(r)??new Set<string>()
            sources.add(lane.source);acquisitions.set(r,sources)
          }
        }
      }
      decisions.push([...resources]);ownerCalls+=acquisitions.size
      for(const sources of acquisitions.values())for(const source of sources)
        exactCalls.set(source,(exactCalls.get(source)??0)+1)
    }
    return {decisions,ownerCalls,exactCalls}
  }
  /** The job child still obtains fresh repository/attempt authority and
   * the complete selected original. Count only metadata reuse established
   * by the bound parent, never an unrelated optional acquisition. */
  const planJobChild=(pin:GitHubResolvedPin,parentResources:readonly string[],proofs:readonly PinnedForward[],
    identityPins:readonly GitHubResolvedPin[],boundOriginal:boolean):{work:FutureReadWork;resources:readonly string[];memberVisits:number}|undefined=>{
    const k=pin.key
    if(k.kind!=="ci-job")return
    if(boundOriginal){
      const resources=originals.get(canonical(pin))?.resources
      if(resources&&resources.every(r=>parentResources.includes(r)))return {resources,memberVisits:0,work:{decisions:[],ownerCalls:0,exactCalls:new Map()}}
      return
    }
    const head=heads.get(attemptKey(k.repo,k.run,k.attempt))
    if(!head)return
    const repository=exactPin(pin).repository,prefix="/repos/"+repository,attempt=prefix+"/actions/runs/"+k.run+"/attempts/"+k.attempt
    const job=prefix+"/actions/jobs/"+k.job,member=attempt+"/jobs?per_page=100",commit=prefix+"/git/commits/"+head,log=job+"/logs"
    const resource=(path:string)=>githubResource(repository,path,options.authority.invocation.sessionID)
    const bound=(path:string)=>parentResources.includes(resource(path))
    const completeStep=proofs.filter(p=>p.subject.key.commit===head&&canonical(p.subject.key.repo)===canonical(k.repo))
      .flatMap(p=>p.frontier.steps).find((step):step is Extract<CIFrontierStep,{kind:"complete-membership"}>=>
        step.kind==="complete-membership"&&step.run===k.run&&step.attempt===k.attempt)
    const complete=!!completeStep&&bound(member)
    const exactJob=identityPins.some(p=>canonical(p)===canonical(pin))&&bound(job)&&bound(member)
    const exactHead=identityPins.some(p=>p.key.kind==="git-commit"&&p.key.commit===head&&canonical(p.key.repo)===canonical(k.repo))||
      proofs.some(p=>p.subject.key.commit===head&&canonical(p.subject.key.repo)===canonical(k.repo))||exactJob
    const hasMetadata=(path:string)=>bound(path)&&identityReads.has(identityReadKey(k.repo,path))
    const reuse=new Set<string>()
    if(exactHead&&hasMetadata(commit))reuse.add(commit)
    if(complete||exactJob&&hasMetadata(member))reuse.add(member)
    if(!complete&&exactJob&&hasMetadata(job))reuse.add(job)
    const paths=[prefix,job,attempt,member,commit,log],fresh=paths.filter(path=>!reuse.has(path))
    const decisions=fresh.map(path=>[resource(path)])
    if(complete&&reuse.size)decisions.push([...reuse].map(resource))
    const resources=paths.map(resource)
    decisions.push(resources)
    // A retained exact job has already validated every member. Count only
    // the complete bytes this bound identity will actually reuse, never a
    // short page or an unrelated/replaced identity receipt. Replay still
    // re-establishes current membership and charges every actual visit.
    const exactMembership=exactJob&&reuse.has(member)?exactIdentityMemberships.get(canonical(pin)):undefined
    const exactMemberVisits=exactMembership&&exactMembership.path===member&&
      exactMembership.subject.key.commit===head&&canonical(exactMembership.subject.key.repo)===canonical(k.repo)&&
      exactMembership.bytes===identityReads.get(identityReadKey(k.repo,member))?exactMembership.memberCount:100
    return {resources,memberVisits:complete?completeStep!.totalCount:exactMemberVisits,work:{decisions,ownerCalls:fresh.length,exactCalls:new Map([[attempt+"/jobs/"+k.job,fresh.length]])}}
  }
  const replayPinnedGroup=async(pins:readonly GitHubResolvedPin[],proofs:readonly PinnedForward[])=>{
    if(!supportsPinnedGroup(pins,proofs))throw new SemanticReadInvalidated()
    const repository=exactPin(pins[0]!).repository,prefix="/repos/"+repository
    const lanes:GroupLane[]=pins.map(pin=>{
      const key=pin.key
      const sourceID=key.kind==="git-document"?prefix+"/blob/"+key.commit+"/"+key.path:key.kind==="git-commit"?prefix+"/commit/"+key.commit:
        prefix+"/actions/runs/"+key.run+"/attempts/"+key.attempt+(key.kind==="ci-job"?"/jobs/"+key.job:"")
      return {sourceID,run:async io=>{
        const stage=await identity(pin,"required",false,io)
        if(stage.coverage!=="exact"||!stage.pin||canonical(stage.pin)!==canonical(pin))throw new SemanticReadInvalidated()
        for(const proof of proofs.filter(p=>canonical(p.subject)===canonical(pin))){
          const replayed=await findCommitEvidence(proof.subject,proof.frontier,io)
          if(!replayed.subject||replayed.coverage!=="partial"||digest(replayed.references)!==proof.digest)throw new SemanticReadInvalidated()
        }
      }}
    })
    await groupedOwnerStages(options,repository,lanes)
  }
  return {identity:(value:unknown,admission?:IdentityAdmission)=>identity(value,admission),candidateScanIdentity,supportsPinnedGroup,planPinnedGroup,planJobChild,replayPinnedGroup,recordKnownIdentity:(value:unknown)=>identity(value,"required",true),findCommitEvidence:(value:GitHubCommitPin,pinned?:GitHubCIFrontier,completeMembership=false,pairs=FORWARD_ATTEMPT_PAIRS)=>findCommitEvidence(value,pinned,undefined,completeMembership,pairs),identityAdmitted:(value:unknown)=>{const exact=validateGitHubPin(value);return exact!==undefined&&admitted.has(canonical(exact))},
    assertCurrent,resourcesFor,original:(value:unknown,representation:string,expectedRevision?:string,expectedHash?:string)=>original(value,representation,expectedRevision,expectedHash),
    qualifyContinuity,revalidateContinuity}
}
export type GitHubSemanticAccess=ReturnType<typeof githubSemanticAccess>
