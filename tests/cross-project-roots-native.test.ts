// ARD-022 milestone 1 (decisions 1 to 3), discovery only, over the REAL stack: the shared placement reader on a synthetic WAL `session_v2` (the evidence gate of
// `tests/helpers/placement-wal-fixture.ts` applies), the real roots source bridge, `SessionRegistry`, `NativeFamilyInventory` and roots catalog, and a real Loom Store
// connection. Only the host's `session.list` / `session.get` and each instance's own path check are faked. No native or live database is touched.
//
// What it proves: the roots of the database, their eligibility (per row, under the row's own project), their opaque groups and their order do not depend on which
// instance serves or in what order instances start. Reading history from another instance is NOT claimed here (ARD-022 decision 5 is a separate slice).
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createNativeFamilyInventory, type NativeSessionList } from "../src/native-family-inventory.js"
import { placementRowsSql, placementRowsWithExecutionSql } from "../src/placement-reader.js"
import { createRootsSourceBridge } from "../src/roots-source-bridge.js"
import { createSessionRegistry } from "../src/session-registry.js"
import { installSessionMarkSchema } from "../src/session-lifetime-marks.js"
import { createRootsCatalog, type RootGroup, type RootsPage } from "../src/session-roots-catalog.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { Store } from "../src/store.js"
import { rebuildSessions, type SessionRow, type SessionTable } from "./helpers/placement-lookup-probe.js"
import { createFixture, disposeAllFixtures, evaluateGate, recorder, useHostVersion } from "./helpers/placement-wal-fixture.js"

const gate = evaluateGate()
const TAG = gate.mode === "evidence" ? "" : gate.mode === "rehearsal" ? " [REHEARSAL, NOT EVIDENCE]" : " [NOT RUN: evidence gate failed]"
const suite = gate.mode === "off" || (gate.mode === "evidence" && !gate.consumerIsCandidate) ? describe.skip : describe

const KEY = Uint8Array.from({ length: 32 }, (_, i) => i + 1)
const HEX64 = /^[a-f0-9]{64}$/

/** One Session of the database: its row, and what the host's native record says (the same, unless a case makes them disagree). */
type Spec = Readonly<{
  id: string
  project: string
  directory: string
  /** The database row, where it differs from the record. */
  row?: Partial<SessionRow>
  /** The native record's own project or directory, where it differs from the row. */
  native?: Readonly<{ project?: string; directory?: string }>
}>

const ATLAS = { project: "prj_atlas", directory: "/src/atlas" }
const BEACON = { project: "prj_beacon", directory: "/src/beacon" }
const CAIRN = { project: "prj_cairn", directory: "/src/cairn" }

/** The database of ARD-022's example and its hard rows. Native order is the order here. */
const SPECS: readonly Spec[] = [
  { id: "ses_a1", ...ATLAS },
  { id: "ses_b1", ...BEACON },
  { id: "ses_a2", ...ATLAS },
  { id: "ses_c1", ...CAIRN }, // a project with no running instance
  { id: "ses_gone", project: "prj_cairn", directory: "/src/deleted-since" }, // its directory no longer exists: still eligible, no realpath is taken
  { id: "ses_alias", project: "prj_atlas", directory: "/src/atlas/" }, // another spelling of one directory: its own group
  { id: "ses_zed", project: "prj_zed", directory: "/src/atlas" }, // another project, the same directory string: its own group
  { id: "ses_same", ...BEACON, row: { metadata: JSON.stringify({ note: "no execution directory" }) } }, // valid JSON without the key: known
  { id: "ses_exec", ...BEACON, row: { metadata: JSON.stringify({ $opencode_experimental_cwd: "/elsewhere" }) } }, // runs elsewhere: unknown
  { id: "ses_null_key", ...BEACON, row: { metadata: JSON.stringify({ $opencode_experimental_cwd: null }) } }, // the key is present: unknown
  { id: "ses_bad_json", ...BEACON, row: { metadata: "{not json" } }, // cannot be checked: unknown
  { id: "ses_blob", ...BEACON, row: { metadata: { sql: "x'00ff'" } } }, // not text: unknown
  { id: "ses_placed", ...BEACON, row: { workspace: "wrk_1" } }, // placed: refused
  { id: "ses_moved", ...ATLAS, row: { directory: "/src/elsewhere" } }, // the row says another directory than the record: refused
  { id: "ses_other_project", ...ATLAS, row: { project: "prj_other" } }, // the row belongs to another project than the record says: refused
  { id: "ses_stale", ...CAIRN, row: { updated: 1 } }, // the row is older than the record: the whole read is contradicted (ADR-011 section 6): checked apart
]
/** The roots every instance must list, in native order, and the labels their groups must have (equal letters share a group, `*` is unknown). */
const EXPECTED: ReadonlyArray<readonly [string, string]> = [
  ["ses_a1", "A"], ["ses_b1", "B"], ["ses_a2", "A"], ["ses_c1", "C"], ["ses_gone", "D"], ["ses_alias", "E"], ["ses_zed", "F"],
  ["ses_same", "B"], ["ses_exec", "*"], ["ses_null_key", "*"], ["ses_bad_json", "*"], ["ses_blob", "*"],
]
const WITHOUT_STALE = SPECS.filter(spec => spec.id !== "ses_stale")

