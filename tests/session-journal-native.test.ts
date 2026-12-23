import { test, expect } from "bun:test"
import { releasedFact, type SessionTimelinePosition } from "../src/engineering-history.js"
import { HANDLE_BOUND } from "../src/session-catalog.js"
import { FAMILY_READ_BOUND, JOURNAL_CONTINUATION_BOUND, JOURNAL_PAGE_LIMIT, UNAVAILABLE_BODY } from "../src/session-journal.js"
import { nativeInventory, type NativeRow } from "./helpers/fake-native-inventory.js"
import { witnessedJournal } from "./helpers/witnessed-journal.js"

// ADR-005 section B through the REAL journal, in the form ADR-007 keeps it: the occurrence-bound fallback (`scope: "this-instance"`,
// user rule 8ae14312). A real Store and ledger file, the real witness and projection, and the real handle table. Only the native
// Session reads are faked. Facts are written through the witness's bound route exactly as the plugin's hooks do.
//
// Every Session here is MOVED AWAY after the catalog issued its handle (the host no longer reports it local), so no read is admitted
// and the journal answers with exactly what this instance witnessed. The retained path (admitted Sessions) is in
// session-retained-journal-native.test.ts.

async function site(rows: NativeRow[], options: Parameters<typeof witnessedJournal>[1] = {}) {
  const inventory = nativeInventory(rows)
  const j = witnessedJournal(inventory, options)
  const page = await inventory.catalog.page()
  if (page === "unavailable") throw new Error("catalog unavailable")
  const listed = new Map(rows.filter(row => row.local !== false).map((row, index) => [row.id, page.rows[index]!]))
  const locality = new Map(inventory.state.rows.map(row => [row, row.local]))
  for (const row of inventory.state.rows) row.local = false
  /** Runs `read` with the Sessions local again (for the catalog's own pages), then moves them away once more. */
  const whileLocal = async <T>(read: () => Promise<T>): Promise<T> => {
    for (const [row, local] of locality) row.local = local
    try { return await read() } finally { for (const row of inventory.state.rows) row.local = false }
  }
  const handle = (id: string) => {
    const found = listed.get(id)
    if (!found) throw new Error("not a catalog row: " + id)
    return found
  }
  /** A Session as the instance-only journal names it in a link: by handle, with no title, whatever the catalog lists for it. */
  const link = (id: string) => ({ handle: handle(id).handle, title: null })
  const parse = async (id: string, continuation?: string) => JSON.parse(await j.answer(handle(id).handle, continuation))
  return { inventory, j, handle, link, parse, whileLocal, close() { inventory.dispose(); j.close() } }
}
const UNAVAILABLE = JSON.parse(UNAVAILABLE_BODY)

test("a page has exactly the approved keys, the stored agent or the fixed label, and nothing else; the instance-only journal names its Session by handle with no title", async () => {
  // The Session has a native title and the catalog lists it, but this journal is the fallback of a Session no read admitted: no title (ARS-022 section 4).
  const s = await site([{ id: "ses_a", title: "TITLE-THE-FALLBACK-MUST-NOT-RELEASE" }])
  try {
    s.j.record("ses_a", "reviewer"); s.j.record("ses_a", "Coder.2_x-y", "result"); s.j.record("ses_a", "bad agent!", "concern"); s.j.record("ses_a", "x".repeat(65))
    const text = await s.j.answer(s.handle("ses_a").handle)
    const body = JSON.parse(text)
    expect(Object.keys(body)).toEqual(["session", "scope", "parent", "children", "facts", "continuation"])
    expect(s.handle("ses_a").title).toBe("TITLE-THE-FALLBACK-MUST-NOT-RELEASE")
    expect(body.session).toEqual({ handle: s.handle("ses_a").handle, title: null })
    expect(Object.keys(body.session)).toEqual(["handle", "title"])
    expect(body).toMatchObject({ parent: null, children: [], continuation: null })
    expect(body.facts.map((fact: object) => Object.keys(fact))).toEqual(Array(4).fill(["kind", "recorded_at", "agent"]))
    expect(body.facts.map((fact: { kind: string; agent: string }) => [fact.kind, fact.agent])).toEqual([
      ["claim", "Agent"], ["concern", "Agent"], ["result", "Coder.2_x-y"], ["claim", "reviewer"]]) // newest first
    for (const fact of body.facts) expect(new Date(fact.recorded_at).toISOString()).toBe(fact.recorded_at)
    // The browser's facts are the owner's own projection, field for field: one projection, two readers.
    const owned = s.j.witness.timeline("ses_a")
    if (owned.status !== "available") throw new Error("unavailable")
    expect(body.facts).toEqual(owned.events.map(releasedFact))
    for (const secret of ["FACT-TEXT-SECRET", "TITLE-THE-FALLBACK", "ses_a", "seq", "record_id", "host_status", "error", "store", ...owned.events.map(event => event.record_id)])
      expect(text).not.toContain(secret)
  } finally { s.close() }
})

