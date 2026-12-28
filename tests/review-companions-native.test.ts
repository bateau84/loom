import { skillReturnText } from "../src/skill-return.js"
import { test, expect } from "bun:test"
import { createHash } from "node:crypto"
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { COMPANION_MAX_BYTES, companionHelp, readCompanion } from "../src/review-companions.js"
import { registeredLoom } from "./helpers/registered-loom.js"

type Fixture = Awaited<ReturnType<typeof registeredLoom>>
async function fixture() {
  const f = await registeredLoom()
  try {
    // Deliberately not a conventional skill root or a basename matching the ID.
    const directory = join(f.directory, "external-install", "different-directory-name")
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, "SKILL.md"), "# Practitioner instructions, not a review lens\n")
    await writeFile(join(directory, "ASSESSMENT.md"), "# Assessment\nVerify the accepted requirements.\n")
    await writeFile(join(directory, "QA.md"), "# QA\nChallenge shared assumptions.\n")
    f.skills.set("domain-skill", { id: "domain-skill", name: "Domain", path: join(directory, "SKILL.md"), content: "Practitioner" })
    await configure(f, { custom: { roles: ["assessment"] }, challenger: { roles: ["qa"] }, both: { roles: ["assessment", "qa"] } })
    return { ...f, skillDirectory: directory }
  } catch (error) { await f.close(); throw error }
}
async function configure(f: Fixture, agents: Record<string, unknown>) {
  // Permission to load companions does not depend on instruction injection or capture.
  await writeFile(join(f.directory, ".loom.yaml"), JSON.stringify({ agents, instructions: { enabled: false }, ledger: { capture: "off" } }))
}

for (const [lens, agent, filename] of [["assessment", "custom", "ASSESSMENT.md"], ["qa", "challenger", "QA.md"]] as const) {
  test(`${lens} returns the exact installed companion through the public plugin without workflow state`, async () => {
    const f = await fixture()
    try {
      const tool = f.tools.get(lens)
      expect(tool.options).toEqual({ namespace: "loom", codemode: true })
      expect(tool.description).toBe(companionHelp(lens))
      expect(tool.description).toContain('loom_history with {"operation":"skill-loads","session_id":"PRODUCER_SESSION_ID"}')
      expect(f.tools.get("history").description).toContain(`loom_${lens}`)
      for (const section of ["Usage:", "Returns:", "Caution:", "Examples (JSON inputs"]) expect(tool.description).toContain(section)
      const path = join(f.skillDirectory, filename)
      const bytes = await readFile(path)
      expect((await f.invoke(lens, { skill: "domain-skill" }, "fresh", agent)).result).toEqual({
        skill: "domain-skill", methodology: lens, available: true, path,
        content: bytes.toString("utf8"), sha256: createHash("sha256").update(bytes).digest("hex"),
      })
      expect(f.permissionRequests).toEqual([{
        action: "skill", resources: ["domain-skill"], save: ["domain-skill"], sessionID: "fresh", agent,
        source: { type: "tool", messageID: "message", id: "tool-call" },
      }])
      expect((await f.invoke("context", {}, "fresh", agent)).result.selected).toBeNull()
      expect((await f.invoke("action", { operation: "list" })).result.items).toEqual([])
      expect((await f.invoke("record", { operation: "query", session_only: true }, "fresh", agent)).result.items).toEqual([])
      expect(f.nativeInputs).toEqual([])
    } finally { await f.close() }
  })

  test(`${lens} denies absent, wrong and disabled roles before skill lookup or permission prompts`, async () => {
    const f = await fixture()
    try {
      await configure(f, {
        reviewer: { roles: [] }, critic: { roles: [] },
        wrong: { roles: [lens === "qa" ? "assessment" : "qa"] },
        disabled: { roles: [lens], enabled: false },
      })
      for (const caller of ["unknown", "reviewer", "critic", "wrong", "disabled"]) {
        await expect(f.invoke(lens, { skill: "domain-skill" }, "s", caller)).rejects.toThrow(`requires the ${lens} role`)
      }
      expect(f.skillRequests).toEqual([])
      expect(f.permissionRequests).toEqual([])
    } finally { await f.close() }
  })
}

