import { expect, spyOn, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Learning } from "../src/learning.js"
import { Store } from "../src/store.js"
import { INCREMENTAL_SCOPE } from "../src/automatic-learning.js"
import type { EvaluationParticipation } from "../src/evaluation-subject.js"
import type { EvaluationSourceRef } from "../src/evaluation-store.js"
import { digest } from "../src/model.js"

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "loom-increment-grants-"))
  const actor = { session_id: "engineering", agent: "same-native-agent" }
  let ledger: Database, derived: Database, store: Store, learning: Learning, sequence = 0
  const open = () => {
    ledger = new Database(join(directory, "ledger.sqlite")); derived = new Database(join(directory, "learning.sqlite"))
    store = new Store(ledger); learning = new Learning(derived, store, ledger)
  }
  open()
  return {
    actor,
    get automatic() { return learning.automatic },
    record(session: string, kind: "result" | "concern", statement: string) {
      return store.record({ ...actor, session_id: session }, undefined, { kind, statement })
    },
    child(session: string, kind: "result" | "concern" = "concern") {
      const id = String(++sequence), owner = learning.automatic.dispatches
      const dispatch = owner.begin(actor, { session_id: actor.session_id, message_id: "parent-" + id, call_id: "dispatch-" + id }, actor.agent, digest(id))
      owner.bind(dispatch.dispatch_id, { id: session, parentID: actor.session_id, agent: actor.agent })
      owner.prompt(dispatch.dispatch_id, session, "input-" + id)
      const original = store.record({ ...actor, session_id: session }, undefined, { kind, statement: "Exact child source " + id })
      owner.settle(session, "input-" + id)
      return original
    },
    run(authorize: (participation?: EvaluationParticipation, sources?: readonly EvaluationSourceRef[]) => Promise<void> = async () => {}, signal = new AbortController().signal) {
      return learning.automatic.runIncrement(actor.session_id, authorize, signal, 1000)
    },
    restart() { derived.close(); ledger.close(); open() },
    close() { derived.close(); ledger.close(); rmSync(directory, { recursive: true, force: true }) },
  }
}

test("inherited child dependencies are authorized before a new increment hydrates a retained report", async () => {
  const f = fixture()
  try {
    const concern = f.child("earlier-child"), first = await f.run()
    f.record(f.actor.session_id, "result", "Later parent-only work")
    f.restart()
    const resolve = spyOn(f.automatic.sources, "resolve"), report = spyOn(f.automatic.history, "report")
    await expect(f.run(async (_participation, sources) => {
      if (sources?.some(ref => ref.id === concern.id)) throw new Error("Retained child source revoked")
    })).rejects.toThrow("Retained child source revoked")
    expect(resolve).not.toHaveBeenCalled(); expect(report).not.toHaveBeenCalled()
    resolve.mockRestore(); report.mockRestore()
    expect(f.automatic.history.incrementalHead(f.actor.session_id, INCREMENTAL_SCOPE, true)!.id).toBe(first.batch_id!)
    const admitted: string[] = []
    const next = await f.run(async (_participation, sources) => { admitted.push(...(sources ?? []).map(ref => ref.id)) })
    expect(next.state).toBe("complete"); expect(admitted).toContain(concern.id)
    expect((f.automatic.history.report(next.batch_id!, f.actor.session_id)!.body as any).retained.concerns[0].source.id).toBe(concern.id)
  } finally { f.close() }
})

test("frozen recovery reauthorizes retained child sources without importing a later unrelated participant", async () => {
  const f = fixture()
  try {
    const concern = f.child("earlier-child"), first = await f.run()
    f.record(f.actor.session_id, "result", "Parent work frozen for recovery")
    const controller = new AbortController(), original = f.automatic.history.checkpoint.bind(f.automatic.history)
    let checkpointed = false
    const checkpoint = spyOn(f.automatic.history, "checkpoint").mockImplementation((...args) => {
      const result = original(...args); checkpointed = true; return result
    })
    await expect(f.run(async () => { if (checkpointed) controller.abort(new Error("Cancel before publication")) }, controller.signal))
      .rejects.toThrow("Cancel before publication")
    checkpoint.mockRestore()
    const pending = f.automatic.history.incrementalHead(f.actor.session_id, INCREMENTAL_SCOPE)!
    expect(pending.published_state).toBe("pending")
    f.child("later-denied-child", "result"); f.restart()
    const resolve = spyOn(f.automatic.sources, "resolve"), report = spyOn(f.automatic.history, "report")
    await expect(f.run(async (_participation, sources) => {
      if (sources?.some(ref => ref.id === concern.id)) throw new Error("Retained recovery source revoked")
    })).rejects.toThrow("Retained recovery source revoked")
    expect(resolve).not.toHaveBeenCalled(); expect(report).not.toHaveBeenCalled()
    resolve.mockRestore(); report.mockRestore()
    expect(f.automatic.history.incrementalHead(f.actor.session_id, INCREMENTAL_SCOPE, true)!.id).toBe(first.batch_id!)
    const admitted: string[] = []
    const resumed = await f.run(async (participation, sources) => {
      if (participation?.participants.some(item => item.session_id === "later-denied-child")
        || sources?.some(ref => ref.session_id === "later-denied-child")) throw new Error("Later child denied")
      admitted.push(...(sources ?? []).map(ref => ref.id))
    })
    expect(resumed).toMatchObject({ state: "complete", batch_id: pending.id })
    expect(admitted).toContain(concern.id)
  } finally { f.close() }
})

test("revocation of an inherited finding at publication preserves the previous successful checkpoint", async () => {
  const f = fixture()
  try {
    const concern = f.child("earlier-child"), first = await f.run()
    f.record(f.actor.session_id, "result", "New bounded engineering work")
    const original = f.automatic.history.checkpoint.bind(f.automatic.history)
    let revoked = false
    const checkpoint = spyOn(f.automatic.history, "checkpoint").mockImplementation((...args) => {
      const result = original(...args); revoked = true; return result
    })
    await expect(f.run(async (_participation, sources) => {
      if (revoked && sources?.some(ref => ref.id === concern.id)) throw new Error("Inherited publication authority revoked")
    })).rejects.toThrow("Inherited publication authority revoked")
    checkpoint.mockRestore()
    expect(f.automatic.history.incrementalHead(f.actor.session_id, INCREMENTAL_SCOPE, true)!.id).toBe(first.batch_id!)
    expect(f.automatic.history.incrementalHead(f.actor.session_id, INCREMENTAL_SCOPE)!.published_state).toBe("pending")
    expect((await f.run()).state).toBe("complete")
  } finally { f.close() }
})
