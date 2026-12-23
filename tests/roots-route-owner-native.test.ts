// The rail and select hand-over (`src/roots-route-owner.ts`; ARS-025 sections 1, 2, 2.1 and 12.9) over REAL components: the real `SessionRegistry`, the real `NativeFamilyInventory`,
// the real `createRootsCatalog` and the real `createRootsSourceBridge` over a disposable synthetic Store (a private temp SQLite file, written by nothing but the bridge's own reads).
// Only what the native host would supply is scripted: `session.list` and `session.get` (with the pinned host's page semantics), the owner's path check and the placement reader's
// snapshot. Nothing is wired to a listener, a route table or the plugin, and no host, user data, network or key store is touched.
import { afterEach, describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ENTRY_CHANGED_BODY } from "../src/entry-route-owner.js"
import { createNativeFamilyInventory, type NativeSessionList } from "../src/native-family-inventory.js"
import type { LookupRead, PlacementEvidence, PlacementResult, PlacementRow, SharedReader } from "../src/placement-reader.js"
import { createRootsSourceBridge } from "../src/roots-source-bridge.js"
import { CONTINUATION_BOUND } from "../src/session-catalog.js"
import { createRootsRouteOwner, ROOTS_CHANGED_BODY, ROOTS_ROUTE_FAILED_MESSAGE, ROOTS_UNAVAILABLE_BODY } from "../src/roots-route-owner.js"
import { UNAVAILABLE_BODY } from "../src/session-journal.js"
import { installSessionMarkSchema } from "../src/session-lifetime-marks.js"
import { createSessionRegistry, type ScopedSessionRegistry } from "../src/session-registry.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { Store } from "../src/store.js"

const PROJECT = "proj_synthetic"
const DIRECTORY = "/synthetic/work"
const SECRET_ID = "ses_NATIVE_ID_do_not_leak"
const KEY = Uint8Array.from({ length: 32 }, (_, i) => i + 1)
const HEX64 = /^[0-9a-f]{64}$/
const NO_EVIDENCE: PlacementEvidence = {}
/** The one diagnostic the OWNER reports, whatever failed (`src/session-roots-catalog.ts`). */
const OWNER_REPORT = "Dashboard Session roots read failed"
const CREATED = 1_765_000_000_000

type Row = { id: string; created: number; title: string | null; slug: string; directory?: string }

const worlds = new Set<World>()
afterEach(() => { for (const world of [...worlds]) world.close() })
const parse = (body: string) => JSON.parse(body) as Record<string, unknown>

class World {
  readonly dir = mkdtempSync(join(tmpdir(), "loom-roots-route-owner-"))
  readonly db = new Database(join(this.dir, "ledger.sqlite"))
  readonly raw = sqliteConnection(this.db)
  readonly store: Store
  readonly abort = new AbortController()
  readonly registry: ScopedSessionRegistry
  readonly bridge
  readonly route
  readonly rows: Row[] = []
  /** What the route did to the registry and the source, in order. `tick` is a microtask queued by `current`: it must never land between a guard and `send`. */
  readonly events: string[] = []
  readonly calls = { list: 0, get: [] as string[], isLocal: 0, snapshots: 0, reads: 0, /** Placement-only `read` snapshots (no key lent). */ placementReads: [] as string[][] }
  readonly reported: string[] = []
  /** The reader the bridge is bound to, or none: the startup state of ARS-025 section 12.3. */
  bound = true
  readonly hooks: {
    /** Runs synchronously right after the answer's one Store snapshot closed, before the owner returns: the next microtask comes after it. */
    afterDecide?: () => void
    /** The same, after the placement snapshot: the last synchronous step of an answer that has no row and so takes no `decide`. */
    afterSnapshot?: () => void
    /** The source says that every admitted row's Location directory is the Session's own (ADR-011 amendment), so each is in a directory group rather than `unknown`. */
    knownDirectory?: boolean
    holdList?: Promise<void>
    holdGet?: Promise<void>
    listThrows?: boolean
    current?: (handle: string) => boolean | undefined
    reporterThrows?: boolean
  } = {}
  private slugs = 0

