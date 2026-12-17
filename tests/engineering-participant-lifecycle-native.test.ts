import { expect, spyOn, test } from "bun:test"
import { Database } from "bun:sqlite"
import { AutomaticLearning, INCREMENTAL_SCOPE, type IncrementReportBody } from "../src/automatic-learning.js"
import { Learning } from "../src/learning.js"
import { Store } from "../src/store.js"
import { canonical, digest } from "../src/model.js"

function fixture() {
  const action = new Database(":memory:"), derived = new Database(":memory:"), store = new Store(action)
  const learning = new Learning(derived, store, action), automatic = learning.automatic
  const actor = { session_id: "root", agent: "engineer" }
  let sequence = 0
  const start = (child: string, parent = actor.session_id) => {
    const id = String(++sequence), dispatch = automatic.dispatches.begin({ ...actor, session_id: parent },
      { session_id: parent, message_id: "message-" + id, call_id: "call-" + id }, actor.agent, digest(id))
    automatic.dispatches.bind(dispatch.dispatch_id, { id: child, parentID: parent, agent: actor.agent })
    automatic.dispatches.prompt(dispatch.dispatch_id, child, "input-" + id)
    return { id: dispatch.dispatch_id, settle: () => automatic.dispatches.settle(child, "input-" + id) }
  }
  const record = (session: string, statement: string, concern = false) =>
    store.record({ ...actor, session_id: session }, undefined, { kind: concern ? "concern" : "result", statement })
  const run = (engine = automatic, limit = 128) => engine.runIncrement(actor.session_id, async () => {}, new AbortController().signal, limit)
  const drain = async (engine = automatic, limit = 128) => {
    const batches = new Set<string>()
    for (let index = 0; index < 100; index++) {
      const result = await run(engine, limit)
      if (result.batch_id) batches.add(result.batch_id)
      if (result.replayed || result.state === "empty") return [...batches]
    }
    throw new Error("Participant continuation did not converge")
  }
  return { action, derived, store, learning, automatic, actor, start, record, run, drain,
    close() { derived.close(); action.close() } }
}

test("completed dispatch pages continue past 64 lifetime participants and preserve earlier checkpoint identities", async () => {
  const f = fixture()
  try {
    const originals: string[] = []
    for (let index = 0; index < 64; index++) {
      const dispatch = f.start("child-" + index)
      originals.push(f.record("child-" + index, "Owned source " + index, index === 0).id)
      dispatch.settle()
    }
    await f.drain()
    const firstID = f.automatic.history.incrementalHead("root", INCREMENTAL_SCOPE, true)!.id
    const frozen = canonical(f.automatic.history.frozenIncrement(firstID, "root"))
    const firstReport = canonical(f.automatic.history.report(firstID, "root"))
    const subject = f.automatic.subjects.read(String(f.automatic.history.frozenIncrement(firstID, "root").boundary.subject_id), "root")
    const dispatch = f.start("child-64")
    const later = f.record("child-64", "The sixty-fifth distinct owned child")
    dispatch.settle()
    const resumed = new AutomaticLearning(f.derived, f.store, f.action)
    const batches = await f.drain(resumed)
    const parent = f.record("root", "Parent-only work after the lifetime participant threshold")
    batches.push(...await f.drain(resumed))
    const selected = [...new Set([firstID, ...batches])].flatMap(id => resumed.history.frozenIncrement(id, "root").members.flatMap(member => member.source_refs.map(ref => ref.id)))
    expect(selected.sort()).toEqual([...originals, later.id, parent.id].sort())
    expect(new Set(selected).size).toBe(selected.length)
    expect(canonical(resumed.history.frozenIncrement(firstID, "root"))).toBe(frozen)
    expect(canonical(resumed.history.report(firstID, "root"))).toBe(firstReport)
    expect(resumed.subjects.read(subject.subject_id, "root")).toEqual(subject)
    const latest = resumed.history.incrementalHead("root", INCREMENTAL_SCOPE, true)!
    const report = resumed.history.report(latest.id, "root")!.body as IncrementReportBody
    expect(report.retained.concerns.map(item => item.source.id)).toEqual([originals[0]!])
    expect(resumed.incrementProgress("root", { limit: 1 })).toMatchObject({ state: "caught-up", latest_successful_batch_id: latest.id })
    const firstSequence = resumed.history.get(firstID, "root").sequence
    const earlier = resumed.incrementProgress("root", { before: firstSequence + 1, limit: 1 })
    expect(earlier.items).toHaveLength(1)
    expect(earlier.items[0]!.batch.id).toBe(firstID)
    expect(earlier.items[0]!.report!.participation!.participants).toHaveLength(64)
    expect(earlier.items[0]!.inspect).toEqual({ operation: "learning-report", batch_id: firstID })
  } finally { f.close() }
})

