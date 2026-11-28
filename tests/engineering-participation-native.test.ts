import { expect, spyOn, test } from "bun:test"
import { Database } from "bun:sqlite"
import { Store } from "../src/store.js"
import { Learning } from "../src/learning.js"
import { AutomaticLearning, INCREMENTAL_SCOPE } from "../src/automatic-learning.js"
import { canonical, digest } from "../src/model.js"
import type { EngineeringHistoryQuery } from "../src/engineering-history.js"
import type { EvaluationParticipation, EvaluationSubject } from "../src/evaluation-subject.js"
import { compatibleRetrospectiveContext } from "../src/retrospective-contract.js"
import { subjectSelection, type RetrospectiveHistory, type RetrospectiveSourceResolver } from "../src/retrospective-populations.js"

function fixture() {
  const action = new Database(":memory:"), derived = new Database(":memory:"), store = new Store(action), learning = new Learning(derived, store, action)
  const automatic = learning.automatic, source = automatic.sources, dispatches = automatic.dispatches
  const actor = { session_id: "engineering", agent: "same-native-agent" }
  let sequence = 0
  const start = (parent: string, child: string) => {
    const id = String(++sequence), invocation = { session_id: parent, message_id: "message-" + id, call_id: "outer-shared-call" }
    const dispatch = dispatches.begin({ session_id: parent, agent: actor.agent }, invocation, actor.agent, digest("work-" + id))
    dispatches.bind(dispatch.dispatch_id, { id: child, parentID: parent, agent: actor.agent })
    dispatches.prompt(dispatch.dispatch_id, child, "input-" + id)
    return { id: dispatch.dispatch_id, child, input: "input-" + id, settle: () => dispatches.settle(child, "input-" + id) }
  }
  const record = (session: string, statement: string) => store.record({ session_id: session, agent: actor.agent }, undefined, { kind: "result", statement })
  const ref = (session: string, id: string) => source.retrospectiveOriginal("ledger-record", id, session, actor.session_id)!.ref
  const resolver: RetrospectiveSourceResolver = async request => {
    const original = source.retrospectiveOriginal(request.source.kind, request.source.id, request.source.session_id!, request.recipient_session_id)
    return { ...request, ...(original ? { status: "available" as const, source: original.ref, value: original.value } : { status: "missing" as const }) }
  }
  const history = (subject: EvaluationSubject): RetrospectiveHistory => {
    const frontier = subject.through, query: EngineeringHistoryQuery = { session_id: actor.session_id, through: frontier.ledger, limit: 20,
      owner_boundary: { objective_links: frontier.objective_links, review_requests: frontier.review_requests, review_relationships: frontier.review_relationships } }
    const objectives = learning.objectives.historySnapshot({ session_id: actor.session_id, ledger_through: frontier.ledger, link_through: frontier.objective_links })
    const reviews = store.reviews.historySnapshot(actor, { session_id: actor.session_id, through: frontier.ledger,
      request_through: frontier.review_requests, relationship_through: frontier.review_relationships })
    const owners = { objectives, reviews, boundary: query.owner_boundary!, version: digest({ objectives: objectives.content_digest, reviews: reviews.content_digest }) }
    query.owner_version = owners.version
    return { query, owners, view: store.engineeringHistory.read(query, owners), contributors: [actor.session_id,
      ...new Set(subject.participation?.participants.map(item => item.session_id) ?? [])] }
  }
  const settle = async (engine = automatic, session = actor.session_id, max = 2) => {
    const batches = new Set<string>()
    for (let i = 0; i < 100; i++) {
      const result = await engine.run(session, async () => {}, new AbortController().signal, { incremental: true, max_sources: max })
      if (result.batch_id) batches.add(result.batch_id)
      if (result.replayed || result.state === "empty") return [...batches]
    }
    throw new Error("Participant cursor failed to converge")
  }
  return { action, derived, store, learning, automatic, source, dispatches, actor, start, record, ref, resolver, history, settle,
    subject: () => automatic.subjects.establish(actor, { target: { kind: "session", id: actor.session_id }, question: "Assess this engineering trajectory" }),
    close() { derived.close(); action.close() } }
}

