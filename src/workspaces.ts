import { randomUUID } from "node:crypto"
import { execFile } from "node:child_process"
import { lstat, mkdir, opendir, readFile, readdir, realpath, rm, rmdir, statfs } from "node:fs/promises"
import { homedir, hostname } from "node:os"
import { isAbsolute, join, resolve, sep } from "node:path"
import { promisify } from "node:util"
import { canonical, digest, uid, ProcessingBudget, type Actor, type Focus } from "./model.js"
import type { SQL, Store } from "./store.js"

export type WorkspaceRetention = "scratch" | "work"
export type WorkspaceKind = "directory" | "worktree"
export type WorkspaceState = "creating" | "active" | "removing" | "removed" | "attention"
export type WorkspaceDisposition = { kind: "discard" | "preserved"; reason: string; refs?: string[] }
type Identity = { device: number; inode: number }
type OperationOwner = { token: string; pid: number; host: string }
export type Workspace = {
  id: string; request_id: string; request_fingerprint: string; project_scope: string;
  created_by: string; owner_session_id: string; purpose: string;
  retention: WorkspaceRetention; storage_class: WorkspaceRetention; kind: WorkspaceKind;
  root: string; path: string; state: WorkspaceState; holders: string[];
  created_at: string; updated_at: string; revision: number; focus?: Focus;
  identity?: Identity; root_identity?: Identity; initial_commit?: string;
  operation_owner?: OperationOwner; review_after?: string; retained_reason?: string;
  pending_operation?: "create" | "remove";
  effect_completed?: "create" | "remove";
  disposition?: WorkspaceDisposition; problem?: string; last_record_id?: string;
}
export type WorkspaceInput =
  | { operation: "create"; request_id: string; retention: WorkspaceRetention; kind?: WorkspaceKind; purpose: string; ref?: string }
  | { operation: "list"; action_id?: string; owner_session_id?: string; include_removed?: boolean; after?: number; limit?: number }
  | { operation: "get" | "acquire" | "reconcile"; workspace_id: string }
  | { operation: "release"; workspace_id: string; quiescent: true; holder_session_id?: string; reason?: string; note?: string }
  | { operation: "retain"; workspace_id: string; reason: string; review_after?: string }
  | { operation: "handoff"; workspace_id: string; owner_session_id: string; reason: string }
  | { operation: "remove"; workspace_id: string; quiescent: true; disposition: WorkspaceDisposition; discard_generated?: string[] }
export type WorkspaceAuthorization = (resources: string[], effect: "read" | "write" | "delete") => Promise<void>
export type WorkspaceOptions = {
  projectScope: string; projectRoot: string; root?: string;
  env?: Record<string, string | undefined>; allowMemoryFilesystem?: boolean;
}
export type WorkspaceUsage = {
  status: "measured" | "partial" | "unavailable" | "removed";
  apparent_bytes?: number; allocated_bytes?: number | null; entries?: number;
  max_entries: number; reason?: string;
}

export function workspaceRoot(env: Record<string, string | undefined> = process.env): string {
  const root = env.AGENT_WORKSPACE_ROOT ?? join(env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "agent-workspaces")
  if (!isAbsolute(root)) throw new Error("Workspace root must be an absolute path")
  return resolve(root)
}

