// ARS-025 (000aa8d) sections 1 and 2 and ARS-024 (a0d6cb6) sections 5, 6 and 13, isolated module `src/session-roots-catalog.ts`.
//
// The catalog under test is the real one, over the REAL `NativeFamilyInventory`, the REAL `SessionRegistry` and the real `captureFingerprint`.
// Only the host (`session.list` and `session.get`, with the pinned host's page semantics), the owner's path check, and the one supplied source
// (`RootsSource`: placement verdict, F2 lookup, ledger high-water mark and the intervening-mark probe) are synthetic. No route, listener, Store,
// real host or database is involved. Every native record carries its own test-only slug, so a lookup describes the record that was READ and an
// overlapping answer sees the state of its own read, as a real snapshot would.
import { createHash, createHmac } from "node:crypto"
import { describe, expect, test } from "bun:test"
import { createNativeFamilyInventory, type NativeSessionList } from "../src/native-family-inventory.js"
import { CONTINUATION_BOUND, NATIVE_PAGE_LIMIT, ROW_TARGET, SCAN_PAGE_BOUND, TITLE_MAX_UNITS } from "../src/session-catalog.js"
import { createRootsCatalog, type RootsPage, type RootsSnapshot, type RootsSource } from "../src/session-roots-catalog.js"
import { captureFingerprint, createSessionRegistry, type Evidence } from "../src/session-registry.js"

const PROJECT = "prj_owner"
const SECRET_ID = "ses_NATIVE_ID_do_not_leak"
const SECRET_PATH = "/home/secret/project"
const KEY = Uint8Array.from({ length: 32 }, (_, i) => i + 1)
const HEX64 = /^[a-f0-9]{64}$/
/** The one diagnostic the owner may report, whatever failed. */
const FIXED_REPORT = "Dashboard Session roots read failed"
const CANARY = "CANARY_do_not_report"
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex")

type Row = {
  id: string
  title?: string
  /** The native `time.created`; `null` is a record the host gives no creation time. */
  created?: number | null
  /** What F2 would read for this Session. Changing it at one `created` is a same-time slug replacement. */
  slug?: string
  /** `false`: placement does not admit this root (a workspace, another directory, a contradicting row...). Every other root is shown, whichever project it is of. */
  eligible?: boolean
  /** OpenCode may run this Session in another execution directory: it is grouped as unknown. */
  separateExecution?: boolean
  /** The Location directory of the record; the default is one shared directory. */
  directory?: string
  archived?: boolean
  fork?: boolean
  parentID?: string
  projectID?: string
}

const root = (n: number, extra: Partial<Row> = {}): Row => ({ id: `ses_root_${n}`, title: `Root title ${n}`, created: 1_765_000_000_000 + n, slug: `slug-${n}`, ...extra })
const roots = (count: number, from = 0) => Array.from({ length: count }, (_, i) => root(from + i))
const deferred = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}

function world(initial: Row[], options: { signal?: AbortSignal } = {}) {
  const abort = new AbortController()
  const signal = options.signal ?? abort.signal
  const rows = [...initial]
  let hw = 0
  const events: string[] = []
  const requests: Record<string, unknown>[] = []
  const gets: string[] = []
  const reports: string[] = []
  const probes: Array<{ id: string; baselineHw: number; hPre: number }> = []
  const state = {
    holdList: undefined as Promise<void> | undefined,
    holdGet: undefined as Promise<void> | undefined,
    listFails: false,
    /** After this many list calls the next one fails (a failure after good pages). */
    failListAt: undefined as number | undefined,
    getFails: new Set<string>(),
    /** A host that answers the read of one Session with the record of another (asked ID to answered ID). */
    getAs: new Map<string, string>(),
    /** The source ends the owner lifetime from inside its n-th snapshot, as foreign code could. */
    abortAtSnapshot: undefined as number | undefined,
    /** What `get` returns as the title (null: none): the admission read, which may differ from the list row's. */
    getTitles: new Map<string, string | null>(),
    snapshotThrows: false,
    placementUnavailableAt: undefined as number | undefined,
    refused: new Set<string>(),
    mismatch: new Set<string>(),
    /** IDs F2 finds no row for. */
    absent: new Set<string>(),
    keyOn: true,
    /** A host whose schema has no `metadata` TEXT column: the snapshot cannot say where any Session runs. */
    noExecutionColumn: false,
    contrary: new Set<string>(),
    badLookup: false,
    /** Runs after the n-th native list read returned, before the next one: a host that moves rows while a scan is under way. */
    afterList: undefined as ((call: number) => void) | undefined,
    ignoreRootFilter: false,
    /** Dependencies that throw `thrown` itself, whatever it is: `list`, `get`, `snapshot`, `highWater`, `boundary`, `marks`. */
    throwIn: new Set<string>(),
    thrown: undefined as unknown,
    /** The IDs whose path check answers true: the instance can read them. Every other answers false, as a Session of another directory or project does. */
    local: new Set<string>(),
  }
  const maybeThrow = (where: string) => { if (state.throwIn.has(where)) throw state.thrown }
  let listCalls = 0
  let isLocalCalls = 0
  const checked: string[] = [] // every ID the path check was asked about, in order
  let snapshots = 0
  const scopes: Array<string | undefined> = []

  const toNative = (row: Row, title: string | null | undefined = row.title) => ({
    id: row.id,
    projectID: row.projectID ?? PROJECT,
    ...(title === null ? {} : { title }),
    ...(row.parentID === undefined ? {} : { parentID: row.parentID }),
    ...(row.fork ? { fork: { sessionID: "ses_forked_from", boundary: "end" } } : {}),
    time: { ...(row.created === null ? {} : { created: row.created ?? 1 }), ...(row.archived ? { archived: 2 } : {}) },
    location: { directory: row.directory ?? SECRET_PATH },
    slugForTest: row.slug ?? `slug-${row.id}`,
    eligible: row.eligible !== false,
    separateExecution: row.separateExecution === true,
  })

  const list: NativeSessionList = async query => {
    requests.push({ ...query })
    events.push("list")
    maybeThrow("list")
    listCalls++
    const call = listCalls
    if (state.listFails || (state.failListAt !== undefined && call > state.failListAt)) throw new Error(`native failure for ${SECRET_PATH} ${SECRET_ID}`)
    let offset = 0
    if ("cursor" in query) {
      const found = /^cursor-(\d+)-/.exec(query.cursor)
      if (!found) throw new Error("invalid cursor")
      offset = Number(found[1])
    }
    const matching = state.ignoreRootFilter ? rows : rows.filter(row => row.parentID === undefined)
    const slice = matching.slice(offset, offset + query.limit)
    // The page is read now; a hold only delays its arrival, so an overlapping answer keeps the state of ITS read.
    const response = { data: slice.map(row => toNative(row)), cursor: { next: slice.length ? `cursor-${offset + slice.length}-${SECRET_ID}` : null } }
    const hold = state.holdList
    state.holdList = undefined
    if (hold) await hold
    state.afterList?.(call)
    return response
  }
  const isLocal = async (session: Record<string, unknown>) => {
    isLocalCalls++
    const id = String(session.id)
    checked.push(id)
    events.push("isLocal")
    maybeThrow("isLocal")
    return state.local.has(id)
  }
  const get = async (id: string) => {
    events.push("get")
    gets.push(id)
    maybeThrow("get")
    const hold = state.holdGet
    state.holdGet = undefined
    if (hold) await hold
    const row = rows.find(candidate => candidate.id === (state.getAs.get(id) ?? id))
    if (!row || state.getFails.has(id)) throw new Error(`not found ${SECRET_ID}`)
    return state.getTitles.has(id) ? toNative(row, state.getTitles.get(id)) : toNative(row)
  }
  const evidenceOf = (record: Record<string, unknown>): Evidence => {
    const time = record.time as { created: number }
    return captureFingerprint(KEY, "slug", { id: String(record.id), slug: String(record.slugForTest), timeCreated: time.created })
  }
  const source: RootsSource = {
    snapshot(records, scope): RootsSnapshot {
      scopes.push(scope)
      events.push("snapshot")
      snapshots++
      maybeThrow("snapshot")
      if (state.snapshotThrows) throw new Error(`source exploded ${SECRET_PATH}`)
      if (state.abortAtSnapshot === snapshots) abort.abort()
      if (state.placementUnavailableAt === snapshots) return { placement: { available: false }, lookups: new Map() }
      const ids = records.map(record => String(record.id))
      // Placement under the scope it is asked for: the database scope compares each row with its own record's project, the owner's scope with the owner's.
      const admitted = new Set(records.map(record => String(record.id)).filter(id => {
        const record = records.find(candidate => candidate.id === id)!
        return !state.refused.has(id) && record.eligible !== false && (scope === "database" || record.projectID === PROJECT)
      }))
      const lookups = new Map<string, { lookup: "slug" | "mismatch" | "absent"; cur: Evidence }>()
      for (const record of records) {
        const id = String(record.id)
        if (!admitted.has(id) || state.absent.has(id)) continue
        if (state.mismatch.has(id)) lookups.set(id, { lookup: "mismatch", cur: null })
        else if (state.badLookup) lookups.set(id, { lookup: "absent", cur: evidenceOf(record) })
        else if (state.keyOn) lookups.set(id, { lookup: "slug", cur: evidenceOf(record) })
      }
      const knownDirectory = new Set([...admitted].filter(id => records.find(candidate => candidate.id === id)!.separateExecution !== true))
      return { placement: { available: true, admitted }, lookups, ...(state.noExecutionColumn ? {} : { knownDirectory }) }
    },
    decide: run => {
      // The one Store snapshot of the answer: hPost, the probes and the decision are all inside this call.
      events.push("hPost")
      maybeThrow("highWater")
      return run({
        hPost: hw,
        marksSince: (id, baseline, hPre) => {
          events.push("marks")
          maybeThrow("marks")
          probes.push({ id, baselineHw: baseline.hw, hPre })
          return state.contrary.has(id) ? "contrary" : "clear"
        },
      })
    },
  }
  const registry = createSessionRegistry({ signal, ledgerBoundary: () => { events.push("boundary"); maybeThrow("boundary"); return hw } })
  const inventory = createNativeFamilyInventory({ project: PROJECT, list, isLocal, signal })
  const catalog = createRootsCatalog({ registry, inventory, get, isLocal, source, report: message => reports.push(message) })

  const ok = async (continuation?: string): Promise<RootsPage> => {
    const page = await catalog.page(continuation)
    if (page === "unavailable") throw new Error("expected a page")
    return page
  }
  /** Every response the owner gives, whole: for the non-disclosure scans. */
  const noNativeValue = (body: unknown) => {
    const text = JSON.stringify(body)
    for (const leaked of [SECRET_ID, SECRET_PATH, "cursor-", "slug-", "slugForTest", PROJECT, "created", "archived", "parentID", "fork", "location", "ses_", "1765000"])
      expect(text).not.toContain(leaked)
  }
  return {
    abort, signal, rows, hw: (value: number) => { hw = value }, events, requests, gets, reports, probes, state, registry, catalog, ok, toNative, noNativeValue,
    listCalls: () => listCalls,
    isLocalCalls: () => isLocalCalls,
    checked,
    /** Whether the registry holds this handle's generation as issued by a readable-here read (`local`). */
    localOf: (handle: string) => registry.resolve(handle)?.local,
    scopes,
    idOf: (page: RootsPage) => page.rows.map(row => row.handle),
    handleOf: (page: RootsPage, index: number) => page.rows[index]!.handle,
  }
}

