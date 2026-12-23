---
type: Behavioral Requirement
title: BR-010 — Navigate layered engineering history
description: Shared progressive navigation for humans and agents over authoritative engineering evidence.
tags: [learning, history, navigation, dashboard, requirements]
timestamp: 2026-12-23T00:00:00Z
---

# BR-010 — Navigate layered engineering history

**Priority:** Must. **Status:** Accepted product direction from the operator's
#227 assignment; implementation and qualification are incremental, not claimed
complete by this requirement.

**Statement:** An authorized human or agent shall be able to start with a known
Action, Session or established objective, understand the overall shape and
coverage of its engineering history, and selectively inspect related work and
permitted originals without first enumerating every child Session or record.

**Acceptance criteria:**

- Offer distinct intent/overview, execution/decisions, assessment/outcome and
  exact-original views over shared source identities, relationships and coverage.
  Original evidence can be reached directly from any applicable view.
- Preserve historical Plan and WorkRef meaning. Show current intended work,
  recorded actual work, changes and unplanned work without making a completed
  node an independently verified outcome.
- With no Plan, provide a useful structure from observed records, Sessions and
  established relationships. Do not invent a Plan, objective boundary, assignment
  or execution attempt. Proposed analytical groupings stay distinguishable.
- Keep observations, authored claims/relationships and analytical interpretations
  separate. Preserve uncertainties, contradictory evidence, partial rechecks and
  unavailable originals, including in the overview.
- Use one underlying projection for structured agent reads, the readable document
  and the human dashboard. Presentation may differ; identities, qualifications
  and coverage agree for equivalent authorized scopes.
- Let the consumer expand coherent branches and follow stable scoped references.
  Explicitly distinguish bounded representative content, complete authorized
  aggregates and genuinely unknown measurements. Exhaustive traversal remains
  available but is not the normal prerequisite for an overview.
- Apply existing source, location, recipient, disclosure and retention restrictions
  to labels, counts, edges, previews, cursors and all output formats. References
  are not retrieval or transfer authority.
- Distinguish a live navigational read from an immutable retrospective selection.
  Existing complete Stage 3 batches retain their meaning; later freezing must
  preserve exact membership, versions, permitted views, basis and gaps.

**Verification semantics:** Compare planned and unplanned forms of the same
controlled engineering trajectory. An unfamiliar investigator must identify the
failure, rerun, correction and partial/full verification branches through
supported interfaces. Compare agent/document/dashboard identities and coverage,
deny protected sources at each applicable boundary and retain the explicit
missing-native-source qualifications. A first ledger-navigation increment can
satisfy a bounded subset only when the remaining owner dependencies are named.

## Installed Session timeline increment

On the read-only localhost [website](br-011-local-history-startup.md), let the
operator find current and past Sessions without record IDs across every
project in the serving OpenCode process's verified database, even when
the project no longer has a running Loom instance. Do not combine separate
databases or profiles, or admit Sessions placed in isolated OpenCode
workspaces. Database membership alone grants no access. Offer all and only
independently admitted Sessions established as top-level, including archived
and unplanned Sessions that meet that rule. A fork is not a child of the
Session it was forked from; list it independently if it qualifies as
top-level. A missing or unreadable parent is not evidence that a Session is
top-level.

Group these roots in expandable sections in the left menu by each Session's
own established working directory, not the listener's launch directory,
project location or parent Session. In the authorized local site's left
menu, show each known admitted group's working directory name. The label
may show the full path when it fits. When shortened, reveal the full path
in a tooltip on hover and make it equally available by keyboard and touch.
Keep groups distinct even when names coincide. This exception covers only
that group display. It grants no wider access or permission to expose paths
on unrelated routes, in addresses, in storage or in logs.
Use **Unknown working directory**
when an admitted root lacks usable directory evidence, never to bypass
admission. Opening a root selects that Session for the Timeline and
[recorded statistics](br-012-session-statistics-by-scope.md). Grouping
does not change family membership, counts or evidence access.

**Specification choice:** On each bounded page, show one section per group
in order of first appearance among the supplied roots. Preserve their
relative order within each group. A group can recur on another page;
do not imply global sorting or completeness from one page.