test("one enabled agent may hold both roles; live removal and malformed config fail closed", async () => {
  const f = await fixture()
  try {
    for (const lens of ["assessment", "qa"]) expect((await f.invoke(lens, { skill: "domain-skill" }, "s", "both")).result.available).toBe(true)
    await configure(f, { both: { roles: ["qa"] } })
    await expect(f.invoke("assessment", { skill: "domain-skill" }, "s", "both")).rejects.toThrow("requires the assessment role")
    expect((await f.invoke("qa", { skill: "domain-skill" }, "s", "both")).result.available).toBe(true)
    await writeFile(join(f.directory, ".loom.local.yaml"), "agents: [invalid]\n")
    await expect(f.invoke("qa", { skill: "domain-skill" }, "s", "both")).rejects.toThrow("Cannot authorize loom_qa")
  } finally { await f.close() }
})

test("native rejection propagates unchanged, with no companion read or fallback", async () => {
  const f = await fixture()
  try {
    const denied = new Error("Native skill permission denied")
    f.permission.error = denied
    // A directory would fail file validation if the denied request reached the reader.
    await rm(join(f.skillDirectory, "QA.md"))
    await mkdir(join(f.skillDirectory, "QA.md"))
    await expect(f.invoke("qa", { skill: "domain-skill" }, "s", "challenger")).rejects.toBe(denied)
    expect(f.permissionRequests).toHaveLength(1)
  } finally { await f.close() }
})

test("role revocation while native approval waits is respected before returning content", async () => {
  const f = await fixture()
  try {
    f.permission.beforeReturn = () => configure(f, { custom: { roles: [] } })
    await expect(f.invoke("assessment", { skill: "domain-skill" }, "s", "custom")).rejects.toThrow("requires the assessment role")
  } finally { await f.close() }
})

test("missing companions are explicit, and changed bytes are reloaded rather than cached", async () => {
  const f = await fixture()
  try {
    const path = join(f.skillDirectory, "QA.md")
    await rm(path)
    const missing = (await f.invoke("qa", { skill: "domain-skill" }, "s", "challenger")).result
    expect(missing).toEqual({ skill: "domain-skill", methodology: "qa", available: false, path, reason: "companion-not-found" })
    expect(missing).not.toHaveProperty("content")
    expect(missing).not.toHaveProperty("sha256")
    await writeFile(path, "A newly installed QA lens\n")
    const first = (await f.invoke("qa", { skill: "domain-skill" }, "s", "challenger")).result
    await writeFile(path, "Changed QA lens\n")
    const next = (await f.invoke("qa", { skill: "domain-skill" }, "s", "challenger")).result
    expect(next.content).toBe("Changed QA lens\n")
    expect(next.sha256).not.toBe(first.sha256)
  } finally { await f.close() }
})

test("unknown skills, forged arguments and non-file registry paths cannot become arbitrary reads", async () => {
  const f = await fixture()
  try {
    for (const skill of ["missing", "../../secret"]) {
      await expect(f.invoke("assessment", { skill }, "s", "custom")).rejects.toThrow("Expected one registered native skill")
    }
    for (const input of [{ skill: "" }, { skill: " domain-skill" }, { skill: 1 }, { skill: "domain-skill", path: "/secret" }, { skill: "domain-skill", role: "assessment" }]) {
      await expect(f.invoke("assessment", input, "s", "custom")).rejects.toThrow("Expected only skill")
    }
    f.skills.get("domain-skill").path = f.skillDirectory
    await expect(f.invoke("assessment", { skill: "domain-skill" }, "s", "custom")).rejects.toThrow("registered absolute")
    f.skills.get("domain-skill").path = join(f.skillDirectory, "not-domain-skill.md")
    await expect(f.invoke("assessment", { skill: "domain-skill" }, "s", "custom")).rejects.toThrow("matching <skill-id>.md")
    expect(f.permissionRequests).toEqual([])
  } finally { await f.close() }
})

