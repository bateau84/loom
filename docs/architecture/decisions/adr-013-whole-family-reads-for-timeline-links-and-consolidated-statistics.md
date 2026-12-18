---
type: Architectural Decision
title: ADR-013 — Read each parent's whole child list in one native call per request to place every eligible child in the Timeline and consolidate family statistics
description: "The local site enumerates a Session's children with one unpaged native list call per request ({ project, parentID, limit: C + 1 }), which the pinned OpenCode source answers with one SQLite statement, and with no directory filter, cursor or cache. Every row is then admitted (real path, ADR-011 placement, B1 journal eligibility) before anything is counted or shown. Every eligible child of a parent with at most C children is placed in its Timeline, and consolidated statistics, team counts included, are walked over eligible descendants at any depth. A parent or walk above a fixed ceiling gets the single unavailable answer. No database column, retention, delay or access change is added. One owner decision is needed: whether that ceiling bit is acceptable."
tags: [architecture, history, dashboard, sessions, statistics, hierarchy, timeline]
timestamp: 2026-12-18T00:00:00Z
---

**Status:** Proposed. Blocked for implementation on one owner decision (U1 in
"Decision needed"). Not implemented, not reviewed, not qualified. Loom Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5`. Based on the requirements amendment
`6cae1e8b` (BR-010 and BR-012, branch `requirements/parent-dispatch-e3d57090`),
which follows the operator's test of the published `168b104d`. This decision
covers one dependency of that amendment: how a Session's eligible family is
enumerated and aggregated beyond 50 rows. How a dispatch tool call is bound to
its child is researched separately and is not decided here. This decision
supersedes the child-list and walk mechanics of the unmerged ADR-009 drafts
(branch `arch/adr-009-family-d-investigation-e3d57090`, `6207e92`). It also
recommends closing the Option D investigation (owner decision `caeaf386`),
because nothing D offers is still needed.

# Read each parent's whole child list in one native call per request

## Decision

**What the site does.** Whenever an answer needs a Session's children, the
dashboard owner makes **one** native call:

```text
ctx.session.list({ project: <owner project>, parentID: <Session>, limit: C + 1 })
```

The call has no `directory`, no `cursor` and no `order`, and nothing is kept
after the answer is sent. At the OpenCode pins this call is a single SQLite
`SELECT … WHERE project_id = ? AND parent_id = ? ORDER BY time_updated, id LIMIT C + 1`
(evidence below). If it returns at most C rows, it is the Session's complete
set of children in the project at one instant. If it returns C + 1 rows, the
Session's family is **over the ceiling**. Each row is then admitted exactly
as today: same project and parent, else the whole read fails;
`sessionIsLocal`, which checks the real path; ADR-011 placement in snapshots
of at most 50 IDs, taken after the native read; and B1 journal eligibility,
decided in the Loom snapshot of the answer. Only then can a row count towards
anything shown.

The same read serves three needs:

1. **Timeline links (BR-010).** Every journal page request reads the selected
   Session's children afresh. Each eligible child gets a link: through a
   proven dispatch call where the separate dispatch decision provides one,
   otherwise as one family-only link placed by the child's native
   `time.created` among the page's events. A parent with more than 50
   eligible children therefore shows all of them, across its Timeline pages,
   with no header or menu list. Over the ceiling, dispatch-bound links still
   work, because each is admitted individually. The family-only links are
   replaced by one fixed, nonrevealing notice that child links are
   unavailable, never by "no children".
2. **Consolidated statistics (BR-012).** A walk in level order from the
   selected Session reads each eligible node's children with the same call.
   It descends only through children that are location-admitted and
   B1-eligible, and never bridges. Every count, including team counts by
   acting agent and every breakdown, is then decided over own and descendant
   facts in one EngineeringHistory snapshot at one boundary. Each Session and
   each fact is counted once, and loaded Timeline pages play no part.
3. **Roots-only catalog (BR-010).** The catalog keeps ADR-004's step paging
   but reads `{ project, parentID: null }`, which OpenCode defines as "only
   root sessions". A fork has no parent, so it is a root. A child whose
   parent is missing keeps its `parent_id` and is never promoted.

**Why.** The ADR-009 drafts needed paging, because Loom read 50 rows at a
time. The pinned source shows that `limit` has no maximum and that one call is
one statement. A whole child list can therefore be read in one call. That
removes the reorder, skip and repeat questions of cursor paging (Q1, Q-D1 (d1))
and the directory-scoped continuation defect (Q1 (b)). ADR-011 now settles
workspace placement, which was Option D's blocker. The remaining trade-off is
the one ADR-009 proved unavoidable: bounded work, every eligible child, and no
dependence on unshown rows cannot all hold. This decision spends it on one
fixed ceiling per family read, set far above observed family sizes. No index,
retention, lag or database column is added.

**Example.** A hub Session has 70 subagent children and one fork. The fork is
listed in the catalog as a root; the children are not. The hub's Timeline
shows its 70 children across its pages: 64 as dispatch calls linked to their
child Sessions and 6 as family-only links at their creation times. A
seventy-first child that runs in another directory is read and dropped, and no
page, count or continuation changes because of it. At the top of the page,
**Recorded activity** consolidates the hub's facts and those of all 70 children
and their 12 grandchildren: tool calls, skill loads with skill, agent and
Action or task breakdowns, and team entries by agent. That last figure counts
an agent seen only in a grandchild. Opening a child shows that child's own
consolidated scope.

## Satisfies

- [BR-010](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md)
  at `6cae1e8b`: "The project's Session list shows only independently admitted
  Sessions established as top-level"; "An eligible native child is
  discoverable through its immediate parent's Timeline, never a header list";
  "Preserve the existing B1 rule"; "An empty but eligible journal remains
  browsable"; "neither promote its descendants nor bridge around it or
  disclose the gap's protected details"; "Where browsing is bounded or
  unavailable, do not present an unestablished list as exhaustive or claim that
  there are no children"; the specification choice of one family-only link per
  eligible immediate child without a dispatch link, placed by proven creation
  time; "With more than 50 eligible children, check every page for menu or
  header links and silent cutoff."
- [BR-012](../../requirements/requirements/learning-retrospectives/br-012-session-statistics-by-scope.md)
  at `6cae1e8b`: consolidation over eligible descendants at any depth; team
  counts "across all pages and contributing Sessions"; "Count each contributing
  Session once and count each of its eligible facts once"; "one consistent
  read"; subtotal, not counted, unavailable and complete kept apart; "Claim an
  omission only with evidence of an omitted eligible member"; "do not reveal
  protected members or records through counts, differences, labels, reasons,
  or navigation state"; "Never turn a denied combined read into an allowed
  subtotal by dropping a contributor"; "Distinguish a Session outside the
  statistics budget from one outside the journal eligibility ceiling".
- [OC-003](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new source, capture, retention or export. Unshown rows are read
  transiently, as the catalog already reads them, and are never released.
- Not satisfied here: binding a dispatch call to its child (separate
  research), the exact wire and page layout (an ARS amendment), and the
  installed proof.

## Depends on

- [ADR-004](adr-004-local-host-session-catalog-without-pairing.md): the
  catalog, its step paging and scan bounds, handles, `sessionIsLocal`.
- [ADR-005](adr-005-live-witnessed-session-timeline.md) §B: `parentID` is
  written only at creation; a fork has no parent.
- [ADR-007](adr-007-retained-session-journal-and-entry-evidence.md#family-links-b1):
  journal eligibility, the fact rule, one snapshot at one boundary, and B1.
- [ADR-011](adr-011-database-workspace-admission.md): placement admission, at
  most 50 IDs per snapshot, judged at acquisition; "unavailable, never a
  smaller count".
- [ADR-012](adr-012-opencode-host-compatibility-profiles.md): the reviewed
  builds whose source this decision cites.

## Problem

At the published `168b104d`, children come from one call,
`{ project, directory, parentID, limit: 50 }`, sliced to 50
(`src/plugin.ts:2714–2718`, `src/session-journal.ts:118–131`). Three defects
follow under the amended requirements:

- A 51st child is silently not linked and not counted. ARS-020 documents this
  ("children beyond 50 … are not included, and their number is not shown"),
  but BR-012 now forbids a silent cutoff and requires consolidation.
- The `directory` filter compares strings exactly, so it drops a child whose
  directory is another spelling of the same real path, which `sessionIsLocal`
  would admit. An eligible result is hidden.
- Grandchildren are never counted, and the team panel counts only the
  Session itself.

The ADR-009 drafts tried to page this list, which reopened the proven conflict:
any answer built from a bounded **prefix** of raw rows changes with rows the
site does not show (ADR-009 "Why no bounded prefix can work"; QA `e96de78c`).

## Decision drivers

- **No hiding.** Every eligible child of a family that is read must be reached.
  A cutoff that is not stated is a defect, and so is a filter narrower than
  admission.
- **No leaking.** Everything shown, every continuation and every count must
  depend on eligible rows only. Where a fixed bound must fire on raw rows, it
  produces the single unavailable answer that read failures already give.
- **Use what exists.** Use the plugin's own list API, `sessionIsLocal`,
  ADR-011's reader and EngineeringHistory, with no new store, column, index or
  background process.
- **One consistent read per answer.** The membership of a list comes from one
  source statement, and every eligibility decision and count from one Loom
  snapshot at one boundary.
- **Bounded cost on the host's process**, confirmed by measurement.

## Evidence

Read this session from OpenCode `d98c6c18` (v2.5.1) and `a16cfc23` (v2.6.1),
public repository `anomalyco/opencode`.

| Claim | Source |
| --- | --- |
| `limit` has no maximum | `packages/protocol/src/groups/session.ts:117–119` (`PositiveInt`; "Defaults to the newest 50 sessions"); `packages/core/src/session.ts:92,445` passes `input.limit ?? DefaultListLimit` unchanged (2.6.1: `:94,460`) |
| One call is one statement | `packages/core/src/session/store.ts:160–201`: one Drizzle `select … where … orderBy(time_updated, id) … limit(n).all()`. SQLite runs one statement against one read snapshot |
| `parentID` filters by parent; `null` means roots | `store.ts:171–174`; `packages/schema/src/session.ts:79–89` ("Use null to return only root sessions"); same at 2.6.1 |
| The filter is index-backed | `packages/core/src/session/sql.ts:79`, `session_v2_parent_time_updated_idx (parent_id, time_updated)` |
| Rows carry the parent and creation time | `packages/schema/src/session.ts:32–57` (`parentID`, `fork`, `time.created`, `location`) |
| A cursor carries `project` and `parentID` (catalog only) | `packages/schema/src/session.ts:112–121`; `session.ts:450–462` |
| Plugin `list` adds no cap | `packages/plugin/src/promise/adapter.ts:705` adapts `session.list` through its endpoint schema |
| Workspace is not in plugin rows | ADR-009 Q-D1 (f); ADR-011 "Problem" |

What has **not** been observed: that the installed reviewed builds behave as
this source states for `limit` above 50, under concurrent writers, and at
scale. Q-W below must show it before anything relies on it.

## Options and comparison

| Option | Mechanism | Eligible-only answers | Every eligible child | Bounded work | New authority | Disposition |
| --- | --- | --- | --- | --- | --- | --- |
| **W. Whole family read per request (chosen)** | One unpaged native call per parent, admitted, then decided in one Loom snapshot | Yes, within the ceiling | Yes, within the ceiling | Yes | None; owner accepts the ceiling bit (U1) | Least machinery; exact as of one statement |
| PW. Whole project read per request | One native call `{ project, limit: P + 1 }`; the forest is built in memory and discarded | Yes, within P | Yes, within P | Yes, but proportional to the **project** on every request | Same kind of bit, project-wide | Offered to the owner in U1 if a per-parent bit is unacceptable; also gives one instant for the whole tree |
| B-paged. ADR-009 option B (40 pages of 50 by cursor) | Cursor paging to the end | Yes, within the ceiling | Only if paging neither skips nor repeats rows (Q1′, never run) | Yes | Same bit | Superseded: W reads the same rows in one statement, without the paging uncertainty |
| D. In-memory family index | Background scans; answers from the held set | Yes | Yes, after the lag | Per request, yes; in the background, proportional to the project | R1 lag (a DS-004 change), R2 project-wide unavailability, R3, R4 retention | Workspace (G1 f) is now solvable with ADR-011, but D still carries a size bit (R2) **plus** lag, retention and a not-ready state. Not needed |
| DB. Parent-keyed read from OpenCode's database | Extend ADR-011's reader: `SELECT … FROM session_v2 WHERE parent_id = ?`, or a recursive CTE | Yes, within the ceiling | Yes | Yes, and cheaper | Reads columns beyond ADR-011's five, selected by parent rather than by native IDs: outside `47e370ca` as ADR-011 records it | Not needed: native rows carry `parentID` and `time.created`, and the native call is already atomic. Revisit only if S-W fails |
| C. Read to the end, unbounded | — | Yes | Yes | No | — | Excluded by the brief |
| A. Reader-driven steps | — | No (step counts reveal unshown rows) | Yes | Yes | — | Excluded by BR-010 |

**Why W wins.** It is the only option that needs no new mechanism, store,
column or retention. It also removes the paging uncertainty that kept ADR-009
B from claiming exactness. Every bounded option carries some availability bit
that unshown rows can flip, D included (R2). W's bit is per family read rather
than project-wide. That is the one real difference from PW and D, and it is
why U1 goes to the owner.

## Rules

These are architectural constraints. The specification (an ARS-021 successor)
fixes the wire.

1. **The family read.** `F(X) = list({ project, parentID: X, limit: C + 1 })`,
   proposed C = 2,000 (S-W confirms it). Every row must have `id` as a string,
   `parentID === X` and `projectID ===` the owner's project. A row that fails
   this, a duplicate ID, or more than C + 1 rows **fails the read**. Rows are
   never skipped. With more than C rows, X is **over the ceiling**. Nothing
   from F is cached across requests, pages or continuations.
2. **Admission before anything observable.** In order: `sessionIsLocal` (real
   path), then ADR-011 placement over the admitted rows in snapshots of at
   most 50 IDs, all after the native read, and then B1 in the answer's Loom
   snapshot. One unavailable placement snapshot makes the whole family read
   **unavailable**, never a smaller set. Admission runs only after F has
   returned, so F's limit is the only bound that raw rows can reach.
3. **Timeline (journal page).** Each page request performs F(selected). The
   eligible children are decided in the **same** Loom snapshot as the page's
   facts (`RetainedJournal.page` already checks family eligibility there).
   Every eligible child without a proven dispatch link gets one family-only
   link. The page whose time range contains the child's `time.created` shows
   it: the first page also shows children created before the first event, and
   the last page those created after the last. Placement depends only on the
   eligible child and the page's own facts. Over the ceiling, or if the read
   is unavailable, the page shows the single nonrevealing notice in place of
   family-only links, and dispatch-bound links are admitted one by one as
   usual. The parent's own facts and continuation never depend on F.
4. **Consolidated walk (statistics).** Level order from the selected Session S.
   Within a level, order is (`time.created`, ID). For each node, F(node). Its
   location-admitted children are pre-checked for B1 by **one**
   EngineeringHistory eligibility call per level, which throws on a Store
   error and never folds an error into "not eligible". Only pre-eligible
   children join the next level. A visited set rejects a second arrival
   (malformed data), which makes the descendant scope unavailable.
   - **Raw bounds** (rows the site may not show can reach them): any F over C,
     or more than R_max = 20,000 raw rows read in the walk. Either makes the
     **descendant scope unavailable**. The selected Session's own figures stay.
   - **Eligible bounds** (only eligible Sessions and facts reach them): at most
     N_max = 500 descendant Sessions read, and ARS-020's budget of counted
     facts. Reaching either gives a **subtotal**, with evidence that an
     eligible member was not counted.
   - **Final decision:** one EngineeringHistory call, one snapshot, one
     boundary. B1 is decided again for S and every member. A member that is
     ineligible now is dropped with its subtree, with no bridging. If such a
     member had spent an eligible bound, the descendant scope is
     **unavailable**, so that a now-protected member cannot shape a subtotal.
   - **Tally:** the union of own and descendant facts, each counted once:
     finished tool calls; skill calls and loads with skill, agent and
     Action/task groups and the included, not included and unchecked content
     counts; and journal entries by recorded acting agent (team). It counts
     all of each member's eligible facts, never loaded pages. Own figures are
     the selected Session's alone.
5. **Coverage words.** Own scope: available, not counted, or unavailable
   (BR-012). Consolidated scope: **subtotal for the Sessions counted**, or
   **unavailable**. "Complete" is shown only if U2 is settled in favor.
   Neither the reason for an unavailable answer nor a raw count is serialized.
6. **Catalog.** ADR-004 unchanged except that the native read adds
   `parentID: null`. The cursor carries it (source above); Q-W W5 confirms it.
7. **No hollow-child gap.** Enumeration comes from native rows, never from
   Loom's ledger or dispatch bindings. An eligible child with no recorded
   facts is still found, linked and counted as a member with no facts.

**Proposed bounds** (S-W confirms or lowers them; none may rise without a new
cost measurement): C 2,000 rows per family read; R_max 20,000 raw rows per
walk; N_max 500 descendant Sessions per walk. These replace ADR-009's 40
pages, 400 reads and 200 counted Sessions.

## Old draft semantics and this decision at large family sizes

| Aspect | Published `168b104d` (ARS-020) | ADR-009 drafts | This decision (BR-010/BR-012 at `6cae1e8b`) |
| --- | --- | --- | --- |
| Where children appear | Child links on the first journal page | A **Child Sessions** header list, 20 per batch | Only in the parent's Timeline: dispatch-bound or family-only links, at their times, on every page; no header or menu |
| More than 50 children | 51st and later silently absent | Paged by cursor, up to 40 pages | All eligible children, from one call, up to C = 2,000 raw children |
| Above the bound | — (silent) | Option B: unavailable | Single nonrevealing notice; dispatch links kept (owner decision U1) |
| Statistics scope | Session plus direct children ≤ 50, one row per member, no total | Own, plus one subtotal of skill measures over descendants (200 max) | Own **and** consolidated over all eligible descendants at any depth, for every measure, team and breakdown |
| Team counts | Selected Session only | Not built | Entries by agent across all pages and contributing Sessions, including agents seen only in descendants |
| Dependence on loaded pages | None | None | None: tallies read every eligible fact in one snapshot |
| Coverage words | `children_read` (host qualified) | `lists` and `not_counted` | Subtotal or unavailable for the consolidated scope; "complete" only under U2; eligible omission evidence only from eligible bounds |
| Membership read | One prefix, directory-scoped | Cursor pages, reordering possible | One statement per family read |

## Decision needed

**U1 (owner; blocks implementation).** Every bounded option must let rows the
site does not show decide **whether** a family answer is available (ADR-009's
proof). The owner chose to investigate D (`caeaf386`) rather than accept that
for option B. D has now turned out to carry the same kind of bit (R2)
together with lag and retention. The question:

> When one Session has more than **2,000** child Sessions in the project
> (counting children in other directories, in workspaces, or over the journal
> ceiling, which this site does not show), or when one consolidated statistics
> read would have to read more than **20,000** such rows, may the site show the
> single "unavailable" answer for that Session's family-only child links and
> consolidated statistics? Its own statistics, its journal and its dispatch
> links stay available.
>
> (a) Yes, per family read (option W, recommended).
> (b) No; use one project-wide bound instead (option PW). Every family answer
> reads the whole project, which costs more on every request, and all family
> answers become unavailable when the project has more than P Sessions.
> (c) Neither: child links beyond each parent's eligible-only reach and
> consolidated statistics stay unbuilt; own statistics only (R0).

**U2 (requirements owner; does not block).** BR-012 allows "complete" only when
"eligible membership … [is] established". Under W, each family list is one
complete statement, but the lists of a walk are read at successive moments
within one request. Does that establish membership for the word "complete"?
Under PW the whole tree comes from one statement. Until this is answered, the
consolidated scope is shown as a subtotal.

**Not needed.** No user decision is needed for database parent or time
columns, retention of an inventory, a freshness delay or an access change.
The design uses none of them. `limit` above 50 is within the public list
schema, and the call is the same project-scoped API the catalog already uses.
The operator's eventual-consistency decision `47e370ca` is not stretched:
every read is fresh, as in ADR-011 §6.

## Consequences

- **Good.** No silent cutoff at 50, no hidden alias-path children, and no
  paging uncertainty. Grandchildren and team counts are consolidated. Nothing
  new is stored, there is no lag and no not-ready state. The design reuses
  ADR-011 and EngineeringHistory unchanged in kind.
- **Price.** Every journal page reads its parent's whole child list, at most
  C + 1 rows. A statistics request makes up to N_max + 1 native calls. Native
  row payloads (titles, metadata and permission rules of unshown children)
  pass through memory for the length of the request, as the catalog's do.
  The per-family availability bit of U1 remains.
- **Placement cost.** A family of n admitted rows needs ⌈n/50⌉ placement
  snapshots on the host's thread. W8 measured about 1.2–1.8 ms each (reader
  cost only), so about 70 ms at n = 2,000.
- **Superseded.** ARS-020's direct-child statistics, ADR-009's cursor paging
  and walk bounds, and the D investigation, if the owner chooses U1 (a).
  ADR-009's impossibility argument and Q1/Q-D1 findings stay valid history.
- **Neutral.** No change to capture, the Loom Store schema, permissions,
  ADR-006 Actions/Plans, titles (ADR-010) or the witness fallback (ADR-005 §B).

## Confirmation

**Q-W (owner: reviewer). Stock 2.5.1 and 2.6.1 reviewed builds, isolated
profile, synthetic data only, two host processes on one disposable database,
native APIs only (Q-D1 method).**

- **W1 Size:** with 1,200, 2,000 and 2,001 children, one call with
  `limit: 2001` returns 1,200, 2,000 and 2,001 rows. There is no cap at 50 and
  no truncation.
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
  least three pages keeps both filters under concurrent updates. Forks
  appear; children never do.
- **S-W cost:** p50, p95 and maximum latency, response bytes and heap
  high-water for F at 50, 500 and 2,000 children; and a consolidated walk over
  70 × 2 levels and over 500 descendants, at 10,000 and 50,000 project
  Sessions. Proposed acceptance: F at C with p95 ≤ 250 ms, and a walk at N_max
  with p95 ≤ 2 s. If the owner states other figures, those apply.

**Conformance (owner: implementer, independent reviewer)**, through the real
Store, journal, handles and routes, with native reads faked to Q-W's
observed behavior:

- **K1 No protected influence:** under the ceiling, adding any number of
  protected children leaves every serialized Timeline page, continuation and
  statistics answer byte-identical. The protected children include other
  directory, workspace, over-journal-ceiling with descendants, and orphans of
  a deleted parent. Property-based.
- **K2 Above 50:** with 70 and 1,200 eligible children, each appears exactly
  once across the Timeline pages, with none in a header or menu and no cutoff.
- **K3 Over the ceiling:** the notice replaces the family-only links,
  dispatch links stay, the consolidated scope is unavailable and own figures
  remain.
- **K4 BR-012 examples:** 7 at the root and 4 at the child; two dispatches do
  not double a child's loads; 5 entries for one agent, plus a descendant-only
  agent; every breakdown reconciles; results are identical whichever Timeline
  pages were loaded.
- **K5 Bounds:** an N_max or fact-budget subtotal (eligible omission evidence)
  is distinguished from a Session excluded by the journal ceiling, which
  leaves no trace. A member that spent the budget and is ineligible at the
  final snapshot makes the scope unavailable.
- **K6** An unavailable placement batch never gives a smaller list or count.
- **K7** A hollow eligible child is linked and counted as a member with no
  facts.
- **K8** A Session reached twice makes the scope unavailable; facts are
  counted once.

**Installed proof (owner: reviewer):** BR-010 and BR-012 "Verification
semantics" on the installed candidate.

**Reconsider if** W1 or W3 fail (OpenCode caps `limit` or splits the read);
S-W misses its figures at C or N_max (then consider PW, a parent-keyed
database read under a new owner grant, or D); OpenCode adds a workspace-aware
list or a count; or the owner chooses U1 (b) or (c).

## References

- ADR-009 (unmerged; branch `arch/adr-009-family-d-investigation-e3d57090`,
  `6207e92`): impossibility of eligible-only bounded prefixes, options A–D,
  Q1 (`8d6bfc56`) and Q-D1 (`c0479b65`) results, D residuals R1–R4.
- Critic QA `e96de78c` (concerns `c071b313`, `ae160211`).
- [ARS-020](../spec/ars-020-session-skill-load-statistics.md): measures and
  the earlier direct-child scope.
