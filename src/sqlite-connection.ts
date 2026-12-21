import type { Database, Statement } from "bun:sqlite"
import { createHash } from "node:crypto"
import type { RetirableSQL } from "./store.js"

/** Every operation on a retired connection fails with this error. The message is fixed and there is no `cause`: it names no SQLite
 * message, statement, path or value. */
export class SqlAdapterRetiredError extends Error {
  readonly code = "SQL_ADAPTER_RETIRED"
  constructor() {
    super("The Action database connection was retired and is no longer available")
    this.name = "SqlAdapterRetiredError"
  }
}

/** Adapt Bun to the materialized, synchronous Store interface. A prepared
 * handle is a reusable query recipe, not ownership of a live SQLite statement.
 * Each execution releases its native statement before returning or throwing.
 *
 * `retire()` is the containment for a transaction whose rollback could not be confirmed (ADR-014 F3a): it latches first, then
 * force-closes the connection once, which makes SQLite roll back and release the write lock. A retired adapter is final: every
 * operation, cached prepared handle and the `inTransaction` getter throw `SqlAdapterRetiredError`; nothing reopens or retries. */
export function sqliteConnection(db: Database): RetirableSQL {
  // Keep exact ledger-version hashing inside SQLite's result projection. The
  // caller receives a fixed-size digest instead of materializing off-page data.
  db.function("loom_exact_sha256", { deterministic: true, directOnly: true }, (value: unknown) => {
    if (typeof value !== "string") throw new TypeError("ledger row data is not text")
    return createHash("sha256").update(value, "utf8").digest("hex")
  })
  let retired = false
  const live = () => { if (retired) throw new SqlAdapterRetiredError() }
  function execute<T>(sql: string, operation: (statement: Statement) => T): T {
    live()
    const statement = db.prepare(sql)
    let failed = false
    try { return operation(statement) }
    catch (error) { failed = true; throw error }
    finally {
      if (failed) {
        try { statement.finalize() } catch { /* Preserve the query's primary failure. */ }
      } else statement.finalize()
    }
  }
  return {
    get inTransaction() { live(); return db.inTransaction },
    exec: sql => { live(); return db.exec(sql) },
    prepare: sql => {
      live()
      return {
        get: (...params) => execute(sql, statement => statement.get(...params)),
        all: (...params) => execute(sql, statement => statement.all(...params)),
        run: (...params) => execute(sql, statement => statement.run(...params)),
      }
    },
    retire() {
      if (retired) return
      retired = true // Before the close, so no sharer can slip an operation in, whatever the close does.
      try { db.close(true) } catch { /* Retired either way; a failed close is not retried and its error would only leak a path or message. */ }
    },
  }
}
