import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync, copyFileSync, readFileSync, writeFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { Store } from '../.test-build/store.js'
import { Observer, taskContext, taskContextOrRecovery } from '../.test-build/context.js'

const actor = { session_id: 's', agent: 'worker' }
const event = (extra = {}) => ({ sessionID: 's', agent: 'worker', messageID: 'm', id: 'call', tool: 'read', input: { path: 'identical' }, ...extra })
const finish = (e, result = 'result') => ({ ...e, status: 'completed', result: { content: result } })
function memory(t) { const db = new DatabaseSync(':memory:'); t.after(() => db.close()); return { db, store: new Store(db) } }
/**
 * Every built module that `entries` reach through relative imports (`from './x.js'`, `import './x.js'`, `import('./x.js')`), entries included.
 * A new module graph must hold the WHOLE runtime closure, or a module that joins the graph later (a new import of the Store) cannot link.
 * Types are erased in the build, so this reads exactly what Node would load. The sources are flat, so a name is a file in the build directory.
 */
function runtimeClosure(...entries) {
  const seen = new Set(), todo = [...entries]
  while (todo.length) {
    const name = todo.pop()
    if (seen.has(name)) continue
    seen.add(name)
    const text = readFileSync(new URL(`../.test-build/${name}`, import.meta.url), 'utf8')
    for (const [, next] of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]\.\/([^'"/]+\.js)['"]/g)) todo.push(next)
  }
  return [...seen].sort()
}
function disk(t) {
  const dir = mkdtempSync(join(tmpdir(), 'loom-reload-review-')); const path = join(dir, 'ledger.sqlite')
  t.after(() => rmSync(dir, { recursive: true, force: true })); return { dir, path }
}
function actions(store) {
  const a = store.create('Research', 'Find the facts', actor), b = store.create('Implementation', 'Use the findings', actor)
  store.savePlan(a.id, 0, [{ id: 'research', kind: 'task', title: 'Research' }])
  store.savePlan(b.id, 0, [{ id: 'worker', kind: 'task', title: 'Worker' }])
  store.select('s', { action_id: a.id, node_id: 'research' })
  return { a, b }
}
function unpaired(record) {
  assert.ok(record); assert.notEqual(record.data.attribution, 'captured-at-start')
  assert.equal(record.data.start_id, undefined); assert.equal(record.action_id, undefined)
  assert.equal(record.node_id, undefined); assert.equal(record.fingerprint, undefined)
}
function failLedgerWrites(db) {
  let failing = false
  return {
    setFailure: value => { failing = value },
    sql: { exec: sql => db.exec(sql), prepare: sql => {
      const stmt = db.prepare(sql)
      return { get: (...p) => stmt.get(...p), all: (...p) => stmt.all(...p), run: (...p) => {
        if (failing && sql.startsWith('INSERT INTO ledger')) throw new Error('injected disk write failure')
        return stmt.run(...p)
      } }
    } },
  }
}

for (const failure of ['disabled', 'failed']) test(`${failure} start plus replacement, identical input, changed Task and reversed completions stays unpaired`, t => {
  const { db, store: original } = memory(t), fault = failLedgerWrites(db)
  const store = failure === 'failed' ? new Store(fault.sql) : original
  const { b } = actions(store), old = new Observer(store), e = event()
  if (failure === 'disabled') old.skip(e)
  else { fault.setFailure(true); assert.throws(() => old.before(e), /injected/); fault.setFailure(false) }
  assert.equal(store.records({ session_id: 's' }).items.length, 0)
  const replacement = new Observer(store)
  store.select('s', { action_id: b.id, node_id: 'worker' })
  replacement.before({ ...e, input: { path: 'identical' } })
  unpaired(replacement.after(finish(e, 'older call finishes first')))
  unpaired(replacement.after(finish(e, 'newer call finishes second')))
  assert.equal(replacement.status().pairing, 'degraded')
})

test('a live replacement sees a failure reported later by the old observer', t => {
  const { store } = memory(t); const { b } = actions(store)
  const old = new Observer(store), replacement = new Observer(store), e = event()
  store.select('s', { action_id: b.id, node_id: 'worker' }); replacement.before(e)
  old.captureGap(); unpaired(replacement.after(finish(e)))
})

test('skipped-before uncertainty survives re-evaluating the Observer module', async t => {
  const { store } = memory(t); actions(store); new Observer(store).skip(event())
  const { Observer: Reloaded } = await import(`../.test-build/context.js?reload=${randomUUID()}`)
  assert.notEqual(Reloaded, Observer)
  const replacement = new Reloaded(store); replacement.before(event())
  unpaired(replacement.after(finish(event())))
})

for (const failure of ['disabled', 'failed']) test(`${failure} capture survives a new module graph and closed/reopened file database`, async t => {
  const { dir, path } = disk(t); let db = new DatabaseSync(path)
  const fault = failLedgerWrites(db), oldStore = new Store(fault.sql), { b } = actions(oldStore)
  const old = new Observer(oldStore), e = event()
  if (failure === 'disabled') old.skip(e)
  else { fault.setFailure(true); assert.throws(() => old.before(e), /injected/); fault.setFailure(false) }
  db.close()
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}')
  // The fresh graph is the whole closure of the two entries, copied beside a package.json of its own, so none of it is the module instances this file imported.
  const closure = runtimeClosure('context.js', 'store.js')
  assert.ok(closure.length > 2, `the closure walk found nothing beyond its entries: ${closure.join(' ')}`)
  for (const name of closure) copyFileSync(new URL(`../.test-build/${name}`, import.meta.url), join(dir, name))
  const { Observer: ReloadedObserver } = await import(pathToFileURL(join(dir, 'context.js')).href)
  const { Store: ReloadedStore } = await import(pathToFileURL(join(dir, 'store.js')).href)
  db = new DatabaseSync(path)
  try {
    const newStore = new ReloadedStore(db), replacement = new ReloadedObserver(newStore)
    newStore.select('s', { action_id: b.id, node_id: 'worker' }); replacement.before(e)
    unpaired(replacement.after(finish(e, 'older'))); unpaired(replacement.after(finish(e, 'newer')))
  } finally { db.close() }
})

// ADR-014 F3a/F3b under REAL Node (`node:sqlite`, no Bun): the Observer's capture arguments, the Store's opt-in install, and the same again through a freshly evaluated
// module graph over the reopened file. The plugin itself needs Bun (`bun:sqlite`); this is the Observer/Store/marks closure that `tsconfig.core.json` builds.
// `node:sqlite` binds every JS number as REAL, so the mark tables' `typeof(subject_id) = 'integer'` CHECK refuses a plain number there; `bun:sqlite` (the plugin's engine)
// binds safe integers as INTEGER. The adapter makes the same mapping, so this test exercises the marks' own constraints and not an engine difference.
const integral = values => values.map(value => (typeof value === 'number' && Number.isSafeInteger(value) ? BigInt(value) : value))
function retirable(db) {
  let retired = false
  const live = () => { if (retired) throw new Error('adapter retired') }
  return {
    get inTransaction() { live(); return db.isTransaction },
    exec: sql => { live(); return db.exec(sql) },
    prepare: sql => { live(); const stmt = db.prepare(sql); return { get: (...p) => stmt.get(...integral(p)), all: (...p) => stmt.all(...integral(p)), run: (...p) => stmt.run(...integral(p)) } },
    retire() { retired = true; try { db.close() } catch { /* retired either way */ } },
  }
}
const fingerprint = n => ({ fp: new Uint8Array(32).fill(n), keyId: new Uint8Array(8).fill(n) })
const marksOf = (db, id) => db.prepare("SELECT role, kind, session_id, hex(fp) AS fp FROM session_lifetime_mark WHERE subject = 'ledger' AND subject_id = (SELECT seq FROM ledger WHERE id = ?) ORDER BY role").all(id)
  .map(m => `${m.role}:${m.kind}:${m.session_id ?? '-'}:${m.fp.slice(0, 2)}`)

test('Observer capture arguments write author, copied and reported-child marks under real Node, and again through a reloaded module graph over the reopened file', async t => {
  const { dir, path } = disk(t); let db = new DatabaseSync(path)
  const store = new Store(retirable(db), '', false, { sessionMarks: 'install' })
  assert.equal(store.sessionMarkInstall().status, 'installed')
  const observer = new Observer(store), e = event({ tool: 'subagent', id: 'sub1' })
  const start = observer.before(e, { author: fingerprint(0x11) })
  const done = observer.after({ ...e, status: 'completed', result: { metadata: { sessionID: 'child' } } }, true, { copy: true, reportedChild: fingerprint(0x22) })
  assert.equal(done.data.start_id, start.id)
  assert.deepEqual(marksOf(db, start.id), ['author:direct:s:11'])
  assert.deepEqual(marksOf(db, done.id), ['author:copied:s:11', 'reported-child:direct:-:22'])
  // Omitted captures write exactly what they wrote before: no mark, same row.
  const bare = event({ id: 'bare' }); const bareStart = observer.before(bare); const bareDone = observer.after(finish(bare))
  assert.deepEqual([marksOf(db, bareStart.id), marksOf(db, bareDone.id)], [[], []])
  // An error finish never carries a reported child: the Store refuses it even when a caller supplies one (the plugin supplies none).
  const failed = event({ tool: 'subagent', id: 'sub2' }); observer.before(failed, { author: fingerprint(0x11) })
  const failedDone = observer.after({ ...failed, status: 'error', error: { message: 'boom' } }, true, { copy: true, reportedChild: fingerprint(0x22) })
  assert.deepEqual(marksOf(db, failedDone.id), ['author:copied:s:11'])
  db.close()

  writeFileSync(join(dir, 'package.json'), '{"type":"module"}')
  for (const name of ['context', 'store', 'model', 'collaboration', 'history', 'engineering-history', 'session-witness', 'engineering-trajectories', 'review-requests', 'review-issues', 'semantic-reader', 'semantic-github-pin', 'semantic-record', 'semantic-meaning', 'record-labels', 'retained-journal', 'session-catalog', 'native-inventory', 'session-mark-capture', 'session-lifetime-marks', 'reported-child-mark']) copyFileSync(new URL(`../.test-build/${name}.js`, import.meta.url), join(dir, name + '.js'))
  const { Observer: ReloadedObserver } = await import(pathToFileURL(join(dir, 'context.js')).href)
  const { Store: ReloadedStore } = await import(pathToFileURL(join(dir, 'store.js')).href)
  assert.notEqual(ReloadedStore, Store)
  db = new DatabaseSync(path)
  try {
    const reloaded = new ReloadedStore(retirable(db), '', false, { sessionMarks: 'install' })
    assert.equal(reloaded.sessionMarkInstall().status, 'installed') // an intact Store: no DDL, no repair
    const again = new ReloadedObserver(reloaded), e2 = event({ tool: 'subagent', id: 'sub3' })
    const start2 = again.before(e2, { author: fingerprint(0x33) })
    const done2 = again.after({ ...e2, status: 'completed', result: { metadata: { sessionID: 'child' } } }, true, { copy: true, reportedChild: fingerprint(0x44) })
    assert.deepEqual(marksOf(db, start2.id), ['author:direct:s:33'])
    assert.deepEqual(marksOf(db, done2.id), ['author:copied:s:33', 'reported-child:direct:-:44'])
    assert.deepEqual(marksOf(db, done.id), ['author:copied:s:11', 'reported-child:direct:-:22']) // the earlier graph's rows are untouched
  } finally { db.close() }
})

test('two connections and a symlink alias share gap state for the same file', t => {
  const { dir, path } = disk(t), db1 = new DatabaseSync(path)
  const s1 = new Store(db1); new Observer(s1).skip(event())
  const alias = join(dir, 'alias.sqlite'); symlinkSync(path, alias)
  const db2 = new DatabaseSync(alias)
  try { const s2 = new Store(db2), observer = new Observer(s2); observer.before(event()); unpaired(observer.after(finish(event()))) }
  finally { db1.close(); db2.close() }
})

test('unrelated databases do not inherit another project capture gap', t => {
  const { store: s1 } = memory(t), { store: s2 } = memory(t)
  new Observer(s1).captureGap(); const observer = new Observer(s2)
  const start = observer.before(event()), end = observer.after(finish(event()))
  assert.equal(end.data.start_id, start.id); assert.equal(observer.status().pairing, 'available')
})

test('same-process connection reopen is not a reset; a fresh host can pair a distinct new key', t => {
  const { path } = disk(t); const db = new DatabaseSync(path), store = new Store(db)
  const old = new Observer(store); old.before(event()); old.captureGap(); db.close()
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import {DatabaseSync} from 'node:sqlite';
    import {Store} from ${JSON.stringify(new URL('../.test-build/store.js', import.meta.url).href)};
    import {Observer} from ${JSON.stringify(new URL('../.test-build/context.js', import.meta.url).href)};
    const db=new DatabaseSync(${JSON.stringify(path)}), o=new Observer(new Store(db));
    const e=${JSON.stringify(event({ id: 'fresh-key' }))}; const s=o.before(e);
    const f=o.after({...e,status:'completed',result:{}});
    console.log(JSON.stringify({paired:f.data.start_id===s.id})); db.close();
  `], { encoding: 'utf8', timeout: 10000 })
  assert.equal(child.status, 0, child.stderr); assert.equal(JSON.parse(child.stdout).paired, true)
})

test('historical captured keys remain unpaired across observer replacement', t => {
  const { store } = memory(t); const old = new Observer(store), e = event()
  old.before(e); const replacement = new Observer(store); unpaired(replacement.after(finish(e)))
  const distinct = event({ id: 'different' }); const start = replacement.before(distinct)
  assert.equal(replacement.after(finish(distinct)).data.start_id, start.id)
})

test('settled historical keys do not make capture-off calls eligible or persist them', t => {
  const { store } = memory(t), observer = new Observer(store), e = event()
  observer.before(e); observer.after(finish(e)); const before = store.records({ session_id: 's' }).items
  observer.skip(e); assert.equal(observer.has(e), false)
  assert.equal(observer.after(finish(e, 'disabled-call'), false), undefined)
  assert.deepEqual(store.records({ session_id: 's' }).items, before)
})

test('capture-off allows only a provably paired finish of captured in-flight work', t => {
  const { store } = memory(t), observer = new Observer(store), e = event()
  const start = observer.before(e); assert.equal(observer.has(e), true)
  const end = observer.after(finish(e), false)
  assert.equal(end.data.start_id, start.id); assert.equal(observer.has(e), false)
  assert.equal(store.records({ session_id: 's' }).items.length, 2)
})

test('capture-off records neither new starts nor unpaired disabled siblings', t => {
  const { store } = memory(t), observer = new Observer(store), e = event()
  observer.before(e); observer.skip({ ...e }); const before = store.records({ session_id: 's' }).items
  assert.equal(observer.after(finish(e), false), undefined)
  assert.deepEqual(store.records({ session_id: 's' }).items, before)
  // Capture back on may diagnose the gap, but cannot claim the disabled call's origin.
  unpaired(observer.after(finish(e)))
})

test('capture-off does not record ambiguous overlapping completions', t => {
  const { store } = memory(t), observer = new Observer(store), e = event()
  observer.before(e); observer.before({ ...e }); assert.equal(observer.has(e), false)
  assert.equal(observer.after(finish(e), false), undefined)
  assert.equal(store.records({ session_id: 's' }).items.length, 2)
})

test('capture-off ignores missing-start and post-replacement completion records', t => {
  const { store } = memory(t), e = event(), first = new Observer(store)
  assert.equal(first.after(finish(e), false), undefined)
  first.before(e); const replacement = new Observer(store)
  assert.equal(replacement.after(finish(e), false), undefined)
  assert.equal(store.records({ session_id: 's' }).items.length, 1)
})

test('a failed completion insert remains retryable while capture is off', t => {
  const { db } = memory(t), fault = failLedgerWrites(db), store = new Store(fault.sql), observer = new Observer(store), e = event()
  const start = observer.before(e); fault.setFailure(true)
  assert.throws(() => observer.after(finish(e), false), /injected/)
  fault.setFailure(false); assert.equal(observer.has(e), true)
  assert.equal(observer.after(finish(e), false).data.start_id, start.id)
})

test('skipping unrelated work does not stop an already captured unambiguous finish', t => {
  const { store } = memory(t), observer = new Observer(store), e = event()
  const start = observer.before(e); observer.skip(event({ id: 'off-call' }))
  assert.equal(observer.after(finish(e), false).data.start_id, start.id)
})

test('capture-off checks eligibility before touching an otherwise unserializable result', t => {
  const { store } = memory(t), observer = new Observer(store), e = event()
  observer.before(e); observer.after(finish(e)); const circular = {}; circular.self = circular
  assert.equal(observer.after({ ...finish(e), result: circular }, false), undefined)
})

test('capture-off finish rechecks settlement within its write transaction', t => {
  const { db, store } = memory(t), observer = new Observer(store), e = event()
  observer.before(e); assert.equal(observer.has(e), true)
  observer.after(finish(e))
  // Stale eligibility cannot force a diagnostic write once the start has settled.
  const saved = store.records({ session_id: 's' }).items[0]
  assert.equal(store.finishObservation(actor, { ...saved.data, phase: 'finished', status: 'completed' }, true, false), undefined)
  assert.equal(Number(db.prepare('SELECT COUNT(*) AS n FROM ledger').get().n), 2)
})

for (const prefix of ['\u0001', '\u0000', '\u001f', '\\', '"']) test(`JSON-expanded prefix ${JSON.stringify(prefix)} retains a conclusion at the minimum budget`, t => {
  const { store } = memory(t), action = store.create('A', 'goal '.repeat(2000), actor)
  const statement = prefix.repeat(120) + ' Important qualification: this is unverified. '.repeat(60) + 'END'
  const record = store.record(actor, { action_id: action.id }, { kind: 'result', statement })
  const context = taskContext(store, { action_id: action.id }, 2000)
  const brief = context.records.find(r => r.id === record.id)
  assert.ok(brief, 'conclusion must not disappear solely due to JSON expansion')
  assert.equal(brief.truncated, true); assert.ok(brief.data.statement.length > 0)
  assert.ok(statement.startsWith(brief.data.statement)); assert.ok(JSON.stringify(context).length <= 2000)
  assert.match(context.note, /qualifications/)
  assert.equal(store.records({ action_id: action.id, record_id: record.id }).items[0].data.statement, statement)
})

test('escaped local and dependency results both retain IDs and source prefixes', t => {
  const { store } = memory(t), action = store.create('A', 'Goal '.repeat(2000), actor)
  store.savePlan(action.id, 0, [{ id: 'r', kind: 'task', title: 'Research' }, { id: 'w', kind: 'task', title: 'Worker', depends_on: ['r'] }])
  const ids = ['w', 'r'].map(node_id => store.record(actor, { action_id: action.id, node_id }, { kind: 'result', statement: '\u0001'.repeat(100) + node_id.repeat(300) }).id)
  const context = taskContext(store, { action_id: action.id, node_id: 'w' }, 2000)
  for (const id of ids) assert.ok(context.records.some(r => r.id === id))
  assert.ok(JSON.stringify(context).length <= 2000)
})

test('small complete conclusions and removed-task recovery keep their existing behavior', t => {
  const { store } = memory(t), action = store.create('A', 'Goal', actor)
  store.record(actor, { action_id: action.id }, { kind: 'result', statement: 'Done with the stated caveat.' })
  assert.equal(taskContext(store, { action_id: action.id }).records[0].data.statement, 'Done with the stated caveat.')
  assert.equal(taskContextOrRecovery(store, { action_id: action.id, node_id: 'missing' }).recovery.code, 'task-not-in-current-plan')
})
