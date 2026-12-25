---
type: Qualification Report
title: "Incremental history retrieval at 50k, 250k and 1M records"
description: "Dashboard route latency, engineering-history callbacks and correctness checks on the reconstructed projection."
tags: [history, performance, dashboard, sqlite]
timestamp: 2026-12-25T00:00:00Z
---

# Incremental history retrieval

## Follow-up qualification at 438c37c

**Cold-reader target met on indexed fixtures. Family target partially met.**
Five separate Bun 1.4.2 processes each opened all three previously generated
SQLite fixtures after the incremental upgrade. The table shows median
milliseconds across the five runs with no competing qualification job.
Cold means a new Loom reader with an existing projection. OS caches were
left intact. Family includes all progress requests up to the first complete
report. Other entries use the median of the per-run page measurements
described below. All 15 size runs passed their count and paging checks.

| Operation | Target | 50k | 250k | 1M |
| --- | ---: | ---: | ---: | ---: |
| First timeline | 250 | 16.3 | 9.1 | 15.4 |
| Warm timeline | 100 | 8.9 | 7.1 | 6.2 |
| Next timeline | 100 | 5.9 | 7.1 | 6.4 |
| Oldest date | 250 | 1.5 | 1.2 | 1.1 |
| Revision 1 timeline | 250 | 8.6 | 18.5 | 16.1 |
| First family report | 500 | 130 | 727 | 1,065 |
| Dispatch page | 250 | 0.9 | 1.1 | 1.5 |
| Revision 1 ledger | 100 | 8.1 | 19.7 | 17.7 |

The slowest isolated first timeline took 40.5 ms. Family ranges were
108–206, 495–948 and 872–1,195 ms. In five additional runs overlapping
other work, one 250k cold read reached 270 ms and a 1M family report
reached 2,738 ms. These observations establish no latency guarantee.
An instrumented 1M run spent about 120 ms on inventory, 227 ms on
membership and grouped counts and 411 ms on dispatch-bearing members.
The large synthetic workload exercises 25,000 unconfirmed attempts.
Native outcomes still require current evidence. The 53-attempt test compares
the original and indexed totals and outcomes across multiple blocks.

The added prefix and dispatch backfill on the existing Stores took 0.92,
3.56 and 12.08 seconds in direct 512-row transactions. The longest observed
transaction was 152 ms. An experimental single index build took 5.1 s
holding the writer slot at 1M and was discarded. The worker yields between
batches. Installed worker throughput and live write contention remain
unqualified. A fresh 50k build passed separately. Before backfill completes,
after invalidation, with classified history or for older grants, the original
verification cost can still apply.

Type checking and 444 core tests passed. With the scale flag enabled, the
focused native run passed 493 tests, skipped 264 runtime-gated cases and
reported 11 TODOs with zero failures. The three dispatch suites repeated
on Bun 1.4.4 passed 454 tests with zero skips, 11 TODOs and zero failures.
The suites overlap. The connected-history fixture took 14.2 seconds overall
with 10.39 seconds in 68 callbacks. No installed OpenCode profile was used.

For a fresh build, use the scale command below. To repeat the reader-only
measurement, retain each disposable Store after seeding and create a fresh
listener in each process, with the same simulated native inventory. Run the
following additional checks on Bun 1.4.2, then the last command on 1.4.4.

```bash
LOOM_TEST_HISTORY_SCALE=1 bun test --timeout 300000 tests/{history-prefix,command-center-routes,all-sessions-page,dashboard-listener,initiative-ledger,cross-project-history,engineering-history*,connected-history-owners,review-requests,objective,family-*,dispatch-*,ars023-dispatch-lifecycle}-native.test.ts
bun test tests/{ars023-dispatch-lifecycle,dispatch-recipient-lookup,dispatch-recipient}-native.test.ts
```

## Baseline at 6538184

**Partial performance qualification.** The [read model](../design/ard-023-incremental-history-read-model.md)
was reconstructed on 5f9c1ca and tested through 6538184. These are new
measurements. The lost local commit is not part of this branch.

## Method

Bun 1.4.2 on Linux, file-backed SQLite, actual catalog handlers and simulated
OpenCode inventory. Each fixture has one root, two additional family members
without recorded activity and 2,000 or 10,000 descendants with records.
Each has 24 saved revisions. Synthetic evidence includes claims, skills,
tool observations and one dispatch attempt per 40 records. The large-scale
attempts lack native confirmation. A separate 53-attempt test exercises
new and resumed dispatches, abortion, failure, elapsed time and drill-down.

