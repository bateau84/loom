import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { canonical, digest, type Actor } from "../src/model.js"
import { registeredLoom } from "./helpers/registered-loom.js"
import { openState } from "./helpers/evaluator-execution-fixture.js"

/** Exercise the registered tools over real, populated source owners. The host
 * is simulated; no model or native history reader participates in this path. */
async function fixture(directory?: string) {
  const f = await registeredLoom([], { directory, beforeSetup: directory => writeFile(join(directory, ".loom.yaml"),
    "agents: {}\ninstructions: {enabled: false}\nledger: {capture: off}\nlearning: {coalesce-ms: 60000}\n") })
  const state = openState(join(f.directory, "state", "loom", "actions-v1", digest({ project: "tool-help", canonical: f.directory })))
  const actor = (session_id: string): Actor => ({ session_id, agent: "author" })
  for (const id of ["s", "other", "reader"])
    f.sessions.set(id, { id, agent: "author", projectID: "tool-help", location: { directory: f.directory } })
  const record = (session: string, statement: string) => state.store.record(actor(session), undefined, { kind: "result", statement })
  const review = (session: string, id: string, source: string, preparation = false) => {
    const request = { format: "loom-review-request/v1", request_id: id,
      mandate: { question: "Assess this engineering result.", dimensions: ["correctness"], criteria: [], mode: "independent", inclusions: [], exclusions: [] },
      intended_recipient: { agent: "reviewer", session_id: null },
      members: [{ member_id: id + "-member", work_ref: null, producing_attempt_refs: [],
        artifact_refs: [{ locator: "artifact:" + id, version: { kind: "sha256", value: digest(id) }, content_ref: null }],
        prior_review_request_id: null, membership_source_refs: [], gaps: [] }], rechecks: [],
      ...(preparation ? { extensions: { classification: "evaluator-preparation", evaluation_batch_id: "fixture-batch" } } : {}) }
    if (preparation) state.store.reviews.freezeEvaluatorPreparation(actor(session), request)
    else state.store.reviews.freeze(actor(session), request)
    state.store.reviews.relate(actor(session), id, { relationship: "finding", source_record_id: source, member_ids: [id + "-member"] })
  }
  const target = { kind: "session", id: "s" }
  const preview = (session = "s") => f.invoke("history", { operation: "preview-population", selection: {
    target, question: "Explain the original engineering attempt." } }, session)
  return { f, state, actor, record, review, target, preview, async close() { state.close(); await f.close() } }
}

async function recoveredIdentities(t: Awaited<ReturnType<typeof fixture>>, root: string, subject: any, frozen: any) {
  const retained = canonical(t.state.learning.automatic.history.retrospectivePopulation(frozen.population_id, "s"))
  const source = t.state.path, project = t.f.directory, backup = join(root, "backup"), restored = join(root, "restored")
  await t.close()
  await mkdir(restored)
  const destination = join(restored, digest({ project: "tool-help", canonical: project }))
  const command = new URL("../tools/learning-state-backup.py", import.meta.url).pathname
  const flags = ["--project-id", "tool-help", "--project-canonical", project, "--loom-revision",
    "28fe57b76278eff1b69823efb55d41f0ddc797f8", "--package-version", "2.0.0-alpha.1"]
  for (const operation of ["backup", "restore"] as const) {
    const run = Bun.spawnSync(["python3", command, operation, ...(operation === "backup" ? ["--source-dir", source, "--backup-dir", backup]
      : ["--backup-dir", backup, "--destination-dir", destination]), ...flags], { env: { ...process.env, LOOM_WRITERS_STOPPED: "yes" } })
    if (run.exitCode !== 0) throw new Error(run.stderr.toString())
  }
  const recovered = openState(destination)
  try {
    expect(canonical(recovered.learning.automatic.subjects.read(subject.subject_id, "s", subject.sha256))).toBe(canonical(subject))
    expect(canonical(recovered.learning.automatic.history.retrospectivePopulation(frozen.population_id, "s"))).toBe(retained)
  } finally { recovered.close() }
}

