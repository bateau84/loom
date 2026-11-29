# Independent installed evidence audit — PR #263, candidate 9a03fed

**The retained installed run supports the native mechanics it exercised. No package, input, or retained-evidence integrity discrepancy was found. Candidate readiness remains unproven.**

This assessment covers the clean source candidate `9a03fedbf4e374ad57d3e1f7e045d1dc1ef572c2` and its one combined installed run, including the separate cancellation profile. The runner reports 15/15 PASS. I independently inspected the retained native events, tool results, authority journals, and recovery snapshots and recomputed 14 groups of evidence consistency checks. Those checks are artifact analysis, not another qualification execution.

The parent subsequently reported a reproduced MAJOR05 retained-context prefix overblocking variant outside this fixture: 63 retained child concerns plus two one-child candidate checkpoints admit a later denied child into the permission union before narrowing. The parent reports no pre-denial hydration and a correction in progress. I did not independently investigate that source finding. This audit does not resolve it or qualify the forthcoming corrected final head. Remote final-head CI has not been inspected here.

## Identity and inspected inputs

| Item | Independently checked identity |
| --- | --- |
| Source | `9a03fedbf4e374ad57d3e1f7e045d1dc1ef572c2`; clean before and after evidence inspection |
| Package | `loom-plugin@2.0.0-alpha.1`; installed SDK package `@opencode/plugin@2.4.2` |
| npm archive SHA-256 | `2122c97094d81fdc044631cd2be05379af5f025c9e6d3fc87640ef2e67cf2823` |
| OpenCode binary SHA-256 | `523b1502d1d556998b0904235cef65eb1d8cf8362b4e2faa7ae7a170c9a44cd4`; matches the supplied official 2.4.2 pin |
| Installed report SHA-256 | `d78fdf8c7e45554cc3702ef9d2fa5fa8313880526db3b36393114a123eeeb451` |
| Main native audit SHA-256 | `efc6c6c9ec149e7619888720b60b33f7c717c0280077ac789b1004c45b37a9f0` |
| Main authority journal SHA-256 | `e99f987dad010bac757de5266e4b0131052959bff4c658f818f16c26126ad7df` |
| Cancellation native audit SHA-256 | `51d384f503b712631a75843c96d84e7408729ebada758542e65a850d5f96b749` |
| Cancellation authority journal SHA-256 | `bfb2db521da40de41e2094f625e679e2c1b89a777f3bc937ce0d6e040edc900b` |

All **64 runtime files** (`server.ts` and the complete `src` tree) match the independently recorded source baseline, packed archive, and installed plugin. All **233 archive files** match their installed counterparts. All **23 reported qualification-input hashes** match the clean source. The retained 48-entry evidence inventory also matches every file's actual size and SHA-256. The number 64 is the runtime-file count.

The 23 inputs comprise the ten named Python runner/support modules in `report.json.input_sha256`, the three `tests/question-host` inputs, the six TypeScript `tests/evaluator-execution-host` inputs, its `provider.mjs`, and `package.json`, `bun.lock`, and `.bun-version`. Exact individual hashes are retained in [source-baseline.json](source-baseline.json). I also inspected `manifest.json`, `pack.json`, `run-command.sh`, runner output, native host logs and plugin snapshots, both complete audits/journals, `frozen-increment-recovery.json`, and `cancellation-recovery.json` under `../major45-installed`.

Host info records report 2.4.2. Plugin snapshots show the actual installed package path active alongside the controlled question and evaluator fixtures. Native host logs show ordinary filewatcher startup. The accepted architecture was read at this source pin; its SHA-256 is `103deb7bffc23ed2f11cd3dfc2d9bdec15808cd675bf883e242c0d83126fe38a`. Its decisions were retained as scope inputs.

## Native participation and complete selected originals

The main audit contains **2,156 records**, including **729 native events**; its authority journal has **926 sequential records**. The cancellation audit contains **516 records**, including **193 native events**; its journal has **297 sequential records**.

Main native creation events independently show the ordinary root, two children, a grandchild under the first child, an off-route child, and a later owned child. Native tool results contain eight distinct owned dispatch IDs: four selected dispatch intervals, one later dispatch, and three dispatches in the frozen-retry scenario. Exact input texts, native parentage and later native success events agree with these identities. Reusing the first child produces a distinct dispatch without a second Session creation.

The two concurrent dispatches share one actor/message and have distinct inner invocation IDs. Their native permission observations refer to the distinct outer `execute` ID. Evidence: main audit records 56–71, grandchild creation 105, and the complete dispatch mapping in [independent-observations.json](independent-observations.json).

The frozen population has **25 members across four Sessions**: root 10, reused child 7, second child 4, grandchild 4. They comprise 20 recorded observations, four authored results and one authored claim. The first frozen page has 20 members and its returned continuation supplies the remaining five; records 839 and 893 retain both pages. All 25 registered original-reader results independently hash to their exact source SHA-256 values. Later reads at records 1376 and 1664 preserve the same manifest and membership. The later record, later child and off-route child are absent.

Population: `retrospective-2cfafb9528861a284dc91f63ac53c732cc794e8fd6d08a7ae3990bd1f3e078a1`; manifest identity: `f6327344365f5791c30d0726217b0bf0bd0cc9622635ef5a214648168b4936f8`.

