import { afterEach, describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { rm, symlink } from "node:fs/promises"
import { openRouteAssembly, type NativeSpec, type RouteAssembly } from "./helpers/route-assembly-world.js"

// ARS-025 section 12 through the REAL core setup closure, the REAL listener and the REAL page: every Session-handle route is served by the one set of owners that
// `createLoomCore` composes over one registry, one roots bridge, one placement-reader slot, one witness, one entry codec and one `EngineeringHistory`, with the
// legacy handle table, catalog, journal and Actions owners gone from the listener. The hooks and Loom tools a host drives write every fact. Only the host's native
// Session API and the placement reader's rows (the host's database) are scripted, and nothing is translated: these are the bytes a browser receives.
//
// Both production capabilities are OFF here, as they are in every installed build: no fingerprint lookup, no private mark schema, no reported-recipient lookup.

const HANDLE = /^[0-9a-f]{64}$/
const UNAVAILABLE = '{"status":"unavailable"}'
const worlds: RouteAssembly[] = []
afterEach(async () => { for (const w of worlds.splice(0)) await w.close() })
const open = async (...args: Parameters<typeof openRouteAssembly>) => { const w = await openRouteAssembly(...args); worlds.push(w); return w }
const family = (w: RouteAssembly, ...specs: NativeSpec[]) => { for (const spec of specs) w.session(spec) }
const keys = (value: unknown) => Object.keys(value as object)

describe("one handle space across every Session-handle route", () => {
  test("a handle the rail issues is the handle the select, Timeline, entry, statistics and Actions routes resolve, and no legacy owner remains", async () => {
    const w = await open()
    family(w, { id: "ses_a", created: 1000, title: "Alpha" }, { id: "ses_b", created: 2000, parentID: "ses_a", title: "Beta child" })
    await w.claim("ses_a", "CLAIM-ONE")

    const rail = await w.post("/catalog/sessions", {})
    expect(rail.status).toBe(200)
    expect(keys(rail.json)).toEqual(["status", "rows", "continuation", "coverage", "empty"])
    expect(rail.json).toMatchObject({ status: "ok", continuation: null, coverage: "end-reached", empty: false })
    expect(rail.json.rows).toEqual([{ handle: expect.stringMatching(HANDLE), title: "Alpha" }]) // roots only: the child has no row
    const { handle } = rail.json.rows[0]

    expect((await w.post("/catalog/session", { handle })).text).toBe('{"status":"ok","title":"Alpha"}')

    const timeline = (await w.post("/catalog/session/timeline", { handle })).json
    expect(keys(timeline)).toEqual(["session", "scope", "tracking", "family", "occurrences", "continuation"])
    expect(timeline).toMatchObject({ session: { handle, title: "Alpha" }, scope: "retained", tracking: false, family: "links", continuation: null })
    expect(keys(timeline)).not.toContain("parent") // no legacy header grid
    expect(keys(timeline)).not.toContain("children")
    const [note, fact] = timeline.occurrences
    // The child is a family note (ARS-025 section 3), dated by its native creation time, named by its own row in the family read.
    expect(note).toEqual({ occurrence: "note", dated: true, tied: false, attribution: null, created_at: new Date(2000).toISOString(),
      child: { handle: expect.stringMatching(HANDLE), title: "Beta child" } })
    expect(note.child.handle).not.toBe(handle)
    expect(keys(fact)).toEqual(["occurrence", "dated", "tied", "attribution", "fact"])
    expect(fact).toMatchObject({ occurrence: "fact", attribution: null, fact: { kind: "claim", agent: "author", excerpt: "CLAIM-ONE" } })

    // The entry handle the Timeline sealed opens under the SAME Session handle, in the same registry.
    const entry = await w.post("/catalog/session/entry", { handle, entry: fact.fact.entry })
    expect(keys(entry.json)).toEqual(["session", "entry"])
    expect(entry.json.session).toEqual({ handle, title: "Alpha" })
    expect(keys(entry.json.entry).slice(0, 5)).toEqual(["kind", "recorded_at", "agent", "work", "attribution"])
    expect(entry.json.entry).toMatchObject({ kind: "claim", attribution: null, text: "CLAIM-ONE" })

    const statistics = (await w.post("/catalog/session/statistics", { handle })).json
    expect(keys(statistics)).toEqual(["session", "scope", "tracking", "tools", "team"])
    expect(statistics).toMatchObject({ session: { handle, title: "Alpha" }, tracking: false, team: { state: "counted", recorded: { entries: 1 } } })

    expect((await w.post("/catalog/session/actions", { handle })).json).toEqual({ session: { handle }, tracking: false, actions: [], continuation: null })

    // The rail issues the same handle again: one lifetime, one generation.
    expect((await w.post("/catalog/sessions", {})).json.rows[0].handle).toBe(handle)

    // The legacy tables are not built at all: the plugin hands out one route table.
    for (const legacy of ["dashboardCatalog", "dashboardJournal", "dashboardActions"]) expect(legacy in w.f.cleanup).toBe(false)
    expect("dashboardRoutes" in w.f.cleanup).toBe(true)
  })

  test("every route answers the one unavailable body for a handle no lifetime issued, and nothing is read for it", async () => {
    const w = await open()
    family(w, { id: "ses_a", created: 1000, title: "Alpha" })
    const forged = "f".repeat(64)
    const reads = w.f.sessionReads.length
    for (const [path, body] of [
      ["/catalog/session", { handle: forged }], ["/catalog/session/timeline", { handle: forged }], ["/catalog/session/timeline", { handle: forged, continuation: "a".repeat(64) }],
      ["/catalog/session/entry", { handle: forged, entry: "x" }], ["/catalog/session/statistics", { handle: forged }], ["/catalog/session/actions", { handle: forged }],
      ["/catalog/session/plan", { handle: forged, action: "x" }], ["/catalog/sessions", { continuation: "a".repeat(64) }],
    ] as const) {
      const answer = await w.post(path, body)
      expect([path, answer.status, answer.text]).toEqual([path, 200, UNAVAILABLE])
    }
    expect(w.f.sessionReads.length).toBe(reads)
    // A malformed request is still the listener's 400, before any owner is asked.
    expect((await w.post("/catalog/session/timeline", { handle: 5 })).status).toBe(400)
    expect((await w.post("/catalog/session/timeline", { handle: forged, continuation: 5 })).status).toBe(400)
    expect((await w.post("/catalog/sessions", { continuation: 5 })).status).toBe(400)
  })

  test("a continuation is any string or it is a 400: the word malformed is an unknown continuation like any other, on the roots, Timeline and Actions routes", async () => {
    const w = await open()
    family(w, { id: "ses_a", created: 1000, title: "Alpha" })
    await w.claim("ses_a", "CLAIM-ONE")
    const { handle } = (await w.post("/catalog/sessions", {})).json.rows[0]
    const routes = [["/catalog/sessions", {}], ["/catalog/session/timeline", { handle }], ["/catalog/session/actions", { handle }]] as const
    for (const [path, base] of routes) {
      // Control: the route answers for this handle without a continuation, so the answers below come from an owner that was asked, not from a refused request.
      const control = await w.post(path, base)
      expect([path, control.status, control.text === UNAVAILABLE]).toEqual([path, 200, false])
      // Every unknown string is the owners' one unavailable body: the literal word, its other spellings, and the empty string.
      for (const continuation of ["malformed", "Malformed", "malformed ", "undefined", "a".repeat(64), ""]) {
        const answer = await w.post(path, { ...base, continuation })
        expect([path, continuation, answer.status, answer.text]).toEqual([path, continuation, 200, UNAVAILABLE])
      }
      // Anything that is not a string is the listener's 400, before any owner is asked.
      for (const continuation of [5, null, true, ["malformed"], { malformed: true }]) {
        expect([path, JSON.stringify(continuation), (await w.post(path, { ...base, continuation })).status]).toEqual([path, JSON.stringify(continuation), 400])
      }
    }
  })

  test("until the placement reader binds, and for good when it never does, every route answers unavailable and the page is still served", async () => {
    const w = await open({ bind: "never" })
    family(w, { id: "ses_a", created: 1000, title: "Alpha" })
    for (const [path, body] of [
      ["/catalog/sessions", {}], ["/catalog/session", { handle: "a".repeat(64) }], ["/catalog/session/timeline", { handle: "a".repeat(64) }],
      ["/catalog/session/entry", { handle: "a".repeat(64), entry: "x" }], ["/catalog/session/statistics", { handle: "a".repeat(64) }],
      ["/catalog/session/actions", { handle: "a".repeat(64) }], ["/catalog/session/plan", { handle: "a".repeat(64), action: "x" }],
    ] as const) expect([path, (await w.post(path, body)).text]).toEqual([path, UNAVAILABLE])
    expect(w.f.sessionReads).toEqual([])
    expect(await w.page()).toContain("<html")
  })
})

describe("both production capabilities are disabled", () => {
  test("no fingerprint lookup, private schema, mark key or reported-recipient lookup runs, even for a dispatch call whose result names a child", async () => {
    const w = await open()
    family(w, { id: "ses_a", created: 1000, title: "Alpha" }, { id: "ses_b", created: 2000, parentID: "ses_a", title: "Beta child" })
    const event = { sessionID: "ses_a", agent: "author", messageID: "m", id: "dispatch-1", tool: "subagent", input: { description: "d", prompt: "p", agent: "investigator" } }
    await w.f.hooks.get("execute.before")(event)
    await w.f.hooks.get("execute.after")({ ...event, status: "completed", result: { content: "done", metadata: { sessionID: "ses_b" } } })
    const handle = (await w.post("/catalog/sessions", {})).json.rows[0].handle
    const timeline = (await w.post("/catalog/session/timeline", { handle })).json

    // The call keeps its host outcome and links to no child (Part B is off): the recipient is null, and the child stays a family note.
    const calls = timeline.occurrences.filter((o: any) => o.occurrence === "fact" && o.fact.dispatch !== undefined && o.fact.dispatch !== null)
    expect(calls.map((o: any) => o.fact.dispatch)).toEqual([{ outcome: "completed", reported_recipient: null }])
    expect(timeline.occurrences.filter((o: any) => o.occurrence === "note").map((o: any) => o.child.title)).toEqual(["Beta child"])
    expect(timeline.tracking).toBe(false)
    for (const o of timeline.occurrences) expect(o.attribution).toBeNull()

    await w.post("/catalog/session/statistics", { handle })
    await w.post("/catalog/session/actions", { handle })
    expect(w.reader.lookups).toBe(0) // `readLookup`, the F2 fingerprint lookup
    expect(w.reader.recipients).toBe(0) // `readRecipients`, the reported-recipient batch
    // Placement alone decided admission: the reader was asked only to place Sessions.
    expect(w.reader.reads.length).toBeGreaterThan(0)
    const tables = w.ledgerTables()
    expect(tables.filter(name => /session_lifetime_mark|session_fingerprint_key/.test(name))).toEqual([])
  })
})

describe("the page's fixed coverage wording without Part B", () => {
  test("the served page says exactly that dispatch calls are not linked to child Sessions, for both presentations and in no view the recipient passage", async () => {
    const w = await open()
    const html = await w.page()
    const sentence = "Dispatch calls aren't linked to child Sessions."
    // The initial note, and the two passages the script chooses between once it has an answer (loaded, empty and witnessed views all use the same one).
    expect(html).toContain(`<p class="note" id="coverage-text">`)
    const initial = /<p class="note" id="coverage-text">([^<]*)<\/p>/.exec(html)![1]!
    expect(initial).toContain(`Dispatch prompt unavailable. Return unavailable. ${sentence} Host outcomes describe tool calls, not whether the assigned work succeeded.`)
    const tracked = /COVERAGE_TEXT = (\{[^\n]*\})/.exec(html)![1]!
    const passages = JSON.parse(tracked) as { plain: string; tracked: string }
    for (const text of [passages.plain, passages.tracked]) {
      expect(text.split(sentence).length - 1).toBe(1)
      expect(text).not.toContain("Only calls finished in supported standalone runs")
      expect(text).not.toContain("reported recipient")
      expect(text.endsWith(`${sentence} Host outcomes describe tool calls, not whether the assigned work succeeded.`)).toBe(true)
    }
    expect(passages.tracked).toContain("Loom tracks Session identity only in supported standalone runs.")
    expect(passages.plain).not.toContain("Loom tracks Session identity")
    // The page script has exactly one writer of that note, and it is chosen by the owner's tracking flag.
    expect(html.match(/coverageText\.textContent =/g)).toHaveLength(1)
  })
})

describe("the instance-only journal (O3) through the real routes, tracking off (Option A)", () => {
  test("a moved Session's rows, its fresh family links, its paging and its retained fallback", async () => {
    const w = await open()
    family(w,
      { id: "ses_p", created: 1000, title: "Parent" },
      { id: "ses_a", created: 2000, parentID: "ses_p", title: "Moves away" },
      { id: "ses_b", created: 3000, parentID: "ses_a", title: "Child" })
    await w.claim("ses_p", "PARENT-ROW")
    await w.claim("ses_b", "CHILD-ROW")
    for (let n = 0; n < 52; n++) await w.claim("ses_a", `A-ROW-${n}`)

    // ses_a is reached as the parent's family note, which is how a handle for a non-root Session is issued.
    const rail = (await w.post("/catalog/sessions", {})).json
    expect(rail.rows.map((row: any) => row.title)).toEqual(["Parent"])
    const parentTimeline = (await w.post("/catalog/session/timeline", { handle: rail.rows[0].handle })).json
    const moving = parentTimeline.occurrences.find((o: any) => o.occurrence === "note").child
    expect(moving.title).toBe("Moves away")

    // Admitted: the retained Timeline, with a continuation of its own table.
    const retained = (await w.post("/catalog/session/timeline", { handle: moving.handle })).json
    expect(retained.scope).toBe("retained")
    expect(retained.occurrences).toHaveLength(50)
    expect(retained.continuation).toMatch(HANDLE)

    // The Session moves out of this instance's scope: its admission read refuses it.
    w.session({ id: "ses_a", created: 2000, parentID: "ses_p", title: "Moves away", moved: true })
    const readsBefore = w.f.sessionReads.length

    // 1. First entry: X's refused record travels with the journal rule, so the owner may link the parent (named by that record) and the child, both admitted
    // fresh in this answer and each with rows to show. No title is ever sent (DS-004 O3: "never a title").
    const first = await w.post("/catalog/session/timeline", { handle: moving.handle })
    expect(first.status).toBe(200)
    expect(keys(first.json)).toEqual(["session", "scope", "tracking", "parent", "children", "facts", "continuation"])
    expect(first.json).toMatchObject({ session: { handle: moving.handle, title: null }, scope: "this-instance", tracking: false })
    expect(first.json.facts).toHaveLength(50)
    expect(first.json.facts.every((fact: any) => fact.attribution === null && keys(fact).join() === "kind,recorded_at,agent,attribution")).toBe(true)
    expect(first.json.parent).toEqual({ handle: expect.stringMatching(HANDLE), title: null })
    expect(first.json.children).toEqual([{ handle: expect.stringMatching(HANDLE), title: null }])
    expect(first.json.continuation).toMatch(HANDLE)
    // One owner made the family reads: each candidate was read once (the background learning runtime reads Sessions of its own, so only these are counted),
    // and the whole answer is within the 50-read bound (ARS-025 section 12.5).
    const read = w.f.sessionReads.slice(readsBefore)
    expect(read.filter(id => id === "ses_p")).toHaveLength(1)
    expect(read.filter(id => id === "ses_b")).toHaveLength(1)
    expect(read.length).toBeLessThanOrEqual(50)
    // A link is a Session handle the Timeline route itself resolves.
    const linked = (await w.post("/catalog/session/timeline", { handle: first.json.parent.handle })).json
    expect(linked).toMatchObject({ scope: "retained", session: { title: "Parent" } })

    // 2. The O3 continuation opens with exactly this handle, appends the rest and carries no links again.
    const next = (await w.post("/catalog/session/timeline", { handle: moving.handle, continuation: first.json.continuation })).json
    expect(next).toMatchObject({ session: { handle: moving.handle, title: null }, scope: "this-instance", parent: null, children: [], continuation: null })
    expect(next.facts).toHaveLength(2)
    // Under another handle it is unknown to both tables: unavailable, never a fresh first page or a retained read.
    expect((await w.post("/catalog/session/timeline", { handle: rail.rows[0].handle, continuation: first.json.continuation })).text).toBe(UNAVAILABLE)

    // 3. A retained continuation issued while the Session was admitted now meets a completed refusal: a fresh O3 first page (the retained fallback), without links.
    const fallback = (await w.post("/catalog/session/timeline", { handle: moving.handle, continuation: retained.continuation })).json
    expect(fallback).toMatchObject({ scope: "this-instance", parent: null, children: [] })
    expect(fallback.facts).toHaveLength(50)
    expect(fallback.continuation).toMatch(HANDLE)
    expect(fallback.continuation).not.toBe(first.json.continuation)
    // The O3 token of the first chain still opens, and the retained token is not one of the O3 table's.
    expect((await w.post("/catalog/session/timeline", { handle: moving.handle, continuation: first.json.continuation })).json.scope).toBe("this-instance")
    expect(w.reader.lookups + w.reader.recipients).toBe(0)
  })
})

describe("admission and selection through the plugin's own comparison", () => {
  const nothingNative = (w: RouteAssembly) => {
    expect(w.f.permissionRequests).toEqual([])
    expect(w.f.nativeInputs).toEqual([])
    expect(w.f.sessionPrompts).toEqual([])
  }

  test("every admitted root appears as its handle and exact title, and a canonical alias of the directory, another workspace and another location are told apart", async () => {
    const w = await open()
    const alias = `${w.f.directory}-alias`
    await symlink(w.f.directory, alias)
    try {
      // Titles are released exactly, text and all; only the fields around them stay withheld (ARS-022 "Title text versus independently withheld fields").
      const markupTitle = `<img src=x onerror=alert(1)> "'</script> & caf\u00e9 \u{1F600}`
      family(w,
        { id: "ses_archived", created: 1000, title: markupTitle, archived: 5 },
        { id: "ses_unlinked", created: 1001 },
        { id: "ses_alias", created: 1002, title: "alias title", directory: alias },
        { id: "ses_child", created: 1003, parentID: "ses_archived", title: "child title" },
        { id: "ses_foreign_workspace", created: 1005, title: "foreign workspace", workspaceID: "elsewhere", rowWorkspace: true },
        { id: "ses_native_only_workspace", created: 1006, title: "native-only workspace", workspaceID: "elsewhere" },
        { id: "ses_row_only_workspace", created: 1007, title: "row-only workspace", rowWorkspace: true },
        { id: "ses_foreign_location", created: 1008, title: "foreign location", directory: `${w.f.directory}-elsewhere` })
      const answer = await w.post("/catalog/sessions", {})
      expect(answer.status).toBe(200)
      const page = answer.json as { rows: Array<{ handle: string; title: string | null }> }
      // Only this instance's roots: the child is a family note, and the foreign workspace, the two disagreements and the foreign location show nothing.
      expect(page.rows.map(row => row.title)).toEqual([markupTitle, null, "alias title"])
      expect(new Set(page.rows.map(row => row.handle)).size).toBe(3)
      for (const row of page.rows) { expect(row.handle).toMatch(HANDLE); expect(keys(row)).toEqual(["handle", "title"]) }
      // Every byte that is not a title value is free of native identifiers, locations and flags.
      const bytes = JSON.stringify({ ...page, rows: page.rows.map(row => row.handle) })
      for (const leaked of ["ses_", "title", "img", "script", "archived", "parent", "workspace", "tool-help", "other", w.f.directory, alias]) expect(bytes).not.toContain(leaked)
      // The native list is asked for this project only: no archive, parent or directory filter beyond the roots the route itself needs.
      for (const request of w.f.nativeListRequests as Array<Record<string, unknown>>) expect(Object.keys(request).filter(key => !["project", "limit", "cursor", "parentID"].includes(key))).toEqual([])
      expect((w.f.nativeListRequests as Array<{ project?: string }>).filter(request => request.project !== undefined).every(request => request.project === "tool-help")).toBe(true)
      // The select read admitted the Session itself, so its title is that read's, not the list row's.
      w.session({ id: "ses_archived", created: 1000, title: "renamed since the list", archived: 5 })
      expect((await w.post("/catalog/session", { handle: page.rows[0]!.handle })).json).toEqual({ status: "ok", title: "renamed since the list" })
      // The alias is admitted at select too: the plugin compares canonical locations.
      expect((await w.post("/catalog/session", { handle: page.rows[2]!.handle })).json).toEqual({ status: "ok", title: "alias title" })
      nothingNative(w)
      // A row of another project is not a refused Session: the host lists one project, so it is a contradiction that makes the whole read unavailable, never a shorter list.
      w.session({ id: "ses_foreign_project", created: 1004, title: "foreign project", projectID: "other" })
      expect((await w.post("/catalog/sessions", {})).text).toBe(UNAVAILABLE)
      w.natives.delete("ses_foreign_project")
      expect(((await w.post("/catalog/sessions", {})).json as { rows: unknown[] }).rows).toHaveLength(3)
    } finally { await rm(alias, { force: true }) }
  })

  test("selection rechecks membership with the host's own record and fails closed when a Session moved, changed project or workspace, vanished, or is another record", async () => {
    const w = await open()
    family(w,
      { id: "ses_stay", created: 1000, title: "stay" }, { id: "ses_moves", created: 1001, title: "moves" }, { id: "ses_gone", created: 1002, title: "gone" },
      { id: "ses_wrong", created: 1003, title: "wrong" }, { id: "ses_other_ws", created: 1004, title: "other ws" }, { id: "ses_other_project", created: 1005, title: "other project" })
    const rows = (await w.post("/catalog/sessions", {})).json.rows as Array<{ handle: string }>
    expect(rows).toHaveLength(6)
    const [stay, moves, gone, wrong, otherWorkspace, otherProject] = rows.map(row => row.handle)
    // The host now says something else about five of them; the placement row agrees with the new record, so only the plugin's own comparison can refuse.
    w.session({ id: "ses_moves", created: 1001, title: "moves", directory: `${w.f.directory}-elsewhere` })
    w.session({ id: "ses_other_ws", created: 1004, title: "other ws", workspaceID: "elsewhere" })
    w.session({ id: "ses_other_project", created: 1005, title: "other project", projectID: "other" })
    w.f.sessions.set("ses_gone", new Error("Session not found: ses_gone"))
    w.f.sessions.set("ses_wrong", { ...(w.f.sessions.get("ses_stay") as object), id: "ses_somebody_else" })
    expect((await w.post("/catalog/session", { handle: stay })).json).toEqual({ status: "ok", title: "stay" })
    for (const handle of [moves, gone, wrong, otherWorkspace, otherProject]) expect((await w.post("/catalog/session", { handle })).text).toBe(UNAVAILABLE)
    nothingNative(w)
  })
})

describe("browsing is read-only", () => {
  test("the rail and select need no native permission, Session identity, selection or Store change, and the only Session read is the selected Session's admission", async () => {
    const w = await open()
    const action = (await w.f.invoke("action", { operation: "create", title: "Existing", goal: "Must not change" }, "owner")).result
    const before = JSON.stringify((await w.f.invoke("action", { operation: "list" })).result)
    const selection = JSON.stringify((await w.f.invoke("context", {}, "owner")).result)
    family(w, { id: "ses_one", created: 1000, title: "One" }, { id: "ses_two", created: 1000, title: "Two" })
    const handles = (await w.post("/catalog/sessions", {})).json.rows.map((row: { handle: string }) => row.handle) as string[]
    const mine = () => w.f.sessionReads.filter((id: string) => id === "ses_one" || id === "ses_two")
    const reads = mine().length
    expect(await w.post("/catalog/session", { handle: handles[1] })).toMatchObject({ status: 200, json: { status: "ok", title: "Two" } })
    expect(w.f.permissionRequests).toEqual([])
    expect(w.f.nativeInputs).toEqual([])
    expect(w.f.sessionPrompts).toEqual([])
    // (The background learning runtime also reads Sessions, so only these two are counted.)
    expect(mine().slice(reads)).toEqual(["ses_two"])
    expect(JSON.stringify((await w.f.invoke("action", { operation: "list" })).result)).toBe(before)
    expect(JSON.stringify((await w.f.invoke("context", {}, "owner")).result)).toBe(selection)
    expect(action.id).toBeString()
  })
})

describe("the listener serves only the route table", () => {
  test("it takes no legacy owner and no other route", () => {
    const listener = readFileSync(new URL("../src/dashboard-listener.ts", import.meta.url), "utf8")
    const code = listener.split("\n").filter(line => !line.trim().startsWith("//")).join("\n")
    for (const legacy of ["SessionCatalog", "SessionJournal", "SessionActions", "catalog.", "journal.", "options"]) expect(code, legacy).not.toContain(legacy)
    expect(code).toContain("routes.timeline(handle, continuation, replyJSON)")
  })
})
