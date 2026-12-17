import { test, expect, spyOn, describe } from "bun:test"
import { rm, symlink } from "node:fs/promises"
import { createPlacementCheck } from "../src/dashboard-placement.js"
import type { PlacementReader, PlacementRow } from "../src/placement-reader.js"
import { createSessionCatalog, createSessionHandles, HANDLE_BOUND, NATIVE_PAGE_LIMIT, releasedTitle, ROW_TARGET, SCAN_PAGE_BOUND, TITLE_MAX_UNITS, type CatalogPage, type PlacementCheck } from "../src/session-catalog.js"
import { admitAllPlacement, coreWithPlacement } from "./helpers/placement.js"
import { registeredLoom } from "./helpers/registered-loom.js"

// The owner is the real core setup closure (not the listener, not a stub): its
// ctx.session.list/get are the only fakes, and they follow the pinned host's
// page semantics. See ADR-004 "Owner rules".

const pageOf = (data: unknown[], next: string | null = null) => ({ data, cursor: { next } })

async function ownerFixture() {
  const f = await registeredLoom([], { core: coreWithPlacement().core })
  const catalog = f.cleanup.dashboardCatalog!
  const local = (id: string, extra: Record<string, unknown> = {}) => ({
    id, projectID: "tool-help", location: { directory: f.directory }, title: `title of ${id}`, time: { created: 1 }, ...extra,
  })
  const ready = async (): Promise<CatalogPage> => {
    const page = await catalog.page()
    if (page === "unavailable") throw new Error("catalog unavailable")
    return page
  }
  return { f, catalog, local, ready }
}

test("core exposes one catalog bound to its own lifetime", async () => {
  const { f, catalog } = await ownerFixture()
  expect(catalog.live()).toBe(true)
  await f.close()
  expect(catalog.live()).toBe(false)
  expect(await catalog.page()).toBe("unavailable")
  expect(await catalog.select("0".repeat(64))).toBe("unavailable")
})

test("every admitted Session appears as its handle and exact title, and no native field", async () => {
  const { f, catalog, local, ready } = await ownerFixture()
  const alias = `${f.directory}-alias`
  await symlink(f.directory, alias)
  try {
    // Titles are released exactly, text and all; only the fields around them stay withheld (ARS-022 "Title text versus independently withheld fields").
    const markupTitle = `<img src=x onerror=alert(1)> "'</script> & caf\u00e9 \u{1F600}`
    f.nativePages.set("", pageOf([
      local("ses_archived", { time: { created: 1, archived: 5 }, title: markupTitle }),
      local("ses_child", { parentID: "ses_parent", title: "child title" }),
      local("ses_unlinked", { title: undefined }),
      local("ses_alias", { location: { directory: alias }, title: "child title" }),
      local("ses_foreign_project", { projectID: "other" }),
      local("ses_foreign_workspace", { location: { directory: f.directory, workspaceID: "elsewhere" } }),
      local("ses_foreign_location", { location: { directory: `${f.directory}-elsewhere` } }),
      { id: 42 },
      local("ses_archived"),
    ], "n1"))
    f.nativePages.set("n1", pageOf([], null))
    const page = await ready()
    expect(page.rows.map(row => row.title)).toEqual([markupTitle, "child title", null, "child title"])
    expect(page).toMatchObject({ continuation: null, coverage: "end-reached" })
    // Two Sessions with one title are two identities.
    expect(new Set(page.rows.map(row => row.handle)).size).toBe(4)
    for (const row of page.rows) expect(row.handle).toMatch(/^[a-f0-9]{64}$/)
    expect(Object.keys(page).sort()).toEqual(["continuation", "coverage", "rows"])
    for (const row of page.rows) expect(Object.keys(row)).toEqual(["handle", "title"])
    // Every byte that is not a title value is free of native identifiers, locations and flags.
    const bytes = JSON.stringify({ ...page, rows: page.rows.map(row => row.handle) })
    for (const leaked of ["ses_", "title", "img", "script", "passwd", "secret", f.directory, alias, "parent", "archived", "tool-help"])
      expect(bytes).not.toContain(leaked)
    // Project filter only: no archive, parent, directory or Action filter.
    expect(f.nativeListRequests).toEqual([{ project: "tool-help", limit: NATIVE_PAGE_LIMIT }, { project: "tool-help", limit: NATIVE_PAGE_LIMIT, cursor: "n1" }])
    // The select read admitted the Session itself, so its title is that read's, not the list row's.
    f.sessions.set("ses_archived", local("ses_archived", { title: "renamed since the list" }))
    expect(await catalog.select(page.rows[0]!.handle)).toEqual({ title: "renamed since the list" })
  } finally {
    await rm(alias, { force: true })
    await f.close()
  }
})

