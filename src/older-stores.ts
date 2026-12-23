import { Database } from "bun:sqlite"
import { randomBytes } from "node:crypto"
import { lstatSync, realpathSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { isAbsolute, join } from "node:path"
import { digest } from "./model.js"
import { assertClassification, withOwnerSnapshots } from "./semantic-reader.js"
import { sqliteConnection } from "./sqlite-connection.js"
import { olderSessions } from "./retained-journal.js"

export function storeIdentity(path: string) {
  const stat = lstatSync(path, { bigint: true })
  if (!stat.isFile() || realpathSync(path) !== path || Number(stat.uid) !== process.getuid?.()) throw new Error("Unknown store")
  return String(stat.dev) + ":" + String(stat.ino)
}

// The operator creates this local, short-lived index outside the listener.
// No titles, native IDs, paths or ledger bodies are copied. Its entries are
// separate candidates, never proof that a native Session produced a row.
const indexName = "older-records.sqlite"
export function authorizeStores(directory: string) {
  const grant = randomBytes(32).toString("hex")
  const expires = Date.now() + 2 * 60 * 60 * 1000
  const file = join(directory, indexName), tmp = file + "." + randomBytes(12).toString("hex")
  const root = join(directory, "actions-v1")
  const scopes = readdirSync(root).filter(scope => /^[a-f0-9]{64}$/.test(scope))
  let skipped = 0, indexed = 0
  writeFileSync(tmp, "", { flag: "wx", mode: 0o600 })
  try {
    const index = new Database(tmp)
    try {
      index.exec("CREATE TABLE authorization (generation TEXT, expires INTEGER)")
      index.query("INSERT INTO authorization VALUES(?,?)").run(digest({ grant }), expires)
      index.exec("CREATE TABLE candidates (lookup TEXT, scope TEXT, storeID TEXT, source TEXT, through INTEGER, expires INTEGER, PRIMARY KEY(lookup,scope))")
      const add = index.query("INSERT INTO candidates VALUES(?,?,?,?,?,?)")
      for (const scope of scopes) {
        try {
          const path = join(root, scope, "ledger.sqlite")
          const file = storeIdentity(path)
          const db = sqliteConnection(new Database(path, { readonly: true, create: false }))
          try {
            index.transaction(() => withOwnerSnapshots([db], () => {
              assertClassification(db)
              const { store_id: storeID } = db.prepare("SELECT store_id FROM review_store_identity WHERE singleton=1").get() as { store_id: string }
              const source = digest({ scope, storeID, file })
              for (const row of olderSessions(db)) {
                add.run(digest({ generation: digest({ grant }), id: row.session_id }), scope, storeID, source, row.through, expires)
              }
              if (storeIdentity(path) !== file) throw new Error("Replaced store")
            }))()
            indexed++
          } finally { db.retire() }
        } catch { skipped++ }
      }
    } finally { index.close(true) }
    renameSync(tmp, file)
    return { grant, indexed, skipped }
  } finally { rmSync(tmp, { force: true }) }
}

export type Candidate = { scope: string; storeID: string; source: string; through: number; expires: number }
export function candidates(directory: string, grant: string, id: string) {
  return indexedCandidates(directory, digest({ grant }), id)
}

// Server-only. The generation comes from the selected, authorized store handle.
// No grant is sent with family, ledger or detail requests.
export function indexedCandidates(directory: string, generation: string, id: string) {
  const file = join(directory, indexName)
  storeIdentity(file)
  const index = new Database(file, { readonly: true, create: false })
  try {
    if (!index.query("SELECT 1 FROM authorization WHERE generation=? AND expires>?").get(generation, Date.now()))
      throw new Error("Authorization expired")
    const rows = index.query("SELECT scope,storeID,source,through,expires FROM candidates WHERE lookup=? AND expires>? ORDER BY scope")
      .all(digest({ generation, id }), Date.now()) as Candidate[]
    return rows.map(row => ({ ...row, generation }))
  } finally { index.close(true) }
}
export function currentGrant(directory: string, grant: Candidate & {generation: string}) {
  if (Date.now() >= grant.expires) return false
  const file = join(directory, indexName)
  storeIdentity(file)
  const index = new Database(file, { readonly: true, create: false })
  try { return !!index.query("SELECT 1 FROM authorization WHERE generation=? AND expires>?").get(grant.generation, Date.now()) }
  finally { index.close(true) }
}

if (import.meta.main) {
  const state = process.env.XDG_STATE_HOME
  const port = Number(process.argv[2] ?? 4319)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Provide the local dashboard port")
  const result = authorizeStores(join(state && isAbsolute(state) ? state : join(homedir(), ".local", "state"), "loom"))
  console.log(`Indexed ${result.indexed} stores, skipped ${result.skipped}. Open this private local link within two hours. Do not share it.`)
  console.log(`http://127.0.0.1:${port}/#stores=${result.grant}`)
}
