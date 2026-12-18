import { test, expect, beforeAll, afterAll } from "bun:test"
import { Database } from "bun:sqlite"
import { createHash, randomBytes } from "node:crypto"
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Store } from "../src/store.js"
import { Store as BaselineStore } from "./fixtures/baseline-c9ffcfa/producer/store.js"
import { Store as EarliestStore } from "./fixtures/historical-3f08da9/store.js"
import { workReference as earliestWorkReference } from "./fixtures/historical-3f08da9/collaboration.js"
import { workReference } from "../src/collaboration.js"
import { digest } from "../src/model.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { ensureSessionFingerprintKey, inspectSessionMarkSchema, readSessionMark, sessionKeyId, writeSessionMarks } from "../src/session-lifetime-marks.js"
import { openState } from "./helpers/evaluator-execution-fixture.js"
import { applyPrivateState, expectedSecretCount, syntheticFingerprint, type PrivateLevel } from "./helpers/session-marks-private-state.js"

// ADR-014 section 1, "Backups" and "Backup verifiers": a Store with or without the two private tables and the key must pass the
// paired backup manifest and the manual verifier, restore with its marks still comparable (or deliberately not, when K is gone), and
// never print a key, fingerprint or mark. Equality is not weakened: a copy that lost or replaced K is not equivalent.
//
// Honest inputs. The private objects come from the real F3a module (its exact DDL, key creation and mark writer), applied to stopped,
// disposable Stores: one created by the current build (real Store and Learning), one created by the frozen c9ffcfa producer and then
// upgraded by the current Store (the only kind of Store that carries `primary_deliveries`). Marks and fingerprints are synthetic. The
// production Store does not create these objects in this revision, so this is not evidence from a live Store, an online backup or a
// connected capability. No stub table is added to make a Store pass any check.

const tool = new URL("../tools/learning-state-backup.py", import.meta.url).pathname
const manual = readFileSync(new URL("../docs/user-docs/manual-backup-restore.md", import.meta.url), "utf8")
const blocks = [...manual.matchAll(/```python\n([\s\S]*?)\n```/g)].map(match => match[1])
if (blocks.length !== 2) throw new Error("Expected the copy and verification Python blocks")
const [copyScript, verifyScript] = blocks
const REVISION = "0123456789abcdef0123456789abcdef01234567" // The tool checks only the format of a Loom commit.
const MANIFEST = "loom-state-manifest.json"
const SLOW = 60_000

const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex")
const fileSet = (directory: string) => Object.fromEntries(readdirSync(directory).filter(name => name !== MANIFEST).sort().map(name => [name, sha(join(directory, name))]))
function python(script: string, args: string[], stopped = "yes") {
  return Bun.spawnSync(["python3", "-c", script, ...args], { env: { ...process.env, LOOM_WRITERS_STOPPED: stopped } })
}
function success(result: ReturnType<typeof python>) {
  expect(result.stderr.toString()).toBe("")
  expect(result.exitCode).toBe(0)
  return result.stdout.toString()
}

// ---- what the stopped source holds, read through the real module -------------------------------------------------------------------

/** Reads a disposable copy of a stopped directory (SQLite may recover or checkpoint a WAL; never the original). */
function readPrivate(directory: string) {
  const scratch = mkdtempSync(join(tmpdir(), "loom-marks-oracle-"))
  try {
    for (const name of readdirSync(directory)) if (name.startsWith("ledger.sqlite")) copyFileSync(join(directory, name), join(scratch, name))
    const db = new Database(join(scratch, "ledger.sqlite"))
    try {
      const connection = sqliteConnection(db), schema = inspectSessionMarkSchema(connection)
      const present = schema !== "absent"
      const keyRow = present ? db.query("SELECT key,key_id FROM session_fingerprint_key").get() as { key: Uint8Array; key_id: Uint8Array } | null : null
      const rows = present ? db.query("SELECT subject,subject_id,role,session_id,fp,key_id FROM session_lifetime_mark ORDER BY subject,subject_id,role").all() as
        { subject: string; subject_id: number | string; role: string; session_id: string; fp: Uint8Array; key_id: Uint8Array }[] : []
      // A Session ID that is also an ordinary row (a focus, ledger or Plan author) has always been printed by the raw-row verifier,
      // and the writer binds author marks to exactly those Sessions. Only a Session named by a mark alone is private to the mark.
      const ordinary = new Set([...db.query("SELECT session_id FROM focus").all(), ...db.query("SELECT DISTINCT session_id FROM ledger").all(),
        ...db.query("SELECT json_extract(data,'$.saved_by.session_id') AS session_id FROM plans WHERE json_valid(data)").all()].map(row => (row as { session_id: string }).session_id))
      const reads = rows.map(row => readSessionMark(connection, row.subject as never, row.subject_id, row.role))
      const secrets: Uint8Array[] = [
        ...(keyRow ? [keyRow.key, keyRow.key_id] : []),
        ...rows.flatMap(row => [row.fp, row.key_id]),
        ...rows.filter(row => row.session_id && !ordinary.has(row.session_id)).map(row => Buffer.from(row.session_id)),
      ]
      return { schema, key: keyRow ? Buffer.from(keyRow.key) : undefined, keyId: keyRow ? Buffer.from(keyRow.key_id) : undefined, rows, reads, secrets }
    } finally { db.close(true) }
  } finally { rmSync(scratch, { recursive: true, force: true }) }
}
type Oracle = ReturnType<typeof readPrivate>