const withoutTitles = (page: RootsPage) => ({ ...page, rows: page.rows.map(row => row.handle) })
/** The page with each directory group's own `path` removed: the one place a native directory may appear (ARS-025 section 2). Everything else is still scanned. */
const withoutGroupPaths = (page: RootsPage) => ({ ...page, rows: page.rows.map(row => ({ ...row, group: row.group.kind === "directory" ? { kind: row.group.kind, token: row.group.token } : row.group })) })

describe("roots page: wire and admission (ARS-025 sections 1 and 2)", () => {
  test("every admitted root is a handle and its exact title, in closed key sets with no native value", async () => {
    const markup = `<img src=x onerror=alert(1)>"'</script> ../../etc/passwd ses_leak café \u{1F600}`
    const w = world([
      root(0, { title: markup }),
      root(1, { archived: true, title: "Archived root" }),
      root(2, { fork: true, title: "Fork root" }),
      root(3, { title: undefined }),
      root(4, { title: "   " }),
      root(5, { eligible: false }),
      root(6, { title: "x".repeat(TITLE_MAX_UNITS) }),
      root(7, { title: "x".repeat(TITLE_MAX_UNITS + 1) }),
      root(8, { title: "bad\u0007title" }),
      root(9, { title: "lone \ud800 surrogate" }),
      root(10, { title: "Same title" }),
      root(11, { title: "Same title" }),
    ])
    const page = await w.ok()
    // Archived roots and fork roots are ordinary roots; the other location is not shown; a withheld title is null, never a replacement.
    expect(page.rows.map(row => row.title)).toEqual([markup, "Archived root", "Fork root", null, null, "x".repeat(TITLE_MAX_UNITS), null, null, null, "Same title", "Same title"])
    expect(Object.keys(page)).toEqual(["status", "rows", "continuation", "coverage", "empty"])
    expect(page).toMatchObject({ status: "ok", continuation: null, coverage: "end-reached", empty: false })
    for (const row of page.rows) {
      expect(Object.keys(row)).toEqual(["handle", "title", "group"])
      expect(row.handle).toMatch(HEX64)
      expect(row.group).toEqual({ kind: "directory", token: expect.stringMatching(HEX64), path: SECRET_PATH })
    }
    // Two Sessions with one title are two identities.
    expect(new Set(w.idOf(page)).size).toBe(page.rows.length)
    w.noNativeValue(withoutTitles(page))
    // One native read: no project, no parent, no directory, archive or order filter (ADR-013 rule 9, ARD-022 decision 2). Every row is judged under the database scope.
    expect(w.requests[0]).toEqual({ parentID: null, limit: NATIVE_PAGE_LIMIT })
    expect(new Set(w.scopes)).toEqual(new Set(["database"])) // the list ends only at an empty page, so more than one snapshot ran
    // The path check was asked of every row of every native page, none of them was found local, and no answer byte tells.
    expect(w.isLocalCalls()).toBe(12)
    expect(page.rows.every(row => w.localOf(row.handle) === false)).toBe(true)
    expect(w.reports).toEqual([])
  })

  test("one native read observes before it starts, the snapshot follows its reads, and one issuance closes the answer", async () => {
    const w = world([root(0, { eligible: false }), ...roots(2, 1)])
    await w.ok()
    // I3a: the pair is taken right before the read. ADR-011 section 7: the snapshot is acquired after it. Section 3: hPost after the snapshot.
    expect(w.events.filter(event => ["boundary", "list", "snapshot", "hPost", "marks"].includes(event))).toEqual(["boundary", "list", "snapshot", "boundary", "list", "snapshot", "hPost"])
  })

  test("one Session has one handle across repeated pages and controls, with and without a fingerprint key", async () => {
    for (const keyOn of [true, false]) {
      const w = world(roots(3))
      w.state.keyOn = keyOn
      const first = await w.ok()
      w.hw(4)
      const second = await w.ok()
      const third = await w.ok()
      expect(w.idOf(second)).toEqual(w.idOf(first))
      expect(w.idOf(third)).toEqual(w.idOf(first))
      expect(w.registry.size()).toEqual({ ids: 3, generations: 3 })
      // Repeated select controls on one handle: the same answer, from the Session's own read.
      for (let i = 0; i < 3; i++) expect(await w.catalog.select(w.handleOf(first, 1))).toEqual({ title: "Root title 1" })
      expect(w.registry.size()).toEqual({ ids: 3, generations: 3 })
    }
  })

  test("the mark baseline and the probe come from the same answers", async () => {
    const w = world(roots(1))
    w.hw(5)
    const first = await w.ok()
    w.hw(9)
    const second = await w.ok()
    expect(w.idOf(second)).toEqual(w.idOf(first))
    // The baseline is the first answer's own high-water mark; the probe covers it up to the second answer's own.
    expect(w.probes).toEqual([{ id: "ses_root_0", baselineHw: 5, hPre: 9 }])
    w.hw(12)
    w.state.contrary.add("ses_root_0")
    const third = await w.ok()
    expect(w.handleOf(third, 0)).not.toBe(w.handleOf(first, 0))
    expect(w.probes.at(-1)).toEqual({ id: "ses_root_0", baselineHw: 5, hPre: 12 })
  })
})

