import { createServer, type Server } from "node:http"
import { randomBytes } from "node:crypto"

const pairingPage = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Loom local history</title></head>
<body><main><h1>Loom local history</h1>
<p>Pairing is unavailable: trusted desktop confirmation is not supported by this installation.</p>
<button type="button" disabled>Pair</button>
<p>Catalog unavailable.</p></main></body></html>`

// Fulfillment, including false after abort, acknowledges that the prompt has
// stopped and released its resources. Rejection or non-settlement cannot
// establish shutdown, so the slot remains unavailable until listener disposal.
// A future desktop adapter must fulfill only after its process has exited.
type Confirmation = (request: { comparison: string; origin: string; signal: AbortSignal }) => Promise<boolean>

export async function startDashboardListener(port: number, options?: { confirm?: Confirmation; now?: () => number }): Promise<{ address: Server["address"]; close(): Promise<void> } | undefined> {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Dashboard port must be an integer from 1 to 65535")
  const origin = `http://127.0.0.1:${port}`
  const now = options?.now ?? (() => performance.now())
  let pending: { challenge: string; comparison: string; expires: number } | undefined
  let prompt: AbortController | undefined
  let closed = false
  let lastIssue = -Infinity
  const tokens = new Map<string, number>()
  const server = createServer(async (request, response) => {
    const headers = {
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
      "X-Content-Type-Options": "nosniff",
    }
    const hostHeaders = request.rawHeaders.filter((_, index) => index % 2 === 0 && request.rawHeaders[index]?.toLowerCase() === "host")
    const local = request.socket.remoteAddress === "127.0.0.1" && hostHeaders.length === 1 &&
      request.headers.host === `127.0.0.1:${port}`
    if (local && request.method === "GET" && request.url === "/") {
      response.writeHead(200, { ...headers, "Content-Type": "text/html; charset=utf-8" })
      response.end(pairingPage)
      return
    }
    const originHeaders = request.rawHeaders.filter((_, index) => index % 2 === 0 && request.rawHeaders[index]?.toLowerCase() === "origin")
    if (!local || closed || request.method !== "POST" || originHeaders.length !== 1 ||
        request.headers.origin !== origin || request.headers["content-type"] !== "application/json" ||
        request.headers["x-loom-pairing"] !== "1") {
      response.writeHead(404, headers)
      response.end()
      return
    }
    const reply = (status: number, data?: object) => {
      if (response.destroyed || closed) return
      response.writeHead(status, { ...headers, "Content-Type": "application/json" })
      response.end(data ? JSON.stringify(data) : "{}")
    }
    let text = ""
    try {
      for await (const chunk of request) {
        text += chunk.toString()
        if (text.length > 1024) { reply(413); return }
      }
      const body: unknown = JSON.parse(text)
      if (!body || typeof body !== "object" || Array.isArray(body)) { reply(400); return }
      if (request.url === "/pair/challenge") {
        if (!options?.confirm) { reply(503); return }
        if (prompt || (pending && pending.expires > now()) || now() - lastIssue < 1000) { reply(429); return }
        lastIssue = now()
        pending = { challenge: randomBytes(32).toString("hex"), comparison: randomBytes(8).toString("hex"), expires: now() + 60_000 }
        reply(200, { challenge: pending.challenge, comparison: pending.comparison })
        return
      }
      if (request.url === "/pair/confirm") {
        const current = pending
        if (!current || current.expires <= now() || !("challenge" in body) || body.challenge !== current.challenge || prompt || !options?.confirm) {
          reply(403); return
        }
        const confirm = options.confirm
        pending = undefined
        const controller = new AbortController()
        prompt = controller
        const abort = () => { controller.abort(); if (closed) response.destroy() }
        response.once("close", abort)
        const timer = setTimeout(abort, Math.max(0, current.expires - now()))
        try {
          const confirmation = Promise.resolve().then(() => controller.signal.aborted
            ? false
            : confirm({ comparison: current.comparison, origin, signal: controller.signal }))
            .then(result => {
              if (prompt === controller) prompt = undefined
              return result
            })
          const approved = await Promise.race([
            confirmation,
            new Promise<false>(resolve => controller.signal.addEventListener("abort", () => resolve(false), { once: true })),
          ])
          if (closed) { response.destroy(); return }
          if (!approved || controller.signal.aborted || closed || response.destroyed || now() >= current.expires) { reply(403); return }
          for (const [key, expiry] of tokens) if (expiry <= now()) tokens.delete(key)
          if (tokens.size >= 32) { reply(429); return }
          const token = randomBytes(32).toString("hex")
          tokens.set(token, now() + 8 * 60 * 60_000)
          reply(200, { token })
        } finally {
          clearTimeout(timer)
          response.off("close", abort)
        }
        return
      }
      const authorization = request.headers.authorization
      const authorizationHeaders = request.rawHeaders.filter((_, index) => index % 2 === 0 && request.rawHeaders[index]?.toLowerCase() === "authorization")
      const token = authorizationHeaders.length === 1 && authorization && /^Bearer [a-f0-9]{64}$/.test(authorization)
        ? authorization.slice(7) : ""
      const expires = tokens.get(token)
      if (!expires || expires <= now()) { tokens.delete(token); reply(403); return }
      if (request.url === "/pair/status") { reply(200, { paired: true, catalog: "unavailable" }); return }
      if (request.url === "/pair/disconnect") { tokens.delete(token); reply(200); return }
      reply(404)
    } catch {
      reply(400)
    }
  })
  const started = await new Promise<boolean>((resolve, reject) => {
    const onError = (error: NodeJS.ErrnoException) => {
      if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") resolve(false)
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
        pending = undefined
        tokens.clear()
        prompt?.abort()
        closing = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
      }
      return closing
    },
  }
}