test.each(["other-requester", "evaluator-preparation"])("registered Session preview separates %s namespace maxima from requester history", async later => {
  const t = await fixture()
  try {
    const original = t.record("s", "Original ordinary Session engineering result")
    t.review("s", "owned-review", original.id)
    const own = t.state.learning.automatic.sources.captureFrontier("s")
    const session = later === "other-requester" ? "other" : "s"
    const unrelated = t.record(session, "Later evidence outside the selected review history")
    t.review(session, "later-review", unrelated.id, later === "evaluator-preparation")
    const namespace = t.state.learning.automatic.sources.captureNamespaceFrontier()
    expect(namespace.review_requests).toBeGreaterThan(own.review_requests)
    expect(namespace.review_relationships).toBeGreaterThan(own.review_relationships)
    const before = t.state.derived.query("SELECT name FROM sqlite_schema ORDER BY name").all()
    const preview = (await t.preview()).result
    expect(preview.manifest.selection.owner_boundary).toMatchObject({ review_requests: own.review_requests, review_relationships: own.review_relationships })
    expect(preview.manifest.selection.namespace_frontier).toMatchObject({ review_requests: namespace.review_requests, review_relationships: namespace.review_relationships })
    expect(preview.items.some((member: any) => member.source.id === "owned-review")).toBe(true)
    expect(preview.items.some((member: any) => member.source.id === "later-review")).toBe(false)
    expect(t.state.derived.query("SELECT name FROM sqlite_schema ORDER BY name").all()).toEqual(before)
    expect(t.state.ledger.query("SELECT COUNT(*) AS n FROM actions").get()).toEqual({ n: 0 })
    expect(t.state.ledger.query("SELECT COUNT(*) AS n FROM plans").get()).toEqual({ n: 0 })
    expect(t.state.derived.query("SELECT COUNT(*) AS n FROM learning_objectives").get()).toEqual({ n: 0 })
    expect(t.f.nativeListRequests).toHaveLength(0)
  } finally { await t.close() }
})

test("registered subject establishment uses the actual requester when the selected Session differs", async () => {
  const t = await fixture()
  try {
    const original = t.record("s", "Engineering source shared with an authorized reader")
    t.review("s", "engineer-review", original.id)
    const reader = t.record("reader", "Reader's unrelated engineering source")
    t.review("reader", "reader-review", reader.id)
    const own = t.state.learning.automatic.sources.captureFrontier("reader")
    t.review("reader", "reader-preparation", reader.id, true)
    t.review("other", "other-review", t.record("other", "Other engineering source").id)
    const established = (await t.f.invoke("review", { operation: "establish-subject", target: t.target,
      question: "Inspect the shared engineering Session." }, "reader")).result
    expect(established.subject.owner_session).toBe("reader")
    expect(established.subject.through).toMatchObject({ review_requests: own.review_requests, review_relationships: own.review_relationships })
    const preview = (await t.f.invoke("history", established.preview, "reader")).result
    expect(preview.items.map((item: any) => item.source.id)).toEqual([original.id])
    expect(preview.items.some((member: any) => member.source.kind.startsWith("review-"))).toBe(false)
  } finally { await t.close() }
})

test("an empty requester review domain remains valid while automatic cursors advance over preparation audit rows", async () => {
  const t = await fixture()
  try {
    const original = t.record("s", "Ordinary engineering evidence without engineering review requests")
    t.review("s", "preparation-only", original.id, true)
    t.review("other", "foreign-only", t.record("other", "Foreign work").id)
    const preview = (await t.preview()).result
    expect(preview.manifest.selection.owner_boundary).toMatchObject({ review_requests: 0, review_relationships: 0 })
    expect(preview.items.map((item: any) => item.source.id)).toEqual([original.id])
    const sources = t.state.learning.automatic.sources
    const owned = sources.captureFrontier("s")
    expect(owned.review_requests).toBeGreaterThan(0)
    expect(owned.review_relationships).toBeGreaterThan(0)
    let result = await t.state.learning.automatic.run("s", async () => {}, new AbortController().signal, { incremental: true })
    for (let attempt = 0; result.state === "pending" && attempt < 10; attempt++)
      result = await t.state.learning.automatic.run("s", async () => {}, new AbortController().signal, { incremental: true })
    expect(result.state).toBe("complete")
    const frozen = t.state.learning.automatic.history.frozenIncrement(result.batch_id!, "s")
    expect(frozen.members.flatMap(member => member.source_refs.map(ref => ref.id))).toEqual([original.id])
    const subject = t.state.learning.automatic.subjects.read(String(frozen.boundary.subject_id), "s")
    expect(subject.through).toMatchObject({ review_requests: owned.review_requests, review_relationships: owned.review_relationships })
    const checkpoint = (await t.f.invoke("history", { operation: "subject", subject_id: subject.subject_id, subject_sha256: subject.sha256 })).result
    const checkpointPreview = (await t.f.invoke("history", checkpoint.preview)).result
    expect(checkpointPreview.items.map((item: any) => item.source.id)).toEqual([original.id])
    const replay = await t.state.learning.automatic.run("s", async () => {}, new AbortController().signal, { incremental: true })
    expect(replay.batch_id).toBe(result.batch_id)
  } finally { await t.close() }
})

