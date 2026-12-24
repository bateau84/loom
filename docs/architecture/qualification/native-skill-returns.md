---
type: Qualification Report
title: "Native skill evidence across a review handoff"
description: "Reproduce a missing observation, then compare an installed native result with the record read by an independent Session after restart."
tags: [loom, qualification, review, skills, history]
timestamp: 2026-12-23T00:00:00Z
---

# Native skill evidence across a review handoff

## First failing boundary

[Issue 291](https://github.com/bateau84/loom/issues/291) describes an empty history after a producer reported eight skills. The original producer's exact calls and configuration are unknown. The following experiment reproduces a cause of this symptom.

On Loom `709c13c7` with automatic capture, OpenCode 2.6.6 emitted a paired native skill start and successful finish. The result contained one text block. The ledger contained the finish with start attribution but no skill receipt. Code Mode returned empty IDs and observations. The capture condition accepted only a string. The history reader correctly returned what had been stored.

An earlier paired control on Loom `f0219aa0` reproduced the omission on both 2.5.1 and 2.6.6. Changing just the extraction of that one text block restored the receipt on both. With capture off, the same empty answer came from a ledger with no start or finish.

## Installed check

Use the packed candidate and isolated host from the [testing guide](../../user-docs/testing.md).
Run `tests/installed_skill_loads.py` with and without `--duplicate`. Only the model is scripted.
The native skill tool is outside Code Mode on the observed hosts. The new reader uses
real Code Mode calls for history, original source and companion access.

1. Install a disposable skill in the isolated HOME under `~/.agents/skills`. The duplicate case also installs a distinct project copy. Identify the selected copy by the actual native result.
2. In an ordinary Session without a Plan, load the skill and independently report a second skill that was never invoked. Record the actual hook call, message and returned text in the private test harness.
3. Stop the process. Start a new host on the same isolated state and authorize a new reader. Require exactly the native ID, its producer, call and message, a matching SHA-256 and no invented work reference. Follow the original query and check that the ledger does not contain the skill body.
4. Check the selected Assessment by path and JSON availability even though it says “unavailable”. QA must be missing, including when only the other installation provides it.

The installed candidate passed with the global skill on 2.5.1 and the project skill under duplicate registration on 2.6.6. These results qualify the exercised hosts and fixture. They do not guarantee a universal precedence order, recover past omissions or prove application by a model.

## Registered controls

Run `bun test tests/review-companions-native.test.ts`. Hold a call open across a task switch and require the initial task. Exercise legacy strings, ordered text blocks, UTF-8 boundaries, unsupported or mixed content, failure, missing start, disabled capture, independent paging and current permission refusal. For a mixed return, require one capture gap and retrieve its diagnostic through `has_gaps: true`. These controls use a simulated registration host. No skill receipt grants permission to read a companion.

## References

- [Layered engineering history](../design/ard-008-learning-engineering-history.md)
- [Assessment and QA skill companions](../../user-docs/review-companions.md)
