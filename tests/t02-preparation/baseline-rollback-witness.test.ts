import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { createHash, randomUUID } from "node:crypto"
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Store } from "../../src/store.js"
import { canonical, digest, type LedgerRecord } from "../../src/model.js"
import { openState } from "../helpers/evaluator-execution-fixture.js"

// BASELINE HAZARD WITNESS ONLY. Run on the pinned 673ebbf baseline with this
// test copied into tests/t02-preparation. It intentionally demonstrates an
// unsafe old reader, NOT the desired candidate behavior or a passing gate.
// No production store, host or actual protected source is involved.
const actor = { session_id: "t02-rollback", agent: "fixture" }
const marker = "T02 SYNTHETIC UNESTABLISHED BASE"
const privateExtension = "T02 SYNTHETIC REQUIRED EXTENSION"
const hashFiles = (directory: string) => Object.fromEntries(readdirSync(directory).sort()
  .map(name => [name, createHash("sha256").update(readFileSync(join(directory, name))).digest("hex")]))

test("old reader accepts an additive required extension after a byte-identical stopped ledger copy", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "loom-t02-rollback-")))
  try {
    const source = join(root, "source")
    mkdirSync(source)
    const filename = join(source, "ledger.sqlite")
    const db = new Database(filename)
    let old: LedgerRecord
    let record: LedgerRecord
    let raw: string
    try {
      const store = new Store(db)
      old = store.record(actor, undefined, { kind: "result", statement: "Genuine legacy positive control" })
      record = { id: randomUUID(), ...actor, kind: "result", created_at: new Date().toISOString(),
        data: { statement: marker, evidence_ids: [], artifact_refs: [],
          verification: "agent-reported; not independently validated by Loom",
          semantic_v1: { version: 99, required_future_member: privateExtension } } }
      raw = canonical(record)
      db.query("INSERT INTO ledger(id,action_id,session_id,kind,data) VALUES(?,?,?,?,?)")
        .run(record.id, null, record.session_id, record.kind, raw)
      expect(db.query("PRAGMA user_version").get()).toEqual({ user_version: 2 })
    } finally { db.close() }

    const before = hashFiles(source)
    const manual = readFileSync(new URL("../../docs/user-docs/manual-backup-restore.md", import.meta.url), "utf8")
    const blocks = [...manual.matchAll(/```python\n([\s\S]*?)\n```/g)]
    expect(blocks.length).toBe(2)
    const copied = join(root, "backup")
    const run = Bun.spawnSync(["python3", "-c", blocks[0]![1]!, filename, copied], {
      env: { ...process.env, LOOM_WRITERS_STOPPED: "yes" },
    })
    expect(run.exitCode).toBe(0)
    expect(hashFiles(copied)).toEqual(before)
    expect(hashFiles(source)).toEqual(before)
    // Leave the original and preserved backup unopened. Copy again before old
    // reader opens/changes SQLite state, exactly as the manual procedure does.
    const restored = join(root, "inspection")
    const second = Bun.spawnSync(["python3", "-c", blocks[0]![1]!, join(copied, "ledger.sqlite"), restored], {
      env: { ...process.env, LOOM_WRITERS_STOPPED: "yes" },
    })
    expect(second.exitCode).toBe(0)
    expect(hashFiles(restored)).toEqual(before)
    const oldDB = new Database(join(restored, "ledger.sqlite"))
    try {
      const oldReader = new Store(oldDB)
      const legacyPage = oldReader.records({ session_id: actor.session_id, record_id: old!.id })
      expect(legacyPage.items[0]?.data.statement).toBe(old!.data.statement)
      const page = oldReader.records({ session_id: actor.session_id, record_id: record!.id })
      const fields = oldReader.records({ session_id: actor.session_id, record_id: record!.id, projection: "fields", fields: ["statement"] })
      expect(JSON.stringify(page)).toContain(privateExtension)
      expect(JSON.stringify(fields)).toContain(marker)
      expect(oldDB.query("SELECT data FROM ledger WHERE id=?").get(record!.id)).toEqual({ data: raw! })
      // Successful old-version boot and hash equality are not compatibility.
    } finally { oldDB.close() }
    expect(hashFiles(source)).toEqual(before)
    expect(hashFiles(copied)).toEqual(before)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test("paired backup revision and hash validation does not establish an old reader's required-version compatibility", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "loom-t02-paired-")))
  const project = join(root, "project")
  mkdirSync(project)
  const scope = digest({ project: "t02-paired", canonical: project })
  const source = join(root, scope)
  const state = openState(source)
  const record: LedgerRecord = { id: randomUUID(), ...actor, kind: "result", created_at: new Date().toISOString(),
    data: { statement: marker, evidence_ids: [], artifact_refs: [], semantic_v1: { version: 99, required_future_member: privateExtension } } }
  try {
    state.store.record(actor, undefined, { kind: "result", statement: "Legacy paired positive control" })
    state.ledger.query("INSERT INTO ledger(id,action_id,session_id,kind,data) VALUES(?,?,?,?,?)")
      .run(record.id, null, record.session_id, record.kind, canonical(record))
    state.close()
    const backup = join(root, "backup")
    const parent = join(root, "restored")
    mkdirSync(parent)
    const destination = join(parent, scope)
    const revision = "673ebbfbb82170e7683a337bfc4e63d300fa1120"
    const command = new URL("../../tools/learning-state-backup.py", import.meta.url).pathname
    const invoke = (operation: "backup" | "restore", selectedRevision: string) => Bun.spawnSync(["python3", command, operation,
      ...(operation === "backup" ? ["--source-dir", source, "--backup-dir", backup] : ["--backup-dir", backup, "--destination-dir", destination]),
      "--project-id", "t02-paired", "--project-canonical", project, "--loom-revision", selectedRevision,
      "--package-version", "2.0.0-alpha.1"], { env: { ...process.env, LOOM_WRITERS_STOPPED: "yes" } })
    const before = hashFiles(source)
    expect(invoke("backup", revision).exitCode).toBe(0)
    const preserved = hashFiles(backup)
    const mismatch = invoke("restore", "0".repeat(40))
    expect(mismatch.exitCode).not.toBe(0)
    expect(mismatch.stderr.toString()).toContain("revision mismatch")
    expect(existsSync(destination)).toBe(false)
    expect(invoke("restore", revision).exitCode).toBe(0)
    expect(hashFiles(destination)).toEqual(before)
    expect(hashFiles(source)).toEqual(before)
    expect(hashFiles(backup)).toEqual(preserved)

    // This is a baseline hazard, not a supported enriched restore path.
    // Open only an expendable duplicate and prove the old reader still returns
    // the record despite manifest/hash/revision verification.
    const inspection = join(root, "paired-inspection")
    cpSync(destination, inspection, { recursive: true })
    const restored = openState(inspection)
    try {
      const page = restored.store.records({ session_id: actor.session_id, record_id: record.id })
      expect(JSON.stringify(page)).toContain(privateExtension)
      expect(JSON.stringify(page)).toContain(marker)
    } finally { restored.close() }
    expect(hashFiles(destination)).toEqual(before)
    expect(hashFiles(backup)).toEqual(preserved)
  } finally { state.close(); rmSync(root, { recursive: true, force: true }) }
})
