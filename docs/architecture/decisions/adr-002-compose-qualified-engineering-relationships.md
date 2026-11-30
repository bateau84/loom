---
type: Architectural Decision
title: ADR-002 — Compose qualified engineering relationships
description: Retain canonical source ownership and compose bounded engineering relationships instead of maintaining an independent semantic graph.
tags: [architecture, decision, semantic-engineering, evidence, history]
timestamp: 2026-11-30T00:00:00Z
---

# ADR-002 — Compose qualified engineering relationships

**Status:** A01.1 reconciliation candidate for targeted independent C01 re-review. Selection is an architectural decision, not implemented conformance or authorization expansion.

## Decision question

How should Loom establish and expose meaningful engineering relationships across ordinary work, including independently established non-native subject references and supported native facts, without requiring an Action, Plan, Objective or retrospective?

At the examined [baseline 1e4a89022](https://github.com/bateau84/loom/tree/1e4a89022bf275ba8146ff93d7b42b91ebb91fe3), EngineeringConnections builds transient adjacency from owner-specific snapshots. EngineeringHistory has bounded projection and independent owner fences. Store, ObjectiveIndex, ReviewRequests, EngineeringDispatches and original-source owners own distinct evidence, versions and admission rules. ARD-009 explicitly avoids turning coincidental shared attributes into trajectory membership. S01 requires automatic factual associations where positive evidence establishes them, not generalized inferred membership. These are compatible.

## Derived from

- [Semantic engineering Anchor](/docs/anchors/semantic-engineering.md).
- [BR-001 — useful relationships](/docs/requirements/requirements/semantic-engineering/br-001-establish-useful-engineering-relationships.md).
- [BR-002 — relevant knowledge](/docs/requirements/requirements/semantic-engineering/br-002-discover-relevant-engineering-knowledge.md).
- [OC-001 — attributed assertions and evidence](/docs/requirements/obligation-contracts/semantic-engineering/oc-001-attributed-assertions-and-evidence.md).
- [OC-002 — historical scope and applicability](/docs/requirements/obligation-contracts/semantic-engineering/oc-002-historical-scope-and-current-applicability.md).

## Drivers

- Source identity, provenance, qualification, authority and historical revision must survive composition and recovery.
- Factual relationships must become discoverable without manual registration or mandatory work organization, including positive common-subject associations.
- Selective discovery must be useful to an unfamiliar consumer without unbounded foreground work or unauthorized discovery/disclosure.
- Existing source owners advance independently. Preserve review mandates, historical dispatch bindings, learning eligibility and frozen populations.
- Native historical discovery now has a demonstrated native path in R06.1. Do not duplicate its transcript index or infer exact source resolution or recipient release from it.
- No new model dependency, canonical undertaking identity, capture/retention policy or source authority is justified.

## Alternatives

| Alternative | Mechanism and benefit | Cost, failure and authority consequences |
| --- | --- | --- |
| A. Qualified source-owner composition | Extend existing transient adjacency and bounded owner lookups. Establish facts at source boundaries, persist authorized irreconstructible facts/attributed assertions at their natural owner, compose compatible endpoint references on demand. Inverse navigation uses the same relation. | Read-time joins and candidate selection need bounds, source-specific version checks and current authorization. An unavailable owner yields a qualified gap or coherent-view failure. No replicated canonical graph or independent graph migration; retained source owners remain responsible for original truth. |
| B. Persistent unified association graph | Maintain durable graph nodes/edges for all eligible source identities, populated by capture and reconciliation. Can support efficient inverse lookup and repeated traversal at larger scale, including when some source owners are temporarily unavailable. | Requires versioned source reconciliation, retention/deletion, partial failure and restart repair, source namespace handling, access filtering before discovery and disclosure, consistency with frozen populations and original owners. A stale or orphaned edge can become an incorrect fact or leak protected existence. Making it authoritative duplicates source semantics; making it derived still requires invalidation/rebuild and qualified source checks. No measured need presently justifies that machinery. |
| C. Independent readers plus caller composition | Keep each existing reader as-is and ask humans/agents to search, resolve and correlate sources. Native search/read and OKF can improve candidate discovery without central persistence. | Lowest implementation change but repeats qualification and joining work in each consumer, requires source IDs or exhaustive enumeration, and risks divergent semantics, unsupported joins and uneven authorization. Cannot by itself meet automatic factual association, equivalent views or representative QS-001/002 consumer outcomes. Native search excludes tool outputs and does not replace qualified semantic relation navigation. |

## Decision

Select **A: qualified composition from existing source owners**. Extend EngineeringConnections and EngineeringHistory with owner-qualified endpoints, bounded discovery and inverse lookup; reuse source-specific original resolution and authorization. Preserve new facts or authored associations only where their existing owner cannot otherwise reconstruct the authorized evidence. General associations not expressible by existing ledger evidence IDs, review or objective relations belong to the originating append-only responsibility, not a new mandatory Objective. Derived adjacency is transient; a source-local keyed lookup or rebuildable bounded acceleration may support efficient navigation without becoming a new authority.

A01.1 retains A and resolves its load-bearing composition obligations in ARD-019:

- Ordinary professional interpretation is produced as part of the existing authored claim/result/concern/assessment responsibility, retaining actual scope, basis, uncertainty and material relations as part of that single natural recording act where known. Source owners establish only facts they can establish. EngineeringHistory composes a question-specific decision foundation (not an adjacency list) from qualified propositions, changes, challenges, verification and unresolved questions. No adequate interpretation means an explicit qualified gap and bounded evidence, not fabricated reasoning or automatic report success. Consumers judge and may contribute ordinary new interpretation. Neither a separate model nor mandatory report/link registration is selected.
- Concrete positive non-native path: resolve an assessment's exact GitHub repository/commit reference through existing original owner, then discover independently available run candidates through the authorized repository Actions collection filtered by full head_sha. C01 and A01.1 observed nine runs for 081d779a; A01.1 independently resolved returned run 46400356308 attempt 1 and its exact job 141784919687. This is owner API feasibility, not installed Loom/gh or permission qualification. Validate repository/head repository ID, source tuple and explicit attempt; preserve assessment subject versus CI workflow head versus separately evidenced tested checkout. Reverse lookup uses the same qualified subject key over admitted Store reference candidates, requester-owned review and optional objective owners. A known documentary revision uses the same owner-local inverse reference path; OKF structural inverses alone do not find engineering records. No manual CI link or prelinked fixture establishes the positive witness.
- Extend the plugin evidence preflight to a fresh question-led independently admitted source-domain selection: authorize inventory and file access, enumerate only permitted internal identity candidates, obtain actual source/recipient discovery, matching and disclosure grants before protected content matching, then compose permitted contributions and check their complete dependency union at release. Denied independent source is excluded before ranking/counting/relationships; whole indivisible units retain existing fail-closed checks. Cancellation/plain decline retains native semantics. On invalidation, fresh selection repeats the safe question and current admission, not old contributor IDs or grants; A/C surviving basis is recoverable when sufficient and independently authorized. Optional learning owner is independently admitted and cannot be a required ordinary-read dependency. No wider authority or implied atomic native release.
- Reserve bounded significance/dependency selection before broad common-subject expansion, retain material contrary evidence across revisions, use targeted expansion/refinement and honest coverage. High-degree subjects are not exhaustively traversed or materialized pairwise. Exact ranking/index structures are downstream and must be validated with actual consumers.

The common-subject fact establishes compatible references, not proof of assessment inspection, actual tested checkout, coverage, causation or correctness. This reconciles C01 without changing the decision, source authority, D01 experience direction or first meaningful increment.

Keep native historical search/read as complementary model-facing discovery under its actual supported permissions. R06.1 passed 44/44 at [081d779a](https://github.com/bateau84/loom/commit/081d779a1dab94a57b17e79b0cf96fb07b899428); it does not qualify exact tool-part identity, comprehensive search, plugin historical access, source-specific recipient release or cross-project security. ARS-003 remains controlling. This decision does not select the D1 native lineage mechanism or require a stronger upstream reader before independent ordinary knowledge access.

## Consequences

- Existing canonical data and hashes need not be migrated into a graph. Historical references, immutable review/retrospective populations and learning eligibility retain their identities and meaning.
- Owners can expose different revisions/coverage. Bind selections to actual independent boundaries and recheck authorization on every disclosure; no cross-store atomic snapshot or permission lease is implied.
- Read-time costs must be bounded jointly across owners. Relevant facts and assertions need source-local candidate/subject lookup; a lexical hit or incomplete native search is not a completeness guarantee.
- Missing source evidence remains an explicit gap. A persistent receipt of a previously established fact may preserve that fact within its actual retention and access scope, not recreate absent original bytes.
- Humans and agents share qualified meaning through the existing layered projection; detailed public grammar/presentation is not selected here.
- Preserve source authorization, capture/retention, private review, native execution and learning admission boundaries. No workflow gate or additional inference authority.

## Confirmation and reconsideration

The [architectural design](../design/ard-019-semantic-engineering-knowledge.md) allocates all semantic and preserved learning obligations and verification paths. In particular exercise ordinary-work interpretation production without a prescribed narrative, independently available common-subject evidence discovered by revision query and reverse lookup without manual registration, protected-source preflight before content matching and the A/B/C surviving-evidence recovery path; a different revision, ambiguous identity, protected endpoint, and authored claim of inspection must not produce an unqualified factual join or disclosure. Exercise old histories, advancing owners, high-degree subjects, canceled reads, learning disabled, current grants, and actual fresh selection after invalidation. Human and fresh-agent outcomes under QS-001 and QS-002 must establish useful recovery and a justified next investigation, not merely successful queries.

Measure bounded candidate lookup, hydration, traversal, storage, calls, response bytes and elapsed time under the same representative questions, corpus and rights. Reconsider a derived materialized index only if observed repeated read-time cost or discovery failure cannot be addressed adequately by source-local lookup and bounded composition. A proposed acceleration must preserve source-derived provenance, current authorization, deletion/recovery, independent source revisions and frozen-population semantics. A graph becoming a second source of truth is not justified by latency alone.

No actual consumer, performance or implementation qualification has been executed by A01/A01.1. The external API feasibility witness is observed; the installed source transport, permissions and actual consumer composition remain unproven. The selected representation is architecture-ready for independent review; D1, D2, D3 and D4 retain their exact qualification/design scope, and D5/D7 remain maintainer policy decisions.

## References

- [Existing connected trajectories](../design/ard-009-learning-connected-trajectories.md).
- [Layered engineering history](../design/ard-008-learning-engineering-history.md).
- [Native original-source handoff](../spec/ars-003-learning-native-source-handoff.md).
- [R06.1 installed qualification](https://github.com/bateau84/loom/actions/runs/46400356308/job/141784919687).