An eligible native child is discoverable through its immediate parent’s
Timeline, never a header list, project-list row or shortcut from a more distant
ancestor. This applies again on each child’s page. Use OpenCode’s established
creation-time family relationship, not a fork, matching title, Action,
nearby event or inferred assignment. Preserve the existing B1 rule: the
relationship must be established and both journals must independently be
eligible under the applicable read. An empty but eligible journal remains
browsable; the existing journal eligibility ceiling still applies. An eligible
link does not depend on whether its target contributes to a statistics
subtotal. Discovery through a branch can stop at a missing, out-of-scope or
otherwise ineligible ancestor; neither promote its descendants nor bridge
around it or disclose the gap’s protected details. Where browsing is bounded
or unavailable, do not present an unestablished list as exhaustive or claim
that there are no children. Preserve separately admitted reads.

**Immediate family limit (Family A).** Count raw immediate child rows in the
project before eligibility filtering. Up to and including 2,000, offer all
eligible children on a successful read, across pages as needed. Above 2,000,
withhold that parent's child links and family notes as a whole, not just
the excess. Entire branches can become unreachable. Do not restore them via
dispatch links, the menu or a distant ancestor. Keep independently eligible
events and own figures. Combined figures (BR-012)
depending on this read become unavailable. Hidden rows may affect availability
at this limit, but never disclose their identities, counts, the reason for
withholding or a distinct threshold signal.

**Dispatch in the Timeline.** Show each evidenced dispatch among the caller's
other tool calls at its evidenced call time. Preserve uncertain order; a
finish time alone dates only the finish. Matching tool entries, receipts and
later outcomes do not add calls. Repeated calls to one Session remain
distinct, including failed attempts. Reuse does not change the creation parent. Keep child
journals separate from the caller's events.

**Reported recipient (Dispatch A, amended).** For historical and new
persisted subagent calls, link the exact eligible retained call to its
**Reported recipient** only on a reliable match to the native report and
an independently eligible immediate creation child under B1 and Family A.
Keep the read-only, in-engine check of that persisted report (`session_part`)
and the parent and fork evidence. No prompt or result text may pass to
Loom through this check.

At dispatch finish, retain the reported child's private fingerprint for
that call when supported, under OC-003. On a later read, use a compatible
match with the exact report and current eligible child to offer the link,
subject to BR-013's best-effort qualification. Do not substitute the
current holder of a reported identifier for the child at finish. Without
reliable occurrence evidence, including for older calls lacking a fingerprint,
keep the tool activity and independently supported family navigation only.
Never manufacture a historical finish observation. A known mismatch bars
the recipient link even if the identifier, parent and title still match.
This label reports what the call named, not actual delivery, execution,
completion, assignment text or return. Missing, ambiguous, conflicting or
ineligible evidence leaves the call unbound without disclosing the reason.
An exact match for one call cannot bind another.

**Specification choice:** For each independently browsable immediate child without such a
link, provide one family-only link within the Timeline. Place it by proven
creation time as creation, otherwise mark its placement unknown apart from
dated events. Never infer dispatch or target from title, agent, nearby call,
first activity or last update. This applies after restart as well as live.

From a Session, show the operator what the work aimed to
accomplish, any associated Plans and tasks, what was assigned and to whom,
and how work was carried out: who acted, the tools, calls and methods they
used, decisions, failed attempts, corrections and verification. Make eligible
retained history as well as eligible current work available automatically,
without pairing or manual publication. A Session need not have run in the
serving process to be readable from an independently eligible retained
source. Provide selective drill-down to the relevant records and permitted
originals, and return to the same Session and context. Omit the primary chat
transcript from the website, not separately eligible engineering context.
Show the actual dispatch prompt and subagent return only when each is
authorized and tied to that exact call; otherwise distinguish a supported
summary, observation or report from an unavailable exact value. A family link
or launch receipt is not proof of delivery, effective instructions, execution
or completion. Show eligible methods and evidence without borrowing another
caller's permissions. Where a source is missing, restricted, changed or
cannot establish attribution, qualify coverage without exposing protected
contents or their existence, subject only to Family A's accepted effect
on availability. Do not imply that unrecorded or unavailable work
did not occur. Beyond the reported-recipient check and OC-003's private
fingerprint and requested-name exceptions, no new access, capture, retention or disclosure is
authorized. Make the sequence readable
without assembling raw conversations or running separate tool requests.
Show comparable Session Timeline events newest first, starting with the
latest eligible activity on the first ordinary page, not merely reversing
each page. Continue toward older activity across the same unchanged
selection without omissions or repeats. Keep ties together in stable
display order without implying unsupported precedence. Keep incomparable
or undated items reachable and clearly apart from established chronology.
Apply the same rule to dated child creation notes. Reading and keyboard
order follow the displayed sequence. Exact links and keyboard returns
still reach the same occurrence or phase across pages and regrouping,
not the item now occupying its old position, while it remains available.
This changes neither Plan order, statistics, evidence eligibility nor capture.
The Timeline has one placement exception for exact tool pairs below.
Proximity alone establishes neither overlap nor causation. Preserve native
dispatch and its observation hooks; a child relationship alone proves neither
the assignment text nor successful execution.

