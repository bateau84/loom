# Independent targeted re-review: MAJOR-06

**Verdict: no blocking regression found within the reviewed MAJOR-06 correction and its bounded legacy compatibility handling.**

- Candidate: `76e5cea79a5cc3829400a613d57bdd7674a6954f`
- Candidate tree: `d129669313aa82d06b785581128067eaee42f569`
- Comparison baseline: `5a0a4017d3e32395431b2674130698cf5be3e1a7`
- Historical fixture producer: `4121dc6a6f95fc6525f8552a0464799dc9227c84`

The final checkout was clean and its commit/tree matched these identifiers. Production source is the compatibility-corrected version reviewed before publication. This is targeted approval of the changed continuation behavior; it is not blanket acceptance of #227 or all of PR #263.

## Approved scope

The review inspected `AutomaticLearning.priorParticipation`, `participationWindow`, `runIncrement`, and `incrementProgress`, together with dispatch selection/checkpoint validation and the existing authorization/publication path.

Modern partially processed dispatch pages retain their exact participant descriptor until every committed participant cursor reaches its boundary. Later participation waits for retirement. Current participant and retained-source authorization remains on the existing path before original-source hydration and again before publication. The 64-entry participant/unresolved bound, immutable historical reports, existing EvaluationStore ownership, and paired recovery semantics remain intact. No persisted schema or format change, model dispatch, or production inference authority is introduced by this correction.

Legacy snapshots without dispatch continuation fields use current settlement metadata to establish their first page. During this bootstrap, newly unresolved dispatches cannot displace saved participant cursors. The normal current-discovery rules resume after retirement.

## Regression found and corrected before publication

The initial **uncommitted** page-pinning fix also pinned legacy snapshots. An authentic old-runtime partial checkpoint could contain settled participants A/B and an earlier unresolved dispatch U. If U settled under that old runtime before upgrade, it had no `settled_order` and sorted inside the retained order-zero prefix. Pinning the stale descriptor then caused `Engineering dispatch continuation skips unprocessed participation` on every attempt.

An independent probe created this state through the actual historical Learning/Store APIs. Baseline recovered all five originals once; the initial uncommitted fix failed. The compatibility correction distinguishes committed modern pages from legacy snapshots and admits the former unresolved settlement during legacy bootstrap. The same probe then passed on the final production source, processing all five originals exactly once. This defect was caught and corrected before candidate `76e5cea` was published.

The final source also resolves the previously existing complete-legacy-64 case: a later unresolved arrival no longer displaces an already processed participant before a retirement checkpoint can be committed.

## Final portable fixtures and test intent

Inspected `tests/engineering-participation-legacy-native.test.ts`, the fixture README, generator, manifest, and six compressed SQLite images. The three scenarios are:

| Scenario | Boundary exercised |
| --- | --- |
| `settled-before-upgrade` | An earlier unresolved dispatch settles under the old runtime after a partial checkpoint. |
| `full-partial` | A legacy population of 64 participants has committed one source and retains unfinished cursors. |
| `full-complete` | A legacy population of 64 participants has completed its originals but has no retirement cursor. |

The tests verify authentic missing legacy fields, introduce later work, reopen the first modern checkpoint, drain continuation, and check exact-once original membership, exclusion of uncertain input, bounded participation, immutable old subjects/reports, retained findings, and eventual caught-up progress. The settled-before-upgrade case remains discriminating: new uncertainty is added only to the full-64 cases, so an unrelated capacity failure cannot mask the legacy regression.

The generator imports the pinned historical owners, checks all tracked source blobs before use, and serializes their SQLite databases without rewriting checkpoint fields. Independent static verification confirmed the pinned source tree, all **63 producer files**, the generator hash, compressed and decoded hashes for **six images**, SQLite integrity, absent legacy dispatch continuation fields, and absent `settled_order`. These results are retained in [review/fixture-provenance.json](review/fixture-provenance.json). The images contain synthetic test data; these fixtures establish owner/persistence compatibility, not native OpenCode behavior or inference quality.

## Executed evidence and counting

The following executions were performed independently during this review with Bun 1.4.2. Counts describe separate observations and are **not added to overlapping final validation runs**.

| Review stage | Actual independent observation |
| --- | --- |
| Initial uncommitted fix | Changed lifecycle and paired-backup files: **13 passed, 0 failed, 485 assertions**. |
| Initial uncommitted fix | Cursor, processing-authorization, runtime, progress-admission, and participation files: **24 passed, 0 failed, 187 assertions**. |
| Compatibility-corrected production source | Original historical probes: old settlement before upgrade recovers five originals once; complete legacy-64 retirement succeeds. Baseline comparison retains its complete-legacy-64 failure. |
| Compatibility-corrected production source | Mixed legacy page with 63 settled participants and one unresolved dispatch, followed by a new unresolved arrival: both later settlements are eventually processed; **65 originals exactly once**, bounded membership, and caught-up progress. |
| Compatibility-corrected production source | Complete legacy-64 page followed by 65 unresolved arrivals: retirement succeeds, then the actual current-capacity failure is correctly reported. |
| Final committed candidate | Static fixture provenance/integrity checks above; no broad test suite rerun. |

Separately inspected the implementation team's retained final logs: [local/final-targeted.log](local/final-targeted.log) records **20 passed, 0 failed, 673 assertions**; its fixture subset in [local/legacy-fixtures-green.log](local/legacy-fixtures-green.log) records **3 passed, 0 failed, 143 assertions**. [local/legacy-fixtures-red.log](local/legacy-fixtures-red.log.gz) records the same portable fixture assertions against baseline as **1 passed, 2 failed, 74 assertions**. The fixture subset overlaps the combined run and must not be summed with it. These are retained-log observations, not additional independent executions by this reviewer. This review does not certify final CI or installed-runtime results collected by other agents.

Independent probe sources are [review/probes.ts](review/probes.ts) and [review/compat-adversarial.ts](review/compat-adversarial.ts). Their original executions returned output in the review tool transcript but were not redirected to standalone log files. No raw initial-fix or adversarial log has been reconstructed. The separately retained [review/legacy-probes-green.log](review/legacy-probes-green.log) is an implementation-team rerun of the original probe on the corrected source, not the missing initial uncommitted-fix output.

## Known unchanged limit

The adversarial review also reproduced an existing legacy migration limit on **both baseline and candidate**. If a legacy unresolved parent settles before upgrade and exposes hidden descendants that expand the order-zero prefix beyond 64 before all saved participants, fresh selection can still displace a saved cursor and throw `Committed engineering participant is no longer established`.

This unchanged expanded-legacy-prefix case is not covered by the bounded bootstrap correction or the three portable fixtures. The approval must not be represented as universal migration support for legacy populations that expand beyond that bound. The probe preserves the limitation as a reproducible observation; no new blocker was found in the reviewed correction itself.