describe("continuations and paging", () => {
  test("a continuation is an owner key, never the native cursor, and is revisitable", async () => {
    const w = world(roots(120))
    const first = await w.ok()
    expect(first).toMatchObject({ coverage: "more-available", empty: false })
    // ROW_TARGET is a stopping target, not a cap (architect ruling 28722b60 at 69784f7): a native page is never cut.
    expect(first.rows).toHaveLength(NATIVE_PAGE_LIMIT)
    expect(NATIVE_PAGE_LIMIT).toBeGreaterThan(ROW_TARGET)
    expect(first.continuation).toMatch(HEX64)
    w.noNativeValue(first.continuation)
    const second = await w.ok(first.continuation!)
    expect(w.requests.at(-1)).toEqual({ cursor: `cursor-50-${SECRET_ID}`, limit: NATIVE_PAGE_LIMIT })
    const again = await w.ok(first.continuation!)
    expect(w.idOf(again)).toEqual(w.idOf(second))
    expect(second.continuation).not.toBe(first.continuation)
    const last = await w.ok(second.continuation!)
    expect(last.rows).toHaveLength(20)
    expect(last).toMatchObject({ coverage: "more-available" })
    const tail = await w.ok(last.continuation!)
    expect(tail).toMatchObject({ rows: [], continuation: null, coverage: "end-reached", empty: false })
    const all = [first, second, last].flatMap(page => w.idOf(page))
    expect(all).toHaveLength(120)
    expect(new Set(all).size).toBe(120)
  })

  test("the stopping target is not a cap: 19 rows then a whole native page of 50 give 69, and 20 rows stop at once", async () => {
    // The first native page admits ROW_TARGET - 1 roots and refuses the rest of its 50 rows, so the scan must continue to a second page of 50.
    const first = [...roots(ROW_TARGET - 1), ...Array.from({ length: NATIVE_PAGE_LIMIT - (ROW_TARGET - 1) }, (_, i) => root(500 + i, { eligible: false }))]
    const w = world([...first, ...roots(NATIVE_PAGE_LIMIT, 1000), ...roots(5, 2000)])
    const page = await w.ok()
    expect(first).toHaveLength(NATIVE_PAGE_LIMIT)
    expect(page.rows).toHaveLength(ROW_TARGET - 1 + NATIVE_PAGE_LIMIT)
    expect(page.rows).toHaveLength(69)
    expect(page).toMatchObject({ coverage: "more-available", empty: false })
    expect(w.requests).toHaveLength(2)
    expect(new Set(w.idOf(page)).size).toBe(69)
    // The second native page was kept whole: the next request starts at the third.
    const rest = await w.ok(page.continuation!)
    expect(rest.rows.map(row => row.title)).toEqual(Array.from({ length: 5 }, (_, i) => `Root title ${2000 + i}`))
    expect(w.requests[2]).toEqual({ cursor: `cursor-${2 * NATIVE_PAGE_LIMIT}-${SECRET_ID}`, limit: NATIVE_PAGE_LIMIT })
    // Exactly ROW_TARGET rows on the first native page stop the scan there.
    const exact = world([...roots(ROW_TARGET), ...Array.from({ length: NATIVE_PAGE_LIMIT - ROW_TARGET }, (_, i) => root(500 + i, { eligible: false })), ...roots(3, 3000)])
    const stopped = await exact.ok()
    expect(stopped.rows).toHaveLength(ROW_TARGET)
    expect(exact.requests).toHaveLength(1)
    expect(stopped.coverage).toBe("more-available")
  })

  test("select has exactly three outcomes: the title alone, changed, or unavailable", async () => {
    const w = world([root(0, { title: "Seen" })])
    const first = await w.ok()
    const ok = await w.catalog.select(first.rows[0]!.handle)
    expect(ok).toEqual({ title: "Seen" })
    expect(Object.keys(ok as object)).toEqual(["title"])
    w.rows.splice(0, 1, root(0, { created: 5_000 }))
    expect(await w.catalog.select(first.rows[0]!.handle)).toBe("changed")
    expect(await w.catalog.select("0".repeat(64))).toBe("unavailable")
  })

  test("51 roots cross a native page, and 2,001 roots are issued with no handle cap", async () => {
    const small = world(roots(51))
    const first = await small.ok()
    expect(first.rows).toHaveLength(50)
    expect(first.coverage).toBe("more-available")
    const rest = await small.ok(first.continuation!)
    expect(rest).toMatchObject({ rows: [{ title: "Root title 50" }], continuation: null, coverage: "end-reached" })

    const w = world(roots(2001))
    let page = await w.ok()
    const handles = new Set(w.idOf(page))
    while (page.continuation !== null) {
      page = await w.ok(page.continuation)
      for (const handle of w.idOf(page)) handles.add(handle)
    }
    expect(handles.size).toBe(2001)
    expect(w.registry.size()).toEqual({ ids: 2001, generations: 2001 })
  })

  test("sparse pages are followed to the bound, then reported as partial, never as empty", async () => {
    const found = [root(900), root(901)]
    for (const how of ["not-eligible", "placement-refused"] as const) {
      const foreign = Array.from({ length: SCAN_PAGE_BOUND * NATIVE_PAGE_LIMIT + 10 }, (_, i) => root(1000 + i, how === "not-eligible" ? { eligible: false } : {}))
      const w = world([...foreign, ...found])
      if (how === "placement-refused") for (const row of foreign) w.state.refused.add(row.id)
      const first = await w.ok()
      expect(w.requests).toHaveLength(SCAN_PAGE_BOUND)
      expect(first).toMatchObject({ rows: [], coverage: "scan-incomplete", empty: false })
      expect(first.continuation).toMatch(HEX64)
      const second = await w.ok(first.continuation!)
      expect(second.rows.map(row => row.title)).toEqual(["Root title 900", "Root title 901"])
      expect(second).toMatchObject({ continuation: null, coverage: "end-reached", empty: false })
      expect(w.registry.size().generations).toBe(2)
    }
  })

  test("empty is true only for a first request with no row at all", async () => {
    const none = world([])
    expect(await none.ok()).toEqual({ status: "ok", rows: [], continuation: null, coverage: "end-reached", empty: true })
    // Rows that were all refused are not an empty project.
    const refused = world(roots(2, 0).map(row => ({ ...row, eligible: false })))
    expect(await refused.ok()).toMatchObject({ rows: [], continuation: null, coverage: "end-reached", empty: false })
    // A continuation that reads the empty tail is not "no top-level Sessions".
    const tail = world(roots(NATIVE_PAGE_LIMIT))
    const first = await tail.ok()
    expect(first).toMatchObject({ coverage: "more-available", empty: false })
    expect(await tail.ok(first.continuation!)).toEqual({ status: "ok", rows: [], continuation: null, coverage: "end-reached", empty: false })
  })

  test("a held page names a minted key but writes no table until released: nothing is evicted before, and release stores and evicts once", async () => {
    // 25 roots are one whole native page: every first page names a key, and revisiting a key ends the list, so a revisit stores nothing.
    const w = world(roots(25))
    const keys: string[] = []
    for (let i = 0; i < CONTINUATION_BOUND; i++) keys.push((await w.ok()).continuation!)
    const held = await w.catalog.heldPage()
    if (held === "unavailable") throw new Error("expected a held page")
    const key = held.page.continuation!
    expect(key).toMatch(HEX64)
    expect(keys).not.toContain(key)
    // Held: the key is unknown, and the full table lost nothing.
    expect(await w.catalog.page(key)).toBe("unavailable")
    for (const kept of keys) expect(await w.catalog.page(kept)).not.toBe("unavailable")
    expect(held.release()).toBe(true)
    // Once: a second release changes nothing.
    expect(held.release()).toBe(false)
    expect(await w.catalog.page(key)).not.toBe("unavailable")
    expect(await w.catalog.page(keys[0])).toBe("unavailable")
    for (const kept of keys.slice(1)) expect(await w.catalog.page(kept)).not.toBe("unavailable")
    expect(w.reports).toEqual([])
  })

  test("a held page of an owner that ended stores nothing and releases nothing; one with no continuation releases without a write", async () => {
    const ended = world(roots(25))
    const held = await ended.catalog.heldPage()
    if (held === "unavailable") throw new Error("expected a held page")
    ended.abort.abort()
    expect(held.release()).toBe(false)
    expect(await ended.catalog.page(held.page.continuation!)).toBe("unavailable")
    const last = world(roots(3))
    const end = await last.catalog.heldPage()
    if (end === "unavailable") throw new Error("expected a held page")
    expect(end.page.continuation).toBeNull()
    expect(end.release()).toBe(true)
  })

  test("a continuation is evicted oldest first past the bound, and an unknown one is unavailable", async () => {
    const w = world(roots(400))
    const first = await w.ok()
    const issued = [first.continuation!]
    for (let i = 1; i < CONTINUATION_BOUND + 1; i++) issued.push((await w.ok()).continuation!)
    expect(new Set(issued).size).toBe(issued.length)
    expect(await w.catalog.page(issued[0])).toBe("unavailable")
    expect(await w.catalog.page(issued[1])).not.toBe("unavailable")
    for (const bad of ["", "0".repeat(64), "n1", `cursor-50-${SECRET_ID}`, 5 as unknown as string, null as unknown as string]) expect(await w.catalog.page(bad)).toBe("unavailable")
    // A failed or refused request leaves the table as it was.
    expect(w.reports).toEqual([])
  })

  test("a repeated or moved root is shown once, under one handle", async () => {
    // Root 0 is on the first native page; the host then moves it to the second (a rename), so the scan meets it twice.
    const rows = [root(0), ...Array.from({ length: NATIVE_PAGE_LIMIT - 1 }, (_, i) => root(100 + i, { eligible: false })), ...Array.from({ length: 55 }, (_, i) => root(200 + i, { eligible: false }))]
    const w = world(rows)
    w.state.afterList = call => {
      if (call !== 1) return
      const moved = w.rows.shift()!
      w.rows.splice(60, 0, moved)
    }
    const page = await w.ok()
    expect(page.rows.map(row => row.title)).toEqual(["Root title 0"])
    expect(w.registry.size()).toEqual({ ids: 1, generations: 1 })
    expect(w.listCalls()).toBeGreaterThan(1)
  })

  test("a root that changed between two reads of one answer is a conflict: unavailable, nothing issued", async () => {
    const rows = [root(0), ...Array.from({ length: NATIVE_PAGE_LIMIT - 1 }, (_, i) => root(100 + i, { eligible: false })), ...Array.from({ length: 55 }, (_, i) => root(200 + i, { eligible: false }))]
    const w = world(rows)
    w.state.afterList = call => {
      if (call !== 1) return
      const moved = w.rows.shift()!
      w.rows.splice(60, 0, { ...moved, created: 777 })
    }
    expect(await w.catalog.page()).toBe("unavailable")
    expect(w.registry.size()).toEqual({ ids: 0, generations: 0 })
    expect(w.reports).toEqual([FIXED_REPORT])
  })
})

