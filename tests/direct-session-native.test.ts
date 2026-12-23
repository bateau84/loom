import { expect, spyOn, test } from "bun:test"
import { Database } from "bun:sqlite"
import { join } from "node:path"
import { SessionAddresses } from "../src/session-addresses.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { registeredLoom } from "./helpers/registered-loom.js"

type Window = Awaited<ReturnType<typeof registeredLoom>>
const send = { operation: "send", session_id: "producer", message: "Which PR should I test?" }
const ask = { operation: "ask", session_id: "producer", question: "Which revision?", blocking: true }
const inbox = { operation: "query", view: "inbox" }
const thread = (question_id: string) => ({ operation: "query", view: "thread", question_id })

// The two native hosts cannot resolve one another's Sessions. An ordinary
// model turn in each directory is the only setup before the first send.
async function windows(run: (a: Window, b: Window) => Promise<void>) {
  const a = await registeredLoom()
  try {
    const b = await registeredLoom([], { stateHome: join(a.directory, "state") })
    try {
      a.sessions.set("producer", new Error("Other host"))
      b.sessions.set("consumer", new Error("Other host"))
      await a.context("consumer", "general")
      await b.context("producer", "general")
      await run(a, b)
    } finally { await b.close() }
  } finally { await a.close() }
}

async function notice(host: Window, sessionID: string, format: string) {
  for (let i = 0; i < 300 && !host.nativeInputs.length; i++) await Bun.sleep(10)
  expect(host.nativeInputs).toHaveLength(1)
  expect(host.nativeInputs[0]).toMatchObject({ sessionID, resume: true, metadata: { format } })
}

test("after suspension both idle hosts renew even if one pruned the other's expired address", () => {
  const db = new Database(":memory:")
  const host = (scope: string) => new SessionAddresses(sqliteConnection(db), scope, async () => true, () => {})
  const a = host("a"), b = host("b"), clock = spyOn(Date, "now")
  try {
    a.observe("consumer")
    b.observe("producer")
    clock.mockReturnValue(Date.now() + 180_000)
    a.scan()
    b.scan()
    expect(a.resolve("producer").scope).toBe("b")
    expect(b.resolve("consumer").scope).toBe("a")
  } finally {
    clock.mockRestore()
    a.dispose()
    b.dispose()
    db.close(true)
  }
})

test("direct messages wake only the addressed Session and replies use the same conversation without joins", () =>
  windows(async (a, b) => {
    const sent = (await a.invoke("channel", send, "consumer", "general")).result
    expect(sent).toMatchObject({ state: "stored", seq: 1, peer_session_id: "producer" })
    await notice(b, "producer", "loom-channel-notice/v1")
    expect(JSON.stringify(b.nativeInputs)).not.toContain(send.message)
    const read = { operation: "read", session_id: "consumer" }
    const page = (await b.invoke("channel", read, "producer")).result
    expect(page.peer_session_id).toBe("consumer")
    expect(page.items).toHaveLength(1)
    expect(page.items[0]).toMatchObject({ session_id: "consumer", agent: "general", message: send.message })
    await b.context("other", "general")
    expect((await b.invoke("channel", read, "other")).result.items).toEqual([])
    const message = "PR #123 is ready"
    await b.invoke("channel", { operation: "send", session_id: "consumer", message }, "producer")
    await notice(a, "consumer", "loom-channel-notice/v1")
    const reply = (await a.invoke("channel", { operation: "read", session_id: "producer", after: sent.seq }, "consumer")).result
    expect(reply.items).toHaveLength(1)
    expect(reply.items[0]).toMatchObject({ session_id: "producer", message })
    expect(b.permissionRequests[0].resources).toEqual(["session:consumer"])
    await expect(a.invoke("channel", { ...send, channel: "both" }, "consumer")).rejects.toThrow()
    await expect(a.invoke("channel", { ...send, session_id: "consumer" }, "consumer")).rejects.toThrow()
    expect(a.permissionRequests).toHaveLength(1)
    expect(a.permissionRequests[0]).toMatchObject({ action: "loom.question.deliver", resources: ["session:producer"],
      agent: "general", sessionID: "consumer" })
  }))

