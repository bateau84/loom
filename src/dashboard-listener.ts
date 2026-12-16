import { createServer, type Server } from "node:http"
import { catalogPage } from "./dashboard-page.js"
import type { SessionActions } from "./session-actions.js"
import type { SessionCatalog } from "./session-catalog.js"
import { UNAVAILABLE_BODY, type SessionJournal } from "./session-journal.js"

// One exclusive IPv4 loopback listener on the configured port (BR-011, ADR-004).
// It serves one inert page and seven read-only data routes backed by the neutral
// Session catalog, the Session journal, one entry's detail and the Session's
// recorded skill-load statistics (ADR-005 section B, ADR-007, ARS-020) and the
// Session's Actions and saved Plans (ADR-006) of the plugin
// instance that won the bind.
// There is no pairing, credential, CORS, redirect or write route; every request
// that is not a same-origin page script request gets an empty 404.

const MAX_BODY = 1024
export const CATALOG_HEADER = "x-loom-catalog"
const ROUTES = ["/catalog/sessions", "/catalog/session", "/catalog/session/timeline", "/catalog/session/entry", "/catalog/session/actions", "/catalog/session/plan", "/catalog/session/statistics"]

export async function startDashboardListener(port: number, options?: { catalog?: SessionCatalog; journal?: SessionJournal; actions?: SessionActions }): Promise<{ address: Server["address"]; close(): Promise<void> } | undefined> {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Dashboard port must be an integer from 1 to 65535")
  const origin = `http://127.0.0.1:${port}`
  const catalog = options?.catalog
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
    if (local && !closed && request.method === "GET" && request.url === "/") {
      response.writeHead(200, { ...headers, "Content-Security-Policy": catalogPage.contentSecurityPolicy, "Content-Type": "text/html; charset=utf-8" })
      response.end(catalogPage.html)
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
      // One answer for every kind of unavailability: no catalog, a disposed owner,
      // a stale or forged handle or continuation, a Session that moved away.
      const unavailable = { status: "unavailable" as const }
      if (!catalog || !catalog.live()) { reply(200, unavailable); return }
      if (route === "/catalog/sessions") {
        const continuation = (body as { continuation?: unknown }).continuation
        if (continuation !== undefined && typeof continuation !== "string") { reply(400); return }
        const page = await catalog.page(continuation)
        // The owner may have been disposed while the native read was in flight.
        reply(200, page === "unavailable" || !catalog.live() ? unavailable : { status: "ok", ...page })
        return
      }
      const handle = (body as { handle?: unknown }).handle
      if (typeof handle !== "string") { reply(400); return }
      if (route === "/catalog/session/timeline") {
        const continuation = (body as { continuation?: unknown }).continuation
        if (continuation !== undefined && typeof continuation !== "string") { reply(400); return }
        // The journal verifies and serializes in one synchronous block and hands
        // `replyJSON` the final bytes in that same turn; nothing here may sit between.
        if (!options?.journal) { replyJSON(UNAVAILABLE_BODY); return }
        await options.journal.respond(handle, continuation, replyJSON)
        return
      }
      if (route === "/catalog/session/entry") {
        const entry = (body as { entry?: unknown }).entry
        if (typeof entry !== "string") { reply(400); return }
        // As for the timeline: the owner verifies and serializes in one synchronous block and hands over the final bytes.
        if (!options?.journal) { replyJSON(UNAVAILABLE_BODY); return }
        await options.journal.entry(handle, entry, replyJSON)
        return
      }
      if (route === "/catalog/session/statistics") {
        // As for the timeline: the owner verifies and serializes in one synchronous block and hands over the final bytes.
        if (!options?.journal) { replyJSON(UNAVAILABLE_BODY); return }
        await options.journal.statistics(handle, replyJSON)
        return
      }
      if (route === "/catalog/session/actions") {
        const continuation = (body as { continuation?: unknown }).continuation
        if (continuation !== undefined && typeof continuation !== "string") { reply(400); return }
        // Built and serialized in one synchronous call; nothing may sit between it and the response.
        replyJSON(options?.actions ? options.actions.list(handle, continuation) : UNAVAILABLE_BODY)
        return
      }
      if (route === "/catalog/session/plan") {
        const action = (body as { action?: unknown }).action
        if (typeof action !== "string") { reply(400); return }
        // Reporting Sessions' admission is read first; the Plan is then built and handed over in one synchronous block.
        if (!options?.actions) { replyJSON(UNAVAILABLE_BODY); return }
        await options.actions.plan(handle, action, replyJSON)
        return
      }
      const selected = await catalog.select(handle)
      reply(200, selected === "unavailable" || !catalog.live() ? unavailable : { status: "ok", ...selected })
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
