---
type: Obligation Contract
title: OC-001 — Host observation and dispatch provenance
description: Shared semantics for native execution identity and Loom's attributable evidence history.
tags: [learning, provenance, native-host, contracts]
timestamp: 2026-11-30T00:00:00Z
---
# OC-001 — Host observation and dispatch provenance

**Priority:** Must. **Status:** Proposed for independent requirements assessment; not an implemented or verified runtime capability.

**Participants:** Native execution host (source of actually observed identities), Loom evidence capture/reader, and consumers interpreting dispatch relationships.

**Preconditions:** A native Session, invocation, tool event, subagent dispatch or result crosses an observable host boundary; the host may expose incomplete or ambiguous IDs.

**Guarantees:**
- Host-observed Session, message, call, agent and dispatch identities retain their actual source and scope. A Loom-generated record identifier does not manufacture native execution identity.
- A parent dispatch, child Session and one specific invocation are distinct semantic objects; child Session reuse alone is not one stable dispatch.
- A callback/result retains its originally established work association even when mutable selection changes afterward; unresolved association stays unknown or ambiguous.
- Authored relationships, text in native prompts and later analytical links do not become host attestations of origin or independent user requests.
- Retrieval of evidence across native Sessions remains permission-checked. The existence of a relationship or record does not convey read authority.

**Semantic input/output:** Input is host-observed execution and source context, with observable identity/coverage. Output is captured source evidence and qualified relationships exposing which identities and joins are established or unavailable.

**Failure semantics:** Missing hooks, duplicate/opaque host keys, a late callback, unavailable or truncated native context, partial capture and restart remain inspectable gaps or incomplete joins. Do not resolve them by FIFO, titles, agent name or time alone.

**Invariant:** No recorded event can be confidently attributed to a different execution solely because a later reader or Evaluator found a plausible relationship.

**Verification semantics:** Compare native parent/child invocation receipts to Loom source records across concurrent, reused and incomplete event families. Force a missing/ambiguous identity and inspect public readback for explicit uncertainty.

## Derived from
- [BR-001 — Preserve execution attribution](../../requirements/learning-retrospectives/br-001-preserve-execution-attribution.md)
- [BR-002 — Preserve historical work scopes](../../requirements/learning-retrospectives/br-002-preserve-historical-work-scopes.md)

## Proposed S01 amendment — native admission and shared-turn meaning

**Status:** Proposed additive clarification; the accepted guarantees above remain controlling. The maintainer's S01 assignment requires transparent native delegation and explicitly establishes R03's shared-turn fact. R03 reports controlled installed OpenCode 2.4.2 evidence, not production qualification or authority to change enrollment policy.

- A particular parent dispatch, chosen child Session, prepared input, positive input admission, input delivery, host execution turn and engineering attempt are distinct. Admission establishes native acceptance of an exact input into the receiving Session; delivery establishes the separately witnessed native handoff of that input to the recipient execution path. Delivery is not proof of comprehension, completed work or contribution to a particular turn; establish actual execution participation only from evidence supporting that relation. Admission alone establishes neither delivery nor participation. A progress callback, proposed input, tool before-hook, native parentage or failure with a child ID does not by itself establish permission or admission. Use the host/source evidence appropriate to each fact.
- Several distinct dispatches/admitted inputs may contribute to one shared native execution turn, including running reuse. Preserve each supported origin, admission, delivery and execution-participation relation separately; preserve the shared turn outcome and originals once under their actual identity, without fabricating a distinct outcome or exclusive causal ownership per assignment. A non-dispatch input can contribute to the same turn without acquiring a parent dispatch origin. Nested calls retain their actual originating native invocation; do not attach them to the most recent input by inference.
- Native idle, return, handback, interruption and cancellation have their actual scoped meanings. Parent interruption does not by itself prove child cancellation; turn settlement is not proof of all background work settling, engineering completion or verification. Missing historical receipts and absent content after recovery/compaction are not universal proof of non-admission or non-execution.
- Preserve qualified legacy dispatch/interval identities and historical originals. New factual relationships do not imply engineering-purpose classification, evaluation eligibility, source-read grants or cross-recipient transfer. Ordinary native execution remains usable without a special Loom dispatch path or manual lineage bookkeeping once its supported observations are qualified. Unqualified joins remain explicit gaps; the amendment neither requires unavailable native history nor selects an instrumentation mechanism.

**Verification addition:** Compare separately witnessed native call and admission identities, delivery evidence, and the host-established shared turn in concurrent running reuse, including a direct independent input. Include a positively admitted input interrupted or left pending before delivery or demonstrated execution, a delivered input with participation unestablished, and a positively witnessed contributing input. An admission-only witness must remain a supported admission even if delivery or work is unknown; neither admission nor delivery alone certifies execution participation. Where non-delivery or non-execution is positively established, distinguish that from an unknown caused by incomplete observation. With one terminal outcome, no exclusive assignment-specific outcome or duplicate original may be certified; failed/pre-admission and dropped-observation controls stay distinct. See [S01 BR-001](/docs/requirements/requirements/semantic-engineering/br-001-establish-useful-engineering-relationships.md) and [learning QS-001 proposed S01 cases](/docs/requirements/quality-scenarios/learning-retrospectives/qs-001-concurrent-execution-attribution.md).

R03, *Loom: transparent native subagent integration*, §§2–4, 7–9 (OpenCode 2.4.2): positive shared-turn evidence; passive observation alone lacks exact origin join, reversed wrapper order failed, plugin historical read remains compaction-limited. Detailed support and recovery scope remain to be qualified; no architecture or eligibility decision is made here.
