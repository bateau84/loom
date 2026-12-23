// ADR-014 F3a/F3b startup and hook capture through the REAL core setup closure (Action e3d57090): the same Store, hooks, Loom tools and owner binding a host drives.
// Authority: architect handoff 491a878b (startup wiring), ADR-014 sections 3 and 7, ARS-023 D27 W1-W7. QUALIFICATION ONLY: every capture here is on through the
// trusted `sessionMarksGate` composition parameter (`() => true`), because no profile lists the capability.
//
// What is real: `createLoomCore` setup, the Store over a disposable SQLite file with the private objects, the shared placement reader (production `readLookup`, its admission and
// ADR-011 lifecycle) over the synthetic WAL fixture, `placementAdmissionOver` (the production settle continuation), F1's HMAC, every stored mark. What is supplied: the native
// Session records (the simulated host's `session.get`) and the fixture's `session_v2` rows. No native OpenCode database, host, profile table change, user Store or credential.
//
// ORACLE. Every stored fingerprint is compared with an HMAC computed here from the key row read out of the Store and the ADR's encoding written out again, never with a value the code
// under test returned. EVIDENCE CLASS "fixture", under the same gate as the F2 lookup (`evaluateGate`): elsewhere the real-engine cases skip; the static and gate-off cases always run.
import { afterEach, describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { createHmac } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { placementAdmissionOver, type PlacementStarter } from "../src/dashboard-placement.js"
import { createLoomCore } from "../src/plugin.js"
import { LOOKUP_SQL } from "../src/placement-lookup.js"
import { placementRowsSql, type PlacementBinding, type SharedReader } from "../src/placement-reader.js"
import { admitAllPlacement } from "./helpers/placement.js"
import { DEFAULT_ROWS, rebuildSessions, type SessionRow } from "./helpers/placement-lookup-probe.js"
import { registeredLoom } from "./helpers/registered-loom.js"
import type { RootsSourceBridge } from "../src/roots-source-bridge.js"
import type { SessionRegistry } from "../src/session-registry.js"
import type { SessionWitness } from "../src/session-witness.js"
import { createFixture, disposeAllFixtures, evaluateGate, recorder, useHostVersion, type Fixture } from "./helpers/placement-wal-fixture.js"

const gate = evaluateGate()
const TAG = gate.mode === "evidence" ? "" : gate.mode === "rehearsal" ? " [REHEARSAL, NOT EVIDENCE]" : " [NOT RUN: evidence gate failed]"
const suite = gate.mode === "off" || (gate.mode === "evidence" && !gate.consumerIsCandidate) ? describe.skip : describe
afterEach(() => disposeAllFixtures())

const PROJECT = "tool-help" // the simulated host's project (tests/helpers/registered-loom.ts)
const config = "agents: {}\ninstructions: {enabled: false}\nledger: {capture: automatic}\nlearning: {incremental: false}\n"
const T = (n: number) => 1_700_000_000_000 + n * 1000

type World = Awaited<ReturnType<typeof build>>
const worlds: Array<{ stop(): Promise<void> }> = [] // not `World[]`: that would make `build`'s own return type circular
afterEach(async () => { for (const w of worlds.splice(0)) await w.stop() })

/** Rows whose project and directory are the simulated host's. `parent` and `fork` make the child shapes of ARS-023 D27. */
const rowsFor = (directory: string, extra: readonly SessionRow[] = []): SessionRow[] => [
  { id: "ses_x", updated: 100, slug: "brave-otter", time: T(1), project: PROJECT, directory },
  { id: "ses_c", updated: 100, slug: "calm-heron", time: T(2), project: PROJECT, directory, parent: "ses_x" },
  { id: "ses_f", updated: 100, slug: "quiet-fox", time: T(3), project: PROJECT, directory, parent: "ses_x", fork: "ses_c" },
  { id: "ses_other", updated: 100, slug: "red-lynx", time: T(4), project: PROJECT, directory, parent: "ses_o2" },
  { id: "ses_o2", updated: 100, slug: "gold-owl", time: T(5), project: PROJECT, directory },
  { id: "ses_placed", updated: 100, slug: "plain-ant", time: T(6), project: PROJECT, directory, workspace: "wrk_1", parent: "ses_x" },
  ...extra,
]
const SLUG: Readonly<Record<string, [string, number]>> = {
  ses_x: ["brave-otter", T(1)], ses_c: ["calm-heron", T(2)], ses_f: ["quiet-fox", T(3)], ses_other: ["red-lynx", T(4)], ses_o2: ["gold-owl", T(5)],
}
const nativeOf = (id: string, directory: string, over: Record<string, unknown> = {}) => {
  const [, created] = SLUG[id] ?? ["", T(9)]
  return { id, projectID: PROJECT, location: { directory }, time: { created, updated: 100 }, ...over }
}

type Options = {
  /** `false`: the composition's gate is the release gate (off for every installed profile). */
  gate?: boolean
  /** The starter's binder: default binds a real shared reader on the fixture's synthetic host. */
  bind?: (fixture: Fixture) => Promise<PlacementBinding>
  wrap?: (reader: SharedReader) => SharedReader
  rows?: (directory: string) => readonly SessionRow[]
  hostVersion?: string
  /** Let the starter never settle a binding (the source stays unbound). */
  neverBind?: boolean
  /** Only the pending-to-bound fixture releases this after setup. */
  pending?: boolean
}
async function build(options: Options = {}) {
  const fixture = createFixture()
  const directory = await mkdtemp(join(tmpdir(), "loom-marks-plugin-"))
  rebuildSessions(fixture, options.rows?.(directory) ?? rowsFor(directory))
  const owners: Array<Parameters<PlacementStarter>[0]> = []
  const offered: SharedReader[] = []
  const reports: string[] = []
  const real = { reader: undefined as SharedReader | undefined }
  let binding: Promise<PlacementBinding> | undefined
  const starter: PlacementStarter = owner => {
    owners.push(owner)
    const wrapped = { ...owner, report: (message: string) => { reports.push(message); owner.report(message) },
      ...(owner.bound ? { bound: (reader: SharedReader) => { offered.push(reader); owner.bound!(reader) } } : {}) }
    if (options.neverBind) return placementAdmissionOver(() => new Promise(() => {}), wrapped)
    binding = (async () => {
      if (options.bind) return options.bind(fixture)
      const reader = await fixture.bind()
      real.reader = reader
      return { bound: true, reader: options.wrap ? options.wrap(reader) : reader } as PlacementBinding
    })()
    return placementAdmissionOver(() => binding!, wrapped)
  }
  const core = options.gate === false ? createLoomCore(undefined, undefined, starter) : createLoomCore(undefined, undefined, starter, () => true)
  const f = await registeredLoom([], { core, versionedHost: true, hostVersion: options.hostVersion ?? "2.5.1", hostChannel: "latest", directory,
    beforeSetup: async dir => { await writeFile(join(dir, ".loom.yaml"), config) } })
  // Admission registered its continuation first. Wait for the actual binding
  // even when a busy host needs more than a timer tick to inspect the WAL.
  if (!options.pending) await binding
  const ledgerPath = () => {
    const stack = [join(directory, "state")]
    while (stack.length) {
      const dir = stack.pop()!
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) stack.push(join(dir, entry.name))
        else if (entry.name === "ledger.sqlite") return join(dir, entry.name)
      }
    }
    throw new Error("ledger not found")
  }
  const open = () => new Database(ledgerPath(), { readonly: true })
  const w = {
    fixture, directory, f, owners, offered, reports, real, open, binding,
    rows: (sql: string, ...params: unknown[]) => { const db = open(); try { return db.query(sql).all(...(params as never[])) as Record<string, unknown>[] } finally { db.close() } },
    key: () => { const db = open(); try { const row = db.query("SELECT key FROM session_fingerprint_key").get() as { key: Uint8Array } | null; return row ? Buffer.from(row.key) : undefined } finally { db.close() } },
    /** Native records the simulated host serves, consistent with the fixture rows. */
    native(ids: readonly string[] = ["ses_x", "ses_c", "ses_f", "ses_other", "ses_o2"]) { for (const id of ids) f.sessions.set(id, nativeOf(id, directory, id === "ses_x" || id === "ses_o2" ? {} : { parentID: id === "ses_other" ? "ses_o2" : "ses_x" })) },
    stop: async () => { await f.close(); await rm(directory, { recursive: true, force: true }) },
  }
  worlds.push(w)
  return w
}

const field = (text: string) => { const body = Buffer.from(text, "utf8"), length = Buffer.alloc(4); length.writeUInt32BE(body.length); return Buffer.concat([length, body]) }
/** The ADR's encoding, written out again here: raw domain tag, then u32-big-endian length-prefixed UTF-8 fields. */
const expected = (key: Buffer, id: string) => {
  const [slug, created] = SLUG[id]!
  return createHmac("sha256", key).update("loom.session-fp.v1", "utf8").update(field(id)).update(field(slug)).update(field(String(created))).digest("hex").toUpperCase()
}
const labelOf = (w: World, hex: string) => {
  const key = w.key()
  if (!key) return "?"
  for (const id of Object.keys(SLUG)) if (expected(key, id) === hex) return id
  return "?"
}
const marksOf = (w: World, id: string) => w.rows(`SELECT role,kind,basis,hex(fp) AS fp,session_id FROM session_lifetime_mark WHERE subject='ledger' AND subject_id=(SELECT seq FROM ledger WHERE id=?) ORDER BY role`, id)
  .map(m => `${m.role}:${m.kind}:${m.basis ?? "-"}:${labelOf(w, String(m.fp))}:${m.session_id ?? "-"}`)

