// ADR-014 F3a owner binding (Action e3d57090). Authority: ADR-014 rules 3.1 to 3.5 and section 1 at `1851ccd` ("F3a: ... isolated preparation"), requirements `ed95113b`, ARS-024/025 at `69784f7`.
// QUALIFICATION ONLY: `src/session-mark-owner.ts` has no importer under `src/`, no capability and no toggle; this file is its only user.
//
// What is real here: the Store and its Collaboration over disposable SQLite files, the Store constructor's opt-in installation, the key row, the shared placement reader (the production
// `readLookup`, inside its own snapshot, with its own admission) over the synthetic WAL fixture of ADR-011 K1-K12, F1's HMAC and every stored mark. What is supplied: the native Session
// records (the caller's own validated host read, here built from the fixture's rows) and nothing else. No native OpenCode database, host, profile, user Store, credential or network.
//
// ORACLE. Every stored fingerprint is compared with an HMAC computed here, from the key row read out of the Store and the ADR's encoding written out again (`expected`), never with a value
// the code under test returned. EVIDENCE CLASS: "fixture", under the same gate as the F2 lookup (`evaluateGate`); elsewhere the real-engine cases skip, the static and pure cases always run.
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { Database } from "bun:sqlite"
import { createHmac } from "node:crypto"
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { HOST_PROFILES } from "../src/host-version.js"
import type { NativeRecord } from "../src/placement-lookup.js"
import type { SharedReader } from "../src/placement-reader.js"
import { bindSessionMarkOwner, type FingerprintReadQualification, type SessionMarkOwner } from "../src/session-mark-owner.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { workReference, type AnswerCommit } from "../src/collaboration.js"
import { Store, type RetirableSQL, type SQL, type StoreOptions } from "../src/store.js"
import { createFixture, disposeAllFixtures, evaluateGate, HOST_VERSIONS, PROJECT, useHostVersion, WORK, type Fixture } from "./helpers/placement-wal-fixture.js"
import { DEFAULT_ROWS, rebuildSessions, type SessionRow } from "./helpers/placement-lookup-probe.js"

const gate = evaluateGate()
const TAG = gate.mode === "evidence" ? "" : gate.mode === "rehearsal" ? " [REHEARSAL, NOT EVIDENCE]" : " [NOT RUN: evidence gate failed]"
const suite = gate.mode === "off" || (gate.mode === "evidence" && !gate.consumerIsCandidate) ? describe.skip : describe
afterEach(() => disposeAllFixtures())

const INSTALL: StoreOptions = { sessionMarks: "install" }
const A = "ses_ok", B = "ses_new" // admitted in the fixture: no workspace, the owner's project, the directory the native record names
const SLUG: Readonly<Record<string, string>> = { ses_ok: "brave-otter", ses_new: "calm-heron" }
const actor = (session_id: string, agent = "fixture-engineer") => ({ session_id, agent })
const NODES = [{ id: "n1", kind: "task", title: "Synthetic task" }]
const QUESTION = { question: "Which cache policy?", to_agent: "researcher", blocking: false }
const BLOCKING = { ...QUESTION, blocking: true }
const ROUTED = { question: "Which cache policy?", recipient: { kind: "agent", id: "research" }, blocking: false }
const ROUTE = { expected_agent: "research" }
const startData = (call: string) => ({ phase: "started", tool: "bash", message_id: "msg", call_id: call, correlation_key: "key-" + call, observer_epoch: "epoch", input_digest: "d".repeat(64), capture_gap: false })
const finishData = (call: string) => ({ phase: "finished", tool: "bash", message_id: "msg", call_id: call, correlation_key: "key-" + call, observer_epoch: "epoch", input_digest: "d".repeat(64), result_digest: "r".repeat(64), status: "completed" })
const resumeData = (committed: AnswerCommit) => ({ format: "loom-answer-resume/v1", ...committed.resume!, status: "admission-observed", reason: "native-acknowledged", attempted: true, qualification: "q" })
let currentVersion: string = HOST_VERSIONS[0]
/** The explicit qualification a caller would hold for this host version and the engine this reader executes. It is built here, never by the owner. */
const qualification = (reader: { engine: { sqliteVersion?: string } }, over: Partial<Record<keyof FingerprintReadQualification, unknown>> = {}): FingerprintReadQualification =>
  ({ capability: "session-fingerprint-read", hostVersion: currentVersion, sqliteVersion: reader.engine.sqliteVersion!, ...over } as FingerprintReadQualification)
const bind = (o: { store: Store; reader: Counting | SharedReader; lifetime?: AbortSignal; qualification?: unknown }) =>
  bindSessionMarkOwner({ store: o.store, reader: o.reader, projectID: PROJECT, lifetime: o.lifetime ?? new AbortController().signal, qualification: ("qualification" in o ? o.qualification : qualification(o.reader)) as FingerprintReadQualification })
const open = (path: string) => { const db = new Database(path); return { db, store: new Store(sqliteConnection(db), "", false, INSTALL) } }
const thrown = (run: () => unknown): unknown => { try { run() } catch (error) { return error } return undefined }

/** The ADR's encoding, written out again here: raw domain tag, then u32-big-endian length-prefixed UTF-8 fields. */
const field = (text: string) => { const body = Buffer.from(text, "utf8"), length = Buffer.alloc(4); length.writeUInt32BE(body.length); return Buffer.concat([length, body]) }
const expected = (key: Uint8Array, id: string, slug: string, created: number) =>
  createHmac("sha256", key).update("loom.session-fp.v1", "utf8").update(field(id)).update(field(slug)).update(field(String(created))).digest("hex").toUpperCase()

const createdOf = (row: SessionRow) => row.time as number
const rowOf = (id: string) => DEFAULT_ROWS.find(row => row.id === id)!
/** The native record the caller would have just read for `id`, consistent with the fixture's row unless `over` says otherwise. */
const nativeOf = (id: string, over: { created?: unknown; updated?: unknown; projectID?: unknown; directory?: unknown } = {}): NativeRecord => {
  const row = rowOf(id)
  return {
    id, projectID: "projectID" in over ? over.projectID : PROJECT, location: { directory: "directory" in over ? over.directory : (row.directory ?? WORK) },
    time: { created: "created" in over ? over.created : createdOf(row), updated: "updated" in over ? over.updated : row.updated },
  }
}

