# Final published-head installed CI audit

## Status

**PASS. Both installed workflow jobs completed successfully on the final published head, attempt 1, at 2026-11-29 00:37:52 UTC. The ordinary Session artifacts were independently audited; the broader Stage 3–S5 counts were verified from its completed job log.**

Exact head: `0099303365500baa4dd4275dd18b5796b778dc4f`. Workflow: [Installed Stage 3 and Stage 4 learning mechanics, run 46206713868](https://github.com/bateau84/loom/actions/runs/46206713868), attempt 1. Ordinary Session job ID: `141170977538`; broader job ID: `141170977346`. No rerun was requested or executed. This audit did not modify the repository.

## Final-head ordinary Session gates

| Gate | Final report | Evidence |
| --- | --- | --- |
| Ordinary incremental learning | **5/5 PASS** | [Artifact 15287872882](https://github.com/bateau84/loom/actions/runs/46206713868/artifacts/15287872882) |
| Conservative unknown-child purpose | **5/5 mechanics PASS**; capability correctly remains **UNQUALIFIED** | [Artifact 15288166004](https://github.com/bateau84/loom/actions/runs/46206713868/artifacts/15288166004) |
| Combined isolated learning | **15/15 PASS** | [Artifact 15288006426](https://github.com/bateau84/loom/actions/runs/46206713868/artifacts/15288006426) |
| Dependency graph unchanged | **PASS** | Successful job step `git diff --exit-code -- package.json bun.lock` |

The job checks out the explicit PR head, rather than the synthetic merge revision. Its log confirms `HEAD is now at 0099303`. All three downloaded reports independently identify full `source_head` `0099303365500baa4dd4275dd18b5796b778dc4f`; none is marked dirty-development evidence. All **23 combined**, **13 purpose** and **11 incremental** recorded input hashes match the local final-head checkout.

## Download and runtime identity

All three downloaded ZIP SHA-256 digests match GitHub's artifact metadata:

| Artifact | ZIP SHA-256 |
| --- | --- |
| Combined | `261506721b93fd06f78dfb3b18254ec73bdf59efdd4a5e98349e72f1460f6c67` |
| Purpose | `24188dfe61b71924aaaca14e134e4b3bfb9b7754f20ff0b955ac6a55c634c529` |
| Incremental | `dfc2483d65aa6318fc330e7cbcfdc03afedff826cc1b78d330769233df1d87ad` |

The reports agree on packed plugin `loom-plugin@2.0.0-alpha.1`, SDK `2.4.2`, package archive SHA-256 **`f83cce2ecd05877e0324767415d5efcac308f839754c0bd9d2a8299493ea6453`**, and **64 runtime files checked** against the clean source. The audited fixture hashes and successful installed-runtime equality assertion establish that package/runtime binding. The CI report artifacts do not include the plugin tarball, so this audit does not claim a second local byte comparison of that CI tarball.

All **eight** combined main/cancellation plugin-roster snapshots identify the actual installed package at `/home/runner/work/_temp/loom-increment-install/node_modules/loom-plugin` as active; all eight native info snapshots report **2.4.2**. Every report records host SHA-256 **`523b1502d1d556998b0904235cef65eb1d8cf8362b4e2faa7ae7a170c9a44cd4`**, matching the unmodified npm `@opencode/cli-linux-x64@2.4.2` binary independently verified during the preceding evidence audit. The CI installation step uses the pinned official npm package and passed. Filewatcher configuration is normal.

Raw main/cancellation audit and authority-journal hashes match their report fields. Audit sizes/row counts match, all rows parse, and neither audit contains observer failures:

| Audit | Rows | Bytes | SHA-256 |
| --- | ---: | ---: | --- |
| Combined main | 2,212 | 22,690,769 | `a4e03a73fa0aa9bfbe15b9cbc2ce13970c01f160111c33980b291e8badb53ee0` |
| Combined cancellation | 508 | 3,010,792 | `81969850d2d440b0a0e73b191290c86ce52ed55849498041bf2fcfca7ba7ce80` |
| Purpose | 725 | 3,162,292 | `b3b1b15e5833f72392515cc7aaef09b87f0f754e586dc5a0541f21a1998207cd` |
| Incremental | 586 | 5,182,758 | `b60e860fb5058f49e212d07ba52ceff7336559603ad2b1232749dd8e7e75d632` |

## Independent raw checks of the final combined run

The checks below inspect the final CI data, rather than merely repeating the report's PASS labels. NDJSON line references identify lines in `combined/audit.ndjson`; sequence references identify authority journal events.

- **Owned engineering participation:** native creation receipts agree with reported parent/child/grandchild bindings and the actual `evaluator` identity. Concurrent native inner calls remain distinct within a shared outer operation. A reused child retains a separate dispatch. The selected population contains evidence from four contributing Sessions; the unknown off-route child remains excluded.
- **Every selected original:** all **25** public original responses at lines **953–1178** exactly cover the selected source set, report `available`, and match their individual canonical content hashes. They total **48,323 bytes**. The actual native evidence result at line **1525** contains the same 25 originals, with no later/unknown marker leakage. Its **327,205 bytes** and SHA-256 **`1e25666775557906e5a50b911da9214ab4428d5ea7fd3df4a3126a507c5c62ce`** match callback, native tool and provider-observed receipts. Exactly one duplicate callback is denied.
- **Same-agent isolated root:** native engineering children and learning root use `evaluator`; the learning root has no native parent and the helper parents to that root. Main audit lines **1442–1571**, before the explicit public-readback driver prompt, contain **zero** engineering prompts, context hooks, model/tool/provider observations or inbox inputs across six engineering/off-route/continuation Sessions. Explicit later driver reads are not counted as automatic injection.
- **Failed helper reads and resources:** two failed registered retrievals match the exact native helper call IDs and error receipts. Their separate activity entries report **21 ms / 5 ms** and zero bytes returned. Both main and cancellation authority journals contain exactly four admitted requests, two root and two helper, with request numbers 1–4, matching admission hash/pool, and reserved=consumed=capacity=4. Extra attempted sends are separately refused.
- **Frozen recovery and actual grants:** the interrupted batch **`45013d09-feec-40b7-aed6-a06a985d9efe`** has a real completed member checkpoint and remains byte-equivalent/pending after selected-source revocation. Its subject hash is **`c0e061e364f94a55d96c34bbfb1415cbb6346d010fe2a38c488f19da741b8593`**. Exact native permission receipts show selected-source 403, restoration 200, later unrelated source 403 before and after recovery. The original batch then completes with only publication state changed, preserving subject and boundaries. Later denied work does not replace it.
- **Lost ACK, restart and S5:** the recovered execution receipt equals the receipt after paired restore. S5 report identity/hash is the same before restart, after restart and after paired restore. Actual registered readback at line **1599** returns that exact publication.
- **Cancellation and actual late reply:** the cancellation snapshot equals the report section. Cancelled, recovered and replayed receipts are identical: fenced, unknown execution, uncertain budget, null usage. Actual helper interruption at journal sequence **250** precedes the deliberately released late producer reply at **262**. The post-restart native helper remains interrupted and bounded native message history contains no accepted final reply. Subsequent intentional extra-send probes are refused. The complete cancellation interval, audit lines **374–508**, contains zero engineering inputs or context hooks.
- **Paired restore wording:** the same expected lazy restoration is visible at the final head: learning-root exclusion is immediately restored, while helper exclusion changes from false immediately after rollback to true after native activity. The later activity produces no engineering incremental batches. The published documentation's corrected distinction should be preserved; continuous persisted helper classification through rollback is not claimed.

## Purpose and incremental evidence

The purpose report is deliberately a negative control. All three unproven children have zero automatic batches and a `learning-purpose-unavailable` block while original observations remain retained. The report follows each scheduled public recheck to a later persisted generation. Two supported failed retrievals retain distinct invocation identities. Its 14 native handbacks are accounted for under ordinary native parentage; general off-route conversation separation remains UNQUALIFIED. This is compatible with the separate positive owned-dispatch/standalone-root proof.

The incremental report records two further idle opportunities reusing the same committed checkpoint, later correction advancing the checkpoint while retaining the earlier concern, seven supported reads with seven actual native permission correlations and 14 classified wrapper observations, and an unaffected concurrent engineering wrapper. Its exact 12-job driver accounting reconciles **22 model requests**, **zero automatic model requests**, **zero new learning Sessions** and **zero automatic conversation injections**. The retained raw audit hash, length and row count match.

## Broader Stage 3–S5 job

The completed job log contains five final JSON result records. Each has `status: PASS`, `error: null`, the exact final `source_head` `0099303365500baa4dd4275dd18b5796b778dc4f`, and all individual checks PASS. The observed counts match the existing fixture definitions:

| Gate | Observed result | Completed UTC | Artifact |
| --- | --- | --- | --- |
| Stage 3 automatic learning | **11/11 PASS** | 00:35:53 | [15288376626](https://github.com/bateau84/loom/actions/runs/46206713868/artifacts/15288376626) |
| Stage 4 preparation | **12/12 PASS** | 00:36:24 | [15288026792](https://github.com/bateau84/loom/actions/runs/46206713868/artifacts/15288026792) |
| Restricted execution | **12/12 PASS** | 00:36:45 | [15287962287](https://github.com/bateau84/loom/actions/runs/46206713868/artifacts/15287962287) |
| Retrospective execution | **21/21 PASS** | 00:37:21 | [15287902358](https://github.com/bateau84/loom/actions/runs/46206713868/artifacts/15287902358) |
| S5 interpretations | **15/15 PASS** | 00:37:47 | [15288257265](https://github.com/bateau84/loom/actions/runs/46206713868/artifacts/15288257265) |

These include real source-to-scheduler publication, denied-source catch-up, 501-objective pagination and forced-crash recovery; preparation identity and native authorization; execution/refusal/reservation recovery; complete native retrospective retrieval and truncation denial; and S5 bounded readback, current-authority/source-loss denial, restart and attributable later revision. Detailed check names are retained in `stage3-summary.json` and the original completed `stage3-job.log`.

The broader artifact filenames use the workflow's synthetic merge identifier `cfb872c5358238a4ba33e0ed48a0512c20e513ec` as a naming suffix. This is not the tested source identity: the workflow explicitly checks out the PR head, all five actual final result records identify `0099303`, and their GitHub artifact metadata associates them with that same workflow head. No rerun or substituted earlier-head result was used.

## Boundaries and local audit material

Controlled providers qualify mechanics, not genuine reasoning, private historical completeness, protected production source transfer, real provider/account authority, production spending or human acceptance. No inference or routing activation is implied. This installed audit does not replace the independent implementation review or its narrower authorization regression evidence.

Downloaded ZIPs, extracted original receipts, GitHub artifact metadata, both completed job logs (`ordinary-job.log`, `stage3-job.log`), `stage3-summary.json`, `final-workflow-summary.json` and `verified-raw-summary.json` are under `/workspace/scratch/572b2285fa71/qualification/final-ci-installed/`. GitHub artifacts currently expire **2026-12-06**. No repository changes or new suite execution were made for this audit.

## Skills used

- `bateau84-skills:product-acceptance`
