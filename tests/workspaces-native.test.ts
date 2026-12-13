import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { execFile } from "node:child_process"
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises"
import { hostname } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { Store } from "../src/store.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { Workspaces, workspaceRoot, type Workspace, type WorkspaceAuthorization, type WorkspaceInput } from "../src/workspaces.js"
import type { Actor, Focus } from "../src/model.js"

const runFile = promisify(execFile)
const owner: Actor = { session_id: "owner", agent: "engineer" }
const reviewer: Actor = { session_id: "reviewer", agent: "reviewer" }
const allow: WorkspaceAuthorization = async () => {}
const discard = { kind: "discard" as const, reason: "This controlled fixture has no outputs to preserve" }
const isPresent = async (path: string) => { try { await lstat(path); return true } catch { return false } }

async function fixture() {
  const directory = await mkdtemp(join(process.cwd(), ".loom-workspaces-test-"))
  const root = join(directory, "managed"), repository = join(directory, "repository"), database = join(directory, "ledger.sqlite")
  await mkdir(repository)
  let db = new Database(database), store = new Store(sqliteConnection(db))
  let manager = new Workspaces(sqliteConnection(db), store, { projectScope: "test-project", projectRoot: repository, root })
  const execute = (input: WorkspaceInput, actor = owner, focus?: Focus, authorize = allow) => manager.execute(actor, focus, input, authorize)
  const create = async (request_id: string, retention: "scratch" | "work" = "scratch", kind: "directory" | "worktree" = "directory", focus?: Focus) =>
    await execute({ operation: "create", request_id, retention, kind, purpose: "Controlled workspace lifecycle fixture" }, owner, focus) as Workspace
  const release = async (id: string, actor = owner) => execute({ operation: "release", workspace_id: id, quiescent: true }, actor)
  const remove = async (id: string, actor = owner) => execute({ operation: "remove", workspace_id: id, quiescent: true, disposition: discard }, actor)
  const git = async (...args: string[]) => (await runFile("git", ["-C", repository, ...args], { encoding: "utf8" })).stdout.trim()
  const initializeGit = async () => {
    await git("init", "-b", "main")
    await git("config", "user.name", "Workspace Fixture")
    await git("config", "user.email", "fixture@example.invalid")
    await writeFile(join(repository, "tracked.txt"), "baseline\n")
    await writeFile(join(repository, ".gitignore"), "generated/\n")
    await git("add", ".")
    await git("-c", "core.hooksPath=/dev/null", "commit", "-m", "Fixture baseline")
  }
  return {
    directory, root, repository, execute, create, release, remove, git, initializeGit,
    get db() { return db }, get store() { return store }, get manager() { return manager },
    reopen() {
      db.close(true); db = new Database(database); store = new Store(sqliteConnection(db))
      manager = new Workspaces(sqliteConnection(db), store, { projectScope: "test-project", projectRoot: repository, root })
    },
    async close() { db.close(true); await rm(directory, { recursive: true, force: true }) },
  }
}

test("managed scratch creation, release, removal and exact lifecycle records survive reopening", async () => {
  const f = await fixture()
  try {
    expect(f.manager.hasOpen()).toBe(false)
    const action = f.store.create("Test a branch", "Run a bounded test", owner)
    const first = await f.create("scratch-1", "scratch", "directory", { action_id: action.id })
    expect(f.manager.hasOpen()).toBe(true)
    expect(first.path).toBe(join(f.root, "scratch", "test-project", first.id))
    expect(first.holders).toEqual([owner.session_id])
    expect((await lstat(first.path)).mode & 0o777).toBe(0o700)
    await writeFile(join(first.path, "result.txt"), "controlled disposable output")
    await expect(f.remove(first.id)).rejects.toThrow("still acquired")
    await f.release(first.id)
    expect(f.manager.summary(owner.session_id).items[0].cleanup_due).toBe(true)
    expect(await isPresent(first.path)).toBe(true)
    const removed = await f.remove(first.id) as Workspace
    expect(removed.state).toBe("removed")
    expect(await isPresent(first.path)).toBe(false)
    f.reopen()
    expect((await f.execute({ operation: "get", workspace_id: first.id }) as Workspace).state).toBe("removed")
    expect((await f.remove(first.id) as Workspace).last_record_id).toBe(removed.last_record_id)
    const records = f.store.records({ action_id: action.id, limit: 50 }).items
    expect(records.filter(record => record.data.phase === "workspace-lifecycle").map(record => record.data.operation))
      .toEqual(["create-intent", "allocated", "create-effect-completed", "created", "released", "remove-intent", "remove-effect-completed", "removed"])
    expect(records.find(record => record.id === removed.last_record_id)?.data.path).toBe(first.path)
    expect((await f.execute({ operation: "list", include_removed: true }) as { items: Workspace[] }).items).toHaveLength(1)
    expect((await f.execute({ operation: "list" }) as { items: Workspace[] }).items).toHaveLength(0)
    expect(f.manager.hasOpen()).toBe(false)
  } finally { await f.close() }
})

