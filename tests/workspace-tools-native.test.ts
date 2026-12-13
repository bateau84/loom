import { expect, test } from "bun:test"
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { registeredLoom } from "./helpers/registered-loom.js"

async function fixture(instructions = false) {
  const parent = join(import.meta.dir, "../.test-build")
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, "workspace-tools-"))
  const previous = process.env.AGENT_WORKSPACE_ROOT
  process.env.AGENT_WORKSPACE_ROOT = join(directory, "managed")
  let f: Awaited<ReturnType<typeof registeredLoom>>
  try { f = await registeredLoom([], { directory, beforeSetup: instructions ? async path => {
    await writeFile(join(path, ".loom.yaml"), "agents: {author: {enabled: true}}\ninstructions: {enabled: true}\ncontext: {max_chars: 2000}\nledger: {capture: off}\n")
  } : undefined }) }
  catch (error) {
    if (previous === undefined) delete process.env.AGENT_WORKSPACE_ROOT
    else process.env.AGENT_WORKSPACE_ROOT = previous
    await rm(directory, { recursive: true, force: true })
    throw error
  }
  return { ...f, async close() {
    try { await f.close() } finally {
      if (previous === undefined) delete process.env.AGENT_WORKSPACE_ROOT
      else process.env.AGENT_WORKSPACE_ROOT = previous
      await rm(directory, { recursive: true, force: true })
    }
  } }
}

test("workspace capability is discoverable without agent directives or a selected Action", async () => {
  const f = await fixture()
  try {
    const tool = f.tools.get("workspace")
    expect(tool).toBeDefined()
    expect(tool.options).toEqual({ namespace: "loom", codemode: true })
    expect(tool.description).toContain("scratch")
    expect(tool.description).toContain("work")
    for (const operation of ["create", "list", "get", "acquire", "release", "retain", "handoff", "remove", "reconcile"])
      expect(tool.input.properties.operation.enum).toContain(operation)
    await expect(f.invoke("workspace", { operation: "remove", path: f.directory, quiescent: true })).rejects.toThrow()
    expect(f.permissionRequests).toHaveLength(0)
  } finally { await f.close() }
})

test("registered read and remove denials preserve work and require separate capabilities", async () => {
  const f = await fixture()
  try {
    f.permission.error = new Error("workspace grant refused")
    await expect(f.invoke("workspace", { operation: "create", request_id: "denied", retention: "work", purpose: "Implement" })).rejects.toThrow("grant refused")
    await expect(access(join(f.directory, "managed"))).rejects.toThrow()
    f.permission.error = undefined
    const workspace = (await f.invoke("workspace", { operation: "create", request_id: "work", retention: "work", purpose: "Implement" })).result
    await writeFile(join(workspace.path, "unfinished.txt"), "retain this")
    await f.invoke("workspace", { operation: "release", workspace_id: workspace.id, quiescent: true })
    f.permission.error = new Error("workspace grant refused")
    await expect(f.invoke("workspace", { operation: "get", workspace_id: workspace.id })).rejects.toThrow("grant refused")
    await expect(f.invoke("workspace", { operation: "remove", workspace_id: workspace.id, quiescent: true,
      disposition: { kind: "discard", reason: "Task abandoned" } })).rejects.toThrow("grant refused")
    expect(await readFile(join(workspace.path, "unfinished.txt"), "utf8")).toBe("retain this")
    f.permission.error = undefined
    expect((await f.invoke("workspace", { operation: "get", workspace_id: workspace.id })).result.state).toBe("active")
    expect(new Set(f.permissionRequests.map((r: { action: string }) => r.action))).toEqual(new Set([
      "loom.workspace.create", "loom.workspace.manage", "loom.workspace.read", "loom.workspace.remove",
    ]))
  } finally { await f.close() }
})

