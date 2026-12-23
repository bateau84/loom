import { afterEach, describe, expect, setSystemTime, test } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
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

// Seeded record times. The Store stamps a fact from the wall clock, and the journal never ends a page inside a group of facts that share a recorded time
// (a page shorter than its limit is then correct), so claims written back to back can tie on a millisecond and move a page boundary from run to run.
// A seeded fact is written at its own fixed second: row `tick` is recorded at `seededAt(tick)`, no two rows tie, and the page boundaries are the same on every run.
const SEED_START = Date.UTC(2026, 11, 10, 12, 0, 0)
const seededAt = (tick: number) => new Date(SEED_START + tick * 1000).toISOString()
const claimAt = async (w: RouteAssembly, session: string, statement: string, tick: number) => {
  setSystemTime(new Date(seededAt(tick)))
  try { await w.claim(session, statement) } finally { setSystemTime() }
}

// Host-read attribution. The simulated host counts every `session.get` in ONE list, and the plugin's automatic learning (left on, as in every installed build) reads
// Sessions through the same API from its own background work (the Session a hook just saw and its ancestry). A count taken around a Timeline request therefore also
// counts whatever the learning worker read in the same window, and a read of the parent or the child by that worker looks like a second read by the request.
// Here every Timeline request runs in an AsyncLocalStorage scope that names it, and the host's session table (the Map that serves each read) records the scope it
// was called in: a read is the request's own exactly when the request's own async flow made it. Nothing is disabled, nothing in the shared helpers changes, and
// `complete()` fails if a host read ever reaches the helper's list without passing the table, so a read cannot go unattributed.
//
// A read outside every request is one of two things. The test's own foreground calls read the Session too: a claim's admission (`ctx.session.get`) happens inside the
// awaited call, BEFORE it tells the learning runtime anything, so it is not the worker's read. The worker's reads come later, from the runtime's timer after its
// coalesce window. `foreground(run)` marks the reads a foreground call makes while it is in flight, and `worker()` is every read outside a request with no foreground
// call in flight. A worker read that lands while a foreground call is in flight is counted as foreground, so the rule can miss a worker read but can never take a
// foreground read for one.
type HostRead = { id: string; request: number | undefined; foreground: boolean }
const attributeReads = (w: RouteAssembly) => {
  const scope = new AsyncLocalStorage<number>()
  const reads: HostRead[] = []
  const baseline = w.f.sessionReads.length
  let requests = 0, foregroundCalls = 0
  let hold: ((id: string) => Promise<void> | undefined) | undefined
  const table = w.f.sessions, serve = table.get.bind(table)
  table.get = (id: string) => {
    const request = scope.getStore()
    reads.push({ id, request, foreground: foregroundCalls > 0 })
    const held = request === undefined ? undefined : hold?.(id)
    return held ? held.then(() => serve(id)) : serve(id)
  }
  const timeline = w.routes.timeline.bind(w.routes)
  const requestScope = <T>(run: () => T): { request: number; result: T } => { const request = ++requests; return { request, result: scope.run(request, run) } }
  w.routes.timeline = (handle, continuation, send) => requestScope(() => timeline(handle, continuation, send)).result
  return {
    /** Requests started so far; the next Timeline request is `requests() + 1`. */
    requests: () => requests,
    /** The Session ids the given Timeline request read itself, in order. */
    ownedBy: (request: number) => reads.filter(read => read.request === request).map(read => read.id),
    /** Runs one foreground call of the test (a claim, a hook event, a status poll): the reads made while it is in flight are its own admission reads, not the worker's. */
    foreground: async <T>(run: () => Promise<T>): Promise<T> => { foregroundCalls++; try { return await run() } finally { foregroundCalls-- } },
    /** The Session ids the learning worker read (outside every request, with no foreground call in flight) from read number `from` of this table. */
    worker: (from = 0) => reads.slice(from).filter(read => read.request === undefined && !read.foreground).map(read => read.id),
    /** The Session ids read by foreground calls (outside every request) from read number `from`. */
    foregroundReads: (from = 0) => reads.slice(from).filter(read => read.request === undefined && read.foreground).map(read => read.id),
    /** Reads served so far; a window of reads is `[mark, served())`. */
    served: () => reads.length,
    /** True while every read the host counted went through the table, so none escaped attribution. */
    complete: () => reads.length === w.f.sessionReads.length - baseline,
    /** Holds each read a request makes when `decide(id)` returns a promise, until it settles. Reads outside a request are never held. */
    holdRequestReads: (decide: (id: string) => Promise<void> | undefined) => { hold = decide },
    /** Runs `run` as ONE request in its own scope, with the real Timeline route (not the scoping wrapper), for a request that makes more than one route call. */
    asOneRequest: <T>(run: (route: typeof timeline) => T) => requestScope(() => run(timeline)),
  }
}
/** One read per Session: a Session the request read twice is a duplicate read, whoever's work made it. */
const readOnceEach = (ids: readonly string[]) => new Set(ids).size === ids.length