test("symlinked skill installations work; companion-file symlinks do not escape the skill", async () => {
  const f = await fixture()
  try {
    const link = join(f.directory, "installed-link")
    await symlink(f.skillDirectory, link, "dir")
    f.skills.get("domain-skill").path = join(link, "SKILL.md")
    expect((await f.invoke("assessment", { skill: "domain-skill" }, "s", "custom")).result.available).toBe(true)
    await rm(join(f.skillDirectory, "QA.md"))
    await symlink(join(f.skillDirectory, "SKILL.md"), join(f.skillDirectory, "QA.md"))
    await expect(f.invoke("qa", { skill: "domain-skill" }, "s", "challenger")).rejects.toThrow()
  } finally { await f.close() }
})

test("bounded reads reject oversized, non-UTF-8 and nonregular files without silent truncation", async () => {
  const f = await fixture()
  try {
    const path = join(f.skillDirectory, "QA.md")
    const run = () => f.invoke("qa", { skill: "domain-skill" }, "s", "challenger")
    await writeFile(path, "x".repeat(COMPANION_MAX_BYTES))
    expect((await run()).result.content.length).toBe(COMPANION_MAX_BYTES)
    await writeFile(path, "x".repeat(COMPANION_MAX_BYTES + 1))
    await expect(run()).rejects.toThrow("exceeds 64 KiB")
    await writeFile(path, Buffer.from([0xff, 0xfe]))
    await expect(run()).rejects.toThrow("valid UTF-8")
    await rm(path); await mkdir(path)
    await expect(run()).rejects.toThrow("regular file")
  } finally { await f.close() }
})


test("OpenCode 2.1.1 flat opencode.md uses an isolated companion directory, never a shared root lens", async () => {
  const f = await fixture()
  try {
    const root = join(f.directory, "flat-native-skills")
    await mkdir(root)
    await writeFile(join(root, "opencode.md"), "# OpenCode native flat skill\n")
    // Placing ASSESSMENT.md in a shared root would make it a separate native skill.
    // This sentinel must never be returned as opencode's assessment lens.
    await writeFile(join(root, "ASSESSMENT.md"), "Wrong shared root assessment\n")
    f.skills.set("opencode", { id: "opencode", name: "OpenCode", path: join(root, "opencode.md"), content: "# OpenCode" })

    const absent = (await f.invoke("assessment", { skill: "opencode" }, "review-session", "custom")).result
    expect(absent).toEqual({
      skill: "opencode", methodology: "assessment", available: false,
      path: join(root, "opencode", "ASSESSMENT.md"), reason: "companion-not-found",
    })

    const isolated = join(root, "opencode")
    await mkdir(isolated)
    await writeFile(join(isolated, "ASSESSMENT.md"), "Actual OpenCode assessment\n")
    await writeFile(join(isolated, "QA.md"), "Actual OpenCode adversarial QA\n")
    for (const [lens, caller, name] of [["assessment", "custom", "ASSESSMENT.md"], ["qa", "challenger", "QA.md"]] as const) {
      const target = join(isolated, name)
      const bytes = await readFile(target)
      expect((await f.invoke(lens, { skill: "opencode" }, "review-session", caller)).result).toEqual({
        skill: "opencode", methodology: lens, available: true, path: target,
        content: bytes.toString("utf8"), sha256: createHash("sha256").update(bytes).digest("hex"),
      })
    }
    // A second flat native skill cannot inherit opencode's or the shared root's lens.
    await writeFile(join(root, "another.md"), "# Another\n")
    f.skills.set("another", { id: "another", name: "Another", path: join(root, "another.md"), content: "# Another" })
    expect((await f.invoke("assessment", { skill: "another" }, "review-session", "custom")).result).toEqual({
      skill: "another", methodology: "assessment", available: false,
      path: join(root, "another", "ASSESSMENT.md"), reason: "companion-not-found",
    })
    expect(f.nativeInputs).toEqual([])
  } finally { await f.close() }
})

