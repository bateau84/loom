/** Direct composed consumer from the installed package. TEST ONLY; no production tool activation. */
import { Database } from "bun:sqlite"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import type { Actor } from "../../src/model.js"
import type { RetrospectiveSources } from "../../src/retrospective-contract.js"
import { NativeFixtureAuthority } from "./authority.js"

const [command, rootArg, packageArg, caseName = "first"] = process.argv.slice(2)
if (!command || !rootArg || !packageArg || !/^[a-z][a-z0-9-]*$/.test(caseName)) throw new Error("Fixture driver arguments required")
const root = resolve(rootArg), installed = resolve(packageArg), folder = join(root, "consumers", caseName)
mkdirSync(folder, { recursive: true, mode: 0o700 })
const load = (name: string) => import(pathToFileURL(join(installed, "src", name + ".ts")).href)
const [{ Learning }, { Store }, { digest }, { EvaluatorExecution }, { INCREMENTAL_SCOPE }] = await Promise.all([
  load("learning"), load("store"), load("model"), load("evaluator-execution"), load("automatic-learning"),
])
const policy = JSON.parse(readFileSync(join(root, "policy.json"), "utf8"))
const composed = policy.composed_learning ? JSON.parse(readFileSync(join(root,
  command.startsWith("increment-") ? "native-increment.json" : "native-subject.json"), "utf8")) : undefined
const action = new Database(composed?.ledger_path ?? join(folder, "ledger.sqlite")),
  derived = new Database(composed?.learning_path ?? join(folder, "learning.sqlite"))