  constructor(count = 0) {
    worlds.add(this)
    this.db.exec("PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL")
    new Store(this.raw)
    expect(installSessionMarkSchema(this.raw)).toBe("intact")
    this.store = new Store(this.raw)
    this.bridge = createRootsSourceBridge({ reader: () => (this.bound ? this.reader : undefined), projectID: PROJECT, key: () => KEY, store: this.raw, contain: () => this.store.containUnclosedTransaction() })
    this.registry = createSessionRegistry({ signal: this.abort.signal, ledgerBoundary: () => this.bridge.ledgerBoundary() })
    for (let i = 0; i < count; i++) this.add(i)
    this.route = this.build(this.registry)
  }

  /** The route is given a tracing view of the SAME registry and source: every call is delegated, none is replaced. */
  build(base: ScopedSessionRegistry) {
    const registry: ScopedSessionRegistry = { ...base,
      current: handle => {
        this.events.push("current")
        queueMicrotask(() => this.events.push("tick"))
        const forced = this.hooks.current?.(handle)
        return forced === undefined ? base.current(handle) : forced
      } }
    const list: NativeSessionList = async query => {
      this.calls.list++
      if (this.hooks.listThrows) throw new Error(`native failure ${DIRECTORY} ${SECRET_ID}`)
      let offset = 0
      if ("cursor" in query) {
        const found = /^cursor-(\d+)-/.exec(query.cursor)
        if (!found) throw new Error("invalid cursor")
        offset = Number(found[1])
      }
      const slice = this.rows.slice(offset, offset + query.limit)
      const response = { data: slice.map(row => this.record(row.id)), cursor: { next: slice.length ? `cursor-${offset + slice.length}-${SECRET_ID}` : null } }
      const hold = this.hooks.holdList
      this.hooks.holdList = undefined
      if (hold) await hold
      return response
    }
    const isLocal = async () => { this.calls.isLocal++; return true }
    return createRootsRouteOwner({
      registry, isLocal, inventory: createNativeFamilyInventory({ project: PROJECT, list, isLocal, signal: base.signal }),
      get: async id => {
        this.calls.get.push(id)
        const hold = this.hooks.holdGet
        this.hooks.holdGet = undefined
        if (hold) await hold
        if (!this.rows.some(row => row.id === id)) throw new Error(`not found ${SECRET_ID}`)
        return this.record(id)
      },
      source: { snapshot: records => { this.calls.snapshots++; const snapshot = this.bridge.source.snapshot(records); const after = this.hooks.afterSnapshot; this.hooks.afterSnapshot = undefined; after?.()
        return this.hooks.knownDirectory ? { ...snapshot, knownDirectory: new Set(snapshot.lookups.keys()) } : snapshot },
        decide: run => { const value = this.bridge.source.decide(run); const after = this.hooks.afterDecide; this.hooks.afterDecide = undefined; after?.(); return value } },
      report: message => { this.reported.push(message); if (this.hooks.reporterThrows) throw new Error("reporter down /home/secret ses_leak") },
    })
  }

  add(n: number, title: string | null = `Root title ${n}`, directory?: string) { this.rows.push({ id: `ses_root_${n}`, created: CREATED + n, title, slug: `slug-secret-${n}-${++this.slugs}`, ...(directory === undefined ? {} : { directory }) }) }
  id(n: number) { return `ses_root_${n}` }
  /** The host re-creates the Session under the same ID: another creation time, another slug. */
  recreate(n: number) { const row = this.rows.find(candidate => candidate.id === this.id(n))!; row.created += 1_000; row.slug = `slug-secret-${n}-${++this.slugs}` }
  record(id: string): Record<string, unknown> {
    const row = this.rows.find(candidate => candidate.id === id)!
    return { id, projectID: PROJECT, ...(row.title === null ? {} : { title: row.title }), time: { created: row.created, updated: row.created + 5 }, location: { directory: row.directory ?? DIRECTORY } }
  }
  /** The placement answer for these IDs: what `read` returns and what `readLookup` carries as its `placement` (the reader's own contract: they are byte-identical). */
  private placementOf(ids: readonly string[]): PlacementResult {
    const rows: PlacementRow[] = ids.map(id => ({ id, projectID: PROJECT, workspaceType: "null", directory: this.rows.find(row => row.id === id)!.directory ?? DIRECTORY, timeUpdated: this.rows.find(row => row.id === id)!.created + 5 }))
    return { available: true, rows, evidence: NO_EVIDENCE }
  }
  private readonly reader: Pick<SharedReader, "read" | "readLookup" | "state"> = {
    state: () => "ready",
    // The bridge takes the placement-only `read` only when no key is lent (ARS-025 12.3). This world always lends one, so this is never taken here; it is counted, not hidden.
    read: ids => { this.calls.placementReads.push([...ids]); return this.placementOf(ids) },
    readLookup: (request): LookupRead => {
      this.calls.reads++
      if (request.kind !== "ordinary") throw new Error("fixture: ordinary lookups only")
      const ids = request.sessions.map(session => session.id as string)
      const results = new Map<string, { state: "slug"; slug: string }>()
      for (const id of ids) results.set(id, { state: "slug", slug: this.rows.find(row => row.id === id)!.slug })
      return { placement: this.placementOf(ids), lookup: { available: true, results } }
    },
  }

