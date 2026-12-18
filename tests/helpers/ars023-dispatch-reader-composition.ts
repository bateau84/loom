// ARS-023 B3-B5, D13 and D18 QUALIFICATION composition: the reviewed lookup component run INSIDE the one shared ADR-011 reader lifecycle. TEST-ONLY.
// Nothing under `src/` imports this file (a test enforces it). It is not a production reader, a route, a wiring point or a profile activation.
//
// WHAT IT COMPOSES. `src/dispatch-recipient-lookup.ts` (the reviewed component, unchanged) and `src/placement-reader.ts` (the shared ADR-011 reader, unchanged,
// through its exported qualification seam `bindPlacementReaderOnHost`). The composition owns NO lifecycle: it never opens, begins, commits, rolls back, closes,
// proves, samples descriptors or locks, or latches. The shared reader does all of that for one snapshot, in its own order (ADR-011 section 4 steps 1-8, the
// section 3 proof before the open and again after the close, the complete latch set). The composition adds exactly two things:
//   1. the lookup, run on the reader's OWN connection, inside its open read transaction, at section 4 step 7 (after the step 6 placement rows, before
//      `PRAGMA journal_mode` and COMMIT), which is "between steps 5 and 7" of ADR-011's amendment; and
//   2. the release rule of ARS-023 B4 "Result acceptance and release": what step 1 produced is PROVISIONAL, is held only inside one `read`, and is returned
//      only when the shared reader reports that same snapshot AVAILABLE, i.e. after finalization, the close, and every post-close check passed.
//
// THE JOINT CONTRACT with the shared reader (the owner of `placement-reader.ts` may change that file; these four facts are what this composition relies on,
// and `ars023-dispatch-lifecycle-native.test.ts` fails if any of them stops being true):
//   J1. Every statement of a snapshot reaches the engine through `PlacementDatabase.prepare` of the connection `PlacementSqlite.openReadOnly` returned, and
//       that connection is the snapshot's only one.
//   J2. A snapshot that returns `available: true` prepared `PLACEMENT_SQL.journalMode` once, after the step 6 rows and inside the open read transaction.
//   J3. `read` returns `available: true` ONLY when the snapshot, every finalize, the rollback if any, the close and all post-close checks were clean. Every
//       latch condition (finalize, rollback or close throws; changed lock row; close-residue; release-unverifiable; an engine-contract failure) is reported as
//       `available: false` with `latched: true`; any other post-close finding is `available: false`.
//   J4. A `finalize` that throws on a statement the reader prepared is a latch condition (`lifecycle-failure`).
// What the integration still has to do (not done here, because `placement-reader.ts` is shared with the F2 owner, whose adapter `src/placement-lookup.ts` at
// 5669489f has the same in-snapshot / settle-after-close shape): ONE seam in the reader, used by both modules, replacing this wrapper and the F2 adapter's
// `LookupExec` rather than adding a second lifecycle beside either.
//   - Statements. The reader's `connect()` hands a participant `prepare(sql): { values(...bindings): rows; finalize(): void }`, checked against ONE allowlist (its
//     own, F2's two statements, R1-R4), recorded in its `prepared` list for the close recovery, and with a finalize that throws setting the connection `faulted` AND
//     rethrowing. That removes this file's J4 workaround (reporting a lookup finalize failure through the next reader finalize). The component keeps its own
//     `finalize` containment and `lifecycle-failure`; F2's `exec` becomes prepare + values + finalize over the same `prepare`.
//   - Bindings. `string | number | null`, numbers only if `Number.isSafeInteger`. Today `PlacementStatement.values` types strings only, which is why this file casts to
//     `DispatchStatement` and why F2 binds numbers outside the reader's seam; widening the type is part of connecting either module.
//   - Position. A participant runs once per snapshot, inside the open read transaction, after the step 6 rows and before `journal_mode`, with `{ ids, rows, columns }`
//     (F2's `SnapshotView`) and returns a pending result.
//   - Release. After the reader's finalization, close and post-close checks, it calls `settle(placementResult)` on every pending result with its OWN result;
//     `available: false` for any reason releases nothing (this file's `release`, and F2's `settle`). No consumer sees a pending result earlier, and the pending result is
//     never kept past that call.
//   - Authority. N_X/N_F admission (with F2's lookup) and N_B are separate snapshots with separate requests: a `recipients` operation must not need step 6 rows of the
//     selected Session, as this composition does (its snapshot also reads that row, so it is a qualification of the lifecycle, not of N_B's own authority). Admission
//     is `createPlacementCheck`'s pure predicate, called before any projection, and must be importable by the reader without a cycle.
// The J1-J4 facts above are what the single seam keeps true; `ars023-dispatch-lifecycle-native.test.ts` is the regression suite for them.
//
// What is NOT here: B1 per-key exclusion, ADR-013 E(X), ADR-014 marks and handles, B6 binding, B8 chain modes, wire shapes, logging. A dispatch-input refusal
// still costs one shared snapshot, because the component is the single owner of the exact-text rule and is only reachable inside a snapshot.
import {
  isDispatchSql, readReportedRecipients,
  type DispatchBatchResult, type DispatchCandidate, type DispatchFailure, type DispatchSnapshot, type DispatchStatement,
} from "../../src/dispatch-recipient-lookup.js"
import {
  bindPlacementReaderOnHost, isPlacementSql, PLACEMENT_SQL,
  type PlacementDatabase, type PlacementHost, type PlacementOwner, type PlacementReader, type PlacementResult, type PlacementStatement, type PlacementUnavailable, type PlacementUnbound,
} from "../../src/placement-reader.js"

