import { Database } from "bun:sqlite"
import { Store } from "../src/store.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { digest } from "../src/model.js"
import { createHash } from "node:crypto"
import { iso, actor } from "./helpers/retained-owner.js"
import { advanceHistoryModel } from "../src/history-read-model.js"
import { test, expect } from "bun:test"
import { createCrossProjectHistory } from "../src/cross-project-history.js"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
function seed(target: number, dir: string) {
  const scope = "a".repeat(64),
    path = dir + "/actions-v1/" + scope
  mkdirSync(path, { recursive: true })
  const db = new Database(path + "/ledger.sqlite"),
    sql = sqliteConnection(db),
    store = new Store(sql)
  const action = store.create("Project plan", "Goal", actor("ses_root"))
  for (let i = 0; i < 24; i++)
    store.savePlan(action.id, i, [
      { id: "wave", title: "Wave", kind: "wave" },
      { id: "task", title: "Task " + (i + 1), kind: "task", parent: "wave" },
    ])
  const n = target === 50000 ? 2000 : 10000
  const members = Array.from({ length: n + 1 }, (_, i) => {
    const id = i ? "ses_agent_" + (i - 1) : "ses_root",
      origin = digest({ database: "01:02:3", projectID: "a", directory: "/a", id, created: 10 })
    mkdirSync(dir + "/history-v1/" + origin + "/" + scope + "." + store.reviews.storeID, { recursive: true })
    return { id, origin }
  })
  const add = db.prepare("INSERT INTO ledger(id,action_id,session_id,kind,data) VALUES(?,?,?,?,?)"),
    stamp = db.prepare("INSERT INTO ledger_origin VALUES(?,?,?,?)")
  for (let base = 0; base < target; base += 5000)
    db.transaction(() => {
      for (let i = base; i < base + 5000; i++) {
        const member = members[i % 4 < 2 ? 0 : 1 + (Math.floor(i / 4) % n)]!,
          id = "f" + i,
          rev = 1 + Math.floor((i * 24) / target)
        const claim = i % 20 === 0,
          skill = i % 20 === 19,
          tool = i % 40 === 4 || i % 40 === 5 ? "subagent" : "bash"
        const data = claim
          ? { statement: "finding", plan_revision: rev }
          : skill
            ? { phase: "skill-load-result", skill_id: "typescript-testing" }
            : {
                phase: i % 2 ? "finished" : "started",
                tool,
                status: i % 2 ? "completed" : undefined,
                call_id: "c" + (i >> 1),
                message_id: "m" + (i >> 1),
                dispatch_agent: tool === "subagent" ? "reviewer" : undefined,
              }
        const kind = claim ? "claim" : "observation",
          encoded = JSON.stringify({
            id,
            action_id: action.id,
            session_id: member.id,
            kind,
            agent: "coder",
            created_at: iso(i * 2),
            data,
            node_id: "task",
          })
        const seq = add.run(id, action.id, member.id, kind, encoded).lastInsertRowid
        stamp.run(seq, id, member.origin, createHash("sha256").update(encoded).digest("hex"))
      }
    })()
  console.log("written", target)
  const t = performance.now()
  let p = advanceHistoryModel(sql)
  while (p.state !== "ready") p = advanceHistoryModel(sql)
  console.log("indexed", target, performance.now() - t, db.query("select count(*) n from history_idx_facts").get())
  db.close()
}

for (const target of [50000, 250000, 1000000])
  test.skipIf(process.env.LOOM_TEST_HISTORY_MODEL_SCALE !== "1")(
    "indexed routes " + target,
    async () => {
      const directory = mkdtempSync(join(tmpdir(), "history-scale-"))
      const controller = new AbortController()
      try {
        seed(target, directory)
        const native = (id: string, parentID?: string) => ({
          id,
          title: "Same",
          projectID: "a",
          location: { directory: "/a" },
          time: { created: 10, updated: 20 },
          ...(parentID ? { parentID } : {}),
        })
        const root = native("ses_root"),
          child = native("ses_child", root.id),
          leaf = native("ses_leaf", child.id)
        const inventory = [
          leaf,
          root,
          child,
          ...Array.from({ length: target === 50000 ? 2000 : 10000 }, (_, i) => native("ses_agent_" + i, root.id)),
        ]
        const records = new Map(inventory.map((r) => [r.id, r]))
        const local = new Database(":memory:")
        const api = createCrossProjectHistory({
          directory,
          scope: "b".repeat(64),
          store: new Store(sqliteConnection(local)),
          signal: controller.signal,
          reader: () => ({
            engine: {},
            dispose() {},
            state: () => "ready",
            readDispatches: (calls) => calls.map(() => null),
            read: (ids) => ({
              available: true,
              rows: ids.map((id) => ({ id, projectID: "a", directory: "/a", workspaceType: "null", timeUpdated: 20 })),
              evidence: { files: { main: "01:02:3", wal: "a", shm: "b" } },
            }),
          }),
          get: async (id) => records.get(id)!,
          list: async ({ cursor, limit }) => {
            const start = Number(cursor ?? 0),
              end = start + limit
            return { data: inventory.slice(start, end), cursor: { next: end < inventory.length ? String(end) : null } }
          },
        })
        const post = (route: string, body: object) => api.request("/catalog/" + route, { ...body }) as Promise<any>
        const handle = (await post("all", { session: root.id })).sessions[0].handle
        async function measure(name: string, route: string, body: object, n = 1) {
          const times: number[] = []
          let page: any
          for (let i = 0; i < n; i++) {
            const start = performance.now()
            page = await post(route, { handle, ...body })
            let steps = 0
            while (page.status === "reading" && ++steps < 2000) page = await post(route, { handle, report: page.report })
            times.push(performance.now() - start)
            expect(page.status).toBe("page")
          }
          times.sort((a, b) => a - b)
          console.log(target, name, times[Math.floor(n / 2)], times.at(-1), page.facts?.length)
          return page
        }
        const first = await measure("cold", "history", {})
        expect(first.facts).toHaveLength(100)
        await measure("warm", "history", {}, 10)
        expect((await measure("next", "history", { continuation: first.next }, 10)).facts).toHaveLength(100)
        expect((await measure("date", "history", { until: iso(1) }, 5)).facts).toHaveLength(1)
        expect((await measure("revision", "history", { revision: 1 }, 5)).facts).toHaveLength(100)
        const report = await measure("family", "family", {})
        expect(report.totals.records).toBe(target)
        expect(report.coverage.counted).toBe(inventory.length - 2)
        expect(report.initiatives[0].revisions).toHaveLength(24)
        expect(report.dispatch.total).toBe(target / 40)
        const token = { report: report.report }
        await measure("dispatch", "dispatches", token, 5)
        expect(
          (await measure("ledger", "ledger", { ...token, action: report.initiatives[0].action, revision: 1 }, 5)).facts,
        ).toHaveLength(100)
        local.close()
      } finally {
        controller.abort()
        rmSync(directory, { recursive: true, force: true })
      }
    },
    1200000,
  )