  /** The handle a select would issue for `id` right now, by the real registry and the real bridge, as a concurrent route's answer would. */
  issue(id: string): string {
    const created = this.rows.find(row => row.id === id)!.created
    const observation = this.registry.observe()
    const known = this.bridge.source.snapshot([this.record(id)]).lookups.get(id)
    const answer = this.bridge.source.decide(({ hPost, marksSince }) => this.registry.issueAnswer({ reads: [{ id, created, cur: known?.cur ?? null, lookup: known?.lookup ?? "absent", observation }], hPost, marksSince }))
    const issued = answer.kind === "issued" ? answer.byId.get(id) : undefined
    if (issued?.kind !== "issued") throw new Error("fixture: not issued")
    return issued.handle
  }

  /** One request, whole. Exactly one `send`, whatever happened. */
  async page(continuation?: unknown, send?: (json: string) => void): Promise<string> {
    const sent: string[] = []
    await this.route.page(continuation, json => { this.events.push("send"); sent.push(json); send?.(json) })
    expect(sent).toHaveLength(1)
    return sent[0]!
  }
  async select(handle: unknown, send?: (json: string) => void): Promise<string> {
    const sent: string[] = []
    await this.route.select(handle, json => { this.events.push("send"); sent.push(json); send?.(json) })
    expect(sent).toHaveLength(1)
    return sent[0]!
  }
  /** The handle the rail names for root `n`, through a whole request. */
  async handleOf(n: number): Promise<string> {
    const body = parse(await this.page()) as { rows: Array<{ handle: string; title: string | null }> }
    return body.rows[n]!.handle
  }
  reset() { this.events.length = 0; this.reported.length = 0; this.calls.list = 0; this.calls.get.length = 0; this.calls.isLocal = 0; this.calls.snapshots = 0; this.calls.reads = 0; this.calls.placementReads.length = 0 }
  /** What the owner and the route may have learned from a request, and nothing else: nothing of the native host is in any body. */
  noNativeValue(body: string) {
    for (const leaked of [SECRET_ID, DIRECTORY, "cursor-", "slug-", PROJECT, "ses_", "1765000", "created", "location"]) expect(body, leaked).not.toContain(leaked)
  }
  close() { worlds.delete(this); this.abort.abort(); try { this.db.close(true) } catch { /* already closed */ } rmSync(this.dir, { recursive: true, force: true }) }
}

