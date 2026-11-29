import { test, expect } from "bun:test"
import { Database } from "bun:sqlite"
import { createHash } from "node:crypto"
import { Store } from "../src/store.js"
import { Learning } from "../src/learning.js"
import { canonical, digest } from "../src/model.js"
import { IsolatedLearningSessions, learningRecipientIdentity } from "../src/isolated-learning-session.js"
import type { EvaluatorExecutionGrant, EvaluatorExecutionSubject } from "../src/evaluator-execution-contract.js"

const subject = (name = "one"): EvaluatorExecutionSubject => ({ source_store_id: "source", owner_session: "engineering",
  batch_id: "batch-" + name, request_id: "request-" + name, attempt_id: "attempt-" + name,
  manifest_sha256: digest("manifest-" + name), semantic_key: digest("enrollment-" + name) })
const hash = (text: string) => createHash("sha256").update(text).digest("hex")
function fixture() {
  const action = new Database(":memory:"), db = new Database(":memory:"), store = new Store(action), learning = new Learning(db, store, action)
  return { action, db, store, learning, close() { db.close(); action.close() } }
}

test("fresh standalone identity is durable before inspection and replay never creates another Session", async () => {
  const f = fixture(), owner = f.learning.automatic.history.recipients, selected = subject()
  let creates = 0, inspections = 0
  const native = {
    async create() { creates++; expect(owner.read(selected)?.state).toBe("creating"); return { id: "fresh", agent: "evaluator" } },
    async get(id: string) { expect(learningRecipientIdentity(f.db, id)).toBe(true); return { id, agent: "evaluator" } },
    async empty(id: string) { inspections++; expect(f.learning.automatic.sources.isEvaluationSession(id)).toBe(true); return true },
  }
  try {
    expect(await owner.prepare(selected, "evaluator", native)).toEqual({ session_id: "fresh", agent: "evaluator" })
    expect(owner.read(selected)?.state).toBe("ready")
    const restarted = new IsolatedLearningSessions(f.db)
    expect(await restarted.prepare(selected, "evaluator", native)).toEqual({ session_id: "fresh", agent: "evaluator" })
    expect(creates).toBe(1); expect(inspections).toBe(1)
  } finally { f.close() }
})

test("lost creation acknowledgement fences repeated execution instead of adopting or creating", async () => {
  const f = fixture(), owner = f.learning.automatic.history.recipients, selected = subject()
  let creates = 0
  const native = { async create(): Promise<never> { creates++; throw new Error("lost acknowledgement") },
    async get(): Promise<never> { throw new Error("must not look up guessed identity") }, async empty() { return true } }
  try {
    await expect(owner.prepare(selected, "evaluator", native)).rejects.toThrow("lost acknowledgement")
    await expect(new IsolatedLearningSessions(f.db).prepare(selected, "evaluator", native)).rejects.toThrow("uncertain")
    expect(owner.read(selected)).toMatchObject({ state: "uncertain", session_id: null })
    expect(creates).toBe(1)
  } finally { f.close() }
})

test("concurrent creation and a late cancelled identity cannot become a second input permit", async () => {
  const f = fixture(), owner = f.learning.automatic.history.recipients, selected = subject(), controller = new AbortController()
  let deliver!: (value: { id: string; agent: string }) => void, creates = 0, inspections = 0
  const native = { create() { creates++; return new Promise<{ id: string; agent: string }>(resolve => { deliver = resolve }) },
    async get(id: string) { inspections++; return { id, agent: "evaluator" } }, async empty() { return true } }
  try {
    const first = owner.prepare(selected, "evaluator", native, controller.signal)
    await expect(owner.prepare(selected, "evaluator", native)).rejects.toThrow("uncertain")
    controller.abort(new Error("cancel creation")); deliver({ id: "late-learning", agent: "evaluator" })
    await expect(first).rejects.toThrow("cancel creation")
    expect(creates).toBe(1); expect(inspections).toBe(0)
    expect(owner.read(selected)).toMatchObject({ state: "uncertain", session_id: "late-learning", reason: "creation-cancelled" })
    expect(f.learning.automatic.sources.isEvaluationSession("late-learning")).toBe(true)
    await expect(owner.prepare(selected, "evaluator", native)).rejects.toThrow("uncertain")
  } finally { f.close() }
})

for (const invalid of ["native-parent", "nonempty", "wrong-agent"]) test("standalone enrollment rejects " + invalid, async () => {
  const f = fixture(), owner = f.learning.automatic.history.recipients, selected = subject()
  const candidate = { id: "candidate", agent: invalid === "wrong-agent" ? "other" : "evaluator",
    ...(invalid === "native-parent" ? { parentID: "engineering" } : {}) }
  try {
    await expect(owner.prepare(selected, "evaluator", { async create() { return candidate }, async get() { return candidate },
      async empty() { return invalid !== "nonempty" } })).rejects.toThrow()
    expect(owner.read(selected)?.state).toBe("uncertain")
    expect(f.learning.automatic.sources.isEvaluationSession("candidate")).toBe(true)
  } finally { f.close() }
})