test("an addressed choice stays with its Action, survives chat expiry and resumes only on the first answer", () =>
  windows(async (a, b) => {
    const action = (await a.invoke("action", { operation: "create", title: "Dependent PR", goal: "Run tests" }, "consumer")).result
    const q = (await a.invoke("record", { ...ask, action_id: action.id, answer_type: "multi-choice",
      choices: [{ id: "a", answer: "main" }, { id: "b", answer: "abc1234" }] }, "consumer")).result
    expect(q).toMatchObject({ action_id: action.id, session_id: "consumer", data: { expected_session: "producer" } })
    expect(a.permissionRequests[0]).toMatchObject({ action: "loom.question.deliver", resources: ["session:producer"],
      sessionID: "consumer" })
    await notice(b, "producer", "loom-question-notice/v1")
    expect(JSON.stringify(b.nativeInputs)).not.toContain(ask.question)
    await a.invoke("channel", send, "consumer")
    const db = new Database(join(a.directory, "state", "loom", "channels-v1", "channels.sqlite"))
    try { expect(db.run("UPDATE pairs SET touched=0").changes).toBe(1) } finally { db.close(true) }
    const pending = (await b.invoke("record", inbox, "producer")).result
    expect(pending.items[0]).toMatchObject({ question_id: q.id, state: "open", asking_session_id: "consumer" })
    expect((await b.invoke("record", thread(q.id), "producer")).result.question.data.choices).toEqual(q.data.choices)
    expect((await b.invoke("action", { operation: "list" }, "producer")).result.items).toEqual([])
    await expect(b.invoke("record", { operation: "query", view: "questions", action_id: action.id }, "producer")).rejects.toThrow()
    const answer = { operation: "answer", question_id: q.id, choice_id: "b" }
    await b.context("other", "general")
    expect((await b.invoke("record", inbox, "other")).result.items).toEqual([])
    await expect(b.invoke("record", thread(q.id), "other")).rejects.toThrow()
    await expect(b.invoke("record", answer, "other")).rejects.toThrow()
    await expect(b.invoke("record", { ...answer, choice_id: "unknown" }, "producer")).rejects.toThrow()
    expect(a.nativeInputs).toHaveLength(0)
    const first = (await b.invoke("record", answer, "producer", "general")).result
    expect(first).toMatchObject({ action_id: action.id, session_id: "producer", agent: "general",
      data: { choice_id: "b", answer: "abc1234" } })
    await notice(a, "consumer", "loom-answer-notice/v1")
    expect(a.nativeInputs[0]).toMatchObject({ metadata: { question_id: q.id, answer_id: first.id } })
    const second = (await b.invoke("record", { ...answer, choice_id: "a" }, "producer")).result
    expect(second.resume).toBeUndefined()
    for (const [host, session] of [[a, "consumer"], [b, "producer"]] as const) {
      const page = (await host.invoke("record", thread(q.id), session)).result
      expect(page.answers.map((r: { id: string }) => r.id)).toEqual([first.id, second.id])
    }
    expect((await b.invoke("record", inbox, "producer")).result.items).toEqual([])
    expect(a.nativeInputs).toHaveLength(1)
    expect(b.permissionRequests).toHaveLength(0)
  }))

test("mixed inbox pagination and filters include nonblocking external questions after a failed notice", () =>
  windows(async (a, b) => {
    const local = (await b.invoke("record", { ...ask, question: "Local?" }, "local")).result
    b.nativeSynthetic.error = new Error("Native notice unconfirmed")
    const external = (await a.invoke("record", { ...ask, blocking: false }, "consumer")).result
    b.nativeSynthetic.error = undefined
    const later = (await a.invoke("record", { ...ask, blocking: false }, "consumer")).result
    let after = 0
    for (const id of [local.id, external.id, later.id]) {
      const page = (await b.invoke("record", { ...inbox, limit: 1, after }, "producer")).result
      expect(page.items.map((q: { question_id: string }) => q.question_id)).toEqual([id])
      after = page.next_after
    }
    expect(after).toBeNull()
    await b.invoke("record", { operation: "answer", question_id: external.id, answer: "Merged" }, "producer")
    const answered = (await b.invoke("record", { ...inbox, question_state: "answered" }, "producer")).result
    expect(answered.items).toHaveLength(1)
    expect(answered.items[0]).toMatchObject({ question_id: external.id, state: "answered" })
    expect((await b.invoke("record", inbox, "producer")).result.items).toHaveLength(2)
    expect(a.nativeInputs).toHaveLength(0)
  }))

test("archiving a recipient hides external previews and threads while preserving its local inbox", () =>
  windows(async (a, b) => {
    const local = (await b.invoke("record", ask, "local")).result
    const external = (await a.invoke("record", ask, "consumer")).result
    b.sessions.set("producer", { id: "producer", projectID: "tool-help", location: { directory: b.directory },
      time: { archived: Date.now() } })
    const page = (await b.invoke("record", inbox, "producer")).result
    expect(page.items.map((q: { question_id: string }) => q.question_id)).toEqual([local.id])
    await expect(b.invoke("record", thread(external.id), "producer")).rejects.toThrow()
    b.sessions.delete("producer")
    expect((await b.invoke("record", inbox, "producer")).result.items).toHaveLength(2)
  }))

test("a second live host claiming the same destination during permission cannot receive or redirect delivery", () =>
  windows(async (a, b) => {
    const other = await registeredLoom([], { stateHome: join(a.directory, "state") })
    try {
      a.permission.beforeReturn = async () => { await other.context("producer", "general") }
      await expect(a.invoke("record", ask, "consumer")).rejects.toThrow()
      await expect(a.invoke("channel", send, "consumer")).rejects.toThrow()
      expect(a.permissionRequests).toHaveLength(1)
      expect(a.permissionRequests[0].resources).toEqual(["session:producer"])
      for (const host of [b, other]) {
        expect(host.nativeInputs).toEqual([])
        expect((await host.invoke("record", inbox, "producer")).result.items).toEqual([])
      }
      expect((await a.invoke("record", { operation: "query", session_only: true }, "consumer")).result.items).toEqual([])
    } finally { await other.close() }
  }))