/** Every plausible rendering of every secret, so a partial, re-encoded or lossy rendering in any output channel is also found. */
function renderings(value: Uint8Array) {
  const bytes = Buffer.from(value), stop = bytes.findIndex(byte => byte >= 0x80 || byte < 0x20)
  const ascii = bytes.subarray(0, stop < 0 ? bytes.length : stop).toString("latin1")
  return [bytes.toString("latin1"), bytes.toString("hex"), bytes.toString("hex").toUpperCase(), bytes.toString("base64"),
    Array.from(bytes).join(", "), Array.from(bytes).join(","), ...(ascii.length >= 6 ? [ascii] : [])]
}
const leaked = (oracle: Oracle, ...channels: (string | Uint8Array)[]) =>
  channels.map(channel => Buffer.from(channel).toString("latin1")).flatMap(text => oracle.secrets.flatMap(renderings).filter(needle => text.includes(needle)))

// ---- the two stopped bases ---------------------------------------------------------------------------------------------------------

const author = { session_id: "fixture-author", agent: "fixture-engineer" }
let baseRoot: string, pairedBase: string, legacyBase: string, freeV1: string, freeV2Upgraded: string, bearingV1: string
/** What a stopped Store file says about itself, read from a disposable copy so nothing is assumed from how it was made. */
function storeFacts(file: string) {
  const scratch = mkdtempSync(join(tmpdir(), "loom-marks-facts-"))
  try {
    copyFileSync(file, join(scratch, "ledger.sqlite"))
    const db = new Database(join(scratch, "ledger.sqlite"))
    try {
      return { version: (db.query("PRAGMA user_version").get() as { user_version: number }).user_version,
        senderTable: db.query("SELECT 1 FROM sqlite_schema WHERE name='primary_deliveries'").get() !== null }
    } finally { db.close(true) }
  } finally { rmSync(scratch, { recursive: true, force: true }) }
}
beforeAll(() => {
  baseRoot = mkdtempSync(join(tmpdir(), "loom-marks-backup-base-"))
  // Created by the current build: real Store and real Learning, real write paths, closed cleanly.
  pairedBase = join(baseRoot, "paired")
  const state = openState(pairedBase)
  try {
    const action = state.store.create("Synthetic Action", "Fixture only; not production state", author)
    state.store.savePlan(action.id, 0, [{ id: "n1", kind: "task", title: "Synthetic task" }], author)
    const focus = { action_id: action.id, node_id: "n1" }
    state.store.select("fixture-worker", focus)
    state.store.record(author, focus, { kind: "result", statement: "Synthetic result; valid only for this fixture." })
    state.store.observe(author, undefined, { phase: "synthetic-capture" })
  } finally { state.close() }
  expect(readdirSync(pairedBase).sort()).toEqual(["learning.sqlite", "ledger.sqlite"])
  // Created by the frozen 3f08da9 writer, from before the sender existed: a genuine version-1 Store with no `primary_deliveries`.
  mkdirSync(join(baseRoot, "free-v1"))
  freeV1 = join(baseRoot, "free-v1", "ledger.sqlite")
  const earliest = new Database(freeV1)
  try {
    const store = new EarliestStore(earliest), primary = { session_id: "primary", agent: "primary" }
    const action = store.create("Earliest Action", "Fixture only", author)
    const plan = store.savePlan(action.id, 0, [{ id: "work", kind: "task", title: "Work" }])
    const focus = { action_id: action.id, node_id: "work" }
    store.select(author.session_id, focus)
    store.record(author, focus, { kind: "result", statement: "Earliest result one; fixture only." })
    store.record(author, focus, { kind: "claim", statement: "Earliest claim two; fixture only." })
    store.collaboration.assign(primary, { assignment_id: "earliest-assignment", worker_session_id: "worker", work_ref: earliestWorkReference(action, plan, "work") })
  } finally { earliest.exec("PRAGMA wal_checkpoint(TRUNCATE)"); earliest.close() }
  expect(storeFacts(freeV1)).toEqual({ version: 1, senderTable: false })
  // The same Store upgraded by the current Store: a genuine version-2 Store that still has no sender table.
  freeV2Upgraded = join(baseRoot, "free-v2-upgraded.sqlite")
  copyFileSync(freeV1, freeV2Upgraded)
  const freeUp = new Database(freeV2Upgraded)
  try { new Store(sqliteConnection(freeUp)) } finally { freeUp.exec("PRAGMA wal_checkpoint(TRUNCATE)"); freeUp.close(true) }
  expect(storeFacts(freeV2Upgraded)).toEqual({ version: 2, senderTable: false })
  expect(storeFacts(join(pairedBase, "ledger.sqlite"))).toEqual({ version: 2, senderTable: false }) // Created by the current build.

  // Created by the frozen baseline producer (which creates `primary_deliveries`, here with a real delivery row), then upgraded by the current Store.
  mkdirSync(join(baseRoot, "legacy"))
  bearingV1 = join(baseRoot, "bearing-v1.sqlite")
  legacyBase = join(baseRoot, "legacy", "ledger.sqlite")
  const old = new Database(bearingV1)
  try {
    const store = new BaselineStore(old, "isolated-fixture"), action = store.create("Legacy Action", "Fixture only", author)
    const plan = store.savePlan(action.id, 0, [{ id: "work", kind: "task", title: "Work" }])
    const focus = { action_id: action.id, node_id: "work" }
    store.select(author.session_id, focus)
    store.record(author, focus, { kind: "result", statement: "Legacy result one; fixture only." })
    store.record(author, focus, { kind: "claim", statement: "Legacy claim two; fixture only." })
    const primary = { session_id: "primary", agent: "primary" }
    store.collaboration.assign(primary, { assignment_id: "legacy-assignment", worker_session_id: author.session_id, work_ref: workReference(action, plan, "work") })
    store.collaboration.execute(primary, { operation: "authorize-continuation", assignment_id: "legacy-assignment", continuation: "primary-native/v1" })
    const question = store.collaboration.ask(author, focus, { assignment_id: "legacy-assignment", respondent: "researcher", statement: "Fixture only?", background: "Isolated" })
    store.collaboration.answer({ session_id: "research", agent: "researcher" }, { question_id: question.id, statement: "Yes; fixture only.", artifact_refs: ["fixture://answer"] })
  } finally { old.exec("PRAGMA wal_checkpoint(TRUNCATE)"); old.close() }
  expect(storeFacts(bearingV1)).toEqual({ version: 1, senderTable: true })
  copyFileSync(bearingV1, legacyBase)
  const upgraded = new Database(legacyBase)
  try {
    const current = new Store(sqliteConnection(upgraded))
    expect(upgraded.query("PRAGMA user_version").get()).toEqual({ user_version: 2 })
    expect(upgraded.query("SELECT name FROM sqlite_schema WHERE name='primary_deliveries'").get()).toEqual({ name: "primary_deliveries" })
    // The baseline producer records no Plan author. A revision saved by the current Store after the upgrade has one, which the
    // writer needs to bind a Plan author mark (it refuses a missing or different author).
    const { action_id } = upgraded.query("SELECT action_id FROM plans LIMIT 1").get() as { action_id: string }
    current.savePlan(action_id, 1, [{ id: "work", kind: "task", title: "Work" }], author)
  } finally { upgraded.exec("PRAGMA wal_checkpoint(TRUNCATE)"); upgraded.close(true) }
  // The Store keeps its statements, so SQLite may leave empty sidecars. Everything is checkpointed into the main file, which is all
  // that a stage copies; no committed data may be left in a WAL that would be left behind.
  const wal = legacyBase + "-wal"
  expect(existsSync(wal) ? statSync(wal).size : 0).toBe(0)
})
afterAll(() => rmSync(baseRoot, { recursive: true, force: true }))