test("a frozen Session population includes exact siblings and grandchild while excluding earlier reuse and later children", async () => {
  const f = fixture()
  try {
    const old = f.record("child", "Other goal before this dispatch"), root = f.record("engineering", "Current engineering goal")
    const child = f.start("engineering", "child"), sibling = f.start("engineering", "sibling")
    const first = f.record("child", "Investigation"), second = f.record("sibling", "Independent check")
    const grand = f.start("child", "grandchild"), third = f.record("grandchild", "Nested verification")
    grand.settle(); child.settle(); sibling.settle()
    const subject = f.subject(), original = canonical(subject)
    const preview = await f.learning.populations.preview(f.actor, subjectSelection(subject, f.history(subject).owners.version), f.history(subject), f.resolver)
    const population = f.automatic.history.freezeRetrospective(f.actor, preview)
    expect(population.manifest.members.map(item => item.source.id).sort()).toEqual([root.id, first.id, second.id, third.id].sort())
    expect(population.manifest.contributors.sort()).toEqual(["engineering", "child", "sibling", "grandchild"].sort())
    expect(population.manifest.members.some(item => item.source.id === old.id)).toBe(false)
    const reuse = f.start("engineering", "child"), later = f.record("child", "Different later dispatch"); reuse.settle()
    const lateChild = f.start("engineering", "late-child"); f.record("late-child", "Late child"); lateChild.settle()
    f.record("engineering", "Concurrent parent append")
    const repeat = await f.learning.populations.preview(f.actor, subjectSelection(subject, f.history(subject).owners.version), f.history(subject), f.resolver)
    expect(canonical(repeat)).toBe(canonical(preview))
    expect(canonical(f.automatic.subjects.read(subject.subject_id, f.actor.session_id))).toBe(original)
    expect(() => f.learning.populations.fromSources(subject, [f.ref("child", later.id)])).toThrow("subject")
    for (const member of population.manifest.members)
      expect((await f.learning.populations.resolve(f.actor, member, f.resolver)).status).toBe("available")
    expect(f.action.query("SELECT COUNT(*) AS n FROM actions").get()).toEqual({ n: 0 })
    expect(f.derived.query("SELECT COUNT(*) AS n FROM learning_objectives").get()).toEqual({ n: 0 })
  } finally { f.close() }
})

test("settlement admits child positions behind an already committed parent cursor exactly once", async () => {
  const f = fixture()
  try {
    const child = f.start("engineering", "child"), original = f.record("child", "Earlier child finding")
    f.record("engineering", "Parent continued while child ran")
    await f.settle()
    const before = f.automatic.history.incrementalHead("engineering", INCREMENTAL_SCOPE, true)!
    expect(Number(before.boundary.through_ledger)).toBeGreaterThan(Number(f.ref("child", original.id).revision))
    expect((f.automatic.history.report(before.id, "engineering")!.body as any).participation.unresolved).toHaveLength(1)
    child.settle()
    const batches = await f.settle(undefined, undefined, 1)
    const originals = batches.flatMap(id => f.automatic.history.frozenIncrement(id, "engineering").members.flatMap(member => member.source_refs))
    expect(originals.filter(ref => ref.id === original.id)).toHaveLength(1)
    const resumed = new AutomaticLearning(f.derived, f.store, f.action)
    const last = f.automatic.history.incrementalHead("engineering", INCREMENTAL_SCOPE, true)!.id
    expect(await resumed.run("engineering", async () => {}, new AbortController().signal, { incremental: true }))
      .toMatchObject({ state: "complete", batch_id: last, replayed: true })
  } finally { f.close() }
})

test("progress remains pending until each eligible participating dispatch reaches its own boundary", async () => {
  const f = fixture()
  try {
    f.record("engineering", "Root work completed before child findings")
    const child = f.start("engineering", "child")
    f.record("child", "First engineering finding")
    f.record("child", "Second engineering finding")
    child.settle()
    const first = await f.automatic.run("engineering", async () => {}, new AbortController().signal,
      { incremental: true, max_sources: 1 })
    expect(first.state).toBe("complete")
    const partial = f.automatic.incrementProgress("engineering")
    expect(partial.committed).toEqual(partial.observed)
    expect(partial.state).toBe("pending")
    await f.settle()
    expect(f.automatic.incrementProgress("engineering").state).toBe("caught-up")

    const next = f.start("engineering", "child")
    f.record("child", "Reused child contributes a later correction")
    next.settle()
    const continuation = f.automatic.incrementProgress("engineering")
    expect(continuation.committed).toEqual(continuation.observed)
    expect(continuation.state).toBe("pending")
    await f.settle()
    expect(f.automatic.incrementProgress("engineering").state).toBe("caught-up")
    f.record("unrelated-session", "Unrelated evidence does not create progress for this subject")
    expect(f.automatic.incrementProgress("engineering").state).toBe("caught-up")
  } finally { f.close() }
})

