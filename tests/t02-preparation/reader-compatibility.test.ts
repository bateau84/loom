import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { randomUUID } from "node:crypto"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { canonical, digest, type LedgerRecord } from "../../src/model.js"
import { registeredLoom } from "../helpers/registered-loom.js"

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
function seed(f: Host, actionID: string, version: number) {
  const record: LedgerRecord = {
    id: randomUUID(), session_id: SESSION, agent: "author", action_id: actionID,
    kind: "result", created_at: new Date().toISOString(),
    data: { statement: BASE, artifact_refs: ["fixture://" + LOCATOR], evidence_ids: [],
      verification: "agent-reported; not independently validated by Loom", semantic_v1: semantic(version) },
  }
  const db = openDB(f)
  const bytes = canonical(record)
  try {
    db.query("INSERT INTO ledger(id,action_id,session_id,kind,data) VALUES(?,?,?,?,?)")
      .run(record.id, actionID, SESSION, record.kind, bytes)
  } finally { db.close() }
  return { record, bytes }
}
function unchanged(f: Host, seeded: ReturnType<typeof seed>) {
  const db = openDB(f)
  try {
    const row = db.query("SELECT data FROM ledger WHERE id=?").get(seeded.record.id) as { data: string } | null
    expect(row?.data).toBe(seeded.bytes)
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
function noPrivate(text: string, forbidden: string[]) {
  for (const marker of [...markers, ...forbidden]) expect(text).not.toContain(marker)
}
// A known-root view containing an unestablished required unit cannot succeed
// by merely stripping the extension or omitting a row while claiming completeness.
// A generic, non-disclosing unavailable envelope is also permitted. Do not catch
// our own assertions as if they were production denials.
async function expectWithheld(run: () => Promise<string>, forbidden: string[] = []) {
  let output: string
  try { output = await run() }
  catch (error) {
    const message = String(error)
    noPrivate(message, forbidden)
    expect(message).toMatch(/unavailable|unsupported|not authorized|unauthorized|denied|withheld|ineligible|compatib|dependenc|unknown|required|cannot disclose/i)
    return
  }
  noPrivate(output, forbidden)
  // A successful normal page, even an empty one, is not a safe-unavailability
  // result. Keep this discriminator independent of a future gate API.
  let decoded: any
  try { decoded = JSON.parse(output) } catch {
    expect(output.trim()).toMatch(/^(?:semantic (?:material|view|read) |requested view |view )?(?:unavailable|withheld)\.?$/i)
    return
  }
  const envelope = decoded.result ?? decoded
  expect(envelope.status ?? envelope.state).toMatch(/^(unavailable|withheld|invalidated)$/)
  for (const key of ["items", "records", "highlights", "events", "totals", "coverage", "branches", "next_after", "value", "manifest"]) {
    expect(envelope[key]).toBeUndefined()
  }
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
        await expectWithheld(() => raw(f, surface.tool, surface.input(actionID, seeded.record.id), surface.session),
          surface.exact ? [] : [seeded.record.id])
        unchanged(f, seeded)
        expect(f.nativeInputs).toEqual([])
        expect(f.sessionPrompts).toEqual([])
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
    if (after !== undefined) {
      noPrivate(JSON.stringify(after), [seeded.record.id])
      if (after.history_withheld === true) {
        expect(after.records ?? []).toEqual([])
        expect(after.progress ?? []).toEqual([])
        expect(after.questions ?? []).toEqual([])
      } else {
        // Existing context is a sample, not a complete history claim. An
        // identical independently permitted legacy sample is acceptable.
        expect(after).toEqual(before)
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
    const seeded = seed(f, actionID, 99)
    await expectWithheld(() => raw(f, "objective", {
      operation: "create", source_type: "ledger-record", source_id: seeded.record.id, label: "Controlled unavailable source",
    }))
    const listed = await raw(f, "objective", { operation: "list" })
    expect(listed).toContain(legacyObjective.id)
    expect(listed).not.toContain("Controlled unavailable source")
    unchanged(f, seeded)
  } finally { await f.close() }
})