const runFile = promisify(execFile)
const now = () => new Date().toISOString()
const failure = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 1000)
const isMissing = (error: unknown) => !!error && typeof error === "object" && "code" in error && error.code === "ENOENT"
const identity = (value: { dev: number; ino: number }): Identity => ({ device: value.dev, inode: value.ino })
const sameIdentity = (a: Identity | undefined, b: Identity) => a?.device === b.device && a.inode === b.inode
const memoryFilesystem = (type: number) => [0x01021994, 0x858458f6].includes(type)
async function volume(path: string) {
  const fs = await statfs(path)
  const free = Number(fs.bavail) * Number(fs.bsize)
  return { free_bytes: Number.isSafeInteger(free) ? free : null,
    filesystem_type: Number(fs.type), is_memory_filesystem: memoryFilesystem(Number(fs.type)),
    exhausted: fs.bavail === 0 || fs.files > 0 && fs.ffree === 0 }
}
async function childMounts(path: string): Promise<string[]> {
  if (process.platform !== "linux") return []
  const mounts = await readFile("/proc/self/mountinfo", "utf8")
  return mounts.split("\n").flatMap(line => {
    const mount = line.split(" ")[4]?.replace(/\\([0-7]{3})/g, (_, octal: string) => String.fromCharCode(parseInt(octal, 8)))
    return mount && (mount === path || mount.startsWith(path + sep)) ? [mount] : []
  })
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Workspace input must be an object")
  return value as Record<string, unknown>
}
function text(value: unknown, name: string, max = 2000): string {
  if (typeof value !== "string" || !value.trim() || value.length > max * 2 || Array.from(value).length > max)
    throw new Error(`${name} must be nonempty text of at most ${max} characters`)
  return value
}
function fields(value: Record<string, unknown>, names: string[]) {
  for (const key of Object.keys(value)) if (!names.includes(key)) throw new Error(`Unsupported workspace field: ${key}`)
}
function strings(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.length > 50) throw new Error(`${name} must be a list of at most 50 values`)
  return value.map(item => text(item, name))
}
function disposition(value: unknown): WorkspaceDisposition {
  const input = object(value)
  fields(input, ["kind", "reason", "refs"])
  if (input.kind !== "discard" && input.kind !== "preserved") throw new Error("Disposition kind must be discard or preserved")
  const refs = input.refs === undefined ? undefined : strings(input.refs, "disposition refs")
  if (input.kind === "preserved" && !refs?.length) throw new Error("Preserved outputs require at least one reference; references are caller-attested, not content verification")
  return { kind: input.kind, reason: text(input.reason, "disposition reason"), ...(refs ? { refs } : {}) }
}
function relativeOutput(value: string): string {
  if (isAbsolute(value) || value.includes("\\") || value.split("/").some(part => !part || part === "." || part === ".." || part === ".git"))
    throw new Error("discard_generated requires ordinary workspace-relative paths, excluding .git")
  return value
}
function parseInput(value: unknown): WorkspaceInput {
  const input = object(value), operation = input.operation
  if (operation === "create") {
    fields(input, ["operation", "request_id", "retention", "kind", "purpose", "ref"])
    if (input.retention !== "scratch" && input.retention !== "work") throw new Error("retention must be scratch or work")
    const kind = input.kind ?? "directory"
    if (kind !== "directory" && kind !== "worktree") throw new Error("kind must be directory or worktree")
    if (input.ref !== undefined && kind !== "worktree") throw new Error("Only a worktree accepts ref")
    return { operation, request_id: uid(input.request_id, "request_id"), retention: input.retention, kind,
      purpose: text(input.purpose, "purpose"), ...(input.ref === undefined ? {} : { ref: text(input.ref, "ref", 500) }) }
  }
  if (operation === "list") {
    fields(input, ["operation", "action_id", "owner_session_id", "include_removed", "after", "limit"])
    if (input.include_removed !== undefined && typeof input.include_removed !== "boolean") throw new Error("include_removed must be boolean")
    if (input.after !== undefined && (!Number.isSafeInteger(input.after) || Number(input.after) < 0)) throw new Error("after must be a nonnegative integer")
    if (input.limit !== undefined && (!Number.isSafeInteger(input.limit) || Number(input.limit) < 1 || Number(input.limit) > 50)) throw new Error("limit must be 1-50")
    return { operation, ...(input.action_id === undefined ? {} : { action_id: uid(input.action_id) }),
      ...(input.owner_session_id === undefined ? {} : { owner_session_id: uid(input.owner_session_id) }),
      ...(input.include_removed === undefined ? {} : { include_removed: input.include_removed }),
      ...(input.after === undefined ? {} : { after: Number(input.after) }), ...(input.limit === undefined ? {} : { limit: Number(input.limit) }) }
  }
  const workspace_id = uid(input.workspace_id, "workspace_id")
  if (operation === "get" || operation === "acquire" || operation === "reconcile") {
    fields(input, ["operation", "workspace_id"]); return { operation, workspace_id }
  }
  if (operation === "release") {
    fields(input, ["operation", "workspace_id", "quiescent", "holder_session_id", "reason", "note"])
    if (input.quiescent !== true) throw new Error("release requires quiescent:true: the caller attests this holder has stopped using the workspace")
    return { operation, workspace_id, quiescent: true,
      ...(input.holder_session_id === undefined ? {} : { holder_session_id: uid(input.holder_session_id) }),
      ...(input.reason === undefined ? {} : { reason: text(input.reason, "reason") }),
      ...(input.note === undefined ? {} : { note: text(input.note, "note") }) }
  }
  if (operation === "retain") {
    fields(input, ["operation", "workspace_id", "reason", "review_after"])
    if (input.review_after !== undefined && (typeof input.review_after !== "string" || input.review_after.length > 40 || !/^\d{4}-\d\d-\d\dT.*Z$/.test(input.review_after) || !Number.isFinite(Date.parse(input.review_after))))
      throw new Error("review_after must be an ISO UTC timestamp; it is a reminder, never a deletion deadline")
    return { operation, workspace_id, reason: text(input.reason, "reason"), ...(input.review_after === undefined ? {} : { review_after: input.review_after }) }
  }
  if (operation === "handoff") {
    fields(input, ["operation", "workspace_id", "owner_session_id", "reason"])
    return { operation, workspace_id, owner_session_id: uid(input.owner_session_id), reason: text(input.reason, "reason") }
  }
  if (operation === "remove") {
    fields(input, ["operation", "workspace_id", "quiescent", "disposition", "discard_generated"])
    if (input.quiescent !== true) throw new Error("remove requires quiescent:true; absence of registered holders is not process-death evidence")
    return { operation, workspace_id, quiescent: true, disposition: disposition(input.disposition),
      ...(input.discard_generated === undefined ? {} : { discard_generated: strings(input.discard_generated, "discard_generated").map(relativeOutput) }) }
  }
  throw new Error("Unknown workspace operation")
}

