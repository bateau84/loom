import { Database } from "bun:sqlite"
import { afterEach, describe, expect, spyOn, test } from "bun:test"
import { STATISTICS_PAGE } from "../src/family-statistics.js"
import type { LookupRead, SharedReader } from "../src/placement-reader.js"
import { RetainedJournal } from "../src/retained-journal.js"
import { createRootsSourceBridge } from "../src/roots-source-bridge.js"
import { assertClassification } from "../src/semantic-reader.js"
import { installSessionMarkSchema, sessionKeyId, writeSessionMarks } from "../src/session-lifetime-marks.js"
import { captureFingerprint, createSessionRegistry, type Evidence, type ScopedSessionRegistry, type SessionRegistry } from "../src/session-registry.js"
import type { RootsSource } from "../src/session-roots-catalog.js"
import { createSessionStatisticsOwner, STATISTICS_CONTRACT_MESSAGE, STATISTICS_FAILED_MESSAGE, type StatisticsAnswer } from "../src/session-statistics-owner.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { Store } from "../src/store.js"
import { nativeSession, type NativeRow } from "./helpers/fake-native-inventory.js"
import { childRows, FAMILY, familyRows, fanOut, TRAVERSAL_ROOT, traversalRows } from "./helpers/family-fixtures.js"
import { familyHost, PROJECT, WORK } from "./helpers/family-host.js"
import { atReadPoint, readPoints, type Hooks } from "./helpers/owner-read-faults.js"
import { actor, at, iso, ledgerFile } from "./helpers/retained-owner.js"

// ARS-025 section 7 end to end through the statistics OWNER method (`createSessionStatisticsOwner`): one request, from a handle to the wire body, over the
// REAL native family inventory, the REAL roots source bridge (placement admission, F2 lookup, the one Store decision and its intervening-mark probe), the
// REAL Session reference registry, the REAL retained journal and private mark tables on a synthetic Loom Store, and the REAL walk, settlement and tally.
// Only what the host owns is injected: the native `session.list`/`get` rows, the owner's path check, and the placement reader's rows (a scripted
// `readLookup`: no host database is opened). No live database, key, route or plugin is touched.
//
// Every figure is compared with an oracle the test builds itself (what it wrote, or the journal's own per-Session read); the owner is never its own expectation.

const KEY = Uint8Array.from({ length: 32 }, (_, i) => i + 1)
const KEY_ID = sessionKeyId(KEY)
const OTHER_KEY = Uint8Array.from({ length: 32 }, (_, i) => 101 + i)
const CANARY = "SECRET_do_not_report_/home/secret/ses_leak"
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex")
const HEX64 = /[0-9a-f]{64}/g
const TITLE = "Atlas dashboard"
const created = (row: NativeRow) => row.created ?? 1
type Mark = NonNullable<Evidence>
const evidenceOf = (key: Uint8Array, id: string, slug: string, time: number): Mark => {
  const result = captureFingerprint(key, "slug", { id, slug, timeCreated: time })
  if (result === null) throw new Error("fixture: no fingerprint")
  return result
}

const opened: Array<() => void> = []
afterEach(() => { while (opened.length) opened.pop()!() })

type Options = {
  rows: NativeRow[]
  /** The owner's one decision. With it off the bridge has no key, so no Session has a fingerprint. */
  tracking?: boolean
  journalRows?: number
  budget?: number
  onRead?: (parent: string) => void | Promise<void>
  failRead?: ReadonlySet<string>
  /** Wraps the Store decision of the answer (a failing Store, a concurrent change). */
  decide?: (real: RootsSource["decide"]) => RootsSource["decide"]
  /** The decision the owner reports; defaults to the bridge's own key. */
  keyId?: Uint8Array
  /** Replaces the owner's decision read (a dependency that throws). */
  fingerprints?: () => { status: "on"; keyId: Uint8Array } | { status: "off" }
  /** The composition's `foreign` seam (ARD-022 decision 1): the Sessions the owner's path check refuses that it classifies `eligible-elsewhere`. Without it the owner is today's. */
  foreign?: ReadonlySet<string>
}