test("creation is idempotent including concurrent request retries; changed meaning requires another request ID", async () => {
  const f = await fixture()
  try {
    const results = await Promise.all([f.create("same"), f.create("same")])
    expect(results[0].id).toBe(results[1].id)
    const final = await f.execute({ operation: "get", workspace_id: results[0].id }) as Workspace
    expect(final.state).toBe("active")
    expect(await readdir(join(f.root, "scratch", "test-project"))).toEqual([final.id])
    expect((await f.create("same")).id).toBe(final.id)
    await expect(f.create("same", "work")).rejects.toThrow("different workspace input")
    expect(f.db.prepare("SELECT count(*) AS count FROM managed_workspaces").get()).toEqual({ count: 1 })
  } finally { await f.close() }
})

test("native denial precedes filesystem allocation and failed audit rolls back a resource transition", async () => {
  const f = await fixture()
  try {
    await expect(f.execute({ operation: "create", request_id: "denied", retention: "scratch", purpose: "Denied fixture" }, owner, undefined,
      async () => { throw new Error("native permission denied") })).rejects.toThrow("native permission denied")
    expect(await isPresent(f.root)).toBe(false)
    expect(f.db.prepare("SELECT count(*) AS count FROM managed_workspaces").get()).toEqual({ count: 0 })
    const workspace = await f.create("atomic")
    f.db.exec(`CREATE TRIGGER fail_workspace_release BEFORE INSERT ON ledger
      WHEN json_extract(new.data,'$.data.phase')='workspace-lifecycle' AND json_extract(new.data,'$.data.operation')='released'
      BEGIN SELECT RAISE(ABORT,'controlled audit failure'); END;`)
    await expect(f.release(workspace.id)).rejects.toThrow("controlled audit failure")
    expect((await f.execute({ operation: "get", workspace_id: workspace.id }) as Workspace).holders).toEqual([owner.session_id])
    expect((await f.execute({ operation: "get", workspace_id: workspace.id }) as Workspace).revision).toBe(workspace.revision)
  } finally { await f.close() }
})

test("retention survives the creator and overdue reminders; handoff and holder release remain distinct", async () => {
  const f = await fixture()
  try {
    const workspace = await f.create("handoff")
    await f.execute({ operation: "acquire", workspace_id: workspace.id }, reviewer)
    const retained = await f.execute({ operation: "retain", workspace_id: workspace.id, reason: "Review continues after this Session", review_after: "2000-01-01T00:00:00Z" }) as Workspace
    expect(retained.retention).toBe("work")
    expect(retained.path).toBe(workspace.path)
    expect(f.manager.summary(owner.session_id).items[0].review_due).toBe(true)
    await f.release(workspace.id)
    f.reopen()
    expect(await isPresent(workspace.path)).toBe(true)
    const handoff = await f.execute({ operation: "handoff", workspace_id: workspace.id, owner_session_id: reviewer.session_id, reason: "Explicitly resume the continuing review" }, reviewer) as Workspace
    expect(handoff.holders).toEqual([reviewer.session_id])
    await expect(f.remove(workspace.id)).rejects.toThrow("accountable owner")
    await f.release(workspace.id, reviewer)
    expect((await f.remove(workspace.id, reviewer) as Workspace).state).toBe("removed")
  } finally { await f.close() }
})

