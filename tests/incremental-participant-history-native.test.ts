import { expect, spyOn, test } from "bun:test"
import { Database } from "bun:sqlite"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { INCREMENTAL_SCOPE, type IncrementReportBody } from "../src/automatic-learning.js"
import { IncrementalInterpretation, incrementalInterpretationScope } from "../src/incremental-interpretation.js"
import type { IncrementalInterpretationAccess } from "../src/incremental-interpretation.js"
import { canonical, digest } from "../src/model.js"
import { ACTOR, POLICY, freshSignal, method, openState } from "./helpers/evaluator-execution-fixture.js"
import { publicationFixture } from "./helpers/evaluator-publication-fixture.js"

const settings = { enabled: true, method: method(), budget_policy: POLICY, min_sources: 1, max_age_ms: 60000, min_interval_ms: 0 }
const backupCommand = new URL("../tools/learning-state-backup.py", import.meta.url).pathname
const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex")
const files = (directory: string) => Object.fromEntries(readdirSync(directory).filter(name => name !== "loom-state-manifest.json").sort()
  .map(name => [name, { size: statSync(join(directory, name)).size, sha256: sha(readFileSync(join(directory, name))) }]))

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "loom-participant-history-")), project = join(root, "project")
  mkdirSync(project)
  const source = join(root, digest({ project: "participant-history", canonical: project })), state = openState(source)
  const automatic = state.learning.automatic
  const access: IncrementalInterpretationAccess = { authorize: async () => {}, authorizeSources: async () => {}, resolve: async request => {
    const original = automatic.sources.resolve(request.source, request.source_store_id)
    return original ? { ...request, status: "available", source: original.ref, value: original.value } : { ...request, status: "missing" }
  } }
  return { root, project, source, state, automatic, access,
    child(session: string, kind: "result" | "concern" = "result", parent = ACTOR.session_id) {
      const dispatch = automatic.dispatches.begin({ session_id: parent, agent: ACTOR.agent }, { session_id: parent, message_id: "message-" + session,
        call_id: "call-" + session }, ACTOR.agent, digest("work-" + session))
      automatic.dispatches.bind(dispatch.dispatch_id, { id: session, parentID: parent, agent: ACTOR.agent })
      automatic.dispatches.prompt(dispatch.dispatch_id, session, "input-" + session)
      const record = state.store.record({ session_id: session, agent: ACTOR.agent }, undefined, { kind, statement: "Owned work from " + session })
      automatic.dispatches.settle(session, "input-" + session)
      return { dispatch, record }
    },
    async collect() {
      let result = await automatic.run(ACTOR.session_id, async () => {}, freshSignal(), { incremental: true, max_sources: 1000 })
      for (let count = 0; result.state === "pending" && count < 10; count++)
        result = await automatic.run(ACTOR.session_id, async () => {}, freshSignal(), { incremental: true, max_sources: 1000 })
      if (result.state !== "complete" || !result.batch_id) throw new Error("Fixture increment did not complete")
      return result.batch_id
    },
    body(id: string) { return automatic.history.report(id, ACTOR.session_id)!.body as IncrementReportBody },
    plan() { return state.learning.incrementalInterpretation.opportunity(ACTOR, settings, access, freshSignal()) },
    pending() {
      const batch = automatic.history.incrementalHead(ACTOR.session_id, incrementalInterpretationScope(settings.method))!
      return { batch, population: automatic.history.retrospectivePopulation(String(batch.boundary.population_id), ACTOR.session_id) }
    },
    close() { state.close(); rmSync(root, { recursive: true, force: true }) },
  }
}

