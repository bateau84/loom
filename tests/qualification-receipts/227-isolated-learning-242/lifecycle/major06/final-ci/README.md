# PR #263 — MAJOR-06 final-head CI evidence

**All eight applicable workflows and all ten jobs passed for `76e5cea79a5cc3829400a613d57bdd7674a6954f`.** Final completion was observed at 2026-11-29 21:42:57 UTC. This directory records fresh execution evidence for the unfinished dispatch-page correction; it does not reuse the earlier `5a0a401` test counts.

## Source identity

- Published head: `76e5cea79a5cc3829400a613d57bdd7674a6954f`.
- Published tree: `d129669313aa82d06b785581128067eaee42f569`.
- Synthetic PR merge: `528d33ce470094f0a06e22b5055d6416cc96c916`, with the same complete tree as the published head.
- Merge parents: base `6261526830891e03d7ef651eb0f2e4f97fed0eb0` and the published head.
- Main CI, boot, question/compatibility and routing jobs checked the merge. Both learning jobs, historical evidence and Chromium checked the published head directly.

Every checkout SHA was read from the corresponding complete job log. The Git commit API metadata establishes merge/head tree equality. [source-map.json](source-map.json) maps all ten checkouts. [workflow-contract.json](workflow-contract.json) and the eight files in [workflows](workflows) preserve the exact published workflow definitions.

## Completed workflows

| Workflow | Run | Result |
| --- | --- | --- |
| Engineering history browser qualification | [46312578939](https://github.com/bateau84/loom/actions/runs/46312578939) | SUCCESS, attempt 1 |
| Installed historical engineering evidence | [46312578900](https://github.com/bateau84/loom/actions/runs/46312578900) | SUCCESS, attempt 1 |
| Installed V2 routing acceptance (local providers) | [46312578822](https://github.com/bateau84/loom/actions/runs/46312578822) | SUCCESS, attempt 1 |
| Installed question production-path qualification | [46312578959](https://github.com/bateau84/loom/actions/runs/46312578959) | SUCCESS, attempt 1 |
| Loom plugin CI | [46312578865](https://github.com/bateau84/loom/actions/runs/46312578865) | SUCCESS, attempt 1 |
| Installed OpenCode 2.4.2 unqualified routing guard | [46312578839](https://github.com/bateau84/loom/actions/runs/46312578839) | SUCCESS, attempt 1 |
| Installed OpenCode boot and trust regression | [46312578844](https://github.com/bateau84/loom/actions/runs/46312578844) | SUCCESS, attempt 1 |
| Installed Stage 3 and Stage 4 learning mechanics | [46312578808](https://github.com/bateau84/loom/actions/runs/46312578808) | SUCCESS, attempt 1 |

## Main CI

| Gate | Result |
| --- | --- |
| Production and external-fixture typechecks | Both passed |
| Core tests | 438 passed; 0 failed; 0 skipped |
| Native tests | 1,344 passed across 128 files; 29,058 assertions; 0 failed |
| Python tests | 397 passed |
| Real Code Mode search | 11 passed; 485 assertions |
| Production build and portable old prerequisite | Passed |
| Review counterchecks | Three mutants and two reverse-fix controls caught |

The native log explicitly shows all six new regression cases passing:

- actual pre-pagination participant checkpoint continues after upgrade: settled-before-upgrade [85.26ms]
- actual pre-pagination participant checkpoint continues after upgrade: full-partial [840.50ms]
- actual pre-pagination participant checkpoint continues after upgrade: full-complete [379.91ms]
- paired stopped recovery finishes a partial participant page despite later uncertain dispatches [1270.51ms]
- an unfinished full dispatch page keeps its membership and current grants while later participation waits [849.90ms]
- a checkpoint containing only unresolved participation observes its later settlement [29.15ms]

The existing 24,000-record trajectory performance test also passed. Its Bun total test duration was 2,884.71 ms; this is not a separate audit of the internal timing measurement.

## Installed learning on OpenCode 2.4.2

| Qualification | Check results |
| --- | --- |
| Stage 3 | 11/11 PASS |
| Stage 4 preparation | 12/12 PASS |
| Restricted execution | 12/12 PASS |
| Retrospective execution | 21/21 PASS |
| S5 publication/readback | 15/15 PASS |
| Ordinary Session increments | 5/5 PASS |
| Conservative raw-child purpose control | 5/5 PASS |
| Combined isolated-learning journey | 15/15 PASS |
| **Total check statuses** | **96/96 PASS** |

The conservative raw-child report deliberately remains `UNQUALIFIED` while its five checks pass. It proves conservative handling of unknown child purpose. The combined isolated-learning journey passes 15/15 using the new packed plugin and unmodified OpenCode 2.4.2. It covers native owned participation, standalone learning, frozen recovery, grants, restart, cancellation and S5 mechanics. It is not an installed-host 64-participant load test; the new high-capacity and legacy-page regressions run in the native owner suite.

Chromium passes 28 history fixtures / 352 checks plus the 13-fixture Session journey, including five selected original reads. Historical evidence passes 23/23.

## Retained evidence and limits

[results.json](results.json) contains the exact counts, executed regression names, workflow/job/step results, artifact URLs and qualification limits. The [metadata](metadata) directory retains all eight final run/job API responses, initial/final run lists, and head/merge commit responses. [observations.json](observations.json) preserves the polling observations. [logs](logs) contains the complete decoded logs for all ten jobs, compressed with gzip timestamp zero. [manifest.json](manifest.json) hashes every file in this directory except itself, including both compressed and decoded hashes for the logs.

This is CI execution/log inspection, not an independent implementation review or a local re-execution of the suites. No uploaded artifact ZIP bytes were downloaded or audited. API JSON and logs are connector-decoded text, not signed attestations or original HTTP response bytes.

Some conservative product qualifications remain intentionally incomplete even when their workflow gates pass: raw-child purpose and native review/learning qualification are `UNQUALIFIED`; QA-B source-only reports are `UNPROVEN` with source qualification `PASS`; routing acceptance remains `UNPROVEN`, and request-local routing mechanics pass while live routing remains `BLOCKED`. Controlled providers do not prove genuine Evaluator reasoning or real provider/account authority. Production inference remains disconnected, and issue #227 remains open.

All current-host and learning qualification uses OpenCode 2.4.2. The boot workflow separately runs a version-bound legacy recovery inspection using OpenCode 2.2.6. GitHub Actions Node 20 deprecation and routine Node API warnings are retained in the logs; no related gate failed.
