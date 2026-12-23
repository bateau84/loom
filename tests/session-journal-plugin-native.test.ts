import { setSystemTime, test, expect } from "bun:test"
import { releasedFact } from "../src/engineering-history.js"
import { HOST_PROFILES, hostCapability } from "../src/host-version.js"
import { ENTRY_HANDLE_CHARS } from "../src/session-catalog.js"
import type { SessionWitness } from "../src/session-witness.js"
import { NativeRejection } from "./helpers/registered-loom.js"
import { openRouteAssembly, type NativeSpec } from "./helpers/route-assembly-world.js"
import { SessionNotFoundError } from "@opencode/protocol/errors"

// ADR-005 section B and ADR-007 through the REAL core setup closure, the REAL listener and the REAL hooks and Loom tools a host drives, with the Session-handle
// routes of ARS-025 section 12 (one registry, one set of owners). Only the host's native Session API and the placement reader's rows are fixtures. Programmatic and
// browser readers see the same projection. A Session's family is the notes of its Timeline; the retained answer has no parent or children keys (ARS-025 section 3).

const alpha = { id: "alpha", name: "alpha", description: "d", content: "Alpha body" }

// An `entry` and its `paired_entry` reference are sealed handles (ADR-007): canonical base64url of ciphertext under a per-owner random key,
// so any three characters, `seq` included, occur in one by chance. The sealed sequence number is not a field of the answer, so `seq` is
// checked everywhere except inside a handle that has the handle's own shape; every other forbidden text is still checked on the whole response.
const isHandle = (value: unknown): value is string => typeof value === "string" && value.length >= 40 && value.length <= ENTRY_HANDLE_CHARS
  && /^[A-Za-z0-9_-]+$/.test(value) && Buffer.from(value, "base64url").toString("base64url") === value
const withoutHandles = (text: string) => JSON.stringify(JSON.parse(text), (key, value) =>
  (key === "entry" || key === "paired_entry") && isHandle(value) ? "<handle>" : value)

type Identity = { handle: string; title: string | null }
const title = (id: string) => `Title ${id.replace(/^ses_/, "")}`

async function owner(hostVersion: string | null = "2.5.1") {
  const w = await openRouteAssembly({ hostVersion, skills: [alpha] })
  w.f.skills.set("alpha", alpha)
  const witness = (w.f.cleanup as unknown as { sessionWitness: SessionWitness }).sessionWitness
  const local = (id: string, extra: Partial<NativeSpec> = {}): NativeSpec => ({ id, created: 1000, title: title(id), ...extra })
  const text = async (path: string, body: object) => (await w.post(path, body)).text
  /** Native rows, then the rail's handles for those that are roots, by the title the row was given. */
  const list = async (...ids: string[]) => {
    for (const id of ids) if (!w.natives.has(id)) w.session(local(id))
    const page = (await w.post("/catalog/sessions", {})).json as { rows: Identity[] }
    return new Map(ids.flatMap(id => { const row = page.rows.find(candidate => candidate.title === title(id)); return row ? [[id, row] as const] : [] }))
  }
  const timeline = async (handle: string, continuation?: string) => JSON.parse(await text("/catalog/session/timeline", continuation === undefined ? { handle } : { handle, continuation }))
  /** The family notes of a Timeline, which is how a child's handle is issued. */
  const notes = (body: { occurrences: Array<{ occurrence: string; child?: Identity }> }) => body.occurrences.filter(item => item.occurrence === "note").map(item => item.child!)
  const factsOf = (body: { occurrences: Array<{ occurrence: string; fact?: any }> }) => body.occurrences.filter(item => item.occurrence === "fact").map(item => item.fact)
  const facts = (id: string) => {
    const projected = witness.timeline(id)
    if (projected.status !== "available") throw new Error("unavailable")
    return projected.events.map(releasedFact)
  }
  return { w, f: w.f, post: w.post, text, local, list, timeline, notes, factsOf, facts, call: w.call, close: () => w.close() }
}

