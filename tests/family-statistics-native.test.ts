import { Database } from "bun:sqlite"
import { afterEach, describe, expect, test } from "bun:test"
import type { RecordedActivity } from "../src/consolidated-statistics.js"
import { createFamilyStatistics, STATISTICS_PAGE, type LifetimeInput } from "../src/family-statistics.js"
import { FAMILY_CHILD_LIMIT } from "../src/native-family-inventory.js"
import { RetainedJournal } from "../src/retained-journal.js"
import { assertClassification } from "../src/semantic-reader.js"
import { SESSION_LIFETIME_MARK_TABLE, installSessionMarkSchema, writeSessionMarks } from "../src/session-lifetime-marks.js"
import { captureFingerprint, createSessionRegistry, type Evidence } from "../src/session-registry.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { Store, type RetirableSQL } from "../src/store.js"
import type { NativeRow } from "./helpers/fake-native-inventory.js"
import { childRows, fanOut } from "./helpers/family-fixtures.js"
import { familyHost } from "./helpers/family-host.js"
import { admitAllPlacement } from "./helpers/placement.js"
import { hookedAdapter, ownerReadScenarios, spyContainment, type Hooked, type OwnerFixture } from "./helpers/owner-read-faults.js"
import { actor, at, iso, ledgerFile } from "./helpers/retained-owner.js"

// ADR-013 rule 7, BR-012 and ARS-025 section 7, end to end through `createFamilyStatistics`: the REAL native family inventory (only the host's
// `session.list` is faked), the REAL Loom Store, journal, private mark tables and Session reference registry (real fingerprints), the real
// walk, settlement and tally. Rows are written through the Store's own operations; a SECOND connection to the same ledger is the late writer.
// What the owner supplies from outside (placement, the registry's per-Session lifetime) is supplied by the test the way the owner would.
//
// Every figure below is compared with an oracle the test builds on its own (counting what it wrote, or `RetainedJournal.skillStatistics`, the
// ARS-020 per-Session read); the module under test is never its own expectation.

const KEY = Uint8Array.from({ length: 32 }, (_, i) => i + 1)
const created = (row: NativeRow) => row.created ?? 1
const evidence = (id: string, slug: string, time = 1): NonNullable<Evidence> => {
  const result = captureFingerprint(KEY, "slug", { id, slug, timeCreated: time })
  if (result === null) throw new Error("fixture: no fingerprint")
  return result
}

const KEY2 = Uint8Array.from({ length: 32 }, (_, i) => 101 + i)
/** A fingerprint under ANOTHER instance key: incomparable with every fingerprint of the active key. */
const foreign = (id: string, slug: string, time = 1): Mark => {
  const result = captureFingerprint(KEY2, "slug", { id, slug, timeCreated: time })
  if (result === null) throw new Error("fixture: no fingerprint")
  return result
}

const opened: Array<() => void> = []
afterEach(() => { while (opened.length) opened.pop()!() })

type Mark = NonNullable<Evidence>
type World = ReturnType<typeof world>

/** `adapter` (ADR-016 fault injection) puts the Store, the journal and the statistics' own reads on one wrapper of the real connection; absent, the journal reads the connection directly. */
function world(options: { rows: NativeRow[]; journalRows?: number; budget?: number; onRead?: (parent: string) => void | Promise<void>; adapter?: (raw: RetirableSQL) => RetirableSQL } ) {
  const f = ledgerFile()
  const db = new Database(f.file), owner = sqliteConnection(db)
  // The seam between the owner and its Loom connection, where two faults are injected and what is read is counted. `release.next` makes the NEXT
  // `RELEASE` of an owned read (`Store.ownerRead`, ADR-016) fail, as for a real failed close: the core rolls back, confirms the end and drops the answer. The
  // Store is built over this seam, so the statistics' own snapshots are the ones faulted. `marks` counts rows of the private mark table by statement (direct
  // history is `LIMIT`ed, a page's marks go through `json_each`).
  const release = { next: false }
  const marks = { direct: [] as number[], rows: [] as number[] }
  const seam = new Proxy(options.adapter ? options.adapter(owner) : owner, {
    get(target, prop) {
      const value = Reflect.get(target, prop)
      if (typeof value !== "function") return value
      if (prop === "exec") return (sql: string) => { if (release.next && /^RELEASE loom_owner_txn_\d+$/.test(sql)) { release.next = false; throw new Error("SECRET release failed") } return value.call(target, sql) }
      if (prop === "prepare") return (sql: string) => {
        const statement = value.call(target, sql)
        return new Proxy(statement, {
          get(inner, name) {
            const member = Reflect.get(inner, name)
            if (name !== "all" || typeof member !== "function" || !sql.includes(`FROM ${SESSION_LIFETIME_MARK_TABLE} AS m`)) return typeof member === "function" ? member.bind(inner) : member
            return (...args: unknown[]) => { const rows = member.apply(inner, args) as unknown[]; (sql.includes("json_each") ? marks.rows : marks.direct).push(rows.length); return rows }
          },
        })
      }
      return value.bind(target)
    },
  })
  const store = new Store(seam)
  expect(installSessionMarkSchema(owner)).toBe("intact")
  assertClassification(owner) // A schema change moves the generation; the owner re-admits the classification after its startup DDL, before any reader.
  if (options.adapter) assertClassification(seam) // The admission is per connection object, and the journal reads through the wrapper.
  const journal = new RetainedJournal(store, options.adapter ? seam : owner, { rows: options.journalRows ?? 100_000, page: 50 })
  const writerDb = new Database(f.file)
  const writer = new Store(sqliteConnection(writerDb))
  const abort = new AbortController()
  const registry = createSessionRegistry({ signal: abort.signal, ledgerBoundary: () => journal.ledgerBoundary() })
  opened.push(() => { abort.abort(); writerDb.close(true); db.close(true); f.done() })

  /** The owner's registry step: one observation before the reads, one answer after them, then each Session's current reference. */
  const lifetimes = new Map<string, LifetimeInput>()
  const admit = (rows: readonly NativeRow[], slug: (id: string) => string = id => `slug-${id}`) => {
    const observation = registry.observe()
    const reads = rows.map(row => ({ id: row.id, created: created(row), cur: evidence(row.id, slug(row.id), created(row)), lookup: "slug" as const, observation }))
    const outcome = registry.issueAnswer({ reads, hPost: journal.ledgerBoundary(), marksSince: () => "clear" })
    if (outcome.kind !== "issued") throw new Error("fixture: the registry did not issue")
    for (const read of reads) {
      const issued = outcome.byId.get(read.id)
      if (issued?.kind !== "issued") throw new Error("fixture: no handle")
      lifetimes.set(read.id, { reference: registry.resolve(issued.handle)!, cur: read.cur, keyId: read.cur.keyId })
    }
  }
  admit(options.rows)

  const host = familyHost(options.rows, options.onRead ? { onRead: options.onRead } : {})
  const reports: string[] = []
  const spy = { decide: [] as number[], rows: [] as Array<{ boundary: number; rows: number }>, starts: [] as number[], boundaries: 0 }
  const spied = {
    ledgerBoundary: () => { spy.boundaries++; return journal.ledgerBoundary() },
    decide: (session: string, boundary: number) => { spy.decide.push(boundary); return journal.decide(session, boundary) },
    statisticRows: (...args: Parameters<RetainedJournal["statisticRows"]>) => {
      const rows = journal.statisticRows(...args)
      spy.rows.push({ boundary: args[1], rows: rows.length })
      return rows
    },
    statisticStarts: (...args: Parameters<RetainedJournal["statisticStarts"]>) => { spy.starts.push(args[1]); return journal.statisticStarts(...args) },
  }
  const stats = createFamilyStatistics({ journal: spied, db: seam, store, ...(options.budget === undefined ? {} : { budget: options.budget }), signal: abort.signal, report: message => reports.push(message) })

  let clock = 0
  const time = () => iso(clock += 1)
  const seqOf = (id: string) => (db.query("SELECT seq FROM ledger WHERE id=?").get(id) as { seq: number }).seq
  const mark = (recordId: string, session: string, by: Mark) => {
    const written = writeSessionMarks(owner, [{ subject: "ledger", subjectId: seqOf(recordId), role: "author", sessionId: session, fp: by.fp, keyId: by.keyId, kind: "direct", basis: "none" }])
    expect(written.status).toBe("written")
  }

  const w = {
    file: f.file, db, owner, release, marks, store, writer, journal, host, reports, spy, lifetimes, registry, admit, seqOf, mark, abort, stats,
    /** `count` skill-load receipts. `by` is the Store that commits (the owner, or the late writer). `by` marks are direct author marks. */
    load(session: string, count = 1, o: { agent?: string; by?: Store; focus?: { action_id: string; node_id?: string }; skill?: string; present?: boolean; mark?: Mark } = {}) {
      for (let i = 0; i < count; i++) {
        const recorded = at(time(), () => (o.by ?? store).observe(actor(session, o.agent ?? "worker"), o.focus, { phase: "skill-load-result", skill_id: o.skill ?? "review",
          ...(o.present === undefined ? {} : { registered_content_present: o.present }) }))
        if (o.mark) mark(recorded.id, session, o.mark)
      }
    },
    /** A tool call: a start and (unless `open`) its finish, which copies the start's mark. */
    call(session: string, key: string, o: { agent?: string; tool?: string; mark?: Mark; open?: boolean; status?: "completed" | "error" } = {}) {
      const agent = o.agent ?? "worker", tool = o.tool ?? "bash"
      const common = { tool, message_id: "msg", call_id: key, correlation_key: "key-" + key, observer_epoch: "epoch", input_digest: "d".repeat(64) }
      const start = at(time(), () => store.startObservation(actor(session, agent), { phase: "started", ...common, capture_gap: false }, o.mark ? { author: o.mark } : undefined))
      if (o.open) return
      at(time(), () => store.finishObservation(actor(session, agent), { phase: "finished", ...common, result_digest: "r".repeat(64), status: o.status ?? "completed" }, true, true, o.mark ? { copy: true } : undefined))
      void start
    },
    claim(session: string, o: { agent?: string; mark?: Mark } = {}) {
      at(time(), () => store.record(actor(session, o.agent ?? "worker"), undefined, { kind: "claim", statement: "a claim" }, o.mark ? { author: o.mark, provenance: "explicit" } : undefined))
    },
    action(title: string) { return store.create(title, "goal", actor("ses_root", "worker")) },
    /** The fingerprint of the Session's CURRENT lifetime, as the registry holds it, and one of an earlier lifetime of the same ID. */
    now: (id: string): Mark => lifetimes.get(id)!.cur!,
    old: (id: string): Mark => evidence(id, `old-${id}`, created(options.rows.find(row => row.id === id)!)),
    /** The body the statistics released. It must release exactly once, and `read` must not settle before it did; a rejection (the abort) releases nothing. */
    async read(options: { tracking?: boolean; selected?: string; family?: (parent: string) => ReturnType<typeof host.inventory.family>; lifetime?: (id: string) => LifetimeInput | undefined } = {}): Promise<RecordedActivity | null> {
      const released: Array<RecordedActivity | null> = []
      await stats.read({ selected: options.selected ?? "ses_root", tracking: options.tracking ?? false, family: options.family ?? (parent => host.inventory.family(parent)),
        place: admitAllPlacement, lifetime: options.lifetime ?? (id => lifetimes.get(id)), current: handle => registry.current(handle), release: body => { released.push(body) } })
      if (released.length !== 1) throw new Error(`the statistics released ${released.length} times`)
      return released[0]!
    },
  }
  return w
}