test("an actual current participant-capacity error leaves published progress inspectable", async () => {
  const f = fixture()
  try {
    const original = f.record("root", "Published root finding remains inspectable", true)
    await f.drain()
    const committed = f.automatic.history.incrementalHead("root", INCREMENTAL_SCOPE, true)!
    const report = canonical(f.automatic.history.report(committed.id, "root"))
    for (let index = 0; index < 65; index++) f.start("unfinished-" + index)
    const progress = f.automatic.incrementProgress("root", { limit: 1 })
    expect(progress).toMatchObject({ state: "blocked", latest_successful_batch_id: committed.id,
      processing_block: { reason: "current-participation-unavailable" } })
    expect(progress.processing_block).toHaveProperty("detail", "Engineering participant selection exceeds bound")
    expect(progress.items[0]!.batch.id).toBe(committed.id)
    expect(progress.items[0]!.report!.retained.concerns[0]!.source.id).toBe(original.id)
    expect(canonical(f.automatic.history.report(committed.id, "root"))).toBe(report)
  } finally { f.close() }
})

test("an unfinished full dispatch page keeps its membership and current grants while later participation waits", async () => {
  const f = fixture()
  try {
    const originals: string[] = []
    for (let index = 0; index < 64; index++) {
      const dispatch = f.start("child-" + index)
      originals.push(f.record("child-" + index, "Original selected child work " + index, index === 0).id)
      dispatch.settle()
    }
    const first = await f.run(f.automatic, 1)
    const firstBatch = f.automatic.history.frozenIncrement(first.batch_id!, "root")
    const firstSubject = f.automatic.subjects.read(String(firstBatch.boundary.subject_id), "root")
    const oldReport = canonical(f.automatic.history.report(first.batch_id!, "root"))
    expect(firstSubject.participation!.participants).toHaveLength(64)
    expect(firstBatch.boundary.dispatch_through).toBe(firstBatch.boundary.dispatch_from)

    const uncertain = f.start("uncertain-child")
    const unknown = f.record("uncertain-child", "Uncertain work remains outside the selected originals")
    f.automatic.dispatches.uncertain(uncertain.id, "Native acknowledgement is unavailable")
    const parent = f.record("root", "Parent work continues while the committed child page is unfinished")
    const later = f.start("later-child"), laterOriginal = f.record("later-child", "Later settled child belongs to another page")
    later.settle()

    expect(f.automatic.incrementProgress("root", { limit: 1 })).toMatchObject({ state: "pending", processing_block: null })
    const resolve = spyOn(f.automatic.sources, "resolve"), report = spyOn(f.automatic.history, "report")
    try {
      await expect(f.automatic.runIncrement("root", async participation => {
        if (participation?.participants.some(item => item.session_id === "child-63"))
          throw new Error("Current participant permission denied")
      }, new AbortController().signal, 8)).rejects.toThrow("Current participant permission denied")
      expect(resolve).not.toHaveBeenCalled(); expect(report).not.toHaveBeenCalled()
    } finally { resolve.mockRestore(); report.mockRestore() }
    expect(f.automatic.history.incrementalHead("root", INCREMENTAL_SCOPE, true)!.id).toBe(first.batch_id!)

    const admitted: string[][] = []
    const next = await f.automatic.runIncrement("root", async (participation, sources) => {
      if (participation) admitted.push(participation.participants.map(item => item.dispatch_id))
      expect(sources?.some(ref => ref.session_id === "uncertain-child" || ref.session_id === "later-child") ?? false).toBe(false)
    }, new AbortController().signal, 8)
    expect(next.state).toBe("complete")
    expect(admitted.length).toBeGreaterThan(0)
    for (const ids of admitted) expect(ids).toEqual(firstSubject.participation!.participants.map(item => item.dispatch_id))
    const batches = [...new Set([first.batch_id!, next.batch_id!, ...await f.drain(f.automatic, 8)])]
    let retired = false
    for (const id of batches) {
      const batch = f.automatic.history.frozenIncrement(id, "root")
      const subject = f.automatic.subjects.read(String(batch.boundary.subject_id), "root")
      const participation = subject.participation!
      expect(participation.participants.length + participation.unresolved.length).toBeLessThanOrEqual(64)
      if (!retired) {
        expect(participation).toEqual(firstSubject.participation!)
        retired = batch.boundary.dispatch_through !== batch.boundary.dispatch_from
      }
    }
    expect(retired).toBe(true)
    const selected = batches.flatMap(id => f.automatic.history.frozenIncrement(id, "root").members.flatMap(member => member.source_refs.map(ref => ref.id)))
    expect(selected.sort()).toEqual([...originals, parent.id, laterOriginal.id].sort())
    expect(new Set(selected).size).toBe(selected.length)
    expect(selected).not.toContain(unknown.id)
    expect(canonical(f.automatic.history.report(first.batch_id!, "root"))).toBe(oldReport)
    expect(f.automatic.incrementProgress("root", { limit: 1 })).toMatchObject({ state: "caught-up", processing_block: null })
  } finally { f.close() }
})

