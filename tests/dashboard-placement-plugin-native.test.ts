import { test, expect, spyOn } from "bun:test"
import type { PlacementStarter } from "../src/dashboard-placement.js"
import type { DashboardRoutes } from "../src/dashboard-routes.js"
import { createLoomCore } from "../src/plugin.js"
import { UNAVAILABLE_BODY } from "../src/session-journal.js"
import { admitAllPlacement, FAKE_STATUS } from "./helpers/placement.js"
import { registeredLoom } from "./helpers/registered-loom.js"
import { openRouteAssembly } from "./helpers/route-assembly-world.js"

// ADR-011 wiring in the REAL core setup closure (the host's Session API is the only fixture): one placement source reaches the
// rail, select, the Timeline, statistics and the Actions and Plan routes of the one route table (ARS-025 section 12), is disposed with the owner,
// and the PRODUCTION source fails closed outside a qualified host.
// No database, no host process and no file is opened: the production binder stops at the process's own command line.

const pageOf = (data: unknown[], next: string | null = null) => ({ data, cursor: { next } })
/** A native Session as the host returns it, with the facts section 6 compares. */
const native = (directory: string, id: string) => ({ id, projectID: "tool-help", location: { directory }, title: `title of ${id}`, time: { created: 1, updated: 100 } })
const send = async (call: (send: (json: string) => void) => Promise<void>) => { const out: string[] = []; await call(json => out.push(json)); return out }

async function owner(core: ReturnType<typeof createLoomCore>) {
  const f = await registeredLoom([], { core, versionedHost: true, hostVersion: "2.5.1" })
  for (const id of ["ses_a", "ses_b"]) f.sessions.set(id, native(f.directory, id))
  f.nativePages.set("", pageOf([...f.sessions.values()]))
  const routes: DashboardRoutes | undefined = f.cleanup.dashboardRoutes
  if (routes === undefined) throw new Error("the plugin composed no dashboard routes")
  /** Each route's one answer, as the listener hands it to the browser. */
  const answer = async (call: (send: (json: string) => void) => Promise<void>) => { const out = await send(call); if (out.length !== 1) throw new Error(`${out.length} answers`); return JSON.parse(out[0]!) }
  return { f, routes, answer }
}

test("the owner's placement source decides the rail, select, the Timeline, statistics and the Actions route, and is disposed with the owner", async () => {
  // The placement source is the production settle continuation over a scripted reader (the host's database): the owners exist only once it has bound.
  const w = await openRouteAssembly({ hostVersion: "2.5.1" })
  let closed = false
  const close = async () => { if (!closed) { closed = true; await w.close() } }
  const warnings = spyOn(console, "warn").mockImplementation(() => {})
  try {
    const { reader, routes } = w
    const answer = async (call: (send: (json: string) => void) => Promise<void>) => { const out = await send(call); if (out.length !== 1) throw new Error(`${out.length} answers`); return JSON.parse(out[0]!) }
    const rail = () => answer(out => routes.rail(undefined, out))
    const select = (handle: string) => answer(out => routes.select(handle, out))
    for (const id of ["ses_a", "ses_b"]) w.session({ id, created: 1, title: `title of ${id}`, updated: 100 })
    const page = await rail()
    expect(page.rows.map((row: { title: string }) => row.title)).toEqual(["title of ses_a", "title of ses_b"])
    expect(reader.reads).toEqual([["ses_a", "ses_b"]]) // One snapshot for the one native page.
    const [a, b] = page.rows.map((row: { handle: string }) => row.handle) as [string, string]
    // The source is refused for one Session (placed elsewhere): it is only missing from the next page, and its handle no longer selects.
    reader.placed.add("ses_b")
    expect((await rail()).rows).toHaveLength(1)
    expect(await select(b)).toEqual({ status: "unavailable" })
    expect(await select(a)).toEqual({ status: "ok", title: "title of ses_a" })
    // The source cannot answer (a busy read, which does not latch): the rail and select are unavailable, and so is the Timeline, which has no witnessed rows to fall back to.
    reader.placed.clear(); reader.unavailable = true
    expect(await rail()).toEqual({ status: "unavailable" })
    expect(await select(a)).toEqual({ status: "unavailable" })
    expect(await send(out => routes.timeline(a, undefined, out))).toEqual([UNAVAILABLE_BODY])
    expect(await send(out => routes.statistics(a, out))).toEqual([UNAVAILABLE_BODY])
    // A source that is merely unavailable is not a latch: nothing is reported for it, however often it is asked (no transient noise).
    expect(warnings.mock.calls).toEqual([])
    // An issued handle's Actions list asks nothing of the source (ADR-006, open question O2): it is released as before.
    const before = reader.reads.length
    expect(JSON.parse(routes.actions(a, undefined))).toMatchObject({ session: { handle: a }, actions: [], continuation: null })
    expect(reader.reads).toHaveLength(before)
    reader.unavailable = false
    expect(await answer(out => routes.timeline(a, undefined, out))).toMatchObject({ scope: "retained", occurrences: [] })
    // The owner stops: the source is disposed once, first, and every route is the unavailable answer.
    expect(reader.disposed).toBe(0)
    await close()
    expect(reader.disposed).toBe(1)
    expect(await rail()).toEqual({ status: "unavailable" })
    expect(await send(out => routes.timeline(a, undefined, out))).toEqual([UNAVAILABLE_BODY])
    // ARS-026 section 4.2 (deliberate update): the change into `stopped` is the one warning line of the disposal; a disposed source reports nothing more.
    expect(warnings.mock.calls).toEqual([["Loom: dashboard stopped: none (none); OpenCode 2.5.1 channel latest"]])
  } finally { warnings.mockRestore(); await close() }
})