/** A real shared reader behind a counting seam: every operation is the reader's own; the seam only counts snapshots and records the requests. */
type Counting = SharedReader & { snapshots: number; requests: unknown[] }
function counting(reader: SharedReader): Counting {
  const seam: Counting = {
    snapshots: 0, requests: [] as unknown[],
    engine: reader.engine,
    read: (ids: readonly string[]) => reader.read(ids),
    readLookup: (request: Parameters<SharedReader["readLookup"]>[0], projectID: string) => { seam.snapshots++; seam.requests.push(request); return reader.readLookup(request, projectID) },
    readRecipients: (session: string, candidates: Parameters<SharedReader["readRecipients"]>[1]) => reader.readRecipients(session, candidates),
    dispose: () => reader.dispose(),
    state: () => reader.state(),
  }
  return seam
}

type World = {
  fixture: Fixture; reader: ReturnType<typeof counting>; real: SharedReader; dir: string; path: string; db: Database; connection: RetirableSQL; store: Store
  lifetime: AbortController; owner: SessionMarkOwner; key(): Buffer; rows(sql: string, ...params: unknown[]): Record<string, unknown>[]; ledgerMarks(id: string): string[]; closeStore(): void
}
const worlds: World[] = []
afterEach(() => { for (const w of worlds.splice(0)) { w.owner?.close(); w.closeStore(); rmSync(w.dir, { recursive: true, force: true }) } })

async function world(options: { store?: StoreOptions | undefined; rows?: readonly SessionRow[]; bindOwner?: boolean; wrap?: (real: RetirableSQL) => SQL; reader?: (real: SharedReader) => SharedReader } = {}): Promise<World> {
  const fixture = createFixture()
  rebuildSessions(fixture, options.rows ?? DEFAULT_ROWS)
  const real = await fixture.bind()
  const reader = counting(options.reader ? options.reader(real) : real)
  const dir = mkdtempSync(join(tmpdir(), "loom-mark-owner-"))
  const path = join(dir, "ledger.sqlite")
  const db = new Database(path)
  const connection = sqliteConnection(db)
  const store = new Store(options.wrap ? options.wrap(connection) : connection, "", false, "store" in options ? options.store : INSTALL)
  const lifetime = new AbortController()
  const owner = options.bindOwner === false ? (undefined as never) : bind({ store, reader, lifetime: lifetime.signal })
  const w: World = {
    fixture, reader, real, dir, path, db, connection, store, lifetime, owner,
    key: () => { const row = db.query("SELECT key FROM session_fingerprint_key").get() as { key: Uint8Array } | null; if (!row) throw new Error("no key row"); return Buffer.from(row.key) },
    rows: (sql, ...params) => db.query(sql).all(...(params as never[])) as Record<string, unknown>[],
    ledgerMarks: id => w.rows("SELECT role,kind,basis,hex(fp) AS fp,session_id FROM session_lifetime_mark WHERE subject='ledger' AND subject_id=(SELECT seq FROM ledger WHERE id=?) ORDER BY role", id)
      .map(m => `${m.role}:${m.kind}:${m.basis ?? "-"}:${labelOf(w, String(m.fp))}:${m.session_id}`),
    closeStore: () => { try { db.close(true) } catch { /* retired already */ } },
  }
  worlds.push(w)
  return w
}
/** A fingerprint as the Session whose expected HMAC it equals (`A`, `B`, or `A'` for A after a replacement), or `?` for a value the oracle does not recognise. */
const labelOf = (w: World, fpHex: string): string => {
  let key: Buffer
  try { key = w.key() } catch { return "?" }
  const known: [string, string][] = [
    ["A", expected(key, A, SLUG[A]!, createdOf(rowOf(A)))], ["B", expected(key, B, SLUG[B]!, createdOf(rowOf(B)))],
    ["A'", expected(key, A, REPLACEMENT.slug, createdOf(rowOf(A)))],
  ]
  return known.find(([, hex]) => hex === fpHex)?.[0] ?? "?"
}
const REPLACEMENT = { slug: "swift-lynx" }
const FP = (w: World, id: string) => expected(w.key(), id, SLUG[id]!, createdOf(rowOf(id)))
const normalized = (value: unknown) => String(value).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<id>").replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<time>").replace(/[0-9a-f]{64}/g, "<hash>")
const snapshot = (w: World) => ({
  ledger: w.rows("SELECT seq,action_id,session_id,kind,data FROM ledger ORDER BY seq").map(r => ({ ...r, action_id: normalized(r.action_id), data: normalized(r.data) })),
  plans: w.rows("SELECT revision,json_extract(data,'$.saved_by.session_id') AS saved_by FROM plans ORDER BY action_id,revision"),
  focus: w.rows("SELECT session_id,data FROM focus ORDER BY session_id").map(r => ({ session_id: r.session_id, cleared: r.data === "null" })),
})

