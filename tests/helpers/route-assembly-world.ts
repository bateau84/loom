import { createServer } from "node:net"
import { Database } from "bun:sqlite"
import { readdirSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { CATALOG_HEADER, startDashboardListener } from "../../src/dashboard-listener.js"
import type { DashboardRoutes } from "../../src/dashboard-routes.js"
import { placementAdmissionOver, type PlacementStarter } from "../../src/dashboard-placement.js"
import { createLoomCore } from "../../src/plugin.js"
import type { PlacementBinding, PlacementResult, PlacementRow, SharedReader } from "../../src/placement-reader.js"
import { registeredLoom } from "./registered-loom.js"

// The assembled dashboard: the REAL core setup closure (`createLoomCore`: Store, witness, hooks, Loom tools, the one registry, bridge, inventory, entry codec,
// history and every route owner of ARS-025 section 12) served by the REAL listener, and the real page. Only what the host owns is scripted: the native Session
// API (the simulated host of `registered-loom.ts`: `session.get` and `session.list`) and the placement reader's rows (the host database), which the production
// settle continuation (`placementAdmissionOver`) offers to the composition exactly as it offers the real reader. Nothing is translated: the listener's bytes are
// what a browser receives.

export const PROJECT = "tool-help" // the simulated host's project
const config = "agents:\n  author:\n    roles: [implementation]\n  investigator:\n    roles: [research]\ninstructions: {enabled: false}\nledger: {capture: automatic}\nlearning: {incremental: false}\n"

async function freePort() {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  return port
}

/** One native Session as the simulated host returns it (list rows and `get` alike). */
export type NativeSpec = { id: string; created: number; parentID?: string; title?: string; moved?: boolean; updated?: number; fork?: boolean
  /** Another project, written to the native record and to the placement row alike. */
  projectID?: string
  /** An absolute location, written to the native record and to the placement row alike (an alias or a foreign location). */
  directory?: string
  /** A workspace on the native record only. */
  workspaceID?: string
  /** A workspace on the placement row only (the database says the Session has one). */
  rowWorkspace?: boolean
  /** The time the Session was archived. */
  archived?: number
  /** The placement row's `executionDirectory` column (ADR-011 amendment): `0` says its Location directory is where it runs, which is what lets the rail group it by directory. Absent: no column, so `unknown`. */
  executionDirectory?: 0 | 1 }

export async function openRouteAssembly(options: { bind?: "reader" | "never"; /** `null`: no `ctx.app.version`. */ hostVersion?: string | null; skills?: any[]; directory?: string; config?: string
  /** The reader binds ALREADY latched, with this as its original `engine.failure` (a failed probe at birth); every read of it then says "latched". */
  latchedAtStart?: string } = {}) {
  const natives = new Map<string, NativeSpec>()
  /** Everything the placement reader (the host's database) was asked, so a test can say what it did NOT do. */
  const reader = { reads: [] as string[][], lookups: 0, recipients: 0, placed: new Set<string>(), unavailable: false, disposed: 0, latch: undefined as string | undefined }
  let directory = ""
  const record = (spec: NativeSpec) => ({
    id: spec.id, projectID: spec.projectID ?? PROJECT, ...(spec.parentID === undefined ? {} : { parentID: spec.parentID }),
    location: { directory: spec.directory ?? (spec.moved ? "/elsewhere/not-this-instance" : directory), ...(spec.workspaceID === undefined ? {} : { workspaceID: spec.workspaceID }) },
    ...(spec.fork ? { fork: { sessionID: "ses_forked_from", boundary: "end" } } : {}),
    ...(spec.title === undefined ? {} : { title: spec.title }), time: { created: spec.created, updated: spec.updated ?? spec.created + 5, ...(spec.archived === undefined ? {} : { archived: spec.archived }) },
  })
  const placementOf = (ids: readonly string[]): PlacementResult => {
    reader.reads.push([...ids])
    if (options.latchedAtStart !== undefined) return { available: false, reason: "latched", latched: true, evidence: {} }
    if (reader.latch !== undefined) return { available: false, reason: reader.latch as never, latched: true, evidence: {} }
    if (reader.unavailable) return { available: false, reason: "busy", latched: false, evidence: {} }
    const rows: PlacementRow[] = ids.filter(id => natives.has(id) && !reader.placed.has(id)).map(id => {
      const spec = natives.get(id)!
      return { id, projectID: spec.projectID ?? PROJECT, workspaceType: spec.rowWorkspace ? "text" : "null", directory: spec.directory ?? (spec.moved ? "/elsewhere/not-this-instance" : directory), timeUpdated: spec.updated ?? spec.created + 5, ...(spec.executionDirectory === undefined ? {} : { executionDirectory: spec.executionDirectory }) }
    })
    return { available: true, rows, evidence: {} }
  }
  const scripted = {
    state: () => reader.disposed > 0 ? "disposed" : options.latchedAtStart === undefined ? "ready" : "latched",
    engine: options.latchedAtStart === undefined ? {} : Object.freeze({ failure: options.latchedAtStart }), dispose: () => { reader.disposed++ },
    read: (ids: readonly string[]) => placementOf(ids),
    readLookup: () => { reader.lookups++; throw new Error("the fingerprint lookup is disabled in this composition") },
    readRecipients: () => { reader.recipients++; throw new Error("the reported-recipient lookup is disabled in this composition") },
  } as unknown as SharedReader
  const starter: PlacementStarter = owner => options.bind === "never"
    ? placementAdmissionOver(() => new Promise(() => {}), owner)
    : placementAdmissionOver(async () => ({ bound: true, reader: scripted }) as PlacementBinding, owner)
  const core = createLoomCore(undefined, undefined, starter)
  const children = (parent: string | null) => [...natives.values()].filter(spec => (spec.parentID ?? null) === parent && !spec.moved).sort((a, b) => a.created - b.created)
  const f = await registeredLoom(options.skills ?? [], {
    core, versionedHost: true, hostVersion: options.hostVersion === undefined ? "2.5.1" : options.hostVersion, hostChannel: "latest", ...(options.directory === undefined ? {} : { directory: options.directory }),
    beforeSetup: async dir => { directory = dir; await writeFile(join(dir, ".loom.yaml"), options.config ?? config) },
    list: (query: { cursor?: string; parentID?: string | null }) => {
      if (query.cursor !== undefined) return { data: [], cursor: { next: null } }
      return { data: children(query.parentID ?? null).map(record), cursor: { next: null } }
    },
  })
  // `session.get` answers from the same table as the list.
  const sync = () => { for (const spec of natives.values()) f.sessions.set(spec.id, record(spec)) }
  const session = (spec: NativeSpec) => { natives.set(spec.id, spec); sync() }
  const routes = (f.cleanup as unknown as { dashboardRoutes: DashboardRoutes }).dashboardRoutes
  // The binder settles on its own, off the setup path.
  await new Promise<void>(resolve => setTimeout(resolve, 20))
  const port = await freePort()
  const listener = await startDashboardListener(port, routes)
  const origin = `http://127.0.0.1:${port}`
  const post = async (path: string, body: object | string) => {
    const response = await fetch(`${origin}${path}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", [CATALOG_HEADER]: "1" },
      body: typeof body === "string" ? body : JSON.stringify(body) })
    const text = await response.text()
    return { status: response.status, text, json: text ? JSON.parse(text) : undefined }
  }
  const page = async () => (await fetch(`${origin}/journal`)).text()
  /** One tool call through the host's own hooks, as a host drives them. */
  const call = async (sessionID: string, agent: string, id: string, tool = "shell", input: unknown = { command: "TOOL-INPUT-SECRET" }, status: "completed" | "error" = "completed") => {
    const event = { sessionID, agent, messageID: "m", id, tool, input }
    await f.hooks.get("execute.before")(event)
    await f.hooks.get("execute.after")(status === "completed" ? { ...event, status, result: { content: "Alpha body", output: "TOOL-OUTPUT-SECRET" } } : { ...event, status, error: { message: "OUTCOME-SECRET" } })
  }
  const claim = (sessionID: string, statement: string) => f.invoke("record", { operation: "add", kind: "claim", statement }, sessionID, "author")
  const ledgerTables = (): string[] => {
    const stack = [join(directory, "state")]
    while (stack.length) {
      const dir = stack.pop()!
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) stack.push(join(dir, entry.name))
        else if (entry.name === "ledger.sqlite") {
          const db = new Database(join(dir, entry.name), { readonly: true })
          try { return (db.query("SELECT name FROM sqlite_master").all() as Array<{ name: string }>).map(row => row.name) } finally { db.close() }
        }
      }
    }
    throw new Error("ledger not found")
  }
  const observationRows = (sessionID: string): Array<{ id: string; data: string }> => {
    const stack = [join(directory, "state")]
    while (stack.length) {
      const dir = stack.pop()!
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) stack.push(join(dir, entry.name))
        else if (entry.name === "ledger.sqlite") {
          const db = new Database(join(dir, entry.name), { readonly: true })
          try {
            return db.query("SELECT id,data FROM ledger WHERE session_id=? AND kind='observation' ORDER BY seq")
              .all(sessionID) as Array<{ id: string; data: string }>
          } finally { db.close() }
        }
      }
    }
    throw new Error("ledger not found")
  }
  const requestedSubagentRows = () => {
    const stack = [join(directory, "state")]
    while (stack.length) {
      const dir = stack.pop()!
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) stack.push(join(dir, entry.name))
        else if (entry.name === "ledger.sqlite") {
          const db = new Database(join(dir, entry.name), { readonly: true })
          try {
            return {
              requests: db.query("SELECT start_seq,start_id,requested_subagent FROM timeline_subagent_request ORDER BY start_seq").all(),
              observations: db.query("SELECT data FROM ledger WHERE kind='observation' AND json_extract(data,'$.data.phase')='started' ORDER BY seq").all(),
              finishes: db.query("SELECT data FROM ledger WHERE kind='observation' AND json_extract(data,'$.data.phase')='finished' ORDER BY seq").all(),
            }
          } finally { db.close() }
        }
      }
    }
    throw new Error("ledger not found")
  }
  return { f, routes, post, page, session, natives, reader, claim, call, ledgerTables, observationRows, requestedSubagentRows, origin, close: async () => { await listener?.close(); await f.close() } }
}
export type RouteAssembly = Awaited<ReturnType<typeof openRouteAssembly>>