test("review owner metadata projects both captured ceilings before later requests or relationships can enter", async () => {
  const t = await fixture()
  try {
    const original = t.record("s", "Original source")
    t.review("s", "owned-review", original.id)
    const captured = t.state.learning.automatic.sources.captureNamespaceFrontier()
    t.state.store.reviews.relate(t.actor("s"), "owned-review", { relationship: "cited", source_record_id: original.id, member_ids: ["owned-review-member"] })
    t.review("s", "later-review", original.id)
    expect(t.state.store.reviews.historyBoundary(t.actor("s"), { request_through: captured.review_requests,
      relationship_through: captured.review_relationships })).toEqual({ request_through: captured.review_requests, relationship_through: captured.review_relationships })
    const current = t.state.learning.automatic.sources.captureNamespaceFrontier()
    const mixed = t.state.store.reviews.historyBoundary(t.actor("s"), { request_through: captured.review_requests,
      relationship_through: current.review_relationships })
    expect(mixed.request_through).toBe(captured.review_requests)
    expect(mixed.relationship_through).toBe(captured.review_relationships + 1)
    expect(mixed.relationship_through).toBeLessThan(current.review_relationships)
  } finally { await t.close() }
})

test("registered requester boundaries survive unrelated concurrent appends and freeze exact selected versions", async () => {
  const t = await fixture()
  try {
    const original = t.record("s", "Original work before the cutoff")
    t.review("s", "owned-review", original.id)
    t.review("other", "unrelated-review", t.record("other", "Already unrelated work").id)
    const established = (await t.f.invoke("review", { operation: "establish-subject", target: t.target,
      question: "Inspect this exact engineering boundary." })).result
    const subject = canonical(established.subject)
    const preview = (await t.f.invoke("history", established.preview)).result
    const later = t.record("s", "Continuation after the established cutoff")
    t.review("s", "later-owned-review", later.id)
    t.review("s", "later-preparation", later.id, true)
    t.review("other", "later-foreign-review", t.record("other", "Concurrent unrelated append").id)
    const repeated = (await t.f.invoke("history", preview.navigation.repeat)).result
    expect(repeated.manifest_sha256).toBe(preview.manifest_sha256)
    const frozen = (await t.f.invoke("review", repeated.freeze)).result
    const population = (await t.f.invoke("history", { operation: "population", population_id: frozen.population_id,
      manifest_sha256: frozen.manifest_sha256 })).result
    expect(population.items.some((item: any) => item.source.id === original.id)).toBe(true)
    expect(population.items.some((item: any) => item.source.id === later.id || item.source.id.startsWith("later-"))).toBe(false)
    expect(canonical(t.state.learning.automatic.subjects.read(established.subject.subject_id, "s", established.subject.sha256))).toBe(subject)
    const row = t.state.ledger.query("SELECT data FROM review_requests WHERE request_id='owned-review'").get() as { data: string }
    const changed = JSON.parse(row.data)
    changed.mandate.question = "Changed original review mandate"
    t.state.ledger.query("UPDATE review_requests SET data=? WHERE request_id='owned-review'").run(canonical(changed))
    await expect(t.f.invoke("history", repeated.navigation.repeat)).rejects.toThrow("sources changed")
  } finally { await t.close() }
})

test.each(["action", "objective"] as const)("registered %s selection preserves distinct owner and namespace boundaries through paired recovery", async kind => {
  const root = await mkdtemp(join(tmpdir(), "loom-review-boundary-")), project = join(root, "project")
  await mkdir(project)
  const t = await fixture(project)
  let closed = false
  try {
    const action = kind === "action" ? t.state.store.create("Selected engineering action", "Verify the selected work.", t.actor("s")) : null
    const original = t.state.store.record(t.actor("s"), action ? { action_id: action.id } : undefined, { kind: "result", statement: "Selected engineering original" })
    const objective = kind === "objective" ? t.state.learning.objectives.create(t.actor("s"), t.state.learning.objectives.ledgerSource(original.id), "Selected engineering objective") : null
    const target = { kind, id: action?.id ?? objective!.id }
    t.review("s", "owned-review", original.id)
    const own = t.state.learning.automatic.sources.captureFrontier("s")
    t.review("s", "preparation-review", original.id, true)
    t.review("other", "foreign-review", t.record("other", "Unrelated evidence").id)
    const established = (await t.f.invoke("review", { operation: "establish-subject", target, question: "Inspect this exact engineering scope." })).result
    expect(established.subject.through).toMatchObject({ review_requests: own.review_requests, review_relationships: own.review_relationships })
    expect(established.subject.namespace_frontier.review_requests).toBeGreaterThan(own.review_requests)
    const preview = (await t.f.invoke("history", established.preview)).result
    expect(preview.items.some((item: any) => item.source.id === "owned-review")).toBe(true)
    expect(preview.items.some((item: any) => ["preparation-review", "foreign-review"].includes(item.source.id))).toBe(false)
    const frozen = (await t.f.invoke("review", preview.freeze)).result
    closed = true
    await recoveredIdentities(t, root, established.subject, frozen)
  } finally { if (!closed) await t.close(); await rm(root, { recursive: true, force: true }) }
})

