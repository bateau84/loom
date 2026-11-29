---
type: Qualification Report
title: "Independent completion implementation assessment"
description: "Independent combined-source review and correction verification for #263, preserving original authorization findings and their exact reproducers."
tags: [loom, learning, isolation, authorization, qualification]
timestamp: 2026-11-29T00:00:00Z
---

# Independent implementation assessment — Loom #263

## Verdict

**Implementation assessment: ready within the inspected supported routes at `6df0eb2b891803a9d365b184ca6d87e43a1055f4`. No unresolved CRITICAL or MAJOR source finding remains in this review scope.** Two MAJOR authorization-ordering defects were independently reproduced on initial candidate `fe79c85768566acd009f8db46f17aefc87f98b11`, corrected by the implementation owners, and independently rechecked. The original defect witnesses remain unchanged and no longer observe protected hydration before denial.

The requester-boundary, optional-ancestry, frozen-recovery, owned-lineage, standalone-isolation, and cancellation fences passed the inspected source and focused regression checks. Production inference remains disconnected. Final published-head CI and installed/raw evidence acceptance are separate gates owned by the root reviewer and evidence auditor; this implementation verdict does not substitute for them.

Inspected comparison base: `6261526830891e03d7ef651eb0f2e4f97fed0eb0`. Initial combined candidate: `fe79c85768566acd009f8db46f17aefc87f98b11`. AUTH-01 correction: `06117771396e957cd7f23a7b1a362c0a48402749`. AUTH-02 correction and final combined source candidate: `6df0eb2b891803a9d365b184ca6d87e43a1055f4`. No repository product/test file was edited, and no commit or GitHub action was performed by this reviewer. The implementation owners made the corrective commits.

## Authority and independence

The accepted architecture is `docs/architecture/qualification/isolated-learning-242-architecture-review.md`: a fresh standalone Loom-owned learning Session with no engineering parent; fixed-purpose engineering dispatch through the native executor; separate inner invocation and observed outer permission identities; existing Stage 3, EvaluationStore, source owners, and S5; current authorization before selected/inherited source hydration; and ordinary Sessions without an Action, Plan, or objective prerequisite.

The assignment named prior requester/ancestry findings, and the architecture describes the accepted frozen-recovery defect. I formed an initial source assessment and ran 37 focused tests before reading `isolated-learning-242-implementation-review.md`. That report was then read to reconcile earlier dispositions. This is an independent implementation assessment with those disclosed context limits, not a completely blind review. The new findings below came from tracing actual callers and reproducing their current behavior, not accepting earlier verdicts.

A bounded parallel reviewer independently inspected engineering dispatch, standalone recipient identity, execution/resource fences, and restore classification. It read no prior implementation-review verdict. Its results are included below with their execution limits.

## Material findings

### AUTH-01 — MAJOR — registered S5 union authorization does not authorize the supplied inherited populations

**Disposition: resolved and independently verified in `06117771396e957cd7f23a7b1a362c0a48402749`, retained by final combined candidate `6df0eb2b891803a9d365b184ca6d87e43a1055f4`. The trigger/source chain below records the initial `fe79c85` defect rather than a remaining failure.**

**Trigger:** report B has a root-only current population and explicitly inherits report A, whose own population includes a protected engineering child. The caller can inspect B's root sources but the current native permission decision denies the child's source resources. Reading B through the actual registered `insights` / `evaluation-interpretation` operation still hydrates A's protected population before reaching that denial.

**Source chain:**

- `src/evaluator-interpretations.ts:104–110` calls `admitReportScope`, authorizes only the requested root populations individually, then calls `readEvaluatorInterpretations`.
- `src/evaluator-interpretations.ts:114–121` supplies complete inherited population metadata to `disclosure`.
- `src/evaluator-interpretations.ts:94–102` chooses `authority.authorizeUnion` when present, rather than additionally authorizing each population.
- The actual plugin adapter at `src/plugin.ts:1578` ignores that metadata and only reasserts the resources accumulated so far. Its population-specific collector is the separate `authorize` callback at `src/plugin.ts:1579–1608`, which has not yet run for A.
- `src/evaluation-store.ts:813–863` recursively reads inherited populations and report bodies. A's contributor/member permissions are reached only later by the source validation path.

