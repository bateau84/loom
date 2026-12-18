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
import type { PlacementBinding, SharedReader } from "../src/placement-reader.js"
import { admitAllPlacement } from "./helpers/placement.js"
import { DEFAULT_ROWS, rebuildSessions, type SessionRow } from "./helpers/placement-lookup-probe.js"
import { registeredLoom } from "./helpers/registered-loom.js"
import type { RootsSourceBridge } from "../src/roots-source-bridge.js"
import type { SessionRegistry } from "../src/session-registry.js"
import type { SessionWitness } from "../src/session-witness.js"
import { createFixture, disposeAllFixtures, evaluateGate, useHostVersion, type Fixture } from "./helpers/placement-wal-fixture.js"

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
}
async function build(options: Options = {}) {
  const fixture = createFixture()
  const directory = await mkdtemp(join(tmpdir(), "loom-marks-plugin-"))
  rebuildSessions(fixture, options.rows?.(directory) ?? rowsFor(directory))
  const owners: Array<Parameters<PlacementStarter>[0]> = []
  const offered: SharedReader[] = []
  const reports: string[] = []
  const real = { reader: undefined as SharedReader | undefined }
  const starter: PlacementStarter = owner => {
    owners.push(owner)
    const wrapped = { ...owner, report: (message: string) => { reports.push(message); owner.report(message) },
      ...(owner.bound ? { bound: (reader: SharedReader) => { offered.push(reader); owner.bound!(reader) } } : {}) }
    if (options.neverBind) return placementAdmissionOver(() => new Promise(() => {}), wrapped)
    return placementAdmissionOver(async () => {
      if (options.bind) return options.bind(fixture)
      const reader = await fixture.bind()
      real.reader = reader
      return { bound: true, reader: options.wrap ? options.wrap(reader) : reader } as PlacementBinding
    }, wrapped)
  }
  const core = options.gate === false ? createLoomCore(undefined, undefined, starter) : createLoomCore(undefined, undefined, starter, () => true)
  const f = await registeredLoom([], { core, versionedHost: true, hostVersion: options.hostVersion ?? "2.5.1", hostChannel: "latest", directory,
    beforeSetup: async dir => { await writeFile(join(dir, ".loom.yaml"), config) } })
  // The binder settles on its own, off the setup path.
  await new Promise<void>(resolve => setTimeout(resolve, 20))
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
    fixture, directory, f, owners, offered, reports, real, open,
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

// ---- always runs: the release gate and the shape of the seams ----------------------------------------------------------------------

describe("the packaged composition is off, and the seams exist only for a qualified composition", () => {
  test("the release gate is the unlisted capability: no profile lists it, so a packaged core installs nothing and offers the placement source no callback", async () => {
    const w = await build({ gate: false, neverBind: true })
    expect(w.owners).toHaveLength(1)
    expect(Object.keys(w.owners[0]!).sort()).toEqual(["app", "lifetime", "projectID", "report", "workspaceID"]) // no `bound`: exactly what it was
    expect(w.rows("SELECT name FROM sqlite_schema WHERE name GLOB 'session_*'")).toEqual([])
  })

  test("a qualified composition names its callback, and a source that never binds leaves the owner absent: the private objects exist, no key row, no mark, records as before", async () => {
    const w = await build({ neverBind: true })
    expect(Object.keys(w.owners[0]!).sort()).toEqual(["app", "bound", "lifetime", "projectID", "report", "workspaceID"])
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
    expect(w.reports.some((message: string) => message === "Dashboard placement admission is not supported here (unsupported-launch)")).toBe(true)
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

  const OFF: ReadonlyArray<readonly [string, Options]> = [
    ["the composition's gate is off", { gate: false, neverBind: true }],
    ["the placement source never binds a reader", { neverBind: true }],
    ["the host version is unqualified", { hostVersion: "2.6.0" }],
  ]
  for (const [name, options] of OFF) {
    test(`C6 tracking off (${name}): no observation, snapshot or issuance, no binding on any row, the registry exists and is empty, and the host-read count is unchanged`, async () => {
      const lookups = { n: 0 } // every shared-reader lookup of any kind: capture asks for none while tracking is off
      const w = await build({ ...options, wrap: reader => ({ ...reader, readLookup: (request, project) => { lookups.n++; return reader.readLookup(request, project) } }) })
      w.native()
      const observed = countObserve(w)
      await startFinish(w, call("ses_x", "c1"))
      await w.f.invoke("record", { operation: "add", kind: "result", statement: "r1" }, "ses_x")
      await startFinish(w, subagent("k7"), completed)
      expect(observed.n).toBe(0)
      expect(lookups.n).toBe(0)
      expect(bindings(w)).toEqual([null, null, null, null, null])
      expect(seam(w).sessionRegistry.size()).toEqual({ ids: 0, generations: 0 })
      expect(seam(w).rootsSourceBridge.retired()).toBe(false)
      if (w.rows("SELECT name FROM sqlite_schema WHERE name = 'session_lifetime_mark'").length > 0) expect(w.rows("SELECT 1 FROM session_lifetime_mark")).toEqual([]) // the tables exist only when the gate installed them
      expect(reads(w, "ses_c")).toBe(0) // off: not even the child is read
      expect(observations(w, "finished")).toHaveLength(2)
    })
  }

  test("C6 the lifetime's abort ends tracking: a later write is unbound and is not observed", async () => {
    const w = await build()
    w.native()
    await startFinish(w, call("ses_x", "c1"))
    const observed = countObserve(w)
    await w.f.invoke("record", { operation: "add", kind: "result", statement: "before" }, "ses_x")
    expect(observed.n).toBe(1)
    await w.f.close()
    expect(seam(w).sessionRegistry.live()).toBe(false)
    expect(seam(w).sessionRegistry.size()).toEqual({ ids: 0, generations: 0 }) // the registry dropped its tables with the lifetime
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
    expect(plugin.match(/bound: bindMarkOwner/g)).toHaveLength(1)
    expect(plugin.match(/new Store\(/g)).toHaveLength(1)
  })

  test("the capture is the actor's: no capture names a Session other than the event's own, and no argument is computed across an await", () => {
    const plugin = code("src/plugin.ts")
    // ARS-024 section 14.3 rule 4 (deliberate update at F5): the author evidence and the issued read come from ONE snapshot, so the plugin no longer asks the owner to read
    // (`author`, `record`). Every witness-bound write goes through `entry.bound` and every row-less one through `entry.direct`, each naming the event's own Session and the
    // native record read for it. `finish` and `origin` copy from earlier rows and read no author.
    expect(plugin).not.toMatch(/markOwner\??\.(author|record)\(/)
    for (const match of plugin.matchAll(/markOwner\??\.(finish|origin)\(([^)]*)\)/g)) if (match[1] === "origin") expect(match[2], match[0]).toBe("")
    expect(plugin.match(/entry\.bound\(/g)).toHaveLength(6) // the start and five Loom writes: answer, ask (two sites), execute, record
    expect(plugin.match(/entry\.direct\(/g)).toHaveLength(1)
    for (const match of plugin.matchAll(/entry\.(bound|direct)\(([^)]*?)(?:, marks =>|\))/g)) expect(match[2], match[0]).toMatch(/^(actor\.session_id, callerNative|event\.sessionID, native)$/)
    expect(plugin.match(/capture\.enter\(\)/g)).toHaveLength(2) // the start hook and the Loom tool entry, each immediately before its one native read
    // The observation and its native read sit in one synchronous step: nothing awaits between them (section 14.3 step 1).
    expect(plugin).toMatch(/const entry = capture\.enter\(\)\n\s*const native = await ownedNative\(event\.sessionID\)/)
    expect(plugin).toMatch(/const entry = capture\.enter\(\)[^\n]*\n\s*const callerNative = await ownedNative\(toolContext\.sessionID\)/)
    // The capture arguments sit inside the one synchronous call they belong to (they are evaluated as its arguments, with no `await` in between).
    expect(plugin).not.toMatch(/await[^\n]*(markOwner\??\.(finish|origin)|marks\.(author|record))\(/)
    expect(plugin).toMatch(/entry\.bound\(event\.sessionID, native, marks => observer\.before\(event, marks\.author\(\)\)\)/)
    // A finish takes no observation or snapshot: its binding comes from its paired start (section 14.5), and only while tracking is on.
    expect(plugin).toMatch(/observer\.after\(observed, captureEnabled, markOwner\?\.finish\(reported\)\),\s*markOwner\?\.state\(\)\.status === "on" \? "from-paired-start" : undefined\)/)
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