describe("failed and hostile sources", () => {
  /** What the registry may hold after the failure: the IDs of the same read that were observed before the stale one was found (ARS-024 section 9, "a withheld control still records the observation"). */
  const failures: Array<[string, (w: ReturnType<typeof world>) => void, Row[], { ids: number; generations: number }?]> = [
    ["the first native read fails", w => { w.state.listFails = true }, roots(3)],
    ["a later native read fails after good pages", w => { w.state.failListAt = 1 }, [root(0), ...Array.from({ length: 60 }, (_, i) => root(100 + i, { eligible: false }))]],
    ["the supplied source throws", w => { w.state.snapshotThrows = true }, roots(3)],
    ["a later snapshot is unavailable", w => { w.state.placementUnavailableAt = 2 }, [root(0), ...Array.from({ length: 60 }, (_, i) => root(100 + i, { eligible: false }))]],
    ["F2 reports a stored creation time that differs (T7)", w => { w.state.mismatch.add("ses_root_1") }, roots(3), { ids: 2, generations: 2 }],
    ["the lookup contract is broken (a fingerprint without a slug lookup)", w => { w.state.badLookup = true }, roots(3)],
  ]
  for (const [name, arrange, rows, held] of failures) {
    test(`${name}: the whole request is unavailable, shows no row, releases no handle and leaks nothing`, async () => {
      const w = world(rows)
      const earlier = world(roots(60))
      const valid = await earlier.ok()
      arrange(w)
      expect(await w.catalog.page()).toBe("unavailable")
      // Rows read before the failure are dropped. A failed read or source issues nothing; a stale ID (T7) never gets a generation.
      expect(w.registry.size()).toEqual(held ?? { ids: 0, generations: 0 })
      expect(w.registry.resolve("0".repeat(64))).toBeUndefined()
      for (const report of w.reports) {
        expect(report).toBe(FIXED_REPORT)
        w.noNativeValue(report)
      }
      // Not stuck: the same owner answers the next request once the source recovers, and a continuation issued earlier still works.
      w.state.listFails = false; w.state.failListAt = undefined; w.state.snapshotThrows = false
      w.state.placementUnavailableAt = undefined; w.state.mismatch.clear(); w.state.badLookup = false
      expect((await w.ok()).rows.length).toBeGreaterThan(0)
      expect(await earlier.ok(valid.continuation!)).toMatchObject({ coverage: expect.any(String) })
    })
  }

  test("mixed and malformed native rows fail the whole read and are never skipped", async () => {
    const cases: Array<[string, Row[]]> = [
      ["a child row in a roots read", [root(0), root(1, { parentID: "ses_root_0" })]],
      ["no creation time", [root(0), root(1, { created: null })]],
      ["a negative creation time", [root(0), root(1, { created: -1 })]],
      ["a fractional creation time", [root(0), root(1, { created: 1.5 })]],
      ["an ID outside the alphabet", [root(0), { ...root(1), id: "ses/../x" }]],
      ["a repeated ID in one read", [root(0), root(0)]],
    ]
    for (const [name, rows] of cases) {
      const w = world(rows)
      w.state.ignoreRootFilter = true
      expect(await w.catalog.page(), name).toBe("unavailable")
      expect(w.registry.size(), name).toEqual({ ids: 0, generations: 0 })
      expect(w.reports.length, name).toBe(1)
      w.noNativeValue(w.reports)
    }
  })

  test("a moving or missing record between the list and the snapshot is only a refused row", async () => {
    const w = world(roots(4))
    w.state.refused.add("ses_root_1")
    w.state.absent.add("ses_root_2")
    const page = await w.ok()
    // Refused: no row, no handle issued. No F2 row: still admitted, with an unverified generation.
    expect(page.rows.map(row => row.title)).toEqual(["Root title 0", "Root title 2", "Root title 3"])
    expect(w.registry.size()).toEqual({ ids: 3, generations: 3 })
  })
})

