---
type: Qualification Report
title: OpenCode 2.4.2 compatibility candidate
description: Exact SDK and installed CLI upgrade; qualification evidence pending.
tags: [opencode, upgrade, compatibility, qualification]
timestamp: 2026-11-28T00:00:00Z
---

# OpenCode 2.4.2 compatibility candidate

Status: **UNPROVEN — do not treat dependency installation as installed-host qualification.** Base: Loom main at `687c0029ccb1f8231765aad271e87a5af3d1fd76`. This change must not enable production Evaluator execution, managed routing, native automations owned by Loom, or broaden source access. No changes to #263. The 2.3.0 report and historical version-bound evidence remain unchanged.

The exact `@opencode/plugin@2.4.2` manifest was resolved using pinned Bun 1.4.2 in [isolated CI](https://github.com/bateau84/loom/actions/runs/46188689254), and a frozen install (without lifecycle scripts) passed there. The committed lockfile is the generated patch, not guessed integrity values. Normal frozen installation, all applicable existing checks, packed installation and independent review remain necessary.

## Upstream behavior and compatibility risks

Primary sources: [2.3.1](https://github.com/anomalyco/opencode/releases/tag/v2.3.1), [2.3.2](https://github.com/anomalyco/opencode/releases/tag/v2.3.2), [2.4.0](https://github.com/anomalyco/opencode/releases/tag/v2.4.0), [2.4.1](https://github.com/anomalyco/opencode/releases/tag/v2.4.1), [2.4.2](https://github.com/anomalyco/opencode/releases/tag/v2.4.2).

- [#64324](https://github.com/anomalyco/opencode/pull/64324): unique inner Code Mode invocation IDs. Permission prompts still use the outer execute row. Do not reinterpret old ambiguous hook records or assume unique inner IDs establish a durable parent/child dispatch-purpose binding.
- [#64026](https://github.com/anomalyco/opencode/pull/64026): outstanding jobs determine subagent report state, not a heading in the child's text. Terminal client metadata and the parent's report state can differ; a running report is not completed engineering evidence. Old outbox rows replay using their original format.
- [#63699](https://github.com/anomalyco/opencode/pull/63699), [#64290](https://github.com/anomalyco/opencode/pull/64290): shell timeouts can now background a job and background compaction is default-enabled. Scripted qualification must explicitly control compaction settings where deterministic request counts are required and separately observe background behavior; no relaxation of existing controls.
- [#65296](https://github.com/anomalyco/opencode/pull/65296), [#65747](https://github.com/anomalyco/opencode/pull/65747): automations are default-enabled. Isolated compatibility hosts must not accidentally run automations; Loom must not register any. Plugin-managed creation/list/deletion and silent automation child behavior are candidates for a separate refactor, not authenticated engineering intent.
- [#64515](https://github.com/anomalyco/opencode/pull/64515): tool hooks expose tool definition and Code Mode indication. Candidate future source for evidence pairing; a hook is not proof of complete durable native message history.
- [#63814](https://github.com/anomalyco/opencode/pull/63814): model/provider lists can be partial during asynchronous plugin startup. Preserve exact readiness and fail-closed guards; do not use sleeps as proof of registration.
- [#65980](https://github.com/anomalyco/opencode/pull/65980): Promise plugin adapter honors abort signals, including pre-aborted mutation calls. Already-completed effects cannot be assumed to roll back.
- [#66215](https://github.com/anomalyco/opencode/pull/66215): recursively relocates same-location children. Different-worktree children remain in place, child move failures are warnings, and cancelling a queued parent move may not undo child moves. Previously stranded children are not repaired.
- [#63669](https://github.com/anomalyco/opencode/pull/63669): agent-specific selected/unselected instructions use native instruction sources and survive compaction. Evaluate replacing static context-hook instructions later, not dynamic Loom work context or role policy in this upgrade.
- [#66348](https://github.com/anomalyco/opencode/pull/66348): sending to archived sessions now unarchives them. Reads must stay read-only.
- [#65899](https://github.com/anomalyco/opencode/pull/65899): blanket tool denies remain effective after narrower denies. Keep Loom's independent permission checks and negative controls.

## Required qualification

Run the existing core, native and Python suites, production/fixture typechecks and all applicable packed/installed workflows at the exact reviewed head. Exercise inner call identity and outer permission identity, background child settlement and parent wake, agent instruction delivery and compaction, cancellation before mutation and during calls, same-location recursive relocation and excluded worktrees. Prove no Loom automation or inference is activated. Preserve Stage 3, S5 publication/recovery, historical originals, and routing/source-access negative controls. Keep isolated 2.2.6 recovery and 2.0.29 Code Mode search fixtures version-bound. Do not erase old records or claim qualification from upstream tests.

## Observed compatibility and regression evidence

These are intermediate observations, not final-head CI or independent approval.

- [Original 2.4.2 question qualification failure](https://github.com/bateau84/loom/actions/runs/46189497425), [retained audit](https://github.com/bateau84/loom/actions/runs/46189497425/artifacts/15280868849): the switched deny-all agent exposed an **empty** provider tool catalog. Actual attempted shell and skill invocations were both rejected as unavailable. The old expectation that the skill tool remained visible is obsolete following upstream #65899, not evidence of a permission bypass.
- [Production-question run at `4e24524f`](https://github.com/bateau84/loom/actions/runs/46190743082): the updated deny-all oracle and scoped native skill allow/deny control passed. A permitted reader actually loaded the registered sentinel skill, while the scoped denied skill remained visible but invocation returned the exact native permission error without leaking the sentinel. Recursive relocation also passed. A later structured-question check revealed the separate inner/outer ID distinction; the native permission request refers to the outer execute row, while actual inner tool hooks carry a unique ID ([retained audit](https://github.com/bateau84/loom/actions/runs/46190743082/artifacts/15281363122)). Require both observed IDs, the same Session, agent and assistant message, and the outer ID in the permission request. Preserve rejection, no-write and no-delivery assertions.
- [Focused installed qualification at `16856cf0`](https://github.com/bateau84/loom/actions/runs/46191503392/job/141123077826): five checks passed on the packed plugin and exact isolated host. Native agent selected/unselected instructions reached provider inputs and survived compaction; cancelling an in-flight Promise wait rejected the waiter while the target continued; quoted background headings did not fake outstanding work; a real timed-out foreground shell produced the expected running report followed by completed settlement; and test-only plugin automation CRUD plus a one-shot child completed without reporting to or waking the parent. These checks do not authorize production automations or establish an engineering-purpose identity.
- Keep the historical 2.3.0 modeled witnesses and digest-checked retained trace separate from `test_native_request_identity_242.py`, which checks the installed 2.4.2 hook declaration field sets. Neither check proves account binding or durable attempt identity.

- [QA-B source proof at `3cf09ffd`](https://github.com/bateau84/loom/actions/runs/46191722054/job/141123913395) reached the user-correction phase, then failed its explicit idle bound on markerless inputs. The [focused installed audit](https://github.com/bateau84/loom/actions/runs/46191503392/artifacts/15281641474) observed actual 2.4.2 child reports in `<background-result kind="subagent" ...>` envelopes, whereas the scripted QA-B source provider only recognized 2.3.0's `<subagent ...>` format. The fixture now recognizes both exact completed-only child envelope formats as no-ops and rejects malformed, other-kind, noncompleted and continuation-conflicting reports, with regression tests. No timeout or source gate is relaxed.

Final qualification requires the exact final candidate's applicable CI checks and independent review. No workarounds are approved for removal; the upstream capabilities are qualified only to the observed boundaries.
