---
type: Qualification Report
title: "Independent implementation review — isolated learning on OpenCode 2.4.2"
description: "Combined implementation review, resolved findings, exact evidence boundaries, and installed qualification limits."
tags: [loom, learning, isolation, provenance, opencode, qualification]
timestamp: 2026-11-28T00:00:00Z
---

# Independent implementation review — isolated learning on OpenCode 2.4.2

## Readiness verdict

**Implementation readiness: ready on `41ba99fff9c721a5fc9bd556aed858de01a4af8c` within the documented supported routes. Installed mechanics: PASS. No unresolved CRITICAL or MAJOR implementation finding remains.** The complete combined installed journey passes all 15 checks, including native cancellation, actual late producer response and restart. The separate raw-purpose run passes its five mechanics checks while deliberately retaining generic-purpose capability as UNQUALIFIED. Final published-head CI is a separate publication gate and had not yet run when this review was completed.

The preserved frozen-recovery defect and three additional material defects found during this review are resolved. Two further status/diagnostic defects are also resolved in the reviewed source. The implementation positively attributes owned engineering dispatches, preserves frozen work across later participation, and separates an enrolled standalone learning root from the engineering conversation. It keeps the existing Stage 3 scheduler, EvaluationStore, source owners and S5 publication/readback path.

The purpose boundary is deliberately narrower than a universal classifier. Unknown generic children remain withheld. Manual outer invocations without an exact native correlation receipt can remain eligible raw evidence in an ordinary engineering root. Neither passing controlled integration tests nor this review grants production inference, source transfer, account or spending authority. No merge or inference enablement approval is issued here.

## Revision and independent-review scope

| Evidence identity | Revision and role |
| --- | --- |
| Merged OpenCode 2.4.2 baseline | `6261526830891e03d7ef651eb0f2e4f97fed0eb0` — comparison base; #264 compatibility qualification was reused, not repeated. |
| Previously reviewed #263 | `ef4eb3c02b62add05ebcf566eb9d78a740b3e4db` — retained original reviewed scope. |
| Preserved incomplete follow-up | `26e3975c0bc97a7cdd24dc9dc4d3afe40a262496` — earlier recovery finding and failed installed attempts remain historical evidence. |
| Initial combined checkout | `94ca447a17786098d0211e48908a3fdd721d21f3` — source inspection started here and followed the concurrent corrections. |
| Broader CI/browser candidate | `536c5f69f0c46053f692b3e9a4d29cf6232d1d97` — tree identical to the earlier inspected `f96a453d343590ea6bb383415c71d548a270b08a`. |
| Intermediate diagnostic candidate | `3ceebdb7cff8d96774fa4c6e1ac98507e62bce54`, tree `84f84b37788b184f11b2c44c6cc5c7fe44b8b879` — tree identical to reviewed `e2dea4357a3f67d49a7f155635cd2432df533bff`; participant-authorization diagnostic corrected. |
| Final production and passing purpose candidate | `38419e27f78d7ae3f6e1dba4122386cfc5e14cac`, tree `dd3ca51885d04958677a61745f1f6e6b1d225298` — adds the reviewed first-pending-status correction and narrow cancellation/purpose fixture changes. All production changes after 536c are the two status/diagnostic corrections described below. |
| Final reviewed and installed-qualified implementation candidate | `41ba99fff9c721a5fc9bd556aed858de01a4af8c`, tree `ef8ca99e4adc5e1a9b49a5acfa8fbfcdd77671bc` — only the two installed-isolation Python oracle files differ from 38419; production is identical. The stronger cancellation oracle is independently reviewed and its eight focused tests pass. Complete installed attempt 05 passes all 15 checks. |

This was a separate implementation-review agent, with read-only access to production and Git state. The integration agent owned fixes, packaging and publication. This reviewer independently inspected source and consumers, reproduced material defects using actual product owners, ran focused regressions, inspected native receipts, and authored this report. It did not implement the fixes, run the broad suite, or operate the installed qualification jobs.

