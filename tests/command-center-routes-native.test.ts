import { advanceHistoryModel, historyProgress, covered } from "../src/history-read-model.js"
import { assertClassification } from "../src/semantic-reader.js"
import { Database } from "bun:sqlite"
import { afterEach, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createCrossProjectHistory } from "../src/cross-project-history.js"
import { authorizeStores } from "../src/older-stores.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { Store } from "../src/store.js"
import { Observer } from "../src/context.js"
import { actor, at, iso } from "./helpers/retained-owner.js"

const cleanups: (() => void)[] = []
afterEach(() => { for (const close of cleanups.splice(0).reverse()) close() })

// Two independent listeners on one native inventory. Put the archived
// grandchild BEFORE its parent, across pages, and give everyone the same title.
function setup(listenerFirst = false) {
  const directory = mkdtempSync(join(tmpdir(), "loom-command-center-"))
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
  const native = (id: string, parentID?: string, projectID = "a") => ({
    id, title: "Same", projectID, location: { directory: "/" + projectID }, ...(parentID ? { parentID } : {}),
    time: { created: 10, updated: 20, ...(id === "ses_leaf" ? { archived: 21 } : {}) },
  })
  const root = native("ses_root"), child = native("ses_child", root.id), leaf = native("ses_leaf", child.id)
  const peer = native("ses_peer"), foreign = native("ses_foreign", undefined, "b")
  const inventory = [leaf, foreign, peer, root, child]
  const lookup = (id: string) => inventory.find(row => row.id === id)!
  function owner(project: string) {
    const scope = project.repeat(64), path = join(directory, "actions-v1", scope)
    mkdirSync(path, { recursive: true })
    const db = new Database(join(path, "ledger.sqlite")), store = new Store(sqliteConnection(db))
    const controller = new AbortController()
    cleanups.push(() => { controller.abort(); db.close(true) })
    const api = createCrossProjectHistory({
      directory, scope, store, signal: controller.signal,
      reader: () => ({
        engine: {}, dispose() {}, state: () => "ready",
        readDispatches: calls => calls.map(c => ({
          agent: "reviewer", mode: c.call === "d0" ? "new" : "resume", child: child.id, delivery: c.call,
          terminal: c.start + 8400, outcome: c.call === "d1" ? "aborted" : c.call === "d2" ? "unsuccessful" : "succeeded",
        })),
        read: ids => ({ available: true, rows: ids.map(id => {
          const record = lookup(id)
          return { id, projectID: record.projectID, directory: record.location.directory, workspaceType: "null", timeUpdated: record.time.updated }
        }), evidence: { files: { main: "01:02:3", wal: "a", shm: "b" } } }),
      }),
      get: async id => lookup(id),
      list: async ({ cursor, limit }) => {
        const from = Number(cursor ?? 0), end = from + Math.min(2, limit)
        return { data: inventory.slice(from, end), cursor: { next: end < inventory.length ? String(end) : null } }
      },
    })
    return { db, store, capture: api.withOrigin, post: (route: string, body: object) => api.request("/catalog/" + route, { ...body }) as Promise<any> }
  }
  const [a, b] = listenerFirst ? [owner("b"), owner("a")] : [owner("a"), owner("b")]
  const [writer, listener] = listenerFirst ? [b, a] : [a, b]
  const { post } = listener
  async function handle(id: string): Promise<string> {
    const exact = await post("all", { session: id })
    expect(exact.sessions).toHaveLength(1)
    return exact.sessions[0].handle
  }
  async function family(handle: string) {
    let page = await post("family", { handle })
    for (let i = 0; page.status === "reading" && i < 100; i++) page = await post("family", { handle, report: page.report })
    expect(page.status).toBe("page")
    return page
  }
  const { store } = writer
  const action = store.create("Project plan", "Goal", actor(root.id))
  const claim = (record: typeof root, statement: string, verified = true, node_id?: string) => {
    const write = () => store.record(actor(record.id), { action_id: action.id, node_id }, { kind: "claim", statement })
    return verified ? writer.capture(record, write) : write()
  }
  return { directory, writer, listener, root, child, leaf, peer, foreign, handle, family, action, claim, post }
}