describe("one handle space across every Session-handle route", () => {
  test("a handle the rail issues is the handle the select, Timeline, entry, statistics and Actions routes resolve, and no legacy owner remains", async () => {
    const w = await open()
    family(w, { id: "ses_a", created: 1000, title: "Alpha" }, { id: "ses_b", created: 2000, parentID: "ses_a", title: "Beta child" })
    await w.claim("ses_a", "CLAIM-ONE")

    const rail = await w.post("/catalog/sessions", {})
    expect(rail.status).toBe(200)
    expect(keys(rail.json)).toEqual(["status", "rows", "continuation", "coverage", "empty"])
    expect(rail.json).toMatchObject({ status: "ok", continuation: null, coverage: "end-reached", empty: false })
    expect(rail.json.rows).toEqual([{ handle: expect.stringMatching(HANDLE), title: "Alpha", group: { kind: "unknown" } }]) // roots only: the child has no row
    expect(keys(rail.json.rows[0])).toEqual(["handle", "title", "group"])
    const { handle } = rail.json.rows[0]

    expect((await w.post("/catalog/session", { handle })).text).toBe('{"status":"ok","title":"Alpha"}')

    const timeline = (await w.post("/catalog/session/timeline", { handle })).json
    expect(keys(timeline)).toEqual(["session", "scope", "tracking", "family", "occurrences", "continuation"])
    expect(timeline).toMatchObject({ session: { handle, title: "Alpha" }, scope: "retained", tracking: false, family: "links", continuation: null })
    expect(keys(timeline)).not.toContain("parent") // no legacy header grid
    expect(keys(timeline)).not.toContain("children")
    const [fact, note] = timeline.occurrences // newest first: the claim was just recorded, the child was created long ago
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
    expect(timeline.occurrences.filter((o: any) => o.occurrence === "fact" && o.fact.tool === "subagent")
      .map((o: any) => o.requested_subagent)).toEqual(["investigator", "investigator"])
    const privateData = w.requestedSubagentRows()
    expect(privateData.requests).toHaveLength(1)
    expect(privateData.requests[0]).toMatchObject({ requested_subagent: "investigator" })
    expect(JSON.stringify(privateData.observations)).not.toContain("investigator")
    expect(JSON.stringify(timeline)).toContain('"requested_subagent":"investigator"')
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

  test("registered before capture stores only agent names whose top-level veto selectors agree", async () => {
    const w = await open()
    family(w, { id: "ses_a", created: 1000, title: "Alpha" })
    const inputs = [
      { agent: "Reviewer" },
      { agent: "Reviewer", name: "Reviewer" },
      { agent: "Reviewer", subagent_type: "reviewer" },
      { agent: "Reviewer", to_agent: null },
      { agent: " bad" },
    ]
    for (const [index, input] of inputs.entries())
      await w.f.hooks.get("execute.before")({
        sessionID: "ses_a", agent: "author", messageID: `message-${index}`, id: `dispatch-${index}`,
        tool: "subagent", input,
      })
    await w.f.hooks.get("execute.after")({
      sessionID: "ses_a", agent: "author", messageID: "message-0", id: "dispatch-0", tool: "subagent",
      input: inputs[0], status: "error", error: { message: "synthetic dispatch failure" },
    })
    let accessorRead = false
    const accessorInput = Object.defineProperty({ agent: "Reviewer" }, "name", {
      get: () => { accessorRead = true; return "Reviewer" },
    })
    const agentAccessorInput = Object.defineProperty({}, "agent", {
      get: () => { accessorRead = true; return "Reviewer" },
    })
    await w.f.hooks.get("execute.before")({
      sessionID: "ses_a", agent: "author", messageID: "message-accessor", id: "dispatch-accessor",
      // Keep the pre-existing input digest serializable; the private selector
      // reader still sees this own property and vetoes it without invoking it.
      tool: "subagent", input: accessorInput,
    })
    await w.f.hooks.get("execute.before")({
      sessionID: "ses_a", agent: "author", messageID: "message-agent-accessor", id: "dispatch-agent-accessor",
      tool: "subagent", input: agentAccessorInput,
    })
    let enumerableAccessorRead = false
    const enumerableAccessorInput = Object.defineProperty({ agent: "NoCapture" }, "name", {
      enumerable: true, get: () => { enumerableAccessorRead = true; return "NoCapture" },
    })
    await w.f.hooks.get("execute.before")({
      sessionID: "ses_a", agent: "author", messageID: "message-enumerable-accessor", id: "dispatch-enumerable-accessor",
      tool: "subagent", input: enumerableAccessorInput,
    })
    await w.f.hooks.get("execute.before")({
      sessionID: "ses_a", agent: "author", messageID: "message-after-gap", id: "dispatch-after-gap",
      tool: "subagent", input: { agent: "AfterGap" },
    })
    const retained = w.requestedSubagentRows()
    expect(retained.requests.map((row: any) => row.requested_subagent)).toEqual(["Reviewer", "Reviewer", "AfterGap"])
    expect(accessorRead).toBe(false)
    expect(enumerableAccessorRead).toBe(false)
    const starts = retained.observations.map((row: any) => JSON.parse(row.data))
    expect(starts).toHaveLength(inputs.length + 3)
    expect(starts.some((start: any) => start.data.call_id === "dispatch-enumerable-accessor")).toBe(false)
    expect(starts.find((start: any) => start.data.call_id === "dispatch-after-gap")?.data.capture_gap).toBe(true)
    expect(JSON.stringify(retained.observations)).not.toContain("Reviewer")
    expect(JSON.stringify(retained.observations)).not.toContain("AfterGap")
    expect(retained.finishes).toHaveLength(1)
    expect(JSON.stringify(retained.finishes)).not.toContain("Reviewer")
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
    const host = attributeReads(w)
    family(w,
      { id: "ses_p", created: 1000, title: "Parent" },
      { id: "ses_a", created: 2000, parentID: "ses_p", title: "Moves away" },
      { id: "ses_b", created: 3000, parentID: "ses_a", title: "Child" })
    await claimAt(w, "ses_p", "PARENT-ROW", 0)
    await claimAt(w, "ses_b", "CHILD-ROW", 1)
    for (let n = 0; n < 52; n++) await claimAt(w, "ses_a", `A-ROW-${n}`, 2 + n)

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
    // The seeded split, exactly, newest first. The retained page holds 50 OCCURRENCES: the 50 newest claims, and the next page holds the two oldest claims and then the
    // child's family note (dated by its native creation, so it is the oldest). Every claim is identified by its text and by its seeded record time, and no two of them tie.
    const aRow = (n: number) => ({ excerpt: `A-ROW-${51 - n}`, recorded_at: seededAt(2 + 51 - n) }) // n is the position in display order
    const claims = (page: any) => page.occurrences.filter((o: any) => o.occurrence === "fact").map((o: any) => ({ excerpt: o.fact.excerpt, recorded_at: o.fact.recorded_at }))
    const rows = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => aRow(from + i))
    expect(retained.occurrences.map((o: any) => o.occurrence)).toEqual(Array(50).fill("fact"))
    expect(claims(retained)).toEqual(rows(0, 50))
    const retainedNext = (await w.post("/catalog/session/timeline", { handle: moving.handle, continuation: retained.continuation })).json
    expect(retainedNext).toMatchObject({ scope: "retained", continuation: null })
    expect(retainedNext.occurrences.map((o: any) => o.occurrence)).toEqual(["fact", "fact", "note"])
    expect(retainedNext.occurrences[2].child.title).toBe("Child")
    expect(claims(retainedNext)).toEqual(rows(50, 52))
    expect([...retained.occurrences, ...retainedNext.occurrences].every((o: any) => o.dated === true && o.tied === false)).toBe(true)
    expect(new Set([...claims(retained), ...claims(retainedNext)].map(claim => claim.recorded_at)).size).toBe(52)

    // The Session moves out of this instance's scope: its admission read refuses it.
    w.session({ id: "ses_a", created: 2000, parentID: "ses_p", title: "Moves away", moved: true })
    const firstRequest = host.requests() + 1

    // 1. First entry: X's refused record travels with the journal rule, so the owner may link the parent (named by that record) and the child, both admitted
    // fresh in this answer and each with rows to show. No title is ever sent (DS-004 O3: "never a title").
    const first = await w.post("/catalog/session/timeline", { handle: moving.handle })
    expect(first.status).toBe(200)
    expect(keys(first.json)).toEqual(["session", "scope", "tracking", "parent", "children", "facts", "continuation"])
    expect(first.json).toMatchObject({ session: { handle: moving.handle, title: null }, scope: "this-instance", tracking: false })
    expect(first.json.facts).toHaveLength(50)
    // The O3 page counts FACTS (no family note): the 50 newest claims, each named by its seeded record time (the O3 rows carry no text), then the last two below.
    const recordedAt = (page: any) => page.facts.map((fact: any) => fact.recorded_at)
    const seededTimes = (from: number, to: number) => rows(from, to).map(row => row.recorded_at)
    expect(first.json.facts.map((fact: any) => fact.kind)).toEqual(Array(50).fill("claim"))
    expect(recordedAt(first.json)).toEqual(seededTimes(0, 50))
    expect(first.json.facts.every((fact: any) => fact.attribution === null && keys(fact).join() === "kind,recorded_at,agent,attribution")).toBe(true)
    expect(first.json.parent).toEqual({ handle: expect.stringMatching(HANDLE), title: null })
    expect(first.json.children).toEqual([{ handle: expect.stringMatching(HANDLE), title: null }])
    expect(first.json.continuation).toMatch(HANDLE)
    // One owner made the family reads: each candidate was read once, and the whole answer is within the 50-read bound (ARS-025 section 12.5). Only the reads this
    // request made itself are counted: the background learning runtime reads Sessions of its own, at times of its own, and is not this request's read.
    expect(host.requests()).toBe(firstRequest)
    const read = host.ownedBy(firstRequest)
    expect(read.filter(id => id === "ses_p")).toHaveLength(1)
    expect(read.filter(id => id === "ses_b")).toHaveLength(1)
    expect(readOnceEach(read)).toBe(true)
    expect(read.length).toBeLessThanOrEqual(50)
    expect(host.complete()).toBe(true)
    // A link is a Session handle the Timeline route itself resolves.
    const linked = (await w.post("/catalog/session/timeline", { handle: first.json.parent.handle })).json
    expect(linked).toMatchObject({ scope: "retained", session: { title: "Parent" } })

    // 2. The O3 continuation opens with exactly this handle, appends the rest and carries no links again.
    const next = (await w.post("/catalog/session/timeline", { handle: moving.handle, continuation: first.json.continuation })).json
    expect(next).toMatchObject({ session: { handle: moving.handle, title: null }, scope: "this-instance", parent: null, children: [], continuation: null })
    expect(next.facts).toHaveLength(2)
    expect(next.facts.map((fact: any) => fact.kind)).toEqual(["claim", "claim"])
    expect(recordedAt(next)).toEqual(seededTimes(50, 52))
    // Together the two O3 pages are the same 52 claims, in the same order and at the same record times, as the two retained pages.
    expect([...recordedAt(first.json), ...recordedAt(next)]).toEqual([...claims(retained), ...claims(retainedNext)].map(claim => claim.recorded_at))
    // Under another handle it is unknown to both tables: unavailable, never a fresh first page or a retained read.
    expect((await w.post("/catalog/session/timeline", { handle: rail.rows[0].handle, continuation: first.json.continuation })).text).toBe(UNAVAILABLE)

    // 3. A retained continuation issued while the Session was admitted now meets a completed refusal: a fresh O3 first page (the retained fallback), without links.
    const fallback = (await w.post("/catalog/session/timeline", { handle: moving.handle, continuation: retained.continuation })).json
    expect(fallback).toMatchObject({ scope: "this-instance", parent: null, children: [] })
    expect(fallback.facts).toHaveLength(50)
    expect(recordedAt(fallback)).toEqual(seededTimes(0, 50)) // the same first O3 page, not a retained read
    expect(fallback.continuation).toMatch(HANDLE)
    expect(fallback.continuation).not.toBe(first.json.continuation)
    // The O3 token of the first chain still opens, and the retained token is not one of the O3 table's.
    expect((await w.post("/catalog/session/timeline", { handle: moving.handle, continuation: first.json.continuation })).json.scope).toBe("this-instance")
    expect(w.reader.lookups + w.reader.recipients).toBe(0)
  })

  // A parent, a Session that has moved away, and its child, each with a few seeded rows; returns the moved Session's handle (issued as the parent's family note).
  const movedFamily = async (w: RouteAssembly) => {
    family(w,
      { id: "ses_p", created: 1000, title: "Parent" },
      { id: "ses_a", created: 2000, parentID: "ses_p", title: "Moves away" },
      { id: "ses_b", created: 3000, parentID: "ses_a", title: "Child" })
    await claimAt(w, "ses_p", "PARENT-ROW", 0)
    await claimAt(w, "ses_b", "CHILD-ROW", 1)
    for (let n = 0; n < 3; n++) await claimAt(w, "ses_a", `A-ROW-${n}`, 2 + n)
    const rail = (await w.post("/catalog/sessions", {})).json
    const parentTimeline = (await w.post("/catalog/session/timeline", { handle: rail.rows[0].handle })).json
    const moving = parentTimeline.occurrences.find((o: any) => o.occurrence === "note").child
    w.session({ id: "ses_a", created: 2000, parentID: "ses_p", title: "Moves away", moved: true })
    return moving.handle as string
  }
  const until = async (what: string, done: () => boolean, within = 5000) => {
    const deadline = Date.now() + within
    while (!done()) {
      if (Date.now() > deadline) throw new Error(`${what} did not happen`)
      await new Promise<void>(resolve => setTimeout(resolve, 5))
    }
  }
  // Waits until the learning runtime has no pending work for these Sessions, so every worker read a test then sees is caused by that test's own notifications.
  // The polls are foreground calls: their admission reads are not the worker's.
  const settled = async (w: RouteAssembly, host: ReturnType<typeof attributeReads>, sessions: readonly string[]) => {
    const deadline = Date.now() + 5000
    for (;;) {
      const states = await host.foreground(async () => {
        const out: any[] = []
        for (const id of sessions) out.push((await w.f.invoke("insights", { operation: "evaluation-status" }, id, "author")).result)
        return out
      })
      if (states.every(status => !status.queued && ["idle", "blocked"].includes(status.opportunity?.state))) return
      if (Date.now() > deadline) throw new Error("the learning worker did not settle")
      await new Promise<void>(resolve => setTimeout(resolve, 25))
    }
  }
  const workerReadBoth = (host: ReturnType<typeof attributeReads>, mark: number) => ["ses_p", "ses_b"].every(id => host.worker(mark).includes(id))
  /** Holds the request at its own read of the parent; `release` lets it go. */
  const holdAtParent = (host: ReturnType<typeof attributeReads>) => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    host.holdRequestReads(id => id === "ses_p" ? gate : undefined)
    return release
  }

  test("a learning worker that reads the parent and the child while the request is open is not the request's read", async () => {
    const w = await open()
    const host = attributeReads(w)
    const handle = await movedFamily(w)
    await settled(w, host, ["ses_p", "ses_b"])
    const rawBefore = w.f.sessionReads.length
    const request = host.requests() + 1

    // Hold the request at its own read of the parent. While it waits, two new claims tell the learning runtime about the parent and the child (the worker is on, as
    // in every installed build). Each claim also reads its own Session in the FOREGROUND, inside the awaited call and before it tells the runtime anything: those
    // reads exist at once and must not stand for the worker. The request is released only after the WORKER itself has read both, which is a real overlap.
    const release = holdAtParent(host)
    const pending = w.post("/catalog/session/timeline", { handle })
    try {
      await until("the request's read of the parent", () => host.ownedBy(request).includes("ses_p"))
      const mark = host.served()
      await host.foreground(() => w.claim("ses_p", "OVERLAP-PARENT"))
      await host.foreground(() => w.claim("ses_b", "OVERLAP-CHILD"))
      expect(host.foregroundReads(mark)).toEqual(expect.arrayContaining(["ses_p", "ses_b"]))
      await until("the learning worker's reads of the parent and the child", () => workerReadBoth(host, mark))
    } finally { release() }
    const answer = await pending

    expect(answer.status).toBe(200)
    expect(answer.json).toMatchObject({ scope: "this-instance", tracking: false, session: { handle } })
    // The host's one list saw the worker's reads: counted as before, the parent and the child were each read at least twice and "one read per candidate" fails.
    const raw = w.f.sessionReads.slice(rawBefore)
    expect(raw.filter(id => id === "ses_p").length).toBeGreaterThanOrEqual(2)
    expect(raw.filter(id => id === "ses_b").length).toBeGreaterThanOrEqual(2)
    // Attributed to the request, each candidate was read exactly once and nothing else beyond the bound.
    const read = host.ownedBy(request)
    expect(read.filter(id => id === "ses_p")).toHaveLength(1)
    expect(read.filter(id => id === "ses_b")).toHaveLength(1)
    expect(readOnceEach(read)).toBe(true)
    expect(read.length).toBeLessThanOrEqual(50)
    expect(host.complete()).toBe(true)
  })

  test("foreground reads of the parent and the child do not stand for the worker: with the worker not run, the overlap is not met", async () => {
    const w = await open()
    const host = attributeReads(w)
    const handle = await movedFamily(w)
    await settled(w, host, ["ses_p", "ses_b"])
    const request = host.requests() + 1

    const release = holdAtParent(host)
    const pending = w.post("/catalog/session/timeline", { handle })
    try {
      await until("the request's read of the parent", () => host.ownedBy(request).includes("ses_p"))
      const mark = host.served()
      // Host events of a tool that is not Loom's make the plugin read each Session in the foreground (its admission) and tell the learning runtime nothing, so the
      // worker has no reason to run. The reads of the parent and the child are there, and the wait for the worker's own reads must still not be met.
      for (const id of ["ses_p", "ses_b"])
        await host.foreground(() => w.f.hooks.get("execute.before")({ sessionID: id, agent: "author", messageID: "message", id: `control-${id}`, tool: "read", input: { path: "unrelated.ts" } }))
      expect(host.foregroundReads(mark)).toEqual(expect.arrayContaining(["ses_p", "ses_b"])) // what an unclassified count would have taken for the worker
      await expect(until("the learning worker's reads of the parent and the child", () => workerReadBoth(host, mark), 800)).rejects.toThrow("did not happen") // 3 coalesce windows
      expect(host.worker(mark)).toEqual([])
      // The worker can run in this very world: a claim does tell the runtime, and the worker then reads the claimed Session.
      const later = host.served()
      await host.foreground(() => w.claim("ses_p", "LATER-PARENT"))
      await until("the learning worker's read of the parent", () => host.worker(later).includes("ses_p"))
    } finally { release() }
    expect((await pending).status).toBe(200)
    expect(host.complete()).toBe(true)
  })

  test("a duplicate read made by the request itself stays the request's read and is not excused as learning's", async () => {
    const w = await open()
    const host = attributeReads(w)
    const handle = await movedFamily(w)

    // A request that asks the real route owner twice in one flow reads every candidate twice: a real duplicate, made in the request's own scope.
    const duplicate = host.asOneRequest(async timeline => {
      await timeline(handle, undefined, () => {})
      await timeline(handle, undefined, () => {})
    })
    await duplicate.result
    const read = host.ownedBy(duplicate.request)
    expect(read.filter(id => id === "ses_p")).toHaveLength(2)
    expect(read.filter(id => id === "ses_b")).toHaveLength(2)
    expect(readOnceEach(read)).toBe(false) // the one-read-per-candidate check refuses it

    // Control: one ordinary request, with the same worker running, is clean.
    const ordinary = host.requests() + 1
    expect((await w.post("/catalog/session/timeline", { handle })).status).toBe(200)
    expect(readOnceEach(host.ownedBy(ordinary))).toBe(true)
    expect(host.complete()).toBe(true)
  })
})

