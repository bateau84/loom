# Published-head installed CI audit — c2be566

## Status and scope

**PASS for the installed workflow: both jobs completed successfully on the exact published head, attempt 1, at 2026-11-29 01:00:36 UTC. All eight installed gates passed their 96 checks.** Ordinary Session artifacts were independently audited from raw receipts; broader Stage 3–S5 results were verified from the completed job log. This audit makes no claim about overall CI or PR readiness.

Exact head: `c2be56683027bec8985a1e4b8017768779febf7e`. Exact tree: `b089276d4a460175cc030b2cadfb4135e65edfcf`. Workflow: [Installed Stage 3 and Stage 4 learning mechanics, run 46208291110](https://github.com/bateau84/loom/actions/runs/46208291110), attempt 1. Ordinary Session job: `141175943732`; broader Stage 3–S5 job: `141175943449`.

Both jobs and all eight artifact uploads completed successfully. This audit made no repository changes and requested no reruns. Prior `0099303` evidence is preserved separately and does not supply new-head outcomes.

## Installed gates

| Gate | Observed result | GitHub artifact |
| --- | --- | --- |
| Ordinary incremental learning | **5/5 PASS** | [15288199741](https://github.com/bateau84/loom/actions/runs/46208291110/artifacts/15288199741) |
| Conservative unknown-child purpose | **5/5 mechanics PASS**; capability **UNQUALIFIED** | [15288960153](https://github.com/bateau84/loom/actions/runs/46208291110/artifacts/15288960153) |
| Combined isolated learning | **15/15 PASS** | [15288538446](https://github.com/bateau84/loom/actions/runs/46208291110/artifacts/15288538446) |
| Stage 3 automatic learning | **11/11 PASS** | [15288118923](https://github.com/bateau84/loom/actions/runs/46208291110/artifacts/15288118923) |
| Stage 4 preparation | **12/12 PASS** | [15288089218](https://github.com/bateau84/loom/actions/runs/46208291110/artifacts/15288089218) |
| Restricted execution | **12/12 PASS** | [15288802986](https://github.com/bateau84/loom/actions/runs/46208291110/artifacts/15288802986) |
| Retrospective execution | **21/21 PASS** | [15288693964](https://github.com/bateau84/loom/actions/runs/46208291110/artifacts/15288693964) |
| S5 interpretations | **15/15 PASS** | [15288089424](https://github.com/bateau84/loom/actions/runs/46208291110/artifacts/15288089424) |

The ordinary job's unchanged production dependency graph check also passed. Its checkout log identifies `HEAD is now at c2be566`. All three downloaded reports independently identify the exact full head; none is dirty-development evidence. All **23 combined**, **13 purpose** and **11 incremental** declared input SHA-256 values match the clean local final-head checkout. Installed qualification fixtures and the workflow are unchanged since the preceding `0099303` run; the relevant runtime change is the independently reviewed S5 authorization overhead correction in `src/plugin.ts`.

## Artifact and runtime binding

Each downloaded ZIP's size and SHA-256 match GitHub artifact metadata. Original ZIPs, extracted receipts and metadata are retained locally.

| Artifact | ZIP bytes | ZIP SHA-256 |
| --- | ---: | --- |
| Combined | 2,690,733 | `8745c57ab4f98c9c42bc082c2364a8337b5c779a64c02ca1a62352101535e0f5` |
| Purpose | 438,472 | `7ec4ae4d3e491037c48558ac911dd77f4fb0e64cf899201199c2aca3d4ebee7d` |
| Incremental | 735,264 | `a2c40daf6b00c4ae1b3639a42afade340875741068538ebc0a686b362ad24421` |

All three reports identify `loom-plugin@2.0.0-alpha.1`, SDK `2.4.2`, package archive SHA-256 **`e7b1c21cd10d7b1ab5a1b9e2372af8e386714c5f0ab5332f9939dd6b3e93994e`**, and **64 runtime files checked**. The audited fixture hashes and successful installed-runtime equality assertion bind the actual installed package to the clean source. The CI report ZIPs do not retain the plugin tarball itself; this audit does not claim a second local byte comparison of that CI tarball.

All **eight** combined main/cancellation plugin-roster snapshots identify the actual active package at `/home/runner/work/_temp/loom-increment-install/node_modules/loom-plugin`. All eight native info snapshots report **2.4.2**. The reports consistently record host SHA-256 **`523b1502d1d556998b0904235cef65eb1d8cf8362b4e2faa7ae7a170c9a44cd4`**, matching the official npm `@opencode/cli-linux-x64@2.4.2` binary independently checked in the earlier artifact audit. The pinned official npm installation step passed. Filewatcher configuration is normal.

Raw audit bytes, hashes and row counts agree with the reports; all rows parse, and no observer failure appears. Main/cancellation authority-journal hashes also match their report fields.

| Raw audit | Rows | Bytes | SHA-256 |
| --- | ---: | ---: | --- |
| Combined main | 2,188 | 22,663,801 | `b3322df08ec3801b5660a4c8cca92bb803aec17260ad2b400e09e6b06d49ca9e` |
| Combined cancellation | 518 | 3,015,562 | `bf139e13693e94e808f5c2931c3c432b30f4b101aec3be862e686657e0a11e0e` |
| Purpose | 726 | 3,161,934 | `7ee67724cd6f9c4746994ff785d7da6dbe711549b935b9367437d3acfba775e6` |
| Incremental | 593 | 5,266,927 | `68789a8080b11a3daa7965238b6a5aba49bace45ae7247f6434404a83f59a70e` |

## Independent raw verification

The following findings come from the downloaded native/audit/journal/recovery records, beyond the report labels. Line references identify `combined/audit.ndjson`, except where cancellation is explicit.

- **Positive engineering participation:** native creation receipts agree with the reported parent, child and grandchild bindings and `evaluator` identity. The concurrent child calls have separate inner invocation identities. A reused child retains a distinct later dispatch. The selected population includes four contributing Sessions; the unknown off-route child remains excluded.
- **Complete selected originals:** all **25** public original responses at lines **930–1162** exactly cover the selected source set, are available, and match their individual canonical content hashes. They total **48,323 bytes**. The actual native evidence result at line **1507** contains those same 25 originals with no unknown/later marker leakage. Its **327,205 bytes** and SHA-256 **`8211245d8cd31ea43bad5704ca57aa62a28e40e345f60ef2814aba45cf1b5f00`** agree across callback, native tool and provider-observed receipts. One delivery succeeds; one duplicate callback is denied.
- **Same agent with isolated learning root:** engineering children and the standalone learning root use `evaluator`. The learning root has no native parent; its helper parents to it. Main audit lines **1438–1553** contain zero engineering prompts, context hooks, model/tool/provider observations or inbox inputs across six engineering/off-route/continuation Sessions. The only subsequent engineering prompts are the two explicit driver reads, `evaluation-interpretation` and `population`. No synthetic engineering handback appears in the remainder.
- **Helper failures and shared resources:** the two failed registered retrievals match actual native helper invocation identities and error receipts. Each has zero returned bytes and an attributable activity record, respectively **44 ms** and **4 ms**. Both main and cancellation journals contain one enrollment and exactly four admitted requests numbered 1–4: two root and two helper, sharing the grant/pool. Reserved = consumed = capacity = 4. Further deliberate send attempts are refused.
- **Frozen recovery with current native grants:** interrupted batch **`7f46a538-c7d5-4835-8a26-2099560f6d96`** has a real completed member checkpoint. Its frozen subject SHA-256 is **`014f04315a5a0c292d4c21aa84df1afcc839a2e232b573e7df23628b5dbac267`**. Selected-source revocation returns 403 and leaves the original subject unchanged and pending. Restoration returns 200; a later unrelated source returns 403 before and after recovery. Recovered/fresh/final snapshots preserve the same batch and subject, with only publication changing to complete. Later denied work does not replace older frozen evidence.
- **Lost ACK, restart and S5 readback:** the recovered execution receipt equals the receipt after paired restore. S5 publication identity/hash remains equal before restart, after restart and after paired restore. The actual registered readback at line **1580** returns that publication.
- **Cancellation and actual late completion:** the cancellation snapshot equals the report section. Cancelled, recovered and replayed receipts are identical: unknown execution, uncertain budget, fenced, usage null. Actual helper interruption at authority sequence **250** precedes the deliberately released late producer response at **262**. Native helper outcome remains interrupted after restart; its bounded native messages contain no accepted successful final or scripted helper result. Authority has one revoked enrollment and none enabled. The complete cancellation window, cancellation audit lines **382–518**, has zero engineering inputs or context hooks.
- **Paired restore classification:** immediately after rollback the learning root is excluded and the engineering root is not learning. Helper exclusion is initially false and becomes true after activity reestablishes native ancestry. The subsequent activity produces no engineering incremental batches. This supports the corrected restoration wording; it does not establish uninterrupted persisted helper classification through rollback.

## Purpose and incremental evidence

The purpose run is deliberately a negative control. All three unproven children have zero automatic batches and a `learning-purpose-unavailable` block while original observations remain retained. Each scheduled public recheck reaches its later persisted generation. Two failed supported retrievals retain distinct actual native invocation identities. General off-route conversation separation remains **UNQUALIFIED**; the five PASS checks establish conservative admission and observed mechanics. They are compatible with the separate positive owned-dispatch and standalone-root evidence.

The incremental run records repeated idle opportunities reusing the committed cursor, a later correction advancing it while retaining the earlier concern, and seven supported reads with seven actual native permission correlations and 14 classified wrapper observations. The concurrent engineering wrapper remains unaffected. Raw driver accounting reconciles **22 actual model requests = 22 planned requests**, **zero automatic model requests**, **zero new learning Sessions** and **zero automatic conversation injections**.

## Broader Stage 3–S5 evidence

The completed `stage3-job.log` contains exactly five final JSON result records. Every record reports `status: PASS`, `error: null`, full `source_head` `c2be56683027bec8985a1e4b8017768779febf7e`, and PASS for every check. Their respective counts are **11, 12, 12, 21 and 15**, matching the existing fixture definitions. No development-only execution evidence is used. The completion times are:

| Gate | Completed UTC |
| --- | --- |
| Stage 3 automatic learning | 00:57:30 |
| Stage 4 preparation | 00:58:27 |
| Restricted execution | 00:59:00 |
| Retrospective execution | 00:59:50 |
| S5 interpretations | 01:00:29 |

The reported checks cover real source-to-scheduler publication, denied-source catch-up, 501-objective pagination and forced-crash recovery; preparation identity and current native authorization; execution/refusal/reservation recovery; frozen retrospective source retrieval and truncation denial; and S5 bounded readback, current-authority/source-loss denial, restart and attributable later revision. Exact check names and result payloads are retained in `stage3-summary.json` and the original completed job log. Stage 3/4 explicitly retain `genuine_evaluator: UNPROVEN` and the existing capability limits; passing mechanics does not override those labels.

The broader artifact names end in synthetic merge identifier `727d894c4ae6bd1b02772a2457c99f3e5ba24b26`. The job explicitly checked out the PR head, confirmed `HEAD is now at c2be566`, and every final result and GitHub artifact metadata entry binds to the exact reviewed `c2be566` head. The naming suffix is not the executed source identity. All five artifact IDs in the gate table match both upload log URLs and final workflow metadata.

## Evidence boundaries and retained material

Controlled external providers establish product mechanics through the real installed host/plugin path. They do not establish genuine reasoning, private historical completeness, protected production source transfer, real provider/account authority, production spending or human acceptance. No inference or routing activation is implied. This installed audit does not replace independent implementation review or the other required CI workflows.

Audit material is under `/workspace/scratch/572b2285fa71/qualification/final-ci-c2be-installed/`: original combined/purpose/incremental ZIPs, extracted raw receipts, ordinary artifact metadata, both completed job logs, `verified-raw-summary.json`, `stage3-summary.json`, and `final-workflow-summary.json` containing all eight artifact identities/digests. GitHub artifacts expire on **2026-12-06**. The broader ZIPs remain available through the exact GitHub artifacts above; this audit's broader assessment uses their completed job log, not an independent reread of every broader raw receipt.

The retained decoded logs preserve the connector's exact content: `ordinary-job.log` is **67,252 bytes**, SHA-256 `ae227d8024d5c2c42c087eb42b4a18be8cd3734ad7fea3e4aad23d7c3884c9b9`; `stage3-job.log` is **64,248 bytes**, SHA-256 `b943a8d83dd3daab0aa003da797e51e1d877f70d79530b76ecc9196a21820904`. These are recorded in `job-log-digests.json`. No repository changes or suite executions were made for this audit.

## Skills used

- `bateau84-skills:product-acceptance`
