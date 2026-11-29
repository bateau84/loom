import { expect, spyOn, test } from "bun:test"
import type { SQLQueryBindings } from "bun:sqlite"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { IncrementalInterpretation, incrementalInterpretationScope } from "../src/incremental-interpretation.js"
import type { EvaluationSourceRef } from "../src/evaluation-store.js"
import { INCREMENTAL_METHOD, INCREMENTAL_SCOPE, type IncrementReportBody } from "../src/automatic-learning.js"
import { canonical, digest } from "../src/model.js"
import type { IncrementalInterpretationConfig } from "../src/config.js"
import type { RetrospectiveSourceResolver } from "../src/retrospective-populations.js"
import { ACTOR, POLICY, openState, freshSignal, method } from "./helpers/evaluator-execution-fixture.js"
import { publicationFixture } from "./helpers/evaluator-publication-fixture.js"

const config = (overrides: Partial<IncrementalInterpretationConfig> = {}): IncrementalInterpretationConfig => ({
  enabled: true, method: method(), budget_policy: POLICY, min_sources: 1, max_age_ms: 60000, min_interval_ms: 0, ...overrides,
})
function setup() {
  const root = mkdtempSync(join(tmpdir(), "loom-incremental-interpretation-")), path = join(root, "state")
  let state = openState(path)
  const authorize = async () => {}
  const resolve: RetrospectiveSourceResolver = async request => {
    const original = state.learning.automatic.sources.resolve(request.source, request.source_store_id)
    return original ? { ...request, status: "available", source: original.ref, value: original.value } : { ...request, status: "missing" }
  }
  const authorizeSources = async (_sources: EvaluationSourceRef[]) => {}
  return { root, path, get state() { return state }, access: { authorize, authorizeSources, resolve },
    async record(statement = "Ordinary Session engineering evidence", kind: "result" | "concern" = "result") {
      return state.store.record(ACTOR, undefined, { kind, statement })
    },
    async collect(limit = 128) {
      let result = await state.learning.automatic.run(ACTOR.session_id, authorize, freshSignal(), { incremental: true, max_sources: limit })
      while (result.state === "pending") result = await state.learning.automatic.run(ACTOR.session_id, authorize, freshSignal(), { incremental: true, max_sources: limit })
      return result
    },
    restart() { state.close(); state = openState(path) },
    close() { state.close(); rmSync(root, { recursive: true, force: true }) } }
}

/** Observe actual SQLite materialization, including private structural readers. */
function observeReportBodies(db: ReturnType<typeof setup>["state"]["derived"], observe: (body: string) => void) {
  const prepare = db.prepare.bind(db)
  const inspect = (value: unknown) => {
    if (value && typeof value === "object" && "body_json" in value && typeof value.body_json === "string") observe(value.body_json)
  }
  return spyOn(db, "prepare").mockImplementation(<Row, Params extends SQLQueryBindings | SQLQueryBindings[]>(sql: string, params?: Params) => {
    const statement = prepare<Row, Params>(sql, params), get = statement.get.bind(statement), all = statement.all.bind(statement)
    statement.get = (...params) => { const value = get(...params); inspect(value); return value }
    statement.all = (...params) => { const values = all(...params); values.forEach(inspect); return values }
    return statement
  })
}

function childRecord(f: ReturnType<typeof setup>, child: string, kind: "result" | "concern" = "concern") {
  const dispatches = f.state.learning.automatic.dispatches
  const dispatch = dispatches.begin(ACTOR, { session_id: ACTOR.session_id, message_id: "message-" + child,
    call_id: "call-" + child }, ACTOR.agent, digest("work-" + child))
  dispatches.bind(dispatch.dispatch_id, { id: child, parentID: ACTOR.session_id, agent: ACTOR.agent })
  dispatches.prompt(dispatch.dispatch_id, child, "input-" + child)
  const record = f.state.store.record({ session_id: child, agent: ACTOR.agent }, undefined, { kind, statement: "Owned child " + child })
  dispatches.settle(child, "input-" + child)
  return record
}
function pendingPopulation(f: ReturnType<typeof setup>, settings = config()) {
  const progress = f.state.learning.incrementalInterpretation.progress(ACTOR.session_id, settings)
  const intent = f.state.learning.automatic.history.incrementalHead(ACTOR.session_id, incrementalInterpretationScope(settings.method!))
  if (!progress.pending || intent?.id !== progress.pending.batch_id) throw new Error("Fixture lacks an exact pending population")
  return f.state.learning.automatic.history.retrospectivePopulation(String(intent.boundary.population_id), ACTOR.session_id)
}
function native(f: ReturnType<typeof setup>, settings = config()) {
  const population = pendingPopulation(f, settings)
  const fixture = publicationFixture(f.state, ACTOR, { manifest: population.manifest, authorityPath: join(f.root, "authority.sqlite"), resolve: f.access.resolve })
  const engine = new IncrementalInterpretation(f.state.learning.automatic, f.state.learning.populations, f.state.learning.evaluator, fixture.runtime)
  return { fixture, engine, run: (signal = freshSignal()) => engine.opportunity(ACTOR, settings, f.access, signal) }
}