test("a latch of the bound reader is reported once, through the plugin, with the reader's own fixed code and nothing of a Session", async () => {
  // ADR-011 section 4, "Complete latch set": a close that failed latches the source and a fixed reason code is reported.
  const w = await openRouteAssembly({ hostVersion: "2.5.1" })
  const warnings = spyOn(console, "warn").mockImplementation(() => {})
  try {
    for (const id of ["ses_a", "ses_b"]) w.session({ id, created: 1, title: `title of ${id}`, updated: 100 })
    const rail = async () => { const out = await send(emit => w.routes.rail(undefined, emit)); return JSON.parse(out[0]!) }
    expect((await rail()).rows).toHaveLength(2)
    expect(warnings.mock.calls).toEqual([])
    w.reader.latch = "close-failed"
    for (let i = 0; i < 3; i++) expect(await rail()).toEqual({ status: "unavailable" })
    expect(warnings.mock.calls.map(call => String(call[0]))).toEqual(["Loom: Dashboard placement admission unavailable (close-failed)"])
    expect(JSON.stringify(warnings.mock.calls)).not.toMatch(/ses_|title of|tool-help|\/tmp|\/home/)
  } finally { warnings.mockRestore(); await w.close() }
})

// A reader whose engine probe failed is bound already latched, with the original fixed reason in `engine.failure`, and every read of it says only "latched".
const PLACEMENT_LINE = /Dashboard placement admission/
const said = (warnings: { mock: { calls: unknown[][] } }) => warnings.mock.calls.map(call => String(call[0])).filter(message => PLACEMENT_LINE.test(message))
const NO_LEAK = /ses_|title of|tool-help|\/tmp|\/home|CANARY/

test("a reader bound already latched is reported once, at binding, with its original code; empty and later requests, and the bridge's own 'latched', add nothing", async () => {
  const warnings = spyOn(console, "warn").mockImplementation(() => {})
  let world: Awaited<ReturnType<typeof openRouteAssembly>> | undefined
  try {
    world = await openRouteAssembly({ hostVersion: "2.5.1", latchedAtStart: "close-failed" })
    const w = world
    const rail = async () => JSON.parse((await send(out => w.routes.rail(undefined, out)))[0]!)
    const line = "Loom: Dashboard placement admission unavailable (close-failed)"
    // At binding, before any request.
    expect(said(warnings)).toEqual([line])
    // Empty requests never read the reader.
    for (let i = 0; i < 3; i++) expect(await rail()).toEqual({ status: "unavailable" })
    expect(w.reader.reads).toEqual([])
    expect(said(warnings)).toEqual([line])
    // A request that names Sessions does read it, and it answers "latched": the bridge's own latch report is the same line's second saying, so it is not said.
    for (const id of ["ses_a", "ses_b"]) w.session({ id, created: 1, title: `title of ${id}`, updated: 100 })
    for (let i = 0; i < 3; i++) expect(await rail()).toEqual({ status: "unavailable" })
    expect(w.reader.reads.length).toBeGreaterThan(0)
    expect(said(warnings)).toEqual([line])
    // Disposal says nothing more.
    await w.close(); world = undefined
    expect(said(warnings)).toEqual([line])
    expect(JSON.stringify(warnings.mock.calls)).not.toMatch(NO_LEAK)
  } finally { warnings.mockRestore(); await world?.close() }
})

test("a reader latched at birth with a value that is not a closed reason word is said as internal-error, and a reader that is not latched, or only unavailable, says nothing at binding", async () => {
  const warnings = spyOn(console, "warn").mockImplementation(() => {})
  try {
    const odd = await openRouteAssembly({ hostVersion: "2.5.1", latchedAtStart: "CANARY_/home/secret/ses_leak" })
    try { expect(said(warnings)).toEqual(["Loom: Dashboard placement admission unavailable (internal-error)"]) } finally { await odd.close() }
    warnings.mockClear()
    const clean = await openRouteAssembly({ hostVersion: "2.5.1" })
    try {
      clean.reader.unavailable = true
      // Nothing to place needs only a source that is ready, and it is: an empty page, with no read and no line.
      for (let i = 0; i < 2; i++) expect(JSON.parse((await send(out => clean.routes.rail(undefined, out)))[0]!)).toMatchObject({ status: "ok", empty: true })
      clean.session({ id: "ses_a", created: 1, title: "title of ses_a", updated: 100 })
      for (let i = 0; i < 2; i++) expect(JSON.parse((await send(out => clean.routes.rail(undefined, out)))[0]!)).toEqual({ status: "unavailable" })
      expect(said(warnings)).toEqual([])
    } finally { await clean.close() }
    expect(JSON.stringify(warnings.mock.calls)).not.toMatch(NO_LEAK)
  } finally { warnings.mockRestore() }
})