The assignment included previous findings and the accepted scope; previous review conclusions were visible. This is an independent follow-up within a shared task, not a cold assessment. The accepted scope was ordinary Session learning without an Action, Plan or invented objective; complete eligible owned child/grandchild/reused-dispatch evidence; frozen membership and independent cursors; isolation of learning input, helpers and handbacks; current source grants before hydration; existing recovery/resource/S5 owners; and shared human-readable evidence. The architectural assessment supports the standalone learning root and narrow engineering operation. Proposed requirements vocabulary was not treated as new authority.

The earlier checkpoint, implementation-review and installed-checkpoint bodies were compared with the initial combined checkout. Their bodies remain unchanged apart from added catalog frontmatter. Historical failed receipts have not been relabeled as final successes.

## Combined production inventory

All 31 changed production/package/tool paths against the merged baseline were inspected. The review followed the consumers and retained-state validators, not only the new files.

| Paths | Reviewed responsibility |
| --- | --- |
| `src/engineering-dispatch.ts`, `src/isolated-learning-session.ts` | Exact native recipient/input binding, dispatch windows, reuse and parent dispatches; fresh-root creation intent, empty-recipient confirmation, lost acknowledgement and late identity exclusion. |
| `src/evaluation-subject.ts`, `src/learning-sources.ts`, `src/retrospective-contract.ts` | Immutable target/frontier/namespace/participation contracts; learning-purpose provenance, exact original resolution and exclusions. |
| `src/automatic-learning.ts`, `src/learning-runtime.ts`, `src/config.ts` | Single scheduler, bounded increments, independent participant progress, frozen recovery, grants, cancellation, retry, startup, current block reasons and configuration gates. |
| `src/evaluation-store.ts`, `src/evaluator-interpretations.ts`, `src/evaluator-interpretation.ts` | Durable dependencies and context graphs, metadata-only preflight, bounded body reads, public and execution-reader authorization, exact prior report/member provenance. |
| `src/evaluator-execution-contract.ts`, `src/evaluator-execution.ts`, `src/evaluator-preparation.ts`, `src/evaluator-publication.ts` | Existing admission/reservation/receipt/claim owners, source and recipient binding, recovery and S5 publication integrity. |
| `src/incremental-interpretation.ts`, `src/learning.ts` | Current/retained/prior-source authorization before hydration; frozen pending preparation and method checkpoint recovery; production execution authority remains disconnected. |
| `src/plugin.ts`, `src/context.ts`, `src/store.ts` | Registered entry points, exact native prompt boundary, scoped permission correlation, saved-start identity and append-only original observations; foreground isolation. |
| `src/retrospective-populations.ts`, `src/review-requests.ts` | Frozen multi-Session population selection, source grants, requester-owned review fences and exact selected-original readback. |
| `src/engineering-history.ts`, `src/engineering-history-dashboard.ts`, `src/evaluator-interpretation-view.ts`, `src/incremental-learning-view.ts`, `src/retrospective-source-view.ts` | Shared source narrative, lineage and reuse windows, independent progress, unresolved participation, exact original links, escaping, output bounds and explicit evidence limits. |
| `src/tool-help.ts`, `src/tool-input-contracts.ts`, `package.json` | Public fixed-purpose operation, schemas and bounded help; no public inference grant or alternate execution route. |
| `tools/learning-state-backup.py` | Paired snapshot validation of original owners, dispatch/enrollment/admission relationships, source boundaries, cursor chains, frozen populations, S5 dependencies and execution receipts. |

Critical contracts and fixtures inspected included `engineering-participation-native`, `engineering-participation-backup-native`, `isolated-learning-native`, `evaluation-subject-native`, `session-review-boundary-native`, `learning-hook-isolation-native`, `retrospective-purpose-native`, `incremental-learning-native`, `incremental-runtime-native`, `incremental-interpretation-native`, `evaluator-context-native`, `session-learning-public-native`, `session-learning-backup-native`, and `retrospective-execution-backup-native` tests. Presentation coverage included the participant, incremental and source-view tests and the Session retrospective generator, bounded reader and browser qualifier.