const call = (sessionID: string, id: string, tool = "shell", input: unknown = { command: "x" }) => ({ sessionID, agent: "author", messageID: "m", id, tool, input })
async function startFinish(w: World, event: ReturnType<typeof call>, finish: Record<string, unknown> = { status: "completed", result: { content: "done" } }) {
  await w.f.hooks.get("execute.before")(event)
  await w.f.hooks.get("execute.after")({ ...event, ...finish })
}
const observations = (w: World, phase: string) => w.rows("SELECT id, session_id, json_extract(data,'$.data.status') AS status FROM ledger WHERE kind='observation' AND json_extract(data,'$.data.phase')=? ORDER BY seq", phase)

/**
 * The statements the capture itself adds on Loom's Store (ARS-024 14.7): the ledger-boundary SELECT (every `observe()` and decide's hPost), decide's owned read
 * (its savepoint and its release) and the marks probe. Matched against the SQL SQLite was asked to run, so it cannot be satisfied by a counter in the code under test.
 */
const CAPTURE_SQL = /FROM sqlite_sequence WHERE name = 'ledger'|loom_owner_txn_|FROM session_lifetime_mark WHERE subject = 'ledger'/
/** Runs `run` while every statement prepared or executed on a `ledger.sqlite` connection is recorded; the patch is undone before returning, whatever happens. */
async function traced<T>(run: () => Promise<T>): Promise<{ result: T; trace: string[] }> {
  const trace: string[] = []
  const proto = Database.prototype as unknown as Record<string, (...args: unknown[]) => unknown>
  const originals = new Map<string, (...args: unknown[]) => unknown>()
  for (const method of ["prepare", "query", "exec", "run"] as const) {
    const original = proto[method]!
    originals.set(method, original)
    proto[method] = function (this: Database, sql: string, ...rest: unknown[]) {
      if (String(this.filename).endsWith("ledger.sqlite")) trace.push(String(sql).replace(/\s+/g, " ").trim())
      return original.call(this, sql, ...rest)
    } as never
  }
  try { return { result: await run(), trace } } finally { for (const [method, original] of originals) proto[method] = original }
}
/** Counts every shared-reader lookup by its request kind, through the one reader the composition offers (a wrapper around it, not a replacement). */
const lookupCounter = () => {
  const n: Record<string, number> = { ordinary: 0, "reported-child": 0 }
  return { n, wrap: (reader: SharedReader): SharedReader => ({ ...reader, readLookup: (request, project) => { n[request.kind] = (n[request.kind] ?? 0) + 1; return reader.readLookup(request, project) } }) }
}

/**
 * ARS-024 I5 / OC-003 from the caller's side: what in a returned value would disclose the private evidence. The value is inspected in THREE forms, because each hides what the
 * others show (review 379a0bf5: a regex over the serialized envelope cannot see a generation inside the JSON `content`, whose quotes are escaped there, and it never looked for a binding):
 *   - the ENVELOPE as returned (its own keys and string values, `content` taken as an opaque string);
 *   - the DECODED `content` (parsed JSON, every key at any depth, so a field named `g` or `binding` is found by name, not by pattern);
 *   - the SERIALIZED envelope (a host that stringifies it), with the escaped key forms.
 * A finding is a key that only the private evidence uses, a quoted key of one in any text, or a secret value (key, fingerprint, key ID, handle) in any string.
 */
const PRIVATE_KEYS: ReadonlySet<string> = new Set(["g", "binding", "startObs", "hPre", "hPost", "lastObs", "obs", "fp", "keyId", "key_id", "handle"])
const QUOTED_PRIVATE_KEY = /\\*"(?:g|binding|startObs|hPre|hPost|lastObs|keyId|key_id)\\*"\s*:/
function leaksIn(value: unknown, secrets: readonly string[], where: string): string[] {
  const found: string[] = []
  const visit = (item: unknown, path: string): void => {
    if (typeof item === "string") {
      for (const secret of secrets) if (secret.length > 0 && item.includes(secret)) found.push(`${path}: a secret value`)
      if (QUOTED_PRIVATE_KEY.test(item)) found.push(`${path}: a quoted private key in text`)
      return
    }
    if (Array.isArray(item)) { item.forEach((entry, index) => visit(entry, `${path}[${index}]`)); return }
    if (item !== null && typeof item === "object") for (const [key, entry] of Object.entries(item)) { if (PRIVATE_KEYS.has(key)) found.push(`${path}.${key}: a private key`); visit(entry, `${path}.${key}`) }
  }
  visit(value, where)
  return found
}
/** The decoded `content` of a tool return, or undefined when it is not JSON (a Markdown view). */
const decodedContent = (envelope: unknown): unknown => {
  const content = envelope !== null && typeof envelope === "object" ? (envelope as { content?: unknown }).content : undefined
  if (typeof content !== "string") return undefined
  try { return JSON.parse(content) } catch { return undefined }
}
const scanProduct = (envelope: unknown, secrets: readonly string[], where: string): string[] => [
  ...leaksIn(envelope, secrets, `${where} envelope`),
  ...leaksIn(decodedContent(envelope), secrets, `${where} decoded`),
  ...leaksIn(JSON.stringify(envelope), secrets, `${where} serialized`),
]

// ---- always runs: the release gate and the shape of the seams ----------------------------------------------------------------------

describe("the packaged composition is off, and the seams exist only for a qualified composition", () => {
  test("the release gate is the unlisted capability: no profile lists it, so a packaged core installs nothing; its callback (ARS-025 12.1, deliberate update at F4) only fills the reader slot", async () => {
    const w = await build({ gate: false, neverBind: true })
    expect(w.owners).toHaveLength(1)
    // F4 (ARS-025 section 12.1): the callback is passed whatever the gate says, because it fills the bridge's reader slot. It is NOT the owner binding: the gate still decides that.
    // ARS-026 E2 (deliberate update): the owner passes the host's whole `ctx.location` in place of its `workspaceID`.
    expect(Object.keys(w.owners[0]!).sort()).toEqual(["app", "bound", "lifetime", "location", "projectID", "report"])
    expect(w.rows("SELECT name FROM sqlite_schema WHERE name GLOB 'session_*'")).toEqual([])
  })

  test("a qualified composition names its callback, and a source that never binds leaves the owner absent: the private objects exist, no key row, no mark, records as before", async () => {
    const w = await build({ neverBind: true })
    // ARS-026 E2 (deliberate update): the owner passes the host's whole `ctx.location` in place of its `workspaceID`.
    expect(Object.keys(w.owners[0]!).sort()).toEqual(["app", "bound", "lifetime", "location", "projectID", "report"])
    expect(w.rows("SELECT name FROM sqlite_schema WHERE name GLOB 'session_lifetime_mark*'").length).toBeGreaterThan(0)
    w.native(["ses_x"])
    await w.f.invoke("action", { operation: "create", title: "A", goal: "G" }, "ses_x")
    await startFinish(w, call("ses_x", "c1"))
    expect(w.rows("SELECT 1 FROM session_lifetime_mark")).toEqual([])
    expect(w.rows("SELECT 1 FROM session_fingerprint_key")).toEqual([]) // a capable process whose placement never bound never creates a key
    expect(observations(w, "finished")).toHaveLength(1)
  })

  test("a composition whose gate throws is off", async () => {
    const f = await registeredLoom([], { core: createLoomCore(undefined, undefined, undefined, () => { throw new Error("gate") }), versionedHost: true, hostVersion: "2.5.1", hostChannel: "latest" })
    await f.close()
  })
})

// ---- the evidence-gated cases --------------------------------------------------------------------------------------------------------------