test("the owner gives the placement source the host's own version and channel labels and its location, untouched, and nothing else of the host", async () => {
  for (const [hostVersion, hostChannel] of [["2.5.1", "latest"], ["2.6.1", "latest"], ["2.6.1", "beta"], ["2.6.4", "latest"], ["9.9.9", "local"], ["2.6.0", undefined]] as const) {
    const owners: Array<Parameters<PlacementStarter>[0]> = []
    const core = createLoomCore(undefined, undefined, starting => { owners.push(starting); return { check: admitAllPlacement, dispose() {}, status: () => FAKE_STATUS, contradiction() {} } })
    const f = await registeredLoom([], { core, versionedHost: true, hostVersion, ...(hostChannel !== undefined && { hostChannel }) })
    try {
      expect(owners).toHaveLength(1)
      expect(owners[0]!.app).toEqual({ version: hostVersion, channel: hostChannel })
      // F4 (ARS-025 section 12.1, deliberate update): `bound` is always offered; it fills the bridge's reader slot. ARS-026 E2 (deliberate update): the host's whole
      // `ctx.location` replaces its `workspaceID`, so the reader can refuse any other set workspace-like key. Nothing else of the host is passed.
      expect(Object.keys(owners[0]!).sort()).toEqual(["app", "bound", "lifetime", "location", "projectID", "report"])
      expect(owners[0]!.location).toMatchObject({ directory: expect.any(String), project: { id: expect.any(String) } })
      expect(typeof owners[0]!.bound).toBe("function")
    } finally { await f.close() }
  }
})

test("the production source is the default, never binds in a process that is not a qualified stdio host, and so releases nothing", async () => {
  const warnings = spyOn(console, "warn").mockImplementation(() => {})
  let closing: (() => Promise<void>) | undefined
  try {
    const { f, routes, answer } = await owner(createLoomCore())
    closing = () => f.close()
    await new Promise<void>(resolve => setTimeout(resolve, 0)) // The binder settles on its own, off the setup path.
    // Complete native records for Sessions that ARE in scope: the only thing missing is a bound placement source.
    expect(await answer(out => routes.rail(undefined, out))).toEqual({ status: "unavailable" })
    expect(await answer(out => routes.select("a".repeat(64), out))).toEqual({ status: "unavailable" })
    expect(await send(out => routes.timeline("a".repeat(64), undefined, out))).toEqual([UNAVAILABLE_BODY])
    const messages = warnings.mock.calls.map(call => String(call[0]))
    // ARS-026 section 4.2: the one warning line of the change into `unsupported`. A test runner is not `--stdio`-launched, so E4 is the element that fails.
    expect(messages.filter(message => message.startsWith("Loom: dashboard "))).toEqual([expect.stringMatching(/^Loom: dashboard unsupported: unsupported-launch \(launch\); OpenCode \S+ channel \S+$/)])
    // ARS-025 section 12.1: the owners exist only once the reader has bound, so no route asks a source that never bound, and no "unavailable" code is reported for it.
    // (A latch of a bound reader is reported by the roots source bridge: the second test here, and `roots-source-bridge-native`.)
    expect(messages.some(message => /admission unavailable/.test(message))).toBe(false)
    for (const message of messages.filter(message => message.includes("placement"))) expect(message).not.toMatch(/ses_|title of|tool-help|\/tmp|\/home/)
  } finally { warnings.mockRestore(); await closing?.() }
})

test("loom_agents carries the placement source's compatibility status as the last key of its result, and the status route serves the same object (ARS-026 sections 3.1, 3.2)", async () => {
  const statuses = [FAKE_STATUS, { ...FAKE_STATUS, state: "degraded" as const, reason: "busy", consecutive_failures: 2 }]
  let current = 0
  const core = createLoomCore(undefined, undefined, () => ({ check: admitAllPlacement, dispose() {}, status: () => statuses[current]!, contradiction() {} }) as unknown as ReturnType<PlacementStarter>)
  const { f, routes } = await owner(core)
  try {
    for (const index of [0, 1]) {
      current = index
      const result = (await f.invoke("agents", {})).result
      expect(Object.keys(result).at(-1)).toBe("dashboard")
      expect(result.dashboard).toEqual(statuses[index])
      expect(JSON.parse(routes.status())).toEqual(statuses[index])
      expect(Object.keys(JSON.parse(routes.status()))).toEqual(["state", "reason", "element", "found", "consecutive_failures", "host"])
    }
  } finally { await f.close() }
})