// ---- A. the paired, manifest-bound tool --------------------------------------------------------------------------------------------

function paired(level: PrivateLevel, mode: "closed" | "residual-WAL" = "closed") {
  const root = mkdtempSync(join(tmpdir(), "loom-marks-backup-")), project = join(root, "project")
  mkdirSync(project)
  const scope = digest({ project: "marks-backup", canonical: project }), source = join(root, scope), ledger = join(source, "ledger.sqlite")
  cpSync(pairedBase, source, { recursive: true })
  let built: { key?: Buffer; keyId?: Buffer } = {}
  if (mode === "closed") {
    const db = new Database(ledger)
    try { built = applyPrivateState(db, level); db.exec("PRAGMA wal_checkpoint(TRUNCATE)") } finally { db.close(true) }
  } else {
    // The process is gone before any copy begins, but its committed key and marks exist only in a genuine residual WAL.
    const child = Bun.spawnSync([process.execPath, "--eval", String.raw`
      import { Database } from "bun:sqlite";
      import { applyPrivateState } from ${JSON.stringify(new URL("./helpers/session-marks-private-state.ts", import.meta.url).pathname)};
      const db = new Database(${JSON.stringify(ledger)});
      db.exec("PRAGMA wal_autocheckpoint=0");
      applyPrivateState(db, ${JSON.stringify(level)});
      process.kill(process.pid, "SIGKILL");
    `])
    expect(child.stderr.toString()).toBe("")
    expect(child.signalCode).toBe("SIGKILL")
    expect(existsSync(ledger + "-wal") && statSync(ledger + "-wal").size > 32).toBe(true)
  }
  const flags = ["--project-id", "marks-backup", "--project-canonical", project, "--loom-revision", REVISION, "--package-version", "2.0.0-alpha.1"]
  const run = (args: string[]) => Bun.spawnSync(["python3", tool, ...args, ...flags], { env: { ...process.env, LOOM_WRITERS_STOPPED: "yes" } })
  return {
    root, scope, source, ledger, built,
    backup: (backup: string) => run(["backup", "--source-dir", source, "--backup-dir", backup]),
    restore: (backup: string, destination: string) => run(["restore", "--backup-dir", backup, "--destination-dir", destination]),
    destination: (name: string) => { const parent = join(root, name); mkdirSync(parent); return join(parent, scope) },
    close() { rmSync(root, { recursive: true, force: true }) },
  }
}
const manifestOf = (backup: string) => JSON.parse(readFileSync(join(backup, MANIFEST), "utf8"))
function tamper(directory: string, change: (db: Database) => void) {
  const db = new Database(join(directory, "ledger.sqlite"))
  try { change(db); db.exec("PRAGMA wal_checkpoint(TRUNCATE)") } finally { db.close(true) }
}