const rowOf = (spec: Spec, index: number): SessionRow => ({
  id: spec.id, project: spec.project, directory: spec.directory, updated: 100 + index, slug: `slug-${spec.id}`, time: 1_700_000_000_000 + index, ...spec.row,
})
const nativeOf = (spec: Spec, index: number) => ({
  id: spec.id, projectID: spec.native?.project ?? spec.project, title: `Title ${spec.id}`,
  time: { created: 1_700_000_000_000 + index, updated: 100 + index }, location: { directory: spec.native?.directory ?? spec.directory },
})

// ---- a real Loom Store connection, one per instance ----------------------------------------------------------------------------------
const stores: Array<{ db: Database; dir: string }> = []
function openStore() {
  const dir = mkdtempSync(join(tmpdir(), "loom-cross-project-"))
  const db = new Database(join(dir, "ledger.sqlite"))
  db.exec("PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL")
  const connection = sqliteConnection(db)
  const store = new Store(connection)
  expect(installSessionMarkSchema(connection)).toBe("intact")
  stores.push({ db, dir })
  return { connection, store }
}
afterEach(() => {
  disposeAllFixtures()
  for (const { db, dir } of stores.splice(0)) { db.close(true); rmSync(dir, { recursive: true, force: true }) }
})

async function world(specs: readonly Spec[] = WITHOUT_STALE, table: SessionTable = { metadata: "TEXT" }) {
  const fixture = createFixture()
  rebuildSessions(fixture, specs.map(rowOf), table)
  const rec = recorder(gate)
  const reader = await fixture.bind({ sqlite: rec.sqlite })
  const natives = specs.map(nativeOf)
  const requests: Array<Record<string, unknown>> = []
  const list: NativeSessionList = async query => {
    requests.push({ ...query })
    const offset = "cursor" in query ? Number(/^cursor-(\d+)$/.exec(query.cursor)![1]) : 0
    const slice = natives.slice(offset, offset + query.limit)
    return { data: slice, cursor: { next: slice.length ? `cursor-${offset + slice.length}` : null } }
  }
  const get = async (id: string) => natives.find(native => native.id === id)!
  /** One serving instance: its own owner project and directory, its own registry, bridge, Store connection and catalog. Its path check is counted; it scopes each issued handle and nothing else. */
  const instance = (owner: { project: string; directory: string }, options: { key?: boolean } = {}) => {
    const s = openStore()
    const bridge = createRootsSourceBridge({ reader: () => reader, projectID: owner.project, key: () => (options.key ? KEY : null), store: s.connection, contain: () => s.store.containUnclosedTransaction() })
    const abort = new AbortController()
    const registry = createSessionRegistry({ signal: abort.signal, ledgerBoundary: bridge.ledgerBoundary })
    const pathChecks = { count: 0 }
    const isLocal = async (session: Record<string, unknown>) => {
      pathChecks.count++
      return session.projectID === owner.project && (session.location as { directory: string }).directory === owner.directory
    }
    const reports: string[] = []
    const inventory = createNativeFamilyInventory({ project: owner.project, list, isLocal, signal: abort.signal })
    const catalog = createRootsCatalog({ registry, inventory, get, isLocal, source: bridge.source, report: message => reports.push(message) })
    const ok = async (continuation?: string): Promise<RootsPage> => {
      const page = await catalog.page(continuation)
      if (page === "unavailable") throw new Error("expected a page")
      return page
    }
    /** Every page of the rail, in order. */
    const walk = async (): Promise<RootsPage[]> => {
      const pages = [await ok()]
      while (pages.at(-1)!.continuation !== null) pages.push(await ok(pages.at(-1)!.continuation!))
      return pages
    }
    return { owner, bridge, registry, catalog, ok, walk, pathChecks, reports }
  }
  return { fixture, rec, reader, natives, requests, instance }
}