test("interpretation combines immutable retired participant pages without admitting later children", async () => {
  const f = fixture()
  let live: ReturnType<typeof spyOn> | undefined
  try {
    const first = f.child("earlier-child"), firstBatch = await f.collect()
    const second = f.child("current-child"), secondBatch = await f.collect()
    expect(f.body(secondBatch).participation!.participants.map(item => item.dispatch_id)).toEqual([second.dispatch.dispatch_id])
    f.child("later-denied-child")
    f.access.authorizeSources = async sources => {
      if (sources.some(source => source.session_id === "later-denied-child")) throw new Error("Later unrelated source denied")
    }
    live = spyOn(f.automatic.sources, "participation")
    expect(await f.plan()).toMatchObject({ state: "blocked", reason: "evaluator-execution-authority-unavailable" })
    expect(live).not.toHaveBeenCalled()
    const { batch, population } = f.pending()
    expect(JSON.parse(String(batch.boundary.source_batches)).map((item: { batch_id: string }) => item.batch_id)).toEqual([firstBatch, secondBatch])
    expect(population.manifest.members.map(member => member.source.id).sort()).toEqual([first.record.id, second.record.id].sort())
    const selection = population.manifest.selection
    if (selection.mode !== "explicit-subject") throw new Error("Expected exact interpretation subject")
    expect(selection.participation!.participants.map(item => item.dispatch_id).sort())
      .toEqual([first.dispatch.dispatch_id, second.dispatch.dispatch_id].sort())
    expect(f.automatic.history.incrementalHead(ACTOR.session_id, INCREMENTAL_SCOPE, true)!.id).toBe(secondBatch)
  } finally { live?.mockRestore(); f.close() }
})

test("a later bounded interpretation preserves retired findings and previous navigation without lifetime participant scope", async () => {
  const f = fixture(), producers: Array<ReturnType<typeof publicationFixture>> = []
  try {
    const children: Array<ReturnType<typeof f.child>> = []
    const batches: string[] = []
    for (let index = 0; index < 65; index++) {
      children.push(f.child("child-" + index, index === 0 ? "concern" : "result"))
      batches.push(await f.collect())
    }
    const firstReport = canonical(f.automatic.history.report(batches[0]!, ACTOR.session_id))
    expect(await f.plan()).toMatchObject({ state: "blocked", reason: "evaluator-execution-authority-unavailable" })
    const first = f.pending()
    expect(first.population.manifest.members).toHaveLength(64)
    expect(JSON.parse(String(first.batch.boundary.source_batches)).at(-1).batch_id).toBe(batches[63])
    const firstProducer = publicationFixture(f.state, ACTOR, { manifest: first.population.manifest, resolve: f.access.resolve,
      authorityPath: join(f.root, "first-authority.sqlite"), claims: 1 })
    producers.push(firstProducer)
    const firstEngine = new IncrementalInterpretation(f.automatic, f.state.learning.populations, f.state.learning.evaluator, firstProducer.runtime)
    const firstResult = await firstEngine.opportunity(ACTOR, settings, f.access, freshSignal())
    expect(firstResult.state).toBe("complete")

    expect(await f.plan()).toMatchObject({ state: "blocked", reason: "evaluator-execution-authority-unavailable" })
    const next = f.pending(), selection = next.population.manifest.selection
    if (selection.mode !== "explicit-subject") throw new Error("Expected exact interpretation subject")
    expect(selection.participation!.participants.map(item => item.dispatch_id).sort())
      .toEqual([children[0]!.dispatch.dispatch_id, children[64]!.dispatch.dispatch_id].sort())
    expect(next.population.manifest.members.map(member => member.source.id).sort())
      .toEqual([children[0]!.record.id, children[64]!.record.id].sort())
    expect(next.population.manifest.coverage.incremental).toMatchObject({ new_sources: 1, earlier_context_sources: 1,
      previous_interpretation: { batch_id: firstResult.interpretation!.batch_id, relation: "context" } })
    const retained = f.body(batches[64]!).retained.concerns[0]!
    expect(retained).toMatchObject({ source: { id: children[0]!.record.id }, origin: { batch_id: batches[0] } })
    const nextProducer = publicationFixture(f.state, ACTOR, { manifest: next.population.manifest, resolve: f.access.resolve,
      authorityPath: join(f.root, "next-authority.sqlite"), claims: 1 })
    producers.push(nextProducer)
    const nextEngine = new IncrementalInterpretation(f.automatic, f.state.learning.populations, f.state.learning.evaluator, nextProducer.runtime)
    const nextResult = await nextEngine.opportunity(ACTOR, settings, f.access, freshSignal())
    expect(nextResult.state).toBe("complete")
    expect(nextProducer.interpretation.prior_interpretations).toEqual([])
    expect(nextEngine.progress(ACTOR.session_id, settings).state).toBe("caught-up")
    expect(canonical(f.automatic.history.report(batches[0]!, ACTOR.session_id))).toBe(firstReport)
    expect(firstProducer.base.counts().effects).toBe(1)
    expect(nextProducer.base.counts().effects).toBe(1)
  } finally { for (const producer of producers) producer.close(); f.close() }
})