for (const version of HOST_VERSIONS) {
  suite(`ADR-014 F3a owner binding, host profile ${version} (fixture)`, () => {
    beforeEach(() => { currentVersion = version; useHostVersion(version) })

    // ---- binding ------------------------------------------------------------------------------------------------------------------

    test(`it binds once, in order: the key row is created at binding and nowhere else, and is the HMAC key of every fingerprint${TAG}`, async () => {
      const w = await world()
      expect(w.owner.state()).toEqual({ status: "on" })
      const row = w.db.query("SELECT key,key_id FROM session_fingerprint_key").get() as { key: Uint8Array; key_id: Uint8Array }
      expect(row.key.length).toBe(32)
      expect(Buffer.from(row.key_id).toString("hex")).toBe(createHmac("sha256", row.key).update("loom.key-id.v1", "utf8").digest().subarray(0, 8).toString("hex"))
      expect(w.rows("SELECT 1 FROM session_fingerprint_key").length).toBe(1)
      // Capture uses the loaded key and never touches the key row again.
      const writes: string[] = []
      const watching = await world({ wrap: real => ({ get inTransaction() { return real.inTransaction }, retire: () => real.retire(), exec: sql => real.exec(sql), prepare: sql => { writes.push(sql); return real.prepare(sql) } }) })
      writes.length = 0
      watching.store.select(A, undefined, watching.owner.author(A, nativeOf(A)))
      expect(writes.filter(sql => /session_fingerprint_key/.test(sql))).toEqual([])
      // A second owner on the same file, over its own connection and Store, loads the same key and creates no second row.
      const second = new Database(w.path)
      try {
        const store = new Store(sqliteConnection(second), "", false, INSTALL)
        const again = bind({ store, reader: w.reader })
        expect(again.state()).toEqual({ status: "on" })
        expect(w.rows("SELECT 1 FROM session_fingerprint_key").length).toBe(1)
        const first = w.store.create("Synthetic", "goal", actor(A), w.owner.author(A, nativeOf(A)))
        w.store.select(B, { action_id: first.id })
        const marks = w.rows("SELECT hex(fp) AS fp FROM session_lifetime_mark WHERE subject='focus'")
        expect(marks).toEqual([{ fp: FP(w, A) }])
        const viaSecond = store.create("Synthetic", "goal", actor(A), again.author(A, nativeOf(A)))
        expect(viaSecond.id).not.toBe(first.id)
        expect(w.rows("SELECT hex(fp) AS fp FROM session_lifetime_mark WHERE subject='focus'")).toEqual([{ fp: FP(w, A) }]) // Same K, same event: the same fingerprint.
        again.close()
      } finally { second.close(true) }
    })

    test(`it is off for each reason, with a fixed code, and a refused binding creates no key row, loads no key and builds no capture${TAG}`, async () => {
      const keyRows = (db: Database) => (db.query("SELECT name FROM sqlite_schema WHERE name='session_fingerprint_key'").get() ? (db.query("SELECT count(*) AS n FROM session_fingerprint_key").get() as { n: number }).n : -1)
      const nothing = (owner: SessionMarkOwner, reader: Counting) => {
        expect(owner.author(A, nativeOf(A))).toBeUndefined()
        expect(owner.record(A, nativeOf(A), "implicit")).toBeUndefined()
        expect(owner.finish()).toBeUndefined()
        expect(owner.origin()).toBeUndefined()
        expect(owner.lend()).toBeNull() // ARS-025 12.3: an owner that is off lends no key and no key ID, for every reason
        expect(reader.snapshots).toBe(0) // No capture is built, so the reader is never asked.
      }
      // A Store that never opted in: no private object exists, and none is created for it.
      const plain = await world({ store: undefined })
      expect(plain.owner.state()).toEqual({ status: "off", reason: "schema-unavailable" })
      expect(keyRows(plain.db)).toBe(-1)
      nothing(plain.owner, plain.reader)
      // Every case below opens its own Store on one file: a Store is bound once, so a case never reuses another's.
      const fixture = createFixture()
      rebuildSessions(fixture)
      const dir = mkdtempSync(join(tmpdir(), "loom-mark-owner-"))
      const path = join(dir, "ledger.sqlite")
      const opened: Database[] = []
      const fresh = () => { const o = open(path); opened.push(o.db); return o.store }
      const loads = (store: Store) => spyOn(store, "loadSessionFingerprintKey")
      try {
        const live = counting(await fixture.bind())
        // The reader is not ready: no key either, because a key is created when a reader is bound, not before.
        const down = await fixture.bind()
        down.dispose()
        let store = fresh(), spy = loads(store)
        let owner = bind({ store, reader: counting(down) })
        expect(owner.state()).toEqual({ status: "off", reason: "reader-unavailable" })
        expect(spy).not.toHaveBeenCalled()
        expect(keyRows(opened[0]!)).toBe(0)
        expect(owner.author(A, nativeOf(A))).toBeUndefined()
        // A lifetime that is already over.
        store = fresh(); spy = loads(store)
        const ended = new AbortController()
        ended.abort()
        owner = bind({ store, reader: live, lifetime: ended.signal })
        expect(owner.state()).toEqual({ status: "off", reason: "closed" })
        expect(spy).not.toHaveBeenCalled()
        expect(keyRows(opened[0]!)).toBe(0)
        nothing(owner, live)
        // No explicit qualification, or one that is not for this reader's engine, proves nothing: no key, no snapshot, no capture.
        const unqualified: [string, unknown][] = [
          ["no qualification", undefined],
          ["a qualification that is not an object", "session-fingerprint-read"],
          ["another capability", qualification(live, { capability: "dashboard-placement" })],
          ["an empty host version", qualification(live, { hostVersion: "" })],
          ["a host version that is not text", qualification(live, { hostVersion: 251 })],
          ["another SQLite version than the reader's engine", qualification(live, { sqliteVersion: "3.0.0" })],
          ["no SQLite version", qualification(live, { sqliteVersion: undefined })],
        ]
        for (const [label, q] of unqualified) {
          store = fresh(); spy = loads(store)
          owner = bind({ store, reader: live, qualification: q })
          expect(owner.state(), label).toEqual({ status: "off", reason: "unqualified" })
          expect(spy, label).not.toHaveBeenCalled()
          expect(keyRows(opened[0]!), label).toBe(0)
          nothing(owner, live)
        }
        // A reader whose engine probe failed or found no version qualifies nothing, whatever the caller states.
        for (const engine of [{ failure: "engine-version" }, {}, { sqliteVersion: live.engine.sqliteVersion, failure: "engine-version" }] as const) {
          store = fresh(); spy = loads(store)
          const broken = { ...live, engine } as unknown as Counting
          owner = bind({ store, reader: broken, qualification: qualification(live) })
          expect(owner.state()).toEqual({ status: "off", reason: "unqualified" })
          expect(spy).not.toHaveBeenCalled()
        }
        expect(keyRows(opened[0]!)).toBe(0)
        // Misuse is a fixed TypeError, never an off state that hides it, and it does not use up the Store's one binding.
        store = fresh()
        for (const bad of [{}, { store }, { store, reader: live, projectID: "", lifetime: new AbortController().signal }, { store, reader: live, projectID: PROJECT, lifetime: {} }] as never[])
          expect(thrown(() => bindSessionMarkOwner(bad))).toMatchObject({ name: "TypeError", message: "Invalid Session mark owner binding" })
        owner = bind({ store, reader: live })
        expect(owner.state()).toEqual({ status: "on" })
        expect(keyRows(opened[0]!)).toBe(1)
        owner.close()
        // A key row that is not the HMAC of its key is never repaired or replaced: no tracking for this owner, and the row is as it was.
        opened[0]!.exec("UPDATE session_fingerprint_key SET key_id = x'0000000000000000'")
        expect(bind({ store: fresh(), reader: live }).state()).toEqual({ status: "off", reason: "key-unavailable" })
        expect((opened[0]!.query("SELECT hex(key_id) AS id FROM session_fingerprint_key").get() as { id: string }).id).toBe("0000000000000000")
      } finally { for (const db of opened) db.close(true); rmSync(dir, { recursive: true, force: true }) }
      // A Store whose opt-in found a defective object has nothing to carry marks, and the object is exactly as it was.
      const defective = await world({ store: undefined })
      defective.db.exec("CREATE TABLE session_lifetime_mark(subject TEXT)")
      const reopened = open(defective.path)
      try {
        expect(reopened.store.sessionMarkInstall()).toEqual({ status: "off", reason: "defective" })
        const spy = loads(reopened.store)
        expect(bind({ store: reopened.store, reader: defective.reader }).state()).toEqual({ status: "off", reason: "schema-unavailable" })
        expect(spy).not.toHaveBeenCalled()
        expect(defective.rows("SELECT sql FROM sqlite_schema WHERE name='session_lifetime_mark'")).toEqual([{ sql: "CREATE TABLE session_lifetime_mark(subject TEXT)" }])
      } finally { reopened.db.close(true) }
    })

    test(`a Store is bound once for its whole life, whatever its owner became: a second binding is off and loads nothing, before and after a close, an abort or a refusal${TAG}`, async () => {
      const w = await world({ bindOwner: false })
      const spy = spyOn(w.store, "loadSessionFingerprintKey")
      const first = bind({ store: w.store, reader: w.reader })
      expect(first.state()).toEqual({ status: "on" })
      expect(spy).toHaveBeenCalledTimes(1)
      // A live owner is not replaced, shared or disturbed by a second one.
      const second = bind({ store: w.store, reader: w.reader })
      expect(second.state()).toEqual({ status: "off", reason: "already-bound" })
      expect(spy).toHaveBeenCalledTimes(1)
      const snapshots = w.reader.snapshots
      expect([second.author(A, nativeOf(A)), second.record(A, nativeOf(A), "explicit"), second.finish(), second.origin()]).toEqual([undefined, undefined, undefined, undefined])
      second.close()
      expect(w.reader.snapshots).toBe(snapshots)
      expect(first.state()).toEqual({ status: "on" })
      expect(first.author(A, nativeOf(A))!.author).toBeDefined() // Closing the refused one zeroed nothing of the first's key.
      // A closed owner is final: it is not replaced by a live one.
      first.close()
      expect(first.state()).toEqual({ status: "off", reason: "closed" })
      expect(bind({ store: w.store, reader: w.reader }).state()).toEqual({ status: "off", reason: "already-bound" })
      expect(spy).toHaveBeenCalledTimes(1)
      // An owner that never came on (here: an ended lifetime, an unqualified binding) still used up its Store.
      for (const refused of [{ lifetime: (() => { const c = new AbortController(); c.abort(); return c.signal })() }, { qualification: undefined }]) {
        const other = open(w.path)
        try {
          const store = other.store, loads = spyOn(store, "loadSessionFingerprintKey")
          const first = bind({ store, reader: w.reader, ...refused })
          expect(first.state()).toMatchObject({ status: "off" })
          expect(bind({ store, reader: w.reader }).state()).toEqual({ status: "off", reason: "already-bound" })
          expect(loads).not.toHaveBeenCalled()
        } finally { other.db.close(true) }
      }
      expect(w.rows("SELECT 1 FROM session_fingerprint_key").length).toBe(1)
    })

    // ---- the writes -----------------------------------------------------------------------------------------------------------------

    test(`every write path of the Store and the Collaboration stores marks whose fingerprints equal the oracle's HMAC of the actor's own admitted Session${TAG}`, async () => {
      const w = await world()
      const { owner, store } = w
      const nativeA = nativeOf(A), nativeB = nativeOf(B)
      const action = store.create("Synthetic", "goal", actor(A), owner.author(A, nativeA))
      expect(w.rows("SELECT subject,subject_id,role,session_id,kind,basis,hex(fp) AS fp,ledger_hw FROM session_lifetime_mark WHERE subject='focus'")).toEqual([
        { subject: "focus", subject_id: A, role: "author", session_id: A, kind: "direct", basis: null, fp: FP(w, A), ledger_hw: 0 }])
      const plan = store.savePlan(action.id, 0, NODES, actor(A), owner.author(A, nativeA))
      expect(w.rows("SELECT subject,subject_id,role,session_id,kind,hex(fp) AS fp FROM session_lifetime_mark WHERE subject='plan'")).toEqual([
        { subject: "plan", subject_id: `${plan.revision}:${action.id}`, role: "author", session_id: A, kind: "direct", fp: FP(w, A) }])

      // A start applies the saved selection (implicit) and copies the focus mark; its matched finish copies both, and takes no fingerprint.
      const reads = w.reader.snapshots
      const started = store.startObservation(actor(A), startData("c1"), owner.author(A, nativeA))
      expect(started.action_id).toBe(action.id)
      expect(w.ledgerMarks(started.id)).toEqual(["author:direct:implicit:A:ses_ok", "selection:copied:-:A:ses_ok"])
      expect(w.reader.snapshots).toBe(reads + 1)
      const finished = store.finishObservation(actor(A), finishData("c1"), true, true, owner.finish())!
      expect(w.ledgerMarks(finished.id)).toEqual(["author:copied:implicit:A:ses_ok", "selection:copied:-:A:ses_ok"])
      expect(w.reader.snapshots).toBe(reads + 1) // A finish reads nothing: a delayed finish can never acquire a replacement's fingerprint.
      const claim = store.record(actor(A), store.selected(A), { kind: "claim", statement: "implicit" }, owner.record(A, nativeA, "implicit"))
      expect(w.ledgerMarks(claim.id)).toEqual(["author:direct:implicit:A:ses_ok", "selection:copied:-:A:ses_ok"])
      const named = store.record(actor(A), { action_id: action.id }, { kind: "claim", statement: "explicit" }, owner.record(A, nativeA, "explicit"))
      expect(w.ledgerMarks(named.id)).toEqual(["author:direct:explicit:A:ses_ok"])
      store.select(B, { action_id: action.id }, owner.author(B, nativeB))
      expect(w.rows("SELECT subject_id,hex(fp) AS fp FROM session_lifetime_mark WHERE subject='focus' ORDER BY subject_id")).toEqual([{ subject_id: B, fp: FP(w, B) }, { subject_id: A, fp: FP(w, A) }]) // ses_new sorts before ses_ok

      // Collaboration: the actor gets the only direct mark; the origins it names get copies of the source's author mark, and nothing chains.
      const question = store.collaboration.ask(actor(A), store.selected(A), QUESTION, {}, owner.author(A, nativeA))
      expect(w.ledgerMarks(question.id)).toEqual(["author:direct:implicit:A:ses_ok", "selection:copied:-:A:ses_ok"])
      const answer = store.collaboration.answer(actor(B, "fixture-reviewer"), { question_id: question.id, answer: "An answer" }, undefined, owner.author(B, nativeB))
      expect(w.ledgerMarks(answer.record.id)).toEqual(["author:direct:explicit:B:ses_new", "ref:question_id:copied:-:A:ses_ok"])
      const routed = store.collaboration.ask(actor(A), store.selected(A), ROUTED, ROUTE, owner.author(A, nativeA))
      const binding = store.collaboration.bindRespondent(routed.id, "R", "research", undefined, owner.origin())
      expect(binding.agent).toBe("system")
      expect(w.ledgerMarks(binding.id)).toEqual(["ref:question_id:copied:-:A:ses_ok"]) // A system record: no author mark and no basis.
      const blocking = store.collaboration.ask(actor(A), store.selected(A), BLOCKING, {}, owner.author(A, nativeA))
      const committed = store.collaboration.answer(actor(B, "fixture-reviewer"), { question_id: blocking.id, answer: "An answer" }, undefined, owner.author(B, nativeB))
      const annotation = store.collaboration.annotateAnswerHandoff(committed, resumeData(committed), owner.origin())
      expect(w.ledgerMarks(annotation.id)).toEqual(["ref:answer_id:copied:-:B:ses_new", "ref:question_id:copied:-:A:ses_ok"])
      const ref = workReference(store.action(action.id), store.plan(action.id), "n1")
      const done = store.collaboration.complete(actor(A), { work_ref: ref, statement: "done" }, owner.author(A, nativeA))
      expect(w.ledgerMarks(done.id)).toEqual(["author:direct:explicit:A:ses_ok"])
      store.select(A, { action_id: action.id, node_id: "n1" }, owner.author(A, nativeA))
      const reopened = store.collaboration.reopen(actor(A), store.selected(A)!, "again", owner.record(A, nativeA, "implicit"))
      expect(w.ledgerMarks(reopened.id)).toEqual(["author:direct:implicit:A:ses_ok", "selection:copied:-:A:ses_ok"])

      // No mark is invented: every stored fingerprint is the oracle's HMAC of a real Session, under the one key.
      const every = w.rows("SELECT hex(fp) AS fp, hex(key_id) AS key_id FROM session_lifetime_mark")
      expect(every.length).toBeGreaterThan(20)
      expect(every.every(m => m.fp === FP(w, A) || m.fp === FP(w, B))).toBe(true)
      expect(new Set(every.map(m => m.key_id)).size).toBe(1)
    })

    test(`a replacement of the same Session ID has another slug and so another fingerprint: its saved selection is not inherited, and a valid reselection works${TAG}`, async () => {
      const w = await world()
      const { owner, store } = w
      const action = store.create("Synthetic", "goal", actor(A), owner.author(A, nativeOf(A)))
      expect(store.startObservation(actor(A), startData("before"), owner.author(A, nativeOf(A))).action_id).toBe(action.id)
      // The host reuses the ID for a new Session: same ID and creation time are not enough, because the slug differs.
      w.fixture.write("UPDATE session_v2 SET slug=? WHERE id=?", REPLACEMENT.slug, A)
      const blocked = store.startObservation(actor(A), startData("replaced"), owner.author(A, nativeOf(A)))
      expect(blocked.action_id).toBeUndefined()
      expect(blocked.data.work_scope).toEqual({ status: "unscoped" })
      expect(w.ledgerMarks(blocked.id)).toEqual(["author:direct:none:A':ses_ok"])
      expect(store.selected(A)).toEqual({ action_id: action.id }) // The saved selection itself is untouched.
      // The replacement selects its own Action: from then on its records inherit normally and copy its own focus mark.
      const mine = store.create("Mine", "goal", actor(A), owner.author(A, nativeOf(A)))
      const applied = store.startObservation(actor(A), startData("after"), owner.author(A, nativeOf(A)))
      expect(applied.action_id).toBe(mine.id)
      expect(w.ledgerMarks(applied.id)).toEqual(["author:direct:implicit:A':ses_ok", "selection:copied:-:A':ses_ok"])
    })

    test(`another creation time is a mismatch the reader keeps private: no fingerprint, so nothing is blocked and the record is written without a direct mark${TAG}`, async () => {
      const w = await world()
      const { owner, store } = w
      const action = store.create("Synthetic", "goal", actor(A), owner.author(A, nativeOf(A)))
      w.fixture.write("UPDATE session_v2 SET time_created=? WHERE id=?", createdOf(rowOf(A)) + 1, A)
      const capture = owner.author(A, nativeOf(A))
      expect(capture).toEqual({}) // An optional miss: tracking is on, this event has no author.
      const started = store.startObservation(actor(A), startData("moved"), capture)
      expect(started.action_id).toBe(action.id) // Nothing but a comparable, different fingerprint blocks the saved selection.
      expect(w.ledgerMarks(started.id)).toEqual(["selection:copied:-:A:ses_ok"]) // The copy of the focus mark stands alone.
    })

    test(`every optional miss is a capture with no author: the record is still written, nothing is blocked and no direct mark exists${TAG}`, async () => {
      const w = await world()
      const { owner, store } = w
      const action = store.create("Synthetic", "goal", actor(A), owner.author(A, nativeOf(A)))
      const misses: [string, string, NativeRecord][] = [
        ["a native record of another Session", A, nativeOf(B)],
        ["a Session in a workspace", "ses_placed", nativeOf("ses_placed")],
        ["a Session in another directory", "ses_moved", nativeOf("ses_moved", { directory: WORK })],
        ["a Session of another project", "ses_foreign", nativeOf("ses_foreign")],
        ["a Session the database does not have", "ses_gone", { id: "ses_gone", projectID: PROJECT, location: { directory: WORK }, time: { created: 1, updated: 1 } }],
        ["a native record without a directory", A, { id: A, projectID: PROJECT, time: { created: createdOf(rowOf(A)), updated: 100 } }],
        ["a native creation time that is not a number", A, nativeOf(A, { created: "1700000000000" })],
        ["a native record older than the database's row", A, nativeOf(A, { updated: 99999 })],
      ]
      for (const [index, [label, session, native]] of misses.entries()) {
        const spent = w.reader.snapshots
        const capture = owner.author(session, native)
        expect(capture, label).toEqual({})
        // A record that is not the actor's own is refused before the reader is asked: it costs no snapshot and can never be answered for another Session.
        if (native.id !== session) expect(w.reader.snapshots, label).toBe(spent)
        const written = store.startObservation(actor(session), startData(`miss${index}`), capture)
        expect(written.session_id, label).toBe(session)
        expect(w.rows("SELECT 1 FROM session_lifetime_mark WHERE subject='ledger' AND subject_id=(SELECT seq FROM ledger WHERE id=?) AND role='author'", written.id), label).toEqual([])
      }
      expect(store.startObservation(actor(A), startData("applied"), owner.author(A, nativeOf(B))).action_id).toBe(action.id)
      // A reader that has since latched or been disposed is the same optional miss: the owner stays on, the record is written.
      w.real.dispose()
      expect(w.reader.state()).not.toBe("ready")
      expect(owner.state()).toEqual({ status: "on" })
      const late = owner.author(A, nativeOf(A))
      expect(late).toEqual({})
      expect(store.startObservation(actor(A), startData("late"), late).action_id).toBe(action.id)
    })

    // ---- lifetime, state and privacy ------------------------------------------------------------------------------------------------

    test(`it reads again for every event and keeps nothing: the reader is asked once per capture, with exactly that native record, and the owner holds no per-event state${TAG}`, async () => {
      const w = await world()
      const { owner } = w
      w.reader.requests.length = 0
      w.reader.snapshots = 0
      const first = owner.author(A, nativeOf(A))!.author!
      w.fixture.write("UPDATE session_v2 SET slug=? WHERE id=?", REPLACEMENT.slug, A)
      const second = owner.author(A, nativeOf(A))!.author!
      expect(w.reader.snapshots).toBe(2)
      expect(Buffer.from(first.fp).toString("hex").toUpperCase()).toBe(expected(w.key(), A, SLUG[A]!, createdOf(rowOf(A))))
      expect(Buffer.from(second.fp).toString("hex").toUpperCase()).toBe(expected(w.key(), A, REPLACEMENT.slug, createdOf(rowOf(A)))) // Not cached: the second event sees the replacement.
      expect(Buffer.from(first.keyId).equals(Buffer.from(second.keyId))).toBe(true)
      expect(w.reader.requests).toEqual([{ kind: "ordinary", sessions: [nativeOf(A)] }, { kind: "ordinary", sessions: [nativeOf(A)] }])
      owner.finish(); owner.origin(); owner.state()
      expect(w.reader.snapshots).toBe(2)
      // The owner is functions only: no record, slug, fingerprint, result or receipt hangs off it.
      // F5 (ARS-024 section 14.1 and 14.3 rule 4) adds `authored` and `recorded`, which build the capture arguments from evidence the capture took in its own one snapshot.
      // F4 (ARS-025 section 12.3) replaces the bare `key` with `lend`: K and its key ID, lent per snapshot through the one door the key leaves the owner by.
      expect(Object.keys(owner).sort()).toEqual(["author", "authored", "close", "finish", "lend", "origin", "record", "recorded", "state"])
      expect(JSON.stringify(owner)).toBe("{}")
    })

    test(`closing, or the end of its lifetime, zeroes the key and turns it off for good; a Store write goes on as before${TAG}`, async () => {
      const w = await world({ bindOwner: false })
      // The array the Store handed over is the one the owner holds: observe it through the real method.
      const loaded: Uint8Array[] = []
      const original = w.store.loadSessionFingerprintKey.bind(w.store)
      spyOn(w.store, "loadSessionFingerprintKey").mockImplementation(() => { const result = original(); if (result.status === "ready") loaded.push(result.key); return result })
      const lifetime = new AbortController()
      const owner = bind({ store: w.store, reader: w.reader, lifetime: lifetime.signal })
      expect(loaded.length).toBe(1)
      expect(loaded[0]!.some(byte => byte !== 0)).toBe(true)
      expect(owner.author(A, nativeOf(A))!.author).toBeDefined()
      lifetime.abort()
      expect(loaded[0]!.every(byte => byte === 0)).toBe(true)
      expect(owner.state()).toEqual({ status: "off", reason: "closed" })
      const snapshots = w.reader.snapshots
      expect([owner.author(A, nativeOf(A)), owner.record(A, nativeOf(A), "explicit"), owner.finish(), owner.origin()]).toEqual([undefined, undefined, undefined, undefined])
      expect(w.reader.snapshots).toBe(snapshots)
      owner.close(); owner.close() // Idempotent, and the abort listener is gone.
      const written = w.store.record(actor(A), undefined, { kind: "claim", statement: "written after close" }, owner.record(A, nativeOf(A), "explicit"))
      expect(written.kind).toBe("claim")
      expect(w.ledgerMarks(written.id)).toEqual([])
      // An explicit close does the same, on a Store of its own (this one is spent).
      const other = open(w.path)
      try {
        const keys: Uint8Array[] = []
        const load = other.store.loadSessionFingerprintKey.bind(other.store)
        spyOn(other.store, "loadSessionFingerprintKey").mockImplementation(() => { const result = load(); if (result.status === "ready") keys.push(result.key); return result })
        const second = bind({ store: other.store, reader: w.reader })
        expect(keys.length).toBe(1)
        expect(keys[0]!.some(byte => byte !== 0)).toBe(true)
        second.close()
        expect(second.state()).toEqual({ status: "off", reason: "closed" })
        expect(keys[0]!.every(byte => byte === 0)).toBe(true)
      } finally { other.db.close(true) }
    })

    test(`lend (ARS-025 12.3): the owner's own K and its F1 key ID while on, each call a fresh frozen pair with a fresh key ID, and nothing once it is closed or aborted${TAG}`, async () => {
      const w = await world({ bindOwner: false })
      const loaded: Uint8Array[] = []
      const original = w.store.loadSessionFingerprintKey.bind(w.store)
      spyOn(w.store, "loadSessionFingerprintKey").mockImplementation(() => { const result = original(); if (result.status === "ready") loaded.push(result.key); return result })
      const lifetime = new AbortController()
      const owner = bind({ store: w.store, reader: w.reader, lifetime: lifetime.signal })
      const snapshots = w.reader.snapshots
      const first = owner.lend()!
      const second = owner.lend()!
      expect(first).not.toBeNull()
      expect(Object.keys(first)).toEqual(["key", "keyId"])
      expect(Object.isFrozen(first)).toBe(true)
      // The key is the owner's own array (the one the Store handed over), not a copy: lending creates no second holder, and the owner's close zeroes it.
      expect(first.key).toBe(loaded[0])
      expect(second.key).toBe(first.key)
      expect(Buffer.from(first.key).equals(w.key())).toBe(true)
      // The key ID is the written rule (HMAC of the raw tag alone, first 8 bytes) over that key, and is the very value the Store's row and every fingerprint carry.
      const oracle = createHmac("sha256", w.key()).update("loom.key-id.v1", "utf8").digest().subarray(0, 8)
      expect(Buffer.from(first.keyId).equals(oracle)).toBe(true)
      expect(Buffer.from(w.rows("SELECT key_id FROM session_fingerprint_key")[0]!.key_id as Uint8Array).equals(oracle)).toBe(true)
      expect(Buffer.from(owner.author(A, nativeOf(A))!.author!.keyId).equals(oracle)).toBe(true)
      // A borrower that changes its key ID changes nobody else's, and the next call is the right one again.
      first.keyId.fill(0xff)
      expect(Buffer.from(second.keyId).equals(oracle)).toBe(true)
      expect(Buffer.from(owner.lend()!.keyId).equals(oracle)).toBe(true)
      expect(w.reader.snapshots).toBe(snapshots + 1) // lending reads nothing: the one snapshot is the author capture above
      lifetime.abort()
      expect(owner.lend()).toBeNull()
      expect(first.key.every(byte => byte === 0)).toBe(true) // what was lent is zeroed with the owner: no copy of K outlives it
      // An explicit close does the same.
      const other = open(w.path)
      try {
        const closing = bind({ store: other.store, reader: w.reader })
        expect(closing.lend()).not.toBeNull()
        closing.close()
        expect(closing.lend()).toBeNull()
      } finally { other.db.close(true) }
    })

    test(`no slug, key or fingerprint reaches a log, an error, the owner's state or any byte of the Store; the only private rows are in the two private tables${TAG}`, async () => {
      const spies = (["log", "info", "warn", "error", "debug", "trace"] as const).map(method => spyOn(console, method).mockImplementation(() => {}))
      try {
        const w = await world()
        const { owner, store } = w
        const action = store.create("Synthetic", "goal", actor(A), owner.author(A, nativeOf(A)))
        store.startObservation(actor(A), startData("p1"), owner.author(A, nativeOf(A)))
        w.fixture.write("UPDATE session_v2 SET slug=? WHERE id=?", REPLACEMENT.slug, A)
        store.startObservation(actor(A), startData("p2"), owner.author(A, nativeOf(A)))
        store.collaboration.ask(actor(B), undefined, QUESTION, {}, owner.author(B, nativeOf(B)))
        expect(action.id).toBeDefined()
        for (const spy of spies) expect(spy).not.toHaveBeenCalled()
        expect(JSON.stringify(owner.state())).not.toMatch(/otter|heron|lynx/)
        w.db.exec("PRAGMA wal_checkpoint(TRUNCATE)")
        const bytes = [w.path, w.path + "-wal"].filter(existsSync).map(file => readFileSync(file))
        for (const slug of [...Object.values(SLUG), REPLACEMENT.slug]) for (const file of bytes) expect(file.includes(Buffer.from(slug)), slug).toBe(false)
        // The 32 key bytes occur only in the key table's own row, and no fingerprint is outside the mark table.
        const key = w.key()
        const occurrences = (file: Buffer, needle: Buffer) => { let n = 0; for (let at = file.indexOf(needle); at >= 0; at = file.indexOf(needle, at + 1)) n++; return n }
        expect(bytes.reduce((n, file) => n + occurrences(file, key), 0)).toBe(1) // K is stored once, in its own row, and nowhere else.
        const others = w.rows("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT IN ('session_fingerprint_key','session_lifetime_mark') AND name NOT GLOB 'sqlite_*'")
        expect(others.length).toBeGreaterThan(3)
        for (const row of others) {
          const dump = JSON.stringify(w.rows(`SELECT * FROM "${row.name}"`))
          for (const secret of [key.toString("hex"), key.toString("base64"), FP(w, A), FP(w, B)]) expect(dump.toUpperCase().includes(secret.toUpperCase()), String(row.name)).toBe(false)
        }
        // The fixed errors carry no value.
        const refused = thrown(() => bindSessionMarkOwner({} as never))
        expect(String(refused)).toBe("TypeError: Invalid Session mark owner binding")
      } finally { for (const spy of spies) spy.mockRestore() }
    })

    test(`the records and rows written with the owner are those of the untracked write; marks are the only addition${TAG}`, async () => {
      const script = (w: World, capture: boolean) => {
        const { owner, store } = w
        const cap = <T>(make: () => T | undefined) => (capture ? make() : undefined)
        const action = store.create("Synthetic", "goal", actor(A), cap(() => owner.author(A, nativeOf(A))))
        store.savePlan(action.id, 0, NODES, actor(A), cap(() => owner.author(A, nativeOf(A))))
        const started = store.startObservation(actor(A), startData("c1"), cap(() => owner.author(A, nativeOf(A))))
        store.finishObservation(actor(A), finishData("c1"), true, true, cap(() => owner.finish()))
        store.record(actor(A), store.selected(A), { kind: "claim", statement: "claim", evidence_ids: [started.id] }, cap(() => owner.record(A, nativeOf(A), "implicit")))
        store.select(B, { action_id: action.id }, cap(() => owner.author(B, nativeOf(B))))
        store.select(B, undefined, cap(() => owner.author(B, nativeOf(B))))
        const question = store.collaboration.ask(actor(A), store.selected(A), QUESTION, {}, cap(() => owner.author(A, nativeOf(A))))
        store.collaboration.answer(actor(B, "fixture-reviewer"), { question_id: question.id, answer: "An answer" }, undefined, cap(() => owner.author(B, nativeOf(B))))
      }
      const tracked = await world(), untracked = await world({ store: undefined })
      script(tracked, true); script(untracked, false)
      expect(snapshot(tracked)).toEqual(snapshot(untracked))
      expect(tracked.rows("SELECT 1 FROM session_lifetime_mark").length).toBeGreaterThan(10)
      expect(untracked.db.query("SELECT 1 FROM sqlite_schema WHERE name GLOB 'session_lifetime_mark*'").get()).toBeNull()
    })
  })
}

