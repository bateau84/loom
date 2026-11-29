import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Store } from "../src/store.js"
import { Learning } from "../src/learning.js"
import { INCREMENTAL_SCOPE, type IncrementReportBody } from "../src/automatic-learning.js"
import { canonical, digest } from "../src/model.js"

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "loom-participant-cursor-"))
  const open = () => {
    const action = new Database(join(directory, "action.sqlite")), derived = new Database(join(directory, "learning.sqlite"))
    const store = new Store(action), learning = new Learning(derived, store, action)
    return { action, derived, store, automatic: learning.automatic }
  }
  let state = open()
  const actor = { session_id: "engineering", agent: "coder" }
  const run = () => state.automatic.run(actor.session_id, async () => {}, new AbortController().signal,
    { incremental: true, max_sources: 1 })
  return {
    actor, run,
    get action() { return state.action },
    get derived() { return state.derived },
    get store() { return state.store },
    get automatic() { return state.automatic },
    start() {
      const dispatch = state.automatic.dispatches.begin(actor,
        { session_id: actor.session_id, message_id: "dispatch-message", call_id: "dispatch-call" }, actor.agent, digest("engineering work"))
      state.automatic.dispatches.bind(dispatch.dispatch_id, { id: "child", parentID: actor.session_id, agent: actor.agent })
      state.automatic.dispatches.prompt(dispatch.dispatch_id, "child", "child-input")
      return dispatch.dispatch_id
    },
    body(id: string) { return state.automatic.history.report(id, actor.session_id)!.body as IncrementReportBody },
    restart() { state.derived.close(); state.action.close(); state = open() },
    close() { state.derived.close(); state.action.close(); rmSync(directory, { recursive: true, force: true }) },
  }
}

test("an empty settled child interval commits cursor-only progress and repeated idle converges across restart", async () => {
  const f = fixture()
  try {
    const dispatchID = f.start()
    const root = f.store.record(f.actor, undefined, { kind: "result", statement: "Parent work advances the namespace during an empty child dispatch" })
    const settled = f.automatic.dispatches.settle("child", "child-input")!, through = settled.through!
    expect(through.ledger).toBeGreaterThan(settled.after.ledger)

    const first = await f.run(), firstReport = canonical(f.automatic.history.report(first.batch_id!, f.actor.session_id))
    expect(first.state).toBe("complete")
    expect(f.body(first.batch_id!).new_sources).toBe(1)
    expect(f.body(first.batch_id!).participant_through).toEqual([{ dispatch_id: dispatchID, through: settled.after, owner: 0 }])
    expect(f.automatic.incrementProgress(f.actor.session_id)).toMatchObject({ state: "pending" })

    f.restart()
    const advanced = await f.run()
    expect(advanced.state).toBe("complete")
    expect(advanced.replayed).not.toBe(true)
    expect(advanced.batch_id).not.toBe(first.batch_id)
    const body = f.body(advanced.batch_id!)
    expect(body.from).toEqual(body.through)
    expect(body).toMatchObject({ new_sources: 0, excluded_sources: 0, examined_sources: 0, observations: {},
      retained: { concerns: [], unfinished: [] }, objective_success: "not-assessed", previous: { batch_id: first.batch_id } })
    expect(body.participant_from).toEqual(f.body(first.batch_id!).participant_through)
    expect(body.participant_through).toEqual([{ dispatch_id: dispatchID, through, owner: 0 }])
    expect(body.participation!.participants[0]!.through).toEqual(through)
    const frozen = f.automatic.history.frozenIncrement(advanced.batch_id!, f.actor.session_id)
    expect(frozen.members.flatMap(member => member.source_refs)).toEqual([])
    expect(f.automatic.history.report(advanced.batch_id!, f.actor.session_id)!.source_refs).toEqual([])
    expect(f.automatic.incrementProgress(f.actor.session_id)).toMatchObject({ state: "caught-up", latest_successful_batch_id: advanced.batch_id })

    f.restart()
    const subjects = f.derived.query("SELECT COUNT(*) AS n FROM learning_subject_subjects").get()
    for (let index = 0; index < 5; index++)
      expect(await f.run()).toEqual({ state: "complete", batch_id: advanced.batch_id, replayed: true })
    expect(f.derived.query("SELECT COUNT(*) AS n FROM learning_subject_subjects").get()).toEqual(subjects)
    expect(f.automatic.history.listScope(f.actor.session_id, INCREMENTAL_SCOPE).items).toHaveLength(2)
    expect(canonical(f.automatic.history.report(first.batch_id!, f.actor.session_id))).toBe(firstReport)
    expect(f.action.query("SELECT id FROM ledger").all()).toEqual([{ id: root.id }])
    expect(f.automatic.incrementProgress(f.actor.session_id)).toMatchObject({ state: "caught-up", inference: { state: "unavailable" } })
  } finally { f.close() }
})
