import { Database } from "bun:sqlite"
import { afterEach, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createCrossProjectHistory } from "../src/cross-project-history.js"
import { authorizeStores } from "../src/older-stores.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { Store } from "../src/store.js"
import { actor } from "./helpers/retained-owner.js"

const cleanups: (() => void)[] = []
afterEach(() => { for (const dispose of cleanups.splice(0).reverse()) dispose() })
function setup(children = 0) {
  const directory = mkdtempSync(join(tmpdir(), "loom-history-"))
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
  const record = (id: string) => ({ id, projectID: "p", location: { directory: "/p" }, title: "Same",
    time: { created: 5, updated: 6 } })
  const one = record("ses_a"), two = record("ses_b"), hidden = record("ses_hidden")
  if (children) { two.projectID = "q"; two.location.directory = "/q" }
  const visible = [one, two, ...Array.from({ length: children }, (_, index) => {
    const parent = index % 2 === 0 ? one : two
    return { ...record("ses_child_" + index), parentID: parent.id, projectID: parent.projectID, location: parent.location,
      time: { created: index + 10, updated: index + 11, archived: index % 4 === 0 ? index + 12 : undefined } }
  })]
  const records = new Map([...visible, hidden].map(row => [row.id, row]))
  const state = { main: "01:02:3", repeat: false }
  function owner(scope: string) {
    const root = join(directory, "actions-v1", scope)
    mkdirSync(root, { recursive: true })
    const db = new Database(join(root, "ledger.sqlite"))
    const store = new Store(sqliteConnection(db))
    const lifetime = new AbortController()
    cleanups.push(() => { lifetime.abort(); db.close(true) })
    const api = createCrossProjectHistory({
      directory, scope, store, signal: lifetime.signal,
      reader: () => ({
        engine: {}, dispose() {}, state: () => "ready",
        read: ids => ({ available: true, rows: ids.map(id => {
          const row = records.get(id)!
          return { id, projectID: row.projectID, workspaceType: row === hidden ? "text" : "null",
            directory: row.location.directory, timeUpdated: row.time.updated }
        }), evidence: { files: { main: state.main, wal: "a", shm: "b" } } }),
      }),
      list: async query => {
        if (!query.cursor) return { data: [hidden], cursor: { next: "0" } }
        const start = Number(query.cursor), end = start + query.limit
        return { data: visible.slice(start, end), cursor: { next: state.repeat ? query.cursor : end < visible.length ? String(end) : null } }
      },
      get: async id => records.get(id)!,
    })
    const post = async (route: string, body: object) => api.request("/catalog/" + route, { ...body }) as Promise<any>
    const write = (session: typeof one, value: string) => store.record(actor(session.id), undefined, { kind: "claim", statement: value })
    const capture = (session: typeof one, value: string) => api.withOrigin(session, () => write(session, value))
    const all = async () => {
      const first = await post("all", {})
      expect(first.sessions).toEqual([])
      expect(first.next).toBeString()
      return post("all", { continuation: first.next })
    }
    return { post, capture, write, all, db, lifetime, api }
  }
  const a = owner("a".repeat(64)), b = owner("b".repeat(64))
  return { directory, a, b, one, two, state, visible }
}

test("scoped history pins the Store, lifetime and record bytes and never conflates duplicate titles", async () => {
  const { a, b, one, two, state } = setup()
  a.capture(one, "first")
  b.capture(two, "second")
  const { sessions: [x, y] } = await b.all()
  expect(x.title).toBe(y.title)
  const exact = await b.post("all", { session: "ses_a" })
  expect(exact.sessions).toHaveLength(1)
  expect((await b.post("all", { session: "ses_hidden" })).sessions).toEqual([])
  expect((await b.post("history", { handle: exact.sessions[0].handle, tool: "subagent" })).facts).toEqual([])
  const page = await b.post("history", { handle: x.handle })
  expect(page.facts.map((r: any) => r.fields.excerpt)).toEqual(["first"])
  const entry = page.facts[0].entry
  expect((await b.post("history/entry", { handle: y.handle, entry })).status).toBe("unavailable")
  expect((await b.post("history/entry", { handle: x.handle, entry })).entry.body.text).toBe("first")
  state.main = "01:02:4"
  expect((await b.post("history", { handle: x.handle })).status).toBe("changed")
  const moved = (await b.all()).sessions[0]
  expect((await b.post("history", { handle: moved.handle })).status).toBe("unmatched")
  state.main = "01:02:3"
  one.time.created++
  expect((await b.post("history", { handle: x.handle })).status).toBe("changed")
  one.time.created--
  one.location.directory = "/different"
  expect((await b.post("history/entry", { handle: x.handle, entry })).status).toBe("changed")
  one.location.directory = "/p"
  a.db.exec("UPDATE ledger SET data=replace(data,'first','changed')")
  expect((await b.post("history", { handle: x.handle })).status).toBe("unavailable")
  expect((await b.post("history/entry", { handle: x.handle, entry })).status).toBe("unavailable")
  state.repeat = true
  expect((await b.all()).status).toBe("unavailable")
})

