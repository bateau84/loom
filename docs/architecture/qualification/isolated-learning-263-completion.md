---
type: Qualification Report
title: "Session evaluation completion and authorization corrections"
description: "Completion of the installed #263 journey, independent source review, targeted authorization corrections and exact evidence boundaries."
tags: [loom, learning, isolation, authorization, opencode, qualification]
timestamp: 2026-11-29T00:00:00Z
---

# Session evaluation — #263 completion

This is the retained completion checkpoint preceding the independent acceptance
findings MAJOR-04 and MAJOR-05. The
[lifecycle correction report](isolated-learning-263-lifecycle-corrections.md)
records their reproduction, corrections and updated qualification. The original
findings, source pins and evidence below retain their historical meaning.

This completes the existing candidate on the accepted standalone learning-Session
architecture. It does not reopen the native automation alternative, reapply the
old checkpoint, introduce another scheduler or activate inference. Final
published-head CI outcomes and their exact run/artifact links are recorded in
[#263](https://github.com/bateau84/loom/pull/263) and
[#227](https://github.com/bateau84/loom/issues/227). Neither this report nor a
passing mechanics qualification authorizes merge or production execution.

## Source identity and resumption

The remote candidate at takeover was `03250f710e4da11f04ab830a334ecedd1610eb5e`,
on main `6261526830891e03d7ef651eb0f2e4f97fed0eb0` with #264 merged. A clean local
descendant, `fe79c85768566acd009f8db46f17aefc87f98b11`, already contained the
pending-progress and denial-diagnostic fixes, the cancellation-oracle correction,
and retained complete installed evidence. Its work was inspected and preserved;
it was not reconstructed.

Ordinary Git publication had no credentials. The authorized GitHub connector
published the existing trees and new corrections in order. Each resulting tree
was checked against the exact local Git tree before any branch update.

| Checkpoint | Local identity | Published equivalent with identical tree |
| --- | --- | --- |
| Retained implementation/evidence checkpoint | `fe79c85768566acd009f8db46f17aefc87f98b11` | `25a973aecc13ea2ad13531d499d4cf39a8e5552f` |
| AUTH-01: registered S5 inherited-source grants | `06117771396e957cd7f23a7b1a362c0a48402749` | `00839eca2130ea5eb2fe402427c5c8072b797d7d` |
| AUTH-02: metadata-only incremental disclosure | `6df0eb2b891803a9d365b184ca6d87e43a1055f4` | `f2dc1f23531963dc727d6e35098dc4cc557cdfe0` |
| S5 union resource scaling correction | `654b74a2839fb7725234952bdaee7c42dc08fba7` | `63943bb6ec89a64fd3b409717397deca9d3a6149` |

The last row includes the narrow correction identified by the first published
combined CI run, described below. Subsequent completion documentation and evidence
do not change that runtime or its regression tests.
Earlier reviews, failed attempts and original publication text remain retained.

## Original installed failure: actual cause and correction

The failed [run 46200526929](https://github.com/bateau84/loom/actions/runs/46200526929)
and its [child-purpose artifact](https://github.com/bateau84/loom/actions/runs/46200526929/artifacts/15285069351)
are retained in the existing evidence manifest. The ZIP fingerprint was checked
against the downloaded original. The native audit's progress response has
`state: empty`, no block, no batches, all committed cursors zero and disabled
inference, while the observed ledger frontier is 25.

The native inspection is itself a captured source opportunity. The worker can
persist a newer `pending/native-source-opportunity` generation after the fixture
observes the preceding purpose block and before its public read. The old view's
no-latest-batch branch ignored that persisted pending state and returned `empty`.
This was a product status defect exposed by a timing-sensitive assertion; it was
not evidence that unknown children had been admitted or inference enabled.

`38419e2` fixes the view at its owner: a pending first opportunity is shown as
pending, an actual block keeps its exact reason/inspection, and truly absent work
keeps empty semantics. The qualifier accepts only truthful pending or exact
blocked progress with zero items/cursors and disabled inference, then passively
requires a newer settled `learning-purpose-unavailable` generation with zero
batches. It still rejects empty/caught-up progress, admitted evidence, enabled
inference, missing reasons and stale generations. Seven oracle controls and the
actual-owner status regression pass. The separate `3ceebdb` correction reports
participant permission denial as `native-authorization-unavailable` after purpose
classification succeeds.

The resumed actual packed-plugin purpose run at `fe79c85` passed all five
mechanics checks. All three raw children/grandchildren settled blocked with no
automatic batches. Generic purpose discrimination deliberately remains
`UNQUALIFIED`; raw child labels and prompts never grant engineering eligibility.

## Independent implementation findings and corrections

The [independent completion assessment](isolated-learning-263-completion-review.md)
inspected the combined production changes against main. Its initial findings,
unchanged defect witnesses, subsequent corrections and re-review are preserved.

| Finding | Corrected ownership and verification |
| --- | --- |
| AUTH-01 — inherited S5 population metadata was ignored by the registered union adapter | The plugin's union preflight now passes every current and inherited population through the same native population/contributor/member grant collector before report hydration, then reasserts the complete union. Three registered regressions exercise denied contributor, population and exact-original resources through overview, list and prior-original reads, followed by authorized success and final response binding. The full public S5 suite passes 12 tests / 270 assertions. |
| AUTH-02 — incremental permission planning parsed protected derived report bodies | EvaluationStore now reads only report identities, hashes, timestamps and persisted dependency references during disclosure planning. Pending member checkpoint identities/hashes enter the disclosure stamp. Full body, checksum and original validation remain after grants. Actual SQLite-row observers verify denial before hydration, authorized success, dependency/member-hash races, corrupt-body rejection after grant and pending checkpoint publication. The affected incremental interpretation/learning/integrity suites pass 38 tests / 481 assertions; production typecheck passes. |

Both original probes reached permission denial only after protected hydration on
`fe79c85`. At the corrected implementation they reach denial without that
hydration. Neither original reproduction observed returned protected bytes or a
new provider effect; the violated contract was authorization before hydration.
The independent reviewer verified the corrections separately from their authors.

## Published CI scaling correction

The first combined published head, `0099303365500baa4dd4275dd18b5796b778dc4f`,
passed seven of eight applicable workflows. Its installed learning workflow
[46206713868](https://github.com/bateau84/loom/actions/runs/46206713868) passed all
96 checks, including the 15-check combined isolated journey. Its main CI
[46206713867](https://github.com/bateau84/loom/actions/runs/46206713867) passed
both typechecks and 438 core tests, then reported 1,315 passing native tests and
three failures in the existing registered S5 resource-scaling checks. Later main
CI steps were skipped. This head is retained as an observed failed qualification,
not represented as fully passing or rerun without a correction.

AUTH-01 added correct inherited population admission before protected report
hydration, but asserted each population's exact member resources immediately
before asserting the same complete union. The correction collects those member
resources during union admission and grants them together at the existing union
boundary. Contributor and population gates still precede manifest hydration;
direct population admission still grants members immediately. All four complete
union checks remain: before report hydration, before originals, after originals,
and over the exact serialized response. No permission-grant cache is introduced.

| Registered case | Resource visits before | Resource visits after |
| --- | ---: | ---: |
| 257-member overview | 3,907 | 3,136 |
| 517-member overview/continuation | 7,807 | 6,256 |
| 10 populations / 260 members | 4,087 | 3,307 |
| 20 populations / 520 members | Not reached by the failed CI test | 6,577 |

The list test also had an obsolete fixed-overhead allowance. Its required work
is `4U + 3P + 9`, where `U` is the complete resource union and `P` is the number
of populations: four complete unions, three admission resources per population,
five shared contributor resources, two store-file resources in admission, and
the initial two-file gate. The former `4U + 2P` allowance undercounted the
10-population case by 19 visits. Only that explicit metadata allowance changes;
the per-member coefficient, permission-call limits, growth checks and all
denial/final-hash controls remain. Measurements use a zero-delay simulated native
authority and do not claim live permission latency.

The strengthened inherited-source regression observes one complete exact-member
union before the first protected report read. It also revokes an earlier member
during a later population's native metadata grant and requires rejection before
report hydration. Scaling and public S5 suites pass 15 tests / 2,102 assertions;
production typecheck passes. The [independent correction review](isolated-learning-263-scaling-review.md)
passes eight selected tests / 1,933 assertions and preserves the original authorization witnesses.
Final published-head CI remains required after this correction.

## Installed journey and evidence audit

The original complete installed attempt at `41ba99f` passed 15/15 checks. The
resumption independently reran the actual packed plugin and unmodified OpenCode
2.4.2 at `fe79c85`, also passing 15/15. No dirty-source allowance or watcher
disablement was used. A first invocation omitted the separately required Bun
path and stopped at argument validation before starting the journey; that command
error remains retained. The corrected invocation supplies Bun 1.4.2 explicitly.

The [independent evidence audit](isolated-learning-263-evidence-audit.md) verified
all 78 earlier receipt hashes/lengths, all 23 input hashes, all 64 runtime files
across the source/installed package/archive, and the native host binary against
its original npm archive and installation integrity. It reconciled the raw
native audits and resource journals with the reported outcomes.

The assembled journey establishes concurrent owned engineering children, a
grandchild and reused dispatch intervals; all 25 frozen originals across four
contributing Sessions; saved-increment recovery despite a later unrelated denied
child; selected-source revocation and restoration; the same native agent used
for engineering and a parentless learning root; failed helper retrieval audit and
shared resource attribution; zero learning inputs/observations/handbacks in six
engineering/off-route/continuation Sessions; cancellation, late producer output,
restart, lost acknowledgement, paired restore; and S5 publication/readback.

Paired restore needs precise wording. The root is already excluded immediately
after restoration. The helper's persisted classification is initially absent and
is re-established from surviving native ancestry before further activity enters
engineering incremental processing. Unknown ancestry blocks admission. Extra
root/helper sends are refused and no recursive engineering batch is admitted.
The earlier claim that both flags continuously remained set has been corrected.

The earlier local installed passes precede AUTH-01/AUTH-02 and do not qualify those internal
ordering paths. Their focused actual-owner/registered regressions and independent
re-review supply that evidence. The final-head CI workflow repeats the existing
combined installed journey against the complete published candidate; earlier
green runs must not be substituted for its outcome.

The [completion receipt manifest](../../../tests/qualification-receipts/227-isolated-learning-242/completion/manifest.json)
retains the resumed reports/audits, command failure, unchanged defect witnesses,
source mappings and pre-update publication text. The
[earlier receipt manifest](../../../tests/qualification-receipts/227-isolated-learning-242/retained/manifest.json)
is unchanged. Human-readable history, selective evidence navigation and S5 reports
remain supported; prior browser and fresh-reader receipts retain their original
source pins and limitations.

## Previous findings and remaining acceptance

MAJOR-01 requester review fences and MAJOR-02 foreground noninterference remain
resolved in the independent source/recovery assessment. MAJOR-03's positive
engineering-child participation and automatic learning-isolation blocker is
resolved for the selected owned-dispatch/standalone-learning route, with actual
installed evidence. Unknown/off-route/historical child purposes remain excluded;
no universal native purpose classifier is claimed.

Production inference remains disconnected. Protected production source transfer,
complete authorized historical native access, real provider/account authority,
genuine inexpensive/stronger-model reasoning quality and a human acceptance
walkthrough remain separate dependencies. Ordinary Sessions still require no
Action, Plan or registered objective. Processing uses bounded committed increments
and retains earlier findings, corrections, unresolved work and exact originals.

#227 remains open. #263 is delivered for independent acceptance review only after
applicable final-head CI passes. Merge and production inference require separate
authorization.
