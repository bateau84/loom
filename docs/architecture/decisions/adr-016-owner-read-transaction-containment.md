---
type: Architectural Decision
title: ADR-016 — One Store-owned read transaction for every isolated owner answer, closed by its exact name and contained by the Store when its end cannot be confirmed
description: "The Timeline, O2/O3 and statistics owners read the shared Loom Store connection through one Store method instead of a top-level withOwnerSnapshots. It refuses with no statement when the connection is already in a transaction or cannot say, opens a savepoint with a name unique to the call, releases a value only after RELEASE of that exact name succeeded and the connection reports no transaction, and otherwise rolls back, confirms, and hands an unconfirmed end to Store.containUnclosedTransaction. Nested snapshots stay withOwnerSnapshots. A Timeline answer for a Session that is not admitted reads nothing from the Store. The roots source bridge, the mark path and withOwnerSnapshots are unchanged."
tags: [architecture, sqlite, transactions, containment, history, dashboard, sessions, statistics]
timestamp: 2026-12-18T00:00:00Z
---

**Status:** Proposed. Architect ruling for Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5`, findings `9bd623d4`, `ecb52c39` and
`377f1ee8`. It extends the containment ruling `6deb66de` (decision
`156cf669`) from the transactions the roots source bridge begins to the
outermost read every isolated owner answer takes. Documentation only: not
implemented, not reviewed after writing, not activated.

**Implementation status.** `Store.ownerRead` (the Store primitive only) is
implemented on a local, unpublished branch, with its Confirmation cases 1 to 6
and mutants 1 to 5 and 7 exercised at the Store (`tests/store-owner-read-native.test.ts`),
not reviewed, not integrated, not activated. No owner uses it yet: the Timeline,
O2, O3 and statistics modules still take their outermost read through
`withOwnerSnapshots`, so Confirmation cases 7 and 8 over the owners, the
owner-level parts of case 2, and mutant 6 (reading the Store when the owner is
not admitted) remain open until the owners are rewired. The SQLite behavior it
relies on was checked on a synthetic in-memory database (Bun 1.4.5, SQLite
3.54.1); no host or live data was used.

## Decision

Every isolated owner answer that reads the shared Loom Store connection at
its top level does so through **one Store method, the owner read**
(`Store.ownerRead(read)`, section "Contract"). The method:

1. refuses, **before any statement**, when the connection is already in a
   transaction, cannot report whether it is, or cannot be contained;
2. opens a savepoint whose name is **unique to the call**;
3. returns the read's value **only** if `RELEASE` of that exact name
   succeeded and the connection then reports no transaction;
4. otherwise rolls back, reads the state again, and, when the end still
   cannot be confirmed, calls the Store's existing containment
   (`Store.containUnclosedTransaction()`), which retires the shared adapter
   and invalidates the witness.

Snapshots nested inside an owner read keep using `withOwnerSnapshots`
unchanged. A retained Timeline answer for a Session that is not admitted is
decided by the pure release block and reads nothing from the Store.

Why: the four owners each open their outermost snapshot with a top-level
`withOwnerSnapshots` (`src/semantic-reader.ts:132–142` at `10849f7`), which
neither confirms that its transaction ended nor contains one that did not.
One Store-owned method is the smallest change that gives all of them the
guarantees of `6deb66de`, through the containment the Store already owns.
The price is one new Store method, one dependency per owner module, and two
implementations of "end and confirm" (this one and the bridge's), which must
stay equivalent.

**Example.** O2's `tiesOf` runs `Store.ownerRead(() => …)`. The connection
reports no transaction, so the method runs `SAVEPOINT loom_owner_txn_17`,
the reads (including `EngineeringHistory.sessionActions`, which nests its own
`SAVEPOINT loom_owner_read`), then `RELEASE loom_owner_txn_17`. The connection
reports no transaction, so the tie answer is returned. Had `sessionActions`
failed and its cleanup also failed, its inner savepoint would still be on the
stack; `RELEASE loom_owner_txn_17` releases it too, and the swallowed inner
failure has already made the answer `unavailable`.

## Problem

Isolated owner modules take their outermost Store snapshot with
`withOwnerSnapshots([db], read)`:

| Owner | Site |
| --- | --- |
| Retained Timeline final read L_f | `src/retained-timeline.ts:201` at `7008722`, reached from `src/session-timeline-owner.ts:324`, and also from `:254` for a Session that is not admitted |
| O2 Action list and ties | `src/session-reference-ties.ts:152,180` at `42938c4` |
| O2 reporter controls | `src/session-reference-controls.ts:75` at `42938c4` |
| O3 witness page | `src/session-witness-access.ts:191` at `42938c4` |
| Statistics final read and pre-check | `src/family-statistics.ts:278,292` at `6e0779a` (the statistics head after `ba59f57`) |

`withOwnerSnapshots` opens `SAVEPOINT loom_owner_read` and ends it with
`RELEASE loom_owner_read`, or on failure with `ROLLBACK TO loom_owner_read;
RELEASE loom_owner_read`. It swallows a failure of that cleanup to keep the
read's own error. Used at the top level, this leaves three faults open:

- **Failed close.** If `RELEASE` and the cleanup both fail before taking
  effect, the transaction stays open. The caller turns the thrown error into
  `unavailable` (for example `contained` and `failedRead` in
  `src/retained-timeline.ts:163–167,201`), so nothing reports it
  (finding `ecb52c39`).
- **Same-name release.** `EngineeringHistory` nests the same name
  (`src/engineering-history.ts:478,574` at `42938c4`) and turns an inner
  failure into an `unavailable` value. If the inner cleanup failed, the
  outer `RELEASE loom_owner_read` releases only the inner savepoint, and the
  outer one returns its value as a success with the transaction still open
  (finding `377f1ee8`). Confirmed on SQLite 3.54.1: after `SAVEPOINT r;
  SAVEPOINT r; RELEASE r` the connection is still in a transaction.
- **Joining a foreign transaction.** A Timeline answer whose L0 was refused
  because the connection was busy (`src/session-timeline-owner.ts:268`)
  still enters the projection (`:254`), which opens a savepoint inside that
  other transaction and reads through it, uncommitted rows included
  (findings `9bd623d4`, `ecb52c39`).

A transaction left open on the shared connection has these effects:

- the bridge refuses every later hPre and L0 (`src/roots-source-bridge.ts:144–147,169`);
- the Store's `BEGIN IMMEDIATE` cannot start (`src/store.ts:262` at `10849f7`);
- under WAL, the stuck snapshot blocks checkpoints;
- every later nested read sees the frozen snapshot, so answers can be stale
  without saying so.

The roots source bridge already avoids all of this for the transactions it
begins (`6deb66de`; `src/roots-source-bridge.ts:163–206`). The owners'
outermost reads do not.

## Decision drivers

- **ARS-024 V1 and ARS-025 sections 4.1 and 7:** each answer's Store facts
  come from one snapshot. A failure of the snapshot itself is a failed read,
  decided by the release block. No value built across two snapshots is
  released.
- **ADR-014 F3a containment** (`156cf669`, `6deb66de`): a transaction that
  cannot be confirmed ended on the shared connection is contained once, by
  the Store, through `containUnclosedTransaction`. That function latches and
  force-closes the shared `RetirableSQL` once and invalidates the witness
  (`src/session-mark-capture.ts:125–132` at `10849f7`). There is no reopen
  and no retry, the adapter is never retired directly, and a confirmed end
  retires nothing.
- **Foreign refusal issues no SQL.** No owner joins, ends or contains a
  transaction it did not begin. A refusal produces no false answer: no page,
  figure, tie or handle comes from a Store state the owner could not
  isolate.
- **OC-003:** nothing thrown or returned carries SQLite text, an ID or a value.
- **No change to live paths.** `withOwnerSnapshots`, `withOwnerWrite` and the
  Store's own transactions serve the integrated local line. They stay as
  they are.

## Contract

`Store.ownerRead<T>(read: () => T): T`, on the Store whose connection the
owner reads. Owner modules receive it as a dependency bound to that same
Store, for example `ownerRead: read => store.ownerRead(read)`. This is the
same binding rule as the bridge's `contain`.

1. **Refusal, with no statement.** The method throws the fixed
   `OwnerReadUnavailable` (no cause, fixed message) and issues no
   `SAVEPOINT`, read, `ROLLBACK` or containment when any of these holds:
   - the adapter is not retirable (`markCaptureAvailable(db)` is false), so
     an unclosed transaction could not be contained;
   - `db.inTransaction` is not exactly `false`. True means another
     transaction is open: foreign, busy or leaked. `undefined` or a throwing
     getter, which includes a retired adapter, means the connection cannot
     say.

   The method is therefore outermost-only: called inside the bridge's
   `decide`, inside another owner read or inside any Store transaction, it
   refuses.
2. **Open.** `SAVEPOINT loom_owner_txn_<n>`, where `<n>` comes from a
   per-process counter and is never reused in the process. Because the
   connection reported no transaction, this savepoint begins the
   transaction, and the first read inside fixes the snapshot. A failed open
   takes the failure end (step 5).
3. **Read.** `read()` runs synchronously. A thenable result is a failure and
   is never returned.
4. **Success end.** `RELEASE loom_owner_txn_<n>`, by its exact name. This
   ends the transaction and every savepoint nested in it, including one that
   an inner `withOwnerSnapshots` left behind when its own cleanup failed. If
   the transaction was lost inside `read`, the name no longer exists and the
   `RELEASE` fails. That holds even if a nested snapshot opened a new
   transaction afterwards. Loss means SQLite rolled it back itself, or a
   statement ended it. On SQLite 3.54.1, after `SAVEPOINT u; ROLLBACK;
   SAVEPOINT r`, the statement `RELEASE u` fails with "no such savepoint"
   while the connection is in a transaction.

   The value is returned **only** when this `RELEASE` succeeded and
   `db.inTransaction` is then exactly `false`.
5. **Failure end.** This runs when `read` threw or returned a thenable, the
   open failed, the `RELEASE` failed, or the state after it was not `false`:
   - run `ROLLBACK`, then read `inTransaction`;
   - if it is not exactly `false`, run one more `ROLLBACK` and read it again;
   - if it is still not exactly `false` (true, `undefined` or throwing), call
     `this.containUnclosedTransaction()` exactly once. This is the
     algorithm of the bridge's `end` (`src/roots-source-bridge.ts:188–195`).
6. **Outcomes.**

   | After the end | Meaning | Effect |
   | --- | --- | --- |
   | `RELEASE` succeeded, state `false` | clean | the value is returned |
   | any failure, state `false` after a `ROLLBACK` | confirmed closed | nothing retired; the call throws; the next answer may proceed |
   | containment returned `ended` | confirmed closed | as above |
   | containment returned `retired` | unconfirmed, contained | adapter latched and force-closed once, witness invalidated; the call throws; every later owner read, bridge hPre and `decide` refuses with no statement, because the retired adapter's getter throws |

   When `read` threw, the call rethrows that error after the end, so a
   `RangeError` or `TypeError` contract error stays visible. Every other
   failure throws `OwnerReadUnavailable`. Nothing reopens, retries or purges
   the registry.

**Nested snapshots.** Inside `read`, nested reads keep
`withOwnerSnapshots` (savepoints in the owner read's transaction), and
`EngineeringHistory` may keep turning their failures into `unavailable`
values. A failure swallowed this way is safe for two reasons. Its leftover
savepoint is released with the owner read's exact name. If it ended the
transaction, the exact-name `RELEASE` fails, so no value spanning two
snapshots is returned.

**Owner obligations.**

- **Retained Timeline.**
  - `RetainedTimeline.page` takes its outermost read through the owner read,
    which `EngineeringHistory` passes from its own Store
    (`src/engineering-history.ts:433` at `7008722`). A refused or failed
    owner read remains the failed L_f decided by `failedRead`, as today.
  - When `reads.owner.status` is not `admitted`, `page` decides through the
    pure release block and issues **no Store statement**. Visible outcomes do
    not change: `readDispatchPage` returns on a lost or failed owner before
    it consults the final read (`src/dispatch-recipient.ts:271–276` at
    `7008722`).
  - This covers every `stopped` path (`src/session-timeline-owner.ts:254,268,273,275,289,316`),
    including an L0 refused for a foreign transaction.
  - L0's candidate read (`src/retained-timeline.ts:187`) stays a nested
    `withOwnerSnapshots` inside the bridge's `decide`.
- **O2 and O3.** The sites at `src/session-reference-ties.ts:152,180`,
  `src/session-reference-controls.ts:75` and
  `src/session-witness-access.ts:191` use the owner read. Their existing
  `catch` keeps mapping a throw to their unavailable or withheld answer, and
  they issue no further Store statement for that answer.
- **Statistics.** `src/family-statistics.ts:278,292` use the owner read.
  Issuance stays in the bridge's `decide` (`src/session-statistics-owner.ts:235`).
- **Route orchestration** (not built): an O3 fallback after the Timeline's
  journal rule reads only through the O3 owner read, so a foreign
  transaction gives `unavailable` there too.

**Unchanged.**
- The roots source bridge: its `decide` confirms its own end, its runs do not
  reopen a transaction after a fallible step, and its default statement
  trace stays as `6deb66de` fixed it.
- `containUnclosedTransaction`, `containUnconfirmedRollback` and the mark
  path.
- `withOwnerSnapshots` and `withOwnerWrite`.
- The entry owner's question link, which already reads inside the bridge's
  `decide` (`src/entry-question-link.ts` at `39c9140`).

## Options and comparison

- **A. Store-owned owner read with an exact-name end (chosen).**
  - Mechanism: as above.
  - Benefits: one implementation for all four owners, behind the containment
    the Store already owns. The exact name closes the same-name release and
    the lost-then-reopened transaction without any per-connection flag.
    Refusal comes before any statement. Live paths are untouched.
  - Costs: one Store method and its tests; one dependency in five owner
    modules; a second "end and confirm" beside the bridge's.
- **B. Run every owner read inside the bridge's `decide`.**
  - Benefits: no new method. The entry owner already does this.
  - Why it loses:
    - `decide` detects a lost transaction by `inTransaction !== true` after
      `run` (`src/roots-source-bridge.ts:174,178`). A nested snapshot that
      reopens a transaction after a swallowed failure would pass that check.
      The bridge's own runs never do this; O2's list loop, O3's witness page
      and the Timeline's final read can.
    - Closing that gap means changing the bridge's reviewed statement trace.
    - It ties O2 and O3 to a roots-catalog component they do not otherwise
      need, and adds an unused hPost read to every answer.
- **C. Harden `withOwnerSnapshots` itself when it is outermost.**
  - Benefits: fixes every caller at once.
  - Why it loses: it changes integrated local-line paths (learning, journal
    and Store reads). It would need a containment hook from the Store into
    `semantic-reader.ts`, which sits below the Store. It would refuse on
    adapters that cannot report `inTransaction`, which the `SQL` interface
    allows. That is a live behavior change outside this decision.
- **D. A check in each owner after its top-level snapshot.**
  - Why it loses: four copies of the same policy. Each copy must also know
    whether it opened the transaction, so it still needs the exact-name rule
    and the Store's containment.

## Consequences

**Positive.**
- A failed close, a same-name release and a lost or reopened transaction
  can no longer leave the shared connection open, or release a value read
  across two snapshots, on any of the four owner paths.
- A busy, foreign or unknown connection gives each owner's unavailable,
  withheld or journal-rule outcome, with no statement issued and the other
  transaction left intact.

**Negative.**
- The bridge's `end` and the owner read now both implement "end, one
  fallback `ROLLBACK`, contain". The two must stay equivalent.
- A fixture over a non-retirable adapter can no longer drive these owners.
  It refuses, as the bridge already does.

**Neutral.**
- Route bodies do not change: every new refusal maps to an outcome the
  owner already returns for a failed Store read.

**Outside this decision (flagged).**
- `withOwnerSnapshots` keeps its same-name hazard for its other top-level
  users: `retained-journal.ts`, learning, objectives and Store reads.
- Nested `withOwnerWrite` uses the same savepoint name. A swallowed nested
  write failure whose `ROLLBACK TO` failed could be committed by the outer
  `COMMIT`.
- These belong to their owners (journal; learning store) and are not
  changed here.

## Confirmation

The proof is implementation evidence, owned by the coder and then the
reviewer. Run it on a real file-backed WAL database with a second writer
connection, under Bun, isolated from host data:

1. **Clean read.** The statement trace is exactly `SAVEPOINT
   loom_owner_txn_<n>`, the reads, then `RELEASE loom_owner_txn_<n>`. The
   connection then reports no transaction, the value is returned, and
   containment is never called.
2. **Foreign refusal.** Leave a transaction open on the shared connection:
   `BEGIN`, and also `BEGIN IMMEDIATE` with an uncommitted `INSERT`. Then
   call each owner answer: Timeline first page, retained continuation and
   every stopped path; O2 list and `tiesOf`; controls; O3 page; statistics
   read. Each must issue zero statements on the Store adapter and never call
   containment. The other transaction must still be open, its row
   uncommitted, and the row absent from every answer. Each answer must be
   the owner's unavailable, withheld or journal-rule outcome. Repeat with
   `inTransaction` `undefined` and with a throwing getter, and over a
   non-retirable adapter.
3. **Nested failure swallowed.** Make an inner `withOwnerSnapshots` cleanup
   throw inside `sessionActions` and inside `sessionTimeline` during an
   owner read. Afterwards:
   - the connection reports no transaction;
   - `RELEASE loom_owner_read` fails with "no such savepoint";
   - `wal_checkpoint(TRUNCATE)` from the second connection is not busy;
   - the next answer succeeds;
   - nothing is retired.

   The same injection under the current top-level `withOwnerSnapshots` must
   leave the transaction open. This is the red case.
4. **Lost and reopened.** Inside `read`, end the transaction through the raw
   adapter. Then open a nested snapshot whose cleanup is forced to fail.
   Expect: no value, the reopened transaction ended by the fallback
   `ROLLBACK`, nothing retired, and the next answer succeeds. Repeat without
   the reopen.
5. **Confirmed closed.** If `RELEASE` fails but the fallback `ROLLBACK` ends
   the transaction: nothing is retired, no value is returned, and the next
   answer succeeds. A thenable result behaves the same. A `RangeError` from
   `read` is rethrown unchanged.
6. **Unconfirmed.** Make `RELEASE` and both `ROLLBACK`s fail while
   `inTransaction` stays true, then repeat with it `undefined` and with a
   throwing getter. Containment must be called exactly once, and:
   - a cached statement, the getter and the witness throw
     `SqlAdapterRetiredError` or are invalidated;
   - a fresh connection sees the second writer's committed rows, and
     `wal_checkpoint(TRUNCATE)` is not busy;
   - every later Timeline, O2, O3 and statistics answer, and the bridge's
     hPre and `decide`, refuse with no statement;
   - when containment finds the state `false`, it returns `ended` and nothing
     is retired.
7. **One snapshot.** Re-run the interleavings at `42938c4`, a second writer
   committing at every read point of O2 and O3, over the owner read. Add the
   same for the Timeline's final read and statistics' final read.
8. **Timeline outcomes unchanged.** Every ARS-025 section 4.1 and 10 fixture
   gives the same status. A Session that is not admitted gives zero Store
   statements in the projection.
9. **Mutants killed:**
   - release by the shared name `loom_owner_read` instead of the exact name;
   - skip the state check after `RELEASE`;
   - call `retire` directly instead of the Store's containment;
   - contain after a confirmed end;
   - proceed when the state is `undefined`;
   - read the Store when the owner is not admitted;
   - return the value after a failed `RELEASE`.

**Reconsider** in any of these cases:
- the bridge's `decide` gains a run that nests a snapshot after a step whose
  failure is swallowed;
- the two end implementations diverge in a test;
- an owner needs a read that must legitimately run inside another
  transaction.

The first two call for moving the bridge's `decide` onto the owner read.

## References

- [ADR-014](adr-014-session-generations.md): F3a mark capture and its containment.
- [ARS-024](../spec/ars-024-session-reference-registry.md) sections 3 and 9: one Store snapshot per answer; release precedence.
- [ARS-025](../spec/ars-025-family-dashboard-projection-and-wire.md) sections 1, 4.1 and 7: failed reads as outcomes; statistics' final snapshot.
- Loom records in Action `e3d57090`: ruling `6deb66de`, findings `9bd623d4`, `ecb52c39`, `068050ea` and `377f1ee8`, assessment `6abfcbe1`.
