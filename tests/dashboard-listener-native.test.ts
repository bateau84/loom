import { test, expect, spyOn } from "bun:test"
import { createServer } from "node:net"
import { request } from "node:http"
import { startDashboardListener } from "../src/dashboard-listener.js"

test("one exclusive loopback listener owns cleanup; occupancy never takes over", async () => {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  const [a, b] = await Promise.all([startDashboardListener(port), startDashboardListener(port)])
  const owner = a ?? b
  expect(Number(!!a) + Number(!!b)).toBe(1)
  try {
    expect(owner?.address()).toMatchObject({ address: "127.0.0.1", port })
    const response = await fetch(`http://127.0.0.1:${port}/`)
    expect(response.status).toBe(200)
    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'")
    expect(await response.text()).toContain("trusted desktop confirmation is not supported")
    expect((await fetch(`http://127.0.0.1:${port}/`, { headers: { Host: `localhost:${port}` } })).status).toBe(404)
    expect((await fetch(`http://127.0.0.1:${port}/`, { method: "POST" })).status).toBe(404)
  } finally {
    await Promise.all([owner?.close(), owner?.close()])
    await owner?.close()
  }
  const unrelated = createServer(socket => socket.end("unrelated"))
  await new Promise<void>(resolve => unrelated.listen(port, "127.0.0.1", resolve))
  try {
    expect(await startDashboardListener(port)).toBeUndefined()
    expect(unrelated.listening).toBe(true)
  } finally {
    await new Promise<void>((resolve, reject) => unrelated.close(error => error ? reject(error) : resolve()))
  }
})

test("invalid ports fail instead of selecting an alternate port", async () => {
  for (const port of [0, -1, 65536, 1.5, NaN]) {
    await expect(startDashboardListener(port)).rejects.toThrow("Dashboard port")
  }
})

test("controlled confirmation grants only the requesting tab until disconnect", async () => {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  const origin = `http://127.0.0.1:${port}`
  let shown = ""
  const listener = await startDashboardListener(port, { confirm: async ({ comparison }) => { shown = comparison; return true } })
  const post = (path: string, body: object, token?: string) => fetch(`${origin}${path}`, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Loom-Pairing": "1", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  })
  try {
    const issued = await (await post("/pair/challenge", {})).json() as { challenge: string; comparison: string }
    const response = await post("/pair/confirm", { challenge: issued.challenge })
    expect(response.status).toBe(200)
    const { token } = await response.json() as { token: string }
    expect(shown).toBe(issued.comparison)
    expect((await post("/pair/status", {})).status).toBe(403)
    expect((await post("/pair/status", {}, token)).status).toBe(200)
    const rawStatus = (authorization: string[]) => new Promise<number>((resolve, reject) => {
      const req = request(`${origin}/pair/status`, {
        method: "POST",
        headers: ["Host", `127.0.0.1:${port}`, "Origin", origin, "Content-Type", "application/json", "X-Loom-Pairing", "1", ...authorization],
      }, res => { res.resume(); res.on("end", () => resolve(res.statusCode ?? 0)) })
      req.on("error", reject)
      req.end("{}")
    })
    expect(await rawStatus(["Authorization", `Bearer ${token}`, "Authorization", "Bearer other"])).toBe(403)
    expect(await rawStatus(["Authorization", `Bearer ${token}, Bearer other`])).toBe(403)
    expect(await rawStatus(["Authorization", "Bearer"])).toBe(403)
    expect((await post("/pair/status", {}, token)).status).toBe(200)
    expect((await post("/pair/confirm", { challenge: issued.challenge })).status).toBe(403)
    expect((await post("/pair/disconnect", {}, token)).status).toBe(200)
    expect((await post("/pair/status", {}, token)).status).toBe(403)
  } finally {
    await listener?.close()
  }
})

test("client disconnect aborts the outstanding confirmer", async () => {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  const origin = `http://127.0.0.1:${port}`
  let entered!: () => void
  let aborted!: () => void
  let approve!: (value: boolean) => void
  const started = new Promise<void>(resolve => { entered = resolve })
  const stopped = new Promise<void>(resolve => { aborted = resolve })
  const listener = await startDashboardListener(port, { confirm: ({ signal }) => {
    signal.addEventListener("abort", aborted, { once: true })
    entered()
    return new Promise<boolean>(resolve => { approve = resolve })
  } })
  const headers = { Origin: origin, "Content-Type": "application/json", "X-Loom-Pairing": "1" }
  try {
    const issue = await fetch(`${origin}/pair/challenge`, { method: "POST", headers, body: "{}" })
    const { challenge } = await issue.json() as { challenge: string }
    const controller = new AbortController()
    const response = fetch(`${origin}/pair/confirm`, { method: "POST", headers, body: JSON.stringify({ challenge }), signal: controller.signal }).catch(() => undefined)
    await started
    controller.abort()
    await stopped
    approve(true)
    expect(await response).toBeUndefined()
  } finally { await listener?.close() }
})

test("confirmation deadline aborts the confirmer and rejects late approval", async () => {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  const origin = `http://127.0.0.1:${port}`
  let time = 0
  let signal: AbortSignal | undefined
  let approve!: (value: boolean) => void
  const listener = await startDashboardListener(port, { now: () => time, confirm: ({ signal: current }) => {
    signal = current
    return new Promise<boolean>(resolve => { approve = resolve })
  } })
  const post = (path: string, body: string) => fetch(`${origin}${path}`, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Loom-Pairing": "1" }, body,
  })
  try {
    const { challenge } = await (await post("/pair/challenge", "{}")).json() as { challenge: string }
    const body = JSON.stringify({ challenge })
    time = 59_999
    const response = await post("/pair/confirm", body)
    expect(response.status).toBe(403)
    expect(signal?.aborted).toBe(true)
    time = 61_000
    expect((await post("/pair/challenge", "{}")).status).toBe(429)
    approve(true)
    expect((await post("/pair/confirm", body)).status).toBe(403)
    expect((await post("/pair/challenge", "{}")).status).toBe(200)
  } finally { await listener?.close() }
})