test("a fresh owner can explicitly account for a stopped holder without inferring it from Session status", async () => {
  const f = await fixture()
  try {
    const workspace = await f.create("recovery", "work")
    await expect(f.execute({ operation: "release", workspace_id: workspace.id, holder_session_id: owner.session_id, quiescent: true, reason: "Stopped fixture" }, reviewer)).rejects.toThrow("accountable owner")
    await f.execute({ operation: "handoff", workspace_id: workspace.id, owner_session_id: reviewer.session_id, reason: "Explicit recovery in a new Session" }, reviewer)
    await expect(f.execute({ operation: "release", workspace_id: workspace.id, holder_session_id: owner.session_id, quiescent: true }, reviewer)).rejects.toThrow("reason")
    const release = await f.execute({ operation: "release", workspace_id: workspace.id, holder_session_id: owner.session_id, quiescent: true, reason: "Original invocation stopped and its subprocesses were checked by the operator" }, reviewer) as Workspace
    expect(release.holders).toEqual([])
    const record = f.store.records({ session_id: reviewer.session_id, record_id: release.last_record_id }).items[0]
    expect(record.data.quiescence).toContain("caller-attested")
    expect(record.session_id).toBe(reviewer.session_id)
    expect((await f.remove(workspace.id, reviewer) as Workspace).state).toBe("removed")
  } finally { await f.close() }
})

test("permission waiting does not allow removal using stale holder state", async () => {
  const f = await fixture()
  try {
    const workspace = await f.create("concurrent")
    await f.release(workspace.id)
    let grant!: () => void
    const pending = new Promise<void>(resolve => { grant = resolve })
    const removal = f.execute({ operation: "remove", workspace_id: workspace.id, quiescent: true, disposition: discard }, owner, undefined, async () => pending)
    await f.execute({ operation: "acquire", workspace_id: workspace.id }, reviewer)
    grant()
    await expect(removal).rejects.toThrow("still acquired")
    expect(await isPresent(workspace.path)).toBe(true)
  } finally { await f.close() }
})

test("worktree cleanup refuses tracked, untracked and ignored content, and never runs repository hooks", async () => {
  const f = await fixture()
  try {
    await f.initializeGit()
    const marker = join(f.directory, "hook-ran")
    await writeFile(join(f.repository, ".git", "hooks", "post-checkout"), `#!/bin/sh\nprintf invoked > '${marker}'\n`)
    await chmod(join(f.repository, ".git", "hooks", "post-checkout"), 0o700)
    const workspace = await f.create("worktree", "scratch", "worktree")
    expect(await isPresent(marker)).toBe(false)
    await f.release(workspace.id)
    await writeFile(join(workspace.path, "tracked.txt"), "valuable change\n")
    await expect(f.remove(workspace.id)).rejects.toThrow("tracked modifications")
    expect(await readFile(join(workspace.path, "tracked.txt"), "utf8")).toBe("valuable change\n")
    await writeFile(join(workspace.path, "tracked.txt"), "baseline\n")
    await writeFile(join(workspace.path, "untracked.txt"), "output\n")
    await mkdir(join(workspace.path, "generated"))
    await writeFile(join(workspace.path, "generated", "cache"), "generated\n")
    await expect(f.remove(workspace.id)).rejects.toThrow("untracked or ignored")
    await expect(f.execute({ operation: "remove", workspace_id: workspace.id, quiescent: true, disposition: discard, discard_generated: ["untracked.txt"] })).rejects.toThrow("untracked or ignored")
    expect(await isPresent(join(workspace.path, "untracked.txt"))).toBe(true)
    const removed = await f.execute({ operation: "remove", workspace_id: workspace.id, quiescent: true, disposition: discard, discard_generated: ["untracked.txt", "generated"] }) as Workspace
    expect(removed.state).toBe("removed")
    expect((await f.git("worktree", "list", "--porcelain")).includes(workspace.path)).toBe(false)
    expect(await isPresent(marker)).toBe(false)
  } finally { await f.close() }
})