suite(`startup binding and actor capture through the real core${TAG}`, () => {
  test("the placement source offers the ONE bound reader to the owner once; the key row exists only now and no mark exists until an event", async () => {
    const w = await build()
    expect(w.offered).toHaveLength(1)
    expect(w.offered[0]).toBe(w.real.reader as SharedReader) // exactly the reader the source bound: there is no second bind anywhere
    expect(w.rows("SELECT count(*) AS n FROM session_fingerprint_key")[0]!.n).toBe(1)
    expect(w.key()!.length).toBe(32)
    expect(w.rows("SELECT 1 FROM session_lifetime_mark")).toEqual([])
  })

  test("every actor write carries the actor's own fingerprint with the right basis: hook start and finish, Plan, selection, explicit and implicit records", async () => {
    const w = await build()
    w.native()
    await startFinish(w, call("ses_x", "c1"))
    const action = await w.f.invoke("action", { operation: "create", title: "A", goal: "G" }, "ses_x") as { result: { id: string } }
    await w.f.invoke("plan", { operation: "save", action_id: action.result.id, expected_revision: 0, nodes: [{ id: "n1", kind: "task", title: "T" }] }, "ses_x")
    await w.f.invoke("context", { action_id: action.result.id, node_id: "n1" }, "ses_x")
    await w.f.invoke("record", { operation: "add", kind: "result", statement: "explicit", action_id: action.result.id }, "ses_x")
    await w.f.invoke("record", { operation: "add", kind: "result", statement: "implicit" }, "ses_x")
    const stored = w.rows("SELECT subject,role,kind,basis,session_id,hex(fp) AS fp FROM session_lifetime_mark ORDER BY rowid")
      .map(m => `${m.subject}:${m.role}:${m.kind}:${m.basis ?? "-"}:${labelOf(w, String(m.fp))}:${m.session_id}`)
    expect(stored).toEqual([
      "ledger:author:direct:none:ses_x:ses_x", // the hook start
      "ledger:author:copied:none:ses_x:ses_x", // its finish copies, never recomputes
      "plan:author:direct:-:ses_x:ses_x",
      "focus:author:direct:-:ses_x:ses_x",
      "ledger:author:direct:explicit:ses_x:ses_x", // the call named action_id
      "ledger:author:direct:implicit:ses_x:ses_x", // the saved selection applied
      "ledger:selection:copied:-:ses_x:ses_x", // ... and the focus mark of that selection is copied onto it
    ])
  })

  test("a question and its answer by another Session: each author is the actor, and the answer copies the question's author as its origin", async () => {
    const w = await build()
    w.native()
    const asked = await w.f.invoke("record", { operation: "ask", question: "Which cache policy?", to_agent: "researcher", blocking: false }, "ses_x") as { result: { id: string } }
    await w.f.invoke("record", { operation: "answer", question_id: asked.result.id, answer: "LRU" }, "ses_o2")
    const stored = w.rows("SELECT m.role,m.kind,hex(m.fp) AS fp,m.session_id FROM session_lifetime_mark m JOIN ledger l ON m.subject='ledger' AND m.subject_id=l.seq ORDER BY m.rowid")
      .map(m => `${m.role}:${m.kind}:${labelOf(w, String(m.fp))}:${m.session_id}`)
    expect(stored).toEqual(["author:direct:ses_x:ses_x", "author:direct:ses_o2:ses_o2", "ref:question_id:copied:ses_x:ses_x"])
  })

  test("a Session-only record (no Action) keeps its author mark and takes no selection copy", async () => {
    const w = await build()
    w.native()
    await w.f.invoke("record", { operation: "add", kind: "result", statement: "no action", session_only: true }, "ses_x")
    expect(w.rows("SELECT role,kind,basis FROM session_lifetime_mark")).toEqual([{ role: "author", kind: "direct", basis: "none" }])
  })

  test("the hook start and its finish: the start has the actor's author mark, the finish a copy of it", async () => {
    const w = await build()
    w.native()
    await startFinish(w, call("ses_x", "c1"))
    const [start] = observations(w, "started"), [finish] = observations(w, "finished")
    expect(marksOf(w, String(start!.id))).toEqual(["author:direct:none:ses_x:ses_x"])
    expect(marksOf(w, String(finish!.id))).toEqual(["author:copied:none:ses_x:ses_x"])
  })

  test("an owner that is off, or an event whose Session the reader does not admit, writes the record without a mark", async () => {
    const w = await build()
    w.native(["ses_x"])
    w.f.sessions.set("ses_placed", nativeOf("ses_placed", w.directory, { location: { directory: w.directory, workspaceID: "wrk_1" } })) // not this instance's location: no ownership, no hook write
    const before = w.rows("SELECT count(*) AS n FROM session_lifetime_mark")[0]!.n as number
    await startFinish(w, call("ses_placed", "c9"))
    expect(w.rows("SELECT count(*) AS n FROM session_lifetime_mark")[0]!.n).toBe(before)
    expect(observations(w, "started")).toHaveLength(0)
  })

  test("the hook and the tool reuse the one native read of their event: the host is asked for the Session once per hook, and the gate changes no read", async () => {
    const run = async (gateOn: boolean) => {
      const w = await build({ gate: gateOn })
      w.native(["ses_x"])
      const reads = () => w.f.sessionReads.filter((id: string) => id === "ses_x").length
      const at = reads()
      await w.f.hooks.get("execute.before")(call("ses_x", "c1"))
      const afterBefore = reads()
      await w.f.hooks.get("execute.after")({ ...call("ses_x", "c1"), status: "completed", result: { content: "x" } })
      const afterAfter = reads()
      await w.f.invoke("action", { operation: "create", title: "A", goal: "G" }, "ses_x")
      return [afterBefore - at, afterAfter - afterBefore, reads() - afterAfter]
    }
    const off = await run(false), on = await run(true)
    expect(on).toEqual(off)
    expect(on.slice(0, 2)).toEqual([1, 1])
  })
})

suite(`the reported-child mark: completed subagent finishes only${TAG}`, () => {
  const subagent = (id: string) => call("ses_x", id, "subagent", { agent: "investigator", prompt: "p" })
  const completed = (sessionID: unknown, extra: Record<string, unknown> = {}) => ({ status: "completed", result: { content: "ok", metadata: { sessionID, status: "completed" }, ...extra } })
  const childMarks = (w: World) => w.rows("SELECT hex(m.fp) AS fp, m.subject_id, m.session_id, m.role, m.kind, m.basis, m.ledger_hw FROM session_lifetime_mark m WHERE m.role='reported-child'")

  test("W1: a completed finish whose metadata names X's admitted non-fork child gets exactly one reported-child row, the child's own fingerprint, on the finish row", async () => {
    const w = await build()
    w.native()
    await startFinish(w, subagent("k1"), completed("ses_c"))
    const [finish] = observations(w, "finished")
    const rows = childMarks(w)
    expect(rows).toHaveLength(1)
    expect(String(rows[0]!.fp)).toBe(expected(w.key()!, "ses_c"))
    expect(rows[0]).toMatchObject({ session_id: null, role: "reported-child", kind: "direct", basis: null, ledger_hw: null })
    expect(marksOf(w, String(finish!.id))).toEqual(["author:copied:none:ses_x:ses_x", "reported-child:direct:-:ses_c:-"]) // the parent's author copy, and the CHILD's own fingerprint
    expect(rows[0]!.subject_id).toBe(w.rows("SELECT seq FROM ledger WHERE id=?", String(finish!.id))[0]!.seq) // the mark's subject is the finish row itself
  })

  test("W2: an error finish gets no mark and is still written, whatever its metadata says, and the child is never read", async () => {
    const w = await build()
    w.native()
    const reads = () => w.f.sessionReads.filter((id: string) => id === "ses_c").length
    await startFinish(w, subagent("k2"), { status: "error", error: { message: "boom", metadata: { sessionID: "ses_c" } }, result: { metadata: { sessionID: "ses_c" } } })
    expect(observations(w, "finished").map((o: Record<string, unknown>) => o.status)).toEqual(["error"])
    expect(childMarks(w)).toEqual([])
    expect(reads()).toBe(0)
  })

  const cases: ReadonlyArray<readonly [string, unknown, (w: World) => void | Promise<void>]> = [
    ["a non-string value", 7, () => {}],
    ["an ID outside uid", "bad id!", () => {}],
    ["a Session that is not X's child", "ses_other", () => {}],
    ["a fork", "ses_f", () => {}],
    ["a child time mismatch (the host record says another creation time)", "ses_c", w => { w.f.sessions.set("ses_c", nativeOf("ses_c", w.directory, { parentID: "ses_x", time: { created: T(2) + 1, updated: 100 } })) }],
    ["a parent time mismatch", "ses_c", w => { w.f.sessions.set("ses_x", nativeOf("ses_x", w.directory, { time: { created: T(1) + 1, updated: 100 } })) }],
    ["a child that is not admitted (another workspace)", "ses_placed", w => { w.f.sessions.set("ses_placed", nativeOf("ses_placed", w.directory, { parentID: "ses_x", workspaceID: "wrk_1" })) }],
    ["a child the host does not know as X's child", "ses_c", w => { w.f.sessions.set("ses_c", nativeOf("ses_c", w.directory, { parentID: "ses_o2" })) }],
  ]
  for (const [name, value, arrange] of cases) {
    test(`W3: ${name} gives no mark, and the finish is still written`, async () => {
      const w = await build()
      w.native()
      await arrange(w)
      await startFinish(w, subagent("k3"), completed(value))
      expect(observations(w, "finished")).toHaveLength(1)
      expect(childMarks(w)).toEqual([])
    })
  }

  test("W3: a lookup exception, a parity disagreement and an unavailable lookup give no mark and keep the finish", async () => {
    for (const break_ of ["throws", "unavailable", "wrong-slug"] as const) {
      const w = await build({ wrap: reader => ({ ...reader, readLookup: (request, project) => {
        if (request.kind !== "reported-child") return reader.readLookup(request, project)
        if (break_ === "throws") throw new Error("lookup exploded")
        const read = reader.readLookup(request, project)
        if (break_ === "unavailable") return { ...read, lookup: { available: false, reason: "placement-unavailable" } }
        return { ...read, lookup: { available: true, results: new Map([["ses_c", { state: "mismatch" as const }]]) } }
      } }) })
      w.native()
      await startFinish(w, subagent("k4"), completed("ses_c"))
      expect(observations(w, "finished"), break_).toHaveLength(1)
      expect(childMarks(w), break_).toEqual([])
    }
  })

  test("W3: a latched or disposed reader, an unpaired finish and a capture-off gate give no mark and keep the finish where there is one", async () => {
    const latched = await build()
    latched.native()
    latched.real.reader!.dispose() // ADR-011 stop gate: the shared reader is latched for good
    await startFinish(latched, subagent("k5"), completed("ses_c"))
    expect(childMarks(latched)).toEqual([])
    expect(observations(latched, "finished")).toHaveLength(1)

    const unpaired = await build()
    unpaired.native()
    await unpaired.f.hooks.get("execute.after")({ ...subagent("k6"), ...completed("ses_c") }) // no start: an unpaired finish has no author mark and so no child mark
    expect(childMarks(unpaired)).toEqual([])
    expect(unpaired.f.sessionReads.filter(id => id === "ses_c")).toEqual([]) // and it never reads the child: no lookup for an unpaired call

    const off = await build({ gate: false })
    off.native()
    await startFinish(off, subagent("k7"), completed("ses_c"))
    expect(off.rows("SELECT name FROM sqlite_schema WHERE name GLOB 'session_lifetime_mark*'")).toEqual([])
    expect(observations(off, "finished")).toHaveLength(1)
  })

  test("W6: the child's ID, slug and creation time appear in no mark row and no column of the private tables", async () => {
    const w = await build()
    w.native()
    await startFinish(w, subagent("k8"), completed("ses_c"))
    for (const table of ["session_lifetime_mark", "session_fingerprint_key"]) {
      const text = JSON.stringify(w.rows(`SELECT * FROM ${table}`).map((row: Record<string, unknown>) => Object.values(row).map((value: unknown) => (value instanceof Uint8Array ? Buffer.from(value).toString("latin1") + Buffer.from(value).toString("hex") : String(value)))))
      expect(text, table).not.toContain("ses_c")
      expect(text, table).not.toContain("calm-heron")
      expect(text, table).not.toContain(String(T(2)))
    }
  })
})

