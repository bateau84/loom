import { test, expect, beforeAll, afterAll } from "bun:test"
import { Database } from "bun:sqlite"
import { createHash } from "node:crypto"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { Store } from "../src/store.js"
import { Store as BaselineStore } from "./fixtures/baseline-c9ffcfa/producer/store.js"
import { workReference } from "../src/collaboration.js"
import { taskContext, taskContextOrRecovery } from "../src/context.js"

// Execute the published procedure itself, not an independently implemented copy.
const manual = readFileSync(new URL("../docs/user-docs/manual-backup-restore.md", import.meta.url), "utf8")
const blocks = [...manual.matchAll(/```python\n([\s\S]*?)\n```/g)].map(match => match[1])
if (blocks.length !== 2) throw new Error("Expected the copy and verification Python blocks")
const [copyScript, verifyScript] = blocks
function python(script: string, args: string[], stopped = "yes") {
  return Bun.spawnSync(["python3", "-c", script, ...args], {
    env: { ...process.env, LOOM_WRITERS_STOPPED: stopped },
  })
}
function success(result: ReturnType<typeof python>) {
  expect(result.stderr.toString()).toBe("")
  expect(result.exitCode).toBe(0)
  return result.stdout.toString()
}
function files(directory: string) {
  return Object.fromEntries(readdirSync(directory).sort().map(name => [name,
    createHash("sha256").update(readFileSync(join(directory, name))).digest("hex")]))
}
const worker = { session_id: "worker", agent: "implementer" }
const primary = { session_id: "primary", agent: "coordinator" }

function seed(filename: string) {
  // The old producer is a legitimate upgrade input, not an operative candidate API.
  const db = new Database(filename), store = new BaselineStore(db, "isolated-fixture")
  try {
    const action = store.create("Qualified restore fixture", "Fixture only; not production acceptance", worker)
    const other = store.create("Unrelated Action", "Preserve independently", { session_id: "other", agent: "researcher" })
    const plan1 = store.savePlan(action.id, 0, [
      { id: "phase", kind: "phase", title: "Proof" },
      { id: "research", kind: "task", title: "Research", parent: "phase" },
      { id: "work", kind: "task", title: "Work", parent: "phase", depends_on: ["research"] },
      { id: "removed", kind: "task", title: "Historical task", parent: "phase" },
    ])
    const focus = { action_id: action.id, node_id: "work" }
    store.select(worker.session_id, focus)
    store.select("historical-session", { action_id: action.id, node_id: "removed" })
    const boundary = { tool: "read", observer_epoch: "fixture-epoch", input_digest: "fixture-input" }
    const start = store.startObservation(worker, { ...boundary, correlation_key: "paired", phase: "started" })
    const finish = store.finishObservation(worker, { ...boundary, correlation_key: "paired", phase: "finished", status: "completed", result_digest: "fixture-output" }, true)!
    const interrupted = store.startObservation(worker, { ...boundary, correlation_key: "interrupted", phase: "started" })
    const ambiguous = [1, 2].map(() => store.startObservation(worker, { ...boundary, correlation_key: "reused", phase: "started" }))
    const unpaired = store.finishObservation(worker, { ...boundary, correlation_key: "reused", phase: "finished", status: "completed" }, true)!
    const conclusions = (["result", "claim", "assessment", "qa"] as const).map(kind => store.record(worker, focus, {
      kind, statement: `${kind}: valid ONLY for the isolated fixture; not native execution proof.`,
      evidence_ids: [finish.id], artifact_refs: ["fixture://qualified-evidence"],
      ...(["assessment", "qa"].includes(kind) ? { verdict: "inconclusive" } : {}),
    }))
    const ref = workReference(action, plan1, "work")
    const assignment = store.collaboration.assign(primary, { assignment_id: "fixture-assignment", worker_session_id: worker.session_id, work_ref: ref })
    store.collaboration.execute(primary, { operation: "authorize-continuation", assignment_id: "fixture-assignment", continuation: "primary-native/v1" })
    const question = store.collaboration.ask(worker, focus, { assignment_id: "fixture-assignment", respondent: "researcher", statement: "Does this apply beyond the fixture?", background: "Isolated round-trip only" })
    const answer = store.collaboration.answer({ session_id: "research", agent: "researcher" }, { question_id: question.id, statement: "No; fixture only, not approval.", artifact_refs: ["fixture://answer"] })
    const intentID = answer.delivery.intent_id!
    // Local state only: no sender, native API, real request or admission receipt.
    const attempt = store.delivery.claim(intentID)!
    expect(store.delivery.start(intentID, attempt.attempt_id)).toBe(true)
    const completion = store.collaboration.complete(worker, { work_ref: ref, assignment_id: "fixture-assignment", statement: "Reported for the ORIGINAL contract only." })
    const removedCompletion = store.collaboration.complete(worker, { work_ref: workReference(action, plan1, "removed"), statement: "Historical report, not acceptance." })
    const plan2 = store.savePlan(action.id, 1, plan1.nodes.filter(n => n.id !== "removed").map(n => n.id === "work" ? { ...n, criteria: ["Changed contract"] } : n))
    const current = store.update(action.id, 1, { goal: "Changed goal requires reconfirmation" })
    const delivery = store.delivery.status(intentID)
    expect(delivery.transport).toBe("admission-uncertain")
    return { action, current, other, plan1, plan2, focus, start, finish, interrupted, ambiguous, unpaired, conclusions,
      ref, assignment, question, answer, intentID, completion, removedCompletion, delivery,
      projection: db.query("SELECT * FROM primary_deliveries ORDER BY intent_seq").all() }
  } finally { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); db.close() }
}