The installed-fixture review included `tests/evaluator-execution-host/{authority,driver,fixture-store,server}.ts`, their accounting tests, the question-provider fixture, installed incremental/purpose/isolated-learning oracles and negative controls, and `.github/workflows/installed-learning-stage3.yml`. The private permission bridge is fixture-only: loopback, random token, pinned native actor/location, at most eight selected source Sessions, and server-constructed source resources. It accepts no caller-supplied grant, source body, membership or arbitrary native operation. Actual native assertions decide access. Its existence is not production permission authority.

## Findings and dispositions

### IL242-01 — MAJOR: live later-child grants blocked frozen recovery

**Resolved.** The preserved implementation discovered and authorized live participation before deciding whether to resume a pending frozen increment. An independently reproduced 700-original root batch remained pending when a new, unrelated child was subsequently denied, although that child was outside its original subject.

`AutomaticLearning.runIncrement` now selects the saved pending head first and authorizes its pinned participation before original/report hydration. Live discovery belongs to fresh selection. The selected child's revoked grant still blocks recovery. Later children and reused-child continuation cannot widen the old subject, population or permission dependencies. Root progress also accounts for remaining participant cursors and new dispatch intervals when the root frontier is unchanged.

Independent focused verification passed the participation, paired-backup and isolated-recipient suites: 26 tests and 132 assertions. The final actual installed frozen-retry phase also passes, including selected native revocation and fresh later-child denial. The old checkpoint remains an honest failed observation.

### IL242-02 — MAJOR: unique inner IDs left learning wrappers in engineering evidence

**Resolved for receipt-bearing registered operations; explicit no-receipt limits remain.** The old correlation assumed an inner Code Mode ID was the outer native ID. A real-owner reproduction with distinct IDs selected both learning-only outer observations as engineering sources: two new sources, zero exclusions.

The correction uses a scoped `AsyncLocalStorage.run` around each registered learning operation and an observed native permission source. It requires matching Session, agent and message, a distinct actual outer ID, and exactly one unfinished saved outer start belonging to that actor. It records a separate zero-byte correlation before the assertion returns; the inner activity keeps its real ID, outcome and resource counts. It neither parses ID shapes nor classifies a sibling from its shared assistant message. Native permission effects are not changed.

Independent registered-owner tests passed failed reads, overlapping same-message siblings, receipt-bearing denial/revocation, optional hook failure, and eight identity/start mismatch cases: 13 tests and 49 assertions. Two additional scope tests passed with 10 assertions: pre-assert rejection remains uncorrelated, and optional audit failure preserves a preview and the later original observation. A real OpenCode 2.4.2 development audit independently showed four exact correlations, eight excluded wrapper rows, and both observations of the concurrent engineering outer retained. That development run is not final-head evidence.

The later clean installed incremental run at 536c passed all five checks with seven actual native correlations for seven registered reads, 14 excluded learning-wrapper originals, and the concurrent engineering outer retained. Its exact controlled plan accounts for 22 driver requests, with no automatic model request, new learning Session or automatic context injection. This reviewer inspected its report and audit and independently matched the audit checksum. The correlation implementation is unchanged in the final production candidate.

An assertion call is not itself a guaranteed outer receipt. The actual installed permission probe demonstrated that an explicit native policy denial can return HTTP 403 without emitting `permission.evaluate`. Malformed pre-assert calls, native hard-policy rejection without a receipt, missing hooks/observed starts, and failed optional correlation persistence cannot justify guessing an outer. In an ordinary engineering root those raw wrappers can remain eligible. Already established isolated learning roots and proven descendants remain excluded independently. Unit tests that simulate a deny receipt do not prove universal native deny-hook delivery. Late exact attribution withholds current derived readback and permits the narrow successor withdrawal path; it does not rewrite historical frozen bytes.

### IL242-03 — MAJOR: optional interpretation hydrated protected sources before their grants

