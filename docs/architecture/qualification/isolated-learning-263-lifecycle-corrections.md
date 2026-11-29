---
type: Qualification Report
title: "Session learning cursor and dispatch lifecycle corrections"
description: "Targeted completion of acceptance findings MAJOR-04 and MAJOR-05, preserving the earlier accepted architecture and qualification evidence."
tags: [loom, learning, qualification, authorization, recovery]
timestamp: 2026-11-29T00:00:00Z
---

# Session learning — cursor and dispatch lifecycle corrections

This report continues the existing #263 candidate after independent acceptance
review of `c2be56683027bec8985a1e4b8017768779febf7e`. It preserves the earlier
[completion assessment](isolated-learning-263-completion-review.md),
[scaling re-review](isolated-learning-263-scaling-review.md) and
[installed evidence audit](isolated-learning-263-evidence-audit.md).
The incoming review and exact prior publication text are retained under
[`lifecycle`](../../../tests/qualification-receipts/227-isolated-learning-242/lifecycle/inputs.json).

**Status: correction work in progress.** The earlier final-head CI and installed
passes qualify the earlier candidate only. The updated combined implementation
requires independent re-review, applicable final-head CI and the existing packed
plugin / unmodified OpenCode 2.4.2 qualification before acceptance readiness.

The selected architecture is unchanged: a standalone Loom-owned learning Session,
the fixed engineering dispatch operation, native unique inner invocation identities
with separate outer permission correlation, and existing Stage 3, EvaluationStore,
source owners and S5 publication. Production inference remains disconnected.
#227 stays open; merge is not authorized by this report.

## MAJOR-04 — a participant-only advance was mistaken for replay

The actual-owner regression starts an owned child with no child records, appends
the parent's sole record and settles the child. Its interval spans the namespace
advance. With `max_sources:1`, the first increment consumes the parent record;
the child remains unfinished. After both SQLite databases are closed and reopened,
the next quantum advances the child's cursor without examining a source. The
previous early-return guard ignored that change and replayed the earlier batch.
No later engineering record was available to break the cycle.

The correction adds participant cursor equality to the no-progress guard. A
changed cursor now publishes the existing empty member as a zero-source checkpoint.
It neither adds evidence nor rewrites an earlier report. Repeated idle processing
converges to `caught-up`, including after a second restart.

Local implementation checkpoint:
`31f89d6acc218670aa7d9e3843fa3e74fb6309f1`.
The causal baseline log fails on incorrect replay; the focused regression passes
1 test / 26 assertions, the affected suites pass 31 tests / 369 assertions,
and production typecheck passes. Independent re-review also exercised cancellation
before cursor-only publication, a later denied participant, disk restart and exact
frozen recovery: 32 tests / 393 assertions passed. That review will be repeated on
the combined lifecycle correction.

## MAJOR-05 — lifetime dispatch history exhausted a bounded selection

The reproduced baseline creates and fully processes 64 real settled owned
children. Dispatch 65 followed by restart makes the next increment throw
`Engineering participant selection exceeds bound`, including before later
parent-only processing. A separate independent witness establishes an early
recorded-completion subject with one child, then adds 66 reused dispatches outside
its cutoff; historical selection still hits the same lifetime bound.

The failure belongs to dispatch selection and committed cursor lifecycle.
Increasing the cap would move the permanent ceiling. Dropping unfinished cursor
identities would lose work. The correction is being implemented as bounded
automatic continuation with exact frozen-page recovery, while keeping the explicit
subject scope bound and immutable earlier subjects/reports. Related owner queries,
progress inspection, historical interpretation scope and paired restore validation
are included in this finding's correction surface.

## Retained-source authorization during dispatch retirement

The old lifetime roster incidentally included every older child in the processing
permission request. Once completed dispatches leave an active page, retained
concerns and unmatched starts can still depend on those children. Those dependency
Sessions must be authorized explicitly before loading the prior report or resuming
a frozen increment, and again before publication.

`AutomaticLearning` now collects the metadata-only dependency union from the
previous successful report and the selected unfinished/current batch. The existing
runtime authorizer combines those source Sessions with the frozen or current
participation page. Exact disclosure stamps are rechecked after asynchronous
permission grants. Frozen recovery does not import live later participation, and
unchanged replay does not hydrate previous originals.

Local implementation checkpoint:
`79d6b7b19ad71ace13dacbf27ba17d3ef8e0fc18`.
Three causal regressions failed before this correction and pass afterward:
denied inherited findings before new-report hydration; restart/frozen recovery
with a later unrelated denied child; and revocation before publication preserving
the successful head. The focused suite passes 3 tests / 19 assertions; five
affected suites pass 40 tests / 419 assertions; production typecheck passes.
Independent focused review passes 4 tests / 43 assertions and found no remaining
ordering defect in this surface. Real retired-page combinations remain part of
the combined re-review.

Three pre-existing cancellation/concurrency tests used the second permission call
as a proxy for the publication boundary. The additional required pre-hydration
grant made that proxy false. Their controls now pause after the actual persisted
member checkpoint. All original pending-member, lease exclusion, saved-work,
disclosure-stamp and publication assertions remain. The first failed related run
is retained alongside the corrected phase-based run.

## Outstanding gates for the corrected candidate

- Complete bounded dispatch continuation, exact historical interpretation coverage
  and paired restore checks, with demonstrated lifecycle regressions.
- Independently assess the assembled implementation and recheck prior findings.
- Pass applicable CI at the exact published head and run the existing combined
  installed qualification against its actual packed plugin and unmodified host.
- Retain exact reports/audits, source identities and original failure evidence;
  update #263/#227 with the corrected disposition and remaining dependencies.

Protected production transfer, complete authorized historical native access, real
provider/account authority and genuine model reasoning quality remain separate
dependencies. Controlled inference qualifies integration mechanics only.