test("detached commits remain protected after reset until a durable Git reference preserves them", async () => {
  const f = await fixture()
  try {
    await f.initializeGit()
    const workspace = await f.create("commits", "work", "worktree")
    const workGit = async (...args: string[]) => (await runFile("git", ["-C", workspace.path, "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8" })).stdout.trim()
    await writeFile(join(workspace.path, "tracked.txt"), "new implementation\n")
    await workGit("commit", "-am", "Implementation fixture")
    const commit = await workGit("rev-parse", "HEAD")
    await workGit("reset", "--hard", workspace.initial_commit!)
    await f.release(workspace.id)
    await expect(f.remove(workspace.id)).rejects.toThrow("commits without a preserving Git reference")
    expect(await isPresent(workspace.path)).toBe(true)
    await f.git("branch", "preserved-fixture", commit)
    const removed = await f.execute({ operation: "remove", workspace_id: workspace.id, quiescent: true,
      disposition: { kind: "preserved", reason: "Fixture commit retained on a branch", refs: ["git:refs/heads/preserved-fixture"] } }) as Workspace
    expect(removed.state).toBe("removed")
    expect(await f.git("rev-parse", "preserved-fixture")).toBe(commit)
  } finally { await f.close() }
})

test("a moved worktree with a detached commit keeps its Git registration and recovery evidence", async () => {
  const f = await fixture()
  try {
    await f.initializeGit()
    const workspace = await f.create("moved-worktree", "work", "worktree")
    const runGit = async (directory: string, ...args: string[]) => (await runFile("git", ["-C", directory, "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8" })).stdout.trim()
    await writeFile(join(workspace.path, "tracked.txt"), "unpublished implementation\n")
    await runGit(workspace.path, "commit", "-am", "Unpublished worktree fixture")
    const commit = await runGit(workspace.path, "rev-parse", "HEAD")
    await f.release(workspace.id)
    const moved = join(f.directory, "moved-checkout")
    await rename(workspace.path, moved)
    await expect(f.remove(workspace.id)).rejects.toThrow("registered worktree directory is missing")
    expect((await f.git("worktree", "list", "--porcelain")).includes(workspace.path)).toBe(true)
    expect(await runGit(moved, "rev-parse", "HEAD")).toBe(commit)
    expect((await runGit(moved, "reflog", "show", "--format=%H", "HEAD")).split("\n")).toContain(commit)
    expect(await readFile(join(moved, "tracked.txt"), "utf8")).toBe("unpublished implementation\n")
    const reconciled = await f.execute({ operation: "reconcile", workspace_id: workspace.id }) as Workspace
    expect(reconciled.state).toBe("attention")
    expect((await f.git("worktree", "list", "--porcelain")).includes(workspace.path)).toBe(true)
    expect(await runGit(moved, "rev-parse", "HEAD")).toBe(commit)
    await rename(moved, workspace.path)
    await f.execute({ operation: "reconcile", workspace_id: workspace.id })
    await expect(f.remove(workspace.id)).rejects.toThrow("commits without a preserving Git reference")
    await f.git("branch", "preserve-moved-fixture", commit)
    expect((await f.remove(workspace.id) as Workspace).state).toBe("removed")
  } finally { await f.close() }
})

for (const kind of ["directory", "worktree"] as const) test(`pre-existing missing ${kind} cannot be certified removed by a new removal intent`, async () => {
  const f = await fixture()
  try {
    if (kind === "worktree") await f.initializeGit()
    const workspace = await f.create("moved-resource", "work", kind)
    await writeFile(join(workspace.path, "continuation.txt"), "unfinished engineering work\n")
    await f.release(workspace.id)
    const moved = join(f.directory, "unmanaged-relocation")
    if (kind === "worktree") {
      await f.git("worktree", "move", "--", workspace.path, moved)
      expect((await f.git("worktree", "list", "--porcelain")).includes(workspace.path)).toBe(false)
    } else await rename(workspace.path, moved)
    await expect(f.remove(workspace.id)).rejects.toThrow()
    const uncertain = await f.execute({ operation: "get", workspace_id: workspace.id }) as Workspace
    expect(uncertain.state).toBe("attention")
    expect(await readFile(join(moved, "continuation.txt"), "utf8")).toBe("unfinished engineering work\n")
    f.reopen()
    const reconciled = await f.execute({ operation: "reconcile", workspace_id: workspace.id }) as Workspace
    expect(reconciled.state).toBe("attention")
    if (kind === "worktree") expect((await f.git("worktree", "list", "--porcelain")).includes(moved)).toBe(true)
    const records = f.store.records({ session_id: owner.session_id, limit: 50 }).items
    expect(records.filter(record => record.data.workspace_id === workspace.id && record.data.state === "removed")).toHaveLength(0)
  } finally { await f.close() }
})

