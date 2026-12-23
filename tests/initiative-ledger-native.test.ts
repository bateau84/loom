import { Database } from "bun:sqlite"
import { afterEach, expect, test } from "bun:test"
import { workReference } from "../src/collaboration.js"
import { listInitiatives, readInitiative } from "../src/initiative-ledger.js"
import type { PlanNode } from "../src/model.js"
import { assertClassification } from "../src/semantic-reader.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { Store } from "../src/store.js"

const actor = (session_id: string, agent = "coder") => ({ session_id, agent })

const open: Database[] = []
afterEach(() => { for (const db of open.splice(0)) db.close(true) })

function setup() {
  const sqlite = new Database(":memory:")
  open.push(sqlite)
  const db = sqliteConnection(sqlite)
  const store = new Store(db)
  const root = actor("ses_root"), child = actor("ses_child", "reviewer"), other = actor("ses_other", "qa")
  const action = store.create("Initiative", "Goal", root)
  const family = [root, child].map(a => ({ id: a.session_id, origin: "origin-" + a.session_id }))
  const stamp = <T>(who: typeof root, write: () => T) => store.withLedgerOrigin(who.session_id, "origin-" + who.session_id, write)
  const through = () => store.engineeringHistory.ledgerBoundary()
  return { sqlite, db, store, root, child, other, action, family, stamp, through }
}

test("a descendant discovers an Action, then the ledger covers all its verified contributors in this store", () => {
  const { db, store, root, child, other, action, family, stamp, through } = setup()
  const focus = { action_id: action.id }
  const sameTitle = store.create(action.title, "Unrelated", other)
  const record = (who: typeof child, id = action.id) => store.record(who, { action_id: id }, { kind: "claim", statement: who.agent })
  stamp(other, () => record(other))
  const prior = through()
  const childRecord = stamp(child, () => record(child))
  stamp(other, () => record(other, sameTitle.id))
  store.withLedgerOrigin(child.session_id, family[0]!.origin, () => record(child, sameTitle.id))
  store.withLedgerOrigin(root.session_id, "another-profile", () => record(root, sameTitle.id))
  store.record(root, focus, { kind: "result", statement: "Unstamped" })
  store.ownerRead(() => {
    expect(listInitiatives(db, family, prior)).toEqual([])
    expect(listInitiatives(db, family, through())).toEqual([{ action: action.id, title: action.title, revisions: [] }])
    const { facts } = readInitiative(db, action.id, through())
    expect(facts.map(f => [f.session_id, f.origin])).toEqual([[child.session_id, family[1]!.origin], [other.session_id, "origin-ses_other"]])
    expect(facts[0]).toMatchObject({ record_id: childRecord.id, seq: 2, kind: "claim", fields: { excerpt: "reviewer" } })
    expect(facts[0]!.sha256).toMatch(/^[a-f0-9]{64}$/)
  })
})