test("the retained Timeline route emits the Session's tool, skill and authored facts without native internals", async () => {
  const o = await owner()
  try {
    const rows = await o.list("ses_main")
    const handle = rows.get("ses_main")!
    // One second apart, so the Timeline's newest-first order is the reverse of the order these were done in (the clock is frozen inside each step: one call's own rows tie).
    const base = Date.UTC(2026, 11, 21, 9, 0, 0)
    setSystemTime(new Date(base)); await o.call("ses_main", "author", "c1")
    setSystemTime(new Date(base + 1000)); await o.call("ses_main", "investigator", "c2", "TOOL-NAME-SECRET", { query: "TOOL-INPUT-SECRET" }, "error") // An agent switch in the same Session.
    setSystemTime(new Date(base + 2000)); await o.call("ses_main", "investigator", "c3", "skill", { id: "alpha" })
    setSystemTime(new Date(base + 3000)); await o.f.invoke("record", { operation: "add", kind: "claim", statement: "CLAIM-TEXT-SECRET" }, "ses_main", "author")
    setSystemTime()
    const answer = await o.post("/catalog/session/timeline", { handle: handle.handle })
    expect(answer.status).toBe(200)
    const body = JSON.parse(answer.text)
    expect(Object.keys(body)).toEqual(["session", "scope", "tracking", "family", "occurrences", "continuation"])
    expect(body).toMatchObject({ scope: "retained", tracking: false, family: "links", continuation: null })
    expect(body.session).toEqual({ handle: handle.handle, title: handle.title }) // the Timeline names a Session by handle and title; only a rail row also carries its group
    // Every occurrence is a dated fact of this Session, with no attribution while Loom tracks no identity.
    // Newest first: the claim, the skill call's three rows (one frozen clock: they tie, ascending seq, so its finish is the later member), the second call, the first.
    const phase = ["occurrence", "dated", "tied", "attribution", "fact", "paired_entry", "recorded_skill"], plain = ["occurrence", "dated", "tied", "attribution", "fact"]
    expect(body.occurrences.map(Object.keys)).toEqual([plain, phase, phase, plain, phase, phase, phase, phase])
    expect(body.occurrences.every((item: { occurrence: string; dated: boolean; attribution: unknown }) => item.occurrence === "fact" && item.dated && item.attribution === null)).toBe(true)
    const pairedEntry = body.occurrences[2].paired_entry
    expect(isHandle(pairedEntry)).toBe(true)
    const facts = o.factsOf(body)
    expect(facts.map((fact: { kind: string; agent: string }) => [fact.kind, fact.agent])).toEqual([
      ["claim", "author"], ["tool-started", "investigator"], ["tool-finished", "investigator"], ["skill-loaded", "investigator"],
      ["tool-started", "investigator"], ["tool-finished", "investigator"], ["tool-started", "author"], ["tool-finished", "author"]])
    // The owner's witness and the retained journal name the same facts, in the same order.
    expect(facts.map(({ kind, recorded_at, agent }: { kind: string; recorded_at: string; agent: string }) => ({ kind, recorded_at, agent }))).toEqual(o.facts("ses_main"))
    const started = ["kind", "recorded_at", "agent", "entry", "tool", "dispatch"], finished = ["kind", "recorded_at", "agent", "entry", "tool", "status", "dispatch"]
    expect(facts.map((fact: object) => Object.keys(fact))).toEqual([
      ["kind", "recorded_at", "agent", "entry", "excerpt", "truncated"], started, finished, ["kind", "recorded_at", "agent", "entry", "skill"],
      started, finished, started, finished])
    expect(facts[5]).toMatchObject({ tool: "TOOL-NAME-SECRET", status: "error" })
    // None of these tools is exactly `subagent`, so none is a dispatch and none carries an outcome.
    expect(facts.filter((fact: { dispatch?: unknown }) => "dispatch" in fact).map((fact: { dispatch: unknown }) => fact.dispatch)).toEqual(Array(6).fill(null))
    expect(facts[3]).toMatchObject({ skill: "alpha" })
    expect(facts[0]).toMatchObject({ excerpt: "CLAIM-TEXT-SECRET", truncated: false })
    expect(body.occurrences.slice(1, 3).map((item: { recorded_skill: string | null }) => item.recorded_skill)).toEqual(["alpha", "alpha"])
    // Never a tool input, output or error text, skill text, a digest, a native identifier or a path.
    for (const secret of ["TOOL-INPUT-SECRET", "TOOL-OUTPUT-SECRET", "OUTCOME-SECRET", "Alpha body", "ses_main", "tool-help", o.f.directory, "record_id", "\"id\"", "digest", "sha256"])
      expect(answer.text).not.toContain(secret)
    expect(withoutHandles(answer.text)).not.toContain("seq")
    const pairedCanary = JSON.parse(answer.text)
    pairedCanary.occurrences[2].paired_entry = "seq" + pairedEntry.slice(3)
    expect(withoutHandles(JSON.stringify(pairedCanary))).not.toContain("seq")
    // Programmatic and browser readers also agree after more activity.
    await o.call("ses_main", "author", "c4")
    const later = await o.timeline(handle.handle)
    expect(o.factsOf(later).map(({ kind, recorded_at, agent }: { kind: string; recorded_at: string; agent: string }) => ({ kind, recorded_at, agent }))).toEqual(o.facts("ses_main"))
  } finally { await o.close() }
})