test("cheap interpretation coalesces metadata without original retrieval, prepares once without authority, and keeps an exact partial checkpoint cutoff", async () => {
  const f = setup(), settings = config({ min_sources: 3 })
  try {
    await f.record("First meaningful record"); await f.collect(1)
    const original = spyOn(f.state.learning.automatic.sources, "resolve")
    for (let i = 0; i < 20; i++) expect(await f.state.learning.incrementalInterpretation.opportunity(ACTOR, settings, f.access, freshSignal()))
      .toMatchObject({ state: "waiting", reason: "coalescing-new-evidence" })
    expect(original).not.toHaveBeenCalled(); original.mockRestore()
    await f.record("Second"); await f.record("Third"); await f.record("Later append beyond processed frontier"); await f.collect(2)
    const plan = await f.state.learning.incrementalInterpretation.opportunity(ACTOR, settings, f.access, freshSignal())
    expect(plan).toMatchObject({ state: "blocked", reason: "evaluator-execution-authority-unavailable" })
    const progress = f.state.learning.incrementalInterpretation.progress(ACTOR.session_id, settings)
    expect(progress.processed).toBeNull(); expect(progress.interpreted).toBeNull()
    const population = pendingPopulation(f, settings)
    expect(population.manifest.members).toHaveLength(3)
    expect(population.manifest.selection.mode).toBe("explicit-subject")
    if (population.manifest.selection.mode !== "explicit-subject") throw new Error("Expected ordinary Session selection")
    expect(population.manifest.selection.target).toEqual({ kind: "session", id: ACTOR.session_id })
    expect(population.manifest.selection.frontier.ledger).toBe(3)
    const repeated = spyOn(f.state.learning.automatic.sources, "resolve")
    for (let i = 0; i < 20; i++) expect((await f.state.learning.incrementalInterpretation.opportunity(ACTOR, settings, f.access, freshSignal())).batch_id).toBe(plan.batch_id)
    expect(repeated).not.toHaveBeenCalled(); repeated.mockRestore()
    expect(progress.pending!.preparation).not.toHaveProperty("request_id")
    expect(progress.pending!.preparation).not.toHaveProperty("manifest_sha256")
    expect(progress.pending!.preparation).not.toHaveProperty("attempt_id")
    expect(f.state.learning.automatic.history.listScope(ACTOR.session_id, incrementalInterpretationScope(method())).items).toHaveLength(1)
    expect(f.state.ledger.query("SELECT COUNT(*) AS n FROM ledger").get()).toEqual({ n: 4 })
  } finally { f.close() }
})

