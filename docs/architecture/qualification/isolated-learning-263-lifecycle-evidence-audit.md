---
type: Qualification Report
title: "Independent audit of corrected installed Session learning evidence"
description: "Raw native receipt, source, package and recovery verification for the 9cdb665 packed OpenCode 2.4.2 qualification."
tags: [loom, learning, qualification, audit, isolation]
timestamp: 2026-11-29T00:00:00Z
---

This is the independent local installed audit, with evidence links adjusted for
repository navigation. The original audit and read-only parser are retained under
[`major45-evidence-final`](../../../tests/qualification-receipts/227-isolated-learning-242/lifecycle/major45-evidence-final/).
Original audit SHA256: `b1420f75a6b11d85a8cbe6b9bca06377289a61eee9911353d5247d9fa45a8340`.

The underlying report, package, native audits, authority journals and recovery
snapshots are in
[`major45-installed-final.tar.gz`](../../../tests/qualification-receipts/227-isolated-learning-242/lifecycle/bundles/major45-installed-final.tar.gz).
Extract it beside the other bundles to recover the paths in this assessment.
The [correction report](isolated-learning-263-lifecycle-corrections.md) records the
source-publication mapping and separately owned final CI gate. The audit below
retains its actual local scope and contemporaneous pending-CI statement.

# Independent installed evidence audit — corrected source 9cdb665

**PASS for the bounded installed mechanics recorded at clean source `9cdb665081891107a3743ea95ff10276700e90d4`. No discrepancy was found in package fidelity, retained evidence integrity, native isolation, or the exercised recovery outcomes. Final-head CI remains pending and outside this local audit.**

The installed runner records one completed combined qualification with 15 PASS checks. I reused the prior read-only artifact parser, updated its paths and exact pins, and added full archive/source comparison and predecessor-preservation checks. All 15 independent artifact-analysis groups pass. These are evidence recomputations; no qualification or tests were replayed. A separate delegated check of the cancellation raw artifacts agreed with the findings below.

The earlier `qualification/major45-evidence` files remain byte-for-byte unchanged, including audit SHA-256 `559f96ed68d0f536e9e7dc8fa725e86f1c58c253f8a47e6921d5bb4e80a1b035`.

## Exact provenance

| Item | Verified identity |
| --- | --- |
| Clean assessed source | `9cdb665081891107a3743ea95ff10276700e90d4` |
| Source checkout | `/workspace/scratch/572b2285fa71/loom-final-qualification45` |
| Installed package / SDK | `loom-plugin@2.0.0-alpha.1` / `@opencode/plugin@2.4.2` |
| Package archive SHA-256 | `08fdd0ee28c1edbb34be7f2a9ca01e2e6be8c25f8140a9bf74eee63d8ee1bb49` |
| Pinned OpenCode 2.4.2 binary SHA-256 | `523b1502d1d556998b0904235cef65eb1d8cf8362b4e2faa7ae7a170c9a44cd4` |
| Installed report SHA-256 | `5ace51a4d8990397c20ee5778a87616f87404b7456d390686dffe277ac051481` |
| Main native audit SHA-256 | `4dd3ac5d8016136f22eb9f76e5f12ac51ad611842cfac04b592523fcfbed100c` |
| Main authority journal SHA-256 | `efd408ba2e7c391479ff65052c1a728c2152261322c494642828cb0f858eac20` |
| Cancellation native audit SHA-256 | `a560f37aa8c8c49dfe35ec2dfdef56f560ca4107274c269f72e65a4fc44ab1cf` |
| Cancellation authority journal SHA-256 | `0760723e60b8ad08c77cbd31ed9a185beb9abff2db21e9385ea0c8d97297ebe0` |

All **64 runtime files** match source, archive and installation. All **233 archive files** also match the source and installed package. All **23 runner/support input hashes** match the clean source and are unchanged from the earlier 9a03fed qualification. Every entry of the retained **51-file evidence inventory** matches its actual size and SHA-256.

The actual source delta from 9a03fed contains `src/incremental-interpretation.ts` and `tests/incremental-participant-history-native.test.ts`; the former is the only changed runtime file. This establishes that the corrected runtime, with unchanged installed-qualification inputs, was exercised. Source correctness remains the separate implementation review's scope.

