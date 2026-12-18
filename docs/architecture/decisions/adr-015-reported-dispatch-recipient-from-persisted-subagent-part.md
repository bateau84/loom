---
type: Architectural Decision
title: ADR-015 — Show dispatch calls in the parent Timeline now, and link a call to its reported recipient only when the persisted report and a private finish-time fingerprint agree
description: "Dispatch A realized in two parts. Part A: A0 presents eligible subagent starts as dispatch starts with no outcome, no wire change and no new read (independently deliverable); optional A1 adds the paired host outcome from ADR-007 pairing in the page's Loom snapshot, with no additional native dispatch lookup. Part B consumes ADR-014/ADR-013 at 02ffa95 and the shared handle contract as written and unreviewed: provisional candidates are chosen from the frozen population P(b) on Loom evidence only and looked up inside ADR-011 snapshots of at most 50 keys, by a statement whose JSON reads are guarded so one malformed part leaves only that call unbound; results bind only to the exact provisional occurrence and status; author and recipient classes are computed once, at the final release, so later evidence can only revoke; c must be independently in E(X) with a usable handle. Separately comparable consumed-prefix digests keep a known outcome change detectable when a binding cannot be computed. Chain modes and precedence follow ADR-013 rule 6. Dispatch captures and stores nothing; C1 finish metadata only, no progress. Reported, not actual delivery. Amends ADR-008, ADR-011 and ADR-012."
tags: [architecture, history, dashboard, sessions, dispatch, sqlite, opencode]
timestamp: 2026-12-18T00:00:00Z
---

**Status:** Proposed, seventh revision, base `915d301`.
- Family composition (Action `e3d57090`): read with ADR-014 at `e6be130`,
  which settles ARS-023 I8 (section 7 rule 1 reads completed finishes
  only). No decision here changes.
- Amendment 5: failed calls never link. In the inspected stock package
  sources of both pinned versions, no failure carries `error.metadata`
  (ARS-023 H15, which makes no binary claim), so an error finish is
  never a candidate and keeps family navigation only, proven by stock
  proof S-C1e instead of a positive error proof. The recipient check uses
  ARS-024's `sep(G)`, so an earlier generation whose fingerprint is unknown
  or under another key also prevents a match (ARS-023 B9, D27).
- Amendment 4: `recipientLifetime` follows ADR-014 section 7 at `433ced8`.
  Equal-tag live generations of the child's ID leave the call unbound at
  any position, the finish row is the mark's subject but not its
  observation time, and only this answer's own issuance of the child can
  classify. The call then keeps family navigation only (ARS-023 B9, D27).
  Its equal-tag wording is refined to `sep(G)` by amendment 5.
- Amendment 3: the reported-child mark belongs to its finish row, the
  child is checked against its admission in the same answer, and caller
  and child currency are rechecked at release; a raw child ID in a stored
  mark is forbidden. Its positional rule is superseded by amendment 4.
- Amendment 2: a raw U+0000 in stored `data` or a child ID leaves its own
  call unbound (ARS-023 B4 guard 2, concern `a413586d`); results are used
  only after the shared close reports no latch (concern `77fdb4c8`).
- Amendment 1: exact keys and child IDs across the UTF-16 to UTF-8 binding
  (ARS-023 B4 "Exact text across the binding"; concern `bd118dc8`). A
  malformed key leaves its own call unbound and never reaches the batch.
- Resolves two counterexamples raised by critic session
  `ses_d772a4144ffe4sbhpKSTjQ9VC1` on `915d301`: the merged-sequence digest
  depended on unknown bindings (ARS-023 B8, table V1–V4), and base
  uniqueness assumed admission (ARS-023 B1, J(b), examples Y1–Y7).
- Reads ADR-014 as available (`d849614` plus its uncommitted amendment) and
  hands back interface needs N1–N4 (ARS-023 B9).
- Sixth revision (`915d301`): classification only at the final release,
  separately comparable consumed-prefix evidence, and fixture `a74473d`.
- Answers fixture evidence `a74473d` (DEF-1, AMB-1 to AMB-5) in ARS-023 B3
  and B4.
- Fifth revision (`edb479a`): the frozen population versus later evidence,
  and failure precedence.
- Aligns Part A with DS-004 `5922dc8a`, and Part B with ADR-014 and ADR-013
  at `02ffa95`.