**Independent reproduction:** `/workspace/scratch/572b2285fa71/review-authorization-probe.test.ts`, first witness, creates engineering sources with the real dispatch owner, genuinely publishes A and B through the existing controlled execution/publication fixture, then invokes the registered public tool with the external permission boundary denying the child. A pass-through observation on the population reader records:

```text
["protected-population-hydrated", "protected-population-hydrated", "protected-grant-denied"]
```

The tool ultimately rejects. This establishes a before-hydration failure, not returned-source disclosure. The external native host/provider are simulated; the affected plugin adapter and all storage/reader/publication owners are production code.

**Why current regression evidence misses it:** `tests/evaluator-context-native.test.ts:196–240` constructs `authorizeUnion` to loop over every metadata item. Those two tests pass, but that stronger adapter differs from the registered production adapter. The service-level fix therefore does not establish the assembled public route.

**Minimal correction contract / owner:** the plugin S5 integration owner must authorize every supplied current and inherited population in union preflight before any protected manifest/report hydration. Share the population-grant collector between single-population and union callbacks, retain the exact metadata checks across awaits, reassert the full accumulated native resource union, and preserve final serialized-response authorization. Do not simply remove the union gate or weaken the regression to permit hydration. Add registered-tool coverage for an inherited denied child.

**Correction and re-review:** `src/plugin.ts:1574–1615` now shares `authorizeInterpretationPopulation` between the individual and union callbacks. The union callback consumes every supplied population before reasserting accumulated resource authority. Contributor/population permission precedes protected manifest hydration; exact-original resources are collected from that authorized manifest before report-body hydration. Three parameterized registered tests cover contributor, population, and exact-original denial through overview, list, and prior-original operations. They require zero structural report reads under denial, an authorized positive read, and the final exact-response grant. Independently rerun result: **3 pass, 83 assertions**. The unchanged initial witness now records only `["protected-grant-denied"]` and fails its defect-presence assertion because the protected population is no longer hydrated. This is the expected closure observation, not a failed product regression.

### AUTH-02 — MAJOR — incremental disclosure preflight hydrates derived report bodies before exact-source grants

**Disposition: resolved and independently verified in `6df0eb2b891803a9d365b184ca6d87e43a1055f4`. The trigger/source chain below records the initial `fe79c85` defect.**

**Trigger:** a completed deterministic increment contains a protected child original. Optional interpretation is enabled, but current source authorization denies that child. Planning parses the derived member and overall report bodies, including the child's copied authored detail, before `authorizeSources` runs.

**Source chain:**

- `src/incremental-interpretation.ts:184–199` calls `incrementDisclosure` while building the proposed prefix, before `authorized` can obtain source grants.
- `src/incremental-interpretation.ts:129–143` also calls it again while constructing the exact dependency union, before `authorizeSources`.
- `src/evaluation-store.ts:1155–1168` invokes `structuralReport` for saved member and overall reports in this supposedly metadata-only disclosure operation.
- `src/evaluation-store.ts:790–809` reads `body_json`, parses it, and returns the protected derived body. Structural validation is real body hydration even though originals are not resolved.
- The same disclosure function is used by public incremental report/progress authorization at `src/plugin.ts:1506–1513`, before exact-source grants, so the correction belongs in the shared owner.

**Independent reproduction:** the second unchanged witness in `review-authorization-probe.test.ts` uses a real owned child, completes its deterministic increment, then denies that child's exact source union during optional interpretation. A pass-through observation of `structuralReport` confirms that returned parsed bodies actually contain the protected original's authored statement. Observed order:

```text
["protected-derived-body-hydrated", "protected-derived-body-hydrated",
 "protected-derived-body-hydrated", "protected-derived-body-hydrated",
 "protected-grant-denied"]
```

The opportunity rejects before another population or inference effect is created. The source authorization callbacks are external fakes; no product owner or decision path is replaced. The observation calls the real structural reader and inspects its result.

**Why current regression evidence misses it:** `tests/incremental-interpretation-native.test.ts:280–299` watches `report`, original `resolve`, and `freezeRetrospective`, but does not see `structuralReport` inside disclosure planning. Its pass cannot establish no protected derived-body hydration.

**Minimal correction contract / owner:** EvaluationStore must build incremental disclosure metadata from member identities, persisted report identities/checksums, and exact dependency rows without selecting or parsing report bodies. Include pending member-report dependencies and overall retained dependencies; preserve namespace and immutable dependency stamps across asynchronous grants. Existing full structural/body/original checks must still run after the grants. Cover the actual preflight helper and both public incremental readers and optional interpretation callers.

**Correction and re-review:** `src/evaluation-store.ts:1156–1186` now queries bounded report identity/slot/time/checksum metadata and persisted dependency rows only. It does not select `body_json` or call `structuralReport`. Pending member checkpoint identities and hashes join the existing current/retained source union in the disclosure stamp, so a new member publication changes that stamp even if the unique source set is unchanged. Full report integrity checks remain in the authorized reader. The strengthened regression observes actual SQLite rows rather than only public method names. Independent re-review ran seven focused cases, **7 pass, 55 assertions**: denial before any body/original hydration; authorized positive hydration; changed dependencies/member hashes across permission awaits; corruption rejected after authorization; newly published pending checkpoints; earlier S5 dependency denial; frozen recovery after a later unrelated child; and revocation/recovery without another provider effect. The unchanged initial witness now records only `["protected-grant-denied"]` and fails its defect-presence assertion as expected.

**Public-consumer coverage:** the shared-owner SQL regression plus the existing registered summary/concerns/progress denial regressions sufficiently cover the identified public risk. The three registered cases were independently rerun at `6df0eb2`: **3 pass, 21 assertions**. Source tracing shows `plugin.ts:1506–1513` invokes only corrected metadata preflight before awaiting exact-source authorization; `1515–1537` then enters the stamped synchronous read and full report/original validation. There is no distinct pre-grant public body reader left on those paths. The registered tests alone still do not observe every body materialization; the SQL-row owner regression and the inspected caller ordering supply that proof. No concrete remaining public-consumer risk justifies another test implementation for this finding.

## Confirmed behavior and prior finding reconciliation