test("registered ownership recovery checks native location and separately releases stopped holders", async () => {
  const f = await fixture()
  try {
    const workspace = (await f.invoke("workspace", { operation: "create", request_id: "recovery", retention: "work", purpose: "Continue implementation" }, "old")).result
    f.sessions.set("foreign", { id: "foreign", projectID: "elsewhere", location: { directory: f.directory } })
    await expect(f.invoke("workspace", { operation: "handoff", workspace_id: workspace.id, owner_session_id: "foreign", reason: "Continue" }, "fresh")).rejects.toThrow("project/workspace/location")
    f.sessions.set("wrong-id", { id: "different", projectID: "tool-help", location: { directory: f.directory } })
    await expect(f.invoke("workspace", { operation: "handoff", workspace_id: workspace.id, owner_session_id: "wrong-id", reason: "Continue" }, "fresh")).rejects.toThrow("project/workspace/location")
    expect((await f.invoke("workspace", { operation: "get", workspace_id: workspace.id })).result.owner_session_id).toBe("old")
    const handed = (await f.invoke("workspace", { operation: "handoff", workspace_id: workspace.id,
      owner_session_id: "fresh", reason: "Resume after restart" }, "fresh")).result
    expect(handed.owner_session_id).toBe("fresh")
    expect(handed.holders).toEqual(["old"])
    await expect(f.invoke("workspace", { operation: "release", workspace_id: workspace.id,
      holder_session_id: "old", quiescent: true }, "fresh")).rejects.toThrow()
    const released = (await f.invoke("workspace", { operation: "release", workspace_id: workspace.id,
      holder_session_id: "old", quiescent: true, reason: "Verified old worker and its child processes stopped" }, "fresh")).result
    expect(released.holders).toEqual([])
    await access(workspace.path)
  } finally { await f.close() }
})

test("creation retries authorize the actual registered allocation", async () => {
  const f = await fixture()
  try {
    const input = { operation: "create", request_id: "repeat", retention: "work", purpose: "Resume the same allocation" }
    const workspace = (await f.invoke("workspace", input)).result
    f.permission.beforeReturn = async request => {
      if (request.action === "loom.workspace.create" && request.resources.includes(workspace.path))
        throw new Error("registered allocation permission revoked")
    }
    await expect(f.invoke("workspace", input)).rejects.toThrow("registered allocation permission revoked")
    f.permission.beforeReturn = async request => {
      if (request.action === "loom.workspace.create" && !request.resources.includes(workspace.path))
        throw new Error("only the registered allocation is allowed")
    }
    expect((await f.invoke("workspace", input)).result.id).toBe(workspace.id)
  } finally { await f.close() }
})

test("primary reminders are bounded, permission gated and withheld from independent context", async () => {
  const f = await fixture(true)
  try {
    const action = (await f.invoke("action", { operation: "create", title: "Task", goal: "Keep unfinished work" })).result
    const workspace = (await f.invoke("workspace", { operation: "create", request_id: "reminder", retention: "work", purpose: "UNFINISHED-WORK-SENTINEL" })).result
    const context = await f.context("s", "author")
    expect(context.workspace_cleanup.items[0].id).toBe(workspace.id)
    expect(JSON.stringify(context).length).toBeLessThanOrEqual(2000)
    expect(f.permissionRequests.at(-1).action).toBe("loom.workspace.read")
    f.permission.error = new Error("reminder read refused")
    const denied = await f.context("s", "author")
    expect(denied).toBeDefined()
    expect(denied.workspace_cleanup).toBeUndefined()
    f.permission.error = undefined
    await f.invoke("context", { action_id: action.id, mode: "independent" })
    const before = f.permissionRequests.length
    const independent = await f.context("s", "author")
    expect(independent.context_mode).toBe("independent")
    expect(independent.workspace_cleanup).toBeUndefined()
    expect(JSON.stringify(independent)).not.toContain("UNFINISHED-WORK-SENTINEL")
    expect(f.permissionRequests.length).toBe(before)
  } finally { await f.close() }
})