test.each(["legacy-global", "automatic-cursor"])("registered %s subject preview pins requester fences without rewriting retained identity", async mode => {
  const root = await mkdtemp(join(tmpdir(), "loom-retained-review-boundary-")), project = join(root, "project")
  await mkdir(project)
  const t = await fixture(project)
  let closed = false
  try {
    const original = t.record("s", "Original ordinary engineering work")
    t.review("s", "owned-review", original.id)
    const own = t.state.learning.automatic.sources.captureFrontier("s")
    t.review("s", "preparation-review", original.id, true)
    t.review("other", "foreign-review", t.record("other", "Foreign engineering work").id)
    let subject
    if (mode === "legacy-global") {
      const established = t.state.learning.automatic.subjects.establish(t.actor("s"), { target: { kind: "session", id: "s" },
        question: "Inspect the retained historical boundary." })
      // Exact pre-fix producer layout: the immutable manual through field held
      // namespace review maxima. Seed those old bytes; never migrate them.
      const { subject_id: _id, sha256: _sha, created_at, ...proposal } = established
      proposal.through = { ...proposal.through, review_requests: proposal.namespace_frontier!.review_requests,
        review_relationships: proposal.namespace_frontier!.review_relationships }
      const value = { ...proposal, subject_id: "subject-" + digest(proposal), created_at }
      subject = { ...value, sha256: digest(value) }
      t.state.derived.query("INSERT INTO learning_subject_subjects VALUES(?,?,?,?,?)")
        .run(subject.subject_id, "s", subject.source_store_id, canonical(value), subject.sha256)
    } else {
      let result = await t.state.learning.automatic.run("s", async () => {}, new AbortController().signal, { incremental: true })
      for (let attempt = 0; result.state === "pending" && attempt < 10; attempt++)
        result = await t.state.learning.automatic.run("s", async () => {}, new AbortController().signal, { incremental: true })
      expect(result.state).toBe("complete")
      const increment = t.state.learning.automatic.history.frozenIncrement(result.batch_id!, "s")
      subject = t.state.learning.automatic.subjects.read(String(increment.boundary.subject_id), "s")
    }
    const retained = canonical(subject)
    expect(subject.through.review_requests).toBeGreaterThan(own.review_requests)
    const descriptor = (await t.f.invoke("history", { operation: "subject", subject_id: subject.subject_id, subject_sha256: subject.sha256 })).result
    expect(descriptor.preview.selection).not.toHaveProperty("owner_boundary")
    const preview = (await t.f.invoke("history", descriptor.preview)).result
    expect(preview.manifest.selection.frontier).toEqual(subject.through)
    expect(preview.manifest.selection.owner_boundary).toMatchObject({ review_requests: own.review_requests, review_relationships: own.review_relationships })
    const later = t.record("s", "Later resumed engineering work")
    t.review("s", "later-review", later.id)
    const replay = (await t.f.invoke("history", preview.navigation.repeat)).result
    expect(replay.manifest_sha256).toBe(preview.manifest_sha256)
    expect(replay.manifest.selection.owner_boundary).toEqual(preview.manifest.selection.owner_boundary)
    expect(replay.items.some((item: any) => item.source.id === later.id || item.source.id === "later-review")).toBe(false)
    await expect(t.f.invoke("history", { operation: "preview-population", selection: { ...replay.manifest.selection,
      owner_boundary: { ...replay.manifest.selection.owner_boundary, review_requests: 0 } } })).rejects.toThrow("sources changed")
    await expect(t.f.invoke("history", { operation: "preview-population", selection: { ...replay.manifest.selection,
      owner_boundary: { ...replay.manifest.selection.owner_boundary, review_requests: subject.through.review_requests + 1 } } }))
      .rejects.toThrow("source owner boundary mismatch")
    const frozen = (await t.f.invoke("review", replay.freeze)).result
    expect(canonical(t.state.learning.automatic.subjects.read(subject.subject_id, "s", subject.sha256))).toBe(retained)
    closed = true
    await recoveredIdentities(t, root, subject, frozen)
  } finally { if (!closed) await t.close(); await rm(root, { recursive: true, force: true }) }
})