test("Loom's packaged SKILL.md is supported and missing review companions are optional", async () => {
  const f = await fixture()
  try {
    const bundled = f.skills.get("loom")
    expect(bundled.path.endsWith("/SKILL.md")).toBe(true)
    for (const [lens, name] of [["assessment", "ASSESSMENT.md"], ["qa", "QA.md"]] as const) {
      expect((await f.invoke(lens, { skill: "loom" }, "s", "both")).result).toEqual({
        skill: "loom", methodology: lens, available: false,
        path: join(dirname(bundled.path), name), reason: "companion-not-found",
      })
    }
  } finally { await f.close() }
})

test("foreign Sessions and cancellation cannot load a companion", async () => {
  const f = await fixture()
  try {
    f.sessions.set("foreign", { projectID: "elsewhere", location: { directory: f.directory } })
    await expect(f.invoke("assessment", { skill: "domain-skill" }, "foreign", "custom")).rejects.toThrow("does not own")
    expect(f.skillRequests).toEqual([])
    const abort = new AbortController(); abort.abort(new Error("Cancelled review load"))
    await expect(readCompanion(join(f.skillDirectory, "ASSESSMENT.md"), abort.signal)).rejects.toThrow("Cancelled review load")
  } finally { await f.close() }
})

test("successful companion revisions leave source-linked fingerprints, while failed loads do not", async () => {
  const f = await fixture()
  try {
    await writeFile(join(f.directory, ".loom.yaml"), JSON.stringify({ agents: {
      custom: { roles: ["assessment"] }, challenger: { roles: ["qa"] },
    }, instructions: { enabled: false }, ledger: { capture: "automatic" } }))
    const path = join(f.skillDirectory, "ASSESSMENT.md")
    const before = await readFile(path)
    const first = (await f.invoke("assessment", { skill: "domain-skill" }, "audit", "custom")).result
    await writeFile(path, "Revised assessment revision B\n")
    const second = (await f.invoke("assessment", { skill: "domain-skill" }, "audit", "custom")).result
    expect(first.sha256).toBe(createHash("sha256").update(before).digest("hex"))
    expect(first.sha256).not.toBe(second.sha256)
    const history = (await f.invoke("record", { operation: "query", session_only: true }, "audit", "custom")).result.items
    const captures = history.filter((r: any) => r.data.phase === "companion-load-result")
    expect(captures.map((r: any) => r.data.content_sha256)).toEqual([first.sha256, second.sha256])
    expect(captures.map((r: any) => r.data.lens)).toEqual(["assessment", "assessment"])
    await expect(f.invoke("qa", { skill: "domain-skill" }, "audit", "custom")).rejects.toThrow("requires the qa role")
    const after = (await f.invoke("record", { operation: "query", session_only: true }, "audit", "custom")).result.items
    expect(after.filter((r: any) => r.data.phase === "companion-load-result")).toHaveLength(2)
  } finally { await f.close() }
})

