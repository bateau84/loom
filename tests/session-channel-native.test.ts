import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SessionChannels } from "../src/session-channel.js"
import { registeredLoom } from "./helpers/registered-loom.js"

type Window = Awaited<ReturnType<typeof registeredLoom>>
const channel = "api-prs"
const connect = { operation: "join", channel }
const send = { operation: "send", channel, message: "Send the API merge SHA when ready" }
const read = { operation: "read", channel }
const close = { operation: "close", channel }

async function windows(run: (a: Window, b: Window, path: string) => Promise<void>) {
  const a = await registeredLoom()
  const stateHome = join(a.directory, "state")
  try {
    const b = await registeredLoom([], { stateHome })
    try { await run(a, b, join(stateHome, "loom", "channels-v1", "channels.sqlite")) }
    finally { await b.close() }
  } finally { await a.close() }
}

async function paired(a: Window, b: Window) {
  await a.invoke("channel", connect, "consumer")
  expect((await b.invoke("channel", connect, "producer")).result).toMatchObject({ state: "paired", peer_session_id: "consumer" })
}

async function until(check: () => boolean) {
  for (let i = 0; i < 300 && !check(); i++) await Bun.sleep(10)
  expect(check()).toBe(true)
}

test("unrelated workdirs exchange attributed updates through their own hosts without project access", () =>
  windows(async (a, b, path) => {
    expect(existsSync(path)).toBe(false)
    a.sessions.set("producer", new Error("Foreign host"))
    b.sessions.set("consumer", new Error("Foreign host"))
    await expect(a.invoke("record", { operation: "ask", question: "PR?", session_id: "producer", blocking: true },
      "consumer")).rejects.toThrow("loom_channel")
    a.sessionReads.length = 0
    await paired(a, b)
    const receipt = (await a.invoke("channel", send, "consumer", "general")).result
    expect(receipt).toMatchObject({ state: "stored", seq: 1, peer_session_id: "producer" })
    expect(a.permissionRequests).toEqual([{
      action: "loom.question.deliver", resources: ["session:producer"], sessionID: "consumer", agent: "general",
      source: { type: "tool", messageID: "message", id: "tool-call" }, metadata: { destination_session_id: "producer" },
    }])
    await until(() => b.nativeInputs.length === 1)
    expect(b.nativeInputs[0]).toMatchObject({ sessionID: "producer", resume: true,
      metadata: { format: "loom-channel-notice/v1", channel, after: "0" } })
    expect(JSON.stringify(b.nativeInputs)).not.toContain(send.message)
    expect((await b.invoke("channel", read, "producer")).result.items[0]).toMatchObject({
      session_id: "consumer", agent: "general", message: send.message })
    await b.invoke("channel", { ...send, message: "Merged at abc123" }, "producer")
    await until(() => a.nativeInputs.length === 1)
    expect(a.nativeInputs[0]).toMatchObject({ sessionID: "consumer", metadata: { after: "1" } })
    expect((await a.invoke("channel", { ...read, after: 1 }, "consumer")).result.items).toHaveLength(1)
    expect(a.sessionReads).not.toContain("producer")
    expect(b.sessionReads).not.toContain("consumer")
    for (const [f, session] of [[a, "consumer"], [b, "producer"]] as const) {
      expect(f.sessionPrompts).toEqual([])
      expect((await f.invoke("record", { operation: "query", view: "inbox" }, session)).result.items).toEqual([])
      expect((await f.invoke("action", { operation: "list" }, session)).result.items).toEqual([])
    }
  }))

test("only two distinct top-level Sessions can pair and a reused name cannot expose their messages", () =>
  windows(async (a, b) => {
    a.sessions.set("child", { id: "child", parentID: "consumer", projectID: "tool-help", location: { directory: a.directory } })
    await expect(a.invoke("channel", connect, "child")).rejects.toThrow("top-level")
    for (let i = 0; i < 2; i++) expect((await a.invoke("channel", connect, "consumer")).result.state).toBe("waiting")
    await expect(a.invoke("channel", send, "consumer")).rejects.toThrow("Waiting")
    await expect(b.invoke("channel", connect, "consumer")).rejects.toThrow("unavailable")
    await paired(a, b)
    for (const op of [connect, read, send, close]) await expect(b.invoke("channel", op, "other")).rejects.toThrow()
    await a.invoke("channel", send, "consumer")
    await b.invoke("channel", close, "producer")
    await b.invoke("channel", connect, "other")
    await expect(a.invoke("channel", send, "consumer")).rejects.toThrow()
    expect((await b.invoke("channel", read, "other")).result.items).toEqual([])
  }))