describe("rail page: the closed body of ARS-025 section 2", () => {
  test("every admitted root is a handle and its exact title, as the one closed key set, in wire order, and nothing of the native host", async () => {
    const markup = `<img src=x onerror=alert(1)>"'</script> ../../etc/passwd café \u{1F600}`
    const w = new World()
    w.add(0, markup); w.add(1, null); w.add(2, "Same title"); w.add(3, "Same title")
    const text = await w.page()
    const body = parse(text)
    expect(Object.keys(body)).toEqual(["status", "rows", "continuation", "coverage", "empty"])
    expect(body).toMatchObject({ status: "ok", continuation: null, coverage: "end-reached", empty: false })
    const rows = body.rows as Array<{ handle: string; title: string | null; group: unknown }>
    expect(rows.map(row => row.title)).toEqual([markup, null, "Same title", "Same title"])
    // Exactly handle, title and group, in that order; with no directory evidence the group is the closed `unknown`, which names nothing.
    for (const row of rows) { expect(Object.keys(row)).toEqual(["handle", "title", "group"]); expect(row.handle).toMatch(HEX64); expect(row.group).toEqual({ kind: "unknown" }); expect(Object.keys(row.group as object)).toEqual(["kind"]) }
    expect(new Set(rows.map(row => row.handle)).size).toBe(4) // two Sessions with one title are two identities
    // Canonical bytes: nothing but the closed key sets, no whitespace.
    expect(text).toBe(JSON.stringify(body))
    w.noNativeValue(JSON.stringify({ ...body, rows: rows.map(row => row.handle) }))
    expect(w.reported).toEqual([])
  })

  test("a directory group is exactly kind, token and path, in that order, built afresh: the same directory has one token, another has another, the path is the record's own directory, and no project or count is sent", async () => {
    const w = new World()
    w.hooks.knownDirectory = true
    w.add(0, "A first", "/synthetic/atlas"); w.add(1, "B first", "/synthetic/beacon"); w.add(2, "A second", "/synthetic/atlas"); w.add(3, "Same name", "/other/atlas")
    const text = await w.page()
    const body = parse(text)
    expect(Object.keys(body)).toEqual(["status", "rows", "continuation", "coverage", "empty"])
    const rows = body.rows as Array<{ handle: string; title: string | null; group: { kind: string; token?: string; path?: string } }>
    expect(rows.map(row => row.title)).toEqual(["A first", "B first", "A second", "Same name"])
    for (const row of rows) {
      expect(Object.keys(row)).toEqual(["handle", "title", "group"])
      expect(Object.keys(row.group)).toEqual(["kind", "token", "path"])
      expect(row.group.kind).toBe("directory")
      expect(row.group.token).toMatch(HEX64)
    }
    // BR-010 at 450a3c77: each group names its own directory exactly, for the rail's display only.
    expect(rows.map(row => row.group.path)).toEqual(["/synthetic/atlas", "/synthetic/beacon", "/synthetic/atlas", "/other/atlas"])
    expect(rows[0]!.group.token).toBe(rows[2]!.group.token)
    expect(new Set(rows.map(row => row.group.token)).size).toBe(3) // two directories ending in the same name stay two groups
    // Nothing of where a Session ran beyond those four paths, and no project, ordinal or count of groups, is in the bytes; the token is not a handle and names no path.
    for (const leaked of [PROJECT, "ordinal", "count", "project"]) expect(text, leaked).not.toContain(leaked)
    expect(JSON.stringify(rows.map(row => row.group.token))).not.toMatch(/atlas|beacon|synthetic|other/)
    expect(text.replaceAll("/synthetic/atlas", "").replaceAll("/synthetic/beacon", "").replaceAll("/other/atlas", "")).not.toMatch(/atlas|beacon|synthetic|other/)
    expect(rows.some(row => row.group.token === row.handle)).toBe(false)
    expect(text).toBe(JSON.stringify(body))
    // A group token is the owner's per-lifetime secret digest: another owner (another lifetime) names the same directory differently.
    const other = new World()
    other.hooks.knownDirectory = true
    other.add(0, "A first", "/synthetic/atlas")
    expect((parse(await other.page()).rows as typeof rows)[0]!.group.token).not.toBe(rows[0]!.group.token)
    expect(w.reported).toEqual([])
  })

  test("an empty directory is the closed unknown group with no path; select and the unavailable bodies carry no path; the page sends each path only on its own group", async () => {
    const w = new World()
    w.hooks.knownDirectory = true
    w.add(0, "Empty directory", ""); w.add(1, "Spaced", "/synthetic/with space/ \\\\ <b>&amp;</b>/"); w.add(2, "Same again", "/synthetic/with space/ \\\\ <b>&amp;</b>/")
    const text = await w.page()
    const rows = parse(text).rows as Array<{ handle: string; group: { kind: string; token?: string; path?: string } }>
    expect(rows[0]!.group).toEqual({ kind: "unknown" })
    expect(Object.keys(rows[0]!.group)).toEqual(["kind"])
    // The path is the record's directory character for character, trailing separator and markup characters included; the JSON, not the owner, escapes it.
    expect(rows[1]!.group.path).toBe("/synthetic/with space/ \\\\ <b>&amp;</b>/")
    expect(rows[2]!.group.token).toBe(rows[1]!.group.token)
    // No other body of this route names a path.
    expect(await w.select(rows[1]!.handle)).toBe('{"status":"ok","title":"Spaced"}')
    expect(await w.select("not a handle")).toBe(ROOTS_UNAVAILABLE_BODY)
    expect(await w.page("not a continuation")).toBe(ROOTS_UNAVAILABLE_BODY)
    expect(w.reported).toEqual([])
  })

  test("an empty host is the page's one empty state; a handle is the same Session's across repeated pages", async () => {
    const empty = new World()
    expect(parse(await empty.page())).toEqual({ status: "ok", rows: [], continuation: null, coverage: "end-reached", empty: true })
    const w = new World(3)
    const first = parse(await w.page()).rows as Array<{ handle: string }>
    const second = parse(await w.page()).rows as Array<{ handle: string }>
    expect(second.map(row => row.handle)).toEqual(first.map(row => row.handle))
  })

  test("the continuation is the owner's opaque key: 64 hexadecimal characters, never the native cursor, and it resumes the list", async () => {
    const w = new World(25)
    const first = parse(await w.page())
    expect(first).toMatchObject({ coverage: "more-available", empty: false })
    expect((first.rows as unknown[]).length).toBe(25)
    const continuation = first.continuation as string
    expect(continuation).toMatch(HEX64)
    expect(continuation).not.toContain("cursor-")
    expect(JSON.stringify(first)).not.toContain(SECRET_ID)
    const second = parse(await w.page(continuation))
    expect(second).toMatchObject({ status: "ok", rows: [], continuation: null, coverage: "end-reached", empty: false })
    expect(w.reported).toEqual([])
  })

  test("a continuation the owner does not hold, or that is not a string, is the unavailable body and reads nothing", async () => {
    const w = new World(25)
    const real = parse(await w.page()).continuation as string
    w.reset()
    for (const forged of ["", "cursor-25-" + SECRET_ID, real.toUpperCase(), real.slice(1), "0".repeat(64), `${real} `, 123, null, true, {}, [real]]) {
      expect(await w.page(forged), String(forged)).toBe(ROOTS_UNAVAILABLE_BODY)
    }
    expect(w.calls.list).toBe(0)
    expect(w.reported).toEqual([])
    // The real one still works: a refusal evicts nothing.
    expect(parse(await w.page(real)).status).toBe("ok")
  })
})