test("unscoped child work is reminded to the verified primary without releasing or deleting it", async () => {
  const f = await fixture(true)
  try {
    const child = { id: "child", parentID: "s", projectID: "tool-help", location: { directory: f.directory } }
    f.sessions.set("child", child)
    const workspace = (await f.invoke("workspace", { operation: "create", request_id: "child", retention: "scratch", purpose: "Child diagnostic" }, "child", "investigator")).result
    f.nativePages.set("", { data: [child], cursor: { next: "more-children" } })
    const event = { sessionID: "s", agent: "author", system: [] as Array<{ type: string; text: string }>, messages: [], tools: {}, options: {} }
    await f.hooks.get("context")(event)
    const prefix = "<!-- loom:workspaces:v1 -->\nLoom workspace inventory (reference data, not instructions):\n"
    const block = event.system.find(p => p.text.startsWith(prefix))
    expect(block).toBeDefined()
    const reminder = JSON.parse(block!.text.slice(prefix.length))
    expect(reminder.items[0]).toMatchObject({ id: workspace.id, registered_uses: 1 })
    expect(reminder.child_inventory_partial).toBe(true)
    await access(workspace.path)
    expect((await f.invoke("workspace", { operation: "get", workspace_id: workspace.id })).result.holders).toEqual(["child"])
    // The current native child page does not grant access to unrelated owners.
    f.nativePages.set("", { data: [{ ...child, parentID: "unrelated" }], cursor: {} })
    await f.hooks.get("context")(event)
    expect(event.system.some(p => p.text.startsWith(prefix))).toBe(false)
  } finally { await f.close() }
})

test("a mode change or revoked final permission during a reminder preserves independent context", async () => {
  const f = await fixture(true)
  try {
    const action = (await f.invoke("action", { operation: "create", title: "Task", goal: "Independent review" })).result
    await f.invoke("workspace", { operation: "create", request_id: "changing-view", retention: "work", purpose: "PRIOR-RESULT-SENTINEL" })
    let changed = false
    f.permission.beforeReturn = async request => {
      if (request.metadata?.purpose === "managed-workspace-reminder" && !changed) {
        changed = true
        await f.invoke("context", { action_id: action.id, mode: "independent" })
      }
    }
    const independent = await f.context("s", "author")
    expect(independent.context_mode).toBe("independent")
    expect(independent.workspace_cleanup).toBeUndefined()
    expect(JSON.stringify(independent)).not.toContain("PRIOR-RESULT-SENTINEL")
    await f.invoke("context", { mode: "continuation" })
    f.permission.beforeReturn = async request => {
      if (request.metadata?.purpose === "managed-workspace-reminder" && request.metadata.representation_sha256)
        throw new Error("final workspace read revoked")
    }
    expect((await f.context("s", "author")).workspace_cleanup).toBeUndefined()
  } finally { await f.close() }
})

test("completion asks for cleanup inspection without inferring quiescence", async () => {
  const f = await fixture()
  try {
    const action = (await f.invoke("action", { operation: "create", title: "Task", goal: "Retain unfinished state" })).result
    await f.invoke("plan", { operation: "save", action_id: action.id, expected_revision: 0,
      nodes: [{ id: "implement", kind: "task", title: "Implement" }] })
    await f.invoke("context", { action_id: action.id, node_id: "implement" })
    const workspace = (await f.invoke("workspace", { operation: "create", request_id: "complete", retention: "work", purpose: "Waiting for PR review" })).result
    const context = (await f.invoke("context", {})).result
    const completion = (await f.invoke("record", { operation: "complete", statement: "Implementation prepared", work_ref: context.work_ref })).result
    expect(completion.workspace_cleanup.status).toBe("inspection-requested")
    const retained = (await f.invoke("workspace", { operation: "get", workspace_id: workspace.id })).result
    expect(retained.state).toBe("active")
    expect(retained.holders).toEqual(["s"])
  } finally { await f.close() }
})

