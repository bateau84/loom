---
type: Log
title: "Architecture documentation history"
description: "Structural changes to the architecture documentation bundle."
tags: [loom, documentation, history]
timestamp: 2026-12-15T00:00:00Z
---

## 2026-12-15

- Recorded [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md): the first Session timeline releases only closed metadata (agent, event kind, host tool, outcome and registered skill names, recorded time, in-scope child links) for rows the serving instance committed for the same Session as a host event delivered through its own Location. Occurrence binding, the committed-writer witness and release eligibility are kept separate; record text, verdicts, gaps, counts and placeholders are not released, and a view with any unverifiable dependency is withheld. This replaces the first version (`32d9d50`), which wrongly treated the end of pairing as relaxing source rules. Updated [ADR-004](/docs/architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md) and [ARD-021](/docs/architecture/design/ard-021-paired-local-session-discovery.md) to point to it. No code change.

- Recorded [ADR-003](/docs/architecture/decisions/adr-003-session-catalog-and-content-authority.md) (inventory versus content authority) and [ADR-004](/docs/architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md): the local site serves the neutral Session catalog of the instance that won the bind, with no pairing. Pairing was withdrawn by the operator, so [ARD-021](/docs/architecture/design/ard-021-paired-local-session-discovery.md) no longer describes it (file name kept). The catalog slice is implemented; installed proof is pending and no history content is released.

- Recorded the passed independent installed review of the neutral catalog at `bf51efc` in [ADR-004](/docs/architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md) and [ARD-021](/docs/architecture/design/ard-021-paired-local-session-discovery.md), replacing “installed proof pending” in the previous entry for this slice. The proof covers the single-owner catalog only and carries the multi-process, occupant and cross-site checks from an earlier run. Corrected ADR-004's account of the earlier test misses: stripped styles hid only the narrow-width defect; the Back to Sessions defect needed a move between Sessions that the old test never made with that control. No requirement or runtime change.

## 2026-12-13

- Added [managed scratch and work](/docs/architecture/design/ard-020-managed-workspaces.md): stable owned paths, logical retention, separate holders/owners, transactional lifecycle observations, explicit disposition and non-destructive recovery. Reconciled the current [implementation boundary](/docs/architecture/design/ard-001-implementation-boundaries.md) and [tool discovery contract](/docs/architecture/spec/ars-013-tool-discovery.md). Historical installed-host evidence remains unchanged; the new capability requires separate installed qualification.

## 2026-12-12

- Corrected the next-iteration host instruction in [ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) to the integrated 2.5.1 host and separate 2.4.2 SDK, retaining historical evidence limits and outstanding qualification.

- Qualified the 2.4.2 historical host statements in ARS-017/018 against the integrated 2.5.1 host gate and separate 2.4.2 SDK; no new semantic-path qualification.

- Clarified [ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) proposed selected-insufficient and unknown-applicability boundaries; no runtime or host qualification. Targeted re-review pending.

- Corrected hosted artifact and runner-local audit wording in the [native review qualification](/docs/architecture/qualification/native-review-qualification.md).

## 2026-12-11

- Corrected [ARS-013](/docs/architecture/spec/ars-013-tool-discovery.md) catalog limits and packaged registration versus authorization, and clarified historical source pins, receipt-label scope and the bounded T04 observation in the [2.5.1 candidate](/docs/architecture/qualification/opencode-2.5.1.md). No historical source was requalified.
- Added the [OpenCode 2.5.1 adoption candidate](/docs/architecture/qualification/opencode-2.5.1.md): a local, unmerged candidate that moves the single qualified host to 2.5.1, keeps SDK `@opencode/plugin@2.4.2` and separates host and SDK identities. Installed qualification is pending. The 2.4.2 records remain history.
- Reconciled [ARS-013](/docs/architecture/spec/ars-013-tool-discovery.md) with actual registration: fifteen tools, including `loom_dispatch`, instead of fourteen. Also recorded that on the 2.5.x Code Mode catalog the inline budget is 0, so the namespace shows `loom (15 tools, none shown)` and discovery relies on `search`.

## 2026-12-10