const FAMILY: NativeRow[] = [{ id: "ses_root" }, { id: "ses_a", parentID: "ses_root", created: 10 }, { id: "ses_b", parentID: "ses_root", created: 20 }, { id: "ses_b1", parentID: "ses_b", created: 30 }]
const UNAVAILABLE = null

/** The `recorded` (tracking off) block, or a failure of the test. */
function counted(body: RecordedActivity | null) {
  if (body === null || body.tools.state !== "counted" || body.team.state !== "counted" || !("recorded" in body.tools) || !("recorded" in body.team)) throw new Error("expected counted, unsplit figures")
  return { scope: body.scope, tools: body.tools.recorded, team: body.team.recorded }
}
/** Both partitions of a tracked answer. */
function split(body: RecordedActivity | null) {
  if (body === null || body.tools.state !== "counted" || body.team.state !== "counted" || !("attributed" in body.tools) || !("attributed" in body.team)) throw new Error("expected counted, split figures")
  return { scope: body.scope, tools: { attributed: body.tools.attributed, provisional: body.tools.provisional }, team: { attributed: body.team.attributed, provisional: body.team.provisional } }
}

describe("a family answered from the real Store, native inventory and registry", () => {
  test("every contributor's every fact is counted once, from one final boundary, and equals the Store's own per-Session read", async () => {
    const w = world({ rows: FAMILY })
    w.load("ses_root", 2); w.load("ses_a", 1, { agent: "reviewer" }); w.load("ses_b", 2); w.load("ses_b1", 1, { agent: "reviewer" })
    w.call("ses_root", "r1"); w.call("ses_a", "a1", { tool: "skill", status: "error" }); w.call("ses_b1", "k1", { tool: "skill" }); w.claim("ses_b")
    const body = await w.read()
    const { scope, tools, team } = counted(body)
    expect(scope).toBe("inclusive")
    // The oracle: ARS-020's own per-Session read, summed over the four Sessions it counts.
    const boundary = w.journal.ledgerBoundary()
    const read = w.journal.skillStatistics({ members: ["ses_root", "ses_a", "ses_b", "ses_b1"], boundary, issue: () => true })
    if (read.status !== "available") throw new Error("oracle unavailable")
    const members = read.members.flatMap(member => member.counted ? [member] : [])
    expect(members).toHaveLength(4)
    expect(tools.skill_loads).toBe(members.reduce((sum, member) => sum + (member.skill_loads ?? 0), 0))
    expect(tools.tool_calls_recorded).toBe(members.reduce((sum, member) => sum + member.tool_calls_recorded, 0))
    expect(tools.skill_tool_calls).toEqual({ completed: members.reduce((s, m) => s + m.skill_tool_calls.completed, 0), error: members.reduce((s, m) => s + m.skill_tool_calls.error, 0) })
    expect([tools.skill_loads, tools.tool_calls_recorded, tools.skill_tool_calls]).toEqual([6, 3, { completed: 1, error: 1 }])
    // Team: every entry of every kind by acting agent, counted once: 6 loads + 3 starts + 3 finishes + 1 claim.
    expect(team.entries).toBe(13)
    expect(team.by_agent).toEqual([{ agent: "reviewer", entries: 2 }, { agent: "worker", entries: 11 }])
    expect(team.by_agent.reduce((sum, row) => sum + row.entries, 0)).toBe(team.entries)
    expect(tools.by_skill.reduce((sum, row) => sum + row.count, 0)).toBe(tools.skill_loads)
    expect(w.reports).toEqual([])
  })

  test("more than 50 members: all are decided and read, and every fact comes from the ONE final boundary", async () => {
    const rows: NativeRow[] = [{ id: "ses_root" }, ...childRows("ses_root", 60)]
    const w = world({ rows })
    w.load("ses_root", 1)
    for (const row of rows.slice(1)) w.load(row.id, 2)
    const body = await w.read()
    const { tools, team } = counted(body)
    expect(tools.skill_loads).toBe(1 + 60 * 2)
    expect(team.entries).toBe(121)
    const finalBoundary = w.spy.rows[0]!.boundary
    expect(new Set(w.spy.rows.map(call => call.boundary))).toEqual(new Set([finalBoundary])) // one boundary for every fact of every Session
    // The walk's pre-check is a separate, earlier read of one level (60 IDs) that only chose what to read; B1 is decided again for the selected Session and
    // all 60 members, and those 61 decisions are the last ones and all sit at the final boundary. Two boundaries were taken in all: pre-check and final.
    expect(w.spy.decide).toHaveLength(60 + 61)
    expect(w.spy.decide.slice(-61).every(boundary => boundary === finalBoundary)).toBe(true)
    expect(w.spy.boundaries).toBe(2)
    expect(w.reports).toEqual([])
  })

  test("a Session over the journal's row bound is refused (a decision), and takes its subtree with it", async () => {
    const w = world({ rows: FAMILY, journalRows: 4 })
    w.load("ses_root", 2); w.load("ses_a", 1); w.load("ses_b", 5); w.load("ses_b1", 1)
    const { tools, scope } = counted(await w.read())
    expect(scope).toBe("inclusive")
    expect(tools.skill_loads).toBe(3) // root and a only: b is refused at the walk's pre-check, so b1 was never reached
    expect(w.reports).toEqual([]) // a refusal is not a failure
  })
})