test("a fresh assessor can choose companions from a producer's observed skill loads without seeing prior findings", async () => {
  const f = await fixture()
  try {
    await writeFile(join(f.directory, ".loom.yaml"), JSON.stringify({
      agents: { custom: { roles: ["assessment"] } }, ledger: { capture: "automatic" },
    }))
    const load = async (sessionID: string, skill: string, id: string) => {
      const start = { sessionID, agent: "maker", messageID: "input", id, tool: "skill", input: { id: skill } }
      await f.hooks.get("execute.before")(start)
      await f.hooks.get("execute.after")({ ...start, status: "completed", result: { content: "Practitioner" } })
    }
    await f.invoke("record", { operation: "add", kind: "assessment", statement: "PRIVATE_REVIEW_OPINION", verdict: "pass" }, "producer", "maker")
    await load("producer", "domain-skill", "first")
    await load("producer", "domain-skill", "second")
    await load("other-producer", "unrelated-skill", "elsewhere")

    const request = { operation: "skill-loads", session_id: "producer", limit: 1 }
    const read = (input: Record<string, unknown>) => f.invoke("history", input, "fresh-assessor", "custom")
    expect((await f.invoke("context", { mode: "independent" }, "fresh-assessor", "custom")).result.history_withheld).toBe(true)
    const all = (await read({ ...request, limit: 20 })).result
    expect(all.skill_ids).toEqual(["domain-skill"])
    expect(all.observations.map((load: any) => load.call_id)).toEqual(["first", "second"])
    const first = (await read(request)).result
    expect(first.observations).toHaveLength(1)
    expect(first.observations[0]).toMatchObject({ skill_id: "domain-skill", agent: "maker", call_id: "first" })
    expect(first.navigation.next).toMatchObject(request)
    expect((await f.invoke("assessment", { skill: first.skill_ids[0] }, "fresh-assessor", "custom")).result.available).toBe(true)
    const source = (await f.invoke("record", first.observations[0].source.query, "fresh-assessor", "custom")).result.items[0]
    expect(source.data).toMatchObject({ phase: "skill-load-result", rendered_sha256: first.observations[0].rendered_sha256 })
    await load("producer", "later-skill", "later")
    const second = (await read(first.navigation.next)).result
    expect(second.observations).toHaveLength(1)
    expect(second.observations[0].call_id).toBe("second")
    expect(second.navigation.next).toBeNull()
    const pages = JSON.stringify([first, second])
    for (const excluded of ["PRIVATE_REVIEW_OPINION", "unrelated-skill", "later-skill", "reported_passes", "relationships", "highlights"]) expect(pages).not.toContain(excluded)
    const empty = (await read({ ...request, session_id: "fresh-assessor" })).result
    expect(empty.skill_ids).toEqual([])
    expect(empty.coverage).toContain("unobserved")

    f.permission.beforeReturn = async request => {
      if (request.metadata?.view_sha256 && request.resources.includes("loom:evidence:disclose:session:producer:view:engineering-history:recipient:fresh-assessor")) throw new Error("final read denied")
    }
    await expect(read(request)).rejects.toThrow("final read denied")
  } finally { await f.close() }
})

test("skill evidence bounds complete text blocks by UTF-8 bytes and rejects mixed results", () => {
  const block = (text: string) => ({ type: "text", text })
  const boundary = "ø".repeat(65536)
  expect(skillReturnText(boundary)).toEqual({ text: boundary })
  expect(skillReturnText([block(boundary)])).toEqual({ text: boundary })
  expect(skillReturnText([block(boundary), block("")])).toEqual({ gap: "content-too-large" })
  expect(skillReturnText([block("a"), block(" b")])).toEqual({ text: "a\n b" })
  expect(skillReturnText(Array(129).fill(block("a")))).toEqual({ gap: "too-many-blocks" })
  for (const value of [[], "", "  ", [block("a"), { type: "image" }], [null], { text: "not a return" }])
    expect(skillReturnText(value)).toHaveProperty("gap")
})