test("active and off-route child records cannot advance its cursor past a later settled owned input", async () => {
  const f = fixture()
  try {
    const child = f.start("engineering", "child"), first = f.record("child", "Owned engineering in flight")
    expect(f.source.captureFrontier("child").ledger).toBe(0)
    expect(await f.automatic.run("child", async () => {}, new AbortController().signal, { incremental: true })).toMatchObject({ state: "empty" })
    child.settle()
    let batches = await f.settle(undefined, "child")
    expect(batches.flatMap(id => f.automatic.history.frozenIncrement(id, "child").members.flatMap(member => member.source_refs)).some(ref => ref.id === first.id)).toBe(true)
    const offRoute = f.record("child", "Unestablished work between dispatches")
    const next = f.start("engineering", "child"), later = f.record("child", "Next distinct engineering dispatch")
    await f.settle(undefined, "child")
    next.settle(); batches = await f.settle(undefined, "child")
    const refs = batches.flatMap(id => f.automatic.history.frozenIncrement(id, "child").members.flatMap(member => member.source_refs))
    expect(refs.some(ref => ref.id === later.id)).toBe(true)
    expect(refs.some(ref => ref.id === offRoute.id)).toBe(false)
  } finally { f.close() }
})

test("participant authorization precedes child hydration and cancellation leaves successful cursors intact", async () => {
  const f = fixture()
  try {
    f.record("engineering", "Root work")
    await f.settle()
    const before = f.automatic.history.incrementalHead("engineering", INCREMENTAL_SCOPE, true)!
    const child = f.start("engineering", "child"); f.record("child", "Restricted child source"); child.settle()
    const selection = spyOn(f.source, "selectIncrement")
    await expect(f.automatic.run("engineering", async participation => {
      if (participation?.participants.some(item => item.session_id === "child")) throw new Error("child denied")
    }, new AbortController().signal, { incremental: true })).rejects.toThrow("child denied")
    expect(selection).not.toHaveBeenCalled(); selection.mockRestore()
    const controller = new AbortController()
    await expect(f.automatic.run("engineering", async participation => {
      if (participation?.participants.length) controller.abort(new Error("cancel bounded source admission"))
    }, controller.signal, { incremental: true })).rejects.toThrow("cancel bounded source admission")
    expect(f.automatic.history.incrementalHead("engineering", INCREMENTAL_SCOPE, true)!.id).toBe(before.id)
    await f.settle()
    expect(f.automatic.history.incrementalHead("engineering", INCREMENTAL_SCOPE, true)!.id).not.toBe(before.id)
  } finally { f.close() }
})

test("failed participant source retrieval yields no successful preview prefix or rewritten frozen membership", async () => {
  const f = fixture()
  try {
    f.record("engineering", "Root work")
    const child = f.start("engineering", "child"), first = f.record("child", "Retained original"); child.settle()
    const subject = f.subject(), history = f.history(subject), selection = subjectSelection(subject, history.owners.version)
    const preview = await f.learning.populations.preview(f.actor, selection, history, f.resolver)
    const population = f.automatic.history.freezeRetrospective(f.actor, preview), original = canonical(population)
    const failed: RetrospectiveSourceResolver = async request => request.source.id === first.id ? { ...request, status: "missing" } : f.resolver(request)
    await expect(f.learning.populations.preview(f.actor, selection, history, failed)).rejects.toThrow("participant original unavailable")
    expect(canonical(f.automatic.history.retrospectivePopulation(population.population_id, "engineering"))).toBe(original)
    expect((await f.learning.populations.resolve(f.actor, population.manifest.members.find(item => item.source.id === first.id)!, failed)).status).toBe("missing")
  } finally { f.close() }
})