describe("eligibility is decided in the final snapshot, and a late writer cannot change it", () => {
  test("a member that was eligible when the walk looked and is refused by the snapshot is dropped with its subtree, with no failure and no prefix", async () => {
    // The leaf's family is read AFTER the walk's last B1 pre-check, so a commit made then is a late writer the walk could not have seen.
    let committed = false
    const w = world({ rows: FAMILY, journalRows: 4, onRead: async parent => { if (parent === "ses_b1" && !committed) { committed = true; late.load("ses_b", 3, { by: late.writer }) } } })
    const late = w
    w.load("ses_root", 2); w.load("ses_a", 1); w.load("ses_b", 2); w.load("ses_b1", 1)
    const { tools, scope } = counted(await w.read())
    expect(committed).toBe(true)
    expect(scope).toBe("inclusive")
    expect(tools.skill_loads).toBe(3) // root 2 + a 1. b (now 5 facts, bound 4) is refused and b1, below it, is not bridged
    expect(w.reports).toEqual([])
    // A commit that happened AFTER the answer's boundary is not in it, and a new request sees it.
    expect(counted(await w.read()).tools.skill_loads).toBe(3)
  })

  test("a commit inside the final snapshot is not in it: contributors and facts stay at the boundary, and only a new request sees the change", async () => {
    const w = world({ rows: FAMILY, journalRows: 100 })
    w.load("ses_root", 1); w.load("ses_a", 1); w.load("ses_b", 1); w.load("ses_b1", 1)
    let writes = 0
    const lifetime = (id: string) => {
      if (id === "ses_a" && writes === 0) { writes++; w.load("ses_b", 3, { by: w.writer }); w.load("ses_root", 2, { by: w.writer }) } // after the snapshot opened
      return w.lifetimes.get(id)
    }
    const first = counted(await w.read({ lifetime }))
    expect(writes).toBe(1)
    expect(first.tools.skill_loads).toBe(4) // exactly what the Store held at the boundary
    expect(counted(await w.read()).tools.skill_loads).toBe(4 + 3 + 2) // a new request is a new boundary
    expect(new Set(w.spy.rows.slice(0, 4).map(call => call.boundary)).size).toBe(1)
  })
})

describe("the hand-over (ARS-025 section 12.9)", () => {
  const request = (w: World, extra: { current?: (handle: string) => boolean; release: (body: RecordedActivity | null) => void }) => ({
    selected: "ses_root", tracking: false, family: (parent: string) => w.host.inventory.family(parent), place: admitAllPlacement,
    lifetime: (id: string) => w.lifetimes.get(id), current: extra.current ?? ((handle: string) => w.registry.current(handle)), release: extra.release,
  })

  test("`release` runs in the turn of the final snapshot's generation checks: a microtask queued by a check runs only after it", async () => {
    const w = world({ rows: FAMILY })
    w.load("ses_root", 2); w.load("ses_a", 1)
    const log: string[] = []
    let queued = false
    await w.stats.read(request(w, {
      current: handle => { if (!queued) { queued = true; log.push("check"); queueMicrotask(() => log.push("microtask")) } return w.registry.current(handle) },
      release: body => { log.push(body === null ? "release:unavailable" : "release:figures") },
    }))
    expect(log).toEqual(["check", "release:figures", "microtask"])
  })

  test("the unavailable answer is released the same way, and an abort releases nothing: the read rejects", async () => {
    const w = world({ rows: FAMILY })
    w.load("ses_root", 1)
    w.db.exec("CREATE TABLE schema_generation_probe(x)") // B1 cannot be decided: the unavailable answer
    const released: Array<RecordedActivity | null> = []
    await w.stats.read(request(w, { release: body => { released.push(body) } }))
    expect(released).toEqual([null])
    w.abort.abort()
    await expect(w.stats.read(request(w, { release: body => { released.push(body) } }))).rejects.toBeDefined()
    expect(released).toEqual([null])
  })
})