/** What a process that opens the restored Store can do with the private state, on a disposable copy of it. */
function bindRestored(restored: string, oracle: Oracle, root: string) {
  const check = join(root, "check")
  cpSync(restored, check, { recursive: true })
  const db = new Database(join(check, "ledger.sqlite"))
  try {
    const connection = sqliteConnection(db)
    new Store(connection) // The current constructor opens the restored Store.
    const schema = inspectSessionMarkSchema(connection)
    const reads = oracle.rows.map(row => readSessionMark(connection, row.subject as never, row.subject_id, row.role))
    return { schema, reads, bound: ensureSessionFingerprintKey(connection) }
  } finally { db.close(true) }
}

function roundTrip(level: PrivateLevel, mode: "closed" | "residual-WAL") {
  const f = paired(level, mode)
  try {
    if (mode === "residual-WAL") {
      // Falsification of the fixture: the main file alone does not hold the private state, so the WAL is what is being preserved.
      const mainOnly = join(f.root, "main-only")
      mkdirSync(mainOnly)
      copyFileSync(f.ledger, join(mainOnly, "ledger.sqlite"))
      expect(readPrivate(mainOnly).schema).toBe("absent")
    }
    const oracle = readPrivate(f.source), original = fileSet(f.source)
    expect(oracle.schema).toBe(level === "none" ? "absent" : "intact")
    expect(oracle.key?.length).toBe(level === "key" || level === "marks" ? 32 : undefined)
    expect(oracle.rows.length).toBe(level === "marks" || level === "marks-key-lost" ? 5 : 0)
    expect(oracle.secrets.length).toBe(expectedSecretCount(level))

    const backup = join(f.root, "backup"), made = f.backup(backup)
    expect(made.stderr.toString()).toBe("")
    expect(made.exitCode).toBe(0)
    expect(made.stdout.toString()).toContain("BACKUP VERIFIED")
    expect(fileSet(f.source)).toEqual(original)
    expect(fileSet(backup)).toEqual(original)
    const manifest = manifestOf(backup)
    expect(manifest.learning).toBe("present")
    expect(Object.keys(manifest.databases).sort()).toEqual(["learning.sqlite", "ledger.sqlite"])
    expect(manifest.databases["ledger.sqlite"].user_version).toBe(2) // ADR-014: no user_version change.
    expect(manifest.files["ledger.sqlite"].sha256).toBe(original["ledger.sqlite"])

    const destination = f.destination("restored"), restored = f.restore(backup, destination)
    expect(restored.stderr.toString()).toBe("")
    expect(restored.exitCode).toBe(0)
    expect(restored.stdout.toString()).toContain("RESTORE VERIFIED")
    expect(fileSet(destination)).toEqual(original)
    expect(leaked(oracle, made.stdout, made.stderr, restored.stdout, restored.stderr, readFileSync(join(backup, MANIFEST)))).toEqual([])

    const { schema, reads, bound } = bindRestored(destination, oracle, f.root)
    expect(schema).toBe(oracle.schema)
    expect(reads).toEqual(oracle.reads) // Every mark reads back exactly as the stopped source held it.
    for (const read of reads) expect(read.status).toBe("present")
    if (level === "none") expect(bound).toEqual({ status: "off", reason: "schema-unavailable" }) // No tables: fingerprints stay off, K is never created by a reader.
    else {
      if (bound.status !== "ready") throw new Error("The restored Store could not bind its key: " + bound.reason)
      const current = bound
      if (level === "schema") expect(oracle.key).toBeUndefined() // Restored without K: a new K is created on the next binding.
      if (level === "key" || level === "marks") {
        expect(Buffer.from(current.key).equals(oracle.key!)).toBe(true) // Restored with K: the same K.
        expect(Buffer.from(current.keyId).equals(oracle.keyId!)).toBe(true)
      }
      for (const read of reads) if (read.status === "present") {
        const comparable = Buffer.from(read.mark.keyId).equals(Buffer.from(current.keyId))
        expect(comparable).toBe(level === "marks") // Comparable means the same key_id (ADR-014 section 4).
      }
      if (level === "marks-key-lost") {
        expect(oracle.key).toBeUndefined()
        expect(Buffer.from(current.key).equals(f.built.key!)).toBe(false) // The lost K cannot come back; marks stay stored, incomparable.
        expect(Buffer.from(current.keyId).equals(f.built.keyId!)).toBe(false)
      }
    }
    // The comparison ran on a disposable copy: source, backup and restored sets are untouched.
    expect(fileSet(f.source)).toEqual(original)
    expect(fileSet(backup)).toEqual(original)
    expect(fileSet(destination)).toEqual(original)
  } finally { f.close() }
}