function world(options: Options) {
  const tracking = options.tracking ?? false
  const f = ledgerFile()
  const db = new Database(f.file)
  db.exec("PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL")
  const owner = sqliteConnection(db)
  // The statistics' own snapshots are `Store.ownerRead` (ADR-016): each opens `SAVEPOINT loom_owner_txn_<n>` on the Store's connection, so the Store is built over
  // a seam that counts exactly those: the walk's pre-check levels and the one final snapshot. Nested `loom_owner_read` savepoints are the journal's own and are not counted.
  const spy = { decide: 0, snapshots: [] as string[][], rows: [] as Array<{ boundary: number; rows: number }>, boundaries: 0, journalDecide: [] as number[], savepoints: 0 }
  /**
   * What the external connection does, chosen per test. `release`: while true the `RELEASE` of every owned read that has read figures fails, as an external SQLite failure at the end of the snapshot would.
   * `state`: what `inTransaction` says. `noRetire`: the adapter cannot be retired. `trace`: every statement of every reader of the shared connection (a state read is not one).
   * `hooks`: run before a statement reaches SQLite, so a second writer can commit at an exact read point.
   */
  const fault = { release: false, state: undefined as (() => boolean | undefined) | undefined, noRetire: false, trace: [] as string[], hooks: {} as Hooks }
  const seam = new Proxy(owner, {
    get(target, prop) {
      if (prop === "inTransaction" && fault.state) return fault.state()
      if (prop === "retire" && fault.noRetire) return undefined
      const value = Reflect.get(target, prop)
      if (typeof value !== "function") return value
      if (prop === "exec") return (sql: string) => {
        fault.trace.push(sql); fault.hooks.exec?.(sql)
        if (/^SAVEPOINT loom_owner_txn_\d+$/.test(sql)) spy.savepoints++
        if (fault.release && spy.rows.length > 0 && /^RELEASE loom_owner_txn_\d+$/.test(sql)) throw new Error(CANARY)
        return value.call(target, sql)
      }
      if (prop === "prepare") return (sql: string) => { fault.trace.push(sql); fault.hooks.prepare?.(sql); return value.call(target, sql) }
      return value.bind(target)
    },
  })
  const store = new Store(seam)
  expect(installSessionMarkSchema(owner)).toBe("intact")
  assertClassification(owner)
  assertClassification(seam) // The admission is per connection object, and every reader below goes through the seam.
  const journal = new RetainedJournal(store, seam, { rows: options.journalRows ?? 100_000, page: STATISTICS_PAGE })
  const abort = new AbortController()

  // The placement reader's rows, scripted per Session. A refused Session has a workspace; an absent one has no row for the lookup to find.
  const script = {
    slug: (id: string): string | null => `slug-${id}`,
    mismatch: new Set<string>(),
    refused: new Set<string>(),
    unavailableFor: new Set<string>(),
    calls: [] as string[][],
    reads: [] as string[][],
    state: "ready" as "ready" | "latched",
    /** What the reader says of the nth reading of one Session in this world (1 is the first), over the fields above: a Session read twice can say two things. */
    rule: undefined as ((id: string, nth: number) => Partial<{ slug: string | null; mismatch: boolean; refused: boolean }> | undefined) | undefined,
  }
  const readings = new Map<string, number>()
  // The native records the bridge was last asked about: what the host's database row would echo, for the placement-only `read(ids)` that has no record of its own.
  const natives = new Map<string, Record<string, unknown>>()
  const reader: Pick<SharedReader, "read" | "readLookup" | "state"> = {
    state: () => script.state,
    // `calls` is every snapshot the reader took; `reads` is the subset taken by the placement-only operation (no key lent), `lookups` the rest.
    read: ids => {
      script.reads.push([...ids])
      return reader.readLookup({ kind: "ordinary", sessions: ids.map(id => natives.get(id)!) }, PROJECT).placement
    },
    readLookup(request): LookupRead {
      if (request.kind !== "ordinary") throw new Error("the statistics ask only ordinary lookups")
      const ids = request.sessions.map(record => record.id as string)
      script.calls.push(ids)
      const rules = new Map(ids.map(id => { const nth = (readings.get(id) ?? 0) + 1; readings.set(id, nth); return [id, script.rule?.(id, nth)] as const }))
      if (ids.some(id => script.unavailableFor.has(id))) return { placement: { available: false, reason: "busy", latched: false, evidence: {} }, lookup: { available: false, reason: "placement-unavailable" } }
      const rows = request.sessions.map(record => ({
        id: record.id as string, projectID: PROJECT, workspaceType: script.refused.has(record.id as string) || rules.get(record.id as string)?.refused ? "text" : "null",
        directory: (record.location as { directory: string }).directory, timeUpdated: (record.time as { updated: number }).updated,
      }))
      const results = new Map<string, { state: "slug"; slug: string } | { state: "mismatch" }>()
      for (const id of ids) {
        const rule = rules.get(id)
        if (script.mismatch.has(id) || rule?.mismatch) results.set(id, { state: "mismatch" })
        else { const slug = rule !== undefined && "slug" in rule ? rule.slug! : script.slug(id); if (slug !== null) results.set(id, { state: "slug", slug }) }
      }
      return { placement: { available: true, rows, evidence: {} }, lookup: { available: true, results } }
    },
  }
  const bridge = createRootsSourceBridge({ reader: () => reader, projectID: PROJECT, key: () => (tracking ? KEY : null), store: seam, contain: () => store.containUnclosedTransaction() })
  const source: RootsSource = {
    snapshot: records => { spy.snapshots.push(records.map(record => record.id as string)); for (const record of records) natives.set(record.id as string, record); return bridge.source.snapshot(records) },
    decide: run => { spy.decide++; return (options.decide ? options.decide(bridge.source.decide) : bridge.source.decide)(run) },
  }

  const issued = { handles: new Set<string>(), answers: 0 }
  const base = createSessionRegistry({ signal: abort.signal, ledgerBoundary: bridge.ledgerBoundary })
  /** Where `current` was asked: whether the Loom connection was inside a read snapshot (the final one) at that moment. */
  const guard: boolean[] = []
  const registry: SessionRegistry = {
    ...base,
    current(handle) { guard.push(owner.inTransaction === true); return base.current(handle) },
    observe() { events.push("observe"); return base.observe() },
    issueAnswer(input) {
      const outcome = base.issueAnswer(input)
      issued.answers++
      if (outcome.kind === "issued") for (const result of outcome.byId.values()) if (result.kind === "issued") issued.handles.add(result.handle)
      return outcome
    },
  }

  /** The order of observations and native reads, to show that each observation is taken before the read it belongs to (ARS-024 I3a). */
  const events: string[] = []
  const host = familyHost(options.rows, { onRead: async parent => { events.push(`list:${parent}`); await options.onRead?.(parent) }, ...(options.failRead ? { failRead: options.failRead } : {}) })
  const gets: string[] = []
  const getFails = new Set<string>()
  /** What a rejected `get` rejects with, by Session (the default is an error that holds native text). */
  const getRejections = new Map<string, unknown>()
  const get = async (id: string) => {
    gets.push(id); events.push(`get:${id}`)
    away.onGet?.(id)
    if (getRejections.has(id)) throw getRejections.get(id)
    if (getFails.has(id)) throw new Error(CANARY)
    const row = options.rows.find(candidate => candidate.id === id)
    if (!row) throw new Error("not found")
    const native = nativeSession(row, id === FAMILY.root || id === "ses_root" ? TITLE : `Child ${id}`)
    return { ...native, projectID: PROJECT, location: { directory: WORK }, time: { ...native.time, updated: 100 } }
  }
  const reports: string[] = []
  /** The reporter itself fails: on its next call only, or on every call. `reports` lists every call, thrown or not. */
  const reporter = { throws: undefined as "once" | "always" | undefined }
  const spied = {
    ledgerBoundary: () => { spy.boundaries++; return journal.ledgerBoundary() },
    decide: (session: string, boundary: number) => { spy.journalDecide.push(boundary); return journal.decide(session, boundary) },
    statisticRows: (...args: Parameters<RetainedJournal["statisticRows"]>) => {
      const rows = journal.statisticRows(...args)
      spy.rows.push({ boundary: args[1], rows: rows.length })
      return rows
    },
    statisticStarts: (...args: Parameters<RetainedJournal["statisticStarts"]>) => journal.statisticStarts(...args),
  }
  const away = { verdicts: [] as string[], scoped: [] as string[][], verdictThrows: false, afterIssue: undefined as (() => void) | undefined, onGet: undefined as ((id: string) => void) | undefined }
  const foreignDeps = options.foreign === undefined ? {} : {
    registry: { ...registry, issueScopedAnswer: (input: Parameters<ScopedSessionRegistry["issueScopedAnswer"]>[0]) => {
      away.scoped.push(input.reads.map(read => `${read.id}:${read.scope}`)); const outcome = base.issueScopedAnswer(input); away.afterIssue?.(); return outcome } },
    foreign: { verdict: (read: { record: Readonly<Record<string, unknown>> }) => {
      away.verdicts.push(read.record.id as string)
      if (away.verdictThrows) throw new Error(CANARY)
      return options.foreign!.has(read.record.id as string) ? "eligible-elsewhere" as const : "refused" as const } },
  }
  /** Every family read the owner made, as `[parent, project]`: the project is what the OWNER passed (ARD-022 decision 4), `undefined` when it passed none. */
  const familyReads: Array<[string, string | undefined]> = []
  const inventory: typeof host.inventory = { ...host.inventory, family: (parent, project) => { familyReads.push([parent, project]); return host.inventory.family(parent, project) } }
  const stats = createSessionStatisticsOwner({
    registry, inventory, get, isLocal: async session => session.local === true, source, journal: spied, db: seam, store,
    ...(options.budget === undefined ? {} : { budget: options.budget }),
    fingerprints: options.fingerprints ?? (() => (tracking ? { status: "on", keyId: options.keyId ?? KEY_ID } : { status: "off" })),
    report: message => {
      reports.push(message)
      const throws = reporter.throws
      if (throws === "once") reporter.throws = undefined
      if (throws !== undefined) throw new Error(CANARY)
    },
    ...foreignDeps,
  } as Parameters<typeof createSessionStatisticsOwner>[0])

  const writerDb = new Database(f.file)
  const writer = new Store(sqliteConnection(writerDb))
  opened.push(() => { abort.abort(); writerDb.close(true); db.close(true); f.done() })

  let clock = 0
  const time = () => iso(clock += 1)
  const seqOf = (id: string) => (db.query("SELECT seq FROM ledger WHERE id=?").get(id) as { seq: number }).seq
  const mark = (recordId: string, session: string, by: Mark) => {
    const written = writeSessionMarks(owner, [{ subject: "ledger", subjectId: seqOf(recordId), role: "author", sessionId: session, fp: by.fp, keyId: by.keyId, kind: "direct", basis: "none" }])
    expect(written.status).toBe("written")
  }
  const ledgerIds: string[] = []

  const w = {
    familyReads, db, owner, store, writer, journal, host, reports, reporter, spy, fault, script, registry, issued, guard, events, gets, getFails, getRejections, abort, bridge, stats, ledgerIds,
    /** The fingerprint a tracked Session has now: what the placement reader's slug and the native creation time give. */
    now: (id: string): Mark => evidenceOf(KEY, id, `slug-${id}`, created(options.rows.find(row => row.id === id)!)),
    old: (id: string): Mark => evidenceOf(KEY, id, `old-${id}`, created(options.rows.find(row => row.id === id)!)),
    /** `count` skill-load receipts, optionally under a recorded Action and task, each with the given direct author mark. */
    load(session: string, count = 1, o: { agent?: string; by?: Store; focus?: { action_id: string; node_id?: string }; skill?: string; mark?: Mark } = {}) {
      for (let i = 0; i < count; i++) {
        const recorded = at(time(), () => (o.by ?? store).observe(actor(session, o.agent ?? "worker"), o.focus, { phase: "skill-load-result", skill_id: o.skill ?? "review" }))
        ledgerIds.push(recorded.id)
        if (o.mark) mark(recorded.id, session, o.mark)
      }
    },
    /** A finished tool call: a start and its finish. `tool: "task"` stands for a dispatch call. */
    call(session: string, key: string, o: { agent?: string; tool?: string; status?: "completed" | "error" } = {}) {
      const agent = o.agent ?? "worker", tool = o.tool ?? "bash"
      const common = { tool, message_id: "msg", call_id: key, correlation_key: "key-" + key, observer_epoch: "epoch", input_digest: "d".repeat(64) }
      const start = at(time(), () => store.startObservation(actor(session, agent), { phase: "started", ...common, capture_gap: false }))
      const finish = at(time(), () => store.finishObservation(actor(session, agent), { phase: "finished", ...common, result_digest: "r".repeat(64), status: o.status ?? "completed" }, true, true))
      ledgerIds.push(start.id); if (finish) ledgerIds.push(finish.id)
    },
    action(title: string) { return store.create(title, "goal", actor(FAMILY.root, "worker")) },
    /** A ledger row of `session` carrying a direct author mark of another fingerprint: what the real mark path writes when a Session's identity changed. */
    contrary(session: string, by: Mark) {
      const recorded = at(time(), () => store.observe(actor(session, "worker"), undefined, { phase: "skill-load-result", skill_id: "review" }))
      ledgerIds.push(recorded.id)
      mark(recorded.id, session, by)
    },
    /** The handle an earlier answer of another route gave the page for `id`: a real issuance through the real bridge, with its own observation. */
    handleOf(id: string): string {
      const row = options.rows.find(candidate => candidate.id === id)!
      const observation = registry.observe()
      const slug = script.slug(id)
      const cur = tracking && slug !== null ? evidenceOf(KEY, id, slug, created(row)) : null
      const outcome = bridge.source.decide(({ hPost, marksSince }) => registry.issueAnswer({ reads: [{ id, created: created(row), cur, lookup: slug === null ? "absent" : "slug", observation }], hPost, marksSince }))
      const result = outcome.kind === "issued" ? outcome.byId.get(id) : undefined
      if (result?.kind !== "issued") throw new Error("fixture: the registry did not issue")
      return result.handle
    },
    /** The handle the rail issues for `id` when it lists a Session from another directory: a scoped `eligible-elsewhere` read by the real registry and bridge. */
    handleElsewhere(id: string): string {
      const row = options.rows.find(candidate => candidate.id === id)!
      const observation = registry.observe()
      const outcome = bridge.source.decide(({ hPost, marksSince }) => base.issueScopedAnswer({ reads: [{ id, created: created(row), cur: null, lookup: "absent", observation, scope: "eligible-elsewhere" }], hPost, marksSince }))
      const result = outcome.kind === "issued" ? outcome.byId.get(id) : undefined
      if (result?.kind !== "issued") throw new Error("fixture: the registry did not issue")
      return result.handle
    },
    away,
    /** The answer the owner handed to `send`. The owner must call `send` exactly once, and `read` must not settle before it did. */
    read: async (handle: unknown): Promise<StatisticsAnswer> => {
      const sent: StatisticsAnswer[] = []
      await stats.read({ handle }, answer => { sent.push(answer) })
      if (sent.length !== 1) throw new Error(`the owner called send ${sent.length} times`)
      return sent[0]!
    },
  }
  return w
}
type World = ReturnType<typeof world>

/** The `recorded` (tracking off) block of an ok answer, or a failure of the test. */
function counted(answer: StatisticsAnswer) {
  if (answer.status !== "ok") throw new Error(`expected an ok answer, got ${answer.status}`)
  const { body } = answer
  if (body.tools.state !== "counted" || body.team.state !== "counted" || !("recorded" in body.tools) || !("recorded" in body.team)) throw new Error("expected counted, unsplit figures")
  return { body, scope: body.scope, tools: body.tools.recorded, team: body.team.recorded }
}
/** Both partitions of a tracked ok answer. */
function split(answer: StatisticsAnswer) {
  if (answer.status !== "ok") throw new Error(`expected an ok answer, got ${answer.status}`)
  const { body } = answer
  if (body.tools.state !== "counted" || body.team.state !== "counted" || !("attributed" in body.tools) || !("attributed" in body.team)) throw new Error("expected counted, split figures")
  return { body, scope: body.scope, tools: { attributed: body.tools.attributed, provisional: body.tools.provisional }, team: { attributed: body.team.attributed, provisional: body.team.provisional } }
}
const UNAVAILABLE: StatisticsAnswer = { status: "unavailable" }

