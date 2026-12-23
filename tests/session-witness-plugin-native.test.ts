import { test, expect, spyOn } from "bun:test"
import { createHash } from "node:crypto"
import { Database } from "bun:sqlite"
import { readdirSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { coreWithPlacement } from "./helpers/placement.js"
import { registeredLoom } from "./helpers/registered-loom.js"
import type { SessionWitness } from "../src/session-witness.js"
import { releasedFact, type SessionTimeline } from "../src/engineering-history.js"

// ADR-005 section A through the real core setup closure: the same Store, hooks
// and Loom tools a host drives. The witness is reached only through the setup
// result the packaged entry never reads.

const nodes = [{ id: "research", kind: "task", title: "Research" }, { id: "worker", kind: "task", title: "Worker", depends_on: ["research"] }]
const config = "agents:\n  author:\n    roles: [implementation]\n  investigator:\n    roles: [research]\ninstructions: {enabled: false}\nledger: {capture: automatic}\nlearning: {incremental: false}\n"

async function host(skills: any[] = [], yaml = config, hostVersion?: string) {
  // The core setup closure itself: the packaged entry (server.ts) never forwards the witness.
  const f = await registeredLoom(skills, { core: coreWithPlacement().core, ...(hostVersion !== undefined && { versionedHost: true, hostVersion }),
    beforeSetup: async directory => { await writeFile(join(directory, ".loom.yaml"), yaml) } })
  // The packaged entry registers the native skill transform; the bare core does not, so seed the registry the hook samples.
  for (const skill of skills) f.skills.set(skill.id, { ...skill })
  const witness = (f.cleanup as unknown as { sessionWitness: SessionWitness }).sessionWitness
  const ledger = () => {
    const stack = [join(f.directory, "state")]
    while (stack.length) {
      const dir = stack.pop()!
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) stack.push(join(dir, entry.name))
        else if (entry.name === "ledger.sqlite") return new Database(join(dir, entry.name), { readonly: true })
      }
    }
    throw new Error("ledger not found")
  }
  return { f, witness, ledger }
}
const kinds = (timeline: SessionTimeline) => {
  if (timeline.status !== "available") throw new Error("timeline unavailable: " + timeline.reason)
  // The Timeline is newest first and calls recorded in one millisecond tie, so these tests read the order the rows were RECORDED in (ascending seq).
  return [...timeline.events].sort((a, b) => a.seq - b.seq).map(event => event.kind + (event.host_status ? ":" + event.host_status : ""))
}

test("hooks record tool and skill facts for owned Sessions only, and only while capture is automatic", async () => {
  const { f, witness } = await host([{ id: "alpha", name: "alpha", description: "d", content: "Alpha body" }])
  try {
    f.sessions.set("foreign", { id: "foreign", projectID: "elsewhere", location: { directory: f.directory } })
    const call = (sessionID: string, id: string, tool = "shell", input: unknown = { command: "x" }) => ({ sessionID, agent: "author", messageID: "m", id, tool, input })
    for (const session of ["s", "foreign"]) {
      const event = call(session, "c1")
      await f.hooks.get("execute.before")(event)
      await f.hooks.get("execute.after")({ ...event, status: "completed", result: { ok: true } })
    }
    const failing = call("s", "c2")
    await f.hooks.get("execute.before")(failing)
    await f.hooks.get("execute.after")({ ...failing, status: "error", error: { message: "boom" } })
    const skill = call("s", "c3", "skill", { id: "alpha" })
    await f.hooks.get("execute.before")(skill)
    await f.hooks.get("execute.after")({ ...skill, status: "completed", result: { content: "Alpha body" } })
    expect(witness.state).toBe("active")
    expect(kinds(witness.timeline("s"))).toEqual(["tool-started", "tool-finished:completed", "tool-started", "tool-finished:error",
      "tool-started", "tool-finished:completed", "skill-loaded"])
    expect(kinds(witness.timeline("foreign"))).toEqual([]) // Not an owned Session: the hook never wrote it.
    // Companion receipts (the review-lens route) are recorded through the same bound write.
    await (f.cleanup as unknown as { captureCompanion(receipt: unknown): Promise<void> }).captureCompanion({
      sessionID: "s", agent: "author", messageID: "m", callID: "lens", skillID: "alpha", lens: "qa", contentSha256: "0".repeat(64) })
    expect(kinds(witness.timeline("s")).at(-1)).toBe("review-lens-loaded")
  } finally { await f.close() }
})

