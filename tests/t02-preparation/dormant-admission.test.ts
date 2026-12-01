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

test("registered legacy exact read preserves authority before affected classification; producer stays disabled", async () => {
  const f = await registeredLoom()
  try {
    const action = (await f.invoke("action",{ operation:"create", title:"Legacy",goal:"Preserve independent reads" },actor.session_id)).result
    const legacy = (await f.invoke("record",{ operation:"add",action_id:action.id,kind:"result",statement:"Legacy positive" },actor.session_id)).result
    const db = new Database(join(f.directory,"state","loom","actions-v1",digest({ project:"tool-help",canonical:f.directory }),"ledger.sqlite"))
    try {
      const record = inject(db,"SYNTHETIC PRIVATE",semantic(),actor,action.id)
      const allowed = await f.invoke("record",{ operation:"query",action_id:action.id,record_id:legacy.id,projection:"fields",fields:["statement"] })
      expect(allowed.result.items[0].data.statement).toBe("Legacy positive")
      const denied = new Error("controlled existing source denial")
      f.permission.beforeReturn = async () => { throw denied }
      for (const id of [legacy.id,randomUUID(),record.id]) {
        const prior = f.permissionRequests.length
        await expect(f.invoke("record",{operation:"query",action_id:action.id,record_id:id,projection:"fields",fields:["statement"]})).rejects.toThrow(denied.message)
        expect(f.permissionRequests.length-prior).toBe(1)
      }
      const prior = f.permissionRequests.length
      await expect(f.invoke("history",{operation:"read",action_id:action.id})).rejects.toThrow(denied.message)
      expect(f.permissionRequests.length-prior).toBe(1)
      f.permission.beforeReturn = undefined
      await expect(f.invoke("record",{operation:"query",action_id:action.id,record_id:record.id,projection:"fields",fields:["statement"]})).rejects.toThrow("Semantic material unavailable")
      const count = db.query("SELECT COUNT(*) AS n FROM ledger").get()
      await expect(f.invoke("record",{operation:"add",action_id:action.id,kind:"result",statement:"No append",semantic:{version:1}})).rejects.toThrow("Semantic material unavailable")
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

test("M02: duplicate enclosing data and escaped required extension cannot pass metadata or exact field projection", () => {
  const db = new Database(":memory:")
  try {
    const store = new Store(db)
    const action = store.create("Compatibility", "Ambiguity must not be legacy", actor)
    const good = store.record(actor,{ action_id: action.id },{kind:"result",statement:"Legacy positive"})
    const body = canonical(good), originalData = canonical(good.data)
    for (const replacement of [
      '"data":'+originalData+',"data":{"semantic_v1":{},"statement":"SECOND PRIVATE"}',
      '"data":'+originalData+',"d\\u0061ta":{"semantic_v1":{}}',
      '"data":{"semant\\u0069c_v1":null,"statement":"ESCAPED PRIVATE"}',
      '"data":'+originalData+',"data":'+originalData,
    ]) {
      db.query("UPDATE ledger SET data=? WHERE id=?").run(body.replace('"data":'+originalData,replacement),good.id)
      for (const projection of ["metadata","fields"] as const)
        expect(() => store.records({action_id:action.id,record_id:good.id,projection,...(projection==="fields"?{fields:["statement" as const]}:{})})).toThrow("Semantic material unavailable")
    }
    db.query("UPDATE ledger SET data=? WHERE id=?").run(body,good.id)
    expect(store.records({action_id:action.id,record_id:good.id,projection:"fields",fields:["statement"]}).items[0]?.data.statement).toBe("Legacy positive")
  } finally { db.close() }
})

test("M03: immutable historical scope remains readable after an unrelated or later required-semantic append", async () => {
  const f = await registeredLoom()
  try {
    const a = (await f.invoke("action",{operation:"create",title:"Historical",goal:"Read pinned legacy"},actor.session_id)).result
    const b = (await f.invoke("action",{operation:"create",title:"Other",goal:"Outside selection"},actor.session_id)).result
    const original = (await f.invoke("record",{operation:"add",action_id:a.id,kind:"result",statement:"Prior legacy"},actor.session_id)).result
    const first = (await f.invoke("history",{operation:"read",action_id:a.id})).result
    const db = new Database(join(f.directory,"state","loom","actions-v1",digest({project:"tool-help",canonical:f.directory}),"ledger.sqlite"))
    try {
      inject(db,"OTHER PRIVATE",semantic(),actor,b.id)
      inject(db,"LATER PRIVATE",semantic(),actor,a.id)
      const pinned = (await f.invoke("history",{operation:"read",action_id:a.id,
        through:first.boundary.observed_through})).result
      expect(pinned.totals).toEqual(first.totals)
      expect(JSON.stringify(pinned)).not.toContain("PRIVATE")
      const exact = (await f.invoke("record",{operation:"query",action_id:a.id,record_id:original.id,projection:"fields",fields:["statement"]})).result
      expect(exact.items[0].data.statement).toBe("Prior legacy")
      await expect(f.invoke("history",{operation:"read",action_id:a.id})).rejects.toThrow(/unavailable/i)
    } finally { db.close() }
  } finally { await f.close() }
})

test("records page classification, membership/lookahead and hydration share a file-backed read snapshot", () => {
  const root = mkdtempSync(join(tmpdir(),"loom-t02-read-snapshot-"))
  const path = join(root,"ledger.sqlite"), writerDB = new Database(path), readerDB = new Database(path)
  try {
    const writer = new Store(writerDB)
    const a = writer.create("Snapshot","Coherent old page",actor)
    const original = writer.record(actor,{action_id:a.id},{kind:"result",statement:"Independent original"})
    let injected = false
    const sql: SQL = {exec: text => readerDB.exec(text),prepare(text) {
      const statement = readerDB.prepare(text)
      return {get:(...args)=>statement.get(...args),run:(...args)=>statement.run(...args),all:(...args)=>{
        // Independent writer changes only membership after classification.
        if (!injected && /^SELECT seq,octet_length\(data\)/.test(text)) {
          injected = true
          inject(writerDB,"LOOKAHEAD PRIVATE",semantic(),actor,a.id)
        }
        return statement.all(...args)
      }}
    }}
    const reader = new Store(sql)
    const before = reader.records({action_id:a.id,limit:1,projection:"metadata"})
    expect(injected).toBe(true)
    expect(before.items.map(item=>item.id)).toEqual([original.id])
    expect(before.next_after).toBeNull()
    expect(()=>reader.records({action_id:a.id,limit:1,projection:"metadata"})).toThrow(/unavailable/i)
  } finally { readerDB.close();writerDB.close();rmSync(root,{recursive:true,force:true}) }
})


test("M04: affected next increment preserves every committed subject, cursor, member and derived row", async () => {
  const root = mkdtempSync(join(tmpdir(), "loom-t02-subject-atomic-"))
  const state = openState(root)
  const snapshot = () => canonical((state.derived.query("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all() as { name: string }[])
    .map(({ name }) => ({ name, rows: state.derived.query('SELECT * FROM "' + name.replace(/"/g, '""') + '"').all().map(row => canonical(row)).sort() })))
  try {
    const original = state.store.record(actor, undefined, { kind: "result", statement: "Independent committed ancestor" })
    const run = () => state.learning.automatic.run(actor.session_id, async () => {}, signal(), { incremental: true })
    const first = await run()
    expect(first.state).toBe("complete")
    expect(first.batch_id).toBeString()
    expect(state.learning.automatic.history.report(first.batch_id!, actor.session_id)?.source_refs.some(ref => ref.id === original.id)).toBe(true)
    const affected = inject(state.ledger, "Unresolved next interval", semantic([], "unknown", 99))
    const before = snapshot(), ledgerBefore = state.ledger.query("SELECT * FROM ledger ORDER BY seq").all()
    await expect(run()).rejects.toThrow(/unavailable/i)
    expect(snapshot()).toBe(before)
    expect(state.ledger.query("SELECT * FROM ledger ORDER BY seq").all()).toEqual(ledgerBefore)
    expect(state.ledger.query("SELECT data FROM ledger WHERE id=?").get(affected.id)).toEqual({ data: canonical(affected) })
  } finally { state.close(); rmSync(root, { recursive: true, force: true }) }
})


test("T02.2 large genuine legacy history is not a semantic classification capacity error", () => {
  const root=mkdtempSync(join(tmpdir(),"loom-t02-large-legacy-")), filename=join(root,"ledger.sqlite")
  const db=new Database(filename), writer=new Store(db), peerDB=new Database(filename), peer=new Store(peerDB)
  try {
    const action=writer.create("Literal escapes","Preserve ordinary large history",actor)
    const originals: LedgerRecord[]=[]
    for(let i=0;i<2101;i++) originals.push(writer.record(actor,{action_id:action.id},{kind:"result",statement:"Ordinary literal \\u0041 escape "+i}))
    const before=writer.records({action_id:action.id,limit:2,projection:"metadata"})
    expect(before.items.map(x=>x.id)).toEqual(originals.slice(0,2).map(x=>x.id))
    expect(before.next_after).not.toBeNull()
    const affected=inject(peerDB,"Required material",semantic([], "unknown",99),actor,action.id)
    expect(()=>writer.records({action_id:action.id,limit:2,projection:"metadata"})).toThrow(/unavailable/i)
    peerDB.query("DELETE FROM ledger WHERE id=?").run(affected.id)
    expect(writer.records({action_id:action.id,limit:2,projection:"metadata"})).toEqual(before)
    const last=originals.at(-1)!
    peerDB.query("UPDATE ledger SET data=? WHERE id=?").run(canonical({...last,data:{...last.data,semantic_v1:null}}),last.id)
    expect(()=>writer.records({action_id:action.id,limit:2})).toThrow(/unavailable/i)
    peerDB.query("UPDATE ledger SET data=? WHERE id=?").run(canonical(last),last.id)
    expect(writer.records({action_id:action.id,limit:2,projection:"metadata"})).toEqual(before)
  }finally{peerDB.close();db.close();rmSync(root,{recursive:true,force:true})}
})

test("T02.2 insights retains its pinned before page and refuses only affected scope",()=>{
  const root=mkdtempSync(join(tmpdir(),"loom-t02-events-")), state=openState(root)
  try{
    const action=state.store.create("Events","Pinned observation window",actor)
    state.store.record(actor,{action_id:action.id},{kind:"result",statement:"Independent original"})
    const boundary=(state.ledger.query("SELECT MAX(seq)+1 AS n FROM ledger").get() as {n:number}).n
    const before=state.learning.events({action_id:action.id,before:boundary})
    inject(state.ledger,"Later affected original",semantic(),actor,action.id)
    expect(state.learning.events({action_id:action.id,before:boundary})).toEqual(before)
    expect(()=>state.learning.events({action_id:action.id})).toThrow(/unavailable/i)
  }finally{state.close();rmSync(root,{recursive:true,force:true})}
})

test("T02.2 evidence membership failure is independent of foreign required semantics",()=>{
  const db=new Database(":memory:"),store=new Store(db)
  try{
    const foreign=store.record({session_id:"foreign",agent:"author"},undefined,{kind:"result",statement:"Foreign original"})
    const record=()=>store.record(actor,undefined,{kind:"result",statement:"No unauthorized evidence",evidence_ids:[foreign.id]})
    const failure=()=>{try{record()}catch(error){return String(error)}throw new Error("unexpected success")}
    const legacy=failure()
    expect(legacy).toContain("Evidence must reference an existing observation")
    db.query("UPDATE ledger SET data=? WHERE id=?").run(canonical({...foreign,data:{...foreign.data,semantic_v1:{version:99}}}),foreign.id)
    expect(failure()).toBe(legacy)
    db.query("DELETE FROM ledger WHERE id=?").run(foreign.id)
    expect(failure()).toBe(legacy)
  }finally{db.close()}
})


test("T02.2 cached objective and related-link originals cannot outlive affected exact basis",()=>{
  const root=mkdtempSync(join(tmpdir(),"loom-t02-objective-basis-")),state=openState(root)
  try{
    const first=state.store.record(actor,undefined,{kind:"result",statement:"Original objective anchor"})
    const second=state.store.record(actor,undefined,{kind:"result",statement:"Independent later original"})
    const index=state.learning.objectives
    const objective=index.create(actor,index.ledgerSource(first.id),"Prior authored objective")
    const anchor=index.read(objective.id).entries[0]!
    const link=index.link(actor,{objective_id:objective.id,phase:"coordination",source:index.ledgerSource(second.id),related_sequence:anchor.sequence,relation:"addresses"})
    const sources=state.learning.automatic.sources
    const frozen=sources.retrospectiveOriginal("objective-link",String(link.sequence),actor.session_id,actor.session_id)
    expect(frozen).not.toBeNull()
    state.ledger.query("UPDATE ledger SET data=? WHERE id=?").run(canonical({...first,data:{...first.data,semantic_v1:{version:99}}}),first.id)
    expect(()=>sources.retrospectiveOriginal("objective",objective.id,actor.session_id,actor.session_id)).toThrow(/unavailable/i)
    expect(()=>sources.retrospectiveOriginal("objective-link",String(link.sequence),actor.session_id,actor.session_id)).toThrow(/unavailable/i)
    expect(()=>index.read(objective.id)).toThrow(/unavailable/i)
    expect(()=>index.list()).toThrow(/unavailable/i)
    const day=new Date(first.created_at),since=new Date(day.getTime()-86400000).toISOString(),until=new Date(day.getTime()+86400000).toISOString()
    const query={operation:"compare" as const,population:"selected" as const,objective_ids:[objective.id],since_at:since,until_at:until,as_of_at:until}
    expect(()=>state.learning.trends.compare(query)).toThrow(/unavailable/i)
    state.derived.query("UPDATE learning_objective_links SET source_at_ms=NULL WHERE sequence=?").run(anchor.sequence)
    expect(()=>state.learning.trends.compare(query)).toThrow(/unavailable/i)
    state.ledger.query("UPDATE ledger SET data=? WHERE id=?").run(canonical(first),first.id)
    expect(sources.retrospectiveOriginal("objective-link",String(link.sequence),actor.session_id,actor.session_id)).not.toBeNull()
    expect(state.learning.trends.compare(query).population.excluded.undated_origin_registration_candidates).toBe(1)
  }finally{state.close();rmSync(root,{recursive:true,force:true})}
})


test("T02.2 affected specialized objective basis leaves no incremental subject or frozen batch",async()=>{
  const root=mkdtempSync(join(tmpdir(),"loom-t02-subject-basis-")),state=openState(root)
  const snapshot=()=>canonical((state.derived.query("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all() as {name:string}[])
    .map(({name})=>({name,rows:state.derived.query('SELECT * FROM "'+name.replace(/"/g,'""')+'"').all().map(row=>canonical(row)).sort()})))
  try{
    const source=state.store.record({session_id:"basis-owner",agent:"author"},undefined,{kind:"result",statement:"Independent earlier basis"})
    const index=state.learning.objectives
    index.create(actor,index.ledgerSource(source.id),"Authored objective")
    state.ledger.query("UPDATE ledger SET data=? WHERE id=?").run(canonical({...source,data:{...source.data,semantic_v1:{version:99}}}),source.id)
    const before=snapshot()
    await expect(state.learning.automatic.run(actor.session_id,async()=>{},signal(),{incremental:true})).rejects.toThrow(/unavailable/i)
    expect(snapshot()).toBe(before)
    state.ledger.query("UPDATE ledger SET data=? WHERE id=?").run(canonical(source),source.id)
    expect((await state.learning.automatic.run(actor.session_id,async()=>{},signal(),{incremental:true})).state).toBe("complete")
  }finally{state.close();rmSync(root,{recursive:true,force:true})}
})


test("T02.2 registered objective contributor denial is independent of absent, legacy or enriched basis",async()=>{
  const f=await registeredLoom()
  try{
    const owner={session_id:"basis-owner",agent:"author"}
    const source=(await f.invoke("record",{operation:"add",kind:"result",statement:"Foreign objective basis"},owner.session_id)).result
    const objective=(await f.invoke("objective",{operation:"create",source_type:"ledger-record",source_id:source.id,label:"Authored root"},actor.session_id)).result
    const db=new Database(join(f.directory,"state","loom","actions-v1",digest({project:"tool-help",canonical:f.directory}),"ledger.sqlite"))
    try{
      const denied=new Error("controlled contributor denial")
      f.permission.beforeReturn=async request=>{
        if(request.resources?.includes("loom:evidence:inspect:session:basis-owner:view:engineering-history"))throw denied
      }
      const run=async()=>{
        const start=f.permissionRequests.length
        await expect(f.invoke("history",{operation:"read",objective_id:objective.id},actor.session_id)).rejects.toThrow(denied.message)
        return f.permissionRequests.slice(start).map(r=>({action:r.action,resources:[...r.resources].sort()}))
      }
      const ordinary=await run()
      expect(ordinary.flatMap(x=>x.resources)).toContain("loom:evidence:inspect:session:basis-owner:view:engineering-history")
      db.query("UPDATE ledger SET data=? WHERE id=?").run(canonical({...source,data:{...source.data,semantic_v1:{version:99}}}),source.id)
      expect(await run()).toEqual(ordinary)
      db.query("DELETE FROM ledger WHERE id=?").run(source.id)
      expect(await run()).toEqual(ordinary)
    }finally{db.close()}
  }finally{await f.close()}
})

test("T02.2 actual plugin startup admits the large genuine legacy escape population",async()=>{
  const directory=realpathSync(mkdtempSync(join(tmpdir(),"loom-t02-large-startup-")))
  try{
    const folder=join(directory,"state","loom","actions-v1",digest({project:"tool-help",canonical:directory}))
    mkdirSync(folder,{recursive:true})
    const db=new Database(join(folder,"ledger.sqlite")),store=new Store(db)
    let id=""
    for(let i=0;i<2101;i++)id=store.record(actor,undefined,{kind:"result",statement:"Ordinary literal \\u0041 escape "+i}).id
    db.close(true)
    const f=await registeredLoom([],{directory,versionedHost:true})
    try{
      const result=await f.invoke("record",{operation:"query",record_id:id,projection:"fields",fields:["statement"]},actor.session_id)
      expect(result.result.items[0].data.statement).toContain("Ordinary literal")
    }finally{await f.close()}
  }finally{rmSync(directory,{recursive:true,force:true})}
})


test("T02.3 subject establishment and first preview admit foreign contributor before affected classification",async()=>{
  const f=await registeredLoom()
  try{
    const producer="subject-source-b"
    const source=(await f.invoke("record",{operation:"add",kind:"result",statement:"Original foreign basis"},producer)).result
    const objective=(await f.invoke("objective",{operation:"create",source_type:"ledger-record",source_id:source.id,label:"Subject root"},actor.session_id)).result
    const db=new Database(join(f.directory,"state","loom","actions-v1",digest({project:"tool-help",canonical:f.directory}),"ledger.sqlite"))
    try{
      for(const mode of ["legacy","affected","absent"]){
        if(mode==="affected")db.query("UPDATE ledger SET data=? WHERE id=?").run(canonical({...source,data:{...source.data,semantic_v1:{version:99}}}),source.id)
        if(mode==="absent")db.query("DELETE FROM ledger WHERE id=?").run(source.id)
        for(const [name,input,view] of [
          ["review",{operation:"establish-subject",target:{kind:"objective",id:objective.id},question:"What happened?"},"evaluation-subject"],
          ["insights",{operation:"preview-population",selection:{target:{kind:"objective",id:objective.id},question:"What happened?"}},"retrospective-population"]
        ] as const){
          const resource="loom:evidence:inspect:session:"+producer+":view:"+view
          f.permission.beforeReturn=async request=>{if(request.resources?.includes(resource))throw new Error("controlled subject contributor denial")}
          const before=f.permissionRequests.length
          await expect(f.invoke(name,input,actor.session_id)).rejects.toThrow("controlled subject contributor denial")
          expect(f.permissionRequests.slice(before).some(request=>request.resources.includes(resource))).toBe(true)
        }
      }
    }finally{db.close()}
  }finally{await f.close()}
})