describe("one request, from a handle to the wire body, over the real components", () => {
  /** The named family with facts: counted members root 2 + empty 0 + reused 2 + kid 1 + grandA 2 + grandB 1 = 8 loads; the cut Session and its child are not counted. */
  function famous(options: Partial<Options> = {}) {
    const w = world({ rows: familyRows(), ...options })
    const tracked = options.tracking === true
    const marked = (id: string) => (tracked ? { mark: w.now(id) } : {})
    const cache = w.action("Cache")
    w.load(FAMILY.root, 2, { agent: "reviewer", focus: { action_id: cache.id, node_id: "t1" }, ...marked(FAMILY.root) })
    w.load(FAMILY.reused, 2, marked(FAMILY.reused)); w.load(FAMILY.kid, 1, marked(FAMILY.kid))
    w.load(FAMILY.grandA, 2, marked(FAMILY.grandA)); w.load(FAMILY.grandB, 1, marked(FAMILY.grandB))
    w.load(FAMILY.cut, 4); w.load(FAMILY.cutKid, 4) // refused at row level: nothing of theirs is counted, and nothing bridges the cut Session
    w.call(FAMILY.root, "d1", { tool: "task" }); w.call(FAMILY.root, "d2", { tool: "task" }) // two dispatches name the one reused child
    w.call(FAMILY.grandA, "k1", { tool: "skill", status: "error" })
    return { w, cache }
  }

  test("every contributor's every fact is counted once, equals the journal's own per-Session read, and the body is exactly ARS-025 section 7", async () => {
    const { w } = famous()
    const handle = w.handleOf(FAMILY.root)
    const answer = await w.read(handle)
    const { body, scope, tools, team } = counted(answer)
    expect(scope).toBe("inclusive")
    expect(body.tracking).toBe(false)
    // The closed key sets, in order: the Session identity, then the component's figures.
    expect(Object.keys(body)).toEqual(["session", "scope", "tracking", "tools", "team"])
    expect(Object.keys(body.session)).toEqual(["handle", "title"])
    expect(body.session).toEqual({ handle, title: TITLE })
    // The oracle: ARS-020's own per-Session read over the six Sessions the walk counts (cut and its child are outside; empty has no facts).
    const members = [FAMILY.root, FAMILY.empty, FAMILY.reused, FAMILY.kid, FAMILY.grandA, FAMILY.grandB]
    const read = w.journal.skillStatistics({ members, boundary: w.journal.ledgerBoundary(), issue: () => true })
    if (read.status !== "available") throw new Error("oracle unavailable")
    const oracle = read.members.flatMap(member => (member.counted ? [member] : []))
    expect(tools.skill_loads).toBe(oracle.reduce((sum, member) => sum + (member.skill_loads ?? 0), 0))
    expect(tools.tool_calls_recorded).toBe(oracle.reduce((sum, member) => sum + member.tool_calls_recorded, 0))
    expect(tools.skill_loads).toBe(8) // 2 + 2 + 1 + 2 + 1, once each; a dispatch that names the reused child twice adds calls, never loads
    expect(tools.tool_calls_recorded).toBe(3) // two dispatch calls and one skill call, each finished once
    expect(tools.skill_tool_calls).toEqual({ completed: 0, error: 1 })
    expect(tools.by_skill.reduce((sum, row) => sum + row.count, 0)).toBe(8)
    expect(tools.by_agent).toEqual([{ agent: "reviewer", count: 2, content_check: expect.any(Object) }, { agent: "worker", count: 6, content_check: expect.any(Object) }])
    // The recorded task node ID is the one allowed ID (as today's statistics send it); the Action is shown by title, never by ID.
    const cached = tools.by_work.filter(row => row.work !== null)
    expect(cached).toHaveLength(1)
    expect(cached[0]!.work).toEqual({ action: "Cache", task: "t1" })
    expect(team.entries).toBe(8 + 3 * 2) // 8 loads and the 3 calls' starts and finishes
    expect(team.by_agent.reduce((sum, row) => sum + row.entries, 0)).toBe(team.entries)
    expect(w.reports).toEqual([])
  })

  test("the wire carries no private identifier: no native ID, record ID, fingerprint, key, Action ID or any handle but the Session's own", async () => {
    const { w, cache } = famous({ tracking: true })
    const handle = w.handleOf(FAMILY.root)
    const answer = await w.read(handle)
    split(answer)
    const text = JSON.stringify(answer)
    expect(w.issued.handles.size).toBeGreaterThan(1) // the descendants have generations; their handles never leave the owner
    for (const other of w.issued.handles) if (other !== handle) expect(text).not.toContain(other)
    expect([...text.matchAll(HEX64)].map(match => match[0])).toEqual([handle])
    for (const id of Object.values(FAMILY)) expect(text).not.toContain(id)
    for (const secret of [cache.id, hex(KEY), hex(KEY_ID), hex(w.now(FAMILY.root).fp), hex(w.now(FAMILY.kid).fp), ...w.ledgerIds]) expect(text).not.toContain(secret)
    expect(text).toContain('"task":"t1"')
  })

  test("a repeated visit allocates nothing: the same generations answer again, and no handle but the Session's is released", async () => {
    const { w } = famous()
    const handle = w.handleOf(FAMILY.root)
    const first = await w.read(handle)
    const size = w.registry.size(), handles = new Set(w.issued.handles)
    const second = await w.read(handle)
    expect(second).toEqual(first)
    expect(w.registry.size()).toEqual(size) // one entry per ID and per generation, never per visit
    expect(size).toEqual({ ids: 6, generations: 6 }) // X and exactly the five descendants the walk read; the cut Session and its child were never admitted
    expect(w.issued.handles).toEqual(handles)
  })

  test("the answer takes ONE Store decision for the issuance and reads every fact at ONE boundary, in a snapshot opened once", async () => {
    const { w } = famous()
    const handle = w.handleOf(FAMILY.root)
    const decided = w.spy.decide
    const answered = w.issued.answers
    await w.read(handle)
    expect(w.spy.decide - decided).toBe(1) // X and every descendant in one issuance
    expect(w.issued.answers - answered).toBe(1)
    const boundary = w.spy.rows[0]!.boundary
    expect(new Set(w.spy.rows.map(call => call.boundary))).toEqual(new Set([boundary])) // no second snapshot for facts
    // B1 is decided for each member once in the walk's pre-check levels and once, all at that one boundary, in the final snapshot: the last six decisions.
    expect(w.spy.journalDecide.slice(-6).every(at => at === boundary)).toBe(true)
  })
})

describe("the family walk's bounds, placement and exclusions", () => {
  test("51 children: placed in snapshots of 50 and 1, each acquired after the native read, all counted, and one issuance covers all", async () => {
    const rows: NativeRow[] = [{ id: "ses_root" }, ...childRows("ses_root", 51)]
    const w = world({ rows })
    w.load("ses_root", 1)
    for (const row of rows.slice(1)) w.load(row.id, 2)
    const handle = w.handleOf("ses_root")
    w.script.calls.length = 0; w.spy.snapshots.length = 0
    const answered = w.issued.answers
    const { tools, scope } = counted(await w.read(handle))
    expect(scope).toBe("inclusive")
    expect(tools.skill_loads).toBe(1 + 51 * 2)
    // X alone, then the children in two snapshots; every child's own empty family asks the source once more (a source that cannot answer is not an empty family).
    expect(w.spy.snapshots.slice(0, 3).map(ids => ids.length)).toEqual([1, 50, 1])
    expect(w.script.calls.map(ids => ids.length)).toEqual([1, 50, 1])
    expect(w.issued.answers - answered).toBe(1)
    expect(w.registry.size().ids).toBe(52)
    expect(w.reports).toEqual([])
  })

  test("each observation is taken before the native read it belongs to: X's before its get, and one before every family read", async () => {
    const w = world({ rows: familyRows() })
    w.load(FAMILY.root, 1)
    const handle = w.handleOf(FAMILY.root)
    w.events.length = 0
    expect((await w.read(handle)).status).toBe("ok")
    expect(w.events.slice(0, 2)).toEqual(["observe", `get:${FAMILY.root}`])
    const reads = w.events.flatMap((event, at) => (event.startsWith("list:") ? [at] : []))
    expect(reads).toHaveLength(6) // root, empty, reused, kid, grandA, grandB: each family is read once
    for (const at of reads) expect(w.events[at - 1]).toBe("observe")
  })

  test("an empty family still asks the placement source: a source that cannot answer is not a confirmed empty family", async () => {
    const w = world({ rows: familyRows(), onRead: parent => { if (parent === FAMILY.grandA) w.script.state = "latched" } })
    w.load(FAMILY.root, 2); w.load(FAMILY.grandA, 3)
    const { tools, scope } = counted(await w.read(w.handleOf(FAMILY.root)))
    expect(scope).toBe("own") // grandA has no children: its family read is empty, and the latched source cannot confirm that
    expect(tools.skill_loads).toBe(2)
  })

  test("a child that placement refuses is neither counted nor read nor issued, and its subtree goes with it", async () => {
    const w = world({ rows: familyRows() })
    w.load(FAMILY.root, 1); w.load(FAMILY.kid, 5); w.load(FAMILY.grandA, 5); w.load(FAMILY.reused, 2)
    w.script.refused.add(FAMILY.kid) // it has a workspace in the host's database: not this site's Session (ADR-011)
    const handle = w.handleOf(FAMILY.root)
    const { tools, scope } = counted(await w.read(handle))
    expect(scope).toBe("inclusive")
    expect(tools.skill_loads).toBe(3) // root and reused
    expect(w.host.reads).not.toContain(FAMILY.kid)
    expect(w.registry.size().ids).toBe(3) // root, empty, reused
  })

  test("nested, reused, empty and excluded contributors: the empty one counts nothing, the cut one and its child are never read, and nothing bridges them", async () => {
    const w = world({ rows: familyRows() })
    w.load(FAMILY.kid, 1); w.load(FAMILY.grandA, 1); w.load(FAMILY.cutKid, 9)
    const { tools } = counted(await w.read(w.handleOf(FAMILY.root)))
    expect(tools.skill_loads).toBe(2)
    expect(w.host.reads).not.toContain(FAMILY.cut) // refused by the owner's path check inside the inventory: its family is never read
    expect(w.host.reads).not.toContain(FAMILY.cutKid)
    expect(w.reports).toEqual([])
  })

  test("a Session over the journal's row bound is refused, takes its subtree with it, and is never issued a lifetime", async () => {
    const w = world({ rows: familyRows(), journalRows: 4 })
    w.load(FAMILY.root, 2); w.load(FAMILY.reused, 1); w.load(FAMILY.kid, 5); w.load(FAMILY.grandA, 1)
    const { tools, scope } = counted(await w.read(w.handleOf(FAMILY.root)))
    expect(scope).toBe("inclusive")
    expect(tools.skill_loads).toBe(3) // root and reused only: kid is refused at the pre-check, so its children were never reached
    expect(w.registry.size().ids).toBe(3) // root, empty and reused; kid and below were never read, so nothing was issued for them
    expect(w.reports).toEqual([])
  })

  // About 4 s of the 4-5 s this takes is the fixture (502 Sessions with a skill load each); the walk itself takes about 0.3 s. That is
  // close to the runner's 5 s default, so a loaded runner can exceed it. The deadline is a hang detector with room for one (20 s, about four times
  // the slowest run seen), not a performance bound; the 501 children are not scaled down.
  test("N_max: 501 children read 500, the unread one allocates nothing, and the figure stays a subtotal", async () => {
    const rows: NativeRow[] = [{ id: "ses_root" }, ...childRows("ses_root", 501)]
    const w = world({ rows })
    w.load("ses_root", 1); for (const row of rows.slice(1)) w.load(row.id, 1)
    const answer = counted(await w.read(w.handleOf("ses_root")))
    expect(answer.scope).toBe("inclusive")
    expect(answer.tools.skill_loads).toBe(1 + 500) // the 501st is not read and not counted
    expect(w.registry.size().ids).toBe(501) // root and the 500 read members
    expect(w.reports).toEqual([])
  }, 20000)

  test("Family A: more than 2,000 raw rows at the selected Session gives its own figures, with no descendant issued and no cause on the wire", async () => {
    const rows = fanOut("ses_root", 2001, 1)
    const w = world({ rows })
    w.load("ses_root", 3); w.load(rows[2]!.id, 4)
    const answer = counted(await w.read(w.handleOf("ses_root")))
    expect(answer.scope).toBe("own")
    expect(answer.tools.skill_loads).toBe(3)
    expect(w.registry.size().ids).toBe(1)
    expect(JSON.stringify(answer.body)).not.toMatch(/2001|2000|limit|over/i)
  })

  test("R_max: more than 20,000 raw rows across one walk gives the selected Session's own figures, and nothing below the first levels is issued", async () => {
    const rows = traversalRows(20_001)
    const w = world({ rows })
    w.load(TRAVERSAL_ROOT, 3)
    const answer = counted(await w.read(w.handleOf(TRAVERSAL_ROOT)))
    expect(answer.scope).toBe("own")
    expect(answer.tools.skill_loads).toBe(3)
    expect(w.registry.size().ids).toBe(1) // an unavailable walk issues only the selected Session
    expect(w.reports).toEqual([])
  })

  test("a budget filled exactly by the first Session counts it and omits the rest as a subtotal", async () => {
    const w = world({ rows: familyRows(), budget: 2 })
    w.load(FAMILY.root, 2); w.load(FAMILY.kid, 3)
    const { tools, scope } = counted(await w.read(w.handleOf(FAMILY.root)))
    expect(scope).toBe("inclusive")
    expect(tools.skill_loads).toBe(2) // the selected Session fits; the next Session does not fit and is the first omission
  })
})

