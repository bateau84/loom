import { expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { createServer } from "node:http"
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { EXTERNAL_ORIGINAL_LIMITS, externalOriginalDescriptor, resolveExternalOriginal,
  type ExternalOriginalTransport, stageGitHubCommitEvidence, stageGitHubWorkflowHead, githubSemanticAccess, validCIFrontier } from "../src/external-originals.js"
import { SemanticReadInvalidated } from "../src/semantic-reader.js"
import { digest } from "../src/model.js"
import { SemanticReadBudget, SEMANTIC_READ_LIMITS } from "../src/semantic-read-budget.js"
import type { NativeReadRequest } from "../src/semantic-domain.js"
import type { RetrospectiveSourceRequest } from "../src/retrospective-populations.js"

const repository = "bateau84/loom", prefix = `/repos/${repository}`, commit = "a".repeat(40), tree = "b".repeat(40)
const buffer = (value: unknown) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value))
const hash = (value: Uint8Array) => createHash("sha256").update(value).digest("hex")
const request = (path: string): RetrospectiveSourceRequest => {
  const source = { kind: "external-ref", id: `https://github.com/${repository}/${path}`, required: true }
  return { ...externalOriginalDescriptor(source)!, recipient_session_id: "researcher", purpose: "inspect" }
}
function fixture() {
  const routes = new Map<string, { status: number; body: Uint8Array }>(), calls: string[] = [], grants: string[][] = []
  const set = (path: string, value: unknown, status = 200) => routes.set(prefix + path, { status, body: buffer(value) })
  set("", { id: 42, full_name: repository })
  set(`/git/commits/${commit}`, { sha: commit, tree: { sha: tree }, message: "Control ordering in both subtests\n",
    author: { name: "Controlled engineer", email: "fixture@example.test", date: "2026-01-01T00:00:00Z" },
    committer: { name: "Controlled engineer", email: "fixture@example.test", date: "2026-01-01T00:00:00Z" }, parents: [] })
  const source = Buffer.from("\ufefffunc TestFreshness(t *testing.T) {\n  // original corrected test bytes\n}\n")
  const blob = createHash("sha1").update(`blob ${source.length}\0`).update(source).digest("hex")
  set(`/git/trees/${tree}`, { sha: tree, truncated: false, tree: [{ path: "restore_test.go", mode: "100644", type: "blob", sha: blob, size: source.length }] })
  set(`/git/blobs/${blob}`, { sha: blob, size: source.length, encoding: "base64", content: source.toString("base64") })
  for (const attempt of [1, 2]) {
    set(`/actions/runs/100/attempts/${attempt}`, { id: 100, run_attempt: attempt, head_sha: commit,
      repository: { full_name: repository }, status: "completed", conclusion: attempt === 1 ? "failure" : "success", workflow_id: 7 })
    set(`/actions/jobs/${10 + attempt}`, { id: 10 + attempt, run_id: 100, run_attempt: attempt, head_sha: "c".repeat(40),
      status: "completed", conclusion: attempt === 1 ? "failure" : "success", name: "test", steps: [] })
    set(`/actions/jobs/${10 + attempt}/logs`, `attempt ${attempt}; expected refresh=true, observed ${attempt === 1 ? "false" : "true"}\n`)
  }
  const archive = Buffer.from("504b0506000000000000000000000000000000000000", "hex")
  set("/actions/artifacts/501", { id: 501, name: "go-test-events", expired: false, size_in_bytes: archive.length,
    digest: `sha256:${hash(archive)}`, workflow_run: { id: 100, repository_id: 42, head_sha: commit } })
  routes.set(prefix + "/actions/artifacts/501/zip", { status: 200, body: archive })
  const transport: ExternalOriginalTransport = async path => {
    calls.push(path)
    const result = routes.get(path)
    if (!result) throw new Error("Unexpected fixture endpoint: " + path)
    return result
  }
  const options = { directory: "/tmp", signal: new AbortController().signal,
    authorize: async (resources: string[]) => { grants.push(resources) }, transport }
  return { routes, calls, grants, set, options, source, blob, archive }
}

test("strict source grammar rejects arbitrary URLs, mutable refs, quoted SHAs and latest attempts before transport", () => {
  for (const id of [commit, `https://example.test/${repository}/commit/${commit}`, `https://github.com/${repository}/commit/main`,
    `https://github.com/${repository}/commit/${commit.slice(0,8)}`, `https://github.com/${repository}/commit/${commit}?token=hidden`,
    `https://github.com/${repository}/blob/${commit}/../secret`, `https://github.com/${repository}/blob/${commit}/%2e%2e/secret`,
    `https://github.com/${repository}/actions/runs/100`, `https://github.com/${repository}/actions/runs/100/job/0`,
    `https://github.com/${repository}/actions/runs/100/attempts/0`, `https://github.com/${repository}/actions/runs/9007199254740993/attempts/1`])
    expect(externalOriginalDescriptor({ kind: "external-ref", id, required: true })).toBeUndefined()
  expect(externalOriginalDescriptor({ ...request(`commit/${commit}`).source, session_id: "wrong-session" })).toBeUndefined()
  expect(externalOriginalDescriptor(request(`commit/${commit}`).source)?.source_store_id).toMatch(/^github-[0-9a-f]{64}$/)
})

test("commit resolution preserves distinct commit/tree identities and explicitly labels its original-field projection", async () => {
  const f = fixture(), result = await resolveExternalOriginal(request(`commit/${commit}`), f.options)
  expect(result.status).toBe("available")
  expect(result.value?.owner).toEqual({ host: "github.com", repository, repository_id: 42 })
  expect(result.value?.original).toMatchObject({ commit_sha: commit, tree_sha: tree, message: "Control ordering in both subtests\n" })
  expect(result.source.revision).toBe(`commit:${commit}`)
  expect(result.source.sha256).toMatch(/^[0-9a-f]{64}$/)
  expect(f.grants.at(-1)).toHaveLength(2)
  expect(f.grants.flat().every(resource => resource.endsWith(":recipient:researcher"))).toBe(true)
})

test("exact Git tree and verified blob return the original correction bytes, including the UTF-8 BOM", async () => {
  const f = fixture(), result = await resolveExternalOriginal(request(`blob/${commit}/restore_test.go`), f.options)
  expect(result.status).toBe("available")
  expect(result.value?.original).toMatchObject({ commit_sha: commit, tree_sha: tree, blob_sha: f.blob,
    encoding: "utf8", content: f.source.toString("utf8"), content_sha256: hash(f.source), byte_length: f.source.length })
  expect(f.calls.some(path => path.includes("/contents/"))).toBe(false)
  f.set(`/git/blobs/${f.blob}`, { sha: f.blob, size: f.source.length, encoding: "base64", content: Buffer.alloc(f.source.length, 65).toString("base64") })
  const changed = await resolveExternalOriginal(request(`blob/${commit}/restore_test.go`), f.options)
  expect(changed).toMatchObject({ status: "changed", gap: { code: "source-identity-mismatch" } })
  expect(changed.value).toBeUndefined()
})

