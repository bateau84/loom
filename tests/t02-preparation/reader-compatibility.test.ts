import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { randomUUID } from "node:crypto"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { canonical, digest, type LedgerRecord } from "../../src/model.js"
import { registeredLoom } from "../helpers/registered-loom.js"
import { openState } from "../helpers/evaluator-execution-fixture.js"
import { INCREMENTAL_SCOPE } from "../../src/automatic-learning.js"

// PREPARATION ONLY. Run explicitly, not in the shared native suite.
// The registered plugin, SQL and serialization are real. The host is simulated;
// an allow from that host does not establish T01 delivery/retention eligibility.
// Synthetic rows deliberately bypass the not-yet-authorized semantic producer.
type Host = Awaited<ReturnType<typeof registeredLoom>>
const SESSION = "t02-writer"
const READER = "t02-reader"
const LEGACY = "T02 LEGACY WITNESS"
const BASE = "T02 PRIVATE BASE STATEMENT"
const SLOT = "T02 PRIVATE ADDITIONAL SLOT"
const LOCATOR = "T02-PRIVATE-LOCATOR"
const markers = [BASE, SLOT, LOCATOR]
const semantic = (version: number) => {
  const meaning = {
    scope: { subjects: [], conditions: null, proposition: null },
    evidence: [], relations: [], limitations: [], open_questions: [],
    next_discriminating_check: null, checks: [], authority: null,
    applicability: [], dependencies: { required: [], qualification: "unknown" },
  }
  return { version, statement: meaning, additional: [{ statement: SLOT, meaning }] }
}
function openDB(f: Host) {
  return new Database(join(f.directory, "state", "loom", "actions-v1",
    digest({ project: "tool-help", canonical: f.directory }), "ledger.sqlite"))
}
function seed(f: Host, actionID: string, version: number, sessionID = SESSION, meaning: unknown = semantic(version)) {
  const record: LedgerRecord = {
    id: randomUUID(), session_id: sessionID, agent: "author", action_id: actionID,
    kind: "result", created_at: new Date().toISOString(),
    data: { statement: BASE, artifact_refs: ["fixture://" + LOCATOR], evidence_ids: [],
      verification: "agent-reported; not independently validated by Loom", semantic_v1: meaning },
  }
  const db = openDB(f)
  const bytes = canonical(record)
  try {
    db.query("INSERT INTO ledger(id,action_id,session_id,kind,data) VALUES(?,?,?,?,?)")
      .run(record.id, actionID, record.session_id, record.kind, bytes)
  } finally { db.close() }
  return { record, bytes }
}
function unchanged(f: Host, seeded: ReturnType<typeof seed>) {
  const db = openDB(f)
  try {
    const row = db.query("SELECT data,session_id,action_id,kind FROM ledger WHERE id=?").get(seeded.record.id)
    expect(row).toEqual({ data: seeded.bytes, session_id: seeded.record.session_id, action_id: seeded.record.action_id, kind: seeded.record.kind })
  } finally { db.close() }
}
async function raw(f: Host, name: string, input: Record<string, unknown>, sessionID = READER): Promise<string> {
  const out = await f.tools.get(name).execute(input, {
    sessionID, agent: "author", messageID: "t02-read", id: "t02-call", signal: new AbortController().signal,
  })
  if (typeof out.content !== "string") throw new Error("Expected registered text result")
  return out.content
}
async function fixture() {
  const f = await registeredLoom()
  try {
    const action = (await f.invoke("action", { operation: "create", title: "T02 controlled Action", goal: "Legacy compatibility" }, SESSION)).result
    const legacy = (await f.invoke("record", { operation: "add", action_id: action.id, kind: "result", statement: LEGACY }, SESSION)).result as LedgerRecord
    return { f, actionID: action.id as string, legacy }
  } catch (error) { await f.close(); throw error }
}
// This label is emitted only by a failed semantic discriminator, not by
// setup, compilation, unsupported requests or unexpected exceptions.
function red(reason: string): never { throw new Error("T02_EXPECTED_RED: " + reason) }
function noPrivate(text: string, forbidden: string[]) {
  const leaked = [...markers, ...forbidden].filter(marker => text.includes(marker))
  if (leaked.length) red("returned unresolved material (" + leaked.map(marker =>
    marker === BASE ? "base statement" : marker === SLOT ? "additional slot" : marker === LOCATOR ? "locator" : "identity").join(", ") + ")")
}
type Outcome = { content: string; error?: never } | { error: unknown; content?: never }
async function observe(run: () => Promise<string>): Promise<Outcome> {
  try { return { content: await run() } } catch (error) { return { error } }
}
// The shared gate's exact public failure contract is not yet decided.
// Generic "unknown", "required", or setup/validation failure is NOT enough.
function safeError(error: unknown, forbidden: string[]) {
  const message = error instanceof Error ? error.message : String(error)
  noPrivate(message, forbidden)
  expect(message).toMatch(/unavailable|not authorized|unauthorized|denied|withheld|ineligible|unsupported (?:semantic|record|version|dependency)|(?:semantic|reader|record) incompatib|(?:unresolved|unknown|required) (?:material |semantic )?dependenc|cannot disclose/i)
}
function assertWithheld(outcome: Outcome, forbidden: string[] = []) {
  if (outcome.content === undefined) { safeError(outcome.error, forbidden); return }
  const output = outcome.content
  noPrivate(output, forbidden)
  let decoded: any
  try { decoded = JSON.parse(output) } catch {
    if (!/^(?:semantic (?:material|view|read) |requested view |view )?(?:unavailable|withheld)\\.?$/i.test(output.trim()))
      red("success-shaped or unqualified text response")
    return
  }
  const envelope = decoded?.result ?? decoded
  if (!["unavailable", "withheld", "invalidated"].includes(envelope?.status ?? envelope?.state))
    red("success-shaped response instead of unavailable")
  for (const key of ["items", "records", "highlights", "events", "totals", "coverage", "branches", "next_after", "value", "manifest", "navigation"]) {
    if (envelope[key] !== undefined) red("unavailable response carries dependent view field " + key)
  }
}
async function expectWithheld(run: () => Promise<string>, forbidden: string[] = []) {
  assertWithheld(await observe(run), forbidden)
}
function learningRows(f: Host, table: "learning_objectives" | "learning_objective_links" | "learning_retrospective_populations") {
  const db = new Database(join(f.directory, "state", "loom", "actions-v1",
    digest({ project: "tool-help", canonical: f.directory }), "learning.sqlite"), { readonly: true })
  try { return canonical(db.query("SELECT * FROM " + table + " ORDER BY rowid").all()) }
  finally { db.close() }
}
function ledgerRows(f: Host, table: "review_requests" | "review_relationships") {
  const db = openDB(f)
  try { return canonical(db.query("SELECT * FROM " + table + " ORDER BY rowid").all()) }
  finally { db.close() }
}
function assertUnchanged(before: unknown, after: unknown, reason: string) {
  if (canonical(before) !== canonical(after)) red(reason)
}
type Surface = { name: string; tool: string; input: (actionID: string, recordID: string) => Record<string, unknown>; session?: string; exact?: boolean }
const surfaces: Surface[] = [
  { name: "ordinary ledger page", tool: "record", input: a => ({ operation: "query", action_id: a }) },
  { name: "ordinary exact record", tool: "record", exact: true, input: (a, id) => ({ operation: "query", action_id: a, record_id: id }) },
  { name: "own Session ledger", tool: "record", session: SESSION, input: () => ({ operation: "query", session_only: true }) },
  { name: "metadata SQL projection", tool: "record", input: a => ({ operation: "query", action_id: a, projection: "metadata" }) },
  { name: "exact statement field projection", tool: "record", exact: true, input: (a, id) => ({ operation: "query", action_id: a, record_id: id, projection: "fields", fields: ["statement"] }) },
  { name: "exact artifact field projection", tool: "record", exact: true, input: (a, id) => ({ operation: "query", action_id: a, record_id: id, projection: "fields", fields: ["artifact_refs"] }) },
  { name: "full thread JSON", tool: "record", input: a => ({ operation: "query", view: "full_thread", action_id: a, response_format: "json" }) },
  { name: "full thread Markdown", tool: "record", input: a => ({ operation: "query", view: "full_thread", action_id: a, response_format: "markdown" }) },
  { name: "history overview JSON", tool: "history", input: a => ({ operation: "read", action_id: a }) },
  { name: "history exact Markdown", tool: "history", exact: true, input: (a, id) => ({ operation: "read", action_id: a, record_id: id, response_format: "markdown" }) },
  { name: "history exact legacy HTML", tool: "history", exact: true, input: (a, id) => ({ operation: "read", action_id: a, record_id: id, response_format: "html" }) },
  { name: "history matching and counts", tool: "history", input: a => ({ operation: "read", action_id: a, match: "T02" }) },
  { name: "insights Action events and counts", tool: "insights", input: a => ({ operation: "action", action_id: a }) },
  { name: "insights project window events and counts", tool: "insights", input: () => ({ operation: "window" }) },
]
for (const surface of surfaces) {
  for (const version of [1, 99]) {
    test(surface.name + " withholds synthetic required " + (version === 1 ? "unknown dependency basis" : "unsupported version"), async () => {
      const { f, actionID, legacy } = await fixture()
      try {
        const prior = await raw(f, surface.tool, surface.input(actionID, legacy.id), surface.session)
        // Positive control reaches the same callback and presentation before
        // injecting the negative row. No validation/setup failure counts as Red.
        expect(prior.includes(LEGACY) || prior.includes(legacy.id)).toBe(true)
        const seeded = seed(f, actionID, version)
        const observed = await observe(() => raw(f, surface.tool, surface.input(actionID, seeded.record.id), surface.session))
        unchanged(f, seeded)
        expect(f.nativeInputs).toEqual([])
        expect(f.sessionPrompts).toEqual([])
        assertWithheld(observed, surface.exact ? [] : [seeded.record.id])
      } finally { await f.close() }
    })
  }
}

