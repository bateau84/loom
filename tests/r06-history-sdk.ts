// Exact public client SDK reads; no private interfaces or transcript database access.
import { createRequire } from "node:module"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
const input = await Bun.stdin.json()
if (!/^http:\/\/(127\.0\.0\.1|\[::1\]):\d+$/.test(input.url)) throw new Error("Private host required")
const require = createRequire(join(input.sdkRoot, "package.json"))
const { OpenCode } = await import(pathToFileURL(require.resolve("@opencode/client")).href)
const client = OpenCode.make({ baseUrl: input.url, headers: { Authorization: "Basic " + input.authorization } })
const sessionID = input.sessionID
const value = input.operation === "context" ? await client.session.context({ sessionID })
  : input.operation === "get" ? await client.session.message.get({ sessionID, messageID: input.messageID })
  : await client.message.list({ sessionID, limit: 200, order: "asc" })
console.log(JSON.stringify(value))