for (const mode of ["closed", "residual-WAL"] as const) test(`manual restore preserves meaningful Store state: ${mode}`, () => {
  const root = mkdtempSync(join(tmpdir(), "ALP02-restore-"))
  let inspection: Database | undefined
  try {
    const source = join(root, "source"), backup = join(root, "backup"), restored = join(root, "restored")
    const reference = join(root, "reference"), check = join(root, "check")
    mkdirSync(source)
    const filename = join(source, "ledger.sqlite"), fixture = seed(filename)
    let walActionID: string | undefined
    if (mode === "residual-WAL") {
      // Exit without SQLite close: the process is gone before any copy begins,
      // but its committed Action exists only in a genuine residual WAL.
      const child = Bun.spawnSync([process.execPath, "--eval", String.raw`
        import { Database } from "bun:sqlite";
        import { Store } from ${JSON.stringify(new URL("../src/store.ts", import.meta.url).pathname)};
        import { writeSync } from "node:fs";
        const db = new Database(${JSON.stringify(filename)});
        const store = new Store(db);
        db.exec("PRAGMA wal_autocheckpoint=0");
        const action = store.create("WAL-only Action", "Committed before stopped process", {session_id:"wal-session",agent:"fixture"});
        writeSync(1, action.id + "\n");
        process.kill(process.pid, "SIGKILL");
      `])
      expect(child.stderr.toString()).toBe("")
      expect(child.signalCode).toBe("SIGKILL")
      walActionID = child.stdout.toString().trim()
      expect(existsSync(filename + "-wal")).toBe(true)
      expect(readFileSync(filename + "-wal").length).toBeGreaterThan(32)
    }
    const original = files(source)
    success(python(copyScript, [filename, backup]))
    expect(files(source)).toEqual(original)
    expect(files(backup)).toEqual(original)
    success(python(copyScript, [join(backup, "ledger.sqlite"), restored]))
    expect(files(restored)).toEqual(original)
    success(python(copyScript, [join(backup, "ledger.sqlite"), reference]))
    success(python(copyScript, [join(restored, "ledger.sqlite"), check]))
    const audit = success(python(verifyScript, [join(reference, "ledger.sqlite"), join(check, "ledger.sqlite")]))
    expect(audit).toContain("TABLE action_versions 1")
    expect(audit).toContain("TABLE primary_deliveries 1")
    expect(audit).toContain(fixture.interrupted.id)
    expect(audit).toContain("ambiguous-host-call")
    inspection = new Database(join(check, "ledger.sqlite"))
    const store = new Store(inspection, "isolated-fixture")
    expect(store.list().items.map(a => a.id).sort()).toEqual([fixture.action.id, fixture.other.id, ...(walActionID ? [walActionID] : [])].sort())
    expect(store.action(fixture.action.id)).toEqual(fixture.current)
    expect(store.plan(fixture.action.id, 1)).toEqual(fixture.plan1)
    expect(store.plan(fixture.action.id, 2)).toEqual(fixture.plan2)
    expect(store.plan(fixture.action.id).nodes.find(n => n.id === "work")).toMatchObject({ parent: "phase", depends_on: ["research"], criteria: ["Changed contract"] })
    expect(store.selected(worker.session_id)).toEqual(fixture.focus)
    expect(store.selected("fresh-native-session")).toBeUndefined()
    const records = store.records({ session_id: worker.session_id, limit: 50 }).items
    const byID = new Map(records.map(record => [record.id, record]))
    expect(byID.get(fixture.finish.id)).toMatchObject({ ...fixture.finish, data: { start_id: fixture.start.id, attribution: "captured-at-start" } })
    expect(byID.get(fixture.interrupted.id)).toMatchObject(fixture.interrupted)
    expect(records.some(record => record.data.start_id === fixture.interrupted.id)).toBe(false)
    expect(store.hasUnfinishedObservationStart("interrupted")).toBe(true)
    for (const start of fixture.ambiguous) expect(byID.get(start.id)).toMatchObject(start)
    const unpaired = byID.get(fixture.unpaired.id)!
    expect(unpaired).toMatchObject({ id: fixture.unpaired.id, data: fixture.unpaired.data })
    expect(unpaired.data.attribution).toBe("ambiguous-host-call; not assigned to current work")
    for (const field of [unpaired.action_id, unpaired.node_id, unpaired.fingerprint, unpaired.data.start_id]) expect(field).toBeUndefined()
    expect(store.records({ action_id: fixture.action.id, limit: 50 }).items.some(record => record.id === unpaired.id)).toBe(false)
    for (const conclusion of fixture.conclusions) {
      expect(byID.get(conclusion.id)).toMatchObject(conclusion)
      expect(byID.get(conclusion.id)?.data.evidence_ids).toEqual([fixture.finish.id])
      expect(byID.get(conclusion.id)?.data.verification).toBe("agent-reported; not independently validated by Loom")
    }
    const context = taskContext(store, fixture.focus, 64000)
    for (const conclusion of fixture.conclusions) expect(context.records.find(record => record.id === conclusion.id)).toMatchObject({ contract_match: false })
    const recovery = taskContextOrRecovery(store, store.selected("historical-session")!, 64000)
    expect(recovery).toMatchObject({ recovery: { code: "task-not-in-current-plan" }, selection_unchanged: true })
    const thread = store.collaboration.thread(fixture.question.id)
    expect(thread.question).toMatchObject(fixture.question)
    expect(thread.answers).toHaveLength(1)
    expect(thread.answers[0]).toMatchObject({ id: fixture.answer.id, data: { question_id: fixture.question.id, statement: "No; fixture only, not approval." } })
    expect(store.records({ action_id: fixture.action.id, record_id: fixture.assignment.id }).items[0]).toMatchObject(fixture.assignment)
    const delivery = store.records({ action_id: fixture.action.id, record_id: fixture.intentID }).items[0]
    expect(delivery).toMatchObject({ id: fixture.intentID, data: { question_id: fixture.question.id, answer_id: fixture.answer.id, payload: { work_ref: fixture.ref } } })
    expect(inspection.query("SELECT * FROM primary_deliveries ORDER BY intent_seq").all()).toEqual(fixture.projection)
    expect(store).not.toHaveProperty("delivery")
    expect(() => store.collaboration.execute(primary, { operation: "retry-delivery", delivery_id: fixture.intentID })).toThrow()
    expect(byID.get(fixture.completion.id)).toMatchObject({ data: { work_ref: fixture.ref, work_goal: { goal: fixture.action.goal } } })
    expect(byID.get(fixture.removedCompletion.id)).toMatchObject(fixture.removedCompletion)
    expect(store.collaboration.progress(fixture.action.id, "work").items[0].state).toBe("needs-reconfirmation")
    expect(store.collaboration.progress(fixture.action.id, "removed").items[0].state).toBe("needs-reconfirmation")
    const historical = inspection.prepare("SELECT data FROM action_versions WHERE action_id=? AND revision=1").get(fixture.action.id) as { data: string }
    expect(JSON.parse(historical.data)).toEqual(fixture.action)
    console.log(`${mode}: ${audit.split("\n").filter(line => line.startsWith("TABLE ")).join("; ")}; original and backup file sets preserved`)
    inspection.close(); inspection = undefined

    // Falsification: a main-file-only restore loses the committed WAL Action.
    if (walActionID) {
      const incomplete = join(root, "incomplete")
      mkdirSync(incomplete)
      copyFileSync(join(backup, "ledger.sqlite"), join(incomplete, "ledger.sqlite"))
      const result = python(verifyScript, [join(reference, "ledger.sqlite"), join(incomplete, "ledger.sqlite")])
      expect(result.exitCode).not.toBe(0)
      // The current writer also committed the v1 -> v2 migration in that WAL.
      // Omitting it loses both the format transition and the committed Action.
      expect(result.stderr.toString()).toContain("Store versions differ")
      const missingWAL = new Database(join(incomplete, "ledger.sqlite"))
      try {
        expect(missingWAL.query("PRAGMA user_version").get()).toEqual({ user_version: 1 })
        expect(missingWAL.query("SELECT id FROM actions WHERE id=?").get(walActionID)).toBeNull()
      } finally { missingWAL.close() }
    }
    expect(files(source)).toEqual(original)
    expect(files(backup)).toEqual(original)
    expect(files(restored)).toEqual(original)
  } finally { inspection?.close(); rmSync(root, { recursive: true, force: true }) }
})

