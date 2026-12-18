import { test, expect, describe } from "bun:test"
import { createPlacementCheck } from "../src/dashboard-placement.js"
import type { PlacementReader, PlacementRow } from "../src/placement-reader.js"
import { createSessionCatalog, createSessionHandles, releasedTitle, TITLE_MAX_UNITS, type PlacementCheck } from "../src/session-catalog.js"
import { admitAllPlacement } from "./helpers/placement.js"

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