test("symlinks, incomplete trees, missing paths and malformed original encodings do not become file originals", async () => {
  const f = fixture(), selected = request(`blob/${commit}/restore_test.go`)
  f.set(`/git/trees/${tree}`, { sha: tree, truncated: false, tree: [{ path: "restore_test.go", mode: "120000", type: "blob", sha: f.blob }] })
  expect(await resolveExternalOriginal(selected, f.options)).toMatchObject({ status: "unsupported" })
  f.set(`/git/trees/${tree}`, { sha: tree, truncated: true, tree: [] })
  expect(await resolveExternalOriginal(selected, f.options)).toMatchObject({ status: "unresolved", gap: { code: "incomplete-git-tree" } })
  f.set(`/git/trees/${tree}`, { sha: tree, truncated: false, tree: [] })
  expect(await resolveExternalOriginal(selected, f.options)).toMatchObject({ status: "missing", gap: { code: "git-path-missing" } })
  f.set(`/git/trees/${tree}`, { sha: tree, truncated: false, tree: [{ path: "restore_test.go", mode: "100644", type: "blob", sha: f.blob }] })
  f.set(`/git/blobs/${f.blob}`, { sha: f.blob, size: 1, encoding: "base64", content: "!!invalid" })
  expect(await resolveExternalOriginal(selected, f.options)).toMatchObject({ status: "unresolved", gap: { code: "invalid-original-encoding" } })
})

test("failed CI attempt remains independently retrievable from unchanged-code successful rerun", async () => {
  const f = fixture()
  const first = await resolveExternalOriginal(request("actions/runs/100/attempts/1/jobs/11"), f.options)
  const second = await resolveExternalOriginal(request("actions/runs/100/attempts/2/jobs/12"), f.options)
  expect(first.status).toBe("available"); expect(second.status).toBe("available")
  expect(first.value?.original).toMatchObject({ run: { run_attempt: 1, workflow_head_sha: commit, conclusion: "failure" },
    job: { job_id: 11, workflow_head_sha: "c".repeat(40) }, log: { content: "attempt 1; expected refresh=true, observed false\n" } })
  expect(second.value?.original).toMatchObject({ run: { run_attempt: 2, workflow_head_sha: commit, conclusion: "success" } })
  expect(first.source.sha256).not.toBe(second.source.sha256)
  expect(f.calls.some(path => path === prefix + "/actions/runs/100" || path === prefix + "/actions/runs/100/jobs")).toBe(false)
  const original = first.value?.original as { job: Record<string, unknown> }
  expect(original.job.tested_revision).toContain("unknown")
})

test("substituting a later attempt or its job is rejected before any log content is released", async () => {
  const f = fixture()
  f.set("/actions/runs/100/attempts/1", { id: 100, run_attempt: 2, head_sha: commit, status: "completed", conclusion: "success" })
  const attempt = await resolveExternalOriginal(request("actions/runs/100/attempts/1"), f.options)
  expect(attempt.status).toBe("changed"); expect(attempt.value).toBeUndefined()
  const clean = fixture()
  const job = await resolveExternalOriginal(request("actions/runs/100/attempts/1/jobs/12"), clean.options)
  expect(job.status).toBe("changed"); expect(job.value).toBeUndefined()
  expect(clean.calls.some(path => path.endsWith("/logs"))).toBe(false)
})

test("canonical GitHub job links resolve and pin the exact owner-established attempt", async () => {
  const f = fixture(), selected = request("actions/runs/100/job/11")
  const result = await resolveExternalOriginal(selected, f.options)
  expect(result.status).toBe("available")
  expect(result.source.id).toBe(selected.source.id)
  expect(result.source.revision).toBe("run:100:attempt:1:job:11")
  expect(result.value?.original).toMatchObject({ run: { run_id: 100, run_attempt: 1, conclusion: "failure" },
    job: { job_id: 11, run_id: 100, run_attempt: 1 }, log: { content: "attempt 1; expected refresh=true, observed false\n" } })
  expect(f.calls).toContain(prefix + "/actions/runs/100/attempts/1")
  expect(f.calls).not.toContain(prefix + "/actions/runs/100")
})

test("canonical job links with missing or invalid attempt metadata do not consult latest-run data", async () => {
  for (const run_attempt of [undefined, 0, -1, "1", 1.5]) {
    const f = fixture()
    f.set("/actions/jobs/11", { id: 11, run_id: 100, run_attempt, head_sha: commit, status: "completed", conclusion: "failure" })
    const result = await resolveExternalOriginal(request("actions/runs/100/job/11"), f.options)
    expect(result).toMatchObject({ status: "unresolved", gap: { code: "job-attempt-unavailable" } })
    expect(result.value).toBeUndefined()
    expect(f.calls).toEqual([prefix, prefix + "/actions/jobs/11"])
  }
})

test("a frozen canonical job link cannot acquire a later attempt from changed owner metadata", async () => {
  const f = fixture(), selected = request("actions/runs/100/job/11")
  const original = await resolveExternalOriginal(selected, f.options)
  expect(original.status).toBe("available")
  f.calls.length = 0
  f.set("/actions/jobs/11", { id: 11, run_id: 100, run_attempt: 2, head_sha: commit, status: "completed", conclusion: "success" })
  const result = await resolveExternalOriginal({ ...selected, source: original.source }, f.options)
  expect(result).toMatchObject({ status: "changed", gap: { code: "source-identity-mismatch" } })
  expect(result.value).toBeUndefined()
  expect(f.calls).toEqual([prefix, prefix + "/actions/jobs/11"])
})

test("new preview descriptors canonicalize job URL and repository case aliases without losing an explicit attempt assertion", async () => {
  const f = fixture(), normal = request("actions/runs/100/job/11"), explicit = request("actions/runs/100/attempts/1/jobs/11")
  const mixed = externalOriginalDescriptor({ kind: "external-ref", id: "https://github.com/Bateau84/Loom/actions/runs/100/attempts/1/jobs/11", required: true })!
  expect(explicit.source.id).toBe(normal.source.id)
  expect(explicit.source.revision).toBe("run:100:attempt:1:job:11")
  expect(mixed).toEqual({ source_store_id: explicit.source_store_id, permitted_view: explicit.permitted_view, source: explicit.source })
  const original = await resolveExternalOriginal(normal, f.options), alias = await resolveExternalOriginal(explicit, f.options)
  expect(original.status).toBe("available"); expect(alias.status).toBe("available")
  expect(alias.source).toEqual(original.source)
  expect(alias.value).toEqual(original.value)
  expect(alias.value?.locator).toBe(normal.source.id)
  const wrong = request("actions/runs/100/attempts/2/jobs/11")
  f.calls.length = 0
  expect(await resolveExternalOriginal(wrong, f.options)).toMatchObject({ status: "changed" })
  expect(f.calls).toEqual([prefix, prefix + "/actions/jobs/11"])
})

test("older job responses require complete exact-attempt membership rather than latest-job substitution", async () => {
  const f = fixture()
  f.set("/actions/jobs/11", { id: 11, run_id: 100, head_sha: commit, status: "completed", conclusion: "failure" })
  f.set("/actions/runs/100/attempts/1/jobs?per_page=100", { total_count: 101, jobs: [{ id: 11, run_id: 100, head_sha: commit }] })
  expect(await resolveExternalOriginal(request("actions/runs/100/attempts/1/jobs/11"), f.options))
    .toMatchObject({ status: "unresolved", gap: { code: "incomplete-attempt-job-coverage" } })
  f.set("/actions/runs/100/attempts/1/jobs?per_page=100", { total_count: 1, jobs: [{ id: 11, run_id: 100, head_sha: commit }] })
  expect((await resolveExternalOriginal(request("actions/runs/100/attempts/1/jobs/11"), f.options)).status).toBe("available")
})