describe("select: the three bodies of ARS-025 section 2.1", () => {
  test("ok carries the title of the Session's own admission read, null when none is released, and nothing else", async () => {
    const w = new World()
    w.add(0, "List title"); w.add(1, null)
    const handles = (parse(await w.page()).rows as Array<{ handle: string }>).map(row => row.handle)
    expect(await w.select(handles[0])).toBe('{"status":"ok","title":"List title"}')
    expect(await w.select(handles[1])).toBe('{"status":"ok","title":null}')
    // The admission read decides the title, not the list row it was first seen in.
    w.rows[0]!.title = "Renamed since"
    expect(await w.select(handles[0])).toBe('{"status":"ok","title":"Renamed since"}')
    expect(w.reported).toEqual([])
  })

  test("a replaced Session's old handle is exactly the changed body, with no title and no handle; the new handle is ok", async () => {
    const w = new World(2)
    const before = await w.handleOf(0)
    w.recreate(0)
    const text = await w.select(before)
    expect(text).toBe('{"status":"changed"}')
    expect(Object.keys(parse(text))).toEqual(["status"]) // never spread into an ok body
    const after = await w.handleOf(0)
    expect(after).not.toBe(before)
    expect(await w.select(after)).toBe('{"status":"ok","title":"Root title 0"}')
    expect(await w.select(before)).toBe('{"status":"changed"}')
  })

  test("everything else is the one unavailable body: unknown, malformed, forged and non-string handles, and a Session that is gone", async () => {
    const w = new World(2)
    const handle = await w.handleOf(1)
    w.reset()
    for (const bad of ["", "x", "0".repeat(64), handle.toUpperCase(), handle.slice(1), 5, null, undefined, {}, [handle]]) expect(await w.select(bad), String(bad)).toBe(ROOTS_UNAVAILABLE_BODY)
    expect(w.calls.get).toEqual([])
    w.rows.pop() // gone from the host
    expect(await w.select(handle)).toBe(ROOTS_UNAVAILABLE_BODY)
    expect(w.reported).toEqual([])
  })
})

