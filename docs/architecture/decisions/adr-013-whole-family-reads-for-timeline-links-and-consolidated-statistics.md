---
type: Architectural Decision
title: ADR-013 — Read each parent's whole child list in one native call per request to establish family membership and creation times for the Timeline and for inclusive statistics
description: "The local site establishes a Session's immediate children with one unpaged native list call per request ({ project, parentID, limit: C + 1 }), which the pinned OpenCode source answers with one SQLite statement, and with no directory filter, cursor or cache. Every row is admitted (real path, ADR-011 placement, B1 journal eligibility) before anything is counted, placed or shown. That gives the Timeline the complete eligible family set with native creation times, paged together with the parent's events, and lets inclusive statistics, team counts included, be walked over eligible descendants at any depth in one Loom snapshot. A family read above a fixed ceiling gets the single unavailable answer. No database column, retention, delay or access change is added. One owner decision is needed: whether that ceiling bit is acceptable."
tags: [architecture, history, dashboard, sessions, statistics, hierarchy, timeline]
timestamp: 2026-12-18T00:00:00Z
---

**Status:** Proposed, second revision. Blocked for implementation on one owner
decision (U1 in "Decision needed"). Not implemented, not reviewed, not
qualified. Loom Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`.

**Authorities.** Requirements amendment `6cae1e8b` (BR-010 and BR-012, branch
`requirements/parent-dispatch-e3d57090`) and design DS-004 at exactly
`8cb7dcb7` (branch `design/parent-dispatch-e3d57090`). Both follow the
operator's test of the published `168b104d`. The earlier DS-004 amendment
`3fec195`, with its header child list and separate counts, is **not** used.
The two commits are siblings on `168b104d`; this branch contains `6cae1e8b`
only, so a DS-004 link below opens an older file, and the citations are to
`8cb7dcb7`.

**Scope.** This decision covers one dependency of the amendment: which
Sessions are a Session's eligible family, when each child was created, and how
inclusive statistics are counted over that family beyond 50 rows. How a
dispatch tool call is identified or bound to a child is decided separately by
another architect. This decision only defines the family set that decision
draws on, and the rule for children it does not bind.

**What changes for earlier records.** This decision supersedes the child-list
and walk mechanics of the unmerged ADR-009 drafts (branch
`arch/adr-009-family-d-investigation-e3d57090`, `6207e92`). Their
impossibility argument, Q1 (`8d6bfc56`) and critic QA `e96de78c` still govern
every cursor-paged read, including the catalog. It also recommends closing
the Option D investigation (owner decision `caeaf386`), because nothing D
offers is still needed.

# Read each parent's whole child list in one native call per request

## Decision

**The family read.** Whenever an answer needs a Session's immediate children,
the dashboard owner makes **one** native call, F:

```text
F(X) = ctx.session.list({ project: <owner project>, parentID: X, limit: C + 1 })
```

The call has no `directory`, no `cursor` and no `order`, and nothing is kept
after the answer. At the OpenCode pins F is a single SQLite statement (see
"Evidence"). If it returns at most C rows, those rows are X's whole set of
children in the project at one instant. If it returns C + 1 rows, X's family
is **over the ceiling**.

Before a row can affect anything that is shown, counted, placed or continued,
it passes, in this order:
1. same project and parent, or the whole read fails;
2. `sessionIsLocal` (real path);
3. ADR-011 placement, in snapshots of at most 50 IDs taken after F;
4. B1 journal eligibility, decided in the answer's one Loom snapshot.

The rows that pass are the **eligible family** E(X). Each is held with its
native `time.created` for the length of the request.

The same read serves three answers:

1. **Family notes in the parent Timeline (BR-010, DS-004 "Dispatch and family
   navigation").** Every eligible immediate child that no call links to
   anywhere in this read gets one **Child Session created** note at its native
   creation time. A child without a comparable creation time gets a
   **Child Session · placement unknown** note in the **Time unknown** group.
   Notes and the parent's events are paged as one sequence, so more than 50
   children are spread over the Timeline pages with no header list and no
   cutoff at 50. A parent with no events still gets pages for its notes.
   Which calls link to which child is the dispatch decision's output. Under
   the research result that historical tool facts carry no child ID, every
   eligible child in retained history appears as a family note.
2. **Inclusive statistics (BR-012, DS-004 "Recorded activity across the
   family").** A walk in level order from the selected Session reads each
   eligible node's children with F. It descends only through eligible
   children and never bridges. Every figure is then decided over the selected
   Session's facts and its eligible descendants' facts in one EngineeringHistory
   snapshot at one boundary: tool and load measures, team entries by agent and
   every breakdown. Each Session and each fact is counted once, and loaded
   pages play no part.
3. **Roots-only rail (BR-010, DS-004 item 2).** The catalog keeps ADR-004's
   step paging but reads `{ project, parentID: null }`, which OpenCode defines
   as "only root sessions". A fork has no parent and is therefore a root. A
   Session whose parent is missing keeps its `parent_id`, so it is not
   promoted ("Missing parent data is not root evidence").

**Why.** The ADR-009 drafts paged the child list 50 rows at a time, which
brought in Q1's reorder, skip and continuation hazards and QA `e96de78c`'s
prefix conflict. The pinned source shows that `limit` has no maximum and that
one call is one statement, so a whole child list can be read in one call.
ADR-011 settles workspace placement, which was Option D's blocker. What
remains is the trade-off ADR-009 proved unavoidable: bounded work, every
eligible child, and no dependence on unshown rows cannot all hold. This
decision spends it on one fixed ceiling per family read, set far above
observed family sizes. No index, retention, lag or database column is added.

**Example.** A top-level investigation has 70 subagent children and one fork.
The fork is listed in the rail as a root; the children are not. The
investigation's Timeline pages contain its own events and, among them, a family
note for each of the 70 children that no call links to, at their creation
times. A seventy-first child running in another directory is read and
dropped, and no page, continuation or figure changes because of it. At the
top, **This Session and eligible descendants** combines the investigation's
facts with those of the 70 children and their 12 grandchildren. That covers
every measure, the team entries by agent (including an agent seen only in a
grandchild) and every skill-load breakdown. Opening a child starts a new read
rooted there.

## Satisfies

- [BR-010](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md)
  at `6cae1e8b`: "shows only independently admitted Sessions established as
  top-level"; "A missing or unreadable parent is not evidence that a Session is
  top-level"; "An eligible native child is discoverable through its immediate
  parent's Timeline, never a header list"; "Use OpenCode's established
  creation-time family relationship"; "Preserve the existing B1 rule"; "An
  empty but eligible journal remains browsable"; "neither promote its
  descendants nor bridge around it or disclose the gap's protected details";
  "do not present an unestablished list as exhaustive or claim that there are
  no children"; one family-only link per eligible child without a call link,
  "placed by proven creation time as creation, otherwise mark its placement
  unknown"; "This applies after restart as well as live"; "With more than 50
  eligible children, check every page for … silent cutoff."
- [BR-012](../../requirements/requirements/learning-retrospectives/br-012-session-statistics-by-scope.md)
  at `6cae1e8b`: totals "including eligible descendants" at any depth; team
  "across all pages and contributing Sessions, including agents seen only in
  descendants"; "Count each contributing Session once and count each of its
  eligible facts once"; "one consistent read"; subtotal, not counted,
  unavailable and complete kept apart; omission only "with evidence of an
  omitted eligible member"; nothing revealed "through counts, differences,
  labels, reasons, or navigation state"; "Never turn a denied combined read
  into an allowed subtotal by dropping a contributor"; "Distinguish a Session
  outside the statistics budget from one outside the journal eligibility
  ceiling".
- DS-004 at `8cb7dcb7`:
  - "Decide family-only placement across pages, not from calls loaded so far.
    Don't insert a speculative link and retract it on page two."
  - "Use the existing Timeline continuation for both kinds of row, including
    undated rows. Keep any permitted continuation reachable even with no
    events."
  - "No inference of absence, omitted count, protected continuation hint or
    claim of exhaustion at 50."
  - "An interrupted continuation keeps still-admitted rows and offers Retry
    there; a changed read starts fresh."
  - "the statistics budget does not gate links"
  - the read-state table "separately for team and tool/load coverage"
  - "Finishing a list proves neither membership nor completeness."
- [OC-003](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new source, capture, retention or export. Unshown rows are read
  transiently, as the catalog already reads them, and are never released.
- Not satisfied here: dispatch identity, binding and call controls (separate
  decision); the exact wire (an ARS amendment); and the installed proof.

## Depends on

- [ADR-004](adr-004-local-host-session-catalog-without-pairing.md): the
  catalog, its step paging and scan bounds, handles, `sessionIsLocal`.
- [ADR-005](adr-005-live-witnessed-session-timeline.md) §B: `parentID` is
  written only at creation; a fork has no parent.
- [ADR-007](adr-007-retained-session-journal-and-entry-evidence.md#family-links-b1):
  journal eligibility, the fact rule, one snapshot at one boundary, B1, and the
  journal continuation's "unchanged range" rule.
- [ADR-011](adr-011-database-workspace-admission.md): placement admission, at
  most 50 IDs per snapshot, judged at acquisition; "unavailable, never a
  smaller count".
- [ADR-012](adr-012-opencode-host-compatibility-profiles.md): the reviewed
  builds whose source this decision cites.
- [DS-004](../../design/design-spec/ds-004-loom-ltd-journal.md), at
  `8cb7dcb7` only (see "Authorities").
- The separate dispatch decision, for one input: which eligible children are
  linked by a call in this read. It must answer that over the whole read in
  the answer's snapshot, never over loaded pages.

## Problem

At the published `168b104d`, children come from one call,
`{ project, directory, parentID, limit: 50 }`, sliced to 50
(`src/plugin.ts:2714–2718`, `src/session-journal.ts:118–131`). Three defects
follow under the amended requirements:

- A 51st child is silently not linked and not counted. ARS-020 documents this
  ("children beyond 50 … are not included"), but it is now a forbidden cutoff.
- The `directory` filter compares strings exactly, so it drops a child whose
  directory is another spelling of the same real path, which `sessionIsLocal`
  would admit. An eligible result is hidden.
- Grandchildren are never counted, and the team counts only the loaded
  entries of the selected Session.

The ADR-009 drafts tried to page this list, which reopened the proven conflict:
an answer built from a bounded prefix of raw rows changes with rows the site
does not show (ADR-009 "Why no bounded prefix can work"; QA `e96de78c`).

## Decision drivers

- **No hiding.** Every eligible child of a family that is read must be reached.
  A cutoff that is not stated is a defect, and so is a filter narrower than
  admission.
- **No leaking.** Everything shown, placed, continued or counted depends on
  eligible rows only. Where a fixed bound must fire on raw rows, it produces
  the single unavailable answer that read failures already give.
- **Placement fixed by the whole read.** A family note's page is decided from
  the complete eligible family and the whole Timeline, never from what is
  already loaded.
- **Use what exists.** Use the plugin list API, `sessionIsLocal`, ADR-011's
  reader, the journal continuation and EngineeringHistory, with no new store,
  column, index or background process.
- **One consistent read per answer.** List membership comes from one source
  statement, and every eligibility decision and figure from one Loom snapshot
  at one boundary.
- **Bounded cost on the host's process**, confirmed by measurement.

## Evidence

Read from OpenCode `d98c6c18` (v2.5.1) and `a16cfc23` (v2.6.1), public
repository `anomalyco/opencode`.

| Claim | Source |
| --- | --- |
| `limit` has no maximum | `packages/protocol/src/groups/session.ts:117–119` (`PositiveInt`; "Defaults to the newest 50 sessions"); `packages/core/src/session.ts:92,445` passes `input.limit ?? DefaultListLimit` unchanged (2.6.1: `:94,460`) |
| One call is one statement | `packages/core/src/session/store.ts:160–201`: one Drizzle `select … where … orderBy(time_updated, id) … limit(n).all()` |
| `parentID` filters by parent; `null` means roots | `store.ts:171–174`; `packages/schema/src/session.ts:79–89`; same at 2.6.1 |
| The filter is index-backed | `packages/core/src/session/sql.ts:79`, `session_v2_parent_time_updated_idx` |
| Rows carry the parent and creation time | `packages/schema/src/session.ts:32–57`. The separate research confirmed `parentID` and `time.created` on plugin `list` and `get` on both hosts |
| Historical tool facts carry no child ID | Separate research (as relayed for this revision). So no historical call can link a child, and family notes are the general path |
| Plugin `list` adds no cap | `packages/plugin/src/promise/adapter.ts:705` |
| A catalog cursor carries `project` and `parentID` | `packages/schema/src/session.ts:112–121`; `session.ts:450–462`; Q1 observed `project` kept on the project-scoped continuation and lost on the directory-scoped one |
| Workspace is not in plugin rows | ADR-009 Q-D1 (f); ADR-011 "Problem" |

**Not observed yet:** that the installed reviewed builds honor `limit` above 50
as the source states, under concurrent writers and at scale. Q-W below must
show it.

## Options and comparison

| Option | Mechanism | Eligible-only answers | Every eligible child | Bounded work | New authority | Disposition |
| --- | --- | --- | --- | --- | --- | --- |
| **W. Whole family read per request (chosen)** | One unpaged call per parent, admitted, then decided in one Loom snapshot | Yes, within the ceiling | Yes, within the ceiling | Yes | None; owner accepts the ceiling bit (U1) | Least machinery; exact as of one statement |
| PW. Whole project read per request | One call `{ project, limit: P + 1 }`; the forest is built in memory and discarded | Yes, within P | Yes, within P | Yes, but proportional to the **project** on every request | Same kind of bit, project-wide | Offered in U1 (b); gives one instant for the whole tree |
| B-paged. ADR-009 option B | Cursor paging, 40 pages | Yes, within the ceiling | Only if paging neither skips nor repeats rows (Q1 `mutation-desc` lost a row; Q1′ never run) | Yes | Same bit | Superseded: W reads the same rows in one statement |
| D. In-memory family index | Background scans; answers from the held set | Yes | Yes, after the lag | Per request, yes; in the background, proportional to the project | R1 lag, R2 project-wide unavailability, R3, R4 retention | ADR-011 now solves the workspace blocker (G1 f), but D still carries a size bit (R2) plus lag, retention and a not-ready state. Not needed |
| DB. Parent-keyed read from OpenCode's database | Extend ADR-011's reader to select by `parent_id`, or a recursive CTE | Yes, within the ceiling | Yes | Yes, and cheaper | Columns beyond ADR-011's five, selected by parent: outside `47e370ca` as ADR-011 records it | Not needed: native rows carry the parent and creation time, and F is already one statement. Revisit only if S-W fails |
| C. Read to the end, unbounded | — | Yes | Yes | No | — | Excluded by the brief |
| A. Reader-driven steps | — | No (step counts reveal unshown rows) | Yes | Yes | — | Excluded by BR-010 and DS-004 |

**Why W wins.** It needs no new mechanism, store, column or retention. It
removes the cursor hazards Q1 found and the prefix conflict QA `e96de78c`
found for child lists. Every bounded option carries some availability bit
that unshown rows can flip, D included (R2). W's bit is per family read
rather than project-wide, which is the one real difference from PW and D, and
the reason U1 goes to the owner.

## Rules

These are architectural constraints. The specification (an ARS-021 successor)
fixes the wire.

1. **The family read.** F(X) as above, with C = 2,000 proposed (S-W confirms
   or lowers it). Every row must have a string `id`, `parentID === X` and
   `projectID ===` the owner's project. A row that fails this, a duplicate ID,
   or more than C + 1 rows **fails the read**. Rows are never skipped. With
   more than C rows, X is **over the ceiling**. Nothing from F is cached
   across requests, pages or continuations.
2. **Admission before anything observable.** In order: `sessionIsLocal`, then
   ADR-011 placement over the admitted rows in snapshots of at most 50 IDs,
   all after F, then B1 in the answer's Loom snapshot. One unavailable
   placement snapshot makes the family read **unavailable**, never a smaller
   set. A fork row cannot appear, because a fork has no parent; a row that
   names a fork fails the read.
3. **Creation time.** A note is dated only by the native `time.created`, as
   integer milliseconds on the same clock basis as the journal's recorded
   times. A child's update time, first activity, title, agent, Action or
   nearby event is never used to place it. A missing or non-comparable
   creation time puts the child in **Time unknown**.
4. **One Timeline sequence.** Every journal page request reads F(selected)
   afresh and decides E(selected) in the **same** Loom snapshot as the page's
   facts (`RetainedJournal.page` already decides family eligibility there).
   - **Which children get notes.** From the dispatch decision, take the set of
     children linked by any call anywhere in the parent's eligible retained
     facts, decided in the same snapshot and over the whole read. Every other
     member of E gets one family note. Loaded pages play no part.
   - **Order and paging.** Dated rows are ordered by (time, event before note,
     stable internal key), with the existing rule that a page does not end
     inside a tie group unless the group alone is longer than a page. Undated
     notes follow the dated sequence in **Time unknown**, under the same
     continuation. A page counts events and notes together against the page
     size. A parent with no events still has pages for its notes.
   - **Continuation.** The server-side continuation keeps its position and,
     beside the existing consumed-range hash, a digest of the members of E
     already placed in the consumed range. On the next page, if F, admission
     or B1 now give a different set for that range, the read has **changed**
     and starts fresh (DS-004). A newer child created after the consumed
     range does not change it. Both values exist only on the server and are
     derived from eligible rows only.
   - **Failures.** Over the ceiling, or with the family read unavailable, the
     page shows the parent's events with DS-004's **Child Session navigation
     unavailable** (or the common coverage qualification if U1 says the
     specific wording is not safe) in place of notes. It never shows an empty
     family. An interrupted continuation keeps rows still admitted and offers
     Retry there.
5. **Inclusive walk (statistics).** Level order from the selected Session S.
   Within a level, order is (`time.created`, ID). Each node is read with F.
   Its admitted children are pre-checked for B1 by **one** EngineeringHistory
   eligibility call per level, which throws on a Store error and never folds
   an error into "not eligible". Only pre-eligible children join the next
   level. A visited set rejects a second arrival (malformed data), which
   makes the descendant scope unavailable.
   - **Raw bounds** (rows the site may not show can reach them): any F over C,
     or more than R_max = 20,000 raw rows read in the walk. Either makes the
     descendant scope unavailable, so the page shows **This Session only ·
     descendant coverage unknown** where DS-004 deems that safe.
   - **Eligible bounds** (only eligible Sessions and facts reach them): at most
     N_max = 500 descendant Sessions read, and ARS-020's budget of counted
     facts. Reaching either gives **Subtotal · counted Sessions only**.
   - **Final decision:** one EngineeringHistory call, one snapshot, one
     boundary. B1 is decided again for S and every member. A member that is
     ineligible now is dropped with its subtree, with no bridging. If such a
     member had spent an eligible bound, the descendant scope is unavailable,
     so that a now-protected Session cannot shape a subtotal.
   - **Tally:** the union of own and descendant facts, each counted once:
     finished tool calls; skill calls and loads, with skill, agent and
     recorded-work groups and their Included, Not included and Not checked
     content counts; and eligible journal entries by recorded acting agent
     (team, "Entries, not people"). Two finished dispatch calls count twice as
     tool calls, and their shared child's facts count once. All of each
     member's eligible facts count, never only loaded pages. Family notes are
     not entries and count nothing. Own figures cover S alone.
   - **Coverage, separately for team and for tools and loads:** recorded total
     (only if U2 is settled in favor), subtotal, not counted, or unavailable,
     as in DS-004's read-state table. Neither a reason nor a raw count is
     serialized. The answer carries its boundary's read time.
   - **Links are independent.** The statistics budget never removes or adds a
     Timeline note, and a statistics failure never disables the Timeline.
6. **Catalog paging.** ADR-004 is unchanged except that the native read adds
   `parentID: null`. It stays cursor-paged, so Q1's findings apply as before:
   the continuation is project-scoped, never directory-scoped. Descending
   order lost a row updated mid-scan in Q1 (`mutation-desc`, observed on the
   directory-scoped list only), and the installed catalog already reads in
   that order; this decision neither fixes nor worsens that. QA
   `e96de78c`'s prefix argument applies to its step paging exactly as today
   (a project-wide signal accepted under ADR-004). The root filter only
   removes non-root rows from what the scan reads.
7. **No hollow-child gap.** Membership comes from native rows, never from
   Loom's ledger or dispatch bindings. An eligible child with no recorded
   facts still gets its family note and counts as a member with no facts.

**Proposed bounds** (S-W confirms or lowers them; none may rise without a new
cost measurement): C 2,000 rows per family read; R_max 20,000 raw rows per
walk; N_max 500 descendant Sessions per walk. These replace ADR-009's 40
pages, 400 reads and 200 counted Sessions.

## Old draft semantics and this decision at large family sizes

| Aspect | Published `168b104d` (ARS-020) | ADR-009 drafts and DS-004 `3fec195` | This decision (BR-010/BR-012 `6cae1e8b`, DS-004 `8cb7dcb7`) |
| --- | --- | --- | --- |
| Where children appear | Child links on the first journal page | A **Child Sessions** header list, 20 per batch | Only in the immediate parent's Timeline: family notes at creation time, or a call control from the dispatch decision |
| More than 50 children | 51st and later silently absent | Paged by cursor, up to 40 pages | All eligible children, from one call, up to C = 2,000 raw children, spread over the Timeline pages |
| Placement | First page only | Batch order | By native creation time across the whole read; no retraction on later pages; a changed read starts fresh |
| Above the bound | — (silent) | Option B: unavailable | **Child Session navigation unavailable** (U1) |
| Statistics scope | Session plus up to 50 direct children, one row per member, no total | Own, plus one skill subtotal over descendants (200 max) | One combined answer, **This Session and eligible descendants**, at any depth, for every measure, team and breakdown |
| Team counts | Loaded entries of the selected Session | Not built | Eligible entries by agent across all pages and depths, including descendant-only agents |
| Dependence on loaded pages | None | None | None: links are placed over the whole read, and tallies count every eligible fact in one snapshot |
| Coverage words | `children_read` (host qualified) | `lists` and `not_counted` | DS-004's states, separately for team and tools/loads; "complete" only under U2 |
| Membership read | One prefix, directory-scoped | Cursor pages, reordering possible | One statement per family read |

## Decision needed

**U1 (owner; blocks implementation).** Every bounded option lets rows the
site does not show decide **whether** a family answer is available (ADR-009's
proof). The owner chose to investigate D (`caeaf386`) rather than accept that
for option B, and D has now turned out to carry the same kind of bit (R2)
together with lag and retention. The question:

> When one Session has more than **2,000** child Sessions in the project
> (counting children in other directories, in workspaces, or over the journal
> ceiling, which this site does not show), or when one inclusive statistics
> read would have to read more than **20,000** such rows, may the site show
> **Child Session navigation unavailable** in that Session's Timeline instead
> of its family notes, and **This Session only · descendant coverage unknown**
> instead of inclusive figures? Its journal, its own figures and every other
> Session stay available.
>
> (a) Yes, per family read (option W, recommended).
> (b) No; use one project-wide bound instead (option PW). Every family answer
> then reads the whole project, which costs more on every request, and all
> family answers become unavailable when the project has more than P Sessions.
> (c) Neither: family notes and inclusive figures stay unbuilt; own figures
> only.

**U2 (requirements owner; does not block).** BR-012 and DS-004 show a recorded
total only when "eligible membership and tally [are] established", and
DS-004 adds "Finishing a list proves neither membership nor completeness."
Under W, each list is one complete statement rather than a paged list
finished to its end, but a walk's lists are read at successive moments within
one request. Does that establish membership? Under PW the whole tree comes
from one statement. Until this is answered, inclusive figures are shown as a
**Subtotal · counted Sessions only**.

**Not needed.** No decision is needed for database parent or time columns,
retention of an inventory, a freshness delay or an access change, because the
design uses none of them. `limit` above 50 is within the public list schema.
The operator's eventual-consistency decision `47e370ca` is not stretched:
every read is fresh, as in ADR-011 §6.

## Consequences

- **Good.** No silent cutoff at 50, no hidden alias-path children, and no
  paging hazard on child lists. Family notes need no dispatch evidence.
  Grandchildren and team counts are included. Nothing new is stored, and
  there is no lag and no not-ready state.
- **Price.** Every journal page reads its parent's whole child list (at most
  C + 1 rows) and merges it with the page's facts. A statistics request makes
  up to N_max + 1 native calls. Native row payloads of unshown children
  (titles, metadata, permission rules) pass through memory for the length of
  the request, as the catalog's do. A busy parent that gains an eligible child
  dated inside a range already read sends a reader back to the start ("a
  changed read starts fresh"). The per-family availability bit of U1 remains.
- **Placement cost.** A family of n admitted rows needs ⌈n/50⌉ placement
  snapshots on the host's thread. W8 measured about 1.2–1.8 ms each (reader
  cost only), so about 70 ms at n = 2,000.
- **Superseded.** ARS-020's direct-child statistics, ADR-009's child paging
  and walk bounds, and the D investigation if the owner chooses U1 (a).
  ADR-009's impossibility proof, Q1 and Q-D1 remain valid and govern cursor
  paging.
- **Neutral.** No change to capture, the Loom Store schema, permissions,
  ADR-006 Actions and Plans, titles (ADR-010), the witness fallback
  (ADR-005 §B) or ADR-008's restrictions.

## Confirmation

**Q-W (owner: reviewer). Stock 2.5.1 and 2.6.1 reviewed builds, isolated
profile, synthetic data only, two host processes on one disposable database,
native APIs only (Q-D1 method).**

- **W1 Size:** with 1,200, 2,000 and 2,001 children, F with `limit: 2001`
  returns 1,200, 2,000 and 2,001 rows. There is no cap at 50 and no truncation.
- **W2 Scope:** every row has the parent and the owner's project. A same-path
  foreign-project witness is absent. A child in a non-default workspace is
  returned and refused by ADR-011 placement. A child in another directory is
  refused by `sessionIsLocal`, and an alias-path child is admitted. A fork has
  no `parentID`.
- **W3 One instant:** across at least 1,000 reads while B creates, renames,
  archives, moves and deletes children, no read omits a child that was
  unchanged throughout, and no read contains a duplicate ID. Oracle: B's
  acknowledged operation log.
- **W4 Stable fields:** `time.created` and `parentID` do not change on rename,
  archive, move or reuse.
- **W5 Roots:** `{ project, parentID: null }` continued by cursor over at
  least three pages keeps both filters under concurrent updates, repeating
  Q1's foreign-project and mutation checks for this filter. Forks appear;
  children never do.
- **S-W cost:** p50, p95 and maximum latency, response bytes and heap
  high-water for F at 50, 500 and 2,000 children; a merged Timeline page at
  2,000 children; and an inclusive walk over 70 × 2 levels and over 500
  descendants, at 10,000 and 50,000 project Sessions. Proposed acceptance: F
  at C with p95 ≤ 250 ms, and a walk at N_max with p95 ≤ 2 s. If the owner
  states other figures, those apply.

**Conformance (owner: implementer, independent reviewer)**, through the real
Store, journal, handles and routes, with native reads faked to Q-W's
observed behavior:

- **K1 No protected influence:** under the ceiling, adding any number of
  protected children leaves every serialized Timeline page, continuation
  decision and statistics answer byte-identical. The protected children
  include other directory, workspace, over-journal-ceiling with descendants,
  and orphans of a deleted parent. Property-based.
- **K2 Above 50:** with 70 and 1,200 eligible children and a parent with 0, 3
  and 500 events, each child appears exactly once across the pages, at its
  creation time, with none in a header or menu, no cutoff, and no note
  retracted on a later page.
- **K3 Changed read:** a child becoming eligible with a creation time inside
  the consumed range makes the continuation start fresh; a child created
  later does not.
- **K4 Undated:** a child without a comparable creation time appears once in
  **Time unknown**, reachable through the continuation.
- **K5 Over the ceiling:** **Child Session navigation unavailable** replaces
  the notes, the parent's events remain, and inclusive figures read **This
  Session only · descendant coverage unknown**.
- **K6 BR-012 and SC-012 examples:** 7 at the root and 4 at the child; two
  dispatches count two tool calls but the child's loads once; 5 entries for
  one agent plus a descendant-only agent; every breakdown reconciles; results
  are identical whichever pages were loaded; team and tool/load coverage are
  stated separately.
- **K7 Bounds:** an N_max or fact-budget subtotal is distinguished from a
  Session excluded by the journal ceiling, which leaves no trace. A member
  that spent a budget and is ineligible at the final snapshot makes the scope
  unavailable.
- **K8** An unavailable placement batch never gives a smaller set or figure.
- **K9** A hollow eligible child gets a note and counts as a member with no
  facts.
- **K10** A Session reached twice makes the scope unavailable; facts are
  counted once.

**Installed proof (owner: reviewer):** BR-010 and BR-012 "Verification
semantics" and DS-004's family-only return on the installed candidate.

**Reconsider if** W1 or W3 fail (OpenCode caps `limit` or splits the read);
S-W misses its figures at C or N_max (then consider PW, a parent-keyed
database read under a new owner grant, or D); OpenCode adds a workspace-aware
list or a count; the dispatch decision cannot answer "linked anywhere in this
read" in the answer's snapshot; or the owner chooses U1 (b) or (c).

## References

- ADR-009 (unmerged; branch `arch/adr-009-family-d-investigation-e3d57090`,
  `6207e92`): impossibility of eligible-only bounded prefixes, options A–D,
  Q1 (`8d6bfc56`) and Q-D1 (`c0479b65`) results, D residuals R1–R4.
- Critic QA `e96de78c` (concerns `c071b313`, `ae160211`).
- [ARS-020](../spec/ars-020-session-skill-load-statistics.md): measures and
  the earlier direct-child scope.