for (const listenerFirst of [true, false]) test(`initiative report and source-bound evidence with ${listenerFirst ? "listener" : "writer"} first`, async () => {
  const { writer, listener, root, child, leaf, peer, foreign, handle, family, action, claim, post } = setup(listenerFirst)
  writer.capture(root, () => writer.store.record(actor(root.id), undefined, { kind: "claim", statement: "Root only" }))
  writer.capture(child, () => writer.store.record(actor(child.id), undefined, { kind: "claim", statement: "Child only" }))
  listener.capture(foreign, () => listener.store.record(actor(foreign.id), undefined, { kind: "claim", statement: "Another project" }))
  for (let i = 0; i < 12; i++) writer.store.savePlan(action.id, i, [
    { id: "wave", title: "Wave " + (i + 1), kind: "wave", context: "Private context" },
    { id: "task", title: "Nested", kind: "task", parent: "wave" },
  ])
  claim(leaf, "Archived contribution", true, "task")
  const outside = claim(peer, "Independent contribution", true, "task")
  claim(peer, "Older contribution", false)
  expect(advanceHistoryModel(sqliteConnection(writer.db)).state).toBe("ready")
  const selected = await handle(root.id), report = await family(selected)
  expect(report.coverage).toMatchObject({ total: 3, counted: 3 })
  expect(report.totals.records).toBe(3)
  expect(report.initiatives).toHaveLength(1)
  const picked = report.initiatives[0]
  expect(picked.title).toBe("Project plan")
  expect(picked.revisions).toEqual([12,11,10,9,8,7,6,5,4,3,2,1])
  const query = { handle: selected, report: report.report, action: picked.action, revision: 12, node: "wave" }
  claim(peer, "After report", true, "task")
  const ledger = await post("ledger", query)
  expect(ledger.status).toBe("page")
  expect(ledger.facts.map((f: any) => f.fields.excerpt)).toEqual(["Independent contribution", "Archived contribution"])
  expect(ledger.nodes[0]).toMatchObject({ id: "wave", title: "Wave 12" })
  const first = ledger.facts[0]
  expect(first).toMatchObject({ revision: 12, node: "task", kind: "claim", agent: "coder" })
  for (const privateValue of [action.id, outside.id, leaf.id, peer.id, "Private context", "sha256"]) {
    expect(JSON.stringify([report, ledger])).not.toContain(privateValue)
  }
  const open = (handle: string) => post("history/entry", { handle, entry: first.entry })
  expect((await open(first.session.handle)).entry.body.text).toBe("Independent contribution")
  expect((await open(ledger.facts[1].session.handle)).status).not.toBe("ok")
  expect((await post("ledger", { ...query, handle: await handle(foreign.id) })).status).not.toBe("page")
  expect((await post("ledger", { ...query, action: action.id })).status).not.toBe("page")
  peer.time.created++
  expect((await open(first.session.handle)).status).not.toBe("ok")
  const refreshed = await post("ledger", query)
  expect(refreshed.facts.map((f: any) => f.fields.excerpt)).toEqual(["Archived contribution"])
  expect(refreshed.withheld).toBeTruthy()
})

test("ledger continuation preserves the report boundary on a busy Action", async () => {
  const { root, handle, family, claim, post } = setup()
  for (let i = 1; i <= 102; i++) claim(root, "Record " + i)
  const selected = await handle(root.id), report = await family(selected)
  const query = { handle: selected, report: report.report, action: report.initiatives[0].action }
  const first = await post("ledger", query)
  expect(first.facts).toHaveLength(100)
  expect(first.next).toBeString()
  const contributor = first.facts[0].session.handle
  expect(new Set(first.facts.map((f: any) => f.session.handle)).size).toBe(1)
  expect((await post("ledger", { ...query, continuation: first.next, revision: null })).status).not.toBe("page")
  expect((await post("ledger", { ...query, continuation: first.next, node: "wave" })).status).not.toBe("page")
  claim(root, "Later record")
  const second = await post("ledger", { ...query, continuation: first.next })
  expect(second.facts.map((f: any) => f.fields.excerpt)).toEqual(["Record 2", "Record 1"])
  expect(second.facts[0].session.handle).toBe(contributor)
  expect(second.next).toBeNull()
  expect((await post("ledger", query)).facts[0].fields.excerpt).toBe("Record 102")
}, 30_000)

