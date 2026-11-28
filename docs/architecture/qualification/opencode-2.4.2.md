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

No workarounds are approved for removal yet. The new APIs and remaining limitations above are an upstream-based assessment; installed behavior still needs direct evidence.
