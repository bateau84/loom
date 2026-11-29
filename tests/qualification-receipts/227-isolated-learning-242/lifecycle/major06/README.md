# MAJOR-06: stable unfinished dispatch pages

The correction is published in [PR #263](https://github.com/bateau84/loom/pull/263) at [`76e5cea79a5cc3829400a613d57bdd7674a6954f`](https://github.com/bateau84/loom/commit/76e5cea79a5cc3829400a613d57bdd7674a6954f), tree `d129669313aa82d06b785581128067eaee42f569`. This evidence branch adds receipts without changing that candidate. [Source publication mapping](source-publication.json) records every changed blob and the matching local test tree.

## Defect and correction

At reviewed head `5a0a4017d3e32395431b2674130698cf5be3e1a7`, a newly uncertain dispatch consumed capacity in a newly selected page and displaced a participant whose cursor had already committed. The actual processing owner then rejected continuation with `Committed engineering participant is no longer established`.

A successful partial checkpoint now keeps its exact participation descriptor until all selected participant cursors reach their frozen boundaries. Later participation waits for the next page. Processing and progress inspection use the same rule. Parent evidence can still advance, the 64-entry page bound remains enforced, and every new increment must obtain current source grants. An unresolved-only snapshot can refresh to observe later settlement.

Legacy checkpoints have no dispatch continuation cursor. Their first modern page uses current settlement metadata, including previously unresolved dispatches that settled under the old runtime, while newly unresolved arrivals are deferred during that transition. Old reports, subjects and dispatch bindings are not rewritten. The correction reuses the existing Stage 3 and EvaluationStore architecture.

## Causal verification

| Check | Observed result |
| --- | --- |
| New paired-recovery regression on reviewed `5a0a4017` | Fails after 73 assertions, following successful real Python stopped backup/restore and byte-identity checks, with the missing committed participant error. |
| Final focused suite on the published candidate's identical tree | 20 tests passed, 0 failed, 673 assertions across five files. |
| Production typecheck | Passed. |
| Actual old-runtime fixtures on `5a0a4017` | 1 passed, 2 failed, 74 assertions. Both full legacy-64 cases fail; the earlier-unresolved-settlement case passes. |
| Same old-runtime fixtures on the correction | 3 passed, 0 failed, 143 assertions. This subset is included in the 20-test total. |

The final focused suite covers membership stability, current permission denial before hydration, later parent and settled-child work, unresolved-only settlement, cursor validation, real stopped paired recovery, and reopening old-runtime databases. It checks every eligible original exactly once, exclusion of uncertain evidence, immutable historical reports and retained original references.

The six portable SQLite images were produced through the real owners at `4121dc6a6f95fc6525f8552a0464799dc9227c84`, before dispatch pagination. Their [generator, manifest and hashes](../../../../fixtures/legacy-participant-pages/README.md) are committed in the source candidate. No checkpoint or settlement fields were hand-edited. The upgrade tests need no historical checkout or network in CI.

[Raw local results](local/) include the original red witness, final green output and the exact baseline test adapter. Failure logs are gzip-wrapped without changing their decoded bytes. The preceding draft fixture witness and adapter are retained separately under `local/legacy-fixtures-first-draft-*` and are not counted as final validation. The final adapter changes source/fixture paths only. Its absolute scratch paths identify the execution environment; the portable regression is the test in the candidate. Reviewer probes retain their executed source, with relative imports expecting sibling candidate, baseline and legacy checkouts. See the [targeted review](targeted-rereview.md) for their observations and limits.

## Final qualification and scope

See [final workflow evidence](final-ci/) for the eight workflows on the published head, their jobs, original decoded logs compressed without alteration, hashes and checkout identity. The [targeted review](targeted-rereview.md) is an informed review of this correction and adjacent continuation/recovery paths. It is not a cold review of the entire PR.

An existing old-format migration limit remains: a formerly unresolved ancestor can reveal enough hidden descendants before upgrade to put more than 64 entries in the order-zero prefix before saved participants. The reviewer reproduced that block on both the reviewed baseline and the correction. The bounded legacy transition here does not claim to resolve that separate case; it is documented in ARS-015 and tracked under the still-open #227.

Issue [#227](https://github.com/bateau84/loom/issues/227) remains open. Controlled installed responses establish mechanics, not genuine Evaluator reasoning. Production source/provider authority, inference activation and human acceptance remain separate obligations. This remediation does not merge the PR or activate production inference.