- Earlier, in revision 4, answered QA `0b7c1d9a-da80-4cc2-ac03-04e6e4192090` (fail) and concerns
  `b37e852e-e8b4-4a7d-baec-8a7f35556b52` and
  `421747c9-3352-4a01-9293-0a6742bcdd5d`.
- Applies operator decision `b5ac80ef-1972-43f0-b3fd-b43269626bf3` and the
  governing requirements at `ed95113b` (record `d9fe4780`), which supersede
  `93e7d77c`.
- Rechecks the static findings of critic session
  `ses_d772a4144ffe4sbhpKSTjQ9VC1` against base `baae9ad`.
- Renumbered from ADR-014, which is the generation architect's
  `adr-014-session-generations.md`.
- Consumes the generation architect's ADR-014 and ADR-013 at `02ffa95`
  (amended after QA `18e692cf`, not yet reviewed; only F1 and F2 may
  proceed) as written. It adds no identity requirement of its own, and no
  approval is assumed.
- **Part A is ready for review and isolated implementation.** A0 is
  independently deliverable; A1 is optional (DS-004 `5922dc8a`).
- **Part B is ready for review.** Isolated synthetic fixtures that need no
  mark may proceed. Part B is releasable only after all of these:
  - ADR-014's amendment is reviewed, and its held slices F3, F5 and F6
    exist;
  - the qualification gates in
    [ARS-023](../spec/ars-023-persisted-subagent-reported-recipient-lookup.md)
    pass.

