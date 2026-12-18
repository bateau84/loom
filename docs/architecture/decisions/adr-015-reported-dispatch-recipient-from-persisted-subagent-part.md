---
type: Architectural Decision
title: ADR-015 — Show dispatch calls in the parent Timeline now, and link a call to its reported recipient only when the persisted report and a private finish-time fingerprint agree
description: "Dispatch A realized in two parts. Part A (no recipient, no additional native dispatch lookup): subagent starts are presented as dispatches with the paired host outcome, computed by ADR-007 pairing in the page's own Loom snapshot and included in the consumed-prefix hash. Part B consumes the held ADR-014 proposal (4a51f9e, QA 18e692cf failed): provisional candidates are looked up inside ADR-011 snapshots of at most 50 keys, returning at most an existing non-fork child c of X; a final synchronous release at the same cutoff re-establishes caller admission, author classes, eligible pairs, key uniqueness and recipientLifetime before bindings, notes, order and hash. c must be independently in E(X) and a sealed lifetime-bound handle issued. Deterministic failure precedence. Dispatch captures and stores nothing; no progress capture. Reported, not actual delivery. Amends ADR-008, ADR-011 and ADR-012."
tags: [architecture, history, dashboard, sessions, dispatch, sqlite, opencode]
timestamp: 2026-12-18T00:00:00Z
---

**Status:** Proposed, fourth revision, base `cfe81ad`.
- Answers QA `0b7c1d9a-da80-4cc2-ac03-04e6e4192090` (fail) and concerns
  `b37e852e-e8b4-4a7d-baec-8a7f35556b52` and
  `421747c9-3352-4a01-9293-0a6742bcdd5d`.
- Applies operator decision `b5ac80ef-1972-43f0-b3fd-b43269626bf3` and the
  governing requirements at `ed95113b` (record `d9fe4780`), which supersede
  `93e7d77c`.
- Rechecks the static findings of critic session
  `ses_d772a4144ffe4sbhpKSTjQ9VC1` against base `baae9ad`.
- Renumbered from ADR-014, which is the generation architect's
  `adr-014-session-generations.md`.
- Consumes the generation architect's ADR-014 and ADR-013 at `4a51f9e` as
  available. That proposal failed QA `18e692cf` and is held. No approval is
  assumed.
- **Part A is ready for review and isolated implementation.** That covers
  presentation and outcome together, as DS-004 `4efef7af` requires.
- **Part B is ready for review.** Isolated synthetic fixtures that need no
  mark may proceed. Part B is releasable only after all of these:
  - ADR-014 passes QA;
  - the inconsistencies in
    [ARS-023](../spec/ars-023-persisted-subagent-reported-recipient-lookup.md)
    B9 are resolved;
  - the qualification gates pass.