test("a prior-page paired_entry reproduces the exact existing entry handle", async () => {
  const o = await owner()
  const base = Date.UTC(2026, 11, 21, 10, 0, 0)
  try {
    const rows = await o.list("ses_main")
    const handle = rows.get("ses_main")!
    const event = { sessionID: "ses_main", agent: "author", messageID: "split-message", id: "split-call", tool: "shell", input: { command: "safe" } }
    setSystemTime(new Date(base))
    await o.f.hooks.get("execute.before")(event)
    setSystemTime(new Date(base + 1000))
    await o.f.hooks.get("execute.after")({ ...event, status: "completed", result: { content: "done" } })
    // Newest first: 49 newer claims, then the finish as the 50th row of page one, then the start alone on page two.
    for (let i = 0; i < 49; i++) {
      setSystemTime(new Date(base + 2000 + i * 1000))
      await o.f.invoke("record", { operation: "add", kind: "claim", statement: `after-${i}` }, "ses_main", "author")
    }
    setSystemTime()
    const first = await o.timeline(handle.handle)
    expect(first.occurrences).toHaveLength(50)
    expect(first.continuation).toBeString()
    const finish = first.occurrences.at(-1)!
    expect(finish.fact.kind).toBe("tool-finished")
    expect(finish.paired_entry).toBeNull() // the finish is the earlier member in display order
    const second = await o.timeline(handle.handle, first.continuation)
    expect(second.occurrences).toHaveLength(1)
    expect(second.occurrences[0].fact.kind).toBe("tool-started")
    expect(second.occurrences[0].paired_entry).toBe(finish.fact.entry) // the later member names its mate on the prior page, by the exact handle
    const opened = await o.post("/catalog/session/entry", { handle: handle.handle, entry: second.occurrences[0].paired_entry })
    expect(opened.status).toBe(200)
    expect(opened.json.entry.kind).toBe("tool-finished")
  } finally { setSystemTime(); await o.close() }
})

test("the sequence check passes a real handle that happens to spell it, and still fails a seq field at any depth or any other seq text", async () => {
  const o = await owner()
  try {
    const rows = await o.list("ses_main")
    await o.call("ses_main", "author", "c1")
    const text = await o.text("/catalog/session/timeline", { handle: rows.get("ses_main")!.handle })
    const body = JSON.parse(text), entry: string = body.occurrences[0].fact.entry
    expect(isHandle(entry)).toBe(true)
    expect(withoutHandles(text)).not.toContain("seq") // The real response.
    // Positive control: a handle of the same length and alphabet that spells `seq`. A plain substring test rejects it; this one does not.
    const spelled = "seq" + entry.slice(3)
    expect(isHandle(spelled)).toBe(true)
    const collision = text.replace(entry, spelled)
    expect(collision).toContain("seq")
    expect(withoutHandles(collision)).not.toContain("seq")
    // Negative controls on the same real body: each real handle stays in place, and one `seq` is added where it must not be.
    const inject = (change: (copy: any) => void) => { const copy = JSON.parse(text); change(copy); return withoutHandles(JSON.stringify(copy)) }
    for (const [shape, change] of [
      ["a field of a fact", (copy: any) => { copy.occurrences[0].fact.seq = 7 }],
      ["a field of an occurrence", (copy: any) => { copy.occurrences[0].seq = 7 }],
      ["a field nested in an array in a fact", (copy: any) => { copy.occurrences[0].fact.extra = { list: [{ seq: 7 }] } }],
      ["a field of the answer", (copy: any) => { copy.seq = 7 }],
      ["a fact's text value", (copy: any) => { copy.occurrences[0].fact.tool = "seq" }],
      ["an entry that is not shaped like a handle", (copy: any) => { copy.occurrences[0].fact.entry = "seq" }],
      ["a paired entry that is not shaped like a handle", (copy: any) => { copy.occurrences[0].paired_entry = "seq" }],
    ] as const) expect([shape, inject(change).includes("seq")]).toEqual([shape, true])
  } finally { await o.close() }
})

