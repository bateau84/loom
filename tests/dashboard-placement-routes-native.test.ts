import { test, expect } from "bun:test"
import { createServer } from "node:net"
import { workReference } from "../src/collaboration.js"
import { CATALOG_HEADER, startDashboardListener } from "../src/dashboard-listener.js"
import { createPlacementCheck } from "../src/dashboard-placement.js"
import { createSessionCatalog, createSessionHandles, NATIVE_PAGE_LIMIT } from "../src/session-catalog.js"
import type { PlacementReader } from "../src/placement-reader.js"
import type { NativeRow } from "./helpers/fake-native-inventory.js"
import { routeSite } from "./helpers/route-site.js"
import { actor, at, iso, ledgerFile, openOwner, UNAVAILABLE_BODY, type RetainedOwner } from "./helpers/retained-owner.js"

// ADR-011 section 7 and W6, route by route, through the REAL catalog, journal, Plan route, listener, Store, witness and handle tables.
// Only the native Session reads and the placement verdict are fakes; no database or host is involved. A verdict is decided by Session
// ID (`fakePlacement`); the real section 6 comparison runs over a fake reader in the last group and in `dashboard-placement-native.test.ts`.
// "Unavailable" means the source cannot answer; "refused" means it answered and the Session failed.

async function withOwner<T>(rows: NativeRow[], body: (o: RetainedOwner) => Promise<T>, options: { familyQualified?: boolean; listed?: boolean } = {}) {
  const f = ledgerFile(), o = openOwner(f.file, rows, options)
  try { if (options.listed !== false) await o.listed(); return await body(o) } finally { o.close(); f.done() }
}
const placement = (o: RetainedOwner) => o.inventory.placement.state
const claim = (o: RetainedOwner, session: string, agent = "coder", time = 0, statement = "A claim") =>
  at(iso(time), () => o.store.record(actor(session, agent), undefined, { kind: "claim", statement }))
/** A fact this instance itself witnessed, as its bound routes record one. */
const witnessed = (o: RetainedOwner, session: string, agent = "coder", time = 0, statement = "WITNESSED") =>
  at(iso(time), () => o.witness.bound(session, () => o.store.record(actor(session, agent), undefined, { kind: "claim", statement })))
function call(o: RetainedOwner, session: string, agent: string, id: string, time = 0) {
  const event = { sessionID: session, agent, messageID: `message-${id}`, id, tool: "bash", input: { command: "INPUT-SECRET" } }
  at(iso(time), () => o.observer.before(event as never))
  at(iso(time + 1), () => o.observer.after({ ...event, status: "completed", result: { content: "RESULT-SECRET" } } as never, true))
}
const factKeys = (body: { facts: Array<Record<string, unknown>> }) => body.facts.map(fact => Object.keys(fact).sort().join(","))
const asked = (o: RetainedOwner, asker: string, answerer: string) => {
  const question = at(iso(0), () => o.store.collaboration.ask(actor(asker, "architect"), undefined, { question: "Which cache policy?", session_id: answerer, blocking: false,
    context: "QUESTION-CONTEXT", context_attachments: [], answer_type: "multi-choice", choices: [{ id: "lru", answer: "LRU-LABEL" }, { id: "ttl", answer: "TTL-LABEL" }] }, { expected_session: answerer }))
  at(iso(1), () => o.store.collaboration.answer(actor(answerer, "coder"), { question_id: question.id, choice_id: "ttl" }))
}

