import { execFileSync } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { registeredLoom } from "./registered-loom.js"
import { TOOL_EXAMPLES } from "../../src/tool-help.js"

/** Export real registration schemas and observed callback outcomes to the external
 * Draft 2020-12 validator. Static expectations represent public syntax contracts;
 * they are not copied from the schema or a mocked callback result. All state is
 * synthetic and disposable. No native dispatch or real provider is involved. */
const output = process.argv[2]
if (!output) throw new Error("Provide a JSON report path")
const fixtureParent = resolve(".test-build")
await mkdir(fixtureParent, { recursive: true })
const fixture = await mkdtemp(join(fixtureParent, "tool-schema-"))
const previousWorkspaceRoot = process.env.AGENT_WORKSPACE_ROOT
let fixtureRuntime: Awaited<ReturnType<typeof registeredLoom>> | undefined
let workspacesRemoved = false
try {
  // Use a real repository and a disk-root allocation for public worktree calls.
  // The synthetic state is scoped to this fixture, never the user's root or /tmp.
  const directory = join(fixture, "repository")
  await mkdir(directory)
  const git = (...args: string[]) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: directory, stdio: "pipe" })
  git("init", "--initial-branch=schema-fixture")
  await writeFile(join(directory, "fixture.txt"), "Synthetic schema fixture; no user work.\n")
  git("add", "fixture.txt")
  git("-c", "user.name=Schema Fixture", "-c", "user.email=schema@example.invalid", "commit", "-m", "Create disposable schema fixture")
  process.env.AGENT_WORKSPACE_ROOT = join(fixture, "managed")
  const f = fixtureRuntime = await registeredLoom([], { directory, stateHome: join(fixture, "state") })
  const action = (await f.invoke("action", { operation: "create", title: "Schema fixture", goal: "Check public syntax" })).result
  const record = (await f.invoke("record", { operation: "add", action_id: action.id, kind: "result", statement: "Original fixture result" })).result
  const create = { operation: "create", source_type: "ledger-record", source_id: record.id, label: "Schema fixture objective" }
  const objective = (await f.invoke("objective", create)).result
  const preview = { operation: "preview-population", selection: { objective_id: objective.id, question: "Inspect the result" } }
  const page = (await f.invoke("history", preview)).result
  const candidate = (await f.invoke("tweak", { operation: "propose", target_kind: "skill", target_id: "fixture",
    base_sha256: "a".repeat(64), candidate_content: "Synthetic proposal; never installed", hypothesis: "Test syntax" })).result
  const read = { operation: "read", action_id: action.id }
  const link = { operation: "link", objective_id: objective.id, source_type: "ledger-record", source_id: record.id }
  const cases: Array<{ tool: string; input: unknown; expected: boolean }> = []
  const add = (tool: string, expected: boolean, ...inputs: unknown[]) => inputs.forEach(input => cases.push({ tool, input, expected }))
  const workspaceGuide = (await readFile(new URL("../../docs/user-docs/tools.md", import.meta.url), "utf8"))
    .split("## Managed scratch and work\n")[1]!.split("## Progressive engineering history\n")[0]!
  const guideInputs = [...workspaceGuide.matchAll(/```json\n([\s\S]*?)\n```/g)].map(match => JSON.parse(match[1]!))
  if (guideInputs.length !== 3) throw new Error("Expected create/release/remove workspace walkthrough examples")
  const guideCreate = { ...guideInputs[0], ref: "HEAD" }
  const guideWorkspace = (await f.invoke("workspace", guideCreate)).result
  add("workspace", true, guideCreate, ...guideInputs.slice(1).map(input => ({ ...input, workspace_id: guideWorkspace.id })))
  const workspace = (await f.invoke("workspace", { operation: "create", request_id: "schema-owned",
    retention: "scratch", purpose: "Exercise the registered workspace input contract" })).result
  const disposable = (await f.invoke("workspace", { operation: "create", request_id: "schema-remove",
    retention: "work", purpose: "Exercise intentional disposition of disposable fixture data" })).result
  await f.invoke("workspace", { operation: "release", workspace_id: disposable.id, quiescent: true })
  const allocate = { operation: "create", request_id: "schema-directory", retention: "scratch", purpose: "Disposable schema allocation" }
  const release = { operation: "release", workspace_id: workspace.id, quiescent: true }
  const remove = { operation: "remove", workspace_id: disposable.id, quiescent: true,
    disposition: { kind: "discard", reason: "Synthetic fixture has no required outputs" } }
  add("workspace", true,
    allocate, { ...allocate, request_id: "schema-work", retention: "work", kind: "directory" },
    { ...allocate, request_id: "schema-purpose-limit", purpose: "x".repeat(2000) },
    { ...allocate, request_id: "schema-purpose-unicode", purpose: "😀".repeat(2000) },
    { ...allocate, request_id: "schema-worktree-default", kind: "worktree" },
    { ...allocate, request_id: "schema-worktree-ref", kind: "worktree", ref: "HEAD" },
    // A real valid revision expression of 500 characters checks the ref boundary.
    { ...allocate, request_id: "schema-worktree-long-ref", kind: "worktree", ref: "HEAD" + "~0".repeat(248) },
    { operation: "list" },
    { operation: "list", action_id: action.id, owner_session_id: "s", include_removed: true, after: 0, limit: 50 },
    { operation: "list", after: Number.MAX_SAFE_INTEGER, limit: 1 },
    { operation: "get", workspace_id: workspace.id }, { operation: "acquire", workspace_id: workspace.id },
    release, { ...release, holder_session_id: "s", reason: "This Session has stopped using the fixture", note: "No commands remain" },
    { operation: "retain", workspace_id: workspace.id, reason: "Continue fixture inspection", review_after: "2026-12-14T10:00:00.000Z" },
    { operation: "retain", workspace_id: workspace.id, reason: "UTC timestamp length boundary", review_after: "2026-12-14T10:00:00." + "0".repeat(19) + "Z" },
    { operation: "handoff", workspace_id: workspace.id, owner_session_id: "s", reason: "Keep explicit fixture accountability" },
    { operation: "reconcile", workspace_id: workspace.id }, remove,
    // Removed resources accept idempotent valid syntax without new filesystem effects.
    { ...remove, disposition: { kind: "preserved", reason: "The fixture source remains in its repository", refs: ["fixture.txt"] } },
    { ...remove, disposition: { kind: "preserved", reason: "Explicit reference-list boundary", refs: Array(50).fill("fixture.txt") },
      discard_generated: Array.from({ length: 50 }, (_, index) => `generated-${index}`) },
  )
  add("workspace", false,
    {}, { operation: "unknown" },
    { ...allocate, request_id: undefined }, { ...allocate, retention: undefined }, { ...allocate, purpose: undefined },
    { ...allocate, request_id: "invalid/id" }, { ...allocate, request_id: "a".repeat(121) },
    { ...allocate, retention: "temporary" }, { ...allocate, kind: "checkout" },
    { ...allocate, purpose: " " }, { ...allocate, purpose: "\ufeff" },
    { ...allocate, purpose: "x".repeat(2001) }, { ...allocate, purpose: "😀".repeat(2001) },
    { ...allocate, ref: "HEAD" }, { ...allocate, kind: "directory", ref: "HEAD" },
    { ...allocate, kind: "worktree", ref: " " }, { ...allocate, kind: "worktree", ref: "x".repeat(501) },
    { ...allocate, path: "/unowned" }, { ...allocate, actor: "forged-session" },
    { operation: "list", after: -1 }, { operation: "list", after: 1.5 }, { operation: "list", after: Number.MAX_SAFE_INTEGER + 1 },
    { operation: "list", limit: 0 }, { operation: "list", limit: 51 }, { operation: "list", include_removed: "true" },
    { operation: "list", action_id: "invalid/id" }, { operation: "list", owner_session_id: "" },
    { operation: "list", retention: "scratch" },
    { operation: "get" }, { operation: "get", workspace_id: "invalid/id" }, { operation: "get", workspace_id: workspace.id, reason: "not a read field" },
    { ...release, quiescent: undefined }, { ...release, quiescent: false }, { ...release, quiescent: "true" },
    { ...release, holder_session_id: "invalid/id" }, { ...release, note: " " },
    { operation: "retain", workspace_id: workspace.id },
    { operation: "retain", workspace_id: workspace.id, reason: "Continue", review_after: "tomorrow" },
    { operation: "retain", workspace_id: workspace.id, reason: "Continue", review_after: "2026-12-14T10:00:00+01:00" },
    { operation: "retain", workspace_id: workspace.id, reason: "Continue", review_after: "2026-12-14T10:00:00." + "0".repeat(20) + "Z" },
    { operation: "handoff", workspace_id: workspace.id, owner_session_id: "s" },
    { ...remove, quiescent: undefined }, { ...remove, quiescent: false }, { ...remove, disposition: undefined },
    { ...remove, disposition: { kind: "discard" } }, { ...remove, disposition: { kind: "unknown", reason: "No such disposition" } },
    { ...remove, disposition: { kind: "preserved", reason: "Missing references" } },
    { ...remove, disposition: { kind: "preserved", reason: "Empty references", refs: [] } },
    { ...remove, disposition: { kind: "discard", reason: " ", refs: ["fixture.txt"] } },
    { ...remove, disposition: { kind: "discard", reason: "No invented verification", verified: true } },
    { ...remove, disposition: { kind: "preserved", reason: "Overlong list", refs: Array(51).fill("fixture.txt") } },
    { ...remove, disposition: { kind: "preserved", reason: "Empty reference", refs: [""] } },
    { ...remove, discard_generated: Array(51).fill("generated") },
    ...["/absolute", "../outside", "a/../outside", "a//b", "a/./b", ".git", "a/.git/config", "a\\b", "", "x".repeat(2001)]
      .map(path => ({ ...remove, discard_generated: [path] })),
  )
  add("history", true, read, preview, { ...preview, selection: page.freeze.selection }, { ...read, related: true, record_id: record.id })
  add("history", false,
    {}, { operation: "bad" }, { ...read, session_id: "s" }, { ...read, related: true },
    { ...read, related: true, record_id: record.id, match: "result" },
    { ...read, record_id: record.id, branch_ref: "branch" }, { ...read, match: "result", after: 0 },
    { ...read, after: 0, through: 0 },
    { ...read, record_id: record.id, after: 0, through: 0 },
    { ...read, owner_version: "a".repeat(64) },
    { ...read, owner_boundary: { objective_links: 0, review_requests: 0, review_relationships: 0 } },
    { ...read, branch_offset: 1 }, { ...read, record_id: record.id, branch_offset: 0 },
    { operation: "preview-population", objective_id: objective.id, question: "Question" },
    { operation: "preview-population", selection: { question: "Question" } },
    { ...preview, selection: { ...preview.selection, owner_boundary: { objective_links: 0 } } },
    { ...preview, selection: { ...preview.selection, owner_version: "a".repeat(64) } },
    { ...preview, selection: { ...preview.selection, owner_boundary: page.freeze.selection.owner_boundary } },
    { ...preview, selection: { ...preview.selection, through: page.freeze.selection.through, owner_version: "a".repeat(64) } },
    { ...preview, selection: { ...preview.selection, owner_boundary: page.freeze.selection.owner_boundary, owner_version: page.freeze.selection.owner_version } },
    { ...read, source_limit: 20 }, { ...preview, source_offset: 0 },
    { operation: "population", population_id: "example" },
    { operation: "population-source", population_id: "example", manifest_sha256: "a".repeat(64) },
  )
  // The fingerprint is real: this negative isolates the missing pinned selection,
  // not an earlier missing-fingerprint failure. Freeze uses the returned request.
  add("review", false, { operation: "freeze-population", selection: preview.selection, preview_sha256: page.freeze.preview_sha256 })
  add("review", true, page.freeze)
  // Use a real frozen original and the source owner's continuation, not guessed pins.
  const frozen = (await f.invoke("review", page.freeze)).result
  const member = frozen.items.find((item: any) => item.source.kind === "ledger-record" && item.source.id === record.id)
  if (!member?.inspect) throw new Error("Missing frozen ledger original")
  const fragmentRequest = { ...member.inspect, source_offset: 0, source_limit: 20, response_format: "json" }
  const fragment = (await f.invoke("history", fragmentRequest)).result
  if (!fragment.navigation.next || !fragment.content_json) throw new Error("Expected original fragment and continuation")
  add("history", true, fragmentRequest, fragment.navigation.next)
  add("history", false, { ...fragmentRequest, source_limit: 1 }, { ...fragmentRequest, source_offset: -1 },
    { ...fragmentRequest, response_format: "xml" }, { ...fragmentRequest, limit: 1 })
  // The published review example intentionally leaves currentness absent.
  // Explicit policies must match that mandate; omitted policy retains its default.
  const historical = JSON.parse(JSON.stringify(TOOL_EXAMPLES.review[0]))
  const historicalDefault = { ...historical, request: { ...historical.request, request_id: "schema-historical-default", work_revision_policy: undefined } }
  const current = { ...historical, request: { ...historical.request, request_id: "schema-current", mandate: {
    ...historical.request.mandate, currentness: "current-at-issue-claim" }, work_revision_policy: "current-at-issue-claim" } }
  add("review", true, historical, historicalDefault, current)
  add("review", false, { ...historical, request: { ...historical.request, work_revision_policy: "current-at-issue-claim" } },
    { ...current, request: { ...current.request, work_revision_policy: "frozen-historical" } })
  add("objective", true,
    { operation: "list" }, create, { operation: "read", objective_id: objective.id },
    { operation: "find", source_type: "ledger-record", source_id: record.id },
    { ...link, phase: "verification", assessment: "pass" },
  )
  add("objective", false,
    {}, { operation: "find", label: "text" },
    { operation: "find", source_type: "ledger-record", source_id: record.id, label: "text" },
    { operation: "list", label: "text" }, { operation: "read" }, { ...create, label: undefined }, { ...create, source_session_id: "s" },
    { operation: "find", source_type: "native-message", source_id: "message" },
    { operation: "find", source_type: "native-call", source_id: "call", source_session_id: "s" },
    { operation: "find", source_type: "external-ref", source_id: "https://example.org/issue", source_session_id: "s" },
    { ...link, phase: "verification" }, { ...link, phase: "coordination", assessment: "pass" },
    { ...link, phase: "continuation" }, { ...link, phase: "coordination", confidence: "uncertain" },
    { ...link, phase: "coverage-gap" }, { ...link, phase: "coordination", gap_reason: "unknown" },
  )
  const query = { operation: "query", action_id: action.id, record_id: record.id, projection: "fields", fields: ["statement"] }
  add("record", true, query, { operation: "query", action_id: action.id, record_id: record.id, response_format: "json" })
  add("record", false,
    { ...query, record_id: undefined }, { ...query, fields: undefined }, { ...query, projection: undefined },
    { operation: "add", kind: "qa", statement: "No verdict" },
    { operation: "add", kind: "result", statement: "Not a formatted write", response_format: "json" },
    { operation: "query", session_only: true, action_id: action.id }, { operation: "complete", statement: "No reference" },
  )
  add("action", true, { operation: "list" }, { operation: "create", title: "Separate goal", goal: "Synthetic test only" })
  add("action", false,
    { operation: "create", title: "Missing goal" }, { operation: "create", goal: "Missing title" },
    { operation: "update", action_id: action.id, title: "Missing revision" }, { operation: "update", expected_revision: 1 },
  )
  add("plan", true, { operation: "read", action_id: action.id }, { operation: "save", action_id: action.id, expected_revision: 0, nodes: [] })
  add("plan", false,
    { operation: "read" }, { operation: "save", action_id: action.id, nodes: [] },
    { operation: "save", action_id: action.id, expected_revision: 1 },
  )
  add("trace", true, { operation: "timeline" }, { operation: "timeline", response_format: "json" })
  add("trace", false,
    { operation: "children", response_format: "html" }, { operation: "timeline", response_format: "markdown" },
    { operation: "source", fields: ["status"] }, { operation: "source", message_id: "message", fields: ["status"] },
    { operation: "source", message_id: "message", part_id: "part" },
  )
  add("tweak", true, { operation: "list" }, { operation: "read", id: candidate.id })
  add("tweak", false,
    { operation: "propose", target_kind: "skill", target_id: "fixture", base_sha256: "a".repeat(64), candidate_content: "Missing hypothesis" },
    { operation: "read" }, { operation: "retire" },
    { operation: "trial", id: candidate.id, statement: "Missing effect" },
    { operation: "trial", id: candidate.id, observed_effect: "inconclusive" },
  )
  add("insights", true, { operation: "window" }, { operation: "evaluation-status" })
  add("insights", false, ...["evaluation", "evaluation-members", "evaluation-sources", "evaluation-observations", "evaluation-preparation",
    "evaluation-preparation-members", "evaluation-preparation-source", "evaluation-admission"].map(operation => ({ operation })))
  add("context", true, {}, { mode: "independent" })
  add("context", false, { node_id: "missing-action" }, { clear: true, action_id: action.id }, { mode: "independent", handoff_id: record.id })
  const trends = { operation: "compare", since_at: "2026-01-01T00:00:00.000Z", until_at: "2026-02-01T00:00:00.000Z", as_of_at: "2026-03-01T00:00:00.000Z" }
  add("trends", true, { ...trends, population: "all-linked" })
  add("trends", false, { ...trends, population: "selected" }, { ...trends, population: "all-linked", objective_ids: [objective.id] })
  add("agents", true, {})
  const channel = "pr-123"
  await f.context("peer", "author")
  add("channel", true, { operation: "read", session_id: "peer" })
  add("channel", false, { operation: "read" }, { operation: "send", message: "missing address" },
    { operation: "read", channel, session_id: "peer" }, { operation: "join", session_id: "peer" },
    { operation: "close", session_id: "peer" }, { operation: "send", session_id: "peer" })
  add("channel", true, { operation: "join", channel }, { operation: "read", channel, after: 0 })
  add("channel", false, { operation: "join", channel: "../unsafe" }, { operation: "send", channel, message: "  " },
    { operation: "send", channel, session_id: "forged", message: "test" }, { operation: "join", channel, message: "test" },
    { operation: "read", channel, after: -1 }, { operation: "close", channel, after: 0 })
  add("channel", true, { operation: "close", channel })
  const results = []
  for (const c of cases) {
    const input = JSON.parse(JSON.stringify(c.input))
    try { await f.invoke(c.tool, input); results.push({ ...c, input, runtime_ok: true }) }
    catch (error) { results.push({ ...c, input, runtime_ok: false, error: error instanceof Error ? error.message : String(error) }) }
  }
  await writeFile(output, JSON.stringify({ format: "loom-tool-schema-contracts/v1",
    schemas: Object.fromEntries([...f.tools].map(([name, tool]) => [name, tool.input])), cases: results,
    // Validate the actual published JSON lines, independent of callback cases.
    examples: Object.fromEntries([...f.tools].map(([name, tool]) => [name,
      tool.description.split("\n").filter((line: string) => line.startsWith("{")).map((line: string) => JSON.parse(line))])),
    native_effects: { creates: f.sessionCreates.length, prompts: f.sessionPrompts.length, notices: f.nativeInputs.length },
  }))
} finally {
  try {
    if (fixtureRuntime) {
      const f = fixtureRuntime
      try {
        let after: number | undefined
        do {
          const page = (await f.invoke("workspace", { operation: "list", limit: 50, ...(after === undefined ? {} : { after }) })).result
          for (const workspace of page.items) {
            for (const holder of workspace.holders) await f.invoke("workspace", { operation: "release", workspace_id: workspace.id,
              holder_session_id: holder, quiescent: true, reason: "All synthetic fixture commands have completed" }, workspace.owner_session_id)
            await f.invoke("workspace", { operation: "remove", workspace_id: workspace.id, quiescent: true,
              disposition: { kind: "discard", reason: "Disposable schema fixture; assertions and report are retained separately" } }, workspace.owner_session_id)
          }
          after = page.next_after ?? undefined
        } while (after !== undefined)
        workspacesRemoved = true
      } finally { await f.close() }
    }
  } finally {
    if (previousWorkspaceRoot === undefined) delete process.env.AGENT_WORKSPACE_ROOT
    else process.env.AGENT_WORKSPACE_ROOT = previousWorkspaceRoot
    // A manager refusal preserves the fixture for inspection rather than bypassing it.
    if (!fixtureRuntime || workspacesRemoved) await rm(fixture, { recursive: true, force: true })
  }
}
