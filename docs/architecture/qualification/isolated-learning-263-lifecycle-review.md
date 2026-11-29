---
type: Qualification Report
title: "Independent review of Session learning lifecycle corrections"
description: "Informed independent assessment of MAJOR-04, MAJOR-05 and retained source authorization at the exact corrected implementation."
tags: [loom, learning, qualification, review, recovery]
timestamp: 2026-11-29T00:00:00Z
---

The independent review below is retained from the exact implementation source
`9cdb665081891107a3743ea95ff10276700e90d4`, published with identical tree as
`e7b5d7949f24a2648ea6bb90d36184ea7a61d3dd`. Its original report, scratch probes,
red/green logs and stopped fixtures are in
[`major45-review.tar.gz`](../../../tests/qualification-receipts/227-isolated-learning-242/lifecycle/bundles/major45-review.tar.gz).
Evidence file names below are paths inside that archive's `major45-review/`
directory; only their Markdown link presentation has been changed here.
The archive manifest records per-file hashes. The original report SHA256 is
`675f8e5cf539390ac87ae5d3b277ffa03daf5adb56687aac53cb7be73d4780dd`.

The [coordinator's correction report](isolated-learning-263-lifecycle-corrections.md)
records the separately owned installed-host and CI gates. This assessment retains
its actual source pin and its stated scope.

# PR263 MAJOR04/05 — independent combined review

## Verdict and source pin

**PASS within the reviewed implementation scope at `9cdb665081891107a3743ea95ff10276700e90d4`. No remaining acceptance blocker was found in the examined MAJOR04/05 paths or their interactions with the earlier accepted boundaries.** The final retained-context permission-planning variant was independently reproduced at its predecessor and now passes, including reused dispatch identities, SQLite restart, and denied retained sources on frozen recovery. The earlier defect was overblocking, not evidence of unauthorized disclosure. Installed-host qualification, the final packed run, and CI remain separate gates owned by the coordinator.

This is an **informed follow-up review**, not a cold first review. The implementation coordinator supplied the original MAJOR04/05 findings and prior accepted findings. The reviewer independently inspected actual owners/callers, challenged the proposed corrections, authored separate scratch probes, and executed the recorded checks in a detached checkout.

| Item | Exact identity |
| --- | --- |
| Repository | `bateau84/loom`, PR263 |
| Supplied baseline | `c2be56683027bec8985a1e4b8017768779febf7e` |
| Supplied main reference | `6261526830891e03d7ef651eb0f2e4f97fed0eb0` |
| Final assessed revision | `9cdb665081891107a3743ea95ff10276700e90d4` |
| Earlier combined regression/restore revision | `9a03fedbf4e374ad57d3e1f7e045d1dc1ef572c2` |
| Detached reviewer checkout | `/workspace/scratch/572b2285fa71/loom-review-45` |
| Runtime | Bun 1.4.2; repository dependency OpenCode 2.4.2 |
| Review evidence | `/workspace/scratch/572b2285fa71/qualification/major45-review` |

The accepted architecture remains a standalone parentless learning Session plus fixed-purpose native engineering dispatch. This review does not redesign it. The reviewer changed no production files or committed repository tests. Scratch probes, their stopped databases, and this report are review artifacts.

## Findings and disposition

### MAJOR04 — empty participant interval never commits its cursor

The baseline could advance an empty child's participant cursor while examining zero originals. After the parent consumed a one-source quantum, `runIncrement` mistook that participant-only movement for no progress. The successful cursor remained behind, so repeated idle opportunities remained pending.

The correction at `31f89d6acc218670aa7d9e3843fa3e74fb6309f1` adds participant-from/through equality to the no-progress guard. A changed cursor follows the existing frozen member/checkpoint/publication path with zero invented originals. Only successful publication commits it.

**Disposition: passing.** The independent probe cancels after the empty member checkpoint, verifies the successful head stays unchanged, adds a later denied child, reopens SQLite, and resumes the same frozen batch without requesting that later grant. It asserts zero new/excluded/examined evidence, exact cursor movement, old report immutability, and a subsequent fresh denial before source hydration. Isolated evidence: `major04-independent.log`. The same probe passes at the combined revision.

### MAJOR05 — lifetime dispatches consume current capacity

The baseline collected lifetime dispatches into a 64-entry snapshot. After 64 completed child intervals, later work could fail even though earlier intervals had already been processed. Progress itself could throw before displaying a saved report or a useful block reason. Related 256-entry scans also treated recipient history as current capacity.

The corrected automatic continuation uses a bounded page and a persisted settlement-order/position cursor. A page retires only after its exact participant cursors complete and publish. Frozen retry retains the original page. Descendant availability incorporates ancestor settlement; required ancestor descriptors remain as already-covered context when a large subtree spans pages. Explicit manual subjects retain their 64-entry bound and apply historical cutoffs before counting capacity.

**Disposition: passing for executed core scenarios.** The independent probe delays one parent with 70 settled descendants while 70 later siblings settle and drain first. After parent settlement and SQLite reopen, all nested originals drain once across bounded pages. Reusing the parent and child keeps distinct attempt identities and excludes an off-route original between attempts. All old reports remain equal. An early recorded-completion subject also excludes 66 later dispatches. The same cutoff failed before the fix: `major05-cutoff-before.log`.

The owner replaced recurring lifetime selections with indexed direct-root/current-unresolved/incoming-attempt predicates and exact interval/frontier queries. The reviewer challenged the first query plan, then checked the corrected Bun SQLite plan. See `draft-query-plan.json` and `draft-indexed-query-plan.json`. These support bounded decoded selections and indexed pruning of retired roots; they do **not** establish constant total query time for a large current descendant tree or settlement-order tie cohort.

### Retired originals remain authorization inputs

Retiring a dispatch page must not retire a retained concern's grant. The old lifetime roster had implicitly kept that Session in the authorization set. The root correction at `79d6b7b19ad71ace13dacbf27ba17d3ef8e0fc18` adds the exact metadata-only union of previous successful and unfinished/frozen increment dependencies to processing authorization. It checks grants before prior report/original hydration, rechecks disclosure stamps after asynchronous permission calls, and repeats authorization before publication.

**Disposition: passing.** An independent 70-later-child fixture retires every page, then denies an old retained child on fresh processing and after frozen restart. Both denials precede `sources.resolve` and `history.report`. Revocation at final publication leaves the successful cursor unchanged. A subsequent allowed retry commits the same frozen batch, keeps the old concern, and does not duplicate its original. Registered-worker coverage also passes in the integrated suite. Metadata-only unchanged idle replay remains available.

### Historical progress remains inspectable and truthful

The reviewer found a correction-discovered failure on a valid historical page containing 63 settled participants and one unresolved dispatch. Its exact report read succeeded, but progress duplicated the large frozen boundary and exceeded the serialization key allowance. The owner changed the progress batch projection to identity/status; exact frozen/report readers remain intact. The same fixture now returns both the report and navigable progress page. Preserved red/green: `draft-progress-page-size.log`, `draft-progress-page-size-fixed.log`.

The root also demonstrated that discovery failure could overwrite an existing persisted `learning-purpose-unavailable` block. The reviewer confirmed that the persisted purpose reason must take precedence. The integrated `??=` correction preserves it when current participation is also over capacity. Registered JSON, HTML, and Markdown tests retain the known reason, saved report, inspection route, disabled public inference, and zero prompts/inputs.

**Disposition: passing.** The full-page independent probe and the registered capacity/purpose tests pass at the combined revision. Root diagnostic logs remain under `qualification/major05/purpose-precedence-*`; the middle failure was an incorrect fixture expectation for the public disabled-inference label, corrected separately.

### Historical interpretation coverage and bounded prefix grants

The combined history correction reconstructs coverage from exact successful frozen checkpoint subjects and retained-source origins, rather than using only the last page or a fresh live roster. It verifies the retained batch/member/source-index binding, revision interval, and required frozen ancestors. Reused dispatch IDs remain separate. Post-grant planning narrows the oldest prefix when required context reaches the 64-entry bound. The Python restore validator mirrors historical coverage and scalar cursor continuity.

The first metadata preselection correction fixed a 33-plus-33 processed-page case, but missed retained scopes inherited from a previous interpretation. At `9a03fed`, a prior successful interpretation with 63 retained child concerns followed by two one-child checkpoints requested both later children before narrowing to the legal oldest prefix. Denying only the second child caused failure with zero original hydration.

**Disposition: corrected and independently passing at the final source pin.** The reviewer reproduced the defect at `9a03fed` after a real SQLite reopen using **63 distinct dispatch windows that all reuse one child Session**. It failed at the initial `authorizeSources`, demonstrating why counting Sessions cannot replace exact dispatch identity. Preserved red evidence: `retained-reuse-red-9a03fed.log`, `retained-reuse-probe.test.ts`. The owner's original distinct-child witness is `qualification/major05-retained-scope/red-9a03fed.log`.

The final correction uses the latest successful method checkpoint's pinned subject, including no-eligible-change checkpoints, as a bounded metadata pool. It filters that pool to the candidate's exact disclosed revision intervals and ancestors, and checks capacity before requesting grants. Processed-prefix coverage stays separate so unrelated previous results do not create lifetime scope.

Review also caught a draft regression from rejecting every unmatched dependency: late exact learning attribution can remove a child from a newer no-inference subject while an already-frozen backlog report still lists the original. The owner reproduced this with 129 deterministic checkpoints; the strict draft rejection is preserved in `qualification/major05-retained-scope/red-strict-unknown-coverage.log`. The final replacement treats incomplete coverage as unknown: it stops before an uncertain later row, or isolates one uncertain oldest row for the existing authorized withdrawal/origin checks. Known capacity still stops before any grant; unknown coverage cannot admit additional candidates. No new lifetime lookup or pre-grant original hydration was added.

At final `9cdb665`, the reviewer independently reran the four causal repository tests: direct retained scope, retained scope after no-eligible bookkeeping, a genuinely unavoidable 65-scope oldest checkpoint that stops before grants, and the late-withdrawal unknown-coverage case that excludes a later denied child. All pass. The independent reused-window probe now selects exactly 64 dispatch identities and the oldest new checkpoint after restart. It then reopens SQLite again, denies the retained child before any original/report hydration, confirms the pending batch is unchanged, and retries the same frozen batch without granting the later child. Earlier report bytes remain equal. Full green evidence: `retained-final-9cdb665-regressions.log`.

## Executed evidence and exact delta reconciliation

The final source delta from `9a03fed` to `9cdb665` contains only the 41-line retained-prefix planning correction in `src/incremental-interpretation.ts` and 127 added regression-test lines in `tests/incremental-participant-history-native.test.ts`. The reviewer inspected that exact delta. It does not change dispatch settlement/cursors, deterministic processing, public progress, requester ownership, foreground hooks, or the Python backup validator.

At final `9cdb665081891107a3743ea95ff10276700e90d4`:

| Check | Observed result | Evidence |
| --- | --- | --- |
| Six independent probes, history/interpretation suites, both paired-restore suites, and processing-authorization suite | 56 passed, 0 failed; 2,417 assertions across 7 files | `retained-final-9cdb665-regressions.log` |
| TypeScript typecheck | Passed | `retained-final-9cdb665-typecheck.log` |
| Exact-delta whitespace check | Passed | Executed `git diff --check 9a03fedbf4e374ad57d3e1f7e045d1dc1ef572c2 HEAD` |

The final focused run includes all six independently authored probes, including the original cursor-only cancellation and retired-source fresh/frozen/publication denial scenarios. It also executes valid byte-copy recovery, rehashed participant/cursor/binding corruption rejection, missing-original preservation, and controlled S5 checkpoint recovery at the final source pin.

At `9a03fedbf4e374ad57d3e1f7e045d1dc1ef572c2`:

| Check | Observed result | Evidence |
| --- | --- | --- |
| Five independent adversarial probes plus 12 relevant repository suites | 102 passed, 0 failed; 3,081 assertions | `combined-final-regressions.log` |
| Requester, foreground-hook, isolated-learning, and public Session boundary reconciliation | 60 passed, 0 failed; 371 assertions | `prior-boundary-reconciliation.log` |
| TypeScript typecheck | Passed | `final-typecheck.log` |
| Diff whitespace check from baseline | Passed | Executed `git diff --check c2be56683027bec8985a1e4b8017768779febf7e HEAD` |
| Retained reused-window variant before correction | Failed at initial later-child grant; final green is recorded above | `retained-reuse-red-9a03fed.log` |

These are actual local executions, not inferred CI results. The two runs at `9a03fed` total 162 tests and 3,452 assertions. The final 56-test run overlaps that coverage and is reported separately rather than added to make a larger unique-test claim. Exact commands are in the logs. Earlier isolated and draft runs remain in `review.md`; they are not added to the combined totals. Failed fixture setup attempts are preserved separately and are not counted as product failures.

### Paired stopped-state restores

At `9a03fed`, the reviewer ran the actual backup and restore CLI against three stopped pairs, with the exact Loom revision and writers-stopped contract. Source and restored SQLite bytes were equal before resume. Existing report bodies and hashes stayed equal after actual reader/continuation calls. Each case reached caught-up and replayed the same successful head on three unchanged idle calls. These original results keep their original source pin. The final delta changes neither the validator nor automatic cursor restore; the affected repository restore suites were rerun successfully at `9cdb665` as recorded above.

| Fixture | Existing immutable reports checked | Unique originals after continuation | Result |
| --- | ---: | ---: | --- |
| Real pre-pagination MAJOR04 state; both dispatches lack `settled_order` | 4 | 2 | Passed |
| Delayed ancestor, paged descendants, and reused attempts | 178 | 143 | Passed |
| Historical interpretation and a later deterministic original | 6 | 4 | Passed |

Exact inventories, hashes, commands, and results are in `paired-restore-results.json`, generated by `check-paired-restore.py` and `restored-reader.ts`. Repository tests also reject a rehashed dispatch-cursor jump. The owner separately tested an actual old producer's completed interpretation ordering for compatibility.

The position component uses SQLite row identity. The supported backup/restore implementation byte-copies stopped database files and preserves it. This review does not claim compatibility with VACUUM, logical dump/reinsert, or another unimplemented migration path.

## Earlier accepted findings reconciled

| Earlier contract | Changed-path assessment and executed evidence |
| --- | --- |
| MAJOR01 requester boundaries | Requester source ownership is unchanged. The full boundary suite passes for another requester/preparer, actual requester, empty domain, concurrent append, and legacy/automatic subject preservation. |
| MAJOR02 foreground isolation | Foreground hook paths are unchanged. The hook suite passes stalled ancestry lookup, cancellation, purpose-provenance failure, and unknown ancestry startup without extending foreground work. |
| MAJOR03 positive child learning isolation | Standalone identity and positive purpose guards remain. Isolated-learning and public native-wrapper tests pass; generic unknown ancestry is not inferred from an agent name. |
| AUTH01 processing/interpretation grants | Exact fresh/frozen/prior-report dependency grants pass before hydration and at publication. Final retained-prefix correction removes overblocking while retaining those checks; the independent frozen-denial variant passes at `9cdb665`. |
| AUTH02 public disclosure grants | Summary, concerns, progress, original selection, final revalidation, and legacy-reader exclusion tests pass. Compact progress still follows the authorized page snapshot. |

## Limits and handoff

This assessment covers local source owners, real SQLite persistence, the actual backup validator, and registered plugin consumers with simulated external host surfaces. It does not independently exercise an installed OpenCode 2.4.2 CLI. Controlled S5 publication fixtures establish consumer/persistence behavior using an explicitly synthetic authority; they are not evidence of model quality, real billing, or production inference authority. No live provider or inference was enabled.

The 64-entry bound remains intentional for a selected descriptor or genuinely unresolved current capacity. An interpretation that really requires more than 64 scopes must stop visibly without dropping evidence. Large selected ancestry trees may still require proportional SQL traversal. These limits are distinct from the corrected lifetime exhaustion bug.

No GitHub publication, merge, or final CI result is claimed by this reviewer. The reviewed implementation blockers are closed at `9cdb665081891107a3743ea95ff10276700e90d4`. The coordinator retains ownership of the final packed installed-host qualification, repository-wide acceptance, CI, and any publication or merge.

## Skills used

- aos-reviewer
- software-engineering, including `ASSESSMENT.md`