- Added a PF6 status update to the [E03 agent-half record](/docs/architecture/qualification/e03-agent-half-record.md): over-reservation confirmed on the registered reproduction and corrected in `8409b96` (PR #289; exact inspections reserve 3 slots), not shown to explain every E03 refusal or the observed handle invalidation, with the regression's scope and limits. CI on the integrated revision and F11 remain open; the "narrower request" hint and the indistinguishable refusal code remain open product items. E03 evidence unchanged.

## 2026-12-09

- Added the [E03 agent-half record](/docs/architecture/qualification/e03-agent-half-record.md): a scripted-producer fixture with a real consumer on production `69ee949`, blinded two-scorer adjudication (41 items: 35 C, 6 P, 0 X), agent half UNPROVEN, not FAIL, no comparative claim, product findings PF1–PF7 for separate assessment. E03 is not accepted; human and accessibility witnesses and CI `partial` coverage remain open; the legacy arm will not be run for E03. No production, requirement or policy change.

## 2026-12-08

- Scoped the [E01 record](/docs/architecture/qualification/e01-property-disposition.md)'s revocation and stale-reference statements to the denied resources actually used (a view-only deny of B's history view plus the exact external deny), and recorded that record-level exact-pin access after that deny was not tested in E01 and was observed available in E03 step 0.
- Added a sentence to the integration section of the [E01 record](/docs/architecture/qualification/e01-property-disposition.md) disclosing that the correction PR later added a zero-permission-decision derivation of a run's latest completed attempt (SC-003, DS-002), which leaves E01 request counts and the E01 test file unchanged; it is outside the E01 evidence and this closure, requalification was not requested, and the record also states that the correction PR tree no longer equals the evidence tree and that the earlier identical-tree statements describe the state at closure. Disclosed in ARS-016 §5 step 3, ARS-017, ARS-018 and the architecture log on the correction PR.
- Updated the [E01 record](/docs/architecture/qualification/e01-property-disposition.md) to state that the correction PR head is a rewrite of the verified `3b9e8f5e` with an identical tree; evidence identities are unchanged.
- Added the strict typecheck of the E01 noninterference test file as a non-blocking test-maintenance follow-up and corrected the identity and typecheck statements in the [E01 record](/docs/architecture/qualification/e01-property-disposition.md) after pre-publication review.
- Added an integration note to the [E01 record](/docs/architecture/qualification/e01-property-disposition.md) (section "Integration into `main`"): the production correction, the noninterference regression tests and this record integrate through separate draft PRs; integrated commit identities may differ from the evidence identities; integration CI is not qualification evidence. Labelled the T04 runner terminal-case check as a non-blocking maintenance follow-up.
- Closed bounded E01 by maintainer decision: the [E01 final qualification record](/docs/architecture/qualification/e01-property-disposition.md) now records the five-property method, evidence on local candidate `e1e490bb` (installed R3 pair, offline noninterference, and the installed T04 run at pack `7320012b…` with independent review PASS for the grouped, terminal-rejection, cancellation and capacity witnesses at the controlled product/native boundary) and its limitations, and an [ARS-017 §7](/docs/architecture/spec/ars-017-semantic-engineering-access.md) annotation keeps the accepted three-axis departure from A1's "actual installed" wording. Full A1 conformance is not claimed (H2 clause open, three-axis departure, C02 M02 host-level no-retry/fallback not tested, pending-assertion settlement a recorded host limitation). Still open: H2 300-Session selectively denied qualification, the T04 runner terminal-case check follow-up (non-blocking), the targeted E02 recheck, and E03. No requirement, production or policy change.
- Latest-attempt derivation (option D) for the CI forward result: [ARS-016](/docs/architecture/spec/ars-016-semantic-engineering-knowledge.md) §5 step 3, [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md) §3 and [ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) I4 state that a completed head-qualified run-list row establishes its own latest attempt with no extra read at every partial exit after the run list (window stop, budget stop and a GitHub-side unavailable, incomplete or limit error on a later unit), and that replay re-derives it and fails closed on any change. This restores the rerun that the E01 production correction hid (SC-003, DS-002, ARS-016 K2). It follows the bounded E01 closure and makes zero permission decisions: every E01 request count (22 control, 24 denied) and the unchanged offline E01 test stay as they were, so no E01 requalification is needed. This is a disclosure, not a new qualification claim. The installed T06 journey is the check of the latest-attempt premise.

## 2026-12-07

- E01 production correction (local, unpublished): [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md) §2.3/§3 record the fixed CI forward window, planned owner work and the compare/reselect rules; [ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) I4 names the offline witness. Accepted scope, requirements and the 24/8/16 ceilings are unchanged; the optional third attempt is no longer part of an unpinned forward result. Independent review outstanding.
- E01 R2 (local, unpublished): the E01 planning paragraph of ARS-017 §3 is superseded by the refusal-neutral two-view rule (decision view for choices, spend view for every actual cost, sticky generic unavailable on a physical shortfall); the unproven aggregate-bytes sentence is withdrawn. Requirements and the 24/8/16 ceilings unchanged.

## 2026-12-06

- Added the [T08 narrow installed retained-CI-citation recovery qualification and reconciliation](/docs/architecture/qualification/t08-narrow-installed-ci-recovery.md): the accepted redacted independent-review record for production `8cc119b` with harness `bfbca6f`, unchanged, plus its disposition of the T08 test harness. Not qualified: later `main` (`6a5499c`), E01, full E02, E03 and #227, which stay open; historical call `0020` stays PROBABLE. No raw receipts, oracle or credentials; no production, requirement or policy change.

## 2026-11-30

