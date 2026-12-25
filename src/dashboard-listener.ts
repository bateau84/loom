import { createServer, type Server } from "node:http"
import { allSessionsPage } from "./all-sessions-page.js"
import { catalogPage } from "./dashboard-page.js"
import type { DashboardRoutes } from "./dashboard-routes.js"

// One exclusive IPv4 loopback listener on the configured port (BR-011, ADR-004).
// The cross-project page at / and the original project journal at /journal
// share the same host, Origin, JSON, header and request-size checks. Only
// the optional, explicitly authorized older-store index accepts a grant.
// No redirects, CORS, writes or filesystem paths from the browser.
const MAX_BODY = 1024
export const CATALOG_HEADER = "x-loom-catalog"
// Marks an optional field that is present but not text. A symbol, never a string: every string a client sends (the word "malformed" included) is a value
// for the owners to judge, and only a field that is not text is the listener's 400.
const NOT_TEXT = Symbol("not-text")
const STATUS_ROUTE = "/dashboard/status"
const HISTORY = ["/catalog/index", "/catalog/all", "/catalog/older", "/catalog/history", "/catalog/history/entry",
  "/catalog/family", "/catalog/members", "/catalog/dispatches", "/catalog/ledger"]
const ROUTES = [...HISTORY, "/catalog/sessions", "/catalog/session", "/catalog/session/timeline", "/catalog/session/entry", "/catalog/session/actions", "/catalog/session/plan", "/catalog/session/statistics", STATUS_ROUTE]

export async function startDashboardListener(port: number, routes?: DashboardRoutes): Promise<{ address: Server["address"]; close(): Promise<void> } | undefined> {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Dashboard port must be an integer from 1 to 65535")
  const origin = `http://127.0.0.1:${port}`
  let closed = false
  const server = createServer(async (request, response) => {
    const headers = {
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
      "X-Content-Type-Options": "nosniff",
    }
    const rawValues = (name: string) => request.rawHeaders.filter((_, index) =>
      index % 2 === 0 && request.rawHeaders[index]?.toLowerCase() === name).length
    const local = request.socket.remoteAddress === "127.0.0.1" && rawValues("host") === 1 &&
      request.headers.host === `127.0.0.1:${port}`
    if (local && !closed && request.method === "GET" && (request.url === "/" || (routes?.history && ["/journal", "/sessions"].includes(request.url ?? "")))) {
      const page = routes?.history && request.url !== "/journal" ? allSessionsPage : catalogPage
      response.writeHead(200, { ...headers, "Content-Security-Policy": page.contentSecurityPolicy, "Content-Type": "text/html; charset=utf-8" })
      response.end(page.html)
      return
    }
    const route = ROUTES.find(candidate => candidate === request.url)
    const declared = request.headers["content-length"]
    if (!local || closed || !route || request.method !== "POST" || rawValues("origin") !== 1 ||
        request.headers.origin !== origin || request.headers["content-type"] !== "application/json" ||
        rawValues(CATALOG_HEADER) !== 1 || request.headers[CATALOG_HEADER] !== "1" ||
        (declared !== undefined && !(Number(declared) <= MAX_BODY))) {
      response.writeHead(404, headers)
      response.end()
      return
    }
    const replyJSON = (json: string) => {
      if (response.destroyed || closed) return
      response.writeHead(200, { ...headers, "Content-Type": "application/json" })
      response.end(json)
    }
    const reply = (status: number, data?: object) => {
      if (status === 200 && data) return replyJSON(JSON.stringify(data))
      if (response.destroyed || closed) return
      response.writeHead(status, headers)
      response.end()
    }
    try {
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of request) {
        size += chunk.length
        if (size > MAX_BODY) { response.writeHead(404, headers); response.end(); request.destroy(); return }
        chunks.push(chunk)
      }
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"))
      if (!body || typeof body !== "object" || Array.isArray(body)) { reply(400); return }
      // The status route takes exactly `{}` and does not depend on the owners, so it answers before their lifetime check (ARS-026 section 3.1).
      if (route === STATUS_ROUTE) {
        if (Object.keys(body).length !== 0) { reply(400); return }
        if (!routes) { reply(200, { status: "unavailable" }); return }
        replyJSON(routes.status())
        return
      }
      // One answer for every kind of unavailability: no routes, a disposed owner, a stale or forged handle or continuation, a Session that moved away.
      // Each owner hands its answer to `replyJSON` in the synchronous block that guarded it; nothing here may sit between them.
      if (!routes || !routes.live()) { reply(200, { status: "unavailable" }); return }
      if (HISTORY.includes(route)) {
        if (!routes.history) { reply(404); return }
        const result = await routes.history(route, body as Record<string, unknown>)
        reply(200, routes.live() ? result : { status: "unavailable" })
        return
      }
      const optional = (name: string): string | undefined | typeof NOT_TEXT => {
        const value = (body as Record<string, unknown>)[name]
        return value === undefined ? undefined : typeof value === "string" ? value : NOT_TEXT
      }
      if (route === "/catalog/sessions") {
        const continuation = optional("continuation")
        if (continuation === NOT_TEXT) { reply(400); return }
        await routes.rail(continuation, replyJSON)
        return
      }
      const handle = (body as { handle?: unknown }).handle
      if (typeof handle !== "string") { reply(400); return }
      if (route === "/catalog/session/timeline") {
        const continuation = optional("continuation")
        if (continuation === NOT_TEXT) { reply(400); return }
        await routes.timeline(handle, continuation, replyJSON)
        return
      }
      if (route === "/catalog/session/entry") {
        const entry = (body as { entry?: unknown }).entry
        if (typeof entry !== "string") { reply(400); return }
        await routes.entry(handle, entry, replyJSON)
        return
      }
      if (route === "/catalog/session/statistics") {
        await routes.statistics(handle, replyJSON)
        return
      }
      if (route === "/catalog/session/actions") {
        const continuation = optional("continuation")
        if (continuation === NOT_TEXT) { reply(400); return }
        replyJSON(routes.actions(handle, continuation))
        return
      }
      if (route === "/catalog/session/plan") {
        const action = (body as { action?: unknown }).action
        if (typeof action !== "string") { reply(400); return }
        await routes.plan(handle, action, replyJSON)
        return
      }
      await routes.select(handle, replyJSON)
    } catch {
      reply(400)
    }
  })
  const started = await new Promise<boolean>((resolve, reject) => {
    const onError = (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") resolve(false)
      else reject(error)
    }
    server.once("error", onError)
    server.listen({ host: "127.0.0.1", port, exclusive: true }, () => {
      server.off("error", onError)
      resolve(true)
    })
  })
  if (!started) return undefined
  server.on("error", error => console.error("Loom dashboard listener error:", error.message))
  let closing: Promise<void> | undefined
  return {
    address: () => server.address(),
    close: () => {
      if (!closing) {
        closed = true
        closing = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
      }
      return closing
    },
  }
}