**Resolved.** An independent probe used actual dispatch, deterministic increment and interpretation owners. A selected child grant was denied, yet the earlier planner hydrated the protected child's originals four times and persisted a population before reaching the source-specific check. No inference or returned protected response was observed, but the before-hydration boundary was violated.

`IncrementalInterpretationAccess.authorizeSources` is now mandatory. The planner collects the exact current, retained and previous-S5 dependency union from metadata, authorizes it before `previousBody`, original resolution or population construction, and rechecks after asynchronous preparation and before checkpoint publication. Pending recovery uses the saved increment and prior reference, not later live participation.

Four independently rerun regressions passed with 25 assertions: denied selected child before hydration, protected prior S5 context absent from current retained evidence, pending recovery excluding a later denied participant, and revocation after S5 publication followed by recovery of the original effect without advancing the method cursor early.

### IL242-04 — MAJOR: inherited S5 reports were hydrated before inherited grants

**Resolved.** An independently constructed and genuinely published report graph had a root-only report B referring to report A's protected-child population. A new execution reader authorized current/B sources, then recursively hydrated A's report/population before the inherited union was denied. The public `records()` path shared that ordering. No protected original callback or returned body was observed; protected derived-body/manifest hydration was sufficient to violate the boundary.

`evaluatorInterpretationReadScope` now gathers report IDs, checksums and actual population-source metadata before body hydration, including links carried by recommendations. `admitReportScope` authorizes the entire current/cached/requested dependency union, checks its metadata stamp across awaits, and only then performs existing full structural/body/original validation. Both public lists and the restricted execution reader use it.

Bounds remain explicit: 100 public root selectors, 32 reports per root graph, and at most 31 prior reports in execution context so the current report retains a slot. Distinct links, not repeated raw references, consume graph membership. Execution preflight applies cumulative pre-JSON body bounds consistent with the existing 32 MiB structural envelope; public lists retain their prior per-body contract rather than silently gaining a new shared 32 MiB cap.

Four independently rerun cases passed with 17 assertions: both inherited-denial paths before protected hydration, 1,050 repeated links accepted as two distinct reports, and cumulative execution scan rejection before parsing the next oversized graph body.

### IL242-05 — MINOR: participant permission denial had the wrong diagnostic reason

**Resolved in the final implementation pin.** After successful purpose classification, the worker retained `learning-purpose-unavailable` while checking participant source permissions. Actual child permission denial was therefore mislabeled as a purpose failure. Containment and recovery were unaffected.

The stage is reset to `native-authorization-unavailable` before participant principal/location/grant checks. The independently rerun registered-runtime case passed one test and four assertions: the correct reason is exposed, no successful batch advances under denial, and restoring the grant processes the child original. The installed oracle now requires the same exact reason for selected-source and later fresh-work denial.

### IL242-06 — MINOR: pending first work was displayed as empty

**Resolved in source and the actual 38419 installed purpose rerun.** The previous actual purpose run exposed another native-read timing case. Its audit event 383 returned `state:empty`, `processing_block:null`, no batch/items and zero committed cursors while the observed ledger was 25. The source's no-latest-batch branch ignored the durable pending opportunity. A reader could therefore see empty history while its first recheck was already pending.

Only that no-latest branch changes: a persisted pending opportunity produces `pending`; no opportunity retains the existing `empty` behavior, even with raw unprocessed records. Blocked precedence and existing checkpoint/caught-up semantics are unchanged. The independent actual-owner test passed one test and five assertions for empty → pending → blocked → pending, including read nonmutation. The corrected installed oracle accepts blocked progress with its exact purpose/status link or explicit pending progress with no block. Both still require empty items, all committed cursors zero and disabled inference. It follows the already documented `evaluation-status` request once and then waits passively for a newer settled purpose block; it does not poll by issuing model calls. All seven final purpose-oracle tests passed independently.

The successful native rerun exercised explicit pending first reads for all three raw children, then observed their settled purpose blocks at generations 4, 6 and 3 with no automatic batches. One status read again returned persisted pending with `queued:false`; the generation-aware passive settlement assertion passed. This closes the specific status defect without declaring those raw children eligible engineering or isolated learning.