async function freePort() {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  return port
}
/** The real listener over the PRODUCTION route table (ARS-025 section 12) for this owner's inventory and placement fake; `post` returns the exact response bytes. */
async function serve<T>(o: RetainedOwner, body: (post: (path: string, request: object) => Promise<string>) => Promise<T>) {
  const site = routeSite(o.inventory)
  const port = await freePort(), origin = `http://127.0.0.1:${port}`
  const listener = await startDashboardListener(port, site.routes)
  try {
    return await body(async (path, request) => (await fetch(origin + path, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", [CATALOG_HEADER]: "1" }, body: JSON.stringify(request) })).text())
  } finally { await listener?.close(); site.close() }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Catalog page and select

test("catalog page: a refused Session is omitted, an unavailable source is unavailable as a whole, and a page of refusals stays an empty page", async () => {
  const rows: NativeRow[] = [{ id: "ses_a" }, { id: "ses_b" }, { id: "ses_far", local: false }, { id: "ses_c" }]
  await withOwner(rows, async o => {
    await serve(o, async post => {
      const ok = JSON.parse(await post("/catalog/sessions", {}))
      expect(ok).toMatchObject({ status: "ok", coverage: "end-reached", continuation: null })
      expect(ok.rows).toHaveLength(3)
      placement(o).calls.length = 0
      // One Session refused (placed, moved or deleted): it is only missing. The roots read lists the whole database and no path check precedes placement, so the
      // snapshot is asked about every row of the page, `ses_far` (a placed Session, refused by the database row) included.
      placement(o).refused.add("ses_b")
      const shorter = JSON.parse(await post("/catalog/sessions", {}))
      expect(shorter.rows.map((row: { handle: string }) => row.handle)).toEqual([ok.rows[0].handle, ok.rows[2].handle])
      expect(placement(o).calls).toEqual([["ses_a", "ses_b", "ses_far", "ses_c"]])
      // Every Session refused: an ok, complete page with no rows. ARS-025 section 2: a page whose rows were all refused is never `empty`, because `empty` is true only when
      // the first native read returned no row at all; so the page does not claim that there are no top-level Sessions.
      placement(o).refused.add("ses_a"); placement(o).refused.add("ses_c")
      const none = await post("/catalog/sessions", {})
      expect(none).toBe(JSON.stringify({ status: "ok", rows: [], continuation: null, coverage: "end-reached", empty: false }))
      // The source cannot answer: the byte-for-byte unavailable answer, never an empty or a shorter page.
      placement(o).refused.clear(); placement(o).unavailable = true
      const unavailable = await post("/catalog/sessions", {})
      expect(unavailable).toBe(UNAVAILABLE_BODY)
      expect(unavailable).not.toBe(none)
      // The source recovering is seen by the next read: nothing was remembered.
      placement(o).unavailable = false
      expect(JSON.parse(await post("/catalog/sessions", {})).rows).toHaveLength(3)
    })
  })
})

test("catalog page: one snapshot per native page, taken after that page was read; an unavailable later page drops the rows already scanned", async () => {
  const rows: NativeRow[] = [...Array.from({ length: 5 }, (_, i) => ({ id: `ses_early_${i}` })), ...Array.from({ length: 45 }, (_, i) => ({ id: `far_${i}`, local: false })),
    { id: "ses_late" }, ...Array.from({ length: 10 }, (_, i) => ({ id: `far_late_${i}`, local: false }))]
  expect(rows.length).toBeGreaterThan(NATIVE_PAGE_LIMIT)
  await withOwner(rows, async o => {
    placement(o).calls.length = 0
    const seenAtCheck: number[] = []
    placement(o).onCheck = () => seenAtCheck.push(o.inventory.requests.length)
    o.inventory.requests.length = 0
    const page = await o.inventory.catalog.page()
    if (page === "unavailable") throw new Error("catalog unavailable")
    expect(page.rows).toHaveLength(6) // Fewer than the row target on page one, so the scan went on to page two.
    expect(placement(o).calls).toEqual([["ses_early_0", "ses_early_1", "ses_early_2", "ses_early_3", "ses_early_4"], ["ses_late"]])
    expect(seenAtCheck).toEqual([1, 2]) // Each snapshot comes right after its own native page read, never before it and never batched at the end.
    placement(o).unavailableFor.add("ses_late")
    expect(await o.inventory.catalog.page()).toBe("unavailable") // The five early rows are dropped with it.
  })
})

test("catalog select: unavailable and refused are the one unavailable answer, a refused Session never gets a handle, and the title is still its own admitting record's", async () => {
  await withOwner([{ id: "ses_a", title: "Alpha" }, { id: "ses_b", title: "Beta" }], async o => {
    expect(await o.inventory.catalog.select(o.handle("ses_a").handle)).toEqual({ title: "Alpha" })
    placement(o).refused.add("ses_a")
    expect(await o.inventory.catalog.select(o.handle("ses_a").handle)).toBe("unavailable")
    expect(await o.inventory.catalog.select(o.handle("ses_b").handle)).toEqual({ title: "Beta" }) // A neighbour is unaffected.
    placement(o).refused.clear(); placement(o).unavailable = true
    expect(await o.inventory.catalog.select(o.handle("ses_a").handle)).toBe("unavailable")
    placement(o).unavailable = false
    expect(await o.inventory.catalog.select(o.handle("ses_a").handle)).toEqual({ title: "Alpha" })
  })
  // Handles are issued only for Sessions admitted under the rule: a Session refused from the first read has none.
  await withOwner([{ id: "ses_a" }, { id: "ses_placed" }], async o => {
    placement(o).refused.add("ses_placed")
    await o.listed()
    expect(o.inventory.handles.entry("ses_a")).toBeDefined()
    expect(o.inventory.handles.entry("ses_placed")).toBeUndefined()
  }, { listed: false })
})

// ---------------------------------------------------------------------------------------------------------------------------------
// Journal: admission, the occurrence-bound fallback, family

test("journal: a refused or unavailable placement is a failed admission: only what this instance witnessed remains, with no title and the same bytes either way", async () => {
  await withOwner([{ id: "ses_a", title: "Alpha-TITLE" }, { id: "ses_only_stored" }], async o => {
    witnessed(o, "ses_a", "coder", 0); claim(o, "ses_a", "coder", 1, "STORED-ONLY-ROW"); claim(o, "ses_only_stored", "coder", 2)
    const retained = await o.parse("ses_a")
    expect([retained.scope, retained.facts.length, retained.session.title]).toEqual(["retained", 2, "Alpha-TITLE"])
    placement(o).unavailable = true
    const unavailable = await o.answer("ses_a")
    placement(o).unavailable = false; placement(o).refused.add("ses_a")
    const refused = await o.answer("ses_a")
    expect(refused).toBe(unavailable) // A refusal and an outage cannot be told apart.
    const fallback = JSON.parse(refused)
    expect([fallback.scope, fallback.session.title, fallback.facts.length]).toEqual(["this-instance", null, 1])
    expect(factKeys(fallback)).toEqual(["agent,kind,recorded_at"]) // The witnessed fact's kind, time and agent: no entry handle, no detail.
    expect(refused).not.toMatch(/STORED-ONLY|Alpha-TITLE/) // No retained substitute and no title.
    // The same bytes as a Session that left the scope (the existing occurrence-bound fallback): placement adds no new way to look.
    placement(o).refused.clear(); o.inventory.state.rows.find(row => row.id === "ses_a")!.local = false
    expect(await o.answer("ses_a")).toBe(refused)
    // A Session this instance never witnessed has nothing to show: the one unavailable answer, in either case.
    placement(o).unavailable = true
    expect(await o.answer("ses_only_stored")).toBe(UNAVAILABLE_BODY)
    placement(o).unavailable = false; placement(o).refused.add("ses_only_stored")
    expect(await o.answer("ses_only_stored")).toBe(UNAVAILABLE_BODY)
  })
})

test("journal: a continuation does not survive a switch between the retained and the this-instance view", async () => {
  await withOwner([{ id: "ses_a" }], async o => {
    for (let i = 0; i < 60; i++) witnessed(o, "ses_a", "coder", i, `fact ${i}`)
    const first = await o.parse("ses_a")
    expect(first.continuation).not.toBeNull()
    placement(o).refused.add("ses_a")
    expect(await o.answer("ses_a", first.continuation)).toBe(UNAVAILABLE_BODY) // "This view changed".
  })
})

test("journal family: a refused parent or child is only unlinked, an unavailable child snapshot unlinks the children, and each family read is its own snapshot", async () => {
  await withOwner([{ id: "ses_p" }, { id: "ses_c1", parentID: "ses_p" }, { id: "ses_c2", parentID: "ses_p" }], async o => {
    for (const id of ["ses_p", "ses_c1", "ses_c2"]) claim(o, id)
    placement(o).calls.length = 0
    const full = await o.parse("ses_p")
    expect(full.children).toEqual([o.handle("ses_c1"), o.handle("ses_c2")])
    expect(placement(o).calls).toEqual([["ses_p"], ["ses_c1", "ses_c2"]]) // The Session itself, then its children together.
    placement(o).calls.length = 0
    expect((await o.parse("ses_c1")).parent).toEqual(o.handle("ses_p"))
    expect(placement(o).calls).toEqual([["ses_c1"], ["ses_p"]]) // No children to place: no snapshot for them.
    placement(o).refused.add("ses_c1")
    expect((await o.parse("ses_p")).children).toEqual([o.handle("ses_c2")])
    placement(o).refused.clear(); placement(o).refused.add("ses_p")
    expect((await o.parse("ses_c2")).parent).toBeNull()
    expect((await o.parse("ses_c2")).facts).toHaveLength(1) // Its own journal is untouched.
    placement(o).refused.clear(); placement(o).unavailableFor.add("ses_c2")
    const outage = await o.parse("ses_p")
    expect([outage.scope, outage.facts.length, outage.children]).toEqual(["retained", 1, []]) // The journal answers; no link is made on an unknown.
    expect(JSON.stringify(outage)).not.toMatch(/unavailable|placement|omitted/i)
  })
})

test("witness family links (ADR-005 B1) and witnessed facts are unchanged: placement is not asked for them", async () => {
  await withOwner([{ id: "ses_p" }, { id: "ses_c", parentID: "ses_p" }], async o => {
    witnessed(o, "ses_p", "coder", 0); witnessed(o, "ses_c", "coder", 1)
    placement(o).refused.add("ses_p"); placement(o).calls.length = 0
    const fallback = await o.parse("ses_p")
    expect(fallback.scope).toBe("this-instance")
    expect(fallback.children).toEqual([{ handle: o.handle("ses_c").handle, title: null }]) // The witnessed child, linked as before (user rule 8ae14312; ADR-011 O3), with no title.
    expect(placement(o).calls).toEqual([["ses_p"]]) // Only the Session's own admission was asked.
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------
// Entry, statistics

test("entry: the selected Session has no fallback; a question Session that is refused or unavailable is not linked, with the not-admitted bytes", async () => {
  await withOwner([{ id: "ses_q" }, { id: "ses_s" }, { id: "ses_far", local: false }], async o => {
    asked(o, "ses_q", "ses_s")
    witnessed(o, "ses_s", "coder", 5)
    const list = await o.parse("ses_s")
    const handle = list.facts.find((fact: { kind: string }) => fact.kind === "answer").entry as string
    const linked = JSON.parse(await o.entry("ses_s", handle)).entry
    expect([linked.text, linked.question.session === null]).toEqual(["TTL-LABEL", false])
    // The question's Session is refused: the copied label and the link are withheld, exactly as when that Session is not in scope.
    placement(o).refused.add("ses_q")
    const refused = await o.entry("ses_s", handle)
    expect(JSON.parse(refused).entry).toMatchObject({ text: null, question: null })
    placement(o).refused.clear(); placement(o).unavailableFor.add("ses_q")
    expect(await o.entry("ses_s", handle)).toBe(refused)
    placement(o).unavailableFor.clear(); o.inventory.state.rows.find(row => row.id === "ses_q")!.local = false
    expect(await o.entry("ses_s", handle)).toBe(refused)
    o.inventory.state.rows.find(row => row.id === "ses_q")!.local = true
    // The selected Session: refused or unavailable is the one unavailable answer, even though this instance witnessed rows for it.
    placement(o).refused.add("ses_s")
    expect(await o.entry("ses_s", handle)).toBe(UNAVAILABLE_BODY)
    placement(o).refused.clear(); placement(o).unavailable = true
    expect(await o.entry("ses_s", handle)).toBe(UNAVAILABLE_BODY)
    placement(o).unavailable = false
    expect(JSON.parse(await o.entry("ses_s", handle)).entry.text).toBe("TTL-LABEL")
  })
})

test("statistics: unavailable placement is unavailable, never a smaller count; a refused child is omitted from the count; the Session itself has no fallback", async () => {
  await withOwner([{ id: "ses_p" }, { id: "ses_c1", parentID: "ses_p" }, { id: "ses_c2", parentID: "ses_p" }], async o => {
    call(o, "ses_p", "coder", "p1"); call(o, "ses_c1", "coder", "c1", 10); call(o, "ses_c2", "coder", "c2", 20); witnessed(o, "ses_p", "coder", 30)
    const sessions = (body: { members: Array<{ session: unknown }> }) => body.members.length
    const full = await o.stats("ses_p")
    expect([sessions(full), full.children_read]).toEqual([3, true])
    placement(o).calls.length = 0
    await o.stats("ses_p")
    expect(placement(o).calls).toEqual([["ses_p"], ["ses_c1", "ses_c2"]])
    placement(o).refused.add("ses_c2")
    const fewer = await o.stats("ses_p")
    expect([sessions(fewer), fewer.children_read]).toEqual([2, true]) // Omitted, as a child that left the scope is.
    placement(o).refused.clear(); placement(o).unavailableFor.add("ses_c1")
    expect(await o.statistics("ses_p")).toBe(UNAVAILABLE_BODY) // Not "2 members": the children could not be placed.
    placement(o).unavailableFor.clear(); placement(o).refused.add("ses_p")
    expect(await o.statistics("ses_p")).toBe(UNAVAILABLE_BODY) // No witnessed-rows fallback for counts.
    placement(o).refused.clear(); placement(o).unavailable = true
    expect(await o.statistics("ses_p")).toBe(UNAVAILABLE_BODY)
  })
  // An unqualified host reads no children, so no children are placed.
  await withOwner([{ id: "ses_p" }, { id: "ses_c1", parentID: "ses_p" }], async o => {
    call(o, "ses_p", "coder", "p1"); placement(o).calls.length = 0
    expect((await o.stats("ses_p")).children_read).toBe(false)
    expect(placement(o).calls).toEqual([["ses_p"]])
  }, { familyQualified: false })
})

// ---------------------------------------------------------------------------------------------------------------------------------
// Actions and Plans (ADR-006, open question O2)

test("actions and Plans: an issued handle's list and Plan body need no fresh admission; only a reporter link does", async () => {
  await withOwner([{ id: "ses_s" }, { id: "ses_r0" }, { id: "ses_r1" }], async o => {
    const action = o.store.create("Ship the cache", "g", actor("ses_s"))
    o.store.savePlan(action.id, 0, [{ id: "t0", kind: "task", title: "Task 0" }, { id: "t1", kind: "task", title: "Task 1" }], actor("ses_s", "planner"))
    const plan = o.store.plan(action.id)
    for (const [i, reporter] of ["ses_r0", "ses_r1"].entries())
      at(iso(i), () => o.store.collaboration.complete(actor(reporter, "coder"), { work_ref: workReference(o.store.action(action.id), plan, `t${i}`), statement: `report ${i}` }))
    const handle = JSON.parse(o.actions.list(o.handle("ses_s").handle)).actions[0].handle as string
    const read = async () => {
      const body = JSON.parse(await o.plan("ses_s", handle))
      const nodes = body.plan.nodes as Array<{ id: string; progress?: { last_report?: { entry?: unknown } } }>
      return { body, linked: nodes.filter(node => node.progress?.last_report?.entry).map(node => node.id) }
    }
    expect((await read()).linked).toEqual(["t0", "t1"])
    // A reporter that is refused loses its link; the Plan, its tasks and its report facts stay.
    placement(o).refused.add("ses_r1")
    const refused = await read()
    expect(refused.linked).toEqual(["t0"])
    expect(refused.body.plan.nodes).toHaveLength(2)
    expect(refused.body.plan.nodes[1].progress.last_report).toMatchObject({ kind: "completion", agent: "coder" })
    // The source is unavailable: no reporter is admitted, so no link at all, and the Plan body is still released.
    placement(o).refused.clear(); placement(o).unavailable = true
    const outage = await read()
    expect(outage.linked).toEqual([])
    expect(outage.body).toMatchObject({ action: { title: "Ship the cache" }, plan: { progress: "shown" } })
    expect(outage.body.plan.nodes.map((node: { id: string }) => node.id)).toEqual(["t0", "t1"])
    // The selected Session itself is neither refused nor re-admitted here: its list and Plan answer exactly as before, and ask nothing.
    placement(o).refused.add("ses_s"); placement(o).calls.length = 0
    expect(JSON.parse(o.actions.list(o.handle("ses_s").handle)).actions).toHaveLength(1)
    expect(placement(o).calls).toEqual([])
    expect((await read()).body.plan.nodes).toHaveLength(2)
    expect(placement(o).calls.every(call => !call.includes("ses_s"))).toBe(true)
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------
// The real section 6 judgement behind the real catalog (W6 with W7's consumer-level contradiction)

test("the real placement check behind the real catalog: eligible, placed, moved, deleted and older-than-native, with unavailable distinct from empty", async () => {
  const PROJECT = "prj_owner", WORK = "/work/atlas"
  const stored: Record<string, { project?: string; workspace?: string; directory?: string; updated: number }> = {
    ses_ok: { updated: 100 }, ses_new: { updated: 300 }, ses_placed: { updated: 200, workspace: "text" }, ses_moved: { updated: 200, directory: "/work/elsewhere" },
  }
  const mode = { unavailable: false, reads: 0 }
  const reader: PlacementReader = {
    engine: { sqliteVersion: "3.53.4" }, dispose() {}, state: () => "ready",
    read(ids) {
      mode.reads++
      if (mode.unavailable) return { available: false, reason: "busy", latched: false, evidence: {} }
      return { available: true, evidence: {}, rows: ids.flatMap(id => stored[id] ? [{ id, projectID: stored[id].project ?? PROJECT, workspaceType: stored[id].workspace ?? "null", directory: stored[id].directory ?? WORK, timeUpdated: stored[id].updated }] : []) }
    },
  }
  const reports: string[] = []
  const abort = new AbortController()
  const updated: Record<string, number> = { ses_ok: 100, ses_new: 200, ses_placed: 200, ses_moved: 200, ses_deleted: 200 } // The native records' update times.
  const natives = Object.keys(updated).map(id => ({ id, projectID: PROJECT, title: `title of ${id}`, location: { directory: WORK }, time: { created: 1, updated: updated[id]! } }))
  const catalog = createSessionCatalog({
    signal: abort.signal, handles: createSessionHandles(abort.signal), report: message => reports.push(message),
    list: async () => ({ data: natives, next: null }), get: async id => natives.find(row => row.id === id)!, isLocal: async () => true,
    placement: createPlacementCheck({ reader: () => reader, projectID: PROJECT, report: message => reports.push(message) }),
  })
  const page = await catalog.page()
  if (page === "unavailable") throw new Error("catalog unavailable")
  expect(page.rows.map(row => row.title)).toEqual(["title of ses_ok", "title of ses_new"]) // Equal and newer are eligible; placed, moved and deleted are only missing.
  expect(await catalog.select(page.rows[0]!.handle)).toEqual({ title: "title of ses_ok" })
  // A row older than the native record cannot be from the host's file: the whole page is unavailable, not just that row, even if it was refused anyway.
  stored.ses_placed = { updated: 150, workspace: "text" }
  expect(await catalog.page()).toBe("unavailable")
  expect(await catalog.select(page.rows[0]!.handle)).toEqual({ title: "title of ses_ok" }) // Select asks only about its own Session.
  stored.ses_ok = { updated: 50 }
  expect(await catalog.select(page.rows[0]!.handle)).toBe("unavailable")
  stored.ses_ok = { updated: 100 }; stored.ses_placed = { updated: 200, workspace: "text" }
  mode.unavailable = true
  expect(await catalog.page()).toBe("unavailable")
  expect(reports.at(-1)).toBe("Dashboard placement admission unavailable (busy)")
  mode.unavailable = false
  expect((await catalog.page() as { rows: unknown[] }).rows).toHaveLength(2)
  for (const message of reports) expect(message).toMatch(/^Dashboard placement admission unavailable \([a-z-]+\)$/)
})