test("manual copy refuses overwrites and invalid sources; SQL verification detects lost qualifications and empty replacement", () => {
  const root = mkdtempSync(join(tmpdir(), "ALP02-guards-"))
  try {
    const source = join(root, "source")
    mkdirSync(source)
    const filename = join(source, "ledger.sqlite"), fixture = seed(filename), original = files(source)
    for (const kind of ["directory", "file", "symlink"] as const) {
      const destination = join(root, kind)
      if (kind === "directory") { mkdirSync(destination); writeFileSync(join(destination, "keep"), "untouched") }
      if (kind === "file") writeFileSync(destination, "untouched")
      if (kind === "symlink") symlinkSync(join(root, "missing-target"), destination)
      const result = python(copyScript, [filename, destination])
      expect(result.exitCode).not.toBe(0)
      expect(result.stderr.toString()).toContain("FileExistsError")
      if (kind === "directory") expect(readdirSync(destination)).toEqual(["keep"])
      if (kind !== "symlink") expect(readFileSync(kind === "directory" ? join(destination, "keep") : destination, "utf8")).toBe("untouched")
    }
    const rejected = join(root, "rejected")
    expect(python(copyScript, [filename, rejected], "no").exitCode).not.toBe(0)
    expect(existsSync(rejected)).toBe(false)
    expect(python(copyScript, [join(source, "missing.sqlite"), rejected]).exitCode).not.toBe(0)
    expect(python(copyScript, [filename, join(source, "nested")]).exitCode).not.toBe(0)
    const linked = join(root, "linked"); mkdirSync(linked); symlinkSync(filename, join(linked, "ledger.sqlite"))
    expect(python(copyScript, [join(linked, "ledger.sqlite"), rejected]).exitCode).not.toBe(0)
    writeFileSync(filename + "-unknown", "do not omit")
    expect(python(copyScript, [filename, rejected]).exitCode).not.toBe(0)
    expect(existsSync(rejected)).toBe(false)
    rmSync(filename + "-unknown")
    const reference = join(root, "reference"), changed = join(root, "changed")
    success(python(copyScript, [filename, reference]))
    success(python(copyScript, [filename, changed]))
    const db = new Database(join(changed, "ledger.sqlite"))
    try {
      const result = fixture.conclusions[0]
      db.prepare("UPDATE ledger SET data=? WHERE id=?").run(JSON.stringify({ ...result, data: { ...result.data, statement: "Unqualified success" } }), result.id)
    } finally { db.close() }
    const mismatch = python(verifyScript, [join(reference, "ledger.sqlite"), join(changed, "ledger.sqlite")])
    expect(mismatch.exitCode).not.toBe(0)
    expect(mismatch.stderr.toString()).toContain("SQL content differs in ledger")
    const empty = join(root, "empty"); mkdirSync(empty)
    const emptyDB = new Database(join(empty, "ledger.sqlite"))
    try { new Store(emptyDB) } finally { emptyDB.close() }
    // An empty current Store has no sender table, which is acceptable by itself; it is refused because it is not the reference.
    const replaced = python(verifyScript, [join(reference, "ledger.sqlite"), join(empty, "ledger.sqlite")])
    expect(replaced.exitCode).not.toBe(0)
    expect(replaced.stderr.toString()).toContain("Store versions differ")
    expect(replaced.stdout.toString()).toBe("")
    expect(python(verifyScript, [filename, filename]).exitCode).not.toBe(0)
    expect(files(source)).toEqual(original)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

// ---------------------------------------------------------------------------
// Private Session-attribution and Timeline request tables: the raw-row verifier
// must compare them but never print a row, key, fingerprint, session or name.
//
// Everything here is synthetic and test-owned. The tests add these tables to
// disposable legacy copies so the published verifier is exercised with both
// old and new private-storage shapes.
// Suppression must be by table name, not by column type or an encoding error.
// ---------------------------------------------------------------------------
type Shape = "blob" | "printable" | "uppercase-name" | "malformed-text"
type Side = "A" | "B"
const shapes: Shape[] = ["blob", "printable", "uppercase-name", "malformed-text"]
const tableNames = (shape: Shape) => shape === "uppercase-name"
  ? { key: "SESSION_FINGERPRINT_KEY", mark: "SESSION_LIFETIME_MARK", request: "TIMELINE_SUBAGENT_REQUEST" }
  : { key: "session_fingerprint_key", mark: "session_lifetime_mark", request: "timeline_subagent_request" }
const CONTROL_SENTINEL = "CONTROLSENT-visible"

// An ASCII marker followed by bytes that are not valid UTF-8. SQLite stores it
// as TEXT (CAST ... AS TEXT), and Python's sqlite3 cannot decode it to str.
const invalidUTF8 = [0xff, 0xfe, 0xc3, 0x28, 0x80]
const malformed = (marker: string, tail = invalidUTF8) => Buffer.concat([Buffer.from(marker), Buffer.from(tail)])

// Distinct, recognisable secrets per side so a leak of either copy is detected.
function secretsFor(shape: Shape, side: Side) {
  if (shape === "malformed-text") {
    const key = malformed(`keysent-${side}-`), keyID = malformed(`kidsent-${side}`)
    const fingerprints = [1, 2].map(n => malformed(`fpsent-${side}-${n}`)), sessionID = malformed(`ses_SESSSENT_${side}`)
    return { key, keyID, fingerprints, sessionID, all: [key, keyID, ...fingerprints, sessionID, `RequestSent${side}`] as (string | Buffer)[] }
  }
  const text = shape === "printable"
  const key = text ? `keysent-${side}-`.padEnd(64, "0") : Buffer.concat([Buffer.from(`KEYSENT-${side}-`), Buffer.alloc(22, 0xa7)])
  const keyID = text ? `kidsent-${side}` : Buffer.from(`KID-${side}-xx`)
  const fingerprints = [1, 2].map(n => text ? `fpsent-${side}-${n}` : Buffer.from(`FPSENT-${side}-${n}`))
  const sessionID = `ses_SESSSENT_${side}`
  return { key, keyID, fingerprints, sessionID, all: [key, keyID, ...fingerprints, sessionID, `RequestSent${side}`] as (string | Buffer)[] }
}
// Every plausible encoding of every secret of both sides, in any output channel.
function needles(shape: Shape) {
  return (["A", "B"] as Side[]).flatMap(side => secretsFor(shape, side).all).flatMap(value => {
    const bytes = Buffer.from(value)
    // The leading ASCII run also catches a partial or re-decoded rendering of the value.
    const ascii = bytes.subarray(0, Math.max(0, bytes.findIndex(byte => byte >= 0x80 || byte < 0x20))).toString("latin1")
    return [bytes.toString("latin1"), bytes.toString("hex"), bytes.toString("hex").toUpperCase(), bytes.toString("base64"),
      Array.from(bytes).join(", "), Array.from(bytes).join(","), ...(ascii.length >= 6 ? [ascii] : [])]
  })
}
function leaked(shape: Shape, ...channels: string[]) {
  return channels.flatMap(text => needles(shape).filter(needle => text.includes(needle)))
}

function addPrivateTables(filename: string, shape: Shape, options: { side?: Side; rows?: boolean } = {}) {
  const side = options.side ?? "A", names = tableNames(shape), secret = secretsFor(shape, side)
  const db = new Database(filename)
  try {
    const text = shape === "printable" || shape === "malformed-text"
    db.exec(text
      ? `CREATE TABLE ${names.key}(singleton INTEGER PRIMARY KEY CHECK (singleton = 1), key TEXT NOT NULL, key_id TEXT NOT NULL);
          CREATE TABLE ${names.mark}(subject TEXT NOT NULL, subject_id TEXT NOT NULL, role TEXT NOT NULL, session_id TEXT, fp TEXT NOT NULL, key_id TEXT NOT NULL, kind TEXT NOT NULL);
          CREATE TABLE ${names.request}(start_seq INTEGER PRIMARY KEY, start_id TEXT NOT NULL UNIQUE, requested_subagent TEXT NOT NULL)`
      : `CREATE TABLE ${names.key}(singleton INTEGER PRIMARY KEY CHECK (singleton = 1), key BLOB NOT NULL CHECK (length(key) = 32), key_id BLOB NOT NULL CHECK (length(key_id) = 8));
          CREATE TABLE ${names.mark}(subject TEXT NOT NULL, subject_id TEXT NOT NULL, role TEXT NOT NULL, session_id TEXT, fp BLOB NOT NULL, key_id BLOB NOT NULL, kind TEXT NOT NULL);
          CREATE TABLE ${names.request}(start_seq INTEGER PRIMARY KEY, start_id TEXT NOT NULL UNIQUE, requested_subagent TEXT NOT NULL)`)
    // A control table proves other tables still print rows and the detector can see text.
    db.exec(`CREATE TABLE loom_synthetic_control(id INTEGER PRIMARY KEY, note TEXT NOT NULL);
      INSERT INTO loom_synthetic_control VALUES (1, '${CONTROL_SENTINEL}')`)
    if (options.rows !== false) {
      // CAST keeps invalid UTF-8 bytes as TEXT; for every other shape it is a no-op on text.
      const asText = shape === "malformed-text" ? "CAST(? AS TEXT)" : "?"
      db.query(`INSERT INTO ${names.key} VALUES (1, ${asText}, ${asText})`).run(secret.key, secret.keyID)
      const mark = db.query(`INSERT INTO ${names.mark} VALUES (?, ?, ?, ${asText}, ${asText}, ${asText}, ?)`)
      mark.run("ledger", "1", "author", secret.sessionID, secret.fingerprints[0], secret.keyID, "direct")
      mark.run("ledger", "2", "reported-child", null, secret.fingerprints[1], secret.keyID, "copied")
      db.query(`INSERT INTO ${names.request} VALUES (1, 'request-start', 'RequestSentA')`).run()
    }
  } finally { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); db.close() }
}

let baseRoot: string
beforeAll(() => { baseRoot = mkdtempSync(join(tmpdir(), "ALP02-private-base-")); mkdirSync(join(baseRoot, "base")); seed(join(baseRoot, "base", "ledger.sqlite")) })
afterAll(() => rmSync(baseRoot, { recursive: true, force: true }))

// Copy the seeded Store, add synthetic private tables, then run the published copy
// block through backup, restored, reference and check exactly as the procedure does.
function stage(name: string, shape: Shape | undefined, options: { rows?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), `ALP02-private-${name}-`)), source = join(root, "source")
  mkdirSync(source)
  copyFileSync(join(baseRoot, "base", "ledger.sqlite"), join(source, "ledger.sqlite"))
  if (shape) addPrivateTables(join(source, "ledger.sqlite"), shape, options)
  else {
    const db = new Database(join(source, "ledger.sqlite"))
    try { db.exec(`CREATE TABLE loom_synthetic_control(id INTEGER PRIMARY KEY, note TEXT NOT NULL); INSERT INTO loom_synthetic_control VALUES (1, '${CONTROL_SENTINEL}')`) }
    finally { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); db.close() }
  }
  const [backup, restored, reference, check] = ["backup", "restored", "reference", "check"].map(part => join(root, part))
  success(python(copyScript, [join(source, "ledger.sqlite"), backup]))
  success(python(copyScript, [join(backup, "ledger.sqlite"), restored]))
  success(python(copyScript, [join(backup, "ledger.sqlite"), reference]))
  success(python(copyScript, [join(restored, "ledger.sqlite"), check]))
  const verify = () => python(verifyScript, [join(reference, "ledger.sqlite"), join(check, "ledger.sqlite")])
  const edit = (change: (db: Database) => void) => {
    const db = new Database(join(check, "ledger.sqlite"))
    try { change(db) } finally { db.close() }
  }
  return { root, verify, edit, files: { source: files(source), backup: files(backup) } , dirs: { source, backup, restored } }
}