### Previous review dispositions and examined nonfinding

| Prior issue | Disposition in this review |
| --- | --- |
| MAJOR01 — requester review-domain boundary mismatch | Remains resolved. The requester history fence is distinct from automatic processing and namespace coordinates; older subjects are not rewritten to repair a projection. |
| MAJOR02 — foreground interference from optional purpose discovery | Remains resolved. Native ancestry work is after authorization in the bounded background admission path; ordinary instructions, context and paired capture survive its failure, timeout and cancellation. |
| MAJOR03 — unknown generic child purpose | Contained, not universally solved. `loom.dispatch` supplies positive purpose for owned children, grandchildren and each reuse interval. Generic/off-route child work remains unknown and withheld regardless of agent name, unique ID, automation ID or native parent metadata. The ordinary-root manual-wrapper limit above is also retained. |

The suggested restore defect caused by a missing redundant recipient-enrollment row was not confirmed. `evaluation-subject.ts` also derives learning identity from a validated saved execution admission. Recovery can restore the original admission before a separate enrollment row exists. The installed paired-restore journey checks the original root's exclusion and subsequent helper classification/rejected extra sends behavior, not the presence of a redundant table row alone.

## End-to-end evidence status

| Accepted behavior | Evidence status and boundary |
| --- | --- |
| Ordinary root without authored objective; owned children/grandchild/reused intervals | PASS in focused actual-owner tests and the complete 15-check installed journey at 41ba. No independent/shared goal is inferred. |
| Unknown raw native children remain captured but unadmitted | PASS in all five actual installed purpose mechanics checks at 38419. All three unknown children settle blocked with zero batches; the overall generic-purpose capability deliberately remains UNQUALIFIED. |
| Frozen membership, selected revocation, later denied child and fresh-work denial | PASS locally and in final installed attempt 05. Actual native 403 denial preserves the old subject/batch; restoring the selected source permits the saved batch while the later child stays denied. A newer opportunity blocks fresh work with the exact authorization reason. |
| Standalone learning root, source delivery, helper failures/accounting, lost ACK/restart, S5 and paired restore | PASS in final installed attempt 05. All 25 selected originals across four contributing Sessions are delivered through the existing source owner; the same enrolled root, result and S5 publication survive restart and paired restore. |
| Cancellation, late helper release and restart cannot create another admitted send | PASS in final installed attempt 05. Actual interruption precedes a deliberately released producer response. Native readback remains interrupted, no final text is accepted, the exact cancelled/recovered/replayed receipt stays fenced/uncertain with null usage, and all four reserved requests remain consumed. Explicit additional root/helper attempts are refused. |
| Shared public rendering and navigation | PASS for the recorded 536c renderer tree: actual Chromium, 13 scenes, protected representation hashes, keyboard disclosure/anchors, axe and 390px reflow. All 18 recorded source hashes match that commit. The later production differences are the independently tested worker reason and first-pending-state corrections; renderer files and existing scene scenarios are unchanged. |
| Independent comprehension from public pages | PASS for the fresh model-reader's bounded 10-question assignment, with 10 requests/53,251 response bytes including one retained retry. Not human usability or real model-evaluation quality. |
| Genuine reasoning, real account/resource authority, production inference | UNPROVEN/unapproved. Scripted providers establish mechanics only; the production authority remains disconnected and no paid fallback was enabled. |

### Exact successful installed evidence inspected

The final combined run uses source 41ba and the same runtime package as 38419: archive SHA-256 `bf678d98e637bb5df6c323dadffa23e291e8db2174eaf69d7b449e4246bd1527`, OpenCode `v2.4.2` binary SHA-256 `523b1502d1d556998b0904235cef65eb1d8cf8362b4e2faa7ae7a170c9a44cd4`. This reviewer independently matched all 64 installed runtime files and all 23 recorded fixture/configuration input hashes against that exact Git object. Both main and cancellation audit hashes, and both authority-journal hashes, match their recorded report identities.