describe("a failure is not an omission", () => {
  test("a Store that cannot decide gives the unavailable answer, never a prefix of the family", async () => {
    const w = world({ rows: FAMILY })
    w.load("ses_root", 2); w.load("ses_a", 1); w.load("ses_b", 1)
    // The classification is no longer admitted for this schema: B1 cannot be decided for anyone.
    w.db.exec("CREATE TABLE schema_generation_probe(x)")
    expect(await w.read()).toBe(UNAVAILABLE)
    expect(w.reports.every(message => /^Family (traversal|statistics) read failed \([a-z]+\)$/.test(message))).toBe(true)
    expect(w.reports.join()).not.toMatch(/ses_|classif|journal|probe/) // the Store's reason does not leave the owner
  })

  test("a failure at the FINAL snapshot (after a clean walk) is unavailable too, and no fact of any Session is counted", async () => {
    const w = world({ rows: FAMILY })
    w.load("ses_root", 2); w.load("ses_a", 1)
    let broken = false
    const lifetime = (id: string) => { if (!broken) { broken = true; w.db.exec("CREATE TABLE schema_generation_probe(x)") } return w.lifetimes.get(id) }
    // The walk's own pre-check already passed; the break happens inside the snapshot, before the first fact is read. (A second eligibility decision then fails.)
    const body = await w.read({ lifetime, family: async parent => { const read = await w.host.inventory.family(parent); if (parent === "ses_b1") w.db.exec("CREATE TABLE schema_generation_probe2(x)"); return read } })
    expect(body).toBe(UNAVAILABLE)
    expect(w.spy.rows).toEqual([]) // nothing was read for anyone
  })

  test("a native family read that fails leaves the selected Session's own figures, never a smaller family", async () => {
    const w = world({ rows: FAMILY })
    w.load("ses_root", 2); w.load("ses_a", 1)
    const body = await w.read({ family: async parent => { if (parent === "ses_b") throw new Error("SECRET host failure"); return w.host.inventory.family(parent) } })
    const { scope, tools } = counted(body)
    expect(scope).toBe("own")
    expect(tools.skill_loads).toBe(2) // the root's own, not root + a
    expect(JSON.stringify(body)).not.toMatch(/SECRET|ses_/)
    expect(w.reports.join()).not.toMatch(/SECRET|ses_/)
  })
})

describe("one budget over all facts, before any attribution split", () => {
  test("a Session is counted whole in both partitions or in neither, and the partitions add up to the unsplit figures", async () => {
    const w = world({ rows: FAMILY, budget: 5 })
    // root: 1 attributed + 1 provisional. a: 3 facts (2 attributed + 1 provisional): 2 + 3 = 5 fits exactly. b: 1 fact does not fit: left out with b1.
    w.load("ses_root", 1, { mark: w.now("ses_root") }); w.load("ses_root", 1)
    w.load("ses_a", 2, { mark: w.now("ses_a") }); w.load("ses_a", 1)
    w.load("ses_b", 1); w.load("ses_b1", 1)
    const tracked = split(await w.read({ tracking: true }))
    const unsplit = counted(await w.read({ tracking: false }))
    expect(tracked.scope).toBe("inclusive")
    expect(tracked.tools.attributed.skill_loads).toBe(3)
    expect(tracked.tools.provisional.skill_loads).toBe(2)
    expect(tracked.tools.attributed.skill_loads + tracked.tools.provisional.skill_loads).toBe(unsplit.tools.skill_loads)
    expect(unsplit.tools.skill_loads).toBe(5) // b did not fit the ONE budget, whatever its label
    expect(tracked.team.attributed.entries + tracked.team.provisional.entries).toBe(unsplit.team.entries)
    // The budget is exact: exactly filled with nothing left is not an omission, one more entry anywhere makes the next Session fall out.
    const exact = world({ rows: FAMILY, budget: 6 })
    exact.load("ses_root", 2); exact.load("ses_a", 1); exact.load("ses_b", 2); exact.load("ses_b1", 1)
    expect(counted(await exact.read()).tools.skill_loads).toBe(6)
  })

  test("a Session that does not fit the budget under the unsplit total does not fit under either label", async () => {
    // The root's own 3 facts are all attributed; `a` has 2 provisional facts. Each partition alone would fit a budget of 3, the combined 5 does not.
    const w = world({ rows: FAMILY, budget: 4 })
    w.load("ses_root", 3, { mark: w.now("ses_root") }); w.load("ses_a", 2)
    const tracked = split(await w.read({ tracking: true }))
    expect(tracked.tools.attributed.skill_loads).toBe(3)
    expect(tracked.tools.provisional.skill_loads).toBe(0) // `a` was not counted: a recorded zero for a counted scope, not a missing partition
    expect(tracked.team.provisional.entries).toBe(0)
  })

  // Almost all of the time is the fixture, which records 2,006 skill loads (6 at the root, 50 at each of 40 children); the bounded read
  // itself takes about 10 ms. The fixture takes 15-19 s on a quiet host, against the runner's 5 s default. The deadline is a hang
  // detector with room for a loaded runner (about three times the slowest run seen), not a performance bound; the fixture is not scaled down.
  test("the budget bounds what is read: no more than the budget plus the one entry that proves the next Session does not fit", async () => {
    const rows: NativeRow[] = [{ id: "ses_root" }, ...childRows("ses_root", 40)]
    const w = world({ rows, budget: 10 })
    w.load("ses_root", 6)
    for (const row of rows.slice(1)) w.load(row.id, 50)
    const { tools, team } = counted(await w.read())
    expect(tools.skill_loads).toBe(6) // the first child (50 > 4) does not fit and ends the count
    expect(team.entries).toBe(6)
    const read = w.spy.rows.reduce((sum, call) => sum + call.rows, 0)
    expect(read).toBeLessThanOrEqual(10 + 1) // root's 6 + the first child's 5th row, which is the first one past the budget; no later Session is read at all
    expect(w.spy.rows.every(call => call.rows <= STATISTICS_PAGE)).toBe(true)
  }, 60000)

  test("the selected Session alone beyond the budget is unavailable, not a prefix", async () => {
    const w = world({ rows: FAMILY, budget: 3 })
    w.load("ses_root", 4)
    expect(await w.read()).toBe(UNAVAILABLE)
    expect(w.spy.rows.reduce((sum, call) => sum + call.rows, 0)).toBe(4) // one past the budget, then it stopped
  })
})

describe("attribution (ADR-014 section 4) against each Session's own current fingerprint", () => {
  test("a matched fact is attributed, an unmarked one provisional, and a finish takes its start's class", async () => {
    const w = world({ rows: FAMILY })
    w.load("ses_root", 1, { mark: w.now("ses_root") })
    w.load("ses_root", 1) // no mark: not established
    w.call("ses_root", "m1", { mark: w.now("ses_root") }) // start + finish, both attributed (the finish through its start)
    w.call("ses_root", "u1") // no marks: provisional
    w.claim("ses_root", { mark: w.now("ses_root") })
    w.load("ses_a", 1, { mark: w.now("ses_a") })
    const body = split(await w.read({ tracking: true }))
    expect(body.scope).toBe("inclusive")
    expect(body.tools.attributed).toMatchObject({ skill_loads: 2, tool_calls_recorded: 1 })
    expect(body.tools.provisional).toMatchObject({ skill_loads: 1, tool_calls_recorded: 1 })
    expect(body.team.attributed.entries).toBe(1 + 2 + 1 + 1) // the root's load, the matched start and finish, the claim, and a's load
    expect(body.team.provisional.entries).toBe(1 + 2) // the unmarked load, and the unmarked start and finish
    expect(w.spy.starts.length).toBeGreaterThan(0) // a finish was matched to its start by reading the start from the Store, not by equal fingerprints
  })

  test("a fact of another lifetime of the same ID is not counted and spends no budget; the replacement makes the combined figures the selected Session's own", async () => {
    const w = world({ rows: FAMILY, budget: 3 })
    // The root's direct history is [old, now]: a known replacement. Four facts of the old lifetime would not fit a budget of 3 if they were counted.
    w.load("ses_root", 2, { mark: w.old("ses_root") }); w.call("ses_root", "o1", { mark: w.old("ses_root") })
    w.load("ses_root", 2, { mark: w.now("ses_root") }); w.load("ses_root", 1)
    w.load("ses_a", 1)
    const body = split(await w.read({ tracking: true }))
    expect(body.scope).toBe("own") // descendant coverage unknown: `ses_a` is not joined through a replaced Session
    expect(body.tools.attributed.skill_loads).toBe(2)
    expect(body.tools.provisional.skill_loads).toBe(1)
    expect(body.tools.attributed.tool_calls_recorded + body.tools.provisional.tool_calls_recorded).toBe(0) // the old lifetime's call is not here at all
    expect(w.reports).toEqual([])
  })

  test("a member with a known replacement is not bridged: the answer is the selected Session's own, and the member's facts are in no figure", async () => {
    const w = world({ rows: FAMILY })
    w.load("ses_root", 2, { mark: w.now("ses_root") })
    w.load("ses_a", 1, { mark: w.old("ses_a") }); w.load("ses_a", 4, { mark: w.now("ses_a") })
    w.load("ses_b", 3, { mark: w.now("ses_b") }) // a healthy sibling: not counted either, because the combined scope is unsupported as a whole
    const body = split(await w.read({ tracking: true }))
    expect(body.scope).toBe("own")
    expect(body.tools.attributed.skill_loads).toBe(2)
    expect(body.tools.provisional.skill_loads).toBe(0)
    // Without tracking nothing is classified, so the same Store has no known replacement and the family is combined.
    expect(counted(await w.read({ tracking: false })).tools.skill_loads).toBe(2 + 5 + 3)
  })

  test("with tracking off no mark is read and every fact is one `recorded` block", async () => {
    const w = world({ rows: FAMILY })
    w.load("ses_root", 1, { mark: w.now("ses_root") }); w.load("ses_root", 1, { mark: w.old("ses_root") })
    const body = await w.read({ tracking: false })
    expect(counted(body).tools.skill_loads).toBe(2) // nothing is classified, so nothing is excluded as a different lifetime
    expect(JSON.stringify(body)).not.toMatch(/attributed|provisional/)
    expect(w.spy.starts).toEqual([])
  })
})

