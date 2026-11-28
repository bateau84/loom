---
type: Qualification Report
title: "Isolated learning and engineering participation — paused checkpoint"
description: "Preserved unqualified follow-up before the separate OpenCode 2.4.2 baseline upgrade."
tags: [loom, learning, isolation, qualification, checkpoint]
timestamp: 2026-11-28T00:00:00Z
---

# Isolated learning and engineering participation — paused checkpoint

## Disposition

**Preserved work in progress. Not qualified and not mergeable.** Development and
installed qualification were stopped at the maintainer's request on
2026-11-28, pending the separate OpenCode baseline upgrade from 2.3.0 to 2.4.2.
No production model execution has been enabled. No genuine reasoning claim is
made. Issue [#227](https://github.com/bateau84/loom/issues/227) remains open.

The follow-up branch is `feat/227-isolated-learning-coverage`, based exactly on
reviewed [#263](https://github.com/bateau84/loom/pull/263) at
`ef4eb3c02b62add05ebcf566eb9d78a740b3e4db`. It already includes merged #262.
#263's source and retained review evidence have not been rewritten. This
checkpoint is a separate branch for later rebase/reconciliation after the
baseline upgrade, not an amendment to #263's reviewed head.

The maintainer reports that the new baseline introduces unique Code Mode
invocation IDs, silent automation-run children, plugin-managed automations and
improved cancellation. Those interfaces have **not** been investigated or
qualified by this follow-up. This document preserves the 2.3.0 work and its
limitations; it does not preselect the implementation to retain after upgrade.

## Current implementation

- `IsolatedLearningSessions`, owned by the existing EvaluationStore, persists
  creation intent and the fresh native learning root before selected-source
  retrieval or input. Native-generated IDs avoid adopting an existing
  caller-specified ID. Lost creation acknowledgement remains uncertain; late
  returned identities remain excluded from engineering. The existing restricted
  consumer records the trusted grant identity before its first recipient-source
  validation and retains the prior validation-before-reservation order.
- `loom.dispatch` is a narrow fixed engineering operation that calls the
  supported native subagent tool. A per-invocation async context and the awaited
  native child progress callback bind the exact dispatch before prompt admission.
  Separate IDs distinguish concurrent inner calls sharing one Code Mode outer
  identity on 2.3.0. Raw/off-route native children remain purpose-unknown.
- Native completion and exact original-input readback settle dispatch source
  windows in the existing background learning worker. Reuse retains distinct
  dispatches. Active, uncertain and conflicting relationships remain explicit.
  Ordinary foreground instructions and source capture retain the reviewed
  MAJOR-02 separation and bounded learning-admission checks.
- Subjects, retrospective populations and incremental checkpoints retain exact
  participating Sessions, dispatch lineage, lower/upper source boundaries,
  independent participant cursors and unresolved relationships. Existing source
  owners and permissions are used. Requester-owned review boundaries remain
  separate. No Action, Plan or manually registered objective is required.
- Existing S5 preparation/readers inherit the selected participation. New paired
  recovery validation checks subject/cursor/dispatch/recipient consistency.
  No second scheduler, transcript crawler or evidence database was added.
- A combined installed fixture and CI entry were drafted. The final helper
  resource-accounting edits to the existing controlled fixture are **untested**.
  Do not treat those edits or the new workflow step as qualification evidence.

## Evidence observed before stopping

All installed attempts used unmodified OpenCode 2.3.0, Bun 1.4.2, disposable
profiles and controlled local provider responses. They were explicitly marked
**development-only**, with dirty source manifests and packed runtime hashes.
Their reported base commit is not an exact clean-head qualification of this
preserved tree. Each attempt retained its failure; none passed the full journey.

The latest executed combined attempt reached these successful checks:

1. Two concurrent owned engineering children sharing the exact native outer
   message/call identity, plus a child-dispatched grandchild.
2. Reuse of an engineering child with a distinct durable dispatch identity.
3. Positive automatic engineering-child processing while an off-route native
   child remained blocked as unknown.
4. A frozen parent population containing 25 originals across the engineering
   root, its two children and grandchild; every selected original was read back
   through registered Loom history readers.
5. Later children and later appends did not change that frozen subject.
6. A separate native-generated learning root using the same `evaluator` native
   agent as engineering work, with complete selected-source delivery. The native
   source callback, stored tool result and provider input matched the complete
   323,416-byte source envelope in that attempt.

That attempt then **failed** because the learning helper's failed retrieval did
not produce the required separate audit/resource evidence. Earlier attempts
also retain their actual failure points: premature reuse before worker
settlement, incomplete fixture preparation pagination, and the controlled
fixture's source-envelope ceiling. A separate development preflight stopped
because installed bytes differed from the changing working tree.

Before the stop, focused checks observed:

| Check | Observed result and limit |
|---|---|
| Root focused owner, existing execution, subject, help, purpose and hook-isolation suites | 105 tests / 1,266 assertions passed at that development snapshot. |
| Participant coverage, existing incremental processing and Session backup suites | 41 tests / 420 assertions passed before the new failing retry regression. |
| New paired participant/recipient backup suite | 6 tests / 20 assertions passed, including five rehashed corruption controls. |
| Python backup suites | 30 tests passed. |
| TypeScript and Python syntax | Passed during development; not rerun against the final untested fixture edits. |
| Independent review's focused subset | 61 tests / 640 assertions passed before its adversarial retry probe. |
| Newly added frozen-retry regression | **Fails; outstanding defect below.** |

These suites overlap and must not be summed. No complete final-tree regression,
clean-head installed acceptance, full cancellation/restart/lost-acknowledgement
matrix or final CI qualification was completed for the follow-up. Earlier #263
and #262 evidence stays valid only for its recorded source and scope.

## Confirmed outstanding finding

**MAJOR: later denied participation can block recovery of an existing frozen
increment.** `AutomaticLearning.runIncrement` captures and authorizes live
participation before selecting its already frozen unfinished batch. If a later
child becomes a participant and its source permission is denied, retry fails
even though the prior frozen subject and all of its originals remain authorized.

The repository retains the failing regression in
`tests/engineering-participation-native.test.ts`:

> a frozen pending increment retries its authorized participants without importing a later denied child

The failure is `Later child denied` at the live-participation authorization.
The independent reviewer separately reproduced the defect with a frozen
root-only batch followed by a denied child. **The correction was not started**
when the maintainer requested the checkpoint.

## Remaining acceptance

- Resolve the confirmed frozen-retry permission dependency after resumption.
- Reconcile the in-progress helper accounting and restrictive tool policy in the
  controlled fixture; account for every learning/helper send under the same
  owned resource context. The last executed attempt did not establish this.
- Complete the full native census proving zero learning input or synthetic
  handback in the original engineering conversation across completion,
  cancellation, late results and restart. The latest combined attempt stopped
  before the full acceptance sequence completed.
- Qualify the relevant native creation, dispatch, cancellation, restart and lost
  acknowledgement cases against the new supported baseline. The current owner
  unit tests establish selected local state-machine guards, not every native
  boundary.
- Finish independent implementation review and combined acceptance on an exact
  final candidate. The current review is partial and contains a blocking finding.

## Resumption

First use the separately merged and qualified 2.4.2 baseline. Preserve this
branch and #263 as source/evidence checkpoints, then rebase/reconcile the
follow-up without overwriting their original receipts. Reassess only the
integration seams affected by the new supported interfaces against the accepted
#227 requirements. The 2.3.0 route is a preserved candidate, not a mandate to keep
its compatibility mechanisms. No further 2.3.0 workaround development or
extensive qualification is authorized by this checkpoint.

The [independent architecture assessment](isolated-learning-architecture-review.md)
records the earlier source-based 2.3.0 assessment. Installed attempt manifests,
reports and compressed native audits are retained under
`tests/qualification-receipts/227-isolated-learning-checkpoint/`.
The [partial independent implementation review](isolated-learning-implementation-review.md)
retains its separate failing reproduction. The [installed-evidence checkpoint](isolated-learning-installed-checkpoint.md)
maps every retained attempt to its exact runtime and qualifications.
