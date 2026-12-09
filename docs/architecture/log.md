---
type: Log
title: "Architecture documentation history"
description: "Structural changes to the architecture documentation bundle."
tags: [loom, documentation, history]
timestamp: 2026-12-08T00:00:00Z
---

## 2026-12-09

- Added the [E03 agent-half record](/docs/architecture/qualification/e03-agent-half-record.md): a scripted-producer fixture with a real consumer on production `69ee949`, blinded two-scorer adjudication (41 items: 35 C, 6 P, 0 X), agent half UNPROVEN, not FAIL, no comparative claim, product findings PF1–PF7 for separate assessment. E03 is not accepted; human and accessibility witnesses and CI `partial` coverage remain open; the legacy arm will not be run for E03. No production, requirement or policy change.

## 2026-12-08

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