All retained host info snapshots report 2.4.2. Plugin snapshots identify the installed archive-derived package as active, alongside the controlled question/evaluator fixtures. Host logs retain normal native filewatcher startup. The initial offline package installation lacked dependency resolution manifests; the retained prefer-offline installation subsequently completed. The installed qualification itself has one retained invocation and 15 PASS output lines.

Inspected inputs include `manifest.json`, `pack.json`, installation logs, `run-command.sh`, runner output, host/plugin snapshots, both complete native audits and authority journals, and the frozen-retry and cancellation recovery state files under `../major45-installed-final`. Exact input/runtime hashes are in [source-baseline.json](../../../tests/qualification-receipts/227-isolated-learning-242/lifecycle/major45-evidence-final/source-baseline.json); recomputed observations and native record anchors are in [independent-observations.json](../../../tests/qualification-receipts/227-isolated-learning-242/lifecycle/major45-evidence-final/independent-observations.json). [inspect_evidence.py](../../../tests/qualification-receipts/227-isolated-learning-242/lifecycle/major45-evidence-final/inspect_evidence.py) contains the read-only recomputation.

## Native participation and complete frozen originals

| Retained profile | Audit records | Native events | Sequential authority records |
| --- | ---: | ---: | ---: |
| Main | 2,151 | 737 | 933 |
| Cancellation | 524 | 193 | 297 |

Native Session creation, exact prompt inputs, owned dispatch results and later native success events agree. The main trace contains eight distinct owned dispatch IDs: four selected intervals, one later child, and three frozen-retry dispatches. The two concurrent children have distinct inner invocation IDs in one actor/message; their native permission requests correlate to the separately observed outer `execute` ID. The grandchild's native parent is the first child. Reusing that child yields another dispatch interval without creating another Session.

The selected population contains **25 originals across four engineering Sessions**: root 10, reused child 7, second child 4, grandchild 4. Native records 844 and 898 retain all **20 + 5** paged members. All 25 registered original-reader results independently hash to their exact source identities: 20 recorded observations, four authored results and one authored claim. Later readbacks at records 1381 and 1668 preserve the same manifest and member count, excluding the later append, later child and raw off-route child.

Population identity is `retrospective-9a189da58035fba94703583291a025cbff010eb3468f594e02f4e53eaa95fb13`; manifest identity is `f3d454a0df3292bc6ac01d6ec2c398d04af9d130a61586c7d4b197f355dca497`. Reused dispatch intervals remain separate. The manifest retains unknown overall objective coverage and a null objective count; complete selected membership does not establish complete lifetime/native-history coverage or independent objectives.

## Learning isolation and resource attribution

Native record 1422 creates parentless evaluator root `ses_dd8afb898ffe2jbna0zgV4DETL`. The engineering children also use agent `evaluator`. Record 1445 creates reviewer helper `ses_dd8afb753ffey8siF232MjaYxV` under that learning root.

The registered evidence tool at record 1490 delivers all 25 exact originals in **327,205 bytes**. Their delivered text hashes to `53aeaf4ca6c9129ac1905523790fec378398b1205a08a4cc89dd1fcdece7214e`, agreeing with the consumer callback, native tool return and provider observation. All 100 source-owner reads refer to the selected sources and exact learning recipient. Failed helper reads at records 1474 and 1479 have distinct native invocation IDs matching the retained activity rows, each attributed to the helper with zero returned bytes and recorded elapsed work.

Each profile admits **two root requests and two helper requests** under one admission binding and reservation. Capacity, reserved and consumed values all equal four. The main completed receipt reports four requests. Cancellation keeps usage uncertain and the consumed reservation retained. Final journals record three refused root attempts and one refused helper attempt per profile; intermediate report checks retain their earlier counts.

Across main records **1422–1532**, the independent census finds zero engineering prompts, context/model/tool observations, provider requests or native inbox enqueue/delivery events for all six known engineering/off-route Sessions. It finds zero again following the explicit restored-root/helper refusal probes, records **1705–2151**. The S5 reader request is a deliberate later engineering invocation. The cancellation census likewise finds zero engineering events across records **390–524** for its ordinary root and engineering child.

