---
type: Behavioral Requirement
title: BR-012 — Show recorded statistics for a Session and its descendants
description: Consolidate recorded activity, team counts and breakdowns across eligible Session families.
tags: [history, dashboard, sessions, statistics, requirements]
timestamp: 2026-12-18T00:00:00Z
---

# BR-012 — Show recorded statistics for a Session and its descendants

**Priority:** Must. **Status:** Accepted dashboard direction, not verified delivery.

**Statement:** At the top of an admitted Session’s page, show the operator that
Session’s recorded totals including eligible descendants. Apply this scope
to every Session statistic wherever shown. Separate figures may explain
but never replace consolidation. If a scope cannot be counted, show the
limit instead of an unsupported number. Neither choosing a Plan nor opening
only part of the journal changes what the summary means.

## Acceptance criteria

- **What is counted.** Use Loom’s eligible retained records: finished tool calls
  of any kind, completed and errored skill-tool calls, and successful native
  skill-load receipts. A finished skill call without a successful load receipt
  is not a recorded load. Keep the skill, acting-agent and recorded-work
  breakdowns and the recorded skill-content check distinct. Do not infer
  work from an absent work label or merge different recorded Actions or tasks
  because their displayed names match.
- **Team and breakdowns.** Count eligible journal entries by recorded acting
  agent across all pages and contributing Sessions, including agents seen
  only in descendants. Do not substitute loaded entries, dispatch targets,
  unique people or skill receipts for entry counts. Preserve permitted
  agent labels; an unattributed group does not identify one person. For
  skill loads, reconcile combined skill, agent and recorded Action/task
  groups to the load count and each group's included, not included and
  unchecked content counts to that group. Combine only established matching
  group identities. A family link or repeat display contributes nothing;
  a finished dispatch tool call counts once like any other finished call.
- **Who contributes.** Combine selected and descendant facts, not nested
  totals. Own statistics are for the selected Session only.
  Descendant statistics exclude it, its ancestors and its siblings. Include
  eligible descendants at any depth through established, independently
  eligible family links. Do not bridge an ineligible or unestablished link.
  Count each contributing Session once and count each of its eligible facts
  once for the applicable measure, even if it was reached more than once or
  reused across calls. Compute totals and breakdowns against one consistent read of
  eligible recorded facts; do not treat results from separate page visits as
  one read. The witness-only journal fallback supplies no retained statistics;
  witnessed entries alone cannot substitute for family totals.
- **Attribution.** Apply BR-013 to the selected Session, every contributing
  relationship and its facts. Preserve supported historical measures with
  their attribution limits visible alongside the affected figures and
  breakdowns. Do not assign uncertain activity to a current generation,
  count a reported recipient as family evidence, or merge known replacements.
  If a necessary join is unsupported, do not claim a tally that depends
  on it. A stale result cannot restore that tally. A subtotal qualification
  about membership does not explain uncertain attribution; distinguish both.
- **What numbers mean.** A number describes Loom’s eligible recorded facts,
  not all activity that occurred. Zero recorded loads means there were
  eligible finished tool calls but no eligible successful load receipt in
  that counted scope. If there are neither finished tool-call facts nor
  load receipts, show not counted rather than reporting numerical measures
  for that tool/load scope. Judge team coverage separately by eligible entries.
  No descendant counted is not zero descendant work and
  does not establish that there are no descendants.
- **Family A limits.** If the selected Session or any parent reached in
  its traversal exceeds 2,000 raw immediate child rows (BR-010),
  that combined answer is unavailable, including for every ancestor whose
  traversal reaches that parent. More than 20,000 raw child rows across
  one traversal makes only that combined answer unavailable; this second
  limit changes no Timeline links or other independent reads. Both limits
  count before eligibility filtering. Equality alone triggers neither.
  Hidden rows may affect availability only as allowed at these thresholds;
  reveal no hidden identity, count, cause or distinct threshold signal.
  Do not release a prefix subtotal on either overflow. Keep independently
  supported own figures marked selected Session only, descendant coverage
  unknown. Otherwise show unavailable.
