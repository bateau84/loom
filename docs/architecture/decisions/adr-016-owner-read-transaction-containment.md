---
type: Architectural Decision
title: ADR-016 — One exact-name owned read transaction for every isolated owner answer and for the roots bridge's decide, contained by the Store when its end cannot be confirmed
description: "Every owner answer's outermost Loom Store read runs through one neutral owned-read core. That covers the Timeline final read, O2/O3 and statistics through Store.ownerRead, and every decision through the roots bridge's decide, the entry owner included. The core refuses with no statement a connection that is in a transaction or cannot say. It opens a savepoint named uniquely for the call, returns a value only after RELEASE of that exact name succeeds and the connection reports no transaction, and otherwise rolls back, confirms, and hands an unconfirmed end to Store.containUnclosedTransaction. Callbacks handed into a decision work only during that call. Registry issuance inside a dropped answer stays; owner tables are written only after a confirmed end. A free, non-retirable adapter may still answer the bridge's autocommit hPre read, but no transaction is opened on it."
tags: [architecture, sqlite, transactions, containment, history, dashboard, sessions, statistics]
timestamp: 2026-12-18T00:00:00Z
---

**Status:** Proposed, second revision. Architect ruling for Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5`.
- **First revision** (`9a2b185`): findings `9bd623d4`, `ecb52c39` and
  `377f1ee8`.
- **This revision** (against `79d6c05`): critic concern `c05bf3ac` and QA
  `de01e8a7` (session `ses_d75ce2e9dffe7C79elXWeHSYi4`).
- It extends the containment ruling `6deb66de` (decision `156cf669`).

**Implementation status** (local and unpublished; not activated). The
evidence:
- reviewer assessment `9281a028`: a static review of the core and the
  bridge;
- reviewer handoff `20360b83`, which supersedes assessment `f754563d`: a
  static review of the owner wiring and of the producer's retained logs;
- reviewer assessment `ad5ca12c`: an independent **execution** of
  Confirmation 1–11 at `fd1d394c`.

- **Implemented.** All of this is in the composition chain that `782a073`
  contains:
  - **Core and bridge:**
    - the neutral core `ownedReadTransaction` (`src/session-mark-capture.ts`);
    - `Store.ownerRead` (`src/store.ts`), bound to the core;
    - the roots source bridge's `decide` (`src/roots-source-bridge.ts:188`),
      bound to the same core. `BEGIN`/`COMMIT` are gone from the bridge,
      and `marksSince` is scoped to its call.
  - **Owner wiring** `f208310`, with its follow-up proofs `a383cab`,
    `c7c4641`, `977d3ce` and `c8e8f6c`, composed at `16cbfa8`:
    - the Timeline's final read (`src/retained-timeline.ts:207`);
    - O2: `src/session-reference-ties.ts:175,202` and
      `src/session-reference-controls.ts:102`;
    - O3: `src/session-witness-access.ts:199`, with `remember` after the
      owned read (`:203`);
    - statistics: `src/family-statistics.ts:291`, and its earlier B1
      pre-check at `:305`.
  - **Entry:** the entry route owner `9da6a6f`, composed at `e6cbca3`, and
    the entry answer inside the bridge's `decide`
    (`src/entry-question-link.ts:191`). `25dccd76` adds only comments and
    three test deadlines over it.
- **Reviewed evidence, and what each review covers:**
  - **Core and bridge** (`9281a028`, a scoped static recheck that passed
    `2afa6a2`, tests only, over `48a9169`). It addresses the proof defects
    that `18a7a6a4` and `2dbc40a4` found, including Confirmation 6 on the
    entry path, and leaves the earlier implementation inspection standing.
  - **Owner wiring** (`20360b83`, a pass for Confirmation 2, 3, 9 and 10 at
    owner level):
    - `c8e8f6c` over `c7c4641` passes static owner-wiring review.
      Statistics refuses a plain `BEGIN` with no statement, `hPre`
      included. It runs no containment, preserves the other transaction
      and recovers. Its pre and post answers are exact at each read
      point. The Timeline checks one injected mark and claim at each read
      point. The earlier fixes for the O3 mint and abort, the exact
      three-transaction Timeline trace and the dropped issuance carry
      forward.
    - `16cbfa8` (tree `c1192d22`) passes composition review. The
      producer's logs show 382 pass and 0 fail for the owners, 582 pass and
      0 fail for placement, and a clean typecheck (Bun 1.4.4, SQLite
      3.53.4). Mutants that remove `ownerRead` fail in the statistics,
      witness and Timeline tests.
    - `25dccd76` (tree `8519f6ef`) passes a narrow preservation review. Its
      delta is comments and three test deadlines (60, 20 and 20 s), with
      no fixture or assertion reduced. The entry tests pass 93 of 93, and
      the typecheck is clean.
  - **Confirmation 1–11, executed** (`ad5ca12c`, pass, at `fd1d394c`).
    These ran on local synthetic WAL databases for the isolated owners
    and the bridge, including F5 capture's `decide`
    (`tests/session-capture-native.test.ts:178,276,431,557`):
    - 15 focused test files each exit 0, and their combined run passes
      697 tests with 0 failures and 7,572 assertions;
    - the entry counterexample (case 4) is red against `79d6c05`'s
      source, as required;
    - all ten mutants named in case 11 are killed by an assertion;
    - a separate check shows consecutive exact traces, and a real ended
      containment that does not latch, recovers and lets a peer
      checkpoint.

    The run used Bun 1.4.4 and SQLite 3.53.4 with the frozen 2.4.2
    plugin, offline in a sandbox. Its exit records are in evidence
    `1fc06128`, kept by reviewer Session `ses_d74f61101ffeJDvRf3l1LczBdO`
    until the parent integration.
- **Met:** Confirmation 1–11 for the isolated owners and the roots bridge,
  F5 capture's `decide` included, at `fd1d394c`, as `ad5ca12c` executed
  them. This is not approval of the listener, activation or release.
- **Not shown by that evidence** (still owed):
  - a broad suite or a green combined run (critic QA `caca5218` says the
    `16cbfa8`/`427f2faf` pin correction is not one). Timing is separate;
  - listener wiring, route activation, live data, a performance guarantee
    and release acceptance;
  - the items under "Outside this decision (flagged)" below.

The ADR text below states the whole contract. Read it as the accepted
target, and the list above as what exists and what its evidence shows.

The SQLite behavior it relies on was first checked on synthetic in-memory
databases (Bun 1.4.5, SQLite 3.54.1). The critic reproduced the entry-path
counterexample in memory with the real entry owner, registry, bridge and Store
at `79d6c05`.

## Decision

Every isolated owner answer reads the shared Loom Store connection at its top
level through **one neutral owned-read core**. The core has two bindings:

- **`Store.ownerRead(read)`** serves the Timeline final read L_f, O2's list,
  ties and controls, O3's witness page, and statistics' final read and
  pre-check.
- **The roots source bridge's `decide(run)`** serves every registry decision:
  the Timeline's L0 and issuance, statistics' issuance and the entry owner's
  whole answer. Its first read is hPost.

The core:

1. refuses, **before any statement**, a connection that is already in a
   transaction, cannot report whether it is, or cannot be contained;
2. opens a savepoint whose name is **unique to the call**;
3. returns the value **only** if `RELEASE` of that exact name succeeded and
   the connection then reports no transaction;
4. otherwise rolls back, reads the state again, and, if the end still cannot
   be confirmed, calls the Store's containment once
   (`Store.containUnclosedTransaction()`). That retires the shared adapter
   and invalidates the witness.

Three further rules:

- **Calls bound to the transaction.** A callback a decision hands out
  (`marksSince` and the `RootsStoreSnapshot` that carries it) works only
  during that call. Called at any other time, it throws a contract error and
  runs no statement.
- **Effects of a dropped answer.** Registry issuance made inside a dropped
  answer stays, as `6deb66de` decided. Owner tables (continuations) are
  written only after a confirmed end.
- **Non-retirable adapters.** A free, non-retirable adapter is not a foreign
  transaction. The bridge's autocommit hPre read may still run on it, but no
  transaction statement does, and no transactional answer is released from
  it.

Why: the four owners open their outermost snapshot with a top-level
`withOwnerSnapshots` (`src/semantic-reader.ts:132–142` at `79d6c05`), which
neither confirms its end nor contains a failed one. The bridge's `decide`
confirms its end only by `inTransaction !== true`
(`src/roots-source-bridge.ts:174,178,183`). A transaction lost inside `run`
and reopened by a later nested savepoint passes that check, and its COMMIT
releases a value read across two snapshots. The critic reproduced exactly
this on the entry path. One core with an exact-name end closes both gaps
behind the containment the Store already owns. The price is a changed bridge
statement trace, one new import edge to the core, and one dependency in five
owner modules.

**Example.** O2's `tiesOf` calls `Store.ownerRead(() => …)`:
1. The connection reports no transaction, so the core runs `SAVEPOINT
   loom_owner_txn_17`.
2. The reads run, including `EngineeringHistory.sessionActions`, which nests
   `SAVEPOINT loom_owner_read`.
3. The core runs `RELEASE loom_owner_txn_17`.
4. The connection reports no transaction, so the tie answer is returned.

If `sessionActions` had failed and its cleanup had failed too, its inner
savepoint would still be on the stack. `RELEASE loom_owner_txn_17` releases
it as well, and the swallowed inner failure has already made the answer
`unavailable`.

## Problem

### Top-level snapshots that never confirm their end

These sites open their outermost snapshot with `withOwnerSnapshots([db], read)`
(all at `79d6c05`):

| Owner | Site |
| --- | --- |
| Retained Timeline final read L_f | `src/retained-timeline.ts:201`, reached from `src/session-timeline-owner.ts` `stopped` (except an L0 refusal, which already goes to `unread` since `2d54d53`) and the final release |
| O2 Action list and ties | `src/session-reference-ties.ts:152,180` |
| O2 reporter controls | `src/session-reference-controls.ts:75` |
| O3 witness page | `src/session-witness-access.ts:191` |
| Statistics final read and pre-check | `src/family-statistics.ts:278,292` |

`withOwnerSnapshots` opens `SAVEPOINT loom_owner_read` and ends it with
`RELEASE loom_owner_read`, or on failure with `ROLLBACK TO loom_owner_read;
RELEASE loom_owner_read`. It swallows a failure of that cleanup. At the top
level that leaves three faults open:

- **Failed close.** If `RELEASE` and the cleanup both fail, the transaction
  stays open. The caller maps the error to `unavailable`, so nothing reports
  it (`ecb52c39`).
- **Same-name release.** `EngineeringHistory` nests the same name and turns
  an inner failure into an `unavailable` value. If the inner cleanup failed,
  the outer `RELEASE loom_owner_read` releases only the inner savepoint, and
  the outer snapshot returns its value as a success with the transaction
  still open (`377f1ee8`). On SQLite 3.54.1, after `SAVEPOINT r; SAVEPOINT r;
  RELEASE r` the connection is still in a transaction.
- **Joining a foreign transaction.** An answer that reads after its
  connection was found busy reads through another transaction, uncommitted
  rows included (`9bd623d4`, `ecb52c39`).

### The bridge's `decide` can be fooled by a reopened transaction

The bridge's `decide` begins with `BEGIN` and trusts `inTransaction === true`
after `run` (`src/roots-source-bridge.ts:170,178`) before its `COMMIT`
(`:183`). The entry owner's answer runs entirely inside `decide`
(`src/entry-question-link.ts:191`). Inside it:

- the direct-mark reads swallow failures as `unavailable` (`:94–104`, called
  at `:211,250`);
- nested `history.sessionEntry` reads (`:203` and the cited-finish reads at
  `:271–298`) each open `SAVEPOINT loom_owner_read`
  (`RetainedJournal.entry`).

The critic's reproduction (`c05bf3ac`, `de01e8a7`):
1. A `ROLLBACK` and a failure were injected into a direct-mark read, which
   swallowed them.
2. A later cited-finish read opened a new transaction, and its `RELEASE` and
   cleanup both failed.
3. The bridge's check passed, and its `COMMIT` committed the replacement
   transaction.
4. The answer was released with provisional links where the control answer
   had a best-effort link.

This contradicts the first revision's claim that the bridge's runs never
reopen a transaction after a swallowed step, and it meets that revision's own
reconsideration trigger.

### A transaction left open on the shared connection

- The bridge refuses every later hPre and `decide`.
- The Store's `BEGIN IMMEDIATE` cannot start (`src/store.ts:261–262`).
- Under WAL, checkpoints are blocked.
- Later nested reads see a frozen snapshot without saying so.

## Decision drivers

- **ARS-024 V1 and ARS-025 sections 4.1, 4.4 and 7.** Each answer's Store
  facts come from one snapshot, and a failed snapshot is a failed read. No
  value read across two snapshots is released.
- **ADR-014 F3a containment** (`156cf669`, `6deb66de`). A transaction that
  cannot be confirmed ended on the shared connection is contained once, by
  the Store, through `containUnclosedTransaction`
  (`src/session-mark-capture.ts:125–132`). There is no reopen and no retry,
  the adapter is never retired directly, a confirmed end retires nothing, and
  the registry is not purged.
- **Foreign refusal issues no SQL.** No owner joins, ends or contains a
  transaction it did not begin. A refusal produces no false answer: no page,
  figure, tie, link or handle comes from a Store state the owner could not
  isolate.
- **OC-003.** Nothing thrown or returned carries SQLite text, an ID or a value.
- **No change to live paths.** `withOwnerSnapshots`, `withOwnerWrite` and the
  Store's own transactions are unchanged.

## Contract

### The core

`ownedReadTransaction<T>(db: SQL, contain: () => TransactionContainment,
read: () => T): T` is exported from `src/session-mark-capture.ts`, beside
`containUnclosedTransaction`. That is the module of the neutral containment
core of `6deb66de`. One per-process counter in that module names every call.

1. **Refusal, with no statement.** The core throws the fixed
   `OwnerReadUnavailable` (no cause, fixed message) and issues no
   `SAVEPOINT`, read, `ROLLBACK` or containment when either holds:
   - the adapter is not retirable (`markCaptureAvailable(db)` is false);
   - `db.inTransaction` is not exactly `false`. True means another
     transaction is open: foreign, busy or leaked. `undefined` or a throwing
     getter, which includes a retired adapter, means the connection cannot
     say.

   The core is therefore outermost-only. Called inside another owned read,
   inside `decide`, or inside any Store transaction, it refuses.
2. **Open.** `SAVEPOINT loom_owner_txn_<n>`, with `<n>` never reused in the
   process. Because the connection reported no transaction, this savepoint
   begins the transaction, and the first read fixes the snapshot. A failed
   open takes the failure end (step 5).
3. **Read.** `read()` runs synchronously. A thenable result is a failure and
   is never returned.
4. **Success end.** `RELEASE loom_owner_txn_<n>`, by its exact name. This
   ends the transaction and every savepoint nested in it, including one an
   inner `withOwnerSnapshots` left behind. If the transaction was lost inside
   `read`, the name no longer exists and the `RELEASE` fails, even if a
   nested savepoint opened a new transaction afterwards. Loss means SQLite
   rolled it back itself, or a statement ended it. On SQLite 3.54.1, after
   `SAVEPOINT u; ROLLBACK; SAVEPOINT r`, the statement `RELEASE u` fails with
   "no such savepoint" while the connection is in a transaction; the critic
   confirmed the same.

   The value is returned **only** when this `RELEASE` succeeded and
   `db.inTransaction` is then exactly `false`.
5. **Failure end.** This runs when `read` threw or returned a thenable, the
   open failed, the `RELEASE` failed, or the state after it was not `false`:
   - run `ROLLBACK`, then read `inTransaction`;
   - if it is not exactly `false`, run one more `ROLLBACK` and read it again;
   - if it is still not exactly `false`, call `contain()` exactly once.
6. **Outcomes.**

   | After the end | Meaning | Effect |
   | --- | --- | --- |
   | `RELEASE` succeeded, state `false` | clean | the value is returned |
   | any failure, state `false` after a `ROLLBACK` | confirmed closed | nothing retired; the call throws; the next answer may proceed |
   | `contain()` returned `ended` | confirmed closed | as above |
   | `contain()` returned `retired`, threw, or returned anything else | unconfirmed, contained | the core throws; with the Store's containment, the adapter is latched and force-closed once and the witness invalidated |

   When `read` threw, the core rethrows that error after the end, so a
   `RangeError` or `TypeError` contract error stays visible. Every other
   failure throws `OwnerReadUnavailable`. Nothing reopens or retries.

### The two bindings

- **`Store.ownerRead(read)`** is `ownedReadTransaction(this.db, () =>
  this.containUnclosedTransaction(), read)`. Owner modules receive it as a
  dependency bound to the same Store as their `db`. This is the binding rule
  of the bridge's `contain`.
- **The bridge's `decide(run)`**:
  - refuses with no statement while the bridge is latched, or when
    `deps.contain` is not a function;
  - otherwise returns `ownedReadTransaction(store, containAndLatch, () =>
    run(snapshot))`;
  - `snapshot` is a fresh frozen `RootsStoreSnapshot` for this call, and its
    `hPost` is the call's first read (`readBoundary`);
  - `containAndLatch` calls `deps.contain()` and latches the bridge unless the
    outcome is `ended`.

  `BEGIN` and `COMMIT` disappear from the bridge. Its in-run `inTransaction`
  checks (`:174,178`) may stay, because they are getter reads and not
  statements, but nothing relies on them. Its own `end` is removed: the core
  is the only "end, one fallback `ROLLBACK`, contain" in the code base.

### Calls bound to the transaction

The `marksSince` that a `decide` call hands out runs a statement only while
that call's owned read is active. Called after the call ended, or by another
call, it throws a `RangeError` ("marksSince outside its snapshot") and runs
nothing. Inside the call, a probe whose statement failed is still `unknown`,
as `6deb66de` fixed. The exact-name end then decides whether anything read
in the call is released.

Other nested readers inside an owned read (`EngineeringHistory`,
`RetainedJournal`, the entry owner's `EntryMarks`, O3's
`marksSinceFromStore`) need no binding. They are created and used inside the
call, and the exact-name end covers whatever they read.

### Statements and effects, by outcome

| Case | Store statements | Registry | Owner tables (continuations) | Released |
| --- | --- | --- | --- | --- |
| Foreign, busy or leaked transaction; `inTransaction` unknown or throwing; retired adapter; latched bridge | **none**, hPre included (`ledgerBoundary` refuses first, `src/roots-source-bridge.ts:144–147`) | none | none | the owner's unavailable, withheld or journal-rule outcome |
| Free, non-retirable adapter | no transaction statement; the bridge's autocommit hPre `SELECT` may run (statistics' `registry.observe` at `src/session-statistics-owner.ts:182`, the Timeline's at `src/session-timeline-owner.ts:273`), each a single-statement snapshot joining nothing | none | none | the same; any part of the answer needing `decide` or `ownerRead` refuses |
| Read ran, end failed (confirmed closed or contained) | the read's statements and the failure end | issuance made inside stays, not purged (`6deb66de`); its handles never reach the wire | **none written** | nothing |
| Clean | the read's statements and the exact-name `RELEASE` | issuance stays | written after the core returns | the answer |

Owner obligations that follow from the table:

- **Owner tables.** Every owner writes a continuation or any other
  owner-table entry only after the owned read returned cleanly, never inside
  `read`.
  - O3 at `src/session-witness-access.ts:96–101,186` calls `remember` inside
    the snapshot, so a dropped page could evict a live continuation of
    another reader. This is an availability side effect, not a disclosure,
    but it is a write a dropped answer must not make. `serve` therefore
    returns the next position, and `page` stores it after the owned read
    returns.
  - The Timeline already calls `remember` in `body` after its read
    (`src/retained-timeline.ts:203,355`).
  - Entry sealing is stateless (`src/session-catalog.ts:104–114`).
- **Registry issuance.** A dropped decision's issuance staying behind is
  accepted. A refusal happens before `run`, so it issues nothing.
  Reconciling issuance from a dropped answer belongs to the registry owner
  and is not decided here.

### Owner obligations

- **Retained Timeline.**
  - `RetainedTimeline.page` takes its outermost read through
    `Store.ownerRead`, which `EngineeringHistory` passes from its Store
    (`src/engineering-history.ts:433`).
  - A refused or failed owned read stays the failed L_f decided by
    `failedRead`.
  - Every `stopped` answer, meaning any answer whose `reads.owner` is not
    `admitted`, goes through `unread` and issues no Store statement. Today
    only the L0 refusal does (`2d54d53`, reviewed `937b1dc9`; `stopped` at
    `src/session-timeline-owner.ts:246–256`). Visible outcomes are unchanged:
    `readDispatchPage` returns on a lost or failed owner before it consults
    the final read.
  - L0's candidate read (`src/retained-timeline.ts:187`) stays a nested
    `withOwnerSnapshots` inside `decide`.
- **O2 and O3.** `src/session-reference-ties.ts:152,180`,
  `src/session-reference-controls.ts:75` and
  `src/session-witness-access.ts:191` use `ownerRead`, and O3 moves
  `remember` out as stated above.
- **Statistics.** `src/family-statistics.ts:278,292` use `ownerRead`.
  Issuance stays in `decide` (`src/session-statistics-owner.ts:239`).
- **Entry owner.** No code change. Its answer is protected by the bridge's
  new `decide` (`src/entry-question-link.ts:191`).
- **Route orchestration** (not built): an O3 fallback after the journal rule
  reads only through O3's owned read.

**Unchanged.**
- `containUnclosedTransaction`, `containUnconfirmedRollback` and the mark path.
- `withOwnerSnapshots` and `withOwnerWrite`.
- The bridge's hPre (`ledgerBoundary`), `snapshot` and `marksSince` probe
  text.
- Every wire body.

## Options and comparison

- **A. One exact-name core for both bindings (chosen).**
  - Benefits: one implementation of open, end, confirm and contain on every
    owner path, the entry owner's included. The exact name closes the
    same-name release and the lost-then-reopened transaction without any
    per-connection flag. Refusal comes before any statement. Live paths are
    untouched.
  - Costs:
    - a changed bridge statement trace (`B…C` becomes `SAVEPOINT
      loom_owner_txn_<n>…RELEASE loom_owner_txn_<n>`) and its test updates;
    - a value import of the core into the bridge, which moves the
      `session-mark-capture` importer pins;
    - one dependency in five owner modules;
    - O3's `remember` moves.
- **B. Keep the bridge's `BEGIN`/`COMMIT` and add a marker savepoint inside
  it, checked before `COMMIT`.** This closes the same gap, but leaves two
  implementations of "end and confirm" that must stay equivalent. It also
  adds two statements to every `decide` without removing any. A loses
  nothing against it.
- **C. A per-connection poison flag set by `withOwnerSnapshots` when its
  cleanup fails, checked by every outermost owner.**
  - Why it loses: it changes the live shared primitive. It does not see a
    loss swallowed outside `withOwnerSnapshots`, such as the entry owner's
    direct-mark read, so it would still need a check after `run` that a
    reopened transaction passes.
- **D. Harden `withOwnerSnapshots` itself when it is outermost.**
  - Why it loses: it changes integrated local-line paths, needs a Store hook
    in `semantic-reader.ts` (which sits below the Store), and refuses
    adapters the `SQL` interface allows.
- **E. Make hPre refuse on a non-retirable adapter too, for a literal
  zero-statement guarantee.**
  - Why it loses: it changes reviewed bridge behavior, an empty native rail
    page answered from hPre alone, to address no demonstrated risk. An
    autocommit read joins no transaction and is its own snapshot. The
    guarantee is reconciled by scope instead: no SQL for a connection the
    owner cannot isolate.

## Consequences

**Positive.**
- A failed close, a same-name release or a lost-and-reopened transaction can
  no longer leave the shared connection open, or release a value read across
  two snapshots, on any owner path, including the entry owner and every
  bridge decision.
- A busy, foreign or unknown connection gives each owner's refusal outcome
  with no statement, and the other transaction is left intact.
- A dropped answer leaves no owner-table entry behind.

**Negative.**
- The bridge's statement trace, the importer pins and the bridge tests that
  label `BEGIN`/`COMMIT` must be updated
  (`tests/roots-source-bridge-native.test.ts:122–123`).
- A fixture over a non-retirable adapter cannot drive any transactional owner
  answer.

**Neutral.**
- Wire bodies are unchanged. A dropped decision's registry issuance stays,
  as before.

**Outside this decision (flagged).**
- `withOwnerSnapshots` keeps its same-name hazard for its other top-level
  users: the retained journal's own routes, learning, objectives and Store
  reads.
- A nested `withOwnerWrite` could commit a swallowed nested write whose
  `ROLLBACK TO` failed.
- Owners: journal and learning store.

## Confirmation

The proof is implementation evidence, owned by the coder and then the
reviewer. Run it on a real file-backed WAL database with a second writer
connection, under Bun, isolated from host data, at the integration base. The
first revision's checks carry over and are extended:

1. **Clean read.** The traces are:
   - `ownerRead`: `SAVEPOINT loom_owner_txn_<n>`, the reads, then `RELEASE
     loom_owner_txn_<n>`;
   - `decide`: the same with `S` (hPost) first and `M` probes inside.

   The connection then reports no transaction, the value is returned, and
   containment is never called. `<n>` differs between consecutive calls.
2. **Foreign refusal, no SQL.** Leave a transaction open on the shared
   connection: `BEGIN`, and also `BEGIN IMMEDIATE` with an uncommitted
   `INSERT`. Then call each owner answer: Timeline first page, retained and
   O3 continuation, every stopped path; O2 list and `tiesOf`; controls; O3
   page; statistics; entry. Each must:
   - issue zero statements on the Store adapter, hPre included;
   - never call containment;
   - leave the other transaction open and its row uncommitted;
   - not show the row in any answer;
   - return the owner's refusal outcome.

   Repeat with `inTransaction` `undefined`, with a throwing getter and with
   a retired adapter.
3. **Free, non-retirable adapter.** No `SAVEPOINT`, `RELEASE`, `ROLLBACK` or
   `BEGIN` runs, only the bridge's hPre `S`. There is no containment, and the
   answer is the refusal outcome: statistics unavailable, Timeline journal
   rule or unavailable per ARS-025 section 4.1. This replaces the first
   revision's zero-statement claim for this adapter.
4. **Entry counterexample (regression).** On the critic's scenario (claim
   citing a paired finish; a `ROLLBACK` plus a failure in the direct-mark
   read; a failed `RELEASE` and cleanup of the cited detail), the entry
   answer is not `released`. The replacement transaction is ended by the
   fallback `ROLLBACK`, and nothing is retired. Red against `79d6c05`.
5. **Nested failure swallowed.** Make an inner `withOwnerSnapshots` cleanup
   throw inside `sessionActions`, `sessionTimeline` and `sessionEntry` during
   an owned read. Afterwards:
   - the connection reports no transaction;
   - `RELEASE loom_owner_read` fails with "no such savepoint";
   - `wal_checkpoint(TRUNCATE)` from the second connection is not busy;
   - the next answer succeeds;
   - nothing is retired.

   Red against the current top-level `withOwnerSnapshots`.
6. **Lost and reopened.** Run each of these, with and without a later
   reopening nested snapshot, under both `ownerRead` and `decide`:
   - end the transaction through the raw adapter inside `read` or `run`;
   - swallow a failing statement that SQLite answered with a rollback.

   Expect no value, a confirmed end and no retirement.
7. **Confirmed closed and unconfirmed.**
   - `RELEASE` fails but the fallback `ROLLBACK` ends the transaction:
     nothing is retired, and the next answer succeeds. A thenable result
     behaves the same, and a `RangeError` is rethrown unchanged.
   - `RELEASE` and both `ROLLBACK`s fail while `inTransaction` stays true,
     `undefined` or throwing: containment runs exactly once. Then:
     - the adapter, cached statements and the witness are retired or
       invalidated;
     - a fresh connection sees the second writer's commits;
     - `wal_checkpoint(TRUNCATE)` is not busy;
     - every later answer and the bridge's hPre and `decide` refuse with no
       statement;
     - a bridge whose containment returned `retired` is latched;
     - when containment finds the state `false` it returns `ended`, nothing
       is retired, and the bridge is not latched.
8. **Calls bound to the transaction.** A `marksSince` kept from a finished
   `decide` and called later, or passed into another call, throws
   `RangeError` and runs no statement. The `6deb66de` probe cases still hold
   inside the call.
9. **Effects.**
   - An O3 page whose owned read fails at the end stores no continuation and
     evicts none. Fill the table to `WITNESS_CONTINUATION_BOUND`, drop an
     answer, and every earlier token must still open.
   - A refused `decide` issues nothing in the registry.
   - A `decide` dropped after `issueAnswer` keeps its issuance, and no handle
     from it reaches a body.
10. **One snapshot and outcomes.** Re-run the interleavings, with a second
    writer at every read point, for O2, O3, the Timeline's final read,
    statistics' final read and the entry answer. Every ARS-025 section 4.1,
    4.4 and 10 fixture keeps its status. A Session that is not admitted
    gives zero Store statements in the projection.
11. **Mutants killed:**
    - the shared name `loom_owner_read` instead of the exact name;
    - no state check after `RELEASE`;
    - `BEGIN`/`COMMIT` kept in `decide`;
    - direct `retire`;
    - contain after a confirmed end;
    - proceed when the state is `undefined`;
    - `marksSince` not bound to its call;
    - O3 `remember` inside the read;
    - the projection reads the Store when the owner is not admitted;
    - the value returned after a failed `RELEASE`.

**Reconsider** in any of these cases:
- an owner needs a read that must legitimately run inside another
  transaction;
- the registry owner rules that issuance from a dropped answer must be
  reverted;
- a supported adapter cannot report `inTransaction`.

## References

- [ADR-014](adr-014-session-generations.md): F3a mark capture and its containment.
- [ARS-024](../spec/ars-024-session-reference-registry.md) sections 3 and 9: one Store snapshot per answer; release precedence.
- [ARS-025](../spec/ars-025-family-dashboard-projection-and-wire.md) sections 1, 4.1, 4.4 and 7: failed reads as outcomes; the entry answer; statistics' final snapshot.
- Loom records in Action `e3d57090`:
  - ruling `6deb66de`;
  - findings `9bd623d4`, `ecb52c39`, `068050ea` and `377f1ee8`;
  - assessments `6abfcbe1` and `937b1dc9`;
  - first ruling `1cb99365`;
  - critic concern `c05bf3ac` and QA `de01e8a7`.
