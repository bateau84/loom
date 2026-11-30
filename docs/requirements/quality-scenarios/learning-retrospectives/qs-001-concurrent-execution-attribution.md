---
type: Quality Scenario
title: QS-001 — Concurrent execution attribution
description: Keep events and review sources correctly attributed despite parallel, reused, nested or changing execution context.
tags: [learning, concurrency, provenance, quality]
timestamp: 2026-11-30T00:00:00Z
---
# QS-001 — Concurrent execution attribution

**Priority:** Must. **Status:** Proposed for independent requirements assessment; not an implemented or verified runtime capability.

**Statement:** During concurrent or nested subagent execution, invocation reuse, retry, and mid-flight scope changes, captured evidence shall remain attributable to its true known execution and work revision, and uncertain relationships shall remain explicitly unqualified.

**Acceptance criteria:**
- A late tool result after another Task becomes selected retains the source invocation/selection established at its start.
- Two dispatches sharing a child Session do not borrow each other's results. Ambiguous reused native call IDs or opaque tool wrappers do not become confident cross-pairs.
- Review findings created concurrently with producing tasks retain the reviewing execution's author and exact subject links, not the source task's author.
- Any unsupported host identity results in an inspectable coverage gap rather than false observed completeness.

**Verification semantics:** Trigger concurrent/nested work, reused child Sessions, overlapping calls with equal arguments, late finishes and changed focus. Inspect persisted evidence after restart for false pairing or reassignment; a single incorrectly matched event falsifies this scenario.

## Derived from
- [BR-001 — Preserve execution attribution](../../requirements/learning-retrospectives/br-001-preserve-execution-attribution.md)
- [BR-002 — Preserve historical work scopes](../../requirements/learning-retrospectives/br-002-preserve-historical-work-scopes.md)
- [BR-004 — Preserve review basis](../../requirements/learning-retrospectives/br-004-preserve-review-basis-and-verdict.md)

## Proposed S01 amendment — ordinary native shared-turn controls

**Status:** Proposed additive verification clarification; all existing acceptance criteria remain. “Do not borrow each other's results” means no unsupported exclusive attribution, not a requirement to split shared native work into invented individual outcomes.

**Environment and stimulus:** In an actual supported native journey with ordinary delegation, arrange separate parent call identities for initial work and concurrent follow-ups to a running child, plus a direct non-dispatch input. Include a nested dispatch, idle reuse, changed work selection, permission denial and interruption before admission, a positively admitted input interrupted or pending before delivery or demonstrated execution, a delivered input with participation unestablished, a positively witnessed contributing input, dropped attribution observation and a supported restart/compaction case. Establish the expected facts using independently qualified native evidence, not prompt matching, names, timestamps or the implementation's own asserted join.

**Response and measures:** Match each positively observed call-to-input relationship and actual child; distinguish evidence of admission, separate delivery, and actual participation in a turn or attempt. For the admitted-only and delivery-only cases, preserve the positively established stages without certifying unsupported participation or individual work. Mark unknown delivery/participation as unknown rather than asserting non-delivery/non-execution without positive evidence. Retain the single shared turn boundary and outcome for its proven contributing inputs. Count incorrectly joined admissions, invented individual outcomes, duplicated originals, incorrectly asserted admissions, deliveries, participation or cancellations and historical scope reassignments; any such error fails the relevant existing invariant. Missing receipts remain explicit; do not infer admission or non-admission from unavailable history. Confirm unrelated/independent input has no invented dispatch origin, and parent cancellation alone is not reported as child cancellation. Confirm normal supported native delegation requires no alternate agent tool or manual lineage registration. Distinguish this factual coverage from evaluation eligibility and permission. Measure and disclose the unqualified cases, including host limitations; do not certify full native integration on a fixture that bypasses the actual supported path.

[Learning OC-001 proposed S01 amendment](/docs/requirements/obligation-contracts/learning-retrospectives/oc-001-host-observation-and-dispatch-provenance.md) governs these meanings; R03 §§2–4, 7–9 supplies research evidence and limitations, not a production-readiness claim. Ordinary knowledge consumers are covered by [S01 BR-001](/docs/requirements/requirements/semantic-engineering/br-001-establish-useful-engineering-relationships.md).
