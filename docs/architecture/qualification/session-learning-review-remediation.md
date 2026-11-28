---
type: Qualification Report
title: "Session learning independent-review remediation"
description: "Corrections and explicit provenance limits following the NO-GO review of PR 263."
tags: [loom, learning, qualification, review, recovery]
timestamp: 2026-11-28T00:00:00Z
---

# Session learning independent-review remediation

The independent review of PR #263 at `28fe57b76278eff1b69823efb55d41f0ddc797f8` returned **NO-GO**. Its two reproduced integration failures and its missing descendant-provenance proof take precedence over the earlier scoped review's conclusion. Green CI alone did not establish the missing behavior. This remediation continues the [architecture](../design/ard-018-session-evaluation-and-incremental-learning.md) and [interface specification](../spec/ars-015-session-learning.md); it does not add a scheduler, evidence store or execution authority.

## MAJOR-01: separate review coordinates

An evaluation subject had copied the namespace-wide maximum review request and relationship positions into requester-owned history. The review owner rejects rows outside that requester's non-preparation domain. Another Session's newer review, or an evaluator-preparation request from the same Session, could therefore break ordinary Session preview.

The review owner now projects a history fence under the captured namespace ceilings, using the actual requesting Actor and the same exclusion policy as history readback. Comparable namespace ceilings remain separate from these requester history fences. Automatic cursors still advance over examined preparation audit rows; those rows do not become engineering members. Concurrent later appends cannot widen a pinned preview. Paired backup/restore retains the exact subject and population bytes.

The public `history subject` route exposed the same mismatch for automatic checkpoint subjects and previously retained subjects. Their initial preview request now omits the derived history owner fence; preview derives it under the immutable subject ceiling, then pins it and its version for subsequent navigation and freezing. A lower eligible review fence does not alter the automatic processing cursor or the comparable namespace ceiling.

Registered regressions use real populated SQLite owners with ordinary Session records and same-requester, foreign-requester and evaluator-preparation reviews. The selected Session may differ from the requester. Action and objective selections exercise the same boundary and recovery seams. Host registration is simulated; these tests do not claim installed native execution.

## MAJOR-02: protect ordinary work from optional learning failures

The foreground context and tool hooks previously awaited ancestry classification inside the same failure boundary as instruction delivery and original recording. A missing/foreign parent, cycle, ancestry cap, corrupt provenance or stalled lookup could prevent ordinary work from being observed or receiving its instructions.

Purpose classification now belongs to the existing automatic worker's admission, after native source authorization and before selection or commit. Foreground hooks keep their ordinary ownership and capture checks. Failed purpose discovery blocks learning while preserving original start/finish pairs and selected work context. The next opportunity and durable startup catch-up can retry. Cancellation releases the worker without waiting for a stalled host RPC. Each ancestry walk has a ten-second elapsed bound so one stalled optional lookup cannot indefinitely hold the existing serial drain.

Registered regressions exercise each failure, instruction and work-context delivery, paired observations, no per-event ancestry walk, recovery on a later idle period and startup without a new idle notification. These are product-hook regressions over actual stores, with a simulated host transport.

The human progress view also exposes the reason when admission is blocked before any checkpoint exists. It explains that originals remain available and returns a supported status request. Rendering HTML/Markdown or reading that request does not create an increment or advance a cursor.

Moving classification out of foreground hooks also required explicit-reader protection. Preview now checks native purpose without persisting provenance; known learning descendants are excluded across ledger and non-ledger member sources. Unknown children cannot enter a new preview. Existing frozen member metadata remains readable, with current source availability marked changed and preparation withheld. Ordinary raw history stays available under its existing authorization. Registered tests compare both databases before and after read-only previews and frozen reads, and cover cancellation during a stalled ancestor lookup.

Independent review of the remediation caught a missing cancellation race in the new preview path and an existing source-location diagnostic being preempted by purpose revalidation. Both were corrected, preserving the unchanged source-location regression. The reviewer also reproduced shared-queue starvation from a stalled new ancestry RPC. After the elapsed bound was added, a separate check using the real timer observed the child blocked after 10,097 ms while an unrelated root Session committed one increment and caught up. The unresolved RPC never supplied a late provenance write. These checks concern the new ancestry work; they do not claim a new timeout contract for every pre-existing host authorization RPC.

## MAJOR-03: constrained, not qualified

The production integration inherits purpose from a previously admitted learning Session. The separate invocation-linked `registerDescendant` mechanism was exercised directly by fixtures; it was not wired to generic production Researcher dispatch. Those fixtures are not proof that an ordinary parent can distinguish engineering and evaluation children.

OpenCode 2.3.0 supplies native tool/session/message/call identities, child result/progress metadata and `Session.Info.parentID`. The prompt hook supplies the child identity and prompt but no trusted learning-purpose field or parent-dispatch binding. Code Mode inner calls reuse outer invocation identities. Source authorization, an agent name, a descriptive label and a shared project cannot supply the missing purpose.

The supported boundary is explicit:

- Ordinary root Session learning continues through the existing scheduler.
- Already admitted learning recipients and their proven native descendants are excluded.
- Generic children of ordinary parents retain original observations but are blocked from automatic processing with `learning-purpose-unavailable`. This includes genuine engineering children whose purpose cannot be proved.
- The parent subagent-dispatch observation can still have unknown purpose. Blocking child evidence does not prove all evaluation-generated dispatch material is absent from the parent's subject. Filtering every Code Mode wrapper would also exclude unrelated engineering siblings and is not a provenance solution.
- Native child completion sends synthetic handbacks into its immediate parent's conversation through `session.inbox.enqueued`. These planned native effects must be accounted for, not overlooked by checking only `session.synthetic`. They leave general evaluation-child conversation separation unqualified. The independently tested root incremental path still introduces no automatic learning conversation inputs.