test("an entry opens through the real plugin: the host's status for the call, its paired start, the skill content check and the agent's own text, never an input, output or native text", async () => {
  const o = await owner()
  try {
    const rows = await o.list("ses_main")
    const session = rows.get("ses_main")!.handle
    // One second apart, so newest first is the reverse of this order (a call's own rows share a frozen clock and tie, ascending seq).
    const base = Date.UTC(2026, 11, 21, 9, 0, 0)
    setSystemTime(new Date(base)); await o.call("ses_main", "investigator", "c1", "TOOL-NAME", { query: "TOOL-INPUT-SECRET" }, "error")
    setSystemTime(new Date(base + 1000)); await o.call("ses_main", "investigator", "c2", "skill", { id: "alpha" })
    setSystemTime(new Date(base + 2000)); await o.f.invoke("record", { operation: "add", kind: "claim", statement: "CLAIM-TEXT" }, "ses_main", "author")
    setSystemTime()
    const facts = o.factsOf(await o.timeline(session))
    const open = async (index: number) => JSON.parse(await o.text("/catalog/session/entry", { handle: session, entry: facts[index].entry }))
    const failed = await open(5)
    expect(Object.keys(failed)).toEqual(["session", "entry"])
    expect(failed.entry).toMatchObject({ kind: "tool-finished", agent: "investigator", tool: "TOOL-NAME", status: "error", attribution: null, matched: true, unmatched: null, work: null })
    expect(failed.entry.start).toMatchObject({ session: null, kind: "tool-started" })
    expect((await open(4)).entry).toMatchObject({ kind: "tool-started", tool: "TOOL-NAME", capture_gap: false, finish: { kind: "tool-finished" } })
    // The skill's own loader call and the receipt Loom recorded for it, including whether the installed text was in the result.
    expect(facts.map((fact: { kind: string }) => fact.kind)).toEqual(["claim", "tool-started", "tool-finished", "skill-loaded", "tool-started", "tool-finished"])
    expect((await open(3)).entry).toMatchObject({ kind: "skill-loaded", skill: "alpha", content_check: "included" })
    expect((await open(0)).entry).toMatchObject({ kind: "claim", agent: "author", text: "CLAIM-TEXT", references: [], links: [] })
    for (const index of [4, 5, 3, 0]) for (const secret of ["TOOL-INPUT-SECRET", "OUTCOME-SECRET", "TOOL-OUTPUT-SECRET", "Alpha body", "ses_main", o.f.directory, "record_id", "digest"])
      expect(JSON.stringify(await open(index))).not.toContain(secret)
    // The entry is accepted only with its own Session's handle, and a forged one is the one unavailable answer.
    const other = (await o.list("ses_main", "ses_other")).get("ses_other")!.handle
    expect(await o.text("/catalog/session/entry", { handle: other, entry: facts[0].entry })).toBe('{"status":"unavailable"}')
    expect(await o.text("/catalog/session/entry", { handle: session, entry: "A".repeat(80) })).toBe('{"status":"unavailable"}')
  } finally { await o.close() }
})

