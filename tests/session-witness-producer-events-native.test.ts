import { test, expect, spyOn } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtemp, rm, writeFile, readdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Schema } from "effect"
import { Tool } from "@opencode/plugin/effect"
import { coreWithPlacement } from "./helpers/placement.js"
import { registeredLoom } from "./helpers/registered-loom.js"
import type { SessionWitness } from "../src/session-witness.js"
import { releasedFact, type SessionTimeline } from "../src/engineering-history.js"

// G2 component obligations C1-C7 (docs/architecture/qualification/opencode-2.6.1.md, "G2: producer-to-event map and component obligations").
//
// Each test drives Loom's REGISTERED `execute.before` / `execute.after` hooks through the real core setup closure, with events built as the host's promise
// adapter delivers them: the typed ToolHooks fields plus `info` (a function `execute` and a non-plain Effect schema), and, for failures, the host's real
// `Tool.Error` class from `@opencode/plugin/effect` (the declared 2.4.2 dependency re-exports `@opencode/schema/tool`; the record states its fields match
// 2.6.1 `a16cfc23`). These tests show Loom's handling only. That a 2.6.1 host emits these events, and that its synthetic wake and subagent-join delivery
// emit none, rests on the source review in that record, not on anything here.

const config = "agents:\n  author:\n    roles: [implementation]\ninstructions: {enabled: false}\nledger: {capture: automatic}\nlearning: {incremental: false}\n"
const SECRET = /INPUT-SECRET|OUTPUT-SECRET|ERROR-SECRET|DEFECT-SECRET|META-SECRET/

async function hostAt(directory: string | undefined) {
  const f = await registeredLoom([], { core: coreWithPlacement().core, versionedHost: true, hostVersion: "2.6.1", ...(directory !== undefined && { directory }),
    beforeSetup: async dir => { await writeFile(join(dir, ".loom.yaml"), config) } })
  const witness = (f.cleanup as unknown as { sessionWitness: SessionWitness }).sessionWitness
  return { f, witness }
}
type Host = Awaited<ReturnType<typeof hostAt>>

async function ledgerFile(directory: string): Promise<string> {
  const stack = [join(directory, "state")]
  while (stack.length) {
    const dir = stack.pop()!
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) stack.push(join(dir, entry.name))
      else if (entry.name === "ledger.sqlite") return join(dir, entry.name)
    }
  }
  throw new Error("ledger not found")
}
/** Observation facts (start and finish), in commit order, for one Session or for every Session. */
async function observations(directory: string, session?: string): Promise<Array<Record<string, any> & { session: string }>> {
  const db = new Database(await ledgerFile(directory), { readonly: true })
  try {
    const sql = "SELECT session_id, data FROM ledger WHERE kind = 'observation' AND json_extract(data, '$.data.phase') IN ('started', 'finished')" +
      (session === undefined ? "" : " AND session_id = ?") + " ORDER BY seq"
    const rows = (session === undefined ? db.query(sql).all() : db.query(sql).all(session)) as Array<{ session_id: string; data: string }>
    return rows.map(row => ({ ...(JSON.parse(row.data).data as Record<string, any>), session: row.session_id }))
  } finally { db.close() }
}

const kinds = (timeline: SessionTimeline) => {
  if (timeline.status !== "available") throw new Error("timeline unavailable: " + timeline.reason)
  // The Timeline is newest first and calls recorded in one millisecond tie, so these tests read the order the rows were RECORDED in (ascending seq).
  return [...timeline.events].sort((a, b) => a.seq - b.seq).map(event => event.kind + (event.host_status ? ":" + event.host_status : ""))
}

/** What the promise adapter hands the hook beside the typed fields: `info` with a promise-wrapped `execute` and an Effect schema as `input`. */
const info = (tool: string) => ({ name: tool, input: Schema.Struct({ query: Schema.String }), description: "host tool", execute: async () => ({ content: "unused" }) })
type Call = { sessionID: string; agent: string; messageID: string; id: string; tool: string; codemode: boolean; input: unknown; info?: ReturnType<typeof info> }
const call = (sessionID: string, id: string, tool: string, over: Partial<Call> = {}): Call =>
  ({ sessionID, agent: "author", messageID: "m", id, tool, codemode: false, input: { query: "INPUT-SECRET" }, info: info(tool), ...over })
const completed = { status: "completed", result: { content: "OUTPUT-SECRET" } }

/** A real `Tool.Error`: a cyclic `Error` as the defect and nested metadata, as a host failure carries. */
function toolError(message = "ERROR-SECRET boom", defect?: unknown) {
  const cause = new Error("DEFECT-SECRET"); (cause as { cause?: unknown }).cause = cause
  return new Tool.Error({ message, error: defect ?? cause, metadata: { nested: { deeper: ["META-SECRET"] } } })
}
/** Mirrors `ToolFailure` (`packages/ai/src/schema/errors.ts:411`): a subclass of the tagged error. */
class ToolFailure extends Tool.Error {}
const failed = (error: unknown) => ({ status: "error", error })

