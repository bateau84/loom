import { test, expect, spyOn } from "bun:test"
import type { PlacementStarter } from "../src/dashboard-placement.js"
import { createLoomCore } from "../src/plugin.js"
import type { SessionActions } from "../src/session-actions.js"
import type { SessionCatalog } from "../src/session-catalog.js"
import { UNAVAILABLE_BODY, type SessionJournal } from "../src/session-journal.js"
import { admitAllPlacement, coreWithPlacement } from "./helpers/placement.js"
import { registeredLoom } from "./helpers/registered-loom.js"

// ADR-011 wiring in the REAL core setup closure (the host's Session API is the only fixture): one placement source reaches the
// catalog, the journal and the Plan route, is disposed with the owner, and the PRODUCTION source fails closed outside a qualified host.
// No database, no host process and no file is opened: the production binder stops at the process's own command line.

const pageOf = (data: unknown[], next: string | null = null) => ({ data, cursor: { next } })
type Owner = { dashboardCatalog: SessionCatalog; dashboardJournal: SessionJournal; dashboardActions: SessionActions }
/** A native Session as the host returns it, with the facts section 6 compares. */
const native = (directory: string, id: string) => ({ id, projectID: "tool-help", location: { directory }, title: `title of ${id}`, time: { created: 1, updated: 100 } })
const send = async (call: (send: (json: string) => void) => Promise<void>) => { const out: string[] = []; await call(json => out.push(json)); return out }

async function owner(core: ReturnType<typeof createLoomCore>) {
  const f = await registeredLoom([], { core, versionedHost: true, hostVersion: "2.5.1" })
  for (const id of ["ses_a", "ses_b"]) f.sessions.set(id, native(f.directory, id))
  f.nativePages.set("", pageOf([...f.sessions.values()]))
  return { f, owner: f.cleanup as unknown as Owner }
}

test("the owner's placement source decides the catalog, the journal and the Plan route, and is disposed with the owner", async () => {
  const { core, placement } = coreWithPlacement()
  const { f, owner: o } = await owner(core)
  const page = await o.dashboardCatalog.page()
  if (page === "unavailable") throw new Error("catalog unavailable")
  expect(page.rows.map(row => row.title)).toEqual(["title of ses_a", "title of ses_b"])
  expect(placement.state.calls).toEqual([["ses_a", "ses_b"]]) // One snapshot for the one native page.
  const [a, b] = page.rows.map(row => row.handle) as [string, string]
  // The source is refused for one Session: it is only missing from the next page, and its handle no longer selects.
  placement.state.refused.add("ses_b")
  expect((await o.dashboardCatalog.page() as { rows: unknown[] }).rows).toHaveLength(1)
  expect(await o.dashboardCatalog.select(b)).toBe("unavailable")
  expect(await o.dashboardCatalog.select(a)).toEqual({ title: "title of ses_a" })
  // The source cannot answer: catalog and select are unavailable, and so is the journal, which has no witnessed rows to fall back to.
  placement.state.refused.clear(); placement.state.unavailable = true
  expect(await o.dashboardCatalog.page()).toBe("unavailable")
  expect(await o.dashboardCatalog.select(a)).toBe("unavailable")
  expect(await send(out => o.dashboardJournal.respond(a, undefined, out))).toEqual([UNAVAILABLE_BODY])
  expect(await send(out => o.dashboardJournal.statistics(a, out))).toEqual([UNAVAILABLE_BODY])
  // An issued handle's Actions list asks nothing of the source (ADR-006, open question O2): it is released as before.
  const before = placement.state.calls.length
  expect(JSON.parse(o.dashboardActions.list(a))).toMatchObject({ session: { handle: a }, actions: [], continuation: null })
  expect(placement.state.calls).toHaveLength(before)
  placement.state.unavailable = false
  expect(JSON.parse((await send(out => o.dashboardJournal.respond(a, undefined, out)))[0]!)).toMatchObject({ scope: "retained", facts: [] })
  // The owner stops: the source is disposed once, first, and every route is the unavailable answer.
  expect(placement.state.disposed).toBe(0)
  await f.close()
  expect(placement.state.disposed).toBe(1)
  expect(await o.dashboardCatalog.page()).toBe("unavailable")
  expect(await send(out => o.dashboardJournal.respond(a, undefined, out))).toEqual([UNAVAILABLE_BODY])
})

test("the owner gives the placement source the host's own version and channel labels, untouched, and nothing else of the host", async () => {
  for (const [hostVersion, hostChannel] of [["2.5.1", "latest"], ["2.6.1", "latest"], ["2.6.1", "beta"], ["2.6.0", undefined]] as const) {
    const owners: Array<Parameters<PlacementStarter>[0]> = []
    const core = createLoomCore(undefined, undefined, starting => { owners.push(starting); return { check: admitAllPlacement, dispose() {} } })
    const f = await registeredLoom([], { core, versionedHost: true, hostVersion, ...(hostChannel !== undefined && { hostChannel }) })
    try {
      expect(owners).toHaveLength(1)
      expect(owners[0]!.app).toEqual({ version: hostVersion, channel: hostChannel })
      // F4 (ARS-025 section 12.1, deliberate update): `bound` is always offered; it fills the bridge's reader slot and is the only addition. Nothing else of the host is passed.
      expect(Object.keys(owners[0]!).sort()).toEqual(["app", "bound", "lifetime", "projectID", "report", "workspaceID"])
      expect(typeof owners[0]!.bound).toBe("function")
    } finally { await f.close() }
  }
})

test("the production source is the default, never binds in a process that is not a qualified stdio host, and so releases nothing", async () => {
  const warnings = spyOn(console, "warn").mockImplementation(() => {})
  try {
    const { f, owner: o } = await owner(createLoomCore())
    await new Promise<void>(resolve => setTimeout(resolve, 0)) // The binder settles on its own, off the setup path.
    // Complete native records for Sessions that ARE in scope: the only thing missing is a bound placement source.
    expect(await o.dashboardCatalog.page()).toBe("unavailable")
    expect(await o.dashboardCatalog.select("a".repeat(64))).toBe("unavailable")
    expect(await send(out => o.dashboardJournal.respond("a".repeat(64), undefined, out))).toEqual([UNAVAILABLE_BODY])
    const messages = warnings.mock.calls.map(call => String(call[0]))
    expect(messages.some(message => /^Loom: Dashboard placement admission is not supported here \([a-z-]+\)$/.test(message))).toBe(true)
    expect(messages.some(message => /^Loom: Dashboard placement admission unavailable \([a-z-]+\)$/.test(message))).toBe(true)
    for (const message of messages.filter(message => message.includes("placement"))) expect(message).not.toMatch(/ses_|title of|tool-help|\/tmp|\/home/)
    await f.close()
  } finally { warnings.mockRestore() }
})
