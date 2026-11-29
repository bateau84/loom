import { strict as assert } from "node:assert"
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { gzipSync } from "node:zlib"
import { Database } from "bun:sqlite"

const baseline = "4121dc6a6f95fc6525f8552a0464799dc9227c84"
const [sourceArgument, outputArgument] = process.argv.slice(2)
if (!sourceArgument || !outputArgument) throw new Error("usage: bun generate.ts PINNED_SOURCE_CHECKOUT NEW_OUTPUT_DIRECTORY")
const source = resolve(sourceArgument), output = resolve(outputArgument)
const git = (...args: string[]) => {
  const result = Bun.spawnSync(["git", "-C", source, ...args])
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  return result.stdout.toString().trim()
}
const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex")
assert.equal(git("rev-parse", "HEAD"), baseline)
const producer = git("ls-tree", "-r", baseline, "--", "src").split("\n").map(line => {
  const [metadata, path] = line.split("\t"), expected = metadata!.split(" ")[2]!
  const bytes = readFileSync(join(source, path!))
  const blob = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex")
  assert.equal(blob, expected, "Pinned source changed: " + path)
  return { path: path!, git_blob: blob, sha256: sha(bytes) }
})
// Refuse to overwrite accepted fixture images or their generated identities.
mkdirSync(output, { mode: 0o700 })
const { Learning } = await import(pathToFileURL(join(source, "src/learning.ts")).href) as typeof import("../../../src/learning.js")
const { Store } = await import(pathToFileURL(join(source, "src/store.ts")).href) as typeof import("../../../src/store.js")
const { digest } = await import(pathToFileURL(join(source, "src/model.ts")).href) as typeof import("../../../src/model.js")
const { INCREMENTAL_SCOPE } = await import(pathToFileURL(join(source, "src/automatic-learning.ts")).href) as typeof import("../../../src/automatic-learning.js")
const actor = { session_id: "legacy-root", agent: "engineer" }

function fixture() {
  const ledger = new Database(":memory:"), derived = new Database(":memory:"), store = new Store(ledger)
  const automatic = new Learning(derived, store, ledger).automatic
  let sequence = 0
  return { ledger, derived, automatic,
    start(session: string) {
      const id = String(++sequence), owner = automatic.dispatches
      const dispatch = owner.begin(actor, { session_id: actor.session_id, message_id: "parent-" + id, call_id: "dispatch-" + id }, actor.agent, digest(id))
      owner.bind(dispatch.dispatch_id, { id: session, parentID: actor.session_id, agent: actor.agent })
      owner.prompt(dispatch.dispatch_id, session, "input-" + id)
      return { id: dispatch.dispatch_id, settle: () => owner.settle(session, "input-" + id) }
    },
    record(session: string, statement: string, concern = false) {
      return store.record({ ...actor, session_id: session }, undefined, { kind: concern ? "concern" : "result", statement }).id
    },
    run(limit: number) { return automatic.runIncrement(actor.session_id, async () => {}, new AbortController().signal, limit) },
    close() { derived.close(); ledger.close() },
  }
}

type Image = { path: string; bytes: number; sha256: string; sqlite_bytes: number; sqlite_sha256: string }
type Scenario = { name: string; state: "partial" | "complete"; originals: string[]; legacy_batch_ids: string[];
  latest_batch_id: string; participant_ids: string[]; previously_unresolved_id?: string; images: { ledger: Image; learning: Image } }
const scenarios: Scenario[] = []
function snapshot(f: ReturnType<typeof fixture>, name: string, state: Scenario["state"], originals: string[], previouslyUnresolved?: string) {
  const head = f.automatic.history.incrementalHead(actor.session_id, INCREMENTAL_SCOPE, true)!
  assert.equal(head.boundary.dispatch_from, undefined)
  assert.equal(head.boundary.dispatch_through, undefined)
  const subject = f.automatic.subjects.read(String(head.boundary.subject_id), actor.session_id)
  for (const row of f.derived.query("SELECT data_json FROM learning_dispatch_bindings").all() as Array<{ data_json: string }>)
    assert.equal(JSON.parse(row.data_json).settled_order, undefined)
  const save = (db: Database, owner: string): Image => {
    const bytes = db.serialize(), compressed = gzipSync(bytes), path = name + "." + owner + ".sqlite.gz"
    writeFileSync(join(output, path), compressed, { flag: "wx", mode: 0o600 })
    return { path, bytes: compressed.length, sha256: sha(compressed), sqlite_bytes: bytes.length, sqlite_sha256: sha(bytes) }
  }
  scenarios.push({ name, state, originals: [...originals],
    legacy_batch_ids: f.automatic.history.listScope(actor.session_id, INCREMENTAL_SCOPE, { direction: "asc", limit: 100 }).items.map(batch => batch.id),
    latest_batch_id: head.id, participant_ids: subject.participation!.participants.map(item => item.dispatch_id),
    ...(previouslyUnresolved ? { previously_unresolved_id: previouslyUnresolved } : {}),
    images: { ledger: save(f.ledger, "ledger"), learning: save(f.derived, "learning") } })
}

{
  const f = fixture()
  try {
    const earlier = f.start("legacy-unresolved"), a = f.start("legacy-a")
    const originals = [f.record("legacy-a", "First retained concern", true),
      f.record("legacy-a", "Second original"), f.record("legacy-a", "Third original")]
    assert.equal(a.settle()?.state, "settled")
    const b = f.start("legacy-b")
    originals.push(f.record("legacy-b", "Other settled participant")); assert.equal(b.settle()?.state, "settled")
    assert.equal((await f.run(1)).state, "complete")
    originals.push(f.record("legacy-unresolved", "Settled before the old runtime stopped"))
    assert.equal(earlier.settle()?.state, "settled")
    snapshot(f, "settled-before-upgrade", "partial", originals, earlier.id)
  } finally { f.close() }
}
{
  const f = fixture()
  try {
    const originals: string[] = []
    for (let index = 0; index < 64; index++) {
      const session = "legacy-child-" + index, dispatch = f.start(session)
      originals.push(f.record(session, "Legacy participant original " + index, index === 0))
      assert.equal(dispatch.settle()?.state, "settled")
    }
    assert.equal((await f.run(1)).state, "complete")
    snapshot(f, "full-partial", "partial", originals)
    for (let index = 0; ; index++) {
      if ((await f.run(1000)).replayed) break
      assert(index < 10, "Legacy completed page did not converge")
    }
    snapshot(f, "full-complete", "complete", originals)
  } finally { f.close() }
}
const manifest = { format: "loom-legacy-participant-pages/v1", synthetic: true, repository: "bateau84/loom", baseline,
  source_tree: git("rev-parse", baseline + ":src"), bun_version: Bun.version,
  provenance: "Actual pinned Learning/Store APIs produced these synthetic SQLite images. No cursor fields, dispatch states, reports or settlement metadata were hand-edited. Database.serialize preserves row identities; gzip wraps the resulting complete images. IDs and times are generated, so regeneration preserves scenarios rather than byte identity.",
  generator_sha256: sha(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "generate.ts"))),
  actor, producer, scenarios }
writeFileSync(join(output, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", { flag: "wx", mode: 0o600 })
console.log(JSON.stringify({ baseline, source_tree: manifest.source_tree, scenarios: scenarios.map(item => ({ name: item.name,
  state: item.state, originals: item.originals.length, participants: item.participant_ids.length })), output }, null, 2))