The dedicated installed-host qualifier exercises actual same-role children carrying contrary engineering/evaluation labels, failed retrieval, retries, a grandchild and continued parent processing. It does not call `registerDescendant` to manufacture production provenance. Its execution checks can pass while the overall mixed-purpose discrimination remains **UNQUALIFIED**. No automatic model dispatch, new inference authority or protected-history bypass is added.

The first installed attempt at `e3bb14541499b64ea46fd0a68a660122473980f1` stopped at the native default depth-one limit when it attempted the grandchild. Its audit retained two real same-role child dispatches, two failed supported evidence reads and four native parent handbacks. The failed report and audit remain separate evidence. The qualifier now declares the supported depth-two setting only in its disposable host profile, records the entire profile, and reconciles synthetic inbox inputs against each planned child's actual immediate parent. This test setup correction does not grant production execution or establish learning purpose.

The depth-two attempt at `9c9cabce01f2cec5f02c6959e20b4295be31d48f` exercised all three actual dispatches, then exposed an overstrict status oracle. Following the public inspection request starts a new native turn, which may truthfully reopen the opportunity as queued. The corrected oracle accepts only the explicit queued transition and passively waits for a newer blocked generation, with no batches and retained paired originals. It does not dispatch additional model reads to poll settlement. Both failed attempts remain recorded.

## Retained verification

All production runtime and recovery changes are in `8c34d710e5487e62d9eab3eb7512e3c633a94de4`. Later candidate commits correct documentation and the installed qualifier, with byte comparisons preserving the runtime identity.

| Check | Observed result and limit |
|---|---|
| Requester boundary and recovery regressions | 57 tests / 464 assertions passed, including the new populated public-tool cases. |
| Hook isolation, purpose admission and affected runtime paths | 44 tests / 256 assertions passed; the unchanged source-location regression separately passed 1 test / 11 assertions after its error-order correction. |
| Independent cancellation and fairness check | The real ten-second deadline blocked the unresolved child and allowed an unrelated root to commit and catch up. No late provenance write occurred. |
| Local typecheck, core and Python gates | Typecheck and 438 core tests passed. The Python suite passed 380 tests before the qualifier gained four additional negative controls; all six final oracle controls were independently rerun and passed. |
| Complete local native suite | 1,248 passed / 2 failed. The missing document index was fixed and all five unchanged OKF tests passed. The existing 24,000-record test still exceeded its unchanged five-second deadline on a separate candidate retry. |
| Local timing comparison | The candidate retry timed out at 5,138 ms after two assertions; unchanged baseline `28fe57b7` completed at 4,964 ms with eight assertions. This narrow difference does not establish either a regression or harmless contention. The local gate remains unresolved; no timeout, assertion or call budget was weakened. |
| Installed root Session journey | Five checks passed at `e3bb1454`: repeated idle reused checkpoints, later evidence retained the earlier concern, failed retrieval was excluded, and the native census found zero automatic model requests, learning Sessions or conversation inputs. |
| Installed purpose constraint | Five mechanics checks passed at `f4ee9072`; overall status remains **UNQUALIFIED**. Three actual child/grandchild dispatches, two native missing reads, two supported read failures and fourteen parent handbacks were accounted for. All three unknown children settled at newer blocked generations with zero batches; parent work continued. |

The root journey took 10.00 seconds, with 346 audit receipts and 375,356 KiB peak child RSS. The final purpose journey took 6.07 seconds, with 654 audit receipts and 406,936 KiB peak child RSS. These are complete fixture-process measurements including the native host and scripted external provider; they do not measure isolated retrieval memory, model billing or genuine reasoning quality, and are not comparable to the earlier reported crawler.

Both installed journeys used disposable OpenCode profiles with the filewatcher disabled. Their results do not qualify watcher behavior or its interactions with learning opportunities.

Exact-head CI is a separate gate on the published draft. The earlier reconstruction's green workflows are not reused as evidence for this remediation. The retained local result continues to show its timing failure even if a different CI environment passes.

### Receipts and original audits

- [Independent remediation review](session-learning-remediation-review.json) and [local verification, including the unresolved timing gate](session-learning-remediation-local.json).
- [Installed root incremental journey](session-learning-remediation-native-increment.json) and [final installed purpose constraint](session-learning-remediation-native-purpose.json).
- Failed attempts: [native depth-one denial](session-learning-remediation-attempt-depth.json) and [overstrict live-state assertion](session-learning-remediation-attempt-live-state.json).
- [Audit inventory](session-learning-remediation-audits.json) identifies the exact original report hashes and compressed native audits under `tests/qualification-receipts/227-review-remediation/`. Uncompressed bytes match each report's audit digest. These synthetic test archives are excluded from the shipped plugin.

## Remaining readiness

PR #263 remains a draft. #227 remains open. General mixed-parent purpose discrimination, generic engineering-child eligibility and complete separation of ambiguous parent dispatch observations require a qualified upstream identity/purpose contract. The earlier real historical Session, human walkthrough, protected transfer, resource accounting and genuine interpretation-quality dependencies also remain. Deterministic processing for the qualified root-Session scope continues when inference is unavailable; production inference remains disconnected.