suite(`startup failures and lifecycle${TAG}`, () => {
  test("a reader the binder reports as unbound leaves the owner absent and records as before", async () => {
    const w = await build({ bind: async () => ({ bound: false, reason: "unsupported-launch" }) as PlacementBinding })
    w.native()
    await startFinish(w, call("ses_x", "c1"))
    expect(w.offered).toEqual([])
    expect(w.rows("SELECT 1 FROM session_lifetime_mark")).toEqual([])
    // ARS-026 section 4.2 (deliberate update): the one warning line of the change into `unsupported`.
    expect(w.reports.some((message: string) => /^dashboard unsupported: unsupported-launch \(launch\); OpenCode \S+ channel \S+$/.test(message))).toBe(true)
  })

  test("a host version with no reviewed engine for its channel is unqualified: the owner is off and creates no key", async () => {
    const w = await build({ hostVersion: "2.6.0" })
    w.native()
    expect(w.rows("SELECT 1 FROM session_fingerprint_key")).toEqual([])
    await startFinish(w, call("ses_x", "c1"))
    expect(w.rows("SELECT 1 FROM session_lifetime_mark")).toEqual([])
  })

  test("dispose latches the placement source first and the owner closes before the databases do; a second close is harmless", async () => {
    const w = await build()
    const reader = w.offered[0]!
    expect(reader.state()).toBe("ready")
    await w.f.close()
    expect(reader.state()).toBe("disposed")
    await w.f.close() // idempotent in the harness; the plugin's own dispose ran once
  })
})