test("browsing needs no native permission, Session identity, selection or Store change", async () => {
  const { f, catalog, local, ready } = await ownerFixture()
  try {
    const action = (await f.invoke("action", { operation: "create", title: "Existing", goal: "Must not change" }, "owner")).result
    const before = JSON.stringify((await f.invoke("action", { operation: "list" })).result)
    const selection = JSON.stringify((await f.invoke("context", {}, "owner")).result)
    f.nativePages.set("", pageOf([local("ses_one"), local("ses_two")], "n1"))
    f.nativePages.set("n1", pageOf([]))
    const reads = f.sessionReads.length
    const page = await ready()
    await catalog.select(page.rows[1]!.handle)
    expect(f.permissionRequests).toEqual([])
    expect(f.nativeInputs).toEqual([])
    expect(f.sessionPrompts).toEqual([])
    // The only Session read is the selected Session's membership recheck.
    expect(f.sessionReads.slice(reads)).toEqual(["ses_two"])
    expect(JSON.stringify((await f.invoke("action", { operation: "list" })).result)).toBe(before)
    expect(JSON.stringify((await f.invoke("context", {}, "owner")).result)).toBe(selection)
    expect(action.id).toBeString()
  } finally { await f.close() }
})

test("sparse pages are followed to a fixed bound, then reported as partial rather than empty", async () => {
  const { f, catalog, local, ready } = await ownerFixture()
  try {
    const foreign = (n: number) => local(`ses_foreign_${n}`, { projectID: "other" })
    f.nativePages.set("", pageOf([foreign(0)], "p1"))
    for (let i = 1; i < SCAN_PAGE_BOUND + 2; i++) f.nativePages.set(`p${i}`, pageOf([foreign(i)], `p${i + 1}`))
    f.nativePages.set(`p${SCAN_PAGE_BOUND}`, pageOf([foreign(99), local("ses_found")], `p${SCAN_PAGE_BOUND + 1}`))
    f.nativePages.set(`p${SCAN_PAGE_BOUND + 1}`, pageOf([]))
    const first = await ready()
    expect(f.nativeListRequests).toHaveLength(SCAN_PAGE_BOUND)
    expect(first).toMatchObject({ rows: [], coverage: "scan-incomplete" })
    expect(first.continuation).toMatch(/^[a-f0-9]{64}$/)
    expect(first.continuation).not.toContain(`p${SCAN_PAGE_BOUND}`)
    const second = await catalog.page(first.continuation!)
    expect(second).toMatchObject({ rows: [{ title: "title of ses_found" }], continuation: null, coverage: "end-reached" })
  } finally { await f.close() }
})

test("a confirmed empty project, an unreadable list and a disposed owner are three different answers", async () => {
  const { f, catalog, ready } = await ownerFixture()
  const warnings = spyOn(console, "warn").mockImplementation(() => {})
  try {
    // The host ends a list with an empty page; that, not a short page, is "empty".
    expect(await ready()).toEqual({ rows: [], continuation: null, coverage: "end-reached" })
    f.nativePages.set("", { data: "not-an-array", cursor: { next: null } })
    expect(await catalog.page()).toBe("unavailable")
    expect(warnings.mock.calls.map(call => String(call[0])).some(text => text.includes("Dashboard Session catalog read failed"))).toBe(true)
    expect(JSON.stringify(warnings.mock.calls)).not.toContain(f.directory)
    f.nativePages.set("", pageOf(Array.from({ length: NATIVE_PAGE_LIMIT + 1 }, (_, i) => ({ id: `ses_${i}` }))))
    expect(await catalog.page()).toBe("unavailable")
    f.nativePages.set("", pageOf([null]))
    expect(await catalog.page()).toBe("unavailable")
  } finally { warnings.mockRestore(); await f.close() }
})