test("path replacement and nested repositories are preserved even under explicit discard", async () => {
  const f = await fixture()
  try {
    const workspace = await f.create("path")
    await f.release(workspace.id)
    const moved = workspace.path + "-saved"
    await rename(workspace.path, moved)
    const outside = join(f.directory, "outside")
    await mkdir(outside); await writeFile(join(outside, "valuable.txt"), "preserve")
    await symlink(outside, workspace.path)
    await expect(f.remove(workspace.id)).rejects.toThrow("identity changed")
    expect(await readFile(join(outside, "valuable.txt"), "utf8")).toBe("preserve")
    await rm(workspace.path); await rename(moved, workspace.path)
    await mkdir(join(workspace.path, ".git"))
    await expect(f.remove(workspace.id)).rejects.toThrow("another Git repository")
    expect(await isPresent(join(workspace.path, ".git"))).toBe(true)
  } finally { await f.close() }
})

test("reconciliation does not certify an incomplete registered worktree checkout as active", async () => {
  const f = await fixture()
  try {
    await f.initializeGit()
    const workspace = await f.create("incomplete-checkout", "work", "worktree")
    // Allocation and registration survived, but the checkout did not finish.
    await rm(join(workspace.path, "tracked.txt"))
    expect((await f.git("worktree", "list", "--porcelain")).includes(workspace.path)).toBe(true)
    f.db.prepare("UPDATE managed_workspaces SET data=? WHERE id=?").run(JSON.stringify({
      ...workspace, state: "attention", pending_operation: "create", effect_completed: undefined, holders: [], problem: "Initial checkout was interrupted",
    }), workspace.id)
    f.reopen()
    const recovered = await f.execute({ operation: "reconcile", workspace_id: workspace.id }) as Workspace
    expect(recovered.state).toBe("attention")
    expect(recovered.pending_operation).toBe("create")
    expect(recovered.problem).toBeTruthy()
    expect(recovered.holders).toEqual([])
    expect(await isPresent(join(workspace.path, "tracked.txt"))).toBe(false)
    expect((await f.git("worktree", "list", "--porcelain")).includes(workspace.path)).toBe(true)
  } finally { await f.close() }
})

test("reconciliation preserves an unresolved partial directory removal instead of reporting active", async () => {
  const f = await fixture()
  try {
    const workspace = await f.create("partial-directory-removal", "work")
    await writeFile(join(workspace.path, "already-removed.txt"), "first output\n")
    await writeFile(join(workspace.path, "remaining.txt"), "remaining output\n")
    await f.release(workspace.id)
    const released = await f.execute({ operation: "get", workspace_id: workspace.id }) as Workspace
    // Persisted removal intent plus a real partial effect after process loss.
    const problem = "Removal interrupted after deleting one output"
    f.db.prepare("UPDATE managed_workspaces SET data=? WHERE id=?").run(JSON.stringify({
      ...released, state: "attention", pending_operation: "remove", effect_completed: undefined, disposition: discard, problem,
    }), workspace.id)
    await rm(join(workspace.path, "already-removed.txt"))
    f.reopen()
    const recovered = await f.execute({ operation: "reconcile", workspace_id: workspace.id }) as Workspace
    expect(recovered.state).toBe("attention")
    expect(recovered.pending_operation).toBe("remove")
    expect(recovered.problem).toBeTruthy()
    expect(recovered.holders).toEqual([])
    expect(await readFile(join(workspace.path, "remaining.txt"), "utf8")).toBe("remaining output\n")
    expect(await isPresent(join(workspace.path, "already-removed.txt"))).toBe(false)
  } finally { await f.close() }
})