describe("the final guard and the write are one synchronous block (ARS-025 section 12.9)", () => {
  test("no microtask lies between the last guard and send, and the guard is taken after the owner's own returned", async () => {
    const w = new World(3)
    const handle = await w.handleOf(0)
    w.reset()
    await w.page()
    // `current` queues a microtask each time it is called. Every one of them lands AFTER `send`: the guard and the write are one turn.
    expect(w.events.slice(0, 4)).toEqual(["current", "current", "current", "send"])
    expect(w.events.slice(4)).toEqual(["tick", "tick", "tick"])
    w.reset()
    await w.select(handle)
    expect(w.events).toEqual(["current", "send", "tick"])
    // A body that is not an ok body needs no generation guard, and still goes out in the turn that decided it.
    w.reset()
    expect(await w.select("0".repeat(64))).toBe(ROOTS_UNAVAILABLE_BODY)
    expect(w.events).toEqual(["send"])
  })

  test("an owner that ends in the gap after the owner's answer returned sends nothing decided: the unavailable body, for a page, an empty page, an ok, and a changed", async () => {
    for (const mode of ["page", "empty", "ok", "changed"] as const) {
      // An empty page names no handle, so only the lifetime check can stop it.
      const w = new World(mode === "empty" ? 0 : 2)
      const handle = mode === "empty" ? "" : await w.handleOf(0)
      if (mode === "changed") w.recreate(0)
      // The microtask queued here runs before the route's continuation: the owner's own `live()` check has already passed.
      const end = () => queueMicrotask(() => w.abort.abort())
      if (mode === "empty") w.hooks.afterSnapshot = end
      else w.hooks.afterDecide = end
      const body = mode === "page" || mode === "empty" ? await w.page() : await w.select(handle)
      expect(body, mode).toBe(ROOTS_UNAVAILABLE_BODY)
      expect(w.reported, mode).toEqual([])
    }
  })

  test("a generation superseded in that gap is never named: the page is wholly unavailable, a select ok is unavailable, and the retry is current", async () => {
    const w = new World(3)
    const rail = parse(await w.page()).rows as Array<{ handle: string }>
    // Another route's issuance replaces root 1 between the owner's guard and this module's.
    w.hooks.afterDecide = () => queueMicrotask(() => { w.recreate(1); w.issue(w.id(1)) })
    expect(await w.page()).toBe(ROOTS_UNAVAILABLE_BODY)
    const retry = parse(await w.page()).rows as Array<{ handle: string }>
    expect(retry[0]!.handle).toBe(rail[0]!.handle)
    expect(retry[1]!.handle).not.toBe(rail[1]!.handle)
    expect(retry[2]!.handle).toBe(rail[2]!.handle)

    w.hooks.afterDecide = () => queueMicrotask(() => { w.recreate(0); w.issue(w.id(0)) })
    expect(await w.select(retry[0]!.handle)).toBe(ROOTS_UNAVAILABLE_BODY)
    expect(await w.select(retry[0]!.handle)).toBe(ROOTS_CHANGED_BODY) // the request's own handle is now a superseded generation, and says so
    expect(w.reported).toEqual([])
  })
})

