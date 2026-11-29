import { strict as assert } from "node:assert"
import { Database } from "bun:sqlite"
import { AutomaticLearning as Current } from "../loom/src/automatic-learning.ts"
import { AutomaticLearning as Baseline } from "./baseline/src/automatic-learning.ts"
import { Learning as LegacyLearning } from "./legacy/src/learning.ts"
import { Store } from "./legacy/src/store.ts"
import { digest, canonical } from "../loom/src/model.ts"

function fixture() {
  const action = new Database(":memory:"), derived = new Database(":memory:"), store = new Store(action)
  let automatic: any = new LegacyLearning(derived, store, action).automatic
  let sequence = 0
  const start = (child: string) => {
    const n = String(++sequence), owner = automatic.dispatches
    const d = owner.begin({ session_id: "root", agent: "eng" }, { session_id: "root", message_id: "msg-" + n, call_id: "call-" + n }, "eng", digest(n))
    owner.bind(d.dispatch_id, { id: child, parentID: "root", agent: "eng" })
    owner.prompt(d.dispatch_id, child, "input-" + n)
    return { id: d.dispatch_id, settle: () => owner.settle(child, "input-" + n) }
  }
  const record = (child: string, text: string) => store.record({ session_id: child, agent: "eng" }, undefined, { kind: "result", statement: text }).id
  const run = (limit = 1) => automatic.runIncrement("root", async () => {}, new AbortController().signal, limit)
  const readBatch = (id: string) => automatic.history.frozenIncrement(id, "root")
  const close = () => { derived.close(); action.close() }
  return { action, derived, store, start, record, run, readBatch, close,
    get automatic() { return automatic },
    upgrade(implementation: any) { automatic = new implementation(derived, store, action) }
  }
}

for (const [name, implementation] of [["baseline", Baseline], ["candidate", Current]] as const) {
  const f = fixture()
  try {
    const u = f.start("unresolved")
    const a = f.start("child-a")
    const originals = [f.record("child-a", "first"), f.record("child-a", "second"), f.record("child-a", "third")]
    a.settle()
    const b = f.start("child-b")
    originals.push(f.record("child-b", "other")); b.settle()
    const first = await f.run(1)
    assert.equal(f.readBatch(first.batch_id).boundary.dispatch_from, undefined)
    const subject = f.automatic.subjects.read(f.readBatch(first.batch_id).boundary.subject_id, "root")
    assert.equal(subject.participation.participants.length, 2)
    assert.equal(subject.participation.unresolved.length, 1)
    originals.push(f.record("unresolved", "settles before old-runtime shutdown")); u.settle()
    assert.equal(f.automatic.dispatches.read(u.id).settled_order, undefined)
    f.upgrade(implementation)
    const batches = new Set<string>([first.batch_id])
    for (let n = 0; n < 10; n++) {
      const next = await f.run(2)
      if (next.batch_id) batches.add(next.batch_id)
      if (next.replayed) break
      assert(n < 9, "did not converge")
    }
    const processed = [...batches].flatMap(id => f.readBatch(id).members.flatMap((m: any) => m.source_refs.map((s: any) => s.id)))
    assert.equal(new Set(processed).size, processed.length)
    assert.deepEqual(processed.sort(), originals.sort())
    console.log(JSON.stringify({ case: "legacy partial page whose unresolved dispatch settled before upgrade", name, status: "pass", processed: processed.length }))
  } catch (error) { console.log(JSON.stringify({ case: "legacy partial page whose unresolved dispatch settled before upgrade", name, status: "fail", error: String(error), stack: (error as Error).stack })) }
  finally { f.close() }
}

for (const [name, implementation] of [["baseline", Baseline], ["candidate", Current]] as const) {
  const f = fixture()
  try {
    for (let n = 0; n < 64; n++) { const d = f.start("child-" + n); f.record("child-" + n, "source-" + n); d.settle() }
    let latest: any
    for (let n = 0; n < 10; n++) { latest = await f.run(1000); if (latest.replayed) break }
    assert.equal(f.readBatch(latest.batch_id).boundary.dispatch_from, undefined)
    f.upgrade(implementation)
    f.start("late-unresolved")
    const result = await f.run(1000)
    console.log(JSON.stringify({ case: "legacy complete full page plus new unresolved", name, status: "pass", result }))
  } catch (error) { console.log(JSON.stringify({ case: "legacy complete full page plus new unresolved", name, status: "fail", error: String(error), stack: (error as Error).stack })) }
  finally { f.close() }
}
