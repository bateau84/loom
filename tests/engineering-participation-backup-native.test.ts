import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { canonical, digest } from "../src/model.js"
import { INCREMENTAL_SCOPE } from "../src/automatic-learning.js"
import { ACTOR, POLICY, freshSignal, method, openState } from "./helpers/evaluator-execution-fixture.js"

const command = new URL("../tools/learning-state-backup.py", import.meta.url).pathname
const sha = (input: string | Uint8Array) => createHash("sha256").update(input).digest("hex")
const files = (directory: string) => Object.fromEntries(readdirSync(directory).filter(name => name !== "loom-state-manifest.json").sort()
  .map(name => [name, { size: statSync(join(directory, name)).size, sha256: sha(readFileSync(join(directory, name))) }]))

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), "loom-participant-backup-")), project = join(root, "project")
  mkdirSync(project)
  const source = join(root, digest({ project: "participant-backup", canonical: project })), state = openState(source)
  let expected: any
  try {
    const engine = state.learning.automatic
    const original = state.store.record(ACTOR, undefined, { kind: "result", statement: "Engineering root source" })
    const dispatch = engine.dispatches.begin(ACTOR, { session_id: ACTOR.session_id, message_id: "m", call_id: "c" }, "evaluator", digest("engineering"))
    engine.dispatches.bind(dispatch.dispatch_id, { id: "child", parentID: ACTOR.session_id, agent: "evaluator" })
    engine.dispatches.prompt(dispatch.dispatch_id, "child", "child-input")
    const child = state.store.record({ session_id: "child", agent: "evaluator" }, undefined, { kind: "concern", statement: "Child evidence remains unresolved" })
    engine.dispatches.settle("child", "child-input")
    for (let n = 0; n < 20; n++) {
      const result = await engine.run(ACTOR.session_id, async () => {}, freshSignal(), { incremental: true, max_sources: 1 })
      if (result.replayed) break
      if (n === 19) throw new Error("Participant checkpoint did not converge")
    }
    const subject = engine.subjects.establish(ACTOR, { target: { kind: "session", id: ACTOR.session_id }, question: "Inspect the selected engineering trajectory" })
    const refs = [[ACTOR.session_id, original.id], ["child", child.id]].map(([session, id]) =>
      engine.sources.retrospectiveOriginal("ledger-record", id!, session!, ACTOR.session_id)!.ref)
    const population = engine.history.freezeRetrospective(ACTOR, state.learning.populations.fromSources(subject, refs))
    const settings = { enabled: true, method: method(), budget_policy: POLICY, min_sources: 1, max_age_ms: 60000, min_interval_ms: 0 }
    await state.learning.incrementalInterpretation.opportunity(ACTOR, settings, { authorize: async () => {}, authorizeSources: async () => {}, resolve: async request => {
      const original = engine.sources.resolve(request.source, request.source_store_id)
      return { ...request, ...(original ? { status: "available" as const, source: original.ref, value: original.value } : { status: "missing" as const }) }
    } }, freshSignal())
    const recipientSubject = { source_store_id: engine.sources.namespace, owner_session: ACTOR.session_id, batch_id: "qualified-fixture-batch",
      request_id: "qualified-fixture-request", attempt_id: "qualified-fixture-attempt", manifest_sha256: digest("request"), semantic_key: digest("recipient") }
    await engine.history.recipients.prepare(recipientSubject, "evaluator", { async create() { return { id: "learning-root", agent: "evaluator" } },
      async get(id) { return { id, agent: "evaluator" } }, async empty() { return true } })
    engine.subjects.registerSessionDescendant({ child_session_id: "learning-helper", native_parent_session_id: "learning-root" })
    state.store.record({ session_id: "learning-helper", agent: "evaluator" }, undefined, { kind: "concern", statement: "Learning retrieval failure is excluded" })
    expected = { dispatch, subject, population, settings, recipientSubject,
      head: engine.history.incrementalHead(ACTOR.session_id, INCREMENTAL_SCOPE, true)!,
      reports: engine.history.listScope(ACTOR.session_id, INCREMENTAL_SCOPE, { direction: "asc" }).items.map(batch =>
        ({ id: batch.id, report: engine.history.report(batch.id, ACTOR.session_id) })) }
  } catch (error) { state.close(); rmSync(root, { recursive: true, force: true }); throw error }
  state.close()
  const backup = join(root, "backup"), destinationParent = join(root, "restored")
  mkdirSync(destinationParent)
  const destination = join(destinationParent, source.slice(source.lastIndexOf("/") + 1))
  const flags = ["--project-id", "participant-backup", "--project-canonical", project, "--loom-revision", "ef4eb3c02b62add05ebcf566eb9d78a740b3e4db", "--package-version", "2.0.0-alpha.1"]
  const run = (operation: "backup" | "restore") => Bun.spawnSync(["python3", command, operation,
    ...(operation === "backup" ? ["--source-dir", source, "--backup-dir", backup] : ["--backup-dir", backup, "--destination-dir", destination]), ...flags],
    { env: { ...process.env, LOOM_WRITERS_STOPPED: "yes" } })
  return { source, backup, destination, expected, run, close() { rmSync(root, { recursive: true, force: true }) } }
}
const ok = (result: ReturnType<Awaited<ReturnType<typeof fixture>>["run"]>) => {
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
}