The [combined report](../../../tests/qualification-receipts/227-isolated-learning-242/retained/composed-attempt-05/report.json.gz) records 15 passing checks. Twenty-five original members span the root, two engineering children and a grandchild, including a reused-child interval. Source delivery has one successful bounded callback carrying 327,205 bytes consistently at callback, native-tool and provider boundaries, and one denied concurrent attempt; the recorded request count of two includes that denial. Engineering and learning use the same `evaluator` agent name; the learning Session has no native parent. Two failed supported helper retrievals retain their own exact inner IDs, zero returned bytes and audit outcomes. The root and helper consume two controlled requests each under one four-unit reservation. Lost acknowledgement and delayed successful helper completion recover the original receipt; genuine terminal success and its response are required before settled usage. S5 publication, public readback, native restart and a paired snapshot taken before recipient creation retain the same identities. Six engineering/unknown Session foundations remain unchanged by the isolated learning journey.

The [cancellation readback](../../../tests/qualification-receipts/227-isolated-learning-242/retained/composed-attempt-05/cancelled-helper/cancellation-recovery.json.gz) records native interruption at journal sequence 251, actual late provider return at 261, restart at 264 and the helper's still-interrupted terminal accounting at 265. The bounded four-message native census contains its failed retrieval step, aborted second assistant step and interrupted idle marker; no `SCRIPTED_HELPER_RESULT` or successful final assistant response exists. The sole handback before the deliberate extra-send probes is cancelled and targets the isolated learning root. No helper successor starts in that interval. The three execution receipts are identical, fenced, execution-unknown and budget-uncertain with null usage. The reservation still has capacity/reserved/consumed four, and the one exact native helper binding is unchanged. Subsequent explicit root/helper attempts are refused; their native failure/error-handback events do not admit another request or change engineering foundations. The report's checkpoint records two root refusals and one helper refusal; the retained final journal records a third root refusal after the refused helper's error handback wakes its root. This later refusal is not another admitted model send.

The main audit contains 2,193 events and 22,683,268 bytes, SHA-256 `a95e67d7e5832b192397f4d6a6b38de684bb655b82771f26ed701794daa5e58c`. Cancellation has 527 events and 3,021,021 bytes, SHA-256 `05c59eda4bd5a5cb2f786cdb81c176a11a3d95f81c158c305e055d0e3f30e184`. Whole-fixture elapsed time is 34.765 seconds and recorded peak child RSS is 488,476 KiB. These are local process observations, not per-model billing, a production resource ceiling or a performance SLA. Controlled successful token counts are fixture values; interrupted helper usage stays unknown.

The raw-purpose run uses source 38419, OpenCode `v2.4.2` binary SHA-256 `523b1502d1d556998b0904235cef65eb1d8cf8362b4e2faa7ae7a170c9a44cd4`, and package SHA-256 `bf678d98e637bb5df6c323dadffa23e291e8db2174eaf69d7b449e4246bd1527`. This reviewer independently compared all 64 installed runtime files with that Git object and matched the archive hash. Its 727-event, 3,159,092-byte audit hashes to `93cd0441ce1fe77fb69feb6033ebca13b596d219012c7183751e63e374e2346a`. Its five mechanics checks pass, including two missing native reads, two failed supported retrievals, zero child membership and zero Action/Plan/objective prerequisites. Ordinary-parent checkpoints advance from one to four. Fourteen native handbacks still follow ordinary parentage: generic-purpose inference and general raw-child conversation isolation remain explicitly UNQUALIFIED.

The earlier installed incremental run uses source 536c, the same native binary, and package SHA-256 `2aa8104c061f7bff039f2cf9a3074f9bced2bc5992ddc10f2948dab4264b186c`. Its 585-event, 5,181,370-byte audit hashes to `9ea1391820732771c30da92910c4286e5bf0e77ddb4455bf970f81d2ff60958d`, independently matched. Two idle opportunities reuse committed checkpoints; a later correction retains the earlier concern while processing new evidence. The seven exact correlation receipts qualify the supported receipt-bearing path, not all possible manual invocations.