const start = (f: Host["f"], event: Call) => f.hooks.get("execute.before")(event)
const finish = (f: Host["f"], event: Call, outcome: Record<string, unknown>) => f.hooks.get("execute.after")({ ...event, ...outcome })
const pair = async (f: Host["f"], event: Call, outcome: Record<string, unknown> = completed) => { await start(f, event); await finish(f, event, outcome) }

/** The invariants every component test ends on: the witness stays active, the released projection is the three fields only, and only the named Sessions gained rows. */
async function expectBoundary(h: Host, directory: string, expectedSessions: string[], forbidden: RegExp = /subagent|wait|execute|opencode|session|shell|codemode/) {
  expect(h.witness.state).toBe("active")
  for (const session of expectedSessions) {
    const timeline = h.witness.timeline(session)
    if (timeline.status !== "available") throw new Error("timeline unavailable: " + timeline.reason)
    const released = JSON.stringify(timeline.events.map(releasedFact))
    for (const fact of JSON.parse(released)) expect(Object.keys(fact).sort()).toEqual(["agent", "kind", "recorded_at"])
    expect(released).not.toMatch(forbidden)
    expect(released).not.toMatch(SECRET)
  }
  const written = new Set((await observations(directory)).map(row => row.session))
  for (const session of written) expect(expectedSessions).toContain(session)
}

async function withHost(run: (h: Host, directory: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), "loom-g2-"))
  const h = await hostAt(directory)
  const warn = spyOn(console, "warn").mockImplementation(() => {})
  try { await run(h, directory); expect(warn).not.toHaveBeenCalled() }
  finally { warn.mockRestore(); await h.f.close(); await rm(directory, { recursive: true, force: true }) }
}

test("C1: events carry the adapter's info and failures carry the real Tool.Error; the finish reduces to the message and nothing else", async () => {
  await withHost(async (h, directory) => {
    const { f } = h
    // The doubles are the host's own shapes, not plain objects.
    const sample = call("s", "x", "shell")
    expect(typeof sample.info!.execute).toBe("function")
    expect(Object.getPrototypeOf(sample.info!.input)).not.toBe(Object.prototype)
    const real = toolError(), subclass = new ToolFailure({ message: "ERROR-SECRET boom" })
    expect(real).toBeInstanceOf(Tool.Error); expect(real).toBeInstanceOf(Error)
    expect((real as { _tag: string })._tag).toBe("Tool.Error")
    expect(Object.getPrototypeOf(real)).not.toBe(Object.prototype)
    expect(subclass).toBeInstanceOf(Tool.Error); expect(Object.getPrototypeOf(subclass)).not.toBe(Tool.Error.prototype)

    await pair(f, call("s", "ok", "shell"))
    await pair(f, call("s", "real", "shell"), failed(real))                         // real Tool.Error: cyclic defect, nested metadata
    await pair(f, call("s", "plain", "shell"), failed({ message: "ERROR-SECRET boom" })) // the earlier message-only double
    await pair(f, call("s", "sub", "shell"), failed(subclass))                       // a ToolFailure-like subclass
    await pair(f, call("s", "noinfo", "shell", { info: undefined }), failed(real))   // same input without `info`

    expect(kinds(h.witness.timeline("s"))).toEqual(["tool-started", "tool-finished:completed", ...Array(4).fill(["tool-started", "tool-finished:error"]).flat()])
    const rows = await observations(directory, "s")
    const finish = (id: string) => rows.find(row => row.phase === "finished" && row.call_id === id)!
    const started = (id: string) => rows.find(row => row.phase === "started" && row.call_id === id)!
    for (const id of ["ok", "real", "plain", "sub", "noinfo"]) expect(finish(id).attribution).toBe("captured-at-start")
    // The reduction: the real error, the subclass and the message-only double with the same message hash identically, and so does the real error without `info`.
    // A completed call does not hash like an error; this test does not contrast two different error messages.
    expect(finish("real").result_digest).toBe(finish("plain").result_digest)
    expect(finish("sub").result_digest).toBe(finish("plain").result_digest)
    expect(finish("noinfo").result_digest).toBe(finish("real").result_digest)
    expect(finish("ok").result_digest).not.toBe(finish("real").result_digest)
    // `info` takes no part in the input fact.
    expect(started("real").input_digest).toBe(started("noinfo").input_digest)
    expect(finish("real").input_digest).toBe(finish("noinfo").input_digest)
    await expectBoundary(h, directory, ["s"])
  })
})

