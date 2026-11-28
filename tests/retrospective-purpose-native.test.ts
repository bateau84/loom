import { expect, spyOn, test } from "bun:test"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { EngineeringHistory } from "../src/engineering-history.js"
import { LearningSources } from "../src/learning-sources.js"
import { digest } from "../src/model.js"
import { registeredLoom } from "./helpers/registered-loom.js"
import { method, openState } from "./helpers/evaluator-execution-fixture.js"

async function fixture() {
  const f = await registeredLoom()
  const state = openState(join(f.directory, "state", "loom", "actions-v1", digest({ project: "tool-help", canonical: f.directory })))
  const local = (id: string, parentID?: string) => ({ id, parentID, agent: "author", projectID: "tool-help", location: { directory: f.directory } })
  for (const id of ["s", "parent", "owner"]) f.sessions.set(id, local(id))
  const invoke = async (name: string, input: unknown, session = "owner") => (await f.invoke(name, input, session)).result
  const stored = () => [state.ledger, state.derived].map(db => {
    const tables = db.query("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>
    return digest(tables.map(({ name }) => ({ name, rows: db.query(`SELECT * FROM "${name}" ORDER BY rowid`).all() })))
  })
  const knownLearningParent = () => {
    // Existing durable learning provenance is the fixture input. The new
    // descendant's purpose must be read from its actual native ancestry.
    const parent = { session_id: "owner", message_id: "learning-dispatch", call_id: "learning-dispatch-call" }
    state.learning.automatic.subjects.recordActivity({ actor: { session_id: "owner", agent: "author" }, invocation: parent, phase: "research", outcome: "started" })
    state.learning.automatic.subjects.registerDescendant({ parent, child_session_id: "parent", native_parent_session_id: "owner" })
    f.sessions.set("parent", local("parent", "owner"))
    f.sessions.set("s", local("s", "parent"))
  }
  return { f, state, local, invoke, stored, knownLearningParent, close: async () => { state.close(); await f.close() } }
}

test("explicit preview blocks unknown child purpose before history projection while raw history stays readable", async () => {
  const t = await fixture()
  try {
    t.f.sessions.set("s", t.local("s", "parent"))
    const original = await t.invoke("record", { operation: "add", kind: "result", statement: "Retain original work despite unproven child purpose" }, "s")
    const read = spyOn(EngineeringHistory.prototype, "read")
    try {
      await expect(t.invoke("history", { operation: "preview-population", selection: {
        target: { kind: "session", id: "s" }, question: "Explain this Session" } })).rejects.toThrow("purpose unavailable")
      expect(read).not.toHaveBeenCalled()
    } finally { read.mockRestore() }
    const raw = await t.invoke("history", { operation: "read", session_id: "s", record_id: original.id })
    expect(raw.records.some((record: any) => record.source.record_id === original.id)).toBe(true)
  } finally { await t.close() }
})

test("preview excludes known learning descendants and their non-ledger sources without a classification write", async () => {
  const t = await fixture()
  try {
    const action = await t.invoke("action", { operation: "create", title: "Ordinary work", goal: "Keep learning activity outside engineering evidence" })
    const engineering = await t.invoke("record", { operation: "add", action_id: action.id, kind: "result", statement: "Original engineering finding" })
    const learning = await t.invoke("record", { operation: "add", action_id: action.id, kind: "result", statement: "Evaluation retrieval failed" }, "s")
    const objective = await t.invoke("objective", { operation: "create", source_type: "ledger-record", source_id: learning.id, label: "Evaluation preparation" }, "s")
    t.knownLearningParent()
    const before = t.stored()
    const preview = await t.invoke("history", { operation: "preview-population", selection: {
      target: { kind: "action", id: action.id }, question: "Explain original work" }, limit: 50 })
    expect(preview.items.map((member: any) => member.source.id)).toContain(engineering.id)
    expect(preview.items.map((member: any) => member.source.id)).not.toContain(learning.id)
    expect(preview.manifest.qualifications.some((text: string) => text.includes("learning Session"))).toBe(true)
    const owned = await t.invoke("history", { operation: "preview-population", selection: {
      target: { kind: "objective", id: objective.id }, question: "This learning objective must not enter engineering membership" } })
    expect(owned.items).toEqual([])
    expect(t.stored()).toEqual(before)
    expect(t.state.learning.automatic.sources.isEvaluationSession("s")).toBe(false)
  } finally { await t.close() }
})

for (const purpose of ["unknown", "learning"]) test(`frozen membership remains inspectable but ${purpose} child originals cannot prepare an evaluation`, async () => {
  const t = await fixture()
  try {
    t.f.sessions.set("s", t.local("s", "parent"))
    const original = await t.invoke("record", { operation: "add", kind: "result", statement: "Historical frozen original from before child-purpose admission" }, "s")
    // Historical pre-fix membership is fixture input, not a bypass in the
    // supported current freeze path. All readback below uses registered tools.
    const actor = { session_id: "owner", agent: "author" }
    const subject = t.state.learning.automatic.subjects.establish(actor, { target: { kind: "session", id: "s" }, question: "Explain historical work" })
    const source = t.state.learning.automatic.sources.retrospectiveOriginal("ledger-record", original.id, "s", "owner")!
    const population = t.state.learning.automatic.history.freezeRetrospective(actor, t.state.learning.populations.fromSources(subject, [source.ref]))
    if (purpose === "learning") t.knownLearningParent()
    const frozen = { population_id: population.population_id, manifest_sha256: population.manifest_sha256 }
    const before = t.stored(), page = await t.invoke("history", { operation: "population", ...frozen })
    expect(page.member_count).toBe(1)
    expect(page.items[0].current).toMatchObject({ status: "changed", gap: {
      code: purpose === "learning" ? "learning-activity-excluded" : "learning-purpose-unavailable" } })
    const read = await t.invoke("history", { operation: "population-source", ...frozen, member_key: population.manifest.members[0]!.key })
    expect(read.status).toBe("changed")
    expect(read.value).toBeUndefined()
    expect(t.stored()).toEqual(before)
    await writeFile(join(t.f.directory, ".loom.yaml"), "agents: {}\ninstructions: {enabled: false}\nledger: {capture: automatic}\nlearning: {coalesce-ms: 60000}\n")
    await expect(t.invoke("review", { operation: "prepare-evaluation", ...frozen, method: method(), budget_policy: null }))
      .rejects.toThrow("source unavailable or changed")
    expect(t.state.learning.automatic.history.retrospectivePopulation(population.population_id).manifest_sha256).toBe(population.manifest_sha256)
  } finally { await t.close() }
})

for (const stop of ["cancellation", "deadline"]) test(`explicit preview ${stop} abandons stalled native ancestry without writing classification`, async () => {
  const t = await fixture()
  const nativeTimeout = AbortSignal.timeout.bind(AbortSignal)
  const deadline = stop === "deadline" ? spyOn(AbortSignal, "timeout").mockImplementation(ms => nativeTimeout(ms === 10000 ? 50 : ms)) : undefined
  let release!: () => void
  const parent = new Promise<void>(resolve => { release = resolve })
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    await t.invoke("record", { operation: "add", kind: "result", statement: "Retain this original through cancelled preview" }, "s")
    t.f.sessions.set("s", t.local("s", "parent"))
    t.f.sessions.set("parent", parent.then(() => t.local("parent")))
    const before = t.stored(), controller = new AbortController()
    const pending = t.f.tools.get("history").execute({ operation: "preview-population", selection: {
      target: { kind: "session", id: "s" }, question: "Cancelled selection" } }, {
      sessionID: "owner", agent: "author", messageID: "cancel-message", id: "cancel-call", signal: controller.signal,
    })
    const until = Date.now() + 2000
    while (!t.f.sessionReads.includes("parent")) {
      if (Date.now() >= until) throw new Error("Preview did not reach ancestor lookup")
      await new Promise<void>(resolve => setTimeout(resolve, 5))
    }
    if (stop === "cancellation") controller.abort(new Error("Preview cancelled by caller"))
    await expect(Promise.race([pending, new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new Error("Preview waited for native ancestor")), 500)
    })])).rejects.toThrow(stop === "cancellation" ? "Preview cancelled by caller" : "purpose unavailable")
    expect(t.stored()).toEqual(before)
  } finally { if (timeout) clearTimeout(timeout); deadline?.mockRestore(); release(); await t.close() }
})

