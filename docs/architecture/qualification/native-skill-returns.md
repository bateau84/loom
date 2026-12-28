---
type: Qualification Report
title: "Native skill evidence across a review handoff"
description: "Reproduce a missing observation, then compare an installed native result with the record read by an independent Session after restart."
tags: [loom, qualification, review, skills, history]
timestamp: 2026-12-28T00:00:00Z
external_refs:
  - relation: verified_by
    path: tests/installed_skill_loads.py
  - relation: verified_by
    path: tests/engineering-history-tools-native.test.ts
  - relation: verified_by
    path: tests/review-companions-native.test.ts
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

The original installed check passed with the global skill on 2.5.1 and the project skill under duplicate registration on 2.6.6. These results qualify the exercised hosts and fixture. They do not guarantee a universal precedence order, recover past omissions or prove application by a model.

The extended check also requires an eligible reader after restart and
exactly two producer skill boundaries, with no gap or truncation. Re-run
on the installed candidate to qualify these additional assertions.

## Registered controls

Run `bun test tests/review-companions-native.test.ts`. Hold a call open across a task switch and require the initial task. Exercise legacy strings, ordered text blocks, UTF-8 boundaries, unsupported or mixed content, failure, missing start, disabled capture, independent paging and current permission refusal. For a mixed return, require one capture gap and retrieve its diagnostic through `has_gaps: true`. These controls use a simulated registration host. No skill receipt grants permission to read a companion.

## Installed observation limits

This separate compatibility probe uses OpenCode 2.6.7, SDK 2.4.2 and a
packed plugin. The baseline is Loom `66a0738b`. This check leaves the pinned
qualification host unchanged. The model is local and scripted. The test uses an
isolated home, temporary project and independent reader. The report
keeps counts and comparisons only.

```sh
python3 -B tests/installed_observation_limits.py \
  --opencode "$CLI" --plugin "$PLUGIN" --artifact "$ARTIFACT"
```

Use the same CLI, installed plugin directory and package archive as in
the installed check. To repeat the YuHaul control, add
`--yuhaul /path/to/trusted/local/repo --okf /path/to/okf-mcp`.
The probe checks out `d8ec06d9` in a disposable clone.
Both modes require an attributed finish for each bounded or oversized
result. A missing finish, missing reason or digest for a partial result
fails the check.

### A skill can be shortened after capture

The original YuHaul comparison matched all 18 native calls to receipts.
One deliberate long load had a different stored text digest. The probe
matches a native skill call to the next context and provider request by
call ID. One run gave 80,417 bytes at the tool hook, then 51,260 bytes in
both the context and provider request. Their text was identical and
included a cut notice. The receipt matched only the hook. Temporary
paths affect byte counts. The probe checks relationships instead of
hard-coding a size threshold.

The corrected reader reported `changed` and returned a context source.
The source digest matched the context text. A short skill returned `same`
after an independent reader restarted on 2.5.1 (single installation) and
2.6.7 (duplicate installation). Registered controls also require `unknown`
for absent, duplicate, mistargeted or suppressed samples, namespaced and
provider-executed parts on either side, and earlier cutoffs.
A later plugin or transport can still change the provider input. An
unmatched call, ambiguous match or missing later request leaves delivery
unknown. The qualification does not claim final model exposure.

### A completed MCP tool can lose its finish

The native result includes both structured `output` and text `content`.
`Observer.after` computes a digest of the entire result before recording
the finish. The canonical serializer caps this representation at 1,048,576
JavaScript string units. Code Mode sees only the projected value.

| Case | Code Mode characters | Hook characters | History at 66a0738b |
| --- | ---: | ---: | --- |
| Synthetic control | 56,626 | 113,305 | Paired |
| One unit below budget | 524,261 | 1,048,575 | Paired |
| One unit over budget | 524,262 | 1,048,577 | Start only |
| Original projected size, synthetic | 550,911 | 1,101,875 | Start only |
| YuHaul `get_index` | 56,626 | 118,607 | Paired |
| YuHaul `validate_doc` with `type=all` | 550,819 | 1,133,619 | Start only |

The last two rows reproduced with clean OKF-MCP 1.4.1 and 1.4.2 builds.
The original run used a modified build and did not record the raw hook
or warning. This reproduces the mechanism without claiming to recover
every historical cause. The native after hook and outer call both
completed. The plugin logged a processing-limit warning, with no durable
capture gap. A clean gap filter alone cannot establish coverage.

On the candidate all six rows had paired starts and finishes. Each former
start-only case had `capture_gap: true`, `result-processing-limit` and a
null history digest. A second reader found the gap with `has_gaps: true`.
All bounded controls, including a small call after the large return, had
digests and no gap. The two real builds produced the same outcome.
The validator ran in the host. Its projected value reached Code Mode intact.

Run `tests/processing-limits.test.mjs` via `bun run test:core` for repeated,
ambiguous and capture-off completions. Run
`bun test tests/review-findings-native.test.ts` for the SDK error projection,
including over-budget messages and failed inserts.

## Capture visibility after a missed start

Run `bun test tests/engineering-history-tools-native.test.ts tests/review-companions-native.test.ts`.
These controls use registered hooks and SQLite. They exercise the following
failure cases independently of a live provider.

| Probe | Required observation |
| --- | --- |
| Fail a before hook with a 1,100,000-character input in a sibling Session. Read a second Session, then make a normal skill call there. | `reader_capture` warns of degraded pairing even before the second Session has any records. No receipt or sibling identity leaks. A subsequent start and unpaired finish remain visible. |
| Complete a skill with automatic capture off. | The reader reports `off`. No synthetic gap or receipt appears. Past off periods can remain unknowable. |
| Return unsupported or oversized content, fail a call and omit a start. | Distinguish omission reasons, skill IDs, errors and unpaired finishes. No content appears in the response. Only a successful, paired, supported return contributes a receipt. |
| Hold a start open, freeze the cutoff and then complete it. Leave a nested tool open. | `has_gaps:true` finds the unfinished start. A later paired finish clears it only on a fresh read. Filtering cannot hide the finish from pairing. The stored capture flag stays unchanged. |
| Insert 2,050 open skill starts with a receipt page size of one. | The independent summary flags truncation after 2,048 boundaries and supplies no receipt cursor. |

Reconcile the host event stream separately when diagnosing a crash. A
receipt describes the return observed by Loom. It cannot establish that
the host persisted a completion or that the model received the full text.

## References

- [Layered engineering history](../design/ard-008-learning-engineering-history.md)
- [Assessment and QA skill companions](../../user-docs/review-companions.md)