describe("admission and selection through the plugin's own comparison", () => {
  const nothingNative = (w: RouteAssembly) => {
    expect(w.f.permissionRequests).toEqual([])
    expect(w.f.nativeInputs).toEqual([])
    expect(w.f.sessionPrompts).toEqual([])
  }

  test("every eligible root of the database appears as its handle and exact title, whatever its directory; a Session placed in a workspace, or that the row and the host disagree on, does not", async () => {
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
      // Every root without a workspace, wherever it is (ARD-022): the child is a family note, and the foreign workspace and the two disagreements show nothing; the Session of another location is listed.
      expect(page.rows.map(row => row.title)).toEqual([markupTitle, null, "alias title", "foreign location"])
      expect(new Set(page.rows.map(row => row.handle)).size).toBe(4)
      for (const row of page.rows) { expect(row.handle).toMatch(HANDLE); expect(keys(row)).toEqual(["handle", "title", "group"]) }
      // Every byte that is not a title value is free of native identifiers, locations and flags.
      const bytes = JSON.stringify({ ...page, rows: page.rows.map(row => row.handle) })
      for (const leaked of ["ses_", "title", "img", "script", "archived", "parent", "workspace", "tool-help", "other", w.f.directory, alias]) expect(bytes).not.toContain(leaked)
      // The root list names no project and no directory: no archive, parent or directory filter beyond the roots the route itself needs.
      for (const request of w.f.nativeListRequests as Array<Record<string, unknown>>) expect(Object.keys(request).filter(key => !["limit", "cursor", "parentID"].includes(key))).toEqual([])
      // The select read admitted the Session itself, so its title is that read's, not the list row's.
      w.session({ id: "ses_archived", created: 1000, title: "renamed since the list", archived: 5 })
      expect((await w.post("/catalog/session", { handle: page.rows[0]!.handle })).json).toEqual({ status: "ok", title: "renamed since the list" })
      // The alias is admitted at select too: the plugin compares canonical locations.
      expect((await w.post("/catalog/session", { handle: page.rows[2]!.handle })).json).toEqual({ status: "ok", title: "alias title" })
      nothingNative(w)
      // A Session of another project is a root of the same database like any other: it is listed, judged under its own project.
      w.session({ id: "ses_foreign_project", created: 1004, title: "foreign project", projectID: "other" })
      expect(((await w.post("/catalog/sessions", {})).json as { rows: Array<{ title: string | null }> }).rows.map(row => row.title)).toEqual(["renamed since the list", null, "alias title", "foreign project", "foreign location"])
      w.natives.delete("ses_foreign_project")
      expect(((await w.post("/catalog/sessions", {})).json as { rows: unknown[] }).rows).toHaveLength(4)
    } finally { await rm(alias, { force: true }) }
  })

  test("selection rechecks membership with the host's own record and fails closed when a Session changed workspace, vanished, or is another record; a move or a project change is still the same eligible Session", async () => {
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
    for (const handle of [gone, wrong, otherWorkspace]) expect((await w.post("/catalog/session", { handle })).text).toBe(UNAVAILABLE)
    // Location and project no longer decide eligibility (ARD-022): the Session is judged under its own project and the row that agrees with the host's new record.
    for (const handle of [moves, otherProject]) expect((await w.post("/catalog/session", { handle })).json).toMatchObject({ status: "ok" })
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