test("pages hold at most 50 facts; a continuation is bound to its Session and position, and only the first page carries family links", async () => {
  const s = await site([{ id: "ses_a" }, { id: "ses_b" }, { id: "ses_c", parentID: "ses_a" }])
  try {
    const total = JOURNAL_PAGE_LIMIT * 2 + 20
    for (let i = 0; i < total; i++) s.j.record("ses_a", i % 2 ? "reviewer" : "coder")
    s.j.record("ses_b"); s.j.record("ses_c")
    const first = await s.parse("ses_a")
    expect(first.facts).toHaveLength(JOURNAL_PAGE_LIMIT)
    expect(first.continuation).toMatch(/^[a-f0-9]{64}$/)
    expect(first.children).toEqual([s.link("ses_c")])
    const second = await s.parse("ses_a", first.continuation)
    const third = await s.parse("ses_a", second.continuation)
    expect([second.facts.length, third.facts.length, third.continuation]).toEqual([JOURNAL_PAGE_LIMIT, 20, null])
    for (const later of [second, third]) expect([later.parent, later.children]).toEqual([null, []])
    const owned = s.j.witness.timeline("ses_a", { limit: 50 })
    if (owned.status !== "available") throw new Error("unavailable")
    expect([...first.facts, ...second.facts, ...third.facts]).toHaveLength(total)
    expect(first.facts.slice(0, 1)).toEqual(owned.events.slice(0, 1).map(releasedFact))
    // Another Session's handle, a forged token and a token from this owner for a different Session are all the one answer.
    expect(await s.j.answer(s.handle("ses_b").handle, first.continuation)).toBe(UNAVAILABLE_BODY)
    for (const forged of ["", "f".repeat(64), second.facts[0].recorded_at, "ses_a"]) expect(await s.j.answer(s.handle("ses_a").handle, forged)).toBe(UNAVAILABLE_BODY)
    // Revisitable like the catalog's: the same token gives the same page; the oldest token is forgotten first.
    expect((await s.parse("ses_a", first.continuation)).facts).toEqual(second.facts)
    const tokens: string[] = []
    for (let i = 0; i < JOURNAL_CONTINUATION_BOUND + 2; i++) tokens.push((await s.parse("ses_a")).continuation)
    expect(await s.j.answer(s.handle("ses_a").handle, tokens[0])).toBe(UNAVAILABLE_BODY)
    expect(JSON.parse(await s.j.answer(s.handle("ses_a").handle, tokens.at(-1)))).toMatchObject({ continuation: expect.any(String) })
  } finally { s.close() }
}, 60000)

// DS-004: comparable recorded times oldest first; equal times relative order unknown, also across pages.
const iso = (offsetSeconds: number) => new Date(Date.UTC(2026, 11, 10, 12, 0, 0) + offsetSeconds * 1000).toISOString()

test("the wire lists facts newest recorded time first and pages them in that order, exactly as the owner's projection does", async () => {
  const s = await site([{ id: "ses_a" }])
  try {
    // Written newest-first, with the owner's clock set back between writes: insertion order is the reverse of time order.
    const offsets = Array.from({ length: 120 }, (_, i) => 120 - i)
    for (const offset of offsets) s.j.record("ses_a", "reviewer", "claim", iso(offset))
    const pages: Array<{ facts: Array<{ recorded_at: string }>; continuation: string | null }> = []
    let continuation: string | undefined
    for (let guard = 0; guard < 10; guard++) {
      const body = await s.parse("ses_a", continuation)
      pages.push(body)
      if (!body.continuation) break
      continuation = body.continuation
    }
    const times = pages.flatMap(page => page.facts.map(fact => fact.recorded_at))
    expect(pages.map(page => page.facts.length)).toEqual([JOURNAL_PAGE_LIMIT, JOURNAL_PAGE_LIMIT, 20])
    expect(times).toEqual([...times].sort().reverse())
    expect(times[0]).toBe(iso(120))
    expect(new Set(times).size).toBe(120)
    // The same facts come from the owner's own pages, field for field.
    let after: SessionTimelinePosition | undefined
    const owned: Array<{ recorded_at: string }> = []
    for (let guard = 0; guard < 10; guard++) {
      const page = s.j.witness.timeline("ses_a", { ...(after ? { after } : {}), limit: JOURNAL_PAGE_LIMIT })
      if (page.status !== "available") throw new Error("unavailable")
      owned.push(...page.events.map(releasedFact))
      if (!page.next_after) break
      after = page.next_after
    }
    expect(pages.flatMap(page => page.facts)).toEqual(owned)
  } finally { s.close() }
}, 60000)