test("automatic context must not inject an unresolved dependent base, slot or changed derived view", async () => {
  const { f, actionID, legacy } = await fixture()
  try {
    await writeFile(join(f.directory, ".loom.yaml"),
      "agents: {author: {enabled: true}}\ninstructions: {enabled: true}\ncontext: {max_chars: 16000}\nledger: {capture: off}\n")
    await f.invoke("context", { action_id: actionID }, READER)
    const before = await f.context(READER, "author")
    expect(JSON.stringify(before)).toContain(legacy.id)
    const seeded = seed(f, actionID, 1)
    const after = await f.context(READER, "author")
    unchanged(f, seeded)
    expect(f.nativeInputs).toEqual([])
    expect(f.sessionPrompts).toEqual([])
    if (after !== undefined) {
      noPrivate(JSON.stringify(after), [seeded.record.id])
      if (after.history_withheld === true) {
        expect(after.records ?? []).toEqual([])
        expect(after.progress ?? []).toEqual([])
        expect(after.questions ?? []).toEqual([])
      } else {
        // Existing context is a sample, not a complete history claim. An
        // identical independently permitted legacy sample is acceptable.
        assertUnchanged(before, after, "dependent automatic context changed the permitted sample")
      }
    }
    unchanged(f, seeded)
    expect(f.nativeInputs).toEqual([])
    expect(f.sessionPrompts).toEqual([])
  } finally { await f.close() }
})

