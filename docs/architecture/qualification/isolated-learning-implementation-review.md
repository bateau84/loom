---
type: Qualification Report
title: "Isolated learning implementation review — preservation checkpoint"
description: "Preserved incomplete independent implementation review and reproduced recovery defect."
tags: [loom, learning, isolation, qualification, checkpoint]
timestamp: 2026-11-28T00:00:00Z
---

# Isolated learning implementation review — preservation checkpoint

## Verdict

**NO GO / incomplete independent review.** One material recovery failure was independently reproduced. The user stopped this review at a coherent Git preservation checkpoint for a separate OpenCode 2.4.2 baseline upgrade. No final candidate review, installed-host approval, or approval to enable production inference is claimed.

The finding below was observed in the concurrently edited implementation. Later edits were not re-reviewed or rerun before this checkpoint. It therefore remains an open review finding until independently revalidated; the preservation hashes do not imply that each hashed file was exercised by the earlier test runs.

## Reviewed scope and independence

- Base HEAD: `ef4eb3c02b62add05ebcf566eb9d78a740b3e4db`.
- Branch: `feat/227-isolated-learning-coverage`.
- State: uncommitted working tree with ongoing root, source-coverage, and installed-harness edits.
- Accepted scope from the review assignment: standalone Loom-owned learning recipient identified before source/input; isolation from original engineering inputs; same native agent allowed in both roles; narrow explicit engineering dispatch binding; frozen evidence across eligible children/grandchildren; individual reused-child ranges and source permissions; qualified unknown/off-route work; no manual Action, Plan, or objective; preservation of requester-owned review bounds, background ancestry deadlines, recovery and execution safeguards; production inference disabled.
- This pass used that accepted scope, current source, and its own test observations. It did not use the architecture-review report or another agent's verdict as evidence. Context included the parent's accepted-goal summary and the existing MAJOR01/MAJOR02 constraint names, so this is an independent implementation pass within a shared task context, not an entirely context-free review.

Inspected production changes included dispatch and recipient identity owners; plugin dispatch/prompt/observation integration; automatic participant selection and checkpoints; subject and retrospective population handling; source resolution and permissions; evaluator enrollment; the incremental interpretation handoff; and paired backup validator changes. The installed harness and controlled authority changes were inspected statically. Review of the assembled path was unfinished when work stopped.

## Material finding

### MAJOR — Later child permissions block recovery of already frozen work

**Evidence status: FAIL when independently exercised. Remediation owner: automatic-learning/source-coverage implementation owner. Current remediation verification: UNPROVEN.**

`AutomaticLearning.runIncrement` captured live participation and called its authorization callback before deciding to resume an existing frozen pending batch. That made a child enrolled after the original cutoff a fresh permission dependency of the older batch.

The independent reproduction used the real `Store`, `Learning`, `EngineeringDispatches`, `EvaluationSubjects`, and `EvaluationStore` implementations with in-memory SQLite. Only the external authorization decision was supplied by the test:

1. Record 700 engineering originals and run with `maxSources=1000`.
2. Observe a pending batch after the bounded member-processing quantum. Its frozen subject has no participation.
3. Establish, bind, run, and settle a new child dispatch, then record its separate original.
4. Retry the original batch with continued access to every frozen source and a denial for the new child.
5. Observe `Later source read denied` from `src/automatic-learning.ts:405` in the exercised tree. The original batch does not complete.

This is a recovery/liveness failure rather than proof of source-byte contamination. Later activity prevents previously frozen, authorized work from finishing. It violates the accepted isolation of frozen work and undermines durable catch-up under changing child permissions.

The focused remedy is to decide whether an existing frozen head is being resumed before live participant discovery/admission, then authorize its pinned participation only. Live participation belongs to selection of the next batch. A regression must prove that the original batch completes with the same identity and source set, while the later child is still denied for any new selection.

Preserved reproduction: `tests/qualification-receipts/227-isolated-learning-checkpoint/independent-review-late-participant-repro.ts.txt`. This is the exact executed `/tmp` source, including its original absolute imports. A new implementation-owned regression with a related scenario appeared in `tests/engineering-participation-native.test.ts`; it was not independently executed after the stop instruction and does not resolve this finding by itself.

## Verification actually performed

**Focused local baseline: PASS.**

```sh
/tmp/loom-263-review-tools/node_modules/.bin/bun test tests/isolated-learning-native.test.ts tests/session-learning-public-native.test.ts tests/incremental-learning-native.test.ts tests/incremental-interpretation-native.test.ts tests/learning-hook-isolation-native.test.ts
```

Observed result: **61 pass, 0 fail, 640 assertions**, Bun `1.4.2 (744846f84)`, 13.13 seconds. This supports the exercised recipient-creation checks, existing incremental recovery/classification paths, registered public-reader permissions, and ordinary hook isolation. It does not establish complete new multi-Session behavior or installed OpenCode mechanics.

**Independent recovery probe: FAIL.**

```sh
/tmp/loom-263-review-tools/node_modules/.bin/bun test /tmp/loom-227-review-late-participant.test.ts
```

Observed result: **0 pass, 1 fail, 2 assertions**, 656 ms. The failure reached the actual authorization callback for the later child before the frozen batch could resume.

A transcript summary and preservation-time file hashes accompany this report:

- `tests/qualification-receipts/227-isolated-learning-checkpoint/independent-review-observed-results.txt`
- `tests/qualification-receipts/227-isolated-learning-checkpoint/independent-review-preservation-hashes.json`

## Preserved strengths and limits

Source inspection showed a focused dispatch provenance owner with individual input/range bindings, explicit uncertainty states, and an independent fresh-root recipient enrollment. Existing source owners and EvaluationStore remain involved. The focused baseline did not reveal regression in requester reader restrictions or ordinary instruction/source-capture isolation under ancestry failures. These are bounded positive observations, not final approval.

The following remain **UNPROVEN at this review boundary**:

- Independent revalidation of the recovery finding after any correction.
- Final assembled installed-host mechanics, including concurrent dispatches, reuse, nested participation, learning isolation, native handbacks, and exact recipient ordering.
- A final consistent working-tree or commit identity for all production and harness changes.
- New participation and paired-backup suites added during the review, and comprehensive backup/restore compatibility for the new durable metadata.
- Complete review of permission transitions and presentation of participant progress at supported bounds.
- Final typecheck, broad test gates, and clean-candidate qualification.
- OpenCode 2.4.2 compatibility, which belongs to the separate requested upgrade.

Genuine reasoning quality was outside this mechanics review. Production inference remains unqualified; no enablement is approved.

## Skills used

- `aos-reviewer`
- `software-engineering` — reviewer assessment lens from `ASSESSMENT.md`