test("history uses the recorded Action and Plan, including versions 10–12 and historical containment", () => {
  const { db, store, root, child, other, action, family, stamp, through } = setup()
  const focus = { action_id: action.id, node_id: "task" }
  const nodes = (revision: number): PlanNode[] => [
    { id: "wave", kind: "wave", title: "Wave " + revision, context: "Private" },
    { id: "independent", kind: "task", title: "Dependency" },
    { id: "task", kind: "task", title: "Task", parent: revision < 11 ? "wave" : undefined, depends_on: ["independent"] },
    { id: "leaf", kind: "subtask", title: "Leaf", parent: "task" },
  ]
  for (let r = 1; r <= 10; r++) store.savePlan(action.id, r - 1, nodes(r), root)
  const ref = workReference(action, store.plan(action.id), "leaf")
  store.select(child.session_id, focus)
  const tool = stamp(child, () => store.startObservation(child, { phase: "started", tool: "bash" }))
  const qa = stamp(root, () => store.record(root, focus, { kind: "qa", verdict: "pass", statement: "Checked" }))
  stamp(root, () => store.record(root, { ...focus, node_id: "independent" }, { kind: "claim", statement: "Off branch" }))
  store.savePlan(action.id, 10, nodes(11), root)
  store.update(action.id, 1, { title: "New title", goal: "Changed" })
  stamp(child, () => store.startObservation(child, { phase: "started", tool: "read" }))
  store.savePlan(action.id, 11, nodes(12), root)
  const completion = stamp(other, () => store.collaboration.complete(other, { work_ref: ref, statement: "Original scope" }))
  const reopen = stamp(root, () => store.collaboration.reopen(root, focus, "Revisit"))
  const old = stamp(root, () => store.append({ ...root, ...focus, kind: "claim", data: { statement: "Without revision" } }))
  const uncertain = stamp(child, () => store.observe(child, focus, { phase: "skill-load-result", skill_id: "skill",
    work_scope: { status: "ambiguous", candidates: [ref], observation_ids: [tool.id] } }))
  const invalid = stamp(root, () => store.observe(root, { ...focus, node_id: "leaf" }, { phase: "started", tool: "read",
    work_scope: { status: "established", work_ref: { ...ref, hash: "0".repeat(64) } } }))
  store.ownerRead(() => {
    expect(listInitiatives(db, family, through())).toEqual([{ action: action.id, title: "New title", revisions: [12,11,10,9,8,7,6,5,4,3,2,1] }])
    const page = readInitiative(db, action.id, through(), { revision: 10, node: "wave" })
    expect(page.nodes[0]).toEqual({ id: "wave", title: "Wave 10", kind: "wave" })
    expect(page.facts.map(f => f.record_id)).toEqual([completion.id, qa.id, tool.id])
    expect(page.facts.map(f => f.kind)).toEqual(["completion-reported", "qa", "tool-started"])
    const ids = (revision: number | null, node?: string) => readInitiative(db, action.id, through(), { revision, node }).facts.map(f => f.record_id)
    expect(ids(10, "task")).toEqual([completion.id, qa.id, tool.id])
    expect(ids(10, "leaf")).toEqual([completion.id])
    expect(ids(10)).toHaveLength(4)
    expect(ids(11, "wave")).toEqual([])
    expect(ids(11, "task")).toHaveLength(1)
    expect(ids(12, "task")).toEqual([reopen.id])
    expect(ids(null)).toEqual([invalid.id, uncertain.id, old.id])
    expect(() => ids(13)).toThrow()
    expect(() => ids(10, "missing")).toThrow()
    expect(() => ids(null, "wave")).toThrow()
  })
})

test("legacy opt-in reads only unstamped rows, including stores predating ledger_origin", () => {
  const { db, sqlite, store, root, action, stamp, family, through } = setup()
  const older = [{ id: root.session_id, origin: null }]
  const claim = () => store.record(root, { action_id: action.id }, { kind: "claim", statement: "Claim" })
  const old = claim()
  sqlite.exec("DROP TABLE ledger_origin")
  store.ownerRead(() => {
    assertClassification(db)
    expect(listInitiatives(db, family, through())).toEqual([])
    expect(listInitiatives(db, older, through(), true).map(a => a.action)).toEqual([action.id])
    expect(readInitiative(db, action.id, through(), {}, undefined, true).facts[0]).toMatchObject({ record_id: old.id, origin: null })
  })
  new Store(db)
  const fresh = stamp(root, claim)
  store.ownerRead(() => {
    expect(listInitiatives(db, older, through())).toEqual([])
    expect(listInitiatives(db, family, through(), true)).toEqual([])
    expect(readInitiative(db, action.id, through()).facts.map(f => f.record_id)).toEqual([fresh.id])
    expect(readInitiative(db, action.id, through(), {}, undefined, true).facts.map(f => f.record_id)).toEqual([old.id])
  })
})