describe("a Session is never joined by its native ID alone", () => {
  test("a missing lifetime, another Session's lifetime and a superseded generation each fail that read: figures are the selected Session's own", async () => {
    const cases: Array<[string, (w: World) => (id: string) => LifetimeInput | undefined]> = [
      ["missing", w => id => (id === "ses_a" ? undefined : w.lifetimes.get(id))],
      ["another ID", w => id => (id === "ses_a" ? w.lifetimes.get("ses_b") : w.lifetimes.get(id))],
    ]
    for (const [name, make] of cases) {
      const w = world({ rows: FAMILY })
      w.load("ses_root", 2); w.load("ses_a", 1)
      const { scope, tools } = counted(await w.read({ lifetime: make(w) }))
      expect([name, scope, tools.skill_loads]).toEqual([name, "own", 2]) // `ses_a` is not counted under its bare ID
      expect(w.reports.every(message => /^Family (traversal|statistics) read failed \([a-z]+\)$/.test(message))).toBe(true)
    }
    const w = world({ rows: FAMILY })
    w.load("ses_root", 2); w.load("ses_a", 1)
    const earlier = w.lifetimes.get("ses_a")! // a copy of generation 0, coherent on its own
    w.admit([FAMILY[1]!], id => `replaced-${id}`) // T4: the same ID and creation time under another slug
    const later = w.lifetimes.get("ses_a")!
    expect(later.reference.g).toBe(1)
    expect(later.reference.generations[1]!.handle).not.toBe(earlier.reference.generations[0]!.handle)
    // The old copy is not the ID's current generation any more, whatever it says about itself.
    expect(counted(await w.read({ lifetime: id => (id === "ses_a" ? earlier : w.lifetimes.get(id)) })).scope).toBe("own")
    expect(counted(await w.read({ lifetime: id => (id === "ses_a" ? later : w.lifetimes.get(id)) })).scope).toBe("inclusive")
  })
})

describe("unknown is not zero, and a combined answer that cannot be supported is the selected Session's own", () => {
  test("not counted, a recorded zero and the own scope are three different answers", async () => {
    const none = world({ rows: FAMILY })
    expect(await none.read()).toEqual({ scope: "inclusive", tracking: false, tools: { state: "not-counted" }, team: { state: "not-counted" } })
    const calls = world({ rows: FAMILY })
    calls.call("ses_root", "c1")
    const { tools, team } = counted(await calls.read())
    expect(tools).toMatchObject({ tool_calls_recorded: 1, skill_loads: 0, by_skill: [], by_agent: [], by_work: [] }) // finished calls but no load: a recorded zero
    expect(team.entries).toBe(2)
    // Tracked: a partition with no fact of a counted measure is a zero, not a missing partition.
    const tracked = split(await calls.read({ tracking: true }))
    expect(tracked.tools.attributed.skill_loads + tracked.tools.provisional.skill_loads).toBe(0)
  })

  test("a nested parent with 2,001 raw rows makes the combined figures own, and exactly 2,000 does not", async () => {
    for (const [count, scope] of [[FAMILY_CHILD_LIMIT, "inclusive"], [FAMILY_CHILD_LIMIT + 1, "own"]] as const) {
      const rows: NativeRow[] = [{ id: "ses_root" }, { id: "ses_p", parentID: "ses_root", created: 5 }, ...childRows("ses_p", count)]
      const w = world({ rows })
      w.load("ses_root", 1); w.load("ses_p", 1); w.load(rows[2]!.id, 1)
      const body = await w.read()
      expect(counted(body).scope).toBe(scope)
      expect(counted(body).tools.skill_loads).toBe(scope === "own" ? 1 : 3)
      expect(JSON.stringify(body)).not.toMatch(/2000|2001|limit/) // no count, threshold or reason
      expect(w.reports).toEqual([])
    }
  })

  test("the selected Session refused or over the budget is the unavailable answer: there are no own figures to show", async () => {
    const refused = world({ rows: FAMILY, journalRows: 4 })
    refused.load("ses_root", 5)
    expect(await refused.read()).toBe(UNAVAILABLE)
    expect(refused.reports).toEqual([]) // a refusal is a decision
  })

  test("a query that ends stops the answer with its own abort, whichever step it ends in", async () => {
    const ended = world({ rows: FAMILY })
    ended.abort.abort(new Error("owner ended"))
    await expect(ended.read()).rejects.toThrow("owner ended")
    expect(ended.spy.rows).toEqual([])
    let live: World | undefined
    const during = world({ rows: FAMILY, onRead: parent => { if (parent === "ses_b") live!.abort.abort(new Error("owner ended")) } })
    live = during
    during.load("ses_root", 1)
    await expect(during.read()).rejects.toThrow("owner ended")
    expect(during.spy.rows).toEqual([]) // no fact was read once the owner had ended
    expect(during.reports).toEqual([])
  })
})