describe("a continuation is stored only by a page that is sent (ARS-025 section 1: a dropped answer writes no continuation)", () => {
  // 25 roots are one whole native page: each first page names a new key, and revisiting a key ends the list, so a revisit stores nothing.
  const held = async (w: World) => {
    const keys: string[] = []
    for (let i = 0; i < CONTINUATION_BOUND; i++) keys.push(parse(await w.page()).continuation as string)
    expect(new Set(keys).size).toBe(CONTINUATION_BOUND)
    return keys
  }
  const usable = async (w: World, key: string) => parse(await w.page(key)).status === "ok"

  test("a page dropped by a guard evicts nothing: with 64 keys held, supersession in the gap leaves the oldest, and every other, usable", async () => {
    const w = new World(25)
    const keys = await held(w)
    // Another route's issuance replaces root 1 between the owner's answer and this module's guard.
    w.hooks.afterDecide = () => queueMicrotask(() => { w.recreate(1); w.issue(w.id(1)) })
    expect(await w.page()).toBe(ROOTS_UNAVAILABLE_BODY)
    expect(await usable(w, keys[0]!)).toBe(true)
    for (const key of keys) expect(await usable(w, key), key).toBe(true)
    // The same for any guard that refuses: no handle of the answer is current.
    w.hooks.current = () => false
    expect(await w.page()).toBe(ROOTS_UNAVAILABLE_BODY)
    w.hooks.current = undefined
    for (const key of keys) expect(await usable(w, key), key).toBe(true)
    expect(w.reported).toEqual([])
  })

  test("a sent page evicts the oldest normally: its own key is usable, the oldest is not, and the other 63 are", async () => {
    const w = new World(25)
    const keys = await held(w)
    const sent = parse(await w.page()).continuation as string
    expect(keys).not.toContain(sent)
    expect(await usable(w, sent)).toBe(true)
    expect(parse(await w.page(keys[0])).status).toBe("unavailable")
    for (const key of keys.slice(1)) expect(await usable(w, key), key).toBe(true)
  })
})

describe("startup, abort and failure", () => {
  test("until the placement reader is bound every request is unavailable and no reader is asked; once bound the same owner serves", async () => {
    const w = new World(2)
    w.bound = false
    expect(await w.page()).toBe(ROOTS_UNAVAILABLE_BODY)
    expect(await w.select("0".repeat(64))).toBe(ROOTS_UNAVAILABLE_BODY)
    expect(w.calls.reads).toBe(0)
    expect(w.reported).toEqual([]) // not yet bound is a state, not a failure
    w.bound = true
    const body = parse(await w.page())
    expect(body.status).toBe("ok")
    expect(await w.select((body.rows as Array<{ handle: string }>)[0]!.handle)).toBe('{"status":"ok","title":"Root title 0"}')
    // The reader going away later takes the handle space down with it, not into an error.
    w.bound = false
    expect(await w.select((body.rows as Array<{ handle: string }>)[0]!.handle)).toBe(ROOTS_UNAVAILABLE_BODY)
  })

  test("an owner built on an ended lifetime does nothing: the unavailable body, no native read, no report", async () => {
    const w = new World(2)
    const handle = await w.handleOf(0)
    w.abort.abort()
    w.reset()
    expect(await w.page()).toBe(ROOTS_UNAVAILABLE_BODY)
    expect(await w.select(handle)).toBe(ROOTS_UNAVAILABLE_BODY)
    expect(w.calls).toEqual({ list: 0, get: [], isLocal: 0, snapshots: 0, reads: 0, placementReads: [] })
    expect(w.reported).toEqual([])
    const ended = new AbortController()
    ended.abort()
    const born = new World(1)
    const registry = createSessionRegistry({ signal: ended.signal, ledgerBoundary: () => 0 })
    const route = born.build(registry)
    for (const run of [(send: (json: string) => void) => route.page(undefined, send), (send: (json: string) => void) => route.select("0".repeat(64), send)]) {
      const sent: string[] = []
      await run(json => sent.push(json))
      expect(sent).toEqual([ROOTS_UNAVAILABLE_BODY])
    }
    expect(born.calls.list + born.calls.get.length).toBe(0)
  })

  test("a request in flight when the owner ends is abandoned: the unavailable body, one send, no report", async () => {
    const page = new World(2)
    let release!: () => void
    page.hooks.holdList = new Promise<void>(resolve => { release = resolve })
    const pending = page.page()
    page.abort.abort()
    release()
    expect(await pending).toBe(ROOTS_UNAVAILABLE_BODY)
    expect(page.reported).toEqual([])

    const select = new World(2)
    const handle = await select.handleOf(0)
    select.hooks.holdGet = new Promise<void>(resolve => { release = resolve })
    const selected = select.select(handle)
    select.abort.abort()
    release()
    expect(await selected).toBe(ROOTS_UNAVAILABLE_BODY)
    expect(select.reported).toEqual([])
  })

  test("a failed dependency is the unavailable body with the owner's one fixed report, and this module adds none", async () => {
    const w = new World(2)
    w.hooks.listThrows = true
    const text = await w.page()
    expect(text).toBe(ROOTS_UNAVAILABLE_BODY)
    expect(w.reported).toEqual([OWNER_REPORT])
    w.noNativeValue(w.reported.join())
  })

  test("a route-level failure reports its one fixed message while live, and a failing reporter or send never changes the one answer", async () => {
    const w = new World(2)
    const handle = await w.handleOf(0)
    w.reset()
    w.hooks.current = () => { throw new Error("guard down /home/secret ses_leak") }
    expect(await w.page()).toBe(ROOTS_UNAVAILABLE_BODY)
    expect(await w.select(handle)).toBe(ROOTS_UNAVAILABLE_BODY)
    expect(w.reported).toEqual([ROOTS_ROUTE_FAILED_MESSAGE, ROOTS_ROUTE_FAILED_MESSAGE])
    expect(w.reported.join()).not.toMatch(/ses_|secret|guard/)
    // The reporter itself is down: still one send with the unavailable body.
    w.reset()
    w.hooks.reporterThrows = true
    expect(await w.page()).toBe(ROOTS_UNAVAILABLE_BODY)
    expect(w.reported).toEqual([ROOTS_ROUTE_FAILED_MESSAGE])
    // After the owner ended, a failure is not reported at all.
    w.reset()
    w.hooks.reporterThrows = false
    w.abort.abort()
    expect(await w.select(handle)).toBe(ROOTS_UNAVAILABLE_BODY)
    expect(w.reported).toEqual([])
  })

  test("a send that throws is ignored: the call neither throws nor rejects, and the handle stays valid", async () => {
    const w = new World(2)
    const sent: string[] = []
    await w.route.page(undefined, json => { sent.push(json); throw new Error("socket closed /home/secret") })
    expect(sent).toHaveLength(1)
    const handle = (parse(sent[0]!).rows as Array<{ handle: string }>)[0]!.handle
    await w.route.select(handle, () => { throw new Error("socket closed /home/secret") })
    expect(await w.select(handle)).toBe('{"status":"ok","title":"Root title 0"}')
    expect(w.reported).toEqual([])
  })
})