All learning helper handbacks remain in the learning tree. Initial completed/cancelled handbacks and later deliberate refusal-probe error handbacks are distinct phases; none targets an engineering Session.

## Recovery and S5 outcomes

**Lost admission acknowledgement.** The retained uncertain receipt reconciles to the original native result at record 1497, whose text independently hashes to `6998fd74ee1b4170e74806869c56bc93be28124a269e67df29669306a7ebd1aa`. Authority records 637, 660 and 683 read that same result after recovery/restart/restore. One enrollment and four admitted requests remain; no extra provider request is admitted by reconciliation.

**Paired restore.** The saved completed receipt and publication identities remain equal. Immediately after restore, the root is excluded and the helper flag is false. The later state reports helper exclusion after surviving native ancestry reconstruction, before the runner's engineering-processing assertions. This proves the exercised recovery behavior, not continuous persistence of a helper exclusion flag.

**Frozen retry and current grants.** The retained state snapshots preserve batch `639a40b0-a9a9-4b35-99fe-9667f89bde84`, its subject, source members and boundary. Selected-source denial returns 403; restored permission returns 200; the later child remains 403 before and after retry. The exact receipts appear in the authority journal at sequences **898, 903, 904 and 933**. The frozen batch completes while fresh work remains blocked. This installed scenario retains its bounded participation shape; the larger retained-prefix variant is covered by the separate implementation review, not inferred from this fixture.

**Cancellation and late output.** Native record **467** and authority sequence **251** record helper interruption. The controlled provider's late completed response appears afterward at authority sequence **256**. The audit has no accepted helper native success or final scripted helper text. Cancelled, recovered and replayed receipts are exactly equal: fenced, unknown execution, uncertain budget, null usage/result. The post-restart native snapshot remains interrupted before extra probes. Explicit probes at records 496/498 later fail and produce an error handback at 516; the earlier cancelled handback is at 468. Both address only the learning root, with no additional admission or reservation release.

**Publication and registered readback.** Native registered-reader record **1559** returns report `interpretation-f049ef38f98fd791607edb6afc0774a6361c367c272b5c370d7798eb2f93913c`, SHA-256 `01547048cddd2d8580d0d45cd719d261615707ee3556ac1b5c36ff081c10a56f`, bound to the same native result and frozen population. Repeated publication after restart/restore retains the identity.

## Limits and relationship to completion

- The lost-ACK experiment concerns **native admission/execution acknowledgement**. Lost publication acknowledgement and a distinct lost recipient-creation acknowledgement were not induced. Repeated publication identity alone does not prove either missing failure cut.
- S5 readback covers the **first overview page**, which advertises continuation. Exhaustive S5-section readback was not performed. The 25 selected-source population pages and originals were exhausted independently.
- Disposable SQLite databases and restore backup files are not retained. Exact transaction ordering, checkpoint stasis, zero recursive batches, before/after engineering byte equality and the original restore cut therefore rely on pinned-runner assertions and saved state/hash snapshots where supplied. The retained native census, exact originals, resource journal and frozen-retry snapshots independently corroborate externally visible outcomes; they do not enable a fresh database-level replay of every assertion.
- Controlled local responses establish native mechanics. Production inference remains disconnected; reasoning quality, live-provider compatibility, real spending authority and generalized learning effectiveness remain unproven.
- The separate implementation review is pinned to the same 9cdb665 source and reports 56 passing tests/2,417 assertions plus typecheck, with the retained-prefix red/green witness and affected restore coverage. I checked its 37-file evidence manifest without replaying those tests. Its report SHA-256 is `675f8e5cf539390ac87ae5d3b277ffa03daf5adb56687aac53cb7be73d4780dd`; manifest SHA-256 is `ee65601e1b13d920dde067aad9bc01aeea1fbb5abae997335ff789420e75338e`.

The local corrected-source proof is supported within these limits. Final published-head CI, any later source delta, and completion/merge decisions remain outside this assessment. No production or fixture files were edited, and no publication, merge or inference action was performed by this auditor.

## Skills used

- `bateau84-skills:agent-run-audit`
- `bateau84-skills:product-acceptance`