test("a bounded ancestry failure cannot starve another root Session or persist a late descendant classification", async () => {
  const t = await fixture(), nativeTimeout = AbortSignal.timeout.bind(AbortSignal)
  const deadline = spyOn(AbortSignal, "timeout").mockImplementation(ms => nativeTimeout(ms === 10000 ? 50 : ms))
  let release!: () => void
  const parent = new Promise<void>(resolve => { release = resolve })
  try {
    t.knownLearningParent()
    t.f.sessions.set("parent", parent.then(() => t.local("parent", "owner")))
    t.f.sessions.set("z-root", t.local("z-root"))
    await writeFile(join(t.f.directory, ".loom.yaml"), "agents: {}\ninstructions: {enabled: false}\nledger: {capture: automatic}\nlearning: {coalesce-ms: 10}\n")
    await t.invoke("record", { operation: "add", kind: "result", statement: "Retain timed-out child original" }, "s")
    await t.invoke("record", { operation: "add", kind: "result", statement: "Independent root can make progress" }, "z-root")
    const until = Date.now() + 4000
    for (;;) {
      const child = await t.invoke("insights", { operation: "evaluation-status" }, "s")
      const root = await t.invoke("insights", { operation: "evaluation-status" }, "z-root")
      if (child.opportunity?.state === "blocked" && root.opportunity?.state === "idle") {
        expect(child.opportunity.reason).toBe("learning-purpose-unavailable")
        break
      }
      if (Date.now() >= until) throw new Error("Stalled child prevented unrelated root processing")
      await new Promise<void>(resolve => setTimeout(resolve, 5))
    }
    expect((await t.invoke("insights", { operation: "learning-progress" }, "z-root")).items).toHaveLength(1)
    expect(t.state.learning.automatic.sources.isEvaluationSession("s")).toBe(false)
    const before = t.stored()
    release()
    await new Promise<void>(resolve => setTimeout(resolve, 10))
    expect(t.stored()).toEqual(before)
    expect(t.state.learning.automatic.sources.isEvaluationSession("s")).toBe(false)
    expect(t.f.sessionCreates).toHaveLength(0)
  } finally { deadline.mockRestore(); release(); await t.close() }
})

test("historical incremental reports from an unproven child are withheld before their originals are hydrated", async () => {
  const t = await fixture()
  try {
    t.f.sessions.set("s", t.local("s", "parent"))
    await t.invoke("record", { operation: "add", kind: "result", statement: "Original already processed by an earlier runtime" }, "s")
    // Seed an older committed increment; the current runtime would block its
    // admission. Public readback must independently enforce current purpose.
    const result = await t.state.learning.automatic.runIncrement("s", async () => {}, new AbortController().signal)
    const member = t.state.learning.automatic.history.frozenIncrement(result.batch_id!, "s").members[0]!
    const before = t.stored()
    const resolve = spyOn(LearningSources.prototype, "resolve")
    try {
      for (const input of [{ operation: "learning-progress" }, { operation: "learning-report", batch_id: result.batch_id },
        { operation: "learning-source", batch_id: result.batch_id, member_key: member.key, source_index: 0 }])
        await expect(t.invoke("insights", input, "s")).rejects.toThrow("source purpose unavailable")
      expect(resolve).not.toHaveBeenCalled()
    } finally { resolve.mockRestore() }
    expect(t.stored()).toEqual(before)
  } finally { await t.close() }
})