test("a full row target reports more available and a continuation resumes without repeats", async () => {
  const { f, catalog, local, ready } = await ownerFixture()
  try {
    const ids = Array.from({ length: ROW_TARGET + 5 }, (_, i) => `ses_${i}`)
    f.nativePages.set("", pageOf(ids.slice(0, ROW_TARGET).map(id => local(id)), "n1"))
    f.nativePages.set("n1", pageOf(ids.slice(ROW_TARGET).map(id => local(id)), "n2"))
    f.nativePages.set("n2", pageOf([]))
    const first = await ready()
    expect(first).toMatchObject({ coverage: "more-available" })
    expect(first.rows).toHaveLength(ROW_TARGET)
    expect(f.nativeListRequests).toHaveLength(1)
    const second = await catalog.page(first.continuation!) as CatalogPage
    expect(second.rows.map(row => row.title)).toEqual(ids.slice(ROW_TARGET).map(id => `title of ${id}`))
    expect(second).toMatchObject({ coverage: "end-reached", continuation: null })
    // A visited continuation can be revisited (Previous/Back) and gives the same handles.
    expect(await catalog.page(first.continuation!)).toEqual(second)
  } finally { await f.close() }
})

test("duplicate native IDs get one handle, and a rename shows on the next read with the handle unchanged", async () => {
  const { f, catalog, local, ready } = await ownerFixture()
  try {
    f.nativePages.set("", pageOf([local("ses_a"), local("ses_a"), local("ses_b")], "n1"))
    f.nativePages.set("n1", pageOf([]))
    const first = await ready()
    expect(first.rows.map(row => row.title)).toEqual(["title of ses_a", "title of ses_b"])
    // A moved and renamed Session reappears on a later read: same handle, the new title, and nothing of the old one anywhere in it.
    f.nativePages.set("", pageOf([local("ses_c"), local("ses_b", { title: "second name" }), local("ses_a")], "n1"))
    const again = await ready()
    expect(again.rows.map(row => row.title)).toEqual(["title of ses_c", "second name", "title of ses_a"])
    expect(again.rows[1]!.handle).toBe(first.rows[1]!.handle)
    expect(again.rows[2]!.handle).toBe(first.rows[0]!.handle)
    expect(JSON.stringify(again)).not.toContain("title of ses_b")
    f.sessions.set("ses_a", local("ses_a"))
    expect(await catalog.select(first.rows[0]!.handle)).toEqual({ title: "title of ses_a" })
  } finally { await f.close() }
})

test("forged, malformed and stale handles and continuations are one indistinguishable answer", async () => {
  const { f, catalog, local, ready } = await ownerFixture()
  try {
    f.nativePages.set("", pageOf([local("ses_native")], "ses_native_cursor"))
    f.nativePages.set("ses_native_cursor", pageOf([]))
    const page = await ready()
    const requests = f.nativeListRequests.length
    for (const forged of ["", "ses_native", "ses_native_cursor", "f".repeat(64), "__proto__", "constructor", page.rows[0]!.handle.toUpperCase(), 7 as never, null as never])
      expect(await catalog.select(forged)).toBe("unavailable")
    for (const forged of ["ses_native_cursor", "f".repeat(64), "", page.rows[0]!.handle, 7 as never, null as never])
      expect(await catalog.page(forged)).toBe("unavailable")
    // Neither a native cursor nor a native ID is accepted from the browser, and nothing was read for them.
    expect(f.nativeListRequests).toHaveLength(requests)
    expect(f.sessionReads).not.toContain("ses_native_cursor")
  } finally { await f.close() }
})

test("selection rechecks membership and fails closed when a Session moved, vanished or fails", async () => {
  const { f, catalog, local, ready } = await ownerFixture()
  try {
    f.nativePages.set("", pageOf([local("ses_stay"), local("ses_moves"), local("ses_gone"), local("ses_wrong"), local("ses_other_ws")], "n1"))
    f.nativePages.set("n1", pageOf([]))
    const [stay, moves, gone, wrong, otherWorkspace] = (await ready()).rows
    f.sessions.set("ses_stay", local("ses_stay"))
    f.sessions.set("ses_moves", local("ses_moves", { location: { directory: `${f.directory}-elsewhere` } }))
    f.sessions.set("ses_gone", new Error("Session not found: ses_gone"))
    f.sessions.set("ses_wrong", local("ses_somebody_else"))
    f.sessions.set("ses_other_ws", local("ses_other_ws", { location: { directory: f.directory, workspaceID: "elsewhere" } }))
    expect(await catalog.select(stay!.handle)).toEqual({ title: "title of ses_stay" })
    for (const row of [moves, gone, wrong, otherWorkspace]) expect(await catalog.select(row!.handle)).toBe("unavailable")
  } finally { await f.close() }
})

