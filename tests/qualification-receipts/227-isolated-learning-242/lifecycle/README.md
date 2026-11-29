# Session learning lifecycle correction evidence

This directory preserves the independent acceptance findings on `c2be5668`, their
causal red/green witnesses, the completed MAJOR-04/05 correction, informed independent
implementation review and the corrected local packed-host qualification. Earlier
receipts elsewhere in this repository and on the original evidence branch remain
historical evidence with their original source pins.

## Start here

- [Correction report](../../../../docs/architecture/qualification/isolated-learning-263-lifecycle-corrections.md): behavior, ownership, failure causes, resolved findings and real limits.
- [Independent implementation review](../../../../docs/architecture/qualification/isolated-learning-263-lifecycle-review.md): exact final source, six independent probes and preserved failed witnesses.
- [Independent local installed audit](major45-evidence-final/audit.md): direct checks of the corrected package, complete selected originals, native isolation and recovery receipts.
- [Original incoming acceptance review](acceptance-review-c2be566.md) and [publication before correction](publication-before.json): unchanged review input and prior PR/issue descriptions.
- [Exact implementation source map](source-publication.json): local Git commits and their identical-tree published equivalents.
- [Final published-head CI evidence](https://github.com/bateau84/loom/tree/evidence/263-lifecycle-qualification/tests/qualification-receipts/227-isolated-learning-242/lifecycle/final-ci): retained separately after the candidate's checks complete, so collecting run outputs does not alter the tested candidate. Until that ledger is published with completed results, final CI remains unproven.

The final implementation is local `9cdb665081891107a3743ea95ff10276700e90d4`,
published as `e7b5d7949f24a2648ea6bb90d36184ea7a61d3dd` with identical full tree
`30bab2264eb5ac160721e3a1af6f76dc417d3ca7`. Later candidate changes are documents
and retained evidence. The exact CI candidate and any synthetic merge-tree equivalence
are pinned separately in the final ledger and #263.

## Bundles and useful witnesses

Every bundle extracts to its named directory. [manifest.json](bundles/manifest.json)
records every file's path, original size and SHA256 plus archive hashes. All 343 files
are retained exactly; 139,569,638 original bytes occupy 15,790,093 compressed bytes.
Only installed `node_modules` trees are omitted. Normalized tar/gzip metadata make
repeated archive writes identical. Extraction/hash and unchanged-source verification
are recorded in [verification.log](bundles/verification.log).

| Bundle | Contents and source boundary |
| --- | --- |
| [major05.tar.gz](bundles/major05.tar.gz) | Lifetime-64 baseline failure, bounded-page/260-lifetime owner checks, legacy producers, purpose-precedence red/green logs and setup failures. |
| [major05-authorization.tar.gz](bundles/major05-authorization.tar.gz) | Retained-source grants before hydration, frozen retry and publication denial; phase-based fixture correction. |
| [major05-history.tar.gz](bundles/major05-history.tar.gz) | Historical interpretation coverage, bounded S5 continuation and paired-restore validation. |
| [major05-retained-scope.tar.gz](bundles/major05-retained-scope.tar.gz) | 63-retained-plus-two-new red witness, no-eligible variant, pre-grant 65-scope refusal, late withdrawal and final 25-test/287-assertion owner run. |
| [major45-review.tar.gz](bundles/major45-review.tar.gz) | Original independent `combined-review.md`, 37-file selected-evidence manifest, all six scratch probes, SQLite pairs, original failures and final logs. Final 56 tests/2,417 assertions at `9cdb665`; earlier 162 tests/3,452 assertions and three CLI restores stay pinned to `9a03fed`. |
| [major45-installed.tar.gz](bundles/major45-installed.tar.gz) | Earlier local 15/15 installed run at clean `9a03fed`, exact package, native audits and resource/recovery records. |
| [major45-installed-final.tar.gz](bundles/major45-installed-final.tar.gz) | Corrected local 15/15 installed run at clean `9cdb665`, exact package, normal-watcher host, raw native audits and resource/recovery records. |

MAJOR-04's original red/green checks remain in [focused/major04](focused/major04/)
with their existing [focused manifest](focused-manifest.json). The full independent
cursor-only cancellation/restart witness is in the review bundle. The earlier local
installed [audit](major45-evidence/audit.md) remains unchanged alongside the
[corrected-source audit](major45-evidence-final/audit.md), its parser, observations and
hash manifest. Neither local audit substitutes for final CI.

To verify the archive files, run from this directory:

```sh
cd bundles
sha256sum -c SHA256SUMS
```

To inspect the review evidence, extract `major45-review.tar.gz` into a disposable
directory and read `major45-review/combined-review.md`. Its relative evidence links
then resolve. Extract the installed bundle similarly and start with `manifest.json`,
`run-command.sh`, `runner.log` and `run/report.json`. Native audits and journals are
raw corroborating evidence, not the primary human-readable report.

The regeneration script records the original workspace paths. To reproduce an audit
in another checkout, adjust its local input paths to the extracted directories and
supply the pinned Git source. This does not authorize replaying inference; all retained
provider responses came from controlled local fixtures.

## What the evidence establishes

The corrected local installed package passes all 15 existing combined checks on
unmodified OpenCode 2.4.2. Independent audit verifies all 233 archive/source/installed
files, all 64 runtime files, all 23 unchanged fixture inputs and 51 retained evidence
entries. All 25 selected originals across four Sessions hash correctly. Learning
execution is parentless and uses the same agent as engineering; helper failures,
resource admission and handbacks remain in learning. The automatic-learning and
late-refusal native census finds no engineering-conversation contamination.

The installed run exercises lost admission acknowledgement, current native grants on
frozen retry, cancellation with late producer output, restart, paired restore and S5
publication with its first authorized overview page. Separate owner tests cover lost
creation/publication acknowledgement, lifecycle populations above 64 and the retained
prefix failure. These are separate claims. The installed disposable databases were
not retained; some transaction/byte-equality assertions rely on the pinned runner and
saved snapshots. The audit states those limits explicitly.

Production inference remains disconnected. Protected production transfer, complete
authorized historical access, real provider/account authority, genuine reasoning and
human acceptance remain separate dependencies under #227. This evidence does not
authorize merge or production activation.
