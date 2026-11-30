import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { createHash, randomUUID } from "node:crypto"
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { Store, type SQL } from "../../src/store.js"
import { canonical, digest, type LedgerRecord } from "../../src/model.js"
import { SemanticReaderUnavailable, type LocalResolvedLedgerPin, type RetainedOwnerAuthority } from "../../src/semantic-reader.js"
import { registeredLoom } from "../helpers/registered-loom.js"
import { openState } from "../helpers/evaluator-execution-fixture.js"

const actor = { session_id: "owner-c", agent: "author" }
const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex")
function semantic(required: readonly LocalResolvedLedgerPin[] = [], qualification = "identified", version = 1) {
  return { version, additional: [], statement: { scope: { subjects: [], conditions: null, proposition: null },
    evidence: [], relations: [], limitations: [], open_questions: [], next_discriminating_check: null,
    checks: [], authority: null, applicability: [],
    dependencies: { required: required.map(pin => ({ kind: "source", pin })), qualification } } }
}
function inject(db: Database, statement: string, value: unknown, owner = actor, actionID?: string) {
  const record: LedgerRecord = { id: randomUUID(), ...owner, kind: "result", created_at: new Date().toISOString(),
    ...(actionID ? { action_id: actionID } : {}),
    data: { statement, evidence_ids: [], artifact_refs: [], verification: "agent-reported; not independently validated by Loom", semantic_v1: value } }
  db.query("INSERT INTO ledger(id,action_id,session_id,kind,data) VALUES(?,?,?,?,?)")
    .run(record.id, actionID ?? null, record.session_id, record.kind, canonical(record))
  return record
}
function pin(store: Store, record: LedgerRecord): LocalResolvedLedgerPin {
  return { key: { kind: "ledger", store_id: store.reviews.storeID, session_id: record.session_id, record_id: record.id },
    revision: digest(record), representation: "ledger-original", resolution: { kind: "owner-key" } }
}
function fixture() {
  const db = new Database(":memory:")
  // Actual Store and SQL path; the spy records only explicit metadata/body
  // crossing the driver, not a replacement reader or simulated gate.
  const reads: { type: string; id: string }[] = []
  const sql: SQL = { exec: text => db.exec(text), prepare(text) {
    const prepared = db.prepare(text)
    return { get: (...args) => {
      if (text.includes("SELECT profile,dependencies FROM descriptor")) reads.push({ type: "metadata", id: String(args[0]) })
      if (text.includes("THEN data END AS data FROM descriptor")) {
        const value = prepared.get(...args) as { data?: string } | null
        if (typeof value?.data === "string") reads.push({ type: "body", id: String(args[0]) })
        return value
      }
      return prepared.get(...args)
    }, all: (...args) => prepared.all(...args), run: (...args) => prepared.run(...args) }
  } }
  const store = new Store(sql)
  const legacy = store.record({ session_id: "legacy", agent: "author" }, undefined, { kind: "result", statement: "Independent legacy" })
  const b = store.record({ session_id: "owner-b", agent: "author" }, undefined, { kind: "result", statement: "PRIVATE B" })
  const a = inject(db, "Independent A", semantic(), { session_id: "owner-a", agent: "author" })
  const c = inject(db, "Independent C", semantic())
  const dependent = inject(db, "PRIVATE C depends on B", semantic([pin(store,b)]))
  return { db, store, reads, legacy, b, a, c, dependent, close() { db.close() } }
}
type Fixture = ReturnType<typeof fixture>
function authority(f: Fixture, denied: string[] = []) {
  const events: { stage: string; id?: string }[] = []
  const final: { pins: readonly LocalResolvedLedgerPin[]; sha: string }[] = []
  const known = new Map([f.legacy, f.a, f.b, f.c, f.dependent].map(r => [r.id, r]))
  const adapter: RetainedOwnerAuthority = {
    assertRoute() { events.push({ stage: "route" }) },
    assertMetadata(p) {
      events.push({ stage: "metadata", id: p.key.record_id })
      if (denied.includes(p.key.record_id)) throw new SemanticReaderUnavailable()
    },
    assertMaterial(p, required) {
      events.push({ stage: "material", id: p.key.record_id })
      const original = known.get(p.key.record_id)
      if (!original || digest(original) !== p.revision) throw new SemanticReaderUnavailable()
      const expected = original.id === f.dependent.id ? [pin(f.store, f.b)] : []
      if (canonical(required) !== canonical(expected)) throw new SemanticReaderUnavailable()
    },
    assertFinal(pins, digest) { events.push({ stage: "final" }); final.push({ pins, sha: digest }) },
  }
  return { adapter, events, final }
}
const signal = () => new AbortController().signal