test("interpretation shortens its oldest checkpoint prefix before combined participant coverage exceeds 64", async () => {
  const f = fixture()
  try {
    const first = Array.from({ length: 33 }, (_, index) => f.child("first-" + index))
    const firstBatch = await f.collect()
    for (let index = 0; index < 33; index++) f.child("next-" + index)
    const nextBatch = await f.collect()
    f.access.authorizeSources = async sources => {
      if (sources.some(source => source.session_id?.startsWith("next-"))) throw new Error("Later prefix source denied")
    }
    expect(await f.plan()).toMatchObject({ state: "blocked", reason: "evaluator-execution-authority-unavailable" })
    const { batch, population } = f.pending()
    expect(JSON.parse(String(batch.boundary.source_batches)).map((item: { batch_id: string }) => item.batch_id)).toEqual([firstBatch])
    expect(population.manifest.members.map(member => member.source.id).sort()).toEqual(first.map(item => item.record.id).sort())
    expect(batch.boundary.through_sequence).toBe(f.automatic.history.frozenIncrement(firstBatch, ACTOR.session_id).sequence)
    expect(f.automatic.history.frozenIncrement(nextBatch, ACTOR.session_id).sequence).toBeGreaterThan(Number(batch.boundary.through_sequence))
    expect(f.state.learning.incrementalInterpretation.progress(ACTOR.session_id, settings).processed).toBeNull()
  } finally { f.close() }
})

function stoppedFiles(f: ReturnType<typeof fixture>) {
  f.state.close()
  const backup = join(f.root, "backup"), destinationParent = join(f.root, "restored")
  mkdirSync(destinationParent)
  const destination = join(destinationParent, f.source.slice(f.source.lastIndexOf("/") + 1))
  const flags = ["--project-id", "participant-history", "--project-canonical", f.project,
    "--loom-revision", "31f89d6acc218670aa7d9e3843fa3e74fb6309f1", "--package-version", "2.0.0-alpha.1"]
  const run = (operation: "backup" | "restore") => Bun.spawnSync(["python3", backupCommand, operation,
    ...(operation === "backup" ? ["--source-dir", f.source, "--backup-dir", backup] : ["--backup-dir", backup, "--destination-dir", destination]), ...flags],
    { env: { ...process.env, LOOM_WRITERS_STOPPED: "yes" } })
  return { backup, destination, run }
}

async function stoppedHistory() {
  const f = fixture()
  try {
    f.child("retained-child", "concern"); await f.collect(); await f.plan()
    const first = f.pending(), producer = publicationFixture(f.state, ACTOR, { manifest: first.population.manifest, resolve: f.access.resolve,
      authorityPath: join(f.root, "prior-authority.sqlite"), claims: 1 })
    try {
      const engine = new IncrementalInterpretation(f.automatic, f.state.learning.populations, f.state.learning.evaluator, producer.runtime)
      const result = await engine.opportunity(ACTOR, settings, f.access, freshSignal())
      if (result.state !== "complete") throw new Error("Fixture prior interpretation did not publish")
    } finally { producer.close() }
    f.child("current-child"); await f.collect(); await f.plan()
    const expected = f.pending()
    const latest = await f.collect()
    const positions = f.state.derived.query("SELECT rowid AS position,id FROM learning_dispatch_bindings ORDER BY rowid").all()
    return { ...f, ...stoppedFiles(f), latest, expected, positions }
  } catch (error) { f.close(); throw error }
}
const ok = (result: ReturnType<Awaited<ReturnType<typeof stoppedHistory>>["run"]>) => {
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
}

test("paired byte-copy restore preserves retired participant evidence, retained origins and dispatch positions", async () => {
  const f = await stoppedHistory()
  try {
    const original = files(f.source)
    ok(f.run("backup")); ok(f.run("restore"))
    expect(files(f.source)).toEqual(original); expect(files(f.destination)).toEqual(original)
    const restored = openState(f.destination)
    try {
      expect(restored.derived.query("SELECT rowid AS position,id FROM learning_dispatch_bindings ORDER BY rowid").all()).toEqual(f.positions)
      expect(restored.learning.automatic.history.retrospectivePopulation(f.expected.population.population_id, ACTOR.session_id))
        .toEqual(f.expected.population)
      expect(restored.learning.incrementalInterpretation.progress(ACTOR.session_id, settings).pending!.batch_id).toBe(f.expected.batch.id)
      expect(await restored.learning.automatic.run(ACTOR.session_id, async () => {}, freshSignal(), { incremental: true }))
        .toMatchObject({ state: "complete", batch_id: f.latest, replayed: true })
    } finally { restored.close() }
  } finally { f.close() }
})

