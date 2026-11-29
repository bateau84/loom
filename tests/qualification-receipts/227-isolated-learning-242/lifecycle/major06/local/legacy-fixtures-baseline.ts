import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { INCREMENTAL_SCOPE, type IncrementReportBody } from "/workspace/scratch/0e657ed4be90/major06-review/baseline/src/automatic-learning.js"
import { Learning } from "/workspace/scratch/0e657ed4be90/major06-review/baseline/src/learning.js"
import { Store } from "/workspace/scratch/0e657ed4be90/major06-review/baseline/src/store.js"
import { canonical, digest } from "/workspace/scratch/0e657ed4be90/major06-review/baseline/src/model.js"

type Image = { path: string; bytes: number; sha256: string; sqlite_bytes: number; sqlite_sha256: string }
type Scenario = { name: string; state: "partial" | "complete"; originals: string[]; legacy_batch_ids: string[];
  latest_batch_id: string; participant_ids: string[]; previously_unresolved_id?: string; images: { ledger: Image; learning: Image } }
const directory = new URL("file:///workspace/scratch/0e657ed4be90/loom/tests/fixtures/legacy-participant-pages/")
const manifest = JSON.parse(readFileSync(new URL("manifest.json", directory), "utf8")) as {
  format: string; baseline: string; source_tree: string; actor: { session_id: string; agent: string }; scenarios: Scenario[];
}
const sha = (value: Uint8Array) => createHash("sha256").update(value).digest("hex")
function loadImage(image: Image) {
  const compressed = readFileSync(new URL(image.path, directory)), bytes = gunzipSync(compressed)
  expect(compressed.length).toBe(image.bytes); expect(sha(compressed)).toBe(image.sha256)
  expect(bytes.length).toBe(image.sqlite_bytes); expect(sha(bytes)).toBe(image.sqlite_sha256)
  return bytes
}

function fixture(scenario: Scenario) {
  const open = (ledgerImage: Uint8Array, learningImage: Uint8Array) => {
    const ledger = Database.deserialize(ledgerImage), derived = Database.deserialize(learningImage), store = new Store(ledger)
    return { ledger, derived, store, automatic: new Learning(derived, store, ledger).automatic }
  }
  let state = open(loadImage(scenario.images.ledger), loadImage(scenario.images.learning)), sequence = 0
  const actor = manifest.actor
  return { actor,
    get automatic() { return state.automatic },
    start(session: string) {
      const id = String(++sequence), dispatches = state.automatic.dispatches
      const dispatch = dispatches.begin(actor,
        { session_id: actor.session_id, message_id: "upgrade-parent-" + id, call_id: "upgrade-dispatch-" + id }, actor.agent, digest("upgrade-" + id))
      dispatches.bind(dispatch.dispatch_id, { id: session, parentID: actor.session_id, agent: actor.agent })
      dispatches.prompt(dispatch.dispatch_id, session, "upgrade-input-" + id)
      return { id: dispatch.dispatch_id, settle: () => dispatches.settle(session, "upgrade-input-" + id) }
    },
    record(session: string, statement: string) {
      return state.store.record({ ...actor, session_id: session }, undefined, { kind: "result", statement }).id
    },
    run(limit = 8) { return state.automatic.runIncrement(actor.session_id, async () => {}, new AbortController().signal, limit) },
    reopen() {
      const ledger = state.ledger.serialize(), derived = state.derived.serialize()
      state.derived.close(); state.ledger.close(); state = open(ledger, derived)
    },
    close() { state.derived.close(); state.ledger.close() },
  }
}