test("the ledger advances past a full page of unverified contributors even if the root has no history", async () => {
  const { root, leaf, peer, handle, family, claim, post } = setup()
  claim(leaf, "Earliest eligible entry")
  for (let i = 0; i < 101; i++) claim(peer, "Former contributor")
  peer.time.created++
  const selected = await handle(root.id), report = await family(selected)
  expect(report.coverage).toEqual({ total: 3, counted: 1 })
  const query = { handle: selected, report: report.report, action: report.initiatives[0].action }
  const first = await post("ledger", query)
  expect(first).toMatchObject({ status: "page", withheld: 100, facts: [] })
  expect(first.next).toBeString()
  const second = await post("ledger", { ...query, continuation: first.next })
  expect(second).toMatchObject({ status: "page", withheld: 1, next: null })
  expect(second.facts.map((f: any) => f.fields.excerpt)).toEqual(["Earliest eligible entry"])
}, 30_000)

test("an older store grant admits only its indexed evidence and expires on replacement", async () => {
  const { directory, writer, root, child, peer, handle, family, claim, post } = setup()
  claim(root, "Older root", false)
  claim(child, "Older child", false)
  claim(peer, "Older peer", false)
  writer.db.exec("DROP TABLE ledger_origin")
  const { grant } = authorizeStores(directory)
  claim(peer, "Outside grant", false)
  const newer = writer.store.create("Later initiative", "Goal", actor(root.id))
  writer.store.record(actor(root.id), { action_id: newer.id }, { kind: "claim", statement: "Outside grant" })
  const verified = await handle(root.id)
  const { stores } = await post("older", { handle: verified, grant })
  expect(stores).toHaveLength(1)
  const selected = stores[0].handle, report = await family(selected)
  expect(report.initiatives).toHaveLength(1)
  expect(report.initiatives[0].title).toBe("Project plan")
  const query = { handle: selected, report: report.report, action: report.initiatives[0].action }
  const ledger = await post("ledger", query)
  expect(ledger.status).toBe("page")
  expect(ledger.facts.map((f: any) => f.fields.excerpt)).toEqual(["Older peer", "Older child", "Older root"])
  const first = ledger.facts[0]
  const open = (handle: string) => post("history/entry", { handle, entry: first.entry })
  expect((await open(first.session.handle)).entry.body.text).toBe("Older peer")
  expect((await open(verified)).status).not.toBe("ok")
  authorizeStores(directory)
  expect((await open(first.session.handle)).status).not.toBe("ok")
  expect((await post("ledger", query)).status).not.toBe("page")
})

test("family activity, dispatch filters, exact evidence and child navigation use the same pinned attempts", async () => {
  const { writer, root, child, claim, handle, family, post } = setup()
  const observer = new Observer(writer.store)
  for (let i = 0; i < 53; i++) {
    const call = { tool: "subagent", sessionID: root.id, agent: "general", messageID: "m" + i, id: "d" + i,
      input: { agent: "reviewer", prompt: "private prompt", description: "Review" } }
    at(iso(i * 86400), () => writer.capture(root, () => observer.before(call)))
    at(iso(i * 86400 + 2), () => writer.capture(root, () => observer.after({ ...call, status: "completed", result: "private output" })))
  }
  claim(child, "Child contribution")
  for (const lens of ["qa", "assessment"]) writer.capture(child, () => writer.store.observe(actor(child.id, "reviewer"),
    undefined, { phase: "companion-load-result", skill_id: "engineering", lens }))
  const selected = await handle(root.id)
  const original = await family(selected)
  const sql=sqliteConnection(writer.db)
  while(advanceHistoryModel(sql,3).state!=="ready"){}
  const packed=writer.db.query("SELECT body FROM history_prefix_calls").all()
  expect(packed.length).toBeGreaterThan(8)
  expect(JSON.stringify(packed)).not.toMatch(/private prompt|private output/)
  const summary = await family(selected)
  expect(summary.dispatch).toEqual(original.dispatch)
  expect(summary.totals).toEqual(original.totals)
  expect(summary.totals).toMatchObject({ records: 109, started: 53, finished: 53, qaLoads: 1, assessmentLoads: 1 })
  expect(summary.coverage).toEqual({ total: 3, counted: 2 })
  expect(summary.dispatch).toMatchObject({ total: 53, confirmed: 53, distinctChildren: 1, new: 1, resume: 52, timed: 53, aborted: 1, unsuccessful: 1 })
  expect(summary.recipients[0]).toMatchObject({ name: "reviewer", aborted: 1, unsuccessful: 1, resume: 52 })
  const query = { report: summary.report, handle: selected }
  const first = await post("dispatches", query)
  expect(first.rows.length).toBe(50)
  const last = await post("dispatches", { ...query, offset: 50 })
  expect(last.rows.map((row: any) => row.outcome)).toEqual(["unsuccessful", "aborted", "succeeded"])
  const filtered = await post("dispatches", { ...query, agent: "reviewer", mode: "resume", outcome: "aborted" })
  expect(filtered.total).toBe(1)
  expect(filtered.rows).toEqual([last.rows[1]])
  expect((await post("dispatches", { ...query, until: iso(86400).slice(0, 10) })).total).toBe(2)
  const row = filtered.rows[0]
  expect(row).toMatchObject({ elapsed_ms: 8400, call_ms: 2000, caller: "general", agent: "reviewer", confirmed: true })
  expect((await post("history/entry", { handle: row.session.handle, entry: row.entry })).entry.body.tool).toBe("subagent")
  expect((await post("history", { handle: row.child.handle })).facts.at(-1).fields.excerpt).toBe("Child contribution")
  expect(JSON.stringify([summary, first, last])).not.toMatch(/ses_root|ses_child|private prompt|private output|record_id|sha256/)
  expect((await post("members", query)).members.map((m: any) => m.records)).toEqual([106, 3, null])
  expect((await post("dispatches", { ...query, handle: await handle(child.id) })).status).not.toBe("page")
}, 30_000)