- **Coverage.** When a combined tally is supported but completeness is
  not, show it as a subtotal for the Sessions actually counted. An
  unsupported, interrupted or bounded read does not on its own establish
  that any eligible member was omitted. Claim an omission only with evidence
  of an omitted eligible member and only where disclosure permits. Claim
  complete coverage only when both eligible membership and the corresponding
  tally are established; finishing the returned lists does not by itself
  prove native membership is complete. Successive per-parent reads plus
  one consistent boundary for eligible facts establish, at most, a recorded
  subtotal for the selected Session and counted descendants together, not
  complete family membership. Apply that qualification even when no limit
  was reached; it does not itself assert an omission.
  Distinguish not counted (the read
  establishes that no facts were counted for that scope) from unavailable
  (the read cannot establish a tally), where the distinction can be disclosed.
  Neither is zero. Use a nonrevealing qualification where more detail would
  disclose protected membership, and do not reveal protected members or
  records through counts, differences, labels, reasons, or navigation state.
  Qualify each affected figure and breakdown, including a selected-only
  result when descendant coverage is unknown. Never turn a denied combined
  read into an allowed subtotal by dropping a contributor (OC-003).
- **Inspection and return.** A reader can follow the eligible family links
  and inspect measures and breakdowns rooted at each reachable Session.
  That read has its own evidence boundary; it need not reproduce the
  earlier subtotal. A Session’s eligible journal link remains usable even
  when a shared counting limit excludes it from the subtotal. Leaving the
  Session or losing admission cannot cause stale statistics to be shown
  as a current answer; unavailable statistics do not disable independently
  eligible journal or Plan reads.

These measures do not establish which dispatch used a child, how many
dispatches or runs occurred, whether a skill was applied, elapsed work time,
or which files were edited. The requirement adds no new sources, permissions,
capture or retention.

## Verification semantics

In the ordinary installed browser, choose a Session with eligible descendants
at two depths. Compare the consolidated statistics with the equivalent
authorized projection. For example, three recorded loads in the selected
Session, two in a reused child and two in its child yield **seven** at the
root and **four** at the child. Two dispatches do not double the child's
loads. Verify all four tool/load measures and applicable breakdowns against
source facts, including same-title distinct Actions. With two entries by
one agent at the root and three by that agent below it, expect five even
before paging, plus a separate descendant-only agent where present. Follow
the immediate-child links, verify each new scope’s breakdown, and return
without losing the parent context. A Plan switch must not change the scope.

Compare 2,000 and 2,001 immediate rows at a nested parent and 20,000 and
20,001 traversal rows with each parent below its limit. Include hidden rows
crossing each threshold. Check affected ancestors, unaffected navigation
at the traversal limit, own-only labeling and nonrevealing output. Add an
eligible child to an already-read parent while another branch is read:
one consistent tally over counted contributors cannot justify a family
total. At an eligible counting budget exactly filled with nothing left,
do not claim omission.

Compare older activity lacking fingerprints with a supported descendant
and a detected replacement. Verify qualified historical figures where
supported, no transferred counts or stale restoration, and no extra team
entry or load from fingerprint tracking.

Exercise recorded tool calls with no load, no qualifying facts, a supported
subtotal at a counting limit, and a descendant read that stops without
evidence of omission. Distinguish a Session outside the statistics budget
from one outside the journal eligibility ceiling. Verify that a denied or
out-of-scope branch does not change what is disclosed about protected
membership and that a witness-only journal has no retained statistics. Compare
displayed and serialized answers under the existing disclosure and progressive
navigation checks; these cases do not replace genuine installed proof.

## Derived from

- Operator's best-effort attribution adjustment on the same Action,
  `b5ac80ef-1972-43f0-b3fd-b43269626bf3`; no change to Family A or U2.

- Operator's Family A acceptance, 2026-12-18, recorded by General on the
  Action below in `9d6784a9-cf6b-4d1f-9d34-fb2ee24e82a8`. The successive-read
  qualification (U2) applies the existing membership requirement.

- Operator feedback after testing `168b104d`, 2026-12-18, same Action:
  “all statistics in a parent session must consolidate statistics from a
  child session as well.” This includes the displayed Session team counts.

- Operator’s 2026-12-17 dashboard direction on Action
  `e3d57090-6332-4e77-9edf-b81ef452a3a5`: put statistics at the top of the
  Session page and include sub-Sessions in their scope.

## Depends on

- [Best-effort Session attribution (BR-013)](br-013-separate-session-generations.md).

- [Session discovery and family links (BR-010)](br-010-layered-engineering-history.md).
- [Protected source and derived-report access (OC-003)](../../obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md).

## References

- [Existing recorded measures (ARS-020)](../../../architecture/spec/ars-020-session-skill-load-statistics.md) (section "Scope").
  Reference for what is counted, not for the earlier direct-child display.
- [Progressive history navigation checks (QS-006)](../../quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md).
