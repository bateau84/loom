import { test, expect } from "bun:test"
import { readFile, mkdtemp, rm, writeFile } from "node:fs/promises"
import { isAbsolute, join } from "node:path"
import { tmpdir } from "node:os"
import plugin from "../server.js"
import { LOOM_SKILL_ID, loomSkill } from "../src/skill.js"
import { TOOL_EXAMPLES } from "../src/tool-help.js"
import { registeredLoom } from "./helpers/registered-loom.js"

test("packaged Loom guide has a real path, bounded body and discoverable native metadata", async () => {
  const skill = await loomSkill()
  expect(skill.id).toBe("loom")
  expect(skill.name).toBe("Loom")
  expect(skill.description.length).toBeGreaterThan(0)
  expect(skill.description.length).toBeLessThanOrEqual(200)
  // false would hide metadata from the model, not merely prevent eager loading.
  expect(skill.autoinvoke).toBe(true)
  expect(isAbsolute(skill.path)).toBe(true)
  expect(skill.content).toBe(await readFile(skill.path, "utf8"))
  expect(skill.content.startsWith("# Loom usage guide\n")).toBe(true)
  expect(skill.content.length).toBeLessThanOrEqual(12000)
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"))
  expect(pkg.files).toContain("src")
  expect(pkg.exports["."]).toBe("./server.ts")
  expect(pkg.exports["./server"]).toBe("./server.ts")
})

test("public plugin advertises the skill without a role, Action or eager guide injection", async () => {
  const f = await registeredLoom()
  try {
    expect([...f.skills.keys()]).toEqual([LOOM_SKILL_ID])
    expect(f.skills.get(LOOM_SKILL_ID)).toEqual(await loomSkill())
    expect([...f.tools.keys()].sort()).toEqual(["action", "agents", "assessment", "channel", "context", "dispatch", "history", "insights", "objective", "plan", "qa", "record", "review", "trace", "trends", "tweak", "workspace"])
    expect((await f.invoke("action", { operation: "list" })).result.items).toEqual([])
    expect((await f.invoke("context", {})).result.selected).toBeNull()
    const event = { sessionID: "s", agent: "author", system: [] as any[], messages: [], tools: {}, options: {} }
    await f.hooks.get("context")(event)
    expect(event.system).toEqual([])
    await writeFile(join(f.directory, ".loom.yaml"), "agents: {author: {roles: [implementation]}}\n")
    await f.hooks.get("context")(event)
    expect(event.system.length).toBeGreaterThan(0)
    expect(JSON.stringify(event.system)).not.toContain("# Loom usage guide")
  } finally { await f.close() }
  expect(f.skills.size).toBe(0)
})

test("skill transforms replay without duplicates or retained mutations", async () => {
  const f = await registeredLoom()
  try {
    const original = { ...f.skills.get(LOOM_SKILL_ID) }
    f.skills.get(LOOM_SKILL_ID).content = "Later transform changed this snapshot"
    f.skills.get(LOOM_SKILL_ID).autoinvoke = false
    f.reloadSkills(); f.reloadSkills()
    expect([...f.skills.keys()]).toEqual([LOOM_SKILL_ID])
    expect(f.skills.get(LOOM_SKILL_ID)).toEqual(original)
  } finally { await f.close() }
})

test("existing same-ID user skill is preserved including its visibility setting", async () => {
  const existing = { id: LOOM_SKILL_ID, name: "My Loom", description: "User guide", path: "/user/loom/SKILL.md", content: "User content", autoinvoke: false }
  const other = { ...existing, id: "other", name: "Other guide" }
  const f = await registeredLoom([existing, other])
  try {
    expect(f.skills.get(LOOM_SKILL_ID)).toEqual(existing)
    expect(f.skills.get("other")).toEqual(other)
    f.reloadSkills()
    expect(f.skills.get(LOOM_SKILL_ID)).toEqual(existing)
  } finally { await f.close() }
  expect([...f.skills.values()]).toEqual([existing, other])
})

