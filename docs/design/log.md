---
type: Log
title: "Product design documentation history"
description: "Structural changes to the design documentation bundle."
tags: [loom, documentation, history]
timestamp: 2026-12-23T00:00:00Z
---

## 2026-12-23

- [DS-005 — Loom Command Center](design-spec/ds-005-loom-command-center.md)
  proposes separate OpenCode and Loom inventories, direct child discovery,
  dispatch and tool timing, and work ledgers across sessions. Its
  [standalone prototype](prototypes/loom-command-center.html) uses synthetic
  data. DS-004 and the installed dashboard remain unchanged.
- [DS-004: Reading the journal](design-spec/ds-004-loom-ltd-journal.md#reading-the-journal)
  follows BR-010 at `450a3c77` and ARS-025 at `1836c658`: newest first
  across pages instead of oldest first. **Show older activity** preserves
  the browsing range while access is rechecked. Calls stay at their starts;
  focus follows moved finishes and has a destination even on a final page
  with no new row.
- [DS-004 directory disclosures](design-spec/ds-004-loom-ltd-journal.md#directory-disclosures)
  replace visit numbers with recognizable names and full paths only for
  admitted groups with established, permitted directories in the local rail.
  [SC-008](scenarios/sc-008-find-unplanned-session.md) compares worktrees
  by keyboard, pointer and touch without widening discovery or history access.

## 2026-12-22

- [DS-004](design-spec/ds-004-loom-ltd-journal.md) "Layout" now quotes the same scope line as the rail (the "First milestone" text) instead of the earlier "other open instances aren't included" line. No new design decision.
- Clarified [DS-004’s first milestone](design-spec/ds-004-loom-ltd-journal.md#first-milestone-finding-a-session-versus-reading-its-history),
  [SC-008](scenarios/sc-008-find-unplanned-session.md) and their indexes
  against ARD-022 decisions 1–5 and ARS-025 §2 at `7ff3ca32`. Discovery
  widens, reading does not. Preserve selection and the exact return when
  history is unavailable here, without a retry or a claim of no activity.

- Updated [DS-004](design-spec/ds-004-loom-ltd-journal.md#directory-disclosures),
  [US-008](user-stories/us-008-find-session.md), [SC-008](scenarios/sc-008-find-unplanned-session.md)
  and their indexes for BR-010 and extended BR-011 D-1 at `136370cd`.
  One local list across eligible projects replaces project-first selection.
  First occurrence orders each page's directory groups; supplied order
  remains within groups, not across interleaved roots. Distinct neutral
  labels grant no path access. Added exact focus recovery and resize cases.

## 2026-12-21

- Updated [DS-004](design-spec/ds-004-loom-ltd-journal.md#compact-retained-calls)
  and its [index](design-spec/index.md). Replace separate retained rows
  for selected exact pairs with one call and two evidence targets. Preserve
  Part A as the earlier presentation. Distinguish receipt-backed skill
  names from requested subagent names under the separate `05bdcade` exception.

## 2026-12-18

- Aligned [DS-004 witness eligibility](design-spec/ds-004-loom-ltd-journal.md#when-a-session-moves-or-is-replaced),
  its [index](design-spec/index.md) and [SC-011](scenarios/sc-011-recover-journal-access.md)
  with [BR-013](../requirements/requirements/learning-retrospectives/br-013-separate-session-generations.md).
  With tracking off, eligible local activity stays readable without verified
  attribution, but moved family targets stay unlinked. Tracking-on rules remain unchanged.

- Clarified [instance-only navigation and exact return](design-spec/ds-004-loom-ltd-journal.md#instance-only-family-navigation-o3)
  in DS-004, its [index](design-spec/index.md) and [SC-011](scenarios/sc-011-recover-journal-access.md).
  Untimed witness links stay in Timeline. Accepted subject unavailability
  still clears the title; an interrupted return does not.

- Updated [DS-004](design-spec/ds-004-loom-ltd-journal.md) and its
  [index](design-spec/index.md) for best-effort tracking (`b5ac80ef`),
  fixed coverage and separate A0, A1 and B presentations. Keep update
  order throughout rather than expose a hidden threshold by switching.
  Revised [paging](scenarios/sc-008-find-unplanned-session.md),
  [unlinked older calls](scenarios/sc-009-inspect-parallel-assignments.md),
  [detected replacements](scenarios/sc-011-recover-journal-access.md)
  and [provisional figures](scenarios/sc-012-check-family-activity.md).

- Separated [Part A call and coverage wording](design-spec/ds-004-loom-ltd-journal.md#isolated-part-a--calls-without-recipients)
  from the later recipient presentation in DS-004 and its
  [index](design-spec/index.md). Existing child navigation stays until the
  replacement path is usable.

- Reconciled [DS-004](design-spec/ds-004-loom-ltd-journal.md) with Family A,
  Dispatch A and Identity B (`9d6784a9`) and the root-order decision.
  Updated the [specification](design-spec/index.md) and [scenario](scenarios/index.md)
  indexes, [refresh](scenarios/sc-008-find-unplanned-session.md),
  [reported recipients](scenarios/sc-009-inspect-parallel-assignments.md),
  [Session replacement](scenarios/sc-011-recover-journal-access.md) and
  [subtotals versus unavailable figures](scenarios/sc-012-check-family-activity.md).

- After operator feedback on `168b104d`, [DS-004](design-spec/ds-004-loom-ltd-journal.md)
  replaces duplicate child lists with immediate-parent Timeline navigation
  and separate counts with inclusive recorded activity, including team.
  Historical slices are not evidence for the amendment. Updated the
  [design](index.md) and [specification](design-spec/index.md) indexes.
- Revised [finding work](user-stories/us-008-find-session.md),
  [unplanned work](scenarios/sc-008-find-unplanned-session.md) and
  [repeated assignments](scenarios/sc-009-inspect-parallel-assignments.md).
  Added [family activity](user-stories/us-011-understand-family-activity.md)
  and [checking totals](scenarios/sc-012-check-family-activity.md) to the
  [story](user-stories/index.md) and [scenario](scenarios/index.md) indexes.

## 2026-12-17

- Corrected [late title changes in DS-004](design-spec/ds-004-loom-ltd-journal.md#session-titles-and-lookalikes)
  and its [index entry](design-spec/index.md). Leaving a view cancels its
  navigation effects, not a completed title observation. For each Session,
  request send order decides which accepted name or missing title to show.
  The recovery and Skill-load records passages now make that distinction.

- [Session titles and lookalikes (DS-004)](design-spec/ds-004-loom-ltd-journal.md#session-titles-and-lookalikes)
  replaces numbered Session names with exact eligible native titles or
  **Title unavailable** (operator decision `caeaf386`). The design separates
  list position from identity, keeps the tab title fixed and follows title
  changes across reads and returns. Earlier installed results concern the
  numbered names. The [design index](design-spec/index.md) points to the
  amendment. No change to Session eligibility, family navigation or counts.

- Corrected "Skill-load records in the supporting column" in [DS-004](design-spec/ds-004-loom-ltd-journal.md) after a targeted independent assessment: while a return is still reading the records, focus rests on a visible control and the place does not move (the heading, or an entry when the restored place has scrolled the heading away), and the wait ends if the reader moves focus, scrolls, presses a key or pointer, or navigates; an unchanged reader still lands on the exact link, or on the summary as before. It also says that the page's hold of the reading place covers the Timeline and that a Plan read while the records arrive relies on the engine's scroll anchoring. No requirement, route, wire shape or ADR rule changed.

- Added the staged own-figures **Recorded activity** summary to "Skill-load records in the supporting column" in [DS-004](design-spec/ds-004-loom-ltd-journal.md) and its [index](design-spec/index.md) entry: the Session's own four recorded figures at the top of the Session, with no descendant figure or total, distinct reading, zero, not counted, unavailable, unreadable and unexpected states, and a late answer that holds a visible Timeline entry or Plan task and leaves a reader still above them where they were. The earlier engine-anchoring-only Plan result is kept as the e8e28e9 baseline. No requirement, route, wire shape or ADR rule changed; the descendant column and subtotal wording of the family amendment are not built.

## 2026-12-16

- Corrected "Skill-load records in the supporting column" in [DS-004](design-spec/ds-004-loom-ltd-journal.md) after an independent assessment: a child's link in the records has its own identity and a return focuses it after the records are read again (the summary when it is gone or the disclosure is closed, nothing if the reader has moved on); one polite live status outside the disclosure announces reading, success and failure; leaving for the Sessions list retires the records; the evidence bullet no longer carries review status. No requirement, route, wire shape or ADR rule changed.

- Added "Skill-load records in the supporting column" to [DS-004](design-spec/ds-004-loom-ltd-journal.md) and updated its index entry, the "Fourth slice" note on skill counts, the supporting-column layout statement and the [README](/README.md): the page shows [ARS-020](/docs/architecture/spec/ars-020-session-skill-load-statistics.md)'s recorded skill-load counts for the selected Session and its eligible direct child Sessions, nested, with separate breakdowns by skill, agent and recorded work; zero, not counted and uncounted stay different; no total, dispatch, duration or file-edit number is shown. Built locally; not independently reviewed, not installed, not activated. No requirement, route, wire shape or ADR rule changed.

- Added a note to the "Fourth slice" of [DS-004](design-spec/ds-004-loom-ltd-journal.md) for the next page increment: the Team panel stays unbuilt, a backend for recorded skill-load counts now exists ([ARS-020](/docs/architecture/spec/ars-020-session-skill-load-statistics.md)), and the page must show its fixed wording (a count is not proof of application; not counted is never 0). Dispatch counts, target agents, durations and file edits have no source. No accepted design changed.

- Extended the "Focus after an ordinary Back or Forward" rule in the visual fidelity section of [DS-004](design-spec/ds-004-loom-ltd-journal.md) after independent assessment `2e7c2ee9`: a deep Plan without task details focuses a task, and a Plan place is kept as the task at the top of the viewport. No requirement changed.

- Corrected the "Second slice" focus sentence and added a "Focus after an ordinary Back or Forward" rule to the visual fidelity section of [DS-004](design-spec/ds-004-loom-ltd-journal.md): with the restored place deep and the heading off screen, focus goes to a visible entry instead of the heading. ADR-005's historical sentence that an ordinary Forward focuses the heading is not rewritten here. No requirement changed.

- Corrected the "Visual fidelity correction" section of [DS-004](design-spec/ds-004-loom-ltd-journal.md) after independent assessment `b60c280a`: whether Coverage and limitations is open belongs to its history entry (a fresh Session starts closed; Back, Forward and a view switch restore what that entry had), and the section's blanket claim that all earlier behavior is unchanged now names that one state. No requirement or ADR wording changed.

- Added "Visual fidelity correction: journal, supporting column and coverage" to [DS-004](design-spec/ds-004-loom-ltd-journal.md) and updated its index entry and the "Fourth slice" list of what was not built: the page restores the study's composition (journal with time, portrait and thread, and a supporting column of agents in loaded entries and Related Actions) and puts the unchanged ADR-007 section 5 note, with ADR-008's passage, in a Coverage and limitations disclosure beside a concise visible qualification. No requirement, route, wire shape, eligibility rule or ADR wording changed; the team selection, overlap strip, grouping and Session intent remain unbuilt.

- Updated the "Fourth slice" of [DS-004](design-spec/ds-004-loom-ltd-journal.md) and its index entry after the independent controlled installed review (E2E-003, assessment `8b81450e`): the slice passed at 1280 px and 320 CSS px with doubled text, is integrated into the local line and is not activated; the "Second slice" and the ADR-008 passage now describe the page as it is integrated. The description of what a reader sees is unchanged. Genuine-work acceptance (M4) and assistive-technology review stay open.

- Reconciled the "Fourth slice" of [DS-004](design-spec/ds-004-loom-ltd-journal.md) and its index entry with the assembled local candidate: the slice is built and assembled locally, the installed review (E2E-003) is pending and it is not activated; the "Second slice" says its journal wording is the fallback now, and the ADR-008 passage is described as carried by the assembled local page, not an installed one. The slice's own description of what a reader sees is unchanged.

- Reconciled the "Third slice" of [DS-004](design-spec/ds-004-loom-ltd-journal.md) and its index entry after the independent controlled installed review (E2E-002, assessment `f0eddd16`): the slice passed at 1280 px and 320 px with doubled text and is not activated; the "Next" paragraph no longer says the review is outstanding.

- Updated the "Third slice" of [DS-004](design-spec/ds-004-loom-ltd-journal.md) after the installed review of the Plan view: the expanded task details of each open Plan come back on Back and Forward for the same revision only, report times are labelled as recorded by Loom (the Timeline keeps its instance wording), and the slice status says it has not yet passed the installed review. Updated the index entry.

- Added "Third slice: Related Actions and Plan view" to [DS-004](design-spec/ds-004-loom-ltd-journal.md): what the page now shows and does for Plans and what is not built, and that it is checked locally but not installed-reviewed or activated. "Plan · what was intended" gained the concrete Related Actions, task detail and last-report content that [ADR-006](../architecture/decisions/adr-006-session-action-associations-and-plans.md) releases. "Entry and access" now uses the design owner's scope wording (a participating local scope, fresh reads of retained history, partial coverage shown as such); the one-instance scope note moved to the first-slice notes. Updated the index entry.

- Added "Assignment evidence on the local site (ADR-008)" to [DS-004](design-spec/ds-004-loom-ltd-journal.md) and pointers in its Assignments passage, its "Next" paragraph and its references, and updated its index entry: the local site shows no Dispatch prompt, Subagent return or launch receipt and no assignment label, and the coverage note is to gain one fixed passage. The intended Assignments design is unchanged. The passage is proposed for the page's next change and is not on the shipped page. BR-010's assignment criteria and the M4 drill-down stay unmet; none is waived.

- Reconciled the status of the "Second slice" of [DS-004](design-spec/ds-004-loom-ltd-journal.md) and its index entry: it passed the independent installed review E2E-001 (`46c372b5`) at 1280 px and 320 px with doubled text and is integrated locally, not activated. Added "What a reader can do now" and the triggers for M2 (Plan view) and M3 (evidence and assignment drill-down); neither is built.

- Clarified in the "Second slice" of [DS-004](design-spec/ds-004-loom-ltd-journal.md) that the invoking link is focused only on a genuine return from the journal it opened; arriving from the list or by Forward, even after an earlier named return, is ordinary traversal that keeps the reader's place.

- Updated the "Second slice" of [DS-004](design-spec/ds-004-loom-ltd-journal.md) after the second installed review: a return restores all of an equal-time group that was split across pages, and the reading position (the entry at the top of the viewport) is restored on Back, Forward and named return separately from focus; the "scroll position is not restored" limit now applies only to the Session list.

- Updated the "Second slice" of [DS-004](design-spec/ds-004-loom-ltd-journal.md) after the installed follow-up review: later activity over a range that changed while reading is the changed view (never a shorter page), and Back, Forward and a named return bring back the whole range read, re-read and rechecked, with the invoking link focused.

- Updated the "Second slice: Session journal" of [DS-004](design-spec/ds-004-loom-ltd-journal.md) after the first independent review: entries are ordered by recorded time oldest first, equal recorded times are marked "Relative order unknown" and kept together (also across a page), a clock set-back never splits a date, and a Parent or Child link appears only while the linked Session's own journal verifies.

## 2026-12-15

- Added a "Second slice: Session journal" section to the [DS-004 engineering journal](design-spec/ds-004-loom-ltd-journal.md) and marked the first slice's Session panel as superseded for opening a Session: the page now shows a dated journal of the activity the serving instance recorded and verified (fixed kind, recorded time, configured agent, observed or reported), Parent and Child Session links with a named return, later-activity paging and honest empty and unavailable states. Implemented locally; independent and installed review pending. Plan, evidence, team, overlap strip and portraits remain unbuilt.

- Added the [Loom Ltd. visual language](../../DESIGN.md), the approved fictional HTML study (`prototypes/loom-ltd.html`), the [engineering journal experience (DS-004)](design-spec/ds-004-loom-ltd-journal.md), [stories US-008–010](user-stories/index.md) and [scenarios SC-008–011](scenarios/index.md), and indexed them. Pairing is withdrawn: DS-004 and SC-008/011 start at the Session list, and DS-004 states what the first installed slice (the neutral Session list) delivers and does not.

- Updated the [DS-004 first installed slice](design-spec/ds-004-loom-ltd-journal.md) to record the passed independent installed-browser review of the neutral Session list at `bf51efc`, with its limits (no assistive-technology or WCAG certification, no Timeline, Plan, evidence, other instances or grouping). No design change.

## 2026-12-12

- Qualified the 2.4.2 historical host statements in DS-003 against the integrated 2.5.1 host gate and separate 2.4.2 SDK; no new experience qualification.

- Aligned [DS-003](/docs/design/design-spec/ds-003-semantic-knowledge-interfaces.md) proposed states with the scoped exclusion and unknown-applicability controls; design acceptance remains open.

## 2026-11-30

- D02.3: targeted [C02 M01–M03](https://github.com/bateau84/loom/issues/227#issuecomment-7291636676) reconciliation of [DS-003](/docs/design/design-spec/ds-003-semantic-knowledge-interfaces.md) against [A02.5 ARS-018](https://github.com/bateau84/loom/blob/2acad13752f4df3a09e5d7add831f51ea1c652d9/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) and [architectural handoff](https://github.com/bateau84/loom/pull/270#issuecomment-7292087743) at 2acad13 (#271). Durable authorized owner resolution in ordinary sparse recording; current-host foreground potentially interactive discovery including default scope and final check versus future non-prompting H2; separate typed read actions and recording references with standalone acknowledgement/original origins, fresh related-work selection and safe invalidation. Update representative conformance controls; preserve H1 unavailable, accepted experience, attention refinements, delivery eligibility, staging proposal and all full acceptance obligations. Targeted C02.1 review pending; no research, implementation, scope/authority expansion or merge.

- D02.2: reconciled [DS-003](/docs/design/design-spec/ds-003-semantic-knowledge-interfaces.md) with [A02.4 ARS-018](https://github.com/bateau84/loom/blob/3d13e0b0de43e1c5be96c6fed667a9f7d9e8ae32/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) and [ARS-019](https://github.com/bateau84/loom/blob/3d13e0b0de43e1c5be96c6fed667a9f7d9e8ae32/docs/architecture/spec/ars-019-independent-permission-admission.md) at 3d13e0b (#271), [final handoff](https://github.com/bateau84/loom/pull/270#issuecomment-7290584124) and [approved attention refinements](https://github.com/bateau84/loom/issues/227#issuecomment-7290942368). HTML unavailable after H1 transport evidence; format-independent recipient/use/provider/retention eligibility; exact positive grouping vs H2 absent mixed admission; historical consultation vs new disclosure; retained-knowledge intermediate still proposed. Decision-first conversation/review, consequential changes and unresolved findings, qualified named inspection, existing question routing and decision-comprehension effort within J1/J2/J5. Full accepted obligations and outstanding qualifications retained; combined independent review pending. No implementation, requirements/policy, new subsystem, research or merge.

- D02.1: reconciled [DS-003](/docs/design/design-spec/ds-003-semantic-knowledge-interfaces.md) with [ARS-018 at e80f2ac](https://github.com/bateau84/loom/blob/e80f2acea09379693aebfd52dfb7da929a056bab/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) (#271) and the [A02.1 handoff](https://github.com/bateau84/loom/pull/270#issuecomment-7279494864). Conditional H1 native same-Session report delivery and equivalent text/named further reads; exact public operation mapping and ephemeral recipient-bound handle recovery; optional sparse enrichment with owner qualification and compatible producer gate; coherent bounded admission and actual prompt versus assertion measurement; target-client, retention/recipient, host truncation, accessibility and actual QS-001/002 trial design. Practical wide-corpus usefulness and H1 remain unqualified; combined independent review pending. No production behavior, requirements, policy or merge.

- D02: proposed [DS-003](/docs/design/design-spec/ds-003-semantic-knowledge-interfaces.md), detailing conversation-first human/agent knowledge discovery, supported report opening, ordinary recording, shared semantic information, targeted expansion/inspection, recovery, accessibility and actual consumer validation. Based on integrated #265/#266/#269/#268 at 9e7729a4; A02 reconciliation and independent review pending. No production behavior, new requirements or policy changes.

- D01.1: reconciled [DS-002](/docs/design/design-spec/ds-002-semantic-knowledge-experience.md), [SC-001](/docs/design/scenarios/sc-001-diagnosis-evolution.md), [SC-002](/docs/design/scenarios/sc-002-fresh-session-continuation.md), [SC-003](/docs/design/scenarios/sc-003-review-corrected-finding.md), [SC-005](/docs/design/scenarios/sc-005-applicable-decisions-obligations.md) and [SC-006](/docs/design/scenarios/sc-006-incomplete-restricted-evidence.md) with [A01.1 ARD-019 at 363ba460](https://github.com/bateau84/loom/blob/363ba460fb6ce631a38ae8d7abfedcd0501c30d6/docs/architecture/design/ard-019-semantic-engineering-knowledge.md): ordinary authored decision foundation and missing-judgment basis (C01 MAJOR-01), independent common-subject/document associations (MAJOR-02), permission-first discovery and fresh A/B/C recovery (MAJOR-03). Story goals, other scenarios, R06.1 boundaries, requirements and OKF validation remain unchanged. Proposed for targeted combined re-review; no delivered capability or accepted architecture claim.
- C01 MINOR-01: removed the non-indexed semantic engineering index reference from [DS-002](/docs/design/design-spec/ds-002-semantic-knowledge-experience.md); direct S01 concept links and merged PR references remain. No substantive design or validation change.
- Incorporated the successful [R06.1 installed qualification](https://github.com/bateau84/loom/actions/runs/46400356308/job/141784919687) in [DS-002](/docs/design/design-spec/ds-002-semantic-knowledge-experience.md), [SC-002](/docs/design/scenarios/sc-002-fresh-session-continuation.md) and [SC-006](/docs/design/scenarios/sc-006-incomplete-restricted-evidence.md). Native search/read are complementary discovery with coverage, representation and authority limits. No new backend prerequisite or requirement.
- Added [DS-002](/docs/design/design-spec/ds-002-semantic-knowledge-experience.md) and [US-001–007](/docs/design/user-stories/index.md), [SC-001–007](/docs/design/scenarios/index.md) mapped from R04. Reconciled accepted S01, QS-001/002 consumer witnesses and A01 dependencies. Updated design inventories; no requirements, profile, runtime, learning or architecture changes and no delivered usability/accessibility claim.

## 2026-11-28

- Added DS-001 for the ordinary Session foundation, trajectory, conclusions, retained learning and separate audit experience.

## 2026-11-27

- Established the [product design bundle](/docs/design/index.md) as part of the documentation reorganization.
- Added navigation for future standalone concepts; no substantive concepts were extracted or authored.