const levels: PrivateLevel[] = ["none", "schema", "key", "marks", "marks-key-lost"]
for (const level of levels) test(`paired backup, manifest and restore with private state "${level}"`, () => roundTrip(level, "closed"), SLOW)
test("paired backup, manifest and restore keep a key and marks that exist only in a residual WAL", () => roundTrip("marks", "residual-WAL"), SLOW)

test("the manifest schema hash changes once with the private objects and not with their rows; user_version never changes", () => {
  const hashes: Record<string, string> = {}, learning: unknown[] = []
  for (const level of ["none", "schema", "key", "marks"] as const) {
    const f = paired(level)
    try {
      const backup = join(f.root, "backup")
      expect(f.backup(backup).exitCode).toBe(0)
      const manifest = manifestOf(backup)
      expect(manifest.databases["ledger.sqlite"].user_version).toBe(2)
      expect(manifest.databases["ledger.sqlite"].schema_sha256).toMatch(/^[0-9a-f]{64}$/)
      hashes[level] = manifest.databases["ledger.sqlite"].schema_sha256
      learning.push(manifest.databases["learning.sqlite"])
    } finally { f.close() }
  }
  expect(hashes.none).not.toBe(hashes.schema)
  expect(hashes.key).toBe(hashes.schema)
  expect(hashes.marks).toBe(hashes.schema)
  // The learning database is the same file in every case, so its recorded format must not move with the private objects.
  for (const entry of learning) expect(entry).toEqual(learning[0])
})

const tampers: { name: string; change: (db: Database) => void }[] = [
  { name: "the key row removed", change: db => db.exec("DELETE FROM session_fingerprint_key") },
  { name: "the key replaced by another well-formed key", change: db => { const key = randomBytes(32); db.query("UPDATE session_fingerprint_key SET key=?,key_id=?").run(key, sessionKeyId(key)) } },
  { name: "one mark fingerprint altered", change: db => db.query("UPDATE session_lifetime_mark SET fp=? WHERE subject='ledger' AND role='author'").run(randomBytes(32)) },
  { name: "a mark row removed", change: db => db.exec("DELETE FROM session_lifetime_mark WHERE role='ref:origin'") },
]
for (const change of tampers) test(`a backup whose private state was changed after its manifest is refused, without disclosure: ${change.name}`, () => {
  const f = paired("marks")
  try {
    const oracle = readPrivate(f.source), original = fileSet(f.source), backup = join(f.root, "backup")
    expect(f.backup(backup).exitCode).toBe(0)
    const control = f.restore(backup, f.destination("control")) // The untouched set restores, so the refusal below is caused by the change.
    expect(control.exitCode).toBe(0)

    tamper(backup, change.change)
    const changed = fileSet(backup)
    expect(Object.keys(changed)).toEqual(Object.keys(original)) // Only content changed: no stray sidecar caused the refusal.
    expect(changed["ledger.sqlite"]).not.toBe(original["ledger.sqlite"])
    const destination = f.destination("refused"), refused = f.restore(backup, destination)
    expect(refused.exitCode).not.toBe(0)
    expect(refused.stderr.toString()).toContain("LOOM_BACKUP_REJECTED:")
    expect(refused.stderr.toString()).toContain("SHA-256 mismatch")
    expect(refused.stdout.toString()).toBe("")
    expect(existsSync(destination)).toBe(false) // Nothing is created before the manifest binds the set.
    expect(leaked(oracle, refused.stdout, refused.stderr)).toEqual([])
  } finally { f.close() }
}, SLOW)