test("disposal during a read yields unavailable and forgets every handle", async () => {
  const { f, catalog, local, ready } = await ownerFixture()
  let release: () => void = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  const original = f.nativePages.get.bind(f.nativePages)
  try {
    f.nativePages.set("", pageOf([local("ses_one")], "n1"))
    const first = await ready()
    // The native read for the continuation stays in flight until after disposal.
    f.nativePages.get = (key: string) => key === "n1" ? gate.then(() => pageOf([local("ses_two")], null)) as never : original(key)
    const pending = catalog.page(first.continuation!)
    await f.close()
    release()
    expect(await pending).toBe("unavailable")
    expect(await catalog.select(first.rows[0]!.handle)).toBe("unavailable")
    expect(await catalog.page(first.continuation!)).toBe("unavailable")
  } finally { await f.close().catch(() => {}) }
})

test("the catalog and the journal share one handle table: one handle per Session wherever it is reached, and a title only from a record that admitted it", async () => {
  const abort = new AbortController()
  const handles = createSessionHandles(abort.signal)
  const catalog = createSessionCatalog({
    signal: abort.signal, handles, report: () => {},
    list: async () => ({ data: [{ id: "ses_listed", title: "Listed", local: true }], next: null }),
    get: async id => ({ id, title: `Read ${id}`, local: true }), isLocal: async session => session.local === true, placement: admitAllPlacement,
  })
  const page = await catalog.page()
  if (page === "unavailable") throw new Error("unavailable")
  // A Session reached another way gets its own handle and no place in the list; the listed one keeps its own. The table keeps no title.
  const issued = handles.issue("ses_linked")!
  expect(issued).toEqual({ handle: expect.stringMatching(/^[a-f0-9]{64}$/) })
  expect(handles.issue("ses_listed")!.handle).toBe(page.rows[0]!.handle)
  expect(handles.issue("ses_linked")).toBe(issued)
  // `identity` names a Session by the record that admitted it for exactly that Session, and by no other.
  expect(handles.identity("ses_linked", { id: "ses_linked", title: "From an admitting read" })).toEqual({ handle: issued.handle, title: "From an admitting read" })
  expect(handles.identity("ses_linked")).toEqual({ handle: issued.handle, title: null })
  expect(handles.identity("ses_linked", { id: "ses_listed", title: "Another Session's record" })).toEqual({ handle: issued.handle, title: null })
  expect(handles.identity("ses_listed")).toEqual({ handle: page.rows[0]!.handle, title: null })
  expect(handles.nativeOf(issued.handle)).toBe("ses_linked")
  expect(handles.entry("ses_linked")).toBe(issued)
  expect(handles.entry("ses_unknown")).toBeUndefined()
  for (const forged of ["", "ses_linked", "f".repeat(64), "__proto__", 7, null, undefined]) expect(handles.nativeOf(forged)).toBeUndefined()
  const second = await catalog.page()
  if (second === "unavailable") throw new Error("unavailable")
  expect(second.rows).toEqual(page.rows) // Issuing for a link did not add to the list.
  expect(await catalog.select(issued.handle)).toEqual({ title: "Read ses_linked" })
  abort.abort()
  expect([handles.live(), handles.issue("ses_late"), handles.issue("ses_linked"), handles.nativeOf(issued.handle), handles.entry("ses_linked"), handles.identity("ses_linked", { id: "ses_linked", title: "Late" })])
    .toEqual([false, undefined, undefined, undefined, undefined, undefined])
})

// ADR-011 sections 6 and 7 at the catalog seam: which record names a Session after placement, and what "nothing to place" means.
const nativeRow = (id: string, title: string, over: Record<string, unknown> = {}) =>
  ({ id, title, local: true, projectID: "prj_owner", location: { directory: "/work/atlas" }, time: { created: 1, updated: 100 }, ...over })