test("legacy Store without private tables verifies exactly as before and shows no private lines", () => {
  const run = stage("absent", undefined)
  try {
    const out = success(run.verify()), lines = out.split("\n")
    expect(lines).toContain("TABLE ledger 20")
    expect(lines.some(line => line.startsWith("ROW ledger "))).toBe(true)
    expect(lines.filter(line => / private$/.test(line) || /session_(fingerprint_key|lifetime_mark)/i.test(line))).toEqual([])
    expect(lines).toContain(`ROW loom_synthetic_control {"id": 1, "note": "${CONTROL_SENTINEL}"}`)
    expect(out).toContain("PASS: identical SQL state and intact SQLite")
  } finally { rmSync(run.root, { recursive: true, force: true }) }
})

for (const shape of shapes) {
  test(`private tables with equal ${shape} content print only counts, never rows or values`, () => {
    const run = stage(`equal-${shape}`, shape), names = tableNames(shape)
    try {
      const result = run.verify(), out = success(result), lines = out.split("\n")
      expect(lines).toContain(`TABLE ${names.key} 1 private`)
      expect(lines).toContain(`TABLE ${names.mark} 2 private`)
      expect(lines).toContain(`TABLE ${names.request} 1 private`)
      expect(lines.filter(line => line.startsWith("ROW ") && line.toLowerCase().startsWith("row session_"))).toEqual([])
      expect(leaked(shape, result.stdout.toString(), result.stderr.toString())).toEqual([])
      // Control: other tables still print rows and a sentinel in text is visible to the detector.
      expect(lines).toContain(`ROW loom_synthetic_control {"id": 1, "note": "${CONTROL_SENTINEL}"}`)
      expect(lines.some(line => line.startsWith("ROW ledger "))).toBe(true)
      expect(out).toContain("PASS: identical SQL state and intact SQLite")
    } finally { rmSync(run.root, { recursive: true, force: true }) }
  })
}

