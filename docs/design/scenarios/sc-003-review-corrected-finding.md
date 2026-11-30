---
type: Scenario
title: "SC-003 — Review a corrected finding"
description: "Know what was addressed and what the actual check establishes for B."
tags: [loom, semantic-engineering, knowledge, experience]
timestamp: 2026-11-30T00:00:00Z
---

# SC-003 — Review a corrected finding

**Status:** D01.1 reconciled design scenario, proposed for combined C01 re-review; not a new requirement or demonstrated capability.

**Context:** A finding has two propositions. A coder reports addressing one. A scoped check passes on artifact revision A; B subsequently changes the correction.

**Goal:** Know what was addressed and what the actual check establishes for B.

**Journey:** From the finding or artifact B follow the ordinary authored correction and scoped review, original proposition and actual evidence stages. A scoped assessment of exact owner-established Git commit A can discover independently available authorized CI run/attempt/job candidates by that revision, without being supplied a run/job ID or writing a new link. Distinguish assessment subject and CI-reported workflow head; inspect exact permitted attempt/job originals and checkout/test evidence where established, keeping earlier failed/rerun attempts distinct. Starting at an authorized CI attempt/job, navigate the same validated repository/commit association back to the assessment without registering an inverse link. Compare A and B, keeping the material later correction and second proposition visible even if A has many unrelated jobs.

**Failure / edge condition:** CI workflow head A and assessment subject A establish a common commit reference, not that the job checked out A, ran the relevant test, that the reviewer inspected the result, or that an obligation was satisfied. Exercise unknown checkout and a different actual checkout, fork/repository or revision mismatch, unresolved identity, previous failed attempt and high-degree A with differently worded material B correction. A manifest or B PASS label is not proof of B verification. Missing original is a gap; wrong exact reference rejected under BR-003. Denied contributions must not influence results or disclose an association.

**Observable outcome:** Find the independently established same-subject association in both directions, without manual links, explain its two roles and distinguish independently established tested checkout/verification (or its gap) from the reported workflow head. Explain the attributed correction, actual A-only scoped check and outstanding B issue; preserve the earlier finding and identify the justified recheck. Positive independent discovery and consumer explanation are witnessed, not assumed from prelinked fixture or passing status.

## Derived from

- [US-003 — Assess findings and corrections](/docs/design/user-stories/us-003-assess-findings-and-corrections.md).
- [US-007 — Reconsider earlier conclusions](/docs/design/user-stories/us-007-reconsider-earlier-conclusions.md).
- [Semantic QS-002](/docs/requirements/quality-scenarios/semantic-engineering/qs-002-continue-across-changes-and-interruptions.md) (governing verification, not a replacement).

## References

- R04 §6, SC03; reconciled design scenario, not executed qualification.
- [Shared experience design](/docs/design/design-spec/ds-002-semantic-knowledge-experience.md).