function pagedCatalog(pages: Record<string, { data: unknown[]; next: string | null }>, placement: PlacementCheck) {
  const abort = new AbortController()
  const requests: Array<string | undefined> = []
  const catalog = createSessionCatalog({
    signal: abort.signal, report: () => {}, placement,
    list: async cursor => { requests.push(cursor); return pages[cursor ?? ""]! },
    get: async id => ({ id }), isLocal: async session => session.local === true,
  })
  return { catalog, requests }
}
/** The placement snapshot of the n-th native page admits exactly the Sessions listed for it; a snapshot past the script admits none. */
const snapshotsAdmitting = (script: string[][]): PlacementCheck => { let n = 0; return () => ({ available: true, admitted: new Set(script[n++] ?? []) }) }

test("a Session's title comes from the record of the page whose placement snapshot admitted it, not from an earlier page that refused it", async () => {
  // Page one lists ses_a and its snapshot refuses it; page two lists ses_a again (renamed) and its snapshot admits it.
  const { catalog, requests } = pagedCatalog({
    "": { data: [nativeRow("ses_a", "Title of the refusing page")], next: "n1" },
    n1: { data: [nativeRow("ses_a", "Title of the admitting page"), nativeRow("ses_b", "Title of ses_b")], next: "n2" },
    n2: { data: [], next: null },
  }, snapshotsAdmitting([[], ["ses_a", "ses_b"]]))
  const page = await catalog.page()
  if (page === "unavailable") throw new Error("catalog unavailable")
  expect(requests).toEqual([undefined, "n1", "n2"])
  expect(page.rows.map(row => row.title)).toEqual(["Title of the admitting page", "Title of ses_b"])
  expect(JSON.stringify(page)).not.toContain("refusing")
})

test("a Session admitted on an earlier page keeps that page's title when a later page repeats it", async () => {
  const { catalog } = pagedCatalog({
    "": { data: [nativeRow("ses_a", "Title of the admitting page")], next: "n1" },
    n1: { data: [nativeRow("ses_a", "Title of the repeating page")], next: "n2" },
    n2: { data: [], next: null },
  }, snapshotsAdmitting([["ses_a"], ["ses_a"]]))
  const page = await catalog.page()
  if (page === "unavailable") throw new Error("catalog unavailable")
  expect(page.rows.map(row => row.title)).toEqual(["Title of the admitting page"])
})

describe("an empty scan is a confirmed empty list only from a placement source that can answer (ADR-011 section 7)", () => {
  type Source = "ready" | "latched" | "disposed" | "unbound"
  // The REAL section 6 check over a fake reader: it only reports its state and records any read, so a zero-ID query would be seen.
  function realCheckOver(source: Source, rows: PlacementRow[] = []) {
    const reads: string[][] = [], reports: string[] = []
    const reader: PlacementReader = {
      engine: {}, dispose() {}, state: () => (source === "unbound" ? "ready" : source),
      read(ids) { reads.push([...ids]); return { available: true, rows, evidence: {} } },
    }
    return { reads, reports, check: createPlacementCheck({ reader: () => (source === "unbound" ? undefined : reader), projectID: "prj_owner", report: message => reports.push(message) }) }
  }
  const layouts: Array<[string, Record<string, { data: unknown[]; next: string | null }>]> = [
    ["an empty project", { "": { data: [], next: null } }],
    ["only Sessions this site's checks refuse before placement", { "": { data: [nativeRow("ses_foreign", "Foreign", { local: false })], next: null } }],
    ["a sparse first page and an empty end", { "": { data: [nativeRow("ses_foreign", "Foreign", { local: false })], next: "n1" }, n1: { data: [], next: null } }],
  ]

  for (const source of ["unbound", "latched", "disposed"] as const) {
    test.each(layouts)(`${source} source: ${"%s"} is unavailable, not an empty list, and no zero-ID read is made`, async (_name, pages) => {
      const placement = realCheckOver(source)
      const { catalog } = pagedCatalog(pages, placement.check)
      expect(await catalog.page()).toBe("unavailable")
      expect(placement.reads).toEqual([])
      expect(placement.reports.length).toBeGreaterThan(0)
      for (const message of placement.reports) expect(message).toBe(`Dashboard placement admission unavailable (${source})`)
    })
  }

  test.each(layouts)("a ready source: %s is the confirmed empty list, still with no zero-ID read", async (_name, pages) => {
    const placement = realCheckOver("ready")
    const { catalog } = pagedCatalog(pages, placement.check)
    expect(await catalog.page()).toEqual({ rows: [], continuation: null, coverage: "end-reached" })
    expect(placement.reads).toEqual([])
    expect(placement.reports).toEqual([])
  })

  test("a ready source that refuses every listed row is the empty list too, not unavailable", async () => {
    const placement = realCheckOver("ready", []) // The snapshot has no row for ses_a: refused, as a Session that is deleted or placed.
    const { catalog } = pagedCatalog({ "": { data: [nativeRow("ses_a", "Refused")], next: null } }, placement.check)
    expect(await catalog.page()).toEqual({ rows: [], continuation: null, coverage: "end-reached" })
    expect(placement.reads).toEqual([["ses_a"]])
  })
})