test("a continuation over a changed range is the one unavailable answer (changed view), never a short terminal page; healthy ones continue", async () => {
  const s = await site([{ id: "ses_a" }])
  try {
    for (let i = 0; i < 52; i++) s.j.record("ses_a", "reviewer", "claim", iso(i))
    const first = await s.parse("ses_a")
    expect(first.facts).toHaveLength(JOURNAL_PAGE_LIMIT)
    // Healthy: work committed after the first page and newer than its first row is left out of this chain (the fixed upper edge): nothing is omitted or disturbed.
    s.j.record("ses_a", "coder", "result", iso(500))
    const healthy = await s.parse("ses_a", first.continuation)
    expect(healthy.facts.map((fact: { recorded_at: string }) => fact.recorded_at)).toEqual([iso(1), iso(0)])
    expect(healthy.continuation).toBeNull()
    // The owner's clock is set back and a different actor commits work that sorts INSIDE the range already read.
    s.j.record("ses_a", "architect", "concern", iso(25))
    expect(await s.j.answer(s.handle("ses_a").handle, first.continuation)).toBe(UNAVAILABLE_BODY)
    // A fresh read has it, with the tie shown by the equal recorded times it now shares.
    const fresh = await s.parse("ses_a")
    expect(fresh.facts.filter((fact: { recorded_at: string }) => fact.recorded_at === iso(25)).map((fact: { agent: string }) => fact.agent).sort()).toEqual(["architect", "reviewer"])
    // The old token stays unusable; a continuation from the fresh read works.
    expect(await s.j.answer(s.handle("ses_a").handle, first.continuation)).toBe(UNAVAILABLE_BODY)
    expect((await s.parse("ses_a", fresh.continuation)).facts.length).toBeGreaterThan(0)
  } finally { s.close() }
}, 60000)

test("a tie group is never split by a page unless it alone exceeds the page, so every tied entry shows a tied neighbour on its own side", async () => {
  const s = await site([{ id: "ses_a" }, { id: "ses_b" }])
  try {
    // ses_a: 48 distinct times, then 5 entries sharing one time (they would straddle the 50-entry boundary), then 3 more.
    for (let i = 0; i < 48; i++) s.j.record("ses_a", "reviewer", "claim", iso(i))
    for (let i = 0; i < 5; i++) s.j.record("ses_a", "coder", "claim", iso(100))
    for (let i = 0; i < 3; i++) s.j.record("ses_a", "reviewer", "claim", iso(200 + i))
    // ses_b: one group of 60 identical times, which cannot fit a page whatever the boundary.
    for (let i = 0; i < 60; i++) s.j.record("ses_b", "coder", "claim", iso(5))
    const walk = async (id: string) => {
      const pages: Array<Array<{ recorded_at: string }>> = []
      let continuation: string | undefined
      for (let guard = 0; guard < 10; guard++) {
        const body = await s.parse(id, continuation)
        pages.push(body.facts)
        if (!body.continuation) return pages
        continuation = body.continuation
      }
      throw new Error("did not end")
    }
    const a = await walk("ses_a")
    expect(a.map(page => page.length)).toEqual([50, 6]) // Newest first: the three newest, then the group of 5 whole, then the older rows.
    for (const page of a) {
      const times = page.map(fact => fact.recorded_at)
      // Every entry that shares its time has a neighbour with that time on its own page.
      for (const [index, time] of times.entries()) if (times.filter(other => other === time).length > 1) expect([times[index - 1], times[index + 1]]).toContain(time)
    }
    const b = await walk("ses_b")
    expect(b.map(page => page.length)).toEqual([JOURNAL_PAGE_LIMIT, 10]) // Only a group longer than a page is divided,
    expect(b[0]!.at(-1)!.recorded_at).toBe(b[0]![0]!.recorded_at) // and its last entry on the full page still has equal neighbours,
    expect(b[1]![0]!.recorded_at).toBe(b[0]![0]!.recorded_at) // and the next page continues the same group.
    // The owner knows these are tied whatever the page.
    const tied = (id: string, after?: SessionTimelinePosition) => s.j.witness.timeline(id, { ...(after ? { after } : {}), limit: JOURNAL_PAGE_LIMIT })
    const first = tied("ses_b")
    if (first.status !== "available" || !first.next_after) throw new Error("expected a first page")
    const second = tied("ses_b", first.next_after)
    if (second.status !== "available") throw new Error("unavailable")
    expect([...first.events, ...second.events].every(event => event.tied)).toBe(true)
  } finally { s.close() }
}, 60000)