describe("work groups stay distinct, in ARS-020's order, with only a shown task released", () => {
  /** The oracle: the Store's own per-Session ARS-020 groups, merged by what each RECORDED and ordered by the documented rule, never by what is shown. */
  function oracle(w: World, sessions: string[]) {
    const read = w.journal.skillStatistics({ members: sessions, boundary: w.journal.ledgerBoundary(), issue: () => true })
    if (read.status !== "available") throw new Error("oracle unavailable")
    const merged = new Map<string, { skill: string; agent: string; work: { action: string; task: string | null } | null; action_id: string | null; node_id: string | null; count: number; content_check: { included: number; not_included: number; not_checked: number } }>()
    for (const member of read.members) {
      if (!member.counted) throw new Error("oracle: a Session was not counted")
      for (const group of member.groups) {
        const key = JSON.stringify([group.skill, group.agent, group.action_id, group.node_id])
        const into = merged.get(key) ?? { ...group, count: 0, content_check: { included: 0, not_included: 0, not_checked: 0 } }
        into.count += group.count
        for (const field of ["included", "not_included", "not_checked"] as const) into.content_check[field] += group.content_check[field]
        merged.set(key, into)
      }
    }
    const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
    const nullFirst = (a: string | null, b: string | null) => (a === null || b === null ? (a === null ? 0 : 1) - (b === null ? 0 : 1) : order(a, b))
    return [...merged.values()].sort((a, b) => order(a.skill, b.skill) || order(a.agent, b.agent) || (a.work === null ? 1 : 0) - (b.work === null ? 1 : 0)
      || (a.work && b.work ? order(a.work.action, b.work.action) : 0) || nullFirst(a.action_id, b.action_id) || nullFirst(a.node_id, b.node_id))
  }

  test("two Actions with one title and one task stay two rows, the same recorded Action in two Sessions is one row, and the order is the Store's", async () => {
    const w = world({ rows: FAMILY })
    const first = w.action("Cache"), second = w.action("Cache")
    const [one, two] = [{ action_id: first.id, node_id: "t1" }, { action_id: second.id, node_id: "t1" }]
    w.load("ses_root", 2, { focus: one, present: true }); w.load("ses_root", 1, { focus: two, present: false }); w.load("ses_root", 1)
    w.load("ses_a", 1, { focus: one }); w.load("ses_a", 1, { focus: { action_id: second.id, node_id: "t2" }, agent: "reviewer" })
    w.load("ses_b1", 1, { focus: two, present: true })
    const body = await w.read()
    const { tools } = counted(body)
    const expected = oracle(w, ["ses_root", "ses_a", "ses_b", "ses_b1"])
    // Exact parity, row for row, in order, with nothing re-sorted or merged by what is shown.
    expect(tools.by_work).toEqual(expected.map(group => ({ skill: group.skill, agent: group.agent, work: group.work, count: group.count, content_check: group.content_check })))
    expect(tools.by_work.filter(row => row.work?.action === "Cache" && row.work.task === "t1")).toHaveLength(2) // equal shown work, two recorded Actions
    expect(tools.by_work.find(row => row.work?.action === "Cache" && row.work.task === "t1" && row.count === 3)).toBeDefined() // `one` in the root and in `ses_a`
    expect(tools.by_work.at(-1)).toMatchObject({ work: null, count: 1 }) // unscoped work is last
    expect(tools.skill_loads).toBe(tools.by_work.reduce((sum, row) => sum + row.count, 0))
    // The rollups by skill and by agent are the same loads again.
    expect(tools.by_agent).toEqual([{ agent: "reviewer", count: 1, content_check: { included: 0, not_included: 0, not_checked: 1 } }, { agent: "worker", count: 6, content_check: { included: 3, not_included: 1, not_checked: 2 } }])
  })

  test("no recorded Action ID, record ID, native ID, key or raw field can be read from the answer; the one recorded task is released verbatim as work.task", async () => {
    const w = world({ rows: FAMILY })
    const action = w.action("Cache")
    w.load("ses_root", 1, { focus: { action_id: action.id, node_id: "task-canary-7" } })
    w.load("ses_a", 1)
    w.call("ses_a", "c1")
    const body = await w.read({ tracking: true })
    const text = JSON.stringify(body)
    expect(text).toContain('"task":"task-canary-7"') // a shown Action's recorded task, verbatim
    const ledger = w.db.query("SELECT id FROM ledger").all() as Array<{ id: string }>
    expect(ledger.length).toBeGreaterThan(3)
    for (const { id } of ledger) expect(text).not.toContain(id) // no record ID
    expect(text).not.toContain(action.id)
    expect(text).not.toMatch(/ses_|action_id|node_id|"session"|counted_sessions|omission|handle|[a-f0-9]{32}/)
    for (const [, lifetime] of w.lifetimes) expect(text).not.toContain(lifetime.reference.generations[lifetime.reference.g]!.handle)
    // A task of an Action whose title cannot be shown is not sent either: the Action is removed from the Store's view of titles.
    const hidden = world({ rows: FAMILY })
    hidden.load("ses_root", 1, { focus: { action_id: hidden.action("Secret").id, node_id: "hidden-task" } })
    hidden.db.exec("UPDATE actions SET data='{}' WHERE 1=1") // the Action can no longer be read: `actionTitle` is null, and the row still records it
    const shown = counted(await hidden.read()).tools.by_work
    expect(shown).toHaveLength(1)
    expect(shown[0]!.work).toBeNull()
    expect(JSON.stringify(shown)).not.toContain("hidden-task")
  })
})

