---
type: Quality Scenario
title: "QS-002 — Continue across changes and interruptions"
description: "Retain historical and current meaning during interrupted inspection and changed source access."
tags: [loom, semantic-engineering, evidence, requirements]
timestamp: 2026-11-30T00:00:00Z
---

# QS-002 — Continue across changes and interruptions

**Priority:** Must if accepted. **Status:** Proposed S01 requirement, derived from maintainer-accepted direction; not yet an accepted obligation or demonstrated runtime capability.

**Source and stimulus:** A fresh authorized agent or human resumes an investigation after interruption, compaction, a historical boundary change or a later correction; during selective retrieval an original becomes unavailable or permission is withdrawn.

**Environment:** Known historical subject A, later subject B, an earlier contrary finding, a correction addressing only part of the finding, a scoped A verification and a later B-related assessment. Include a retained permitted original, an unavailable original, an authorized excerpt, and a source that changes from allowed to denied between reads. Include ordinary native child reuse with known and unknown joins where supported. Exercise an existing supported restart/restore boundary; do not assume arbitrary host historical recovery or online restoration.

**Response:** Continue an authorized investigation from a preserved selection/boundary or explicitly require a fresh selection if continuation is no longer valid. Show which knowledge is historical and which is current with its basis; maintain source gaps, scope and contradictory evidence. Recheck applicable authority before subsequent disclosure. A live changed history must not silently masquerade as the same snapshot or mutate an immutable selection.

**Measures and verification:**

- Before interruption, record selected subject/revision, ordered relevant originals and attributable links, qualifications, selection boundary and source access. After resumption compare readback to these originals and the actual later sources. For an unchanged retained scope, continuation neither silently skips material selected evidence nor reassigns originals. A necessary restart is explicit, not a false continuity success.
- Insert a late correction, changed artifact and a contradictory observation. Check the earlier finding and original A verification remain distinguishable and authorized inspectable; report whether each proposition is still supported, challenged or applicability is unknown. No A-only verification is reported as B verification; no handback or successful return alone becomes verified resolution.
- Revoke a source grant between reads, including after supported restore. Inspect complete responses across discovery, summaries, labels, edges, counts, previews, exact reads, errors and continuation. No newly denied detail is disclosed; no denial is reported as evidence that the restricted event never occurred. An allowed non-sensitive limitation is acceptable. Preserve the existing frozen-population, source and recipient constraints.
- Count skipped/duplicated selected members, erroneous revision reassignments, unsupported currentness claims and unauthorized disclosures. For known controlled originals, any silent misattribution, omission under claimed complete coverage or unauthorized disclosure fails. Record how much re-discovery was required and whether a meaningful continuation remains possible; no fixed recovery deadline or all-history availability is assumed.
- Repeat with missing native original content and known capture gaps. A useful retained finding with honest scope is acceptable when the source is inaccessible; claiming recovery of missing content or certifying unobserved admission fails. Verify healthy ordinary work remains usable when optional knowledge processing or learning is unavailable.

## Derived from

- [OC-002 — historical scope and applicability](/docs/requirements/obligation-contracts/semantic-engineering/oc-002-historical-scope-and-current-applicability.md), [BR-002 — relevant knowledge](/docs/requirements/requirements/semantic-engineering/br-002-discover-relevant-engineering-knowledge.md).
- [Learning QS-001 — concurrent attribution](/docs/requirements/quality-scenarios/learning-retrospectives/qs-001-concurrent-execution-attribution.md), [QS-004 — protect derived reports](/docs/requirements/quality-scenarios/learning-retrospectives/qs-004-protect-derived-reports.md), [QS-006 — progressive history navigation](/docs/requirements/quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md): retain their existing guarantees; this scenario exercises ordinary knowledge continuation under changing boundaries, rather than evaluation checkpoint recovery.

## References

- R04 SC02/SC03/SC06/SC07, R03 §§2–4 and §8 (recovery limits), R02 G03/G05/G06.
