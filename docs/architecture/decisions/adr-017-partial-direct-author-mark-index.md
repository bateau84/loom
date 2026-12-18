---
type: Architectural Decision
title: ADR-017 — Add one partial index of direct ledger author marks to the opt-in private Loom mark schema, created only at a fresh install, so a continuity probe walks only its own Session's marks
description: "Remedy for ARS-024 L6. Today each intervening-mark probe walks every ledger-subject mark since its baseline, of every Session and role. A non-unique, non-covering partial index on session_lifetime_mark(session_id, subject_id) WHERE subject = 'ledger' AND role = 'author' AND kind = 'direct' lets SQLite walk only the asked Session's direct author marks, with the same rows, order and verdicts. Measured feasibility (evaluator 4eb11f2c): 50 probes at 100,000 marks 347.6–433.3 ms to 26.8–27.4 ms; a warm 2,001-Session family about 14–17 s (estimated) to 54–66 ms. The batched statement of the first revision is rejected: its tested shape still took 6.4–6.7 s for 2,001 Sessions. The index is part of the opt-in private schema only. It is created with the other five objects at a fresh install, never added to an existing five-object Store, never placed in OpenCode's native database. Five-object Stores stay intact and unchanged. A single hot author's probe cost is not improved and stays an L6 limit."
tags: [architecture, sqlite, performance, sessions, history, dashboard]
timestamp: 2026-12-18T00:00:00Z
---