test("exact independently eligible retained bases survive a denied dependent unit in the same owner", async () => {
  const f = fixture()
  try {
    const { adapter, events, final } = authority(f, [f.b.id])
    const read = (r: LedgerRecord) => f.store.readAdmittedLocalBase(pin(f.store,r), adapter, signal())
    const a = await read(f.a)
    const c = await read(f.c)
    expect(JSON.parse(a).statement).toBe("Independent A")
    expect(JSON.parse(c).statement).toBe("Independent C")
    expect(final.map(x => x.pins.map(p => p.key.record_id))).toEqual([[f.a.id], [f.c.id]])
    expect(final.map(x => x.sha)).toEqual([sha(a),sha(c)])
    expect(c).not.toContain("resolution")
    expect(c).not.toContain(f.b.id)
    const before = f.reads.length
    await expect(read(f.dependent)).rejects.toBeInstanceOf(SemanticReaderUnavailable)
    expect(events.some(x => x.stage === "metadata" && x.id === f.b.id)).toBe(true)
    expect(f.reads.slice(before)).toEqual([{ type: "metadata", id: f.dependent.id }])
    expect(final).toHaveLength(2)
    // Independently scoped legacy exact reads remain available in a mixed
    // Store. Known-root legacy composition must not filter and claim complete.
    expect(f.store.records({ session_id: "legacy", record_id: f.legacy.id }).items[0]?.data.statement).toBe("Independent legacy")
    expect(() => f.store.records({ session_id: actor.session_id })).toThrow(SemanticReaderUnavailable)
    f.db.query("UPDATE ledger SET data=? WHERE id=?").run(canonical({ ...f.b, data: { ...f.b.data, statement: "DIFFERENT PRIVATE B" } }),f.b.id)
    expect(await read(f.a)).toBe(a)
    expect(await read(f.c)).toBe(c)
    await expect(read(f.dependent)).rejects.toBeInstanceOf(SemanticReaderUnavailable)
  } finally { f.close() }
})

test("allowed dependent exact unit revalidates original identity and complete final material union", async () => {
  const f = fixture()
  try {
    const { adapter, final, events } = authority(f)
    const text = await f.store.readAdmittedLocalBase(pin(f.store,f.dependent), adapter, signal())
    expect(JSON.parse(text).statement).toBe("PRIVATE C depends on B")
    expect(final[0]?.pins.map(p => p.key.record_id)).toEqual([f.b.id,f.dependent.id])
    expect(final[0]?.sha).toBe(sha(text))
    expect(events.map(x => x.stage)).toEqual(["route","metadata","metadata","material","material","route","final"])
    expect(f.reads).toEqual([{ type: "metadata", id: f.dependent.id }, { type: "metadata", id: f.b.id },
      { type: "body", id: f.b.id }, { type: "body", id: f.dependent.id }])
    adapter.assertFinal = () => { throw new Error("controlled final refusal") }
    await expect(f.store.readAdmittedLocalBase(pin(f.store,f.dependent),adapter,signal())).rejects.toThrow("controlled final refusal")
    const controller = new AbortController()
    adapter.assertFinal = () => { controller.abort() }
    await expect(f.store.readAdmittedLocalBase(pin(f.store,f.dependent),adapter,controller.signal)).rejects.toThrow()
  } finally { f.close() }
})

