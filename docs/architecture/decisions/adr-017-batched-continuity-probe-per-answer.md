---
type: Architectural Decision
title: ADR-017 — Answer all of one answer's continuity checks with one exact batched probe in the same snapshot, and leave the mark schema unchanged
description: "Remedy for ARS-024 L6. Today every Session an answer names runs its own intervening-mark probe, and each probe walks every ledger-subject mark since its baseline, so a 50-Session page at 100,000 marks spends about 1.2 s in issueAnswer (assessment 5545a993, concern 99416605). The registry now collects the probes an answer needs and, when there are two or more and the snapshot offers a batch form, runs one statement whose rows are exactly the union of the per-Session probes' rows, then evaluates each Session exactly as before. Any failure falls back to today's per-Session probes. Single-Session answers, including capture, are unchanged. No schema change, index, cache beyond the call, cutoff, cap, new read, retention or grant. A partial index stays the named next step if the remaining capture cost is not accepted, with its compatibility proof listed."
tags: [architecture, sqlite, performance, sessions, history, dashboard]
timestamp: 2026-12-18T00:00:00Z
---

**Status:** Proposed. Architect ruling for Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5`, against `94aade3`. Not
implemented. It realizes the remedy that
[ARS-024](../spec/ars-024-session-reference-registry.md) L6 and its
Confirmation reserve, and amends ARS-024 sections 3 and 13 and
[ADR-016](adr-016-owner-read-transaction-containment.md) "Calls bound to the
transaction". Whether the remaining cost is acceptable for release is the
requirements owner's decision (concern `99416605`); this record sets no
latency budget.

## Decision

**One probe statement per answer instead of one per Session, with
identical results.**

1. **The registry collects before it decides.** In `issueAnswer` step 3,
   before any transition is decided, the registry finds the IDs whose
   continuity comparison (ARS-024 section 4) reaches the intervening-mark
   check. These are the IDs with no `mismatch` read, an existing generation
   list, a last generation whose creation time equals the read's, a known
   baseline, and a current fingerprint that is null or not `different`.
   Each such ID gives one request `{ id, baseline, hPre }`, built exactly
   as today's per-ID call: a copy of the baseline and the representative
   read's `hPre`. Registry state does not change during step 3, so the set
   and the requests are the same whether the probes run together or one by
   one.
2. **One batched call when it can help.** The registry makes one batched
   call only when there are at least two requests and the supplied
   `marksSince` carries a batch form `many`. It then uses that answer for
   every request. In every other case it calls `marksSince` per ID exactly
   as today: one request, no batch form, or a batch call that throws or
   returns anything but one recognized result (`contrary`, `clear` or
   `unknown`) for each request and nothing else. A per-ID throw or an
   unrecognized result is `unknown`, as today.
3. **The bridge's batch form** (`src/roots-source-bridge.ts`) runs one
   statement inside the same active owned read as the per-ID probe and
   under the same rule: outside its `decide` call it throws a `RangeError`
   and runs nothing (ADR-016).
   - **Rows.** The rows it returns to JavaScript are **exactly the union**
     of the rows that the per-ID statement (`MARKS_SQL`) returns for those
     requests. That excludes every row of another Session and every row
     outside its own Session's window `(baseline.hw, hPre]`. Each Session's
     rows keep `subject_id` order.
   - **Evaluation.** Each request is evaluated by today's per-ID code on
     its own rows: `directHistory` under the baseline's key, then the
     contrary check with `compareFingerprints`.
   - **Failure.** A statement failure throws, and the registry then runs
     the per-ID path.
4. **Nothing else changes.** No schema object, index, trigger, cache that
   outlives the call, scan bound, capacity cap, extra table read, retained
   value or grant is added. The per-ID statement text, every transition,
   every window and every wire body stay as they are.
5. **The other probe implementation is not changed.**
   `marksSinceFromStore` (`src/session-reference-marks.ts:156–173`, used by
   O3 witness access and the fresh reporter controls) gets no batch form,
   so those answers keep today's per-ID behavior. Its divergence from
   ARS-024 section 3 is a separate finding (Consequences).

**One normal example.** At 100,000 marks, a roots page names 50 Sessions
whose generations are all current. Today the registry runs 50 statements,
and each walks every ledger-subject mark since its own baseline. With this
decision it runs one statement. That statement walks the widest of the 50
windows once and returns only the requested Sessions' direct author marks
inside their own windows. Each Session's result, handle and transition are
the same as today.

**Expected effect (estimate, not measured).** In `5545a993` the page cost
is close to the sum of the 50 probes: 49 × 25.5 ms + 50.7 ms ≈ 1.30 s
against the measured 1.24 s p50. After the change it should be about one
widest walk plus the evaluation of the returned rows. From the same cells,
that is roughly 26–55 ms at 100,000 marks and 3–6 ms at 10,000. The
before-and-after run in Confirmation decides this.

**Remaining cost.** An answer with one probe gains nothing. Capture is
such an answer: its start components were 65 ms (one writer) and 31 ms
(21 writers) p50 at 100,000 marks (`99416605`). A batched answer still
grows with the widest window. Both stay for the requirements owner to
judge, with option B below as the named next step.

## Satisfies

This decision changes no observable result. It keeps, unchanged, what
[ARS-024](../spec/ars-024-session-reference-registry.md) satisfies: BR-013,
BR-012 and OC-003 (never transfer), ARS-022 P1, and the BR owner's X1–X3
rulings, including X2's "no visit cutoff and no capacity cutoff". It
answers concern `99416605` and critic QA `7778b24d`'s requirement that L6
receive a remedy that preserves results and adds no cutoff.

## Depends on

- [ARS-024](../spec/ars-024-session-reference-registry.md) sections 3, 4,
  5, 12 (L6) and 13: the intervening-mark check, the continuity
  comparison, `issueAnswer`, and the `marksSince` interface.
- [ADR-016](adr-016-owner-read-transaction-containment.md): the owned read
  that binds every probe to its `decide` call.
- [ADR-014](adr-014-session-generations.md): the mark table, its exact
  schema inspection, and F3a integration hold 1.

## Problem

The intervening-mark check asks whether a direct ledger author mark of the
Session, under the baseline's key, with another fingerprint, exists in
`(cmpHw, hPre]` (ARS-024 section 3). The table's only index is its
primary key `(subject, subject_id, role)`. So each check walks every
ledger-subject mark in its window, of every Session and role, and filters
row by row (`EXPLAIN QUERY PLAN` on the product's SQLite 3.53.4:
`SEARCH session_lifetime_mark USING INDEX
sqlite_autoindex_session_lifetime_mark_1 (subject=? AND subject_id>? AND
subject_id<?)`, assessment `5545a993`).

Measured at `31ab45d` on stock 2.6.1 (`25c545e4`), in an isolated host
with a real gated core, a native-created roots page and synthetic ledgers
(`5545a993`; 110 samples per cell, nearest-rank p50, values in ms):

| Marks, writers | Probe alone | Capture start components | Roots page (50 Sessions) |
| --- | --- | --- | --- |
| 10,000, one | 5.652 | 6.359 | 110.710 |
| 10,000, 21 | 2.125 | 3.763 | 112.676 |
| 100,000, one | 50.708 | 65.379 | 1,244.418 |
| 100,000, 21 | 25.489 | 31.252 | 1,209.648 |

At 100,000 marks the synchronous `issueAnswer` was 1,236 and 1,201 ms of
the page (`99416605`). The page cost is almost entirely the 50 walks of
the shared mark range. Every probe walks it again, whether or not its
Session wrote anything there.

## Decision drivers

- **Exact results**, in every state the probe can see: the same
  `contrary`, `clear` or `unknown` per request; malformed, ambiguous and
  other-key marks handled as `directHistory` handles them; refusal of a
  foreign, leaked or unknown transaction before any statement; V1–V43 and
  C1–C9.
- **No cutoff and no cap** (X2, ARS-024 section 3), and no change to the
  meaning of `unknown`.
- **No broader read, no new retention, no new grant**: the same table, the
  same snapshot, the same columns, and no rows beyond those today's
  probes return.
- **No schema change if a remedy without one is effective** (brief); a
  schema change must name its compatibility proof.
- **Privacy** (I5, OC-003): fingerprints stay in owner memory for the
  call; fixed error messages.
- **No invented product threshold**: effects are reported, not judged
  against a budget.

## Options and comparison

| Option | Mechanism | Results | Effect | Price | Verdict |
| --- | --- | --- | --- | --- | --- |
| **A. One batched probe per answer (chosen)** | Collect the answer's probe requests, run one statement whose rows are the union of the per-ID rows, and evaluate each request with today's code | Identical: the same rows per request in one snapshot, the same evaluation, and a per-ID fallback on any failure | Removes the per-Session repetition that makes up the page cost. Capture (one probe) is unchanged | Registry step 3 is split into collect and decide. `MarksSince` gains an optional batch form. There is a second statement shape, and on a fault the work can double | **Chosen**: effective for the confirmed cost, with no schema change |
| B. Partial index on `(session_id, subject_id) WHERE subject = 'ledger' AND role = 'author' AND kind = 'direct'` | SQLite walks only the requesting Session's direct author marks | Identical: an access path never changes a result; the predicate is the probe's own | Also cuts capture's dependence on other Sessions' activity (the 21-writer cells). It still grows with the Session's own marks since its baseline | A sixth schema object with the compatibility proof below, one index insert per direct author mark, file growth | **Kept as the next step** if the requirements owner does not accept capture's remaining cost, or longer histories appear |
| C. Per-generation scan frontier | Remember the highest `hPre` probed `clear`, and scan only newer marks next time | Exact only if no qualifying mark at or below the frontier is added later, changed, removed or malformed. Nothing enforces that: the table has no update or delete guard, and a restore replaces the file | Removes repeated-probe growth, capture included | New per-generation state, and enforcing the invariant would need triggers (a schema change) | Rejected: it does not preserve exact results in states the full probe handles |
| D. Find candidate marks through `ledger(session_id, seq)` | Use the ledger's Session index, then look up each `(ledger, seq, author)` mark by primary key | Exact only while each mark's `session_id` equals its ledger row's. The writer checks that once (`src/session-lifetime-marks.ts:359–364`), and the ledger has update triggers (`src/semantic-reader.ts:30`) | Large | Reads a second table | Rejected: a broader read, and its results depend on an invariant nothing enforces |
| E. In-call cache of every Session's marks after the first probe | Load every direct author mark in the range once per `decide`, and answer later probes from memory | Identical within the snapshot | Large for pages; it doubles the cost of a single probe used first | Materializes other Sessions' fingerprints | Rejected: a broader read into memory |
| F. A size bound, or evaluation in an SQL aggregate | Stop at N rows, or compute `EXISTS (fp <> ?)` in SQL | A bound changes results by history size. An aggregate re-implements `directHistory`'s malformed, uniqueness and key rules in a second language and drops the constant-time comparison | Large | — | Rejected: X2 and section 3 for the bound; result and privacy risk for the aggregate |

**Why A over B now.** Both preserve results. A needs no persistent change
and is fully reversible, and it removes the cost that was confirmed as
material (the page). B is the better long-run access path, but it buys its
extra effect, on single-probe answers, with a schema change and its proof.
The brief prefers no schema change when a remedy without one is effective,
and A is. If both are adopted later, A remains harmless: it still turns N
statements into one.

**Compatibility proof that B would need.** B changes the private schema.
It does not migrate released data, because no released build creates the
mark tables: `main` at `5d84e8b` has no `session_lifetime_mark`, and only
the qualification-only `{ sessionMarks: "install" }` opt-in installs them
(`src/session-lifetime-marks.ts:5–8`). Its proof must still show:
1. **Fresh install.** A Store with no private objects gets all six
   objects, all or nothing, and inspects as `intact` (the ADR-014 hold 1
   reopen proof of a `5d84e8b` Store, rerun with the index).
2. **Earlier qualification Stores.** A Store with today's five objects
   inspects as `defective`. Tracking stays off, nothing is created,
   repaired or deleted, and the Store opens and records as before.
3. **Earlier qualification builds.** Such a build opening a six-object
   Store sees a stray object, so the Store is `defective` and tracking is
   off. There is no new refusal of the Store. ADR-014's accepted boundary
   of no downgrade support is unchanged.
4. **Offline mirrors.** Every verifier that copies the definitions
   includes the index: the backup and manual-restore checks of hold 3, and
   the read-only schema check in `src/retained-timeline.ts`.
5. **Same rows.** Each probe returns the same rows as the full scan
   (reference comparison). `EXPLAIN QUERY PLAN` names the partial index.
6. **Write and size cost.** Capture write path p50, p95 and p99, and file
   size per 100,000 marks, before and after.
7. **Privacy.** The index holds `session_id` and `subject_id` only; it is
   not a covering index, so no fingerprint or key is copied.

## Consequences

**Positive.**
- A page, a family Timeline, statistics, the entry answer and any other
  answer with several probes walk the shared mark range once.
- No persistent change, so nothing to migrate or roll back on disk.

**Negative.**
- ARS-024 section 13's stable interface changes. `MarksSince` gains an
  optional batch form, and `issueAnswer`'s step 3 becomes collect, then
  decide. Callers pass the same `marksSince` value and need no change.
- The bridge has a second statement shape, which needs its own query-plan
  check.
- On a batch failure the per-ID path runs as well, so a faulty answer can
  cost up to twice today's work.
- Capture and other single-probe answers keep today's cost (Remaining
  cost).

**Neutral.**
- The call holds exactly the mark rows today's probes read, together
  instead of one probe at a time, and drops them when the call ends.
- The statement binds at most `SNAPSHOT_IDS` (50,
  `src/placement-admission.ts:11`) requests. That stays within SQLite's
  host-parameter limit, so it adds no failure mode of its own.

**Separate finding (route to the F4 owner; not changed here).**
`marksSinceFromStore` is a second realization of section 3 with different
rules:
- it reads at most 100,001 rows and answers `unknown` above 100,000
  (`src/session-reference-marks.ts:161–163`), a size cutoff of the kind
  L6 and X2 rule out;
- it filters `key_id` in SQL, so a malformed or duplicate mark under
  another key does not make it `unknown`;
- it compares fingerprints with `Buffer.equals` (`:168`) rather than the
  constant-time `compareFingerprints`.

Making it conform changes O3 and reporter results at those edges. That
needs its own decision and tests. It is not a side effect of this remedy.

## Confirmation

**Comparable before-and-after evidence.** One run, one machine, the same
driver as `5545a993` (probe `c311f5b3…`), changed only to record per-ID
probe results and issue outcomes:
- Before is `94aade3`. After is `94aade3` plus this remedy and nothing
  else.
- Stock 2.6.1 `25c545e4`, Bun 1.4.4, SDK 2.4.2, SQLite 3.53.4, a private
  tmpfs WAL file, as in `5545a993`.
- The same four cells (10,000 and 100,000 marks; one writer and 21
  writers), the same mark mix (per 10 marks: 4 direct author, 2 copied
  author, 2 selection, 1 `ref:question_id`, 1 reported-child), the same
  50-Session page, the same warm-ups (5, 5 and 3) and 110 nearest-rank
  samples.
- Before and after alternate cell by cell, so machine drift falls on
  both.
- Reported values: page, `issueAnswer`, the per-ID probe alone, the batch
  statement alone, and the capture start components, each at p50, p95,
  p99 and maximum, together with the before-to-after change.
- No pass or fail threshold. The requirements owner judges the result.

**Equivalence (must pass).**
- **E1.** For every answer in the run, each requested ID's probe result,
  each `IssueOutcome` (transition, handle, `g`, `superseded`) and
  `size()` are identical before and after. The run includes
  `5545a993`'s flipped-contrary and restored-clear cases.
- **E2.** With scripted rows: a malformed qualifying mark (wrong `fp`
  length, a non-integer `subject_id`) or a duplicate `subject_id` inside
  one ID's window makes that ID `unknown` and no other. The same mark
  outside the window, or under another requested ID, changes nothing.
  Rows of a Session that was not requested never reach evaluation. A
  mark at `baseline.hw` is excluded and one at `hPre` is included. An
  empty window gives `clear`. Another key's marks count for uniqueness
  only.
- **E3.** A batch that throws, or returns a missing, extra or
  unrecognized result, leads to the per-ID path, whose results equal
  `94aade3`'s.
- **E4.** `many` called outside its `decide` throws a `RangeError` and
  runs no statement. A foreign, leaked or unknown transaction is refused
  before `run`, with zero statements (ADR-016's outcome table unchanged).
- **E5.** A single-request answer runs the per-ID statement unchanged.
  The capture statement trace (SQL text and bound parameters, in order)
  is byte-identical to `94aade3`'s.
- **E6.** V1–V43 pass on the pure model (unchanged). The vectors also
  run on the production registry with and without a batch form. C1–C9
  pass. Mutants that drop the lower bound, drop one request, swap two
  requests' baselines or ignore a batch failure are each killed.
- **E7.** No ID, fingerprint, key or slug appears in an error or log
  (C9 scanner).
- **Plan.** `EXPLAIN QUERY PLAN` of the batch statement on 3.53.4 shows
  one range walk of the mark primary key over the widest window as the
  outer loop, not one walk per request.

**Reconsider** if:
- the requirements owner does not accept capture's or a page's remaining
  cost: adopt B with its compatibility proof;
- owner lifetimes with far more than 100,000 marks are observed;
- SQLite will not plan the batch statement as one walk;
- the BR owner relaxes X2, which would reopen C or F.

## References

- [ARS-024](../spec/ars-024-session-reference-registry.md) L1, L6 and
  Confirmation: measurements and the reserved remedy.
- [ADR-016](adr-016-owner-read-transaction-containment.md): the owned
  read and the `marksSince` binding.
- Loom records in Action `e3d57090`: assessments `7a9c33bb` and
  `5545a993`; concerns `6ae3ee91` and `99416605`; critic QA `7778b24d`
  and minor concern `258ad4d4`; architect result `7c8cdbce`.