- A02.5: resolved specification gaps from [C02](https://github.com/bateau84/loom/issues/227#issuecomment-7291636676) in [ARS-016](/docs/architecture/spec/ars-016-semantic-engineering-knowledge.md), [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md), [ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) and [ARS-019](/docs/architecture/spec/ars-019-independent-permission-admission.md): retain authorized owner-resolution pins across restart independently of legacy fields/handles; distinguish current-host requested potentially interactive discovery from future H2 non-prompting admission; separate typed read actions from standalone recording-reference offers and origin bindings. Preserve accepted architecture, attention refinements, H1/H2/ARS-003/Q5 and proposed bounded staging. Targeted D02 and independent C02.1 re-review outstanding. No research, production behavior, requirement or policy expansion, upstream posting or merge.

- A02.4: reconciled [ARS-016](/docs/architecture/spec/ars-016-semantic-engineering-knowledge.md), [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md), [ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) and [ARS-019](/docs/architecture/spec/ars-019-independent-permission-admission.md) with [completed H1.1](https://github.com/bateau84/loom/pull/272#issuecomment-7289385544). H1 transport PASS/full HTML delivery unavailable; ordinary new text/structured views require actual source/dependency/recipient/use/provider/native retention eligibility, historical authorized possession distinguished from new disclosure, ARS-003/Q5 and H2 separate. Staged retained-knowledge intermediate remains proposed pending explicit maintainer approval; final D02.2 handoff, no production or policy change, experiment, upstream posting or merge.

- A02.3: [ARS-019](/docs/architecture/spec/ars-019-independent-permission-admission.md) and reconciled [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md)/[ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) specify the proposed supported non-interactive independent exact-unit authorization contract building on upstream #64787, H2 and a separately useful bounded retained-knowledge intermediate recommendation. No existing general mixed-domain owner route established; host support, qualification and maintainer staging/publication decisions outstanding. A02.2 original archive 15386382265 privately preserved, hash/byte readback verified; no upstream publication, production change, permission expansion or requirement reduction.

- A02.2: [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md) and [ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) permit staged exact-resource group success without treating scalar refusal as independent admission. Native 2.4.2 installed qualification: 25/300 Sessions, four assertions each under preallow, selective group denial, independent refusal/termination and final resource capacity verified (qualification-only e0a7eff/run 46434063369). General mixed-permission ordinary discovery remains a specific unresolved host/architecture dependency; preserve all ceilings, C01.1, noninterference and assembled QS. No production or authority change.

- A02.1: reconciled [ARS-016](/docs/architecture/spec/ars-016-semantic-engineering-knowledge.md), [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md) and [ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) against pinned DS-003 #270. Specify registered public operations, sparse recording, recipient-bound navigation, conservative foreground caps, producer compatibility, conditional native file report delivery and H1 qualification. No runtime or authority change; combined independent review and actual qualification outstanding.

- A02: proposed [ARS-016](/docs/architecture/spec/ars-016-semantic-engineering-knowledge.md) and [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md) on the integrated C01.1 foundation. Specify ordinary recording, owner-qualified CI/document associations, independent source admission and selected authorization union, shared decision foundation, exact inspection and fresh selection; retain native and learning boundaries and assembled QS obligations. Documentation only; review and runtime qualification outstanding.

- A01.1: reconciled [ARD-019](/docs/architecture/design/ard-019-semantic-engineering-knowledge.md) and [ADR-002](/docs/architecture/decisions/adr-002-compose-qualified-engineering-relationships.md) with C01's three major findings and architecture-side OKF defect. Allocate ordinary decision-foundation production, concrete GitHub revision and document reverse lookup, independently authorized discovery and useful fresh selection; retain D01, D1/D2, ARS-003, existing learning and reserved policy. Read-only GitHub lookup reproduced; no runtime change or acceptance claim.

- Added [ARD-019](design/ard-019-semantic-engineering-knowledge.md) and [ADR-002](decisions/adr-002-compose-qualified-engineering-relationships.md) for independent A01 architecture review. Retain canonical source ownership and qualified composition; separate ordinary knowledge access from retrospective admission. Incorporate the bounded R06.1 historical discovery qualification without changing source-release authority or selecting a native lineage mechanism. No runtime, requirements or execution-policy change.

## 2026-11-28

- Added explicit Session evaluation subjects, bounded incremental learning and selective prior-original contracts in ARD-018/ARS-015. Rebuilt qualification remains separate from unavailable earlier workspace receipts.
- Integrated [durable Evaluator interpretations](design/ard-017-learning-evaluator-interpretations.md) into the architecture design inventory during the S5 rebase. Updated its governing-contract links and inbound references without changing the production authority or genuine-reasoning qualification boundary.
- Corrected S5 revision/list source-validation capacity and registered-reader authorization work: shared bounded publication/readback admission, invocation-local exact-source deduplication, batched pre-read permissions and fresh complete final disclosure decisions. Added registered multi-revision and greater-than-500-member qualification with explicit performance-measurement limits.

## 2026-11-27

- Established the [architecture bundle](/docs/architecture/index.md) as part of the documentation reorganization.
- Reorganized existing documents and metadata, updated link destinations, and retained their substantive wording and evidence bytes.
- Assigned ARD, ADR, and ARS filenames by document kind. Existing draft, proposed, implemented, blocked, and historical qualifications remain unchanged.