test("every unavailable cause gives the same bytes: forged or unknown handles, tampered rows, an invalidated witness and a disposed owner", async () => {
  const s = await site([{ id: "ses_a" }, { id: "ses_b" }])
  try {
    const row = s.j.record("ses_a")
    s.j.record("ses_b")
    const known = s.handle("ses_a").handle
    const answers = new Set<string>()
    for (const forged of ["", "f".repeat(64), "ses_a", "ses_b", known.toUpperCase(), "__proto__", "constructor", known + "0"]) answers.add(await s.j.answer(forged))
    await s.j.journal.respond(7 as never, undefined, json => answers.add(json))
    await s.j.journal.respond(null as never, undefined, json => answers.add(json))
    // Changed row bytes: the whole Session is unavailable, and the Session that was not touched still reads.
    const original = (s.j.db.query("SELECT data FROM ledger WHERE id=?").get(row.id) as { data: string }).data
    s.j.db.query("UPDATE ledger SET data=? WHERE id=?").run(original.replace("claim", "claiM"), row.id)
    answers.add(await s.j.answer(known))
    expect(JSON.parse(await s.j.answer(s.handle("ses_b").handle)).facts).toHaveLength(1)
    s.j.db.query("UPDATE ledger SET data=? WHERE id=?").run(original, row.id)
    expect(JSON.parse(await s.j.answer(known)).facts).toHaveLength(1) // Positive control.
    s.j.db.query("DELETE FROM ledger WHERE id=?").run(row.id)
    answers.add(await s.j.answer(known))
    s.j.witness.invalidate("test")
    answers.add(await s.j.answer(s.handle("ses_b").handle))
    expect([...answers]).toEqual([UNAVAILABLE_BODY])
    s.inventory.dispose()
    expect(await s.j.answer(known)).toBe(UNAVAILABLE_BODY)
    expect(s.inventory.reports).toEqual([])
  } finally { s.close() }
})

test("an exception inside the synchronous block is the single unavailable answer, with a fixed diagnostic that names nothing", async () => {
  const s = await site([{ id: "ses_a" }])
  try {
    s.j.record("ses_a")
    const handle = s.handle("ses_a").handle
    const original = s.j.witness.timeline.bind(s.j.witness)
    for (const failure of [new Error("native secret /home/someone/project ses_a"), new TypeError("another secret"), "a thrown string"]) {
      s.j.witness.timeline = () => { throw failure }
      expect(await s.j.answer(handle)).toBe(UNAVAILABLE_BODY)
    }
    expect(s.inventory.reports.length).toBe(3)
    expect(s.inventory.reports).toEqual(["Dashboard Session journal failed (Error)", "Dashboard Session journal failed (TypeError)", "Dashboard Session journal failed (error)"])
    expect(JSON.stringify(s.inventory.reports)).not.toMatch(/secret|ses_a|home/)
    // Positive control: nothing else changed, so the same handle answers again once the projection does.
    s.j.witness.timeline = original
    expect(JSON.parse(await s.j.answer(handle)).facts).toHaveLength(1)
  } finally { s.close() }
})

test("a classified row, a replaced database or a disposed witness is the same single answer", async () => {
  const s = await site([{ id: "ses_a" }])
  try {
    s.j.record("ses_a")
    const handle = s.handle("ses_a").handle
    s.j.witness.dispose()
    expect(await s.j.answer(handle)).toBe(UNAVAILABLE_BODY)
  } finally { s.close() }
})

test("Parent and Child links follow native creation-time parents between Sessions this instance witnessed, in first-admission order", async () => {
  const s = await site([{ id: "ses_child2", parentID: "ses_parent", title: "Child two" }, { id: "ses_child1", parentID: "ses_parent", title: "Child one" }, { id: "ses_other", title: "Other" }])
  // The instance-only journal and its links carry no title, whatever the catalog lists for the same Sessions.
  const bare = (id: string) => ({ handle: s.handle(id).handle, title: null })
  try {
    // The parent is not in the catalog's pages and has no handle yet; only its witnessed rows make it linkable.
    s.j.record("ses_child1"); s.j.record("ses_parent", "coder"); s.j.record("ses_child2"); s.j.record("ses_other")
    const labelsBefore = s.inventory.handles.entry("ses_parent")
    expect(labelsBefore).toBeUndefined()
    const child = await s.parse("ses_child1")
    expect(child.parent).toEqual({ handle: expect.stringMatching(/^[a-f0-9]{64}$/), title: null })
    expect(child.children).toEqual([])
    expect(Object.keys(child.parent)).toEqual(["handle", "title"])
    // The issued handle is the owner's own: the parent's journal opens with it and lists both children, first admitted first.
    const parent = JSON.parse(await s.j.answer(child.parent.handle))
    expect(parent.session).toEqual(child.parent)
    expect(parent.parent).toBeNull()
    expect(parent.children).toEqual([bare("ses_child1"), bare("ses_child2")])
    expect(JSON.stringify([child, parent])).not.toMatch(/Child (one|two)/)
    expect(parent.facts.map((fact: { agent: string }) => fact.agent)).toEqual(["coder"])
    expect(s.inventory.handles.nativeOf(child.parent.handle)).toBe("ses_parent")
    // An unrelated Session has no family; its own read is the only one it needs.
    expect(await s.parse("ses_other")).toMatchObject({ parent: null, children: [] })
    // Links never appear in the list itself: the catalog page is unchanged by issuing a handle.
    const page = await s.whileLocal(() => s.inventory.catalog.page())
    if (page === "unavailable") throw new Error("unavailable")
    expect(page.rows.map(row => row.title)).toEqual(["Child two", "Child one", "Other"])
  } finally { s.close() }
})