// ---- B. the manual raw-row verifier, with the real DDL ---------------------------------------------------------------------------------

function stage(level: PrivateLevel, from = legacyBase) {
  const root = mkdtempSync(join(tmpdir(), "loom-marks-verify-")), source = join(root, "source")
  mkdirSync(source)
  copyFileSync(from, join(source, "ledger.sqlite"))
  const db = new Database(join(source, "ledger.sqlite"))
  try { applyPrivateState(db, level); db.exec("PRAGMA wal_checkpoint(TRUNCATE)") } finally { db.close(true) }
  const [backup, restored, reference, check] = ["backup", "restored", "reference", "check"].map(part => join(root, part))
  success(python(copyScript, [join(source, "ledger.sqlite"), backup]))
  success(python(copyScript, [join(backup, "ledger.sqlite"), restored]))
  success(python(copyScript, [join(backup, "ledger.sqlite"), reference]))
  success(python(copyScript, [join(restored, "ledger.sqlite"), check]))
  return {
    root, source, backup, oracle: readPrivate(source), files: { source: fileSet(source), backup: fileSet(backup) },
    verify: () => python(verifyScript, [join(reference, "ledger.sqlite"), join(check, "ledger.sqlite")]),
    edit: (change: (db: Database) => void) => tamper(check, change),
    editBoth: (change: (db: Database) => void) => { tamper(reference, change); tamper(check, change) },
  }
}

for (const level of ["none", "schema", "key", "marks"] as const) test(`manual verifier with the real private DDL, "${level}": names and counts them, prints no row, key or fingerprint`, () => {
  const run = stage(level)
  try {
    const result = run.verify(), out = success(result), lines = out.split("\n")
    expect(out).toContain("PASS: identical SQL state and intact SQLite")
    expect(lines.some(line => line.startsWith("ROW ledger "))).toBe(true) // Ordinary tables still print their rows, so the output is not simply empty.
    expect(lines.some(line => line.startsWith("ROW focus "))).toBe(true)
    expect(lines.filter(line => line.toLowerCase().startsWith("row session_"))).toEqual([])
    if (level === "none") expect(lines.filter(line => /session_(fingerprint_key|lifetime_mark)/i.test(line))).toEqual([])
    else {
      expect(lines).toContain(`TABLE session_fingerprint_key ${level === "schema" ? 0 : 1} private`)
      expect(lines).toContain(`TABLE session_lifetime_mark ${level === "marks" ? 5 : 0} private`)
    }
    expect(run.oracle.secrets.length).toBe(expectedSecretCount(level))
    expect(leaked(run.oracle, result.stdout, result.stderr)).toEqual([])
    expect(fileSet(join(run.root, "source"))).toEqual(run.files.source)
    expect(fileSet(run.backup)).toEqual(run.files.backup)
  } finally { rmSync(run.root, { recursive: true, force: true }) }
}, SLOW)