// Profiled versions with the dashboard-family capability (ADR-012): the exact 2.5.1 and 2.6.1 reviewed hosts.
for (const hostVersion of ["2.5.1", "2.6.1"]) test(`a real child Session is a family note of its parent, and a fork links to nothing, on the qualified host ${hostVersion}`, async () => {
  const o = await owner(hostVersion)
  try {
    o.w.session(o.local("ses_parent")); o.w.session(o.local("ses_child", { parentID: "ses_parent", created: 2000 }))
    o.w.session(o.local("ses_fork", { fork: true })); o.w.session(o.local("ses_lone"))
    const rows = await o.list("ses_parent", "ses_child", "ses_fork", "ses_lone")
    expect([...rows.keys()]).toEqual(["ses_parent", "ses_fork", "ses_lone"]) // The rail lists roots only: the child has no row (a fork root is an ordinary root).
    for (const [session, agent] of [["ses_parent", "author"], ["ses_child", "investigator"], ["ses_fork", "investigator"], ["ses_lone", "author"]] as const) await o.call(session, agent, "c-" + session)
    const parent = await o.timeline(rows.get("ses_parent")!.handle)
    expect(o.notes(parent)).toEqual([{ handle: expect.stringMatching(/^[a-f0-9]{64}$/), title: "Title child" }])
    expect(parent.family).toBe("links")
    // The note's handle opens the child under the same registry; the retained answer names neither a parent nor children (the page keeps the way back itself).
    const child = await o.timeline(o.notes(parent)[0]!.handle)
    expect(child).toMatchObject({ scope: "retained", session: { title: "Title child" } })
    expect(o.factsOf(child).every((fact: { agent: string }) => fact.agent === "investigator")).toBe(true)
    expect(o.factsOf(child)).toHaveLength(2)
    expect(o.notes(child)).toEqual([])
    for (const body of [parent, child]) expect(Object.keys(body)).not.toContain("parent")
    for (const alone of ["ses_fork", "ses_lone"]) {
      const body = await o.timeline(rows.get(alone)!.handle)
      expect([o.notes(body), body.family]).toEqual([[], "links"])
    }
    // No link names a native ID or anything but a handle and a title.
    expect(JSON.stringify([parent, child])).not.toMatch(/ses_|parentID|fork/)
  } finally { await o.close() }
})

test("the family has no version gate: the one capability gate is the placement binding, and a host of any reported version reads the family", async () => {
  // ARS-025 section 12.8 under ADR-018 / ARS-026: the owners make no runtime family check, and no host profile lists a dashboard capability any more, so
  // `dashboard-family` is available exactly when the placement reader has bound (a gate `placement-reader-native.test.ts` proves at the binder).
  expect(HOST_PROFILES.flatMap(profile => profile.capabilities).filter(capability => (capability as string).startsWith("dashboard-"))).toEqual([])
  for (const hostVersion of ["2.5.1", "2.6.1", "2.6.4", "9.9.9"]) expect({ hostVersion, semantic: hostCapability(hostVersion, "semantic-native-read") }).toEqual({ hostVersion, semantic: hostVersion === "2.5.1" })
  // Positive control on hosts of several versions, profiled or not: the same fixture reads the family, so the child is read by the parent's Timeline and linked.
  for (const hostVersion of ["2.5.1", "2.6.1", "2.6.4", "9.9.9"]) {
    const o = await owner(hostVersion)
    try {
      o.w.session(o.local("ses_parent")); o.w.session(o.local("ses_child", { parentID: "ses_parent", created: 2000 }))
      const rows = await o.list("ses_parent")
      await o.call("ses_parent", "author", "c1"); await o.call("ses_child", "investigator", "c2")
      o.f.sessionReads.length = 0
      const parent = await o.timeline(rows.get("ses_parent")!.handle)
      expect(o.notes(parent)).toHaveLength(1)
      expect(o.f.sessionReads).toContain("ses_parent")
    } finally { await o.close() }
  }
})