test("paired stopped recovery preserves participant windows, incremental cursors, pending S5 and standalone learning identity", async () => {
  const f = await fixture()
  try {
    const original = files(f.source)
    ok(f.run("backup")); ok(f.run("restore"))
    expect(files(f.source)).toEqual(original); expect(files(f.destination)).toEqual(original)
    const restored = openState(f.destination)
    try {
      const engine = restored.learning.automatic
      expect(engine.subjects.read(f.expected.subject.subject_id, ACTOR.session_id)).toEqual(f.expected.subject)
      expect(engine.history.retrospectivePopulation(f.expected.population.population_id, ACTOR.session_id)).toEqual(f.expected.population)
      for (const report of f.expected.reports) expect(engine.history.report(report.id, ACTOR.session_id)).toEqual(report.report)
      expect(engine.sources.isEvaluationSession("learning-root")).toBe(true)
      expect(engine.sources.isEvaluationSession("learning-helper")).toBe(true)
      expect(engine.history.recipients.read(f.expected.recipientSubject)).toMatchObject({ state: "ready", session_id: "learning-root" })
      expect(restored.learning.incrementalInterpretation.progress(ACTOR.session_id, f.expected.settings).pending).not.toBeNull()
      for (let n = 0; n < 10; n++) {
        const result = await engine.run(ACTOR.session_id, async () => {}, freshSignal(), { incremental: true })
        if (result.replayed) break
        if (n === 9) throw new Error("Recovered cursor did not settle")
      }
    } finally { restored.close() }
  } finally { f.close() }
})

for (const damage of ["missing binding", "missing dispatch tables", "changed dispatch interval", "advanced participant cursor", "lost learning enrollment"] as const)
  test("paired recovery rejects rehashed participant state: " + damage, async () => {
    const f = await fixture()
    try {
      ok(f.run("backup"))
      const db = new Database(join(f.backup, "learning.sqlite"))
      try {
        if (damage === "missing binding") db.query("DELETE FROM learning_dispatch_bindings WHERE id=?").run(f.expected.dispatch.dispatch_id)
        if (damage === "missing dispatch tables") db.exec("DROP TABLE learning_dispatch_bindings; DROP TABLE learning_dispatch_schema;")
        if (damage === "changed dispatch interval") {
          const row = db.query("SELECT data_json FROM learning_dispatch_bindings WHERE id=?").get(f.expected.dispatch.dispatch_id) as { data_json: string }
          const value = JSON.parse(row.data_json); value.after.ledger++
          const text = canonical(value)
          db.query("UPDATE learning_dispatch_bindings SET data_json=?,sha256=? WHERE id=?").run(text, sha(text), f.expected.dispatch.dispatch_id)
        }
        if (damage === "advanced participant cursor") {
          const row = db.query("SELECT owner_session,scope_key,source_store_id,boundary_json,method_json,membership_sha256 FROM learning_evaluation_batches WHERE id=?")
            .get(f.expected.head.id) as any
          const boundary = JSON.parse(row.boundary_json), cursors = JSON.parse(boundary.participant_through)
          cursors[0].through.ledger++; boundary.participant_through = canonical(cursors)
          const identity = digest({ owner: row.owner_session, scope: row.scope_key, namespace: row.source_store_id,
            boundary, method: JSON.parse(row.method_json), membership: row.membership_sha256 })
          db.query("UPDATE learning_evaluation_batches SET boundary_json=?,identity=? WHERE id=?").run(canonical(boundary), identity, f.expected.head.id)
        }
        if (damage === "lost learning enrollment") db.exec("DELETE FROM learning_recipient_enrollments")
      } finally { db.close(true) }
      const path = join(f.backup, "loom-state-manifest.json"), manifest = JSON.parse(readFileSync(path, "utf8"))
      manifest.files = files(f.backup); writeFileSync(path, JSON.stringify(manifest))
      expect(f.run("restore").exitCode).not.toBe(0)
      expect(existsSync(f.destination)).toBe(false)
    } finally { f.close() }
  })