test("the handle table is bounded and never evicts a live handle", async () => {
  const { f, catalog, local, ready } = await ownerFixture()
  try {
    const total = HANDLE_BOUND + 30
    for (let start = 0; start < total; start += NATIVE_PAGE_LIMIT) {
      const data = Array.from({ length: Math.min(NATIVE_PAGE_LIMIT, total - start) }, (_, i) => local(`ses_${start + i}`))
      f.nativePages.set(start === 0 ? "" : `c${start}`, pageOf(data, `c${start + data.length}`))
    }
    const first = await ready()
    let page: CatalogPage = first
    let rows = first.rows.length
    while (page.continuation) {
      const next = await catalog.page(page.continuation)
      if (next === "unavailable") throw new Error("unavailable")
      page = next
      rows += page.rows.length
    }
    expect(rows).toBe(HANDLE_BOUND)
    expect(page).toMatchObject({ coverage: "scan-incomplete", continuation: null })
    f.sessions.set("ses_0", local("ses_0"))
    expect(await catalog.select(first.rows[0]!.handle)).toEqual({ title: "title of ses_0" })
  } finally { await f.close() }
}, 60000)

const surrogatePair = String.fromCodePoint(0x1f600)
test.each([
  ["an ordinary title", "Fix cache expiry", "Fix cache expiry"],
  ["markup, quotes, ampersand and emoji", `<script>alert(1)</script> "'& ${surrogatePair}`, `<script>alert(1)</script> "'& ${surrogatePair}`],
  ["the literal fixed text", "Title unavailable", "Title unavailable"],
  ["a stored OpenCode fallback", "New session - 2026-12-17T09:00:00.000Z", "New session - 2026-12-17T09:00:00.000Z"],
  ["leading, trailing and inner spaces kept", "  two  spaces ", "  two  spaces "],
  ["bidirectional controls pass", "left \u202eright\u202c \u2066x\u2069", "left \u202eright\u202c \u2066x\u2069"],
  ["combining marks", "e\u0301", "e\u0301"],
  ["exactly 512 units", "a".repeat(TITLE_MAX_UNITS), "a".repeat(TITLE_MAX_UNITS)],
  ["256 non-BMP characters (512 units)", surrogatePair.repeat(256), surrogatePair.repeat(256)],
  ["513 units", "a".repeat(TITLE_MAX_UNITS + 1), null],
  ["empty", "", null],
  ["a lone high surrogate", "a\ud83d", null],
  ["a lone low surrogate", "\ude00b", null],
  ["NUL", "a\u0000b", null],
  ["tab", "a\tb", null],
  ["line feed", "a\nb", null],
  ["carriage return", "a\rb", null],
  ["DEL", "a\u007fb", null],
  ["a C1 control (U+0085)", "a\u0085b", null],
  ["LINE SEPARATOR", "a\u2028b", null],
  ["PARAGRAPH SEPARATOR", "a\u2029b", null],
  ["only a zero-width space", "\u200b", null],
  ["only an ideographic space", "\u3000", null],
  ["only spaces", "   ", null],
] as const)("releasedTitle: %s", (_name, title, expected) => {
  expect(releasedTitle({ title })).toBe(expected)
})

test("releasedTitle: a missing, absent or non-string title, and a missing record, are null", () => {
  for (const record of [undefined, {}, { title: undefined }, { title: null }, { title: 7 }, { title: ["a"] }, { title: { toString: () => "a" } }]) expect(releasedTitle(record as never)).toBeNull()
})