describe("diagnostics are one fixed message (canaries)", () => {
  let nameReads = 0
  /** Foreign thrown values: nothing about any of them may reach a report or a response, and the owner never even asks for a name. */
  const thrown: Array<[string, () => unknown]> = [
    ["an error with a hostile name, message, cause and stack", () => Object.assign(new Error(`${CANARY} message ${SECRET_PATH}`, { cause: `${CANARY} cause` }), { name: `${CANARY}_NAME ${SECRET_ID}`, stack: `${CANARY} stack` })],
    ["an error whose name is a getter", () => Object.defineProperty(new Error(CANARY), "name", { get() { nameReads++; return CANARY } })],
    ["an error whose name getter throws", () => Object.defineProperty(new Error(CANARY), "name", { get() { nameReads++; throw new Error(CANARY) } })],
    ["a string", () => `${CANARY} ${SECRET_PATH}`],
    ["a plain object with a name and message", () => ({ name: CANARY, message: CANARY, cause: CANARY })],
    ["null", () => null],
    ["undefined", () => undefined],
  ]
  const noCanary = (value: unknown) => {
    const text = JSON.stringify(value) ?? ""
    for (const leaked of [CANARY, SECRET_ID, SECRET_PATH, "NAME", "stack"]) expect(text).not.toContain(leaked)
  }

  for (const [name, make] of thrown) {
    test(`roots page, ${name}: every failing dependency reports only the fixed message`, async () => {
      for (const where of ["list", "snapshot", "highWater", "boundary"]) {
        const w = world(roots(3))
        w.state.thrown = make()
        w.state.throwIn.add(where)
        expect(await w.catalog.page(), where).toBe("unavailable")
        expect(w.reports, where).toEqual([FIXED_REPORT])
        noCanary(w.reports)
        expect(w.registry.size().generations, where).toBe(0)
        // The owner is not stuck, and a retry is clean.
        w.state.throwIn.clear()
        const page = await w.ok()
        noCanary(withoutTitles(page))
        expect(w.reports, where).toEqual([FIXED_REPORT])
      }
      expect(nameReads).toBe(0)
    })

    test(`select, ${name}: the source, the registry and the probe report only the fixed message; the host is silent`, async () => {
      for (const where of ["get", "snapshot", "highWater", "boundary"]) {
        const w = world(roots(2))
        const page = await w.ok()
        w.state.thrown = make()
        w.state.throwIn.add(where)
        expect(await w.catalog.select(page.rows[0]!.handle), where).toBe("unavailable")
        expect(w.reports, where).toEqual(where === "get" ? [] : [FIXED_REPORT])
        noCanary(w.reports)
        w.state.throwIn.clear()
        expect(await w.catalog.select(page.rows[0]!.handle), where).toEqual({ title: "Root title 0" })
      }
      expect(nameReads).toBe(0)
    })

    test(`a throwing mark probe, ${name}, is unverified: the handle stays and nothing is reported`, async () => {
      const w = world(roots(2))
      const first = await w.ok()
      w.hw(3)
      w.state.thrown = make()
      w.state.throwIn.add("marks")
      const second = await w.ok()
      expect(w.idOf(second)).toEqual(w.idOf(first))
      expect(await w.catalog.select(first.rows[1]!.handle)).toEqual({ title: "Root title 1" })
      expect(w.events).toContain("marks")
      expect(w.reports).toEqual([])
      noCanary(withoutGroupPaths(second))
      expect(nameReads).toBe(0)
    })
  }

  test("a registry or source contract violation names no value either", async () => {
    const w = world(roots(2))
    w.state.badLookup = true
    expect(await w.catalog.page()).toBe("unavailable")
    const page = world(roots(1))
    const ok = await page.ok()
    page.hw(0)
    page.state.badLookup = true
    expect(await page.catalog.select(ok.rows[0]!.handle)).toBe("unavailable")
    for (const report of [...w.reports, ...page.reports]) expect(report).toBe(FIXED_REPORT)
    expect(w.reports).toHaveLength(1)
    expect(page.reports).toHaveLength(1)
  })

  test("no report is made once the owner has ended", async () => {
    const w = world(roots(2))
    w.state.thrown = new Error(CANARY)
    w.state.throwIn.add("snapshot")
    w.abort.abort()
    expect(await w.catalog.page()).toBe("unavailable")
    expect(w.reports).toEqual([])
  })
})

describe("generations: superseded handles, stale reads and titles", () => {
  test("a replaced Session gets a new handle, and the old one is changed, never the new title", async () => {
    const w = world([root(0, { title: "Old title" })])
    const first = await w.ok()
    const oldHandle = w.handleOf(first, 0)
    // OpenCode replaces the record: another creation time and another title under the same ID.
    w.rows.splice(0, 1, root(0, { title: "New title", created: 5_000 }))
    const second = await w.ok()
    expect(second.rows[0]).toEqual({ handle: expect.stringMatching(HEX64), title: "New title", group: expect.any(Object) })
    expect(second.rows[0]!.handle).not.toBe(oldHandle)
    expect(await w.catalog.select(oldHandle)).toBe("changed")
    expect(await w.catalog.select(oldHandle)).toBe("changed")
    expect(await w.catalog.select(second.rows[0]!.handle)).toEqual({ title: "New title" })
    // A page after it names only the new lifetime.
    expect(w.idOf(await w.ok())).toEqual([second.rows[0]!.handle])
  })

  test("a same-time slug replacement is detected on a fresh read when the fingerprint is known, and not when it is not (L2)", async () => {
    const known = world([root(0)])
    const first = await known.ok()
    known.rows.splice(0, 1, root(0, { slug: "another-slug-entirely" }))
    // Select is a fresh read: it supersedes the handle it was given, and answers "This view changed" without a handle.
    expect(await known.catalog.select(known.handleOf(first, 0))).toBe("changed")
    const second = await known.ok()
    expect(second.rows[0]!.handle).not.toBe(known.handleOf(first, 0))
    expect(await known.catalog.select(second.rows[0]!.handle)).toEqual({ title: "Root title 0" })

    const blind = world([root(0)])
    blind.state.keyOn = false
    const one = await blind.ok()
    blind.rows.splice(0, 1, root(0, { slug: "another-slug-entirely" }))
    // Unverified, not different: the handle stays and the Session is served on its own native admission.
    expect(blind.idOf(await blind.ok())).toEqual(blind.idOf(one))
    expect(await blind.catalog.select(blind.handleOf(one, 0))).toEqual({ title: "Root title 0" })
  })

  test("a superseded handle of a Session that is not admitted now is unavailable, and no title is kept", async () => {
    const w = world([root(0, { title: "Seen once" })])
    const first = await w.ok()
    const handle = w.handleOf(first, 0)
    w.rows.splice(0, 1, root(0, { title: "Replaced", created: 9_000 }))
    await w.ok()
    w.state.refused.add("ses_root_0")
    expect(await w.catalog.select(handle)).toBe("unavailable")
    expect(await w.ok()).toMatchObject({ rows: [], empty: false })
    w.state.refused.clear()
    // Nothing from before survives: the title is the one this request's record carries.
    w.rows.splice(0, 1, root(0, { title: "Replaced again", created: 9_000 }))
    expect((await w.ok()).rows.map(row => row.title)).toEqual(["Replaced again"])
  })

  test("an overlapping answer that began before a change is stale (T6): unavailable, no handle, and the retry is current", async () => {
    const w = world([root(0, { slug: "A", created: 100 })])
    const first = await w.ok()
    const gate = deferred()
    w.state.holdList = gate.promise
    const slow = w.catalog.page() // reads (100, A) and waits
    await Promise.resolve()
    w.rows.splice(0, 1, root(0, { slug: "B", created: 200 }))
    const quick = await w.ok() // completes first: T4, a new generation
    expect(quick.rows[0]!.handle).not.toBe(w.handleOf(first, 0))
    expect(w.registry.size()).toEqual({ ids: 1, generations: 2 })
    gate.release()
    expect(await slow).toBe("unavailable")
    expect(w.registry.size()).toEqual({ ids: 1, generations: 2 })
    expect(w.reports).toEqual([])
    // The real A to B to A is a new generation of its own, never the first handle again.
    w.rows.splice(0, 1, root(0, { slug: "A", created: 100 }))
    const back = await w.ok()
    expect(w.idOf(back)).not.toContain(w.handleOf(first, 0))
    expect(w.idOf(back)).not.toContain(quick.rows[0]!.handle)
    expect(w.registry.size()).toEqual({ ids: 1, generations: 3 })
  })
})