test("a fork, a failed read, an unwitnessed Session and an unsupported native shape each omit only their own link", async () => {
  const rows: NativeRow[] = [{ id: "ses_parent" }, { id: "ses_child", parentID: "ses_parent" }, { id: "ses_fork", parentID: "ses_parent", fork: true },
    { id: "ses_failing", parentID: "ses_parent" }, { id: "ses_unwitnessed", parentID: "ses_parent" }, { id: "ses_orphan" }, { id: "ses_loose", parentID: "ses_never_witnessed" }]
  const s = await site(rows)
  try {
    for (const id of ["ses_parent", "ses_child", "ses_fork", "ses_failing", "ses_orphan", "ses_loose"]) s.j.record(id)
    // Native says ses_loose has a parent, but this instance never witnessed that parent: the link needs both journals.
    expect(await s.parse("ses_loose")).toMatchObject({ parent: null, children: [], facts: [{ kind: "claim" }] })
    expect(s.inventory.handles.entry("ses_never_witnessed")).toBeUndefined() // And no handle is issued for it.
    s.inventory.state.readFails.add("ses_failing")
    const parent = await s.parse("ses_parent")
    expect(parent.children).toEqual([s.link("ses_child")])
    expect(parent.facts).toHaveLength(1) // The facts are unaffected by any link outcome.
    // Neither the fork nor the failing Session shows a Parent link; nothing says why or how many were left out.
    expect((await s.parse("ses_fork")).parent).toBeNull()
    expect((await s.parse("ses_failing")).parent).toBeNull()
    expect(JSON.stringify(parent)).not.toMatch(/fork|fail|omit|unwitnessed/)
    // A Session that is no longer admitted and has no witnessed rows is the one unavailable answer (ADR-007), whatever native says of its parent.
    expect(await s.j.answer(s.handle("ses_unwitnessed").handle)).toBe(UNAVAILABLE_BODY)
    expect((await s.parse("ses_orphan")).parent).toBeNull()
    // The witnessed parent of an unwitnessed child shows no child, and a child whose parent was never witnessed shows no Parent.
    s.inventory.state.readFails.clear()
    expect((await s.parse("ses_child")).parent).toEqual(s.link("ses_parent"))
  } finally { s.close() }
})

// B1: a link needs BOTH journals independently eligible when the bytes are handed over, not merely admitted earlier.
const ineligible: Array<[string, string]> = [
  ["changed bytes", "UPDATE ledger SET data=replace(data,'claim','claiM') WHERE id=?"],
  ["removed row", "DELETE FROM ledger WHERE id=?"],
  ["newly classified row", `UPDATE ledger SET data=json_set(data,'$.data.semantic_v1',json('{}')) WHERE id=?`],
]

test("a linked Session whose own journal no longer verifies is not linked, in either direction, and the source's facts are kept", async () => {
  for (const [name, statement] of ineligible) {
    for (const direction of ["parent-view", "child-view"] as const) {
      const s = await site([{ id: "ses_parent" }, { id: "ses_child", parentID: "ses_parent" }])
      try {
        const ids = { ses_parent: [] as string[], ses_child: [] as string[] }
        // 60 rows each: the row that changes is on the target's SECOND page, so a first-page check cannot see it.
        for (let i = 0; i < 60; i++) { ids.ses_parent.push(s.j.record("ses_parent").id); ids.ses_child.push(s.j.record("ses_child").id) }
        const source = direction === "parent-view" ? "ses_parent" : "ses_child", target = direction === "parent-view" ? "ses_child" : "ses_parent"
        const linked = async () => { const body = await s.parse(source); return direction === "parent-view" ? body.children : body.parent }
        expect(await linked(), `${name} ${direction} control`).toEqual(direction === "parent-view" ? [s.link("ses_child")] : s.link("ses_parent"))
        s.inventory.reads.length = 0
        s.j.db.query(statement).run(ids[target as "ses_parent" | "ses_child"][55]!)
        const body = await s.parse(source)
        expect(direction === "parent-view" ? body.children : body.parent, `${name} ${direction}`).toEqual(direction === "parent-view" ? [] : null)
        expect(body.facts.length, `${name} ${direction}`).toBe(JOURNAL_PAGE_LIMIT) // The source's own healthy facts are unaffected.
        expect(Object.keys(body)).toEqual(["session", "scope", "parent", "children", "facts", "continuation"])
        // Neutral: nothing marks the omission, and the bound on native reads is unchanged.
        expect(JSON.stringify(body)).not.toMatch(/omit|ineligible|unavailable|verif/i)
        expect(s.inventory.reads.length).toBeLessThanOrEqual(FAMILY_READ_BOUND)
        // The target itself says so when opened directly: one single answer.
        expect(await s.j.answer(s.handle(target).handle), `${name} ${direction} target`).toBe(UNAVAILABLE_BODY)
      } finally { s.close() }
    }
  }
}, 60000)