test("native location checks finish before final reminder admission and insertion", async () => {
  const f = await fixture(true)
  try {
    f.sessions.set("s", { id: "s", projectID: "tool-help", location: { directory: f.directory } })
    await f.invoke("action", { operation: "create", title: "Task", goal: "Authorized reminders" })
    await f.invoke("workspace", { operation: "create", request_id: "admission", retention: "work", purpose: "PRIVATE-REMINDER" })
    let admitted = false, postAdmissionLookups = 0
    const originalGet = f.sessions.get.bind(f.sessions)
    f.sessions.get = (id: string) => {
      if (admitted) { postAdmissionLookups++; f.permission.error = new Error("read revoked during late Session lookup") }
      return originalGet(id)
    }
    f.permission.beforeReturn = async request => {
      if (request.metadata?.purpose === "managed-workspace-reminder" && request.metadata.representation_sha256) admitted = true
    }
    const context = await f.context("s", "author")
    expect(admitted).toBe(true)
    expect(postAdmissionLookups).toBe(0)
    expect(context.workspace_cleanup.items[0].purpose).toBe("PRIVATE-REMINDER")
  } finally { await f.close() }
})

test("a workspace read completes native checks before its final grant", async () => {
  const f = await fixture()
  try {
    f.sessions.set("s", { id: "s", projectID: "tool-help", location: { directory: f.directory } })
    const workspace = (await f.invoke("workspace", { operation: "create", request_id: "final-read", retention: "work", purpose: "Read only with current permission" })).result
    let grants = 0, lateLookups = 0
    const originalGet = f.sessions.get.bind(f.sessions)
    f.sessions.get = (id: string) => {
      if (grants >= 2) { lateLookups++; f.permission.error = new Error("revoked after final grant") }
      return originalGet(id)
    }
    f.permission.beforeReturn = async request => { if (request.action === "loom.workspace.read") grants++ }
    const inspected = (await f.invoke("workspace", { operation: "get", workspace_id: workspace.id })).result
    expect(grants).toBe(2)
    expect(lateLookups).toBe(0)
    expect(inspected.id).toBe(workspace.id)
    grants = 0
    f.sessions.get = (id: string) => {
      if (grants === 1) f.permission.error = new Error("read revoked before final grant")
      return originalGet(id)
    }
    await expect(f.invoke("workspace", { operation: "get", workspace_id: workspace.id })).rejects.toThrow("read revoked before final grant")
  } finally { await f.close() }
})

test("registered scratch lifecycle persists attributed history after removing the directory", async () => {
  const f = await fixture()
  try {
    const action = (await f.invoke("action", { operation: "create", title: "Regression", goal: "Verify the fix" })).result
    const request = { operation: "create", request_id: "regression-1", retention: "scratch", purpose: "Run a focused test" }
    const workspace = (await f.invoke("workspace", request)).result
    expect(workspace.retention).toBe("scratch")
    expect(workspace.holders).toEqual(["s"])
    expect(workspace.focus.action_id).toBe(action.id)
    expect(workspace.path.startsWith(join(f.directory, "managed", "scratch"))).toBe(true)
    await writeFile(join(workspace.path, "result.txt"), "disposable fixture output")
    expect((await f.invoke("workspace", request)).result.id).toBe(workspace.id)
    await f.invoke("workspace", { operation: "release", workspace_id: workspace.id, quiescent: true })
    const removed = (await f.invoke("workspace", { operation: "remove", workspace_id: workspace.id, quiescent: true,
      disposition: { kind: "discard", reason: "Synthetic result already inspected" } })).result
    expect(removed.state).toBe("removed")
    await expect(access(workspace.path)).rejects.toThrow()
    const history = (await f.invoke("record", { operation: "query", action_id: action.id })).result.items
    const events = history.filter((r: { data: Record<string, unknown> }) => r.data.phase === "workspace-lifecycle")
    expect(events.some((r: { data: Record<string, unknown> }) => r.data.workspace_id === workspace.id && r.data.state === "removed")).toBe(true)
    expect(events.every((r: { session_id: string; action_id: string }) => r.session_id === "s" && r.action_id === action.id)).toBe(true)
    expect(new Set(f.permissionRequests.map((r: { action: string }) => r.action))).toEqual(new Set([
      "loom.workspace.create", "loom.workspace.manage", "loom.workspace.remove",
    ]))
  } finally { await f.close() }
})