function decode(row: unknown): Workspace {
  const source = object(row)
  if (typeof source.data !== "string" || source.data.length > 131072) throw new Error("Workspace registry entry is unavailable or oversized")
  const value = object(JSON.parse(source.data))
  // Registry corruption must not turn an ID-based operation into arbitrary path removal.
  uid(value.id); uid(value.project_scope); uid(value.created_by); uid(value.owner_session_id)
  if (typeof value.root !== "string" || !isAbsolute(value.root) || resolve(value.root) !== value.root
    || (value.storage_class !== "scratch" && value.storage_class !== "work")
    || value.path !== join(value.root, value.storage_class, String(value.project_scope), String(value.id))
    || (value.retention !== "scratch" && value.retention !== "work")
    || (value.kind !== "directory" && value.kind !== "worktree")
    || !["creating", "active", "removing", "removed", "attention"].includes(String(value.state))
    || !Array.isArray(value.holders) || value.holders.length > 100 || !Number.isSafeInteger(value.revision))
    throw new Error("Workspace registry entry has invalid identity or lifecycle fields")
  value.holders.forEach(holder => uid(holder))
  for (const name of ["identity", "root_identity"]) if (value[name] !== undefined) {
    const id = object(value[name])
    if (!Number.isSafeInteger(id.device) || !Number.isSafeInteger(id.inode)) throw new Error("Workspace filesystem identity is invalid")
  }
  if (value.operation_owner !== undefined) {
    const owner = object(value.operation_owner)
    uid(owner.token)
    if (!Number.isSafeInteger(owner.pid) || Number(owner.pid) < 1 || typeof owner.host !== "string") throw new Error("Workspace operation owner is invalid")
  }
  if (value.focus !== undefined) { const focus = object(value.focus); uid(focus.action_id); if (focus.node_id !== undefined) uid(focus.node_id) }
  if (value.disposition !== undefined) disposition(value.disposition)
  if (value.pending_operation !== undefined && value.pending_operation !== "create" && value.pending_operation !== "remove")
    throw new Error("Workspace pending operation is invalid")
  if (value.effect_completed !== undefined && (value.effect_completed !== value.pending_operation
    || value.effect_completed !== "create" && value.effect_completed !== "remove"))
    throw new Error("Workspace completion receipt does not match its pending operation")
  // Remaining fields are descriptive data written exclusively by this module.
  return value as Workspace
}

async function git(directory: string, args: string[], signal?: AbortSignal): Promise<string> {
  const result = await runFile("git", ["-c", "core.hooksPath=/dev/null", ...args], {
    cwd: directory, encoding: "utf8", timeout: 60000, maxBuffer: 1048576, signal,
  })
  return result.stdout
}

function operationMayBeRunning(owner: OperationOwner | undefined): boolean {
  if (!owner) return false
  if (owner.host !== hostname()) return true
  try { process.kill(owner.pid, 0); return true }
  catch (error) { return !(error && typeof error === "object" && "code" in error && error.code === "ESRCH") }
}

/** Managed resource ownership is cooperative; it does not contain shell writes. */
export class Workspaces {
  readonly root: string
  constructor(private readonly db: SQL, private readonly store: Store, private readonly options: WorkspaceOptions) {
    uid(options.projectScope, "workspace project scope")
    if (!isAbsolute(options.projectRoot)) throw new Error("Workspace projectRoot must be absolute")
    this.root = options.root === undefined ? workspaceRoot(options.env) : workspaceRoot({ AGENT_WORKSPACE_ROOT: options.root })
    db.exec(`CREATE TABLE IF NOT EXISTS managed_workspaces (
      id TEXT PRIMARY KEY, project_scope TEXT NOT NULL, created_by TEXT NOT NULL, request_id TEXT NOT NULL, data TEXT NOT NULL,
      UNIQUE(project_scope,created_by,request_id));
      CREATE INDEX IF NOT EXISTS managed_workspaces_owner ON managed_workspaces(project_scope,json_extract(data,'$.owner_session_id'),json_extract(data,'$.state'));
      CREATE INDEX IF NOT EXISTS managed_workspaces_action ON managed_workspaces(project_scope,json_extract(data,'$.focus.action_id'));`)
  }

