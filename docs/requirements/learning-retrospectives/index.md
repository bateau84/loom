# Automatic AOS learning — behavioral requirements

## Does it matter where I start OpenCode first?

With workspace placement established, either launch order gives you the same
[eligible Sessions across projects, grouped by working directory](../requirements/learning-retrospectives/br-010-layered-engineering-history.md#installed-session-timeline-increment)
on [one local site](../requirements/learning-retrospectives/br-011-local-history-startup.md).

## Where do I find child Sessions and what counts toward the parent?

Follow the [parent Timeline (BR-010)](../requirements/learning-retrospectives/br-010-layered-engineering-history.md#installed-session-timeline-increment).
Its compact tool calls keep both original entries. On new dispatches,
[saving the requested name](../obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md#requested-subagent-name-exception)
can explain “General requested Reviewer” without identifying a recipient.
Two calls to one child remain two calls, but its work counts once in
[family statistics (BR-012)](../requirements/learning-retrospectives/br-012-session-statistics-by-scope.md).
Family alone cannot identify a call. These are accepted targets under
[progressive navigation (QS-006)](../quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md).
Above 2,000 raw immediate children, a branch can become unreachable;
above 20,000 raw traversal rows, only that combined answer is lost.
A reported recipient is not proof of delivery. [Attribution is best effort
(BR-013)](../requirements/learning-retrospectives/br-013-separate-session-generations.md):
detected replacements stay separate, but a match cannot prove uniqueness.
An old call without reliable recipient evidence stays unbound. A separate
family link can still lead to the child. [Private metadata limits (OC-003)](../obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md#private-session-fingerprint-exception)
apply even after restart. For [witness fallback by tracking mode](../requirements/learning-retrospectives/br-013-separate-session-generations.md#acceptance-criteria),
tracking off can leave witnessed activity visible but a moved child unlinked.

**Status:** Draft requirements authored against the user-accepted architecture in [PR #233](https://github.com/bateau84/loom/pull/233), for independent requirements assessment. No requirements are claimed implemented. The concept's independent architecture GO does not constitute implementation or requirements acceptance.

**Later authority:** The accepted [native evidence specification](../../architecture/spec/ars-001-learning-native-evidence-spec.md) records acceptance of the original BR/QS/OC baseline; earlier proposed labels remain historical. The operator's 2026-11-26 #227 assignment adds BR-010 and QS-006 for shared layered engineering history. These are accepted product targets, not a claim that every layer or original-source boundary is implemented. See the [bounded architecture and delivery mapping](../../architecture/design/ard-008-learning-engineering-history.md).

## Must I install OpenCode at a particular path?

No. The [accepted compatibility rule (BR-011)](../requirements/learning-retrospectives/br-011-local-history-startup.md#opencode-compatibility)
requires the standalone site to work however OpenCode is installed, even
when another installation comes first on `PATH`. Database location and
workspace checks still apply. This is a requirement, not a release
qualification.

## Does Loom require an exact OpenCode version?

No. [Loom's minimum-version policy (BR-011)](../requirements/learning-retrospectives/br-011-local-history-startup.md#opencode-compatibility)
sets no numeric minimum or upper limit. Tested releases are examples, not a support range.

## Does the local history site break when OpenCode updates?

It must not, as long as the new release still provides the data the site
reads with the same meaning. Under [BR-011's release independence](../requirements/learning-retrospectives/br-011-local-history-startup.md#opencode-compatibility),
the result depends on the running OpenCode meeting the compatibility
conditions, not on its version number or build, and needs no Loom update.
If a release really changes that data, the site shows nothing that
depends on it, stays read-only and says why on the page, for example
"OpenCode 2.7.0 stores Sessions differently from what the dashboard reads
(session_v2.directory is missing)".

**What about releases nobody has checked yet?** By the user's
[decision D-1](../requirements/learning-retrospectives/br-011-local-history-startup.md#decision-d-1-presumed-workspace-placement-on-an-unchecked-release),
the site may presume unchanged placement only in the serving instance's
original project and directory. Two guards fail closed: if the workspace records disappear or the
Session data gains another element that could record placement, the site
refuses and says why. The user accepted one residual risk: a release that
silently stops writing placement could expose a Session from another
instance's workspace until Loom ships a refusal. Whether other
OpenCode-reading features (native semantic reads, Session
fingerprints, dispatch recipients) must also become release-independent is
also open; they stay release-specific for now.

## How will I recognize a Session on the local history site?

The [accepted Session title rule (BR-010)](../requirements/learning-retrospectives/br-010-layered-engineering-history.md#session-titles)
lets a loopback reader recognize already eligible work by its OpenCode title.
For example, a Session titled “Fix cache expiry” shows that name; an eligible
Session with no available title shows “Title unavailable”, not “Session 3”.
Titles do not widen access. For navigation and disclosure under change, see
[QS-006 — Progressive history navigation](../quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md).

## Intended behavior

Loom should record permitted work evidence with the correct Session, agent, dispatch and historical Task scope, so a later Reviewer knows what it really assessed—even when one review covers 100 tasks or multiple Sessions. While engineering proceeds, Loom should opportunistically process new evidence, retain attributable provisional reports, and build **whole-objective and multi-Session retrospectives** automatically. The overall history matters more than local Task success claims.

Example: 100 mixed engineering tasks produce artifact A. Reviewer R1 receives a frozen, authorized request and reviews actual material, reporting defects associated with two distinct attempts. A corrective dispatch produces B; R2 reviews only part of B. The later retrospective can reconstruct R1's real evidence basis, R2's partial coverage, the correction and eventual outcome without counting 100 Task completions as 100 successful objectives. Denied Session evidence remains denied in derived reports.

There is **no automatic skill/agent/directive mutation**, no built-in directive evaluation, no unqualified independent-objective claims, and no automatic unapproved full-content capture or paid model fallback. The operating conditions for protected source retention, report declassification and model budgets remain explicit operator decisions.

## Behavioral Requirements

- [BR-001 — Preserve execution attribution](../requirements/learning-retrospectives/br-001-preserve-execution-attribution.md)
- [BR-002 — Preserve historical work scopes](../requirements/learning-retrospectives/br-002-preserve-historical-work-scopes.md)
- [BR-003 — Preserve requested review subjects](../requirements/learning-retrospectives/br-003-preserve-review-requested-subjects.md)
- [BR-004 — Preserve actual review basis and qualified findings](../requirements/learning-retrospectives/br-004-preserve-review-basis-and-verdict.md)
- [BR-005 — Expose source evidence and coverage gaps](../requirements/learning-retrospectives/br-005-expose-source-evidence-and-gaps.md)
- [BR-006 — Evaluate accumulated work automatically](../requirements/learning-retrospectives/br-006-run-evaluation-automatically.md)
- [BR-007 — Prioritize whole-work and longitudinal learning](../requirements/learning-retrospectives/br-007-prioritize-whole-work-learning.md)
- [BR-008 — Persist revisable evaluation history](../requirements/learning-retrospectives/br-008-persist-revisable-evaluation-history.md)
- [BR-009 — Present controlled system-improvement recommendations](../requirements/learning-retrospectives/br-009-present-controlled-system-improvements.md)
- [BR-010 — Navigate layered engineering history](../requirements/learning-retrospectives/br-010-layered-engineering-history.md)
- [BR-011 — Start one local history website](../requirements/learning-retrospectives/br-011-local-history-startup.md), with [release-independent OpenCode compatibility](../requirements/learning-retrospectives/br-011-local-history-startup.md#opencode-compatibility) and the user's placement decision [D-1](../requirements/learning-retrospectives/br-011-local-history-startup.md#decision-d-1-presumed-workspace-placement-on-an-unchecked-release)
- [BR-012 — Consolidate recorded Session statistics](../requirements/learning-retrospectives/br-012-session-statistics-by-scope.md)
- [BR-013 — Separate detected Session replacements](../requirements/learning-retrospectives/br-013-separate-session-generations.md)

## Quality Scenarios

- [QS-001 — Concurrent execution attribution](../quality-scenarios/learning-retrospectives/qs-001-concurrent-execution-attribution.md)
- [QS-002 — Recover interrupted evaluation batches](../quality-scenarios/learning-retrospectives/qs-002-recover-interrupted-batches.md)
- [QS-003 — Synthesize large frozen populations without omission](../quality-scenarios/learning-retrospectives/qs-003-synthesize-large-frozen-populations.md)
- [QS-004 — Protect derived reports under restricted source access](../quality-scenarios/learning-retrospectives/qs-004-protect-derived-reports.md)
- [QS-005 — Bound optional automatic analysis](../quality-scenarios/learning-retrospectives/qs-005-bound-background-analysis.md)
- [QS-006 — Progressive history navigation](../quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md)

## Obligation Contracts

- [OC-001 — Host observation and dispatch provenance](../obligation-contracts/learning-retrospectives/oc-001-host-observation-and-dispatch-provenance.md)
- [OC-002 — Review admission and effective evidence basis](../obligation-contracts/learning-retrospectives/oc-002-review-admission-and-evidence-basis.md)
- [OC-003 — Protected source and derived-report access](../obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md)
- [OC-004 — Evaluation processing and publication meaning](../obligation-contracts/learning-retrospectives/oc-004-evaluation-processing-and-publication.md)

- [Change log](log.md)

## E1–E14 architecture acceptance coverage

These map to the [approved concept's E1–E14 proposals](../../architecture/design/ard-006-learning-evidence-and-review-scope.md). They are **future assembled-product verification duties**, not tests executed by this requirements commit.

| Scenario | Governing requirements | Key observation |
| --- | --- | --- |
| E1 | BR-001, OC-001, QS-001 | Correct concurrent/nested and reused-dispatch attribution |
| E2 | BR-002, QS-001 | A late result preserves original work scope |
| E3 | BR-005, OC-003 | Retrieval and explicit gaps under distinct capture authorization |
| E4 | BR-003, OC-002, QS-003 | Frozen authorized membership and original assessment question, criteria, mode and exclusions across 1/10/100 tasks |
| E5 | BR-002, BR-004 | R1's A contract and R2's partial B contract remain separate |
| E6 | BR-004, OC-002 | Review mandate and recipient transfer authority are distinct from review author, subjects and actual source-access receipts |
| E7 | BR-008, OC-004 | Later contradictory review revises interpretation, not source |
| E8 | BR-007 | One linked objective with failed corrections, not three successes |
| E9 | BR-008, OC-004, QS-002, QS-003 | Frozen over-limit batch resumes without missing/duplicate members |
| E10 | BR-006, QS-002 | Failure/interruptions without idle still enter backlog |
| **E11** | **BR-001–BR-009; OC-001–OC-004; QS-001–QS-005** | **Real assembled 100-task → native R1 → corrected B → partial R2 → automatic multi-Session evaluation → restart/authorized public read** |
| E12 | BR-007, BR-009 | Overall analysis challenges misleading local positives, including post-outcome and unknown-order skill observations |
| E13 | BR-006, QS-005 | Disabled/denied/quota-limited automation cannot disable ordinary work |
| E14 | BR-005, BR-008, OC-003, OC-004, QS-002, QS-004 | Restored sources, checkpoints, processing-completion status and authorized disclosure views retain distinct qualifications |

**E11 false-confidence control:** The same admitted R1 invocation must be associated with (1) the frozen requested manifest **and original review mandate** (question, quality/acceptance dimensions, criteria, mode and exclusions) for the exact artifact revision, (2) material actually supplied **after authorizing its transfer to the receiving Reviewer, not merely the requester**, and (3) sources that Reviewer actually accessed. A requester permitted to read protected Session B cannot supply B to an unauthorized Reviewer C simply because B is in the manifest. A security-only PASS cannot be promoted to general acceptance. A manifest pointer plus synthetic citations **cannot** prove retrieval. Public reconstruction distinguishes requested, supplied, retrieved, cited and claimed-inspected evidence. A reader without source rights cannot receive unrestricted derived reports; an authorized declassified reader may receive truthful processing status but not undisclosed source data.

## Product authority, compatibility and unresolved decisions

- **Accepted user intent:** accurate evidence and review-scope attribution; automatic processing; broad whole-work evaluation; durable checkpointed history; evidence-backed, user-gated improvements.
- **Approved architecture reference:** [Review-scoped evidence and whole-work retrospectives](../../architecture/design/ard-006-learning-evidence-and-review-scope.md) and [issue #227](https://github.com/bateau84/loom/issues/227). Implementation details in that document constrain downstream realization but do not invent extra product obligations.
- **Existing system boundaries:** Current Loom has partial bounded capture, exact historical `WorkRef` support, objective readers and independently scoped reviews, but no automatic retrospective engine or general full-content retention.
- **Operator decisions still open:** eligible protected-payload collection classes, retention/deletion defaults, derived-report disclosure/declassification authority, qualified model-route authorization and spending/resource limits. These are NOT assigned defaults here. Capture and authorized descriptive reporting may be delivered at their existing bounded level without misrepresenting missing content.
- **Open user decisions:** whether release independence extends beyond the local site and whether to extend [D-1](../requirements/learning-retrospectives/br-011-local-history-startup.md#decision-d-1-presumed-workspace-placement-on-an-unchecked-release) beyond its original scope.
- **Native host qualification still open:** exact normal-subagent invocation binding, opaque nested operations, reliable automatic access to original histories across compaction, trusted originating-request independence and final-provider exposure; weak signals cannot be upgraded to proof.
- **Out of scope:** agent-directive evaluation, experiments, instruction mutation, automatic canonical promotion, replacing Loom's orchestrator, arbitrary new SQL schemas, a mandatory per-Task review gate and blanket claims of model comprehension/causal skill effects.

## Next verification and handoff

1. Independent requirements Assessment/QA: verify source authority, no invented product policy, cross-document consistency, falsifiability, correct E1–E14 coverage, and actual compatibility with current Loom.
2. Resolve only material operator-owned decisions before implementing the dependent capture/disclosure/model-spending features; unaffected bounded work may proceed.
3. Produce the implementation-facing design/spec and a dependency-aware delivery plan from accepted BR/QS/OC semantics, reusing the current Store/Observer, historical WorkRefs, objectives and review tools.
4. Qualify and execute the installed E11 chain through actual product-owned capture, admission, evidence-access, evaluation, persistence, recovery and readback. Scripted local providers prove mechanics only; genuine authorized model work qualifies reasoning quality.
