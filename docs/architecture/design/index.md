# Architectural designs

- [What Loom supports and who owns execution](ard-001-implementation-boundaries.md#product-and-ownership)
- [Simple collaboration, native execution](ard-002-coordination.md)
- [Reported progress and contextual questions](ard-003-collaboration.md)
- [Useful context without more orchestration](ard-004-context-relevance.md)
- [Evidence pairing and capture recovery](ard-005-evidence-reliability.md)
- [Review-scoped evidence and whole-work retrospectives](ard-006-learning-evidence-and-review-scope.md)
- [Historical engineering evidence: discovery, originals and selected populations](ard-007-learning-historical-evidence.md)
- [Layered engineering history: shared navigation and dashboard](ard-008-learning-engineering-history.md)
- [Connected engineering trajectories](ard-009-learning-connected-trajectories.md)
- [Frozen objective-scoped retrospective populations](ard-010-learning-retrospective-populations.md)
- [Original-source resolution for frozen retrospective populations](ard-011-learning-original-source-resolution.md)
- [Restricted Evaluator execution lifecycle](ard-012-learning-restricted-execution.md)
- [Historical model routing proposal](ard-013-model-routing.md)
- [Historical subscription quota experiment](ard-014-shared-subscription-quota.md)
- [Provider-free workload planner experiment](ard-015-workload-routing.md)
- [Withdrawn native fallback proposal](ard-016-opencode-v2-safe-live-fallback.md)
- [Durable Evaluator interpretations](ard-017-learning-evaluator-interpretations.md) — Validated results, atomic publication, attributable revisions and authorized readback; controlled mechanics only.

## Evidence assets

- [learning-restricted-execution-source-evidence.json](evidence/learning-restricted-execution-source-evidence.json)

- [Session evaluation and incremental learning](ard-018-session-evaluation-and-incremental-learning.md) — Explicit boundaries and bounded background processing.

- [Semantic engineering knowledge (ARD-019)](ard-019-semantic-engineering-knowledge.md) — A01 architecture candidate for review.

- [Managed scratch and work (ARD-020)](ard-020-managed-workspaces.md) — Explicit directory lifetimes, ownership, native permission and recoverable cleanup.

- [Discover Sessions on the local host (ARD-021)](ard-021-paired-local-session-discovery.md) — Listener, owner decisions and release limits; pairing withdrawn, neutral catalog slice implemented under ADR-004.

- [Find Sessions from every project in the serving database (ARD-022)](ard-022-cross-project-session-discovery.md) — Proposed, seventh revision. Milestone 1, a partial discovery-only increment: eligible roots from every project of the verified database under extended D-1, whichever instance serves, grouped by project and Location directory or Unknown with keyed-digest tokens. Each directory group also carries its exact admitted path, for the rail's group display only (BR-010 at `450a3c77`). Today's history reading and every existing local reference are kept; a new selection from elsewhere answers `changed` or `history-unavailable`. Reading beyond it needs per-row host-database provenance; one question on older records is open. Its directory part is implemented on a local, unreleased branch (not reviewed).

- [Incremental history retrieval (ARD-023)](ard-023-incremental-history-read-model.md) — Store projection, background maintenance and pinned graph reuse.