describe("attribution marks keep their partitions apart from scope", () => {
  test("a known replacement at a member (direct history [old, now]) gives the selected Session's own figures, still split by attribution, and none of the old lifetime's facts", async () => {
    const w = world({ rows: familyRows(), tracking: true })
    w.load(FAMILY.root, 2, { mark: w.now(FAMILY.root) }); w.load(FAMILY.root, 1)
    w.load(FAMILY.kid, 1, { mark: w.now(FAMILY.kid) }); w.load(FAMILY.kid, 4, { mark: w.old(FAMILY.kid) }) // the old lifetime's facts of an ID are not this lifetime's
    // The old mark makes the kid's direct history [old, now]: a KNOWN replacement. Drop it again to look at attribution alone.
    const answer = await w.read(w.handleOf(FAMILY.root))
    expect(answer).toEqual({ status: "ok", body: expect.objectContaining({ scope: "own" }) }) // a known replacement at a member: the selected Session's own figures
    const own = split(answer)
    expect(own.tools.attributed.skill_loads + own.tools.provisional.skill_loads).toBe(3)
    expect([own.tools.attributed.skill_loads, own.tools.provisional.skill_loads]).toEqual([2, 1])
    expect(own.body.tracking).toBe(true)
  })

  test("tracking on, no replacement: attributed and provisional reconcile with the unsplit count of the same facts", async () => {
    const tracked = world({ rows: familyRows(), tracking: true })
    const plain = world({ rows: familyRows() })
    for (const w of [tracked, plain]) {
      const marked = (id: string) => (w === tracked ? { mark: w.now(id) } : {})
      w.load(FAMILY.root, 2, marked(FAMILY.root)); w.load(FAMILY.root, 1)
      w.load(FAMILY.kid, 1, marked(FAMILY.kid)); w.load(FAMILY.grandB, 2)
    }
    const both = split(await tracked.read(tracked.handleOf(FAMILY.root)))
    const unsplit = counted(await plain.read(plain.handleOf(FAMILY.root)))
    expect(both.scope).toBe("inclusive")
    expect([both.tools.attributed.skill_loads, both.tools.provisional.skill_loads]).toEqual([3, 3])
    expect(both.tools.attributed.skill_loads + both.tools.provisional.skill_loads).toBe(unsplit.tools.skill_loads)
    expect(both.team.attributed.entries + both.team.provisional.entries).toBe(unsplit.team.entries)
  })

  test("a contrary mark committed after the handle's baseline supersedes it: changed, with no figure read and no handle", async () => {
    const w = world({ rows: familyRows(), tracking: true })
    w.load(FAMILY.root, 2, { mark: w.now(FAMILY.root) })
    const handle = w.handleOf(FAMILY.root)
    const opens = w.spy.savepoints
    expect((await w.read(handle)).status).toBe("ok")
    const perAnswer = w.spy.savepoints - opens // the walk's pre-check levels, and the one final snapshot
    const before = new Set(w.issued.handles)
    w.contrary(FAMILY.root, w.old(FAMILY.root)) // a direct author mark of another fingerprint, after the baseline: the real Store probe finds it
    w.spy.rows.length = 0
    const openedBefore = w.spy.savepoints
    const answer = await w.read(handle)
    expect(w.spy.savepoints - openedBefore).toBe(perAnswer - 1) // the same walk, and no final snapshot: nothing of the new lifetime is read under the old handle
    expect(answer).toEqual({ status: "changed" })
    expect(JSON.stringify(answer)).not.toMatch(HEX64)
    expect(w.spy.rows).toEqual([]) // no fact of the new lifetime is read under the old handle
    const fresh = [...w.issued.handles].filter(h => !before.has(h))
    expect(fresh).toHaveLength(1) // the one generation the supersession made; it is released only by a later answer
    // The old handle answers "changed" again, and the new generation's handle answers with its own lifetime's figures.
    expect(await w.read(handle)).toEqual({ status: "changed" })
  })
})

describe("repeated admitted readings of one Session are judged together (ARS-024 I3b), whatever became of the walk", () => {
  const X = FAMILY.root, A = "ses_a", B = "ses_b", C = "ses_c"
  /** X again under its own child A: a second arrival that withholds the descendants, after the second reading of X was admitted. `created` is that reading's. */
  const loop = (created: number): NativeRow[] => [{ id: X }, { id: A, parentID: X, created: 10 }, { id: X, parentID: A, created }]
  const deep = (created: number): NativeRow[] => [{ id: X }, { id: A, parentID: X, created: 10 }, { id: B, parentID: A, created: 20 }, { id: X, parentID: B, created }]
  /** X under two children, A and B (`swap` reverses which is read first), each with its own creation time for X. */
  const twice = (a: number, b: number, swap = false): NativeRow[] => [{ id: X }, { id: A, parentID: X, created: swap ? 20 : 10 }, { id: X, parentID: A, created: a },
    { id: B, parentID: X, created: swap ? 10 : 20 }, { id: X, parentID: B, created: b }]
  /** The walk fails (C's family cannot be read) AFTER A's family named X again: the failed traversal still owes the registry that reading. */
  const failing = (created: number): NativeRow[] => [{ id: X }, { id: A, parentID: X, created: 10 }, { id: C, parentID: X, created: 30 }, { id: X, parentID: A, created }]

  async function attempt(rows: NativeRow[], options: Partial<Options> = {}, arrange: (w: World) => void = () => {}) {
    const w = world({ rows, tracking: true, ...options })
    w.load(X, 1); w.load(A, 4)
    const handle = w.handleOf(X)
    arrange(w)
    const before = { size: w.registry.size(), handles: new Set(w.issued.handles) }
    const answer = await w.read(handle)
    return { w, answer, before }
  }
  /** Nothing was issued: the registry is exactly what it was, and no fact of any Session was read. */
  const issuedNothing = ({ w, before }: Awaited<ReturnType<typeof attempt>>) => {
    expect(w.registry.size()).toEqual(before.size)
    expect(w.issued.handles).toEqual(before.handles)
    expect(w.spy.rows).toEqual([])
  }
  /** The selected Session's own figures: its one load, no descendant, and only X ever issued (no control for the unrelated descendant A). */
  const ownOnly = ({ w, answer }: Awaited<ReturnType<typeof attempt>>) => {
    const { scope, tools } = split(answer)
    expect(scope).toBe("own")
    expect(tools.attributed.skill_loads + tools.provisional.skill_loads).toBe(1)
    expect(w.registry.size()).toEqual({ ids: 1, generations: 1 })
  }

  test("the same reading again is no conflict: X's own figures answer, and no unrelated descendant is issued", async () => {
    for (const rows of [loop(1), deep(1), twice(1, 1), twice(1, 1, true)]) ownOnly(await attempt(rows))
  })

  test("a second reading with another creation time is a conflict: unavailable, nothing issued, no fact read", async () => {
    for (const [name, rows] of [["X under A", loop(2)], ["X under B under A", deep(2)], ["second of two", twice(1, 2)], ["first of two", twice(2, 1)], ["both", twice(2, 2)], ["both, swapped", twice(2, 3, true)]] as const) {
      const run = await attempt(rows)
      expect(run.answer, name).toEqual(UNAVAILABLE)
      issuedNothing(run)
      expect(run.w.reports, name).toEqual([STATISTICS_FAILED_MESSAGE])
    }
  })

  test("a second reading under another fingerprint is a conflict: unavailable, nothing issued, no fact read", async () => {
    const run = await attempt(loop(1), {}, w => { w.script.rule = (id, nth) => (id === X && nth === 2 ? { slug: "another-slug" } : undefined) })
    expect(run.answer).toEqual(UNAVAILABLE)
    issuedNothing(run)
    expect(run.w.reports).toEqual([STATISTICS_FAILED_MESSAGE])
    // A reading that found no slug establishes no fingerprint, and one known fingerprint cannot be contradicted by it: the same readings, own figures.
    ownOnly(await attempt(loop(1), {}, w => { w.script.rule = (id, nth) => (id === X && nth === 2 ? { slug: null } : undefined) }))
  })

  test("a second reading that the F2 lookup calls a mismatch (T7) leaves X without statistics: unavailable, no registry change, no fact read", async () => {
    for (const rows of [loop(1), twice(1, 1)]) {
      const run = await attempt(rows, {}, w => { w.script.rule = (id, nth) => (id === X && nth === 2 ? { mismatch: true } : undefined) })
      expect(run.answer).toEqual(UNAVAILABLE)
      issuedNothing(run)
    }
  })

  test("X's first known fingerprint judges its facts: a later reading that found no slug does not erase it", async () => {
    const run = await attempt(loop(1), {}, w => {
      w.load(X, 2, { mark: w.now(X) }) // X's own marked facts: attributed only while its lifetime holds the fingerprint of its admission
      w.script.rule = (id, nth) => (id === X && nth === 2 ? { slug: null } : undefined)
    })
    const { scope, tools } = split(run.answer)
    expect(scope).toBe("own")
    expect([tools.attributed.skill_loads, tools.provisional.skill_loads]).toEqual([2, 1])
  })

  test("X's evidence is the registry's representative of its readings: known/null and null/known both attribute the same marked X, with or without a later failed read", async () => {
    const marked = (w: World) => w.load(X, 2, { mark: w.now(X) }) // X's own marked facts: attributed only while its lifetime holds a fingerprint
    const cells: ReadonlyArray<Readonly<{ name: string; rows: NativeRow[]; failRead?: ReadonlySet<string>; reports: readonly string[] }>> = [
      { name: "withheld walk", rows: loop(1), reports: [] },
      { name: "failed walk", rows: failing(1), failRead: new Set([C]), reports: ["Family traversal read failed (family)"] },
    ]
    for (const { name, rows, failRead, reports } of cells) {
      for (const [order, missing] of [["known then null", 2], ["null then known", 1]] as const) {
        const run = await attempt(rows, failRead ? { failRead } : {}, w => {
          marked(w)
          w.script.rule = (id, nth) => (id === X && nth === missing ? { slug: null } : undefined)
        })
        const { scope, tools } = split(run.answer)
        expect(scope, `${name}, ${order}`).toBe("own")
        expect([tools.attributed.skill_loads, tools.provisional.skill_loads], `${name}, ${order}`).toEqual([2, 1])
        expect(run.w.reports, `${name}, ${order}`).toEqual([...reports])
      }
    }
  })

  // A descendant read twice (under X and under B): `A` is created 1 in the first reading and `second` in the other. A Session with two creation parents is never
  // counted (the walk withholds it), so none of these walks settles: X's own figures are all that can answer, and only if every admitted reading agrees.
  const reuse = (second: number, extra: NativeRow[] = []): NativeRow[] => [{ id: X }, { id: A, parentID: X, created: 1 }, { id: B, parentID: X, created: 20 }, { id: A, parentID: B, created: second }, ...extra]
  const reuseCells = (second: number) => [
    { name: "two parents", rows: reuse(second), options: {} as Partial<Options>, reports: [] as string[] },
    { name: "two parents and X again", rows: reuse(second, [{ id: X, parentID: B, created: 1 }]), options: {} as Partial<Options>, reports: [] as string[] },
    { name: "failed walk", rows: reuse(second, [{ id: C, parentID: X, created: 30 }]), options: { failRead: new Set([C]) } as Partial<Options>, reports: ["Family traversal read failed (family)"] },
  ]

  test("two readings of a DESCENDANT that disagree are a conflict whatever the walk became: unavailable, nothing issued, no fact read", async () => {
    for (const { name, rows, options, reports } of reuseCells(2)) {
      const run = await attempt(rows, options)
      expect(run.answer, name).toEqual(UNAVAILABLE)
      issuedNothing(run)
      expect(run.w.reports, name).toEqual([...reports, STATISTICS_FAILED_MESSAGE])
    }
  })

  test("two readings of a descendant that agree are no conflict: X's own figures answer, with no unrelated issuance, whether the walk was withheld or failed", async () => {
    for (const { name, rows, options, reports } of reuseCells(1)) {
      const run = await attempt(rows, options)
      ownOnly(run)
      expect(run.w.reports, name).toEqual([...reports])
    }
  })

  test("a failed traversal still owes the registry the readings it admitted: a conflict is unavailable, the same reading is X's own figures", async () => {
    const failRead = new Set([C])
    const conflict = await attempt(failing(2), { failRead })
    expect(conflict.answer).toEqual(UNAVAILABLE)
    issuedNothing(conflict)
    expect(conflict.w.reports).toEqual(["Family traversal read failed (family)", STATISTICS_FAILED_MESSAGE])
    const same = await attempt(failing(1), { failRead })
    ownOnly(same)
    expect(same.w.reports).toEqual(["Family traversal read failed (family)"])
  })

  test("a reading that placement refuses is not an admitted observation: the legitimate refusal changes nothing, and the walk settles without it", async () => {
    // X under A is refused by placement (it has a workspace in the host's database), so A has no admitted child, and its creation time is not compared.
    const run = await attempt(loop(2), {}, w => { w.script.rule = (id, nth) => (id === X && nth === 2 ? { refused: true } : undefined) })
    const { scope, tools } = split(run.answer)
    expect(scope).toBe("inclusive")
    expect(tools.attributed.skill_loads + tools.provisional.skill_loads).toBe(1 + 4) // X and A: A is an ordinary read descendant here
    expect(run.w.registry.size()).toEqual({ ids: 2, generations: 2 })
  })
})