| Boundary | Assessment and evidence |
| --- | --- |
| Requester review fences — prior MAJOR-01 | PASS in inspected source and 10 registered tests. `review-requests.ts:385–398` projects both captured ceilings into the actual requester's non-preparation domain. `learning-sources.ts:96–115` and `evaluation-subject.ts:250–270` keep that domain distinct from namespace/automatic cursors. `plugin.ts:1031–1043` derives the first preview fence under immutable ceilings and retains explicit replay fences. Tests include another requester, preparation-only/empty domains, selected Session different from requester, concurrent appends, changed originals, legacy subjects, automatic subjects, and paired recovery. |
| Optional ancestry — prior MAJOR-02 | PASS in inspected source and 16 registered tests across hook/purpose suites. Foreground context and capture at `plugin.ts:2182–2286` notify the worker without ancestry walks. `learning-runtime.ts:137–146` runs purpose admission in the existing worker with a bounded signal; timeout/failure blocks that opportunity. Tests cover missing/foreign/cyclic/deep/stalled ancestry, cancellation, intact instructions/context/paired observations, independent-root progress, next-opportunity recovery, and startup. |
| Frozen increment recovery | PASS in inspected source and 11 participation tests. `automatic-learning.ts:393–424` chooses an unfinished frozen head before live discovery and authorizes pinned participation before source resolution. `489–536` revalidates the selected subject/cursors and reauthorizes before publication. The 700-original root-only restart, later denied child, selected child's revocation before any original read, unchanged subject/member/cursor identity, and fresh-work denial all pass. |
| Owned child/grandchild/reuse lineage | PASS within local owner/hook tests. `engineering-dispatch.ts:95–130,151–199` retains dispatch-specific input/ancestry/source windows, unresolved relationships, and independent reused intervals. `plugin.ts:527–540,1086–1140` binds through exact invocation context and native awaited progress before input admission. `478–501` requires actual terminal/input readback before settlement. No Action/Plan/objective prerequisite was introduced. Installed native propagation remains separately owned evidence. |
| Generic/off-route child purpose — prior MAJOR-03 | Contained on supported routes; no universal classification claim. `plugin.ts:449–476,498–501` distinguishes an ordinary root, an exact owned engineering Session, a verified learning ancestor, and unknown child ancestry. Unknown/off-route children are blocked before automatic selection and retrospective interpretation, while raw authorized history remains inspectable. The fixed engineering operation supplies positive purpose for each child/grandchild/reuse interval. Agent names, generic native child creation, and native ancestry alone do not establish it. `learning-sources.ts:138–163` also relies on exact observed invocation/wrapper provenance; a manual wrapper in an ordinary root without an observed outer correlation cannot be guessed into a global learning classification. This explicit limit is retained, not relabeled as solved. |
| Standalone recipient and cancellation/restart fences | PASS within the parallel source assessment and 18 focused tests. `isolated-learning-session.ts:77–148` persists creation intent, checks no parent and empty native history, retains late identities, and refuses recreation/adoption of uncertainty. `evaluator-execution.ts:214–384` retains source-before-reservation ordering, exact claim ownership, current source checks around release, late original result retention, and losing-contender cancellation fences. |
| Restored helper before persisted descendant classification | Source-backed safe admission; immediate classifier completeness is not claimed. `learning-runtime.ts:137–146` classifies before `automatic-learning.ts:393–398` selects. `plugin.ts:449–476,498–501` resolves known learning ancestry and registers it before returning; unknown ancestry blocks. Retrospective readers independently check purpose at `738–755,838–842,918–940,2164–2166`; engineering dispatch rejects learning purpose at `1090–1091`. Raw authorized history remains inspectable. The immediate helper flag reported by the evidence auditor is therefore not itself an execution/source-selection permit. |
| Exact-source authorization and prior S5 context | PASS within the independently checked corrected source and focused routes. AUTH-01/AUTH-02 failed at the initial candidate despite passing lower-level tests; both are now resolved by actual union consumption and metadata-only disclosure. New registered-tool and SQLite-materialization assertions close the specific coverage gaps without replacing the existing selected-source, inherited-context, frozen-recovery, and effect-idempotency checks. |
| Production inference | Remains disconnected by `learning.ts:85–88`: the public execution consumer has no qualified authority, and optional interpretation receives no execution consumer. No production account, provider, spending, or wider source authority is inferred from tests. |

## Verification actually executed

All commands used Bun `1.4.2` at `/tmp/loom-263-review-tools/node_modules/.bin/bun`, from `/workspace/scratch/572b2285fa71/loom`.