test("unqualified route, unknown shape, unresolved pin and changed dependency cannot hydrate protected body", async () => {
  const f = fixture()
  try {
    const { adapter, events, final } = authority(f)
    adapter.assertRoute = () => { throw new SemanticReaderUnavailable() }
    await expect(f.store.readAdmittedLocalBase(pin(f.store,f.c),adapter,signal())).rejects.toBeInstanceOf(SemanticReaderUnavailable)
    expect(events).toEqual([]); expect(f.reads).toEqual([])
    adapter.assertRoute = () => {}
    const malformed = [
      semantic([], "unknown"), semantic([], "identified", 99),
      semantic([{ ...pin(f.store,f.b), resolution: { kind: "not-owner" } } as unknown as LocalResolvedLedgerPin]),
      semantic([{ ...pin(f.store,f.b), key: { ...pin(f.store,f.b).key, store_id: "wrong-store" } }]),
    ]
    for (const meaning of malformed) {
      const record = inject(f.db,"MALFORMED PRIVATE",meaning)
      await expect(f.store.readAdmittedLocalBase(pin(f.store,record),adapter,signal())).rejects.toBeInstanceOf(SemanticReaderUnavailable)
    }
    expect(f.reads.every(r => r.type === "metadata")).toBe(true)
    expect(final).toEqual([])
    let checks = 0
    adapter.assertRoute = () => {
      if (++checks === 2) f.db.query("UPDATE ledger SET data=? WHERE id=?").run(canonical({
        ...f.c, data: { ...f.c.data, semantic_v1: semantic([pin(f.store,f.b)]) }
      }),f.c.id)
    }
    const before = f.reads.length
    await expect(f.store.readAdmittedLocalBase(pin(f.store,f.c),adapter,signal())).rejects.toBeInstanceOf(SemanticReaderUnavailable)
    expect(f.reads.slice(before)).toEqual([{ type: "metadata", id: f.c.id }])
    expect(final).toEqual([])
  } finally { f.close() }
})

test("registered legacy exact read remains permitted, affected root is withheld before a permission prompt and producer stays disabled", async () => {
  const f = await registeredLoom()
  try {
    const action = (await f.invoke("action",{ operation:"create", title:"Legacy",goal:"Preserve independent reads" },actor.session_id)).result
    const legacy = (await f.invoke("record",{ operation:"add",action_id:action.id,kind:"result",statement:"Legacy positive" },actor.session_id)).result
    const db = new Database(join(f.directory,"state","loom","actions-v1",digest({ project:"tool-help",canonical:f.directory }),"ledger.sqlite"))
    try {
      const record = inject(db,"SYNTHETIC PRIVATE",semantic(),actor,action.id)
      const allowed = await f.invoke("record",{ operation:"query",action_id:action.id,record_id:legacy.id,projection:"fields",fields:["statement"] })
      expect(allowed.result.items[0].data.statement).toBe("Legacy positive")
      const prior = f.permissionRequests.length
      await expect(f.invoke("record",{ operation:"query",action_id:action.id,record_id:record.id,projection:"fields",fields:["statement"] })).rejects.toThrow("Semantic material unavailable")
      await expect(f.invoke("history",{ operation:"read",action_id:action.id })).rejects.toThrow("Semantic material unavailable")
      expect(f.permissionRequests.length).toBe(prior)
      const count = db.query("SELECT COUNT(*) AS n FROM ledger").get()
      await expect(f.invoke("record",{ operation:"add",action_id:action.id,kind:"result",statement:"No append",semantic:{version:1} })).rejects.toThrow("Semantic material unavailable")
      expect(db.query("SELECT COUNT(*) AS n FROM ledger").get()).toEqual(count)
    } finally { db.close() }
  } finally { await f.close() }
})

test("actual plugin setup refuses affected stopped state before registering a reader", async () => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(),"loom-t02-startup-")))
  try {
    const folder = join(directory,"state","loom","actions-v1",digest({ project:"tool-help",canonical:directory }))
    mkdirSync(folder,{recursive:true})
    const filename = join(folder,"ledger.sqlite")
    const db = new Database(filename)
    const store = new Store(db)
    store.record(actor,undefined,{kind:"result",statement:"Pre-existing legacy"})
    const record = inject(db,"STARTUP PRIVATE",semantic())
    db.close(true)
    await expect(registeredLoom([],{directory,versionedHost:true})).rejects.toThrow("Semantic material unavailable")
    const check = new Database(filename,{readonly:true})
    try {
      expect(check.query("SELECT data FROM ledger WHERE id=?").get(record.id)).toEqual({data:canonical(record)})
      expect(check.query("PRAGMA user_version").get()).toEqual({user_version:2})
    } finally { check.close() }
  } finally { rmSync(directory,{recursive:true,force:true}) }
})