test("older stores require a local grant and remain separate, even across an upgrade", async () => {
  const { directory, a, b, one } = setup()
  a.write(one, "before upgrade")
  b.write(one, "same ID in another store")
  b.db.exec("DROP TABLE ledger_origin") // a genuine pre-stamping schema
  a.capture(one, "verified")
  const { handle } = (await b.all()).sessions[0]
  expect((await b.post("history", { handle })).facts.map((r: any) => r.fields.excerpt)).toEqual(["verified"])
  expect((await b.post("older", { handle })).status).toBe("unavailable")
  const { grant, skipped } = authorizeStores(directory)
  expect(skipped).toBe(0)
  expect((await b.post("older", { handle, grant: "0".repeat(64) })).status).toBe("unavailable")
  const { stores } = await b.post("older", { handle, grant })
  expect(stores).toHaveLength(2)
  const texts = []
  for (const source of stores) {
    const selection = { handle: source.handle }
    const facts = (await b.post("history", selection)).facts
    expect(facts).toHaveLength(1)
    const result = await b.post("history/entry", { ...selection, entry: facts[0].entry })
    texts.push(result.entry.body.text)
    expect((await b.post("history/entry", { handle, entry: facts[0].entry })).status).toBe("unavailable")
  }
  expect(texts.sort()).toEqual(["before upgrade", "same ID in another store"])
  authorizeStores(directory)
  expect((await b.post("history", { handle: stores[0].handle })).status).toBe("unavailable")
})

test("stamp and ledger roll back together, ambiguity refuses the join, and lookups stop with the owner", async () => {
  const { directory, a, b, one } = setup()
  a.db.exec("CREATE TRIGGER refuse BEFORE INSERT ON ledger_origin BEGIN SELECT RAISE(ABORT,'refused'); END")
  expect(() => a.capture(one, "rollback")).toThrow()
  expect(a.db.query("SELECT * FROM ledger").all()).toEqual([])
  b.capture(one, "other")
  const single = (await b.all()).sessions[0].handle
  expect((await b.post("history", { handle: single })).facts[0].fields.excerpt).toBe("other")
  a.db.exec("DROP TRIGGER refuse")
  a.capture(one, "record")
  expect(readdirSync(join(directory, "history-v1"))).toHaveLength(1)
  const { handle } = (await b.all()).sessions[0]
  expect((await b.post("history", { handle })).status).toBe("history-unavailable")
  b.lifetime.abort()
  expect((await b.post("all", {})).status).toBe("unavailable")
})

test("every same-title child beyond the first catalog page opens its own evidence from either listener", async () => {
  const { a, b, visible } = setup(process.env.LOOM_TEST_HISTORY_SCALE === "1" ? 2400 : 52)
  for (const [i, session] of visible.entries()) (i % 2 === 0 ? a : b).capture(session, "Marker " + i)
  for (const owner of [a, b]) {
    const seen = new Set<string>()
    let page = await owner.all()
    for (;;) {
      expect(page.status).toBe("page")
      for (const item of page.sessions) {
        const i = seen.size
        expect(item.child).toBe(i >= 2)
        expect(item.archived).toBe(i >= 2 && (i - 2) % 4 === 0)
        expect(item.directory).toBe(visible[i]!.location.directory)
        seen.add(item.handle)
        const result = await owner.post("history", { handle: item.handle })
        expect(result.facts).toHaveLength(1)
        const detail = await owner.post("history/entry", { handle: item.handle, entry: result.facts[0].entry })
        expect(detail.entry.body.text).toBe("Marker " + i)
      }
      if (page.next === null) break
      page = await owner.post("all", { continuation: page.next })
    }
    expect(seen.size).toBe(visible.length)
    owner.lifetime.abort()
  }
}, 300000)
