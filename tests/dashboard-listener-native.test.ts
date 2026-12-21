import { test, expect } from "bun:test"
import { createServer } from "node:net"
import { request } from "node:http"
import { CATALOG_HEADER, startDashboardListener } from "../src/dashboard-listener.js"
import type { DashboardRoutes } from "../src/dashboard-routes.js"
import { hostile, nativeInventory } from "./helpers/fake-native-inventory.js"
import { routeSite } from "./helpers/route-site.js"

// The listener's own contract (ARS-025 section 12.9): the gate, the exact request shapes and the verbatim hand-over of what a route sends. Protocol tests give it a
// spy route table, which is a protocol spy for the owner's side only; the tests that need real answers serve the production composition (`routeSite`).

async function freePort() {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  return port
}

const UNAVAILABLE = '{"status":"unavailable"}'
const STATUS = '{"state":"starting","reason":null,"element":null,"found":null,"consecutive_failures":0,"host":{"version":null,"channel":null}}'
async function withListener<T>(routes: DashboardRoutes | undefined, body: (origin: string, port: number) => Promise<T>) {
  const port = await freePort()
  const listener = await startDashboardListener(port, routes)
  try { return await body(`http://127.0.0.1:${port}`, port) } finally { await listener?.close() }
}

/** The spy route table: every route records that it was asked and answers `bytes` through `send` (default: the unavailable body), or what `override` does. */
function spyRoutes(override: Partial<DashboardRoutes> = {}, bytes = UNAVAILABLE) {
  const asked: string[] = []
  const answer = (name: string) => async (...args: unknown[]) => { asked.push(name); (args.at(-1) as (json: string) => void)(bytes) }
  const routes: DashboardRoutes = {
    live: () => true, rail: answer("rail"), select: answer("select"), timeline: answer("timeline"), entry: answer("entry"), statistics: answer("statistics"), plan: answer("plan"),
    actions: () => { asked.push("actions"); return bytes }, status: () => { asked.push("status"); return STATUS }, ...override,
  }
  return { routes, asked }
}

/** The production route table over a real Store and witness for this inventory (ARS-025 section 12); both are closed with the listener. */
async function withRealRoutes<T>(inventory: ReturnType<typeof nativeInventory>, body: (origin: string, port: number, site: ReturnType<typeof routeSite>) => Promise<T>) {
  const site = routeSite(inventory)
  try { return await withListener(site.routes, (origin, port) => body(origin, port, site)) } finally { site.close(); inventory.dispose() }
}

const same = (origin: string, extra: Record<string, string> = {}) => ({
  Origin: origin, "Content-Type": "application/json", [CATALOG_HEADER]: "1", ...extra,
})
const post = (origin: string, path: string, body: unknown, headers: Record<string, string> = same(origin)) =>
  fetch(`${origin}${path}`, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) })

/** A raw request that can carry a Host or duplicate headers a browser would never send. */
const raw = (port: number, path: string, method: string, headers: string[], body = "") => new Promise<{ status: number; text: string; headers: Record<string, unknown> }>((resolve, reject) => {
  const req = request({ host: "127.0.0.1", port, path, method, headers: headers as never }, res => {
    let text = ""
    res.on("data", chunk => { text += chunk })
    res.on("end", () => resolve({ status: res.statusCode ?? 0, text, headers: res.headers }))
  })
  req.on("error", reject)
  req.end(body)
})