describe("select (ARS-024 section 6, handle-only fresh read)", () => {
  test("serves the title of the Session's own admission read, with one Session read and no list", async () => {
    const w = world(roots(3))
    const page = await w.ok()
    const requests = w.requests.length
    w.state.getTitles.set("ses_root_1", "Renamed since the list")
    expect(await w.catalog.select(w.handleOf(page, 1))).toEqual({ title: "Renamed since the list" })
    expect(w.gets).toEqual(["ses_root_1"])
    expect(w.requests).toHaveLength(requests)
    // Order: observe, then the read, then the snapshot, then hPost.
    expect(w.events.filter(event => event !== "marks").slice(-5)).toEqual(["boundary", "get", "isLocal", "snapshot", "hPost"])
    w.state.getTitles.set("ses_root_1", null)
    expect(await w.catalog.select(w.handleOf(page, 1))).toEqual({ title: null })
    w.state.getTitles.set("ses_root_1", "x".repeat(TITLE_MAX_UNITS + 1))
    expect(await w.catalog.select(w.handleOf(page, 1))).toEqual({ title: null })
  })

  test("an unknown, malformed, foreign or never-issued handle is unavailable without a native read", async () => {
    const w = world(roots(2))
    const other = world(roots(2))
    const foreign = await other.ok()
    await w.ok()
    const before = w.gets.length
    for (const bad of ["", "x", "0".repeat(64), "A".repeat(64), "0".repeat(63), "0".repeat(65), foreign.rows[0]!.handle, 5 as unknown as string, undefined as unknown as string])
      expect(await w.catalog.select(bad)).toBe("unavailable")
    expect(w.gets).toHaveLength(before)
    expect(w.reports).toEqual([])
  })

  test("a Session that is gone, unreadable, another record, out of scope or refused is unavailable, and an expected miss is silent", async () => {
    const w = world(roots(8))
    const page = await w.ok()
    const handle = (n: number) => w.handleOf(page, n)
    w.state.getFails.add("ses_root_0")
    w.rows.splice(1, 1, { ...w.rows[1]!, eligible: false })
    w.state.refused.add("ses_root_2")
    for (const n of [0, 1, 2]) expect(await w.catalog.select(handle(n))).toBe("unavailable")
    expect(w.reports).toEqual([])
    // The host answers the read of one Session with the record of another, which is local and admitted: it never names the asked Session.
    const swapped = world(roots(2))
    const swappedPage = await swapped.ok()
    swapped.state.getAs.set("ses_root_0", "ses_root_1")
    expect(await swapped.catalog.select(swappedPage.rows[0]!.handle)).toBe("unavailable")
    expect(swapped.registry.size()).toEqual({ ids: 2, generations: 2 })
    // The source cannot answer, or is inconsistent: unavailable, and the owner reports a fixed message.
    w.state.placementUnavailableAt = 99
    for (const [arrange, n] of [
      [() => { w.state.mismatch.add("ses_root_3") }, 3],
      [() => { w.state.snapshotThrows = true }, 4],
    ] as const) { arrange(); expect(await w.catalog.select(handle(n))).toBe("unavailable") }
    for (const report of w.reports) w.noNativeValue(report)
    expect(w.reports).toHaveLength(1)
    expect(w.registry.size().generations).toBe(8)
  })

  test("a record with no valid creation time is unavailable and reported, never a generation", async () => {
    const w = world(roots(1))
    const page = await w.ok()
    w.rows.splice(0, 1, { ...w.rows[0]!, created: null })
    expect(await w.catalog.select(w.handleOf(page, 0))).toBe("unavailable")
    expect(w.reports).toHaveLength(1)
    expect(w.registry.size()).toEqual({ ids: 1, generations: 1 })
  })
})

