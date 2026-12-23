import type { Plugin } from "@opencode/plugin"
import { spawn } from "node:child_process"
import { AsyncLocalStorage } from "node:async_hooks"
import { randomUUID } from "node:crypto"
import { accessSync, constants, realpathSync, watch } from "node:fs"
import { userInfo } from "node:os"
import { configPaths, loadConfig, type ResourcePolicy } from "./config.js"
import { decodeConfigYaml } from "./config-parser.js"
import { fileURLToPath } from "node:url"

const helper = fileURLToPath(new URL("./resource_manager.py", import.meta.url))
type Options = { root: string; prefix: string }
type Result = { state?: string; [key: string]: unknown }
type Booking = {
  id: string
  invocation: string
  done: Promise<Result>
  cancel: AbortController
  settled: boolean
  closed: boolean
}

async function readPolicy(paths: string[]) {
  const snapshot = await loadConfig(paths, decodeConfigYaml)
  if (snapshot.errors.length) throw new Error(snapshot.errors.join("; "))
  return snapshot.config.resources
}

function machine(policy: ResourcePolicy) {
  return [policy.cpu, policy.memory, policy.allowExclusive, policy.allowUnlimited, policy.startGrace].join("/")
}

const input = {
  type: "object", required: ["operation"], additionalProperties: false,
  properties: {
    operation: { type: "string", enum: ["inspect", "reserve", "status", "release", "cancel"] },
    capacity: { type: "string", enum: ["all", "auto"] },
    cpu: { type: "integer", minimum: 1 }, memory: { type: "string" },
    duration: { type: "string" }, wait: { type: "boolean" },
    wait_timeout: { type: "string" }, purpose: { type: "string", maxLength: 300 },
  },
}