**Status:** Proposed, second revision, against `94aade3`. Architect ruling
for Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`. Not implemented, not
activated.
- **First revision** (`1cf0f66`) chose one batched probe statement per
  answer. Critic QA `f2576dc3` required changes (concerns `26e5ac6d`:
  real request sizes up to 2,001 and the enclosing window; `905fba3b`:
  fallback after the owned snapshot is lost). Evaluator result
  `4eb11f2c` then measured the tested batch shape and the partial index
  alone on matched inputs. This revision rejects the batch and decides the
  index.
- **Qualification correction** of `f840ac8` (critic QA `62e9c47a`, which
  approved the decision for isolated opt-in implementation only, and
  concern `aa8d72d9`). No decision, policy or scope change. It
  corrects:
  - the failure wording;
  - exact-six validation at a fresh install;
  - the statement table, which now lists every direct-mark consumer;
  - Confirmation I1, I2, I3 and I7.

  The batch concerns `26e5ac6d` and `905fba3b` are retired by rejecting
  the batch, not by proving it safe.
- **Alignment with the composition base `fd1d394c`** (critic QA
  `aae1f392`, which approved the `4b02de8` documents, and its minor
  concern `92eb25c4`). No decision, policy or scope change.
  - Between `94aade3` and `fd1d394c`, the only change in any source file
    this record cites is `src/session-reference-marks.ts`, made by
    `2e6b430`. That commit changed `marksSinceFromStore` to read every key
    with no row cutoff. Its statement-table row and I3 now describe
    `fd1d394c`. Every other `94aade3` reference names code that is
    unchanged at `fd1d394c`.
  - `SessionMarkCleanupError` is named only for a failed cleanup, not for
    every failed initial `RELEASE` (Decision item 3, I1).
- **What the approval covers.** QA `62e9c47a` and `aae1f392` approve the
  decision for an isolated opt-in implementation only, and only
  statically. They approve no evidence, activation, release or latency
  budget. None of I1–I9 has run. An implementation may rely on this
  decision only as far as I1–I9, actually run, show it.
- It amends [ADR-014](adr-014-session-generations.md) section 2 (one more
  private object) and the schema inspection of F3a, and
  [ARS-024](../spec/ars-024-session-reference-registry.md) L6. It changes
  no transition, window, statement text, wire, read authority or
  retention.
- Whether the remaining cost is acceptable for activation is the
  requirements owner's decision (concern `99416605`); this record sets no
  latency budget.

## Decision

**Add one index to the private mark schema:**

```sql
CREATE INDEX session_lifetime_mark_direct_author ON session_lifetime_mark(session_id, subject_id) WHERE subject = 'ledger' AND role = 'author' AND kind = 'direct'
```

That string is the stored definition, as `sqlite_schema.sql` holds it.
The installer runs it with `IF NOT EXISTS` like the other objects.

1. **What it is.**
   - **Non-unique**, so it adds no uniqueness or other constraint
     rejection. Maintaining it can still fail as any write can (I/O, full,
     busy, corruption); those failures stay in ADR-014's mandatory class
     (rule 3.2).
   - **Not covering.** It holds `session_id` and `subject_id` only. No
     fingerprint, key or basis is copied into it.
   - **Partial.** It holds only direct ledger author marks, the rows that
     the continuity probe and the other direct-mark reads select (see
     "Statement semantics"). Focus, Plan, copied, selection, reference and
     reported-child marks are not in it.
2. **Where it exists.** Only in a project Loom Store prepared by the
   qualification-only opt-in `{ sessionMarks: "install" }`
   (`src/store.ts:127–131`). The packaged plugin reaches that opt-in only
   through capability `session-fingerprint-read`, which no host profile
   lists (`src/plugin.ts:398–400`, `src/host-version.ts:19`). It is never
   created in OpenCode's native database, which Loom only reads
   (ADR-011). No released build creates any private mark object: `main`
   at `5d84e8b` has no `session_lifetime_mark`.
3. **When it is created.** Only by `installSessionMarkSchema` on an
   **absent** Store, together with the five existing objects, all or
   nothing, in the same savepoint and the same Store-constructor
   transaction (ADR-014 integration hold 1, "Where installation runs").
   - **Validation.** Before the install savepoint is released, the
     result must be **exactly the six-object shape**. The five-object
     shape is intact for an existing Store, but it is not a successful
     fresh install: an install that ends with five objects rolls back
     whole.
   - **Failure classes**, unchanged from `installSessionMarkSchema`
     (`src/session-lifetime-marks.ts:143–154,221–225` at `fd1d394c`):
     - a local DDL failure, or a result that does not validate, rolls
       the whole install back and is `defective`;
     - a mandatory failure (busy, I/O, full, corruption) is rethrown
       after the rollback;
     - a failure of the initial `RELEASE` is first unwound. When the
       unwind succeeds, the failure keeps the local or mandatory class
       above;
     - `SessionMarkCleanupError` is a failed cleanup only: the probe of
       the transaction state, the cleanup `ROLLBACK TO` or the cleanup
       `RELEASE`. The Store boundary maps it to `SessionMarkWriteError`
       (`src/session-mark-capture.ts:214–225`).

     These install classes are distinct from the failure classes of a
     later mark write (ADR-014 rule 3.2).
4. **Two intact shapes.** `inspectSessionMarkSchema` reports `intact` for
   either shape:
   - the five existing objects exactly as defined, with no index (a
     **five-object** Store); or
   - those five plus this index exactly as defined (a **six-object**
     Store).

   It reports `defective` for every other object on the private tables or
   with the `session_lifetime_mark_` prefix, as today. That includes an
   index of this name with any other definition, and any other index.
   SQLite's own primary-key autoindex stays allowed.
5. **No repair, no migration.**
   - A five-object Store is intact. Opening it runs no DDL, so `PRAGMA
     schema_version` does not move. Its marks are kept, written and read
     as today, and its probes keep today's access path and cost.
   - Nothing adds the index to an existing Store. Doing that would be a
     migration of an existing Store and needs its own decision.
   - A defective Store is left exactly as it is, as today.
6. **Statements stay as they are.** No statement text changes. SQLite may
   use the index only for statements whose `WHERE` contains the literal
   terms `subject = 'ledger'`, `role = 'author'` and `kind = 'direct'`
   together with `session_id = ?`. Such a statement selects the same rows.
   Its row order is fixed only where it has an `ORDER BY`. The statements
   concerned, and the consumers of each, are listed under "Statement
   semantics".

**One normal example.** At 100,000 marks written by 21 Sessions, a family
Timeline answer issues for 2,001 Sessions. Most of them wrote nothing
since their baseline.
- **Today:** each of the 2,001 probes walks the shared range of about
  100,000 mark rows.
- **With the index:** each probe seeks its own Session and walks only
  that Session's direct author marks inside its window, often none. The
  verdicts, handles and transitions are the same.

**Measured feasibility** (`4eb11f2c`). An isolated run of the probe,
`directHistory` and fingerprint evaluation, in ordered steps, on the actual
adapter and owned read at `94aade3`. SQLite 3.53.4, private tmpfs WAL, no
`ANALYZE`, identical copies differing only by the index DDL. The values are
descriptive medians, not percentiles of real work.

| Cell (marks, writers) | Requests | Existing (ms) | Tested batch (ms) | Index alone (ms) |
| --- | --- | --- | --- | --- |
| 10k, 1 | 50 | 29.808 | 15.502 | 3.323 |
| 10k, 21 | 50 | 33.290 | 23.472 | 3.304 |
| 100k, 1 | 50 | 433.328 | 219.736 | 26.817 |
| 100k, 21 | 50 | 347.559 | 179.684 | 27.372 |
| 10k, 21 | 2,001 warm | 1,172.313 | 526.251 | 30.336 |
| 100k, 1 | 2,001 warm | ~14,349 (estimate) | 6,563.131 | 54.442 |
| 100k, 21 | 2,001 warm | ~16,723 (estimate) | 6,678.755 | 66.098 |
| 100k, 1, all 40k direct marks on one asked author | 2,001 | ~16,807 (estimate) | 6,444.006 | 75.128 |

**The "Existing" estimates are sums of measured steps, not measured
answers.** They add the steps measured for every author ID, the final
empty window, and the mean of each sampled no-mark window class times its
population (67 or 86 measured scalar steps). They are not latency bounds.

The query plans:
- **Existing:** `SEARCH … USING INDEX sqlite_autoindex_session_lifetime_mark_1 (subject=? AND subject_id>? AND subject_id<?)`.
- **Index alone:** `SEARCH … USING INDEX fixture_partial_author (session_id=? AND subject_id>? AND subject_id<?)`.

**What the index does not change: the hot-author limit.** One full-range
probe of a Session that wrote the marks itself costs the same with or
without the index: at 100,000 marks with one writer, 54.800 ms existing
against 58.403 ms with the index, and the ranges overlap. With 21 writers
it fell from 18.347 to 3.538 ms. A probe still grows with its own
Session's direct author marks since its baseline. Capture's measured
start components (65 ms with one writer at 100k, `5545a993` on
`31ab45d`) are not expected to fall much; the 21-writer case is.
Neither is measured with the index yet. This stays ARS-024 L6's
remaining limit.

## Satisfies

This decision changes no observable result. It keeps what
[ARS-024](../spec/ars-024-session-reference-registry.md) satisfies:
BR-013, BR-012 and OC-003 (never transfer), ARS-022 P1, and the BR owner's
X1–X3, including X2's "no visit cutoff and no capacity cutoff". It answers
concern `99416605`, critic QA `f2576dc3` and concerns `26e5ac6d` and
`905fba3b`. With no batch there is no fallback path and no request size to
bound.

## Depends on

- [ADR-014](adr-014-session-generations.md) section 2 (the mark table),
  F3a integration hold 1 (installation, schema generation, earlier
  writers) and hold 3 (backup verifiers).
- [ARS-024](../spec/ars-024-session-reference-registry.md) section 3 (the
  intervening-mark check) and L6.
- [ADR-016](adr-016-owner-read-transaction-containment.md): the owned read
  every probe runs in, unchanged by this decision.

## Problem

The intervening-mark check asks whether a valid direct ledger author mark
of the Session, under the baseline's key, with another fingerprint,
exists in `(cmpHw, hPre]` (ARS-024 section 3). The table's only index is
its primary key `(subject, subject_id, role)`. Each probe therefore walks
every ledger-subject mark in its window, of every Session and every role,
and filters Session, role and kind row by row. Every Session in an answer
pays again for the whole shared range, whether or not it wrote anything
there.
- **Product path.** On stock 2.6.1 a 50-Session roots page at 100,000
  marks took 1,244 and 1,210 ms p50, almost all of it synchronous
  `issueAnswer` (`5545a993`, `99416605`).
- **Family Timeline.** A warm family Timeline can need 2,001 probes
  (`26e5ac6d`), estimated at 14–17 s at 100,000 marks (`4eb11f2c`).

## Decision drivers

- **Exact results** in every state the probe can see: the same rows and
  multiplicity for every statement on the table, in the same order where
  the statement has an `ORDER BY`; the same consumer outcome, overflow
  refusals included; the
  same `contrary`, `clear` or `unknown`; malformed, ambiguous and
  other-key marks handled as today; refusal of a foreign, leaked or
  unknown transaction before any statement; V1–V43 and C1–C9.
- **No cutoff, no cap, no change to what `unknown` means** (X2, ARS-024
  section 3).
- **The schema guard and earlier writers.** No new refusal of a Store.
  No repair, data change or loss on a five-object Store. The exact
  inspection stays exact.
- **Privacy** (I5, OC-003): no fingerprint or key in a new structure; no
  new message content.
- **No broader access or retention.** The same tables are read, under the
  same authority. No native database is written. The index is derived
  from rows that are already retained and is removed with them.
- **No invented budget.** Effects are reported; the requirements owner
  judges them.

## Options and comparison

| Option | Results | Effect (`4eb11f2c`) | Price | Verdict |
| --- | --- | --- | --- | --- |
| **Partial index alone (chosen)** | Identical: an access path never changes the rows a statement selects, and for one Session the visit order equals the primary-key order (verified, see Confirmation) | 50 requests at 100k: 26.8–27.4 ms instead of 347.6–433.3 ms. 2,001 warm at 100k: 54.4–66.1 ms. The hot author is unchanged | One private object and two inspection shapes. One index insert per direct author mark. About 1,600 KiB per 100,000 synthetic marks | Chosen |
| Batched request-table statement (first revision) | Identical on the tested oracle | The mark primary key is walked once, but `SCAN r` (the request table) runs inside that walk. That makes 6.4–6.7 s for 2,001 requests at 100k, and peak memory grows with the union of rows (71.3 MiB process-wide against 61.8 MiB with the index) | A changed registry interface; a fallback that is unsafe after snapshot loss (`905fba3b`); request sizes up to 2,001 (`26e5ac6d`) | **Rejected**: the tested shape is not effective. This rejects the tested shapes (`VALUES` and `json_each` request tables), not every possible batching design |
| Index plus batch | Not measured | — | Both prices, and optimizer behavior unknown (QA `f2576dc3`: do not assume the combination is harmless) | Not chosen; the index alone is effective |
| Per-generation scan frontier; a join through `ledger(session_id, seq)`; an in-call cache of every Session's marks; a size bound or an SQL aggregate | As in the first revision: each depends on an unenforced invariant, reads more, or changes results by size | — | — | Rejected, for the first revision's reasons |
| No change | Identical | Seconds for large families | — | Rejected: the measured cost is material (`99416605`) |

**Why the partial index is safe as an access path.**
- **Rows.** SQLite uses a partial index only for a statement whose `WHERE`
  implies the index's `WHERE`. Such a statement selects the same rows
  through either path.
- **Order.** Only `ORDER BY` fixes an order. `MARKS_SQL` has one, so it
  gives `subject_id` order through either path. The other direct-mark
  reads have none, so their row order is plan order and may differ by
  design. Their consumers must not depend on it, and Confirmation I3
  checks consumer results rather than row order.
- **Constraints.** A non-unique index adds no uniqueness or other
  constraint rejection. A failure while maintaining it during a mark
  write is SQLite I/O, full, busy or corruption, already the mandatory
  failure class: the whole write fails as it would without tracking
  (ADR-014 rule 3.2).

## Statement semantics

Every statement on `session_lifetime_mark` at `fd1d394c`, whether the
index can serve it, and what its consumer depends on. Line numbers in
`src/session-reference-marks.ts` are at `fd1d394c`. The other files are
identical at `94aade3` and `fd1d394c`. Where the index is usable
the query plan differs **by design**. What must not differ is the row
multiset and, for consumers, their outcome (Confirmation I3).

| Statement | Index usable | Order and bound | Consumer |
| --- | --- | --- | --- |
| Bridge probe `MARKS_SQL` (`src/roots-source-bridge.ts:123–124`) | Yes | `ORDER BY subject_id`; no bound | `directHistory`, then the contrary check (the L6 target) |
| Entry `DIRECT_SQL` (`src/entry-question-link.ts:80`, read at `:96–97`) | Yes | No `ORDER BY`. Reads `ENTRY_MARK_READ_LIMIT + 1` and answers `unavailable` above the limit; a truncated prefix is never used | The entry answer's viewer and target marks (`src/entry-question-link.ts:211,250`) |
| `directAuthorMarks` (`src/session-reference-marks.ts:44–53`) | Yes | No `ORDER BY`. Reads `REFERENCE_READ_LIMITS.marks + 1` and answers `limit` above it | Reporter controls (`src/session-reference-controls.ts:87`), O2 ties (`src/session-reference-ties.ts:145`), O3 witness access (`src/session-witness-access.ts:110`) |
| `marksSinceFromStore` (`MARKS_SINCE_SQL`, `src/session-reference-marks.ts:37–38`, read at `:174–185`) | Yes | No `ORDER BY` and **no row cutoff**. One statement over the Session's direct ledger author marks in `(hw, hPre]`, of **every key**. `directHistory` validates them all, then `compareFingerprints` compares only the baseline's key. The verdict does not depend on order | The O3 and reporter-control probe. The index adds no key filter and no limit to it. Concern `e1b19bf9` stays separate |
| Family statistics `directMarks` (`src/family-statistics.ts:150–156`) | Yes | No `ORDER BY`. Reads `ENGINEERING_HISTORY_LIMITS.records + 1` and throws `RangeError` above it, so the read fails | `prepareSession` and `directHistory` (`src/family-statistics.ts:230,258`) |
| Retained Timeline `directMarks` (`src/retained-timeline.ts:324–328`) | Yes | No `ORDER BY`; no bound | `prepareSession` and the Timeline's direct history (`src/retained-timeline.ts:243,306`) |
| Session's marks across subjects (`src/session-reference-marks.ts:105–107`) | No: its `WHERE` does not imply `kind = 'direct'` | Unchanged | — |
| Row marks joined to the ledger (`src/family-statistics.ts:160–165`, `src/retained-timeline.ts:310–321`) | No: neither `WHERE` implies `kind = 'direct'`, and the Session is bound on `ledger`, not on the mark | Unchanged | — |
| Point reads by `(subject, subject_id, role)` (`src/session-lifetime-marks.ts:454`, `src/entry-question-link.ts:81`, `src/session-reference-marks.ts:193`) | No: the primary key is the better path | Unchanged | — |
| Focus triggers (`src/session-lifetime-marks.ts:80–88`) | No | — | Focus rows are not in the index, so the triggers do no index maintenance |
| Mark inserts (`writeSessionMarks`, `writeReportedChildSessionMark`) | Maintained | — | One index insert for each direct ledger author mark only |

`directHistory` sorts what it keeps by `subject_id`, and its malformed and
uniqueness checks do not depend on input order
(`src/session-fingerprint.ts:132–160`). Whether every other consumer above
is equally order-insensitive is not established by reading; I3 checks it
by outcome.

## Compatibility

| Store or writer | Result |
| --- | --- |
| Absent Store, current build, opt-in | Six objects created all or nothing in the constructor transaction. The schema generation moves once, as hold 1 already allows |
| Five-object Store (made by earlier qualification builds), current build | `intact`. No DDL, no generation move, no repair, no row change. Today's access path and cost |
| Six-object Store, current build | `intact` |
| Six-object Store, earlier qualification build (`94aade3` definitions) | The index is a stray object, so the Store is `defective` and that process's tracking is off. Nothing is created, dropped or rewritten, and the Store opens and records without marks (today's rule for a defective Store). Pre-release qualification only |
| Any Store, released `5d84e8b` or older | Unaffected: those builds know no private object, and the semantic check inspects only `ledger_semantic_*` objects (`src/semantic-reader.ts:52,64–72`). `user_version` is unchanged. A frozen version-compatible earlier writer (`5d84e8b`, `168b104d`) on a six-object Store must behave exactly as on an unmarked control (I2). ADR-014's boundary of no downgrade support stands |
| A connection open across a fresh install | As hold 1: it sees a new schema generation once; its bounded readers fail closed until they revalidate. The index adds no extra generation step, because it is created in the same transaction |
| Paired backup and restore (`tools/learning-state-backup.py`) | The manifest schema hash covers every `sqlite_schema` row, so a six-object Store hashes differently from a five-object one, once. Rows do not change it. `PRAGMA integrity_check` also checks the index. This binds a backup to its source and detects later change; it does not authenticate the intended definitions (I7) |
| Manual verifier (`docs/user-docs/manual-backup-restore.md`) | Its schema comparison between the two copies includes the index; it does not compare either copy with the intended definition (I7). The private-table list is unchanged and still covers only tables. The index is not a table, so it is neither row-compared nor printed |

## Consequences

**Positive.**
- Every multi-Session answer (roots page, family Timeline, statistics,
  entry), and O3 and the reporter controls through `marksSinceFromStore`,
  stop paying for other Sessions' marks.
- No interface, statement or registry change.
- Nothing to migrate, because no released Store has the private objects.

**Negative.**
- A sixth private object and a second intact shape in the inspection.
- Every offline mirror of the definitions must copy the index.
- One more B-tree insert per direct author mark on the capture write
  path. Not measured yet.
- File growth: in the synthetic run, about 160 KiB per 10,000 and
  1,600 KiB per 100,000 marks. That is roughly 16 bytes per mark overall,
  or about 41 bytes per indexed direct author mark. Real Session IDs may
  differ.
- Five-object qualification Stores keep the slow path.
- A six-object Store turns tracking off in an earlier qualification
  build that opens it.
- The hot-author cost stays.

**Neutral.** There are no new reads, grants, retention, messages or
budgets. The index's content is deleted with the rows it indexes.

## Choices that need user or owner authority

None of these is a safety or financial risk. The following product
choices are not mine to make:
1. **Accepting the remaining cost for activation (requirements owner).**
   This is the hot-author probe (about 55–75 ms at 40,000 own marks, in
   `4eb11f2c`) and the capture start path (65 ms one-writer at 100k
   before the index, `5545a993`), which the index does not change.
   Nothing here sets or implies a budget.
2. **Any migration of an existing Store (user, if it ever arises).**
   Adding the index to five-object Stores, or turning on marks for a
   Store created before activation, is a migration. Today only
   qualification Stores have the private objects, so nothing user-owned
   is affected. A future decision to migrate users' Stores needs the
   user's authority.
3. **Disk use (disclosed, no authority asked).** About 1.6 MB per
   100,000 marks in the project Store. It is derived from retained rows
   and removed with them, so I judge it within the existing retention.
   If the user regards it otherwise, it is theirs to decide.

## Confirmation

All checks run offline in private, disposable stores. There is no live
data, no native database write and no activation. **Before** is the
integration base without the index: `fd1d394c`, or the later base the
implementation is integrated on. **After** is that same base plus the
index definition and the two-shape inspection, and nothing else. For
`marksSinceFromStore`, before is `fd1d394c`'s probe, not the `94aade3`
form. References to `94aade3` below name code that is unchanged at
`fd1d394c`.

- **I1. Schema inspection and install.**
  - **Fresh install.** An absent Store gets **exactly** the six objects,
    which are validated as the six-object shape before the install
    savepoint is released, and the Store then inspects as `intact`.
    Faults injected at the index DDL, and at the validation:
    - a local DDL failure, or an install that would end with only five
      objects, rolls all six back and is `defective`;
    - a mandatory failure (busy, I/O, full, corruption) rolls all six
      back and is rethrown;
    - a failure of the initial `RELEASE` whose unwind succeeds keeps the
      local or mandatory class;
    - a failed cleanup step (state probe, `ROLLBACK TO` or cleanup
      `RELEASE`) is `SessionMarkCleanupError`, and the Store reports
      `SessionMarkWriteError`.

    No partial schema is committed after any of these, including after
    the Store's containment of a failed cleanup.
  - **Five-object Store.** It inspects as `intact` and runs no DDL:
    `PRAGMA schema_version` is unchanged on a second open, and its marks
    are written and read as before.
  - **Six-object Store.** It inspects as `intact`.
  - **Defective shapes.** Each of these is `defective` with nothing
    changed: the index with other columns, `UNIQUE`, without or with
    another `WHERE`, under another name, or with any other extra object.
  - **Earlier inspection.** `94aade3`'s inspection on a six-object Store
    gives `defective`; the Store opens and records normally without
    marks.
  - **Mark writes on a six-object Store.** A duplicate subject is still
    refused only by the primary key, as at `94aade3`. The index adds no
    new uniqueness rejection. A mandatory storage failure injected during
    a mark write that maintains the index fails the whole write, as
    ADR-014 rule 3.2 requires.
- **I2. Hold 1, both directions.**
  - **Earlier Store, current build.** A Store created by `5d84e8b` and
    reopened by the candidate with the opt-in gets the six objects.
    `user_version` and the semantic classification check are unchanged.
    A connection open across the install behaves as hold 1 states.
  - **Six-object Store, frozen earlier writer.** The existing test
    `tests/session-mark-install-native.test.ts:817–883` is extended to a
    six-object Store. Each frozen version-compatible earlier writer
    (`5d84e8b` and `168b104d`) reopens a six-object Store and an unmarked
    control, and writes both. The test shows that:
    - both give the same results, ledger rows and Store content;
    - its focus writes invalidate exactly the marks they replace;
    - the six objects, including the index definition, the key and
      every mark its focus writes do not replace are unchanged by it;
    - the current build then reopens the Store with no DDL, the same
      schema generation and objects, `intact`, and records.
- **I3. Statement semantics.** For every statement and consumer in
  "Statement semantics", before and after:
  - **Plans.** Record `EXPLAIN QUERY PLAN` on 3.53.4. The index-eligible
    statements are expected to change plan, by design, to the partial
    index. Every other statement's plan must be unchanged.
  - **Ordered statement** (`MARKS_SQL`). The rows are byte-identical,
    in order: all columns including BLOB bytes, with multiplicity.
  - **Unordered statements, within their bound.** The complete row
    multisets are equal: all columns including BLOB bytes, with
    multiplicity. Row order is not compared, because it is plan order.
  - **Over the bound.** Compare the consumer's overflow outcome, never
    a truncated prefix: `unavailable` for the entry read, `limit` for
    `directAuthorMarks`, and a failed read for family statistics. Cover
    counts below, at and above each bound. `marksSinceFromStore` has no
    bound at `fd1d394c`, so it has no overflow case. Compare its complete
    multiset and its verdict at every count, including above 100,000
    marks in the range.
  - **Consumer outcomes.** Each consumer's results are equal: probe
    verdicts, entry answers, O2 ties, O3 witness access, reporter
    controls, statistics and Timeline direct history. That shows none of
    them depends on row order.
  - **Fixtures.** Use `4eb11f2c`'s fixtures and edge cases: exclusive
    and inclusive endpoints, disjoint and empty windows, a valid
    other-key mark skipped, a malformed other-key mark making only its ID
    `unknown`, unrelated rows absent, the exact upper endpoint flipping
    to `contrary`. Add a mark whose row was inserted after a mark with a
    higher `subject_id`.
  - `marksSinceFromStore` is compared like for like with `fd1d394c`
    without the index. That means one statement over every key, with no
    row cutoff, judged by `directHistory` and `compareFingerprints`.
    Include a valid other-key mark and a malformed other-key mark in the
    range. No key filter, cutoff or limit is reintroduced. The other
    statements keep their bounds. Concern `e1b19bf9` stays separate.
- **I4. Write cost and footprint.**
  - The capture write path (ledger insert and mark savepoint) p50, p95,
    p99 and maximum, before and after, with 0, 10,000 and 100,000
    existing marks.
  - The main file and WAL size, and the index's own pages (`dbstat`
    when available, otherwise `page_count` times `page_size`
    differences), after 10,000 and 100,000 marks with the capture role
    mix.
- **I5. Representative owner timings.** On real owners and the same
  driver: a roots page with 50 Sessions, a warm family Timeline with
  2,001, statistics, an entry answer and capture start components. Use
  `4eb11f2c`'s four cells and the hot stress cell, the same host, Bun
  and SQLite, arms alternating per cell. Report p50, p95, p99 and
  maximum, with the change. No threshold.
- **I6. Hot author unchanged.** Repeat the single full-range probe of a
  Session that owns all direct marks at 100,000, before and after, and
  report it. It must not be claimed as improved. It remains ARS-024 L6's
  limit.
- **I7. Backup paths: preservation, not authentication.** These checks
  show that a backup preserves the index and that a change after the
  manifest is detected. They do not show that the private definitions are
  the intended ones: that is the schema inspection's job when a Store is
  opened (I1).
  - The `learning-state-backup.py` round trip (closed and residual WAL)
    on a six-object Store restores the six objects unchanged. Its
    manifest schema hash differs from a five-object Store's once and not
    with rows.
  - A backup whose index was dropped or altered after its manifest is
    refused, without disclosure.
  - The manual `verify-ledger.py` passes identical six-object copies,
    fails when the two copies' index definitions differ, prints no
    private row, and keeps `integrity_check` `ok`. Two copies that
    share the same wrong definition pass it; the restored Store's
    inspection then reports `defective`.
  - Five-object backups behave exactly as at `94aade3`.
- **I8. Results and privacy.** V1–V43 and C1–C9 pass. `PRAGMA
  index_xinfo` shows only `session_id`, `subject_id` and the rowid. No
  message names a value.
- **I9. Native database untouched.** The native placement database is
  opened read-only, and its file bytes are unchanged across every run.

**Reconsider** if:
- any statement's row multiset or ordered result, any consumer's outcome,
  or a non-eligible statement's plan differs in I3;
- write cost or footprint in I4 is judged unacceptable by the
  requirements owner;
- the hot-author cost (I6) is not accepted: that needs a different
  remedy for a single Session's own history, and no cutoff;
- a later SQLite version stops using the partial index for these
  statements.

## References

- [ARS-024](../spec/ars-024-session-reference-registry.md) L1 and L6:
  measurements and the remaining limit.
- [ADR-014](adr-014-session-generations.md) section 2 and F3a holds 1
  and 3.
- [ADR-016](adr-016-owner-read-transaction-containment.md): the owned
  read, unchanged.
- Loom records in Action `e3d57090`:
  - evaluator result `4eb11f2c`;
  - critic QA `f2576dc3`, concerns `26e5ac6d` and `905fba3b`;
  - assessments `5545a993` and `7a9c33bb`, concerns `99416605` and
    `6ae3ee91`;
  - QA `7778b24d`, concern `258ad4d4`;
  - architect results `7c8cdbce` and `d63f3057`, and concern `e1b19bf9`.
