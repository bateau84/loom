# Architectural specifications

- [Native execution and review evidence contracts](ars-001-learning-native-evidence-spec.md)
- [Learning host provenance and human authorization contract](ars-002-learning-host-trust-contract.md)
- [Native original-source history and authorized release](ars-003-learning-native-source-handoff.md)
- [Stage 4: whole-objective learning and host qualification contract](ars-004-learning-stage4-contract.md)
- [Stage 4: Evaluator execution-admission assessment](ars-005-learning-stage4-admission.md)
- [Configuration input: bounded reads, explicit decoder boundary](ars-006-configuration-limits.md)
- [Configuration decoding: limits during construction](ars-007-configuration-parser.md)
- [Processing limits: first bounded E correction](ars-008-processing-limits.md)
- [E follow-up: bounded retrieval, configuration audit, and closure boundary](ars-009-retrieval-limits.md)
- [Read consistency: focused finding F audit](ars-010-read-consistency.md)
- [Recovering a selected task after replanning](ars-011-task-selection-recovery.md)
- [Structured Open Questions](ars-012-structured-questions.md)
- [Tool help is part of discovery](ars-013-tool-discovery.md)

- [Retrospective execution authority](ars-014-learning-retrospective-execution-authority.md) — Smallest owner-side implementation and falsifiable controls for one fixed production route, with source transfer, Q4 and Q5 kept distinct

## Evidence assets

- [learning-stage4-host-evidence.json](evidence/learning-stage4-host-evidence.json)

- [Session learning interfaces and checkpoints](ars-015-session-learning.md) — Subject, source, cursor and interpretation contracts.

- [ARS-016 — Ordinary semantic engineering knowledge and associations](ars-016-semantic-engineering-knowledge.md)
- [ARS-017 — Authorized semantic discovery and decision foundation](ars-017-semantic-engineering-access.md)
- [ARS-018 — Semantic engineering public interfaces](ars-018-semantic-engineering-interfaces.md)
- [ARS-019 — Independent non-interactive permission admission](ars-019-independent-permission-admission.md)
- [ARS-020 — Session skill-load statistics](ars-020-session-skill-load-statistics.md)
- [ARS-022 — Session identity with the exact native title](ars-022-session-title-identity.md) — Amendment A1's sealed wire is withdrawn by ARS-024: Session handles stay 64-hex, issued per generation, with no evidence value and no server-side `HANDLE_BOUND` cap. Only A1's pinning rule (8.6) remains, for every mounted title state.
- [ARS-023 — Dispatch occurrences and the reported-recipient link](ars-023-persisted-subagent-reported-recipient-lookup.md) — Proposed contract, seventh revision through amendment 5 and its qualification closure; read with ADR-014 at `e6be130`, which settles I8. Part A: dispatch starts and an optional paired outcome from Loom's own records. Part B: candidates chosen from Loom rows, one guarded read-only lookup (R1–R4) of the persisted report in ADR-011 snapshots of at most 50 keys, and binding classified once at the final release; completed finishes only (B1 condition 2). Host facts H1–H15 (H15 scoped to inspected package sources), fixtures D1–D27, and stock proofs S1–S6, S-C1e and S-D. Not in the published baseline; a private, unconnected R1–R4 component exists only on an implementation line.
- [ARS-024 — Session reference registry: issuance, old and new references, and bounded windows](ars-024-session-reference-registry.md) — Operative realization for implementation. Its pure-model gate V1–V43 passed at `1455dc5` (run `0c56429e`, critic QA `01cf4ea4`), approving the model only; registry, control and route integration stay held by ADR-014's holds and until the revision is accepted for integration. A stateless handle cannot meet P1 and monotone O2/O3 together, so the owner keeps an in-memory, uncapped registry of Session generations with set-once baselines and today's 64-hex handles. Specifies issuance transitions T1–T7, the same/changed/unverified comparison, old and new reference behavior per route, per-item O2/O3 windows, caller and recipient release checks, cross-Session controls under the BR owner's ruling (current admission plus the record's own matching mark), the single F2 lookup semantics, and test vectors V1–V43 for a pure model. Supersedes ADR-014 sections 4–6 and ARS-022 A1's sealed wire, which are withdrawn. Section 13 gives the stable production interface for the registry and fingerprint capture. Section 14 specifies the capture side of F5. One registry per plugin lifetime is shared by the routes and capture whatever the tracking state, and one snapshot per capture serves both the mark and the issued read. A finish takes its binding from its paired start. The reported-child lookup is separate: eligibility is checked before the child read, and the final pairing comes after it. Capture outcomes fall into four classes, each with its own test oracle: optional misses that keep the Store writable, the existing abort stop, retirement through a latched bridge, and defensive mappings that one observation cannot reach. The binding follows the transition alone: an admitted read with no fingerprint is bound on T1 or T4 and has no mark. Unmatched finishes follow the existing recording policy, so with capture disabled after the start, no row is written. The Confirmation lists the met and owed evidence for F5 integration. QA `f596b8f0` (concern `7d649ff1`) requires changes at `4416f5e`; a targeted critic review of this revision and the integration decision are still owed.
- [ARS-025 — Family dashboard projection and wire](ars-025-family-dashboard-projection-and-wire.md) — Proposed: exact bodies for the roots-only rail (with `empty`), the Timeline's merged fact and family-note occurrences (dated, tied, attribution, ARS-023 B10 dispatch, family mode fixed per chain), the `changed`, `interrupted`, unavailable and O3 outcomes, the page's return key, and Recorded activity with inclusive or own scope and attribution partitions kept separate from coverage. Maps fields to the components at `f2743208` and requires one change: attribution partitions inside one budget in `consolidateStatistics`. Revised for findings `5f192d30` and `df7d70e8`: stable return identity, one ordered outcome precedence, the O3 body with tracking and per-row attribution, and example bodies. Aligned at `2c8703d` with DS-004 `5b89006`: title observations, 64-hex continuations, the directed witness return key, and DS-004's placement of O3 family links.