describe("failures, fallbacks and the active lifetime", () => {
  test("an unknown or malformed handle is the unavailable answer and starts no read", async () => {
    const w = world({ rows: familyRows() })
    for (const handle of [undefined, null, 42, "", "nope", "f".repeat(64), { handle: "x" }]) expect(await w.read(handle)).toEqual(UNAVAILABLE)
    expect(w.gets).toEqual([]); expect(w.host.reads).toEqual([]); expect(w.spy.decide).toBe(0)
  })

  test("a Session that is not admitted, failed to read, or has no usable lookup has no statistics: unavailable, with nothing of its own", async () => {
    for (const [name, arrange, tracking] of [
      ["host get fails", (w: World) => { w.getFails.add(FAMILY.root) }, false],
      ["path check refuses", (w: World) => { w.script.refused.add(FAMILY.root) }, false],
      ["placement unavailable", (w: World) => { w.script.unavailableFor.add(FAMILY.root) }, false],
      // A lookup state exists only where the lookup ran, and it runs only while a key is lent (ARS-025 section 12.3): tracking on.
      ["F2 lookup mismatch (T7)", (w: World) => { w.script.mismatch.add(FAMILY.root) }, true],
    ] as const) {
      const w = world({ rows: familyRows(), tracking })
      w.load(FAMILY.root, 2)
      const handle = w.handleOf(FAMILY.root)
      arrange(w)
      expect(await w.read(handle), name).toEqual(UNAVAILABLE)
      expect(w.spy.rows, name).toEqual([])
      expect(w.reports.join("\n"), name).not.toContain("SECRET")
    }
  })

  test("X's rejected get follows the one shared rule (ARS-025 4.3, ARS-026 section 2): a positive absence is a quiet refusal, any other rejection is reported once, and both are the unavailable answer", async () => {
    const absence = (tag: string, sessionID: string = FAMILY.root) => ({ _tag: tag, sessionID })
    const cases: ReadonlyArray<Readonly<{ name: string; error: unknown; reports: readonly string[] }>> = [
      { name: "Session.NotFoundError", error: absence("Session.NotFoundError"), reports: [] },
      { name: "SessionNotFoundError", error: absence("SessionNotFoundError"), reports: [] },
      { name: "an explicit undefined name", error: { _tag: "Session.NotFoundError", name: undefined, sessionID: FAMILY.root }, reports: [STATISTICS_FAILED_MESSAGE] },
      { name: "an explicit null name", error: { _tag: "Session.NotFoundError", name: null, sessionID: FAMILY.root }, reports: [STATISTICS_FAILED_MESSAGE] },
      { name: "another Session's ID", error: absence("Session.NotFoundError", "ses_other"), reports: [STATISTICS_FAILED_MESSAGE] },
      { name: "the generic NotFoundError", error: absence("NotFoundError"), reports: [STATISTICS_FAILED_MESSAGE] },
      { name: "a generic rejection that holds native text", error: new Error(CANARY), reports: [STATISTICS_FAILED_MESSAGE] },
    ]
    for (const { name, error, reports } of cases) {
      const w = world({ rows: familyRows() })
      w.load(FAMILY.root, 2)
      const handle = w.handleOf(FAMILY.root)
      w.getRejections.set(FAMILY.root, error)
      expect(await w.read(handle), name).toEqual(UNAVAILABLE)
      expect(w.reports, name).toEqual([...reports])
      expect(w.spy.rows, name).toEqual([])
    }
  })

  test("a refused selected Session (B1) is unavailable, never a descendant-only figure", async () => {
    const w = world({ rows: familyRows(), journalRows: 3 })
    w.load(FAMILY.root, 5); w.load(FAMILY.kid, 1)
    expect(await w.read(w.handleOf(FAMILY.root))).toEqual(UNAVAILABLE)
  })

  test("tracking off lends no key, so no lookup runs: a scripted lookup mismatch is never read, and every snapshot is the placement-only read (ARS-025 12.3)", async () => {
    const w = world({ rows: familyRows() })
    w.load(FAMILY.root, 2); w.load(FAMILY.kid, 3)
    w.script.mismatch.add(FAMILY.root); w.script.mismatch.add(FAMILY.kid)
    const { scope, tools } = counted(await w.read(w.handleOf(FAMILY.root)))
    expect(scope).toBe("inclusive") // a mismatch (T7) would have made the Session unavailable, or the family own-only
    expect(tools.skill_loads).toBe(2 + 3)
    expect(w.script.calls.length).toBeGreaterThan(0)
    expect(w.script.reads).toEqual(w.script.calls) // every snapshot the reader took was the placement-only operation
  })

  test("a descendant that cannot be read gives the selected Session's own figures, in the same snapshot, with no cause and no prefix", async () => {
    const cases: ReadonlyArray<Readonly<{ name: string; options?: Partial<Options>; arrange?: (w: World) => void }>> = [
      { name: "family read fails", options: { failRead: new Set([FAMILY.kid]) } },
      { name: "placement unavailable for the kid's children", arrange: w => { w.script.unavailableFor.add(FAMILY.grandA) } },
      { name: "lookup mismatch for a descendant (T7)", options: { tracking: true }, arrange: w => { w.script.mismatch.add(FAMILY.kid) } },
    ]
    for (const { name, options, arrange } of cases) {
      const w = world({ rows: familyRows(), ...options })
      w.load(FAMILY.root, 2); w.load(FAMILY.kid, 3); w.load(FAMILY.grandA, 4)
      const handle = w.handleOf(FAMILY.root)
      arrange?.(w)
      const answer = await w.read(handle)
      // Tracking on (the T7 case) answers the split figures: nothing here is marked, so every load is provisional.
      const { scope, loads } = options?.tracking ? (({ scope, tools }) => ({ scope, loads: tools.attributed.skill_loads + tools.provisional.skill_loads }))(split(answer)) : (({ scope, tools }) => ({ scope, loads: tools.skill_loads }))(counted(answer))
      expect(scope, name).toBe("own")
      expect(loads, name).toBe(2) // the root's own loads and nothing of any descendant
      expect(JSON.stringify(w.reports), name).not.toContain("SECRET")
    }
  })

  test("a failing Store decision is unavailable, reported once as a fixed stage, and issues nothing", async () => {
    const w = world({ rows: familyRows(), decide: () => () => { throw new Error(CANARY) } })
    w.load(FAMILY.root, 2)
    // `handleOf` goes through the bridge directly, so the registry already knows X; the owner's own decision is the one that fails.
    const handle = w.handleOf(FAMILY.root)
    const size = w.registry.size()
    expect(await w.read(handle)).toEqual(UNAVAILABLE)
    expect(w.registry.size()).toEqual(size)
    expect(w.reports).toEqual(["Family statistics read failed (issue)"])
    expect(JSON.stringify(w.reports)).not.toContain("SECRET")
  })

  test("a concurrent answer that supersedes a descendant first makes the descendant's issuance stale (T6): the own figures answer", async () => {
    let w!: World
    let raced = false
    w = world({
      rows: familyRows(),
      tracking: true,
      onRead: async parent => {
        // While the walk is awaiting the kid's family, another answer (a Timeline) observes the kid under a new slug and supersedes its generation.
        if (parent === FAMILY.kid && !raced) {
          raced = true
          const row = familyRows().find(candidate => candidate.id === FAMILY.kid)!
          const observation = w.registry.observe()
          w.bridge.source.decide(({ hPost, marksSince }) => w.registry.issueAnswer({
            reads: [{ id: FAMILY.kid, created: created(row), cur: evidenceOf(KEY, FAMILY.kid, "renamed", created(row)), lookup: "slug", observation }], hPost, marksSince }))
        }
      },
    })
    w.load(FAMILY.root, 2, { mark: w.now(FAMILY.root) }); w.load(FAMILY.kid, 3, { mark: w.now(FAMILY.kid) })
    const handle = w.handleOf(FAMILY.root)
    const first = w.handleOf(FAMILY.kid) // the kid has a generation before the race
    expect(first).toMatch(/^[0-9a-f]{64}$/)
    const answer = split(await w.read(handle))
    expect(raced).toBe(true)
    expect(answer.scope).toBe("own")
    expect(answer.tools.attributed.skill_loads + answer.tools.provisional.skill_loads).toBe(2)
  })

  test("tracking on with a key the bridge does not hold: every tracked read fails, and the answer is unavailable, never silently counted", async () => {
    const w = world({ rows: familyRows(), tracking: true, keyId: sessionKeyId(OTHER_KEY) })
    w.load(FAMILY.root, 2, { mark: w.now(FAMILY.root) })
    expect(await w.read(w.handleOf(FAMILY.root))).toEqual(UNAVAILABLE)
    expect(w.reports).toEqual(["Family traversal read failed (lifetime)", "Family statistics read failed (own)"]) // a stage name each, no ID, no key
  })

  test("the generation guard is asked inside the one final snapshot, for every Session it qualifies, and never outside it", async () => {
    const w = world({ rows: familyRows() })
    w.load(FAMILY.root, 1); w.load(FAMILY.kid, 1)
    const handle = w.handleOf(FAMILY.root)
    w.guard.length = 0
    expect(counted(await w.read(handle)).scope).toBe("inclusive")
    expect(w.guard.length).toBeGreaterThanOrEqual(6) // X, empty, reused, kid, grandA, grandB (each asked when it is qualified, and again for its facts' key)
    expect(w.guard.every(inside => inside)).toBe(true)
  })

  test("tracking on and a fresh read that found no slug: the active key the owner supplies, not the missing evidence, judges the Session", async () => {
    const w = world({ rows: familyRows(), tracking: true })
    w.load(FAMILY.root, 2, { mark: w.now(FAMILY.root) }); w.load(FAMILY.kid, 1, { mark: w.now(FAMILY.kid) })
    w.script.slug = id => (id === FAMILY.root ? null : `slug-${id}`) // F2 found nothing for X: absent, no fingerprint
    const answer = split(await w.read(w.handleOf(FAMILY.root)))
    expect(answer.scope).toBe("inclusive")
    expect(answer.tools.attributed.skill_loads + answer.tools.provisional.skill_loads).toBe(3)
    // X's own two facts carry a mark that equals what its fingerprint would be, but this read established none: they are not attributed. The kid's are.
    expect([answer.tools.attributed.skill_loads, answer.tools.provisional.skill_loads]).toEqual([1, 2])
  })

  test("a supported Session with no facts and a recorded zero stay distinct from not counted", async () => {
    const w = world({ rows: familyRows() })
    w.call(FAMILY.root, "z1") // a finished tool call, and no load receipt at all
    const { tools } = counted(await w.read(w.handleOf(FAMILY.root)))
    expect(tools.skill_loads).toBe(0) // recorded zero: eligible finished calls exist, no successful load
    const empty = world({ rows: familyRows() })
    const answer = await empty.read(empty.handleOf(FAMILY.root))
    expect(answer.status).toBe("ok")
    if (answer.status === "ok") {
      expect(answer.body.tools).toEqual({ state: "not-counted" })
      expect(answer.body.team).toEqual({ state: "not-counted" })
    }
  })

  test("the owner's lifetime ends the answer: after the abort every call is unavailable, an answer in flight is abandoned and nothing is reported", async () => {
    let w!: World
    w = world({ rows: familyRows(), onRead: parent => { if (parent === FAMILY.kid) w.abort.abort() } })
    w.load(FAMILY.root, 2)
    const handle = w.handleOf(FAMILY.root)
    expect(await w.read(handle)).toEqual(UNAVAILABLE)
    expect(w.reports).toEqual([])
    expect(w.stats.live()).toBe(false)
    expect(await w.read(handle)).toEqual(UNAVAILABLE)
    expect(w.registry.size()).toEqual({ ids: 0, generations: 0 })
  })

  test("a dependency that throws is reported as one fixed message, a broken input contract as another, and neither carries what was thrown", async () => {
    expect(STATISTICS_CONTRACT_MESSAGE).not.toBe(STATISTICS_FAILED_MESSAGE)
    for (const [thrown, message] of [[new Error(CANARY), STATISTICS_FAILED_MESSAGE], [new TypeError(CANARY), STATISTICS_CONTRACT_MESSAGE]] as const) {
      const w = world({ rows: familyRows(), fingerprints: () => { throw thrown } })
      w.load(FAMILY.root, 1)
      expect(await w.read(w.handleOf(FAMILY.root))).toEqual(UNAVAILABLE)
      expect(w.reports).toEqual([message])
    }
  })
})