test("artifact archive is retrieved and digest-verified without inventing attempt, checkout or test events", async () => {
  const f = fixture(), selected = request("actions/runs/100/artifacts/501")
  const result = await resolveExternalOriginal(selected, f.options)
  expect(result.status).toBe("available")
  expect(result.value?.original).toMatchObject({ artifact_id: 501, run_id: 100, encoding: "base64",
    content: f.archive.toString("base64"), archive_sha256: hash(f.archive), tested_revision: "unknown" })
  // The REST size is retained as reported metadata. The actual downloaded byte
  // bound and digest establish this archive; no undocumented size equality does.
  f.set("/actions/artifacts/501", { id: 501, name: "go-test-events", expired: false, size_in_bytes: 123456,
    digest: `sha256:${hash(f.archive)}`, workflow_run: { id: 100, repository_id: 42, head_sha: commit } })
  expect(await resolveExternalOriginal(selected, f.options)).toMatchObject({ status: "available", value: {
    original: { byte_length: f.archive.length, reported_size_in_bytes: 123456 } } })
  f.routes.set(prefix + "/actions/artifacts/501/zip", { status: 200, body: Buffer.alloc(f.archive.length) })
  const changed = await resolveExternalOriginal(selected, f.options)
  expect(changed).toMatchObject({ status: "changed", gap: { code: "artifact-digest-mismatch" } })
  expect(changed.value).toBeUndefined()
})

test("missing, unfinished, changed and oversized originals remain explicit gaps without content", async () => {
  const f = fixture(), selected = request(`commit/${commit}`)
  const prior = await resolveExternalOriginal(selected, f.options)
  f.set(`/git/commits/${commit}`, {}, 404)
  expect(await resolveExternalOriginal({ ...selected, source: prior.source }, f.options)).toMatchObject({ status: "missing" })
  const c = fixture()
  const changed = await resolveExternalOriginal({ ...selected, source: { ...selected.source, revision: "commit:quoted", sha256: "0".repeat(64) } }, c.options)
  expect(changed.status).toBe("changed"); expect(changed.value).toBeUndefined()
  c.set("/actions/runs/100/attempts/1", { id: 100, run_attempt: 1, head_sha: commit, status: "in_progress" })
  expect(await resolveExternalOriginal(request("actions/runs/100/attempts/1"), c.options)).toMatchObject({ status: "unresolved", gap: { code: "incomplete-source" } })
  const o = fixture()
  o.routes.set(prefix + "/actions/jobs/11/logs", { status: 200, body: Buffer.alloc(EXTERNAL_ORIGINAL_LIMITS.originalBytes + 1, 65) })
  const oversized = await resolveExternalOriginal(request("actions/runs/100/attempts/1/jobs/11"), o.options)
  expect(oversized).toMatchObject({ status: "unresolved", gap: { code: "processing-limit" } }); expect(oversized.value).toBeUndefined()
})

test("source-owner identity, recipient authorization and mid-read revocation fail closed", async () => {
  const f = fixture(), selected = request(`commit/${commit}`)
  await expect(resolveExternalOriginal({ ...selected, source_store_id: "wrong-owner" }, f.options)).rejects.toThrow("owner or permitted view")
  await expect(resolveExternalOriginal(selected, { ...f.options, authorize: async () => { throw new Error("denied") } })).rejects.toThrow("denied")
  expect(f.calls).toHaveLength(0)
  const scoped = fixture()
  await resolveExternalOriginal({ ...selected, recipient_session_id: "session:subagent" }, scoped.options)
  expect(scoped.grants.flat().every(resource => resource.endsWith(":recipient:session%3Asubagent"))).toBe(true)
  let revoked = false
  await expect(resolveExternalOriginal(selected, { ...f.options,
    transport: async (path, options) => { const result = await f.options.transport(path, options); if (path.includes("/git/commits/")) revoked = true; return result },
    authorize: async () => { if (revoked) throw new Error("revoked") } })).rejects.toThrow("revoked")
  const denied = fixture(); denied.set(`/git/commits/${commit}`, "SECRET-OWNER-ERROR", 403)
  await expect(resolveExternalOriginal(selected, denied.options)).rejects.toThrow("External source access denied")
})

test("default CLI transport uses fixed GET argv and bounded cancellation without exposing diagnostics", async () => {
  const directory = await mkdtemp(join(tmpdir(), "loom-external-cli-")), savedPath = process.env.PATH
  try {
    const bin = join(directory, "bin"), argsFile = join(directory, "arguments.json")
    await mkdir(bin)
    await writeFile(join(bin, "gh"), `#!${process.execPath}\nimport {writeFileSync} from 'node:fs';const args=process.argv.slice(2);if(args.join(' ')==='api --help'){process.stdout.write('  --allow-escape-sequences[=true|false]  Raw byte output\\n');process.exit(0)}writeFileSync(${JSON.stringify(argsFile)},JSON.stringify(args));process.stderr.write('SECRET-OWNER-DIAGNOSTIC');process.exit(1);\n`, { mode: 0o700 })
    process.env.PATH = bin + ":" + savedPath
    const result = await resolveExternalOriginal(request(`commit/${commit}`), { directory, signal: new AbortController().signal, authorize: async () => {} })
    expect(result).toMatchObject({ status: "unresolved", gap: { code: "github-cli-unavailable" } })
    expect(JSON.stringify(result)).not.toContain("SECRET")
    const args = JSON.parse(await readFile(argsFile, "utf8")) as string[]
    expect(args).toEqual(["api", "--hostname", "github.com", "--method", "GET", "--allow-escape-sequences", "--header", "X-GitHub-Api-Version: 2022-11-28", prefix])
    await writeFile(join(bin, "gh"), `#!${process.execPath}\nsetInterval(()=>{},1000)\n`, { mode: 0o700 })
    const abort = new AbortController()
    const pending = resolveExternalOriginal(request(`commit/${commit}`), { directory, signal: abort.signal, authorize: async () => {} })
    setTimeout(() => abort.abort(new Error("controlled cancellation")), 30)
    await expect(pending).rejects.toThrow("controlled cancellation")
  } finally {
    if (savedPath === undefined) delete process.env.PATH; else process.env.PATH = savedPath
    await rm(directory, { recursive: true, force: true })
  }
})