test("reconciliation keeps a worktree removal incomplete after deleting declared generated output", async () => {
  const f = await fixture()
  try {
    await f.initializeGit()
    const workspace = await f.create("locked-worktree-removal", "scratch", "worktree")
    await mkdir(join(workspace.path, "generated"))
    await writeFile(join(workspace.path, "generated", "test-output.txt"), "disposable output\n")
    await f.git("worktree", "lock", "--reason", "Controlled interruption after generated-output cleanup", workspace.path)
    await f.release(workspace.id)
    await expect(f.execute({ operation: "remove", workspace_id: workspace.id, quiescent: true,
      disposition: discard, discard_generated: ["generated"] })).rejects.toThrow("locked")
    expect(await isPresent(join(workspace.path, "generated"))).toBe(false)
    expect(await readFile(join(workspace.path, "tracked.txt"), "utf8")).toBe("baseline\n")
    const interrupted = await f.execute({ operation: "get", workspace_id: workspace.id }) as Workspace
    expect(interrupted.state).toBe("attention")
    expect(interrupted.pending_operation).toBe("remove")
    f.reopen()
    const recovered = await f.execute({ operation: "reconcile", workspace_id: workspace.id }) as Workspace
    expect(recovered.state).toBe("attention")
    expect(recovered.pending_operation).toBe("remove")
    expect(recovered.problem).toBeTruthy()
    expect((await f.git("worktree", "list", "--porcelain")).includes(workspace.path)).toBe(true)
  } finally { await f.close() }
})

test("blocked cleanup preserves the prior incomplete operation and its recovery problem", async () => {
  const f = await fixture()
  try {
    const workspace = await f.create("blocked-incomplete-creation", "work")
    await f.release(workspace.id)
    const released = await f.execute({ operation: "get", workspace_id: workspace.id }) as Workspace
    const problem = "Initial population was interrupted before completion"
    f.db.prepare("UPDATE managed_workspaces SET data=? WHERE id=?").run(JSON.stringify({
      ...released, state: "attention", pending_operation: "create", effect_completed: undefined, problem,
    }), workspace.id)
    await mkdir(join(workspace.path, ".git"))
    await writeFile(join(workspace.path, "continuation.txt"), "preserve incomplete work\n")
    await expect(f.remove(workspace.id)).rejects.toThrow("another Git repository")
    const blocked = await f.execute({ operation: "get", workspace_id: workspace.id }) as Workspace
    expect(blocked.state).toBe("attention")
    expect(blocked.pending_operation).toBe("create")
    expect(blocked.problem).toContain(problem)
    expect(await readFile(join(workspace.path, "continuation.txt"), "utf8")).toBe("preserve incomplete work\n")
  } finally { await f.close() }
})

test("reconciliation does not take over a recorded operation that may still be running", async () => {
  const f = await fixture()
  try {
    const workspace = await f.create("checkpoint")
    const pending = { ...workspace, state: "creating", pending_operation: "create", operation_owner: { token: "fixture-operation", pid: process.pid, host: hostname() } }
    f.db.prepare("UPDATE managed_workspaces SET data=? WHERE id=?").run(JSON.stringify(pending), workspace.id)
    await expect(f.execute({ operation: "reconcile", workspace_id: workspace.id })).rejects.toThrow("may still be running")
    const unchanged = await f.execute({ operation: "get", workspace_id: workspace.id }) as Workspace
    expect(unchanged.operation_owner).toEqual(pending.operation_owner)
    expect(unchanged.holders).toEqual([owner.session_id])
    expect(unchanged.revision).toBe(workspace.revision)
  } finally { await f.close() }
})

for (const kind of ["directory", "worktree"] as const) test(`completed ${kind} creation can recover its durable receipt after final audit failure`, async () => {
  const f = await fixture()
  try {
    if (kind === "worktree") await f.initializeGit()
    f.db.exec(`CREATE TRIGGER fail_workspace_created BEFORE INSERT ON ledger
      WHEN json_extract(new.data,'$.data.phase')='workspace-lifecycle' AND json_extract(new.data,'$.data.operation')='created'
      BEGIN SELECT RAISE(ABORT,'controlled final creation record failure'); END;`)
    await expect(f.create("completed-create", "work", kind)).rejects.toThrow("controlled final creation record failure")
    const interrupted = (await f.execute({ operation: "list" }) as { items: Workspace[] }).items[0]
    expect(interrupted.state).toBe("attention")
    expect(interrupted.pending_operation).toBe("create")
    expect(interrupted.effect_completed).toBe("create")
    expect(interrupted.holders).toEqual([])
    f.reopen()
    const recovered = await f.execute({ operation: "reconcile", workspace_id: interrupted.id }) as Workspace
    expect(recovered.state).toBe("active")
    expect(recovered.holders).toEqual([owner.session_id])
    expect(recovered.pending_operation).toBeUndefined()
    expect(recovered.effect_completed).toBeUndefined()
    if (kind === "worktree") expect(await readFile(join(recovered.path, "tracked.txt"), "utf8")).toBe("baseline\n")
    const record = f.store.records({ session_id: owner.session_id, record_id: recovered.last_record_id }).items[0]
    expect(record.data.operation).toBe("reconciled")
  } finally { await f.close() }
})