test("C2: a wait call stays open while another owned Session's calls run; each Session records only its own pairs, all paired", async () => {
  await withHost(async (h, directory) => {
    const { f } = h
    const wait = call("s1", "w1", "wait")
    await start(f, wait)
    await pair(f, call("s2", "a1", "shell"))
    await finish(f, wait, completed)
    const second = call("s1", "w2", "wait")
    await start(f, second)
    await pair(f, call("s2", "a2", "shell"), failed(toolError()))
    await finish(f, second, failed(toolError()))

    expect(kinds(h.witness.timeline("s1"))).toEqual(["tool-started", "tool-finished:completed", "tool-started", "tool-finished:error"])
    expect(kinds(h.witness.timeline("s2"))).toEqual(["tool-started", "tool-finished:completed", "tool-started", "tool-finished:error"])
    const rows = await observations(directory)
    expect(rows.filter(row => row.session === "s1").map(row => row.call_id)).toEqual(["w1", "w1", "w2", "w2"])
    expect(rows.filter(row => row.session === "s2").map(row => row.call_id)).toEqual(["a1", "a1", "a2", "a2"])
    for (const row of rows.filter(row => row.phase === "finished")) expect(row.attribution).toBe("captured-at-start")
    await expectBoundary(h, directory, ["s1", "s2"])
  })
})

test("C3: a subagent depth-limit failure is an error finish in the child; a grandchild's pairs are recorded under the grandchild only", async () => {
  await withHost(async (h, directory) => {
    const { f } = h
    const owned = (id: string, parentID?: string) => f.sessions.set(id, { id, ...(parentID && { parentID }), projectID: "tool-help", location: { directory: f.directory } })
    owned("root"); owned("child", "root"); owned("grand", "child")
    await pair(f, call("child", "d1", "subagent"), failed(new ToolFailure({ message: "ERROR-SECRET Subagent depth limit reached (2)" })))
    await pair(f, call("grand", "g1", "shell"))
    await pair(f, call("grand", "g2", "subagent"), failed(new ToolFailure({ message: "ERROR-SECRET Subagent depth limit reached (2)" })))

    expect(kinds(h.witness.timeline("child"))).toEqual(["tool-started", "tool-finished:error"])
    expect(kinds(h.witness.timeline("grand"))).toEqual(["tool-started", "tool-finished:completed", "tool-started", "tool-finished:error"])
    expect(kinds(h.witness.timeline("root"))).toEqual([])
    const rows = await observations(directory)
    expect(rows.filter(row => row.session === "child").map(row => row.call_id)).toEqual(["d1", "d1"])
    expect(rows.filter(row => row.session === "grand").map(row => row.call_id)).toEqual(["g1", "g1", "g2", "g2"])
    for (const row of rows.filter(row => row.phase === "finished")) expect(row.attribution).toBe("captured-at-start")
    await expectBoundary(h, directory, ["root", "child", "grand"])
  })
})

test("C4: cross-Session calls nested in an execute pair record in the caller; the target records only its own pairs and an unowned Session writes nothing", async () => {
  await withHost(async (h, directory) => {
    const { f } = h
    f.sessions.set("target", { id: "target", projectID: "tool-help", location: { directory: f.directory } })
    f.sessions.set("stranger", { id: "stranger", projectID: "elsewhere", location: { directory: f.directory } })
    const outer = call("s", "o1", "execute")
    await start(f, outer)
    await pair(f, call("s", "n1", "opencode.session.prompt", { codemode: true }))
    await pair(f, call("s", "n2", "opencode.session.create", { codemode: true }), failed(toolError()))
    await finish(f, outer, completed)
    await pair(f, call("target", "t1", "shell"))
    await pair(f, call("stranger", "x1", "shell"))

    expect(kinds(h.witness.timeline("s"))).toEqual(["tool-started", "tool-started", "tool-finished:completed", "tool-started", "tool-finished:error", "tool-finished:completed"])
    expect(kinds(h.witness.timeline("target"))).toEqual(["tool-started", "tool-finished:completed"])
    expect(kinds(h.witness.timeline("stranger"))).toEqual([])
    expect((await observations(directory, "s")).map(row => `${row.phase}:${row.call_id}`)).toEqual(["started:o1", "started:n1", "finished:n1", "started:n2", "finished:n2", "finished:o1"])
    expect(await observations(directory, "stranger")).toEqual([])
    await expectBoundary(h, directory, ["s", "target"])
  })
})