test("core setup failure never registers optional skills and preserves the original error", async () => {
  const directory = await mkdtemp(join(tmpdir(), "loom-skill-failure-"))
  const skills = new Map<string, any>()
  let disposed = 0
  try {
    const ctx = {
      location: { directory: join(directory, "does-not-exist") },
      skill: { transform: async (fn: any) => {
        fn({ get: (id: string) => skills.get(id), add: (skill: any) => skills.set(skill.id, skill) })
        return { dispose: async () => { disposed++; skills.clear(); throw new Error("Secondary cleanup error") } }
      } },
    }
    await expect((plugin as any).setup(ctx)).rejects.toThrow("ENOENT")
    // Core startup must precede all optional skill transforms.
    expect(disposed).toBe(0)
    expect(skills.size).toBe(0)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test("skill guidance retains current evidence, coordination and recovery boundaries", async () => {
  const { content } = await loomSkill()
  for (const text of [
    "loom_agents", "loom_action", "loom_plan", "loom_context", "loom_record", "loom_channel", "loom_assessment", "loom_qa",
    "loom_history", "reader_capture", "skill_gaps", "source.query", "Historical WorkRefs", "not a frozen population", "response_format:json",
    "source_session_id", "Raw fields/matching are caller-only",
    "A conversation needs no Action", "An Action needs no Plan", "not a scheduler",
    "Save all nodes", "Action revisions are separate", "original",
    "work_ref", "contract_match:null", "next_after", "session_only:true",
    "loom_assessment` (Reviewer)", "loom_qa` (Critic)", "does not establish acceptance",
    "FIRST committed", "policy-capability-unavailable", "Do not repeat an",
    "answer to try delivery", "credentials", "not redacted", "Never assume an error changed selection",
    "Await writes", "Promise.allSettled",
    "context_attachments", "full_thread", "next_cursor", "No retries", "not an atomic lease",
    "recipient is NOT contacted", "5000ms", "Historical records",
    "Investigate facts within your role", "Recorded assumptions do not authorize changed goals",
    "consequential scope choices", "An answer is not necessarily approval or resolution", "dependencies/resumption",
    "**Scratch** serves one operation", "**Work** survives Sessions/restarts", "quiescent:true",
    "registry retention, not the category path", "denial/failure permits no manual bypass", "No background cleaner",
  ]) expect(content).toContain(text)
  const normalized = content.replace(/\s+/g, " ")
  expect(normalized).toContain("For dispatcher targets, answer directly even")
  expect(normalized).toContain("agent/role OQs, natively delegate and bind the verified child")
  expect(normalized).toContain("For user targets, ask the user and cite their actual decision.")
  for (const removed of ["loom_start", "loom_route", "loom_work", "loom_intent", "loom_task_plan"])
    expect(content).not.toMatch(new RegExp(`\\b${removed}\\b`))
})

test("published question-routing guidance distinguishes dispatcher, user and forwarded specialist paths", async () => {
  for (const [file, direct] of [
    ["../docs/architecture/design/ard-003-collaboration.md", "which answers directly when the recipient is the dispatcher"],
    ["../docs/architecture/design/ard-002-coordination.md", "dispatcher is answered directly by that dispatcher"],
    ["../docs/user-docs/tools.md", "addressed to the dispatcher, it must answer directly"],
  ]) {
    const text = (await readFile(new URL(file, import.meta.url), "utf8")).replace(/\s+/g, " ")
    expect(text).toContain("dispatcher")
    expect(text).toContain("user")
    expect(text).toContain("bind-respondent")
    expect(text).toContain("actual decision")
    expect(text).toContain(direct)
  }
  const collaboration = await readFile(new URL("../docs/architecture/design/ard-003-collaboration.md", import.meta.url), "utf8")
  expect(collaboration).not.toContain("the parent must delegate natively")
})

test("bundled and discovered examples execute with real identities against registered callbacks", async () => {
  const f = await registeredLoom([], { beforeSetup: async directory => {
    await writeFile(join(directory, ".loom.yaml"), "agents: {investigator: {roles: [research]}}\ninstructions: {enabled: false}\nledger: {capture: off}\n")
  } })
  try {
    const skill = f.skills.get(LOOM_SKILL_ID)
    const guideInputs = [...skill.content.matchAll(/```json\n([\s\S]*?)\n```/g)].map(match => JSON.parse(match[1]))
    expect(guideInputs).toHaveLength(1)
    expect(guideInputs[0].view).toBe("full_thread")
    // The bounded guide delegates routine syntax to discovered help. Keep the
    // original execution coverage, with an explicit unscoped variant of its ask.
    const { reference: _reference, ...unscopedAsk } = TOOL_EXAMPLES.record[4]
    const inputs = [TOOL_EXAMPLES.action[0], TOOL_EXAMPLES.plan[0], TOOL_EXAMPLES.context[0],
      TOOL_EXAMPLES.record[1], TOOL_EXAMPLES.history[3], unscopedAsk, TOOL_EXAMPLES.record[5], guideInputs[0]]
    const action = (await f.invoke("action", inputs[0])).result
    const replace = (input: unknown) => JSON.parse(JSON.stringify(input).replaceAll("ACTION_ID", action.id).replaceAll("TASK_ID", "explain"))
    expect((await f.invoke("plan", replace(inputs[1]))).result.revision).toBe(0)
    await f.invoke("plan", { operation: "save", action_id: action.id, expected_revision: 0, nodes: [{ id: "explain", kind: "task", title: "Fixture task" }] })
    expect((await f.invoke("context", replace(inputs[2]))).result.task.id).toBe("explain")
    const result = (await f.invoke("record", { operation: "add", action_id: action.id, kind: "concern", statement: "Fixture only; a timeout was observed; no external work was performed." })).result
    const query = { ...replace(inputs[3]), record_id: result.id }
    expect((await f.invoke("record", query)).result.items[0].id).toBe(result.id)
    const discovered = (await f.invoke("history", replace(inputs[4]))).result
    expect(discovered.mode).toBe("discovery")
    expect(discovered.records.map((item: any) => item.source.record_id)).toContain(result.id)
    const source = discovered.records.find((item: any) => item.source.record_id === result.id).source.query
    expect((await f.invoke("record", { ...source, response_format: "json" })).result.items[0].data.statement).toBe(result.data.statement)
    const question = (await f.invoke("record", { ...inputs[5], context_attachments: [result.id] }, "unselected-asker")).result
    expect(question.action_id).toBeUndefined()
    expect(question.dispatch.status).toBe("admission-observed")
    expect(question.dispatch.target_agent).toBe("investigator")
    const child = question.dispatch.target_session_id
    const answer = (await f.invoke("record", { ...inputs[6], question_id: question.id }, child, "investigator")).result
    expect(answer.data.context_attachments).toEqual(inputs[6].context_attachments)
    expect(answer.session_id).toBe(child)
    const history = (await f.invoke("record", replace(inputs[7]))).result
    expect(history.format).toBe("loom-full-thread/v1")
    expect(history.markdown).toContain("Full stored thread")
  } finally { await f.close() }
})

test("human core-tool walkthrough examples use canonical collaboration and real stored history", async () => {
  const f = await registeredLoom()
  try {
    const doc = await readFile(new URL("../docs/user-docs/tools.md", import.meta.url), "utf8")
    // Workspace walkthrough examples execute in tool-schema-cases.ts using its
    // real disk-root Git fixture. Preserve this core-history walkthrough intact.
    const core = doc.slice(doc.indexOf("## Progressive engineering history\n"))
    const examples = [...core.matchAll(/```json\n([\s\S]*?)\n```/g)].map(match => JSON.parse(match[1]))
    expect(examples).toHaveLength(13)
    const [actionOverview, sessionOverview, objectiveOverview, historyDiscovery, connectedHistory, ...inputs] = examples
    expect(inputs).toHaveLength(8)
    const action = (await f.invoke("action", inputs[0])).result
    const replace = (input: unknown) => JSON.parse(JSON.stringify(input).replaceAll("ACTION_ID", action.id).replaceAll("TASK_ID", "task"))
    expect((await f.invoke("plan", replace(inputs[1]))).result.revision).toBe(0)
    await f.invoke("plan", { operation: "save", action_id: action.id, expected_revision: 0, nodes: [{ id: "task", kind: "task", title: "Documented example" }] })
    const context = (await f.invoke("context", replace(inputs[2]))).result
    expect(context.task.id).toBe("task")
    const finding = (await f.invoke("record", { operation: "add", kind: "result", statement: "Fixture only, not an external finding." })).result
    expect((await f.invoke("record", { ...replace(inputs[3]), record_id: finding.id })).result.items[0].id).toBe(finding.id)
    const concern = (await f.invoke("record", replace(inputs[4]))).result
    expect(concern.kind).toBe("concern")
    expect(concern.data.statement).toContain("not resolved")
    const question = (await f.invoke("record", replace(inputs[5]))).result
    expect(question.node_id).toBe("task")
    expect(question.dispatch.status).toBe("not-attempted")
    expect(question.data.context_attachments).toEqual(inputs[5].context_attachments)
    const answer = (await f.invoke("record", { ...inputs[6], question_id: question.id }, "research")).result
    expect(answer.data.context_attachments).toEqual(inputs[6].context_attachments)
    const history = (await f.invoke("record", replace(inputs[7]))).result
    expect(history.markdown).toContain(concern.id)
    expect(history.markdown).toContain(question.id)
    expect(history.markdown).toContain(answer.id)
    expect(history.next_cursor).toBeNull()
    const overview = (await f.invoke("history", replace(actionOverview))).result
    expect(overview.highlights.some((item: any) => item.source.record_id === concern.id)).toBe(true)
    const sessionView = (await f.invoke("history", { ...sessionOverview, session_id: "s" })).result
    expect(sessionView.scope).toEqual({ session_id: "s" })
    expect(sessionView.intent.goal).toBeNull()
    const timeout = (await f.invoke("record", { operation: "add", action_id: action.id, kind: "concern",
      statement: "A timeout was observed; its cause remains unproven." })).result
    const discovered = (await f.invoke("history", replace(historyDiscovery))).result
    expect(discovered.mode).toBe("discovery")
    expect(discovered.records.map((item: any) => item.source.record_id)).toEqual([timeout.id])
    const objective = (await f.invoke("objective", { operation: "create", source_type: "ledger-record", source_id: timeout.id,
      label: "Investigate the documented timeout" })).result
    const objectiveView = (await f.invoke("history", { ...objectiveOverview, objective_id: objective.id })).result
    expect(objectiveView.records.map((item: any) => item.source.record_id)).toEqual([timeout.id])
    const trajectory = (await f.invoke("history", { ...replace(connectedHistory), record_id: timeout.id })).result
    expect(trajectory.mode).toBe("trajectory")
    expect(trajectory.records.map((item: any) => item.source.record_id)).toEqual([timeout.id])
    for (const input of [inputs[5], inputs[6]]) expect(input).not.toHaveProperty("attachments")
  } finally { await f.close() }
})