describe("same-key direct history is inspected whether or not this request's own read produced a fingerprint", () => {
  /** The Session's lifetime input as the owner supplies it when the fresh read missed: no `cur`, the active key supplied separately. */
  const missed = (w: World, id: string, patch: Partial<LifetimeInput> = {}): LifetimeInput => ({ ...w.lifetimes.get(id)!, cur: null, ...patch })

  test("stored [A, B] under the active key with cur null is a known replacement at a member: the answer is the selected Session's own", async () => {
    const w = world({ rows: FAMILY })
    w.load("ses_root", 2); w.load("ses_a", 1, { mark: w.old("ses_a") }); w.load("ses_a", 1, { mark: w.now("ses_a") }); w.load("ses_b", 3)
    const lifetime = (id: string) => (id === "ses_a" ? missed(w, id) : w.lifetimes.get(id))
    const body = split(await w.read({ tracking: true, lifetime }))
    expect(body.scope).toBe("own") // `ses_a`'s epoch is 1: no inclusive figure, even though this request has no fingerprint of its own for it
    expect(body.tools.attributed.skill_loads + body.tools.provisional.skill_loads).toBe(2) // the root's own, not root + a + b
    expect(w.reports).toEqual([])
    // The discriminating contrast: the same Store and a request whose read DID produce the current fingerprint reaches the same decision.
    expect(split(await w.read({ tracking: true })).scope).toBe("own")
  })

  test("the same at the selected Session; its own figures are all provisional (no fingerprint, nothing is established), never attributed", async () => {
    const w = world({ rows: FAMILY })
    w.load("ses_root", 1, { mark: w.old("ses_root") }); w.load("ses_root", 2, { mark: w.now("ses_root") }); w.load("ses_a", 4)
    const body = split(await w.read({ tracking: true, lifetime: id => (id === "ses_root" ? missed(w, id) : w.lifetimes.get(id)) }))
    expect(body.scope).toBe("own")
    expect(body.tools.attributed.skill_loads).toBe(0)
    expect(body.tools.provisional.skill_loads).toBe(3)
  })

  test("a single-entry history [A] with cur null is no replacement: the family stays inclusive, every fact provisional", async () => {
    const w = world({ rows: FAMILY })
    w.load("ses_root", 1); w.load("ses_a", 2, { mark: w.now("ses_a") }); w.load("ses_b", 1)
    const body = split(await w.read({ tracking: true, lifetime: id => (id === "ses_a" ? missed(w, id) : w.lifetimes.get(id)) }))
    expect(body.scope).toBe("inclusive")
    expect(body.tools.provisional.skill_loads).toBe(4) // a's two marked loads are provisional: no current fingerprint to match against
    expect(body.tools.attributed.skill_loads).toBe(0)
  })

  test("the key is the one the owner supplies, never inferred: marks under a FOREIGN key are incomparable, and a supplied foreign key is what makes them history", async () => {
    const w = world({ rows: FAMILY })
    w.load("ses_root", 1)
    w.load("ses_a", 1, { mark: foreign("ses_a", "one") }); w.load("ses_a", 1, { mark: foreign("ses_a", "two") }) // [A, B] under another key
    const active = w.lifetimes.get("ses_a")!.keyId!
    const other = foreign("ses_a", "x").keyId
    expect(Buffer.from(other).equals(Buffer.from(active))).toBe(false)
    // Under the active key the foreign marks are not part of any history: no replacement, inclusive (and nothing is guessed from the marks' own key).
    const inclusive = split(await w.read({ tracking: true, lifetime: id => (id === "ses_a" ? missed(w, id) : w.lifetimes.get(id)) }))
    expect(inclusive.scope).toBe("inclusive")
    expect(inclusive.tools.provisional.skill_loads).toBe(3)
    // Supplied as the active key, the same marks ARE the history [A, B]: a replacement. The only thing that changed is what the owner said the key is.
    const own = split(await w.read({ tracking: true, lifetime: id => (id === "ses_a" ? missed(w, id, { keyId: other }) : w.lifetimes.get(id)) }))
    expect(own.scope).toBe("own")
    expect(own.tools.provisional.skill_loads).toBe(1)
  })

  test("a tracked Session with no usable active key, or one that contradicts its fresh fingerprint, fails that read; with tracking off the key is not asked", async () => {
    const broken: Array<[string, (w: World) => (id: string) => LifetimeInput | undefined]> = [
      ["no key", w => id => (id === "ses_a" ? missed(w, id, { keyId: null }) : w.lifetimes.get(id))],
      ["no key although the fresh fingerprint has one", w => id => (id === "ses_a" ? { ...w.lifetimes.get(id)!, keyId: null } : w.lifetimes.get(id))],
      ["malformed key", w => id => (id === "ses_a" ? { ...w.lifetimes.get(id)!, keyId: new Uint8Array(3) } : w.lifetimes.get(id))],
      ["key not the fresh fingerprint's", w => id => (id === "ses_a" ? { ...w.lifetimes.get(id)!, keyId: foreign(id, "x").keyId } : w.lifetimes.get(id))],
    ]
    for (const [name, make] of broken) {
      const w = world({ rows: FAMILY })
      w.load("ses_root", 2); w.load("ses_a", 1)
      const body = split(await w.read({ tracking: true, lifetime: make(w) }))
      expect([name, body.scope, body.tools.provisional.skill_loads]).toEqual([name, "own", 2]) // never joined, never a smaller family
      expect(w.reports.every(message => /^Family (traversal|statistics) read failed \([a-z]+\)$/.test(message))).toBe(true)
      expect(w.reports.join()).not.toMatch(/key|ses_/)
      const off = world({ rows: FAMILY })
      off.load("ses_root", 2); off.load("ses_a", 1)
      expect(counted(await off.read({ tracking: false, lifetime: id => (id === "ses_a" ? missed(off, id, { keyId: null }) : off.lifetimes.get(id)) })).scope).toBe("inclusive")
    }
  })
})

describe("the selected Session's own figures are read only under a valid active key, on every path", () => {
  const bad: Array<[string, (w: World, id: string) => LifetimeInput]> = [
    ["no key and no fresh fingerprint", (w, id) => ({ ...w.lifetimes.get(id)!, cur: null, keyId: null })],
    ["no key although the fresh fingerprint has one", (w, id) => ({ ...w.lifetimes.get(id)!, keyId: null })],
    ["malformed key", (w, id) => ({ ...w.lifetimes.get(id)!, keyId: new Uint8Array(3) })],
    ["a key that contradicts the fresh fingerprint", (w, id) => ({ ...w.lifetimes.get(id)!, keyId: foreign(id, "x").keyId })],
  ]
  /** The selected Session's own loads: some marked as the current lifetime (attributed under `cur`), one unmarked. */
  const seeded = (w: World) => { w.load("ses_root", 3, { mark: w.now("ses_root") }); w.load("ses_root", 1); w.load("ses_a", 1) }
  const fixed = (w: World) => w.reports.every(message => /^Family (traversal|statistics) read failed \([a-z]+\)$/.test(message))
  const brokenFamily = (w: World) => async (parent: string) => { if (parent === "ses_b") throw new Error("SECRET host failure"); return w.host.inventory.family(parent) }

  for (const [name, make] of bad) {
    test(`${name} at the selected Session is the unavailable answer: the combined read cannot qualify it and the own-only read does not release it`, async () => {
      const w = world({ rows: FAMILY })
      seeded(w)
      expect(await w.read({ tracking: true, lifetime: id => (id === "ses_root" ? make(w, id) : w.lifetimes.get(id)) })).toBeNull()
      expect(w.spy.rows).toEqual([]) // not one fact of any Session was read, so none can have been counted under the rejected fingerprint
      expect(fixed(w)).toBe(true)
      expect(w.reports.join()).not.toMatch(/key|ses_|SECRET/)
    })

    test(`${name} at the selected Session is the unavailable answer when the traversal fails independently, too`, async () => {
      const w = world({ rows: FAMILY })
      seeded(w)
      const body = await w.read({ tracking: true, family: brokenFamily(w), lifetime: id => (id === "ses_root" ? make(w, id) : w.lifetimes.get(id)) })
      expect(body).toBeNull()
      expect(w.spy.rows).toEqual([])
      expect(fixed(w)).toBe(true)
      expect(w.reports.join()).not.toMatch(/key|ses_|SECRET/)
    })
  }

  test("a valid selected Session keeps its own fallback, attributed under its fresh fingerprint, on both paths; with tracking off the key is not asked", async () => {
    // The settlement fails on a descendant (no lifetime for ses_a) and, separately, the traversal fails (ses_b's family cannot be read).
    for (const path of ["settlement", "traversal"] as const) {
      const w = world({ rows: FAMILY })
      seeded(w)
      const options = path === "settlement"
        ? { lifetime: (id: string) => (id === "ses_a" ? undefined : w.lifetimes.get(id)) }
        : { family: brokenFamily(w) }
      const body = split(await w.read({ tracking: true, ...options }))
      expect([path, body.scope, body.tools.attributed.skill_loads, body.tools.provisional.skill_loads]).toEqual([path, "own", 3, 1])
    }
    // A broken key at a DESCENDANT never touches the selected Session's own figures when that descendant is not the reason they are used.
    const w = world({ rows: FAMILY })
    seeded(w)
    const body = split(await w.read({ tracking: true, family: brokenFamily(w), lifetime: id => (id === "ses_a" ? { ...w.lifetimes.get(id)!, keyId: null } : w.lifetimes.get(id)) }))
    expect([body.scope, body.tools.attributed.skill_loads]).toEqual(["own", 3])
    const off = world({ rows: FAMILY })
    seeded(off)
    expect(counted(await off.read({ tracking: false, family: brokenFamily(off), lifetime: id => (id === "ses_root" ? { ...off.lifetimes.get(id)!, keyId: null } : off.lifetimes.get(id)) })).tools.skill_loads).toBe(5 - 1)
  })
})