**Compact tool calls.** In the Session Timeline, show one compact call at
the start's position instead of two full entries when both phases are in
view and permitted evidence uniquely pairs them to the same invocation
in that Session. Keep both phase times, attribution, finish status and
individually usable evidence handles and return targets. A finish shown
with its start can be newer than entries above it. Keep intervening
events, receipts and family notes in their own positions. Never move a
start to a known finish time or invent order for unknown times.

Judge uniqueness across the eligible evidence, not just the visible page.
Keep unmatched, ambiguous or conflicting phases separate at their own
positions. If only one phase is loaded or selected, show that phase;
regroup when both qualify without losing or duplicating either. Grouping
changes presentation only: two journal entries remain two for entry and
acting-agent counts, one finished call counts once, and a family note is
not an entry. Keep BR-012 statistics independent of the displayed groups.

**Call labels.** Show the skill name or requested subagent identifier on
the relevant call when permitted evidence establishes that value for that
invocation. Identify a request as such, not a successful load, acting
agent, actual recipient or delivery. A label never supplies a child link
or replaces a family note; Dispatch A governs reported links independently.
For past skill calls, use a permitted load receipt only when its association
is unique and supported, never just the nearest or only visible receipt.
Use existing recorded skill evidence only; capture no new skill identifier.

For new dispatches, save the reliably observed requested subagent name
under OC-003's bounded exception. On authorized Timeline reads, including
after restart, distinguish the recorded caller from the requested role:
“General requested Reviewer” when both are established. Never substitute
the requested role for an unknown caller. Do not reconstruct historical
requests from children, reports or current configuration. Without a
supported name keep the generic tool activity and any independent receipt;
absence does not mean nobody was requested. Witness limits still apply.

Use one programmatically readable EngineeringHistory for the website and future
consumers, with selective expansion. From relevant entries, let the reader
inspect permitted conversations, records, skill loads, tool activity, observations
and available originals, then return to the selected context. Distinguish
excerpts from originals and unavailable evidence from negative findings.
Identify denial separately only where disclosure permits. Apply OC-003 to each
read; do not salvage a denied scope by silently dropping contributors.

When an associated Plan is readable, offer distinct Timeline and Plan views
with keyboard switching in both directions without changing the selected
Session. Show intended work by Plan structure and status, identifying its
Action and revision. Keep historical attribution under BR-002. No Plan editing
or creation. A Session read never authorizes a linked Action or Plan.

For each separately readable associated Plan, show its existing name
verbatim, identify the owning Action and the saved Plan revision, and use the
stored names of its tasks verbatim. If the Plan is named by its Action, use
the Action's existing title as the Plan name in that context. Let the reader
expand that Plan's saved intended work and descriptions without changing the
Session or mixing revisions. Show ordinary eligible saved planning
information as written, including an intended outcome, planning context and
acceptance criteria when present and eligible. Where no description is
saved, do not invent one or substitute other records. Plan names and their
disclosures are available on the next eligible read; no specially written
labels, re-save, per-Plan publish or approval step. Expansion changes
presentation, not disclosure authority. This applies to ordinary Plan content
in the read-only local-site audience, not to primary chat, raw native
originals, protected or enriched material, or unrelated records. A field or
value independently identified as restricted remains restricted when reused
in a Plan or Action. Preserve separate
contributor eligibility and the existing withholding and redisplay rules.

Keep every evidenced, reader-visible Session–Action association, including
Actions without a visible Plan. Let the reader choose among all separately
authorized associated Plans with their Action context; never pick an arbitrary
default or merge Plans. Timeline covers all in-scope Session work regardless
of that choice, including work without an Action or Plan.

**Specification choice:** Recognize direct ties such as a current selection,
authored Action ledger activity or attributable Plan save. Neither shared
titles nor proximity establish a tie. A save establishes authorship, not
execution. Show current intent separately from work at its recorded revision.
Without a readable match, keep the independently permitted timeline usable.
Do not expose protected associations through switch availability, labels or
counts, or assert that no Plan exists when availability is unknown.