test("flagless CLI must prove exact bytes before owner reads, independent of its version", async () => {
  const directory = await mkdtemp(join(tmpdir(), "loom-external-cli-modes-")), savedPath = process.env.PATH
  const sentinel = { GH_TOKEN: "operator-sentinel", GH_ENTERPRISE_TOKEN: "enterprise-sentinel",
    GH_CONFIG_DIR: "operator-config-sentinel", XDG_CONFIG_HOME: "operator-xdg-sentinel", HTTPS_PROXY: "operator-proxy-sentinel" }
  const savedEnv = Object.fromEntries(Object.keys(sentinel).map(key => [key, process.env[key]]))
  try {
    const bin = join(directory, "bin"), calls = join(directory, "calls.jsonl")
    await mkdir(bin)
    // Exercise the actual subprocess and HTTP response path; this external
    // fake is deliberately able to corrupt either of the qualification views.
    const writeCLI = async (mode: string, version: string) => {
      const script = [
        "#!" + process.execPath,
        "const fs=require('node:fs');const args=process.argv.slice(2);const mode=" + JSON.stringify(mode),
        "const endpoint=args.at(-1);const local=endpoint.startsWith('http://127.0.0.1:');",
        "fs.appendFileSync(" + JSON.stringify(calls) + ",JSON.stringify({args,local,isolated:process.env.GH_TOKEN!=='operator-sentinel'&&!process.env.GH_ENTERPRISE_TOKEN&&!process.env.HTTPS_PROXY&&process.env.GH_CONFIG_DIR===process.env.HOME&&process.env.XDG_CONFIG_HOME===process.env.HOME,config:process.env.GH_CONFIG_DIR})+'\\n');",
        "if(args.join(' ')==='api --help'){console.log('Flagless API help');process.exit(0)}",
        "if(args.join(' ')==='--version'){console.log(" + JSON.stringify(version) + ");process.exit(0)}",
        "if(args.includes('--allow-escape-sequences'))process.exit(1);",
        "if(!local){process.stderr.write('gh: HTTP 404');process.exit(1)}",
        "if(mode==='stall'){setInterval(()=>{},1000)}else",
        "(async()=>{const response=await fetch(endpoint);const body=Buffer.from(await response.arrayBuffer());if(!response.ok)process.exit(1);",
        "const type=response.headers.get('content-type');if((mode==='text'&&type==='text/plain')||(mode==='binary'&&type==='application/octet-stream'))body[0]^=1;",
        "if(mode==='error')process.exit(1);process.stdout.write(body)})().catch(()=>process.exit(1));"
      ].join("\n")
      await writeFile(join(bin, "gh"), script, { mode: 0o700 })
    }
    process.env.PATH = bin + ":" + savedPath
    Object.assign(process.env, sentinel)
    const options = { directory, signal: new AbortController().signal, authorize: async () => {} }
    const readCalls = async () => (await readFile(calls, "utf8")).trim().split("\n").map(line => JSON.parse(line)) as
      { args: string[]; local: boolean; isolated: boolean; config: string }[]
    for (const version of ["gh version 2.46.0", "gh version 2.87.3", "gh version 2.999.0"]) {
      await writeFile(calls, "")
      await writeCLI("exact", version)
      expect(await resolveExternalOriginal(request(`commit/${commit}`), options)).toMatchObject({ status: "missing" })
      const observed = await readCalls()
      const probes = observed.filter(call => call.local)
      expect(probes).toHaveLength(2)
      expect(probes.every(call => call.isolated)).toBe(true)
      expect(new Set(probes.map(call => call.config)).size).toBe(1)
      await expect(stat(probes[0]!.config)).rejects.toThrow()
      expect(observed.at(-1)?.args).toEqual(["api", "--hostname", "github.com", "--method", "GET",
        "--header", "X-GitHub-Api-Version: 2022-11-28", prefix])
      expect(observed.at(-1)?.isolated).toBe(false)
    }
    for (const mode of ["text", "binary", "error"]) {
      await writeFile(calls, "")
      await writeCLI(mode, "gh version 2.87.3")
      const result = await resolveExternalOriginal(request(`commit/${commit}`), options)
      expect(result).toMatchObject({ status: "unsupported", gap: { code: "github-cli-byte-output-unqualified" } })
      expect(result.value).toBeUndefined()
      expect(JSON.stringify(result)).not.toContain("operator-sentinel")
      const observed = await readCalls()
      expect(observed.some(call => call.args.at(-1) === prefix)).toBe(false)
      const probes = observed.filter(call => call.local)
      expect(probes.length).toBeGreaterThan(0)
      expect(probes.every(call => call.isolated)).toBe(true)
      await expect(stat(probes[0]!.config)).rejects.toThrow()
    }
    await writeFile(calls, "")
    await writeCLI("stall", "gh version 2.87.3")
    const abort = new AbortController()
    const pending = resolveExternalOriginal(request(`commit/${commit}`), { ...options, signal: abort.signal })
    // Observe a started local subprocess, not just cancellation during help.
    let started: Awaited<ReturnType<typeof readCalls>>[number] | undefined
    const deadline = Date.now() + 4000
    try {
      while (!started && Date.now() < deadline) {
        const contents = await readFile(calls, "utf8")
        if (contents.trim()) started = (await readCalls()).find(call => call.local)
        if (!started) await Bun.sleep(20)
      }
    } finally { abort.abort(new Error("controlled probe cancellation")) }
    await expect(pending).rejects.toThrow("controlled probe cancellation")
    expect(started).toBeDefined()
    await expect(stat(started!.config)).rejects.toThrow()
    expect((await readCalls()).some(call => call.args.at(-1) === prefix)).toBe(false)
  } finally {
    if (savedPath === undefined) delete process.env.PATH; else process.env.PATH = savedPath
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value
    }
    await rm(directory, { recursive: true, force: true })
  }
}, 30000)

