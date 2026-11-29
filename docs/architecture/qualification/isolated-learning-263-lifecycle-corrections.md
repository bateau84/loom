---
type: Qualification Report
title: "Session learning cursor and dispatch lifecycle corrections"
description: "Completed MAJOR-04/05 corrections, independent implementation assessment, exact local installed qualification and remaining authority boundaries."
tags: [loom, learning, qualification, authorization, recovery]
timestamp: 2026-11-29T00:00:00Z
---

# Session learning — cursor and dispatch lifecycle corrections

**The corrected implementation passes independent assessment and the existing
combined installed journey at `9cdb665081891107a3743ea95ff10276700e90d4`.**
Its published source equivalent is
[`e7b5d7949f24a2648ea6bb90d36184ea7a61d3dd`](https://github.com/bateau84/loom/commit/e7b5d7949f24a2648ea6bb90d36184ea7a61d3dd),
with identical Git tree `30bab2264eb5ac160721e3a1af6f76dc417d3ca7`.
Final published-head CI is a separate gate. Check the exact candidate, run IDs,
artifacts and disposition in [#263](https://github.com/bateau84/loom/pull/263)
and the [final CI evidence ledger](https://github.com/bateau84/loom/tree/evidence/263-lifecycle-qualification/tests/qualification-receipts/227-isolated-learning-242/lifecycle/final-ci)
when published. Until that ledger records completed checks, this gate remains
unproven. Earlier green runs retain their original source pins and do not substitute
for it.

This continues the acceptance review of `c2be56683027bec8985a1e4b8017768779febf7e`.
The original [review and prior publication text](../../../tests/qualification-receipts/227-isolated-learning-242/lifecycle/inputs.json),
[completion assessment](isolated-learning-263-completion-review.md),
[scaling re-review](isolated-learning-263-scaling-review.md) and
[installed audit](isolated-learning-263-evidence-audit.md) remain retained.
The new [independent implementation assessment](isolated-learning-263-lifecycle-review.md)
records its adversarial probes, failed witnesses, successful corrections and limits.

The selected architecture remains a standalone Loom-owned learning Session,
a fixed engineering dispatch operation, native unique inner invocation identities
with separate outer permission correlation, and existing Stage 3, EvaluationStore,
source owners and S5 publication. Ordinary Sessions require no Action, Plan or
registered objective. Production inference remains disconnected. #227 stays open;
merge and production activation require separate authorization.

## MAJOR-04 — commit participant-only progress

A settled child can span an interval containing no eligible child records. With
`max_sources:1`, the parent record consumed one quantum, while the next quantum
advanced only the child's cursor. The previous no-progress guard ignored that
movement and returned the old batch. Repeated idle opportunities could never
reach caught-up without another engineering record.

`AutomaticLearning` now compares participant-from and participant-through cursors
before deciding a call is replay. An actual cursor-only advance follows the existing
empty-member/checkpoint/publication path with zero invented originals. Cancellation
before publication leaves the successful head unchanged. Restart resumes the same
frozen increment, even after a later unrelated denied child appears.

The disk-backed causal regression uses two restarts and five unchanged idle replays.
The independent probe adds cancellation and native-grant denial, verifies no new or
excluded evidence, and compares old report bytes. Both pass at the final implementation.
The original failed witness remains in the retained evidence.

## MAJOR-05 — bound each selection, continue across lifetime history

The reproduced baseline fully processed 64 owned children, then failed permanently
on child 65 and later parent-only work. A separate witness selected an early recorded
completion, but 66 later reused dispatches still exhausted the historical snapshot.
Related 256-entry owner scans also treated a recipient's lifetime history as active
capacity. Raising those limits would only move the failure.

The dispatch owner now selects bounded automatic pages. Successful deterministic
checkpoints persist `{order,position}` dispatch cursors. New settlements obtain a
monotonic order; legacy settled bindings retain their original bytes and order-zero
compatibility. Availability includes the latest settlement along owned ancestry,
so a descendant that settles before its parent cannot be skipped. A page retires
only when all selected participant cursors reach their exact frozen boundaries and
publication succeeds. Required older ancestors remain scope context with completed
cursors; their originals are not replayed.

Frozen retries use the saved page. Current unresolved relationships remain bounded
and inspectable. Explicit/manual subjects keep the 64-entry scope limit, with cutoff
filtering before counting. Owner queries use unresolved, matching-interval and indexed
frontier predicates instead of bounded lifetime arrays. The independent review checked
the actual Bun SQLite plans. Retired roots are pruned; traversal may still scale with
an unretired subtree or a legacy order cohort. Constant total SQL cost is not claimed.

Executed regressions cover 64-to-65 continuation and restart, 260 descendants under
one parent, 260 reused child intervals followed by more work, a delayed ancestor with
70 descendants behind 70 later siblings, off-route gaps, legacy partial/pending batches,
immutable earlier reports and historical completion cutoffs. This is actual-owner
coverage using persisted SQLite; the installed journey below is not a 260-child load test.

### Keep blocked historical progress readable

Current capture or participation-capacity failure no longer prevents authorized
historical report/progress reads. The public model returns an inspectable
`current-participation-unavailable` block. A worker's existing persisted purpose or
permission reason takes precedence over this read-time fallback. A full 63-participant
plus one-unresolved page also exposed duplicate serialized boundary data exceeding the
progress budget; progress now projects batch identity/status while the exact report
retains its complete subject, cursors and original navigation.

Registered JSON, HTML and Markdown checks retain the saved report, inspection request,
zero inference prompts and public disabled-inference state. A persisted
`learning-purpose-unavailable` remains that exact reason under simultaneous current
capacity failure. The original unknown-child admission requirement is unchanged.

The earlier installed failure at `03250f71` remains documented in the
[completion report](isolated-learning-263-completion.md): inspection itself could create
a new pending opportunity. Public progress had incorrectly shown that first pending
generation as empty. The corrected view reports pending truthfully, and the conservative
qualifier still requires a newer settled purpose block, empty evidence/cursors, disabled
inference and zero batches. It does not infer generic child purpose from timing or labels.

## Retain source grants when dispatch pages retire

The old lifetime roster incidentally included older child Sessions in every processing
grant. Retiring a page must not remove permission dependencies of retained concerns or
unfinished starts. Before hydrating a prior report or original, `AutomaticLearning`
collects the metadata-only union of the previous successful batch and the selected
current/frozen increment. The existing runtime authorizer combines it with the exact
participation page. Disclosure stamps are checked again after asynchronous grants,
and publication reauthorizes the union.

Fresh denial, frozen-restart denial and revocation before publication leave successful
cursors unchanged. A later unrelated child is excluded from an earlier frozen dependency
set. An unchanged replay stays metadata-only. Registered-worker and independent 70-later-child
fixtures demonstrate that a retired child's grant remains necessary before any report or
original hydration. Tests that previously counted permission calls now pause at the actual
persisted member checkpoint; their cancellation, lease and integrity assertions remain.

## Preserve historical interpretation coverage before granting a prefix

Interpretation combines processed intervals from immutable source checkpoints and exact
retained-origin batch/member/source-index coverage, including required frozen ancestors.
It never substitutes a current live roster. Earlier findings, corrections, unresolved
work, originals and navigation links remain available. A bounded new S5 publication may
retain authorized originals while delivering no prior interpretation report; delivering
or citing a prior report still requires the existing S5 context authority.

Metadata planning chooses the oldest prefix that fits all required scopes. The first
correction handled successive 33-participant pages, but a later probe exposed a retained
context variant: 63 retained child concerns plus two new one-child checkpoints requested
a denied-only later child before narrowing. No original was hydrated; the defect was
unnecessary blocking. The independent reviewer reproduced it after SQLite reopen using
63 distinct dispatch windows that all reused the same child Session.

The final correction uses the latest successful method checkpoint's pinned subject,
including no-eligible-change checkpoints, as a bounded metadata pool. It selects only
exact disclosed revision intervals and their ancestors, separately from processed-prefix
coverage. Known overflow stops before grants. Missing historical coverage stays unknown:
planning stops before an uncertain later row, or isolates one uncertain oldest row for
existing authorized withdrawal/origin checks. This preserves a legitimate late learning
attribution/withdrawal case without treating unknown scope as empty. Original member/index
validation remains after grants; no lifetime scan, new authority or grant cache was added.

The final regressions verify direct and no-eligible retained context, an unavoidable
65-scope oldest checkpoint with zero grants/hydrations, and late withdrawal after 129
bookkeeping checkpoints. The independent reused-window probe selects exactly the legal
64 dispatch identities, excludes the later denied child, preserves the frozen batch on
retained-source denial, and retries successfully without changing old report bytes.

## Recovery and compatibility

The paired backup validator checks settlement order, rooted exact page prefixes,
predecessor/cursor continuity, full-page retirement, historical coverage and retained
source origins. Rehashed cursor jumps and forged bindings are rejected. Legacy bindings
and published subjects remain byte-for-byte unchanged.

The reviewer executed the stopped backup/restore CLI for three actual state pairs at
`9a03fed`: a pre-pagination legacy pair, a paged/reused ancestry pair and a historical
interpretation pair. Source/restored SQLite bytes matched before resume; respectively
4, 178 and 6 old reports stayed immutable, and all reached caught-up with three unchanged
idle replays. The final delta does not change the backup validator or automatic cursor
owner; both affected restore suites passed again at `9cdb665`.

Continuation position uses SQLite row identity. The supported restore copies stopped
database files and preserves it. Logical dump/reinsert, VACUUM or another row-rewriting
migration is outside this supported continuation contract.

## Exact qualification evidence

| Gate | Exact source | Observed result |
| --- | --- | --- |
| Independent final implementation assessment | `9cdb665` / identical published `e7b5d79` | PASS; 56 tests, 2,417 assertions across seven files; all six independent probes; typecheck and exact-delta checks. |
| Earlier combined implementation/restore review | `9a03fed` / identical published `c9a4009` | 162 tests, 3,452 assertions and three actual paired restores passed; the later retained-prefix failure is separately preserved. |
| Corrected combined installed qualification | Clean detached `9cdb665` | 15/15 checks, exit 0, 30.25 seconds; one qualification execution. |
| Earlier local combined installed qualification | Clean detached `9a03fed` | 15/15; retained as earlier-source evidence, not relabeled final. |
| Applicable published-head CI | Exact head and merge-tree mapping in #263/final CI ledger | Required after publication; consult the completed-run ledger. Local checks do not replace it. |

The overlapping local test runs are reported separately and are not added into a unique
test total. The independent implementation review is informed by the prior findings;
it independently authored and executed its adversarial probes. It is not a cold
acceptance review and does not claim installed-host execution.

For the corrected local installed run, all 233 `npm pack` archive files match source and
external installation; the runner independently checks all 64 runtime files. The source
checkout is clean before and after. OpenCode is unmodified 2.4.2, Bun is 1.4.2, the normal
filewatcher is enabled, and fixture inputs are unchanged. Initial external installation
lacked cached registry metadata; the successful setup fetched that metadata. Both setup
logs remain, and the actual qualification ran once.

| Retained object | SHA256 |
| --- | --- |
| Packed plugin | `08fdd0ee28c1edbb34be7f2a9ca01e2e6be8c25f8140a9bf74eee63d8ee1bb49` |
| Combined installed report | `5ace51a4d8990397c20ee5778a87616f87404b7456d390686dffe277ac051481` |
| Unmodified OpenCode 2.4.2 binary | `523b1502d1d556998b0904235cef65eb1d8cf8362b4e2faa7ae7a170c9a44cd4` |
| Independent implementation report | `675f8e5cf539390ac87ae5d3b277ffa03daf5adb56687aac53cb7be73d4780dd` |

The combined installed journey covers concurrent owned children and a grandchild, reused
dispatches, complete authorized frozen multi-Session population/original retrieval,
late appends and denied participation, standalone same-agent learning, failed helper
retrieval/resource attribution, cancellation/late producer output, restart, lost admission
acknowledgement, paired restore, S5 publication and authorized overview readback.
The [independent installed evidence audit](isolated-learning-263-lifecycle-evidence-audit.md)
checks the raw native receipts, package identity, resource journals and isolation census.
All selected source pages/originals are exhausted; the S5 readback is its authorized
first overview page, not every report section. Lost creation acknowledgement and lost
publication acknowledgement retain their separate actual-owner tests.

The engineering isolation census applies to automatic learning and deliberate late-send
refusal probes. A separately requested public S5 read in engineering remains ordinary
user-requested activity. Paired restore recovers the learning-root exclusion immediately;
the helper's classification is re-established from surviving ancestry before engineering
processing, not claimed to persist continuously through rollback. Later rejected sends
can produce error handbacks inside learning without changing the original accepted result.
Disposable installed databases were not retained; internal transaction/byte-comparison
assertions rely on pinned runner checks and state snapshots. Raw audits, originals and
resource journals provide independently checked corroboration.

## Prior findings and remaining boundaries

MAJOR-01 requester fences and MAJOR-02 foreground noninterference remain resolved under
their existing suites. MAJOR-03 is resolved for positive owned engineering dispatch and
standalone learning isolation, with actual installed evidence. AUTH-01/02 remain resolved:
exact dependency grants precede protected hydration, and public disclosure retains its
final checks. Generic/off-route/historical purpose inference remains excluded and visible.
The new MAJOR-04/05 corrections and their discovered authorization/coverage regressions
are resolved in the assessed implementation.

A selected descriptor or genuinely unresolved current scope is still bounded to 64.
An interpretation that actually requires more than 64 scopes stops visibly without
dropping retained evidence or advancing the checkpoint. Full lifetime history is retained;
this change is bounded continuation, not pruning of reports or originals.

Protected production source transfer, complete authorized historical native access,
real provider/account authority, genuine model reasoning and a human/accessibility
acceptance walkthrough remain separate #227 dependencies. Controlled responses qualify
native integration mechanics and persistence only. No live provider authority or
production inference was enabled.

## Retained source map and navigation

Local Git commits preserve the implementation checkpoints. Git Data API publication
creates different commit IDs while preserving each exact tree; both identities are
retained in the [source map](../../../tests/qualification-receipts/227-isolated-learning-242/lifecycle/source-publication.json).
The latest implementation mapping is `9cdb665` to `e7b5d79`; later candidate changes
are documentation and evidence only. Final CI records that published candidate separately.

The [evidence guide](https://github.com/bateau84/loom/blob/98021b3661a1a4ff7436ae05b6c136eeff4d8a61/tests/qualification-receipts/227-isolated-learning-242/lifecycle/README.md)
indexes the original review, red/green logs, independent probes, exact package, raw native
audits, manifests and deterministic compressed bundles. Failed fixture/setup attempts
remain distinguishable from product failures. The prior [qualification evidence branch](https://github.com/bateau84/loom/blob/8e02efa66f7dade46c6ccc2b8fb0c286921d51fd/tests/qualification-receipts/227-isolated-learning-242/qualification-evidence.md)
remains unchanged and reachable.