describe("ARS-025 section 12.9: the generation guard of the final snapshot and `send` are one synchronous turn", () => {
  /** The answer another route would give in the first microtask after the guard: a new lifetime of `id` (T4), a real issuance through the real bridge and registry. */
  function supersedeNext(w: World, rows: NativeRow[], id: string, log: string[]) {
    queueMicrotask(() => { rows.find(row => row.id === id)!.created = created(rows.find(row => row.id === id)!) + 1; w.handleOf(id); log.push(`superseded:${id}`) })
  }
  /** The first time the owner's final snapshot asks whether a generation is still current (the statistics' own check, inside that snapshot) for a handle `which` accepts. */
  function armAtGuard(w: World, which: (handle: string) => boolean, act: (handle: string) => void) {
    const ask = w.registry.current.bind(w.registry)
    let fired = false
    w.registry.current = handle => { if (!fired && which(handle)) { fired = true; act(handle) } return ask(handle) }
    return () => fired
  }

  test("X superseded by another route's answer in the first microtask after the guard: `send` already ran, with figures under a handle that was current when written", async () => {
    const rows = familyRows()
    const w = world({ rows })
    w.load(FAMILY.root, 2)
    const handle = w.handleOf(FAMILY.root)
    const log: string[] = []
    const fired = armAtGuard(w, h => h === handle, () => { log.push("guard"); supersedeNext(w, rows, FAMILY.root, log) })
    let currentAtWrite: boolean | undefined, inTransactionAtWrite: boolean | undefined, sent: StatisticsAnswer | undefined
    await w.stats.read({ handle }, answer => { log.push(`send:${answer.status}`); currentAtWrite = w.registry.current(handle); inTransactionAtWrite = w.owner.inTransaction === true; sent = answer })
    expect(fired()).toBe(true)
    expect(log, "the guard, then the write, and only then the other route's answer").toEqual(["guard", "send:ok", `superseded:${FAMILY.root}`])
    expect(currentAtWrite).toBe(true)
    expect(inTransactionAtWrite, "the owned read has ended and been confirmed before the write").toBe(false)
    expect(counted(sent!).body.session.handle).toBe(handle)
    expect(w.registry.current(handle), "the supersession really happened").toBe(false)
    // The old handle now gets its own window's answer, never the new lifetime's figures.
    expect(await w.read(handle)).toEqual({ status: "changed" })
  })

  test("control: a consumer that writes after the owner's Promise settles holds figures under a handle that is already superseded (the gap the hand-over closes)", async () => {
    const rows = familyRows()
    const w = world({ rows })
    w.load(FAMILY.root, 2)
    const handle = w.handleOf(FAMILY.root)
    armAtGuard(w, h => h === handle, () => supersedeNext(w, rows, FAMILY.root, []))
    expect((await w.read(handle)).status).toBe("ok") // what a route would hold after `await`, had the owner returned it
    expect(w.registry.current(handle)).toBe(false)
  })

  test("a counted descendant superseded in the microtask after its guard check: the figures are sent first, under X's handle alone, and the descendant is superseded only afterwards (V27b)", async () => {
    const rows = familyRows()
    const w = world({ rows })
    w.load(FAMILY.root, 2); w.load(FAMILY.kid, 3)
    const handle = w.handleOf(FAMILY.root)
    const log: string[] = []
    let descendant = ""
    const fired = armAtGuard(w, h => h !== handle && w.registry.resolve(h)?.id === FAMILY.kid, h => { descendant = h; log.push("guard"); supersedeNext(w, rows, FAMILY.kid, log) })
    let currentAtWrite: boolean[] = [], sent: StatisticsAnswer | undefined
    await w.stats.read({ handle }, answer => { log.push(`send:${answer.status}`); currentAtWrite = [w.registry.current(handle), w.registry.current(descendant)]; sent = answer })
    expect(fired()).toBe(true)
    expect(log).toEqual(["guard", "send:ok", `superseded:${FAMILY.kid}`])
    expect(currentAtWrite, "X's handle and the descendant's were both current when written").toEqual([true, true])
    expect(counted(sent!).tools.skill_loads, "the descendant's loads are in the figures: they were qualified by a guard that held").toBe(5)
    expect([...JSON.stringify(sent).matchAll(HEX64)].map(match => match[0]), "no handle but X's leaves the owner").toEqual([handle])
    expect(w.registry.current(descendant)).toBe(false)
  })

  describe("a handover that has begun is never repeated, whatever the diagnostics do", () => {
    for (const reporter of ["once", "always"] as const) {
      test(`a \`send\` that writes and then throws, with a reporter that throws ${reporter}: one handover, the throw is contained, and the call resolves`, async () => {
        const w = world({ rows: familyRows() })
        w.load(FAMILY.root, 1)
        const handle = w.handleOf(FAMILY.root)
        w.reporter.throws = reporter
        const writes: string[] = []
        await w.stats.read({ handle }, answer => { writes.push(answer.status); throw new Error(CANARY) })
        expect(writes, "written once, never again").toEqual(["ok"])
        expect(w.reports, "the one failed handover was reported, once").toEqual([STATISTICS_FAILED_MESSAGE])
        w.reporter.throws = undefined
        expect((await w.read(handle)).status).toBe("ok")
      })

      test(`a dependency that fails before publication, with a reporter that throws ${reporter}: the unavailable answer is handed over once and the call resolves`, async () => {
        for (const [thrown, message] of [[new Error(CANARY), STATISTICS_FAILED_MESSAGE], [new TypeError(CANARY), STATISTICS_CONTRACT_MESSAGE]] as const) {
          const w = world({ rows: familyRows(), fingerprints: () => { throw thrown } })
          w.load(FAMILY.root, 1)
          const handle = w.handleOf(FAMILY.root)
          w.reporter.throws = reporter
          const writes: string[] = []
          await w.stats.read({ handle }, answer => { writes.push(answer.status) })
          expect(writes).toEqual(["unavailable"])
          expect(w.reports).toEqual([message])
        }
        // A failure inside the walk is reported by the family statistics' own reporter: it is contained the same way.
        const w = world({ rows: familyRows(), failRead: new Set([FAMILY.kid]) })
        w.load(FAMILY.root, 1)
        const handle = w.handleOf(FAMILY.root)
        w.reporter.throws = reporter
        const writes: string[] = []
        await w.stats.read({ handle }, answer => { writes.push(answer.status) })
        expect(writes).toHaveLength(1)
        expect(w.reports.length).toBeGreaterThan(0)
      })
    }
  })

  test("`send` is called exactly once, even for a dependency that throws or an owner that ended; a `send` that throws is reported once and never retried", async () => {
    const w = world({ rows: familyRows() })
    w.load(FAMILY.root, 1)
    const handle = w.handleOf(FAMILY.root)
    const sent: string[] = []
    await w.stats.read({ handle }, answer => { sent.push(answer.status) })
    await w.stats.read({ handle: "nope" }, answer => { sent.push(answer.status) })
    expect(sent).toEqual(["ok", "unavailable"])
    let throwing = 0
    await w.stats.read({ handle }, () => { throwing++; throw new Error(CANARY) })
    expect(throwing).toBe(1)
    expect(w.reports).toEqual([STATISTICS_FAILED_MESSAGE])
    w.abort.abort()
    const ended: StatisticsAnswer[] = []
    await w.stats.read({ handle }, answer => { ended.push(answer) })
    expect(ended).toEqual([UNAVAILABLE])
  })
})