// ---- always runs: nothing reaches the owner from a production source -------------------------------------------------------------------

test("the owner binding is gated: only the plugin imports it, binds it once behind the composition's gate, nothing lists the capability, and it builds no Store of its own", () => {
  const root = join(import.meta.dir, "..")
  const files = readdirSync(join(root, "src"), { recursive: true, withFileTypes: true }).filter(e => e.isFile() && e.name.endsWith(".ts")).map(e => join(e.parentPath, e.name))
  const naming = (pattern: RegExp) => files.filter(file => pattern.test(readFileSync(file, "utf8"))).map(file => file.slice(root.length + 1)).sort()
  // DELIBERATE PIN UPDATE (Action e3d57090, plugin capture qualification): the plugin is now the one importer and the one caller, behind `sessionMarksGate`
  // (`tests/session-marks-plugin-native.test.ts` pins the gate, the single call and the single `bound` callback). Before: no importer and no caller.
  // F5 (ARS-024 section 14): `src/session-capture.ts` imports the owner's TYPE only. It binds nothing and holds no key: `bindSessionMarkOwner` is still called by the plugin alone (pinned below).
  expect(naming(/from\s+"[^"]*session-mark-owner(\.js)?"|import\(\s*"[^"]*session-mark-owner/)).toEqual([join("src", "plugin.ts"), join("src", "session-capture.ts")])
  expect(naming(/export function bindSessionMarkOwner/)).toEqual([join("src", "session-mark-owner.ts")])
  expect(naming(/bindSessionMarkOwner\(/).filter(file => file !== join("src", "session-mark-owner.ts"))).toEqual([join("src", "plugin.ts")])
  for (const entry of ["server.ts", "package.json"]) expect(readFileSync(join(root, entry), "utf8"), entry).not.toMatch(/session-mark-owner|bindSessionMarkOwner/)
  // The ADR-012 capability is a NAME in the `HostCapability` type only and is listed by no profile (the type member is the one deliberate change to this file).
  const hostVersion = readFileSync(join(root, "src", "host-version.ts"), "utf8")
  expect(hostVersion.match(/fingerprint/g)).toHaveLength(2) // the type member and its comment
  expect(hostVersion).toMatch(/"request-local-routing" \| "session-fingerprint-read"\n/)
  expect(JSON.stringify(HOST_PROFILES)).not.toMatch(/fingerprint/)
  const owner = readFileSync(join(root, "src", "session-mark-owner.ts"), "utf8")
  expect(owner).not.toMatch(/new Store\(|process\.env|console\.|writeFile|appendFile|\bfetch\(|createHmac|randomBytes/) // It builds no Store, reads no environment, logs nothing and invents no cryptography.
  expect(owner).not.toMatch(/\bglobalThis\b|\bsetTimeout\b|\bsetInterval\b/)
  // The qualification is the caller's explicit input: the owner imports no host profile and never builds, defaults or looks one up.
  expect(owner).not.toMatch(/from\s+"[^"]*host-version|import\([^)]*host-version|hostProfile\(/)
})