test("one exclusive loopback listener owns cleanup; occupancy never takes over", async () => {
  const port = await freePort()
  const [a, b] = await Promise.all([startDashboardListener(port), startDashboardListener(port)])
  const owner = a ?? b
  expect(Number(!!a) + Number(!!b)).toBe(1)
  try {
    expect(owner?.address()).toMatchObject({ address: "127.0.0.1", port })
    const response = await fetch(`http://127.0.0.1:${port}/`)
    expect(response.status).toBe(200)
    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'")
    const html = await response.text()
    expect(html).toContain("Skip to Sessions")
    expect(html).not.toContain("/pair/challenge")
    expect(html).not.toContain("Pair this tab")
    expect((await fetch(`http://127.0.0.1:${port}/pair/challenge`, { method: "POST" })).status).toBe(404)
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

test("the catalog is served to the local host with no pairing step and the old pairing routes are gone", async () => {
  const inventory = nativeInventory([{ id: "ses_a", title: "First" }, { id: "ses_b", title: "Second", archived: true }])
  await withRealRoutes(inventory, async origin => {
    const first = await post(origin, "/catalog/sessions", {})
    expect(first.status).toBe(200)
    expect(first.headers.get("cache-control")).toBe("no-store")
    expect(first.headers.get("referrer-policy")).toBe("no-referrer")
    expect([...first.headers.keys()].filter(name => name.startsWith("access-control"))).toEqual([])
    const page = await first.json() as { status: string; rows: Array<{ handle: string; title: string | null }>; coverage: string; continuation: string | null; empty: boolean }
    expect(Object.keys(page)).toEqual(["status", "rows", "continuation", "coverage", "empty"]) // The ARS-025 section 2 body, in its own key order.
    expect(page).toMatchObject({ status: "ok", coverage: "end-reached", continuation: null, empty: false })
    expect(page.rows.map(row => row.title)).toEqual(["First", "Second"])
    const selected = await post(origin, "/catalog/session", { handle: page.rows[1]!.handle })
    expect(await selected.json()).toEqual({ status: "ok", title: "Second" })
    for (const path of ["/pair/challenge", "/pair/confirm", "/pair/status", "/pair/disconnect"]) {
      const response = await post(origin, path, {}, { ...same(origin), "X-Loom-Pairing": "1", Authorization: "Bearer " + "a".repeat(64) })
      expect(response.status).toBe(404)
      expect(await response.text()).toBe("")
    }
  })
})

test("only the page's own same-origin request is accepted; everything else is an empty 404 and never reaches the owner", async () => {
  const spy = spyRoutes()
  await withListener(spy.routes, async (origin, port) => {
    const rejected = async (label: string, response: Promise<{ status: number; text: string | (() => Promise<string>); headers: unknown }> | Promise<Response>) => {
      const result = await response as Response & { text: unknown }
      expect({ label, status: result.status }).toEqual({ label, status: 404 })
      const text = typeof result.text === "function" ? await (result as Response).text() : result.text
      expect({ label, text }).toEqual({ label, text: "" })
    }
    const foreign = ["http://localhost:" + port, "http://127.0.0.1:" + (port + 1), "https://127.0.0.1:" + port, "null", "http://evil.example"]
    for (const origin2 of foreign) await rejected("origin " + origin2, post(origin, "/catalog/sessions", {}, same(origin2)))
    const noOrigin = same(origin); delete (noOrigin as Record<string, string>).Origin
    await rejected("no origin", post(origin, "/catalog/sessions", {}, noOrigin))
    const noHeader = same(origin); delete (noHeader as Record<string, string>)[CATALOG_HEADER]
    await rejected("no custom header", post(origin, "/catalog/sessions", {}, noHeader))
    await rejected("wrong header value", post(origin, "/catalog/sessions", {}, same(origin, { [CATALOG_HEADER]: "0" })))
    await rejected("text/plain", post(origin, "/catalog/sessions", {}, same(origin, { "Content-Type": "text/plain" })))
    await rejected("form", post(origin, "/catalog/sessions", "a=b", same(origin, { "Content-Type": "application/x-www-form-urlencoded" })))
    await rejected("json with charset", post(origin, "/catalog/sessions", {}, same(origin, { "Content-Type": "application/json; charset=utf-8" })))
    await rejected("GET data route", fetch(`${origin}/catalog/sessions`, { headers: same(origin) }))
    await rejected("GET with query", fetch(`${origin}/?x=1`))
    await rejected("PUT", fetch(`${origin}/catalog/sessions`, { method: "PUT", headers: same(origin), body: "{}" }))
    await rejected("OPTIONS preflight", fetch(`${origin}/catalog/sessions`, { method: "OPTIONS", headers: { Origin: "http://evil.example", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": `content-type,${CATALOG_HEADER}` } }))
    await rejected("unknown route", post(origin, "/catalog/other", {}))
    await rejected("route with trailing slash", post(origin, "/catalog/sessions/", {}))
    await rejected("oversize body", post(origin, "/catalog/sessions", JSON.stringify({ continuation: "a".repeat(2048) })))
    await rejected("wrong Host (rebinding)", raw(port, "/catalog/sessions", "POST", ["Host", `rebind.example:${port}`, "Origin", origin, "Content-Type", "application/json", CATALOG_HEADER, "1"], "{}"))
    await rejected("duplicate Host", raw(port, "/catalog/sessions", "POST", ["Host", `127.0.0.1:${port}`, "Host", `127.0.0.1:${port}`, "Origin", origin, "Content-Type", "application/json", CATALOG_HEADER, "1"], "{}"))
    await rejected("duplicate Origin", raw(port, "/catalog/sessions", "POST", ["Host", `127.0.0.1:${port}`, "Origin", origin, "Origin", origin, "Content-Type", "application/json", CATALOG_HEADER, "1"], "{}"))
    await rejected("duplicate custom header", raw(port, "/catalog/sessions", "POST", ["Host", `127.0.0.1:${port}`, "Origin", origin, "Content-Type", "application/json", CATALOG_HEADER, "1", CATALOG_HEADER, "1"], "{}"))
    await rejected("declared oversize", raw(port, "/catalog/sessions", "POST", ["Host", `127.0.0.1:${port}`, "Origin", origin, "Content-Type", "application/json", CATALOG_HEADER, "1", "Content-Length", "99999"], "{}"))
    expect(spy.asked).toEqual([])
    // Malformed bodies from the page itself are a client error, never data.
    for (const body of ["not json", "[]", "7", "null"]) expect((await post(origin, "/catalog/sessions", body)).status).toBe(400)
    expect((await post(origin, "/catalog/sessions", { continuation: 7 })).status).toBe(400)
    expect((await post(origin, "/catalog/session", {})).status).toBe(400)
    expect((await post(origin, "/catalog/session", { handle: 7 })).status).toBe(400)
    expect(spy.asked).toEqual([])
    expect((await post(origin, "/catalog/sessions", {})).status).toBe(200)
    expect(spy.asked).toEqual(["rail"])
  })
})

const timeline = "/catalog/session/timeline"
// The routes of an owner that has nothing to say: every route answers the unavailable body.
const idle = () => spyRoutes().routes

test("the timeline route obeys the same gate as the catalog routes and reaches the journal only with the exact, well-formed request", async () => {
  const calls: Array<[string, string | undefined]> = []
  const routes = spyRoutes({ timeline: async (handle, continuation, send) => { calls.push([handle, continuation]); send('{"spaced":  "bytes" }') } }).routes
  const handle = "a".repeat(64), continuation = "b".repeat(64)
  await withListener(routes, async (origin, port) => {
    const rejected = async (label: string, response: Promise<{ status: number; text: unknown }>) => {
      const result = await response
      const text = typeof result.text === "function" ? await (result as Response).text() : result.text
      expect({ label, status: result.status, text }).toEqual({ label, status: 404, text: "" })
    }
    const body = { handle }
    for (const origin2 of ["http://localhost:" + port, "http://127.0.0.1:" + (port + 1), "https://127.0.0.1:" + port, "null", "http://evil.example"])
      await rejected("origin " + origin2, post(origin, timeline, body, same(origin2)))
    const noOrigin = same(origin); delete (noOrigin as Record<string, string>).Origin
    await rejected("no origin", post(origin, timeline, body, noOrigin))
    const noHeader = same(origin); delete (noHeader as Record<string, string>)[CATALOG_HEADER]
    await rejected("no custom header", post(origin, timeline, body, noHeader))
    await rejected("wrong header value", post(origin, timeline, body, same(origin, { [CATALOG_HEADER]: "0" })))
    await rejected("text/plain", post(origin, timeline, body, same(origin, { "Content-Type": "text/plain" })))
    await rejected("json with charset", post(origin, timeline, body, same(origin, { "Content-Type": "application/json; charset=utf-8" })))
    await rejected("GET", fetch(`${origin}${timeline}`, { headers: same(origin) }))
    await rejected("PUT", fetch(`${origin}${timeline}`, { method: "PUT", headers: same(origin), body: "{}" }))
    await rejected("OPTIONS preflight", fetch(`${origin}${timeline}`, { method: "OPTIONS", headers: { Origin: "http://evil.example", "Access-Control-Request-Method": "POST" } }))
    for (const near of [timeline + "/", timeline + "s", timeline + "?x=1", "/catalog/session/Timeline", "/catalog/timeline", "/catalog/session/timeline/extra"])
      await rejected("near-miss route " + near, post(origin, near, body))
    // The literal request line, which a fetch client would normalize.
    await rejected("double-slash route", raw(port, "//catalog/session/timeline", "POST", ["Host", `127.0.0.1:${port}`, "Origin", origin, "Content-Type", "application/json", CATALOG_HEADER, "1"], JSON.stringify(body)))
    await rejected("oversize body", post(origin, timeline, JSON.stringify({ handle, continuation: "a".repeat(2048) })))
    await rejected("wrong Host (rebinding)", raw(port, timeline, "POST", ["Host", `rebind.example:${port}`, "Origin", origin, "Content-Type", "application/json", CATALOG_HEADER, "1"], JSON.stringify(body)))
    await rejected("duplicate custom header", raw(port, timeline, "POST", ["Host", `127.0.0.1:${port}`, "Origin", origin, "Content-Type", "application/json", CATALOG_HEADER, "1", CATALOG_HEADER, "1"], JSON.stringify(body)))
    await rejected("declared oversize", raw(port, timeline, "POST", ["Host", `127.0.0.1:${port}`, "Origin", origin, "Content-Type", "application/json", CATALOG_HEADER, "1", "Content-Length", "99999"], "{}"))
    expect(calls).toEqual([])
    // Malformed bodies from the page itself are a client error, never data, and never reach the journal.
    for (const malformed of ["not json", "[]", "7", "null", "{}", JSON.stringify({ handle: 7 }), JSON.stringify({ handle: null }), JSON.stringify({ handle, continuation: 7 }),
      JSON.stringify({ handle, continuation: null }), JSON.stringify({ handle: [handle] }), JSON.stringify({ continuation })])
      expect({ malformed, status: (await post(origin, timeline, malformed)).status }).toEqual({ malformed, status: 400 })
    expect(calls).toEqual([])
    const first = await post(origin, timeline, { handle })
    expect([first.status, first.headers.get("content-type"), first.headers.get("cache-control"), first.headers.get("referrer-policy")]).toEqual([200, "application/json", "no-store", "no-referrer"])
    expect([...first.headers.keys()].filter(name => name.startsWith("access-control"))).toEqual([])
    // The journal's bytes are handed over verbatim: the listener does not re-serialize them.
    expect(await first.text()).toBe('{"spaced":  "bytes" }')
    expect(await (await post(origin, timeline, { handle, continuation })).text()).toBe('{"spaced":  "bytes" }')
    expect(await (await post(origin, timeline, { handle, extra: "ignored" })).text()).toBe('{"spaced":  "bytes" }')
    expect(calls).toEqual([[handle, undefined], [handle, continuation], [handle, undefined]])
  })
})

test("the entry route obeys the same gate, takes exactly a Session handle and an entry handle in at most 1 KiB, and hands the owner's bytes over verbatim (ADR-007)", async () => {
  const entry = "/catalog/session/entry"
  const calls: Array<[string, string]> = []
  const routes = spyRoutes({ entry: async (handle, requested, send) => { calls.push([handle, requested]); send('{"spaced":  "bytes" }') } }).routes
  const handle = "a".repeat(64), opaque = "E".repeat(256)
  await withListener(routes, async (origin, port) => {
    const rejected = async (label: string, response: Promise<{ status: number; text: unknown }>) => {
      const result = await response
      const text = typeof result.text === "function" ? await (result as Response).text() : result.text
      expect({ label, status: result.status, text }).toEqual({ label, status: 404, text: "" })
    }
    const body = { handle, entry: opaque }
    await rejected("foreign origin", post(origin, entry, body, same("http://evil.example")))
    const noHeader = same(origin); delete (noHeader as Record<string, string>)[CATALOG_HEADER]
    await rejected("no custom header", post(origin, entry, body, noHeader))
    await rejected("text/plain", post(origin, entry, body, same(origin, { "Content-Type": "text/plain" })))
    await rejected("GET", fetch(`${origin}${entry}`, { headers: same(origin) }))
    await rejected("near-miss route", post(origin, entry + "/", body))
    await rejected("oversize body", post(origin, entry, JSON.stringify({ handle, entry: "a".repeat(1100) })))
    await rejected("wrong Host (rebinding)", raw(port, entry, "POST", ["Host", `rebind.example:${port}`, "Origin", origin, "Content-Type", "application/json", CATALOG_HEADER, "1"], JSON.stringify(body)))
    expect(calls).toEqual([])
    // A request that is not exactly a Session handle and an entry handle is a client error, never data, and never reaches the journal.
    for (const malformed of ["not json", "[]", "{}", JSON.stringify({ handle }), JSON.stringify({ entry: opaque }), JSON.stringify({ handle, entry: 7 }),
      JSON.stringify({ handle, entry: null }), JSON.stringify({ handle: 7, entry: opaque }), JSON.stringify({ handle: [handle], entry: opaque })])
      expect({ malformed, status: (await post(origin, entry, malformed)).status }).toEqual({ malformed, status: 400 })
    expect(calls).toEqual([])
    const answer = await post(origin, entry, body)
    expect([answer.status, answer.headers.get("content-type"), answer.headers.get("cache-control")]).toEqual([200, "application/json", "no-store"])
    expect(await answer.text()).toBe('{"spaced":  "bytes" }')
    expect(calls).toEqual([[handle, opaque]])
  })
  // With a route that has nothing to say, with routes whose owner ended, or with no routes: the one unavailable answer, never an error, and the entry owner is not asked.
  const answers: string[] = []
  await withListener(idle(), async origin => { answers.push(await (await post(origin, entry, { handle, entry: opaque })).text()) })
  await withListener({ ...routes, live: () => false }, async origin => { answers.push(await (await post(origin, entry, { handle, entry: opaque })).text()) })
  await withListener(undefined, async origin => { answers.push(await (await post(origin, entry, { handle, entry: opaque })).text()) })
  expect([...new Set(answers)]).toEqual(['{"status":"unavailable"}'])
  expect(calls).toHaveLength(1)
})

test("S10 the statistics route obeys the same gate, takes exactly a Session handle in at most 1 KiB, and hands the owner's bytes over verbatim (ARS-020)", async () => {
  const statistics = "/catalog/session/statistics"
  const calls: string[] = []
  const routes = spyRoutes({ statistics: async (handle, send) => { calls.push(handle); send('{"spaced":  "bytes" }') } }).routes
  const handle = "a".repeat(64)
  await withListener(routes, async (origin, port) => {
    const rejected = async (label: string, response: Promise<{ status: number; text: unknown }>) => {
      const result = await response
      const text = typeof result.text === "function" ? await (result as Response).text() : result.text
      expect({ label, status: result.status, text }).toEqual({ label, status: 404, text: "" })
    }
    const body = { handle }
    await rejected("foreign origin", post(origin, statistics, body, same("http://evil.example")))
    const noOrigin = same(origin); delete (noOrigin as Record<string, string>).Origin
    await rejected("no origin", post(origin, statistics, body, noOrigin))
    const noHeader = same(origin); delete (noHeader as Record<string, string>)[CATALOG_HEADER]
    await rejected("no custom header", post(origin, statistics, body, noHeader))
    await rejected("text/plain", post(origin, statistics, body, same(origin, { "Content-Type": "text/plain" })))
    await rejected("GET", fetch(`${origin}${statistics}`, { headers: same(origin) }))
    for (const near of [statistics + "/", statistics + "s", statistics + "?x=1", "/catalog/session/Statistics", "/catalog/statistics"]) await rejected("near-miss route " + near, post(origin, near, body))
    await rejected("oversize body", post(origin, statistics, JSON.stringify({ handle, extra: "a".repeat(1100) })))
    await rejected("wrong Host (rebinding)", raw(port, statistics, "POST", ["Host", `rebind.example:${port}`, "Origin", origin, "Content-Type", "application/json", CATALOG_HEADER, "1"], JSON.stringify(body)))
    await rejected("declared oversize", raw(port, statistics, "POST", ["Host", `127.0.0.1:${port}`, "Origin", origin, "Content-Type", "application/json", CATALOG_HEADER, "1", "Content-Length", "99999"], "{}"))
    // Last of the raw requests: its declared length is never read, so the connection is not reused.
    expect(calls).toEqual([])
    // A request that is not an object with a Session handle string is a client error, never data, and never reaches the journal.
    for (const malformed of ["not json", "[]", "7", "null", "{}", JSON.stringify({ handle: 7 }), JSON.stringify({ handle: null }), JSON.stringify({ handle: [handle] }), JSON.stringify({ continuation: handle })])
      expect({ malformed, status: (await post(origin, statistics, malformed)).status }).toEqual({ malformed, status: 400 })
    expect(calls).toEqual([])
    const answer = await post(origin, statistics, body)
    expect([answer.status, answer.headers.get("content-type"), answer.headers.get("cache-control")]).toEqual([200, "application/json", "no-store"])
    expect(await answer.text()).toBe('{"spaced":  "bytes" }')
    expect(await (await post(origin, statistics, { handle, extra: "ignored" })).text()).toBe('{"spaced":  "bytes" }')
    expect(calls).toEqual([handle, handle])
  })
  // With a route that has nothing to say, with routes whose owner ended, or with no routes: the one unavailable answer, and the statistics owner is not asked.
  const answers: string[] = []
  await withListener(idle(), async origin => { answers.push(await (await post(origin, statistics, { handle })).text()) })
  await withListener({ ...routes, live: () => false }, async origin => { answers.push(await (await post(origin, statistics, { handle })).text()) })
  await withListener(undefined, async origin => { answers.push(await (await post(origin, statistics, { handle })).text()) })
  expect([...new Set(answers)]).toEqual(['{"status":"unavailable"}'])
  expect(calls).toHaveLength(2)
})

test("the timeline route answers the one unavailable answer without routes, with a disposed owner and for a handle no lifetime issued", async () => {
  const unavailable = '{"status":"unavailable"}'
  const handle = "c".repeat(64)
  const answers: string[] = []
  // Routes with nothing to say.
  await withListener(idle(), async origin => { answers.push(await (await post(origin, timeline, { handle })).text()) })
  // No routes (a setup that failed) and routes whose owner ended: even an owner that could answer is never asked.
  const counting = spyRoutes({}, "{}")
  await withListener(undefined, async origin => { answers.push(await (await post(origin, timeline, { handle })).text()) })
  await withListener({ ...counting.routes, live: () => false }, async origin => { answers.push(await (await post(origin, timeline, { handle })).text()) })
  expect(counting.asked).toEqual([])
  // The real route table over a real owner: stale, forged and disposed handles are the same bytes as the catalog's.
  const inventory = nativeInventory([{ id: "ses_a" }])
  await withRealRoutes(inventory, async (origin, _port, site) => {
    const page = await (await post(origin, "/catalog/sessions", {})).json() as { rows: Array<{ handle: string }> }
    site.record("ses_a")
    const opened = await post(origin, timeline, { handle: page.rows[0]!.handle })
    expect(Object.keys(await opened.json() as object)).toEqual(["session", "scope", "tracking", "family", "occurrences", "continuation"])
    for (const forged of [handle, "", "ses_a", page.rows[0]!.handle.toUpperCase()]) answers.push(await (await post(origin, timeline, { handle: forged })).text())
    answers.push(await (await post(origin, timeline, { handle: page.rows[0]!.handle, continuation: "f".repeat(64) })).text())
    inventory.dispose()
    answers.push(await (await post(origin, timeline, { handle: page.rows[0]!.handle })).text())
  })
  expect(answers.length).toBe(9)
  expect([...new Set(answers)]).toEqual([unavailable])
})

test("a missing, failed, disposed or stale owner is one unavailable answer, never an empty catalog", async () => {
  // No catalog (for example a setup that failed): unavailable, not "no Sessions".
  await withListener(undefined, async origin => {
    for (const [path, body] of [["/catalog/sessions", {}], ["/catalog/session", { handle: "a".repeat(64) }]] as const) {
      const response = await post(origin, path, body)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ status: "unavailable" })
    }
  })
  const inventory = nativeInventory([{ id: "ses_a" }])
  await withRealRoutes(inventory, async origin => {
    const page = await (await post(origin, "/catalog/sessions", {})).json() as { rows: Array<{ handle: string }>; continuation: string | null }
    const stale = await (await post(origin, "/catalog/session", { handle: "f".repeat(64) })).text()
    const forgedContinuation = await (await post(origin, "/catalog/sessions", { continuation: "f".repeat(64) })).text()
    expect(stale).toBe('{"status":"unavailable"}')
    expect(forgedContinuation).toBe(stale)
    // A native failure is unavailable, even though an empty list would be a valid answer.
    inventory.state.fail = true
    expect(await (await post(origin, "/catalog/sessions", {})).text()).toBe(stale)
    expect(JSON.stringify(inventory.reports)).not.toContain("secret")
    inventory.state.fail = false
    inventory.dispose()
    expect(await (await post(origin, "/catalog/session", { handle: page.rows[0]!.handle })).text()).toBe(stale)
    expect(await (await post(origin, "/catalog/sessions", {})).text()).toBe(stale)
  })
})

test("an owner disposed while a native read is in flight is never answered with data", async () => {
  const inventory = nativeInventory([{ id: "ses_a" }])
  let release: () => void = () => {}
  inventory.state.gate = new Promise<void>(resolve => { release = resolve })
  await withRealRoutes(inventory, async origin => {
    const pending = post(origin, "/catalog/sessions", {})
    for (let i = 0; i < 100 && inventory.requests.length === 0; i++) await new Promise(resolve => setTimeout(resolve, 5))
    expect(inventory.requests).toHaveLength(1)
    inventory.dispose()
    release()
    expect(await (await pending).json()).toEqual({ status: "unavailable" })
  })
})

test("a hostile native title is released only as the exact value of a title, and no identifier or flag reaches any byte", async () => {
  const rows = [
    { id: hostile.id, title: hostile.title, archived: true },
    { id: "ses_child", title: "<script>alert(1)</script>", parentID: hostile.id },
    { id: "ses_foreign", title: "foreign", local: false },
  ]
  await withRealRoutes(nativeInventory(rows), async origin => {
    const response = await post(origin, "/catalog/sessions", {})
    const text = await response.text()
    const page = JSON.parse(text) as { rows: Array<{ handle: string; title: string }> }
    const selected = await (await post(origin, "/catalog/session", { handle: page.rows[0]!.handle })).text()
    // The rail lists roots only (ARS-025 section 2): the child is a family note of its parent's Timeline, which releases its title the same way.
    const timelineText = await (await post(origin, timeline, { handle: page.rows[0]!.handle })).text()
    const note = (JSON.parse(timelineText) as { occurrences: Array<{ occurrence: string; child: { title: string } }> }).occurrences.find(item => item.occurrence === "note")
    // The exact title text is the title value and nowhere else; a title is a string, so nothing in it can become a field.
    expect(page.rows.map(row => row.title)).toEqual([hostile.title])
    expect(note!.child.title).toBe("<script>alert(1)</script>")
    expect(JSON.parse(selected)).toEqual({ status: "ok", title: hostile.title })
    const withoutTitles = (bytes: string) => JSON.stringify(JSON.parse(bytes), (key, value) => key === "title" ? undefined : value)
    for (const bytes of [withoutTitles(text), withoutTitles(selected), withoutTitles(timelineText)])
      for (const leaked of [hostile.id, "onerror", "passwd", "ses_leak", "ses_child", "ses_foreign", "<script>alert", "archived", "parentID", "foreign"]) expect(bytes).not.toContain(leaked)
    // The served page carries no title (they only ever arrive as data), and the unrelated Session's text is in no response.
    for (const bytes of [text, selected, timelineText, await (await fetch(`${origin}/`)).text()]) for (const leaked of [hostile.id, "ses_child", "ses_foreign", "archived", "parentID", "foreign"]) expect(bytes).not.toContain(leaked)
    expect(await (await fetch(`${origin}/`)).text()).not.toContain("onerror=alert")
    expect(JSON.parse(text).rows).toHaveLength(1)
  })
})

test("closing the listener releases the port and stops answering", async () => {
  const inventory = nativeInventory([{ id: "ses_a" }])
  const site = routeSite(inventory)
  const port = await freePort()
  const listener = await startDashboardListener(port, site.routes)
  const origin = `http://127.0.0.1:${port}`
  expect((await post(origin, "/catalog/sessions", {})).status).toBe(200)
  await Promise.all([listener!.close(), listener!.close()])
  await expect(post(origin, "/catalog/sessions", {})).rejects.toThrow()
  await new Promise<void>((resolve, reject) => {
    const probe = createServer()
    probe.once("error", reject)
    probe.listen({ port, host: "127.0.0.1", exclusive: true }, () => probe.close(error => error ? reject(error) : resolve()))
  })
  site.close()
  inventory.dispose()
})

test("the status route answers the placement source's bytes in every owner state, takes exactly {}, and obeys the same request gate (ARS-026 section 3.1)", async () => {
  // Owners not built yet (`live` false before binding, and after dispose): the status still answers, and no owner route is asked.
  for (const live of [true, false]) {
    const { routes, asked } = spyRoutes({ live: () => live })
    await withListener(routes, async origin => {
      const response = await post(origin, "/dashboard/status", {})
      expect(response.status).toBe(200)
      expect(response.headers.get("content-type")).toContain("application/json")
      expect(await response.text()).toBe(STATUS)
      for (const body of [{ x: 1 }, { continuation: "a" }, [], "null", "7", "not json"]) expect([JSON.stringify(body), (await post(origin, "/dashboard/status", body)).status]).toEqual([JSON.stringify(body), 400])
      // The same cross-site checks as every route: an empty 404 that never reaches the source.
      for (const headers of [same("http://evil.example"), { "Content-Type": "application/json", [CATALOG_HEADER]: "1" }, same(origin, { "Content-Type": "text/plain" }), same(origin, { [CATALOG_HEADER]: "0" })])
        expect((await post(origin, "/dashboard/status", {}, headers)).status).toBe(404)
      expect((await fetch(`${origin}/dashboard/status`)).status).toBe(404)
      expect(asked).toEqual(["status"])
    })
  }
  // No route table at all (no placement source in this lifetime): the one unavailable body.
  await withListener(undefined, async origin => { expect(await (await post(origin, "/dashboard/status", {})).text()).toBe(UNAVAILABLE) })
})