test("empty private tables are named and counted as private, not silently passed", () => {
  const run = stage("empty", "blob", { rows: false })
  try {
    const result = run.verify(), lines = success(result).split("\n")
    expect(lines).toContain("TABLE session_fingerprint_key 0 private")
    expect(lines).toContain("TABLE session_lifetime_mark 0 private")
    expect(lines).toContain("TABLE timeline_subagent_request 0 private")
    expect(lines.filter(line => line.startsWith("ROW ") && line.startsWith("ROW session_"))).toEqual([])
  } finally { rmSync(run.root, { recursive: true, force: true }) }
})

const mismatches: { name: string; message: string; shape?: Shape; change: (db: Database, names: ReturnType<typeof tableNames>) => void }[] = [
  { name: "key value differs", message: "SQL content differs in session_fingerprint_key",
    change: (db, n) => db.query(`UPDATE ${n.key} SET key=?`).run(secretsFor("blob", "B").key as Buffer) },
  { name: "key identifier differs", message: "SQL content differs in session_fingerprint_key",
    change: (db, n) => db.query(`UPDATE ${n.key} SET key_id=?`).run(secretsFor("blob", "B").keyID as Buffer) },
  { name: "mark fingerprint differs", message: "SQL content differs in session_lifetime_mark",
    change: (db, n) => db.query(`UPDATE ${n.mark} SET fp=? WHERE subject_id='2'`).run(secretsFor("blob", "B").fingerprints[1] as Buffer) },
  { name: "mark session differs", message: "SQL content differs in session_lifetime_mark",
    change: (db, n) => db.query(`UPDATE ${n.mark} SET session_id=? WHERE subject_id='1'`).run(secretsFor("blob", "B").sessionID) },
  { name: "mark row missing", message: "SQL content differs in session_lifetime_mark",
    change: (db, n) => db.exec(`DELETE FROM ${n.mark} WHERE subject_id='2'`) },
  { name: "mark row added", message: "SQL content differs in session_lifetime_mark",
    change: (db, n) => db.query(`INSERT INTO ${n.mark} VALUES ('plan','x','selection',?,?,?,'direct')`)
      .run(secretsFor("blob", "B").sessionID, secretsFor("blob", "B").fingerprints[0] as Buffer, secretsFor("blob", "B").keyID as Buffer) },
  { name: "key table emptied", message: "SQL content differs in session_fingerprint_key",
    change: (db, n) => db.exec(`DELETE FROM ${n.key}`) },
  { name: "requested name differs", message: "SQL content differs in timeline_subagent_request",
    change: (db, n) => db.exec(`UPDATE ${n.request} SET requested_subagent='RequestSentB'`) },
  { name: "private table dropped from one copy", message: "Schema differs",
    change: (db, n) => db.exec(`DROP TABLE ${n.mark}`) },
  { name: "private table schema altered", message: "Schema differs",
    change: (db, n) => db.exec(`CREATE INDEX synthetic_private_index ON ${n.mark}(session_id)`) },
  { name: "private row violates its constraint", message: "Integrity check failed",
    change: (db, n) => { db.exec("PRAGMA ignore_check_constraints=ON"); db.query(`UPDATE ${n.key} SET key=?`).run(Buffer.from("SHORT")) } },
  // Malformed (non-UTF-8) TEXT must compare byte-exactly, not through a lossy decode.
  { name: "malformed text: invalid bytes differ where a lossy decode would match", shape: "malformed-text", message: "SQL content differs in session_lifetime_mark",
    change: (db, n) => db.query(`UPDATE ${n.mark} SET fp=CAST(? AS TEXT) WHERE subject_id='1'`).run(malformed("fpsent-A-1", [0xfe, 0xff, 0xc3, 0x28, 0x80])) },
  { name: "malformed text: key differs only in its invalid bytes", shape: "malformed-text", message: "SQL content differs in session_fingerprint_key",
    change: (db, n) => db.query(`UPDATE ${n.key} SET key=CAST(? AS TEXT)`).run(malformed("keysent-A-", [0xfe, 0xfe])) },
  { name: "malformed text: replaced by valid text", shape: "malformed-text", message: "SQL content differs in session_lifetime_mark",
    change: (db, n) => db.exec(`UPDATE ${n.mark} SET session_id='ses_SESSSENT_A' WHERE subject_id='1'`) },
  { name: "malformed text: TEXT replaced by a BLOB with the same bytes", shape: "malformed-text", message: "SQL content differs in session_lifetime_mark",
    change: (db, n) => db.exec(`UPDATE ${n.mark} SET fp=CAST(fp AS BLOB) WHERE subject_id='1'`) },
  { name: "malformed text: row missing", shape: "malformed-text", message: "SQL content differs in session_lifetime_mark",
    change: (db, n) => db.exec(`DELETE FROM ${n.mark} WHERE subject_id='2'`) },
]
for (const mismatch of mismatches) test(`private table mismatch is rejected without disclosure: ${mismatch.name}`, () => {
  const shape = mismatch.shape ?? "blob", run = stage("mismatch", shape)
  try {
    run.edit(db => mismatch.change(db, tableNames(shape)))
    const result = run.verify(), stdout = result.stdout.toString(), stderr = result.stderr.toString()
    expect(result.exitCode).not.toBe(0)
    expect(stderr).toContain(mismatch.message)
    expect(stdout).not.toContain("PASS")
    expect(stdout.split("\n").filter(line => line.toLowerCase().startsWith("row session_"))).toEqual([])
    expect(leaked(shape, stdout, stderr)).toEqual([])
    // Python must fail through the verifier's own message, not an unhandled traceback.
    expect(stderr).not.toContain("Traceback")
  } finally { rmSync(run.root, { recursive: true, force: true }) }
})

test("verification of private tables leaves source and backup file sets unchanged", () => {
  const run = stage("preserve", "blob")
  try {
    success(run.verify())
    expect(files(run.dirs.source)).toEqual(run.files.source)
    expect(files(run.dirs.backup)).toEqual(run.files.backup)
  } finally { rmSync(run.root, { recursive: true, force: true }) }
})

test("manual names the private tables and forbids a pre-change verifier", () => {
  for (const name of ["session_fingerprint_key", "session_lifetime_mark", "timeline_subagent_request"]) expect(manual).toContain(name)
  expect(manual).toMatch(/verifier saved before this change\*{0,2} must not be used/i)
})