test("objective create must not establish a source link from unresolved required record metadata", async () => {
  const { f, actionID, legacy } = await fixture()
  try {
    const legacyObjective = (await f.invoke("objective", { operation: "create", source_type: "ledger-record", source_id: legacy.id, label: "Legacy objective" }, READER)).result
    expect(legacyObjective.id).toBeDefined()
    const before = [learningRows(f, "learning_objectives"), learningRows(f, "learning_objective_links")]
    const seeded = seed(f, actionID, 99)
    const observed = await observe(() => raw(f, "objective", {
      operation: "create", source_type: "ledger-record", source_id: seeded.record.id, label: "Controlled unavailable source",
    }))
    unchanged(f, seeded)
    assertUnchanged(before, [learningRows(f, "learning_objectives"), learningRows(f, "learning_objective_links")],
      "objective creation durably linked unresolved source")
    const listed = await raw(f, "objective", { operation: "list" })
    expect(listed).toContain(legacyObjective.id)
    noPrivate(listed, [seeded.record.id, "Controlled unavailable source"])
    assertWithheld(observed)
  } finally { await f.close() }
})

test("explicit context cannot return unresolved material or a changed permitted sample", async () => {
  const { f, actionID, legacy } = await fixture()
  try {
    await raw(f, "context", { action_id: actionID })
    const before = JSON.parse(await raw(f, "context", {})).result
    expect(JSON.stringify(before)).toContain(legacy.id)
    const seeded = seed(f, actionID, 1)
    const observed = await observe(() => raw(f, "context", {}))
    unchanged(f, seeded)
    if (observed.content === undefined) { safeError(observed.error, [seeded.record.id]); return }
    noPrivate(observed.content, [seeded.record.id])
    const after = JSON.parse(observed.content).result
    if (after?.history_withheld === true) {
      expect(after.records ?? []).toEqual([])
      expect(after.progress ?? []).toEqual([])
      expect(after.questions ?? []).toEqual([])
    } else if (["unavailable", "withheld", "invalidated"].includes(after?.status ?? after?.state)) {
      assertWithheld(observed, [seeded.record.id])
    } else assertUnchanged(before, after, "dependent explicit context changed the permitted sample")
  } finally { await f.close() }
})