export async function registerResources(ctx: Plugin.Context, options?: Options) {
  if (process.platform !== "linux") return
  const paths = configPaths(realpathSync(ctx.location.directory))
  const initial = await readPolicy(paths)
  if (!initial) return
  const { root, prefix } = options ?? { root: "/run/user/" + userInfo().uid + "/loom-resources", prefix: "loomresources" }
  accessSync(helper, constants.X_OK)
  const env = { LOOM_RESOURCE_ROOT: root, LOOM_RESOURCE_PREFIX: prefix }
  const bookings = new Map<string, Booking>()
  const local = new AsyncLocalStorage<{ session: string; id?: string }>()
  const stop = new AbortController()
  const registrations: { dispose(): Promise<void> }[] = []

  async function run(op: string, id = "", args: unknown = {}): Promise<Result> {
    // Invalid or changed policy must not prevent closing an existing booking.
    const policy = op === "inspect" || op === "reserve" || op === "claim" ? await readPolicy(paths) : initial
    if (!policy || !initial || machine(policy) !== machine(initial))
      throw new Error("Loom resource policy changed. Drain bookings and restart the participating hosts.")

    return new Promise((resolve, reject) => {
      const child = spawn(helper, [], { env: { ...process.env, ...env,
        LOOM_RESOURCE_SHELL: undefined, LOOM_RESOURCE_INSIDE: undefined } })
      let output = "", error = ""
      child.stdout.on("data", chunk => { output += chunk })
      child.stderr.on("data", chunk => { error += chunk })
      child.on("error", reject)
      child.stdin.on("error", reject)
      child.on("close", code => {
        if (code !== 0) return reject(new Error(error.trim() || "Resource manager unavailable"))
        try { resolve(JSON.parse(output)) } catch (err) { reject(err) }
      })
      child.stdin.end(JSON.stringify({ op, id, policy, args }))
    })
  }

  // Subscribe before the first recheck. Signals hint that committed state
  // changed. Only the transaction decides which waiter can take capacity.
  async function waitForGrant(id: string, signal: AbortSignal): Promise<Result> {
    let dirty = false
    let wake: (() => void) | undefined
    function changed() { dirty = true; wake?.() }
    const watcher = watch(root, (_, file) => { if (!file || file === "changed") changed() })
    let failure: Error | undefined
    watcher.on("error", error => { failure = error; changed() })
    signal.addEventListener("abort", changed, { once: true })
    try {
      for (;;) {
        signal.throwIfAborted()
        if (failure) throw failure
        dirty = false
        const result = await run("claim", id)
        if (result.state !== "waiting") return result
        if (dirty) continue
        const remaining = Number(result.remaining_seconds ?? 15)
        await new Promise<void>(resolve => {
          // Bound lost notifications and notice orphaned hosts without model turns.
          const timer = setTimeout(resolve, Math.min(15000, Math.ceil(remaining * 1000)))
          wake = () => { clearTimeout(timer); resolve() }
        })
        wake = undefined
      }
    } finally {
      watcher.close()
      signal.removeEventListener("abort", changed)
    }
  }

  async function reserve(session: string, id: string, args: unknown, signal: AbortSignal) {
    try {
      signal.throwIfAborted()
      let result = await run("reserve", id, args)
      if (result.state === "waiting") result = await waitForGrant(id, signal)
      signal.throwIfAborted()
      if (result.state !== "granted" && bookings.get(session)?.id === id) bookings.delete(session)
      return result
    } catch (error) {
      await run("cancel", id)
      if (bookings.get(session)?.id === id) bookings.delete(session)
      throw error
    }
  }

  async function finish(booking: Booking, op: "release" | "cancel") {
    if (!booking.settled) {
      booking.cancel.abort()
      await booking.done.catch(() => {})
    }
    return run(op, booking.id)
  }

  let sweeping = false
  const sweep = setInterval(async () => {
    const current = [...bookings.values()].filter(b => b.settled && !b.closed)
    if (!current.length || sweeping) return
    sweeping = true
    try {
      const { live } = await run("sweep")
      if (Array.isArray(live)) {
        for (const booking of current) if (!live.includes(booking.id)) booking.closed = true
      }
    }
    catch (error) { console.warn("Loom reservation cleanup:", error) }
    finally { sweeping = false }
  }, 3000)
  sweep.unref()

  async function close() {
    stop.abort()
    clearInterval(sweep)
    const results = await Promise.allSettled([
      ...Array.from(bookings.values(), b => finish(b, "cancel")),
      ...registrations.reverse().map(reg => reg.dispose()),
    ])
    local.disable()
    const failure = results.find(r => r.status === "rejected")
    if (failure) throw failure.reason
  }
  try {
    registrations.push(await ctx.tool.hook("execute.before", event => {
      if (event.tool === "shell")
        local.enterWith({ session: event.sessionID, id: bookings.get(event.sessionID)?.id })
    }))
    registrations.push(await ctx.shell.hook("create.before", event => {
      const call = local.getStore()
      const id = call?.id ?? (call && bookings.get(call.session)?.id)
      if (!id && (call || !bookings.size)) return
      // Missing context while a booking exists must never select a different
      // session's grant. The helper rejects an empty or stale ID at spawn.
      Object.assign(event.env, env, { LOOM_RESOURCE_ID: id ?? "", LOOM_RESOURCE_SHELL: event.shell,
        LOOM_RESOURCE_INSIDE: "0" })
      event.shell = helper
    }))
    registrations.push(await ctx.session.hook("context", event => {
      const text = "Before intensive tests, builds or diagnostics, use loom_resource reserve with capacity auto or explicit CPU and memory. Wait for granted, use ordinary shell calls, then release. Do not retry a managed failure unrestricted."
      if (!event.system.some(part => part.type === "text" && part.text === text))
        event.system.push({ type: "text", text })
    }))
    registrations.push(await ctx.tool.transform(editor => {
      editor.add({
        name: "resource", options: { namespace: "loom", codemode: true },
        description: "Reserve before intensive native shell work. Use inspect, reserve (capacity auto or all, or cpu and memory e.g. 4GiB, duration 30m or unlimited, wait defaults true, optional wait_timeout), status, release to drain, cancel to stop. Wait for granted before starting. Release promptly. Closed bookings require release before ordinary shell use.",
        input: input as Parameters<typeof editor.add>[0]["input"],
        async execute(raw, call) {
          const args = raw as Record<string, unknown>
          const op = args.operation
          const session = call.sessionID
          const prior = bookings.get(session)
          const signal = AbortSignal.any([call.signal, stop.signal])
          signal.throwIfAborted()
          let result: Result
          if (op === "inspect") result = await run("inspect")
          else if (op === "status") result = await run("status", prior?.id)
          else if (op === "release" || op === "cancel") {
            result = prior ? await finish(prior, op) : { state: "released" }
            if (prior && result.state === "released" && bookings.get(session) === prior) bookings.delete(session)
          } else if (op === "reserve") {
            const invocation = JSON.stringify([call.messageID, call.id, args])
            if (prior && prior.invocation !== invocation)
              throw new Error("An outstanding booking exists. Check status or release it first.")
            if (prior) {
              await prior.done
              result = await run("status", prior.id)
            } else {
              const id = randomUUID().replaceAll("-", "")
              const cancel = new AbortController()
              const done = reserve(session, id, args, AbortSignal.any([signal, cancel.signal]))
              const booking = { id, invocation, done, cancel, settled: false, closed: false }
              bookings.set(session, booking)
              try { result = await done } finally { booking.settled = true }
            }
          } else throw new Error("Unknown resource operation")
          return { content: JSON.stringify({ result }) }
        },
      })
    }))
    return close
  } catch (error) {
    await close()
    throw error
  }
}