/** The rail as the reader of the page would see its structure: titles in order with each row's group named by first appearance (`*` for unknown). */
function shape(pages: readonly RootsPage[]): Array<[string, string]> {
  const letters = new Map<string, string>()
  return pages.flatMap(page => page.rows).map(row => {
    const group: RootGroup = row.group
    if (group.kind === "unknown") return [row.title!, "*"]
    if (!letters.has(group.token)) letters.set(group.token, String.fromCharCode(65 + letters.size))
    return [row.title!, letters.get(group.token)!]
  })
}
const expected = (): Array<[string, string]> => EXPECTED.map(([id, group]) => [`Title ${id}`, group])
const tokens = (pages: readonly RootsPage[]) => pages.flatMap(page => page.rows).map(row => (row.group.kind === "directory" ? row.group.token : null))

suite(`roots of every project of the database, each judged under its own project, grouped by an opaque token${TAG}`, () => {
  beforeEach(() => useHostVersion("2.5.1"))

  test("eligibility is per row: every project and directory is listed, a placed, moved or contradicted row is not, and each row's handle is scoped by this instance's own path check", async () => {
    const w = await world()
    const atlas = w.instance({ project: ATLAS.project, directory: ATLAS.directory })
    const pages = await atlas.walk()
    expect(shape(pages)).toEqual(expected())
    // The first read names no project, parent filter beyond roots, or directory: nothing about the serving instance is an input.
    expect(w.requests[0]).toEqual({ parentID: null, limit: 50 })
    for (const request of w.requests.slice(1)) expect(request).toEqual({ cursor: expect.any(String), limit: 50 })
    // The path check is asked once of every native row (the refused ones included, which it cannot know yet), and only a row it admitted is readable here.
    expect(atlas.pathChecks.count).toBe(WITHOUT_STALE.length)
    expect(atlas.reports).toEqual([])
    const localOf = (instance: typeof atlas) => (page: readonly RootsPage[]) => page.flatMap(each => each.rows).filter(row => instance.registry.resolve(row.handle)?.local === true).map(row => row.title)
    expect(localOf(atlas)(pages)).toEqual(["Title ses_a1", "Title ses_a2"]) // the alias spelling, another project's same string and every other row are listed, not readable here
    // Select judges the same way, for a Session of another project: shown, and not readable here.
    const beacon = pages[0]!.rows.find(row => row.title === "Title ses_b1")!
    expect(await atlas.catalog.select(beacon.handle)).toEqual({ title: "Title ses_b1" })
    expect(atlas.pathChecks.count).toBe(WITHOUT_STALE.length + 1)
    expect(atlas.registry.resolve(beacon.handle)?.local).toBe(false)
    // The same database served from Beacon lists the same roots and scopes the other rows: what is readable here is the instance's, the list is not.
    const served = w.instance({ project: BEACON.project, directory: BEACON.directory })
    const beaconPages = await served.walk()
    expect(shape(beaconPages)).toEqual(expected())
    expect(localOf(served)(beaconPages)).toEqual(["Title ses_b1", "Title ses_same", "Title ses_exec", "Title ses_null_key", "Title ses_bad_json", "Title ses_blob"])
  })

  test("the same roots, groups and order whichever instance serves: Atlas then Beacon, Beacon then Atlas, an instance for a project with no row, and both at once", async () => {
    const w = await world()
    const owners = [{ ...ATLAS }, { ...BEACON }, { project: "prj_unlisted", directory: "/src/unlisted" }]
    const sequential = async (order: number[]) => {
      const results: Array<ReturnType<typeof shape>> = new Array(owners.length)
      for (const index of order) results[index] = shape(await w.instance(owners[index]!).walk())
      return results
    }
    const forward = await sequential([0, 1, 2])
    const backward = await sequential([2, 1, 0])
    const racing = await Promise.all(owners.map(owner => w.instance(owner).walk().then(shape)))
    for (const result of [...forward, ...backward, ...racing]) expect(result).toEqual(expected())
  })

  test("a token belongs to one owner lifetime: instances agree on membership, never on the token, and one instance keeps its tokens across a refresh", async () => {
    const w = await world()
    const a = w.instance(ATLAS), b = w.instance(BEACON)
    const first = tokens(await a.walk()), again = tokens(await a.walk()), other = tokens(await b.walk())
    expect(again).toEqual(first)
    for (const [index, token] of first.entries()) {
      if (token === null) { expect(other[index]).toBeNull(); continue }
      expect(token).toMatch(HEX64)
      expect(other[index]).not.toBe(token)
    }
  })

  test("with the F2 lookup on (a key lent), the lookup's decision and the after-close decision agree for rows of other projects: every root has a verified generation", async () => {
    const w = await world()
    const keyed = w.instance(BEACON, { key: true })
    const plain = w.instance(BEACON)
    expect(shape(await keyed.walk())).toEqual(expected())
    expect(shape(await plain.walk())).toEqual(expected())
    // A repeated read answers with the same handles: the lookups released their slugs (T2), so nothing became unverified or unavailable.
    const first = (await keyed.walk()).flatMap(page => page.rows.map(row => row.handle))
    const second = (await keyed.walk()).flatMap(page => page.rows.map(row => row.handle))
    expect(second).toEqual(first)
    const snapshot = keyed.bridge.source.snapshot(w.natives.filter(native => native.id === "ses_b1" || native.id === "ses_zed"), "database")
    expect([...snapshot.lookups.values()].map(entry => entry.lookup)).toEqual(["slug", "slug"])
  })

  test("the owner's own scope is unchanged: other projects are not admitted by it, and it carries no grouping", async () => {
    const w = await world()
    const bridge = w.instance(ATLAS).bridge
    const natives = w.natives.filter(native => ["ses_a1", "ses_b1", "ses_zed", "ses_placed"].includes(native.id))
    const owner = bridge.source.snapshot(natives)
    expect(owner.placement.available && [...owner.placement.admitted]).toEqual(["ses_a1"])
    expect("knownDirectory" in owner).toBe(false)
    const whole = bridge.source.snapshot(natives, "database")
    expect(whole.placement.available && [...whole.placement.admitted].sort()).toEqual(["ses_a1", "ses_b1", "ses_zed"])
    expect([...whole.knownDirectory!].sort()).toEqual(["ses_a1", "ses_b1", "ses_zed"])
  })

  test("the execution column is read only from a TEXT `metadata`; any other schema keeps the five-column statement and groups every root as unknown, refusing none", async () => {
    const text = await world()
    await text.instance(ATLAS).walk()
    expect(text.rec.statements).toContain(placementRowsWithExecutionSql(WITHOUT_STALE.length))
    expect(text.rec.statements).not.toContain(placementRowsSql(WITHOUT_STALE.length))
    for (const table of [{}, { metadata: "INTEGER" }, { metadata: "" }] as SessionTable[]) {
      // No `metadata` column at all, or one that is not declared TEXT.
      const w = await world(WITHOUT_STALE.map(spec => ({ ...spec, row: { ...spec.row, metadata: table.metadata === undefined ? undefined : null } })), table)
      const pages = await w.instance(ATLAS).walk()
      expect(w.rec.statements).toContain(placementRowsSql(WITHOUT_STALE.length))
      expect(w.rec.statements).not.toContain(placementRowsWithExecutionSql(WITHOUT_STALE.length))
      expect(shape(pages).map(([title]) => title)).toEqual(expected().map(([title]) => title))
      expect(shape(pages).every(([, group]) => group === "*")).toBe(true)
    }
  })

  test("a row older than its record contradicts the read: the whole answer is unavailable for every instance and no handle is issued", async () => {
    const w = await world(SPECS)
    for (const owner of [ATLAS, BEACON]) {
      const instance = w.instance(owner)
      expect(await instance.catalog.page()).toBe("unavailable")
      expect(instance.reports).toEqual([]) // an unavailable placement verdict is not a failure of the owner, and says nothing (ADR-011 section 7)
      expect(instance.registry.size()).toEqual({ ids: 0, generations: 0 }) // no handle is issued for any row of the contradicted read
    }
  })

  test("pages: tokens and membership are the same across native pages and refreshes whichever instance serves, and no response names a project, path or count", async () => {
    // 130 Sessions over three projects and one execution-directory case, so every native page of 50 holds several groups and the rail spans four pages.
    const many: Spec[] = Array.from({ length: 130 }, (_, i) => {
      const home = [ATLAS, BEACON, CAIRN][i % 3]!
      return { id: `ses_n${String(i).padStart(3, "0")}`, ...home, ...(i % 17 === 0 ? { row: { metadata: JSON.stringify({ $opencode_experimental_cwd: "/x" }) } } : {}) }
    })
    const w = await world(many)
    const a = w.instance(ATLAS), b = w.instance(CAIRN)
    const pagesA = await a.walk(), pagesB = await b.walk()
    expect(pagesA.length).toBeGreaterThan(2)
    expect(shape(pagesB)).toEqual(shape(pagesA))
    expect(shape(pagesA).map(([title]) => title)).toEqual(many.map(spec => `Title ${spec.id}`))
    // Each key has exactly one token across every page of one walk, and a refresh keeps it.
    const byGroup = new Map<string, Set<string | null>>()
    for (const [index, token] of tokens(pagesA).entries()) byGroup.set(shape(pagesA)[index]![1], (byGroup.get(shape(pagesA)[index]![1]) ?? new Set()).add(token))
    expect([...byGroup.keys()].sort()).toEqual(["*", "A", "B", "C"])
    for (const [group, members] of byGroup) expect(members.size, group).toBe(1)
    expect(tokens(await a.walk())).toEqual(tokens(pagesA))
    // The only directory a response names is a group's own `path` (BR-010 at 450a3c77); nothing else of it, and no project, count or cursor.
    const bare = JSON.stringify(pagesA.map(page => ({ ...page, rows: page.rows.map(row => ({ ...row, group: row.group.kind === "directory" ? { kind: row.group.kind, token: row.group.token } : row.group })) })))
    for (const leaked of ["/src", "prj_", "atlas", "beacon", "cairn", "metadata", "cursor-"]) expect(bare).not.toContain(leaked)
    expect(new Set(pagesA.flatMap(page => page.rows).flatMap(row => row.group.kind === "directory" ? [row.group.path] : []))).toEqual(new Set([ATLAS.directory, BEACON.directory, CAIRN.directory]))
  })

  test("a group's path is the directory of the very record that admitted the row, whichever instance serves; an unknown row has none, and a refused row's directory is nowhere", async () => {
    const w = await world()
    const wanted = new Map(WITHOUT_STALE.map(spec => [`Title ${spec.id}`, spec.directory]))
    for (const owner of [ATLAS, BEACON, { project: "prj_unlisted", directory: "/src/unlisted" }]) {
      const pages = await w.instance(owner).walk()
      const rows = pages.flatMap(page => page.rows)
      expect(rows.map(row => row.group.kind === "directory" ? row.group.path : null)).toEqual(EXPECTED.map(([id, group]) => group === "*" ? null : wanted.get(`Title ${id}`) ?? null))
      for (const row of rows) expect(Object.keys(row.group)).toEqual(row.group.kind === "directory" ? ["kind", "token", "path"] : ["kind"])
      // The alias spelling and another project's identical string are their own groups with their own path, never normalized, merged or matched by it.
      const ofTitle = (title: string) => rows.find(row => row.title === title)!.group
      expect(ofTitle("Title ses_alias")).toMatchObject({ kind: "directory", path: "/src/atlas/" })
      expect(ofTitle("Title ses_zed")).toMatchObject({ kind: "directory", path: "/src/atlas" })
      expect((ofTitle("Title ses_zed") as { token: string }).token).not.toBe((ofTitle("Title ses_a1") as { token: string }).token)
      // The row that says another directory than the record is refused: its directory is in no body.
      expect(JSON.stringify(pages)).not.toContain("/src/elsewhere")
    }
  })
})