for (const [tool, input] of [["record", ask], ["channel", send]] as const)
  test(`direct ${tool} rejects an unknown peer, denial, cancellation or movement during permission`, () =>
    windows(async (a, b) => {
      a.sessions.set("missing", new Error("No such Session"))
      await expect(a.invoke(tool, { ...input, session_id: "missing" }, "consumer")).rejects.toThrow()
      const denial = new Error("Permission denied")
      a.permission.error = denial
      await expect(a.invoke(tool, input, "consumer")).rejects.toBe(denial)
      a.permission.error = undefined
      const controller = new AbortController()
      a.permission.beforeReturn = async () => controller.abort(new Error("Interrupted"))
      await expect(a.tools.get(tool).execute(input, { sessionID: "consumer", agent: "general",
        messageID: "m", id: "call", signal: controller.signal })).rejects.toThrow("Interrupted")
      a.permission.beforeReturn = async () => { b.sessions.set("producer", new Error("Moved")) }
      await expect(a.invoke(tool, input, "consumer")).rejects.toThrow()
      b.sessions.delete("producer")
      expect(b.nativeInputs).toEqual([])
      expect((await b.invoke("record", inbox, "producer")).result.items).toEqual([])
      expect((await a.invoke("record", { operation: "query", session_only: true }, "consumer")).result.items).toEqual([])
      if (tool === "channel") {
        a.permission.beforeReturn = undefined
        expect((await a.invoke(tool, input, "consumer")).result.seq).toBe(1)
      }
    }))

test("an owner restart preserves the reply path without replaying the question", () =>
  windows(async (a, b) => {
    const options = { directory: a.directory, stateHome: join(a.directory, "state") }
    // The additional owner uses a distinct native Session and the same project
    // so the fixture can stop it without deleting the project directory.
    const owner = await registeredLoom([], options)
    let id: string
    try {
      owner.sessions.set("producer", new Error("Other host"))
      await owner.context("restarting", "general")
      id = (await owner.invoke("record", ask, "restarting")).result.id
    } finally { await owner.close() }
    expect((await b.invoke("record", inbox, "producer")).result.items[0].question_id).toBe(id)
    const answer = { operation: "answer", question_id: id, answer: "Merged." }
    await expect(b.invoke("record", answer, "producer")).rejects.toThrow("active Loom destination")
    const resumed = await registeredLoom([], options)
    try {
      await resumed.context("restarting", "general")
      expect((await b.invoke("record", thread(id), "producer")).result.answers).toEqual([])
      const stored = (await b.invoke("record", answer, "producer")).result
      expect((await resumed.invoke("record", thread(id), "restarting")).result.answers[0].id).toBe(stored.id)
      await notice(resumed, "restarting", "loom-answer-notice/v1")
      expect(b.nativeInputs).toHaveLength(1)
    } finally { await resumed.close() }
  }))

test("a context lookup that finishes after plugin disposal cannot register a duplicate address", () =>
  windows(async (a, b) => {
    const previous = await registeredLoom([], { directory: b.directory, stateHome: join(a.directory, "state") })
    const lookup = Promise.withResolvers<unknown>()
    previous.sessions.set("producer", lookup.promise)
    const pending = previous.context("producer", "general")
    await previous.close()
    lookup.resolve({ id: "producer", projectID: "tool-help", location: { directory: b.directory } })
    await pending

    const sent = (await a.invoke("channel", send, "consumer")).result
    expect(sent.state).toBe("stored")
    await notice(b, "producer", "loom-channel-notice/v1")
    expect(previous.nativeInputs).toEqual([])
  }))

test("a peer thread read repairs a missed inbox update without repeating the answer or wake", () =>
  windows(async (a, b) => {
    const question = (await a.invoke("record", ask, "consumer")).result
    const projection = spyOn(SessionAddresses.prototype, "answered").mockImplementationOnce(() => {
      throw new Error("Simulated temporary inbox write failure")
    })
    const input = { operation: "answer", question_id: question.id, answer: "Ready" }
    const saved = await b.invoke("record", input, "producer").finally(() => projection.mockRestore())
    expect((await b.invoke("record", inbox, "producer")).result.items).toHaveLength(1)
    const page = (await b.invoke("record", thread(question.id), "producer")).result
    expect(page.answers.map((answer: { id: string }) => answer.id)).toEqual([saved.result.id])
    expect((await b.invoke("record", inbox, "producer")).result.items).toEqual([])
    const answered = (await b.invoke("record", { ...inbox, question_state: "answered" }, "producer")).result
    expect(answered.items[0].answer.record_id).toBe(saved.result.id)
    expect(a.nativeInputs).toHaveLength(1)
  }))