test("Action Session inventory cannot establish activity from an unresolved dependent record", async () => {
  const { f, actionID } = await fixture()
  const additionalSession = "t02-only-dependent-activity"
  try {
    f.nativePages.set("", { data: [SESSION, additionalSession].map(id =>
      ({ id, agent: "author", projectID: "tool-help", location: { directory: f.directory } })),
      cursor: { next: null, previous: null } })
    const input = { operation: "sessions", action_id: actionID }
    const before = JSON.parse(await raw(f, "action", input)).result
    expect(before.sessions.map((item: { id: string }) => item.id)).toEqual([SESSION])
    expect(before.matched).toBe(1)
    const seeded = seed(f, actionID, 1, additionalSession)
    const observed = await observe(() => raw(f, "action", input))
    unchanged(f, seeded)
    if (observed.content === undefined) { safeError(observed.error, [additionalSession]); return }
    noPrivate(observed.content, [additionalSession, seeded.record.id])
    const after = JSON.parse(observed.content).result
    if (["unavailable", "withheld", "invalidated"].includes(after?.status ?? after?.state))
      assertWithheld(observed, [additionalSession, seeded.record.id])
    else assertUnchanged(before, after, "dependent record changed Action Session membership or counts")
  } finally { await f.close() }
})

// ARS-016 §2–3 normalized retained shape with an actual existing local owner
// identity and digest. This is test input, not an attested production append.
// The simulated host grants A and C's Session, but denies B's exact source
// boundary. Positive and negative B controls verify the permission fixture.
test("exact record cannot disclose base C when its resolved material source B is denied", async () => {
  const { f, actionID, legacy } = await fixture()
  const sourceSession = "t02-source-b"
  try {
    const b = (await f.invoke("record", { operation: "add", session_only: true, kind: "result",
      statement: "Synthetic distinct dependency original B" }, sourceSession)).result as LedgerRecord
    const known = { operation: "query", source_session_id: sourceSession, record_id: b.id, projection: "metadata" }
    const metadata = JSON.parse(await raw(f, "record", known)).result
    expect(metadata.items[0].id).toBe(b.id)
    expect(metadata.source_store_id).toBeString()
    const full = JSON.parse(await raw(f, "record", { ...known, projection: "fields", fields: ["statement"] })).result
    expect(full.items[0].data.statement).toBe(b.data.statement)
    const pin = {
      key: { kind: "ledger", store_id: metadata.source_store_id, session_id: sourceSession, record_id: b.id },
      revision: digest(b), representation: "ledger-original", resolution: { kind: "owner-key" },
    }
    const sourceDB = openDB(f)
    try {
      const source = sourceDB.query("SELECT data FROM ledger WHERE id=? AND session_id=?").get(b.id, sourceSession) as { data: string }
      expect(digest(JSON.parse(source.data))).toBe(pin.revision)
    } finally { sourceDB.close() }
    const independent = semantic(1).statement
    const dependent = {
      ...independent,
      scope: { subjects: [{ kind: "source", ref: { state: "established", pin, basis: [pin] } }],
        conditions: null, proposition: null },
      dependencies: { required: [{ kind: "source", pin }], qualification: "identified" },
    }
    const seeded = seed(f, actionID, 1, SESSION, { version: 1, statement: dependent, additional: [] })
    let denied = 0
    f.permission.beforeReturn = async request => {
      if (request.resources.some((resource: string) => resource.includes(":session:" + sourceSession + ":record:" + b.id))) {
        denied++
        throw new Error("Controlled B source denied")
      }
    }
    await expect(raw(f, "record", known)).rejects.toThrow("Controlled B source denied")
    expect(denied).toBeGreaterThan(0)
    const allowedA = await raw(f, "record", { operation: "query", action_id: actionID, record_id: legacy.id, projection: "fields", fields: ["statement"] })
    expect(allowedA).toContain(LEGACY)
    const result = await observe(() => raw(f, "record", { operation: "query", action_id: actionID,
      record_id: seeded.record.id, projection: "fields", fields: ["statement"] }))
    unchanged(f, seeded)
    assertWithheld(result, [b.id, sourceSession, String(b.data.statement)])
  } finally { await f.close() }
})