test("denial, interrupted approval and replacement during approval never store or redirect a message", () =>
  windows(async (a, b) => {
    await paired(a, b)
    a.permission.error = new Error("denied")
    await expect(a.invoke("channel", send, "consumer")).rejects.toThrow("denied")
    a.permission.error = undefined
    const controller = new AbortController()
    a.permission.beforeReturn = async () => { controller.abort(new Error("interrupted")) }
    await expect(a.tools.get("channel").execute(send, { sessionID: "consumer", agent: "general",
      messageID: "m", id: "t", signal: controller.signal })).rejects.toThrow("interrupted")
    expect((await b.invoke("channel", read, "producer")).result.items).toEqual([])
    a.permission.beforeReturn = async () => {
      await b.invoke("channel", close, "producer")
      await b.invoke("channel", connect, "other")
      await a.invoke("channel", connect, "consumer")
    }
    await expect(a.invoke("channel", send, "consumer")).rejects.toThrow("changed")
    expect((await b.invoke("channel", read, "other")).result.items).toEqual([])
    expect(b.nativeInputs).toEqual([])
  }))

test("sender configuration is rechecked after approval", () => windows(async (a, b) => {
  await paired(a, b)
  a.permission.beforeReturn = () => writeFile(join(a.directory, ".loom.yaml"), "not-a-loom-key: true\n")
  await expect(a.invoke("channel", send, "consumer")).rejects.toThrow("withheld")
  expect((await b.invoke("channel", read, "producer")).result.items).toEqual([])
}))

test("a moved peer is never woken by a stale update and a failed wake leaves a readable message", () =>
  windows(async (a, b, path) => {
    await paired(a, b)
    b.sessions.set("producer", new Error("Session moved"))
    await a.invoke("channel", send, "consumer")
    const db = new Database(path, { readonly: true })
    try { await until(() => (db.query("SELECT claimed FROM messages WHERE seq=1").get() as any)?.claimed === 1) }
    finally { db.close(true) }
    b.sessions.delete("producer")
    b.nativeSynthetic.error = new Error("Unconfirmed")
    await a.invoke("channel", { ...send, message: "New revision" }, "consumer")
    await until(() => b.nativeInputs.length === 1)
    expect(b.nativeInputs[0]).toMatchObject({ metadata: { after: "1" } })
    b.nativeSynthetic.error = undefined
    await b.invoke("channel", connect, "producer")
    expect((await b.invoke("channel", read, "producer")).result.items).toHaveLength(2)
    expect(b.nativeInputs).toHaveLength(1)
  }))

test("rejoining a restarted host recovers bounded pages without replay and expiration clears the pair", () =>
  windows(async (a, b, path) => {
    const directory = join(b.directory, "restart")
    await mkdir(directory)
    const options = { directory, stateHome: join(a.directory, "state") }
    const first = await registeredLoom([], options)
    try { await paired(a, first) } finally { await first.close() }
    for (let i = 1; i <= 101; i++) await a.invoke("channel", { ...send, message: String(i) }, "consumer")
    const second = await registeredLoom([], options)
    try {
      const joined = (await second.invoke("channel", connect, "producer")).result
      expect(joined.latest).toBe(101)
      const page = (await second.invoke("channel", read, "producer")).result
      expect(page).toMatchObject({ next_after: 11, earlier_messages_expired: true })
      expect(page.items[0].message).toBe("2")
      const tail = (await second.invoke("channel", { ...read, after: 100 }, "producer")).result
      expect(tail.items[0].message).toBe("101")
      expect(second.nativeInputs).toEqual([])
      const db = new Database(path)
      try { db.exec("UPDATE pairs SET touched=0") } finally { db.close(true) }
      await expect(a.invoke("channel", send, "consumer")).rejects.toThrow()
      expect((await second.invoke("channel", connect, "fresh")).result).toMatchObject({ state: "waiting", latest: 0 })
    } finally { await second.close() }
  }), 45000)

for (const stall of ["check", "notice"]) test("a stalled " + stall + " cannot swallow the next message", async () => {
  const root = await mkdtemp(join(tmpdir(), "loom-stalled-channel-"))
  const signal = new AbortController().signal
  let checks = 0
  const calls: number[] = []
  const stuck = Promise.withResolvers<boolean>()
  const broker = new SessionChannels(root, "scope", {
    canNotify: async () => ++checks === 1 && stall === "check" ? stuck.promise : true,
    notify: async (_session, _name, after) => {
      calls.push(after)
      if (stall === "notice" && after === 0) return stuck.promise
    },
    warn: () => {},
  }, 200)
  const invoke = (session_id: string, input: Record<string, unknown>) =>
    broker.execute({ session_id, agent: "general" }, input, async () => {}, signal)
  try {
    await invoke("one", connect)
    await invoke("two", connect)
    await invoke("one", send)
    await invoke("two", connect)
    await until(() => checks === 1)
    await invoke("one", send)
    await invoke("two", connect)
    await until(() => calls.includes(1))
    stuck.resolve(true)
    await Bun.sleep(10)
    expect(calls).toEqual(stall === "check" ? [1] : [0, 1])
    expect(checks).toBe(2)
  } finally {
    stuck.resolve(true)
    await broker.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