const differences: { name: string; message: string; change: (db: Database, run: ReturnType<typeof stage>) => void }[] = [
  { name: "the key bytes differ", message: "SQL content differs in session_fingerprint_key",
    change: db => db.query("UPDATE session_fingerprint_key SET key=?").run(randomBytes(32)) },
  { name: "the key is missing (a copy that lost K)", message: "SQL content differs in session_fingerprint_key",
    change: db => db.exec("DELETE FROM session_fingerprint_key") },
  { name: "the key was replaced by a new K on the next binding", message: "SQL content differs in session_fingerprint_key",
    change: db => { db.exec("DELETE FROM session_fingerprint_key"); expect(ensureSessionFingerprintKey(sqliteConnection(db)).status).toBe("ready") } },
  { name: "a mark fingerprint differs", message: "SQL content differs in session_lifetime_mark",
    change: db => db.query("UPDATE session_lifetime_mark SET fp=? WHERE subject='ledger' AND role='author'").run(randomBytes(32)) },
  { name: "a mark is under another key_id", message: "SQL content differs in session_lifetime_mark",
    change: db => db.query("UPDATE session_lifetime_mark SET key_id=? WHERE subject='ledger' AND role='author'").run(randomBytes(8)) },
  { name: "a mark basis differs", message: "SQL content differs in session_lifetime_mark",
    change: db => db.exec("UPDATE session_lifetime_mark SET basis='implicit' WHERE subject='ledger' AND role='author'") },
  { name: "a Plan mark ledger_hw differs", message: "SQL content differs in session_lifetime_mark",
    change: db => db.exec("UPDATE session_lifetime_mark SET ledger_hw=ledger_hw+1 WHERE subject='plan'") },
  { name: "a mark is missing", message: "SQL content differs in session_lifetime_mark",
    change: db => db.exec("DELETE FROM session_lifetime_mark WHERE role='ref:origin'") },
  { name: "a mark was added through the real writer", message: "SQL content differs in session_lifetime_mark",
    change: (db, run) => {
      const seq = (db.query("SELECT seq FROM ledger ORDER BY seq LIMIT 1").get() as { seq: number }).seq
      const result = writeSessionMarks(sqliteConnection(db), [{ subject: "ledger", subjectId: seq, role: "ref:extra", sessionId: "ses_PRIVSENT_extra",
        fp: syntheticFingerprint("extra"), keyId: run.oracle.keyId!, kind: "copied", basis: null }])
      expect(result).toEqual({ status: "written", count: 1 })
    } },
  { name: "every mark is gone", message: "SQL content differs in session_lifetime_mark",
    change: db => db.exec("DELETE FROM session_lifetime_mark") },
  { name: "a focus trigger is gone", message: "Schema differs",
    change: db => db.exec("DROP TRIGGER session_lifetime_mark_focus_update") },
  { name: "both private tables are gone", message: "Schema differs",
    change: db => db.exec("DROP TABLE session_lifetime_mark; DROP TABLE session_fingerprint_key") },
]
for (const difference of differences) test(`manual verifier equality is not weakened for the real private DDL: ${difference.name}`, () => {
  const run = stage("marks")
  try {
    expect(success(run.verify())).toContain("PASS") // Control: the unchanged pair is equal, so the refusal below comes from the change.
    run.edit(db => difference.change(db, run))
    const result = run.verify(), stdout = result.stdout.toString(), stderr = result.stderr.toString()
    expect(result.exitCode).not.toBe(0)
    expect(stderr).toContain(difference.message)
    expect(stdout).not.toContain("PASS")
    expect(stdout.split("\n").filter(line => line.toLowerCase().startsWith("row session_"))).toEqual([])
    expect(leaked(run.oracle, stdout, stderr)).toEqual([])
    expect(stderr).not.toContain("Traceback") // The verifier fails through its own message, not an unhandled exception.
  } finally { rmSync(run.root, { recursive: true, force: true }) }
}, SLOW)

// ---- C. sender-free and sender-bearing Stores ------------------------------------------------------------------------------------------
// The verifier's mandatory subset is the paired tool's: the historical sender table `primary_deliveries` is optional, but when a copy
// has it, its schema and every row are still compared. These are genuine Stores: version 1 and 2, written before the sender existed
// (frozen 3f08da9, upgraded by the current Store, or created by the current build) and written with it (frozen c9ffcfa, upgraded).

const populations: { name: string; file: () => string; version: 1 | 2; sender: boolean }[] = [
  { name: "version 1, sender-free (frozen 3f08da9)", file: () => freeV1, version: 1, sender: false },
  { name: "version 1, sender-bearing (frozen c9ffcfa)", file: () => bearingV1, version: 1, sender: true },
  { name: "version 2, sender-free, created by the current build", file: () => join(pairedBase, "ledger.sqlite"), version: 2, sender: false },
  { name: "version 2, sender-free, 3f08da9 upgraded by the current Store", file: () => freeV2Upgraded, version: 2, sender: false },
  { name: "version 2, sender-bearing, c9ffcfa upgraded by the current Store", file: () => legacyBase, version: 2, sender: true },
]
for (const population of populations) test(`manual verifier accepts identical copies of a supported Store: ${population.name}`, () => {
  expect(storeFacts(population.file())).toEqual({ version: population.version, senderTable: population.sender }) // The fixture is what its name says.
  const run = stage("none", population.file())
  try {
    const result = run.verify(), out = success(result), lines = out.split("\n")
    expect(out).toContain("PASS: identical SQL state and intact SQLite")
    expect(lines.some(line => line.startsWith("ROW ledger "))).toBe(true)
    expect(lines.some(line => line.startsWith("ROW actions "))).toBe(true)
    // A sender table is verified and printed like any ordinary table when present, and simply absent otherwise.
    if (population.sender) {
      expect(lines).toContain("TABLE primary_deliveries 1")
      expect(lines.filter(line => line.startsWith("ROW primary_deliveries "))).toHaveLength(1)
    } else expect(lines.filter(line => line.includes("primary_deliveries"))).toEqual([])
    if (population.version === 2) expect(lines).toContain("TABLE review_store_identity 1")
    expect(fileSet(run.backup)).toEqual(run.files.backup)
  } finally { rmSync(run.root, { recursive: true, force: true }) }
}, SLOW)

