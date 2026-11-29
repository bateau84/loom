import { strict as assert } from "node:assert"
import { Database } from "bun:sqlite"
import { AutomaticLearning as Current, INCREMENTAL_SCOPE } from "../loom/src/automatic-learning.ts"
import { AutomaticLearning as Baseline } from "./baseline/src/automatic-learning.ts"
import { Learning as LegacyLearning } from "./legacy/src/learning.ts"
import { Store } from "./legacy/src/store.ts"
import { digest, canonical } from "../loom/src/model.ts"

function fixture() {
  const action = new Database(":memory:"), derived = new Database(":memory:"), store = new Store(action)
  let automatic: any = new LegacyLearning(derived, store, action).automatic
  let sequence = 0
  const start = (child: string, parent = "root") => {
    const n = String(++sequence), owner = automatic.dispatches
    const d = owner.begin({ session_id: parent, agent: "eng" }, { session_id: parent, message_id: "msg-" + n, call_id: "call-" + n }, "eng", digest(n))
    owner.bind(d.dispatch_id, { id: child, parentID: parent, agent: "eng" }); owner.prompt(d.dispatch_id, child, "input-" + n)
    return { id: d.dispatch_id, settle: () => automatic.dispatches.settle(child, "input-" + n) }
  }
  const record = (child: string, text: string) => store.record({ session_id: child, agent: "eng" }, undefined, { kind: "result", statement: text }).id
  const run = (limit = 1, authorize = async () => {}) => automatic.runIncrement("root", authorize, new AbortController().signal, limit)
  const readBatch = (id: string) => automatic.history.frozenIncrement(id, "root")
  const selected = (id: string) => automatic.subjects.read(readBatch(id).boundary.subject_id, "root").participation
  const close = () => { derived.close(); action.close() }
  return { action, derived, store, start, record, run, readBatch, selected, close,
    get automatic() { return automatic },
    upgrade(implementation = Current) { automatic = new implementation(derived, store, action) }
  }
}

{
  const f = fixture()
  try {
    const earlier = f.start("earlier-unresolved"), originals: string[] = []
    for (let n = 0; n < 63; n++) { const d = f.start("child-" + n); originals.push(f.record("child-" + n, "source-" + n)); d.settle() }
    const first = await f.run(), initial = f.selected(first.batch_id)
    assert.equal(initial.participants.length, 63); assert.equal(initial.unresolved.length, 1)
    f.upgrade()
    const newer = f.start("new-unresolved")
    const second = await f.run(), pinned = f.selected(second.batch_id)
    assert.deepEqual(pinned, initial)
    originals.push(f.record("earlier-unresolved", "settles after first page establishment")); earlier.settle()
    originals.push(f.record("new-unresolved", "new arrival also settles")); newer.settle()
    const batches = new Set<string>([first.batch_id, second.batch_id])
    let retired = false
    for (let n = 0; n < 20; n++) {
      const next = await f.run(8)
      if (next.batch_id) batches.add(next.batch_id)
      if (next.replayed) break
      const batch = f.readBatch(next.batch_id), participation = f.selected(next.batch_id)
      assert(participation.participants.length + participation.unresolved.length <= 64)
      if (!retired) { assert.deepEqual(participation, pinned); retired = batch.boundary.dispatch_from !== batch.boundary.dispatch_through }
      assert(n < 19, "did not converge")
    }
    assert(retired)
    const processed = [...batches].flatMap(id => f.readBatch(id).members.flatMap((m: any) => m.source_refs.map((s: any) => s.id)))
    assert.equal(new Set(processed).size, processed.length); assert.deepEqual(processed.sort(), originals.sort())
    assert.equal(f.automatic.incrementProgress("root", { limit: 1 }).state, "caught-up")
    console.log(JSON.stringify({ case: "legacy mixed page retains capacity; both old and new unresolved settle after establishment", status: "pass", processed: processed.length }))
  } finally { f.close() }
}

{
  const f = fixture()
  try {
    for (let n = 0; n < 64; n++) { const d = f.start("child-" + n); f.record("child-" + n, "source-" + n); d.settle() }
    let last: any
    for (let n = 0; n < 5; n++) { last = await f.run(1000); if (last.replayed) break }
    f.upgrade()
    for (let n = 0; n < 65; n++) f.start("late-unresolved-" + n)
    const retired = await f.run(1), batch = f.readBatch(retired.batch_id)
    assert.notEqual(batch.boundary.dispatch_from, batch.boundary.dispatch_through)
    assert.equal(f.selected(retired.batch_id).participants.length, 64)
    assert.equal(f.selected(retired.batch_id).unresolved.length, 0)
    await assert.rejects(() => f.run(1), /Engineering participant selection exceeds bound/)
    assert.equal(f.automatic.incrementProgress("root", { limit: 1 }).processing_block.reason, "current-participation-unavailable")
    console.log(JSON.stringify({ case: "legacy retirement defers but does not bypass actual later unresolved-capacity failure", status: "pass" }))
  } finally { f.close() }
}

for (const [name, implementation] of [["baseline", Baseline], ["candidate", Current]] as const) {
  const f = fixture()
  try {
    const p = f.start("initially-unresolved-parent")
    const descendants = [f.start("grandchild-a", "initially-unresolved-parent"), f.start("grandchild-b", "initially-unresolved-parent")]
    f.record("grandchild-a", "nested-a"); descendants[0]!.settle(); f.record("grandchild-b", "nested-b"); descendants[1]!.settle()
    for (let n = 0; n < 63; n++) { const d = f.start("child-" + n); f.record("child-" + n, "source-" + n); d.settle() }
    const first = await f.run(1)
    assert.equal(f.selected(first.batch_id).participants.length, 63)
    assert.equal(f.selected(first.batch_id).unresolved.length, 1)
    p.settle()
    f.upgrade(implementation)
    await f.run(8)
    console.log(JSON.stringify({ case: "legacy parent settlement exposes hidden descendant prefix over capacity", name, status: "pass" }))
  } catch (error) { console.log(JSON.stringify({ case: "legacy parent settlement exposes hidden descendant prefix over capacity", name, status: "fail", error: String(error) })) }
  finally { f.close() }
}
