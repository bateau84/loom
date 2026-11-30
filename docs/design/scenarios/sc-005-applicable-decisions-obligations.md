---
type: Scenario
title: "SC-005 — Discover applicable decisions and obligations"
description: "Discover governing constraints and useful non-governing knowledge."
tags: [loom, semantic-engineering, knowledge, experience]
timestamp: 2026-11-30T00:00:00Z
---

# SC-005 — Discover applicable decisions and obligations

**Status:** D01 proposed experience design for reconciliation with A01; not a new requirement, accepted interface contract or demonstrated capability.

**Context:** Engineer changes historical retrieval; earlier advice recommends broad access while accepted source-access/frozen membership obligations may constrain it.

**Goal:** Discover governing constraints and useful non-governing knowledge.

**Journey:** Start from question or document. Inspect corpus, concept, locator and referenced revision, authority and applicability basis. Follow a version-specific association to a finding or artifact and back. Compare established document continuity with old pinned revision and current representation.

**Failure / edge condition:** Same path in another corpus, unrelated replacement at old locator, partial/mixed scan, unknown worktree authority or proposed document. Alignment does not verify satisfaction and advice cannot override accepted authority.

**Observable outcome:** Explain why governing obligations apply where established and why related proposals or old verification do not silently govern. Exact permitted original read independent of discovery; no applicability oracle.

## Derived from

- [US-005 — Discover applicable knowledge](/docs/design/user-stories/us-005-discover-applicable-knowledge.md).
- [US-002 — Resume engineering work](/docs/design/user-stories/us-002-resume-engineering-work.md).
- [Semantic QS-001](/docs/requirements/quality-scenarios/semantic-engineering/qs-001-context-recovery-amid-unrelated-work.md) (governing verification, not a replacement).

## References

- R04 §6, SC05; reconciled design scenario, not executed qualification.
- [Shared experience design](/docs/design/design-spec/ds-002-semantic-knowledge-experience.md).