test("a checkpoint containing only unresolved participation observes its later settlement", async () => {
  const f = fixture()
  try {
    const dispatch = f.start("running-child")
    const parent = f.record("root", "Parent work while a child is running")
    const first = await f.run(f.automatic, 1)
    const before = f.automatic.history.frozenIncrement(first.batch_id!, "root")
    expect(f.automatic.subjects.read(String(before.boundary.subject_id), "root").participation).toMatchObject({
      participants: [], unresolved: [{ dispatch_id: dispatch.id }],
    })
    const child = f.record("running-child", "Child source becomes eligible after settlement")
    dispatch.settle()
    const batches = [...new Set([first.batch_id!, ...await f.drain()])]
    expect(batches.flatMap(id => f.automatic.history.frozenIncrement(id, "root").members.flatMap(member => member.source_refs.map(ref => ref.id))).sort())
      .toEqual([parent.id, child.id].sort())
    expect(f.automatic.incrementProgress("root", { limit: 1 }).state).toBe("caught-up")
  } finally { f.close() }
})

test("a settled parent with 260 descendants drains bounded pages with exact committed ancestor context", async () => {
  const f = fixture()
  try {
    const parent = f.start("parent"), own = f.record("parent", "Parent engineering original")
    const originals = [own.id]
    for (let index = 0; index < 260; index++) {
      const session = "grandchild-" + index, child = f.start(session, "parent")
      originals.push(f.record(session, "Nested source " + index).id)
      child.settle()
    }
    expect(parent.settle()?.state).toBe("settled")
    const resumed = new AutomaticLearning(f.derived, f.store, f.action), batches = await f.drain(resumed)
    const selected = batches.flatMap(id => resumed.history.frozenIncrement(id, "root").members.flatMap(member => member.source_refs.map(ref => ref.id)))
    expect(selected.sort()).toEqual(originals.sort())
    expect(new Set(selected).size).toBe(selected.length)
    expect(batches.length).toBeGreaterThan(4)
    for (const [index, id] of batches.entries()) {
      const body = resumed.history.report(id, "root")!.body as IncrementReportBody
      expect(body.participation!.participants.length + body.participation!.unresolved.length).toBeLessThanOrEqual(64)
      const context = body.participation!.participants.find(item => item.dispatch_id === parent.id)!
      expect(context).toBeDefined()
      expect(body.participation!.participants.filter(item => item.dispatch_id !== parent.id).every(item => item.parent_dispatch_id === parent.id)).toBe(true)
      if (index) expect(body.participant_from!.find(item => item.dispatch_id === parent.id)!.through).toEqual(context.through)
    }
    expect(resumed.incrementProgress("root", { limit: 1 }).state).toBe("caught-up")
  } finally { f.close() }
}, 10000)

test("more than 256 reused bindings preserve exact source eligibility, child frontier and new admission", async () => {
  const f = fixture()
  try {
    const outside = f.record("reused", "Unowned source before the first input"), originals: string[] = []
    for (let index = 0; index < 260; index++) {
      const dispatch = f.start("reused")
      originals.push(f.record("reused", "Separate owned input " + index).id)
      expect(dispatch.settle()?.state).toBe("settled")
    }
    const final = f.automatic.sources.captureFrontier("reused")
    expect(final.ledger).toBeGreaterThan(260)
    expect(f.automatic.dispatches.sourceEligible({ kind: "native-message", id: "input-1", session_id: "reused", required: true })).toBe(true)
    expect(f.automatic.dispatches.sourceEligible({ kind: "native-message", id: "input-260", session_id: "reused", required: true })).toBe(true)
    const batches = await f.drain()
    const selected = batches.flatMap(id => f.automatic.history.frozenIncrement(id, "root").members.flatMap(member => member.source_refs.map(ref => ref.id)))
    expect(selected.sort()).toEqual(originals.sort())
    expect(selected).not.toContain(outside.id)
    expect(new Set(selected).size).toBe(selected.length)
    const next = f.start("reused")
    f.record("reused", "In-flight input stays outside the settled source frontier")
    expect(f.automatic.sources.captureFrontier("reused")).toEqual(final)
    expect(next.settle()?.state).toBe("settled")
    await f.drain()
    const parent = f.record("root", "Parent work after 261 reused inputs")
    const after = await f.drain()
    expect(after.flatMap(id => f.automatic.history.frozenIncrement(id, "root").members.flatMap(member => member.source_refs.map(ref => ref.id)))).toEqual([parent.id])
    expect(f.automatic.incrementProgress("root", { limit: 1 }).state).toBe("caught-up")
  } finally { f.close() }
})