### Qualification failures retained rather than hidden

The 536c purpose audit's event 432 returned `pending/native-source-opportunity`, generation 2, with `queued:false`. This is legitimate: the worker persists pending work before clearing its in-memory dirty set, whereas `queued` reports that set/rescan state. The preceding public progress response was blocked, empty and inference-disabled. The revised oracle requires an explicit Boolean queue value, accepts this persisted pending state, and then passively requires a newer settled purpose block with no batches. Six independent Python controls and replay of that exact response passed. The failed run itself does not prove the later settlement it never reached.

The first composed attempt passed 13 main stages before waiting for a deny hook that native hard policy denial does not emit. The independent probe establishes the actual assertion's 403/denied outcome. The corrected fixture checks that native result with exact actor/source receipt, unchanged frozen state, restoration of selected access while the later child stays denied, a subsequent worker allow receipt observed after the manual probes, the exact old batch's commit, and a newer blocked fresh-work generation. Seven final negative-control tests passed independently. Failure-state metadata is saved before profile teardown. A rejected optional hook is not substituted for the native access decision.

The second composed attempt passed all 14 main stages, then failed before cancellation because its inherited recommendation formatter expected a synthetic original present only in the main subject. This is a fixture-composition failure, not evidence that the cancellation contract passed. The correction disables that formatter only in the cancellation profile, using the existing raw controlled response; main S5 publication and cancellation/grant/resource/recovery assertions are unchanged. The separate 3ce purpose failure and corrected empty-versus-pending behavior are recorded under IL242-06 rather than being hidden by relaxing the oracle to accept empty progress.

Attempt 03 again passes all 14 main stages and actually cancels the helper. Its native audit records helper interruption and a cancelled handback to the isolated learning root. The authority journal records interruption at sequence 251, a late producer return at 263 after explicit release, restart at 264, and the helper's still-interrupted terminal state at 265. The original fenced/uncertain receipt, null usage and four admissions remain. The old oracle incorrectly forbids the producer returning at all, even when the native consumer does not accept that output. This reviewer found no evidence of native success or accepted final helper text in that attempt. The fixture correction leaves the producer unchanged and requires an ordered actual late return, then inspects the native outcome and bounded message census after restart. It requires no successful final text, successor execution or completed handback, exact cancelled/recovered/replayed receipt equality, and unchanged binding/reservation/admissions before the explicit extra-send refusal probes. Its negative controls reject native success, final text, changed receipts, additional admissions/bindings, released reservation, reversed event order and completed handback. Attempt 05 supplies the subsequent complete native proof; attempt 03 retains its failed status.

Attempt 04 at the same final 41ba pin passes all 14 main phases, then fails with `ENOSPC` before creating the cancellation profile. Its report, main audit, journal and frozen-recovery evidence remain retained. The owner reclaimed obsolete reproducible dependency installations and reran the identical pin. This environment-capacity failure provides no new cancellation result and prompted no product or oracle change.

### Browser, comprehension and performance limits

The unavailable local Chromium attempt remains in the development receipts. The later actual CI browser run closes the executable-browser gap for the unchanged renderer tree: 13 scenes pass, with no network requests or browser errors, and five selected follow-up reads. This reviewer inspected the report, validated all 18 source hashes, and viewed participant desktop/mobile screenshots. Automated browser and axe checks do not certify manual screen-reader use, operating-system magnification or all real users' comprehension.

The fresh reader answered all 10 supplied questions from public material and bounded original reads. It retained the Ethernet scope gap, immutable earlier concern, independent child/reuse windows and unresolved running child. Its one warning/retry remains in the measurements: each CLI reader constructs the shared registered fixture, which rewrites `.loom.yaml`; concurrent fixture construction can race another read's config snapshot. The serial retry succeeded. This is not evidence of a production config-writing reader. The 34,345-byte later-work response and potentially ambiguous recorded-versus-established Session count remain nonblocking inspection-efficiency observations.

