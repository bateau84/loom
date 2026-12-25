import type { SQL } from "./store.js"

// Connected views depend on several independently writable tables. A random
// token written in the same transaction also distinguishes rolled-back edits.
const definitions = (learning: boolean) => {
  const tables = learning
    ? ["learning_objectives", "learning_objective_links"]
    : ["ledger", "actions", "plans", "action_versions", "review_store_identity", "review_requests", "review_relationships"]
  const sql = ["CREATE TABLE history_clock_state(id INTEGER PRIMARY KEY CHECK(id=1),token TEXT NOT NULL)"]
  for (const table of tables)
    for (const op of ["INSERT", "UPDATE", "DELETE"]) {
      const append = table === "ledger" && op === "INSERT"
      const when = append
        ? " WHEN EXISTS(SELECT 1 FROM ledger WHERE id=NEW.id) OR (NEW.seq>0 AND NEW.seq<=(SELECT max(seq) FROM ledger))"
        : ""
      sql.push(
        `CREATE TRIGGER history_clock_${table}_${op} BEFORE ${op} ON ${table}${when} BEGIN UPDATE history_clock_state SET token=hex(randomblob(16)); END`,
      )
    }
  return sql
}
export function installClock(db: SQL, learning = false) {
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name GLOB 'history_clock_*'").get()) return
  db.exec("SAVEPOINT install_history_clock")
  try {
    for (const sql of definitions(learning)) db.exec(sql)
    db.exec("INSERT INTO history_clock_state VALUES(1,hex(randomblob(16))); RELEASE install_history_clock")
  } catch {
    db.exec("ROLLBACK TO install_history_clock; RELEASE install_history_clock")
  }
}
const validated = new WeakMap<SQL, { version: number; learning: boolean }>()
function clock(db: SQL, learning: boolean) {
  const version = (db.prepare("PRAGMA schema_version").get() as { schema_version: number }).schema_version
  const prior = validated.get(db)
  if (prior?.version !== version || prior.learning !== learning) {
    const expected = definitions(learning)
    const rows = db.prepare("SELECT sql FROM sqlite_schema WHERE name GLOB 'history_clock_*'").all() as { sql: string }[]
    if (rows.length !== expected.length || rows.some((r) => !expected.includes(r.sql))) return
    validated.set(db, { version, learning })
  }
  const row = db.prepare("SELECT token FROM history_clock_state WHERE id=1").get() as { token: string } | undefined
  if (row) return [version, row.token]
}
export class HistoryMemo {
  private entries = new Map<string, unknown>()
  constructor(private capacity: number) {}
  read<T>(db: SQL, learning: SQL | undefined | null, key: unknown, build: () => T): T {
    const a = clock(db, false),
      b = learning ? clock(learning, true) : null
    if (!a || b === undefined || db.prepare("SELECT 1 FROM ledger_semantic_classification LIMIT 1").get()) return build()
    const id = JSON.stringify([a, b, key])
    if (this.entries.has(id)) return this.entries.get(id) as T
    const value = build()
    if (this.entries.size >= this.capacity) this.entries.delete(this.entries.keys().next().value!)
    this.entries.set(id, value)
    return value
  }
}