test("native blocks retain call-start work across a task switch, with no receipts for gaps or failures", async () => {
  const f = await fixture()
  try {
    await writeFile(join(f.directory, ".loom.yaml"), "ledger: {capture: automatic}\n")
    const invoke = async (name: string, data: any) => (await f.invoke(name, data, "producer", "maker")).result
    const action = await invoke("action", { operation: "create", title: "Evidence", goal: "Preserve attribution" })
    await invoke("plan", { operation: "save", action_id: action.id, expected_revision: 0,
      nodes: ["first", "second"].map(id => ({ id, title: id, kind: "task" })) })
    const select = (node_id: string) => invoke("context", { action_id: action.id, node_id })
    const start = { sessionID: "producer", agent: "maker", messageID: "msg", id: "load", tool: "skill", input: { id: "domain-skill" } }
    const before = f.hooks.get("execute.before"), after = f.hooks.get("execute.after")
    await select("first")
    await before(start)
    await select("second")
    const result = { content: [{ type: "text", text: "PRIVATE_RENDER" }], output: { content: "different" } }
    await after({ ...start, status: "completed", result })
    await before({ ...start, id: "mixed" })
    await after({ ...start, id: "mixed", status: "completed", result: { content: [...result.content, { type: "image" }] } })
    const gaps = await invoke("history", { operation: "read", action_id: action.id, has_gaps: true, record_kinds: ["observation"] })
    expect(gaps.totals.capture_gap_records).toBe(1)
    expect(gaps.records.map((r: any) => r.observation.phase)).toEqual(["skill-load-gap"])
    const large = { ...start, id: "large", input: { id: "oversized-skill" } }
    await before(large)
    await after({ ...large, status: "completed", result: { content: "X".repeat(128 * 1024 + 1) } })
    await before({ ...start, id: "failed" })
    await after({ ...start, id: "failed", status: "error", error: new Error("denied") })
    await after({ ...start, id: "unpaired", status: "completed", result })
    const records = (await invoke("record", { operation: "query", session_only: true })).items
    expect(records.some((r: any) => r.data.phase === "skill-load-gap" && r.data.reason === "unsupported-content")).toBe(true)
    expect(JSON.stringify(records)).not.toContain("PRIVATE_RENDER")
    const page = (await f.invoke("history", { operation: "skill-loads", session_id: "producer" }, "consumer", "custom")).result
    expect(page.observations).toHaveLength(1)
    expect(page.skill_gaps).toMatchObject({ omitted_returns: 2, failed_calls: 1, unpaired_finishes: 1,
      examples: [{ reason: "unsupported-content", skill_id: "domain-skill" },
        { reason: "content-too-large", skill_id: "oversized-skill" }] })
    expect(JSON.stringify(page)).not.toContain("X".repeat(100))
    expect(JSON.stringify(page)).not.toContain("PRIVATE_RENDER")
    expect(page.observations[0]).toMatchObject({ call_id: "load", message_id: "msg", agent: "maker",
      rendered_sha256: createHash("sha256").update("PRIVATE_RENDER").digest("hex"),
      work_ref: { action_id: action.id, node_id: "first" } })
  } finally { await f.close() }
})

test("capture off does not turn a completed native skill into an observed load", async () => {
  const f = await fixture()
  try {
    const start = { sessionID: "maker", agent: "maker", messageID: "msg", id: "off", tool: "skill", input: { id: "domain-skill" } }
    await f.hooks.get("execute.before")(start)
    await f.hooks.get("execute.after")({ ...start, status: "completed", result: { content: [{ type: "text", text: "body" }] } })
    const page = (await f.invoke("history", { operation: "skill-loads", session_id: "maker" }, "reader", "custom")).result
    expect(page.observations).toEqual([])
    expect(page.coverage).toContain("cannot exclude use")
    expect(page.reader_capture.new_skill_receipts).toBe("off")
    expect(page.through).toBe(0)
    await writeFile(join(f.directory, ".loom.yaml"), "ledger: {capture: automatic}\n")
    const resumed = (await f.invoke("history", { operation: "skill-loads", session_id: "maker" }, "reader", "custom")).result
    expect(resumed.reader_capture.new_skill_receipts).toBe("degraded-until-restart")
    expect(resumed.through).toBe(0)
  } finally { await f.close() }
})

