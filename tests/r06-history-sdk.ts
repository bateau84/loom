// Read only the installed public Promise export, not an internal module.
import { createRequire } from "node:module"
import { realpath, readFile } from "node:fs/promises"
import { join, resolve, relative, isAbsolute } from "node:path"
import { pathToFileURL } from "node:url"
import { createHash } from "node:crypto"
const input = await Bun.stdin.json()
const root = await realpath(join(input.sdkRoot, "node_modules/@opencode/client"))
const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8"))
if (manifest.name !== "@opencode/client" || manifest.version !== "2.4.2") throw new Error("Wrong installed SDK")
const exported = manifest.exports?.["."]
const target = typeof exported === "string" ? exported : exported?.import
if (typeof target !== "string" || !target.startsWith("./")) throw new Error("Missing public ESM root export")
const entry = await realpath(resolve(root, target))
const rel = relative(root, entry)
if (!rel || rel === ".." || rel.startsWith("../") || isAbsolute(rel)) throw new Error("Public export escapes installed package")
const { OpenCode } = await import(pathToFileURL(entry).href)
if (typeof OpenCode?.make !== "function") throw new Error("Missing public OpenCode.make")
if (input.operation === "inspect") {
  let requireResolution
  try { requireResolution = { path: createRequire(join(input.sdkRoot, "package.json")).resolve("@opencode/client") } }
  catch (error) { requireResolution = { error: String(error) } }
  const client = OpenCode.make({ baseUrl: "http://127.0.0.1:1" })
  const methods = { context: typeof client.session.context, get: typeof client.session.message.get, list: typeof client.message.list }
  if (Object.values(methods).some(value => value !== "function")) throw new Error("Missing public SDK method")
  console.log(JSON.stringify({ name: manifest.name, version: manifest.version, exports: manifest.exports,
    entry: rel, sha256: createHash("sha256").update(await readFile(entry)).digest("hex"), requireResolution, methods }))
} else {
  if (!/^http:\/\/(127\.0\.0\.1|\[::1\]):\d+$/.test(input.url)) throw new Error("Private host required")
  const client = OpenCode.make({ baseUrl: input.url, headers: { Authorization: "Basic " + input.authorization } })
  const sessionID = input.sessionID
  const value = input.operation === "context" ? await client.session.context({ sessionID })
    : input.operation === "get" ? await client.session.message.get({ sessionID, messageID: input.messageID })
    : input.operation === "list" ? await client.message.list({ sessionID, limit: 200, ...(input.cursor ? { cursor: input.cursor } : { order: "asc" }) })
    : (() => { throw new Error("Unknown SDK read operation") })()
  console.log(JSON.stringify(value))
}