test("classified and malformed facts do not discover Actions or shadow an earlier eligible witness", () => {
  const { db, sqlite, store, child, action, stamp, family, through } = setup()
  const other = store.create("Hidden", "Hidden", child)
  const claim = (id: string) => stamp(child, () => store.record(child, { action_id: id }, { kind: "claim", statement: "Claim" }))
  const visible = claim(action.id), classified = claim(action.id), malformed = claim(other.id)
  sqlite.prepare("UPDATE ledger SET data=json_set(data,'$.data.semantic_v1',json('{}')) WHERE id=?").run(classified.id)
  sqlite.prepare("UPDATE ledger SET data=json_remove(data,'$.data.statement') WHERE id=?").run(malformed.id)
  store.ownerRead(() => {
    expect(listInitiatives(db, family, through()).map(a => a.action)).toEqual([action.id])
    expect(readInitiative(db, action.id, through()).facts.map(f => f.record_id)).toEqual([visible.id])
  })
  sqlite.prepare("UPDATE ledger SET data=json_set(data,'$.data.statement','Altered') WHERE id=?").run(visible.id)
  store.ownerRead(() => {
    expect(() => readInitiative(db, action.id, through())).toThrow()
    expect(() => listInitiatives(db, family, through())).toThrow()
  })
})

test("keyset windows retain a pinned boundary and advance over sparse revision matches", () => {
  const { db, store, child, action, stamp, through } = setup()
  const claim = () => stamp(child, () => store.record(child, { action_id: action.id }, { kind: "claim", statement: "Claim" }))
  const old = claim()
  store.savePlan(action.id, 0, [])
  for (let i = 0; i < 610; i++) claim()
  const boundary = through()
  const first = store.ownerRead(() => readInitiative(db, action.id, boundary))
  expect(first.facts).toHaveLength(100)
  claim()
  store.ownerRead(() => {
    const seq = first.facts.map(f => f.seq)
    let before = first.before
    while (before !== null) {
      const next = readInitiative(db, action.id, boundary, {}, before)
      seq.push(...next.facts.map(f => f.seq))
      before = next.before
    }
    expect(seq).toEqual(Array.from({ length: 611 }, (_, i) => 611 - i))
    const sparse = readInitiative(db, action.id, boundary, { revision: null })
    expect(sparse.facts).toHaveLength(0)
    expect(sparse.before).toBe(100)
    expect(readInitiative(db, action.id, boundary, { revision: null }, sparse.before!).facts.map(f => f.record_id)).toEqual([old.id])
  })
}, 30_000)

test.if(process.env.LOOM_TEST_HISTORY_SCALE === "1")("walk 49,135 retained records from 2,400 contributors at a stable boundary", () => {
  const { sqlite, db, store, action, stamp, through } = setup()
  const members = Array.from({ length: 2400 }, (_, i) => actor("ses_contributor_" + i))
  const family = members.map(({ session_id: id }) => ({ id, origin: "origin-" + id }))
  for (let revision = 0; revision < 12; revision++) {
    store.savePlan(action.id, revision, [{ id: "wave", kind: "wave", title: "Wave" }, { id: "task", kind: "task", parent: "wave", title: "Task" }])
  }
  const ref = workReference(action, store.plan(action.id), "task")
  const count = 49135
  sqlite.transaction(() => {
    for (let i = 0; i < count; i++) {
      const author = members[i % members.length]!
      stamp(author, () => store.observe(author, { action_id: action.id, node_id: "task" },
        { phase: "started", tool: "bash", work_scope: { status: "established", work_ref: ref } }))
    }
  })()
  const boundary = through()
  expect(store.ownerRead(() => listInitiatives(db, family, boundary)).map(a => a.action)).toEqual([action.id])
  let before: number | undefined, remaining = count
  do {
    const page = store.ownerRead(() => readInitiative(db, action.id, boundary, { revision: 12, node: "wave" }, before))
    expect(page.facts.length).toBeLessThanOrEqual(100)
    expect(page.facts.map(f => f.seq)).toEqual(Array.from({ length: Math.min(100, remaining) }, (_, i) => remaining - i))
    remaining -= page.facts.length
    before = page.before ?? undefined
  } while (before !== undefined)
  expect(remaining).toBe(0)
}, 180000)