test("a creation completion receipt does not reactivate a subsequently incomplete checkout", async () => {
  const f = await fixture()
  try {
    await f.initializeGit()
    f.db.exec(`CREATE TRIGGER fail_workspace_created BEFORE INSERT ON ledger
      WHEN json_extract(new.data,'$.data.phase')='workspace-lifecycle' AND json_extract(new.data,'$.data.operation')='created'
      BEGIN SELECT RAISE(ABORT,'controlled final creation record failure'); END;`)
    await expect(f.create("changed-completed-create", "work", "worktree")).rejects.toThrow("controlled final creation record failure")
    const interrupted = (await f.execute({ operation: "list" }) as { items: Workspace[] }).items[0]
    expect(interrupted.effect_completed).toBe("create")
    await rm(join(interrupted.path, "tracked.txt"))
    f.reopen()
    const recovered = await f.execute({ operation: "reconcile", workspace_id: interrupted.id }) as Workspace
    expect(recovered.state).toBe("attention")
    expect(recovered.pending_operation).toBe("create")
    expect(recovered.effect_completed).toBe("create")
    expect(recovered.holders).toEqual([])
    expect(recovered.problem).toBeTruthy()
    await expect(f.execute({ operation: "acquire", workspace_id: interrupted.id })).rejects.toThrow("Only an active workspace")
    expect(await isPresent(join(interrupted.path, "tracked.txt"))).toBe(false)
    expect((await f.git("worktree", "list", "--porcelain")).includes(interrupted.path)).toBe(true)
  } finally { await f.close() }
})

test("removal intent without a completion receipt cannot certify a disappeared directory", async () => {
  const f = await fixture()
  try {
    const workspace = await f.create("unconfirmed-removal", "work")
    await f.release(workspace.id)
    const released = await f.execute({ operation: "get", workspace_id: workspace.id }) as Workspace
    // The process died after recording intent. Even complete absence cannot
    // distinguish its own removal from an external move or deletion.
    f.db.prepare("UPDATE managed_workspaces SET data=? WHERE id=?").run(JSON.stringify({
      ...released, state: "removing", pending_operation: "remove", effect_completed: undefined, disposition: discard,
    }), workspace.id)
    await rm(workspace.path, { recursive: true })
    f.reopen()
    const uncertain = await f.execute({ operation: "reconcile", workspace_id: workspace.id }) as Workspace
    expect(uncertain.state).toBe("attention")
    expect(uncertain.pending_operation).toBe("remove")
    expect(uncertain.effect_completed).toBeUndefined()
    expect(uncertain.problem).toBeTruthy()
    expect(f.manager.summary(owner.session_id).items.map(item => item.id)).toContain(workspace.id)
    const records = f.store.records({ session_id: owner.session_id, limit: 50 }).items
    expect(records.filter(record => record.data.workspace_id === workspace.id && record.data.state === "removed")).toHaveLength(0)
  } finally { await f.close() }
})

test("managed root follows explicit/XDG data placement and refuses memory filesystems by default", async () => {
  expect(workspaceRoot({ AGENT_WORKSPACE_ROOT: "/data/agent-work" })).toBe("/data/agent-work")
  expect(workspaceRoot({ XDG_DATA_HOME: "/data/user" })).toBe("/data/user/agent-workspaces")
  expect(() => workspaceRoot({ AGENT_WORKSPACE_ROOT: "relative" })).toThrow("absolute")
  if (process.platform !== "linux" || !await isPresent("/dev/shm")) return
  const root = await mkdtemp("/dev/shm/loom-workspaces-fixture-")
  const f = await fixture()
  try {
    const manager = new Workspaces(sqliteConnection(f.db), f.store, { projectScope: "memory-fixture", projectRoot: f.repository, root })
    await expect(manager.execute(owner, undefined, { operation: "create", request_id: "memory", retention: "scratch", purpose: "Memory rejection fixture" }, allow)).rejects.toThrow("tmpfs/ramfs")
    expect(await readdir(root)).toEqual([])
  } finally { await f.close(); await rm(root, { recursive: true }) }
})