// OpenCode 2.5.1 completes the native `skill` tool with `result.content` as an array of Tool.Content
// parts ({ type: "text", text } | { type: "file", uri, mime }), not a string. Sanitized fixture: one text part.
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")
const alpha = [{ id: "alpha", name: "alpha", description: "d", content: "Alpha body" }]
async function loadSkill(f: Awaited<ReturnType<typeof host>>["f"], id: string, content: unknown, session = "s", tool = "skill", input: unknown = { id: "alpha" }) {
  const event = { sessionID: session, agent: "author", messageID: "m", id, tool, input }
  await f.hooks.get("execute.before")(event)
  await f.hooks.get("execute.after")({ ...event, status: "completed", result: content === undefined ? {} : { content } })
}
const skillRows = (db: Database) => (db.query("SELECT data FROM ledger WHERE json_extract(data,'$.data.phase')='skill-load-result' ORDER BY seq").all() as { data: string }[])
  .map(row => ({ text: row.data, record: JSON.parse(row.data) as { session_id: string; data: Record<string, unknown> } }))

test("an array-valued native skill result records the same hash-only receipt and private skill fact as a string", async () => {
  const { f, witness, ledger } = await host(alpha)
  try {
    await loadSkill(f, "string-call", "Alpha body")
    await loadSkill(f, "array-call", [{ type: "text", text: "Alpha body" }])
    await loadSkill(f, "split-call", [{ type: "text", text: "Alpha " }, { type: "text", text: "body" }])
    expect(witness.state).toBe("active")
    expect(kinds(witness.timeline("s")).filter(kind => kind === "skill-loaded")).toHaveLength(3)
    const db = ledger()
    try {
      const rows = skillRows(db)
      expect(rows.map(row => row.record.data.call_id)).toEqual(["string-call", "array-call", "split-call"])
      for (const row of rows) {
        expect(row.record.session_id).toBe("s")
        expect(row.record.data).toMatchObject({ phase: "skill-load-result", skill_id: "alpha", message_id: "m", rendered_sha256: sha("Alpha body"),
          registry_content_sha256: sha("Alpha body"), registered_content_present: true })
        expect(row.text).not.toContain("Alpha body") // Hashes only: no skill text is stored.
      }
      const { call_id: _a, ...stringReceipt } = rows[0]!.record.data
      for (const row of rows.slice(1)) { const { call_id: _b, ...receipt } = row.record.data; expect(receipt).toEqual(stringReceipt) }
      // The private fact names the row the Store committed for this call, from the executing Session only.
      const committed = db.query("SELECT id,seq FROM ledger WHERE json_extract(data,'$.data.call_id')='array-call' AND json_extract(data,'$.data.phase')='skill-load-result'").get() as { id: string; seq: number }
      const timeline = witness.timeline("s")
      if (timeline.status !== "available") throw new Error("unavailable")
      expect(timeline.events.find(event => event.record_id === committed.id)).toMatchObject({ kind: "skill-loaded", seq: committed.seq })
    } finally { db.close(true) }
  } finally { await f.close() }
})

test("unsupported or unavailable native skill content records no receipt and never disturbs the paired hooks", async () => {
  const { f, witness, ledger } = await host(alpha)
  const warn = spyOn(console, "warn").mockImplementation(() => {})
  try {
    const text = (value: string) => ({ type: "text", text: value })
    const file = { type: "file", uri: "file:///skills/alpha.md", mime: "text/markdown" }
    const bad: Array<[string, unknown]> = [
      ["file part only", [file]], ["text with file", [text("Alpha body"), file]], ["empty array", []], ["null part", [null]],
      ["text not a string", [{ type: "text", text: 5 }]], ["text missing", [{ type: "text" }]], ["unknown part type", [{ type: "image", text: "Alpha body" }]],
      ["bare part object", text("Alpha body")], ["null content", null], ["absent content", undefined], ["number content", 7],
      ["too many parts", Array.from({ length: 33 }, () => text("a"))],
      ["oversize across parts", [text("a".repeat(70000)), text("a".repeat(61073))]], ["oversize string", "a".repeat(131073)],
    ]
    for (const [name, content] of bad) await loadSkill(f, "bad " + name, content)
    // Skipped by validation, not by an exception: the hook reports a caught exception through console.warn with its
    // message. Other test files' background activity in a shared process emits unrelated Loom warnings, so look only
    // for the signature of a failure in this route.
    expect(warn.mock.calls.map(call => String(call[0])).filter(message => /TypeError|RangeError|undefined|null|content|skill/i.test(message))).toEqual([])
    const db = ledger()
    try {
      expect(skillRows(db)).toEqual([])
      expect(kinds(witness.timeline("s")).filter(kind => kind !== "tool-started" && kind !== "tool-finished:completed")).toEqual([])
      expect(kinds(witness.timeline("s"))).toHaveLength(bad.length * 2) // Every call still paired.
      expect(witness.state).toBe("active")
      // Boundaries that are still supported: exactly 32 parts, exactly the byte limit.
      await loadSkill(f, "limit parts", Array.from({ length: 32 }, () => text("a")))
      await loadSkill(f, "limit bytes", [text("a".repeat(131072))])
      expect(skillRows(db).map(row => row.record.data.call_id)).toEqual(["limit parts", "limit bytes"])
      // Attribution is the requested skill on the skill tool only, in an owned Session only.
      await loadSkill(f, "other tool", [text("Alpha body")], "s", "shell")
      await loadSkill(f, "no skill id", [text("Alpha body")], "s", "skill", {})
      f.sessions.set("foreign", { id: "foreign", projectID: "elsewhere", location: { directory: f.directory } })
      await loadSkill(f, "not owned", [text("Alpha body")], "foreign")
      expect(skillRows(db)).toHaveLength(2)
    } finally { db.close(true) }
  } finally { warn.mockRestore(); await f.close() }
})