test("a controlled existing S5 execution commits once, unchanged idle dispatches nothing, and stronger methods retain independent cursors", async () => {
  const f = setup()
  let n: ReturnType<typeof native> | undefined
  try {
    await f.record("Preserve this original unresolved finding", "concern"); await f.record("First investigation step"); await f.collect()
    await f.state.learning.incrementalInterpretation.opportunity(ACTOR, config(), f.access, freshSignal())
    n = native(f)
    const result = await n.run()
    expect(result.state).toBe("complete"); expect(result.interpretation).toBeTruthy()
    const count = n.fixture.base.counts()
    expect(count).toEqual({ reservations: 1, consumed: 1, execute_calls: 1, effects: 1 })
    const resolve = spyOn(f.state.learning.automatic.sources, "resolve")
    for (let i = 0; i < 20; i++) expect(await n.run()).toMatchObject({ state: "caught-up", replayed: true })
    expect(resolve).not.toHaveBeenCalled(); resolve.mockRestore()
    expect(n.fixture.base.counts()).toEqual(count)
    const stronger = method(); stronger.model.model_id = "stronger-qualified-model-required"
    const strongerSettings = config({ method: stronger })
    expect(await f.state.learning.incrementalInterpretation.opportunity(ACTOR, strongerSettings, f.access, freshSignal()))
      .toMatchObject({ state: "blocked", reason: "evaluator-execution-authority-unavailable" })
    const strongerProgress = f.state.learning.incrementalInterpretation.progress(ACTOR.session_id, strongerSettings)
    expect(strongerProgress.processed).toBeNull(); expect(strongerProgress.pending!.from_sequence).toBe(0)
    expect(strongerProgress.pending!.preparation!.batch_id).not.toBe(result.interpretation!.batch_id)
    const progress = n.engine.progress(ACTOR.session_id, config())
    expect(progress.interpreted?.inspect).toEqual({ operation: "evaluation-interpretation", batch_id: result.interpretation!.batch_id })
    const s5 = spyOn(f.state.learning.automatic.history, "readEvaluatorInterpretation")
    const originals = spyOn(f.state.learning.automatic.sources, "resolve")
    const status = n.engine.progress(ACTOR.session_id, config())
    expect(status.interpreted).not.toHaveProperty("report_id")
    expect(status.interpreted).not.toHaveProperty("report_sha256")
    expect(s5).not.toHaveBeenCalled(); expect(originals).not.toHaveBeenCalled()
    s5.mockRestore(); originals.mockRestore()
    expect(f.state.ledger.query("SELECT COUNT(*) AS n FROM ledger").get()).toEqual({ n: 2 })
  } finally { n?.fixture.close(); f.close() }
})

test("failed cursor publication recovers the same completed S5 result after restart and cannot absorb later evidence", async () => {
  const f = setup()
  let n: ReturnType<typeof native> | undefined
  try {
    const original = await f.record("Original exact checkpoint"); await f.collect()
    await f.state.learning.incrementalInterpretation.opportunity(ACTOR, config(), f.access, freshSignal())
    n = native(f)
    const initial = n.engine.progress(ACTOR.session_id, config()).pending!, selectedPopulation = pendingPopulation(f)
    f.state.derived.exec("CREATE TRIGGER fail_increment_commit BEFORE INSERT ON learning_evaluation_reports WHEN json_extract(NEW.body_json,'$.format')='loom-incremental-interpretation-checkpoint/v1' BEGIN SELECT RAISE(ABORT,'checkpoint interrupted'); END")
    expect(await n.run()).toMatchObject({ state: "blocked", reason: "checkpoint interrupted", batch_id: initial.batch_id })
    expect(n.engine.progress(ACTOR.session_id, config()).processed).toBeNull()
    expect(f.state.learning.automatic.history.readEvaluatorInterpretation(initial.preparation!.batch_id, ACTOR.session_id)).not.toBeNull()
    await f.record("Concurrent append after failed cursor publication"); await f.collect()
    n.fixture.close(); n = undefined
    f.restart(); f.state.derived.exec("DROP TRIGGER fail_increment_commit")
    n = native(f)
    expect((await n.run()).state).toBe("complete")
    expect(n.fixture.base.counts().effects).toBe(1)
    const progress = n.engine.progress(ACTOR.session_id, config())
    expect(progress.processed!.sequence).toBe(initial.through_sequence)
    const population = f.state.learning.automatic.history.retrospectivePopulation(selectedPopulation.population_id, ACTOR.session_id)
    expect(population.manifest.members.map(member => member.source.id)).toEqual([original.id])
    expect(progress.state).toBe("waiting")
    await f.state.learning.incrementalInterpretation.opportunity(ACTOR, config(), f.access, freshSignal())
    const successor = f.state.learning.incrementalInterpretation.progress(ACTOR.session_id, config()).pending!
    expect(successor.batch_id).not.toBe(initial.batch_id)
    expect(successor.from_sequence).toBe(initial.through_sequence)
  } finally { n?.fixture.close(); f.close() }
})