for (const level of ["schema", "marks"] as const) test(`sender-free version 2 with the real private objects ("${level}"): private tables counted, nothing printed, a lost key still fails`, () => {
  const run = stage(level, join(pairedBase, "ledger.sqlite"))
  try {
    const result = run.verify(), out = success(result), lines = out.split("\n")
    expect(out).toContain("PASS: identical SQL state and intact SQLite")
    expect(lines).toContain(`TABLE session_fingerprint_key ${level === "marks" ? 1 : 0} private`)
    expect(lines).toContain(`TABLE session_lifetime_mark ${level === "marks" ? 5 : 0} private`)
    expect(lines.filter(line => line.toLowerCase().startsWith("row session_"))).toEqual([])
    expect(lines.filter(line => line.includes("primary_deliveries"))).toEqual([])
    expect(run.oracle.secrets.length).toBe(expectedSecretCount(level))
    expect(leaked(run.oracle, result.stdout, result.stderr)).toEqual([])
    if (level === "marks") {
      run.edit(db => db.exec("DELETE FROM session_fingerprint_key"))
      const lost = run.verify()
      expect(lost.exitCode).not.toBe(0)
      expect(lost.stderr.toString()).toContain("SQL content differs in session_fingerprint_key")
      expect(lost.stderr.toString()).not.toContain("Traceback")
      expect(leaked(run.oracle, lost.stdout, lost.stderr)).toEqual([])
    }
  } finally { rmSync(run.root, { recursive: true, force: true }) }
}, SLOW)

// Nothing else was relaxed. Each control starts from a pair that verifies, then changes one thing and must fail for that reason.
const LEGACY_DELIVERY = "CREATE TABLE primary_deliveries (intent_id TEXT PRIMARY KEY, intent_seq INTEGER, bucket TEXT)"
const controls: { name: string; from: () => string; message: string; change: (run: ReturnType<typeof stage>) => void }[] = [
  { name: "a sender-bearing copy lost the sender table (asymmetric loss)", from: () => legacyBase, message: "Schema differs",
    change: run => run.edit(db => db.exec("DROP TABLE primary_deliveries")) },
  { name: "a sender-bearing copy lost the sender table's rows (asymmetric loss)", from: () => legacyBase, message: "SQL content differs in primary_deliveries",
    change: run => run.edit(db => db.exec("DELETE FROM primary_deliveries")) },
  { name: "a sender-bearing version 1 copy lost the sender table (asymmetric loss)", from: () => bearingV1, message: "Schema differs",
    change: run => run.edit(db => db.exec("DROP TABLE primary_deliveries")) },
  { name: "a sender-free copy gained a sender table", from: () => join(pairedBase, "ledger.sqlite"), message: "Schema differs",
    change: run => run.edit(db => db.exec(LEGACY_DELIVERY)) },
  { name: "a sender-free copy lost a ledger row", from: () => join(pairedBase, "ledger.sqlite"), message: "SQL content differs in ledger",
    change: run => run.edit(db => db.exec("DELETE FROM ledger WHERE seq=(SELECT max(seq) FROM ledger)")) },
  { name: "a sender-free version 1 copy lost a ledger row", from: () => freeV1, message: "SQL content differs in ledger",
    change: run => run.edit(db => db.exec("DELETE FROM ledger WHERE seq=(SELECT max(seq) FROM ledger)")) },
  { name: "a mandatory table is missing from both copies (sender-free version 2)", from: () => join(pairedBase, "ledger.sqlite"), message: "Missing Store tables",
    change: run => run.editBoth(db => db.exec("DROP TABLE action_versions")) },
  { name: "a mandatory table is missing from both copies (sender-free version 1)", from: () => freeV1, message: "Missing Store tables",
    change: run => run.editBoth(db => db.exec("DROP TABLE focus")) },
  { name: "a review table is missing from both copies (version 2)", from: () => freeV2Upgraded, message: "Missing review state tables",
    change: run => run.editBoth(db => db.exec("DROP TABLE review_issue_outcomes")) },
  { name: "semantic material in both copies", from: () => join(pairedBase, "ledger.sqlite"), message: "Semantic material unavailable",
    change: run => run.editBoth(db => db.exec(`INSERT INTO ledger(id,action_id,session_id,kind,data) VALUES('semantic-control',NULL,'control','result','{"data":{"semantic_v1":{"x":1}}}')`)) },
  { name: "a protected version 3 Store in both copies", from: () => join(pairedBase, "ledger.sqlite"), message: "Unsupported Store version",
    change: run => run.editBoth(db => db.exec("PRAGMA user_version=3")) },
]
for (const control of controls) test(`manual verifier still refuses: ${control.name}`, () => {
  const run = stage("none", control.from())
  try {
    expect(success(run.verify())).toContain("PASS") // Control: the unchanged pair verifies, so the refusal below comes from the change.
    control.change(run)
    const result = run.verify()
    expect(result.exitCode).not.toBe(0)
    expect(result.stderr.toString()).toContain(control.message)
    expect(result.stdout.toString()).not.toContain("PASS")
    expect(result.stderr.toString()).not.toContain("Traceback")
  } finally { rmSync(run.root, { recursive: true, force: true }) }
}, SLOW)