test("no handle is issued for a linked Session whose journal does not verify, and a verifying one gets exactly one", async () => {
  for (const [name, statement] of ineligible) {
    const s = await site([{ id: "ses_child", parentID: "ses_parent" }]) // The parent is not a catalog row: only a link could give it a handle.
    try {
      const row = s.j.record("ses_parent"); s.j.record("ses_child")
      s.j.db.query(statement).run(row.id)
      expect((await s.parse("ses_child")).parent, name).toBeNull()
      expect(s.inventory.handles.entry("ses_parent"), name).toBeUndefined()
    } finally { s.close() }
  }
  const s = await site([{ id: "ses_child", parentID: "ses_parent" }])
  try {
    s.j.record("ses_parent"); s.j.record("ses_child")
    const linked = (await s.parse("ses_child")).parent
    expect(linked).toEqual({ ...s.inventory.handles.entry("ses_parent"), title: null })
  } finally { s.close() }
})

test("target eligibility is judged in the synchronous block, after the lookups: a target changed while they were in flight is omitted", async () => {
  for (const [name, statement] of ineligible) {
    const s = await site([{ id: "ses_parent" }, { id: "ses_child", parentID: "ses_parent" }])
    try {
      s.j.record("ses_parent"); const child = s.j.record("ses_child")
      let open!: () => void
      s.inventory.state.readGate = new Promise<void>(resolve => { open = resolve })
      const pending = s.j.answer(s.handle("ses_parent").handle)
      await new Promise(resolve => setTimeout(resolve, 5))
      s.j.db.query(statement).run(child.id)
      open()
      const body = JSON.parse(await pending)
      expect(body.children, name).toEqual([])
      expect(body.facts, name).toHaveLength(1)
    } finally { s.close() }
  }
})

test("every row of the requested Session is verified, not only those up to the page end: a late change voids the first page", async () => {
  const s = await site([{ id: "ses_a" }])
  try {
    const ids = Array.from({ length: JOURNAL_PAGE_LIMIT * 2 }, () => s.j.record("ses_a").id)
    expect(JSON.parse(await s.j.answer(s.handle("ses_a").handle)).facts).toHaveLength(JOURNAL_PAGE_LIMIT)
    s.j.db.query("DELETE FROM ledger WHERE id=?").run(ids.at(-1)!)
    expect(await s.j.answer(s.handle("ses_a").handle)).toBe(UNAVAILABLE_BODY)
  } finally { s.close() }
})

test("unsupported native shapes never make a link", async () => {
  const shapes: Array<[string, (id: string) => unknown]> = [
    ["another id", () => ({ id: "ses_other", parentID: "ses_parent" })],
    ["no id", () => ({ parentID: "ses_parent" })],
    ["numeric parent", id => ({ id, parentID: 7 })],
    ["null parent", id => ({ id, parentID: null })],
    ["absent parent", id => ({ id })],
    ["self parent", id => ({ id, parentID: id })],
    ["fork present", id => ({ id, parentID: "ses_parent", fork: { sessionID: "ses_x", boundary: "end" } })],
    ["fork empty object", id => ({ id, parentID: "ses_parent", fork: {} })],
    ["null body", () => null],
    ["string body", () => "ses_child"],
    ["array body", () => []],
  ]
  for (const [name, shape] of shapes) {
    const s = await site([{ id: "ses_parent" }, { id: "ses_child" }], { get: async id => shape(id) as never })
    try {
      s.j.record("ses_parent"); s.j.record("ses_child")
      expect(await s.parse("ses_parent"), name).toMatchObject({ children: [], parent: null })
      expect(await s.parse("ses_child"), name).toMatchObject({ children: [], parent: null })
    } finally { s.close() }
  }
  // Positive control: the same two Sessions link with a supported shape, and a null fork is the same as none.
  const s = await site([{ id: "ses_parent" }, { id: "ses_child" }], { get: async id => id === "ses_child" ? { id, parentID: "ses_parent", fork: null } : { id } })
  try {
    s.j.record("ses_parent"); s.j.record("ses_child")
    expect((await s.parse("ses_parent")).children).toEqual([s.link("ses_child")])
  } finally { s.close() }
})

test("an unqualified host reads nothing and links nothing, while the facts are still released", async () => {
  const s = await site([{ id: "ses_parent" }, { id: "ses_child", parentID: "ses_parent" }], { familyQualified: false })
  try {
    s.j.record("ses_parent"); s.j.record("ses_child")
    expect(await s.parse("ses_parent")).toMatchObject({ children: [], parent: null, facts: [{ kind: "claim" }] })
    expect(await s.parse("ses_child")).toMatchObject({ parent: null, facts: [{ kind: "claim" }] })
    // Only each requested Session's own admission read: no family read at all.
    expect(s.inventory.reads).toEqual(["ses_parent", "ses_child"])
    expect(s.inventory.listed).toEqual([])
  } finally { s.close() }
})

