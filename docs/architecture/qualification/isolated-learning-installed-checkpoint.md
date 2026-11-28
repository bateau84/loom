---
type: Qualification Report
title: "Isolated learning — installed development checkpoint"
description: "Retained incomplete OpenCode 2.3.0 development observations and failed attempts."
tags: [loom, learning, isolation, qualification, checkpoint]
timestamp: 2026-11-28T00:00:00Z
---

# Isolated learning — installed development checkpoint

**Stopped at the user's preservation checkpoint. This is incomplete development work against OpenCode 2.3.0, not accepted qualification.** A separate OpenCode 2.4.2 baseline upgrade is next. Production inference remains disconnected. No genuine reasoning was attempted or qualified.

The follow-up began at reviewed #263 head `ef4eb3c02b62add05ebcf566eb9d78a740b3e4db`. All new installed attempts used a dirty development tree and explicitly set `--allow-dirty-development`. None qualifies a clean commit. The original #263 review evidence is unchanged.

## Retained observations

The [checkpoint manifest](../../../tests/qualification-receipts/227-isolated-learning-checkpoint/manifest.json) preserves original report bytes, compressed native audits, exact installed runtime source archives and SHA-256 manifests. It records five attempts, including a rejected stale-package preflight.

| Attempt | Observed result | Why it stopped |
| --- | --- | --- |
| `01-native-dispatch` | Two concurrent Loom engineering dispatches shared one native Code Mode message/call tuple while retaining distinct durable dispatch IDs and actual child Sessions. An owned grandchild also bound successfully. | The fixture attempted reuse after native idle before the asynchronous learning worker had settled the dispatch. A later fixture revision waits passively for the durable state. |
| `02-stale-package-preflight` | No native execution. | Exact source/package comparison rejected a package after the shared working tree changed. |
| `03-complete-population` | Five stages passed: concurrent children/grandchild, distinct reused-child dispatch, positive automatic child increments, unknown raw-native child exclusion, all 25 selected originals across four engineering Sessions read through registered history readers, and exclusion of a later child/append. | The composed fixture consumed only the first 20 preparation members. The fixture now exhausts the existing member-page reader. |
| `04-transport-limit` | The same five stages passed. The restricted source callback obtained all 25 selected originals. | The 323,416-byte combined envelope exceeded the older fixture's 180,000-byte transport cap. The composed fixture now explicitly allows 524,288 bytes; existing fixture bounds and production source-reader bounds are unchanged. |
| `05-isolated-delivery` | Six stages passed. A standalone learning root used native agent `evaluator`, also used by engineering children. All 25 originals reached the actual native learning tool and provider with identical SHA-256 and 323,416-byte lengths. A duplicate source callback was denied. | The learning helper's inherited restricted tool list omitted `read` and `execute`; its attempted retrievals therefore never produced the expected Loom activity records. The overall run failed. |

These observations establish useful integration facts, especially the awaited native dispatch boundary and complete selected source delivery. They do **not** establish the full acceptance matrix. In particular, the failed helper stage cannot support a final claim that helpers, failures, resources and late handbacks are completely qualified.

## Work preserved but not executed

After attempt 05, the fixture was being corrected so helper execution uses the existing controlled Evaluator provider and shares the same durable grant/pool. The intended bounded fixture accounting is two root requests plus two helper requests, with actual native helper identity bound at the awaited subagent progress point. The owner is intended to keep accounting unsettled until the helper reaches a native terminal boundary. Required helper tool capabilities are explicitly enabled only for this composed disposable fixture.

**Those last changes have not been typechecked or executed.** They are preserved as implementation in progress, not verified behavior. The previous helper used the question provider outside the restricted root reservation; that arrangement was identified as insufficient and is not accepted evidence of complete resource control.

The composed installed fixture now also has a dedicated CI step and artifact upload, but that new step has not run in GitHub Actions. Four passive-oracle negative controls passed before the final helper-accounting edits; that result does not verify those later edits.

## Remaining qualification work after the baseline upgrade

1. Reconcile this follow-up with the separately qualified OpenCode 2.4.2 baseline. Review exact interface changes before resuming.
2. Finish and inspect the helper fixture's native binding, complete shared resource accounting, permissions, terminal recovery and extra-send refusal. Run the joint journey through publication and registered S5 readback.
3. Exercise the new engineering route's cancellation, late/off-route input, uncertain-state restart and source-interval behavior through the installed host. Existing older consumer tests do not substitute for this new route.
4. Add the isolated recipient's actual native-create lost-acknowledgement case, then rerun existing restricted execution, retrospective execution and S5 recovery matrices with the product recipient owner.
5. Preserve and verify MAJOR-01/MAJOR-02, original source access, immutable subject/population, recovery and production-authority safeguards. Obtain implementation review and a clean-head installed result before reconsidering #263.

## Cleanup

All disposable native host runs from this task ended and their `TemporaryDirectory` profiles were removed. At checkpoint, no `loom-isolated-learning-*` runtime profile or running `installed_isolated_learning.py` process remained. Retained reports and archived runtime snapshots contain synthetic fixture material only. No production profile was used.

No merge, production inference enablement or external result publication was performed by the qualification agent.