// ADR-012 addendum, G2: the 2.6.1 source review found no new field or phase on the tool hook events (`ToolHooks` in `@opencode/plugin`: tool, codemode
// as a boolean, sessionID, agent, messageID, id, input; the finish adds status `completed` | `error` with a result or error). That claim is about the
// host's source and is not reproduced here: this suite cannot make a 2.6.1 host emit an event. What it does prove is Loom's side of the boundary, on the
// typed event shape, with the tool names Loom itself handles (`subagent`, and a Code Mode call as `codemode: true`): the witness classifies by hook phase
// and status only, never by tool name, Code Mode flag, or input, and the released fact names none of them. The synthetic `wake_on_restart` input, subagent join and wait, and
// cross-Session tools are covered only by that source review (no hook field or phase added); no event exercising them exists here, so nothing asserts them.
test("tool hook events of the typed shape, subagent and Code Mode calls included, are ordinary tool facts; the released fact names nothing of the tool or its data", async () => {
  const { f, witness, ledger } = await host([], config, "2.6.1")
  try {
    const call = async (id: string, tool: string, codemode: boolean, status: "completed" | "error", session = "s") => {
      const event = { sessionID: session, agent: "author", messageID: "m", id, tool, codemode, input: { query: "TYPED-INPUT-SECRET" } }
      await f.hooks.get("execute.before")(event)
      await f.hooks.get("execute.after")({ ...event, status, ...(status === "error" ? { error: { message: "TYPED-ERROR-SECRET" } } : { result: { content: "TYPED-OUTPUT-SECRET" } }) })
    }
    await call("t1", "subagent", false, "completed")
    await call("t2", "subagent", true, "completed")
    await call("t3", "shell", true, "error")
    await call("t4", "shell", false, "completed")
    expect(witness.state).toBe("active")
    const timeline = witness.timeline("s")
    expect(kinds(timeline)).toEqual(["tool-started", "tool-finished:completed", "tool-started", "tool-finished:completed", "tool-started", "tool-finished:error", "tool-started", "tool-finished:completed"])
    if (timeline.status !== "available") throw new Error("unavailable")
    // The released projection is the three fields and nothing else: no tool name, Code Mode flag, input, output or error text.
    const released = JSON.stringify(timeline.events.map(releasedFact))
    expect(Object.keys(JSON.parse(released)[0]).sort()).toEqual(["agent", "kind", "recorded_at"])
    expect(released).not.toMatch(/subagent|shell|codemode|TYPED-/)
    // A call in a Session this plugin does not own writes nothing, whichever tool it names.
    f.sessions.set("foreign", { id: "foreign", projectID: "elsewhere", location: { directory: f.directory } })
    await call("foreign-call", "subagent", false, "completed", "foreign")
    expect(kinds(witness.timeline("foreign"))).toEqual([])
    expect(ledger().query("SELECT count(*) AS n FROM ledger WHERE session_id = 'foreign'").get()).toEqual({ n: 0 })
  } finally { await f.close() }
})

// Outside the typed shape: a finish whose status is neither `completed` nor `error`, or an event carrying a field the host type does not list, is not
// something this suite can show a 2.6.1 host sends. It shows only that Loom neither guesses a fact for it nor invalidates the witness.
test("an unclassifiable finish is left out and an unlisted event field is ignored, without invalidating the witness", async () => {
  const { f, witness } = await host([], config, "2.6.1")
  const warn = spyOn(console, "warn").mockImplementation(() => {})
  try {
    const run = async (id: string, extra: Record<string, unknown>, status: string) => {
      const event = { sessionID: "s", agent: "author", messageID: "m", id, tool: "shell", codemode: false, input: {}, ...extra }
      await f.hooks.get("execute.before")(event)
      await f.hooks.get("execute.after")({ ...event, status, ...(status === "error" ? { error: { message: "e" } } : { result: { content: "r" } }) })
    }
    await run("odd", {}, "cancelled")
    await run("extra", { unlistedField: "UNLISTED-FIELD-VALUE" }, "completed")
    expect(witness.state).toBe("active")
    const timeline = witness.timeline("s")
    expect(kinds(timeline)).toEqual(["tool-started", "tool-started", "tool-finished:completed"])
    expect(JSON.stringify(timeline)).not.toMatch(/unlistedField|UNLISTED-FIELD-VALUE/)
  } finally { warn.mockRestore(); await f.close() }
})