test("a trusted grant cannot replace the prepared native root or revive an uncertain creation", async () => {
  const f = fixture(), owner = f.learning.automatic.history.recipients, selected = subject()
  try {
    await owner.prepare(selected, "evaluator", { async create() { return { id: "fresh", agent: "evaluator" } },
      async get(id) { return { id, agent: "evaluator" } }, async empty() { return true } })
    const grant = { subject: selected, recipient: { session_id: "other", agent: "evaluator" } } as EvaluatorExecutionGrant
    expect(() => owner.bindGrant(grant)).toThrow("differs")
    const correct = { ...grant, recipient: { ...grant.recipient, session_id: "fresh" } }
    owner.bindGrant(correct); owner.bindGrant(correct)
    expect(owner.read(selected)?.grant_sha256).toBe(digest(correct))
    expect(() => owner.bindGrant({ ...correct, authority_id: "changed" })).toThrow("differs")
  } finally { f.close() }
})

test("engineering siblings sharing an outer call and a grandchild keep exact independent dispatch ranges", () => {
  const f = fixture(), d = f.learning.automatic.dispatches, s = f.learning.automatic.sources
  const parent = { session_id: "engineering", agent: "general" }, invocation = { session_id: "engineering", message_id: "outer", call_id: "same-call" }
  const record = (session: string, statement: string) => f.store.record({ session_id: session, agent: "evaluator" }, undefined, { kind: "result", statement })
  try {
    const old = record("child-a", "prior unrelated goal")
    const a = d.begin(parent, invocation, "evaluator", hash("a")), b = d.begin(parent, invocation, "evaluator", hash("b"))
    expect(a.dispatch_id).not.toBe(b.dispatch_id)
    d.bind(a.dispatch_id, { id: "child-a", parentID: "engineering", agent: "evaluator" }); d.prompt(a.dispatch_id, "child-a", "input-a")
    d.bind(b.dispatch_id, { id: "child-b", parentID: "engineering", agent: "evaluator" }); d.prompt(b.dispatch_id, "child-b", "input-b")
    const includedA = record("child-a", "qualified engineering"), includedB = record("child-b", "other engineering")
    const grand = d.begin({ session_id: "child-a", agent: "evaluator" }, { session_id: "child-a", message_id: "inner", call_id: "grand" }, "evaluator", hash("grand"))
    d.bind(grand.dispatch_id, { id: "grandchild", parentID: "child-a", agent: "evaluator" }); d.prompt(grand.dispatch_id, "grandchild", "input-grand")
    const includedGrand = record("grandchild", "engineering verification")
    expect(d.settle("child-a", "input-a")).toBeNull()
    d.settle("grandchild", "input-grand"); d.settle("child-a", "input-a"); d.settle("child-b", "input-b")
    const frozen = d.snapshot("engineering", s.captureNamespaceFrontier()), bytes = canonical(frozen)
    expect(frozen.participants.map(p => p.session_id).sort()).toEqual(["child-a", "child-b", "grandchild"])
    for (const [session, value] of [["child-a", includedA], ["child-b", includedB], ["grandchild", includedGrand]] as const)
      expect(d.sourceEligible(s.retrospectiveOriginal("ledger-record", value.id, session, session)!.ref)).toBe(true)
    expect(d.sourceEligible(s.retrospectiveOriginal("ledger-record", old.id, "child-a", "child-a")!.ref)).toBe(false)
    const later = record("child-a", "off-route later append")
    expect(d.sourceEligible(s.retrospectiveOriginal("ledger-record", later.id, "child-a", "child-a")!.ref)).toBe(false)
    expect(canonical(frozen)).toBe(bytes)
    expect(d.snapshot("child-a", s.captureNamespaceFrontier()).participants.map(p => p.session_id)).toEqual(["grandchild"])
  } finally { f.close() }
})

test("concurrent reused-child binding fails before input and uncertainty cannot be silently settled", () => {
  const f = fixture(), d = f.learning.automatic.dispatches, parent = { session_id: "engineering", agent: "general" }
  const invocation = { session_id: "engineering", message_id: "outer", call_id: "same-call" }
  try {
    const a = d.begin(parent, invocation, "evaluator", hash("a")), b = d.begin(parent, invocation, "evaluator", hash("b"))
    d.bind(a.dispatch_id, { id: "child", parentID: "engineering", agent: "evaluator" }); d.prompt(a.dispatch_id, "child", "input-a")
    expect(() => d.bind(b.dispatch_id, { id: "child", parentID: "engineering", agent: "evaluator" })).toThrow("unresolved")
    d.uncertain(a.dispatch_id, "off-route-input-during-dispatch")
    expect(d.settle("child", "input-a")).toBeNull()
    const snapshot = d.snapshot("engineering", f.learning.automatic.sources.captureNamespaceFrontier())
    expect(snapshot.participants).toHaveLength(0)
    expect(snapshot.unresolved.some(item => item.reason === "off-route-input-during-dispatch")).toBe(true)
  } finally { f.close() }
})