describe("ADR-016: the statistics' reads are Store.ownerRead on the shared connection", () => {
  test("a transaction somebody else owns is never joined, committed or rolled back: no Store statement at all, the hPre read included, and the answer is unavailable", async () => {
    const w = world({ rows: familyRows() })
    w.load(FAMILY.root, 2); w.load(FAMILY.kid, 1)
    const handle = w.handleOf(FAMILY.root)
    const committed = (w.db.query("SELECT count(*) AS n FROM actions").get() as { n: number }).n
    w.owner.exec("BEGIN IMMEDIATE")
    w.owner.prepare("INSERT INTO actions(id,data) VALUES(?,?)").run("uncommitted", "{}")
    const statements: string[] = []
    const exec = w.owner.exec.bind(w.owner), prepare = w.owner.prepare.bind(w.owner)
    ;(w.owner as { exec: (sql: string) => void }).exec = (sql: string) => { statements.push(sql); return exec(sql) }
    ;(w.owner as { prepare: (sql: string) => unknown }).prepare = (sql: string) => { statements.push(sql); return prepare(sql) }
    const contained = spyOn(w.store, "containUnclosedTransaction")
    try {
      expect(await w.read(handle)).toEqual(UNAVAILABLE)
      expect(statements).toEqual([])
      expect(contained).not.toHaveBeenCalled()
    } finally {
      ;(w.owner as { exec: unknown }).exec = exec
      ;(w.owner as { prepare: unknown }).prepare = prepare
    }
    expect(w.owner.inTransaction).toBe(true) // still the other owner's, and ended only by it
    const peer = new Database(w.db.filename)
    try { expect((peer.query("SELECT count(*) AS n FROM actions").get() as { n: number }).n).toBe(committed) } finally { peer.close(true) }
    w.owner.exec("ROLLBACK")
    const answer = await w.read(handle)
    expect(answer.status).toBe("ok")
  })

  test("a final read whose end fails is dropped: no figure, no body, the issuance it made stays and the next answer finds the same generations", async () => {
    const w = world({ rows: familyRows() })
    w.load(FAMILY.root, 2); w.load(FAMILY.kid, 1)
    const handle = w.handleOf(FAMILY.root)
    const first = counted(await w.read(handle))
    const handles = new Set(w.issued.handles)
    w.fault.release = true
    w.spy.rows.length = 0
    const dropped = await w.read(handle)
    expect(dropped).toEqual(UNAVAILABLE)
    expect(w.spy.rows.length).toBeGreaterThan(0) // the figures WERE read: it is the failed end that makes them not an answer
    expect(JSON.stringify(dropped)).not.toMatch(/CANARY|SECRET|[0-9a-f]{64}/)
    expect(w.owner.inTransaction).toBe(false)
    expect(w.reports.join()).not.toMatch(/SECRET|CANARY|ses_/)
    w.fault.release = false
    expect(counted(await w.read(handle)).tools).toEqual(first.tools) // the same figures, and nothing was retired
    expect(w.issued.handles).toEqual(handles) // a repeated visit finds the same generations: nothing new was allocated for the dropped answer
  })
})

describe("ADR-016: the statistics owner meets a connection that is not free, and a second writer at every read point", () => {
  const BOUNDARY = "SELECT seq FROM sqlite_sequence WHERE name = 'ledger'"
  const fresh = () => { const w = world({ rows: familyRows() }); w.load(FAMILY.root, 2); w.load(FAMILY.kid, 1); return w }

  const conditions: Array<[string, (w: World) => void, boolean]> = [
    ["inTransaction undefined", w => { w.fault.state = () => undefined }, true],
    ["a throwing inTransaction getter", w => { w.fault.state = () => { throw new Error(CANARY) } }, true],
    ["a retired adapter", w => { (w.owner as unknown as { retire(): void }).retire() }, false],
  ]
  for (const [kind, apply, recovers] of conditions) {
    test(`${kind}: no Store statement at all (hPre included), no containment, the unavailable answer and nothing private`, async () => {
      const w = fresh(), handle = w.handleOf(FAMILY.root)
      const contained = spyOn(w.store, "containUnclosedTransaction")
      apply(w)
      w.fault.trace.length = 0
      expect(await w.read(handle)).toEqual(UNAVAILABLE)
      expect(w.fault.trace).toEqual([])
      expect(contained).not.toHaveBeenCalled()
      expect(w.reports.join()).not.toMatch(/SECRET|CANARY|ses_/)
      if (recovers) { w.fault.state = undefined; expect((await w.read(handle)).status).toBe("ok") }
    })
  }

  test("a plain BEGIN left open by somebody else: no Store statement at all (hPre included), no containment, the unavailable answer, the transaction is still theirs, and after its ROLLBACK the answer is served", async () => {
    const w = fresh(), handle = w.handleOf(FAMILY.root)
    const contained = spyOn(w.store, "containUnclosedTransaction")
    w.owner.exec("BEGIN")
    w.fault.trace.length = 0
    expect(await w.read(handle)).toEqual(UNAVAILABLE)
    expect(w.fault.trace, "not even the hPre read of the observation").toEqual([])
    expect(contained).not.toHaveBeenCalled()
    expect(w.owner.inTransaction, "still the other owner's, ended only by it").toBe(true)
    expect(w.reports.join()).not.toMatch(/SECRET|CANARY|ses_/)
    w.owner.exec("ROLLBACK")
    expect(w.fault.trace).toEqual([])
    expect(figures(await w.read(handle))).toEqual({ skill_loads: 3, entries: 3 }) // nothing was latched, retired or consumed
  })

  test("a free adapter that cannot be retired: no SAVEPOINT, RELEASE, ROLLBACK or BEGIN, only the hPre read, no containment, and the unavailable answer", async () => {
    const w = fresh(), handle = w.handleOf(FAMILY.root)
    const contained = spyOn(w.store, "containUnclosedTransaction")
    w.fault.noRetire = true
    w.fault.trace.length = 0
    expect(await w.read(handle)).toEqual(UNAVAILABLE)
    expect(w.fault.trace.length).toBeGreaterThan(0) // the observation does read hPre
    expect(w.fault.trace.filter(sql => sql !== BOUNDARY), "nothing but the boundary read").toEqual([])
    expect(contained).not.toHaveBeenCalled()
    expect(w.owner.inTransaction).toBe(false)
    w.fault.noRetire = false
    expect((await w.read(handle)).status).toBe("ok") // nothing was latched or retired
  })

  /** The answer without the handle it names: every world issues its own. */
  const said = (answer: unknown) => JSON.stringify(answer).replace(/"handle":"[0-9a-f]{64}"/g, '"handle":"H"')
  /** The two figures the writer's three skill loads move: the Session's recorded loads, and the team's entries. An answer that is not `ok` and counted has none. */
  function figures(answer: Awaited<ReturnType<World["read"]>>) {
    if (answer === null || answer.status !== "ok" || answer.body.tools.state !== "counted" || answer.body.team.state !== "counted" || !("recorded" in answer.body.tools) || !("recorded" in answer.body.team)) return undefined
    return { skill_loads: answer.body.tools.recorded.skill_loads, entries: answer.body.team.recorded.entries }
  }
  /** The ids of the ledger rows that are exactly the writer's, seen through a connection of its own. */
  const committed = (w: World, ids: readonly string[]) => {
    const db = new Database(w.db.filename)
    try { return ids.filter(id => db.query("SELECT 1 FROM ledger WHERE id=?").get(id) !== null) } finally { db.close(true) }
  }
  /** The writer: three more skill loads of the root, committed through its own connection. Returns the ids of exactly those rows. */
  const writes = (w: World) => { const known = w.ledgerIds.length; w.load(FAMILY.root, 3, { by: w.writer }); return w.ledgerIds.slice(known) }

  /**
   * A, the answer before the commit, and B, the answer after it, each established on its own: A in a world nobody writes in, B in a world where the writer committed
   * before the answer began. They are different, and each has its exact figures. `reads` is how many statements each owned read of A runs.
   */
  async function outcomes() {
    const a = fresh(), handle = a.handleOf(FAMILY.root)
    a.fault.trace.length = 0
    const A = await a.read(handle)
    const reads = readPoints(a.fault.trace)
    expect(figures(A), "A: the figures before the commit").toEqual({ skill_loads: 3, entries: 3 })
    const b = fresh(), bHandle = b.handleOf(FAMILY.root)
    const ids = writes(b)
    expect(ids).toHaveLength(3)
    expect(committed(b, ids), "B: the three rows are committed, seen through another connection").toEqual(ids)
    const B = await b.read(bHandle)
    expect(figures(B), "B: the figures after the commit").toEqual({ skill_loads: 6, entries: 6 })
    expect(said(A)).not.toBe(said(B))
    return { A: said(A), B: said(B), reads }
  }
  /**
   * One answer per read point: the writer commits immediately before that statement of that owned read. Each answer must be exactly A or exactly B: a refused, dropped or
   * partial answer is neither and fails here, whatever it is not equal to. The writer's rows are absent when the answer starts and committed when it ends.
   */
  async function sweep(out: { A: string; B: string }, read: number, points: number[]) {
    const kinds: string[] = []
    for (const point of points) {
      const w = fresh(), handle = w.handleOf(FAMILY.root)
      let ids: string[] = []
      const armed = atReadPoint(w.fault, read, point, () => { ids = writes(w) })
      const answer = await w.read(handle)
      expect(armed.fired(), `read ${read} point ${point} is reached`).toBe(true)
      expect(ids).toHaveLength(3)
      expect(committed(w, ids), `read ${read} point ${point}: the writer's rows are committed`).toEqual(ids)
      expect(figures(answer), `read ${read} point ${point}: a counted answer, not unavailable or partial`).toBeDefined()
      expect([out.A, out.B], `read ${read} point ${point}: exactly the pre-commit or the post-commit answer`).toContain(said(answer))
      kinds.push(said(answer) === out.A ? "A" : "B")
    }
    return kinds.join("")
  }
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

  test("a writer committing at every statement of every owned read BEFORE the final one: that write is in the final read's snapshot, so the answer is always exactly B", async () => {
    const out = await outcomes()
    expect(out.reads.length, "the walk's reads and the final read").toBeGreaterThanOrEqual(2)
    for (let read = 1; read < out.reads.length; read++) expect(await sweep(out, read, range(1, out.reads[read - 1]!)), `owned read ${read} of ${out.reads.length}`).toMatch(/^B+$/)
  })

  test("a writer committing at the first half of the statements of the FINAL read: the snapshot is fixed by the first read, so the answer is exactly B and then exactly A, never in between", async () => {
    const out = await outcomes()
    const last = out.reads.length, total = out.reads[last - 1]!
    expect(total).toBeGreaterThan(4)
    const kinds = await sweep(out, last, range(1, Math.ceil(total / 2)))
    expect(kinds).toMatch(/^B*A*$/)
    expect(kinds[0], "before the first read the write is in the snapshot: the control").toBe("B")
    expect(kinds.at(-1), "after the snapshot is fixed it is not").toBe("A")
  })

  test("a writer committing at the second half of the statements of the FINAL read: the answer is exactly A every time", async () => {
    const out = await outcomes()
    const last = out.reads.length, total = out.reads[last - 1]!
    expect(await sweep(out, last, range(Math.ceil(total / 2) + 1, total))).toMatch(/^A+$/)
  })
})