test("skill receipts compare one exact subsequent context, scoped and frozen at the reader cutoff", async () => {
  const f = await fixture()
  try {
    await writeFile(join(f.directory, ".loom.yaml"), "ledger: {capture: automatic}\n")
    const producer = { sessionID: "producer", agent: "maker" }
    const receipt = async (id: string) => {
      const start = { ...producer, messageID: "msg", id, tool: "skill", input: { id: "domain-skill" } }
      await f.hooks.get("execute.before")(start)
      await f.hooks.get("execute.after")({ ...start, status: "completed", result: { content: "PRIVATE_FULL" } })
    }
    const call = (id: string) => ({ type: "tool-call", name: "skill", id, input: { id: "domain-skill" } })
    const output = (id: string, text = "PRIVATE_FULL") => ({ type: "tool-result", name: "skill", id, result: { type: "text", value: text } })
    const ask = async (through?: number) => (await f.invoke("history", { operation: "skill-loads", session_id: producer.sessionID,
      ...(through ? { through } : {}) }, "consumer", "custom")).result
    const ids = ["same", "changed", "duplicate", "missing", "mixed", "wrong-skill", "duplicate-call"]
    for (const id of ids) await receipt(id)
    const initial = await ask()
    const messages = [
      { id: "msg", role: "assistant", content: [...ids.slice(0, 5).map(call), { ...call("wrong-skill"), input: { id: "elsewhere" } },
        call("duplicate-call"), call("duplicate-call")] },
      { role: "tool", content: [output("same"), output("changed", "PRIVATE_SHORT"), output("duplicate"), output("duplicate"),
        { ...output("mixed"), result: { type: "json", value: "PRIVATE_FULL" } }, output("wrong-skill"), output("duplicate-call")] },
    ]
    const run = (sessionID: string) => f.hooks.get("context")({ ...producer, sessionID, system: [], messages })
    await run("elsewhere")
    await run("producer")
    await run("producer")
    const page = await ask()
    const outcomes = (p: any) => p.observations.map((r: any) => r.context_comparison)
    expect(outcomes(page)).toEqual(["same", "changed", "unknown", "unknown", "unknown", "unknown", "unknown"])
    expect(outcomes(await ask(initial.through))).toEqual(ids.map(() => "unknown"))
    const source = (await f.invoke("record", page.observations[1].context_source.query, "consumer", "custom")).result.items[0]
    expect(source.data).toMatchObject({ phase: "skill-load-context", receipt_id: page.observations[1].source.record_id,
      content_sha256: createHash("sha256").update("PRIVATE_SHORT").digest("hex") })
    expect(JSON.stringify([source, page])).not.toContain("PRIVATE_")
  } finally { await f.close() }
})

test("a later lookalike context cannot fill in an earlier missing or suppressed sample", async () => {
  const f = await fixture()
  try {
    const producer = { sessionID: "producer", agent: "maker" }
    const capture = (mode: string) => writeFile(join(f.directory, ".loom.yaml"), "ledger: {capture: " + mode + "}\n")
    const cases = ["wrong-message", "wrong-agent", "disabled", "absent", "over-budget", "call-namespace",
      "result-namespace", "split-namespace", "call-provider", "result-provider", "both-provider"]
    for (const id of cases) {
      await capture("automatic")
      const start = { ...producer, messageID: "msg", id, tool: "skill", input: { id: "domain-skill" } }
      await f.hooks.get("execute.before")(start)
      await f.hooks.get("execute.after")({ ...start, status: "completed", result: { content: "original" } })
      const call = { id: "msg", role: "assistant", content: [{ type: "tool-call", name: "skill", id, input: start.input }] }
      const output = { role: "tool", content: [{ type: "tool-result", name: "skill", id, result: { type: "text", value: "original" } }] }
      const context = { ...producer, messages: [call, output] }
      // A later valid-looking context must never replace the first sample.
      const first = structuredClone(context.messages)
      if (id === "call-namespace" || id === "split-namespace") Object.assign(first[0]!.content[0]!, { namespace: "local" })
      if (id === "result-namespace" || id === "split-namespace") Object.assign(first[1]!.content[0]!, { namespace: "remote" })
      if (id === "call-provider" || id === "both-provider") Object.assign(first[0]!.content[0]!, { providerExecuted: true })
      if (id === "result-provider" || id === "both-provider") Object.assign(first[1]!.content[0]!, { providerExecuted: true })
      if (id === "disabled") await capture("off")
      await f.hooks.get("context")({ ...context, system: [], agent: id === "wrong-agent" ? "other" : producer.agent,
        messages: id === "absent" ? [] : id === "wrong-message" ? [{ ...call, id: "prior" }, output]
          : id === "over-budget" ? [call, output, { role: "user", content: Array(32768).fill({ type: "text" }) }] : first })
      await capture("automatic")
      await f.hooks.get("context")({ ...context, system: [] })
    }
    const request = { operation: "skill-loads", session_id: producer.sessionID }
    const page = (await f.invoke("history", request, "consumer", "custom")).result
    expect(page.observations).toHaveLength(cases.length)
    for (const row of page.observations) expect(row).toMatchObject({ context_comparison: "unknown", context_source: null })
  } finally { await f.close() }
})