**Earlier bounded first step:** The first catalog slice listed the Sessions of
one OpenCode instance's own scope to the local host using neutral names and
“History isn't available”. It covered only part of choosing a Session, not the
timeline, other instances or working-directory groups. The operator withdrew
pairing (`a47d738d`; local programs could read the same eligible representation).
That slice released no history, title or path. Its neutral names are historical,
not a fallback or a restriction on the [current title rule](#session-titles).

**Increment verification:** An independent reviewer uses the ordinary installed
plugin in a desktop browser. Demonstrate genuine planned and unplanned work,
including work without an Action. With visible keyboard focus, navigate from
working-directory group to Session, follow a native assignment into child evidence, inspect
an original and return. In one genuine Session with multiple Actions and
multiple visible Plans, choose each Plan by Action and switch back to the
same complete authorized Timeline without changing Session. Compare the
account of failure, correction and verification with actual sources and the
equivalent programmatic reads. Controlled cases can supplement this proof
for ambiguous associations, changed revisions, missing evidence and denied
access; planted examples alone cannot establish readability on genuine work.
The installed multiple-Plan example uses existing names with punctuation and
case, shows the matching name and saved revision, expands actual eligible
saved details independently, and compares with the saved revisions. Include
a missing-description case and a denied or out-of-scope contributor whose
ineligibility can be established from the supported sources. Verify that the
affected disclosure is withheld without leaking restricted text or hints,
both on first read and on redisplay after access changes, while independently
eligible Timeline remains usable. Where an applicable source decision
independently identifies a value as a restricted copy, verify that reusing
the value in a Plan or Action does not make it readable.

Verify exactly 2,000 versus 2,001 raw children, including a hidden row
crossing the limit. Compare against other unavailable reads for revealing
differences. Verify no partial child list, substitute route or lost parent
events above the limit. On both historical and new calls, verify the exact
reported link, then vary the call, fork, parent or generation. Check for
unbound calls and independent family notes, no prompt or result text crossing
the lookup boundary and no new retained receipt beyond the permitted
fingerprint. Verify a supported future link after restart, an older
unbound call with family navigation, missing finish evidence and a delayed
response after a detected replacement. A reported link does not
meet the separate exact assignment proof.

Verify starts A, B followed by B's finish and A's error across a page
boundary: A's error then B's finish before loading the starts; B then A
by descending start time when fully loaded, four accessible
phase records with original times, two finished calls. Select only A's
finish and verify its own position and handle. Introduce a competing
match and verify no ambiguous grouping. Compare uniquely linked and
ambiguous historical skill receipts, a requested role with no reported
link and a reported child with no recorded request. Check labels, load
counts, independent family notes and return to each phase after regrouping.
Traverse actual continuations in current and retained history with a tie
across a boundary and an undated note. Compare the initial page and full
sequence against all eligible times. Follow a repeated child link and
return by keyboard to that exact occurrence. For two admitted directories
with the same name, compare full labels where used and shortened labels'
hover, keyboard and touch disclosures against each group's own path.
Check that unknowns have no guessed path, excluded groups stay absent
and no path is newly exposed outside that display.
Compare a new failed dispatch by General requesting Reviewer before and
after restart with an older call to the same child lacking a recorded
request. Only the new call names Reviewer as requested; neither request
evidence nor failure establishes a recipient or changes the acting agent.

Compare current and retained Timelines with permitted history: two calls to
one child separated by another tool, a failed call, an unbound call and a
family-only child with unknown creation time. Check order across pages and
return to the exact invoking entry. With more than 50 eligible children,
check every page for menu or header links and silent cutoff. A qualified
bounded view cannot prove full discovery or an exact call binding.

Check a page supplied as A1, B1, A2: expanding A reveals A1 then A2, and
B reveals B1. Check a continuation containing A3, two similarly named
directories, an unknown directory and identically titled roots. Open each
root and compare its Timeline and family figures with its own eligible
evidence. Missing figures remain unavailable, not zero.

Verify family browsing separately from exact assignment evidence. From the
Session list, open an eligible top-level Session, follow two immediate-child
links in succession, then return through the named controls and with browser
Back. Each return restores the invoking context and visible keyboard focus;
if a fresh read no longer offers the link, focus a visible surviving control
in that context rather than redisplaying the link. Check that an eligible
archived root and an eligible fork are independently reachable, and that a
child does not appear in the Session list. In controlled cases, make one child
empty but eligible, another browsable but uncounted, and another ineligible
under the journal ceiling with a descendant of its own. The first two remain
browsable; the last branch is not bridged or promoted. Check the same
no-bridge rule for missing and cross-scope parents. Inspect visible and
serialized results for protected hints, including through coverage and
continuations. A family link does not satisfy the exact assignment check.

In the ordinary installed browser and on the shared permitted read, follow a
genuine operator-selected past Session produced through normal OpenCode work
before the serving instance started (or ended in a previous process; a fresh
read after restart, no stale handles or manufactured rows). Show a real goal,
a saved Plan, task and revision, and a useful work trail to an actual
permitted method or tool call and its underlying ordinary evidence; compare
with authorized retained sources. Exercise earlier work against a changed or
current revision, reported against observed results, two independently
expandable Plans on a genuine multi-Action Session, and genuine unplanned work
with a failure, correction and verification. Where the exact assignment path
is eligible, follow the call into child evidence, inspect an eligible original
and return with context and focus; test reuse or a delayed return so that a
family link, receipt or status cannot pass as an exact assignment or success.
Also demonstrate controlled partial, compacted, missing, denied or wrong-scope
sources: no false absence, no protected hints, and independently eligible
history stays available. If the exact assignment or an ordinary original
cannot be supported, mark the affected proof unmet; progress may claim a
named bounded subset only, not parent completion.

This does not complete all #227 or QS-006 qualification, certify accessibility,
run Evaluator, expand semantic capture or confer authoritative disposition.

## Session titles

Where the local site already names a Session, show that Session's exact current
OpenCode title as plain text, but only when the Session is independently eligible
for that read and the title can be established and disclosed for it from OpenCode.
This applies to the existing unpaired loopback audience, including local programs.
A title may contain conversation or dispatch excerpts; being generated or of
unknown origin does not in itself make it ineligible.

- When an eligible Session can still be named but its current title is missing,
  cannot be established, or cannot be disclosed safely and intact, display
  **Title unavailable** without revealing the reason. Do not substitute
  a numbered, derived or last-known title. This fallback does not make an
  ineligible Session or relationship visible.
- This release is for the native title text only. Text inside the title is not
  a separate identifier, path, conversation or dispatch field. Do not disclose
  those fields under this grant, and do not disclose a title field or value
  that is independently restricted. The title grants no access to the Session,
  its relationships or other content. Existing local-access and protected-source
  restrictions still apply.
- A title is not identity: two Sessions with the same title stay distinct, and
  a rename alone does not change the selected Session or break an existing
  reference. The next eligible read reflects the new title. Once a newer read
  establishes a changed or unavailable title, every displayed name for that
  Session must respect that result; an older result must not restore the
  superseded title. A result that only identifies the Session without reading
  its title does not establish a title update. No live rename notifications
  are required.
- The site and equivalent local reads must not add title capture, retention
  or disclosure outside the existing admitted read. This feature must not
  write titles into Loom's records or logs, URLs, application-controlled
  browser history or persistent browser state.

**Title verification:** Compare browser names and equivalent permitted local
reads with the current native titles of independently eligible Sessions.
Include a generated title, an unknown-origin title, and two distinct Sessions
with the same title. Check exact, inert text using a title with punctuation
and markup-like text. Rename an open Session in OpenCode and re-read it:
the same Session and references remain usable with the new title. Exercise a
late older result after a newer rename or unavailable result; it must not
restore the old title. For a missing title and a title unavailable for
disclosure, check the same fixed fallback, no derived substitute and no
reason; an ineligible Session is not revealed by title or fallback. Compare
authorized responses and browser output for extra fields or protected hints,
and check that title text was not written to Loom or to URLs or browser state
by the site.

## Depends on

- [BR-012 — Recorded Session statistics](br-012-session-statistics-by-scope.md)
  governs counts independently of Timeline grouping.

- [Best-effort Session attribution (BR-013)](br-013-separate-session-generations.md).

- [BR-011 — Local read-only access](br-011-local-history-startup.md): the title
  release uses the existing loopback and cross-site access restrictions.

## Derived from

- Operator's 2026-12-23 preview feedback relayed for `983f817`: latest
  first in the Session Timeline; show the known admitted working directory
  name and reveal the full path on hover when shortened. This supersedes
  neutral group labels and the prior ban on that specific display.
  Full labels where space permits and equivalent keyboard and touch
  access implement the same limited disclosure.

- Operator's 2026-12-22 dashboard scope choice A, reported in Loom answer
  `17515586-f513-4155-b7f9-fc8cbeb8cff3`: all projects in one verified
  database, grouped by Session working directory, regardless of launch order.

- Operator's subsequent “yes” on 2026-12-21 to saving just the requested
  subagent name on new dispatches for “General requested Reviewer”
  (follow-up to `ses_d68677babffeRj2mNRP10fT6GG`). This adds only the
  requested-name exception to the earlier display change.

- Operator's 2026-12-21 Timeline screenshot feedback, relayed in specification
  assignment `ses_d68677babffeRj2mNRP10fT6GG`: identify skills and requested
  subagents and save space by grouping starts and finishes. Start placement
  and partial-view behavior specify this presentation change, not a new
  collection permission.

- Operator adjustment `b5ac80ef-1972-43f0-b3fd-b43269626bf3` on the same
  Action permits the reported child's private fingerprint at finish and
  best-effort attribution. Family A is unchanged.

- Operator acceptance of Family A and Dispatch A on 2026-12-18, recorded
  by General as `9d6784a9-cf6b-4d1f-9d34-fb2ee24e82a8` on the Action below.
  These are behavioral targets, not evidence of host support.

- Operator feedback after testing `168b104d` (2026-12-18, Action
  `e3d57090-6332-4e77-9edf-b81ef452a3a5`): children belong in the parent
  Timeline, not the menu or header; dispatch belongs among tool calls.
  This refines the 2026-12-17 parent-only direction and preserves
  [B1 family eligibility](../../../architecture/decisions/adr-007-retained-session-journal-and-entry-evidence.md) (section "Family links (B1)")
  (`6f9cb905-1ac4-4529-8bc1-7b56a01acc9a`).

- Operator's 2026-12-17 choice to release exact current OpenCode titles to the
  existing unpaired loopback audience (“Titles B”), recorded by General on
  Action `e3d57090-6332-4e77-9edf-b81ef452a3a5` in
  `caeaf386-af94-4036-bb21-aa24f9c8f7dc`. This supersedes the interim
  origin restriction `d827effe-4ceb-4cec-a3a5-fd208c9f1f17`, not any
  independent disclosure or retention restriction.
- Operator's 2026-12-15 installed timeline objective, completion criteria and
  Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`: same-Session view switch
  `5ed61997-2eec-48af-9cf4-bb8070f1de2f` and multiple Actions and Plans
  `ea24432b-5b57-49b3-8cee-c7a130255cc9`.
- Operator's direct decisions on the same Action: verbatim, expandable Plans
  `07809f57-e0e8-4c0a-9530-e3e8a3c12e2c` and the site's purpose for the
  operator's own current and past work `79c64835-b98c-4c1f-b826-f0c63d57f39e`,
  with the earlier `26d7a2da`, `564aa279`, `cfd42b2a`, `cbbab647` and
  `a47d738d`; transferred from the specifier's reconciliations
  `dddabd44-54ee-4c14-bf40-a31429b7f009` and
  `f2f8bc8e-3772-4db9-997e-4c10e4e11cd9`, with the restricted-copy
  clarification `fbf8137b-c8b5-428c-8567-02c1a6802912`.

- [Issue #227 — accepted layered engineering history direction](https://github.com/bateau84/loom/issues/227).
- [BR-001 — Preserve execution attribution](br-001-preserve-execution-attribution.md), [BR-002 — Preserve historical work scopes](br-002-preserve-historical-work-scopes.md), [BR-004 — Actual review basis and qualified findings](br-004-preserve-review-basis-and-verdict.md) and [BR-005 — Source evidence and gaps](br-005-expose-source-evidence-and-gaps.md).
- [OC-003 — Protected source and derived-report access](../../obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md).

## Realized by

- [Layered engineering history architecture](../../../architecture/design/ard-008-learning-engineering-history.md), with its explicit first-delivery boundary.
- [QS-006 — Progressive history navigation](../../quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md).
- [Session–Action associations and Plans by Action (ADR-006)](../../../architecture/decisions/adr-006-session-action-associations-and-plans.md), proposed, for the Plan view of the installed increment.
- [Retained Session journal and entry evidence (ADR-007)](../../../architecture/decisions/adr-007-retained-session-journal-and-entry-evidence.md), accepted for implementation and implemented, for retained history, entry evidence and task links; it passed the controlled installed review E2E-003 (assessment `8b81450e`) and is integrated into the local line, not activated. It does not satisfy "inspect an original and return" or "follow a native assignment into child evidence".