const store = new Store(action), learning = new Learning(derived, store, action)
const actor = composed?.actor ?? { session_id: "fixture-owner-" + caseName, agent: "general" }
const sourceSessions = new Set<string>(composed?.contributors ?? [actor.session_id])
const preparedMembers = (prepared: any) => {
  const items: any[] = [], seen = new Set<number>()
  let after: number | null = 0
  while (after !== null) {
    if (seen.has(after) || seen.size >= 100) throw new Error("Fixture preparation pagination is incomplete")
    seen.add(after)
    const page: { items: any[]; next_after: number | null } = learning.evaluator.members(
      actor.session_id, prepared.batch_id, prepared.request_id, prepared.manifest_sha256, after)
    items.push(...page.items); after = page.next_after
  }
  return { items }
}
let authority: NativeFixtureAuthority | undefined
try {
  const localViews: Record<string, string> = { "ledger-record": "record-full", objective: "objective", "objective-link": "objective-link" }
  const resolveOriginal = async (request: any) => {
    if (request.source_store_id !== learning.automatic.sources.namespace
      || !sourceSessions.has(request.source.session_id) || localViews[request.source.kind] !== request.permitted_view)
      throw new Error("Fixture source identity or view denied")
    const original = learning.automatic.sources.retrospectiveOriginal(request.source.kind, request.source.id,
      request.source.session_id, request.recipient_session_id)
    if (request.purpose === "execute") authority!.journal.event("source-owner-read", {
      recipient_session_id: request.recipient_session_id, source: original?.ref ?? request.source,
      permitted_view: request.permitted_view, source_store_id: request.source_store_id })
    return { ...request, ...(original ? { status: "available", source: original.ref, value: original.value } : { status: "missing" }) }
  }
  if (composed && command === "increment-freeze") {
    const controller = new AbortController(), automatic = learning.automatic
    const before = automatic.history.incrementalHead(actor.session_id, INCREMENTAL_SCOPE)
    const authorize = async (participation?: { participants: Array<{ session_id: string }>; unresolved: Array<{ session_id?: string }> }) => {
      const endpoint = JSON.parse(readFileSync(join(root, "increment-permissions.json"), "utf8"))
      const url = new URL(endpoint.url)
      if (url.hostname !== "127.0.0.1" || url.protocol !== "http:" || url.pathname !== "/authorize")
        throw new Error("Private native source permission bridge unavailable")
      const sources = [...new Set([...(participation?.participants.map(item => item.session_id) ?? []),
        ...(participation?.unresolved.flatMap(item => item.session_id ? [item.session_id] : []) ?? [])])].sort()
      const response = await fetch(endpoint.url, { method: "POST", headers: {
        "Content-Type": "application/json", Authorization: "Bearer " + endpoint.token },
        body: JSON.stringify({ session_id: actor.session_id, source_sessions: sources }),
        signal: AbortSignal.timeout(10000), redirect: "error" })
      if (!response.ok || !(await response.json() as { allowed?: boolean }).allowed) throw new Error("Native source permission denied")
      const head = automatic.history.incrementalHead(actor.session_id, INCREMENTAL_SCOPE)
      if (head && head.id !== before?.id && head.published_state === "processing"
        && automatic.history.members(head.id, actor.session_id).items.some((item: { report_id: string | null }) => item.report_id))
        controller.abort(new Error("Controlled interruption after real member checkpoint"))
    }
    let interrupted = false
    try { await automatic.runIncrement(actor.session_id, authorize, controller.signal, 128) }
    catch (error) {
      if (!controller.signal.aborted || !(error instanceof Error) || error.message !== "Controlled interruption after real member checkpoint") throw error
      interrupted = true
    }
    const head = automatic.history.incrementalHead(actor.session_id, INCREMENTAL_SCOPE)
    if (!interrupted || !head || head.id === before?.id || head.published_state !== "pending")
      throw new Error("Installed owner did not retain a new interrupted frozen increment")
    const frozen = automatic.history.frozenIncrement(head.id, actor.session_id)
    const subject = automatic.subjects.read(String(head.boundary.subject_id), actor.session_id, String(head.boundary.subject_sha256))
    console.log(JSON.stringify({ ok: true, result: { frozen, subject, member_checkpoint_count:
      automatic.history.members(head.id, actor.session_id).items.filter((item: { report_id: string | null }) => item.report_id).length } }))
  } else if (composed && command === "increment-inspect") {
    const head = learning.automatic.history.incrementalHead(actor.session_id, INCREMENTAL_SCOPE)
    console.log(JSON.stringify({ ok: true, result: { head, opportunity: learning.automatic.history.opportunity(actor.session_id),
      frozen: head ? learning.automatic.history.frozenIncrement(head.id, actor.session_id) : null,
      subject: head ? learning.automatic.subjects.read(String(head.boundary.subject_id), actor.session_id, String(head.boundary.subject_sha256)) : null } }))
  } else if (composed && command === "init") {
    // These are real source-owner rows and the population frozen by registered
    // public tools in the engineering Session. The driver supplies only the
    // explicitly controlled execution authority, never source membership.
    const population = learning.automatic.history.retrospectivePopulation(composed.population_id, actor.session_id)
    if (population.manifest_sha256 !== composed.population_sha256
      || population.manifest.contributors.some((session: string) => !sourceSessions.has(session)))
      throw new Error("Composed native population identity changed")
    await learning.populations.validateForPreparation(actor, population, resolveOriginal)
    const prepared = learning.evaluator.prepareRetrospective(actor, population, policy.method,
      { id: "fixture-controlled-provider-budget", revision: "1", sha256: digest({ capacity: policy.capacity }) })
    const members = preparedMembers(prepared)
    const value = { pins: { batch_id: prepared.batch_id, request_id: prepared.request_id,
      manifest_sha256: prepared.manifest_sha256, attempt_id: prepared.issue.attempt.attempt_id },
      selected: members.items.map((member: any) => ({ member: member.key, index: 0 })),
      request_format: prepared.request.format, population_id: population.population_id, population_sha256: population.manifest_sha256,
      members: population.manifest.members.map((member: any) => ({ key: member.key, source: member.source,
        permitted_view: member.permitted_view, source_store_id: member.source_store_id, availability: member.availability })) }
    if (!value.members.length || value.members.length !== members.items.length)
      throw new Error("Composed native preparation omitted selected sources")
    writeFileSync(join(folder, "case.json"), JSON.stringify(value), { mode: 0o600 })
    console.log(JSON.stringify({ ok: true, result: { pins: value.pins, population_id: value.population_id,
      population_sha256: value.population_sha256, member_count: value.members.length } }))
  } else if (command === "init" || command === "revision-init") {
    const previous = command === "revision-init" ? JSON.parse(readFileSync(join(folder, "case.json"), "utf8")) : undefined
    let objective: { id: string }
    if (previous) {
      objective = { id: previous.objective_id }
      const later = store.record(actor, undefined, { kind: "result", statement:
        "Contradictory follow-up verification: fail. The earlier passing assertion did not cover this regression." })
      learning.objectives.link(actor, { objective_id: objective.id, phase: "verification", assessment: "fail",
        source: learning.objectives.ledgerSource(later.id) })
    } else {
      const original = store.record(actor, undefined, { kind: "result", statement:
        "Synthetic original engineering objective " + caseName + ": correction must preserve verified scope." })
      objective = learning.objectives.create(actor, learning.objectives.ledgerSource(original.id), "Scripted execution mechanics")
      for (const [index, verdict] of ["fail", "pass"].entries()) {
        const record = store.record(actor, undefined, { kind: "result", statement: "Synthetic attempt " + index + " verification: " + verdict })
        learning.objectives.link(actor, { objective_id: objective.id, phase: "verification", assessment: verdict,
          source: learning.objectives.ledgerSource(record.id) })
      }
    }
    const budget = { id: "fixture-controlled-provider-budget", revision: "1", sha256: digest({ capacity: policy.capacity }) }
    let prepared, population
    if (policy.preparation_source === "retrospective") {
      if (!previous) learning.objectives.link(actor, { objective_id: objective.id, phase: "coverage-gap", gap_reason: "missing-source",
        source: { type: "unavailable", id: "fixture-missing-historical-original", verification: "reported-gap" },
        note: "No original was retained; the Evaluator must receive this frozen gap without invented source bytes." })
      const selected = { objective_id: objective.id }, associations = learning.objectives.retrospectiveSources(objective.id)
      const objectives = learning.objectives.historySnapshot(selected)
      const recordIDs = store.engineeringHistory.objectiveEvidenceSources(objectives.ledger_record_ids, objectives.ledger_through)
      const reviews = store.reviews.historySnapshot(actor, { record_ids: recordIDs, through: objectives.ledger_through })
      const boundary = { objective_links: associations.link_through,
        review_requests: reviews.request_through, review_relationships: reviews.relationship_through }
      const owners = { objectives, reviews, record_ids: recordIDs, boundary,
        version: digest({ objectives: objectives.content_digest, reviews: reviews.content_digest, boundary }) }
      const query = { ...selected, through: objectives.ledger_through, owner_boundary: boundary, limit: 50 }
      const manifest = await learning.populations.preview(actor, { ...selected, mode: "explicit-objective", exclusions: [],
        question: "Explain the bounded synthetic correction; preserve failed and successful attempts." }, {
          query, view: store.engineeringHistory.read(query, owners), owners, associations, contributors: associations.contributors,
        }, resolveOriginal)
      population = learning.automatic.history.freezeRetrospective(actor, manifest)
      await learning.populations.validateForPreparation(actor, population, resolveOriginal)
      prepared = learning.evaluator.prepareRetrospective(actor, population, policy.method, budget)
    } else {
      let batch = await learning.automatic.run(actor.session_id, async () => {}, new AbortController().signal)
      for (let count = 0; batch.state === "pending" && count < 100; count++)
        batch = await learning.automatic.run(actor.session_id, async () => {}, new AbortController().signal)
      if (batch.state !== "complete" || !batch.batch_id) throw new Error("Fixture Stage 3 did not complete")
      prepared = learning.evaluator.prepare(actor, batch.batch_id, policy.method, budget)
    }
    const members = preparedMembers(prepared)
    if (!members.items.length || !members.items[0].source_refs.length) throw new Error("Fixture original source missing")
    const value = { pins: { batch_id: prepared.batch_id, request_id: prepared.request_id,
      manifest_sha256: prepared.manifest_sha256, attempt_id: prepared.issue.attempt.attempt_id },
      selected: (population ? members.items : members.items.slice(0, 1)).map((member: any) => ({ member: member.key, index: 0 })),
      objective_id: objective.id, request_format: prepared.request.format,
      ...(previous ? { previous } : {}),
      ...(population ? { population_id: population.population_id, population_sha256: population.manifest_sha256,
        members: population.manifest.members.map((member: any) => ({ key: member.key, source: member.source,
          permitted_view: member.permitted_view, source_store_id: member.source_store_id, availability: member.availability })) } : {}) }
    writeFileSync(join(folder, "case.json"), JSON.stringify(value), { mode: 0o600 })
    console.log(JSON.stringify({ ok: true, pins: value.pins, request_format: value.request_format,
      ...(population ? { population_id: population.population_id, population_sha256: population.manifest_sha256,
        member_count: population.manifest.members.length } : {}) }))
  } else {
    const data = JSON.parse(readFileSync(join(folder, "case.json"), "utf8"))
    const owner = authority = new NativeFixtureAuthority(root, digest, data.selected, learning.automatic.history.recipients)
    const stop = new AbortController()
    const event = (type: string, issue_key: string) => owner.journal.event(type, { command, issue_key })
    const prepare = owner.prepare.bind(owner), reserve = owner.reserve.bind(owner), validate = owner.validate.bind(owner)
    const execute = owner.execute.bind(owner), cancel = owner.cancel.bind(owner), native = owner.native.bind(owner)
    owner.prepare = async (...args) => {
      const grant = await prepare(...args)
      if (command === "execute-wrong-population") return { ...grant, subject: { ...grant.subject,
        source: { ...grant.subject.source, manifest_sha256: "0".repeat(64) } } }
      return grant
    }
    owner.reserve = async grant => {
      const admission = await reserve(grant)
      if (command === "execute-invalid-reservation") return { ...admission, reservation_id: "fixture-forged-reservation" }
      if (command === "execute-uncertain") {
        // The external fixture owner changes its real durable reservation after
        // reserve. The packed consumer must inspect current state before claim.
        owner.journal.db.transaction(() => {
          const saved = owner.journal.db.query("SELECT receipt_json FROM fixture_grants WHERE semantic_key=?")
            .get(grant.subject.semantic_key) as { receipt_json: string }
          const previous = JSON.parse(saved.receipt_json)
          const receipt = { ...previous, sequence: previous.sequence + 1,
            receipt_id: "fixture-uncertain:" + grant.subject.semantic_key, budget: "uncertain" }
          owner.journal.db.query("UPDATE fixture_grants SET receipt_json=? WHERE semantic_key=?")
            .run(JSON.stringify(receipt), grant.subject.semantic_key)
          event("fixture-reservation-uncertain", grant.subject.semantic_key)
        }).immediate()
      }
      return admission
    }
    owner.validate = async (admission, boundary, recheckCaller) => {
      if (boundary === "claim" && ["execute-loser-failure", "execute-loser-abort"].includes(command)) {
        event("driver-claim-paused", admission.grant.subject.semantic_key)
        writeFileSync(join(root, "loser-ready"), command, { mode: 0o600, flag: "wx" })
        const deadline = Date.now() + 20000
        while (!existsSync(join(root, "release-loser"))) {
          if (Date.now() >= deadline) throw new Error("Fixture losing caller barrier timed out")
          await new Promise(done => setTimeout(done, 25))
        }
        if (command === "execute-loser-failure") throw new Error("Fixture losing claim validation failed")
        stop.abort(new Error("Fixture losing caller aborted"))
      }
      return validate(admission, boundary, recheckCaller)
    }
    owner.execute = async (admission, source, signal) => {
      event("consumer-execute-entry", admission.grant.subject.semantic_key)
      const receipt = await execute(admission, source, signal)
      if (command !== "execute-winner" || receipt.execution !== "unknown") return receipt
      // Keep this winning caller alive while its real native provider is held.
      // Completion comes only from the original persisted native result.
      const deadline = Date.now() + 20000
      while (Date.now() < deadline) {
        signal.throwIfAborted()
        const snapshot = await owner.reconcile(admission.grant.subject)
        if (snapshot?.receipt.execution === "completed") return snapshot.receipt
        await new Promise(done => setTimeout(done, 25))
      }
      throw new Error("Fixture winning native result remained uncertain")
    }
    owner.cancel = async admission => {
      event("consumer-cancel-entry", admission.grant.subject.semantic_key)
      return cancel(admission)
    }
    owner.native = async (method, path, value) => {
      if (path.includes("/interrupt")) owner.journal.event("consumer-native-interrupt", { command })
      return native(method, path, value)
    }
    const authorizeCaller = async (caller: Actor) => {
      if (caller.session_id !== actor.session_id || caller.agent !== actor.agent
        || JSON.parse(readFileSync(join(root, "policy.json"), "utf8")).source_enabled === false)
        throw new Error("Fixture original source disclosure revoked")
    }
    const knownPopulation = (sources: RetrospectiveSources) => [data, data.previous].filter(Boolean).some(item =>
      sources.population_id === item.population_id && sources.manifest_sha256 === item.population_sha256)
    const authorizeUnion = async (caller: Actor, populations: RetrospectiveSources[]) => {
      await authorizeCaller(caller)
      // One current source-policy decision covers the complete dependency union
      // after the awaited caller check. No per-population await can revoke an
      // earlier grant while a later dependency is being authorized.
      if (populations.length > 2
        || new Set(populations.map(source => source.population_id)).size !== populations.length)
        throw new Error("Fixture interpretation dependency union denied")
      for (const sources of populations) {
        if (!knownPopulation(sources) || sources.owner_session !== actor.session_id
          || sources.source_store_id !== learning.automatic.sources.namespace || sources.contains_private_reviews
          || sources.contributors.some(session => !sourceSessions.has(session))
          || digest(sources) !== digest(learning.automatic.history.retrospectiveSources(sources.population_id, actor.session_id)))
          throw new Error("Fixture interpretation dependency union denied")
      }
      const current = JSON.parse(readFileSync(join(root, "policy.json"), "utf8"))
      if (!current.source_enabled) throw new Error("Fixture interpretation disclosure denied")
      owner.journal.event("population-union-authorized", { owner_session: caller.session_id,
        populations: populations.map(source => ({ population_id: source.population_id, manifest_sha256: source.manifest_sha256 })) })
    }
    const execution = new EvaluatorExecution(learning.evaluator, learning.automatic.history, store, {
      authority, authorize: authorizeCaller,
      ...(policy.preparation_source === "retrospective" ? { retrospective: {
        populations: learning.populations, resolve: resolveOriginal, authorizeUnion,
        authorize: async (recipient: { session_id: string; agent: string }, sources: any) => {
          // A later scripted result may explicitly depend on the earlier
          // owner's frozen report. Keep both exact pins authorized for readback;
          // actual Evaluator retrieval still requires its own matching grant.
          if (!knownPopulation(sources)
            || sources.owner_session !== actor.session_id || sources.source_store_id !== learning.automatic.sources.namespace
            || sources.contains_private_reviews || sources.contributors.some((session: string) => !sourceSessions.has(session))
            || !JSON.parse(readFileSync(join(root, "policy.json"), "utf8")).source_enabled)
            throw new Error("Fixture population source disclosure denied")
          if (recipient.session_id === actor.session_id) return
          const grants = owner.journal.db.query("SELECT grant_json FROM fixture_grants").all() as Array<{ grant_json: string }>
          const grant = grants.map(row => JSON.parse(row.grant_json)).find(grant => grant.recipient.session_id === recipient.session_id)
          if (command === "execute-denied-recipient" || recipient.agent !== "evaluator" || !grant
            || grant.subject.source?.population_id !== sources.population_id
            || grant.subject.source?.manifest_sha256 !== sources.manifest_sha256)
            throw new Error("Fixture actual Evaluator recipient denied")
          owner.journal.event("population-recipient-authorized", { population_id: sources.population_id,
            recipient_session_id: recipient.session_id, agent: recipient.agent })
        },
      } } : {}),
    })
    if (command === "inspect") {
      console.log(JSON.stringify({ ok: true, snapshot: learning.automatic.history.readExecution(data.pins.batch_id, actor.session_id),
        issue: store.reviews.readIssue(actor, data.pins.request_id) }))
    } else if (command === "append-history") {
      const later = store.record(actor, undefined, { kind: "result", statement: "LATER_HISTORY_MUST_NOT_ENTER_FROZEN_EVALUATION" })
      learning.objectives.link(actor, { objective_id: data.objective_id, phase: "verification", assessment: "pass",
        source: learning.objectives.ledgerSource(later.id) })
      const frozen = learning.automatic.history.retrospectivePopulation(data.population_id, actor.session_id)
      if (frozen.manifest_sha256 !== data.population_sha256 || frozen.manifest.members.some((member: any) => member.source.id === later.id))
        throw new Error("Later history changed the evaluated frozen population")
      console.log(JSON.stringify({ ok: true, result: { population_id: frozen.population_id,
        manifest_sha256: frozen.manifest_sha256, member_count: frozen.manifest.members.length, later_record_id: later.id } }))
    } else if (command === "change-original") {
      const member = data.members.find((item: any) => item.source.kind === "ledger-record")
      if (!member) throw new Error("Fixture selected ledger original missing")
      action.query("UPDATE ledger SET data=json_set(data,'$.statement',?) WHERE id=?")
        .run("CHANGED_ORIGINAL_MUST_NOT_AUTHORIZE_EXECUTION", member.source.id)
      console.log(JSON.stringify({ ok: true, result: { changed_source: member.source.id } }))
    } else if (command === "lose-original") {
      const member = data.members.find((item: any) => item.source.kind === "ledger-record")
      const row = action.query("SELECT * FROM ledger WHERE id=?").get(member.source.id)
      if (!row) throw new Error("Fixture source to remove is absent")
      writeFileSync(join(folder, "lost-original.json"), JSON.stringify(row), { mode: 0o600, flag: "wx" })
      action.query("DELETE FROM ledger WHERE id=?").run(member.source.id)
      console.log(JSON.stringify({ ok: true, result: { missing_source: member.source.id } }))
    } else if (command === "restore-original") {
      const row = JSON.parse(readFileSync(join(folder, "lost-original.json"), "utf8"))
      action.query("INSERT INTO ledger(seq,id,action_id,session_id,kind,data) VALUES(?,?,?,?,?,?)")
        .run(row.seq, row.id, row.action_id, row.session_id, row.kind, row.data)
      rmSync(join(folder, "lost-original.json"))
      console.log(JSON.stringify({ ok: true, result: { restored_source: row.id } }))
    } else if (command === "publish") {
      const result = await execution.publish(actor, data.pins, stop.signal)
      console.log(JSON.stringify({ ok: true, result }))
    } else if (command === "isolation-state") {
      const rows = owner.journal.db.query("SELECT session_id,helper_session_id FROM fixture_enrollments ORDER BY issue_key LIMIT 2")
        .all() as Array<{ session_id: string; helper_session_id: string | null }>
      if (rows.length !== 1) throw new Error("Composed isolation requires one exact fixture enrollment")
      const row = rows[0]!
      console.log(JSON.stringify({ ok: true, result: {
        original_session: actor.session_id, original_is_learning: learning.automatic.sources.isEvaluationSession(actor.session_id),
        learning_session: row.session_id, learning_is_excluded: learning.automatic.sources.isEvaluationSession(row.session_id),
        helper_session: row.helper_session_id,
        helper_is_excluded: row.helper_session_id ? learning.automatic.sources.isEvaluationSession(row.helper_session_id) : null,
      } }))
    } else if (["read", "read-wrong-actor", "read-markdown", "read-html"].includes(command)) {
      const { EvaluatorInterpretations } = await load("evaluator-interpretations")
      const reader = new EvaluatorInterpretations(learning.automatic.history, learning.populations, {
        resolve: resolveOriginal, authorizeUnion,
        authorize: (caller: Actor, sources: RetrospectiveSources) => authorizeUnion(caller, [sources]),
      })
      const input = JSON.parse(readFileSync(join(folder, "read.json"), "utf8"))
      const page = await reader.read(command === "read-wrong-actor" ? { session_id: "fixture-unrelated-reader", agent: "general" } : actor, input)
      const view = command === "read-markdown" || command === "read-html" ? await load("evaluator-interpretation-view") : undefined
      const result = command === "read-markdown" ? view!.renderEvaluatorInterpretationMarkdown(page)
        : command === "read-html" ? view!.renderEvaluatorInterpretationHTML(page) : page
      console.log(JSON.stringify({ ok: true, result }))
    } else if (["execute", "execute-uncertain", "execute-winner", "execute-loser-failure", "execute-loser-abort",
      "execute-wrong-population", "execute-invalid-reservation", "execute-denied-recipient", "execute-wrong-request", "recover", "cancel"].includes(command)) {
      const supplied = command === "execute-wrong-request" ? { ...data.pins, request_id: "wrong-execution-request" } : data.pins
      const result = command.startsWith("execute") ? await execution.execute(actor, supplied, stop.signal)
        : command === "recover" ? await execution.recover(actor, data.pins) : await execution.cancel(actor, data.pins)
      console.log(JSON.stringify({ ok: true, result }))
    } else throw new Error("Unknown fixture driver command")
  }
} catch (error) {
  console.log(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }))
  process.exitCode = 2
} finally {
  authority?.close(); derived.close(true); action.close(true)
}