suite(`F5 capture wiring through the real core: one shared registry and bridge, binding by hook and tool, tracking off${TAG}`, () => {
  type Seam = { sessionWitness: SessionWitness; sessionRegistry: SessionRegistry; rootsSourceBridge: RootsSourceBridge }
  const seam = (w: World) => w.f.cleanup as unknown as Seam
  const reads = (w: World, id: string) => w.f.sessionReads.filter((read: string) => read === id).length
  const bindings = (w: World, id = "ses_x") => seam(w).sessionWitness.admittedRows(id).map(row => (row.binding ? row.binding.g : null))
  /** Counts every `registry.observe()` the composition's capture makes, through the same object the seam exposes. */
  const countObserve = (w: World) => { const registry = seam(w).sessionRegistry, original = registry.observe; const count = { n: 0 }; registry.observe = () => { count.n++; return original() }; return count }

  test("C1: the registry capture issued into is the one the seam exposes: a handle issued by a later answer on the exposed pair is the SAME generation, resolves, and is current", async () => {
    const w = await build()
    w.native()
    await startFinish(w, call("ses_x", "c1"))
    const { sessionRegistry, rootsSourceBridge } = seam(w)
    expect(sessionRegistry.size()).toEqual({ ids: 1, generations: 1 }) // issued by the hook's capture
    const observation = sessionRegistry.observe()
    const lookup = rootsSourceBridge.source.snapshot([nativeOf("ses_x", w.directory)]).lookups.get("ses_x")!
    const answer = rootsSourceBridge.source.decide(({ hPost, marksSince }) => sessionRegistry.issueAnswer({ reads: [{ id: "ses_x", created: T(1), cur: lookup.cur, lookup: lookup.lookup, observation }], hPost, marksSince }))
    const outcome = answer.kind === "issued" ? answer.byId.get("ses_x") : undefined
    expect(outcome).toMatchObject({ kind: "issued", transition: "T2", g: 0 }) // the capture's own generation was found, not a second registry's empty table
    const handle = (outcome as { handle: string }).handle
    expect(sessionRegistry.resolve(handle)).toMatchObject({ id: "ses_x", g: 0, state: "current" })
    expect(sessionRegistry.current(handle)).toBe(true)
    expect(sessionRegistry.size()).toEqual({ ids: 1, generations: 1 })
  })

  test("C2 and C5 through the hooks and the tools: the start and a Loom record bind g 0 (T1, then T2), the finish takes its start's g, and a read, a Plan save and a create bind and issue nothing", async () => {
    const w = await build()
    w.native()
    await startFinish(w, call("ses_x", "c1"))
    expect(bindings(w)).toEqual([0, 0]) // the start (T1) and its finish, which made no observation of its own
    const action = await w.f.invoke("action", { operation: "create", title: "A", goal: "G" }, "ses_x") as { result: { id: string } }
    await w.f.invoke("record", { operation: "add", kind: "result", statement: "r1" }, "ses_x")
    await w.f.invoke("record", { operation: "query", session_only: true }, "ses_x") // writes nothing: no snapshot, no issuance
    await w.f.invoke("plan", { operation: "save", action_id: action.result.id, expected_revision: 0, nodes: [{ id: "n1", kind: "task", title: "T" }] }, "ses_x")
    expect(bindings(w)).toEqual([0, 0, 0]) // the record is a third witnessed row (T2); create, the query and the Plan save have no ledger row to bind
    expect(seam(w).sessionRegistry.size()).toEqual({ ids: 1, generations: 1 })
    const stored = w.rows("SELECT role,kind,basis,hex(fp) AS fp FROM session_lifetime_mark WHERE subject='ledger' AND role='author' AND kind='direct'")
    for (const mark of stored) expect(String(mark.fp)).toBe(expected(w.key()!, "ses_x")) // C3 through the composition: every direct mark is the oracle's
  })

  test("a changed creation time binds g 1 at the next capture and the earlier rows keep g 0", async () => {
    const w = await build()
    w.native()
    await w.f.hooks.get("execute.before")(call("ses_x", "c1"))
    expect(bindings(w)).toEqual([0])
    // The host now reports another creation time for the same ID, and the placement snapshot of its slug row agrees: a new lifetime of the ID.
    w.f.sessions.set("ses_x", nativeOf("ses_x", w.directory, { time: { created: T(1) + 7, updated: 100 } }))
    rebuildSessions(w.fixture, rowsFor(w.directory).map(row => (row.id === "ses_x" ? { ...row, time: T(1) + 7 } : row)))
    await w.f.hooks.get("execute.before")(call("ses_x", "c2"))
    expect(bindings(w)).toEqual([0, 1])
    expect(seam(w).sessionRegistry.size()).toEqual({ ids: 1, generations: 2 })
  })

  const subagent = (id: string, prompt = "p") => call("ses_x", id, "subagent", { agent: "investigator", prompt })
  const completed = { status: "completed", result: { content: "ok", metadata: { sessionID: "ses_c", status: "completed" } } }
  const captureOff = (w: World) => writeFile(join(w.directory, ".loom.yaml"), config.replace("capture: automatic", "capture: off"))

  test("C5/C7 eligible and paired: one author get, one child get, one lookup; the finish has the reported-child mark AND its start's binding", async () => {
    const w = await build()
    w.native()
    const observed = countObserve(w)
    await w.f.hooks.get("execute.before")(subagent("k1"))
    const [x0, c0, n0] = [reads(w, "ses_x"), reads(w, "ses_c"), observed.n]
    await w.f.hooks.get("execute.after")({ ...subagent("k1"), ...completed })
    expect([reads(w, "ses_x") - x0, reads(w, "ses_c") - c0, observed.n - n0]).toEqual([1, 1, 0]) // the finish: its one author read, the one child read, and no observation
    expect(bindings(w)).toEqual([0, 0])
    expect(w.rows("SELECT count(*) AS n FROM session_lifetime_mark WHERE role='reported-child'")[0]!.n).toBe(1)
  })

  test("C5/C7 eligible but not paired, capture automatic: the same one child get and one lookup, then an unmatched, unbound finish with no copied or reported-child mark", async () => {
    const w = await build()
    w.native()
    await w.f.hooks.get("execute.before")(subagent("k2"))
    const c0 = reads(w, "ses_c")
    await w.f.hooks.get("execute.after")({ ...subagent("k2", "CHANGED"), ...completed }) // the input digest changed after the start
    expect(reads(w, "ses_c") - c0).toBe(1)
    expect(bindings(w)).toEqual([0, null])
    const [finish] = observations(w, "finished")
    expect(marksOf(w, String(finish!.id))).toEqual([])
    expect(w.rows("SELECT count(*) AS n FROM session_lifetime_mark WHERE role='reported-child'")[0]!.n).toBe(0)
  })

  test("C5/C7 eligible but not paired, capture disabled after the start: the same one child get, then NO row and no witness row", async () => {
    const w = await build()
    w.native()
    await w.f.hooks.get("execute.before")(subagent("k3"))
    await captureOff(w)
    const c0 = reads(w, "ses_c"), rows0 = w.rows("SELECT count(*) AS n FROM ledger")[0]!.n
    await w.f.hooks.get("execute.after")({ ...subagent("k3", "CHANGED"), ...completed })
    expect(reads(w, "ses_c") - c0).toBe(1)
    expect(w.rows("SELECT count(*) AS n FROM ledger")[0]!.n).toBe(rows0)
    expect(bindings(w)).toEqual([0])
  })

  test("C5 paired, capture disabled after the start: the finish is still written with its start's binding", async () => {
    const w = await build()
    w.native()
    await w.f.hooks.get("execute.before")(subagent("k4"))
    await captureOff(w)
    await w.f.hooks.get("execute.after")({ ...subagent("k4"), ...completed })
    expect(observations(w, "finished")).toHaveLength(1)
    expect(bindings(w)).toEqual([0, 0])
  })

  test("C5/C7 not eligible: an error finish and a finish with missing metadata make no child read and no lookup, and are written with their start's binding", async () => {
    const w = await build()
    w.native()
    await startFinish(w, subagent("k5"), { status: "error", error: { message: "boom", metadata: { sessionID: "ses_c" } }, result: { metadata: { sessionID: "ses_c" } } })
    await startFinish(w, subagent("k6"), { status: "completed", result: { content: "ok" } })
    expect(reads(w, "ses_c")).toBe(0)
    expect(bindings(w)).toEqual([0, 0, 0, 0])
  })

  // The one flow every C6 and control case runs: a hook start and finish, a Loom record write, and a completed subagent start and finish naming X's child.
  const flow = async (w: World) => {
    await startFinish(w, call("ses_x", "c1"))
    await w.f.invoke("record", { operation: "add", kind: "result", statement: "r1" }, "ses_x")
    await startFinish(w, subagent("k7"), completed)
  }
  /** `inner` changes the reader the placement source binds, before the counting wrapper goes around it. */
  type OffCase = readonly [name: string, options: Options, inner?: (reader: SharedReader) => SharedReader]
  const OFF: ReadonlyArray<OffCase> = [
    ["the composition's gate is off", { gate: false, neverBind: true }],
    ["the placement source never binds a reader", { neverBind: true }],
    ["the host version is unqualified", { hostVersion: "2.6.0" }],
    ["the shared reader is not ready when the owner binds (reader-unavailable)", {}, reader => ({ ...reader, state: () => "latched" as never })],
  ]
  for (const [name, options, inner] of OFF) {
    test(`C6 tracking off (${name}): zero observe, snapshot, decide, issuance, reader lookups and capture statements, no binding on any row, the registry empty, and the host-read count unchanged`, async () => {
      const counts = lookupCounter()
      const w = await build({ ...options, wrap: reader => counts.wrap(inner ? inner(reader) : reader) })
      w.native()
      const observed = countObserve(w)
      const { trace } = await traced(() => flow(w))
      expect(observed.n).toBe(0) // no registry.observe()
      expect(counts.n).toEqual({ ordinary: 0, "reported-child": 0 }) // no snapshot (one ordinary lookup each), and not even a reported-child lookup
      expect(trace.filter(sql => CAPTURE_SQL.test(sql))).toEqual([]) // no ledger-boundary read, no decide savepoint or release, no marks probe: no decide
      expect(bindings(w)).toEqual([null, null, null, null, null])
      expect(seam(w).sessionRegistry.size()).toEqual({ ids: 0, generations: 0 })
      expect(seam(w).rootsSourceBridge.retired()).toBe(false)
      if (w.rows("SELECT name FROM sqlite_schema WHERE name = 'session_lifetime_mark'").length > 0) expect(w.rows("SELECT 1 FROM session_lifetime_mark")).toEqual([]) // the tables exist only when the gate installed them
      expect(reads(w, "ses_c")).toBe(0) // off: not even the child is read
      expect(observations(w, "finished")).toHaveLength(2)
    })
  }

  test("C6 control: the same flow with tracking ON runs the instruments the off cases report as zero, once per witness-bound event, and none at a finish", async () => {
    const counts = lookupCounter()
    const w = await build({ wrap: counts.wrap })
    w.native()
    const observed = countObserve(w)
    const { trace } = await traced(() => flow(w))
    expect(observed.n).toBe(3) // the hook start, the Loom record write and the subagent start; the two finishes observe nothing
    expect(counts.n).toEqual({ ordinary: 3, "reported-child": 1 }) // one snapshot per witness-bound write, and the finish's one reported-child lookup
    expect(trace.filter(sql => sql.startsWith("SAVEPOINT loom_owner_txn_"))).toHaveLength(3) // one decide per issued observation
    expect(trace.filter(sql => /FROM sqlite_sequence WHERE name = 'ledger'/.test(sql)).length).toBe(6) // hPre and hPost of each of the three
    expect(bindings(w)).toEqual([0, 0, 0, 0, 0])
  })

  test("C6 the lifetime's abort ends tracking: an attempted hook or tool write afterwards observes nothing, takes no snapshot, runs no capture statement and writes no row", async () => {
    const counts = lookupCounter()
    const w = await build({ wrap: counts.wrap })
    w.native()
    await startFinish(w, call("ses_x", "c1"))
    const observed = countObserve(w)
    await w.f.invoke("record", { operation: "add", kind: "result", statement: "before" }, "ses_x")
    expect(observed.n).toBe(1)
    const rowsBefore = w.rows("SELECT count(*) AS n FROM ledger")[0]!.n
    const lookupsBefore = { ...counts.n }
    await w.f.close()
    expect(seam(w).sessionRegistry.live()).toBe(false)
    expect(seam(w).sessionRegistry.size()).toEqual({ ids: 0, generations: 0 }) // the registry dropped its tables with the lifetime
    const attempts: Array<() => Promise<unknown>> = [
      () => w.f.hooks.get("execute.before")(call("ses_x", "c2")), // the hooks' own guards return before the write
      () => w.f.hooks.get("execute.after")({ ...call("ses_x", "c2"), status: "completed", result: { content: "done" } }),
      () => w.f.hooks.get("execute.before")(subagent("k8")),
      () => w.f.hooks.get("execute.after")({ ...subagent("k8"), ...completed }),
      () => w.f.invoke("record", { operation: "add", kind: "result", statement: "after" }, "ses_x"), // a Loom tool write: whatever the Store does with it, F5 adds nothing
    ]
    const { trace } = await traced(async () => { for (const attempt of attempts) await attempt().catch(() => undefined) })
    expect(observed.n).toBe(1) // not observed again
    expect(counts.n).toEqual(lookupsBefore) // no snapshot and no reported-child lookup
    expect(trace.filter(sql => CAPTURE_SQL.test(sql))).toEqual([]) // no boundary read, no decide, no marks probe
    expect(w.rows("SELECT count(*) AS n FROM ledger")[0]!.n).toBe(rowsBefore) // and no row was written by any attempt
  })

  // ---- C5 and C7: the host reads and the SHARED READER's reported-child lookups of one finish, counted separately, including every failed pairing ----
  type Count = { child: number; lookups: number; ordinary: number; rows: number; bindings: Array<number | null> }
  type Case = { name: string; options?: Options; start?: false; childID?: string; finish?: Record<string, unknown>; changed?: true; arrange?: (w: World) => void | Promise<void>; afterStart?: (w: World) => Promise<void>; want: Count }
  const eligible = (id = "ses_c") => ({ status: "completed", result: { content: "ok", metadata: { sessionID: id, status: "completed" } } })
  const COUNTS: ReadonlyArray<Case> = [
    { name: "eligible and paired", want: { child: 1, lookups: 1, ordinary: 0, rows: 1, bindings: [0, 0] } },
    { name: "eligible, the final pairing fails (input digest changed), capture automatic", changed: true, want: { child: 1, lookups: 1, ordinary: 0, rows: 1, bindings: [0, null] } },
    { name: "eligible, the final pairing fails, capture disabled after the start (no row)", changed: true, afterStart: captureOff, want: { child: 1, lookups: 1, ordinary: 0, rows: 0, bindings: [0] } },
    { name: "eligible and paired, capture disabled after the start", afterStart: captureOff, want: { child: 1, lookups: 1, ordinary: 0, rows: 1, bindings: [0, 0] } },
    { name: "not eligible: an error finish", finish: { status: "error", error: { message: "boom", metadata: { sessionID: "ses_c" } }, result: { metadata: { sessionID: "ses_c" } } }, want: { child: 0, lookups: 0, ordinary: 0, rows: 1, bindings: [0, 0] } },
    { name: "not eligible: completed with no metadata", finish: { status: "completed", result: { content: "ok" } }, want: { child: 0, lookups: 0, ordinary: 0, rows: 1, bindings: [0, 0] } },
    { name: "not eligible: completed with an unusable metadata session ID", finish: eligible("bad id!"), want: { child: 0, lookups: 0, ordinary: 0, rows: 1, bindings: [0, 0] } },
    { name: "not eligible: no unfinished start", start: false, want: { child: 0, lookups: 0, ordinary: 0, rows: 1, bindings: [null] } },
    { name: "not eligible: the owner is off (the composition's gate)", options: { gate: false, neverBind: true }, want: { child: 0, lookups: 0, ordinary: 0, rows: 1, bindings: [null, null] } },
    { name: "eligible, the child get fails", arrange: w => { w.f.sessions.set("ses_c", new Error("host refused")) }, want: { child: 1, lookups: 0, ordinary: 0, rows: 1, bindings: [0, 0] } },
    { name: "eligible, the child is not X's child", childID: "ses_other", finish: eligible("ses_other"), want: { child: 1, lookups: 0, ordinary: 0, rows: 1, bindings: [0, 0] } },
    { name: "eligible, the record returned is not the one named", arrange: w => { w.f.sessions.set("ses_c", nativeOf("ses_o2", w.directory)) }, want: { child: 1, lookups: 0, ordinary: 0, rows: 1, bindings: [0, 0] } },
    { name: "eligible, the child is not local to this project", arrange: w => { w.f.sessions.set("ses_c", nativeOf("ses_c", w.directory, { parentID: "ses_x", projectID: "another-project" })) }, want: { child: 1, lookups: 0, ordinary: 0, rows: 1, bindings: [0, 0] } },
  ]
  for (const c of COUNTS) {
    test(`C5/C7 counts, ${c.name}: ${c.want.child} child get, ${c.want.lookups} reported-child lookup, no ordinary lookup or observation at the finish, one author get`, async () => {
      const counts = lookupCounter()
      const w = await build({ ...(c.options ?? {}), wrap: counts.wrap })
      w.native()
      await c.arrange?.(w)
      if (c.start !== false) await w.f.hooks.get("execute.before")(subagent("k9"))
      await c.afterStart?.(w)
      const observed = countObserve(w)
      const child = c.childID ?? "ses_c"
      const before = { author: reads(w, "ses_x"), child: reads(w, child), ordinary: counts.n.ordinary!, lookups: counts.n["reported-child"]!, rows: observations(w, "finished").length }
      await w.f.hooks.get("execute.after")({ ...subagent("k9", c.changed ? "CHANGED" : "p"), ...(c.finish ?? eligible()) })
      expect({ author: reads(w, "ses_x") - before.author, child: reads(w, child) - before.child, ordinary: counts.n.ordinary! - before.ordinary,
        lookups: counts.n["reported-child"]! - before.lookups, rows: observations(w, "finished").length - before.rows })
        .toEqual({ author: 1, child: c.want.child, ordinary: c.want.ordinary, lookups: c.want.lookups, rows: c.want.rows })
      expect(observed.n).toBe(0) // a finish takes no observation
      expect(bindings(w)).toEqual(c.want.bindings)
    })
  }

  // ---- C9: what a caller can actually see ----
  test("C9 the product's returns: the envelope, the DECODED content and the serialized form of every Loom tool call, error and hook result, and the ledger rows decoded, carry no key, fingerprint, key ID, handle, observation number, generation or binding", async () => {
    const warnings: string[] = []
    const spies = (["log", "warn", "error", "info", "debug"] as const).map(name => { const original = console[name]; console[name] = (...args: unknown[]) => { warnings.push(args.map(String).join(" ")) }; return () => { console[name] = original } })
    const handles: string[] = []
    const returned: Array<{ call: string; envelope: unknown }> = []
    const failures: string[] = []
    try {
      const w = await build()
      w.native()
      const registry = seam(w).sessionRegistry, issue = registry.issueAnswer
      registry.issueAnswer = input => { const out = issue(input); if (out.kind === "issued") for (const o of out.byId.values()) if (o.kind === "issued") handles.push(o.handle); return out }
      const tool = async (name: string, input: unknown, session = "ses_x") => {
        const label = `${name}:${(input as { operation?: string }).operation ?? "-"}#${returned.length + failures.length}`
        try {
          const envelope = await w.f.tools.get(name).execute(input, { sessionID: session, agent: "author", messageID: "message", id: "tool-call", signal: new AbortController().signal })
          returned.push({ call: label, envelope }) // exactly what the host receives, not re-serialized first
          return decodedContent(envelope) as { result: { id: string } } | undefined
        } catch (error) { failures.push(`${label} THROWN ${String((error as Error)?.message)}`); return undefined }
      }
      const action = await tool("action", { operation: "create", title: "A", goal: "G" })
      const actionID = action!.result.id
      await tool("plan", { operation: "save", action_id: actionID, expected_revision: 0, nodes: [{ id: "n1", kind: "task", title: "T" }] })
      await tool("context", { action_id: actionID, node_id: "n1" })
      await tool("record", { operation: "add", kind: "result", statement: "explicit", action_id: actionID })
      await tool("record", { operation: "add", kind: "result", statement: "implicit" })
      const asked = await tool("record", { operation: "ask", question: "Which policy?", to_agent: "researcher", blocking: false })
      await tool("record", { operation: "answer", question_id: asked!.result.id, answer: "LRU" }, "ses_o2")
      await tool("record", { operation: "query", session_only: true })
      await tool("record", { operation: "query", view: "full_thread", action_id: actionID })
      // The failing paths a caller can reach: invalid input, a stale Plan revision, an unknown question.
      await tool("record", { operation: "add", kind: "result" })
      await tool("plan", { operation: "save", action_id: actionID, expected_revision: 0, nodes: [{ id: "n1", kind: "task", title: "T" }] })
      await tool("record", { operation: "answer", question_id: "00000000-0000-4000-8000-000000000000", answer: "x" }, "ses_o2")
      for (const [phase, event] of [["execute.before", call("ses_x", "c1")], ["execute.after", { ...call("ses_x", "c1"), status: "completed", result: { content: "done" } }],
        ["execute.before", subagent("k1")], ["execute.after", { ...subagent("k1"), ...completed }], ["execute.after", { ...call("ses_x", "orphan"), status: "completed", result: { content: "done" } }]] as const)
        returned.push({ call: `hook ${phase}`, envelope: (await w.f.hooks.get(phase)(event)) ?? null })
      const key = w.key()!
      const keyIDs = w.rows("SELECT DISTINCT hex(key_id) AS id FROM session_lifetime_mark WHERE key_id IS NOT NULL").map(row => String(row.id))
      const ledger = w.rows("SELECT seq, data FROM ledger ORDER BY seq").map(row => ({ call: `ledger row ${row.seq}`, envelope: JSON.parse(String(row.data)) as unknown }))
      const secrets = [key.toString("hex"), key.toString("hex").toUpperCase(), key.toString("base64"), expected(key, "ses_x"), expected(key, "ses_x").toLowerCase(), expected(key, "ses_c"), expected(key, "ses_c").toLowerCase(),
        ...keyIDs, ...keyIDs.map(id => id.toLowerCase()), ...handles]
      // Non-vacuity: the flow stored marks, issued handles, and returned JSON that really decodes, so each of the three forms had something to be checked on.
      expect(handles.length).toBeGreaterThan(3)
      expect(keyIDs.length).toBeGreaterThan(0)
      expect(w.rows("SELECT count(*) AS n FROM session_lifetime_mark")[0]!.n).toBeGreaterThan(5)
      expect(returned.filter(entry => decodedContent(entry.envelope) !== undefined).length).toBeGreaterThanOrEqual(8)
      expect(returned.filter(entry => entry.call.startsWith("hook")).length).toBe(5)
      expect(failures.length).toBeGreaterThan(1)
      const problems = [
        ...returned.flatMap(entry => scanProduct(entry.envelope, secrets, entry.call)),
        ...ledger.flatMap(entry => leaksIn(entry.envelope, secrets, entry.call)),
        ...failures.flatMap((text, index) => leaksIn(text, secrets, `failure ${index}`)),
        ...warnings.flatMap((text, index) => leaksIn(text, secrets, `console ${index}`)),
        ...w.reports.flatMap((text, index) => leaksIn(text, secrets, `report ${index}`)),
      ]
      expect(problems).toEqual([])
      expect(/startObs|hPre\b|hPost\b/.test([...failures, ...warnings, ...w.reports, JSON.stringify(returned)].join("\n"))).toBe(false)
    } finally { for (const restore of spies) restore() }
  })
})