// A Session the host no longer has. A Timeline's FIRST page follows the journal rule whatever the rejection (ARS-025 section 4.3: established loss and transient failure
// decide only the later pages), and admission treats every rejection, whatever its shape, as "not admitted" and keeps no reason.
const missing = (id: string): Array<[string, unknown]> => [
  ["Session.NotFoundError, rejected as a plain object", new NativeRejection({ _tag: "Session.NotFoundError", sessionID: id, message: `Session not found: ${id}` })],
  ["SessionNotFoundError, rejected as a plain object", new NativeRejection({ _tag: "SessionNotFoundError", sessionID: id, message: `Session not found: ${id}` })],
  ["the protocol's SessionNotFoundError", new SessionNotFoundError({ sessionID: id, message: `Session not found: ${id}` })],
  ["a plain Error carrying only the message", new Error(`Session not found: ${id}`)],
  ["a rejected string", new NativeRejection(`Session not found: ${id}`)],
  ["a rejected undefined", new NativeRejection(undefined)],
]
for (const hostVersion of ["2.5.1", "2.6.1"]) test(`on ${hostVersion} a Session the host reports missing, in any rejection shape, is not admitted by select or the Timeline; present Sessions are unaffected`, async () => {
  const o = await owner(hostVersion)
  try {
    const rows = await o.list("ses_parent", "ses_gone")
    await o.call("ses_parent", "author", "c1"); await o.call("ses_gone", "investigator", "c2")
    const gone = rows.get("ses_gone")!.handle
    expect((await o.timeline(gone)).scope).toBe("retained")
    for (const [shape, rejection] of missing("ses_gone")) {
      o.f.sessions.set("ses_gone", rejection)
      expect([shape, await o.text("/catalog/session", { handle: gone })]).toEqual([shape, '{"status":"unavailable"}'])
      const answer = await o.text("/catalog/session/timeline", { handle: gone })
      const body = JSON.parse(answer)
      // Not admitted: no title, only what this instance witnessed, and nothing of the rejection reaches the browser.
      expect([shape, body.scope, body.session.title]).toEqual([shape, "this-instance", null])
      expect(answer).not.toMatch(/SessionNotFoundError|NotFoundError|not found|ses_gone|Title /)
      // The Session that is there is still admitted, in the same run.
      expect([shape, await o.text("/catalog/session", { handle: rows.get("ses_parent")!.handle })]).toEqual([shape, '{"status":"ok","title":"Title parent"}'])
    }
    // Present again (the host has it back): admitted again, with no memory of the refusal.
    o.w.session(o.local("ses_gone"))
    expect(await o.text("/catalog/session", { handle: gone })).toBe('{"status":"ok","title":"Title gone"}')
    // The rail still lists it (a list row is not an admission read).
    expect(((await o.post("/catalog/sessions", {})).json as { rows: unknown[] }).rows).toHaveLength(2)
  } finally { await o.close() }
})

// ARS-026 section 2 (section 7 item 2, positive absence): which rejection of X's admission read is a LOSS is decided by its shape alone, never by the version
// the host reports. A loss (5a) ends a retained Timeline continuation without a Retry; anything else (5b) is Interrupted and keeps the continuation.
const loss = (id: string): Array<[string, unknown]> => [
  ["Session.NotFoundError", new NativeRejection({ _tag: "Session.NotFoundError", name: "Session.NotFoundError", sessionID: id })],
  ["SessionNotFoundError", new NativeRejection({ _tag: "SessionNotFoundError", sessionID: id })],
  ["the protocol's SessionNotFoundError", new SessionNotFoundError({ sessionID: id, message: `Session not found: ${id}` })],
]
const transient = (id: string): Array<[string, unknown]> => [
  ["a mismatched sessionID", new NativeRejection({ _tag: "SessionNotFoundError", sessionID: "ses_other" })],
  ["another name", new NativeRejection({ _tag: "SessionNotFoundError", name: "Error", sessionID: id })],
  ["NotFoundError", new NativeRejection({ _tag: "NotFoundError", sessionID: id })],
  ["Session.NotFound", new NativeRejection({ _tag: "Session.NotFound", sessionID: id })],
  ["a non-object", new NativeRejection("SessionNotFoundError")],
]
for (const hostVersion of ["2.5.1", "2.6.1", "2.6.4", "9.9.9", null]) test(`positive absence has no version: on a host reporting ${hostVersion ?? "no version"}, both tags with X's ID end the continuation (5a), every other rejection is Interrupted (5b)`, async () => {
  const o = await owner(hostVersion)
  try {
    const handle = (await o.list("ses_x")).get("ses_x")!.handle
    for (let index = 0; index < 30; index++) await o.call("ses_x", "author", `c${index}`)
    for (const [shape, rejection, lost] of [...loss("ses_x").map(([s, r]) => [s, r, true] as const), ...transient("ses_x").map(([s, r]) => [s, r, false] as const)]) {
      o.w.session(o.local("ses_x"))
      const first = await o.timeline(handle)
      expect([shape, typeof first.continuation]).toEqual([shape, "string"])
      o.f.sessions.set("ses_x", rejection)
      const answer = await o.text("/catalog/session/timeline", { handle, continuation: first.continuation })
      if (lost) {
        expect([shape, answer]).not.toEqual([shape, '{"status":"interrupted"}'])
        expect([shape, JSON.parse(answer).scope]).toEqual([shape, "this-instance"]) // the journal rule: only what this instance witnessed
      } else expect([shape, answer]).toEqual([shape, '{"status":"interrupted"}'])
      expect(answer).not.toMatch(/NotFound|ses_x|ses_other/)
    }
  } finally { await o.close() }
})