test("a committed participant publication survives lost acknowledgement without a duplicate source checkpoint", async () => {
  const f = fixture()
  try {
    const child = f.start("engineering", "child"), original = f.record("child", "Single eligible child record"); child.settle()
    const publish = f.automatic.history.publish.bind(f.automatic.history)
    const lost = spyOn(f.automatic.history, "publish").mockImplementation((claim, input) => { publish(claim, input); throw new Error("lost publication ack") })
    await expect(f.automatic.run("engineering", async () => {}, new AbortController().signal, { incremental: true })).rejects.toThrow("lost publication ack")
    lost.mockRestore()
    const head = f.automatic.history.incrementalHead("engineering", INCREMENTAL_SCOPE, true)!
    expect(await f.automatic.run("engineering", async () => {}, new AbortController().signal, { incremental: true }))
      .toMatchObject({ state: "complete", batch_id: head.id, replayed: true })
    expect(f.automatic.history.frozenIncrement(head.id, "engineering").members.flatMap(member => member.source_refs).filter(ref => ref.id === original.id)).toHaveLength(1)
  } finally { f.close() }
})

test("a frozen pending increment retries its authorized participants without importing a later denied child", async () => {
  const f = fixture()
  try {
    const first = f.start("engineering", "selected-child"); f.record("selected-child", "Frozen selected evidence"); first.settle()
    const controller = new AbortController(), checkpoint = f.automatic.history.checkpoint.bind(f.automatic.history)
    let processed = false
    const observed = spyOn(f.automatic.history, "checkpoint").mockImplementation((...args) => {
      const result = checkpoint(...args); processed = true; return result
    })
    await expect(f.automatic.run("engineering", async () => {
      if (processed) controller.abort(new Error("cancel before publication"))
    }, controller.signal, { incremental: true })).rejects.toThrow("cancel before publication")
    observed.mockRestore()
    const pending = f.automatic.history.incrementalHead("engineering", INCREMENTAL_SCOPE)!
    expect(pending.published_state).toBe("pending")
    const frozen = f.automatic.history.frozenIncrement(pending.id, "engineering")
    const subject = f.automatic.subjects.read(String(frozen.boundary.subject_id), "engineering")
    const later = f.start("engineering", "denied-later-child"); f.record("denied-later-child", "Later restricted evidence"); later.settle()
    f.record("selected-child", "Selected child appended after the frozen cutoff")
    const authorized: string[][] = []
    const authorize = async (participation?: EvaluationParticipation) => {
      authorized.push(participation?.participants.map(item => item.session_id) ?? [])
      if (participation?.participants.some(item => item.session_id === "denied-later-child")) throw new Error("Later child denied")
    }
    const result = await f.automatic.run("engineering", authorize, new AbortController().signal, { incremental: true })
    expect(result).toMatchObject({ state: "complete", batch_id: pending.id })
    expect([...new Set(authorized.flat())]).toEqual(["selected-child"])
    expect(f.automatic.history.frozenIncrement(pending.id, "engineering")).toEqual({ ...frozen, published_state: "complete" })
    expect(f.automatic.subjects.read(subject.subject_id, "engineering")).toEqual(subject)
    const report = f.automatic.history.report(pending.id, "engineering")!
    expect(report.source_refs.map(ref => ref.session_id)).toEqual(["selected-child"])
    await expect(f.automatic.run("engineering", authorize, new AbortController().signal, { incremental: true }))
      .rejects.toThrow("Later child denied")
    expect(f.automatic.history.incrementalHead("engineering", INCREMENTAL_SCOPE))
      .toMatchObject({ id: pending.id, published_state: "complete" })
  } finally { f.close() }
})