describe("what is read inside a snapshot whose release fails is not released", () => {
  /** A lifetime callback that arms the failing release the first time the FINAL snapshot asks for one (the walk's pre-check never does). */
  const armed = (w: World, unusable?: string) => (id: string) => { w.release.next = true; return id === unusable ? undefined : w.lifetimes.get(id) }

  test("a combined answer that cannot be supported and whose snapshot closes is the selected Session's own; if the close fails it is the unavailable answer", async () => {
    // `ses_a` has no usable lifetime, so the settlement is unavailable and the selected Session's own figures are read in the same snapshot.
    const closed = world({ rows: FAMILY })
    closed.load("ses_root", 2); closed.load("ses_a", 1)
    const ok = counted(await closed.read({ lifetime: id => (id === "ses_a" ? undefined : closed.lifetimes.get(id)) }))
    expect([ok.scope, ok.tools.skill_loads]).toEqual(["own", 2]) // successful fallback keeps its semantics
    const failing = world({ rows: FAMILY })
    failing.load("ses_root", 2); failing.load("ses_a", 1)
    const body = await failing.read({ lifetime: armed(failing, "ses_a") })
    expect(failing.release.next).toBe(false) // the release really was attempted, and failed, in the snapshot that read the own figures
    expect(body).toBeNull()
    expect(failing.spy.rows.length).toBeGreaterThan(0) // the own figures WERE read: it is the close that makes them not an answer
    expect(failing.reports).toContain("Family traversal read failed (snapshot)")
    expect(JSON.stringify(failing.reports)).not.toMatch(/SECRET|release|ses_/)
  })

  test("a known replacement is unsupported-as-combined; the own figures are read in the same snapshot and are likewise lost with a failed close", async () => {
    for (const closes of [true, false]) {
      const w = world({ rows: FAMILY })
      w.load("ses_root", 1); w.load("ses_a", 1, { mark: w.old("ses_a") }); w.load("ses_a", 1, { mark: w.now("ses_a") })
      const body = await w.read({ tracking: true, lifetime: closes ? id => w.lifetimes.get(id) : armed(w) })
      if (closes) expect(split(body).scope).toBe("own")
      else expect(body).toBeNull()
    }
  })

  test("a settled answer is lost with a failed close too, and the selected Session's own figures are not offered in its place", async () => {
    const w = world({ rows: FAMILY })
    w.load("ses_root", 2); w.load("ses_a", 1)
    expect(await w.read({ lifetime: armed(w) })).toBeNull()
    expect(w.release.next).toBe(false)
  })

  test("a retry never carries an earlier snapshot's own figures: the opener clears them before it runs again", async () => {
    // Release fails once for the unavailable settlement; nothing retries inside the module, so a NEW request is a new walk and a new snapshot and sees a clean answer.
    const w = world({ rows: FAMILY })
    w.load("ses_root", 2); w.load("ses_a", 1)
    expect(await w.read({ lifetime: armed(w, "ses_a") })).toBeNull()
    const again = counted(await w.read({ lifetime: id => (id === "ses_a" ? undefined : w.lifetimes.get(id)) }))
    expect([again.scope, again.tools.skill_loads]).toEqual(["own", 2])
  })

  test("when the walk never settled, the selected Session's own snapshot is also lost with a failed close", async () => {
    const w = world({ rows: FAMILY })
    w.load("ses_root", 2); w.load("ses_a", 1)
    const family = async (parent: string) => { if (parent === "ses_b") throw new Error("host failure"); return w.host.inventory.family(parent) }
    expect(counted(await w.read({ family })).scope).toBe("own")
    expect(await w.read({ family, lifetime: armed(w) })).toBeNull()
    expect(w.release.next).toBe(false)
  })
})

describe("what an answer costs: the budget bounds the facts HELD, not the rows and marks READ", () => {
  test("rows of another lifetime are read and skipped for free: with B = 5 only 3 facts are held, and 43 ledger rows and 43 direct marks were read", async () => {
    const w = world({ rows: FAMILY, budget: 5 })
    w.load("ses_root", 40, { mark: w.old("ses_root") }); w.load("ses_root", 3, { mark: w.now("ses_root") })
    const body = split(await w.read({ tracking: true }))
    expect(body.scope).toBe("own") // [old, now]: a replacement, so the selected Session's own
    expect(body.tools.attributed.skill_loads).toBe(3) // held and counted: within B
    const read = w.spy.rows.reduce((sum, call) => sum + call.rows, 0)
    expect(read).toBe(43) // MEASURED: every row of the Session; skipped rows spend nothing, so this exceeds B + 1 = 6
    expect(read).toBeGreaterThan(5 + 1)
    expect(w.marks.direct).toEqual([43, 43]) // MEASURED: `qualify` read the history, then the own-only read read it again; nothing is cached
    expect(w.spy.rows.every(call => call.rows <= STATISTICS_PAGE)).toBe(true)
  })

  test("direct history is read once by `qualify` and once by `facts` for each counted Session; page marks are bounded by the page", async () => {
    const w = world({ rows: FAMILY })
    w.load("ses_root", 7, { mark: w.now("ses_root") }); w.load("ses_a", 3, { mark: w.now("ses_a") })
    const body = split(await w.read({ tracking: true }))
    expect(body.scope).toBe("inclusive")
    expect([...w.marks.direct].sort((a, b) => a - b)).toEqual([0, 0, 0, 0, 3, 3, 7, 7]) // four Sessions, two reads each (ses_b and ses_b1 have no marks)
    expect(Math.max(...w.marks.rows)).toBeLessThanOrEqual(2 * STATISTICS_PAGE)
    const off = world({ rows: FAMILY })
    off.load("ses_root", 7, { mark: off.now("ses_root") })
    counted(await off.read({ tracking: false }))
    expect([off.marks.direct, off.marks.rows]).toEqual([[], []]) // tracking off reads no mark at all
  })
})

// ADR-016: the pre-check and the final read are `Store.ownerRead`, and so is the selected Session's own read. The scenarios are the Confirmation's, run over a real WAL
// Store with a second connection as the writer. A read that is refused or dropped never yields a combined figure: the answer is the unavailable one, or the selected
// Session's own figures read whole in a snapshot of their own (a pre-check that was dropped chooses nothing, so the own read is what is left).
ownerReadScenarios("family statistics", (): OwnerFixture => {
  let hooked!: Hooked
  const w = world({ rows: FAMILY, adapter: raw => { hooked = hookedAdapter(raw); return hooked.shared } })
  const containment = spyContainment(w.store)
  w.load("ses_root", 2); w.load("ses_a", 1); w.load("ses_b", 2); w.load("ses_b1", 1)
  const own = 2
  return {
    file: w.file, hooked, store: w.store, containment,
    path: {
      run: () => w.read(),
      served: answer => { const body = counted(answer); expect([body.scope, body.tools.skill_loads]).toEqual(["inclusive", 6]) },
      refused: answer => { if (answer !== null) { const body = counted(answer); expect([body.scope, body.tools.skill_loads]).toEqual(["own", own]) } },
    },
    close: () => {}, // the file's own afterEach closes the connection and removes the directory
  }
})
