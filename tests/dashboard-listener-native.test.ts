import { test, expect } from "bun:test"
import { createServer } from "node:net"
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
    expect(response.status).toBe(404)
    expect(await response.text()).toBe("")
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