The local 24,000-record test initially exceeded Bun's unchanged five-second whole-test timeout. The retained comparison also exceeded that timeout on the rebased #263 baseline `08ccf79f4925f681edfbefa42e91bd22f631c5c6` (5,194.31 ms), while the candidate passed the same gate at 4,774.85 ms. Diagnostic callback measurements were 3,062.61 versus 3,057.98 ms, with the same six calls and 160,638 returned bytes. The 536c CI test passed at 4,221.30 ms. This is bounded comparative evidence, not a new latency SLA or a statistically established speedup. The timeout includes fixture construction/assertions/teardown; no threshold was increased. The implementation also retains source, participant, context-graph, output and ancestry bounds and introduces no second scheduler or history crawl.

## Verification ownership and commands

The following were run by this reviewer with `/tmp/loom-263-review-tools/node_modules/.bin/bun` 1.4.2. Filtered runs were selected to verify concrete findings; they are not represented as a broad suite.

| Command scope | Observed result |
| --- | --- |
| `bun test tests/engineering-participation-native.test.ts tests/engineering-participation-backup-native.test.ts tests/isolated-learning-native.test.ts` | 26 pass, 0 fail, 132 assertions. |
| Four source-authorization/recovery cases in `tests/incremental-interpretation-native.test.ts` | 4 pass, 0 fail, 25 assertions. |
| Failed unique-inner read, concurrent siblings, receipt-bearing denial/revocation, optional hook and eight mismatch cases in `tests/session-learning-public-native.test.ts` | 13 pass, 0 fail, 49 assertions. |
| `bun test tests/session-learning-public-native.test.ts --test-name-pattern 'rejected pre-assert input|native correlation audit failure'` | 2 pass, 0 fail, 10 assertions. |
| `bun test tests/evaluator-context-native.test.ts --test-name-pattern 'authorizes inherited child|context preflight counts distinct|execution metadata preflight bounds'` | 4 pass, 0 fail, 17 assertions. |
| `bun test tests/incremental-runtime-native.test.ts --test-name-pattern 'denied participant source'` | 1 pass, 0 fail, 4 assertions. |
| `bun test tests/incremental-learning-native.test.ts --test-name-pattern 'progress distinguishes a persisted first recheck'` | 1 pass, 0 fail, 5 assertions. |
| `python3 -m unittest discover -s tests -p test_installed_learning_purpose.py -v` | 7 final tests pass; exact saved 536c CI status response also replayed successfully. |
| `PYTHONPATH=tests python -m unittest tests.test_installed_isolated_learning` | 8 pass after the exact denial-reason and late-producer/consumer controls were added. An initial invocation without the repository's tests import path failed module discovery; the correctly scoped command passes. |

The integration owner reported 536c CI results of 1,310 native tests/28,013 assertions, 438 core tests and 393 Python tests, all passing. The reviewer inspected the actual browser report and relevant native artifacts; those broad CI commands were not rerun by this reviewer. The final diagnostic patch also had the owner's 14-test/79-assertion runtime/foreground-isolation run and production typecheck. Final installed outcomes above were independently inspected against their exact source/package/runtime identities. CI against the published documentation/evidence head is still a separate gate; this report does not substitute earlier CI for that run.

The independently verified receipt-manifest snapshot at review completion contains 78 entries: 13,849,351 stored bytes and 130,849,444 original bytes. Every stored-file hash, decompressed hash and original byte length matches. The set includes the four failed composed attempts and final passing attempt, failed purpose states, the native permission probe, passing purpose and incremental reports/audits, original performance outputs/profiles, browser report and screenshots, fresh-reader report/pages/log, and prior publication history. Seven retained final-run files contain the main/cancellation reports, raw audits, authority journals and frozen-recovery states. The agreed retention destination is [the receipt manifest](../../../tests/qualification-receipts/227-isolated-learning-242/retained/manifest.json). Later publication/CI receipts may extend that set without changing this point-in-time verification.

## Skills used

- `aos-reviewer`
- `software-engineering` — the reviewer assessment lens in `ASSESSMENT.md`
- `product-acceptance` — audit of assembled evidence and claim boundaries