// This is a real CLI byte/redirect check when a qualified installed executable is
// available, not a claim of live GitHub account authorization. Only the test
// wrapper maps fixed production endpoints onto a loopback source fixture.
const installedGH = Bun.which("gh")
let qualifiedInstalledGH = false
if (installedGH) {
  try {
    const help = execFileSync(installedGH, ["api", "--help"], { encoding: "utf8", maxBuffer: 32768, timeout: 5000 })
    qualifiedInstalledGH = /^[ \t]*--allow-escape-sequences(?:[ \t=]|\[=|$)/m.test(help)
      || /^gh version (?:2\.46\.0|2\.87\.3)(?:\s|$)/.test(execFileSync(installedGH, ["--version"], { encoding: "utf8", maxBuffer: 4096, timeout: 5000 }))
  } catch { /* Unavailable/unsupported installed CLI is an explicit skipped check. */ }
}
test.skipIf(!qualifiedInstalledGH && process.env.LOOM_REQUIRE_REAL_GH !== "1")("installed GitHub CLI preserves exact file, redirected log and artifact bytes through the production compatibility path", async () => {
  expect(installedGH).toBeTruthy()
  const directory = await mkdtemp(join(tmpdir(), "loom-real-cli-originals-")), savedPath = process.env.PATH
  const f = fixture(), calls: string[] = [], authorizations: Array<string | undefined> = []
  const log = Buffer.from("\ufeffactual CLI log bytes\r\n\x1b[31mfailed\x1b[0m\x1b]0;controlled\x07\t\n")
  let redirectLogs = false, logBytes = log
  const archiveBytes = Buffer.concat([Buffer.from("504b0506000000000000000000000000000000000001", "hex"), Buffer.from(Array.from({ length: 256 }, (_, i) => i))])
  f.set("/actions/artifacts/501", { id: 501, name: "binary-artifact", expired: false, digest: `sha256:${hash(archiveBytes)}`,
    size_in_bytes: archiveBytes.length, workflow_run: { id: 100, repository_id: 42, head_sha: commit } })
  const server = createServer((incoming, response) => {
    const path = incoming.url!; calls.push(path); authorizations.push(incoming.headers.authorization)
    if (incoming.method !== "GET") { response.writeHead(405); response.end(); return }
    if (path.endsWith("/zip") || redirectLogs && path.endsWith("/logs")) {
      response.writeHead(302, { location: path.endsWith("/zip") ? "/controlled-original-archive" : "/controlled-original-log" }); response.end(); return
    }
    const source = path === "/controlled-original-archive" ? { status: 200, body: archiveBytes }
      : path === "/controlled-original-log" || path.endsWith("/logs") ? { status: 200, body: logBytes } : f.routes.get(path)
    if (!source) { response.writeHead(404); response.end(); return }
    response.writeHead(source.status, { "content-type": path === "/controlled-original-log" || path.endsWith("/logs") ? "text/plain"
      : path === "/controlled-original-archive" ? "application/zip" : "application/json" })
    response.end(source.body)
  })
  try {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
    const address = server.address() as { port: number }, bin = join(directory, "bin")
    await mkdir(bin)
    const controlledEnv = { PATH: "/usr/bin:/bin", GH_CONFIG_DIR: join(directory, "config"), GH_TOKEN: "controlled-not-a-real-token", GH_PROMPT_DISABLED: "1", NO_COLOR: "1" }
    await writeFile(join(bin, "gh"), `#!${process.execPath}\nconst{execFileSync}=require('node:child_process');const args=process.argv.slice(2);if(args[0]==='api'&&args[1]!=='--help'){const last=args.length-1;if(args[last].startsWith('/repos/bateau84/loom'))args[last]='http://127.0.0.1:${address.port}'+args[last];else if(!args[last].startsWith('http://127.0.0.1:'))process.exit(90)}try{process.stdout.write(execFileSync(${JSON.stringify(installedGH)},args,{env:args.at(-1)?.includes('/repos/bateau84/loom')||args.at(-1)==='--help'||args.at(-1)==='--version'?${JSON.stringify(controlledEnv)}:process.env,maxBuffer:1048576,timeout:5000}))}catch(error){process.stderr.write(error.stderr??'controlled CLI failed');process.exit(1)}\n`, { mode: 0o700 })
    process.env.PATH = bin + ":" + savedPath
    const options = { directory, signal: new AbortController().signal, authorize: async () => {} }
    const file = await resolveExternalOriginal(request(`blob/${commit}/restore_test.go`), options)
    expect(file).toMatchObject({ status: "available", value: { original: { content: f.source.toString("utf8"),
      blob_sha: f.blob, content_sha256: hash(f.source), byte_length: f.source.length } } })
    const selectedLog = request("actions/runs/100/attempts/1/jobs/11")
    const result = await resolveExternalOriginal(selectedLog, options)
    expect(result.status).toBe("available")
    expect(result.value?.original).toMatchObject({ log: { content: log.toString("utf8"), content_sha256: hash(log), byte_length: log.length } })
    redirectLogs = true
    const redirected = await resolveExternalOriginal({ ...selectedLog, source: result.source }, options)
    expect(redirected).toEqual(result)
    const archive = await resolveExternalOriginal(request("actions/runs/100/artifacts/501"), options)
    expect(archive.status).toBe("available")
    expect(archive.value?.original).toMatchObject({ archive_sha256: hash(archiveBytes), content: archiveBytes.toString("base64"), byte_length: archiveBytes.length })
    expect(calls).toContain("/controlled-original-archive")
    expect(calls).toContain("/controlled-original-log")
    logBytes = Buffer.alloc(EXTERNAL_ORIGINAL_LIMITS.originalBytes + 1, 65)
    const oversized = await resolveExternalOriginal(selectedLog, options)
    expect(oversized).toMatchObject({ status: "unresolved", gap: { code: "processing-limit" } })
    expect(oversized.value).toBeUndefined()
    const count = calls.length
    await expect(resolveExternalOriginal(selectedLog, { ...options, authorize: async () => { throw new Error("denied") } })).rejects.toThrow("denied")
    expect(calls.length).toBe(count)
    expect(authorizations.every(value => value === undefined)).toBe(true)
  } finally {
    if (savedPath === undefined) delete process.env.PATH; else process.env.PATH = savedPath
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    await rm(directory, { recursive: true, force: true })
  }
}, 30000)

/** T06 owner-local controls use the same original-owner transport seam.
 * They are not a real installed recipient, source grant, or Store journey. */
function ciAssociationFixture(){
  const f=fixture(), repo={host:"github.com",repository_id:42} as const
  const subject={key:{kind:"git-commit",repo,commit},revision:`commit:${commit}`,representation:"owner-fields",
    resolution:{kind:"github",locator:`https://github.com/${repository}/commit/${commit}`}} as const
  const runIdentity={id:100,head_sha:commit,repository:{id:42,full_name:repository},head_repository:{id:42}}
  f.set(`/actions/runs?head_sha=${commit}&per_page=10&page=1`,{total_count:1,workflow_runs:[{...runIdentity,run_attempt:2}]})
  for(const attempt of [1,2]){
    f.set(`/actions/runs/100/attempts/${attempt}`,{...runIdentity,run_attempt:attempt,status:"completed",conclusion:attempt===1?"failure":"success"})
    const job={id:10+attempt,run_id:100,run_attempt:attempt,head_sha:commit,status:"completed",conclusion:attempt===1?"failure":"success"}
    f.set(`/actions/runs/100/attempts/${attempt}/jobs?per_page=10&page=1`,{total_count:1,jobs:[job]})
    f.set(`/actions/runs/100/attempts/${attempt}/jobs?per_page=100`,{total_count:1,jobs:[job]})
    f.set(`/actions/jobs/${10+attempt}`,job)
  }
  const invocation={sessionID:"researcher",agent:"reader",messageID:"message",callID:"call"}
  const audience:NativeReadRequest[]=[], native:NativeReadRequest[]=[]
  const options=()=>{
    const signal=new AbortController().signal
    const budget=new SemanticReadBudget(signal,{maxResources:100,maxResourceBytes:32768,maxResponseBytes:32768,maxResponseLines:1000})
    return {directory:f.options.directory,transport:f.options.transport,budget,authority:{invocation,
      assertRoute:()=>{},assertAudience:(req:NativeReadRequest)=>{audience.push(req)},
      assertNative:(req:NativeReadRequest)=>{native.push(req)}}}
  }
  return {...f,repo,subject,runIdentity,options,audience,native}
}
test("T06 commit owner independently discovers explicit older and rerun attempt/job identities without reading logs",async()=>{
  const f=ciAssociationFixture(),options=f.options()
  const stage=await stageGitHubCommitEvidence(f.subject,options)
  expect(stage.coverage).toBe("partial")
  expect(stage.subject).toEqual(f.subject)
  expect(stage.references.map(ref=>ref.pin.key)).toEqual([
    {kind:"ci-attempt",repo:f.repo,run:100,attempt:1},
    {kind:"ci-job",repo:f.repo,run:100,attempt:1,job:11},
    {kind:"ci-attempt",repo:f.repo,run:100,attempt:2},
    {kind:"ci-job",repo:f.repo,run:100,attempt:2,job:12}
  ])
  expect(stage.references.every(ref=>ref.workflow_head.commit===commit&&ref.head_repository.repository_id===42&&ref.basis.length>=2)).toBe(true)
  expect(f.calls).toEqual([prefix,prefix+`/git/commits/${commit}`,prefix+`/actions/runs?head_sha=${commit}&per_page=10&page=1`,
    prefix+"/actions/runs/100/attempts/1",prefix+"/actions/runs/100/attempts/1/jobs?per_page=10&page=1",
    prefix+"/actions/runs/100/attempts/2",prefix+"/actions/runs/100/attempts/2/jobs?per_page=10&page=1"])
  expect(f.native).toEqual(f.audience)
  expect(f.native.every(req=>req.sessionID==="researcher"&&req.metadata.recipient_session_id==="researcher")).toBe(true)
  expect(stage.resources).toEqual(f.native.flatMap(req=>req.resources))
  expect(options.budget.accounting()).toMatchObject({ownerCalls:7,admissionCalls:7})
  const bytes=f.calls.reduce((sum,path)=>sum+f.routes.get(path)!.body.byteLength,0)
  expect(options.budget.accounting().externalBytes).toBe(bytes)
  options.budget.reserveFinal(stage.resources,0)
  await options.budget.final(stage.resources,"authorized owner-local test",0,()=>{},()=>{})
  expect(options.budget.accounting().admissionCalls).toBe(8)
})
test("T06 reverse exact job revalidates membership and full commit independently of forward handles",async()=>{
  const f=ciAssociationFixture()
  const pin={key:{kind:"ci-job",repo:f.repo,run:100,attempt:1,job:11},revision:"run:100:attempt:1:job:11",
    representation:"owner-original",resolution:{kind:"github",locator:`https://github.com/${repository}/actions/runs/100/attempts/1/jobs/11`}} as const
  const stage=await stageGitHubWorkflowHead(pin,f.options())
  expect(stage.coverage).toBe("exact")
  expect(stage.subject).toEqual(f.subject)
  expect(stage.references).toHaveLength(1)
  expect(stage.references[0]?.pin).toEqual(pin)
  expect(f.calls).toEqual([prefix,prefix+"/actions/runs/100/attempts/1",prefix+"/actions/runs/100/attempts/1/jobs?per_page=100",
    prefix+"/actions/jobs/11",prefix+`/git/commits/${commit}`])
  const changed={...pin,revision:"run:100:attempt:2:job:11"}
  f.calls.length=0
  expect(await stageGitHubWorkflowHead(changed,f.options())).toMatchObject({subject:null,references:[],coverage:"inconsistent"})
  expect(f.calls).toEqual([])
  f.set("/actions/runs/100/attempts/1/jobs?per_page=100",{total_count:0,jobs:[]})
  expect(await stageGitHubWorkflowHead(pin,f.options())).toMatchObject({subject:null,references:[],coverage:"unavailable"})
  expect(f.calls.some(path=>path.endsWith("/actions/jobs/11"))).toBe(false)
})
test("T06 wrong numeric repository, fork, revision and attempt identity cannot establish workflow-head equality",async()=>{
  const f=ciAssociationFixture()
  f.set("",{id:43,full_name:repository})
  expect(await stageGitHubCommitEvidence(f.subject,f.options())).toMatchObject({coverage:"inconsistent",subject:null,references:[]})
  expect(f.calls).toEqual([prefix])
  f.set("",{id:42,full_name:repository})
  for(const runIdentity of [{...f.runIdentity,head_repository:{id:43}},{...f.runIdentity,repository:{id:43}},
    {...f.runIdentity,head_sha:"b".repeat(40)}]){
    f.set(`/actions/runs?head_sha=${commit}&per_page=10&page=1`,{total_count:1,workflow_runs:[{...runIdentity,run_attempt:2}]})
    f.calls.length=0
    expect(await stageGitHubCommitEvidence(f.subject,f.options())).toMatchObject({coverage:"inconsistent",subject:null,references:[]})
    expect(f.calls.some(path=>path.includes("/attempts/"))).toBe(false)
  }
  f.set(`/actions/runs?head_sha=${commit}&per_page=10&page=1`,{total_count:1,workflow_runs:[{...f.runIdentity,run_attempt:2}]})
  f.set("/actions/runs/100/attempts/1",{...f.runIdentity,run_attempt:2,status:"completed"})
  expect(await stageGitHubCommitEvidence(f.subject,f.options())).toMatchObject({coverage:"inconsistent",subject:null,references:[]})
})
test("T06 repository disappearance or a recoverable query refusal cannot become an empty established history",async()=>{
  const f=ciAssociationFixture()
  f.set("",{},404)
  expect(await stageGitHubCommitEvidence(f.subject,f.options())).toMatchObject({coverage:"unavailable",subject:null,references:[]})
  f.set("",{id:42,full_name:repository})
  const options=f.options()
  const blocked={...options,authority:{...options.authority,assertNative:(req:NativeReadRequest)=>{
    if(req.resources.some(resource=>decodeURIComponent(resource).includes("head_sha=")))
      throw {_tag:"Tool.Error",error:{_tag:"Permission.BlockedError"}}
    options.authority.assertNative(req)
  }}}
  f.calls.length=0
  expect(await stageGitHubCommitEvidence(f.subject,blocked)).toMatchObject({coverage:"unavailable",subject:null,references:[]})
  expect(f.calls).toEqual([prefix,prefix+`/git/commits/${commit}`])
  expect(options.budget.accounting()).toMatchObject({ownerCalls:2,admissionCalls:3})
  // The optional owner did not consume the final decision or invalidate
  // independent material on a positively classified native refusal.
  options.budget.reserveFinal(["independently-admitted-local-resource"],0)
  await options.budget.final(["independently-admitted-local-resource"],"local only",0,()=>{},()=>{})
})
test("T06 existing exact original checks expected repository ID before source or log lookup",async()=>{
  const f=fixture(),source=request("actions/runs/100/attempts/1/jobs/11")
  const result=await resolveExternalOriginal(source,{...f.options,expectedRepositoryID:43})
  expect(result).toMatchObject({status:"changed",gap:{code:"source-identity-mismatch"}})
  expect(result.value).toBeUndefined()
  expect(f.calls).toEqual([prefix])
})

test("T06 M07 exact job identity and original share complete bounded membership validation",async()=>{
  const path="/actions/runs/100/attempts/1/jobs?per_page=100"
  const job={id:11,run_id:100,run_attempt:1,head_sha:commit,status:"completed",conclusion:"failure"}
  const unrelated={...job,id:21}
  const variants=[
    {name:"duplicate unrelated identity",jobs:[job,unrelated,unrelated]},
    {name:"unrelated wrong attempt",jobs:[job,{...unrelated,run_attempt:2}]},
    {name:"unrelated wrong head",jobs:[job,{...unrelated,head_sha:"c".repeat(40)}]},
    {name:"over bound",jobs:[job,...Array.from({length:100},(_,i)=>({...unrelated,id:100+i}))]},
  ]
  const locator="https://github.com/"+repository+"/actions/runs/100/attempts/1/jobs/11"
  for(const variant of variants){
    const f=ciAssociationFixture()
    f.set(path,{total_count:variant.jobs.length,jobs:variant.jobs})
    const known={kind:"github",locator}
    const stage=await githubSemanticAccess(f.options()).identity(known)
    expect(stage.coverage).not.toBe("exact")
    f.calls.length=0
    await expect(githubSemanticAccess(f.options()).original(known,"owner-original")).rejects.toThrow()
    expect(f.calls).toContain(prefix+path)
    expect(f.calls.some(p=>p.endsWith("/logs"))).toBe(false)
  }
  const f=ciAssociationFixture()
  f.set(path,{total_count:2,jobs:[job,unrelated]})
  const owner=githubSemanticAccess(f.options())
  const original=await owner.original({kind:"github",locator},"owner-original")
  expect(original.pin.key).toMatchObject({kind:"ci-job",run:100,attempt:1,job:11})
  expect(f.calls.filter(p=>p.endsWith("/logs"))).toHaveLength(1)
})

test("T06 M06 required candidate preflight cannot discard a unit on shared budget exhaustion",async()=>{
  const f=ciAssociationFixture(),options=f.options()
  for(let i=0;i<SEMANTIC_READ_LIMITS.permissionCalls-1;i++)await options.budget.admission.run(()=>{})
  await expect(githubSemanticAccess(options).identity(f.subject,"candidate")).rejects.toThrow()
  expect(f.calls).toEqual([])
  expect(f.native).toEqual([])
  expect(()=>options.budget.check()).toThrow()
})


/** T07 owner-local discriminators. No claim of installed corpus qualification. */
test("T07 independently establishes an exact committed document only within an authorized corpus",async()=>{
  const f=ciAssociationFixture()
  const url="https://github.com/"+repository+"/blob/"+commit+"/restore_test.go"
  const corpusCalls:string[][]=[]
  const options={...f.options(),assertDocumentCorpus:async(name:string,root:string)=>{
    corpusCalls.push([name,root]);return 42
  }}
  const access=githubSemanticAccess(options)
  const selected=await access.identity({kind:"github",locator:url,corpus_root:""})
  expect(selected.coverage).toBe("exact")
  expect(selected.pin).toEqual({key:{kind:"git-document",repo:f.repo,root:"",commit,path:"restore_test.go",blob:f.blob},
    revision:`commit:${commit}:blob:${f.blob}`,representation:"git-blob",resolution:{kind:"github",locator:url}})
  expect(corpusCalls).toEqual([[repository,""]])
  expect(f.calls).toEqual([prefix,prefix+"/git/commits/"+commit,prefix+"/git/trees/"+tree,prefix+"/git/blobs/"+f.blob])
  const original=await access.original(selected.pin,"git-blob")
  expect(original.value.original).toMatchObject({blob_sha:f.blob,content:f.source.toString("utf8"),content_sha256:hash(f.source)})
  expect(original.representation_sha256).toMatch(/^[a-f0-9]{64}$/)
  expect(f.calls).toHaveLength(4)
})

test("T07 missing corpus authority, path outside root and numeric repository mismatch fail before original reads",async()=>{
  const url="https://github.com/"+repository+"/blob/"+commit+"/restore_test.go"
  for(const control of ["absent","outside","wrong-repository"]){
    const f=ciAssociationFixture()
    const options={...f.options(),...(control==="absent"?{}:{assertDocumentCorpus:async()=>control==="wrong-repository"?43:42})}
    const selected=await githubSemanticAccess(options).identity({kind:"github",locator:url,corpus_root:control==="outside"?"docs":""})
    expect(selected.coverage).not.toBe("exact")
    expect(selected.pin).toBeNull()
    expect(f.calls).toEqual(control==="wrong-repository"?[prefix]:[])
  }
})

test("T07 retained exact document cannot substitute a changed blob or another corpus",async()=>{
  const f=ciAssociationFixture()
  const url="https://github.com/"+repository+"/blob/"+commit+"/restore_test.go"
  const options={...f.options(),assertDocumentCorpus:async()=>42}
  const forged={key:{kind:"git-document",repo:f.repo,root:"",commit,path:"restore_test.go",blob:"f".repeat(40)},
    revision:`commit:${commit}:blob:${"f".repeat(40)}`,representation:"git-blob",resolution:{kind:"github",locator:url}}
  const selected=await githubSemanticAccess(options).identity(forged)
  expect(selected.coverage).not.toBe("exact")
  expect(selected.pin).toBeNull()
  expect(f.calls).not.toContain(prefix+"/git/blobs/"+f.blob)
  const other={...forged,key:{...forged.key,root:"docs"}}
  const calls=f.calls.length
  expect((await githubSemanticAccess(options).identity(other)).coverage).not.toBe("exact")
  expect(f.calls).toHaveLength(calls)
})


/** Option D: a head-qualified, completed run-list row establishes its own
 * latest attempt without a read, a step or a pair. */
const latestRow=(f:ReturnType<typeof ciAssociationFixture>,row:Record<string,unknown>)=>
  f.set(`/actions/runs?head_sha=${commit}&per_page=10&page=1`,{total_count:1,workflow_runs:[{...f.runIdentity,...row}]})
const completedThree={run_attempt:3,status:"completed",conclusion:"success"}
const baseCalls=[prefix,prefix+`/git/commits/${commit}`,prefix+`/actions/runs?head_sha=${commit}&per_page=10&page=1`,
  prefix+"/actions/runs/100/attempts/1",prefix+"/actions/runs/100/attempts/1/jobs?per_page=10&page=1",
  prefix+"/actions/runs/100/attempts/2",prefix+"/actions/runs/100/attempts/2/jobs?per_page=10&page=1"]
test("T06 D: a completed run-list row derives its latest attempt with no read, step or pair",async()=>{
  const f=ciAssociationFixture();latestRow(f,completedThree)
  const stage=await stageGitHubCommitEvidence(f.subject,f.options())
  expect(stage.coverage).toBe("partial")
  expect(stage.references.map(ref=>[ref.pin.key,ref.conclusion])).toEqual([
    [{kind:"ci-attempt",repo:f.repo,run:100,attempt:1},"failure"],[{kind:"ci-job",repo:f.repo,run:100,attempt:1,job:11},"failure"],
    [{kind:"ci-attempt",repo:f.repo,run:100,attempt:2},"success"],[{kind:"ci-job",repo:f.repo,run:100,attempt:2,job:12},"success"],
    [{kind:"ci-attempt",repo:f.repo,run:100,attempt:3},"success"]])
  expect(stage.references.at(-1)!.basis.map(pin=>pin.key.kind)).toEqual(["git-commit","ci-attempt"])
  // The forward GETs and resources are exactly those of the two-attempt window.
  expect(f.calls).toEqual(baseCalls)
  expect(stage.frontier!.steps.map(step=>step.attempt)).toEqual([1,1,2,2])
  expect(stage.frontier!.latest).toEqual([{run:100,attempt:3}])
  expect(validCIFrontier(stage.frontier)).toBe(true)
})
test("T06 D: rows that establish no latest attempt derive nothing and never substitute",async()=>{
  const cases:[string,Record<string,unknown>][]=[
    ["in progress",{run_attempt:3,status:"in_progress",conclusion:null}],
    ["queued",{run_attempt:3,status:"queued",conclusion:null}],
    ["ceiling within the window",{run_attempt:2,status:"completed",conclusion:"success"}],
    ["row without status",{run_attempt:3}]]
  for(const [name,row] of cases){
    const f=ciAssociationFixture();latestRow(f,row)
    const stage=await stageGitHubCommitEvidence(f.subject,f.options())
    expect(stage.coverage,name).toBe("partial")
    expect(stage.references.map(ref=>ref.pin.key.kind+":"+ref.pin.key.attempt),name).toEqual(["ci-attempt:1","ci-job:1","ci-attempt:2","ci-job:2"])
    expect(stage.frontier!.latest,name).toBeUndefined()
    expect(Object.keys(stage.frontier!),name).toHaveLength(4)
    expect(f.calls,name).toEqual(baseCalls)
  }
})
test("T06 D: a GitHub-side error partial exit still derives the latest attempt, with no extra read",async()=>{
  const cases:[string,string,number,string[],("attempt"|"bounded-membership")[]][]=[
    ["attempt 2 returns 403","/actions/runs/100/attempts/2",403,["ci-attempt:1","ci-job:1","ci-attempt:3"],["attempt","bounded-membership"]],
    ["attempt 1 membership returns 502","/actions/runs/100/attempts/1/jobs?per_page=10&page=1",502,["ci-attempt:1","ci-attempt:3"],["attempt"]]]
  for(const [name,path,status,expected,stepKinds] of cases){
    const f=ciAssociationFixture();latestRow(f,completedThree)
    f.set(path,{},status)
    const stage=await stageGitHubCommitEvidence(f.subject,f.options())
    expect(stage.coverage,name).toBe("partial")
    expect(stage.references.map(ref=>ref.pin.key.kind+":"+ref.pin.key.attempt),name).toEqual(expected)
    expect(stage.references.at(-1)!.conclusion,name).toBe("success")
    expect(stage.frontier!.steps.map(step=>step.kind),name).toEqual(stepKinds)
    expect(stage.frontier!.latest,name).toEqual([{run:100,attempt:3}])
    expect(validCIFrontier(stage.frontier),name).toBe(true)
    // The failed unit contributes no resource and attempt 3 is never read.
    expect(f.calls.some(p=>p.includes("/attempts/3")),name).toBe(false)
    expect(f.calls.at(-1),name).toBe(prefix+path)
    expect(stage.resources.map(r=>decodeURIComponent(r)).some(r=>r.includes(path)),name).toBe(false)
    expect(stage.resources.some(r=>decodeURIComponent(r).includes("/attempts/3")),name).toBe(false)
    // An in-progress row still derives nothing on the error exit.
    const g=ciAssociationFixture();latestRow(g,{run_attempt:3,status:"in_progress",conclusion:null});g.set(path,{},status)
    const none=await stageGitHubCommitEvidence(g.subject,g.options())
    expect(none.references.map(ref=>ref.pin.key.attempt).includes(3),name).toBe(false)
    expect(none.frontier!.latest,name).toBeUndefined()
  }
})
test("T06 D: an exact read of the derived attempt with a different conclusion invalidates in either order",async()=>{
  const locator=`https://github.com/${repository}/actions/runs/100/attempts/3`
  const fixtureWith=async(conclusion:string)=>{
    const f=ciAssociationFixture();latestRow(f,completedThree)
    const frontier=(await stageGitHubCommitEvidence(f.subject,f.options())).frontier!
    f.set("/actions/runs/100/attempts/3",{...f.runIdentity,run_attempt:3,status:"completed",conclusion})
    f.calls.length=0
    return {f,frontier,owner:githubSemanticAccess(f.options())}
  }
  const derivedFirst=await fixtureWith("failure")
  await derivedFirst.owner.findCommitEvidence(derivedFirst.f.subject,derivedFirst.frontier)
  await expect(derivedFirst.owner.identity({kind:"github",locator})).rejects.toThrow(SemanticReadInvalidated)
  const exactFirst=await fixtureWith("failure")
  await exactFirst.owner.identity({kind:"github",locator})
  await expect(exactFirst.owner.findCommitEvidence(exactFirst.f.subject,exactFirst.frontier)).rejects.toThrow(SemanticReadInvalidated)
  // With an agreeing conclusion the same exact read does not conflict.
  const agree=await fixtureWith("success")
  await agree.owner.findCommitEvidence(agree.f.subject,agree.frontier)
  expect((await agree.owner.identity({kind:"github",locator})).coverage).toBe("exact")
  expect(agree.f.calls.filter(p=>p===prefix+"/actions/runs/100/attempts/3")).toHaveLength(1)
})
test("T06 D: sequential replay re-derives from the re-read row and fails closed on any change",async()=>{
  const f=ciAssociationFixture();latestRow(f,completedThree)
  const first=await stageGitHubCommitEvidence(f.subject,f.options())
  const frontier=first.frontier!
  f.calls.length=0
  const same=await githubSemanticAccess(f.options()).findCommitEvidence(f.subject,frontier)
  expect(same.references).toEqual(first.references)
  expect(digest(same.references)).toBe(digest(first.references))
  expect(same.frontier).toEqual(frontier)
  expect(f.calls).toEqual(baseCalls)
  const replay=()=>githubSemanticAccess(f.options()).findCommitEvidence(f.subject,frontier)
  latestRow(f,{run_attempt:4,status:"completed",conclusion:"success"})
  await expect(replay()).rejects.toThrow(SemanticReadInvalidated)
  const fresh=await stageGitHubCommitEvidence(f.subject,f.options())
  expect(fresh.references.at(-1)!.pin.key).toEqual({kind:"ci-attempt",repo:f.repo,run:100,attempt:4})
  expect(fresh.frontier!.latest).toEqual([{run:100,attempt:4}])
  latestRow(f,{run_attempt:3,status:"in_progress",conclusion:null})
  await expect(replay()).rejects.toThrow(SemanticReadInvalidated)
  // A changed conclusion is a different reference; the published digest binds it.
  latestRow(f,{run_attempt:3,status:"completed",conclusion:"failure"})
  const changed=await replay()
  expect(digest(changed.references)).not.toBe(digest(first.references))
  // A run that published no latest entry keeps the existing tolerance.
  const g=ciAssociationFixture();latestRow(g,{run_attempt:2,status:"completed",conclusion:"success"})
  const older=await stageGitHubCommitEvidence(g.subject,g.options())
  latestRow(g,{run_attempt:3,status:"completed",conclusion:"success"})
  const tolerated=await githubSemanticAccess(g.options()).findCommitEvidence(g.subject,older.frontier)
  expect(tolerated.references).toEqual(older.references)
  expect(tolerated.frontier).toEqual(older.frontier)
})
test("T06 D: validCIFrontier accepts only well-formed private latest entries",()=>{
  const base={kind:"bounded-ci-frontier",totalCount:2,runs:[{run:100,through:3},{run:101,through:2}],steps:[
    {kind:"attempt",run:100,attempt:1},{kind:"bounded-membership",run:100,attempt:1,totalCount:1},
    {kind:"attempt",run:100,attempt:2},{kind:"bounded-membership",run:100,attempt:2,totalCount:1}]}
  expect(validCIFrontier(base)).toBe(true)
  expect(validCIFrontier({...base,latest:[{run:100,attempt:3}]})).toBe(true)
  expect(validCIFrontier({...base,latest:[]})).toBe(true)
  for(const [name,latest] of [
    ["not an array",{run:100,attempt:3}],
    ["extra key",[{run:100,attempt:3,extra:1}]],
    ["missing key",[{run:100}]],
    ["not the ceiling",[{run:100,attempt:4}]],
    ["not beyond the staged attempt",[{run:100,attempt:2}]],
    ["run without staged steps",[{run:101,attempt:2}]],
    ["unknown run",[{run:999,attempt:3}]],
    ["duplicate",[{run:100,attempt:3},{run:100,attempt:3}]],
    ["non-integer",[{run:100,attempt:3.5}]],
    ["zero",[{run:100,attempt:0}]]] as const)
    expect(validCIFrontier({...base,latest}),name).toBe(false)
  expect(validCIFrontier({...base,latest:[{run:100,attempt:3}],extra:1})).toBe(false)
})
