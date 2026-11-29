---
type: Behavioral Requirement
title: "BR-002 — Discover relevant engineering knowledge"
description: "Recover an actionable decision basis and inspect its permitted evidence without exhaustive history reconstruction."
tags: [loom, semantic-engineering, evidence, requirements]
timestamp: 2026-11-30T00:00:00Z
---

# BR-002 — Discover relevant engineering knowledge

**Priority:** Must if accepted. **Status:** Proposed S01 requirement, derived from maintainer-accepted direction; not yet an accepted obligation or demonstrated runtime capability.

**Statement:** When an authorized human or fresh agent seeks context for a recognizable engineering question or known work/source, Loom shall enable discovery of relevant retained engineering knowledge and selective inspection of its supporting and challenging evidence, without requiring prior knowledge of every contributing Session, record identity or formal work scope.

**Acceptance criteria:**

- For an ordinary ongoing or historical investigation with available relevant knowledge, the consumer can recover the known or qualified intent, significant attempts, applicable decisions/obligations where established, material findings and corrections, assessment scope, unresolved questions and evidence limitations that bear on the requested work. Do not imply that every category is known or that a selection constitutes a complete engineering trajectory.
- From a discovered finding, decision, correction, assessment or identified artifact, the consumer can navigate to permitted original evidence and other materially related knowledge; an overview or excerpt does not replace original evidence. The consumer can refine a bounded selection without knowing internal IDs in advance. Retain learning BR-010's existing known-Scope navigation, shared projection and selective expansion obligations.
- For the same question, subject/revision, selection boundary and effective authorized scope, human and agent representations preserve the same source identities, relationship meanings, authority, qualifications and coverage. A concise representation must retain material qualifications and disclose omissions; different detail levels are acceptable, different meanings are not. Distinct recipient rights and different selections may legitimately yield different content.
- Relevant available counterevidence and unresolved verification that materially qualify a presented conclusion must not be hidden by a positive-only or newer-only view. If selection or access prevents establishing the basis, qualify the conclusion and coverage rather than assert exhaustiveness.
- Discovery, selection, inspection, derived disclosure and transfer remain independently subject to current applicable source and recipient authority; source/relationship existence, counts or labels may themselves be restricted. Give a non-sensitive limitation when more precise disclosure is not permitted.
- Ordinary authorized inspection of a permitted retained original does not require broader protected-source handoff or Evaluator execution qualification. Disclosure or transfer to another recipient remains separately authorized; inspection does not confer that authority.
- Preserve the difference between an empty authorized selection, known absence, omitted/unselected information and unknown coverage. Permit exact authorized reads through existing source owners where supported; do not fabricate inaccessible originals or require unavailable native historical content.
- Context discovery is a read capability, not a requirement to auto-inject every relevant conclusion, schedule work, block a new assignment, establish mandatory coordination, or make an Evaluator run.

**Verification semantics:** Give a human and a fresh agent the same continuation question and authorized, representative knowledge containing a prior hypothesis, its contrary finding, a correction and partial verification. Require recovery of those predefined material items and their basis through supported discovery/expansion, without providing child IDs or a preassembled narrative. Include unrelated work, a misleading similar title, a missing original and differently authorized readers. Compare semantic results on the equivalent scope; compare full restricted outputs for leakage. QS-001 defines the useful-work test; discovery of applicable documentation beyond available identified references is deferred (D3/D4).

## Derived from

- Maintainer-accepted S01 direction: a fresh authorized agent and a human can recover meaningful context, follow findings and corrections, and inspect permitted evidence without reconstructing every historical record.
- [Learning BR-010 — layered engineering history](/docs/requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md) and [BR-005 — source evidence and gaps](/docs/requirements/requirements/learning-retrospectives/br-005-expose-source-evidence-and-gaps.md): preserve the existing navigation and evidence guarantees; the new obligation extends the entry point to the ordinary engineering information need, not only a known Action, Session or objective.
- [Concern BR-002 — expose concerns](/docs/requirements/requirements/concern-records/br-002-expose-concerns-through-ledger-views.md): preserve concern discoverability and existing bounded-view semantics.

## Depends on

- [BR-001 — engineering relationships](/docs/requirements/requirements/semantic-engineering/br-001-establish-useful-engineering-relationships.md).
- [OC-001 — attributed assertions and evidence](/docs/requirements/obligation-contracts/semantic-engineering/oc-001-attributed-assertions-and-evidence.md) and [OC-002 — historical scope and applicability](/docs/requirements/obligation-contracts/semantic-engineering/oc-002-historical-scope-and-current-applicability.md).
- [Learning OC-003 — protected source and derived-report access](/docs/requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md): unchanged source and recipient authority.

## References

- [R01 candidate Anchor at d53b7d75](https://github.com/bateau84/loom/blob/d53b7d7580dd7b43906343a35848ecbd6658a516/docs/anchors/semantic-engineering.md) (candidate).
- R02 G01/G03/G05 and R04 US01–US07, SC01–SC07, §§7–11 (proposed experience scenarios).