The selected participant intervals remain distinct, including `(5,18]` and `(19,23]` for the reused child. This proves complete selected membership and original readback within the recorded boundaries. The manifest retains `objective_count: null` and unknown overall objective history; it does not turn four Sessions into four objectives or claim complete native conversation source coverage.

## Isolation, delivery and accounting

Native record 1416 creates the learning root `ses_dd8c37874ffeG9MfMZYv3xUxAz` without a parent. Its agent is `evaluator`, also used by the engineering children. Record 1439 creates reviewer helper `ses_dd8c37714ffeZq0mW8IHCfdupJ` under that learning root.

The registered evidence tool returns **327,205 bytes containing all 25 exact originals** at record 1486. I recomputed the text SHA-256 as `37fd2a9a647730cc04af1471f304648868a1fbe733cc657eaec4a1f9e4b7f116`. It agrees with the consumer callback, native tool return and provider-observed hashes. All 100 source-owner reads in the journal refer to these selected sources and the exact learning recipient; repeated authorization/readback accounts for multiple reads.

Two failed `loom.insights learning-source` calls occur in the helper at records 1468 and 1473. Their distinct native invocation IDs match the retained activity rows, which identify the helper actor, elapsed work and zero returned bytes. Each profile has one reservation with capacity/reserved/consumed equal to four, exactly two admitted root requests and two admitted helper requests, and one admission binding/pool across those requests. The completed receipt reports four requests. Cancellation retains uncertain usage and the consumed reservation.

The independent event census finds **zero engineering prompts, model/tool observations, context observations, provider requests, or inbox enqueue/delivery events** across the main learning interval, records 1416–1528, for all six known engineering/off-route Sessions. It finds zero again after the explicit restored-root/helper refusal probes, records 1701–2156. The public S5 read beginning at record 1529 is an explicit engineering request to the registered reader. The cancellation profile likewise has zero such engineering events from learning-root creation through its final record.

Initial helper completion produces one completed handback to the learning root. Deliberate later refusal probes produce an additional error handback there. Cancellation similarly produces a cancelled handback, then an error handback after explicit extra probes. None targets engineering. Final journals contain three refused root attempts and one refused helper attempt in each profile; earlier report checks show earlier intermediate counts.

## Recovery and publication

- **Lost admission acknowledgement and restart:** the retained uncertain receipt is followed by the original native result at audit record 1493. Its text independently hashes to `9f83ed5e5a80782efc3f869566b50c543b08443d09bbfcbd0d940931fb43752b`, matching the recovered receipt. Journal records 630, 653 and 676 read that same result after recovery/restart/restore. The retained run contains one root enrollment and four admitted requests, with no additional admitted execution.
- **Paired restore:** the saved receipt and publication remain identical. The immediate state snapshot excludes the root and reports `helper_is_excluded: false`; the later snapshot reports true after ancestry reconstruction and before engineering processing. Continuous persistence of a helper exclusion flag is not demonstrated. Subsequent refusal probes admit zero additional provider requests.
- **Frozen retry:** `frozen-increment-recovery.json` retains the same batch, subject, source members and boundary through pending denial and completion. The current selected-source revocation returns 403; restoration returns 200; the later child remains 403 before and after retry. These receipts are present in the raw authority journal at sequences 891, 896, 897 and 926. The recovered frozen batch completes, while fresh work remains blocked by native authorization. This is the fixture's bounded scenario; it does not cover the newly reported 63-concern prefix variant.
- **Cancellation and late output:** authority sequence 251 records actual helper interruption; sequence 263 records the producer's later completion. Native audit record 459 independently records interruption, with no later accepted helper success or final scripted helper text. Cancelled, recovered and replayed receipts are identical, fenced and uncertain, with null usage/result. The retained pre-probe native Session snapshots remain interrupted after restart. Explicit later resume probes cause native failure/error events inside learning; they do not alter the original receipt or release the reservation.
- **S5:** native registered-reader result 1555 returns report `interpretation-b61f086e449bd40109fb10a44118933a2a2f1a0fda3f20759f212b1894e42667`, SHA-256 `72f1b254bbcb90b84bc5efec0e0ab7e991bafe156710cc32b64380c589edae3a`, bound to the same native result and frozen population. Restart and paired-restore publication snapshots retain that identity.

## Evidence limits and remaining proof

Production inference remains disconnected. Controlled provider responses establish mechanics; reasoning quality, live-provider compatibility, real account/spending authority, engineering task success and generalized learning effectiveness remain unproven.

The disposable SQLite databases and paired-restore backup files are not retained. Consequently, exact transaction ordering, checkpoint stasis, zero recursive batches, before/after conversation-byte equality and the restore cut rely on the pinned runner's assertions and retained state/hash snapshots where provided. The independent native census, exact original bodies, authority accounting and frozen-retry snapshots corroborate the externally visible behavior. They do not permit a fresh database-level replay of every assertion. The audit also covers lost admission acknowledgement; distinct lost creation acknowledgement was not induced in this assembled journey.

The S5 evidence covers publication identity and its first registered overview page. That page advertises continuation; exhaustive readback of every S5 section was not performed. This differs from the selected-source population, whose pages and originals were exhausted.

The report's 15 PASS checks remain valid evidence for this tested local source. The reported new MAJOR05 variant, its correction, independent implementation review, and exact final-head CI/artifacts remain separate completion obligations. No merge, publication, or inference action was performed by this auditor.

## Skills used

- `bateau84-skills:agent-run-audit`
- `bateau84-skills:product-acceptance`