test("quota exhaustion and cancellation before claim retain the exact pending request and never advance the cursor", async () => {
  const f = setup()
  let n: ReturnType<typeof native> | undefined
  try {
    await f.record("Work before inference resource contention"); await f.collect()
    await f.state.learning.incrementalInterpretation.opportunity(ACTOR, config(), f.access, freshSignal())
    n = native(f)
    const before = n.engine.progress(ACTOR.session_id, config()).pending
    n.fixture.base.capacity({ requests: 0, input_tokens: 0, output_tokens: 0 })
    expect(await n.run()).toMatchObject({ state: "blocked", reason: "Fixture shared pool exhausted" })
    expect(n.engine.progress(ACTOR.session_id, config()).processed).toBeNull()
    expect(n.fixture.base.counts().effects).toBe(0)
    n.fixture.base.capacity({ requests: 10, input_tokens: 100, output_tokens: 100 })
    const cancellation = new AbortController()
    n.fixture.base.phase = async phase => { if (phase === "reserved") cancellation.abort(new Error("Controlled idle cancellation")) }
    await expect(n.run(cancellation.signal)).rejects.toThrow("Controlled idle cancellation")
    expect(n.engine.progress(ACTOR.session_id, config()).pending!.preparation).toEqual(before!.preparation)
    expect(n.engine.progress(ACTOR.session_id, config()).processed).toBeNull()
    expect(n.fixture.base.counts().effects).toBe(0)
    n.fixture.base.phase = async () => {}
    expect((await n.run()).state).toBe("complete")
    expect(n.fixture.base.counts()).toEqual({ reservations: 1, consumed: 1, execute_calls: 1, effects: 1 })
  } finally { n?.fixture.close(); f.close() }
})

test("oldest bounded prefixes and durable method interval prevent loss or one model per work event", async () => {
  const f = setup()
  let n: ReturnType<typeof native> | undefined
  try {
    for (let i = 0; i < 67; i++) { await f.record("Checkpoint " + i); await f.collect(1) }
    await f.state.learning.incrementalInterpretation.opportunity(ACTOR, config(), f.access, freshSignal())
    const pending = f.state.learning.incrementalInterpretation.progress(ACTOR.session_id, config()).pending!
    const population = pendingPopulation(f)
    expect(population.manifest.members).toHaveLength(64)
    expect(Math.max(...population.manifest.members.map(member => Number(member.source.revision)))).toBe(64)
    n = native(f)
    expect((await n.run()).state).toBe("complete")
    const interval = config({ min_interval_ms: 60000 })
    const waited = await n.engine.opportunity(ACTOR, interval, f.access, freshSignal())
    expect(waited).toMatchObject({ state: "waiting", reason: "minimum-interpretation-interval" })
    expect(waited.retry_at).toBeGreaterThan(Date.now())
    expect(n.fixture.base.counts().effects).toBe(1)
    await f.state.learning.incrementalInterpretation.opportunity(ACTOR, config(), f.access, freshSignal())
    const remaining = f.state.learning.incrementalInterpretation.progress(ACTOR.session_id, config()).pending!
    const next = pendingPopulation(f)
    expect(next.manifest.members.map(member => Number(member.source.revision)).sort((a, b) => a - b)).toEqual([65, 66, 67])
    const context = (next.manifest.coverage.incremental as Record<string, unknown>).previous_interpretation
    expect(context).toMatchObject({ batch_id: pending.preparation!.batch_id, relation: "context" })
  } finally { n?.fixture.close(); f.close() }
})