// ---- always runs: the C9 scanner can fail, on each private field alone and in each of its three forms ------------------------------------------

describe("C9 the leak scanner fails on a generation alone and on a binding alone, in the envelope, in the decoded content and in the serialized form", () => {
  const secrets = ["feedbeef".repeat(8)]
  const clean = { content: JSON.stringify({ result: { id: "a", title: "T" }, warnings: [] }) }
  const generationOnly = { content: JSON.stringify({ result: { id: "a" }, g: 0 }) }
  const bindingOnly = { content: JSON.stringify({ result: { id: "a" }, binding: { id: "ses_x" } }) }
  const nestedGeneration = { content: JSON.stringify({ result: { items: [{ id: "a", meta: { g: 3 } }] } }) }

  test("a clean return gives no finding", () => { expect(scanProduct(clean, secrets, "clean")).toEqual([]) })

  test("a generation alone in the DECODED content is found by key, and so is a binding alone, at any depth", () => {
    expect(leaksIn(decodedContent(generationOnly), secrets, "d")).toEqual(["d.g: a private key"])
    expect(leaksIn(decodedContent(bindingOnly), secrets, "d")).toEqual(["d.binding: a private key"])
    expect(leaksIn(decodedContent(nestedGeneration), secrets, "d")).toEqual(["d.result.items[0].meta.g: a private key"])
  })

  test("a generation alone or a binding alone in the ENVELOPE (beside the content, not inside it) is found", () => {
    expect(leaksIn({ ...clean, metadata: { g: 2 } }, secrets, "e")).toEqual(["e.metadata.g: a private key"])
    expect(leaksIn({ ...clean, binding: { id: "ses_x" } }, secrets, "e")).toEqual(["e.binding: a private key"])
  })

  test("the SERIALIZED envelope shows the escaped form, which the review's pattern could not see: the scanner finds it, the old pattern does not", () => {
    const serialized = JSON.stringify(generationOnly)
    expect(/"g":\s*\d/.test(serialized)).toBe(false) // the pattern the first C9 test used: blind, because the content's quotes are escaped here
    expect(leaksIn(serialized, secrets, "s")).toEqual(["s: a quoted private key in text"])
    expect(leaksIn(JSON.stringify(bindingOnly), secrets, "s")).toEqual(["s: a quoted private key in text"])
  })

  test("scanProduct reports a generation alone and a binding alone from all three forms of one return, and a secret value in any string", () => {
    expect(scanProduct(generationOnly, secrets, "p").length).toBe(3) // content text, decoded key, serialized text
    expect(scanProduct(bindingOnly, secrets, "p").length).toBe(3)
    expect(scanProduct({ content: JSON.stringify({ result: { note: `x ${secrets[0]} y` } }) }, secrets, "p").length).toBe(3)
  })
})

