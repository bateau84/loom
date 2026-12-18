---
type: Architectural Decision
title: ADR-013 — Read each parent's whole child list in one native call per request to establish family membership and creation times for the Timeline and for inclusive statistics
description: "Candidate W: a Session's immediate children come from one unpaged native list call per request ({ project, parentID, limit: C + 1 }), one SQLite statement at the pins, admitted (real path, ADR-011 placement, B1) before anything is placed, continued or counted. Timeline pages bind the exact ordered occurrences and tie boundaries already shown, never splice, and separate interruption from known loss. Inclusive figures are always a qualified subtotal. Session identity stays the native ID, as on every existing route; a deleted ID can be reused, and no supported source proves which incarnation a recorded fact belongs to, so that limit goes to the operator as decision I. Family A, Dispatch A and the rail-order threshold signal are also pending. No grant, implementation, database access or publication."
tags: [architecture, history, dashboard, sessions, statistics, hierarchy, timeline]
timestamp: 2026-12-18T00:00:00Z
---

**Status:** Proposed, fourth revision. W is a **candidate**. Implementation is
blocked on three operator choices, none of which this document assumes:
- **Family A**, the ceiling signal;
- **I**, Session identity across deletion (new in this revision);
- **Rail threshold**, folded into Family A's question.

**Dispatch A** belongs to another architect and is also pending. Nothing is
implemented, reviewed after this revision, installed or published. Loom Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5`.

**Authorities.** Requirements `6cae1e8b` (BR-010, BR-012); DS-004 at exactly
`8cb7dcb7` (not `3fec195`); designer decision `2e97ff52` on rail order.
`6cae1e8b` and `8cb7dcb7` are siblings on `168b104d`; this branch contains
`6cae1e8b` only. U2 is settled by the caller: inclusive figures are always a
qualified subtotal.

**What this revision does.** It answers critic QA `6abec105` (fail, changes
required) and concerns `2142d30f` and `0a43c444`, which review revision 3
(`83f3e69`).
- **Withdrawn:** revision 3's incarnation machinery, namely handles sealed
  to (ID, creation time), "every read re-admits the incarnation", and the
  attribution limit by recorded time. It contradicted the settled O2 and O3
  rules (ADR-011, "Open owner questions"), and timestamps do not establish
  where a fact came from.
- **Kept:** the corrections that do not depend on identity.

Earlier findings still govern: ADR-009's prefix proof, Q1 `8d6bfc56`, QA
`e96de78c` and `633a3ce4`, concerns `ae160211`, `b46d4a08`, `dbcc014c`,
`ea893694` and `5e23af2e`, and Q-W `955b4a80`.

**Scope.** Family membership and creation time, Timeline family notes and
their paging, inclusive statistics, Session-handle reachability as far as
family navigation needs it, and the rail. It does not decide dispatch
identity or binding.

# Read each parent's whole child list in one native call per request

## Decision

**The family read.** When an answer needs a Session X's immediate children,
the owner makes one native call, F:

```text
F(X) = ctx.session.list({ project: <owner project>, parentID: X, limit: C + 1 })
```

The call has no `directory`, `cursor` or `order`, and nothing from it is kept
after the answer. At the pins F is one SQLite statement. With at most C rows,
F is X's child set in the project at one instant. With C + 1 rows, X is
**over C**. Each row is admitted, in order, before it can affect anything
shown, placed, continued or counted:
1. same project and parent, or the read fails;
2. `sessionIsLocal`;
3. ADR-011 placement, in snapshots of at most 50 IDs taken after F;
4. B1, in the answer's one Loom snapshot.

The result is the eligible family E(X).

**Identity.** A Session is its **native ID**, exactly as on every existing
route (ADR-004 handles, ADR-005 witness, ADR-006 ties, ADR-007 journal and
B1, ADR-011 admission). This decision neither narrows nor widens that. The
limit that follows from it, ID reuse after deletion, goes to the operator as
decision **I**.

**Uses.**
1. **Family notes (BR-010, DS-004).** Every member of E(X) that no call in the
   read links to gets one **Child Session created** note at its native
   `time.created`, or under **Time unknown** when that time is not comparable.
   Notes and X's facts are paged as one ordered sequence (rules 4–6).
   Historical tool facts carry no child ID, so every eligible child in
   retained history gets a note, whatever Dispatch A decides.
2. **Inclusive statistics (BR-012).** A walk over eligible descendants feeds
   one EngineeringHistory snapshot. The result is always **Subtotal · counted
   Sessions only** (U2).
3. **Rail.** Uses `parentID: null`. Children are never listed and a missing
   parent is never promoted. Paging is covered by rule 9.

## Satisfies

- [BR-010](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md)
  and [BR-012](../../requirements/requirements/learning-retrospectives/br-012-session-statistics-by-scope.md)
  at `6cae1e8b`, as listed in revision 3. BR-012 now includes "Claim an
  omission only with evidence of an omitted eligible member" at the exact
  entry budget (rule 7).
- DS-004 at `8cb7dcb7`:
  - "Keep tied events together with 'Relative order unknown'";
  - "Decide family-only placement across pages … Don't insert a speculative
    link and retract it on page two";
  - "An interrupted continuation keeps still-admitted rows and offers Retry
    there; a changed read starts fresh";
  - "Distinguish repeated calls and family notes by occurrence";
  - "Never replay stale links or follow a substitute".
- Designer `2e97ff52`: newest created first where supported; no new label for
  the threshold; no global sort across the fallback; an explicit fresh first
  page; no automatic refresh; no mixed chains.
- [OC-003](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new source, capture, retention or export.
- Not satisfied: Family A, I and Dispatch A (operator); call binding; the
  wire amendments (ARS); installed proof.

## Depends on

- [ADR-004](adr-004-local-host-session-catalog-without-pairing.md): catalog,
  step paging, continuation handles, the Session handle table. Rule 8 changes
  only its bound.
- [ADR-005](adr-005-live-witnessed-session-timeline.md) §B: the witness and
  its fallback (O3), unchanged.
- [ADR-006](adr-006-session-action-associations-and-plans.md): Actions and
  Plan for an issued handle without fresh admission (O2), unchanged.
- [ADR-007](adr-007-retained-session-journal-and-entry-evidence.md#family-links-b1):
  journal, entries, B1, the fact rule, one snapshot, consumed-range
  continuation.
- [ADR-011](adr-011-database-workspace-admission.md): placement, and the
  settled O2 and O3 rules.
- [ADR-012](adr-012-opencode-host-compatibility-profiles.md): the reviewed
  builds.
- [DS-004](../../design/design-spec/ds-004-loom-ltd-journal.md) at `8cb7dcb7`.
- The separate dispatch decision, for one input: which eligible children a
  call links to anywhere in the read, in the answer's snapshot.

## Problem

At `168b104d`, children come from `{ project, directory, parentID, limit: 50 }`
sliced to 50 (`src/plugin.ts:2714–2718`, `src/session-journal.ts:118–131`).
That silently drops children, hides alias-path children, never counts
grandchildren and counts team from loaded entries. Cursor paging reopens
ADR-009's prefix conflict. Revisions 2 and 3 closed most of the structure.
`6abec105` found four kinds of remaining defect:
1. identity across deletion (`2142d30f`);
2. tie boundaries and the difference between interruption and known loss
   (`0a43c444`);
3. the exact entry budget, and handle wire, lifetime and title continuity
   (`0a43c444`);
4. a rail order that visibly changes at the threshold, which is a signal
   (`6abec105`).

## Evidence

Source at OpenCode `d98c6c18` (2.5.1) and `a16cfc23` (2.6.1):
- `limit` is uncapped (`core/src/session.ts:445`, 2.6.1 `:460`);
- one call is one statement (`core/src/session/store.ts:160–201`);
- `parentID: null` lists roots (`store.ts:171–174`);
- rows carry `parentID` and `time.created`;
- `time.created` comes from `Clock.currentTimeMillis` (`core/src/bus.ts:535,549`
  → `core/src/session/projector.ts:1006,1034`, as cited in `2142d30f`), which
  is wall-clock time, not monotonic.

Q-W `955b4a80` (isolated, synthetic; a bounded check of the source, not
product qualification):
- W1 and W3 pass on both builds.
- W2 is partial.
- W4: live Sessions keep their parent and creation time, and creating an
  existing live ID returns the original. **After deletion, the same ID was
  recreated 30 ms later with another parent and creation time** (`5e23af2e`).
  That shows the timestamps differed once. It does not show uniqueness.
- W5: filters pass; during root renames one chain showed 13 of 14 roots.

## Rules

### Family read and admission

1. **F.** C = 2,000 is proposed. Every row must have a string `id`,
   `parentID === X`, the owner's project and a numeric `time.created`. Any
   other row, a duplicate ID or more than C + 1 rows **fails the read**. No
   row is skipped and nothing is cached across requests.
2. **Admission order.** `sessionIsLocal`, then placement (an unavailable
   snapshot makes F **unavailable**, never smaller), then B1. A row naming a
   fork fails the read.
3. **Creation time** dates a note and nothing else. Update time, activity,
   title, agent, Action and nearby events are never used. A time that is not
   comparable goes under **Time unknown**. Creation time is never used as
   evidence of identity or provenance.

### Timeline sequence and continuation

4. **One ordered occurrence sequence, recomputed whole on every page.**
   - **What is in it.** X's eligible retained facts, plus one note per member
     of E(X) not linked by any call in the read.
   - **Merged key.** (time class, time, rank, stable key). Facts rank before
     notes. A fact's stable key is its `seq`, a note's its child ID.
     Occurrences with equal (time class, time) form a **tie group**, with
     DS-004's "Relative order unknown" where it applies. Undated occurrences,
     notes included, form a final group.
   - **Occurrence identity.**
     - a fact: its consumed-range meta, plus the call control's target or
       `unbound` from the dispatch decision;
     - a note: its child ID.

     Repeated calls to one child are distinct occurrences.
   - **Pages.** A page does not end inside a tie group unless the group alone
     is longer than a page.
5. **Continuation binds the prefix and its boundary.** The server-side
   position keeps:
   - the number of consumed occurrences;
   - a hash of their ordered identities **and** of the tie qualification of
     every consumed group;
   - the merged key of the last consumed occurrence (the **boundary key**).

   It never leaves the owner. The next page recomputes the sequence in its
   own snapshot. It continues only if the hash matches **and** no unconsumed
   occurrence has a key equal to the boundary key. That second check means a
   new equal-time note can never silently split a tie that has already been
   shown. Anything else is a **changed read** and starts fresh. "Later"
   means strictly greater than the boundary key in merged order.
6. **A chain carries family notes throughout, or never does.**
   - **Mode is fixed on the first page.** If F succeeds there, the chain
     carries notes. If F is unavailable or over C there, the chain shows X's
     facts with **Child Session navigation unavailable** on every page and
     never adds a note.
   - **Interrupted:** the read could not be completed. A later page's F
     throws, placement is unavailable, or the Store or the host read fails.
     No page is served, rows already shown stay, and Retry repeats the same
     continuation.
   - **Known loss or change:** the read completed and established a
     difference.
     - X itself is no longer admitted: the existing journal rule applies,
       meaning the O3 witnessed-facts fallback or the single unavailable
       answer, and the chain ends.
     - A consumed occurrence changed, or F is now over C: this is a changed
       read and starts fresh. Stale controls are never replayed.
   - **Witness fallback.** Family notes and inclusive figures exist only on
     the retained scope. The witness fallback keeps its own family links
     (ADR-005 §B), unchanged.

### Inclusive statistics

7. **Walk and bounds.**
   - **Walk.** Level order from S. Within a level, order is (`time.created`,
     ID), used only to order. Each node is read with F, and its admitted
     children are pre-checked for B1 by one EngineeringHistory call per
     level, which throws on a Store error. Only pre-eligible children
     continue. A second arrival at an ID makes the descendant scope
     unavailable. The answer issues no handles.
   - **Raw bounds**, which rows the site may not show can reach:
     - F over C at any node reached;
     - more than R_max = 20,000 raw rows read in the walk.

     Either makes S's inclusive figures unavailable, shown as **This Session
     only · descendant coverage unknown**. No note changes.
   - **Eligible bounds:**
     - N_max = 500 descendants read;
     - one budget of B counted eligible **journal entries**, every fact kind
       under the fact rule, covering team and the tool and load measures.

     The walk claims an omission only with evidence:
     - for N_max, at least one more pre-eligible member remains unread and
       is eligible in the final snapshot;
     - for the budget, the count is made with `LIMIT B + 1`, and an omission
       is claimed only if entry B + 1 exists.

     Exactly N_max members, or exactly B entries, with nothing left, is
     **not** an omission. In every case the figure is still a subtotal (U2).
   - **Final snapshot.** One EngineeringHistory call, one boundary. B1 is
     decided again for S and every member. A member that is ineligible now is
     dropped with its subtree. If it had consumed an eligible bound, the
     scope is unavailable.
   - **Tally.** Each fact is counted once: tool calls, skill calls and loads
     with their skill, agent and work groups and content counts, and team
     entries by agent. Family notes count nothing.
   - **Coverage.** Team and tool/load coverage are stated separately, in
     DS-004's states. Inclusive figures are always a subtotal. No reason or
     raw count is serialized.
   - **Links are independent.** Statistics never add, remove or disable a
     note.

### Handles and reachability

8. **Keep ARS-022's wire; size the tables for C.** Session handles stay
   random, 64 lowercase hex characters, issued by the owner's table for the
   owner's life, with no eviction (ADR-004, ARS-022). Revision 3's sealed
   handles are withdrawn. Only the bounds change:
   - **Server table.** The handle table bound becomes H = 20,000, proposed,
     at least ten times C. Its memory is measured in S-W. Past H the existing
     rule applies: a new Session gets no handle, and the answer that needed
     one says so in its existing wording. That depends only on eligible
     Sessions already issued, never on rows the site does not show.
   - **Page title states.** Title states for controls that are currently
     mounted are **pinned** and are never evicted while mounted. Only
     unmounted states are evicted. The page bound becomes at least C + 2 for
     a parent, itself and a full note chain, and is aligned with H in the
     ARS-022 amendment. So a full chain of 2,000 notes keeps every visible
     name.
   - **Back and return.** The return target is the occurrence identity at
     its chain position, not the child alone. On Back the chain is read
     again. If that occurrence is no longer at that position with the same
     identity, DS-004's "This view changed" and nearest-control rule
     applies. A link is never replayed.
   - **Action handles** have their own bound (`src/session-actions.ts:37,79`)
     and are unaffected.

### Rail

9. **Rail paging.**
   - **(a) Applies now, independent of every choice.** A chain never claims
     completeness. `end-reached` means only that this chain ended. "No
     top-level Sessions to show" requires a single native read that returned
     no rows. Otherwise ADR-004 is unchanged: update order, the cursor, and
     its known churn gap (W5).
   - **(b) Creation order, per `2e97ff52`, pending Family A.** One read of
     `{ project, parentID: null, limit: L + 1 }`, paged server-side by
     `time.created` newest first, then ID. No root that is present and
     admitted throughout a chain is skipped or repeated. A chain's mode is
     fixed on its first page, so a chain is never mixed. A fresh first page
     is read only on explicit action, never by automatic refresh. Above L the
     rail uses (a).

     **Rail threshold signal.** Whether the rail is in creation order then
     depends on the raw root count, including roots the site does not show.
     The visible order flips at L + 1 even with no new label (`6abec105`).
     That is a project-wide signal of the same kind as ADR-004's
     `scan-incomplete`, but it is a new instance and is not assumed to be
     accepted. It is part of Family A's question. Until then, only (a)
     applies.

**Proposed bounds** (S-W confirms or lowers them): C 2,000; R_max 20,000;
N_max 500; B as ARS-020's row budget unless S-W shows that team counts need
more; H 20,000; L 2,000.

## Session identity across deletion: evidence and decision I

**Why this is a blocker, not an ADR-013 detail.** Every Loom record that names
a Session names it by native ID. The current native record of that ID decides
admission. OpenCode lets a deleted ID be created again with another parent and
creation time. That was observed once, 30 ms apart (`5e23af2e`), and leaves no
tombstone (Q-D1 (c)). Nothing retained says which **generation** of an ID a
record belongs to. That is true at the published `168b104d`, before ADR-013.

| Route at `168b104d` | Keyed by | What a recreated ID gets |
| --- | --- | --- |
| Catalog, select, journal, entry, statistics | Admission by current `get(ID)`; facts by `session_id` (`src/retained-journal.ts:129`) | Admitted if the replacement is local; the predecessor's facts appear in its journal, entries and figures |
| B1 | Fact count by ID; parent from the current record | The predecessor's facts count against the replacement's ceiling; its family position is the replacement's |
| Actions and Plan for an issued handle (O2) | Native ID, without fresh admission (`src/session-actions.ts:67–82,102–165`; `engineering-history.ts:646–669`) | The predecessor's and the replacement's ties mix under one handle |
| Witness fallback (O3) | Per-instance map by ID (`src/session-witness.ts:103–119,179–181`) | The predecessor's witnessed facts stay under the ID |
| Family notes and inclusive figures (ADR-013) | The current `parentID`; facts by ID | The predecessor's facts are counted under the replacement's current parent |

ADR-007's "Rows of any other Session are never in S's journal" therefore holds
only if "Session" means "Session ID".

**Supported signals investigated; none proves provenance.**
- **Native `time.created`.** It differs between generations in the one
  observation. But it is wall-clock time, so a backward clock step can order
  a predecessor's fact after the replacement's creation (`2142d30f`). Equal
  values prove nothing either. It is not provenance.
- **Native message and call IDs.** Some retained facts carry `message_id` and
  `call_id` (`src/engineering-history.ts:47,856–857`). A supported native
  messages read could check whether a fact's message exists in the current
  Session. Three things stop it from being proof:
  - many facts carry neither ID;
  - legitimate revert or removal deletes messages, which would make
    current-generation facts look foreign;
  - whether an import or transfer restores the original message IDs is
    unverified.

  At best it is partial positive evidence.
- **`parent_id`.** It records creation parentage of the current generation
  only.
- **Database columns, events and the witness.** There is no generation
  column. Events do not cross processes (Q-D1 (h)). The witness is per
  instance and keyed by ID.

**What is in authority.** Under the accepted trust model, same-account
software and plugins are trusted with the native store (ADR-004; ADR-011 §2).
Reusing an ID needs a client to create with that explicit ID. Whether any
stock OpenCode flow, such as import after deletion, does so is **unverified**.

**Decision I (operator).** No architectural change within existing authority
can separate generations. The smallest precise choice:

> OpenCode can give a deleted Session's ID to a new Session. Loom records
> everything by Session ID and keeps no generation marker, and timestamps
> cannot prove which generation a record belongs to. Choose:
>
> **(a) An ID is the Session (recommended).** A reused ID is treated as the
> same Session everywhere: its journal, entries, figures, family position,
> Actions/Plan ties and witnessed facts may include the deleted Session's
> recorded work. This is stated as a limit, and ADR-007's "any other Session"
> is read as "any other Session ID". Under the trust model, only software
> running as you can reuse an ID. No change, capture or retention is needed.
>
> **(b) Generations must be kept apart.** Loom would need a new capture: a
> per-ID generation marker recorded with every fact and tie, plus a design
> for unmarked history, which can only be shown as unproven. That is a new
> grant and a later decision. Until it exists, the family features stay
> blocked.

Recommendation (a), because it is the existing behavior, it is inside the trust
model, and no stock reuse path has been observed. **Revisit** if a stock
OpenCode flow is observed to reuse an ID after deletion, or if the trust
model changes.

## Options and comparison

| Option | Bounded | Every eligible child | Eligible-only answers | Signal or cost | Disposition |
| --- | --- | --- | --- | --- | --- |
| **W (candidate)** | Yes | Within C | Within C and R_max | Family A signal per family read | Needs Family A and I |
| PW. Whole project read | Yes | Within P | Within P | Project-wide signal; whole project per request | Alternative in Family A |
| B-paged (ADR-009) | Yes | Unproven under churn | Within the ceiling | Same as W | Superseded |
| D. Index | Yes | After lag | Yes | R1–R4 | Not needed; not covered by `caeaf386` or `47e370ca` |
| DB. Parent-keyed read | Yes | Within C | Within C | New columns | Needs a new grant; not proposed |
| Defer | — | Flat access kept | — | No notes or inclusive figures | Required if Family A or I(b) blocks |

## Decision needed

1. **Family A (operator).** Accept these signals, or choose PW, or defer.
   - **Over C at X:** X's Timeline shows the notice, and the branch below X
     is unreachable. X's inclusive figures, and those of every ancestor whose
     walk reaches X, read "descendant coverage unknown".
   - **Over R_max:** only that Session's inclusive figures change.
   - **Rail over L** (if 9 (b) is wanted): the order falls back from
     creation to update order, a project-wide flip.
   - **Eligible bounds** only make figures a subtotal.
2. **I (operator).** As above.
3. **Sequencing, independent of both.** Until Family A and I are settled, the
   roots-only rail must not replace the flat catalog, because that would
   leave children with no path to reach them. ADR-004's flat catalog stays.
4. **Dispatch A** (other architect). Notes cover every child that no call
   links to, under either outcome.

**Not needed:** database columns, an index, retention, a delay, a new source,
or any wire shape change. The handle and title bounds are ARS amendments of
existing limits.

## Consequences

- **Good.** No silent cutoff, no splicing and no silently split tie.
  Interruption is kept apart from known loss. No false omission, at N_max or
  at the budget. A full note chain keeps every visible name. Identity
  semantics are unchanged and the identity limit is surfaced rather than
  hidden.
- **Price.**
  - Each Timeline page recomputes the sequence and reads F.
  - A walk makes up to N_max + 1 native calls.
  - Busy parents restart readers.
  - A larger handle table and pinned title states use more memory, to be
    measured.
  - Under I (a), a reused ID mixes generations, as it already does today.
- **Neutral.** No change to capture, the Store schema, permissions, O2, O3,
  ADR-008 or titles.

## Confirmation

**Q-W still open (reviewer; isolated, synthetic):**
- W2: a same-path foreign project absent; a non-default workspace child
  refused; `sessionIsLocal` admitting an alias path and refusing another
  directory; forks, if a supported path exists.
- W5 for 9 (b): every root present throughout a chain appears exactly once.
- W7 (for I): whether any stock OpenCode flow, such as export, delete and
  import, reuses a Session ID after deletion.

**S-W cost:** F at 50, 500 and 2,000; a merged page at 2,000 notes; a walk at
N_max; the rail at L; handle table memory at H; page memory with C + 2 pinned
states.

**Conformance (implementer, independent reviewer):**
- **K1 Controlled equivalence.** Fixed clock and seeded randomness, both caps
  fixed and not reached, tokens mapped by first appearance. A family with
  extra protected children gives answers semantically equal to one without.
  Denial and re-check cases are tested separately.
- **K2** 70 and 1,200 eligible children with 0, 3 and 500 parent events: each
  note appears once in merged order, nothing is in a header or menu, nothing
  is retracted. After 2,001 unrelated earlier visits, every note in a full
  chain still opens. A mounted title is never evicted. Exact Back returns to
  the same occurrence, or to "This view changed".
- **K3 Changed read:**
  - a new note equal to the boundary key;
  - a dated note sorting before undated notes already shown;
  - the first of two links lost;
  - a consumed child that is no longer eligible.

  Each starts fresh. A note strictly after the boundary does not.
- **K4** Interrupted (F, placement or Store failure) means Retry on the same
  continuation with rows kept. X no longer admitted means the existing
  journal rule applies. F over C later means changed. A chain whose first
  page had no family never adds notes.
- **K5** (a) over C at S; (b) over C at a descendant; (c) R_max only; (d) N_max
  or the budget, with the exact-bound cases producing no omission.
- **K6** BR-012 and SC-012 examples, with separate coverage for team and for
  tools and loads.
- **K7** An unavailable placement snapshot never gives a smaller result.
- **K8** A hollow child gets a note and counts as a member.
- **K9** A second arrival makes the scope unavailable.
- **K10 Rail:** no chain is mixed; there is no automatic refresh; (a) makes no
  claim of completeness.

**Reconsider if** OpenCode caps or splits F; S-W misses its targets; OpenCode
exposes a generation identifier, a tombstone or a workspace-aware list; W7
finds a stock flow that reuses IDs; or the operator chooses PW, deferral or
I (b).

## References

- ADR-009 (unmerged; `arch/adr-009-family-d-investigation-e3d57090`,
  `6207e92`).
- Critic QA `e96de78c`, `633a3ce4`, `6abec105`; concerns `ae160211`,
  `dbcc014c`, `b46d4a08`, `ea893694`, `5e23af2e`, `2142d30f`, `0a43c444`;
  Q-W `955b4a80`; designer `2e97ff52`.
- [ARS-020](../spec/ars-020-session-skill-load-statistics.md);
  [ARS-022](../spec/ars-022-session-title-identity.md).