test("paired restore rejects a rehashed dispatch cursor jump beyond its exact frozen page", async () => {
  const f = await stoppedHistory()
  try {
    ok(f.run("backup"))
    const db = new Database(join(f.backup, "learning.sqlite"))
    try {
      const row = db.query("SELECT * FROM learning_evaluation_batches WHERE id=?").get(f.latest) as {
        owner_session: string; scope_key: string; source_store_id: string; boundary_json: string; method_json: string; membership_sha256: string }
      const boundary = JSON.parse(row.boundary_json), cursor = JSON.parse(boundary.dispatch_through)
      cursor.order++; boundary.dispatch_through = canonical(cursor)
      const identity = digest({ owner: row.owner_session, scope: row.scope_key, namespace: row.source_store_id,
        boundary, method: JSON.parse(row.method_json), membership: row.membership_sha256 })
      db.query("UPDATE learning_evaluation_batches SET boundary_json=?,identity=? WHERE id=?").run(canonical(boundary), identity, f.latest)
    } finally { db.close(true) }
    const path = join(f.backup, "loom-state-manifest.json"), manifest = JSON.parse(readFileSync(path, "utf8"))
    manifest.files = files(f.backup); writeFileSync(path, JSON.stringify(manifest))
    const result = f.run("restore")
    expect(result.exitCode).not.toBe(0)
    expect(result.stderr.toString()).toContain("Engineering dispatch continuation")
    expect(existsSync(f.destination)).toBe(false)
  } finally { f.close() }
})

test("paired restore preserves committed ancestor context when a settled subtree spans participant pages", async () => {
  const f = fixture()
  try {
    const parent = f.automatic.dispatches.begin(ACTOR, { session_id: ACTOR.session_id, message_id: "parent-message", call_id: "parent-call" },
      ACTOR.agent, digest("nested engineering"))
    f.automatic.dispatches.bind(parent.dispatch_id, { id: "nested-parent", parentID: ACTOR.session_id, agent: ACTOR.agent })
    f.automatic.dispatches.prompt(parent.dispatch_id, "nested-parent", "parent-input")
    for (let index = 0; index < 70; index++) f.child("grandchild-" + index, "result", "nested-parent")
    f.automatic.dispatches.settle("nested-parent", "parent-input")
    const first = await f.collect(), second = await f.collect()
    expect(second).not.toBe(first)
    expect(f.body(first).new_sources + f.body(second).new_sources).toBe(70)
    const body = f.body(second), ancestor = body.participation!.participants.find(item => item.dispatch_id === parent.dispatch_id)!
    expect(body.participant_from!.find(item => item.dispatch_id === parent.dispatch_id)!.through).toEqual(ancestor.through)
    const stopped = stoppedFiles(f), original = files(f.source)
    ok(stopped.run("backup")); ok(stopped.run("restore"))
    expect(files(stopped.destination)).toEqual(original)
    const restored = openState(stopped.destination)
    try {
      expect(restored.learning.automatic.history.report(second, ACTOR.session_id)!.body).toEqual(body)
      expect(await restored.learning.automatic.run(ACTOR.session_id, async () => {}, freshSignal(), { incremental: true }))
        .toMatchObject({ state: "complete", batch_id: second, replayed: true })
    } finally { restored.close() }
  } finally { f.close() }
})