test("long excluded-only prefixes checkpoint coverage without creating an S5 population or starving later engineering evidence", async () => {
  const f = setup()
  try {
    for (let i = 0; i < 66; i++) {
      const invocation = { session_id: ACTOR.session_id, message_id: "retrieval-message-" + i, call_id: "retrieval-call-" + i }
      f.state.store.observe(ACTOR, undefined, { phase: "finished", status: "error", tool: "codemode", message_id: invocation.message_id, call_id: invocation.call_id })
      f.state.learning.automatic.subjects.recordActivity({ actor: ACTOR, invocation, phase: "evidence-retrieval", outcome: "failed",
        elapsed_ms: 3, returned_bytes: 0, detail: "Supported source denied; no history crawl attempted." })
      await f.collect(1)
    }
    const engine = f.state.learning.incrementalInterpretation
    expect(await engine.opportunity(ACTOR, config(), f.access, freshSignal())).toMatchObject({ state: "complete", interpretation: null })
    expect(engine.progress(ACTOR.session_id, config()).interpreted).toBeNull()
    expect(await engine.opportunity(ACTOR, config(), f.access, freshSignal())).toMatchObject({ state: "complete", interpretation: null })
    expect((await engine.opportunity(ACTOR, config(), f.access, freshSignal())).state).toBe("caught-up")
    expect(f.state.derived.query("SELECT name FROM sqlite_schema WHERE name='learning_retrospective_populations'").get()).toBeNull()
    const record = await f.record("Engineering continues after many failed learning reads"); await f.collect(1)
    expect(await engine.opportunity(ACTOR, config(), f.access, freshSignal())).toMatchObject({ state: "blocked", reason: "evaluator-execution-authority-unavailable" })
    const pending = engine.progress(ACTOR.session_id, config()).pending!
    const population = pendingPopulation(f)
    expect(population.manifest.members.map(member => member.source.id)).toEqual([record.id])
    expect(f.state.derived.query("SELECT COUNT(*) AS n FROM learning_subject_activities WHERE json_extract(data_json,'$.phase')='evidence-retrieval'").get()).toEqual({ n: 66 })
  } finally { f.close() }
})

test("partial model populations inherit the checkpoint's namespace ceiling without advancing the Session cursor for unrelated work", async () => {
  const f = setup()
  try {
    for (let i = 0; i < 5; i++) await f.record("Owner work " + i)
    const other = { session_id: "other-session", agent: "engineer" }
    const foreign = () => {
      const record = f.state.store.record(other, undefined, { kind: "result", statement: "Unrelated namespace work" })
      f.state.learning.objectives.create(other, f.state.learning.objectives.ledgerSource(record.id), "Separately authored foreign goal")
    }
    foreign()
    const selected = await f.collect(1)
    const body = f.state.learning.automatic.history.report(selected.batch_id!, ACTOR.session_id)!.body as IncrementReportBody
    expect(body.through.ledger).toBe(1); expect(body.namespace_through!.ledger).toBe(1)
    expect(body.through.objectives).toBe(0); expect(body.namespace_through!.objectives).toBe(1)
    foreign()
    await f.state.learning.incrementalInterpretation.opportunity(ACTOR, config(), f.access, freshSignal())
    const population = pendingPopulation(f)
    expect(population.manifest.selection.mode).toBe("explicit-subject")
    if (population.manifest.selection.mode !== "explicit-subject") throw new Error("Expected ordinary Session")
    expect(population.manifest.selection.namespace_frontier).toEqual(body.namespace_through)
    const intent = f.state.learning.automatic.history.incrementalHead(ACTOR.session_id, incrementalInterpretationScope(method()))!
    expect(JSON.parse(String(intent.boundary.namespace_through))).toEqual(body.namespace_through)
    expect(population.manifest.members).toHaveLength(1)
    await f.collect()
    foreign()
    expect(await f.collect()).toMatchObject({ state: "complete", replayed: true })
  } finally { f.close() }
})

test("a rehashed report cannot replace the exact namespace frozen before deterministic processing", async () => {
  const f = setup()
  try {
    await f.record("Established source"); const completed = await f.collect()
    await f.record("Later unprocessed engineering evidence")
    const report = f.state.learning.automatic.history.report(completed.batch_id!, ACTOR.session_id)!
    const body = structuredClone(report.body) as IncrementReportBody
    body.namespace_through!.ledger++
    const sha256 = digest({ batch_id: completed.batch_id!, member_key: null, body, qualifications: report.qualifications, source_refs: report.source_refs })
    f.state.derived.query("UPDATE learning_evaluation_reports SET body_json=?,sha256=? WHERE id=?").run(canonical(body), sha256, report.id)
    expect(f.state.learning.automatic.history.report(completed.batch_id!, ACTOR.session_id)!.availability).toBe("available")
    expect(() => f.state.learning.automatic.incrementReport(ACTOR.session_id, completed.batch_id!)).toThrow("frozen evidence boundary")
    await expect(f.state.learning.incrementalInterpretation.opportunity(ACTOR, config(), f.access, freshSignal())).rejects.toThrow("frozen evidence boundary")
    expect(f.state.learning.automatic.history.incrementalHead(ACTOR.session_id, incrementalInterpretationScope(method()))).toBeNull()
    await expect(f.collect()).rejects.toThrow("frozen evidence boundary")
  } finally { f.close() }
})

