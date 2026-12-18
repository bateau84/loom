---
type: Architectural Decision
title: ADR-013 — Read each parent's whole child list in one native call per request to establish family membership and creation times for the Timeline and for inclusive statistics
description: "Candidate W: a Session's immediate children come from one unpaged native list call per request ({ project, parentID, limit: C + 1 }), one SQLite statement at the pins, admitted (real path, ADR-011 placement, B1) before anything is placed, continued or counted. Timeline pages bind the exact ordered occurrences already shown and either carry family notes for the whole chain or never do. Session handles are sealed to (native ID, creation time), with no table or cap. Inclusive figures are always a qualified subtotal walked over eligible descendants. Facts recorded before a Session's current creation time are not attributed to it. Root-rail churn gaps get a stable-order fix that needs the designer's choice of order. Family A (the ceiling signal) and Dispatch A are pending operator choices; no source permission is added."
tags: [architecture, history, dashboard, sessions, statistics, hierarchy, timeline]
timestamp: 2026-12-18T00:00:00Z
---

**Status:** Proposed, third revision. W is a **candidate**, not an approved
direction. Implementation is blocked on the operator's pending **Family A**
choice (see "Decision needed"); nothing here assumes it. **Dispatch A** is a
separate pending operator choice, owned by another architect. Not
implemented, not reviewed after this revision, not installed. Loom Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5`.

**Authorities.** Requirements `6cae1e8b` (BR-010, BR-012) and DS-004 at exactly
`8cb7dcb7`, not `3fec195`. The two commits are siblings on `168b104d`; this
branch contains `6cae1e8b` only, so a DS-004 link opens an older file and the
citations are to `8cb7dcb7`. U2 is settled by the caller: inclusive figures
are **always a qualified subtotal**, never a recorded total.

**What this revision answers.** Critic QA `633a3ce4` (fail: changes required,
"Preserve W as candidate"), concerns `b46d4a08` and `dbcc014c`, designer
concern `ea893694`, reviewer Q-W assessment `955b4a80` (inconclusive overall)
and concern `5e23af2e` (deletion and recreation of a native ID). The earlier
findings it builds on still stand: ADR-009's impossibility proof, Q1
`8d6bfc56`, QA `e96de78c` and concern `ae160211`. They govern every
cursor-paged read, including the rail.

**Scope.** This decision covers family membership, creation time, Timeline
family notes and their paging, inclusive statistics, Session handles as far
as family reachability needs them, and root-rail paging. It does not decide
dispatch identity or binding.

# Read each parent's whole child list in one native call per request

## Decision

**The family read.** When an answer needs a Session X's immediate children,
the owner makes one native call, F:

```text
F(X) = ctx.session.list({ project: <owner project>, parentID: X, limit: C + 1 })
```

The call has no `directory`, `cursor` or `order`, and nothing from it is kept
after the answer. At the pins F is one SQLite statement (see "Evidence").
With at most C rows, F is X's whole child set in the project at one instant.
With C + 1 rows, X is **over C**.

Every row is admitted before it can affect anything shown, placed, continued
or counted, in this order:
1. same project and parent, or the read fails;
2. `sessionIsLocal` (real path);
3. ADR-011 placement, in snapshots of at most 50 IDs taken after F;
4. B1, decided in the answer's one Loom snapshot.

The result is X's **eligible family** E(X). Each member is identified by its
**incarnation**, the pair (native ID, native `time.created`), never by its ID
alone (see "Identity across deletion").

**Uses.**
1. **Family notes (BR-010, DS-004).** Every member of E(X) that no call in
   this read links to gets one **Child Session created** note at its creation
   time, or under **Time unknown** if that time is not comparable. Notes are
   paged together with X's events as one ordered sequence (rules 4 and 5).
   The current sources give historical tool facts no child ID, so in retained
   history every eligible child gets a note, whatever Dispatch A decides
   about new evidence.
2. **Inclusive statistics (BR-012).** A walk over eligible descendants at any
   depth feeds one EngineeringHistory snapshot. The result is always shown as
   **Subtotal · counted Sessions only** (U2).
3. **Root rail.** `parentID: null` is used, so children are never listed and
   missing parents are never promoted. A Session whose parent was deleted
   keeps its `parent_id` and stays off the rail. Paging is covered by rule 9.

**Why W.** OpenCode's `limit` has no maximum and one call is one statement,
so a whole child list can be read without cursor paging and its hazards.
ADR-011 settles workspace placement. What remains is the proven trade-off: a
bounded read of every eligible child cannot also make availability
independent of rows the site does not show. That signal is **Family A**, the
operator's choice.

## Satisfies

- [BR-010](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md)
  at `6cae1e8b`: top-level only; no promotion of a missing parent; children
  "through its immediate parent's Timeline, never a header list"; "OpenCode's
  established creation-time family relationship"; B1; an empty but eligible
  journal stays browsable; no bridging or gap hints; nothing presented as
  exhaustive; family-only placement by proven creation time, otherwise
  unknown; "after restart as well as live"; no silent cutoff above 50.
- [BR-012](../../requirements/requirements/learning-retrospectives/br-012-session-statistics-by-scope.md)
  at `6cae1e8b`, with U2 settled as subtotal only: descendants at any depth;
  team across all pages and depths; each Session and fact counted once; one
  consistent read; omission only with evidence; nothing revealed through
  counts, labels, reasons or navigation; no salvage by dropping a
  contributor; the statistics budget kept distinct from the journal ceiling.
- DS-004 at `8cb7dcb7`:
  - "Decide family-only placement across pages, not from calls loaded so far.
    Don't insert a speculative link and retract it on page two."
  - "Use the existing Timeline continuation for both kinds of row, including
    undated rows. Keep any permitted continuation reachable even with no
    events."
  - "An interrupted continuation keeps still-admitted rows and offers Retry
    there; a changed read starts fresh."
  - "the statistics budget does not gate links"
  - the read states "separately for team and tool/load coverage"
  - "Never replay stale links or follow a substitute."
- [OC-003](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new source, capture, retention or export.
- Not satisfied here: Family A and Dispatch A (operator), call binding
  (separate decision), the wire (an ARS amendment), installed proof.

## Depends on

- [ADR-004](adr-004-local-host-session-catalog-without-pairing.md): the
  catalog, step paging, continuation handles. Rule 8 amends its Session
  handle rule.
- [ADR-005](adr-005-live-witnessed-session-timeline.md) §B: `parentID` is
  written at creation; a fork has no parent; witness family links, which stay
  a separate path.
- [ADR-007](adr-007-retained-session-journal-and-entry-evidence.md#family-links-b1):
  journal eligibility, the fact rule, one snapshot, B1, and the consumed-range
  continuation.
- [ADR-011](adr-011-database-workspace-admission.md): placement admission.
- [ADR-012](adr-012-opencode-host-compatibility-profiles.md): the reviewed
  builds.
- [DS-004](../../design/design-spec/ds-004-loom-ltd-journal.md) at `8cb7dcb7`.
- The separate dispatch decision, for one input only: which eligible children
  a call links to anywhere in the read, decided in the answer's snapshot, with
  each target identified by its incarnation.

## Problem

At `168b104d`, children come from `{ project, directory, parentID, limit: 50 }`
sliced to 50 (`src/plugin.ts:2714–2718`, `src/session-journal.ts:118–131`).
That silently drops children after the 50th, hides children whose directory
is another spelling of the same real path, never counts grandchildren, and
counts team from loaded entries (`ea893694`). Paging that list instead
reopens ADR-009's prefix conflict (`e96de78c`).

The second revision of this ADR (`bea03806`) left six structural defects
(`b46d4a08`, `dbcc014c`, `5e23af2e`):

1. Its continuation digest did not bind occurrence order, targets or
   repeated occurrences, and did not define failure in the middle of a chain.
2. Handles came from a shared table capped at 2,000 entries that never
   evicts (`src/session-catalog.ts:21–24,71–96`), so reachability depended
   on earlier visits.
3. K1 was not a controlled test, and K5 conflated the two ceilings.
4. Reading exactly N_max descendants was treated as evidence of an
   omission, and the fact budget did not cover team counts.
5. Native IDs were treated as lifelong identities, although a deleted ID
   can be recreated.
6. The rail's cursor paging was observed to miss a root during churn (Q-W W5).

## Evidence

Source: OpenCode `d98c6c18` (2.5.1) and `a16cfc23` (2.6.1).

- `limit` has no maximum (`protocol/src/groups/session.ts:117–119`;
  `core/src/session.ts:445`, 2.6.1 `:460`).
- One call is one statement (`core/src/session/store.ts:160–201`).
- `parentID: null` lists roots (`store.ts:171–174`; `schema/src/session.ts:79–89`).
- Rows carry `parentID` and `time.created` (`schema/src/session.ts:32–57`).

Observed in Q-W (`955b4a80`, stock 2.5.1 and 2.6.1, synthetic, isolated;
a bounded feasibility check of the source, not product qualification):

| Item | Result |
| --- | --- |
| W1 | **Pass** on both builds: one call with `limit: 2001` returned exactly 1,200, 2,000 and 2,001 unique children, each with its numeric `time.created`, project and parent. `cursor.next` was truthy even at 1,200, so completeness is judged by row count, never by the cursor |
| W2 | **Partial.** A moved child in an alias path and one in a subdirectory stayed in the family list; a child moved to another git project was excluded. Not shown: a same-path foreign project, actual placement and `sessionIsLocal` enforcement, a non-default workspace, forks (no fork method on `ctx.session`) |
| W3 | **Pass**: 1,000 reads during create, rename, archive, restore, move and remove cycles, with no duplicate, out-of-scope or missing permanent child. Not a system-call proof |
| W4 | **Pass for live Sessions**: no change to `time.created` or `parentID` through rename, archive, restore or move. Creating an existing live ID with another parent returned the original, unchanged. **After deletion**, recreating the same ID 30 ms later succeeded with a **different** `time.created` and parent (`5e23af2e`) |
| W5 | **Filters pass; forks unproven; a gap was observed**: `{ project, parentID: null }` pages kept both filters, but during root renames one chain showed 13 of 14 owner roots |

## Rules

These are architectural constraints; the specification fixes the wire.

### Family read and admission

1. **F.** F(X) as above, with C = 2,000 proposed. Every row must have a string
   `id`, `parentID === X`, the owner's project and a numeric `time.created`.
   A row that fails, a duplicate ID or more than C + 1 rows **fails the read**.
   No row is ever skipped. Nothing is cached across requests.
2. **Admission order.** `sessionIsLocal`, then ADR-011 placement (an
   unavailable snapshot makes F **unavailable**, never smaller), then B1 in
   the answer's snapshot. A row naming a fork fails the read.
3. **Creation time.** Only the incarnation's native `time.created` dates a
   note. Update time, first activity, title, agent, Action and nearby events
   are never used. A time that is not comparable with the journal's time
   class goes under **Time unknown**.

### Timeline sequence and continuation

4. **One ordered occurrence sequence, recomputed whole on every page.**
   - **What is in it.** The parent's eligible retained facts, plus one note
     per member of E(X) not linked by any call in the read.
   - **Ordering key.** (time class, time, rank, stable key). Facts rank
     before notes. A fact's stable key is its ledger `seq`; a note's is its
     incarnation. Ties stay together as a tie group, with "Relative order
     unknown" where DS-004 requires it. The undated group, notes included,
     follows the dated sequence.
   - **Occurrence identity.** Each occurrence has one identity:
     - a fact: its existing consumed-range meta, plus any call control's
       target incarnation, or `unbound`, as the dispatch decision supplies
       it;
     - a note: its incarnation.

     Repeated calls to one child are separate occurrences.
   - **Pages.** A page takes the next k occurrences from the server-side
     position and does not end inside a tie group unless the group alone is
     longer than a page. A parent with no events still has pages for its
     notes.
5. **Continuation binds the ordered prefix.** The server-side position keeps
   the number of occurrences consumed and a hash of the ordered list of their
   identities. It never leaves the owner. The next page recomputes the whole
   sequence in its own snapshot and continues only if the first n identities
   hash the same. Otherwise the read has **changed** and starts fresh.
   Examples of a changed read:
   - a dated note now sorts before undated notes already shown;
   - the first of two links to one child is lost while the second remains;
   - a target was recreated;
   - a child gained or lost eligibility inside the consumed range.

   A child created later sorts after the consumed range and changes nothing.
6. **A chain carries family notes throughout, or never does.**
   - **Mode is fixed on the first page.** If F succeeds there, the chain
     carries family notes. If F is unavailable or over C there, the chain
     shows the parent's events with **Child Session navigation unavailable**
     on every page and never adds a note later.
   - **Mid-chain failure.** In a chain that carries notes, a later page whose
     F or placement read fails, or whose Store read fails, is
     **interrupted**: no page is served, loaded rows stay, and Retry repeats
     the same continuation.
   - **Over C mid-chain.** A later page whose F is over C cannot validate the
     notes already shown, so the read has **changed** and starts fresh,
     never spliced.
   - **Witness fallback.** Family notes exist only on the retained scope. The
     witness fallback (ADR-005 §B) keeps its own witness family links,
     unchanged, and gets no notes and no inclusive figures.

### Inclusive statistics

7. **Walk.** Level order from S. Within a level, order is by incarnation. Each
   node is read with F, and its admitted children are pre-checked for B1 by
   one EngineeringHistory call per level, which throws on a Store error and
   never folds one into "not eligible". Only pre-eligible children join the
   next level. A second arrival at an incarnation makes the descendant scope
   unavailable. The answer issues no handles.
   - **Raw bounds.** Rows the site may not show can reach these.
     - F over C at any node reached by the walk.
     - More than R_max = 20,000 raw rows read in the walk.

     Either makes S's inclusive figures unavailable, shown as **This Session
     only · descendant coverage unknown**.
   - **Eligible bounds.** Only eligible Sessions and facts reach these.
     - N_max = 500 descendant Sessions read. The walk claims an omission only
       if at least one more pre-eligible member remains unread **and** is
       eligible in the final snapshot. Reading exactly 500 with none left is
       not an omission.
     - One budget of counted eligible **journal entries**, every fact kind
       under the fact rule. It covers team counts and the tool and load
       measures, which are subsets. Reaching it is evidence that an eligible
       member's facts were not all counted.
   - **Final snapshot.** One EngineeringHistory call, one boundary. B1 is
     decided again for S and every member. A member that is ineligible now is
     dropped with its subtree. If it had consumed an eligible bound, the
     scope is unavailable.
   - **Tally.** Facts counted once each, across S and its members: finished
     tool calls; skill calls and loads with their skill, agent and
     recorded-work groups and Included, Not included and Not checked counts;
     and team entries by agent ("Entries, not people"). Family notes count
     nothing. Two dispatch calls count twice as tool calls; their shared
     child's facts count once.
   - **Attribution limit.** A fact counts for a member, and for S's own
     figures, only if its recorded time is comparable with the incarnation's
     `time.created` and not earlier than it. If any fact is excluded by this
     rule, every affected figure says so with the same qualification.
   - **Coverage, stated separately for team and for tools and loads.**
     Inclusive figures are always **Subtotal · counted Sessions only**. When
     a figure cannot be counted it is instead **This Session only ·
     descendant coverage unknown**, **Not counted** or **unavailable**, as
     DS-004 defines them. Own figures follow BR-012. No reason or raw count is
     serialized.
   - **Links are independent.** The statistics bounds and failures never add,
     remove or disable a Timeline note.

### Handles

8. **Session handles are sealed to the incarnation.** A handle is an
   unforgeable, authenticated encryption of (native ID, `time.created`) under
   a key that lives as long as the owner. It is deterministic, so one
   incarnation has one handle for the owner's life. It reveals nothing and
   needs no table, so it has **no cap** and does not depend on earlier visits.
   This replaces ADR-004's rule of random handles kept in a capped map that
   never evicts. The entry handles already seal their content the same way
   (`src/session-catalog.ts:99–125`).
   - **Opening a handle.** Every read re-admits the incarnation: native
     `get`, the same `time.created`, `sessionIsLocal`, placement, then B1
     where it applies. A recreated ID has another `time.created`, so an old
     handle is **unavailable** and never resolves to its replacement ("Never
     follow a substitute").
   - **Unaffected.** The page's own title-state bound (`TITLE_BOUND`) is a
     presentation cache and does not limit reachability. The handle for the
     ADR-005 §B witness fallback, whose Session may be deleted, stays bound
     to the witnessed native ID, unchanged.

### Root rail

9. **Rail paging.** Q-W W5 showed that the cursor chain sorted by update time
   can miss a root updated during the chain, as Q1 showed for the
   directory-scoped list. Two parts:
   - **(a) Interim correction, independent of any choice.** No rail state may
     present a chain as complete. `end-reached` means that this chain reached
     its end, not that every root was shown. "No top-level Sessions to show"
     is allowed only when one native read, a single statement, returned no
     row at all. ADR-004's paging is otherwise unchanged.
   - **(b) Structural fix, pending the designer's order decision.** Each
     request reads `{ project, parentID: null, limit: L + 1 }` in one call
     (L = 2,000 proposed, confirmed by S-W). It admits the roots and pages
     them server-side by `time.created`, newest first, then incarnation. A
     root updated during a chain cannot move, so no root that exists and
     stays admitted for the whole chain is skipped or repeated. A root
     created during the chain appears on a fresh read. Above L, the rail
     falls back to (a), with ADR-004's existing project-wide `scan-incomplete`
     signal and no new signal class.

     This changes the rail's visible order from "recently updated" to
     "recently created", which is the designer's call under DS-004. The
     alternative, keeping update order by retaining each chain's ID list,
     would be new retention and needs the operator.

**Proposed bounds** (S-W confirms or lowers them): C 2,000; R_max 20,000;
N_max 500; L 2,000.

## Identity across deletion: historical-link safety limits

Q-W W4 and `5e23af2e`:
- a **live** Session's parent and creation time do not change, and creating
  an existing live ID returns the original;
- a **deleted** ID can be recreated with a different parent and creation
  time;
- deletion leaves no tombstone (Q-D1 (c));
- the retained journal selects facts by ID alone (`src/retained-journal.ts:129`).

| Question | Supported by sources | Supported fallback in this decision | Missing proof (stays unclaimed) |
| --- | --- | --- | --- |
| Is X a child of P? | The current native record's creation parent, as of the read | Notes and inclusive membership use only the current record | That X was P's child when its older facts were recorded |
| Is this the same Session as before? | For live Sessions, yes (W4) | Identity is the incarnation (ID, `time.created`). Handles, note identities and walk members all carry it, so a recreated ID gets a new handle and changes a continuation | A native incarnation identifier or tombstone. Detection relies on `time.created` differing, which W4 observed |
| Whose are facts recorded before `time.created`? | Not established | They are not attributed to the incarnation in any statistic, own or inclusive, and the affected figures are qualified | Whether they belong to a deleted predecessor or come from a clock step |
| Which call dispatched the noted child? | Historical tool facts carry no child ID | A note says "Family relationship only" and never names a call | Any call-to-child binding in history (Dispatch A) |
| A deleted child | Absent from F | No note and no membership; its facts stay in the Store and are reachable only through a handle already issued, which is then unavailable | Its earlier membership |
| A child moved out of scope | Present in F, refused at admission | Treated as not eligible: no note, its subtree not reached, no bridging | — |

**Clock premise.** The attribution limit assumes that Loom's recorded times
and OpenCode's `time.created` share the host's wall clock. A backward clock
step can exclude a genuine fact, and that case fails closed with a qualified
figure.

**Noticed outside this scope (owner: ADR-007).** The retained journal of a
recreated ID still shows the earlier incarnation's facts, and B1 counts them
against the journal ceiling. This decision does not change ADR-007.

## Options and comparison

| Option | Bounded | Every eligible child | Eligible-only answers | Signal or cost | Disposition |
| --- | --- | --- | --- | --- | --- |
| **W. Whole family read (candidate)** | Yes | Within C | Within C and R_max | The Family A signal, per family read | Candidate; needs Family A |
| PW. Whole project read per request | Yes | Within P | Within P | A project-wide signal; the whole project read on every request | Alternative in Family A |
| B-paged (ADR-009) | Yes | Unproven under churn (Q1) | Within the ceiling | Same signal as W | Superseded by W |
| D. Background index | Yes | After the lag | Yes | R1–R4: lag, project-wide signal, retention | Not needed; `caeaf386` and `47e370ca` do not cover its signal or retention |
| DB. Parent-keyed database read | Yes | Within C | Within C | Columns beyond ADR-011's five | Needs a new grant; not proposed |
| Defer | — | Flat access kept | — | No family notes or inclusive figures | Required fallback if Family A is declined |

## Decision needed

**Family A (operator, pending).** This is unchanged in substance. It now
states each effect exactly (`dbcc014c`):

> If a Session X has more than **C = 2,000** child Sessions in the project,
> counting ones this site does not show:
> - X's Timeline shows **Child Session navigation unavailable** instead of
>   family notes, so X's children, and everything below them, cannot be
>   reached on the site;
> - X's inclusive figures, and those of every ancestor whose walk reaches X,
>   read **This Session only · descendant coverage unknown**.
>
> If one inclusive read would have to read more than **R_max = 20,000** raw
> rows, only that Session's inclusive figures read **This Session only ·
> descendant coverage unknown**. No Timeline note anywhere changes.
>
> Eligible-only bounds (500 descendants, the entry budget) only make figures
> a subtotal with evidence. They never affect navigation.
>
> Is this acceptable (A)? The alternatives are a project-wide bound (PW), or
> deferral.

**Sequencing constraint, independent of the choice.** Until Family A is
accepted, the roots-only rail must not replace the flat catalog. That would
cut off every child with no reachable path (QA `633a3ce4`, "defer without
cutting off flat access"). ADR-004's flat catalog stays the navigation.

**Dispatch A** belongs to the other architect. This decision works under
either outcome: notes cover every child that no call links to.

**Designer.** Choose the rail order for rule 9 (b): created-desc, or keep
update order. Keeping update order needs per-chain retention and therefore
the operator.

**Not needed:** database columns, an index, retention, a delay or a new
source. The sealed handles replace a capped table with a key held for the
owner's lifetime: less retention, not more.

## Consequences

- **Good.** No silent cutoff and no splicing. Pages are bound to the exact
  occurrences already shown. Reachability no longer depends on earlier visits.
  A recreated ID can never stand in for its predecessor. Inclusive figures
  never claim completeness or a false omission.
- **Price.**
  - Every Timeline page recomputes the whole merged sequence and reads F.
  - A walk makes up to N_max + 1 native calls.
  - A busy parent restarts readers more often.
  - Pre-creation facts of a recreated ID disappear from statistics, with a
    qualification.
  - The sealed handles amend ADR-004.
  - A rail ordered by creation time is a visible change.
- **Neutral.** No change to capture, the Store schema, permissions,
  ADR-006, ADR-008 or titles, and no change to the witness fallback except
  that it stays separate.

## Confirmation

**Q-W, still open (owner: reviewer; isolated, synthetic).**
- W2:
  - a same-path foreign project absent;
  - a non-default workspace child refused by placement;
  - `sessionIsLocal` enforced, admitting an alias path and refusing another
    directory;
  - fork behavior through a supported host path, if one exists.
- W5 for rule 9 (b): during root churn, every root that exists throughout a
  chain appears exactly once in it.
- W6: recreating an ID makes an old handle unavailable, changes the
  continuation, and excludes pre-creation facts.

**S-W cost** (owner: reviewer): F at 50, 500 and 2,000 rows; a merged
Timeline page at 2,000 notes; a walk at N_max; the rail at L; each at 10,000
and 50,000 project Sessions. Proposed targets: F p95 ≤ 250 ms, a walk
p95 ≤ 2 s.

**Conformance (owner: implementer, independent reviewer):**
- **K1 Controlled equivalence.** Fixed clock, seeded randomness, and both caps
  held fixed and not reached. Two families with the same eligible set, one
  also holding any number of protected children (other directory, workspace,
  over the journal ceiling with descendants, orphans of a deleted parent),
  give semantically equal answers. That covers every page, continuation
  decision and statistics answer, after mapping continuation tokens by first
  appearance. Admission denial and re-check cases are tested separately.
- **K2** Above 50, with 70 and 1,200 eligible children and 0, 3 and 500
  parent events: each note appears exactly once in merged order, nothing is
  in a header or menu, and nothing is retracted. With 2,001 eligible Sessions
  visited, every handle still opens.
- **K3 Changed read**, on the merged order: a dated note that now sorts before
  undated notes already shown; the first of two links lost; a target
  recreated; eligibility changing inside the consumed range. Each starts
  fresh. A child created later does not.
- **K4 Failure mid-chain:** F, placement or Store unavailable on page 2 means
  interrupted, loaded rows kept and Retry on the same continuation. F over C
  on page 2 means changed and fresh. A chain whose first page had no family
  never adds notes.
- **K5 split:**
  - (a) F over C at the selected Session: the notice replaces notes, and
    inclusive figures are unavailable.
  - (b) F over C at a descendant D: the ancestors' inclusive figures are
    unavailable, their notes are unchanged, and D's Timeline shows the
    notice.
  - (c) R_max exceeded with no node over C: only S's inclusive figures are
    affected; no note changes.
  - (d) N_max or the entry budget: a subtotal with evidence, which reading
    exactly 500 with none left does not produce, and no navigation change.
- **K6** BR-012 and SC-012 examples: 7 at the root and 4 at the child; team
  counted across pages and depths; separate coverage for team and for tools
  and loads; results independent of which pages are loaded.
- **K7** An unavailable placement snapshot never gives a smaller set or
  figure.
- **K8** A hollow eligible child gets a note and counts as a member with no
  facts.
- **K9** A second arrival at an incarnation makes the scope unavailable;
  facts are counted once.
- **K10** Pre-creation facts are excluded and qualified; a live reuse leaves
  every answer unchanged.

**Reconsider if** OpenCode caps `limit` or splits the read; S-W misses its
targets; OpenCode exposes an incarnation identifier or tombstone, or a
workspace-aware list; the operator chooses PW or deferral; or the designer
keeps update order for the rail.

## References

- ADR-009 (unmerged; `arch/adr-009-family-d-investigation-e3d57090`,
  `6207e92`): the prefix impossibility, Q1 `8d6bfc56`, Q-D1 `c0479b65`, D's
  residuals.
- Critic QA `e96de78c`, `633a3ce4`; concerns `ae160211`, `dbcc014c`,
  `b46d4a08`, `ea893694`, `5e23af2e`; Q-W `955b4a80`.
- [ARS-020](../spec/ars-020-session-skill-load-statistics.md).