for (const bookkeeping of [false, true]) test("retained participant scope narrows the oldest prefix before requesting the next denied child"
  + (bookkeeping ? " after no-eligible-change bookkeeping" : ""), async () => {
  const f = fixture()
  let producer: ReturnType<typeof publicationFixture> | undefined, hydrate: ReturnType<typeof spyOn> | undefined
  try {
    const concerns = Array.from({ length: 63 }, (_, index) => f.child("child-" + (index + 1), "concern"))
    const priorBatch = await f.collect()
    expect(f.body(priorBatch).retained.concerns).toHaveLength(63)
    expect(await f.plan()).toMatchObject({ state: "blocked", reason: "evaluator-execution-authority-unavailable" })
    const prior = f.pending()
    expect(prior.population.manifest.members).toHaveLength(63)
    producer = publicationFixture(f.state, ACTOR, { manifest: prior.population.manifest, resolve: f.access.resolve,
      authorityPath: join(f.root, "retained-authority.sqlite"), claims: 1 })
    const engine = new IncrementalInterpretation(f.automatic, f.state.learning.populations, f.state.learning.evaluator, producer.runtime)
    const published = await engine.opportunity(ACTOR, settings, f.access, freshSignal())
    expect(published.state).toBe("complete")
    if (bookkeeping) {
      const empty = f.automatic.dispatches.begin(ACTOR, { session_id: ACTOR.session_id, message_id: "empty-message", call_id: "empty-call" },
        ACTOR.agent, digest("empty work"))
      f.automatic.dispatches.bind(empty.dispatch_id, { id: "empty-child", parentID: ACTOR.session_id, agent: ACTOR.agent })
      f.automatic.dispatches.prompt(empty.dispatch_id, "empty-child", "empty-input")
      f.automatic.dispatches.settle("empty-child", "empty-input")
      const emptyBatch = await f.collect()
      expect(f.body(emptyBatch).new_sources).toBe(0)
      expect(await f.plan()).toMatchObject({ state: "complete", interpretation: null })
      const complete = f.automatic.history.incrementalHead(ACTOR.session_id, incrementalInterpretationScope(settings.method), true)!
      expect(complete.boundary.kind).toBe("no-eligible-change")
      const subject = f.automatic.subjects.read(String(complete.boundary.subject_id), ACTOR.session_id, String(complete.boundary.subject_sha256))
      expect(subject.participation!.participants).toHaveLength(64)
    }
    const child64 = f.child("child-64"), firstNew = await f.collect()
    f.child("child-65"); const secondNew = await f.collect()
    expect(firstNew).not.toBe(secondNew)
    for (const batch of [firstNew, secondNew]) {
      expect(f.body(batch).retained.concerns).toHaveLength(63)
      expect(f.body(batch).participation!.participants).toHaveLength(1)
    }
    const grants: string[][] = []
    hydrate = spyOn(f.automatic.sources, "resolve")
    f.access.authorizeSources = async sources => {
      const sessions = [...new Set(sources.map(source => source.session_id!))]
      grants.push(sessions)
      if (sessions.includes("child-65")) throw new Error("Probe denied only child-65")
    }
    expect(await f.plan()).toMatchObject({ state: "blocked", reason: "evaluator-execution-authority-unavailable" })
    const next = f.pending(), selection = next.population.manifest.selection
    if (selection.mode !== "explicit-subject") throw new Error("Expected exact interpretation subject")
    expect(selection.participation!.participants).toHaveLength(64)
    expect(JSON.parse(String(next.batch.boundary.source_batches)).map((item: { batch_id: string }) => item.batch_id)).toEqual([firstNew])
    expect(next.population.manifest.members.map(member => member.source.id).sort())
      .toEqual([...concerns.map(item => item.record.id), child64.record.id].sort())
    expect(grants.every(sessions => !sessions.includes("child-65"))).toBe(true)
  } finally { hydrate?.mockRestore(); producer?.close(); f.close() }
})

test("an oldest checkpoint requiring more than 64 retained participant scopes stops before grants without discarding evidence", async () => {
  const f = fixture()
  let producer: ReturnType<typeof publicationFixture> | undefined, hydrate: ReturnType<typeof spyOn> | undefined
  try {
    for (let index = 0; index < 64; index++) f.child("retained-" + index, "concern")
    const retainedBatch = await f.collect()
    expect(await f.plan()).toMatchObject({ state: "blocked", reason: "evaluator-execution-authority-unavailable" })
    const prior = f.pending()
    producer = publicationFixture(f.state, ACTOR, { manifest: prior.population.manifest, resolve: f.access.resolve,
      authorityPath: join(f.root, "full-retained-authority.sqlite"), claims: 1 })
    const engine = new IncrementalInterpretation(f.automatic, f.state.learning.populations, f.state.learning.evaluator, producer.runtime)
    expect(await engine.opportunity(ACTOR, settings, f.access, freshSignal())).toMatchObject({ state: "complete" })
    const priorReport = canonical(f.automatic.history.report(retainedBatch, ACTOR.session_id))
    f.child("next-child"); const nextBatch = await f.collect()
    expect(f.body(nextBatch).retained.concerns).toHaveLength(64)
    let grants = 0
    f.access.authorizeSources = async () => { grants++ }
    hydrate = spyOn(f.automatic.sources, "resolve")
    await expect(f.plan()).rejects.toThrow("Incremental interpretation participant bound exceeded; no evidence was discarded")
    expect(grants).toBe(0)
    expect(hydrate).not.toHaveBeenCalled()
    expect(f.automatic.history.incrementalHead(ACTOR.session_id, incrementalInterpretationScope(settings.method))!.id).toBe(prior.batch.id)
    expect(f.automatic.history.incrementalHead(ACTOR.session_id, INCREMENTAL_SCOPE, true)!.id).toBe(nextBatch)
    expect(canonical(f.automatic.history.report(retainedBatch, ACTOR.session_id))).toBe(priorReport)
    expect(f.body(nextBatch).retained.concerns).toHaveLength(64)
  } finally { hydrate?.mockRestore(); producer?.close(); f.close() }
})

