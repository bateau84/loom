import type { Plugin } from "@opencode/plugin"
import { spawn } from "node:child_process"
import { AsyncLocalStorage } from "node:async_hooks"
import { randomUUID } from "node:crypto"
import { accessSync, constants, existsSync, readFileSync } from "node:fs"
import { userInfo } from "node:os"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { fileURLToPath } from "node:url"

const helper = fileURLToPath(new URL("./resource_manager.py", import.meta.url))
type Options = { root: string; prefix: string; policy: Record<string, unknown> }
type Result = { state?: string; [key: string]: unknown }
type Booking = { id: string; invocation: string; done: Promise<Result> }

function configured(): Options | undefined {
  if (process.platform !== "linux") return
  const { homedir, uid } = userInfo()
  const path = join(homedir, ".config/loom/resources.json")
  if (!existsSync(path)) return
  const policy = JSON.parse(readFileSync(path, "utf8"))
  if (policy.enabled !== true) return
  return { policy, prefix: "loomresources", root: "/run/user/" + uid + "/loom-resources" }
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

export async function registerResources(ctx: Plugin.Context, options = configured()) {
  if (!options) return
  const { policy, root, prefix } = options
  accessSync(helper, constants.X_OK)
  const env = { LOOM_RESOURCE_ROOT: root, LOOM_RESOURCE_PREFIX: prefix }
  const bookings = new Map<string, Booking>()
  const local = new AsyncLocalStorage<{ session: string; id?: string }>()
  const stop = new AbortController()
  const registrations: { dispose(): Promise<void> }[] = []

  function run(op: string, id = "", args: unknown = {}): Promise<Result> {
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

  async function reserve(session: string, id: string, args: unknown, signal: AbortSignal) {
    try {
      signal.throwIfAborted()
      let result = await run("reserve", id, args)
      while (result.state === "waiting") {
        // Only the local adapter checks the queue. The native tool stays pending.
        await delay(500, undefined, { signal })
        result = await run("claim", id)
      }
      signal.throwIfAborted()
      if (result.state !== "granted" && bookings.get(session)?.id === id) bookings.delete(session)
      return result
    } catch (error) {
      await run("cancel", id)
      if (bookings.get(session)?.id === id) bookings.delete(session)
      throw error
    }
  }

  let sweeping = false
  const sweep = setInterval(async () => {
    if (!bookings.size || sweeping) return
    sweeping = true
    try { await run("sweep") }
    catch (error) { console.warn("Loom reservation cleanup:", error) }
    finally { sweeping = false }
  }, 3000)
  sweep.unref()

  async function close() {
    stop.abort()
    clearInterval(sweep)
    const results = await Promise.allSettled([
      ...Array.from(bookings.values(), b => run("cancel", b.id)),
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
            result = await run(op, prior?.id)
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
              const done = reserve(session, id, args, signal)
              bookings.set(session, { id, invocation, done })
              result = await done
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
