---
type: Architectural Design
title: ARD-019 — Semantic engineering knowledge
description: Source-owned engineering evidence, qualified relationship composition and authorized ordinary-work discovery.
tags: [architecture, semantic-engineering, evidence, history, context, authorization]
timestamp: 2026-11-30T00:00:00Z
---

# ARD-019 — Semantic engineering knowledge

**Status:** A01 architecture candidate for independent review; not an accepted architecture, implementation claim or runtime qualification.

## Purpose and authority

Loom should make ordinary engineering history useful as knowledge: what happened, what was established, why a finding was made, what changed, and what remains relevant. A human or fresh agent must be able to start with an engineering question, rather than a reconstructed conversation, a registered Objective or a list of child Sessions. Context recovery, coordination, evidence inspection and review are primary consumers; continuous learning is another consumer, not the architectural driver.

Baseline: [Loom main 1e4a89022](https://github.com/bateau84/loom/tree/1e4a89022bf275ba8146ff93d7b42b91ebb91fe3), OpenCode plugin 2.4.2. The Anchor merged in [#265](https://github.com/bateau84/loom/pull/265) and the complete S01 bundle merged in [#266](https://github.com/bateau84/loom/pull/266) govern this design, following maintainer approval and independent re-review as confirmed in A01. Historical proposal/status labels in the [S01 overview](/docs/requirements/semantic-engineering/index.md), constituent requirements and amendments do not reopen that authority. They do not establish implementation or qualification either. Existing accepted requirements and obligations remain controlling.

R02, R03, R05 and R06 supply research evidence, not new product authority. Their findings were recovered from the specification's research handoff and previous-session research summaries; complete original reports and raw receipts are not in the examined main tree. Relevant Loom and OKF source was inspected at pinned revisions. R06.1 is now separately qualified: [installed native historical discovery run 46400356308, job 141784919687](https://github.com/bateau84/loom/actions/runs/46400356308/job/141784919687), candidate [081d779a](https://github.com/bateau84/loom/commit/081d779a1dab94a57b17e79b0cf96fb07b899428), 44/44 assertions, OpenCode CLI/client 2.4.2. A01 verified the successful run, revision, steps and relevant job-log witnesses; it did not rerun R06.1 or independently reproduce the other experiments. The qualification branch is not the governing production baseline.

## Recommendation

Extend the existing engineering history architecture into a **source-owned, qualified relationship and discovery boundary**. Owners retain authoritative originals and the evidence needed to establish facts; attributed claims remain authored knowledge. EngineeringHistory and EngineeringConnections compose bounded views from available authorized owners. Direct original inspection reuses the existing source-resolution responsibility independently of retrospective selection. Native search/read complements this with historical conversation discovery through its supported native surface. Learning and review preserve their distinct admission, eligibility, transfer, publication and execution obligations.

The core flow is:

    Source owners: Store/Observer | ReviewRequests | ObjectiveIndex
                   native observations | Git/CI | OKF/documents
         -> qualified identities, facts and attributed assertions
         -> authorized question/subject discovery and relationship composition
         -> shared bounded engineering view, selective original inspection
         -> human / fresh agent / context / coordination / review / learning

OpenCode's native historical search/read is a complementary discovery path for authorized native consumers; its projections may inform their reasoning but do not bypass the owner checks in this flow. No automatic cross-recipient ingestion is presumed.

Do not introduce a semantic database, replicated transcript index, graph synchronization service, canonical undertaking registry, global concept ID or mandatory workflow engine. Persist only information that cannot be reconstructed from existing authorized sources, in its natural owner. Reuse source-local indexes where needed. [ADR-002](../decisions/adr-002-compose-qualified-engineering-relationships.md) selects qualified composition over a second canonical graph.

## Derived from

- [Trustworthy semantic engineering knowledge](/docs/anchors/semantic-engineering.md)

## Depends on

- [Implementation boundaries](ard-001-implementation-boundaries.md), [context relevance](ard-004-context-relevance.md), [evidence reliability](ard-005-evidence-reliability.md).
- [Historical engineering evidence](ard-007-learning-historical-evidence.md), [layered engineering history](ard-008-learning-engineering-history.md), [connected trajectories](ard-009-learning-connected-trajectories.md).
- [Frozen retrospective populations](ard-010-learning-retrospective-populations.md), [original source resolution](ard-011-learning-original-source-resolution.md), [Session evaluation and incremental learning](ard-018-session-evaluation-and-incremental-learning.md).
- [Native source handoff](../spec/ars-003-learning-native-source-handoff.md), [retrospective execution authority](../spec/ars-014-learning-retrospective-execution-authority.md).

These constrain the extension; none makes ordinary permitted discovery dependent on frozen membership, a learning-enabled runtime or Evaluator execution.

## 1. Existing owners and extension boundary

| Owner | Existing evidence at the examined revision | Disposition |
| --- | --- | --- |
| Store / Observer | [Store.record and append](https://github.com/bateau84/loom/blob/1e4a89022bf275ba8146ff93d7b42b91ebb91fe3/src/store.ts#L302-L331) preserve authored records, validated evidence IDs and origin; artifact references are strings, not verified revision identities. Only the host observer records observations. | Retain ownership, validation and append semantics. Extend only for authorized new facts or attributed ordinary associations not expressible by existing owners. Do not reinterpret evidence IDs as unrestricted links. |
| EngineeringConnections | [engineering-trajectories.ts](https://github.com/bateau84/loom/blob/1e4a89022bf275ba8146ff93d7b42b91ebb91fe3/src/engineering-trajectories.ts#L61-L215) composes transient edges, provenance and inverse adjacency over selected owner snapshots. | Extend qualified endpoints and relation composition beyond ledger-only endpoints and mandatory known work roots. No independent truth store. |
| EngineeringHistory | [engineering-history.ts](https://github.com/bateau84/loom/blob/1e4a89022bf275ba8146ff93d7b42b91ebb91fe3/src/engineering-history.ts#L693-L898) projects layered bounded history over explicit roots and literal matching; [plugin admission](https://github.com/bateau84/loom/blob/1e4a89022bf275ba8146ff93d7b42b91ebb91fe3/src/plugin.ts#L757-L866) preflights contributors, checks permission and independent owner fences. | Extend the shared read boundary with bounded question/subject discovery and source endpoints. Retain known-root views and qualifications. Existing literal discovery is not general relevance or completeness. |
| ObjectiveIndex | [objectives.ts](https://github.com/bateau84/loom/blob/1e4a89022bf275ba8146ff93d7b42b91ebb91fe3/src/objectives.ts#L160-L418) owns explicit Objective associations and typed relations. | Retain when available and authorized, but ordinary knowledge does not require an Objective or learning processing. |
| ReviewRequests | [review-requests.ts](https://github.com/bateau84/loom/blob/1e4a89022bf275ba8146ff93d7b42b91ebb91fe3/src/review-requests.ts) owns mandate, membership, relationships and requester-scoped access. | Preserve frozen requested scope and actual admission/supply/access distinctions. Compose rather than copy. Private reviews and preparation material do not become ordinary discoverable metadata. |
| EngineeringDispatches | [engineering-dispatch.ts](https://github.com/bateau84/loom/blob/1e4a89022bf275ba8146ff93d7b42b91ebb91fe3/src/engineering-dispatch.ts#L107-L213) owns existing Loom-mediated dispatch bindings, single-active-recipient lifecycle and eligible settled intervals. [Plugin owned route](https://github.com/bateau84/loom/blob/1e4a89022bf275ba8146ff93d7b42b91ebb91fe3/src/plugin.ts#L1100-L1147). | Preserve bindings and eligibility. Expose supported legacy facts; do not force native shared-turn semantics into legacy intervals. |
| Original-source owners | [native-originals.ts](https://github.com/bateau84/loom/blob/1e4a89022bf275ba8146ff93d7b42b91ebb91fe3/src/native-originals.ts), [external-originals.ts](https://github.com/bateau84/loom/blob/1e4a89022bf275ba8146ff93d7b42b91ebb91fe3/src/external-originals.ts), [learning-sources.ts](https://github.com/bateau84/loom/blob/1e4a89022bf275ba8146ff93d7b42b91ebb91fe3/src/learning-sources.ts#L242-L307); [population resolver](https://github.com/bateau84/loom/blob/1e4a89022bf275ba8146ff93d7b42b91ebb91fe3/src/plugin.ts#L875-L948) couples resolution to learning-specific paths. | Separate reusable resolution/access from retrospective selection, purpose and eligibility checks. Preserve original owners and exactness constraints; no wider native release is assumed. |
| Context and learning consumers | Existing context is bounded and selection-aware; RetrospectivePopulations owns frozen membership and preparation; Session evaluation owns eligibility, frontiers and checkpoints. | Retain contracts. Consume shared qualified knowledge when appropriate. No automatic broad injection, new dispatch, learning trigger or inference authority. |

These are logical responsibilities within the existing plugin and integrations, not a mandatory module or deployment topology. The shared reader must not require optional learning initialization, a writable learning database or a model call. Independently unavailable owners contribute permitted qualified gaps, not invented empty histories. Where a coherent authorized view cannot be produced, retain existing whole-scope failure behavior.

## 2. Relationship semantics and lifecycle

### 2.1 Identity and authority

Use owner-qualified identities, scope and revision as actually established. Session, invocation, ledger record, artifact revision, documentary representation and review mandate are distinct identities. An Action, Plan or Objective is an optional subject/navigation aid, not the container of all engineering meaning. An undertaking can be explored through its available relationships without introducing a canonical undertaking identity or claiming exhaustive membership.

| Information | Meaning retained in the shared representation |
| --- | --- |
| Original / representation | Actual owner, scoped identity, version, returned representation, independent integrity basis and coverage. Loom's reference-store namespace is not necessarily the native source namespace. |
| Established factual relationship | Positive source evidence for the particular fact, endpoint identities and applicable boundary. The relationship proves only that fact. |
| Authored assertion | Actual author, statement, declared target/scope, evidence basis and qualification. Includes concerns, findings, corrections, decisions and assessments. |
| Analytical interpretation | Attributed reasoning, selected evidence, uncertainty and counterevidence. Relevance, causation, independence, applicability and satisfaction remain claims unless independently established. |
| Verification | Exact subject/version, proposition, criteria, method, conditions, result and coverage as established or reported. A reported PASS is not independently verified engineering success. |
| Authority / applicability | Evidence of actual acceptance or governing standing and its scope; applicability to the requested subject/version/conditions is a separate question. |

These are semantic distinctions, not an exact schema or mandatory new fields for every source. Preserve unknown, contested, unqualified and unavailable states. Requested, selected, supplied, retrieved, cited, inspected and verified are distinct. A successful exact read by one recipient does not prove another's inspection or comprehension. Historical validity and current applicability are distinct. Source chronology is distinct from ingestion order; a post-outcome skill observation does not support a prior causal contribution.

### 2.2 Establish facts, compose relationships

A source owner establishes or qualifies a reference and the specific fact it supports. EngineeringConnections composes authorized relationships using selected owner evidence and compatible identities. Reverse navigation exposes the same relation, not a second independent witness. Persist new source-established facts only where retention is already permitted and where otherwise they would be lost; keep the supporting source identity and actual qualification with their capture owner. Rebuild derived adjacency, do not make derived output a canonical assertion. If a later original is unavailable, retain the prior established relation and its qualified evidence basis to the extent retained; do not certify facts whose basis was never established.

For ordinary authored associations (e.g. a correction addressing a finding), reuse existing owner links first. ObjectiveIndex remains optional, ReviewRequests retains review-specific relations, and Store evidence IDs retain their existing validation. Where none can retain an ordinary attributed association, extend the originating append-only ledger responsibility for that assertion, its reference and qualification. Do not require registration of a global graph edge, an Objective or a fabricated scope. Existing authored textual references remain qualified unless resolved; a new authoritative exact operation must reject an established invalid reference. An uncertain permitted assertion remains readable as such.

**Non-native witness:** a scoped assessment references repository/object revision A; independently available authorized CI evidence establishes a reference to the same repository/object revision A. Resolve both references through supported source-specific identity checks. Retain each actual role: requested assessment subject, attributed citation, workflow head, verified checkout, or other supported reference. Automatically compose a common-subject relationship, discoverable from either source and from A, without manual relationship registration. The fact is shared exact subject/reference, not that the assessment inspected that CI output, that the CI run tested the claimed checkout or covered the assessment criteria, or that A is correct or applicable to B. Workflow head is not necessarily tested checkout; matching filenames or quoted SHAs are insufficient. An artifact content digest does not by itself establish repository revision.

Discovering the other endpoint is part of the design: use bounded authorized lookup of available owner evidence by exact subject. Existing retained references and permitted source lookups are candidates; the current external original resolver resolves known locators, not subject-wide CI discovery. Extend the owner-local lookup where needed to show the positive witness against independently available evidence. This is not a global external crawl, capture expansion or requirement to backfill history. If a supported lookup or identity is missing, report the coverage limit; prelinked test fixtures alone do not prove automatic discovery.

ARD-009's rejection of edges inferred from coincidental shared revision/time remains valid. A positively established common-subject association is explicitly different from inferred trajectory membership, independent goals, causation or verification. Use a common subject as a bounded reverse-lookup endpoint rather than materializing every pair of related sources; a high-degree subject is not an instruction to traverse all work.

### 2.3 Correction and applicability

Later findings, interpretations, corrections and scoped rechecks relate to earlier ones without rewriting them. Preserve contradictory evidence, what was addressed, what was not, and the basis for any authorized supersession. A correction is not resolution; newer is not truer. A later artifact B is distinct from A; a verification for A applies to B only with an established basis for that proposition. Unknown applicability and unresolved authority remain inspectable. Use supported source ordering and partial order, not inferred temporal causation. No universal attempt or undertaking boundary, classifier or exhaustive grouping is needed (D6).

## 3. Native execution integration

### 3.1 Responsibility and relationship boundaries

R03 reported 19/19 instrumentation, 15/15 isolation and 5/5 helper checks in bounded conditions, including distinct admissions contributing to a shared native turn. Reversed wrapper composition failed. These are reported research results, not arbitrary plugin-order support or production qualification. Passive observations alone did not establish exact origin-to-admission joins.

OpenCode owns dispatch, permission, admission and execution. Loom's existing observation responsibility may retain supported, authorized provenance facts independently of optional learning. Expose them via qualified composition. Retain only the evidence allowed by existing capture policy, including its bounded metadata/digest and opt-out rules. No new raw transcript collection.

| Fact | Required positive basis and limit |
| --- | --- |
| Dispatch / proposed input | Actual origin invocation and proposed input; neither proves permission, admission or work. |
| Recipient and confirmed admission | Source-established recipient Session and exact admitted input; an origin join needs its own positive evidence. Session reuse, equal text, progress and before-hook alone do not establish it. |
| Delivery | Separately witnessed handoff to recipient execution path. Admission alone is not delivery. |
| Participation | Positive evidence that the input contributed to a particular execution turn or supported attempt. Delivery is not participation. |
| Shared turn / attempt | Host-established turn/actual execution scope. Multiple admitted inputs can participate in one turn; an attempt may span turns, and need not have a canonical undertaking ID. |
| Outcome | Actual return, interruption, cancellation or terminal state at its own scope. One shared-turn original is retained once; individual assignment-specific outcome requires separate evidence. Idle/return is not engineering success or proof all background work settled. |

For running reuse, two dispatches and a direct independent input can contribute to one child turn. Preserve each proven origin, admission, delivery and participation separately, linking the actual common turn once. The direct input receives no invented dispatch origin. An admitted-but-pending input retains its proven admission even with delivery and participation unknown; a delivered input with participation unestablished remains qualified. Positive non-delivery/non-participation differs from missing observations. Nested calls retain their actual invocation, not the latest input. Parent interruption does not prove child cancellation.

Do not reuse EngineeringDispatches' single-active-recipient binding as a universal native model or partition a shared turn into invented settled per-assignment intervals. Existing legacy dispatch rows, input bindings, lower/upper source frontiers, checkpoint and eligibility behavior remain intact. New facts do not automatically classify engineering purpose, confer source authority, establish independent objective origin, or enroll work into learning. Capture failure limits knowledge; it must not require alternate native dispatch, change permissions, force idle or block healthy native execution.

### 3.2 Unresolved native mechanism (D1)

| Candidate | Trade-off and status |
| --- | --- |
| Supported passive hooks | Least interference, useful limited facts. Reported evidence does not establish exact origin/admission/participation joins alone; cannot satisfy positive native lineage by itself. |
| Transparent wrapper | Positive bounded experimental attribution. Reverse ordering failed; arbitrary plugin composition, native semantics, concurrency, failure, nested calls and recovery remain unqualified. Not selected. |
| Supported host-origin/admission/participation contract | Can establish facts at their actual owner without relying on coincidental ordering or replacing the native tool. Preferred direction for resolving the dependency, not an existing API or upstream commitment. Metadata/admission-origin alone must still establish actual participation and turn identity. |

The dependent decision is how to obtain a supported non-disruptive positive origin, admission, separate delivery and participation join, including shared-turn identity, under explicitly qualified plugin configurations. Require actual ordinary native positive/negative witnesses; R03.1 and upstream changes are inputs, not approvals. No assumption of arbitrary wrapper ordering, internal native database access, mandatory Loom dispatch or weakened permission behavior. Until qualified, expose supported facts with explicit gaps. The full native BR-001 witness remains outstanding, but independently feasible ordinary knowledge discovery is not blocked.

## 4. Knowledge access and context

### 4.1 Shared discovery

Extend EngineeringHistory and EngineeringConnections to accept a bounded engineering information need without requiring a known Action, Session or Objective. Known-root views remain. The question/subject is a read selection, not registered work. Establish the actual caller, available owner domains, permitted discovery scope and requested view. A project or source locator is not a grant.

Use owner-local candidate lookup: bounded topic/text search over authorized retained engineering records, exact subject references, known work/source identities and explicit associations. Extend selection beyond lexical seed matching by following supported relationships in both directions. Material related findings, corrections, counterevidence, unresolved verification, historical revisions and authority/applicability limits may not match the question's words. Include them where necessary to interpret the selected conclusion. Use existing bounded layered projections and avoid an all-Sessions scan. Deterministic selection is an initial architectural hypothesis, not a relevance guarantee; the experience owner determines detailed information structure/ranking, tests QS-001/002 and chooses warranted refinements. No required embedding, model-ranking or summary service.

For each discovery/read, the responsibility:

1. Establishes effective recipient and owner scope; authorizes protected discovery and inspection/matching before content use. Trusted internal contributor preflight must itself be within applicable authority.
2. Pins independent source boundaries; finds bounded plausible seeds and establishes subject/reference identity where supported. Expands qualified relations and material contrary evidence selectively.
3. Composes source identities, actual meaning, historical scope, provenance, gaps, coverage and permitted navigation/inspection references. Candidate relevance remains qualified. Distinguish known absence, empty authorized selection, omitted content, denied material, partial coverage and unknown.
4. Revalidates source/owner boundaries and current authority for the actual recipient and complete serialized view before disclosure. Continuation is another checked read, not a grant.

Humans and agents share the same underlying engineering meaning for equivalent selection and effective access. Their presentation may differ; retain material qualifications even in compact views. Existing dashboard and agent history are appropriate consumers of the shared projection; detailed interaction, UI and public tool grammar remain with their owners. Context and coordination can use selected prior findings and attempts to inform decisions, not automatically schedule work or create a mandatory review. Learning's use of the read boundary does not alter membership.

### 4.2 R06.1: native historical discovery as a complementary capability

The installed OpenCode 2.4.2 probe passed 44/44 assertions at [081d779a](https://github.com/bateau84/loom/commit/081d779a1dab94a57b17e79b0cf96fb07b899428); the [actual qualification job](https://github.com/bateau84/loom/actions/runs/46400356308/job/141784919687) records successful native invocations, SDK comparisons, flag and permission controls, compaction, interruption and restart. It establishes useful historical conversational recovery in the tested configuration, beyond active post-compaction context.

| Supported discovery / observed limit | Architectural consequence |
| --- | --- |
| Native opencode.session.search uses sqlite_fts and native tool permission. User/assistant text discovery and retained pre-compaction content were positively observed. Search indexing can lag. | Use the existing native search facility where enabled, supported and authorized; treat it as candidate discovery. No separate transcript index. No promise of complete search or exhaustive negatives. |
| Tool outputs are not indexed by search. | Search absence cannot establish absence of a tool result or contradict an observed ledger fact. Use appropriate permitted read/owner evidence when available. |
| Native opencode.session.read retrieves retained historical context, including after compaction and restart, as formatted/qualified projections. | Useful for agent reasoning and navigation to candidate sources. Preserve the actual projection, origin and omissions; do not certify exact tool-part identity, version or original fidelity on this basis. |
| Selective native tool permission and denial controls passed in the fixture; source-specific actual-recipient authorization and source-release ordering are unqualified. Cross-project filtering is not a security boundary; a cross-project read succeeded in the controlled test. | Native tool availability and project filtering do not grant Loom inspection, capture or disclosure rights. Keep existing source/recipient authority and do not route protected content through this path to evade it. |
| Exact comparisons used the external public SDK. | External SDK evidence is an independent qualification witness, not proof of equivalent server-plugin access or a new production integration route. |

An authorized native agent may use these native tools directly under their existing permission and supported access conditions. The result can inform professional judgment as a qualified historical projection, not as host-attested lineage or an exact source. Loom may record an otherwise permitted authored reference to such knowledge with its true qualification and existing retention rules. Do not automatically ingest native results, invoke a native tool on behalf of a different recipient, copy raw transcripts, or assume programmatic server-plugin access. If actual source-specific authority cannot be established for a Loom view, omit protected content and derived metadata. Native discovery is complementary to shared owner-based knowledge access, not its required runtime dependency. Flag off, indexing delay, disabled/denied tools or missing native originals leave independently permitted engineering reads useful.

### 4.3 Exact original inspection and D2

Separate the reusable owner-resolution/access responsibility under ARD-011 from population admission and learning-specific purpose/eligibility. An authorized consumer knowing an exact permitted reference can request the supported representation directly, with no preceding discovery, review, freeze or Evaluator qualification. Existing direct readers remain supported. Reuse source-specific checks rather than establish a second resolver or granting broader access.

- Ledger, Objective and review records retain owner identity, author, exact version where established and applicable private/requester-only constraints. Ordinary ledger reads must work independently of an unavailable learning owner.
- Native current-caller context resolution retains its bounded, post-compaction view and exact local scope where supported. A missing globally established native-store identity limits broader historical/source equivalence, not that local read.
- External Git/CI resolution retains exact locator, repository/object, attempt/job and digest checks, original bytes or explicitly qualified projections. A source may be unavailable even if its identity is established.
- Documentary original resolution follows section 5. A digest, excerpt, summary, redacted/formatted projection and full original are distinct; bind exact requested identity/version and actual returned representation to separate integrity/coverage evidence. No replacement by a current version.

RetrospectivePopulations continues to require its selected membership and expected versions/digests, purpose, eligibility, recipient and permitted views. LearningSources' existing resolution/eligibility checks remain in that consumer path; factoring source lookup does not relax them. Existing freeze/revalidation/read budgets remain applicable.

R06.1 narrows D2: useful native historical discovery is demonstrated for the tested native surface; comprehensive search, supported plugin historical access, source namespace, exact historical part resolution and protected actual-recipient release are not. Preserve [ARS-003](../spec/ars-003-learning-native-source-handoff.md): qualified source-owner identity/version and representation plus authorization and a supported release boundary ordering revocation against disclosure wherever required. Final native permission assertions are observations, not proof of atomic release. No private host database reads, SDK impersonation, exports or hidden reasoning as substitute. Retained-but-inaccessible is not non-existent. The remaining decision concerns which exact historical representations can be resolved through supported owner interfaces, and which protected transfers can meet the release contract. Do not block ordinary permitted retained/current-caller exact reads or complementary discovery on it.

## 5. Documentary integration

R05 distinguishes corpus, concept, locator and revision. [OKF at 821c942b](https://github.com/nrkno/okf-mcp/tree/821c942bce0d663af2f38c191b12473b2b338a81) is a documentation discovery/structural graph owner, not a version-history or semantic authority oracle. Its [index implementation](https://github.com/nrkno/okf-mcp/blob/821c942bce0d663af2f38c191b12473b2b338a81/internal/index/index.go) uses scan-root-relative paths; [graph construction](https://github.com/nrkno/okf-mcp/blob/821c942bce0d663af2f38c191b12473b2b338a81/internal/graph/graph.go) derives typed and inverse links under a profile. Body reads and scans may reflect changed worktree content; incomplete scans, profile selection and invalid links constrain discovery. A graph generation is not automatically an exact source revision.

| Identity | Meaning |
| --- | --- |
| Corpus | Owning repository/documentation root and context, distinct across roots and worktrees as supported. Profile/scan coverage qualifies discovery. |
| Concept | Engineering meaning, with continuity only where explicitly established. No new persistent global identifier. |
| Locator | Representation path/reference within the corpus; can move or be reused. |
| Revision | Exact representation established by the source owner. A worktree read is not necessarily a Git commit blob; digest identifies represented bytes, not authority or continuity. |

Use existing OKF discovery and bounded structural neighborhoods for candidates when available and authorized. Resolve the relevant representation through the supported original owner (e.g. exact committed Git blob); preserve actual corpus, locator, revision, profile/discovery coverage and relationship provenance. Local uncommitted content requires its actual qualified representation; do not invent a governing commit. Exact known references do not require successful OKF search. An unavailable/changed/partial index yields limited or fresh selection, not false absence.

Compose supported document-to-engineering associations in both directions, from a finding to its cited revision and from a known documentary revision or established concept to permitted findings/corrections/assessments. Keep the original association and meaning; do not copy documentary authority into Loom. #260 illustrates explicit continuity across moved paths and changed bytes. A reused path or matching title/digest does not establish continuity. Preserve old references; an unrelated replacement is distinct. No mandatory persistent concept IDs, global ontology or runtime duplicate document graph.

Relevance, authority, applicability and satisfaction are independent. A relevant proposal may not govern; governing authority requires actual acceptance and scope; applicability needs the relevant revision/conditions; satisfaction requires its own verification. Structural OKF links, inverses and integrity do not establish these. Keep qualified judgments, conflicts and missing basis visible. D3 concerns technical binding, continuity and discovery consistency in actual sources, not automatic applicability or mandatory compliance gates.

## 6. Trust and deterministic guardrails

| Enforcement owner | Invariant |
| --- | --- |
| Native host and observation | Native execution/permissions stay with OpenCode. Only qualified host evidence establishes corresponding native facts. Agent text cannot forge native provenance. |
| Original source owner | Exact success requires correct identity, version, representation and appropriate source authority. Proven wrong references fail; unknown/unavailable exactness stays qualified. |
| Store and assertion owners | Existing valid kind, author, scope, evidence and append-only constraints apply. Preserve honest uncertain or disputed claims under recording rules. No unsupported fact becomes established through structural validity. |
| Composition and discovery | Match only qualified compatible endpoints. Respect source-specific boundaries, relation provenance and bounds. Inverse navigation and relevance are not authorization or proof. |
| Access and release | Actual caller/recipient, source location, discovery, inspection/matching, retrieval and disclosure are separately checked. Capture/retention governed independently. Enforce existing source-specific release constraints. |
| Consumer admission | ReviewRequests, frozen populations, learning eligibility and execution/publication retain their own authority and failure meaning. Rendering cannot override them. |

Protected information includes existence, associations, labels, snippets, counts, rankings/ordering, errors and cursors. Authorize before protected discovery/matching and recheck before disclosure of the complete view. Relations require applicable authority for endpoints and provenance. Existing plugin contributor-union preflight remains for whole coherent views; where existing policy permits separately authorized partitions, bounded ordinary discovery may compose only those partitions. Do not silently downgrade a denied whole selection into a purported complete view; denied sources cannot shape reader-visible derived information through an unauthorized channel. Provide only permitted non-sensitive limitations. Recheck on expansion, retry and restore. A known reference, project, previous grant, frozen population or source owner's external account access is not another recipient's authority. Where a required release fence is unqualified, withhold that representation. Do not assert atomic revocation from existing final checks.

BR-003 enforces established invalidity, not preferred rituals or professional judgment. A wrong exact revision/invocation, forged observation or denied operation cannot succeed as claimed. A permitted hypothesis, contested interpretation or unestablished applicability remains qualified; invalidity and unavailable proof are different. Structural graph validity can establish only its declared structural fact. Do not reject or certify operations on unestablished absence of obligations; existing fail-closed mandatory checks remain. Additional rejection/advice policy is reserved (D5). No new native execution gate, required document link or mandatory coordination stage. Source text and historical instructions remain untrusted evidence; preserve safe rendering and never execute them as authority.

## 7. Consistency, recovery, migration and costs

**Independent owner advancement.** Retain EngineeringHistory's append/frontier and owner-version pattern; add source-specific selected version and coverage, not a cross-store atomic snapshot. Compose only compatible identity/reference evidence at pinned boundaries. A later owner append is not silently included in a previous selection. A source without stable continuation requires revalidation or fresh selection. On changed owners/representations or revoked authority, invalidate continuation explicitly when required; a valid continuation retains ordering and selected identities without silent omission or duplication. A live selection is not immutable retrospective membership or a permission lease.

**Recovery.** Re-enter discovery from the original question with current permitted scope/fresh boundaries, without demanding old record IDs. Preserve original historical identities and surviving qualified context. If sufficient authorized evidence remains, consumers must actually recover a useful decision basis; if insufficient, expose a permitted gap rather than success. Cancellation/failure cannot return a successful complete read. Rebuild transient relationships on restart/restore and reauthorize; do not claim native source restoration from restored Loom references. For captured facts, interruption before durable capture does not establish a recorded fact; replay may deduplicate only under supported source identity. No new exactly-once author-write, retention or native retry promise; do not replay an engineering action to restore a read.

**Compatibility.** Additive owner-local representation, no blanket historical migration/backfill. Preserve old original bytes/digests, IDs, WorkRefs, scope, review mandates, dispatch bindings, frozen populations, source membership and checkpoints. Missing new facts remain unknown; do not parse old prose into new authoritative identity or assign shared turns retroactively. Retain existing readers, capture opt-out and permission behavior. An optional Objective/learning owner may be unavailable while authorized Store/history reads remain possible. Do not rewrite frozen membership or eligibility when a new live relation appears; later evaluation or publication retains existing admission and version rules. Preserve learning isolation and purpose classification, including actual source eligibility and no recursive learning, without using lineage as a new admission grant.

**Bounded cost.** Metadata-first owner-local lookup; bounded candidates, owner reads, fan-out/depth/visited edges, hydration, bytes, time and cancellation across the whole request, not independent unbounded fan-out per adapter. Existing EngineeringHistory ceilings (100,000 records, 64 MiB stored selection, 262,144-byte response and separate connection bounds) are safety limits, not ordinary context targets. Preserve source original transport/fragment budgets and freeze-specific reservations for their applicable operations. Prefer targeted expansion and owner-local keyed lookup; cache/index only justified rebuildable acceleration under existing authority/retention, never duplicate transcript storage. High-degree subjects do not require quadratic pairs. Avoid blocking native events with historical search, external I/O or analysis; only existing bounded capture belongs on the foreground path. Loss of optional semantic processing gives qualified gaps or unavailable status while ordinary work and existing integrity checks remain healthy. No new scheduling or inference spending. Measure costs on representative fixtures before tightening thresholds or adding machinery.

## Requirements alignment

Architectural allocation, not a conformance claim. Existing requirements retain their owners and verification obligations.

| Semantic requirement / contract | Realization and decisive proof |
| --- | --- |
| [BR-001 — useful relationships](/docs/requirements/requirements/semantic-engineering/br-001-establish-useful-engineering-relationships.md) | Sections 1–3, 5: owners establish facts; Store/ReviewRequests/ObjectiveIndex retain assertions; EngineeringConnections composes. Unplanned/organized and learning-disabled work, automatic assessment/CI shared-subject relation without manual link, both directions, documentary endpoint and near misses; D1 positive actual native witness remains outstanding. |
| [BR-002 — relevant knowledge](/docs/requirements/requirements/semantic-engineering/br-002-discover-relevant-engineering-knowledge.md) | Sections 4–7: bounded question-driven view, material counterevidence, direct permitted known-original read, shared meaning, incomplete discovery and authority. QS-001/002 outcomes; native formatted discovery not exact; D2 limits. |
| [BR-003 — established invalidity](/docs/requirements/requirements/semantic-engineering/br-003-reject-established-semantic-invalidity.md) | Sections 2, 6: owner validations and access; wrong exact source/revision/invocation, forged observation and denial fail; permissible uncertain claims survive. Incomplete documentary scan never proves absence. |
| [OC-001 — attributed assertions and evidence](/docs/requirements/obligation-contracts/semantic-engineering/oc-001-attributed-assertions-and-evidence.md) | All owners, composition and access: identity vs representation, authorship vs fact, requested/selected/supplied/retrieved/cited/inspected/verified, distinct authorization operations. Test same IDs in different namespaces, digest/summary/limited projection, exact local read, wrong representation, denied transfer and derived metadata. |
| [OC-002 — historical scope and applicability](/docs/requirements/obligation-contracts/semantic-engineering/oc-002-historical-scope-and-current-applicability.md) | Sections 2, 5, 7: historical A verification not B, partial correction, contradictory assessment, document move and unrelated replacement, separate corpora, explicit continuity and authority; no rewritten original. |
| [QS-001 — context recovery amid unrelated work](/docs/requirements/quality-scenarios/semantic-engineering/qs-001-context-recovery-amid-unrelated-work.md) | Section 8.1: independently observed human and fresh-agent explanation/continuation, not a retrieval inventory. |
| [QS-002 — continue across changes and interruptions](/docs/requirements/quality-scenarios/semantic-engineering/qs-002-continue-across-changes-and-interruptions.md) | Sections 7, 8.2: valid continuation and actual fresh-selection recovery under changed source and permission, surviving decision basis, insufficient-authorized-evidence control. |

| Existing obligation | Preservation and verification path |
| --- | --- |
| [Learning BR-001](/docs/requirements/requirements/learning-retrospectives/br-001-preserve-execution-attribution.md), [BR-002](/docs/requirements/requirements/learning-retrospectives/br-002-preserve-historical-work-scopes.md) | Store/Observer, native provenance, EngineeringDispatches, historical WorkRefs: concurrent/reused/late results, changed scope, old bindings and exact historical artifact regression. |
| [Learning BR-003](/docs/requirements/requirements/learning-retrospectives/br-003-preserve-review-requested-subjects.md), [BR-004](/docs/requirements/requirements/learning-retrospectives/br-004-preserve-review-basis-and-verdict.md) | ReviewRequests retains frozen mandate, 1/10/100 mixed subjects, scope, exclusion and same-invocation supplied/retrieved evidence vs citation; security-only vs broad review and partial recheck. |
| [Learning BR-005](/docs/requirements/requirements/learning-retrospectives/br-005-expose-source-evidence-and-gaps.md) | Original-source owners, capture/access: exact vs digest/summary/redaction, opt-out/no new raw retention, missing or denied coverage. |
| [Learning BR-006](/docs/requirements/requirements/learning-retrospectives/br-006-run-evaluation-automatically.md) | Existing eligible backlog, Session evaluation, authority and recovery; no new admission/paid fallback. No-idle/failure recovery and disabled/unavailable analysis regression. |
| [Learning BR-007](/docs/requirements/requirements/learning-retrospectives/br-007-prioritize-whole-work-learning.md) | Objective/retrospective consumers: preserve whole-work trajectory, independent origin and chronology, counterevidence, no per-Session success or late skill observation as causal proof. |
| [Learning BR-008](/docs/requirements/requirements/learning-retrospectives/br-008-persist-revisable-evaluation-history.md), [BR-009](/docs/requirements/requirements/learning-retrospectives/br-009-present-controlled-system-improvements.md) | Existing EvaluationStore, checkpoints and publication, revision and qualified recommendations; recovery, insufficient evidence, no agent/skill mutation or spending authority. |
| [Learning BR-010](/docs/requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md) | EngineeringHistory/Connections: known-root planned and unplanned views, original inspection, shared human/agent semantics, stable expansion and coverage. |
| [Learning OC-001](/docs/requirements/obligation-contracts/learning-retrospectives/oc-001-host-observation-and-dispatch-provenance.md) including accepted S01 amendment | Section 3: preserve actual invocation, separate admission/delivery/participation, shared turn and single original, no fake outcome, purpose or origin. Actual native verification in 8.3. |
| [Learning OC-002](/docs/requirements/obligation-contracts/learning-retrospectives/oc-002-review-admission-and-evidence-basis.md) | ReviewRequests and host supply/access/admission retain same-invocation receipt/mandate distinctions and separate recipient authority. |
| [Learning OC-003](/docs/requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md) | Source/recipient authorization, complete views and publication; denial, revocation, restore, derived metadata and capture controls. |
| [Learning OC-004](/docs/requirements/obligation-contracts/learning-retrospectives/oc-004-evaluation-processing-and-publication.md) | Learning owners retain atomic publication, checkpoint and complete-through-boundary meaning, pending/blocked/revisable state and separate reader release; interrupt/recover regression. |
| [Learning QS-001](/docs/requirements/quality-scenarios/learning-retrospectives/qs-001-concurrent-execution-attribution.md) including S01 amendment | Section 8.3: actual concurrent/reused/nested native attribution, positive and negative controls, no fabricated shared-turn split. |
| [Learning QS-002](/docs/requirements/quality-scenarios/learning-retrospectives/qs-002-recover-interrupted-batches.md), [QS-003](/docs/requirements/quality-scenarios/learning-retrospectives/qs-003-synthesize-large-frozen-populations.md) | Existing population/EvaluationStore: crash/publication/checkpoint, retry/no-idle, >500 objectives/100 heterogeneous subjects and exact denominators unaffected by later live links. |
| [Learning QS-004](/docs/requirements/quality-scenarios/learning-retrospectives/qs-004-protect-derived-reports.md), [QS-005](/docs/requirements/quality-scenarios/learning-retrospectives/qs-005-bound-background-analysis.md) | Existing report authority and scheduler: denied full/partial/aggregate/restored views, repeated idle, quota/provider failure, no new spend or foreground regression. |
| [Learning QS-006](/docs/requirements/quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md) | Shared history, existing renderer and source paths: known-root large planned/unplanned work, failure/rerun/correction, call/byte/latency measures, equivalent views, keyboard/focus, responsive/hostile-text safety. |
| [Concern BR-001](/docs/requirements/requirements/concern-records/br-001-record-traceable-concerns.md), [BR-002](/docs/requirements/requirements/concern-records/br-002-expose-concerns-through-ledger-views.md), [OC-001](/docs/requirements/obligation-contracts/concern-records/oc-001-concern-interpretation-and-agent-duties.md) | Store and history/context preserve concern author, append-only validation, eligible bounded selection and uncertainty; consolidation/routing guidance unchanged, no automatic resolution. |

## 8. Verification and smallest useful increment

### 8.1 QS-001: recover a decision basis

Stimulus: unfamiliar authorized human and fresh agent receive an ordinary continuation question without contributing IDs or a preassembled narrative. Use a representative controlled history (e.g. tray icons disappearing after resume) with an initial hypothesis weakened by later evidence, a reproduced mechanism not proven to cause the actual incident, exact correction revision, scoped verification A, partial review, unresolved question and missing original. Include many unrelated records, overlapping titles, ordinary no-Action/no-Plan/no-Objective and organized equivalents, learning disabled; a relevant accepted document and similarly named proposal in another corpus, versioned association, unverified alignment, changing/incomplete discovery, supported originals and qualified native projections. Include positive independently available non-native assessment/CI same-subject evidence and different-revision/unknown near misses.

Independently establish the fixture evidence oracle. The human must explain the reproduced mechanism and why incident causation remains unresolved, correction and exact verification scope, remaining question, and locate permitted support. The fresh agent must recover the same qualified basis and propose the next justified discriminating investigation, not needlessly repeat already settled work. A reasoned repeat for changed conditions, unreliable prior results or a material gap is legitimate. Compare actual explanations and proposed actions to the oracle. Failure to recover a material available fact/qualification through the supported path fails the witness; a retrieved inventory, link or staged summary does not pass it.

Measure critical qualification correctness, recall/precision against the oracle, consumer explanation and next action, calls, response bytes/tokens where measurable, time/navigation effort and unnecessary repetition. Compare existing and candidate paths with equivalent access/scope and agent configuration. Compare source identities/meaning across human and agent representations; exercise text-only access, applicable keyboard/focus/responsive behavior and safe rendering. No numerical SLO or generalized model-comprehension guarantee is established.

### 8.2 QS-002: continue through changed evidence and access

Stimulus: fresh human and agent resume an interrupted or invalidated investigation. Environment includes historical A, later B, earlier contrary finding, partial B correction, scoped A verification and later B assessment; retained permitted and unavailable originals, authorized excerpt, retained native content beyond supported exact reader, equal IDs in separate namespaces, changed pinned source, evidenced document move and unrelated same-path replacement, incomplete/changed discovery, ordinary reuse with known/unknown joins where supported. Exercise supported restore/compaction and permission withdrawal between reads.

A valid continuation retains selected identities, order, qualifications and boundary. Invalidate where changed source or access requires it. Exercise actual fresh selection from the original question while sufficient authorized evidence survives. The human must recover and explain surviving historical A finding, partial B correction, what A verification establishes and does not establish for B, and remaining question. The fresh agent must reach that same basis and propose a justified next discriminating B investigation without assuming the denied material remains accessible or earlier selection is current truth. Compare against independent surviving-evidence oracle. With insufficient authorized evidence, a permitted gap is correct; do not claim recovered context. Safe invalidation alone fails the sufficient-evidence witness.

Measure skipped/duplicated members, wrong identity/version, false currentness, unsupported attribution, navigation effort and continuation outcome. Inspect complete responses after revocation/restore, including relation existence, snippets, counts, labels, errors and cursors; unauthorized disclosure, fabricated content and silent reassignments fail. Compare documentary continuity and exact-source/projection outcomes. Verify ordinary work remains usable when optional semantic processing/learning fails.

### 8.3 Native and compatibility qualification

D1 positive native witness must use actual ordinary native delegation without loom.dispatch, compare independent host facts for origin, recipient, admitted input, delivery and participating turn/attempt. Include concurrent/nested dispatch, running/idle reuse, overlapping equal arguments, changed selection, late return, direct input, denied/pre-admission interruption, admission-only pending input, delivery-only input, positive participation, shared outcome, dropped/ambiguous observation, cancellation scope and restart/compaction. No invented joins, duplicate originals, unsupported exclusive outcomes, incorrect cancellation/admission/non-admission or learning enrollment. Qualify claimed plugin configuration and a composition/failure control, not a fixture that bypasses the actual path. D2 tests native historical exactness and protected release separately; R06.1 is established discovery evidence, not that proof.

Regression through registered readers and actual owner boundaries: independent owner advance during read, wrong source/namespace/revision, incomplete selection, revoke before disclosure, restore, capture opt-out, cancellation, high-degree subject, ordinary operation without optional owners, old originals and frozen population/review/learning state unchanged. Keep prior review and learning verification obligations with their owners. Distinguish static evidence, controlled fixtures, installed native qualification and representative actual consumer outcomes. No new runtime/consumer/performance checks were run by A01.

### 8.4 Smallest meaningful increment

**Ordinary question-driven recovery from authorized retained engineering knowledge, with qualified subject/relationship navigation, direct supported original inspection, and useful fresh selection after change.** Include existing ledger/review/optional objective evidence, automatic non-native shared exact subject relation, authored correction/document associations without Objective registration, bounded bidirectional discovery, equivalent human/agent meaning, supported direct original read and explicit source gaps. Where enabled and authorized, native search/read complements this recovery with historical conversational projections; flag-off or unavailable native discovery must not prevent the retained-knowledge case.

Demonstrate the QS-001 and QS-002 consumer outcomes on that supported corpus with positive independently established assessment/CI association, documentary/revision near misses, revoked access and fresh selection, not merely source retrieval. Use existing permitted exact retained/current-caller originals. This increment does not need comprehensive historical native access or production Evaluator authorization. It does not satisfy full BR-001/native acceptance until the positive ordinary native participation witness is qualified; do not claim full semantic adequacy on this subset. This is a product increment, not a task decomposition.

## 9. Remaining decisions and scope

| S01 dependency | Disposition |
| --- | --- |
| D1 native lineage | Mechanism unselected until supported origin/admission/delivery/participation and shared-turn evidence under qualified plugin composition. Blocks full native positive acceptance only. |
| D2 original access/recovery | R06.1 closes the bounded native historical-discovery experiment. Comprehensive search, plugin historical access, source namespace, exact original fidelity and actual-recipient protected release remain unqualified. Preserve ARS-003; independently feasible retained/local reads proceed. |
| D3 documentary identity/authority | Source-specific exact binding, continuity and scan/profile consistency require qualification. No global ID or automatic applicability required. Authority gaps remain qualified. |
| D4 relevance/discovery quality | Experience/qualification owners select detailed interaction and retrieval refinement using actual QS outcomes and comparative measurements. No unconditional relevance oracle or unapproved aggregate target. |
| D5 additional enforcement | Maintainer decides additional rejection versus advice and authority; existing guards remain. |
| D6 undertaking/attempt grouping | Qualified relationships and optional groupings suffice; no universal canonical attempt identity, exhaustive grouping, causal/independent attribution or automatic resolution selected. Stronger meaning requires accepted semantics and evidence. |
| D7 broader policy/learning | Maintainer and source/security/learning owners retain expanded capture, retention, sharing and further learning policy/activation. Existing #227 commitments remain; no blanket delay or new production authority. |

No production implementation, public API schemas, mandatory work organization, detailed human interaction design or tasks are prescribed. This candidate is reviewable now; it is not a full delivered-capability or #227 acceptance claim.

## References

- [ADR-002 — Compose qualified engineering relationships](../decisions/adr-002-compose-qualified-engineering-relationships.md).
- [Loom baseline](https://github.com/bateau84/loom/tree/1e4a89022bf275ba8146ff93d7b42b91ebb91fe3), [OpenCode 2.4.2 research revision](https://github.com/anomalyco/opencode/tree/fc31a485317970bcf6be7b431a9830aaef875731), [OKF research revision](https://github.com/nrkno/okf-mcp/tree/821c942bce0d663af2f38c191b12473b2b338a81).
- [R06.1 qualification job](https://github.com/bateau84/loom/actions/runs/46400356308/job/141784919687) and [qualification-only candidate](https://github.com/bateau84/loom/pull/267). No production integration or protected-source release qualification.
- R02–R06 research handoff in S01 and recovered research summaries. No additional runtime qualification was executed by A01.