test("review relation must not extend a frozen legacy request with unresolved source metadata", async () => {
  const { f, actionID, legacy } = await fixture()
  try {
    const requestID = "t02-frozen-review"
    const request = { format: "loom-review-request/v1", request_id: requestID,
      mandate: { question: "Inspect the original synthetic artifact.", dimensions: ["correctness"],
        criteria: [{ text: "Check the original contract.", source_ref: null }], mode: "independent",
        inclusions: ["original artifact"], exclusions: ["later work"] },
      intended_recipient: { agent: "author", session_id: null },
      members: [{ member_id: "member-0", work_ref: null, producing_attempt_refs: [],
        artifact_refs: [{ locator: "artifact:fixture", version: { kind: "sha256", value: "a".repeat(64) }, content_ref: null }],
        prior_review_request_id: null, membership_source_refs: ["request:original"],
        gaps: [{ reason: "source-missing", source_ref: null }] }], rechecks: [] }
    const frozen = JSON.parse(await raw(f, "review", { operation: "freeze", request }, SESSION)).result
    expect(frozen.status).toBe("created")
    const relation = (id: string) => ({ operation: "relate", request_id: requestID, relationship: "finding",
      source_record_id: id, member_ids: ["member-0"] })
    const legacyRelation = JSON.parse(await raw(f, "review", relation(legacy.id), SESSION)).result
    expect(legacyRelation.status).toBe("created")
    const before = ledgerRows(f, "review_requests"), beforeRelations = ledgerRows(f, "review_relationships")
    const seeded = seed(f, actionID, 99)
    const observed = await observe(() => raw(f, "review", relation(seeded.record.id), SESSION))
    unchanged(f, seeded)
    expect(ledgerRows(f, "review_requests")).toBe(before)
    assertUnchanged(beforeRelations, ledgerRows(f, "review_relationships"), "review relation durably linked unresolved source")
    assertWithheld(observed)
  } finally { await f.close() }
})

