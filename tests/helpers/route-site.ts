import { setSystemTime } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { composeDashboardOwners, createDashboardRoutes, type DashboardRoutes } from "../../src/dashboard-routes.js"
import type { PlacementResult, PlacementRow, SharedReader } from "../../src/placement-reader.js"
import { createRootsSourceBridge } from "../../src/roots-source-bridge.js"
import { createSessionRegistry } from "../../src/session-registry.js"
import { SessionWitness } from "../../src/session-witness.js"
import { sqliteConnection } from "../../src/sqlite-connection.js"
import { Store } from "../../src/store.js"
import type { nativeInventory } from "./fake-native-inventory.js"

export const SITE_PROJECT = "tool-help"
/** The compatibility status this site's placement stand-in reports (ARS-026 section 3): a bound, available reader on a host labelled 2.6.4. */
export const SITE_STATUS = '{"state":"available","reason":null,"element":null,"found":null,"consecutive_failures":0,"host":{"version":"2.6.4","channel":"latest"}}'
export const SITE_DIRECTORY = "/site"

/**
 * The route table of ARS-025 section 12 over a REAL Store, ledger file, witness, registry and roots bridge, built by the SAME `composeDashboardOwners` and
 * `createDashboardRoutes` the plugin uses, so a route test cannot drift from the production composition. Only what the host owns is scripted: the native
 * Session API (the inventory's `list`, `read` and `isLocal`) and the placement reader's rows (the host database), which are the inventory's rows placed in this
 * instance's directory unless its placement fake refuses them. Both production capabilities are DISABLED exactly as in the plugin: no mark key (`key: null`,
 * `lend: undefined`, tracking off), so no fingerprint statement runs, and no reported-recipient reader.
 *
 * Facts are written through the witness's bound routes exactly as the plugin's hooks do, so every fact a route releases was admitted and re-verified by the
 * production code. `routes` is what the listener serves.
 */
export function routeSite(inventory: ReturnType<typeof nativeInventory>) {
  const dir = mkdtempSync(join(tmpdir(), "loom-route-site-"))
  const file = join(dir, "ledger.sqlite")
  const db = new Database(file)
  const sql = sqliteConnection(db)
  const store = new Store(sql)
  const witness = SessionWitness.start(store)
  const placementOf = (ids: readonly string[]): PlacementResult => {
    const { state } = inventory.placement
    // The placement fake's record of what each snapshot was asked, as `fakePlacement` keeps it, so a test can say what the route did and did not ask.
    if (ids.length > 0) { state.calls.push([...ids]); state.onCheck?.([...ids]) }
    if (state.unavailable || ids.some(id => state.unavailableFor.has(id))) return { available: false, reason: "busy", latched: false, evidence: {} }
    const rows: PlacementRow[] = ids.filter(id => inventory.state.rows.some(row => row.id === id)).map(id => {
      const row = inventory.state.rows.find(candidate => candidate.id === id)!
      // A row the fixture marks `local: false` is one the database does not admit for the rail (a placed Session): the roots read lists every project and directory now,
      // so the refusal that the path check used to make is placement's.
      return { id, projectID: SITE_PROJECT, workspaceType: row.local === false ? "wrk_other" : "null", directory: state.refused.has(id) ? "/elsewhere/not-this-instance" : (row.directory ?? SITE_DIRECTORY), timeUpdated: (row.created ?? 1) + 5 }
    })
    return { available: true, rows, evidence: {} }
  }
  const reader = { state: () => "ready", engine: {}, dispose: () => {}, read: placementOf,
    readLookup: () => { throw new Error("the fingerprint lookup is disabled in this composition") },
    readRecipients: () => { throw new Error("the reported-recipient lookup is disabled in this composition") } } as unknown as SharedReader
  /** A native record as the host returns it for placement: its project, its location (the instance's own unless the row names one) and `time.updated`, which the placement row must not be older than. */
  const placed = (record: any) => record && typeof record === "object" && typeof record.id === "string"
    ? { ...record, projectID: SITE_PROJECT, location: { directory: record.location?.directory ?? SITE_DIRECTORY }, time: { ...record.time, updated: (record.time?.created ?? 1) + 5 } } : record
  const placedPage = (page: any) => ({ ...page, data: Array.isArray(page?.data) ? page.data.map(placed) : page?.data })
  const bridge = createRootsSourceBridge({ reader: () => reader, projectID: SITE_PROJECT, store: sql, contain: () => store.containUnclosedTransaction(), key: () => null })
  const registry = createSessionRegistry({ signal: inventory.signal, ledgerBoundary: bridge.ledgerBoundary })
  const owners = composeDashboardOwners({
    project: SITE_PROJECT, signal: inventory.signal, registry, source: bridge.source, store, db: sql, witness, tracking: false, lend: () => undefined, reader: () => undefined,
    list: async query => placedPage(await inventory.list(query as Record<string, unknown>)), get: async id => placed(await inventory.read(id)), isLocal: inventory.isLocal,
    report: message => inventory.reports.push(message),
  })
  const routes: DashboardRoutes = createDashboardRoutes({ live: () => !inventory.signal.aborted && registry.live(), owners: () => owners, status: () => SITE_STATUS })
  let ticks = 0
  return {
    routes, witness, store, db, file, registry, owners,
    /**
     * One fact for `session` from `agent`, written through the witness's bound route. Each fact is recorded one second after the previous one (no accidental ties)
     * unless `at` sets the owner's clock for that write, as a clock adjustment or a shared millisecond would.
     */
    record: (session: string, agent = "reviewer", kind: "claim" | "result" | "concern" = "claim", at?: string) => {
      setSystemTime(new Date(at ?? new Date(Date.UTC(2026, 11, 10, 12, 0, 0) + ticks++ * 1000).toISOString()))
      try { return witness.bound(session, () => store.record({ session_id: session, agent }, undefined, { kind, statement: "FACT-TEXT-SECRET" })) }
      finally { setSystemTime() }
    },
    close() { witness.dispose(); db.close(true); rmSync(dir, { recursive: true, force: true }) },
  }
}
export type RouteSite = ReturnType<typeof routeSite>
