import { test, expect } from "bun:test"
import { readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { NATIVE_PAGE_LIMIT, ROW_TARGET, TITLE_MAX_UNITS } from "../src/session-catalog.js"
import type { NativeRow } from "./helpers/fake-native-inventory.js"
import { actor, at, iso, ledgerFile, openOwner, UNAVAILABLE_BODY, type RetainedOwner } from "./helpers/retained-owner.js"

// ARS-022 "Conformance verification", item 1: the owner side of the Session title, through the REAL Store, ledger file, witness, journal owner,
// Plan route, catalog and handle table. Only the native Session reads are faked: the list row, the admission read (`get`) and the child list
// can each be given a different title, so the test shows WHICH record the owner named a Session from. Every title and native identifier here
// carries its own canary; no fixture title contains an identifier or path canary except the one case that says so.

const identity = (handle: string, title: string | null) => ({ handle, title })
async function withOwner<T>(rows: NativeRow[], body: (o: RetainedOwner) => Promise<T>, options: { familyQualified?: boolean; rows?: number } = {}) {
  const f = ledgerFile(), o = openOwner(f.file, rows, options)
  try { await o.listed(); return await body(o) } finally { o.close(); f.done() }
}
const claim = (o: RetainedOwner, session: string, time = 0, statement = "A claim") =>
  at(iso(time), () => o.store.record(actor(session, "reviewer"), undefined, { kind: "claim", statement }))
/** A fact written through the witness's bound route, as the plugin's hooks do, so this instance can answer for the Session after it moves away. */
const witnessedClaim = (o: RetainedOwner, session: string, time = 0) =>
  at(iso(time), () => o.witness.bound(session, () => o.store.record(actor(session, "reviewer"), undefined, { kind: "claim", statement: "A claim" })))
const withoutTitles = (text: string) => JSON.stringify(JSON.parse(text), (key, value) => key === "title" ? undefined : value)
/** Every `title` value of a response and where it sits: the only places a title may appear. */
const titlesIn = (value: unknown, path = "$"): Array<[string, unknown]> => {
  if (Array.isArray(value)) return value.flatMap((item, index) => titlesIn(item, `${path}[${index}]`))
  if (value && typeof value === "object") return Object.entries(value).flatMap(([key, item]) => key === "title" ? [[`${path}.title`, item] as [string, unknown]] : titlesIn(item, `${path}.${key}`))
  return []
}

test("each route names a Session from the record that admitted it in THAT request, never from another read", async () => {
  // The list row, the admission read and the child-list row of one Session each carry a different title.
  const rows: NativeRow[] = [{ id: "ses_p", title: "LIST-P" }, { id: "ses_c", title: "LIST-C", parentID: "ses_p" }]
  await withOwner(rows, async o => {
    o.inventory.state.getTitles.set("ses_p", "GET-P")
    o.inventory.state.getTitles.set("ses_c", "GET-C")
    const p = o.handle("ses_p").handle, c = o.handle("ses_c").handle
    claim(o, "ses_p"); claim(o, "ses_c", 1)

    // Catalog page: the native list row `sessionIsLocal` admitted. Select: the `get` this select made.
    const page = await o.inventory.catalog.page()
    if (page === "unavailable") throw new Error("catalog unavailable")
    expect(page.rows).toEqual([identity(p, "LIST-P"), identity(c, "LIST-C")])
    expect(await o.inventory.catalog.select(p)).toEqual({ title: "GET-P" })

    // Retained journal: the Session and its Parent come from admission reads (`get`); a Child comes from the child-list row that passed its checks.
    const parent = await o.parse("ses_p")
    expect(parent).toMatchObject({ scope: "retained", session: identity(p, "GET-P"), parent: null, children: [identity(c, "LIST-C")] })
    const child = await o.parse("ses_c")
    expect(child).toMatchObject({ scope: "retained", session: identity(c, "GET-C"), parent: identity(p, "GET-P"), children: [] })

    // Entry route: this request's own admission. Statistics: the selected Session's admission and each child's child-list row.
    const entry = (await o.walk("ses_p")).facts[0]!.entry as string
    expect((await o.open("ses_p", entry)).session).toEqual(identity(p, "GET-P"))
    const stats = await o.stats("ses_p")
    expect(stats.session).toEqual(identity(p, "GET-P"))
    expect(stats.members.map((member: { session: unknown }) => member.session)).toEqual([identity(p, "GET-P"), identity(c, "LIST-C")])

    // A rename shows on the next read of every route and the old title is in none of them.
    o.inventory.state.getTitles.set("ses_p", "GET-P, renamed")
    o.inventory.state.rows[1]!.title = "LIST-C, renamed"
    const answers = [await o.answer("ses_p"), await o.statistics("ses_p"), await o.entry("ses_p", entry)]
    expect(JSON.parse(answers[0]!)).toMatchObject({ session: identity(p, "GET-P, renamed"), children: [identity(c, "LIST-C, renamed")] })
    expect(JSON.parse(answers[1]!).members.map((member: { session: { title: string } }) => member.session.title)).toEqual(["GET-P, renamed", "LIST-C, renamed"])
    expect(JSON.parse(answers[2]!).session).toEqual(identity(p, "GET-P, renamed"))
    for (const bytes of answers) expect(bytes).not.toMatch(/GET-P(?!,)|LIST-C(?!,)/)
  })
})

test("a record that did not admit the Session never supplies a title", async () => {
  const rows: NativeRow[] = [{ id: "ses_p", title: "LIST-P" }, { id: "ses_c", title: "LIST-C", parentID: "ses_p" }, { id: "ses_k", title: "LIST-K", parentID: "ses_p" }]
  await withOwner(rows, async o => {
    witnessedClaim(o, "ses_p"); claim(o, "ses_c", 1); claim(o, "ses_k", 2)
    // The native read for the parent still returns a record WITH a title, but the Session is no longer local: that read admitted nobody.
    o.inventory.state.getTitles.set("ses_p", "GET-P")
    o.inventory.state.rows[0]!.local = false
    // Its own journal falls back to what this instance witnessed: no title for it, whatever the record held (ARS-022 section 4).
    const fallback = await o.parse("ses_p")
    expect(fallback.scope).toBe("this-instance")
    expect(fallback.session).toEqual(identity(o.handle("ses_p").handle, null))
    expect(await o.answer("ses_p")).not.toMatch(/GET-P|LIST-P|LIST-C|LIST-K/)
    // The child's Parent link needs the parent admitted in THIS request: not admitted, so no link and none of its title.
    const child = await o.parse("ses_c")
    expect(child).toMatchObject({ scope: "retained", session: { title: "LIST-C" }, parent: null })
    expect(JSON.stringify(child)).not.toMatch(/GET-P|LIST-P/)
    // A Session that is not admitted has no statistics, even though this instance witnessed it: counts and titles never fall back.
    expect(await o.statistics("ses_p")).toBe(UNAVAILABLE_BODY)
  })
})

test("a read that fails admits nobody and names nobody, and the same Session is named again once a read admits it", async () => {
  await withOwner([{ id: "ses_a", title: "LIST-A" }], async o => {
    witnessedClaim(o, "ses_a")
    o.inventory.state.getTitles.set("ses_a", "GET-A")
    expect(JSON.parse(await o.answer("ses_a")).session.title).toBe("GET-A")
    o.inventory.state.readFails.add("ses_a")
    const failed = await o.answer("ses_a")
    expect(JSON.parse(failed)).toMatchObject({ scope: "this-instance", session: { title: null } })
    expect(failed).not.toMatch(/GET-A|LIST-A/)
    o.inventory.state.readFails.delete("ses_a")
    expect(JSON.parse(await o.answer("ses_a")).session.title).toBe("GET-A")
  })
})

test("a title the owner withholds leaves the Session usable by its handle, and the same handle shows the title again once it is valid", async () => {
  await withOwner([{ id: "ses_a", title: "Fine" }], async o => {
    claim(o, "ses_a")
    const a = o.handle("ses_a").handle
    const hostile: Array<[string, string]> = [["a newline", "a\nb"], ["a lone surrogate", "x\ud83d"], ["too long", "x".repeat(TITLE_MAX_UNITS + 1)], ["blank", "​　 "]]
    for (const [, title] of hostile) {
      o.inventory.state.getTitles.set("ses_a", title)
      expect(JSON.parse(await o.answer("ses_a")).session).toEqual(identity(a, null))
      expect(JSON.parse(await o.statistics("ses_a")).session).toEqual(identity(a, null))
    }
    o.inventory.state.getTitles.set("ses_a", "Fine again")
    expect(JSON.parse(await o.answer("ses_a")).session).toEqual(identity(a, "Fine again"))
  })
})

test("two Sessions with one title are two identities on every route", async () => {
  const rows: NativeRow[] = [{ id: "ses_p", title: "Fix cache" }, { id: "ses_1", title: "Run tests", parentID: "ses_p" }, { id: "ses_2", title: "Run tests", parentID: "ses_p" }]
  await withOwner(rows, async o => {
    for (const [index, id] of ["ses_p", "ses_1", "ses_2"].entries()) claim(o, id, index)
    const [h1, h2] = [o.handle("ses_1").handle, o.handle("ses_2").handle]
    expect(h1).not.toBe(h2)
    const page = await o.inventory.catalog.page()
    if (page === "unavailable") throw new Error("catalog unavailable")
    expect(page.rows.filter(row => row.title === "Run tests").map(row => row.handle).sort()).toEqual([h1, h2].sort())
    expect((await o.parse("ses_p")).children).toEqual([identity(h1, "Run tests"), identity(h2, "Run tests")])
    const members = (await o.stats("ses_p")).members.map((member: { session: unknown }) => member.session)
    expect(members).toEqual([identity(o.handle("ses_p").handle, "Fix cache"), identity(h1, "Run tests"), identity(h2, "Run tests")])
    // Both open, each its own journal.
    expect((await o.parse("ses_1")).session.handle).toBe(h1)
    expect((await o.parse("ses_2")).session.handle).toBe(h2)
  })
})

test("canary guard: a title is only the title of an identity for an admitted Session; it is in no log, handle, continuation, entry handle, Store file or ledger", async () => {
  const f = ledgerFile()
  const canary = (id: string) => `TITLE-CANARY-${id}-7f3a`
  const rows: NativeRow[] = [{ id: "ses_p", title: canary("p") }, { id: "ses_c", title: canary("c"), parentID: "ses_p" }, { id: "ses_moved", title: canary("moved") }]
  const o = openOwner(f.file, rows)
  try {
    await o.listed()
    o.inventory.state.getTitles.set("ses_p", canary("getp"))
    claim(o, "ses_p"); claim(o, "ses_c", 1); witnessedClaim(o, "ses_moved", 2)
    o.inventory.state.rows[2]!.local = false // Listed while local, moved away since.
    for (let i = 0; i < 60; i++) claim(o, "ses_p", 3 + i) // A second page, so there is a continuation.
    const created = o.store.create("Fix cache", "goal", actor("ses_p"))
    o.store.savePlan(created.id, 0, [{ id: "t1", kind: "task" as const, title: "Task" }], actor("ses_p"))
    const first = JSON.parse(await o.answer("ses_p"))
    expect(first.continuation).toMatch(/^[a-f0-9]{64}$/)
    const entry = first.facts[0].entry as string
    const actionsList = JSON.parse(o.actions.list(o.handle("ses_p").handle))
    const planned = JSON.parse(await o.plan("ses_p", actionsList.actions[0].handle))
    const bytes = [
      JSON.stringify(await o.inventory.catalog.page()), await o.answer("ses_p"), await o.answer("ses_p", first.continuation), await o.answer("ses_c"),
      await o.entry("ses_p", entry), await o.statistics("ses_p"), JSON.stringify(actionsList), JSON.stringify(planned), await o.answer("ses_moved"),
    ]
    const flatBytes = bytes.join("\n")
    // Allowed positions: the `title` of a `{ handle, title }` identity, only.
    expect(titlesIn(JSON.parse(bytes[1]!)).map(([path]) => path)).toEqual(["$.session.title", "$.children[0].title"])
    for (const text of bytes) expect(withoutTitles(text)).not.toContain("CANARY")
    // The moved Session is named by no title, anywhere.
    expect(await o.answer("ses_moved")).not.toContain(canary("moved"))
    // The Plans routes carry the Session by handle alone.
    expect(Object.keys(actionsList.session)).toEqual(["handle"])
    expect(Object.keys(planned.session)).toEqual(["handle"])
    expect(first.continuation + entry + o.handle("ses_p").handle).not.toContain("CANARY")
    // Nothing the owner writes or logs holds a title: not the report() messages, not the ledger file or its siblings.
    expect(o.inventory.reports.join("\n")).not.toContain("CANARY")
    for (const name of readdirSync(dirname(f.file))) expect(readFileSync(join(dirname(f.file), name)).includes("CANARY")).toBe(false)
    expect(JSON.stringify(o.db.query("SELECT * FROM ledger").all())).not.toContain("CANARY")
    expect(flatBytes).toContain(canary("getp"))
  } finally { o.close(); f.done() }
})

test("provenance guard: native IDs and paths are released in no field; a title that contains them is released only as its own text", async () => {
  const directory = "/home/DIRECTORY-CANARY-91c2/project"
  const ids = { a: "ses_ID-CANARY-A-44d1", b: "ses_ID-CANARY-B-0be7", self: "ses_ID-CANARY-SELF-6a50" }
  const rows: NativeRow[] = [{ id: ids.a, title: "Fix cache expiry", directory }, { id: ids.b, title: "Run tests", parentID: ids.a, directory },
    { id: ids.self, title: `Look at ${ids.self} in ${directory}`, directory }]
  await withOwner(rows, async o => {
    for (const [index, id] of Object.values(ids).entries()) claim(o, id, index)
    const created = o.store.create("Plan", "goal", actor(ids.a))
    o.store.savePlan(created.id, 0, [{ id: "t1", kind: "task" as const, title: "Task" }], actor(ids.a))
    const entry = (await o.walk(ids.a)).facts[0]!.entry as string
    const actionsList = JSON.stringify(JSON.parse(o.actions.list(o.handle(ids.a).handle)))
    const all = {
      page: JSON.stringify(await o.inventory.catalog.page()), journalA: await o.answer(ids.a), journalSelf: await o.answer(ids.self), entryA: await o.entry(ids.a, entry),
      statsA: await o.statistics(ids.a), actions: actionsList, plan: await o.plan(ids.a, JSON.parse(actionsList).actions[0].handle),
    }
    const canaries = ["ID-CANARY", "DIRECTORY-CANARY"]
    for (const [name, text] of Object.entries(all)) {
      const rest = withoutTitles(text)
      for (const canary of canaries) expect(rest, `${name} without its titles`).not.toContain(canary)
    }
    // The Session titled with its own ID and the directory shows both only inside its title value, and nothing else changes.
    const selfJournal = JSON.parse(all.journalSelf)
    expect(selfJournal.session.title).toBe(`Look at ${ids.self} in ${directory}`)
    expect(titlesIn(selfJournal).map(([path]) => path)).toEqual(["$.session.title"])
    expect(all.journalA).not.toContain("ID-CANARY")
    expect(all.statsA).not.toContain("ID-CANARY")
    expect(Object.keys(selfJournal.session)).toEqual(["handle", "title"])
  })
})

test("size bound: a catalog page of the most rows the owner can send, each a 512-unit title of 3-byte characters, stays within the computed bound", async () => {
  // One native page of 50 of which 19 are local, then a page of 50 local ones: 69 rows, the most a response can hold (below the target, then a whole page).
  const wide = "€".repeat(TITLE_MAX_UNITS)
  const first: NativeRow[] = Array.from({ length: NATIVE_PAGE_LIMIT }, (_, i) => ({ id: `ses_a${i}`, title: wide, local: i < ROW_TARGET - 1 }))
  const second: NativeRow[] = Array.from({ length: NATIVE_PAGE_LIMIT }, (_, i) => ({ id: `ses_b${i}`, title: wide }))
  const f = ledgerFile(), o = openOwner(f.file, [...first, ...second])
  try {
    const page = await o.inventory.catalog.page()
    if (page === "unavailable") throw new Error("catalog unavailable")
    expect(page.rows).toHaveLength(ROW_TARGET - 1 + NATIVE_PAGE_LIMIT)
    const titleBytes = Buffer.byteLength(JSON.stringify(wide))
    expect(titleBytes).toBe(1538)
    const body = JSON.stringify({ status: "ok", ...page })
    // 69 titles of 1,538 bytes, about 106 KB (ARS-022 "Security", Size), plus each row's handle and keys and the page's own fields.
    expect(Buffer.byteLength(body)).toBeLessThanOrEqual(69 * (titleBytes + 90) + 200)
    expect(Buffer.byteLength(body)).toBeLessThan(115_000)
  } finally { o.close(); f.done() }
})