test("restart completes a bounded root-only frozen increment before authorizing new participants", async () => {
  const f = fixture()
  try {
    const originals = Array.from({ length: 700 }, (_, index) => f.record("engineering", "Frozen engineering source " + index))
    const first = await f.automatic.runIncrement("engineering", async () => {}, new AbortController().signal, 1000)
    expect(first.state).toBe("pending")
    const frozen = f.automatic.history.frozenIncrement(first.batch_id!, "engineering")
    const subject = f.automatic.subjects.read(String(frozen.boundary.subject_id), "engineering")
    expect(subject.participation).toBeUndefined()
    const later = f.start("engineering", "denied-later-child"); f.record("denied-later-child", "Later private work"); later.settle()
    f.record("engineering", "Parent continued after the frozen cutoff")
    const resumed = new AutomaticLearning(f.derived, f.store, f.action)
    const authorize = async (participation?: EvaluationParticipation) => {
      if (participation?.participants.some(item => item.session_id === "denied-later-child")) throw new Error("Later child denied")
    }
    expect(await resumed.runIncrement("engineering", authorize, new AbortController().signal, 1000))
      .toMatchObject({ state: "complete", batch_id: first.batch_id })
    expect(resumed.history.frozenIncrement(first.batch_id!, "engineering")).toEqual({ ...frozen, published_state: "complete" })
    expect(resumed.subjects.read(subject.subject_id, "engineering")).toEqual(subject)
    expect(resumed.history.report(first.batch_id!, "engineering")!.source_refs.map(ref => ref.id).sort())
      .toEqual(originals.map(record => record.id).sort())
    await expect(resumed.runIncrement("engineering", authorize, new AbortController().signal, 1000)).rejects.toThrow("Later child denied")
    expect(resumed.history.incrementalHead("engineering", INCREMENTAL_SCOPE))
      .toMatchObject({ id: first.batch_id, published_state: "complete" })
  } finally { f.close() }
})

test("revoked permission for a frozen participant blocks recovery before any original is hydrated", async () => {
  const f = fixture()
  try {
    f.record("engineering", "Earlier committed source")
    await f.settle()
    const previous = f.automatic.history.incrementalHead("engineering", INCREMENTAL_SCOPE, true)!
    const child = f.start("engineering", "selected-child"); f.record("selected-child", "Selected source"); child.settle()
    const controller = new AbortController(), checkpoint = f.automatic.history.checkpoint.bind(f.automatic.history)
    let processed = false
    const observed = spyOn(f.automatic.history, "checkpoint").mockImplementation((...args) => {
      const result = checkpoint(...args); processed = true; return result
    })
    await expect(f.automatic.runIncrement("engineering", async () => {
      if (processed) controller.abort(new Error("cancel before publication"))
    }, controller.signal)).rejects.toThrow("cancel before publication")
    observed.mockRestore()
    const pending = f.automatic.history.incrementalHead("engineering", INCREMENTAL_SCOPE)!
    const frozen = f.automatic.history.frozenIncrement(pending.id, "engineering")
    const resolve = spyOn(f.source, "resolve")
    try {
      await expect(f.automatic.runIncrement("engineering", async participation => {
        if (participation?.participants.some(item => item.session_id === "selected-child")) throw new Error("Selected child access revoked")
      }, new AbortController().signal)).rejects.toThrow("Selected child access revoked")
      expect(resolve).not.toHaveBeenCalled()
    } finally { resolve.mockRestore() }
    expect(f.automatic.history.frozenIncrement(pending.id, "engineering")).toEqual(frozen)
    expect(f.automatic.history.incrementalHead("engineering", INCREMENTAL_SCOPE, true)!.id).toBe(previous.id)
    expect(await f.automatic.runIncrement("engineering", async () => {}, new AbortController().signal))
      .toMatchObject({ state: "complete", batch_id: pending.id })
    expect(f.automatic.history.frozenIncrement(pending.id, "engineering")).toEqual({ ...frozen, published_state: "complete" })
  } finally { f.close() }
})

test("prior multi-Session context cannot be reused by a subject missing its dispatch coverage", () => {
  const f = fixture()
  try {
    const root = f.record("engineering", "Root original"), before = f.subject()
    const child = f.start("engineering", "child"), original = f.record("child", "Qualified evidence"); child.settle()
    const after = f.subject()
    const earlier = f.learning.populations.fromSources(before, [f.ref("engineering", root.id)])
    const complete = f.learning.populations.fromSources(after, [f.ref("engineering", root.id), f.ref("child", original.id)])
    expect(compatibleRetrospectiveContext(complete, earlier)).toBe(true)
    const narrowed = structuredClone(complete)
    if (narrowed.selection.mode !== "explicit-subject") throw new Error("Expected ordinary Session selection")
    delete narrowed.selection.participation
    expect(compatibleRetrospectiveContext(narrowed, complete)).toBe(false)
  } finally { f.close() }
})