  private transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE")
    try { const result = fn(); this.db.exec("COMMIT"); return result }
    catch (error) { this.db.exec("ROLLBACK"); throw error }
  }

  private read(id: string): Workspace {
    const row = this.db.prepare("SELECT data FROM managed_workspaces WHERE id=? AND project_scope=?").get(uid(id), this.options.projectScope)
    if (!row) throw new Error("Unknown managed workspace")
    return decode(row)
  }

  private save(actor: Actor, workspace: Workspace, operation: string, details: Record<string, unknown> = {}): Workspace {
    workspace.updated_at = now(); workspace.revision++
    const record = this.store.observe(actor, workspace.focus, {
      phase: "workspace-lifecycle", operation, workspace_id: workspace.id,
      statement: `Managed workspace ${operation}: ${workspace.purpose}`,
      path: workspace.path, purpose: workspace.purpose, retention: workspace.retention,
      owner_session_id: workspace.owner_session_id, holders: workspace.holders,
      state: workspace.state, ...(workspace.disposition ? { disposition: workspace.disposition } : {}), ...details,
      ...(workspace.pending_operation ? { pending_operation: workspace.pending_operation } : {}),
      ...(workspace.effect_completed ? { effect_completed: workspace.effect_completed } : {}),
    })
    workspace.last_record_id = record.id
    this.db.prepare("UPDATE managed_workspaces SET data=? WHERE id=? AND project_scope=?")
      .run(canonical(workspace, new ProcessingBudget(131072)), workspace.id, this.options.projectScope)
    return workspace
  }

  private available(workspace: Workspace) {
    if (workspace.operation_owner) throw new Error("Workspace has an unfinished filesystem operation; reconcile it after that process has stopped")
    if (workspace.state === "removed") throw new Error("Workspace was removed; its lifecycle record remains available")
  }

  private owner(actor: Actor, workspace: Workspace) {
    if (workspace.owner_session_id !== actor.session_id) throw new Error("Only the accountable owner may perform this operation; use an authorized handoff for recovery")
  }

  private resources(workspace?: Workspace): string[] {
    return workspace ? [workspace.root, workspace.path, `loom:workspace:${this.options.projectScope}:${workspace.id}`,
      ...(workspace.kind === "worktree" ? [this.options.projectRoot] : [])]
      : [this.root, `loom:workspace:${this.options.projectScope}`]
  }

  private page(input: Extract<WorkspaceInput, { operation: "list" }>) {
    const where = ["project_scope=?", "rowid>?"]
    const values: (string | number)[] = [this.options.projectScope, input.after ?? 0]
    if (!input.include_removed) where.push("json_extract(data,'$.state')<>'removed'")
    if (input.action_id) { where.push("json_extract(data,'$.focus.action_id')=?"); values.push(input.action_id) }
    if (input.owner_session_id) { where.push("json_extract(data,'$.owner_session_id')=?"); values.push(input.owner_session_id) }
    const limit = input.limit ?? 20
    const rows = this.db.prepare(`SELECT rowid AS sequence,data FROM managed_workspaces WHERE ${where.join(" AND ")} ORDER BY rowid LIMIT ?`).all(...values, limit + 1)
    const page = rows.slice(0, limit)
    return { items: page.map(row => ({ ...decode(row), sequence: Number(object(row).sequence) })),
      next_after: rows.length > limit ? Number(object(page[page.length - 1]).sequence) : null,
      usage: "not measured; use get for a bounded filesystem measurement" }
  }

  /** Internal scheduling hint only; callers authorize before disclosing any registry content. */
  hasOpen(): boolean {
    return !!this.db.prepare("SELECT 1 FROM managed_workspaces WHERE project_scope=? AND json_extract(data,'$.state')<>'removed' LIMIT 1").get(this.options.projectScope)
  }

  summary(sessionID: string, focus?: Focus, limit = 5, additionalOwnerSessions: string[] = []) {
    uid(sessionID)
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 20) throw new Error("Workspace summary limit must be 1-20")
    if (!Array.isArray(additionalOwnerSessions) || additionalOwnerSessions.length > 50) throw new Error("Workspace summary accepts at most 50 authorized additional owners")
    const owners = [...new Set(additionalOwnerSessions.map(id => uid(id, "additional owner Session")))]
    const family = owners.length ? ` OR json_extract(data,'$.owner_session_id') IN (${owners.map(() => "?").join(",")})` : ""
    const rows = this.db.prepare(`SELECT data FROM managed_workspaces WHERE project_scope=? AND json_extract(data,'$.state')<>'removed'
      AND (json_extract(data,'$.owner_session_id')=? OR EXISTS(SELECT 1 FROM json_each(data,'$.holders') WHERE value=?)
        OR (? IS NOT NULL AND json_extract(data,'$.focus.action_id')=?)${family}) ORDER BY rowid LIMIT ?`)
      .all(this.options.projectScope, sessionID, sessionID, focus?.action_id ?? null, focus?.action_id ?? null, ...owners, limit + 1)
    return { items: rows.slice(0, limit).map(row => {
      const workspace = decode(row)
      return { id: workspace.id, purpose: workspace.purpose, retention: workspace.retention, state: workspace.state,
        owner_session_id: workspace.owner_session_id, holders: workspace.holders,
        cleanup_due: workspace.holders.length === 0 || workspace.state === "attention",
        review_due: !!workspace.review_after && Date.parse(workspace.review_after) <= Date.now(),
        ...(workspace.problem ? { problem: workspace.problem } : {}), last_record_id: workspace.last_record_id }
    }), more: rows.length > limit, qualification: "Registered cooperative use only; Session idleness, age and work completion do not prove safe deletion." }
  }

  async execute(actor: Actor, focus: Focus | undefined, raw: unknown,
    authorize: WorkspaceAuthorization, signal?: AbortSignal): Promise<unknown> {
    uid(actor.session_id); uid(actor.agent); signal?.throwIfAborted()
    const input = parseInput(raw)
    if (input.operation === "create") return this.create(actor, focus, input, authorize, signal)
    if (input.operation === "list") {
      await authorize(this.resources(), "read"); signal?.throwIfAborted()
      return this.page(input)
    }
    const initial = this.read(input.workspace_id)
    const extra = input.operation === "release" && input.holder_session_id ? [`loom:workspace:holder:${input.holder_session_id}`]
      : input.operation === "handoff" ? [`loom:workspace:owner:${input.owner_session_id}`] : []
    await authorize([...this.resources(initial), ...extra], input.operation === "get" ? "read" : input.operation === "remove" ? "delete" : "write")
    signal?.throwIfAborted()
    if (input.operation === "get") {
      const inspected = await this.inspect(input.workspace_id, signal)
      await authorize(this.resources(inspected), "read")
      signal?.throwIfAborted()
      if (this.read(input.workspace_id).revision !== inspected.revision) throw new Error("Workspace changed during final read admission; inspect again")
      return inspected
    }
    if (input.operation === "reconcile") return this.reconcile(actor, input.workspace_id, signal)
    if (input.operation === "remove") return this.remove(actor, input, signal)
    return this.transaction(() => {
      signal?.throwIfAborted()
      const workspace = this.read(input.workspace_id)
      this.available(workspace)
      if (input.operation === "acquire") {
        if (workspace.state !== "active") throw new Error("Only an active workspace can be acquired; reconcile unfinished creation first")
        if (workspace.holders.includes(actor.session_id)) return workspace
        if (workspace.holders.length >= 100) throw new Error("Workspace holder limit reached")
        workspace.holders.push(actor.session_id)
      } else if (input.operation === "release") {
        const holder = input.holder_session_id ?? actor.session_id
        if (holder !== actor.session_id) { this.owner(actor, workspace); text(input.reason, "reason for releasing another holder") }
        if (!workspace.holders.includes(holder)) return workspace
        workspace.holders = workspace.holders.filter(id => id !== holder)
        return this.save(actor, workspace, "released", { holder_session_id: holder,
          quiescence: "caller-attested; not measured process termination", ...(input.reason ? { reason: input.reason } : {}), ...(input.note ? { note: input.note } : {}) })
      } else if (input.operation === "retain") {
        this.owner(actor, workspace)
        workspace.retention = "work"; workspace.retained_reason = input.reason
        if (input.review_after) workspace.review_after = input.review_after
      } else if (input.operation === "handoff") {
        // Current native manage permission, not historical owner identity, admits explicit recovery handoff.
        workspace.owner_session_id = input.owner_session_id
      } else throw new Error("Unsupported workspace state operation")
      return this.save(actor, workspace, input.operation === "acquire" ? "acquired" : input.operation === "retain" ? "retained" : "handed-off",
        "reason" in input ? { reason: input.reason } : {})
    })
  }

  private async rootReady(root: string) {
    await mkdir(root, { recursive: true, mode: 0o700 })
    const info = await lstat(root)
    if (!info.isDirectory() || info.isSymbolicLink() || await realpath(root) !== root) throw new Error("Use a canonical workspace root without symlink components")
    await this.volumeReady(root)
    return identity(info)
  }

  private async volumeReady(path: string) {
    const capacity = await volume(path)
    if (!this.options.allowMemoryFilesystem && capacity.is_memory_filesystem)
      throw new Error("Workspace allocation is on tmpfs/ramfs; choose a disk-backed AGENT_WORKSPACE_ROOT and category directories")
    if (capacity.exhausted) throw new Error("Workspace volume has no available space or inodes; free capacity before allocation")
  }

  private async inspect(id: string, signal?: AbortSignal) {
    const workspace = this.read(id), max_entries = 10000
    let usage: WorkspaceUsage = { status: "unavailable", max_entries }
    let capacity: Awaited<ReturnType<typeof volume>> | undefined
    try {
      if (workspace.state === "removed") usage = { status: "removed", max_entries, reason: "Recorded removal; no workspace bytes measured" }
      else {
        const present = await this.checkedPath(workspace)
        if (!present) throw new Error("Workspace directory is missing; reconcile its registry record")
        capacity = await volume(workspace.path)
        const mounts = new Set(await childMounts(workspace.path))
        const pending = [workspace.path]
        const rootStat = await lstat(workspace.path)
        let apparent = 0, allocated: number | null = typeof rootStat.blocks === "number" ? rootStat.blocks * 512 : null, entries = 0, partial: string | undefined
        while (pending.length && entries < max_entries) {
          signal?.throwIfAborted()
          const directory = pending.pop()!
          if (mounts.has(directory)) { partial = "Nested mount excluded"; continue }
          const current = await lstat(directory)
          if (!current.isDirectory() || current.isSymbolicLink() || await realpath(directory) !== directory) { partial = "Changed directory excluded"; continue }
          for await (const entry of await opendir(directory)) {
            signal?.throwIfAborted()
            if (entries >= max_entries) { partial = "Entry limit reached"; break }
            const path = join(directory, entry.name), info = await lstat(path)
            entries++
            if (mounts.has(path) || info.isDirectory() && info.dev !== workspace.identity?.device) { partial = "Nested mount or filesystem excluded"; continue }
            if (typeof info.blocks === "number" && allocated !== null) allocated += info.blocks * 512; else allocated = null
            if (info.isSymbolicLink()) continue
            if (info.isDirectory()) pending.push(path)
            else if (info.isFile()) apparent += info.size
            else partial = "Special file excluded"
          }
        }
        if (pending.length) partial = "Entry limit reached"
        usage = { status: partial ? "partial" : "measured", apparent_bytes: apparent, allocated_bytes: allocated,
          entries, max_entries, ...(partial ? { reason: partial } : {}) }
        if (!await this.checkedPath(workspace)) usage = { status: "unavailable", max_entries, reason: "Workspace disappeared during inspection" }
      }
    } catch (error) {
      signal?.throwIfAborted()
      usage = { status: "unavailable", max_entries, reason: failure(error) }
    }
    signal?.throwIfAborted()
    if (this.read(id).revision !== workspace.revision) throw new Error("Workspace changed during usage inspection; inspect again")
    return { ...workspace, usage, ...(capacity ? { volume: capacity } : {}),
      usage_qualification: "Bounded live traversal, not an atomic snapshot or quota; symlink targets and nested mounts are excluded. Shared or hard-linked blocks may be counted more than once. Free space can change immediately." }
  }

  private async create(actor: Actor, focus: Focus | undefined, input: Extract<WorkspaceInput, { operation: "create" }>, authorize: WorkspaceAuthorization, signal?: AbortSignal) {
    const fingerprint = digest({ ...input, focus: focus ?? null })
    const existing = this.db.prepare("SELECT data FROM managed_workspaces WHERE project_scope=? AND created_by=? AND request_id=?")
      .get(this.options.projectScope, actor.session_id, input.request_id)
    if (existing) {
      const workspace = decode(existing)
      await authorize(this.resources(workspace), "write")
      signal?.throwIfAborted()
      const current = this.read(workspace.id)
      if (current.request_fingerprint !== fingerprint) throw new Error("request_id was already used with different workspace input or work scope")
      return current
    }
    const id = randomUUID(), path = join(this.root, input.retention, this.options.projectScope, id)
    await authorize([...this.resources(), path, ...(input.kind === "worktree" ? [this.options.projectRoot] : [])], "write")
    signal?.throwIfAborted()
    const rootIdentity = await this.rootReady(this.root)
    let initialCommit: string | undefined
    if (input.kind === "worktree") {
      const repository = (await git(this.options.projectRoot, ["rev-parse", "--show-toplevel"], signal)).trim()
      if (await realpath(repository) !== await realpath(this.options.projectRoot)) throw new Error("Managed worktrees require the current verified repository root")
      initialCommit = (await git(this.options.projectRoot, ["rev-parse", "--verify", "--end-of-options", `${input.ref ?? "HEAD"}^{commit}`], signal)).trim()
      if (!/^[0-9a-f]{40,64}$/.test(initialCommit)) throw new Error("Worktree ref did not resolve to a commit")
    }
    signal?.throwIfAborted()
    const workspace = this.transaction(() => {
      const raced = this.db.prepare("SELECT data FROM managed_workspaces WHERE project_scope=? AND created_by=? AND request_id=?")
        .get(this.options.projectScope, actor.session_id, input.request_id)
      if (raced) {
        const current = decode(raced)
        if (current.request_fingerprint !== fingerprint) throw new Error("request_id was already used with different workspace input or work scope")
        return current
      }
      if (focus) {
        this.store.action(focus.action_id)
        if (focus.node_id && !this.store.plan(focus.action_id).nodes.some(node => node.id === focus.node_id)) throw new Error("Unknown workspace work node")
      }
      const pending: Workspace = { id, request_id: input.request_id, request_fingerprint: fingerprint, project_scope: this.options.projectScope,
        created_by: actor.session_id, owner_session_id: actor.session_id, purpose: input.purpose, retention: input.retention, storage_class: input.retention,
        kind: input.kind ?? "directory", root: this.root, path, state: "creating", holders: [], created_at: now(), updated_at: now(), revision: 0,
        ...(focus ? { focus } : {}), root_identity: rootIdentity, ...(initialCommit ? { initial_commit: initialCommit } : {}),
        pending_operation: "create", operation_owner: { token: randomUUID(), pid: process.pid, host: hostname() } }
      this.db.prepare("INSERT INTO managed_workspaces(id,project_scope,created_by,request_id,data) VALUES(?,?,?,?,?)")
        .run(id, this.options.projectScope, actor.session_id, input.request_id, canonical(pending))
      return this.save(actor, pending, "create-intent")
    })
    if (workspace.id !== id) {
      // A concurrent retry may have won with another generated path. Its actual
      // registered resources need admission before returning that allocation.
      await authorize(this.resources(workspace), "write")
      signal?.throwIfAborted()
      return this.read(workspace.id)
    }
    try {
      for (const directory of [join(this.root, input.retention), join(this.root, input.retention, this.options.projectScope)]) {
        await mkdir(directory, { recursive: true, mode: 0o700 })
        if (await realpath(directory) !== directory || !(await lstat(directory)).isDirectory()) throw new Error("Managed workspace parent was replaced")
        // Category/project directories can be mount points on a different volume.
        await this.volumeReady(directory)
      }
      signal?.throwIfAborted()
      await mkdir(path, { mode: 0o700 })
      const createdIdentity = identity(await lstat(path))
      this.transaction(() => {
        const current = this.checkOperation(workspace); current.identity = createdIdentity
        this.save(actor, current, "allocated")
      })
      await this.volumeReady(path)
      if (initialCommit) await git(this.options.projectRoot, ["worktree", "add", "--detach", path, initialCommit], signal)
      await this.verifyCreation(this.checkOperation(workspace), signal)
      signal?.throwIfAborted()
      this.transaction(() => {
        const current = this.checkOperation(workspace); current.effect_completed = "create"
        this.save(actor, current, "create-effect-completed")
      })
      return this.transaction(() => {
        const current = this.checkOperation(workspace)
        current.state = "active"; current.holders = [actor.session_id]
        delete current.operation_owner; delete current.pending_operation; delete current.effect_completed
        return this.save(actor, current, "created")
      })
    } catch (error) {
      this.transaction(() => {
        const current = this.checkOperation(workspace); current.state = "attention"; current.problem = failure(error)
        delete current.operation_owner
        this.save(actor, current, "create-incomplete", { reason: current.problem })
      })
      throw error
    }
  }

  private checkOperation(workspace: Workspace): Workspace {
    const current = this.read(workspace.id)
    if (current.operation_owner?.token !== workspace.operation_owner?.token) throw new Error("Workspace operation ownership changed")
    return current
  }

  private async checkedPath(workspace: Workspace): Promise<boolean> {
    const root = await lstat(workspace.root)
    if (!sameIdentity(workspace.root_identity, identity(root)) || !root.isDirectory() || root.isSymbolicLink()
      || await realpath(workspace.root) !== workspace.root) throw new Error("Managed workspace root identity changed")
    try {
      const info = await lstat(workspace.path)
      if (!workspace.identity || !sameIdentity(workspace.identity, identity(info)) || !info.isDirectory() || info.isSymbolicLink()
        || await realpath(workspace.path) !== workspace.path) throw new Error("Workspace path identity changed; data was preserved")
      return true
    } catch (error) { if (isMissing(error)) return false; throw error }
  }

  private async registered(workspace: Workspace, signal?: AbortSignal): Promise<boolean> {
    const listing = await git(this.options.projectRoot, ["worktree", "list", "--porcelain", "-z"], signal)
    return listing.split("\0").includes(`worktree ${workspace.path}`)
  }

  private async verifyCreation(workspace: Workspace, signal?: AbortSignal) {
    if (!await this.checkedPath(workspace)) throw new Error("Created workspace directory is missing")
    await this.volumeReady(workspace.path)
    if (workspace.kind === "worktree") {
      if (!await this.registered(workspace, signal)) throw new Error("Created worktree registration is missing")
      if ((await git(workspace.path, ["rev-parse", "HEAD"], signal)).trim() !== workspace.initial_commit)
        throw new Error("Created worktree does not have its requested initial commit")
      await this.worktreeOutputs(workspace, [], signal)
    } else if ((await readdir(workspace.path)).length) throw new Error("Created directory is no longer empty; inspect its contents before recovery")
  }

  private async verifyRemoval(workspace: Workspace, signal?: AbortSignal) {
    if (await this.checkedPath(workspace) || workspace.kind === "worktree" && await this.registered(workspace, signal))
      throw new Error("Workspace removal has not completed; directory or Git registration remains")
  }

  private async scanForUnsafeContents(workspace: Workspace, signal?: AbortSignal) {
    if ((await childMounts(workspace.path)).length) throw new Error("Workspace contains a mount point; unmount it before cleanup")
    const pending = [workspace.path]
    let visited = 0
    while (pending.length) {
      signal?.throwIfAborted()
      const directory = pending.pop()!
      const current = await lstat(directory)
      if (!current.isDirectory() || current.isSymbolicLink() || await realpath(directory) !== directory) throw new Error("Workspace directory changed during inspection")
      for await (const entry of await opendir(directory)) {
        signal?.throwIfAborted()
        if (++visited > 200000) throw new Error("Workspace safety inspection exceeds 200000 entries; narrow generated outputs before cleanup")
        const path = join(directory, entry.name), info = await lstat(path)
        if (entry.name === ".git" && !(workspace.kind === "worktree" && directory === workspace.path && info.isFile()))
          throw new Error("Workspace contains another Git repository; preserve and remove it explicitly before cleanup")
        if (info.isSymbolicLink()) continue
        if (info.isDirectory()) {
          if (info.dev !== workspace.identity?.device) throw new Error("Workspace contains another filesystem; data was preserved")
          pending.push(path)
        } else if (!info.isFile()) throw new Error("Workspace contains a socket or special file; stop its users before cleanup")
      }
    }
  }

  private async worktreeOutputs(workspace: Workspace, generated: string[], signal?: AbortSignal): Promise<string[]> {
    if (!await this.registered(workspace, signal)) {
      if ((await readdir(workspace.path)).length === 0) return []
      throw new Error("Managed Git worktree registration is missing; data was preserved")
    }
    const actualRoot = (await git(workspace.path, ["rev-parse", "--show-toplevel"], signal)).trim()
    const common = (await git(workspace.path, ["rev-parse", "--path-format=absolute", "--git-common-dir"], signal)).trim()
    const expectedCommon = (await git(this.options.projectRoot, ["rev-parse", "--path-format=absolute", "--git-common-dir"], signal)).trim()
    if (await realpath(actualRoot) !== workspace.path || await realpath(common) !== await realpath(expectedCommon))
      throw new Error("Worktree Git identity changed; data was preserved")
    const output = await git(workspace.path, ["status", "--porcelain=v1", "-z", "--ignored=matching", "--untracked-files=all"], signal)
    const discard: string[] = []
    for (const item of output.split("\0").filter(Boolean)) {
      const status = item.slice(0, 2), path = item.slice(3)
      if (status !== "??" && status !== "!!") throw new Error("Worktree has tracked modifications; preserve them before cleanup")
      const clean = path.endsWith("/") ? path.slice(0, -1) : path
      relativeOutput(clean)
      if (workspace.retention !== "scratch" || !generated.some(value => clean === value || clean.startsWith(value + "/")))
        throw new Error("Worktree has untracked or ignored files; preserve them or explicitly name disposable scratch outputs")
      if ((await git(workspace.path, ["ls-files", "--", clean], signal)).trim()) throw new Error("Generated output includes tracked files; data was preserved")
      discard.push(clean)
    }
    // A reset can leave valuable commits only in this worktree's HEAD reflog.
    const heads = new Set((await git(workspace.path, ["reflog", "show", "--format=%H", "HEAD"], signal)).trim().split("\n").filter(Boolean))
    heads.add((await git(workspace.path, ["rev-parse", "HEAD"], signal)).trim())
    if (heads.size > 1000) throw new Error("Worktree commit-preservation inspection exceeds 1000 entries")
    for (const commit of heads) {
      if (commit === workspace.initial_commit) continue
      const refs = await git(workspace.path, ["for-each-ref", `--contains=${commit}`, "--format=%(refname)", "refs/heads", "refs/remotes", "refs/tags", "refs/stash"], signal)
      if (!refs.trim()) throw new Error("Worktree contains commits without a preserving Git reference; create a branch or other durable ref before cleanup")
    }
    return discard
  }

  private async remove(actor: Actor, input: Extract<WorkspaceInput, { operation: "remove" }>, signal?: AbortSignal) {
    const { workspace, previous } = this.transaction(() => {
      const current = this.read(input.workspace_id)
      const previous = { ...current }
      this.owner(actor, current)
      if (current.state === "removed") return { workspace: current, previous }
      this.available(current)
      if (current.holders.length) throw new Error("Workspace is still acquired; each holder must explicitly release its use")
      if (current.effect_completed === "remove") throw new Error("Removal effects are already recorded complete; reconcile the pending outcome")
      current.state = "removing"; current.disposition = input.disposition
      current.pending_operation = "remove"; current.operation_owner = { token: randomUUID(), pid: process.pid, host: hostname() }
      delete current.effect_completed
      return { workspace: this.save(actor, current, "remove-intent", { quiescence: "caller-attested; not measured process termination" }), previous }
    })
    if (workspace.state === "removed") return workspace
    let effectStarted = false
    try {
      if (!await this.checkedPath(workspace)) throw new Error(`${workspace.kind === "worktree" ? "The registered worktree" : "Workspace"} directory is missing before removal; its disposition is unknown and Git registration and recovery evidence were preserved`)
      await this.scanForUnsafeContents(workspace, signal)
      const outputs = workspace.kind === "worktree" ? await this.worktreeOutputs(workspace, input.discard_generated ?? [], signal) : []
      signal?.throwIfAborted()
      if (!await this.checkedPath(workspace)) throw new Error("Workspace directory disappeared during inspection; recovery evidence was preserved")
      effectStarted = true
      if (workspace.kind === "worktree") {
        for (const output of outputs) await rm(join(workspace.path, output), { recursive: true, force: false })
        if (await this.registered(workspace, signal)) {
          if (!await this.checkedPath(workspace)) throw new Error("The registered worktree directory is missing; Git registration and recovery evidence were preserved")
          await git(this.options.projectRoot, ["worktree", "remove", "--", workspace.path], signal)
        } else await rmdir(workspace.path)
      } else await rm(workspace.path, { recursive: true, force: false })
      await this.verifyRemoval(workspace, signal)
      // A durable receipt distinguishes successful effects from intent plus
      // missing data. A crash before this checkpoint leaves disposition unknown.
      this.transaction(() => {
        const current = this.checkOperation(workspace); current.effect_completed = "remove"
        this.save(actor, current, "remove-effect-completed")
      })
      return this.transaction(() => {
        const current = this.checkOperation(workspace)
        current.state = "removed"; delete current.operation_owner; delete current.pending_operation; delete current.effect_completed; delete current.problem
        return this.save(actor, current, "removed", { output_preservation: "caller-attested disposition; Git preservation checks executed for existing worktrees" })
      })
    } catch (error) {
      let stillActive = false
      if (!effectStarted && previous.state === "active") {
        try { stillActive = await this.checkedPath(workspace) && (workspace.kind === "directory" || await this.registered(workspace, signal)) }
        catch { /* Failed inspection cannot establish that the prior active resource is intact. */ }
      }
      this.transaction(() => {
        const current = this.checkOperation(workspace)
        current.state = "attention"; delete current.operation_owner
        if (!effectStarted) {
          // A refused cleanup must not erase the operation already requiring
          // recovery. Only a previously active, verified resource stays active.
          if (stillActive) current.state = "active"
          for (const name of ["pending_operation", "effect_completed", "disposition"] as const) {
            delete current[name]
          }
          if (previous.pending_operation) current.pending_operation = previous.pending_operation
          if (previous.effect_completed) current.effect_completed = previous.effect_completed
          if (previous.disposition) current.disposition = previous.disposition
        }
        current.problem = !effectStarted && previous.problem ? previous.problem : failure(error)
        this.save(actor, current, effectStarted ? "remove-incomplete" : "remove-blocked", { reason: failure(error) })
      })
      throw error
    }
  }

  private async reconcile(actor: Actor, id: string, signal?: AbortSignal) {
    const workspace = this.read(id)
    if (workspace.state === "removed") return workspace
    if (operationMayBeRunning(workspace.operation_owner)) throw new Error("Recorded operation process may still be running; reconciliation will not take over its effects")
    let state: WorkspaceState = "attention", problem: string | undefined = workspace.problem
    try {
      const present = await this.checkedPath(workspace)
      const registered = workspace.kind === "worktree" ? await this.registered(workspace, signal) : false
      if (workspace.pending_operation === "create") {
        if (workspace.effect_completed !== "create") throw new Error("Creation has no completion receipt; inspect the unfinished allocation before explicit cleanup")
        await this.verifyCreation(workspace, signal)
        state = "active"; problem = undefined
      } else if (workspace.pending_operation === "remove") {
        if (workspace.effect_completed !== "remove") throw new Error("Removal has no completion receipt; missing or remaining data requires inspection, not a successful cleanup record")
        if (present || registered) throw new Error("Recorded removal does not match the remaining directory or Git registration")
        state = "removed"; problem = undefined
      } else if (present && (workspace.kind === "directory" || registered)) { state = "active"; problem = undefined }
      else throw new Error("Workspace directory or Git registration is incomplete; inspect before an explicit cleanup or repair")
    } catch (error) { problem ??= failure(error) }
    signal?.throwIfAborted()
    return this.transaction(() => {
      const current = this.read(id)
      if (current.revision !== workspace.revision) throw new Error("Workspace changed during reconciliation; inspect again")
      if (state === "active" && current.pending_operation === "create" && current.holders.length === 0) current.holders = [current.created_by]
      current.state = state
      delete current.operation_owner
      if (state !== "attention") { delete current.pending_operation; delete current.effect_completed }
      if (problem) current.problem = problem; else delete current.problem
      return this.save(actor, current, "reconciled", { effect: "observation and registry reconciliation only; no filesystem removal or inferred release" })
    })
  }
}