// ---- A Session listed from another directory (ARD-022 decision 5; ARS-023 B2 amendment; ARS-025 "Routes with a fresh admission read", step 4c) ----
const HISTORY_UNAVAILABLE: StatisticsAnswer = { status: "history-unavailable", reason: "not-verified-here" }
const BOUNDARY_SQL = ["SELECT seq FROM sqlite_sequence WHERE name = 'ledger'", "SELECT COALESCE(MAX(seq),0) AS seq FROM ledger"]
/** Every statement a request for an unreadable X may run: the registry's inputs and the owned read's savepoints. Anything else reads a record of X. */
const ALLOWED: ReadonlyArray<(sql: string) => boolean> = [
  sql => /^SAVEPOINT loom_owner_txn_\d+$/.test(sql) || /^RELEASE loom_owner_txn_\d+$/.test(sql),
  sql => BOUNDARY_SQL.includes(sql),
  sql => /^SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE /.test(sql),
  sql => /^SELECT subject, subject_id AS subjectId, role, session_id AS sessionId, kind, fp, key_id AS keyId FROM session_lifetime_mark WHERE subject = 'ledger' AND role = 'author'/.test(sql),
]
const stray = (trace: readonly string[]) => trace.filter(sql => !ALLOWED.some(allowed => allowed(sql)))
/** The family of `familyRows()`, with the root listed from another directory: the owner's path check refuses it. */
const elsewhereRows = (): NativeRow[] => familyRows().map(row => (row.id === FAMILY.root ? { ...row, local: false } : row))
const AWAY = new Set([FAMILY.root])

describe("the statistics of a Session listed from another directory (ARS-025 section 7, step 4c)", () => {
  function away(options: Partial<Options> = {}) {
    const w = world({ rows: elsewhereRows(), foreign: AWAY, ...options })
    w.load(FAMILY.kid, 1); w.load(FAMILY.root, 2)
    const handle = w.handleElsewhere(FAMILY.root)
    w.fault.trace.length = 0
    return { w, handle }
  }

  test("a handle only ever issued for an eligible-elsewhere X is the closed history-unavailable answer, and no statement reads X, its family or its figures", async () => {
    const { w, handle } = away()
    expect(await w.read(handle)).toEqual(HISTORY_UNAVAILABLE)
    expect(stray(w.fault.trace), "only the registry's inputs and the owned read's savepoints").toEqual([])
    expect(w.host.reads, "no family walk").toEqual([])
    expect(w.gets).toEqual([FAMILY.root])
    expect(w.spy.rows, "no figure read").toEqual([])
    expect(w.spy.journalDecide).toEqual([])
    expect(w.spy.boundaries).toBe(0)
    expect(w.spy.snapshots).toEqual([[FAMILY.root]]) // X's one placement snapshot
    expect(w.away.verdicts).toEqual([FAMILY.root])
    expect(w.away.scoped).toEqual([[`${FAMILY.root}:eligible-elsewhere`]])
    expect(w.issued.answers, "no readable-here issuance").toBe(0)
    expect(w.reports).toEqual([])
  })

  test("the readable-here control does read the family and the figures: the spy is not vacuous", async () => {
    const w = world({ rows: familyRows(), foreign: AWAY })
    w.load(FAMILY.root, 2)
    const handle = w.handleOf(FAMILY.root)
    w.fault.trace.length = 0
    expect((await w.read(handle)).status).toBe("ok")
    expect(stray(w.fault.trace).length).toBeGreaterThan(0)
    expect(w.host.reads.length).toBeGreaterThan(0)
    expect(w.away.verdicts).toEqual([])
    expect(w.away.scoped).toEqual([])
  })

  test("a generation some readable-here read issued keeps today's unavailable, whether or not it is superseded (V48)", async () => {
    for (const superseded of [false, true]) {
      const rows = familyRows()
      const w = world({ rows, foreign: AWAY })
      const handle = w.handleOf(FAMILY.root) // local: this site could read it
      const root = rows.find(row => row.id === FAMILY.root)!
      if (superseded) { root.created = 5000; w.handleOf(FAMILY.root) } // a later lifetime: the first handle is superseded, and still local
      root.local = false // the path check now refuses it, and the composition says eligible-elsewhere
      w.fault.trace.length = 0
      expect(await w.read(handle), `superseded ${superseded}`).toEqual(UNAVAILABLE)
      expect(w.away.scoped, "the refused read still counts").toEqual([[`${FAMILY.root}:eligible-elsewhere`]])
      expect(w.spy.rows).toEqual([])
      expect(stray(w.fault.trace)).toEqual([])
    }
  })

  test("a generation some readable-here read issued, whose Session moved away, keeps today's completed refusal when the extra placement read is unavailable: no report, no verdict, no issuance", async () => {
    const rows = familyRows()
    const w = world({ rows, foreign: AWAY })
    const handle = w.handleOf(FAMILY.root) // local: this site could read it
    rows.find(row => row.id === FAMILY.root)!.local = false
    w.script.unavailableFor.add(FAMILY.root)
    w.fault.trace.length = 0
    expect(await w.read(handle)).toEqual(UNAVAILABLE)
    expect(w.reports, "a completed refusal is not a failure").toEqual([])
    expect(w.away.verdicts).toEqual([])
    expect(w.away.scoped).toEqual([])
    expect(w.spy.rows).toEqual([])
    expect(stray(w.fault.trace)).toEqual([])
    // The same placement for a handle that was never local is the transient failure it always was: the same body, and one fixed report.
    const { w: never, handle: elsewhere } = away()
    never.script.unavailableFor.add(FAMILY.root)
    expect(await never.read(elsewhere)).toEqual(UNAVAILABLE)
    expect(never.reports.length).toBe(1)
  })

  test("a never-local handle that is superseded is changed, before the request or by T4 in it", async () => {
    const rows = elsewhereRows()
    // before the request: another lifetime of X was listed from elsewhere after the handle was issued
    const a = world({ rows, foreign: AWAY })
    const old = a.handleElsewhere(FAMILY.root)
    rows.find(row => row.id === FAMILY.root)!.created = 5000
    a.handleElsewhere(FAMILY.root)
    expect(await a.read(old)).toEqual({ status: "changed" })
    // by T4 in this request: the host re-created X after the handle was issued, and the request's own read finds the new lifetime
    const rowsB = elsewhereRows()
    const b = world({ rows: rowsB, foreign: AWAY })
    const handle = b.handleElsewhere(FAMILY.root)
    rowsB.find(row => row.id === FAMILY.root)!.created = 5000
    b.fault.trace.length = 0
    expect(await b.read(handle)).toEqual({ status: "changed" })
    expect(stray(b.fault.trace)).toEqual([])
    expect(b.spy.rows).toEqual([])
  })

  test("T6 and T7: a lifetime that ended is unavailable at any point and never history-unavailable", async () => {
    const stops: Array<[string, (w: World) => void]> = [
      ["before the request", w => w.abort.abort()],
      ["after the issuance", w => { w.away.afterIssue = () => w.abort.abort() }],
    ]
    for (const [name, stop] of stops) {
      const { w, handle } = away()
      stop(w)
      expect(await w.read(handle), name).toEqual(UNAVAILABLE)
      if (name === "after the issuance") expect(w.away.scoped, "the issuance ran before the lifetime ended").toHaveLength(1)
    }
  })

  test("another lifetime of X listed from elsewhere that lands while X's native read is pending makes this request stale (T6): unavailable, never changed or history-unavailable", async () => {
    const rows = elsewhereRows()
    const w = world({ rows, foreign: AWAY })
    const handle = w.handleElsewhere(FAMILY.root)
    w.away.onGet = () => { w.away.onGet = undefined; rows.find(row => row.id === FAMILY.root)!.created = 5000; w.handleElsewhere(FAMILY.root) }
    expect(await w.read(handle)).toEqual(UNAVAILABLE)
    expect(w.away.scoped, "the request's own issuance ran and was stale").toEqual([[`${FAMILY.root}:eligible-elsewhere`]])
    expect(w.spy.rows).toEqual([])
  })

  test("a verdict of refused, a verdict that throws, and unavailable placement are unavailable, and none issues a scoped read", async () => {
    const cases: Array<[string, (w: World) => void, boolean]> = [
      ["refused", () => AWAY.delete(FAMILY.root), true],
      ["verdict throws", w => { w.away.verdictThrows = true }, true],
      ["placement unavailable", w => { w.script.unavailableFor.add(FAMILY.root) }, false],
    ]
    for (const [name, setup, asked] of cases) {
      const { w, handle } = away()
      try {
        setup(w)
        expect(await w.read(handle), name).toEqual(UNAVAILABLE)
        expect(w.away.scoped.length, name).toBe(0)
        expect(w.away.verdicts.length > 0, name).toBe(asked)
        expect(stray(w.fault.trace), name).toEqual([])
        expect(w.reports.join("\n"), name).not.toContain("SECRET")
      } finally { AWAY.add(FAMILY.root) }
    }
  })

  test("without the composition's seam nothing differs from today: a refused X takes no placement snapshot, asks no verdict and issues no scoped read", async () => {
    const w = world({ rows: elsewhereRows() })
    const handle = w.handleOf(FAMILY.root)
    expect(await w.read(handle)).toEqual(UNAVAILABLE)
    expect(w.spy.snapshots).toEqual([])
    expect(w.away.scoped).toEqual([])
    expect(w.spy.rows).toEqual([])
  })
})

describe("the family read names the project of the parent's own native record (ARD-022 decision 4)", () => {
  test("X's read and every descendant's name the project of the record that admitted that Session, never the owner's by default", async () => {
    const w = world({ rows: familyRows() })
    const answer = await w.read(w.handleOf(FAMILY.root))
    expect(answer.status).toBe("ok")
    // Every Session of the walk is a parent in turn; each was read under the project of its own admitted record (here the one project of the fixture).
    expect(w.familyReads.length).toBeGreaterThan(1)
    expect(w.familyReads[0]).toEqual([FAMILY.root, PROJECT])
    for (const [, project] of w.familyReads) expect(project).toBe(PROJECT)
  })
})