/** Every statement that may be prepared on the placement connection of this composition: ADR-011's own, and R1-R4. Nothing else reaches SQLite. */
export const isCompositionSql = (sql: string): boolean => isPlacementSql(sql) || isDispatchSql(sql)

/**
 * What a batch yields. `optional`: the lookup itself failed (B5: `dispatch-input`, `dispatch-schema`, `dispatch-error`, `dispatch-result`; none latches) while
 * the shared snapshot was clean. `mandatory`: the shared reader did not give an available snapshot, before or after the lookup, so any provisional result was
 * discarded and the outcome is the reader's own reason (ADR-011, B5), never `dispatch-result`.
 */
export type RecipientBatch =
  | Readonly<{ released: true; recipients: readonly (string | null)[] }>
  | Readonly<{ released: false; cause: "optional"; failure: Exclude<DispatchFailure, "lifecycle-failure"> }>
  | Readonly<{ released: false; cause: "mandatory"; reason: PlacementUnavailable; latched: boolean }>
export type ComposedRead = Readonly<{ placement: PlacementResult; batch: RecipientBatch }>
export type DispatchReader = Readonly<{
  engine: PlacementReader["engine"]
  /** One shared snapshot: the placement row of `selected` and the lookup of `candidates` (1 to 50). Never throws on any input or engine fault; it throws only if J2 or J4 is broken. */
  read(selected: string, candidates: readonly DispatchCandidate[]): ComposedRead
  dispose(): void
  state(): ReturnType<PlacementReader["state"]>
  /** Provisional lookup results held right now: 1 only between the lookup and the release decision of a running `read`, otherwise 0. Nothing survives a read. */
  held(): number
}>
export type DispatchBinding = Readonly<{ bound: true; reader: DispatchReader }> | Readonly<{ bound: false; reason: PlacementUnbound }>

type Slot = { readonly selected: string; readonly candidates: readonly DispatchCandidate[]; outcome: DispatchBatchResult | undefined }

/** QUALIFICATION AND TESTS ONLY, like `bindPlacementReaderOnHost`, whose host argument it forwards unchanged except for the wrapped placement connection. */
export async function bindDispatchReaderOnHost(owner: PlacementOwner, host: PlacementHost): Promise<DispatchBinding> {
  let slot: Slot | undefined

  /** The composition's one prepare site: both the shared reader's statements and the component's go through it. */
  const prepareOn = (db: PlacementDatabase, sql: string): PlacementStatement => {
    if (!isCompositionSql(sql)) throw new Error("SQL is not on the placement or dispatch allowlist")
    return db.prepare(sql)
  }
  const runLookup = (db: PlacementDatabase, active: Slot) => {
    // `bun:sqlite` statements take null parameters; `PlacementStatement` only declares string ones.
    const snapshot: DispatchSnapshot = { prepare: sql => prepareOn(db, sql) as unknown as DispatchStatement }
    active.outcome = readReportedRecipients(snapshot, active.selected, active.candidates)
  }
  const wrap = (db: PlacementDatabase): PlacementDatabase => ({
    fileControl: (op, arg) => db.fileControl(op, arg),
    close: throwOnError => db.close(throwOnError),
    prepare: sql => {
      const active = slot
      const stepSeven = active !== undefined && sql === PLACEMENT_SQL.journalMode
      if (stepSeven && active.outcome === undefined) runLookup(db, active)
      const statement = prepareOn(db, sql)
      if (!(stepSeven && active.outcome?.ok === false && active.outcome.failure === "lifecycle-failure")) return statement
      // A lookup statement's finalize threw. That is ADR-011's latch condition, and only the shared reader latches: its next finalize (J4) reports it.
      return { values: (...params) => statement.values(...params), finalize: () => { statement.finalize(); throw new Error("a dispatch statement could not be finalized") } }
    },
  })

  const binding = await bindPlacementReaderOnHost(owner, { ...host, sqlite: { ...host.sqlite, openReadOnly: path => wrap(host.sqlite.openReadOnly(path)) } })
  if (!binding.bound) return binding
  const shared = binding.reader
  let running = false

  /** B4 "Release": the provisional result becomes a result only here, after the shared reader reported the whole snapshot available. */
  const release = (result: PlacementResult, active: Slot): RecipientBatch => {
    if (!result.available) return { released: false, cause: "mandatory", reason: result.reason, latched: result.latched }
    const outcome = active.outcome
    if (outcome === undefined) throw new Error("the shared reader finished a snapshot without step 7 (joint contract J2)")
    if (outcome.ok) return { released: true, recipients: [...outcome.recipients] }
    if (outcome.failure === "lifecycle-failure") throw new Error("a dispatch finalize failure did not latch the shared reader (joint contract J4)")
    return { released: false, cause: "optional", failure: outcome.failure }
  }
  const read = (selected: string, candidates: readonly DispatchCandidate[]): ComposedRead => {
    if (running) {
      const placement = shared.read([selected]) // the shared reader's own reentrancy refusal; no slot is armed
      if (placement.available) throw new Error("the shared reader accepted a reentrant read")
      return { placement, batch: { released: false, cause: "mandatory", reason: placement.reason, latched: placement.latched } }
    }
    running = true
    const active: Slot = { selected, candidates, outcome: undefined }
    slot = active
    try {
      const placement = shared.read([selected])
      return { placement, batch: release(placement, active) }
    } finally {
      active.outcome = undefined // whatever was provisional is dropped, released or not
      slot = undefined
      running = false
    }
  }
  const reader: DispatchReader = {
    engine: shared.engine,
    read,
    dispose: () => shared.dispose(),
    state: () => shared.state(),
    held: () => (slot?.outcome?.ok === true ? 1 : 0),
  }
  return { bound: true, reader }
}