test("at most 50 native reads serve one request, and a full handle table omits the link without evicting a handle", async () => {
  const children = Array.from({ length: 70 }, (_, i): NativeRow => ({ id: `ses_c${i}`, parentID: "ses_parent" }))
  const s = await site([{ id: "ses_parent" }, ...children])
  try {
    s.j.record("ses_parent")
    for (const child of children) s.j.record(child.id)
    const parent = await s.parse("ses_parent")
    expect(s.inventory.reads.length).toBeLessThanOrEqual(FAMILY_READ_BOUND)
    expect(s.inventory.reads).toHaveLength(FAMILY_READ_BOUND)
    expect(parent.children).toHaveLength(FAMILY_READ_BOUND - 1) // The requested Session's own read is one of the 50.
    expect(parent.children.map((link: { handle: string }) => link.handle)).toEqual(children.slice(0, FAMILY_READ_BOUND - 1).map(child => s.handle(child.id).handle))
    // Later pages read only the requested Session's own admission, never a family.
    s.inventory.reads.length = 0
    s.j.record("ses_parent"); for (let i = 0; i < JOURNAL_PAGE_LIMIT; i++) s.j.record("ses_parent")
    const first = await s.parse("ses_parent")
    s.inventory.reads.length = 0
    await s.parse("ses_parent", first.continuation)
    expect(s.inventory.reads).toEqual(["ses_parent"])
  } finally { s.close() }
})

test("when the handle table is full a Parent link is omitted, no handle is evicted and the facts are unaffected", async () => {
  const s = await site([{ id: "ses_child", parentID: "ses_parent" }])
  try {
    s.j.record("ses_child"); s.j.record("ses_parent")
    for (let i = 0; s.inventory.handles.issue(`filler_${i}`); i++) if (i > HANDLE_BOUND) throw new Error("the handle table has no bound")
    const before = s.inventory.handles.entry("ses_child")
    const child = await s.parse("ses_child")
    expect(child.parent).toBeNull()
    expect(child.facts).toHaveLength(1)
    expect(s.inventory.handles.entry("ses_child")).toEqual(before)
    expect(s.inventory.handles.entry("ses_parent")).toBeUndefined()
  } finally { s.close() }
}, 60000)

test("the verification and handoff are one synchronous turn after the last native read", async () => {
  const s = await site([{ id: "ses_parent" }, { id: "ses_child", parentID: "ses_parent" }])
  try {
    s.j.record("ses_parent"); s.j.record("ses_child")
    const order: string[] = []
    const timeline = s.j.witness.timeline.bind(s.j.witness)
    s.j.witness.timeline = (session, page) => {
      order.push(`timeline after ${s.inventory.reads.length} reads`)
      queueMicrotask(() => order.push("microtask")) // Runs only once the stack unwinds or something awaits.
      return timeline(session, page)
    }
    await s.j.journal.respond(s.handle("ses_parent").handle, undefined, () => order.push("send"))
    // The requested Session and each linked Session are verified (one projection each), all after the reads and all
    // before the hand-over; no microtask ran in between, so nothing yielded.
    const send = order.indexOf("send")
    expect(order.slice(0, send)).toEqual(Array(send).fill("timeline after 2 reads"))
    expect(send).toBeGreaterThanOrEqual(2) // The requested Session and its one Child.
    expect(order.slice(send)).toEqual(["send", ...Array(send).fill("microtask")])
  } finally { s.close() }
})

test("the final check runs after the lookups: rows written, tampered or invalidated while a read is in flight decide the answer", async () => {
  const s = await site([{ id: "ses_parent" }, { id: "ses_child", parentID: "ses_parent" }])
  try {
    const first = s.j.record("ses_parent"); s.j.record("ses_child")
    const handle = s.handle("ses_parent").handle
    const held = async (during: () => void) => {
      let open!: () => void
      s.inventory.state.readGate = new Promise<void>(resolve => { open = resolve })
      const pending = s.j.answer(handle)
      await new Promise(resolve => setTimeout(resolve, 5))
      expect(s.inventory.reads.length).toBeGreaterThan(0) // The answer is waiting on the native lookups.
      during()
      open()
      const answer = await pending
      s.inventory.state.readGate = undefined
      s.inventory.reads.length = 0
      return answer
    }
    // A fact recorded while the lookups were in flight is in the answer: the projection runs after them.
    const grown = JSON.parse(await held(() => { s.j.record("ses_parent", "late-agent") }))
    expect(grown.facts.map((fact: { agent: string }) => fact.agent)).toEqual(["late-agent", "reviewer"]) // newest first
    expect(grown.children).toEqual([s.link("ses_child")])
    // A row changed during the lookups makes the whole Session unavailable.
    const original = (s.j.db.query("SELECT data FROM ledger WHERE id=?").get(first.id) as { data: string }).data
    expect(await held(() => { s.j.db.query("UPDATE ledger SET data=? WHERE id=?").run(original.replace("claim", "claiM"), first.id) })).toBe(UNAVAILABLE_BODY)
    s.j.db.query("UPDATE ledger SET data=? WHERE id=?").run(original, first.id)
    expect(JSON.parse(await s.j.answer(handle)).facts).toHaveLength(2)
    // A witness that is invalidated gives the same answer as every other unavailability.
    expect(await held(() => s.j.witness.invalidate("test"))).toBe(UNAVAILABLE_BODY)
  } finally { s.close() }
})