test("confirmer rejection without shutdown acknowledgement keeps the slot closed", async () => {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  const origin = `http://127.0.0.1:${port}`
  let time = 0
  const listener = await startDashboardListener(port, { now: () => time, confirm: async () => { throw new Error("shutdown unknown") } })
  const post = (path: string, body: object) => fetch(`${origin}${path}`, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Loom-Pairing": "1" }, body: JSON.stringify(body),
  })
  try {
    const { challenge } = await (await post("/pair/challenge", {})).json() as { challenge: string }
    expect((await post("/pair/confirm", { challenge })).status).not.toBe(200)
    time = 61_000
    expect((await post("/pair/challenge", {})).status).toBe(429)
  } finally { await listener?.close() }
})

test("wall-clock adjustments do not control challenge or bearer expiry", async () => {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  const origin = `http://127.0.0.1:${port}`
  const clock = spyOn(Date, "now").mockReturnValue(1_000_000)
  const listener = await startDashboardListener(port, { confirm: async () => true })
  const post = (path: string, body: object, token?: string) => fetch(`${origin}${path}`, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Loom-Pairing": "1", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
  })
  try {
    const { challenge } = await (await post("/pair/challenge", {})).json() as { challenge: string }
    clock.mockReturnValue(100_000_000)
    const paired = await post("/pair/confirm", { challenge })
    expect(paired.status).toBe(200)
    const { token } = await paired.json() as { token: string }
    clock.mockReturnValue(-1_000_000)
    expect((await post("/pair/status", {}, token)).status).toBe(200)
    clock.mockReturnValue(200_000_000)
    expect((await post("/pair/status", {}, token)).status).toBe(200)
  } finally {
    clock.mockRestore()
    await listener?.close()
  }
})

test("unavailable, denied, expired and foreign requests never pair", async () => {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  const origin = `http://127.0.0.1:${port}`
  const post = (path: string, body: object, source = origin) => fetch(`${origin}${path}`, {
    method: "POST", headers: { Origin: source, "Content-Type": "application/json", "X-Loom-Pairing": "1" }, body: JSON.stringify(body),
  })
  const unsupported = await startDashboardListener(port)
  expect((await post("/pair/challenge", {})).status).toBe(503)
  await unsupported?.close()
  let time = 0
  let calls = 0
  const listener = await startDashboardListener(port, { now: () => time, confirm: async () => { calls++; return false } })
  try {
    expect((await post("/pair/challenge", {}, "http://evil.test")).status).toBe(404)
    const challenge = await (await post("/pair/challenge", {})).json() as { challenge: string }
    expect((await post("/pair/confirm", { challenge: challenge.challenge })).status).toBe(403)
    expect(calls).toBe(1)
    expect((await post("/pair/confirm", { challenge: challenge.challenge })).status).toBe(403)
    time = 999
    expect((await post("/pair/challenge", {})).status).toBe(429)
    time = 2000
    const expired = await (await post("/pair/challenge", {})).json() as { challenge: string }
    time += 60_000
    expect((await post("/pair/confirm", { challenge: expired.challenge })).status).toBe(403)
    expect(calls).toBe(1)
  } finally {
    await listener?.close()
  }
})

test("disposal aborts a pending confirmation and prevents a late approval", async () => {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  const origin = `http://127.0.0.1:${port}`
  let signal: AbortSignal | undefined
  let started!: () => void
  const entered = new Promise<void>(resolve => { started = resolve })
  const listener = await startDashboardListener(port, { confirm: ({ signal: current }) => {
    signal = current
    started()
    return new Promise<boolean>(() => {})
  } })
  const post = (path: string, body: object) => fetch(`${origin}${path}`, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Loom-Pairing": "1" }, body: JSON.stringify(body),
  })
  const issued = await (await post("/pair/challenge", {})).json() as { challenge: string }
  const response = post("/pair/confirm", { challenge: issued.challenge }).catch(() => undefined)
  await entered
  await listener?.close()
  expect(signal?.aborted).toBe(true)
  expect((await response)?.status ?? 0).not.toBe(200)
})