Nothing is implemented, qualified, installed or activated. Loom Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5`. Base `168b104d`. The design is DS-004
at `4efef7af`, and family membership is ADR-013
(`arch/adr-013-family-enumeration-e3d57090`).

# Dispatch calls in the Timeline and their reported recipient

## Decision

**Part A: dispatch calls with host outcomes, now (one deliverable).**
- Every retained `subagent` start of Session X is presented as a dispatch
  at its own time.
- It carries the host outcome of its paired finish under ADR-007's existing
  pairing predicate, computed in the page's own Loom snapshot. The outcome
  is "unknown" when the finish is absent, unpaired or ambiguous.
- The outcome is part of the consumed-prefix hash, so a later change to an
  already shown outcome is a changed read.
- Finishes stay their own occurrences, no start is invented, and failed
  calls remain.
- There is **no additional native dispatch lookup**. ADR-007 admission and
  ADR-011 placement of X run exactly as today.
- Entry details, the witness fallback, statistics and existing navigation
  are unchanged. Part A adds and removes no family note.
- There is no recipient. The outcome appears only on the Timeline (journal
  route).

**Part B: reported recipient.**
1. **At finish: ADR-014's mark, no capture here.** ADR-014 section 7 stores
   a private **reported-child mark** on the `subagent` finish row. That is an
   OC-003 keyed fingerprint of the ID, slug and creation time of the child
   the hook reported. ADR-015 adds no second capture and stores nothing.
   - One question goes to ADR-014's owner: does section 7 cover a failed
     call's `error.metadata` (C1)?
   - Holding progress (C2) is **not granted**, so it is not requested.
2. **At answer time, an in-engine check.** A provisional candidate is a
   start/finish pair that is unique among X's eligible facts, whose start and finish
   author marks are both **matched** to X, and whose finish has a
   reported-child mark. Inside ADR-011's read-only snapshots of at most 50
   keys, SQLite checks whether exactly one persisted part of X has the key
   and the same status, naming an existing non-fork child c of X. It
   returns at most c's ID.
3. **Classification.** `recipientLifetime(e, c, nativeRow(c))` (ADR-014)
   gives **matched**, **different** or **unestablished**. It uses c's row
   from the ADR-013 snapshot that independently admitted c into E(X). A
   conflict on c's ID downgrades a match.
4. **Binding.** The start shows **Reported recipient** only if all of these
   hold:
   - the classification is **matched**;
   - c is in E(X), within the Family A limit, admitted independently;
   - at the **final release** (one synchronous Loom snapshot at the same
     cutoff, after the last yield), all of these are re-established before
     notes, order and the hash: X's admission, the author classes, the
     eligible pair, key uniqueness and the classification;
   - an ADR-014 sealed, lifetime-bound handle with its ARS-022 title state
     is issued.

A family note is suppressed only by such a link. Dispatch never creates or
withholds a note; that is ADR-013's decision. Everything else leaves the
call unbound, with no reason shown. Calls with no mark, including every call
finished before marks existed, keep tool activity and family navigation
only. Unestablished starts are shown qualified, with no recipient.

**What the link means.** OpenCode recorded that this call, completed or
failed, reported this child. That child's ID, slug and creation time still
match what Loom saw reported at finish.
- Plugins can change the report.
- Slug and creation time can both repeat, so the match is best effort.
  Every control carries a fixed qualification saying so; the wording is
  DS-004's.
- The link does not prove delivery, a new run, effective instructions,
  execution, completion, the prompt or the return. It is not family evidence.

**Example.** Root R calls `subagent` twice to child C, with a `read` between.
A third call creates D, and prompting D then fails. A depth-limited fourth
call is refused before any child exists. E was created by another client. F
was the target of a call that finished before marks existed.
- **Part A:** five dispatch starts, two with outcome `error`. Family
  navigation is unchanged.
- **Part B** (all starts matched to R):
  - both C starts link, marked from `result.metadata`;
  - the D start is unbound unless the hook-visible `error.metadata` carried
    D's ID and ADR-014 confirms C1. Progress is not captured;
  - the refused call and F's legacy call are unbound;
  - notes remain for E and F, and for D if it is unbound.

## Satisfies

At `ed95113b`:
- [BR-010](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md):
  - "Dispatch in the Timeline": Part A;
  - "Reported recipient (Dispatch A, amended)":
    - link only on a reliable match of the report and an independently
      eligible child;
    - the read-only in-engine check is kept;
    - the fingerprint is retained at finish, by ADR-014's mark;
    - no current-holder substitution;
    - legacy calls get family navigation only;
    - no manufactured finish observation;
    - a known mismatch bars the link;
  - "Do not restore them via dispatch links": binding requires E(X);
  - "Specification choice": a note for each child without a usable link.
- [BR-012](../../requirements/requirements/learning-retrospectives/br-012-session-statistics-by-scope.md)
  "Attribution": a reported recipient is never family evidence or counted.
- [BR-013](../../requirements/requirements/learning-retrospectives/br-013-separate-session-generations.md):
  - the reported child is its own role;
  - the match is qualified;
  - a mismatch, replacement or stale response never restores or actions a
    link;
  - missing or incomparable evidence gives neither continuity nor
    replacement;
  - records are never dropped for tracking.
- [OC-003](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md)
  "Private Session fingerprint exception":
  - a keyed fingerprint only, for that role and occurrence;
  - no raw inputs, report copy, prompt or result;
  - no disclosure channel;
  - no new grant.
- DS-004 `4efef7af`:
  - "Isolated Part A · calls without recipients": start relabelled, the
    outcome line with unknown, finish kept, no association, changed-prefix
    reload, existing navigation kept;
  - "Family path and reported recipients": one control per established
    start, unlinked without hints, notes only without a linked call,
    interrupted versus changed;
  - **wording:** belongs to the designer.

**Not satisfied here:**
- marks, capture, `recipientLifetime` and sealed handles (ADR-014,
  proposed, pending QA);
- the ARS-023 B9 inconsistencies I1 and I2 (ADR-013 and ADR-014 owners);
- wording (designer);
- family membership (ADR-013);
- installed proof;
- the separate exact-assignment proof.

## Depends on

- [ADR-007](adr-007-retained-session-journal-and-entry-evidence.md):
  facts, pairing, snapshot.
- ADR-013 revision 6 at `4a51f9e`, proposed: E(X), notes and their
  withholding, sequence, occurrence identity.
- [ADR-011](adr-011-database-workspace-admission.md) and
  [ADR-012](adr-012-opencode-host-compatibility-profiles.md), amended below
  (Part B only).
- ADR-014 at `4a51f9e` (generation architect,
  `ses_d77b96160ffemJ8mQpqeDIRwWg`), proposed and not QA'd:
  - sections 4 and 5, author-mark classification and route rules (Parts A
    and B);
  - section 6, sealed handles;
  - section 7, the reported-child mark and `recipientLifetime` (Part B);
  - capability `session-fingerprint-read`.

## Problem

BR-010 asks for each dispatch among the caller's tool calls, and for a
**Reported recipient** link only on a reliable match between the native
report and an independently eligible child.

BR-013 forbids substituting the current holder of a reported ID for the
child at finish. A later lookup alone cannot tell whether the ID now names a
recreated Session. OC-003 permits one new piece of retained evidence for
this purpose: a private keyed fingerprint of the reported child at finish.
ADR-014 now owns that evidence for every role.

The question is how dispatch combines the read-only persisted report with
ADR-014's mark, so that a link appears only on a reliable match. It must
fail closed everywhere else, without a second capture.

## Decision drivers

1. **Stay within the grants.** No prompt or result text reaches Loom.
   Dispatch stores nothing; ADR-014 stores only OC-003 marks.
2. **Fail closed.** Missing, incomparable, stale or conflicting evidence
   never yields a link or a continuity claim. Records are never dropped.
3. **One capture, one owner.** Marks come only from ADR-014, and only from
   Loom's own observation at finish. Gaps in capture are requested from that
   owner, not filled here.
4. **One eligibility path.** E(X) is decided independently by ADR-013. A
   note yields only to a usable link, and a link never admits a member.
5. **Host safety and bounded blocking.** ADR-011's guarantees are
   unchanged. Blocking is bounded per turn. There is no hidden cutoff.
6. **Ship what is independent.** Part A first.

## Options and comparison

| Option | Outcome |
| --- | --- |
| **Persisted report (in-engine) classified against ADR-014's reported-child mark through `recipientLifetime` (chosen)** | Two independent sources must agree; a later after-hook rewrite becomes **different**, because the fingerprint includes the ID; one capture owner |
| Dispatch's own finish-time stamp (this ADR's revision 3 draft) | Withdrawn: duplicates ADR-014's capture and key |
| Persisted report alone, with the current child | Rejected: substitutes the current holder (BR-010, BR-013) |
| Mark alone, with no persisted report | Rejected: BR-010 keeps the persisted-report check |
| Store the raw recipient ID or a binding row | Rejected: OC-003 forbids raw identifiers |
| Backfill marks for older calls from the persisted part | Rejected: manufactures a finish observation (BR-010) |
| Hold `session.tool.progress` values to mark failures after progress (C2) | Not granted: new capture beyond BR-010's reported-recipient check and OC-003's exception; would need an operator decision first |
| Restart the chain on a later-page optional failure | Rejected: it can loop, and it claims a change without evidence; the page is interrupted with Retry instead |
| Return slug and creation time from the lookup | Rejected: `nativeRow(c)` must come from the snapshot that admitted c into E(X), and ADR-014 reads it under its own capability |
| Fixed candidate cutoff (D = 500) | Rejected: an unapproved limit |
| All candidates in one snapshot | Rejected: unbounded synchronous blocking |
| `json_each` over a Loom JSON parameter | Replaced by a fixed `VALUES` list |
| Bind from `parent_id`, timing, title or agent | Rejected: a guess |

## Consequences

**Positive.**
- Part A ships dispatch occurrences and outcomes without any additional
  native dispatch lookup.
- New marked calls link to the child they reported, with repeats distinct
  and notes consistent across pages.
- A rewrite by a later after-hook and a detected replacement are caught.

**Negative.**
- **Reported limit:** a hook that runs before Loom's can redirect a report
  to another child of X, and the link follows it.
- **Residuals (ADR-014 L1 and L4):** a replacement with the same ID, slug
  and creation time matches, and so does a replacement between selection
  and the finish hook. They are qualified, not excluded.
- **Coverage (ADR-014 L2):** only calls finished where the fingerprint
  reader was bound (P1 today) can link. Legacy calls never link.
- **Failed calls** link only with a hook-visible reported ID and C1.
  Failures after progress without one stay unbound.
- **Cost:**
  - each page re-reads all candidates, ⌈N / 50⌉ snapshots per page;
  - the work inside each snapshot depends on the distinct messages and the
    part sizes, so total work is not shown to be linear;
  - the plan and the cost are unproven (D17, S-D);
  - batching multiplies the exposure to ADR-011's latches, which then
    disable placement on every route.
- **Interrupted later pages:** a transient optional failure on a later page
  shows Retry, not a silent downgrade.
- **Schema coupling:** Loom depends on `session_part`, four JSON paths and
  two `session_v2` columns per host version.

**Neutral.** O2, O3, titles, the witness fallback and the prompt and return
unavailability are unchanged. Dispatch adds no retained data.

## Changes to other documents

Applied on this branch:
- **ADR-008:** the launch-receipt and binding disposition is superseded by
  ADR-015 Part B once accepted. Prompt and return stay unavailable.
- **ADR-011:**
  - the allowlist gains R1–R4;
  - multiple batch snapshots per answer;
  - the virtual-table note;
  - the compound latch effect;
  - the journal route row.
- **ADR-012:**
  - the `dispatchRecipient` field;
  - the `dashboard-dispatch-recipient` capability, allowed in a
    qualification candidate and listed in a release only with that build's
    evidence and `session-fingerprint-read`;
  - H1–H14 in the source comparison.

Routed to owners. This branch does not edit them.
- **DS-004 (designer):**
  - Part A references: ARS-023 A1–A3 now (DS cites "A1–A7 at `baae9ad`");
  - unestablished starts, once ADR-014 lands;
  - the interrupted treatment on an optional later-page failure;
  - **Reported recipient** wording;
  - the fixed best-effort qualification on every control;
  - the coverage passage, including legacy calls and ADR-014 L2;
  - a failed call can carry a reported recipient; a refusal cannot.
- **ADR-007 (integration):** the journal tool-entry key `dispatch`
  (ARS-023 A2 and B10), and the outcome in the consumed-prefix hash. The
  entry route is unchanged.
- **ADR-013 (its architect):** ARS-023 B9 I1 (rule 1's contradictory
  "whatever Dispatch A decides") and I2 (withholding for a
  known-replacement parent).
- **ADR-014 (generation architect):**
  - C1 (C2 is not granted and not requested);
  - I2, I3 (stale ARS-023 section references and the ADR number);
  - release evidence P-8, P-9, P-12, P-14 and P-15.
- **Index and log:** at integration.

## Decision gaps

1. **ADR-014 QA `18e692cf` corrections, and B9 C1, I1 and I2** (generation architect and
   ADR-013's owner; the requirement owner if I2 conflicts with BR-010 or
   BR-013). Part B is not releasable until they are settled.
2. **Cost limit** (operator, only if S-D requires it). No cutoff is assumed.
3. **Wording** (designer).

## Confirmation

The obligations are in ARS-023 "Conformance verification":
- Part A: A3, P1–P8;
- Part B: D1–D25, S1–S6, S-D and composition.

The decisive checks are:
- P3: no invented start;
- P4 and P8: the outcome is in the prefix hash, and no native dispatch
  lookup is added;
- D14: failure precedence and no loop;
- D16: the final release re-establishes classes and pairs;
- D19: unestablished starts are never candidates;
- D5: a non-unique key gives `NULL` in-engine;
- D7, D18, D22 and S6: no text or raw identifier reaches the store or any
  output, and dispatch writes nothing;
- D8 and S3: rewrites before and after Loom's hook;
- D10 and D21: recreation and conflict;
- D13: compound latch;
- D20: restart, legacy and stale results;
- D24: a handle after a replacement;
- S-D: concentrated fanout.

**Reconsider if:**
- OpenCode exposes an immutable pre-hook recipient, or a call ID on subagent
  reports;
- `session_part` or the JSON paths change;
- S-D fails;
- ADR-014's QA changes section 6 or 7;
- the grants change.