test("interpretation refuses an owned child source before any report/original hydration or population freeze", async () => {
  const f = setup()
  let database: ReturnType<typeof observeReportBodies> | undefined
  try {
    childRecord(f, "protected-child"); await f.collect()
    const order: string[] = []
    database = observeReportBodies(f.state.derived, () => order.push("report-body"))
    f.access.authorizeSources = async sources => {
      if (sources.some(source => source.session_id === "protected-child")) {
        order.push("source-denied"); throw new Error("child source permission revoked")
      }
    }
    const originalResolve = f.access.resolve
    f.access.resolve = async request => {
      if (request.source.session_id === "protected-child") throw new Error("child source permission revoked")
      return originalResolve(request)
    }
    const hydrate = spyOn(f.state.learning.automatic.sources, "resolve")
    const body = spyOn(f.state.learning.automatic.history, "report")
    const population = spyOn(f.state.learning.automatic.history, "freezeRetrospective")
    await expect(f.state.learning.incrementalInterpretation.opportunity(ACTOR, config(), f.access, freshSignal()))
      .rejects.toThrow("child source permission revoked")
    expect(hydrate).not.toHaveBeenCalled(); expect(body).not.toHaveBeenCalled(); expect(population).not.toHaveBeenCalled()
    expect(order).toEqual(["source-denied"])
    hydrate.mockRestore(); body.mockRestore(); population.mockRestore()
    expect(f.state.learning.automatic.history.incrementalHead(ACTOR.session_id, incrementalInterpretationScope(method()))).toBeNull()
    f.access.authorizeSources = async sources => {
      expect(sources.some(source => source.session_id === "protected-child")).toBe(true)
      order.push("source-granted")
    }
    f.access.resolve = originalResolve
    expect(await f.state.learning.incrementalInterpretation.opportunity(ACTOR, config(), f.access, freshSignal()))
      .toMatchObject({ state: "blocked", reason: "evaluator-execution-authority-unavailable" })
    expect(order.indexOf("report-body")).toBeGreaterThan(order.indexOf("source-granted"))
  } finally { database?.mockRestore(); f.close() }
})

test("incremental source authorization detects changed checkpoint metadata before reading report bodies", async () => {
  for (const change of ["dependency", "member-report"]) {
    const f = setup()
    let database: ReturnType<typeof observeReportBodies> | undefined
    try {
      const original = childRecord(f, "protected-child"); const increment = await f.collect()
      const disclosure = f.state.learning.automatic.history.incrementDisclosure(increment.batch_id!, ACTOR.session_id)
      let granted = false
      f.access.authorizeSources = async sources => {
        expect(sources.some(source => source.id === original.id)).toBe(true)
        if (granted) return
        granted = true
        if (change === "dependency") {
          const ref = sources.find(source => source.id === original.id)!
          const extra = { ...ref, id: "new-protected-dependency" }
          const key = digest({ kind: extra.kind, id: extra.id, session_id: extra.session_id, revision: extra.revision, sha256: extra.sha256 })
          f.state.derived.query("INSERT INTO learning_evaluation_dependencies VALUES(?,?,?)").run(disclosure.report!.id, key, canonical(extra))
        } else {
          f.state.derived.query("UPDATE learning_evaluation_reports SET sha256=? WHERE batch_id=? AND member_key IS NOT NULL")
            .run(digest("Changed pending member checkpoint"), increment.batch_id!)
        }
      }
      const bodies: string[] = []
      database = observeReportBodies(f.state.derived, body => bodies.push(body))
      await expect(f.state.learning.incrementalInterpretation.opportunity(ACTOR, config(), f.access, freshSignal()))
        .rejects.toThrow("source dependencies changed during authorization")
      expect(bodies).toEqual([])
      expect(f.state.learning.automatic.history.incrementalHead(ACTOR.session_id, incrementalInterpretationScope(method()))).toBeNull()
    } finally { database?.mockRestore(); f.close() }
  }
})