test("after the Session moves, only the facts this instance itself recorded stay (the user's occurrence rule), and a link needs a Session admitted fresh in the same answer (Option A)", async () => {
  const o = await owner("2.5.1")
  try {
    o.w.session(o.local("ses_parent")); o.w.session(o.local("ses_child", { parentID: "ses_parent", created: 2000 }))
    const rows = await o.list("ses_parent")
    await o.call("ses_parent", "author", "c1"); await o.call("ses_child", "investigator", "c2")
    const before = await o.timeline(rows.get("ses_parent")!.handle)
    expect(before.scope).toBe("retained")
    const childHandle = o.notes(before)[0]!.handle
    // The child moves to another Location and is renamed; the parent is deleted.
    o.w.session(o.local("ses_child", { parentID: "ses_parent", created: 2000, title: "renamed", moved: true }))
    o.f.sessions.set("ses_parent", new Error("Session not found"))
    // Select no longer judges the Location (ARD-022): the moved child is still an eligible root of the database. The reading routes below are unchanged by that slice.
    expect(await o.text("/catalog/session", { handle: childHandle })).toBe('{"status":"ok","title":"renamed"}')
    expect(await o.text("/catalog/session", { handle: rows.get("ses_parent")!.handle })).toBe('{"status":"unavailable"}')
    const child = await o.timeline(childHandle)
    const parent = await o.timeline(rows.get("ses_parent")!.handle)
    // Neither is admitted now, and both were witnessed: exactly the witnessed facts, with kind, recorded time, agent and no attribution.
    expect([child.scope, parent.scope]).toEqual(["this-instance", "this-instance"])
    expect(child.facts).toHaveLength(2)
    expect(parent.facts).toEqual(o.factsOf(before).map(({ kind, recorded_at, agent }: { kind: string; recorded_at: string; agent: string }) => ({ kind, recorded_at, agent, attribution: null })))
    // ARS-025 section 12.5, tracking off: a link goes only to a Session admitted fresh in this answer. The deleted parent cannot be admitted and the moved child is not in this scope,
    // and a rejected read gives no refusal record, so neither answer links anything (the earlier owner kept both links: that was the table's, not an admission).
    expect([child.parent, child.children, parent.parent, parent.children]).toEqual([null, [], null, []])
    expect(JSON.stringify([child, parent])).not.toContain("Title ") // Only an admitting read names a Session by title: not this instance's fallback.
    // The one qualification names no reason, and nothing about the move or the deletion is in the answer.
    expect(JSON.stringify([child, parent])).not.toMatch(/moved|delet|elsewhere|renamed|entry/)
    // Activity the moved Session does in its new Location is that Location's, never added here.
    expect(o.facts("ses_child")).toHaveLength(2)
  } finally { await o.close() }
})

test("once the owner's lifetime ends every journal request is the one unavailable answer", async () => {
  const o = await owner()
  const rows = await o.list("ses_main")
  await o.call("ses_main", "author", "c1")
  const handle = rows.get("ses_main")!.handle
  const open = await o.post("/catalog/session/timeline", { handle })
  expect(o.factsOf(JSON.parse(open.text))).toHaveLength(2)
  // Only the core is stopped, as the host does; the listener stays up to show what it answers.
  await o.f.cleanup()
  expect(await o.post("/catalog/session/timeline", { handle })).toMatchObject({ status: 200, text: '{"status":"unavailable"}' })
  expect(await o.post("/catalog/session/timeline", { handle: "a".repeat(64) })).toMatchObject({ status: 200, text: '{"status":"unavailable"}' })
  await o.close().catch(() => {})
})