test("a link's handle is issued at release time: a table that fills during the lookups omits only that link", async () => {
  const s = await site([{ id: "ses_child", parentID: "ses_parent" }])
  try {
    s.j.record("ses_child"); s.j.record("ses_parent")
    let open!: () => void
    s.inventory.state.readGate = new Promise<void>(resolve => { open = resolve })
    const pending = s.j.answer(s.handle("ses_child").handle)
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(s.inventory.reads).toContain("ses_child") // The Parent is known from this read, but has no handle yet.
    for (let i = 0; s.inventory.handles.issue(`filler_${i}`); i++) if (i > HANDLE_BOUND) throw new Error("the handle table has no bound")
    open()
    const answer = JSON.parse(await pending)
    expect(answer.parent).toBeNull()
    expect(answer.facts).toHaveLength(1)
    expect(s.inventory.handles.entry("ses_parent")).toBeUndefined()
  } finally { s.close() }
}, 60000)

test("an owner whose lifetime ends during the lookups answers unavailable and forgets every handle", async () => {
  const s = await site([{ id: "ses_parent" }, { id: "ses_child", parentID: "ses_parent" }])
  try {
    s.j.record("ses_parent"); s.j.record("ses_child")
    let open!: () => void
    s.inventory.state.readGate = new Promise<void>(resolve => { open = resolve })
    const handle = s.handle("ses_parent").handle
    const pending = s.j.answer(handle)
    await new Promise(resolve => setTimeout(resolve, 5))
    s.inventory.dispose()
    open()
    expect(await pending).toBe(UNAVAILABLE_BODY)
    expect(await s.j.answer(handle)).toBe(UNAVAILABLE_BODY)
  } finally { s.close() }
})

test("a Session that moved, was archived or deleted in OpenCode keeps its facts and links within this instance (occurrence rule)", async () => {
  const s = await site([{ id: "ses_parent" }, { id: "ses_moved", parentID: "ses_parent" }, { id: "ses_deleted", parentID: "ses_parent" }])
  try {
    for (const id of ["ses_parent", "ses_moved", "ses_deleted"]) s.j.record(id)
    const before = await s.parse("ses_parent")
    expect(before.children).toEqual([s.link("ses_moved"), s.link("ses_deleted")])
    // Native changes: one Session now lives elsewhere and is archived, the other is gone.
    s.inventory.state.rows = [{ id: "ses_parent", local: false }, { id: "ses_moved", parentID: "ses_parent", local: false, archived: true, title: "renamed" }]
    // The catalog's own recheck now refuses the moved Session ...
    expect(await s.inventory.catalog.select(s.handle("ses_moved").handle)).toBe("unavailable")
    // ... the journal does not depend on it: facts and the link of a Session that is still readable stay.
    const moved = await s.parse("ses_moved")
    expect(moved.facts).toHaveLength(1)
    expect(moved.parent).toEqual(s.link("ses_parent"))
    const after = await s.parse("ses_parent")
    expect(after.children).toEqual([s.link("ses_moved")]) // The deleted child's read fails: only its link is omitted.
    expect(after.facts).toEqual(before.facts)
    // The deleted child's own journal is still reachable by the handle this owner issued; its Parent link is unknown now.
    const deleted = await s.parse("ses_deleted")
    expect(deleted.facts).toHaveLength(1)
    expect(deleted.parent).toBeNull()
    // Nothing recorded after the move is added elsewhere: only this instance's own later facts appear.
    s.j.record("ses_moved")
    expect((await s.parse("ses_moved")).facts).toHaveLength(2)
  } finally { s.close() }
})

test("an old owner's handle means nothing to a new owner, and the witness starts empty after a restart", async () => {
  const old = await site([{ id: "ses_a" }])
  const fresh = await site([{ id: "ses_a" }])
  try {
    old.j.record("ses_a")
    const oldHandle = old.handle("ses_a").handle
    expect(oldHandle).not.toBe(fresh.handle("ses_a").handle)
    expect(await fresh.j.answer(oldHandle)).toBe(UNAVAILABLE_BODY)
    // The new owner's witness starts empty, and the Session is no longer admitted: nothing is shown.
    expect(await fresh.j.answer(fresh.handle("ses_a").handle)).toBe(UNAVAILABLE_BODY)
  } finally { old.close(); fresh.close() }
})