test("incremental report corruption remains rejected after its metadata-only source grant", async () => {
  const f = setup()
  let database: ReturnType<typeof observeReportBodies> | undefined
  try {
    childRecord(f, "protected-child"); const increment = await f.collect()
    const disclosure = f.state.learning.automatic.history.incrementDisclosure(increment.batch_id!, ACTOR.session_id)
    f.state.derived.query("UPDATE learning_evaluation_reports SET body_json=? WHERE id=?")
      .run(canonical({ altered: "Protected report body" }), disclosure.report!.id)
    const order: string[] = []
    database = observeReportBodies(f.state.derived, () => order.push("report-body"))
    f.access.authorizeSources = async sources => {
      expect(sources.some(source => source.session_id === "protected-child")).toBe(true)
      order.push("source-granted")
    }
    await expect(f.state.learning.incrementalInterpretation.opportunity(ACTOR, config(), f.access, freshSignal()))
      .rejects.toThrow("report integrity mismatch")
    expect(order[0]).toBe("source-granted")
    expect(order).toContain("report-body")
    expect(f.state.learning.automatic.history.incrementalHead(ACTOR.session_id, incrementalInterpretationScope(method()))).toBeNull()
  } finally { database?.mockRestore(); f.close() }
})

test("pending incremental disclosure binds newly published member checkpoints even when their source union is unchanged", async () => {
  const f = setup()
  let database: ReturnType<typeof observeReportBodies> | undefined
  try {
    const selected = [await f.record("First selected original"), await f.record("Second selected original")]
    const retained = await f.record("Retained context outside this increment", "concern")
    const automatic = f.state.learning.automatic, history = automatic.history
    const ref = (id: string) => automatic.sources.retrospectiveOriginal("ledger-record", id, ACTOR.session_id, ACTOR.session_id)!.ref
    const batch = history.freeze({ owner_session: ACTOR.session_id, scope_key: INCREMENTAL_SCOPE,
      source_store_id: automatic.sources.namespace, method: INCREMENTAL_METHOD, boundary: { from_ledger: 0, through_ledger: 2 },
      members: selected.map((record, index) => ({ key: "selected-" + index, kind: "session", source_refs: [ref(record.id)] })) })
    const acquired = history.claim(batch.id, "fixture-worker")
    if (acquired.status !== "claimed") throw new Error("Fixture did not claim its increment")
    const empty = history.incrementDisclosure(batch.id, ACTOR.session_id)
    history.checkpoint(acquired.claim, "selected-0", { body: { finding: "First result retains prior context" },
      dependencies: [ref(retained.id)], qualifications: [] })
    const first = history.incrementDisclosure(batch.id, ACTOR.session_id)
    expect(first.report).toBeNull()
    expect(first.source_refs.some(source => source.id === retained.id)).toBe(true)
    expect(first.disclosure_sha256).not.toBe(empty.disclosure_sha256)
    history.checkpoint(acquired.claim, "selected-1", { body: { finding: "Second selected result" }, dependencies: [], qualifications: [] })
    const bodies: string[] = []
    database = observeReportBodies(f.state.derived, body => bodies.push(body))
    const second = history.incrementDisclosure(batch.id, ACTOR.session_id)
    expect(second.report).toBeNull()
    expect(second.source_refs).toEqual(first.source_refs)
    expect(second.disclosure_sha256).not.toBe(first.disclosure_sha256)
    let read = false
    expect(() => history.withIncrementDisclosures(ACTOR.session_id, { [batch.id]: first.disclosure_sha256 }, () => { read = true }))
      .toThrow("disclosure changed")
    expect(read).toBe(false)
    expect(bodies).toEqual([])
  } finally { database?.mockRestore(); f.close() }
})