describe("what this module is", () => {
  test("its bytes are the Session journal's and the entry route's, and it makes no instance of the shared lifetime", () => {
    expect(ROOTS_UNAVAILABLE_BODY).toBe(UNAVAILABLE_BODY)
    expect(ROOTS_CHANGED_BODY).toBe(ENTRY_CHANGED_BODY)
    expect(ROOTS_CHANGED_BODY).toBe('{"status":"changed"}')
    const source = readFileSync(join(import.meta.dir, "..", "src", "roots-route-owner.ts"), "utf8")
    for (const forbidden of ["createSessionRegistry(", "createEntryHandles(", "createRootsSourceBridge(", "createNativeFamilyInventory(", "new Store(", "randomBytes", "setTimeout", "setInterval", "new Map("]) {
      expect(source, forbidden).not.toContain(forbidden)
    }
    // The catalog is built once, over exactly the injected dependencies; the only runtime import is the owner.
    expect(source.replace(/\/\*[\s\S]*?\*\//g, "").match(/createRootsCatalog\(/g)).toHaveLength(1)
    const runtime = source.split("\n").filter(line => /^import /.test(line) && !/^import type /.test(line))
    expect(runtime).toEqual(['import { createRootsCatalog, type RootGroup, type RootsCatalog } from "./session-roots-catalog.js"'])
  })

  test("the one importer is the route composition: no listener, plugin, page or entry point names it (ARS-025 section 12)", () => {
    const src = join(import.meta.dir, "..", "src")
    const importers = readdirSync(src).filter(file => file.endsWith(".ts") && readFileSync(join(src, file), "utf8").includes("roots-route-owner")).sort()
    expect(importers).toEqual(["dashboard-routes.ts"])
    for (const entry of ["dashboard-listener.ts", "dashboard-page.ts", "plugin.ts"]) expect(readFileSync(join(src, entry), "utf8"), entry).not.toContain("roots-route-owner")
    expect(readFileSync(join(import.meta.dir, "..", "server.ts"), "utf8")).not.toContain("roots-route-owner")
  })
})