suite(`F4 seam through the real core: ONE reader slot filled whatever the gate says, one lend, and the bridge's placement-only path (ARS-025 12.1 to 12.3)${TAG}`, () => {
  type Seam = { sessionRegistry: SessionRegistry; rootsSourceBridge: RootsSourceBridge }
  const bridgeOf = (w: World) => (w.f.cleanup as unknown as Seam).rootsSourceBridge
  const asked = (w: World) => [nativeOf("ses_x", w.directory)]
  /** Every operation of the shared reader the composition's bridge or capture takes, counted at the reader, and every placement statement at SQLite (the recorder). */
  const instrument = () => {
    const n = { read: 0, readLookup: 0 }
    const rec = recorder(gate)
    const wrap = (reader: SharedReader, engine?: SharedReader["engine"]): SharedReader => ({ ...reader, ...(engine ? { engine } : {}),
      read: ids => { n.read++; return reader.read(ids) }, readLookup: (request, project) => { n.readLookup++; return reader.readLookup(request, project) } })
    const bound = (engine?: SharedReader["engine"]) => async (fixture: Fixture) => ({ bound: true, reader: wrap(await fixture.bind({ sqlite: rec.sqlite }), engine) }) as PlacementBinding
    return { n, rec, bound }
  }
  const slugStatements = (rec: ReturnType<typeof recorder>) => rec.statements.filter(sql => sql === LOOKUP_SQL).length
  const unavailable = { placement: { available: false as const }, lookups: new Map() }
  const absent = { lookup: "absent" as const, cur: null }

  test("the gate off (the release shape): the callback fills the slot and runs nothing; the bridge then answers the placement-only read with no lookup statement, and no key, object or mark exists", async () => {
    const o = instrument()
    const w = await build({ gate: false, bind: o.bound() })
    expect(w.offered).toHaveLength(1) // the callback of ARS-025 12.1 ran, with the ONE reader the source bound
    expect(o.n).toEqual({ read: 0, readLookup: 0 }) // offering the reader ran no reader operation
    const before = o.rec.statements.length
    const snapshot = bridgeOf(w).source.snapshot(asked(w))
    expect(snapshot.placement).toEqual({ available: true, admitted: new Set(["ses_x"]) })
    expect(snapshot.lookups.get("ses_x")).toEqual(absent)
    expect(o.n).toEqual({ read: 1, readLookup: 0 })
    expect(slugStatements(o.rec)).toBe(0) // zero fingerprint SQL
    expect(o.rec.statements.slice(before).filter(sql => sql === placementRowsSql(1))).toHaveLength(1) // exactly one placement snapshot of the one record
    // The start, finish and report each check their own cross-project
    // origin. None may invoke the lifetime lookup or acquire a mark.
    w.native()
    await startFinish(w, call("ses_x", "c1"))
    await w.f.invoke("record", { operation: "add", kind: "result", statement: "r" }, "ses_x")
    expect(o.n).toEqual({ read: 4, readLookup: 0 })
    expect(slugStatements(o.rec)).toBe(0)
    expect(w.rows("SELECT 1 FROM ledger_origin")).toHaveLength(3)
    expect(w.rows("SELECT name FROM sqlite_schema WHERE name GLOB 'session_*'")).toEqual([])
    expect(observations(w, "finished")).toHaveLength(1)
  })

  test("ENABLED CONTROL, the gate on and the owner on: the same bridge lends the key to the lookup, whose evidence is the oracle's, and takes the placement-only read never", async () => {
    const o = instrument()
    const w = await build({ bind: o.bound() })
    const snapshot = bridgeOf(w).source.snapshot(asked(w))
    expect(snapshot.placement).toEqual({ available: true, admitted: new Set(["ses_x"]) })
    expect(snapshot.lookups.get("ses_x")?.lookup).toBe("slug")
    expect(o.n).toEqual({ read: 0, readLookup: 1 })
    expect(slugStatements(o.rec)).toBe(1)
    const key = w.key()!
    const cur = snapshot.lookups.get("ses_x")!.cur!
    expect(Buffer.from(cur.fp).toString("hex").toUpperCase()).toBe(expected(key, "ses_x"))
    expect(Buffer.from(cur.keyId).toString("hex")).toBe(createHmac("sha256", key).update("loom.key-id.v1", "utf8").digest().subarray(0, 8).toString("hex"))
  })

  test("the gate on but the owner's binding failed (an engine the qualification does not name): the slot is still filled, no key row exists, and the bridge is placement-only with no lookup statement", async () => {
    const o = instrument()
    const w = await build({ bind: o.bound({ sqliteVersion: "0.0.0" }) })
    expect(w.offered).toHaveLength(1)
    expect(w.rows("SELECT count(*) AS n FROM session_fingerprint_key")[0]!.n).toBe(0) // the refused binding created no key
    const snapshot = bridgeOf(w).source.snapshot(asked(w))
    expect(snapshot.placement).toEqual({ available: true, admitted: new Set(["ses_x"]) })
    expect(snapshot.lookups.get("ses_x")).toEqual(absent)
    expect(o.n).toEqual({ read: 1, readLookup: 0 })
    expect(slugStatements(o.rec)).toBe(0)
    w.native()
    await startFinish(w, call("ses_x", "c1")) // both writes check only placement for cross-project history
    expect(o.n).toEqual({ read: 3, readLookup: 0 })
    expect(slugStatements(o.rec)).toBe(0)
    expect(w.rows("SELECT 1 FROM ledger_origin")).toHaveLength(2)
    expect(w.rows("SELECT 1 FROM session_lifetime_mark")).toEqual([])
  })

  for (const gateOn of [false, true]) {
    test(`pending, then bound (gate ${gateOn ? "on" : "off"}): until the binding settles the slot is empty and every F4 read is unavailable with no reader statement; once bound it is served`, async () => {
      const o = instrument()
      let release!: () => void
      const settled = new Promise<void>(resolve => { release = resolve })
      const bind = o.bound()
      const w = await build({ gate: gateOn, pending: true, bind: async fixture => { await settled; return bind(fixture) } })
      expect(w.offered).toHaveLength(0)
      expect(bridgeOf(w).source.snapshot(asked(w))).toEqual(unavailable)
      expect(bridgeOf(w).source.snapshot([])).toEqual(unavailable) // not even "nothing to place" is answered by a source that has not bound
      expect([o.n, o.rec.statements]).toEqual([{ read: 0, readLookup: 0 }, []])
      release()
      await w.binding
      expect(w.offered).toHaveLength(1)
      const snapshot = bridgeOf(w).source.snapshot(asked(w))
      expect(snapshot.placement).toEqual({ available: true, admitted: new Set(["ses_x"]) })
      expect(snapshot.lookups.get("ses_x")?.lookup).toBe(gateOn ? "slug" : "absent")
      expect(o.n).toEqual(gateOn ? { read: 0, readLookup: 1 } : { read: 1, readLookup: 0 })
    })

    test(`not supported or never bound (gate ${gateOn ? "on" : "off"}): the slot stays empty for the lifetime and every F4 read is unavailable, with no reader statement and no key`, async () => {
      for (const options of [{ neverBind: true }, { bind: async () => ({ bound: false, reason: "unsupported-launch" }) as PlacementBinding }]) {
        const w = await build({ gate: gateOn, ...options })
        expect(w.offered).toHaveLength(0)
        expect(bridgeOf(w).source.snapshot(asked(w))).toEqual(unavailable)
        expect(w.rows("SELECT name FROM sqlite_schema WHERE name='session_fingerprint_key'").length ? w.rows("SELECT 1 FROM session_fingerprint_key") : []).toEqual([])
      }
    })
  }

  test("disposal and abort: when the lifetime ends the slot reads as empty, so the bridge answers unavailable without asking the reader again, with the gate on or off", async () => {
    for (const gateOn of [false, true]) {
      const o = instrument()
      const w = await build({ gate: gateOn, bind: o.bound() })
      expect(bridgeOf(w).source.snapshot(asked(w)).placement).toEqual({ available: true, admitted: new Set(["ses_x"]) })
      const calls = { ...o.n }, statements = o.rec.statements.length
      await w.f.close()
      expect(bridgeOf(w).source.snapshot(asked(w))).toEqual(unavailable)
      expect([o.n, o.rec.statements.length]).toEqual([calls, statements]) // nothing was asked of the disposed reader
    }
  })
})

// ---- always runs: static constraints ---------------------------------------------------------------------------------------------------

