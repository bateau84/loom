---
type: Scenario
title: "SC-006 — Encounter incomplete or unauthorized evidence"
description: "Recover useful authorized evidence without false absence or broader access."
tags: [loom, semantic-engineering, knowledge, experience]
timestamp: 2026-11-30T00:00:00Z
---

# SC-006 — Encounter incomplete or unauthorized evidence

**Status:** D01 proposed experience design for reconciliation with A01; not a new requirement, accepted interface contract or demonstrated capability.

**Context:** Human or agent inspecting historical work has some permitted claims but inaccessible originals; grant changes between reads.

**Goal:** Recover useful authorized evidence without false absence or broader access.

**Journey:** Read selection and discovery coverage separately from original resolution. Inspect the actual permitted representation. On interruption or revocation revalidate, explicitly invalidate old continuation if necessary and actually reselect the original safe question/scope. Compare unchanged historical and newly selected current boundary.

**Failure / edge condition:** Empty selection, established absence, partial/failed/stale scan, changed pinned source, digest-only, retained-but-inaccessible native source, equal IDs across namespaces, revoked grant and insufficient surviving evidence. Generic limitation if existence protected; no leaks via labels, counts, edges, errors or cached previews.

**Observable outcome:** With sufficient evidence recover the qualified basis and explain its limits; with insufficient evidence identify need for authorized evidence, not fabricated recovery. Exercise real QS-002 reselection and negative controls.

## Derived from

- [US-006 — Understand evidence limitations](/docs/design/user-stories/us-006-understand-evidence-limitations.md).
- [US-002 — Resume engineering work](/docs/design/user-stories/us-002-resume-engineering-work.md).
- [Semantic QS-002](/docs/requirements/quality-scenarios/semantic-engineering/qs-002-continue-across-changes-and-interruptions.md) (governing verification, not a replacement).

## References

- R04 §6, SC06; reconciled design scenario, not executed qualification.
- [Shared experience design](/docs/design/design-spec/ds-002-semantic-knowledge-experience.md).
