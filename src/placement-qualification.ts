/**
 * ADR-011 W3.8 fault injection for the placement reader. QUALIFICATION ONLY: no module under `src/` may import this file (a test
 * enforces it, together with `bindPlacementReaderOnHost`), and `bindPlacementReader` has no parameter, option, environment variable
 * or configuration that reaches it. It is not exported by the package entry.
 *
 * Faults apply to the placement connection only (the `:memory:` engine probe is never faulted), fire once, and can be armed after
 * some healthy placement connections. W3.8 runs each case on a fresh owner in its own counted window; none stands in for another.
 *
 *   (a) `throwing-statement`: `values()` of the named statement throws. Expected: unavailable for that read only, ROLLBACK, statements
 *       finalized, `close(true)`, no latch, the next read available.
 *
 *   (b) `stepped-unfinalized`: REAL engine, no simulated refusal. The step 4 `SELECT id FROM migration` is stepped once through the
 *       statement's own `iterate()` and left mid-run (neither reset nor finalized), the injected error is thrown, the reader's own
 *       finalize of that statement is skipped, its ROLLBACK is not run, so the read transaction is still open when the reader calls the
 *       real `close(true)`. The suppression exists only here: the production reader always runs ROLLBACK for an open transaction and has
 *       no skip path. Just before the real close this seam observes all three conditions (`observed()`): stepped and not finalized,
 *       ROLLBACK suppressed, and the real `db.inTransaction` (Bun `sqlite.ts:455`, `!sqlite3_get_autocommit`) true. `fired()` is true only
 *       when all three were shown; otherwise the case is invalid and is rerun, not passed. Pinned Bun (`38afee6c`, `JSSQLStatement.cpp:2680-2707`, ADR-011 section 4) finalizes every tracked statement
 *       and closes: expected is no throw, no recovery, no latch (the read reports `internal-error`, the injection's reason), clean
 *       descriptor and lock state, and the next read available. A throw, a recovery close or a latch means the pinned contract is wrong.
 *       This is the only case that shows real release of an unfinalized statement.
 *
 *   (c) `refused-close`: SIMULATED. The first `close(true)` throws before it reaches Bun, so the connection is really still open. The
 *       reader's recovery (finalize every prepared statement, close again) is then what releases it. Expected: latched `close-failed`,
 *       clean state, and no later connection. This shows the reader's recovery and latch; it is no evidence about what the engine does.
 */
import {
  bindPlacementReaderOnHost, PLACEMENT_SQL, realPlacementHost,
  type PlacementBinding, type PlacementDatabase, type PlacementSqlite, type PlacementStatement,
} from "./placement-reader.js"

export type PlacementFault = Readonly<{ afterOpens?: number }> & (
  | Readonly<{ kind: "throwing-statement"; sql: string }>
  | Readonly<{ kind: "stepped-unfinalized" }>
  | Readonly<{ kind: "refused-close" }>
)

/** What the real Bun `Statement` offers beyond `PlacementStatement`; the production reader never uses it. */
type SteppableStatement = PlacementStatement & { iterate(...params: string[]): Iterator<unknown> }
const isSteppable = (statement: PlacementStatement): statement is SteppableStatement => typeof (statement as Partial<SteppableStatement>).iterate === "function"

/** What case (b) showed just before the real `close(true)`. `inTransaction` is `undefined` when the database does not report it. */
export type SteppedObservation = Readonly<{ stepped: boolean; statementNotFinalized: boolean; rollbackNotRun: boolean; inTransaction: boolean | undefined }>
/**
 * `fired()` is true once the fault really took effect, so a harness can tell an injected failure from an unrelated one. For (b) that
 * means all three pre-close observations hold, not merely that the injection ran. `observed()` is the (b) evidence itself.
 */
export type FaultedSqlite = PlacementSqlite & Readonly<{ fired(): boolean; observed(): SteppedObservation | undefined }>

export function injectPlacementFault(sqlite: PlacementSqlite, fault: PlacementFault): FaultedSqlite {
  let opens = 0, fired = false, observation: SteppedObservation | undefined
  const fire = () => (fired ? false : (fired = true))
  return {
    ...sqlite,
    fired: () => (fault.kind === "stepped-unfinalized" ? observation !== undefined && observation.stepped && observation.statementNotFinalized && observation.rollbackNotRun && observation.inTransaction === true : fired),
    observed: () => observation,
    openReadOnly: path => {
      const db = sqlite.openReadOnly(path)
      if (opens++ < (fault.afterOpens ?? 0) || fired) return db
      let stepped = false, skipFinalize = false, finalized = false, rollbackSuppressed = false
      const wrapped: PlacementDatabase = {
        fileControl: (op, arg) => db.fileControl(op, arg),
        prepare: sql => {
          const statement = db.prepare(sql)
          if (fault.kind === "refused-close") return statement
          if (fault.kind === "throwing-statement") {
            if (fault.sql !== sql) return statement
            return {
              values: (...params) => {
                if (fire()) throw new Error("injected statement failure")
                return statement.values(...params)
              },
              finalize: () => statement.finalize(),
            }
          }
          // stepped-unfinalized
          if (sql === PLACEMENT_SQL.rollback && stepped) {
            // The transaction stays open: the statement is prepared (and finalized) by the reader, but never run.
            return { values: () => { rollbackSuppressed = true; return [] }, finalize: () => statement.finalize() }
          }
          if (sql !== PLACEMENT_SQL.migrations) return statement
          return {
            values: () => {
              if (fired) return statement.values()
              // Checked before the fault counts as fired, so `fired()` stays false when this statement cannot be stepped.
              if (!isSteppable(statement)) throw new Error("qualification: this statement cannot be stepped, so case (b) cannot run")
              fire()
              statement.iterate().next() // one real step; the iterator is dropped without return(), so the statement is left busy
              stepped = skipFinalize = true
              throw new Error("injected stepped statement")
            },
            finalize: () => {
              if (skipFinalize) { skipFinalize = false; return }
              finalized = true
              statement.finalize()
            },
          }
        },
        close: throwOnError => {
          if (fault.kind === "refused-close" && fire()) throw new Error("injected close refusal")
          if (fault.kind === "stepped-unfinalized" && stepped && observation === undefined) {
            const reported = (db as { inTransaction?: unknown }).inTransaction
            observation = { stepped, statementNotFinalized: !finalized, rollbackNotRun: rollbackSuppressed, inTransaction: typeof reported === "boolean" ? reported : undefined }
          }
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