test("legacy rollback copy stays readable; candidate raw report and paired restore refuse affected copies", () => {
  const baseline = process.env.LOOM_T02_BASELINE_BACKUP
  if (!baseline || !existsSync(baseline)) throw new Error("Exact historical backup tool required by qualification workflow")
  const root = realpathSync(mkdtempSync(join(tmpdir(),"loom-t02-storage-")))
  const project = join(root,"project")
  mkdirSync(project)
  const scope = digest({project:"t02-storage",canonical:project})
  const source = join(root,"source",scope)
  const state = openState(source)
  const legacy = state.store.record(actor,undefined,{kind:"result",statement:"Pre-enrichment legacy snapshot"})
  state.close()
  const clean = join(root,"legacy-copy")
  cpSync(source,clean,{recursive:true})
  const legacyDB = new Database(join(clean,"ledger.sqlite"))
  try { expect(new Store(legacyDB).records({session_id:actor.session_id,record_id:legacy.id}).items[0]?.data.statement).toBe(legacy.data.statement) }
  finally { legacyDB.close(true) }
  const mixed = openState(source)
  const affected = inject(mixed.ledger,"STORAGE PRIVATE",semantic())
  mixed.close()
  const file = join(source,"ledger.sqlite")
  const originalHash = sha(readFileSync(file))
  try {
    const manual = readFileSync(new URL("../../docs/user-docs/manual-backup-restore.md",import.meta.url),"utf8")
    const blocks = [...manual.matchAll(/```python\n([\s\S]*?)\n```/g)]
    expect(blocks).toHaveLength(2)
    const left = join(root,"left"), right = join(root,"right")
    cpSync(source,left,{recursive:true});cpSync(source,right,{recursive:true})
    const verify = Bun.spawnSync(["python3","-c",blocks[1]![1]!,join(left,"ledger.sqlite"),join(right,"ledger.sqlite")])
    expect(verify.exitCode).not.toBe(0)
    expect(verify.stderr.toString()).toContain("Semantic material unavailable")
    expect(verify.stdout.toString()).not.toContain("ROW")
    expect(verify.stdout.toString()).not.toContain("STORAGE PRIVATE")
    const backup = join(root,"backup"), destination = join(root,"restored",scope)
    mkdirSync(join(root,"restored"))
    const flags = ["--project-id","t02-storage","--project-canonical",project,"--loom-revision","673ebbfbb82170e7683a337bfc4e63d300fa1120","--package-version","2.0.0-alpha.1"]
    const env = {...process.env,LOOM_WRITERS_STOPPED:"yes"}
    const oldBackup = Bun.spawnSync(["python3",baseline,"backup","--source-dir",source,"--backup-dir",backup,...flags],{env})
    if (oldBackup.exitCode !== 0) throw new Error(oldBackup.stderr.toString())
    const backupHash = sha(readFileSync(join(backup,"ledger.sqlite")))
    const candidate = new URL("../../tools/learning-state-backup.py",import.meta.url).pathname
    const restore = Bun.spawnSync(["python3",candidate,"restore","--backup-dir",backup,"--destination-dir",destination,...flags],{env})
    expect(restore.exitCode).not.toBe(0)
    expect(restore.stderr.toString()).toContain("Semantic material unavailable")
    expect(existsSync(destination)).toBe(false)
    expect(sha(readFileSync(file))).toBe(originalHash)
    expect(sha(readFileSync(join(backup,"ledger.sqlite")))).toBe(backupHash)
    const db = new Database(file,{readonly:true})
    try { expect(db.query("SELECT data FROM ledger WHERE id=?").get(affected.id)).toEqual({data:canonical(affected)}) }
    finally { db.close() }
  } finally { rmSync(root,{recursive:true,force:true}) }
})
