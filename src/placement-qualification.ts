/**
 * ADR-011 W3.8 fault injection for the placement reader. QUALIFICATION ONLY: no module under `src/` may import this file (a test
 * enforces it, together with `bindPlacementReaderOnHost`), and `bindPlacementReader` has no parameter, option, environment variable
 * or configuration that reaches it. It is not exported by the package entry.
 *
 * Faults apply to the placement connection only (the `:memory:` engine probe is never faulted), fire once, and can be armed after
 * some healthy placement connections.
 *
 *   - `throwing-statement`: `values()` of the named statement throws. Expected: unavailable for that read only, ROLLBACK if a
 *     transaction is open, statements finalized, `close(true)`, no latch.
 *   - `unfinalized-statement`: the first `finalize()` of the named statement is skipped without an error, so the REAL engine still holds
 *     that statement at `close(true)`. This is the ADR's W3.8(b) fault. What the real engine does with it is for W3 to observe: at the
 *     pinned Bun (`38afee6c`, `JSSQLStatement.cpp:2680-2707`) `close(true)` finalizes every statement itself, then calls
 *     `sqlite3_close` and falls back to `sqlite3_close_v2` on `SQLITE_BUSY`, so a refusal is NOT expected there.
 *   - `refused-close`: SIMULATED. The first `close(true)` throws before reaching the engine, so the reader's recovery (finalize every
 *     prepared statement, close again) runs against the real engine. This is not evidence of an engine refusal.
 */
import {
  bindPlacementReaderOnHost, realPlacementHost,
  type PlacementBinding, type PlacementDatabase, type PlacementSqlite, type PlacementStatement,
} from "./placement-reader.js"

export type PlacementFault = Readonly<{ afterOpens?: number }> & (
  | Readonly<{ kind: "throwing-statement"; sql: string }>
  | Readonly<{ kind: "unfinalized-statement"; sql: string }>
  | Readonly<{ kind: "refused-close" }>
)

export function injectPlacementFault(sqlite: PlacementSqlite, fault: PlacementFault): PlacementSqlite {
  let opens = 0, fired = false
  const fire = () => (fired ? false : (fired = true))
  return {
    ...sqlite,
    openReadOnly: path => {
      const db = sqlite.openReadOnly(path)
      if (opens++ < (fault.afterOpens ?? 0) || fired) return db
      const wrapped: PlacementDatabase = {
        fileControl: (op, arg) => db.fileControl(op, arg),
        prepare: sql => {
          const statement = db.prepare(sql)
          if (fault.kind === "refused-close" || fault.sql !== sql) return statement
          const faulty: PlacementStatement = {
            values: (...params) => {
              if (fault.kind === "throwing-statement" && fire()) throw new Error("injected statement failure")
              return statement.values(...params)
            },
            finalize: () => {
              if (fault.kind === "unfinalized-statement" && fire()) return
              statement.finalize()
            },
          }
          return faulty
        },
        close: throwOnError => {
          if (fault.kind === "refused-close" && fire()) throw new Error("injected close refusal")
          db.close(throwOnError)
        },
      }
      return wrapped
    },
  }
}

/** Binds the real host with one fault injected into the placement connection. */
export function bindPlacementReaderForQualification(
  owner: Readonly<{ workspaceID: string | undefined; lifetime: AbortSignal }>,
  fault: PlacementFault,
): Promise<PlacementBinding> {
  const real = realPlacementHost()
  return bindPlacementReaderOnHost(owner, { ...real, sqlite: injectPlacementFault(real.sqlite, fault) })
}