Nothing is implemented, qualified, installed or activated. Loom Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5`. Base `168b104d`. The design is DS-004
at `5922dc8a`, and family membership is ADR-013
(`arch/adr-013-family-enumeration-e3d57090`).

# Dispatch calls in the Timeline and their reported recipient

## Decision

**Part A: dispatch calls without recipients, now.**
- **A0 (independently deliverable).** Every eligible retained start whose
  tool is exactly `subagent` is presented as a dispatch start at its own
  time.
  - It has no outcome line, needs no wire change, and adds no new read.
  - The consumed-prefix hash is unchanged.
- **A1 (optional).** The start carries the host outcome of its paired
  finish.
  - The outcome comes from ADR-007's existing pairing predicate, computed
    in the page's own Loom snapshot.
  - It is "unknown" when the finish is absent, unpaired or ambiguous.
  - It is part of the consumed-prefix evidence (with Part B, the separate
    component C_out of ARS-023 B8), so a later change to an
    already shown outcome is a changed read.
  - There is **no additional native dispatch lookup**. ADR-007 admission
    and ADR-011 placement of X run exactly as today.
- In both:
  - finishes stay their own occurrences, no start is invented, and failed
    calls remain;
  - entry details, the witness fallback, statistics and existing navigation
    are unchanged, and no family note is added or removed;
  - there is no recipient.

**Part B: reported recipient.**
1. **At finish: ADR-014's mark, no capture here.** ADR-014 section 7 stores
   a private **reported-child mark** on the `subagent` finish row. That is an
   OC-003 keyed fingerprint of the ID, slug and creation time of the child
   the hook reported. ADR-015 adds no second capture and stores nothing.
   - As available, it reads only finish-time metadata: success
     `result.metadata.sessionID`, only if a string. ARS-023 consumes no
     mark on an error finish (amendment 5), and ADR-014 section 7 rule 1
     reads none since `e6be130` (ARS-023 I8).
   - Progress is never captured (C2 rejected; not granted).
2. **At answer time, an in-engine check.** A provisional candidate is a
   start/finish pair of journal facts in the frozen population P(b), the
   rows with `seq ≤ b`, that pass the row-local conditions: tool, phases,
   status, ADR-007 pairing conditions 1–6, key shape, author marks on both,
   and a reported-child mark on the finish. Selection reads Loom only,
   assumes no admission of X, and computes no class or uniqueness, so it
   never excludes a pair that could bind. Inside ADR-011's
   read-only snapshots of at most 50 keys, SQLite checks whether exactly
   one persisted part of X has the key. It counts every part first, valid
   or not. Then, only through guards that make a malformed, BLOB or
   non-strict-JSON part give `NULL` for that call alone, it checks that the
   part has the same status and names an existing non-fork child c of X. It
   returns at most c's ID. That result binds only to the exact provisional
   occurrence and status it was looked up for.
3. **Classification and uniqueness, once, at the final release.** The
   authorized eligible population J(b) is the journal facts up to `b`
   without rows whose author class is **different**; protected, unreadable
   and different rows are outside it. Pairing condition 7 and key
   uniqueness count over J(b), so an eligible duplicate, including an
   unpaired finish, rejects the key, and a hidden row never decides. The
   author marks are classified against `coherentRow(X)` from X's admission, and
   `recipientLifetime(e, c, coherentRow(c))` (ADR-014) against c's row from
   the ADR-013 snapshot that independently admitted c into E(X). Each gives
   **matched**, **different** or **unestablished**, with the conflict state
   as it stands at the final release. A conflict downgrades a match, and
   no class is claimed for any earlier snapshot. For the recipient, ADR-014
   section 7 at `433ced8` is stricter: when c's current generation has
   g ≥ 1 and `sep(G)` fails (ARS-024 section 7.1 at `d6bf809`, including
   an earlier generation that is incomparable), no case matches at any
   position, and only this answer's own
   issuance of c can classify. An unmatched call keeps family navigation
   only.
4. **Binding.** The start shows **Reported recipient** only if all of these
   hold:
   - the classification is **matched**;
   - c is in E(X), within the Family A limit, admitted independently;
   - at the **final release** (one synchronous Loom snapshot, after the
     last yield), these are re-established before notes, order and the
     hash:
     - from P(b) only: X's admission, the eligible pair and key uniqueness.
       A row after `b` never enters the answer;
     - from ADR-014's evidence as it stands then, which may only revoke:
       the author and recipient classes;
   - a Session handle under the shared handle contract (ADR-014 section 6;
     ARS-023 B10), with its title state, is issued.

A family note is suppressed only by such a link. Dispatch never creates or
withholds a note; that is ADR-013's decision. Everything else leaves the
call unbound, with no reason shown. Calls with no mark, including every call
finished before marks existed, keep tool activity and family navigation
only. Unestablished starts are presented under the journal's attribution
rule, with no recipient.

**Chains and failures** follow ADR-013 rule 6, in ARS-023 B8:
- an established loss of X ends the chain and clears superseded content,
  even when another failure occurred;
- a completed changed read restarts. The consumed prefix is compared as
  three separate owner-side digests, for sequence, outcomes and bindings.
  So a known outcome change is detected even when a binding cannot be
  computed, and no recipient mapping is retained;
- a transient failure on a later page interrupts it, keeping rows already
  shown, with Retry. That includes F over the limit and an optional
  dispatch failure;
- on the first page, a family failure gives no family links, and an
  optional dispatch failure gives notes without links.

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
- **Part A:** five dispatch starts (A0); with A1, two show outcome `error`.
  Family navigation is unchanged.
- **Part B** (all starts matched to R):
  - both C starts link, marked from `result.metadata`;
  - the D start is unbound, because a failed call never links (amendment
    5). Progress is not captured;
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
- DS-004 `5922dc8a`:
  - "Isolated Part A · calls without recipients" (lines 289–298):
    - A0 relabels the start with no outcome line;
    - A1 adds the optional outcome line, with unknown;
    - the finish is kept, with no association;
    - a changed-prefix reload;
    - existing navigation is kept;
  - "Family path and reported recipients": one control per established
    start, unlinked without hints, notes only without a linked call,
    interrupted versus changed;
  - **wording:** belongs to the designer.

**Not satisfied here:**
- marks, capture, `recipientLifetime` and handles (ADR-014 at `02ffa95`,
  not yet reviewed);
- wording (designer);
- family membership (ADR-013);
- installed proof;
- the separate exact-assignment proof.

## Depends on

- [ADR-007](adr-007-retained-session-journal-and-entry-evidence.md):
  facts, pairing, snapshot.
- [ADR-013](adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md)
  seventh revision (proposed, not implemented; first read at `02ffa95`):
  E(X) on native evidence, notes, sequence, occurrence identity,
  continuation, chain modes (rule 6).
- [ADR-011](adr-011-database-workspace-admission.md) and
  [ADR-012](adr-012-opencode-host-compatibility-profiles.md), amended below
  (Part B only).
- [ADR-014](adr-014-session-generations.md) at `e6be130` (generation
  architect; proposed, not implemented; first read at `02ffa95`):
  - sections 4 and 5, author-mark classification and route rules (Parts A
    and B), with classification realized by
    [ARS-024](../spec/ars-024-session-reference-registry.md);
  - Session handles, realized by ARS-024's registry (section 6's sealed
    handles are withdrawn);
  - section 7, the reported-child mark for completed finishes only and
    `recipientLifetime` (Part B);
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
| Return slug and creation time from the lookup | Rejected: `coherentRow(c)` must come from the snapshot that admitted c into E(X), and ADR-014 reads it under its own capability |
| Fixed candidate cutoff (D = 500) | Rejected: an unapproved limit |
| All candidates in one snapshot | Rejected: unbounded synchronous blocking |
| `json_each` over a Loom JSON parameter | Replaced by a fixed `VALUES` list |
| Unguarded `json_extract` in R4 (third revision) | Rejected after fixture `a74473d`: one malformed part threw for the whole batch of 50 and lost unrelated links |
| Filter malformed parts before the uniqueness count | Rejected: a malformed duplicate could make another part look unique |
| One combined consumed-prefix hash with Part B | Rejected: with a failed batch it cannot show whether a computable part changed |
| Classify author and recipient marks at base | Rejected: X's and c's coherent rows are read only after the base snapshot |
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
- **Failed calls** never link (amendment 5). In the inspected stock
  package sources of either pin, no failure reports a child in
  `error.metadata` (ARS-023 H15), so no supported link is lost. Revisit when a pinned build does, with a positive
  S-C1e.
- **Cost:**
  - each page re-reads all candidates, ⌈N / 50⌉ snapshots per page;
  - the work inside each snapshot depends on the distinct messages, every
    part in them (`call_id` is in no index), and the sizes of the unique
    parts, which strict validation parses whole. Total work is not shown to
    be linear;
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
  - DS-004 `5922dc8a` cites "ARS-023 at `cfe81ad`". The A0 and A1 split
    it defines is now ARS-023's own Part A;
  - the interrupted treatment, which also covers an optional dispatch
    failure on a later page;
  - **Reported recipient** wording;
  - the fixed best-effort qualification on every control;
  - the coverage passage, including legacy calls and ADR-014 L2;
  - a failed call never carries a reported recipient (amendment 5),
    replacing the earlier "a failed call can carry one".
- **ADR-007 (integration):** with A1, the journal tool-entry key
  `dispatch` (ARS-023 A1 and B10) and the outcome in the consumed-prefix
  hash. The entry route is unchanged.
- **ADR-013 (its architect):** shared sequence inputs (ARS-023 B8):
  - rule 5's stored hash omits each call control's target, which C_bind
    carries instead, so the target still counts;
  - rule 5's position also keeps the dispatch mode and C_out and C_bind.
  These are consumer notes, not new rules: no occurrence identity,
  ordering or interruption rule changes.
- **ADR-014 (generation architect):** I6, a stale citation (section 7 cites
  ARS-023 "H8" for forks; it is H11).
- **Interface needs N1–N4** (ARS-023 B9), handed back to General:
  - N1, a per-row author-class call in the final Loom snapshot (ADR-014);
  - N2, pairing condition 7 over J(b) (ADR-007, ADR-014);
  - N3, a comparable handle identity per lifetime (ADR-014, ARS-022 A1);
  - N4, the C_seq rule and target split (ADR-013 rules 5 and 6).
- **Index and log:** at integration.

## Decision gaps

1. **ADR-014's review** of its `02ffa95` amendment, and its held slices
   (generation architect). Part B is not releasable until then. This ADR
   adds no identity requirement of its own.
2. **Cost limit** (operator, only if S-D requires it). No cutoff is assumed.
3. **Wording** (designer).

## Confirmation

The obligations are in ARS-023 "Conformance verification":
- Part A: A2, P1–P8;
- Part B: D1–D25, S1–S6, S-D and composition.

The decisive checks are:
- P3: no invented start;
- P2, P6 and P8: A0 changes no bytes or hash; A1's outcome is in the
  prefix hash; no native dispatch lookup is added;
- D14 (B8 F1–F8, V1–V4 and the F5/F6 proof traces with a suppressed
  note): modes, precedence, no loop, a known outcome change against an
  unknown binding, and no false change from an unknown note;
- D16a (B1 Y1–Y7): the eligible population, row-local base selection and
  revocation;
- D16 (B2 W1, W2, E1–E6): final-only classification, the frozen
  population against revoking evidence, and exact-occurrence binding;
- D5 and D6: uniqueness before validity, and malformed, BLOB and JSON5
  parts unbound per call with the rest of the batch intact;
- D17: the plan on the verified rowid layout of both profiles;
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
- ADR-014's review changes section 6 or 7;
- the grants change.