for (const name of ["settled-before-upgrade", "full-partial", "full-complete"])
  test("actual pre-pagination participant checkpoint continues after upgrade: " + name, async () => {
    expect(manifest.format).toBe("loom-legacy-participant-pages/v1")
    expect(manifest.baseline).toBe("4121dc6a6f95fc6525f8552a0464799dc9227c84")
    expect(manifest.source_tree).toBe("f4e6efd68a2d8a4399d5ade8830dab4a18e16e47")
    const scenario = manifest.scenarios.find(item => item.name === name)!, f = fixture(scenario), owner = f.actor.session_id
    try {
      const oldHead = f.automatic.history.frozenIncrement(scenario.latest_batch_id, owner)
      const oldSubject = f.automatic.subjects.read(String(oldHead.boundary.subject_id), owner)
      expect(oldHead.boundary.dispatch_from).toBeUndefined(); expect(oldHead.boundary.dispatch_through).toBeUndefined()
      expect(oldSubject.participation!.participants.map(item => item.dispatch_id)).toEqual(scenario.participant_ids)
      const body = f.automatic.history.report(scenario.latest_batch_id, owner)!.body as IncrementReportBody
      const incomplete = oldSubject.participation!.participants.some((item, index) => canonical(item.through) !== canonical(body.participant_through![index]!.through))
      expect(incomplete).toBe(scenario.state === "partial")
      const prior = scenario.legacy_batch_ids.map(id => ({ id,
        frozen: canonical(f.automatic.history.frozenIncrement(id, owner)), report: canonical(f.automatic.history.report(id, owner)) }))
      if (scenario.previously_unresolved_id) {
        expect(oldSubject.participation!.unresolved.map(item => item.dispatch_id)).toContain(scenario.previously_unresolved_id)
        expect(f.automatic.dispatches.read(scenario.previously_unresolved_id)).toMatchObject({ state: "settled" })
        expect(f.automatic.dispatches.read(scenario.previously_unresolved_id).settled_order).toBeUndefined()
      }

      const uncertain = scenario.previously_unresolved_id ? undefined : f.start("upgrade-uncertain")
      const excluded = uncertain ? f.record("upgrade-uncertain", "Uncertain input stays outside eligible evidence") : undefined
      if (uncertain) f.automatic.dispatches.uncertain(uncertain.id, "lost-native-input-acknowledgement")
      const originals = [...scenario.originals, f.record(owner, "Parent work after the version upgrade")]
      expect(f.automatic.incrementProgress(owner, { limit: 1 })).toMatchObject({ state: "pending", processing_block: null })
      const first = await f.run(1)
      expect(first.state).toBe("complete"); expect(first.replayed).not.toBe(true)
      const firstBatch = f.automatic.history.frozenIncrement(first.batch_id!, owner)
      const firstSubject = f.automatic.subjects.read(String(firstBatch.boundary.subject_id), owner)
      expect(firstBatch.boundary.dispatch_from).toBe(canonical({ order: 0, position: 0 }))
      expect(firstBatch.boundary.dispatch_through).toBeDefined()
      const expected = [...scenario.participant_ids, ...(scenario.previously_unresolved_id ? [scenario.previously_unresolved_id] : [])]
      expect(firstSubject.participation!.participants.map(item => item.dispatch_id).sort()).toEqual(expected.sort())
      if (uncertain) expect(firstSubject.participation!.unresolved.map(item => item.dispatch_id)).not.toContain(uncertain.id)
      if (scenario.previously_unresolved_id)
        expect(firstSubject.participation!.unresolved.map(item => item.dispatch_id)).not.toContain(scenario.previously_unresolved_id)
      if (scenario.state === "partial") expect(firstBatch.boundary.dispatch_through).toBe(firstBatch.boundary.dispatch_from)
      else expect(firstBatch.boundary.dispatch_through).not.toBe(firstBatch.boundary.dispatch_from)

      f.reopen()
      const later = f.start("upgrade-later-child")
      originals.push(f.record("upgrade-later-child", "Newly settled evidence after the first modern checkpoint"))
      expect(later.settle()?.state).toBe("settled")
      for (let index = 0; ; index++) {
        const result = await f.run()
        if (result.replayed) break
        expect(result.state).toBe("complete")
        if (index === 40) throw new Error("Legacy participant continuation did not converge")
      }
      originals.push(f.record(owner, "Further parent-only work after page retirement"))
      expect((await f.run()).state).toBe("complete")
      expect((await f.run()).replayed).toBe(true)
      const page = f.automatic.history.listScope(owner, INCREMENTAL_SCOPE, { direction: "asc", limit: 100 })
      expect(page.next_after).toBeNull()
      const selected = page.items.flatMap(batch => f.automatic.history.frozenIncrement(batch.id, owner).members
        .flatMap(member => member.source_refs.map(ref => ref.id)))
      expect(selected.sort()).toEqual(originals.sort())
      expect(new Set(selected).size).toBe(selected.length)
      if (excluded) expect(selected).not.toContain(excluded)
      for (const batch of page.items) {
        const subject = f.automatic.subjects.read(String(f.automatic.history.frozenIncrement(batch.id, owner).boundary.subject_id), owner)
        expect((subject.participation?.participants.length ?? 0) + (subject.participation?.unresolved.length ?? 0)).toBeLessThanOrEqual(64)
      }
      for (const saved of prior) {
        expect(canonical(f.automatic.history.frozenIncrement(saved.id, owner))).toBe(saved.frozen)
        expect(canonical(f.automatic.history.report(saved.id, owner))).toBe(saved.report)
      }
      expect(f.automatic.subjects.read(oldSubject.subject_id, owner)).toEqual(oldSubject)
      const final = f.automatic.history.incrementalHead(owner, INCREMENTAL_SCOPE, true)!
      expect((f.automatic.history.report(final.id, owner)!.body as IncrementReportBody).retained).toEqual(body.retained)
      expect(f.automatic.incrementProgress(owner, { limit: 1 })).toMatchObject({ state: "caught-up", processing_block: null })
    } finally { f.close() }
  }, 30000)