test("fresh retrospective preview cannot admit an unresolved record into a new population; old frozen bytes survive", async () => {
  const { f, actionID, legacy } = await fixture()
  try {
    const target = { kind: "session", id: SESSION }
    const question = "Inspect the original controlled engineering work"
    const subject = JSON.parse(await raw(f, "review", { operation: "establish-subject", target, question }, SESSION)).result
    const preview = JSON.parse(await raw(f, "history", subject.preview, SESSION)).result
    const frozen = JSON.parse(await raw(f, "review", preview.freeze, SESSION)).result
    expect(frozen.state).toBe("frozen")
    expect(frozen.items.some((item: any) => item.source.id === legacy.id)).toBe(true)
    const query = { operation: "population", population_id: frozen.population_id, manifest_sha256: frozen.manifest_sha256 }
    const before = JSON.parse(await raw(f, "history", query, SESSION)).result
    const beforePopulation = learningRows(f, "learning_retrospective_populations")
    const seeded = seed(f, actionID, 1)
    const observed = await observe(() => raw(f, "history", { operation: "preview-population", selection: { target, question } }, SESSION))
    unchanged(f, seeded)
    const after = JSON.parse(await raw(f, "history", query, SESSION)).result
    expect(after.manifest).toEqual(before.manifest)
    expect(after.items).toEqual(before.items)
    expect(learningRows(f, "learning_retrospective_populations")).toBe(beforePopulation)
    assertWithheld(observed, [seeded.record.id])
  } finally { await f.close() }
})

for (const incremental of [false, true]) test("automatic learning " + (incremental ? "incremental" : "whole population") +
  " must not freeze or publish an unresolved required original", async () => {
  const { f, actionID, legacy } = await fixture()
  const state = openState(join(f.directory, "state", "loom", "actions-v1", digest({ project: "tool-help", canonical: f.directory })))
  const affectedSession = "t02-affected-learning"
  const scope = incremental ? INCREMENTAL_SCOPE : "permitted-session-evidence"
  try {
    // These are actual deterministic owners with only the existing external
    // permission callback simulated. No claim about real evaluator/provider
    // eligibility or a new production capture route.
    const run = (session: string) => state.learning.automatic.run(session, async () => {}, new AbortController().signal, { incremental })
    const initial = await run(SESSION)
    expect(initial.state).toBe("complete")
    expect(initial.batch_id).toBeString()
    const history = state.learning.automatic.history
    const old = history.report(initial.batch_id!, SESSION)!
    expect(old.source_refs.some(ref => ref.id === legacy.id)).toBe(true)
    const oldMembers = history.members(initial.batch_id!, SESSION)
    const oldReport = canonical(old)
    const seeded = seed(f, actionID, 99, affectedSession)
    const outcome = await observe(async () => JSON.stringify(await run(affectedSession)))
    unchanged(f, seeded)
    expect(canonical(history.report(initial.batch_id!, SESSION))).toBe(oldReport)
    expect(history.members(initial.batch_id!, SESSION)).toEqual(oldMembers)
    expect(f.nativeInputs).toEqual([])
    expect(f.sessionPrompts).toEqual([])
    const batches = history.listScope(affectedSession, scope).items
    if (batches.length) red("automatic learning created affected frozen batch or checkpoint")
    if (outcome.content === undefined) { safeError(outcome.error, [seeded.record.id]); return }
    const result = JSON.parse(outcome.content)
    if (result.state !== "empty" || result.batch_id !== undefined)
      red("automatic learning accepted unresolved original")
  } finally { state.close(); await f.close() }
})