test("partial projection, pinned reads, transactional invalidation and bounded recovery",async()=>{
  const {writer,root,claim,handle,post,family}=setup()
  const db=sqliteConnection(writer.db)
  for(let i=0;i<5;i++)claim(root,"fact "+i)
  expect(advanceHistoryModel(db,2)).toMatchObject({through:2,target:5,state:"indexing"})
  assertClassification(db)
  expect(covered(db,5)).toBe(false)
  const h=await handle(root.id)
  const original=await post("history",{handle:h,kind:"claim"})
  expect(original.facts).toHaveLength(5)
  expect(advanceHistoryModel(db).state).toBe("ready")
  const indexed=await post("history",{handle:h,kind:"claim"})
  expect(indexed.facts.map((r:any)=>r.fields)).toEqual(original.facts.map((r:any)=>r.fields))
  claim(root,"new fact")
  expect(covered(db,5)).toBe(true)
  expect(covered(db,6)).toBe(false)
  expect(advanceHistoryModel(db,1).through).toBe(6)
  db.exec("BEGIN; DELETE FROM ledger_origin WHERE seq=1")
  expect(covered(db,6)).toBe(false)
  db.exec("ROLLBACK")
  expect(covered(db,6)).toBe(true)
  db.exec("UPDATE history_idx_groups SET n=999")
  expect(historyProgress(db).state).toBe("rebuilding")
  expect((await family(h)).totals.records).toBe(6)
  for(let n=0;n<10&&historyProgress(db).state!=="ready";n++)advanceHistoryModel(db,2)
  expect(covered(db,6)).toBe(true)
  expect((await family(h)).totals.records).toBe(6)
  db.exec("UPDATE ledger SET data=data WHERE seq=3")
  expect(covered(db,6)).toBe(false)
})

test("a background worker advances an existing index across project listeners",async()=>{
  const {writer,root,claim,handle,post}=setup(true)
  const h=await handle(root.id)
  for(let i=1;i<=2;i++){
    claim(root,"event "+i)
    for(let attempt=0;attempt<200;attempt++){
      const reply=await post("index",{handle:h})
      expect(reply.status).toBe("page")
      expect(reply.index).not.toHaveProperty("through")
      if(reply.index.state==="ready")break
      await Bun.sleep(25)
    }
    expect(historyProgress(sqliteConnection(writer.db))).toEqual({through:i,target:i,state:"ready"})
  }
},15000)

test("edits to derived dispatch blocks invalidate reuse and restore the original reader",async()=>{
  const {writer,root,handle,family}=setup()
  const observer=new Observer(writer.store)
  const call={tool:"subagent",sessionID:root.id,agent:"general",messageID:"m",id:"d0",
    input:{agent:"reviewer",prompt:"private prompt",description:"Review"}}
  at(iso(0),()=>writer.capture(root,()=>observer.before(call)))
  at(iso(1),()=>writer.capture(root,()=>observer.after({...call,status:"completed",result:{content:"done"}})))
  const sql=sqliteConnection(writer.db)
  advanceHistoryModel(sql)
  const h=await handle(root.id)
  const report=await family(h)
  expect(report.dispatch.confirmed).toBe(1)
  sql.exec("UPDATE history_prefix_calls SET body='[]'")
  expect(historyProgress(sql).state).toBe("indexing")
  expect((await family(h)).dispatch).toEqual(report.dispatch)
})