The scale test builds the projection directly in batches. The final route
run reused those SQLite files after backfill, opening a new reader for
each size. A separate fresh 50k run exercised the committed test end to end.
During an earlier 1M attempt, the builder was still running. The original
reader returned an empty first window for the sparse date filter. That
attempt failed the one-page assertion and is excluded from indexed results.

## Dashboard route timings

Milliseconds from invocation to response. Cold and family are single
observations. Family includes every progress request. Warm and next-page
figures are the upper middle of ten samples. Filters, ledger and dispatch
use the middle of five. The oldest date matches one fact. Revision 1
returns 100 facts. The dispatch and ledger reads use a completed report.

| Operation | Target | 50k | 250k | 1M |
| --- | ---: | ---: | ---: | ---: |
| First timeline on a new reader | 250 | 319 | 1,475 | 6,491 |
| Warm timeline | 100 | 6.3 | 7.1 | 5.0 |
| Next timeline | 100 | 7.5 | 5.3 | 3.9 |
| Oldest date | 250 | 1.4 | 1.3 | 1.5 |
| Revision 1 timeline | 250 | 3.7 | 10.5 | 31.9 |
| First family report | 500 | 435 | 1,473 | 3,837 |
| Dispatch page | 250 | 1.0 | 2.7 | 1.4 |
| Revision 1 ledger | 100 | 6.3 | 13.7 | 12.3 |

The three indexed runs passed 153 assertions. First reads retain the
whole-ledger semantic classification check. Family reports enumerate
members, hydrate dispatch evidence and resolve attempts before paging.
These paths exceed the targets at large scale. The separate fresh 50k
run measured 188 ms cold and 197 ms for the family, illustrating the
variability. The single measurements cannot establish a tail guarantee.

Direct initial builds took 6.0 s, 31.8 s and 311.7 s respectively under
varying concurrent load. Each dataset was generated independently. The
fixture construction and indexing started before the final change to
normalize unused aggregate fields. Both representations are read by the
same grouping code. The fresh 50k run used the final writer and took 3.5 s
to index. These times exclude fixture generation. The live worker uses
adaptive batches and yields to other writers. Its installed throughput
and effect on concurrent writes remain unmeasured.

## Engineering history

The 24k-record connected fixture completed in 12.2 s including setup and
assertions. Its 68 registered callbacks took 9.27 s in the final suite and
8.71 s in the earlier focused run. The previous callback baseline was
approximately 255 s. The 394 s observation was a full test duration.

| Callback | Count | Median ms | Maximum ms |
| --- | ---: | ---: | ---: |
| Discovery | 1 | 1,517 | 1,517 |
| Record pages | 26 | 72 | 957 |
| Objective | 1 | 83 | 83 |
| Owner groups | 8 | 66 | 69 |
| Relationships | 2 | 112 | 153 |
| Owner details | 29 | 95 | 247 |
| Fresh boundary | 1 | 1,003 | 1,003 |

The repeated page medians meet 250 ms. Record-page peaks, discovery
and fresh-boundary construction still exceed it.

## Validation and reproduction

Type checking passed. All 444 core tests passed. The focused native run
passed 290 tests across 20 files with 7,098 assertions. The only skipped
case, a 49,135-record walk across 2,400 contributors, passed when enabled
separately. Tests include both listener start orders, indexed dispatch
outcomes, worker catch-up, partial coverage, rollback, mutation and rebuild.
The complete repository native suite and an installed OpenCode profile
were outside this run. Browser rendering and network latency are excluded.

Run from the repository root with Bun 1.4.2. The scale run needs temporary
disk space for the SQLite fixtures.

```bash
bun run typecheck
bun run test:core
LOOM_HISTORY_MEASURE_DIR=/tmp/loom-history-evidence bun test --timeout 180000 tests/{command-center-routes,all-sessions-page,dashboard-listener,initiative-ledger,cross-project-history,engineering-history*,connected-history-owners,review-requests,objective,family-*}-native.test.ts
LOOM_TEST_HISTORY_SCALE=1 bun test --timeout 240000 tests/initiative-ledger-native.test.ts
LOOM_TEST_HISTORY_MODEL_SCALE=1 bun test tests/history-read-model-scale-native.test.ts
```
