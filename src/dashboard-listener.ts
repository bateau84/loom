import { createServer, type Server } from "node:http"

// Until a viewer is authorized, every request receives the same empty response.
export async function startDashboardListener(port: number): Promise<{ address: Server["address"]; close(): Promise<void> } | undefined> {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Dashboard port must be an integer from 1 to 65535")
  const server = createServer((_request, response) => {
    response.writeHead(404, { "Cache-Control": "no-store" })
    response.end()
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
    close: () => closing ??= new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
  }
}