test("get measures bounded live usage without following symlink targets and list does not invent sizes", async () => {
  const f = await fixture()
  try {
    const workspace = await f.create("usage")
    await writeFile(join(workspace.path, "output"), "123456789")
    const outside = join(f.directory, "outside")
    await mkdir(outside); await writeFile(join(outside, "large"), "x".repeat(100000))
    await symlink(outside, join(workspace.path, "external"))
    const result = await f.execute({ operation: "get", workspace_id: workspace.id }) as Workspace & {
      usage: { status: string; apparent_bytes: number; entries: number }; volume: { free_bytes: number; is_memory_filesystem: boolean }
    }
    expect(result.usage).toMatchObject({ status: "measured", apparent_bytes: 9, entries: 2 })
    expect(result.volume.free_bytes).toBeGreaterThan(0)
    expect(result.volume.is_memory_filesystem).toBe(false)
    const listed = await f.execute({ operation: "list" }) as { usage: string; items: unknown[] }
    expect(listed.usage).toContain("not measured")
    expect(listed.items).toHaveLength(1)
  } finally { await f.close() }
})

test("an effect followed by failed completion recording stays recoverable without another destructive effect", async () => {
  const f = await fixture()
  try {
    const workspace = await f.create("final-record")
    await f.release(workspace.id)
    f.db.exec(`CREATE TRIGGER fail_workspace_completion BEFORE INSERT ON ledger
      WHEN json_extract(new.data,'$.data.phase')='workspace-lifecycle' AND json_extract(new.data,'$.data.operation')='removed'
      BEGIN SELECT RAISE(ABORT,'controlled completion failure'); END;`)
    await expect(f.remove(workspace.id)).rejects.toThrow("controlled completion failure")
    expect(await isPresent(workspace.path)).toBe(false)
    const interrupted = await f.execute({ operation: "get", workspace_id: workspace.id }) as Workspace
    expect(interrupted.state).toBe("attention")
    expect(interrupted.pending_operation).toBe("remove")
    expect(interrupted.effect_completed).toBe("remove")
    f.reopen()
    const reconciled = await f.execute({ operation: "reconcile", workspace_id: workspace.id }) as Workspace
    expect(reconciled.state).toBe("removed")
    const record = f.store.records({ session_id: owner.session_id, record_id: reconciled.last_record_id }).items[0]
    expect(record.data.operation).toBe("reconciled")
    expect(record.data.effect).toContain("no filesystem removal")
  } finally { await f.close() }
})

test("unscoped child workspaces enter a parent reminder only through supplied authorized owner identities", async () => {
  const f = await fixture()
  try {
    const workspace = await f.execute({ operation: "create", request_id: "child", retention: "work", purpose: "Unscoped child fixture" }, reviewer) as Workspace
    expect(f.manager.summary(owner.session_id).items).toHaveLength(0)
    expect(f.manager.summary(owner.session_id, undefined, 5, [reviewer.session_id]).items.map(item => item.id)).toEqual([workspace.id])
    expect(f.manager.summary(owner.session_id, undefined, 5, ["different-session"]).items).toHaveLength(0)
    expect(() => f.manager.summary(owner.session_id, undefined, 5, Array(51).fill(reviewer.session_id))).toThrow("at most 50")
    expect((await f.execute({ operation: "get", workspace_id: workspace.id }) as Workspace).holders).toEqual([reviewer.session_id])
  } finally { await f.close() }
})

test("usage inspection reports its entry bound instead of presenting a truncated count as complete", async () => {
  const f = await fixture()
  try {
    const workspace = await f.create("bounded-usage")
    for (let start = 0; start < 10001; start += 100) {
      await Promise.all(Array.from({ length: Math.min(100, 10001 - start) }, (_, offset) =>
        writeFile(join(workspace.path, `entry-${start + offset}`), "")))
    }
    const result = await f.execute({ operation: "get", workspace_id: workspace.id }) as Workspace & {
      usage: { status: string; entries: number; reason: string }
    }
    expect(result.usage.status).toBe("partial")
    expect(result.usage.entries).toBe(10000)
    expect(result.usage.reason).toContain("Entry limit")
  } finally { await f.close() }
})