test("a withdrawn dependency outside the prior subject isolates the oldest checkpoint without granting later children", async () => {
  const f = fixture()
  try {
    const child = { session_id: "withdrawn-wrapper-child", agent: ACTOR.agent }
    const invocation = { session_id: child.session_id, message_id: "wrapper-message", call_id: "wrapper-call" }
    const dispatch = f.automatic.dispatches.begin(ACTOR, { session_id: ACTOR.session_id, message_id: "dispatch-message", call_id: "dispatch-call" },
      ACTOR.agent, digest("wrapper work"))
    f.automatic.dispatches.bind(dispatch.dispatch_id, { id: child.session_id, parentID: ACTOR.session_id, agent: ACTOR.agent })
    f.automatic.dispatches.prompt(dispatch.dispatch_id, child.session_id, "wrapper-input")
    f.state.store.observe(child, undefined, { phase: "finished", status: "error", tool: "codemode",
      message_id: invocation.message_id, call_id: invocation.call_id })
    f.automatic.dispatches.settle(child.session_id, "wrapper-input")
    const original = await f.collect()
    expect(f.body(original).retained.concerns).toHaveLength(1)
    const batches = [original]
    for (let index = 0; index < 128; index++) {
      const excluded = { session_id: ACTOR.session_id, message_id: "excluded-message-" + index, call_id: "excluded-call-" + index }
      f.state.store.observe(ACTOR, undefined, { phase: "finished", status: "error", tool: "codemode",
        message_id: excluded.message_id, call_id: excluded.call_id })
      f.automatic.subjects.recordActivity({ actor: ACTOR, invocation: excluded, phase: "evidence-retrieval", outcome: "failed" })
      batches.push(await f.collect())
    }
    f.child("later-denied-child"); const later = await f.collect()
    // These immutable reports predate exact learning attribution. Once their
    // original is withdrawn, a no-inference checkpoint need not retain its scope.
    f.automatic.subjects.recordActivity({ actor: child, invocation, phase: "evidence-retrieval", outcome: "failed" })
    for (let index = 0; index < 2; index++) expect(await f.plan()).toMatchObject({ state: "complete", interpretation: null })
    const complete = f.automatic.history.incrementalHead(ACTOR.session_id, incrementalInterpretationScope(settings.method), true)!
    const previous = f.automatic.subjects.read(String(complete.boundary.subject_id), ACTOR.session_id, String(complete.boundary.subject_sha256))
    expect(previous.participation?.participants ?? []).toHaveLength(0)
    const grants: string[][] = []
    f.access.authorizeSources = async sources => {
      const sessions = [...new Set(sources.map(source => source.session_id!))]; grants.push(sessions)
      if (sessions.includes("later-denied-child")) throw new Error("Later unrelated child denied")
    }
    expect(await f.plan()).toMatchObject({ state: "complete", interpretation: null })
    const next = f.automatic.history.incrementalHead(ACTOR.session_id, incrementalInterpretationScope(settings.method), true)!
    expect(JSON.parse(String(next.boundary.source_batches)).map((item: { batch_id: string }) => item.batch_id)).toEqual([batches.at(-1)])
    expect(grants.length).toBeGreaterThan(0)
    expect(grants.every(sessions => !sessions.includes("later-denied-child"))).toBe(true)
    expect(f.automatic.history.incrementalHead(ACTOR.session_id, INCREMENTAL_SCOPE, true)!.id).toBe(later)
  } finally { f.close() }
})