| Command / owner | Observed result |
| --- | --- |
| Parent reviewer: `bun test tests/engineering-participation-native.test.ts tests/session-review-boundary-native.test.ts tests/retrospective-purpose-native.test.ts` | 29 pass, 0 fail, 185 assertions. |
| Parent reviewer: `bun test tests/learning-hook-isolation-native.test.ts` | 8 pass, 0 fail, 48 assertions. |
| Parent reviewer: `bun test tests/incremental-interpretation-native.test.ts --test-name-pattern 'interpretation refuses an owned child\|previous S5 dependencies\|frozen interpretation recovery\|source revocation after S5'` | 4 pass, 0 fail, 25 assertions; 8 filtered. |
| Parent reviewer: `bun test tests/evaluator-context-native.test.ts --test-name-pattern 'context authorizes inherited child'` | 2 pass, 0 fail, 12 assertions; 8 filtered. |
| Parallel isolation reviewer: `bun test tests/isolated-learning-native.test.ts` | 9 pass, 0 fail, 46 assertions. |
| Parallel isolation reviewer: `bun test tests/evaluator-execution-native.test.ts tests/evaluator-execution-corrections-native.test.ts -t 'production construction\|result acknowledgement lost across restart\|pre-start cancellation\|recipient source validation\|an abort racing\|explicit canonical cancellation\|losing contender'` | 9 pass, 0 fail, 68 assertions; 54 filtered. |
| Parent reviewer: `bun test /workspace/scratch/572b2285fa71/review-authorization-probe.test.ts` | Both defect witnesses reproduced, 8 assertions. These two witness passes mean the defects are present; they are not product acceptance passes. |

Initial normal focused regressions: **61 passing tests, 384 assertions**. Those checks ran on `fe79c85`; the final candidate changes only the two corrected source paths and their focused tests. Remediation re-review added these observations on their concrete corrected source:

| Command / identity | Independently observed result |
| --- | --- |
| `bun test tests/evaluator-interpretations-public-native.test.ts --test-name-pattern 'registered S5 inherited'` — AUTH-01 source at `0611777`, retained in `6df0eb2` | 3 pass, 83 assertions; 9 filtered. |
| `bun test tests/incremental-interpretation-native.test.ts --test-name-pattern 'interpretation refuses an owned child\|source authorization detects changed\|report corruption remains rejected\|pending incremental disclosure\|previous S5 dependencies\|frozen interpretation recovery\|source revocation after S5'` — `6df0eb2` | 7 pass, 55 assertions; 8 filtered. This selection includes reruns of earlier cases and is not a count of seven newly added tests. |
| `bun test tests/session-learning-public-native.test.ts --test-name-pattern 'public .* authorizes retained earlier originals'` — `6df0eb2` | 3 pass, 21 assertions; 30 filtered. Existing public summary, concerns, and progress routes preserve native retained-source denial before original reads. |
| Unchanged `bun test /workspace/scratch/572b2285fa71/review-authorization-probe.test.ts` — `6df0eb2` | Both defect-presence tests fail because each event list now contains only `protected-grant-denied`. Zero protected population/body hydration was observed. The preserved probe SHA-256 is `bbe0b36ea937b493f5f77d4023c9c7c6da815e84571a3f4f93ef022eeefa996c`. |

No broad suite, typecheck, browser qualification, or installed journey was rerun by this implementation reviewer. Root and the correction owner separately reported their full affected-suite/typecheck results; those were not relabeled as this reviewer's execution. Root separately owns installed reruns/publication/CI; the raw receipt auditor separately owns completeness and claim wording. Prior review's broad-suite and installed PASS claims were not adopted as independently reproduced evidence.

## Remaining acceptance boundary

AUTH-01 and AUTH-02 are closed on the concrete combined source `6df0eb2b891803a9d365b184ca6d87e43a1055f4`, with the original witnesses retained and focused positive regressions preserving authorized reads, inherited dependency handling, frozen recovery, and post-grant integrity. The source-only assessment of the restored-helper classification interval remains exactly qualified above. Complete installed evidence, final published-head CI, and publication wording remain with their assigned owners. No merge approval, production inference authority, general-purpose classifier guarantee, or untested resource/account guarantee is issued here.

## Skills used

- aos-reviewer
- code-analysis
- software-engineering — Reviewer Assessment (`ASSESSMENT.md`)