test("with capture off the hooks write nothing, so nothing is witnessed", async () => {
  const { f, witness } = await host([], config.replace("capture: automatic", "capture: off"))
  try {
    const event = { sessionID: "s", agent: "author", messageID: "m", id: "c1", tool: "shell", input: {} }
    await f.hooks.get("execute.before")(event)
    await f.hooks.get("execute.after")({ ...event, status: "completed", result: {} })
    expect(kinds(witness.timeline("s"))).toEqual([])
    expect(witness.state).toBe("active")
  } finally { await f.close() }
})

test("Loom tool writes are witnessed for the caller's Session; system rows and the other side's rows are not", async () => {
  const { f, witness, ledger } = await host()
  try {
    const invoke = async (name: string, input: unknown, session = "worker", agent = "author") => (await f.invoke(name, input, session, agent)).result
    const action = await invoke("action", { operation: "create", title: "Fixture task", goal: "Witness the writes" })
    await invoke("plan", { operation: "save", action_id: action.id, expected_revision: 0, nodes })
    const initial = await invoke("context", { action_id: action.id, node_id: "worker" })
    await invoke("context", { action_id: action.id, node_id: "research" }, "research", "investigator")
    const claim = await invoke("record", { operation: "add", kind: "claim", statement: "WITNESS-SECRET-CLAIM" })
    const question = await invoke("record", { operation: "ask", to_agent: "investigator", question: "Does the fixture include empty files?", blocking: false })
    const answer = await invoke("record", { operation: "answer", question_id: question.id, answer: "Fixture-only response." }, "research", "investigator")
    const completion = await invoke("record", { operation: "complete", work_ref: initial.work_ref, statement: "Fixture work finished." })
    const reopened = await invoke("record", { operation: "reopen", statement: "Need the additional case." })
    await invoke("record", { operation: "query", session_only: true })
    // A routed question: the native dispatch result is written by the system, outside every bound route.
    f.sessions.set("peer", { id: "peer", agent: "general", projectID: "tool-help", location: { directory: f.directory } })
    const routed = await invoke("record", { operation: "ask", question: "Peer question?", session_id: "peer", blocking: false })
    expect(routed.dispatch.status).toBe("admission-observed")
    expect(witness.state).toBe("active")

    const worker = witness.timeline("worker")
    expect(kinds(worker)).toEqual(["claim", "question", "completion-reported", "reopened", "question"])
    if (worker.status !== "available") throw new Error("unavailable")
    expect([...worker.events].sort((a, b) => a.seq - b.seq).map(event => event.record_id)).toEqual([claim.id, question.id, completion.id, reopened.id, routed.id]) // recorded order: the Timeline itself is newest first
    expect(kinds(witness.timeline("research"))).toEqual(["answer"])
    expect((witness.timeline("research") as { events: { record_id: string }[] }).events[0]!.record_id).toBe(answer.id)
    expect(JSON.stringify(worker)).not.toContain("WITNESS-SECRET-CLAIM")

    // Non-vacuous exclusion: system-authored rows for the same Sessions exist in the ledger, unbound.
    const db = ledger()
    try {
      const system = db.query("SELECT session_id,kind FROM ledger WHERE json_extract(data,'$.agent')='system' ORDER BY seq").all() as { session_id: string; kind: string }[]
      expect(system.length).toBeGreaterThan(0)
      expect(system.every(row => row.kind === "result")).toBe(true)
      expect(system.some(row => row.session_id === "worker")).toBe(true) // Same Session as a witnessed row, yet not listed.
    } finally { db.close(true) }
  } finally { await f.close() }
})

test("the witness is forgotten when the plugin lifetime ends", async () => {
  const { f, witness } = await host()
  await f.invoke("record", { operation: "add", kind: "claim", statement: "before close" }, "s", "author")
  expect(kinds(witness.timeline("s"))).toEqual(["claim"])
  await f.close()
  expect(witness.state).toBe("disposed")
  expect(witness.timeline("s")).toEqual({ status: "unavailable", reason: "disposed" })
})