describe("owner lifetime (I3)", () => {
  test("after disposal every page, select and continuation is unavailable, and nothing is reported", async () => {
    const w = world(roots(120))
    const first = await w.ok()
    w.abort.abort()
    expect(w.catalog.live()).toBe(false)
    expect(await w.catalog.page()).toBe("unavailable")
    expect(await w.catalog.page(first.continuation!)).toBe("unavailable")
    expect(await w.catalog.select(first.rows[0]!.handle)).toBe("unavailable")
    expect(w.registry.size()).toEqual({ ids: 0, generations: 0 })
    expect(w.registry.resolve(first.rows[0]!.handle)).toBeUndefined()
    w.state.listFails = true
    expect(await w.catalog.page()).toBe("unavailable")
    expect(w.reports).toEqual([])
  })

  test("a page in flight when the owner ends is abandoned: no handle, no continuation, no report", async () => {
    const w = world(roots(120))
    const gate = deferred()
    w.state.holdList = gate.promise
    const pending = w.catalog.page()
    await Promise.resolve()
    w.abort.abort()
    gate.release()
    expect(await pending).toBe("unavailable")
    expect(w.registry.size()).toEqual({ ids: 0, generations: 0 })
    expect(w.reports).toEqual([])
    expect(w.events.filter(event => event === "hPost")).toEqual([])
  })

  test("a select in flight when the owner ends is abandoned", async () => {
    const w = world(roots(2))
    const page = await w.ok()
    const gate = deferred()
    w.state.holdGet = gate.promise
    const pending = w.catalog.select(w.handleOf(page, 0))
    await Promise.resolve()
    w.abort.abort()
    gate.release()
    expect(await pending).toBe("unavailable")
    expect(w.reports).toEqual([])
  })

  test("an owner ended from inside the supplied source abandons even an answer that issues nothing", async () => {
    const refused = world(roots(2))
    for (const row of refused.rows) refused.state.refused.add(row.id)
    // The last snapshot of the scan (the empty tail) is the one that ends the owner; nothing after it checks the lifetime but the answer itself.
    refused.state.abortAtSnapshot = 2
    expect(await refused.catalog.page()).toBe("unavailable")
    const issued = world(roots(2))
    issued.state.abortAtSnapshot = 2
    expect(await issued.catalog.page()).toBe("unavailable")
    expect(issued.registry.size()).toEqual({ ids: 0, generations: 0 })
    expect(issued.reports.concat(refused.reports)).toEqual([])
  })

  test("an owner built on an ended lifetime does nothing", async () => {
    const ended = new AbortController()
    ended.abort()
    const w = world(roots(2), { signal: ended.signal })
    expect(w.catalog.live()).toBe(false)
    expect(await w.catalog.page()).toBe("unavailable")
    expect(w.events).toEqual([])
    expect(w.requests).toEqual([])
  })

  test("a restart is a new registry: every old handle and continuation is unknown and new handles are new", async () => {
    const rows = roots(60)
    const before = world(rows)
    const first = await before.ok()
    const after = world(rows)
    const next = await after.ok()
    expect(await after.catalog.select(first.rows[0]!.handle)).toBe("unavailable")
    expect(await after.catalog.page(first.continuation!)).toBe("unavailable")
    expect(after.idOf(next).some(handle => before.idOf(first).includes(handle))).toBe(false)
    expect(after.gets).toEqual([])
    expect(after.registry.resolve(next.rows[0]!.handle)).toMatchObject({ g: 0, state: "current" })
  })

  test("two live owners never share handles, titles or continuations", async () => {
    const a = world([root(0, { title: "Owner A" })])
    const b = world([root(0, { title: "Owner B" })])
    const pageA = await a.ok()
    const pageB = await b.ok()
    expect(pageA.rows[0]!.handle).not.toBe(pageB.rows[0]!.handle)
    expect(await b.catalog.select(pageA.rows[0]!.handle)).toBe("unavailable")
    expect(await a.catalog.select(pageA.rows[0]!.handle)).toEqual({ title: "Owner A" })
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------
// ARD-022 milestone 1: the database's roots, each row judged by placement under its own project, grouped by an opaque token (decisions 1 to 3).

describe("the database's roots (ARD-022 decisions 1 and 2)", () => {
  test("every project and directory of the database is listed in native order, whichever the owner is, and the path check only scopes the handle", async () => {
    const w = world([
      root(0, { projectID: "prj_atlas", directory: "/src/atlas" }),
      root(1, { projectID: "prj_beacon", directory: "/src/beacon" }),
      root(2, { projectID: "prj_cairn", directory: "/src/deleted-since" }), // a directory that no longer exists is still eligible: no realpath is taken
      root(3, { eligible: false, projectID: "prj_beacon" }), // placed, moved or contradicted: placement's refusal, not the project's
      root(4), // the owner's own project
    ])
    const page = await w.ok()
    expect(page.rows.map(row => row.title)).toEqual(["Root title 0", "Root title 1", "Root title 2", "Root title 4"])
    expect(w.isLocalCalls()).toBe(5) // asked of every raw row, the refused one included: it is asked before placement can say
    // Select is judged the same way: any admitted root of the database; the path check scopes its handle and does not decide whether it is shown.
    expect(await w.catalog.select(page.rows[1]!.handle)).toEqual({ title: "Root title 1" })
    expect(await w.catalog.select(page.rows[2]!.handle)).toEqual({ title: "Root title 2" })
    expect(w.isLocalCalls()).toBe(7)
    expect(new Set(w.scopes)).toEqual(new Set(["database"]))
  })

  test("a root that placement refuses stays unlisted and unselectable in any project", async () => {
    const w = world([root(0, { projectID: "prj_beacon" }), root(1, { projectID: "prj_beacon" })])
    const page = await w.ok()
    w.rows.splice(1, 1, { ...w.rows[1]!, eligible: false })
    expect(await w.catalog.select(page.rows[0]!.handle)).toEqual({ title: "Root title 0" })
    expect(await w.catalog.select(page.rows[1]!.handle)).toBe("unavailable")
    expect(w.reports).toEqual([])
  })
})

describe("working-directory groups (ARD-022 decision 3)", () => {
  const at = (n: number, projectID: string, directory: string, extra: Partial<Row> = {}) => root(n, { projectID, directory, ...extra })
  const groupOf = (page: RootsPage, index: number) => page.rows[index]!.group
  const token = (page: RootsPage, index: number) => { const group = groupOf(page, index); return group.kind === "directory" ? group.token : undefined }

  test("one token per exact (project, directory): the same key shares it, any other key does not, aliases and lookalikes are separate", async () => {
    const w = world([
      at(0, "prj_atlas", "/src/atlas"),
      at(1, "prj_beacon", "/src/beacon"),
      at(2, "prj_atlas", "/src/atlas"),
      at(3, "prj_zed", "/src/atlas"), // the same directory string in another project
      at(4, "prj_atlas", "/src/atlas/"), // another spelling of the same directory
      at(5, "prj_atlas", "/src/Atlas"),
    ])
    const page = await w.ok()
    const directories = ["/src/atlas", "/src/beacon", "/src/atlas", "/src/atlas", "/src/atlas/", "/src/Atlas"]
    for (let i = 0; i < 6; i++) expect(groupOf(page, i)).toEqual({ kind: "directory", token: expect.stringMatching(HEX64), path: directories[i] })
    expect(token(page, 0)).toBe(token(page, 2))
    expect(new Set([0, 1, 3, 4, 5].map(i => token(page, i))).size).toBe(5)
    expect(token(page, 1)).not.toBe(token(page, 0))
    // Keys do not run together: ("ab", "c") and ("a", "bc") are different inputs.
    const joined = world([at(0, "ab", "c"), at(1, "a", "bc")])
    const two = await joined.ok()
    expect(token(two, 0)).not.toBe(token(two, 1))
  })

  test("the token is a keyed digest: it names no project, path or count and cannot be checked against a guessed key without the owner's secret", async () => {
    const w = world([at(0, "prj_atlas", "/src/atlas"), at(1, "prj_atlas", "/src/atlas"), at(2, "prj_beacon", "/src/beacon")])
    const page = await w.ok()
    // The path travels beside the token (see "the path of a directory group" below); the token itself names none of it.
    const text = JSON.stringify([0, 1, 2].map(i => token(page, i)))
    for (const leaked of ["/src", "prj_atlas", "prj_beacon", "atlas", "beacon"]) expect(text).not.toContain(leaked)
    // Neither an unkeyed digest of the key nor one under a guessed key reproduces it.
    const prefixed = (value: string) => { const bytes = Buffer.from(value); const length = Buffer.alloc(4); length.writeUInt32BE(bytes.length); return Buffer.concat([length, bytes]) }
    const key = Buffer.concat([prefixed("prj_atlas"), prefixed("/src/atlas")])
    expect(token(page, 0)).not.toBe(createHash("sha256").update(key).digest("hex"))
    expect(token(page, 0)).not.toBe(createHmac("sha256", Buffer.alloc(32)).update(key).digest("hex"))
    expect(token(page, 0)).not.toBe(createHmac("sha256", "prj_atlas").update("/src/atlas").digest("hex"))
    // Tokens are not ordered and not sequential: two keys are two unrelated 64-hex values.
    expect(token(page, 0)).not.toBe(token(page, 2))
  })

  test("a token is stable for the whole owner lifetime across pages and refreshes, and a new lifetime has new tokens", async () => {
    // 120 roots over two keys, so every native page names both keys.
    const rows = Array.from({ length: 120 }, (_, i) => (i % 2 === 0 ? at(i, "prj_atlas", "/src/atlas") : at(i, "prj_beacon", "/src/beacon")))
    const w = world(rows)
    const walk = async () => {
      const seen = new Map<string, Set<string>>()
      let page = await w.ok()
      for (;;) {
        for (const row of page.rows) {
          const key = Number(row.title!.split(" ").at(-1)) % 2 === 0 ? "atlas" : "beacon"
          if (row.group.kind !== "directory") throw new Error("expected a directory group")
          seen.set(key, (seen.get(key) ?? new Set()).add(row.group.token))
        }
        if (page.continuation === null) break
        page = await w.ok(page.continuation)
      }
      return seen
    }
    const first = await walk()
    expect([...first.keys()].sort()).toEqual(["atlas", "beacon"])
    for (const tokens of first.values()) expect(tokens.size).toBe(1) // one token per key over every page
    const again = await walk() // a refresh: same lifetime
    expect(again).toEqual(first)
    const restarted = await world(rows).ok()
    expect(token(restarted, 0)).not.toBe([...first.get("atlas")!][0])
    expect(token(restarted, 1)).not.toBe([...first.get("beacon")!][0])
  })

  test("a root that OpenCode may run in another directory, or whose schema cannot say, is unknown; grouping never refuses a row", async () => {
    const w = world([at(0, "prj_atlas", "/src/atlas"), at(1, "prj_atlas", "/src/atlas", { separateExecution: true }), at(2, "prj_atlas", "/src/atlas")])
    const page = await w.ok()
    expect(page.rows.map(row => row.group.kind)).toEqual(["directory", "unknown", "directory"])
    expect(groupOf(page, 1)).toEqual({ kind: "unknown" })
    expect(page.rows).toHaveLength(3)
    // A host whose `session_v2.metadata` is not TEXT: the snapshot cannot say for any row, so every root is unknown and none is refused.
    const blind = world(roots(4))
    blind.state.noExecutionColumn = true
    const none = await blind.ok()
    expect(none.rows).toHaveLength(4)
    expect(none.rows.every(row => row.group.kind === "unknown")).toBe(true)
  })

  test("a key that is not well-formed text is never given a token, so two different keys cannot share one", async () => {
    const w = world([at(0, "prj_atlas", "/src/lone-\ud800-a"), at(1, "prj_atlas", "/src/lone-\ud800-b"), at(2, "prj_atlas", "/src/ok")])
    const page = await w.ok()
    expect(page.rows.map(row => row.group.kind)).toEqual(["unknown", "unknown", "directory"])
  })

  test("a group never blocks or refuses a page: 10,000 distinct directories are all answered, each with its own token", async () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => at(i, "prj_atlas", `/src/dir-${i}`))
    const w = world(rows)
    const tokens = new Set<string>()
    let shown = 0
    let page = await w.ok()
    for (;;) {
      for (const row of page.rows) {
        shown++
        if (row.group.kind !== "directory") throw new Error("expected a directory group")
        tokens.add(row.group.token)
      }
      if (page.continuation === null) break
      page = await w.ok(page.continuation)
    }
    expect(shown).toBe(10_000)
    expect(tokens.size).toBe(10_000)
    expect(w.reports).toEqual([])
  }, 60_000)

  test("after the owner ends no page is answered, and a page answered before keeps the token it was given", async () => {
    const w = world([at(0, "prj_atlas", "/src/atlas")])
    const first = await w.ok()
    w.abort.abort()
    expect(await w.catalog.page()).toBe("unavailable")
    expect(first.rows[0]!.group).toEqual({ kind: "directory", token: expect.stringMatching(HEX64), path: "/src/atlas" })
  })

  // ARD-022 "Path for display" (seventh revision), ARS-025 section 2: the directory string that keyed the token rides along on the row, for the rail's display only.
  describe("the path of a directory group (BR-010 at 450a3c77)", () => {
    const pathOf = (page: RootsPage, index: number) => { const group = groupOf(page, index); return group.kind === "directory" ? group.path : undefined }

    test("a directory group is exactly kind, token, path in that order, and path is the record's directory character for character", async () => {
      const odd = ["/", "//", "/src/atlas/", "relative/dir", "/src/with space/", " /leading and trailing ", "/src/back\\slash/dir", "/src/caf\u00e9/\u{1F4C1}", "/src/a\u202eb", "/src/tab\tnewline\n", "/SRC/Atlas", "/src/./x/../y", "~/home/short", "C:\\work\\repo"]
      const w = world(odd.map((directory, n) => at(n, "prj_atlas", directory)))
      const page = await w.ok()
      expect(page.rows).toHaveLength(odd.length)
      odd.forEach((directory, i) => {
        const group = groupOf(page, i)
        expect(Object.keys(group)).toEqual(["kind", "token", "path"])
        expect(pathOf(page, i)).toBe(directory)
      })
    })

    test("an empty directory is unknown and carries no path; an unknown group never carries or guesses one", async () => {
      const w = world([at(0, "prj_atlas", ""), at(1, "prj_atlas", "/src/atlas", { separateExecution: true }), at(2, "prj_atlas", "/src/lone-\ud800"), at(3, "prj_atlas", "/src/atlas")])
      const page = await w.ok()
      expect(page.rows.map(row => row.group)).toEqual([{ kind: "unknown" }, { kind: "unknown" }, { kind: "unknown" }, { kind: "directory", token: expect.stringMatching(HEX64), path: "/src/atlas" }])
      for (const row of page.rows.slice(0, 3)) expect(Object.keys(row.group)).toEqual(["kind"])
      const blind = world(roots(2))
      blind.state.noExecutionColumn = true
      for (const row of (await blind.ok()).rows) expect(row.group).toEqual({ kind: "unknown" })
    })

    test("one directory string under two projects is two tokens with the same path; the path never identifies the group", async () => {
      const w = world([at(0, "prj_atlas", "/src/main"), at(1, "prj_zed", "/src/main"), at(2, "prj_atlas", "/src/main")])
      const page = await w.ok()
      expect([0, 1, 2].map(i => pathOf(page, i))).toEqual(["/src/main", "/src/main", "/src/main"])
      expect(token(page, 0)).toBe(token(page, 2))
      expect(token(page, 0)).not.toBe(token(page, 1))
    })

    test("a path is on a shown row only: a refused or excluded Session contributes no row and so no path, and nothing else carries the directory", async () => {
      const w = world([at(0, "prj_atlas", "/src/shown"), at(1, "prj_atlas", "/canary/refused", { eligible: false }), at(2, "prj_atlas", "/canary/archived-elsewhere", { eligible: false })])
      const page = await w.ok()
      expect(page.rows).toHaveLength(1)
      expect(JSON.stringify(page)).not.toContain("canary")
      // Only the group's own `path` holds a native directory; the row's other fields, the page's and every report hold none.
      expect(JSON.stringify({ ...page, rows: page.rows.map(row => ({ handle: row.handle, title: row.title, kind: row.group.kind })) })).not.toContain("/src")
      expect(w.reports).toEqual([])
      expect(await w.catalog.select(page.rows[0]!.handle)).toEqual({ title: "Root title 0" })
    })

    test("the path is the very string that keyed the token, from the same record: another spelling is another group, not a normalized one", async () => {
      const w = world([at(0, "prj_atlas", "/src/atlas"), at(1, "prj_atlas", "/src/atlas/"), at(2, "prj_atlas", "/src/atlas")])
      const page = await w.ok()
      expect([0, 1, 2].map(i => pathOf(page, i))).toEqual(["/src/atlas", "/src/atlas/", "/src/atlas"])
      expect(token(page, 0)).toBe(token(page, 2))
      expect(token(page, 0)).not.toBe(token(page, 1))
    })
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------
// ARS-024 "Who passes which scope": each issued row carries its own PROVEN scope.

describe("the scope of an issued row (ARS-024 amendment; ARD-022 decision 5)", () => {
  test("the path check of every native row is awaited before that page's snapshot, and a row is readable-here only when it returned true", async () => {
    const w = world([root(0), root(1, { projectID: "prj_beacon" }), root(2, { eligible: false }), root(3)])
    w.state.local = new Set(["ses_root_0", "ses_root_2"]) // 2 is local to this instance but placement refuses it: never shown, never scoped
    w.events.length = 0
    const page = await w.ok()
    // Every row is asked in native order, then the snapshot; the list ends at an empty page, which asks nothing.
    expect(w.events.filter(event => ["list", "isLocal", "snapshot"].includes(event))).toEqual(["list", "isLocal", "isLocal", "isLocal", "isLocal", "snapshot", "list", "snapshot"])
    expect(w.checked).toEqual(["ses_root_0", "ses_root_1", "ses_root_2", "ses_root_3"])
    expect(page.rows.map(row => row.title)).toEqual(["Root title 0", "Root title 1", "Root title 3"])
    expect(page.rows.map(row => w.localOf(row.handle))).toEqual([true, false, false])
    // The scope changes no byte the browser sees: same keys, same order, handles of the registry's own kind.
    for (const row of page.rows) expect(Object.keys(row)).toEqual(["handle", "title", "group"])
  })

  test("select scopes its handle by the path check of the record it read, awaited before its snapshot, and never changes the answer", async () => {
    const w = world([root(0), root(1, { projectID: "prj_beacon" })])
    w.state.local = new Set(["ses_root_0"])
    const page = await w.ok()
    expect(await w.catalog.select(page.rows[0]!.handle)).toEqual({ title: "Root title 0" })
    expect(await w.catalog.select(page.rows[1]!.handle)).toEqual({ title: "Root title 1" })
    expect(w.localOf(page.rows[0]!.handle)).toBe(true)
    expect(w.localOf(page.rows[1]!.handle)).toBe(false)
  })

  test("a Session this instance can read stays local when a later read lists it from elsewhere, and a never-local one becomes local when a read proves it readable", async () => {
    const w = world([root(0), root(1)])
    w.state.local = new Set(["ses_root_0"])
    const first = await w.ok()
    // The path check changes for both (a directory appeared, or went): `local` is monotone and is only ever raised by a readable-here read.
    w.state.local = new Set(["ses_root_1"])
    const second = await w.ok()
    expect(second.rows.map(row => row.handle)).toEqual(first.rows.map(row => row.handle)) // same lifetimes, same handles (T2/T3)
    expect(w.localOf(second.rows[0]!.handle)).toBe(true) // an away read never lowers it
    expect(w.localOf(second.rows[1]!.handle)).toBe(true) // raised by a readable-here read of the same generation
  })

  test("a path check that throws fails the whole request with one fixed report: no scope is guessed", async () => {
    for (const where of ["rail", "select"] as const) {
      const w = world([root(0), root(1)])
      const page = await w.ok()
      w.reports.length = 0
      w.state.thrown = new Error(`path check exploded ${SECRET_PATH}`)
      w.state.throwIn.add("isLocal")
      if (where === "rail") expect(await w.catalog.page()).toBe("unavailable")
      else expect(await w.catalog.select(page.rows[0]!.handle)).toBe("unavailable")
      expect(w.reports).toHaveLength(1)
      expect(w.reports[0]).not.toContain(SECRET_PATH)
    }
  })
})