test("previous S5 dependencies are admitted before reading its body even when the new deterministic increment no longer retains them", async () => {
  const f = setup()
  let n: ReturnType<typeof native> | undefined
  try {
    childRecord(f, "previous-result-child", "result"); await f.collect()
    await f.state.learning.incrementalInterpretation.opportunity(ACTOR, config(), f.access, freshSignal())
    n = native(f); expect((await n.run()).state).toBe("complete")
    await f.record("Later root work, with no retained child concern"); await f.collect()
    const priorBody = spyOn(f.state.learning.automatic.history, "readEvaluatorInterpretation")
    const hydrate = spyOn(f.state.learning.automatic.sources, "resolve")
    f.access.authorizeSources = async sources => {
      if (sources.some(source => source.session_id === "previous-result-child")) throw new Error("prior S5 source denied")
    }
    await expect(n.engine.opportunity(ACTOR, config(), f.access, freshSignal())).rejects.toThrow("prior S5 source denied")
    expect(priorBody).not.toHaveBeenCalled(); expect(hydrate).not.toHaveBeenCalled()
    priorBody.mockRestore(); hydrate.mockRestore()
    expect(n.fixture.base.counts().effects).toBe(1)
  } finally { n?.fixture.close(); f.close() }
})

test("frozen interpretation recovery authorizes retained originals but excludes a later unrelated denied participant", async () => {
  const f = setup()
  let n: ReturnType<typeof native> | undefined
  try {
    const earlier = childRecord(f, "retained-child"); await f.collect()
    await f.state.learning.incrementalInterpretation.opportunity(ACTOR, config(), f.access, freshSignal())
    n = native(f); expect((await n.run()).state).toBe("complete")
    n.fixture.close(); n = undefined
    await f.record("Later root increment retains the earlier unresolved child concern"); await f.collect()
    await f.state.learning.incrementalInterpretation.opportunity(ACTOR, config(), f.access, freshSignal())
    const frozen = pendingPopulation(f), pending = f.state.learning.incrementalInterpretation.progress(ACTOR.session_id, config()).pending!
    expect(frozen.manifest.members.some(member => member.source.id === earlier.id)).toBe(true)
    childRecord(f, "later-denied-child", "result"); await f.collect()
    const permissions: EvaluationSourceRef[][] = []
    let revoked = true
    f.access.authorizeSources = async sources => {
      permissions.push(structuredClone(sources))
      if (sources.some(source => source.session_id === "later-denied-child")) throw new Error("unrelated later child denied")
      if (revoked && sources.some(source => source.session_id === "retained-child")) throw new Error("selected retained child denied")
    }
    const hydrate = spyOn(f.state.learning.automatic.sources, "resolve")
    n = native(f)
    await expect(n.run()).rejects.toThrow("selected retained child denied")
    expect(hydrate).not.toHaveBeenCalled(); hydrate.mockRestore()
    revoked = false
    expect((await n.run()).state).toBe("complete")
    expect(permissions.length).toBeGreaterThan(1)
    expect(permissions.every(sources => !sources.some(source => source.session_id === "later-denied-child"))).toBe(true)
    expect(permissions.some(sources => sources.some(source => source.id === earlier.id))).toBe(true)
    expect(n.engine.progress(ACTOR.session_id, config()).processed!.sequence).toBe(pending.through_sequence)
    expect(f.state.learning.automatic.history.retrospectivePopulation(frozen.population_id, ACTOR.session_id).manifest_sha256)
      .toBe(frozen.manifest_sha256)
  } finally { n?.fixture.close(); f.close() }
})

test("source revocation after S5 publication prevents the method checkpoint and recovery reuses the same effect", async () => {
  const f = setup()
  let n: ReturnType<typeof native> | undefined
  try {
    const source = await f.record("Original whose access is revoked during publication"); await f.collect()
    await f.state.learning.incrementalInterpretation.opportunity(ACTOR, config(), f.access, freshSignal())
    n = native(f)
    let revoked = false
    f.access.authorizeSources = async sources => {
      if (revoked && sources.some(ref => ref.id === source.id)) throw new Error("source revoked before checkpoint")
    }
    const publish = n.fixture.runtime.publish.bind(n.fixture.runtime)
    const publishing = spyOn(n.fixture.runtime, "publish").mockImplementation(async (...args) => {
      const result = await publish(...args); revoked = true; return result
    })
    expect(await n.run()).toMatchObject({ state: "blocked", reason: "source revoked before checkpoint" })
    expect(n.engine.progress(ACTOR.session_id, config()).processed).toBeNull()
    expect(n.fixture.base.counts().effects).toBe(1)
    publishing.mockRestore(); revoked = false
    expect((await n.run()).state).toBe("complete")
    expect(n.fixture.base.counts().effects).toBe(1)
  } finally { n?.fixture.close(); f.close() }
})
