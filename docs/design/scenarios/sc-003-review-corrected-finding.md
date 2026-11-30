---
type: Scenario
title: "SC-003 — Review a corrected finding"
description: "Know what was addressed and what the actual check establishes for B."
tags: [loom, semantic-engineering, knowledge, experience]
timestamp: 2026-11-30T00:00:00Z
---

# SC-003 — Review a corrected finding

**Status:** D01 proposed experience design for reconciliation with A01; not a new requirement, accepted interface contract or demonstrated capability.

**Context:** A finding has two propositions. A coder reports addressing one. A scoped check passes on artifact revision A; B subsequently changes the correction.

**Goal:** Know what was addressed and what the actual check establishes for B.

**Journey:** From the finding or artifact B follow the correction and scoped review, original proposition, actual evidence stages and exact A check; follow the inverse relation from A to the finding. Compare A and B, keeping the second proposition visible.

**Failure / edge condition:** Independent CI and assessment references establish shared subject A but not inspection or satisfaction; similar artifact names or different revisions are not equal. A manifest or B PASS label is not proof of B verification. Missing original is a gap; wrong exact reference rejected under BR-003.

**Observable outcome:** Explain the correction's attributed scope, A-only check and outstanding B issue. Preserve the earlier finding; identify need for recheck.

## Derived from

- [US-003 — Assess findings and corrections](/docs/design/user-stories/us-003-assess-findings-and-corrections.md).
- [US-007 — Reconsider earlier conclusions](/docs/design/user-stories/us-007-reconsider-earlier-conclusions.md).
- [Semantic QS-002](/docs/requirements/quality-scenarios/semantic-engineering/qs-002-continue-across-changes-and-interruptions.md) (governing verification, not a replacement).

## References

- R04 §6, SC03; reconciled design scenario, not executed qualification.
- [Shared experience design](/docs/design/design-spec/ds-002-semantic-knowledge-experience.md).
