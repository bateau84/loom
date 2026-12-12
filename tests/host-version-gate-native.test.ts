import { expect, test } from "bun:test"
import { QUALIFIED_OPENCODE_HOST } from "../src/host-version.js"
import { nativeLedgerReadAuthority, type NativeLedgerReadOwner } from "../src/semantic-native-read.js"
import { SemanticReaderUnavailable } from "../src/semantic-reader.js"

// Exactly one qualified host; earlier and neighbouring versions fail closed.
test("the qualified OpenCode host is exactly 2.5.1 and separate from the plugin SDK", async () => {
  expect(QUALIFIED_OPENCODE_HOST).toBe("2.5.1")
  const pkg = await Bun.file(new URL("../package.json", import.meta.url)).json()
  expect(pkg.dependencies["@opencode/plugin"]).toBe("2.4.2")
})

function attempt(version: unknown) {
  const ctx = { app: { version } } as any
  const tc = { sessionID: "s", agent: "a", messageID: "m", id: "c", signal: new AbortController().signal }
  const deployment = { project_id: "p", workspace_id: null, directory: "/x", state_path: "/x/s" } as any
  return () => nativeLedgerReadAuthority(ctx, tc, {} as any, deployment, { instance: "i" } as any,
    {} as NativeLedgerReadOwner, new AbortController().signal)
}

test("native ledger read refuses every unqualified host version before composition", () => {
  for (const version of ["2.4.2", "2.5.0", "2.5.1-dev", "2.5.2", "", undefined])
    expect(attempt(version)).toThrow(SemanticReaderUnavailable)
  expect(attempt(QUALIFIED_OPENCODE_HOST)()).toHaveProperty("authority")
})