describe("static constraints", () => {
  const root = join(import.meta.dir, "..")
  const read = (file: string) => readFileSync(join(root, file), "utf8")
  const code = (file: string) => read(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "")
  const tsFiles = (dir: string): string[] => readdirSync(join(root, dir), { recursive: true, withFileTypes: true }).filter(e => e.isFile() && e.name.endsWith(".ts")).map(e => join(dir, e.parentPath.slice(join(root, dir).length), e.name))

  test("W7 and D25: nothing subscribes to progress events or holds a progress value", () => {
    for (const file of [...tsFiles("src"), "server.ts", "qualification/session-marks-server.ts"]) expect(code(file), file).not.toMatch(/session\.tool\.progress|tool\.progress/)
  })

  test("the capture reads one reader only: the plugin binds no placement reader and calls no lookup itself; the owner's reader is the one the placement source offers", () => {
    const plugin = code("src/plugin.ts")
    expect(plugin).not.toMatch(/bindPlacementReader|bindPlacementReaderOnHost|readLookup|readRecipients/)
    expect(plugin.match(/from "\.\/placement-reader\.js"/g)).toHaveLength(1) // The type of the reader the callback receives, nothing else.
    expect(plugin).toContain('import type { SharedReader } from "./placement-reader.js"')
    expect(plugin.match(/bindSessionMarkOwner\(/g)).toHaveLength(1)
    // F4 (ARS-025 section 12.1, deliberate update): the source's callback is ALWAYS passed and fills the reader slot; only the mark gate forwards the same reader to the one owner binding.
    expect(plugin.match(/bound: offerReader/g)).toHaveLength(1)
    expect(plugin.match(/bound: bindMarkOwner/g)).toBeNull()
    // ARS-025 sections 12.1 and 12.3: once the reader slot is filled and the mark gate has decided, the callback composes the dashboard routes' owners, once.
    // A reader bound already latched says its original code once, here (ADR-011 section 4, "Complete latch set"), through the sink the bridge's report also uses; it grants nothing and reads nothing.
    expect(plugin).toMatch(/const offerReader = \(reader: SharedReader\) => \{\s*placementReader = reader\s*const born = reader\.engine\?\.failure\s*if \(born !== undefined && born !== "disposed"\) sayLatch\(latchMessage\(born\)\)\s*if \(marksGate\) bindMarkOwner\(reader\)\s*dashboardOwners = composeOwners\(\)\s*\}/)
    expect(plugin.match(/report: sayLatch/g)).toHaveLength(1)
    expect(plugin.match(/placementReader = /g)).toHaveLength(1) // ONE slot, ONE assignment
    // ARS-025 section 12.3 (deliberate update at the route assembly): every consumer of the one tracking decision derives from `lend()`. The plugin makes two lender calls, the
    // bridge's key and the one `lend` it hands the route composition, whose `fingerprints()` takes the key ID through F1's derivation; neither names the key or the ID itself.
    expect(plugin.match(/\.lend\(\)/g)).toHaveLength(2)
    expect(plugin).toContain("key: () => markOwner?.lend()?.key ?? null")
    expect(plugin).toContain("lend: () => markOwner?.lend()")
    expect(plugin).not.toMatch(/\.keyId|markOwner\??\.key\(/)
    expect(plugin.match(/new Store\(/g)).toHaveLength(1)
  })

  test("the capture is the actor's: no capture names a Session other than the event's own, and no argument is computed across an await", () => {
    const plugin = code("src/plugin.ts")
    // ARS-024 section 14.3 rule 4 (deliberate update at F5): the author evidence and the issued read come from ONE snapshot, so the plugin no longer asks the owner to read
    // (`author`, `record`). Every witness-bound write goes through `entry.bound` and every row-less one through `entry.direct`, each naming the event's own Session and the
    // native record read for it. `finish` and `origin` copy from earlier rows and read no author.
    expect(plugin).not.toMatch(/markOwner\??\.(author|record)\(/)
    for (const match of plugin.matchAll(/markOwner\??\.(finish|origin)\(([^)]*)\)/g)) if (match[1] === "origin") expect(match[2], match[0]).toBe("")
    expect(plugin.match(/entry\.bound\(/g)).toHaveLength(7) // native and owned starts, answer, ask (two sites), execute, record
    expect(plugin.match(/entry\.direct\(/g)).toHaveLength(1)
    for (const match of plugin.matchAll(/entry\.(bound|direct)\(([^)]*?)(?:, marks =>|\))/g)) expect(match[2], match[0]).toMatch(/^(actor\.session_id, callerNative|event\.sessionID, native)$/)
    expect(plugin.match(/capture\.enter\(\)/g)).toHaveLength(2) // the start hook and the Loom tool entry, each immediately before its one native read
    // The observation and its native read sit in one synchronous step: nothing awaits between them (section 14.3 step 1).
    expect(plugin).toMatch(/const entry = capture\.enter\(\)\n\s*const native = await ownedNative\(event\.sessionID\)/)
    expect(plugin).toMatch(/const entry = capture\.enter\(\)[^\n]*\n\s*const callerNative = await ownedNative\(toolContext\.sessionID\)/)
    // The capture arguments sit inside the one synchronous call they belong to (they are evaluated as its arguments, with no `await` in between).
    expect(plugin).not.toMatch(/await[^\n]*(markOwner\??\.(finish|origin)|marks\.(author|record))\(/)
    expect(plugin).toMatch(/entry\.bound\(event\.sessionID, native, marks => observer\.before\(event, marks\.author\(\)\)\)/)
    expect(plugin).toContain("entry.bound(actor.session_id, callerNative, marks => observer.before(call, marks.author()))")
    // Both finishes use their caller's native origin. The mark binding comes from the paired start only while tracking is on.
    expect(plugin).toContain("witness.bound(actor.session_id, () => withOrigin(callerNative, () => observer.after({")
    expect(plugin).toContain('true, markOwner?.finish(undefined))), markOwner?.state().status === "on" ? "from-paired-start" : undefined)')
    expect(plugin).toMatch(/withOrigin\(native, \(\) => observer\.after\(observed, captureEnabled, markOwner\?\.finish\(reported\)\)\),\s*markOwner\?\.state\(\)\.status === "on" \? "from-paired-start" : undefined\)/)
  })

  test("ARS-024 14.1 one instance: the composition creates ONE registry and ONE bridge, no other module creates either, and the capture module is synchronous and silent", () => {
    const plugin = code("src/plugin.ts")
    expect(plugin.match(/createSessionRegistry\(/g)).toHaveLength(1)
    expect(plugin.match(/createRootsSourceBridge\(/g)).toHaveLength(1)
    expect(plugin.match(/createSessionCapture\(/g)).toHaveLength(1)
    for (const file of tsFiles("src").filter(file => !["src/plugin.ts", "src/session-registry.ts", "src/roots-source-bridge.ts", "src/session-capture.ts"].includes(file))) expect(code(file), file).not.toMatch(/createSessionRegistry\(|createRootsSourceBridge\(|createSessionCapture\(/)
    // The capture awaits nothing, keeps no timer or listener, and writes no log or file: no observation, binding, g, fingerprint or key can leave it (I5, OC-003).
    expect(code("src/session-capture.ts")).not.toMatch(/\basync\b|\bawait\b|Promise|setTimeout|setInterval|addEventListener|console\.|node:fs|process\.env|throw /)
  })

  test("only completed subagent finishes name a child: the lookup key comes from the F3b helper and the child read happens only for a paired call", () => {
    const plugin = code("src/plugin.ts")
    expect(plugin.match(/reportedChildLookupKey\(/g)).toHaveLength(1)
    expect(plugin).toMatch(/event\.tool === "subagent" && observer\.has\(event\) \? reportedChildLookupKey\(event\) : undefined/)
    expect(plugin).not.toMatch(/error\.metadata|event\.error\??\.metadata|output\.metadata/)
  })

  test("the qualification entry is server.ts with only its core composed differently, and nothing packaged reaches it", () => {
    const entry = read("qualification/session-marks-server.ts")
    const server = read("server.ts")
    const lines = entry.split("\n")
    const header = lines.findIndex(line => !line.startsWith("//")) // the qualification-only notice above the first import
    const normalized = lines.slice(header).filter(line => !line.includes("// qualification-only")).join("\n").replaceAll('"../src/', '"./src/')
    const base = server.split("\n").filter(line => line !== 'import core from "./src/plugin.js"').join("\n")
    expect(normalized).toBe(base)
    expect(entry).toContain("createLoomCore(undefined, undefined, undefined, () => true)")
    const pkg = JSON.parse(read("package.json")) as { files: string[]; exports: Record<string, string> }
    expect(JSON.stringify(pkg)).not.toMatch(/qualification|session-marks/)
    for (const file of [...tsFiles("src"), "server.ts"]) expect(read(file), file).not.toMatch(/qualification\/|session-marks-server/)
    expect(Object.keys(pkg.exports).sort()).toEqual([".", "./server"])
  })

  test("the packaged default is unchanged: the default export is a core with the release gate, and no source passes the gate parameter", () => {
    const plugin = code("src/plugin.ts")
    expect(plugin).toContain("export default createLoomCore()")
    expect(plugin).toContain('const releaseSessionMarksGate = (version: unknown) => hostCapability(version, "session-fingerprint-read")')
    for (const file of tsFiles("src")) expect(code(file), file).not.toMatch(/createLoomCore\([^)]*=>\s*true/)
  })

  test("no profile lists the capability and the table still holds its reviewed contents", async () => {
    const { HOST_PROFILES, hostCapability } = await import("../src/host-version.js")
    expect(JSON.stringify(HOST_PROFILES)).not.toMatch(/fingerprint/)
    for (const profile of HOST_PROFILES) expect(hostCapability(profile.version, "session-fingerprint-read")).toBe(false)
    expect(hostCapability(undefined, "session-fingerprint-read")).toBe(false)
  })
})

void admitAllPlacement
void DEFAULT_ROWS
void useHostVersion