test("C5: nested Code Mode calls with distinct IDs and a shared messageID, a settlement-like failure and a failing outer finish all pair in host order", async () => {
  await withHost(async (h, directory) => {
    const { f } = h
    const outer = call("s", "o1", "execute", { messageID: "msg-1" })
    await start(f, outer)
    await pair(f, call("s", "n1", "shell", { codemode: true, messageID: "msg-1" }))
    // A permission settlement travels in `error` (`core/src/tool/runtime.ts:99-111`): modelled as a structured defect, never as the message.
    const settlement = Object.assign(new Error("DEFECT-SECRET refused"), { _tag: "Permission.RejectedError", settlement: { outcome: "rejected", note: "META-SECRET" } })
    await pair(f, call("s", "n2", "shell", { codemode: true, messageID: "msg-1" }), failed(toolError("ERROR-SECRET refused", settlement)))
    await finish(f, outer, failed(toolError()))

    expect(kinds(h.witness.timeline("s"))).toEqual(["tool-started", "tool-started", "tool-finished:completed", "tool-started", "tool-finished:error", "tool-finished:error"])
    const rows = await observations(directory, "s")
    expect(rows.map(row => `${row.phase}:${row.call_id}`)).toEqual(["started:o1", "started:n1", "finished:n1", "started:n2", "finished:n2", "finished:o1"])
    for (const row of rows.filter(row => row.phase === "finished")) expect(row.attribution).toBe("captured-at-start")
    await expectBoundary(h, directory, ["s"])
  })
})

test("C6: a nested start with no finish leaves one open start and does not disturb later pairs under the same messageID", async () => {
  await withHost(async (h, directory) => {
    const { f } = h
    await start(f, call("s", "n1", "shell", { codemode: true, messageID: "msg-1" })) // refused after the before hook: no finish ever arrives
    await pair(f, call("s", "n2", "shell", { codemode: true, messageID: "msg-1" }))
    await pair(f, call("s", "n3", "shell", { codemode: true, messageID: "msg-1" }), failed(toolError()))

    expect(kinds(h.witness.timeline("s"))).toEqual(["tool-started", "tool-started", "tool-finished:completed", "tool-started", "tool-finished:error"])
    const rows = await observations(directory, "s")
    expect(rows.filter(row => row.phase === "started").length - rows.filter(row => row.phase === "finished").length).toBe(1)
    expect(rows.filter(row => row.phase === "finished").map(row => [row.call_id, row.attribution])).toEqual([["n2", "captured-at-start"], ["n3", "captured-at-start"]])
    await expectBoundary(h, directory, ["s"])
  })
})

test("C7: a finish whose start another instance recorded, a repeated finish and a finish with no start are recorded as unpaired, not as errors", async () => {
  const directory = await mkdtemp(join(tmpdir(), "loom-g2-restart-"))
  const warn = spyOn(console, "warn").mockImplementation(() => {})
  try {
    // (i) The first instance records the outer start, the host restarts, and a second instance on the same ledger receives only the finish.
    const outer = call("s", "o1", "execute")
    const first = await hostAt(directory)
    await start(first.f, outer)
    expect(kinds(first.witness.timeline("s"))).toEqual(["tool-started"])
    await first.f.close()

    const second = await hostAt(directory)
    try {
      await finish(second.f, outer, completed)
      expect(kinds(second.witness.timeline("s"))).toEqual(["tool-finished:completed"])
      const rows = await observations(directory, "s")
      const finished = rows.filter(row => row.phase === "finished")
      expect(finished.length).toBe(1)
      expect(finished[0].attribution).toMatch(/^observer-restarted/)
      expect(rows.filter(row => row.phase === "started").length).toBe(1)
      await expectBoundary(second, directory, ["s"])

      // (ii) A repeated finish with the same IDs; (iii) a finish with no start.
      const fresh = call("s", "p1", "shell")
      await pair(second.f, fresh)
      await finish(second.f, fresh, completed)
      await finish(second.f, call("s", "orphan", "shell"), completed)
      const all = (await observations(directory, "s")).filter(row => row.phase === "finished")
      expect(all.find(row => row.call_id === "p1" && row.attribution !== "captured-at-start")!.attribution).toMatch(/^already-finished-host-call/)
      expect(all.find(row => row.call_id === "orphan")!.attribution).toMatch(/^missing-start/)
      expect(kinds(second.witness.timeline("s"))).toEqual(["tool-finished:completed", "tool-started", "tool-finished:completed", "tool-finished:completed", "tool-finished:completed"])
      await expectBoundary(second, directory, ["s"])
      // Loom's own diagnostic for an unpaired finish is the only signal: one line per unpaired finish, naming the pairing reason, never the tool or its data.
      const lines = warn.mock.calls.map(args => args.map(String).join(" "))
      expect(lines.length).toBe(3)
      expect(lines.map(line => line.match(/unpaired \(([a-z-]+)/)?.[1])).toEqual(["observer-restarted", "already-finished-host-call", "missing-start"])
      for (const line of lines) expect(line).not.toMatch(SECRET)
    } finally { await second.f.close() }
  } finally { warn.mockRestore(); await rm(directory, { recursive: true, force: true }) }
})
