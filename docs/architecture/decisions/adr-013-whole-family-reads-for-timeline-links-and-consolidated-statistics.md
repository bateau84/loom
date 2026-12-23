---
type: Architectural Decision
title: ADR-013 — Read each parent's whole child list in one native call per request to establish family membership and creation times for the Timeline and for inclusive statistics
description: "W: a Session's immediate children come from one unpaged native list call per request ({ project, parentID, limit: C + 1 }), admitted (real path, ADR-011 placement, B1) before anything is placed, continued or counted. Family A is accepted, with C = 2,000 and R_max = 20,000 fixed by BR-010 and BR-012 at ed95113b; over-limit reads are indistinguishable from any unavailable family read. Family edges rest on native evidence only, decided once, and never on dispatch; a note yields only to a usable bound link. Timeline pages bind the ordered occurrences and tie groups already shown. Occurrences are identified by lifetime-bound destination. Occurrence identity includes DS-004 outcome terms, tie class and the destination token for facts, and epoch and conflict for notes. Attribution and stateless sealed Session tokens (ARS-022 amendment A1) follow ADR-014. The rail keeps ADR-004 update order. No implementation, database access or publication."
tags: [architecture, history, dashboard, sessions, statistics, hierarchy, timeline]
timestamp: 2026-12-23T00:00:00Z
---

**Status:** Proposed, seventh revision. W is the chosen realization under the
operator's decision `9d6784a9` (Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`).
- **Family A** (the limits) and **Dispatch A** are accepted and unchanged.
- **Session attribution** is best-effort under operator adjustment `b5ac80ef`
  and is realized by [ADR-014](adr-014-session-generations.md) (second
  design, amended).

Nothing is implemented, reviewed after this revision, installed or published.
The wire contract for the rail, the Timeline and Recorded activity is
[ARS-025](../spec/ars-025-family-dashboard-projection-and-wire.md) (proposed).

**Authorities.**
- BR-010, BR-012, BR-013 and OC-003 at `ed95113b` (result `d9fe4780`).
- DS-004 at `5922dc8a` for attribution labels, the rail and "Open and
  return". Elsewhere, `8cb7dcb7` as before.
- Designer decision `2e97ff52` on rail order.

**What this revision does** (critic QA `18e692cf`, concerns `3d046491` and
`043814e4`, ARS-023 `cfe81ad` B9, the BR owner's X1–X3 resolutions, and
critic follow-up `fb647e69` with concern `30fb03e9`).
- **Family independent of dispatch.** A family edge rests on native evidence
  and admission only, decided once per answer. A reported recipient is never
  family evidence. A note yields only to a **usable** bound link: a token
  plus its ARS-022 title state (I1, I2, I5).
- **Known-replacement parent.** Notes stay, qualified. Combined figures that
  depend on a descendant join through that parent become own-only.
- **Fixed limits.** C = 2,000 and R_max = 20,000 are requirements, not
  proposals.
- **Handles.** Today's 64-hex Session handles, one per lifetime between
  detected live changes, issued per generation by
  [ARS-024](../spec/ars-024-session-reference-registry.md)'s in-memory
  registry with no capacity cutoff (BR owner X2). ADR-014 section 6's
  sealed handles and evidence, and ARS-022 amendment A1's sealed wire, are
  withdrawn.
- **Dispatch split** (ARS-023 `6269c6e` N4) in rule 5, and every mounted
  page state pinned in rule 8 (QA `b09ab709`).
- **Occurrence identity** now includes a fact's outcome in DS-004's terms
  and its Action tie class, and a note's change epoch and conflict state
  (`30fb03e9`, `b1750ffb`).
- **Kept:** the corrections of revision 6 (lifetime-bound occurrence
  identity and the tie-group check).

Earlier findings still govern: ADR-009's prefix proof, Q1 `8d6bfc56`, QA
`e96de78c`, `633a3ce4` and `6abec105`, concerns `ae160211`, `b46d4a08`,
`dbcc014c`, `ea893694`, `5e23af2e`, `2142d30f` and `0a43c444`, and Q-W
`955b4a80`.

**Scope.** Family membership and creation time, Timeline family notes and
their paging, inclusive statistics, Session-handle reachability for family
navigation, and the rail. Dispatch binding belongs to the dispatch architect
(ADR-014 section 7 gives the fingerprint interface), and the persisted call
lookup to a separate agent.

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

**Identity.** Membership in E(X) rests on native evidence and admission,
exactly as before. Fingerprints never admit or widen anything. Attribution
of retained facts follows [ADR-014](adr-014-session-generations.md) section 5:
- matched facts are attributed;
- different facts are excluded;
- unestablished facts are shown qualified and never counted as attributed.

**Family edges never depend on dispatch.** An edge X→c is decided once per
answer, from native evidence and admission only: c's row names X, it is not
a fork, and it passes ADR-011 placement and B1. Notes, links and counts all
use that one decision. A reported recipient adds nothing to it (BR-012).

If X has a **known replacement** (ADR-014 section 4):
- every member's note stays, on its own native evidence, with the
  attribution qualification (DS-004 `5922dc8a`);
- the descendant join through X is unsupported, so the combined figures that
  depend on it become own-only with descendant coverage unknown (rule 7).

**Uses.**
1. **Family notes (BR-010, DS-004).** Every member of E(X) gets one **Child
   Session created** note at its native `time.created`, or under **Time
   unknown** when that time is not comparable, **unless** at least one start
   in the whole recomputed read is bound to it with a **usable control**: a
   Session token and its ARS-022 title state (ARS-023 B6 and B7). A binding
   never creates, admits or withholds a member. Calls without a
   reported-child mark, which includes every historical call, never bind, so
   their children keep their notes. Notes and X's facts are paged as one
   ordered sequence (rules 4–6).
2. **Inclusive statistics (BR-012).** A walk over eligible descendants feeds
   one EngineeringHistory snapshot. The result is always **Subtotal · counted
   Sessions only** (U2).
3. **Rail.** Uses `parentID: null`. Children are never listed and a missing
   parent is never promoted. Paging is covered by rule 9.

## Satisfies

- [BR-010](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md)
  and [BR-012](../../requirements/requirements/learning-retrospectives/br-012-session-statistics-by-scope.md)
  at `93e7d77c`:
  - Family A, both limits, with equality triggering neither, no prefix
    subtotal, and no identity, count, cause or distinct threshold signal
    (rules 6 and 7);
  - "Do not restore them via dispatch links, the menu or a distant ancestor"
    (rule 6 withholds notes and reported-recipient links together; rule 7
    makes every ancestor whose traversal reaches the parent unavailable);
  - the successive-read qualification (U2) even when no limit was reached;
  - "At an eligible counting budget exactly filled with nothing left, do not
    claim omission" (rule 7).
- [BR-013](../../requirements/requirements/learning-retrospectives/br-013-separate-session-generations.md)
  and OC-003 at `ed95113b`, through ADR-014. BR-012 at `ed95113b`, under
  "Attribution": "A subtotal qualification about membership does not explain
  uncertain attribution; distinguish both" (rule 7).
- DS-004 `1698843d`: "Distinguish repeated calls and family notes by
  occurrence, relationship and destination, never by child alone", and
  "Recheck applicable access and both lifetimes" on return (rules 4 and 8).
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
- Not satisfied here: call binding (dispatch architect, with ADR-014
  section 7); ARS-024's registry (replacing the withdrawn ARS-022 sealed-token amendment); installed proof.

## Depends on

- [ADR-004](adr-004-local-host-session-catalog-without-pairing.md): catalog,
  step paging, continuation handles. Rule 8 replaces its Session-handle
  issuance with ARS-024's per-generation registry; the wire is unchanged.
- [ADR-005](adr-005-live-witnessed-session-timeline.md) §B: the witness and
  its fallback (O3), unchanged.
- [ADR-006](adr-006-session-action-associations-and-plans.md): Actions and
  Plan for an issued handle without fresh admission (O2), unchanged.
- [ADR-007](adr-007-retained-session-journal-and-entry-evidence.md) (section "Family links (B1)"):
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
   - **Occurrence identity** (DS `1698843d`: "by occurrence, relationship
     and destination, never by child alone"):
     - a fact: its consumed-range meta; its **outcome** exactly as DS-004
       `5922dc8a` shows it (a `subagent` start's "Host outcome": completed,
       error or unknown; a finish's "Host status": completed or error; never
       "running"); its ADR-014 attribution class; the class of any Action
       **tie** it shows (matched, unestablished or excluded); and the call
       control's target. The target is the destination's Session token,
       which changes when a change for the destination is detected (ADR-014
       section 6), or `unbound`;
     - a note: (`family-note`, child ID, the child's **handle** (its
       generation; never optional tags: ARS-024, proposed), its
       change **epoch**, its **conflict** state, and its attribution
       qualification).

     The child ID orders notes but never identifies one. Repeated calls to
     one child are distinct occurrences. A replacement child, a new epoch, a
     new conflict, a changed outcome or a changed tie class is a different
     identity, so it gives a changed read.
   - **Pages.** A page does not end inside a tie group unless the group alone
     is longer than a page.
   - **Newest-first amendment** (BR-010 at `450a3c77`; ARS-025 section 3,
     "Order and groups"). Among dated occurrences, the later time now comes
     first. Everything else in the merged key is unchanged: the tie's
     internal order (facts before notes, then `seq` or child ID), the
     undated final group, occurrence identity and rule 5. The direction
     lives in the one shared comparator, so "boundary", "consumed" and
     "later" in rule 5 keep their wording and are read in display order.
     - **Fixed upper edge** (ARS-025 section 3.3). Activity recorded after
       a first page sorts above it. Comparing the whole recomputed sequence
       would make one unrelated new fact before each request give a changed
       read on every page. **More** and the search behind an exact return
       could then never reach an older occurrence that BR-010 requires
       (critic QA `2f99f0e6` on `8dbe3b9c`). So each chain stores the edge
       set by its first page: its ledger boundary and its head tie key.
       Later pages leave out only committed facts that are strictly newer
       than the head and provably added after it (ledger `seq` above the
       boundary), and only when no decision for the rest depends on them.
       - Family notes are never left out. A child's native creation time
         does not prove when it joined the chain, so a note above the edge
         gives a changed read, as before. No child inventory is tracked.
       - Rule 5 then applies, unchanged in wording, to the remaining
         window W.
       - Everything else is still a changed read: consumed edits, ties at
         the edge, mates, receipts, bindings, and rows that cannot be
         shown to be new.
       - Fresh admission, lifetime and association checks run on every
         page.
     - **Chosen over** the plain changed read of `8dbe3b9c`, which fails
       BR-010's exact return, and over a pure ledger cut without the
       relation check. That cut would hide the finish of a call the chain
       covers, or name a mate that is not in it.
     - **Cost.** Two private values per continuation and one linear
       decision pass.
       There is no new read, store or wire key. Newer activity is shown
       only when the Timeline is read again from a first page.
     - **Revisit if** related additions still keep readers of busy
       Sessions from finishing a return within ARS-025 section 6's two
       restarts, including through new children.
5. **Continuation binds the prefix and its boundary.** The server-side
   position keeps:
   - the number of consumed occurrences;
   - a hash of their ordered identities **and** of the tie qualification of
     every consumed group;
   - the merged key of the last consumed occurrence (the **boundary key**),
     and its **tie key** (time class, time);
   - if the page ended inside a tie group longer than a page, a hash of that
     whole group's ordered identities.

   - **Dispatch split (ARS-023 `6269c6e` N4, accepted).** With Part B, the
     stored sequence hash is ARS-023's C_seq: the same identities and tie
     qualification **with every call control's target removed**. The
     targets are compared separately as C_bind, and outcomes as C_out,
     under ARS-023 B8's computability rule. Any target change is still a
     changed read, through C_bind. Rule 4's occurrence identity keeps the
     target.

   It never leaves the owner. The next page recomputes the sequence in its
   own snapshot. It continues only if the hash matches **and**:
   - when the page ended at the end of a group, no unconsumed occurrence has
     the boundary's tie key;
   - when it ended inside a group, the recomputed group has exactly the
     hashed identities.

   The full merged key is unique, so comparing it would never catch a new
   member of a tie (`6eb794cf`). The tie key does: a new equal-time note can
   never silently join a tie that has already been shown. Anything else is a
   **changed read** and starts fresh. "Later" means strictly greater than the
   boundary key in merged order.
6. **A chain carries family links throughout, or never does.**
   - **Family links** means family notes **and** reported-recipient links,
     because a limit withholds both.
   - **Mode is fixed on the first page.** If F succeeds within the limit
     there, the chain carries family links. Otherwise the chain shows X's
     facts with every call unbound, no notes, and **the same nonrevealing
     state that any unavailable family read gives**, on every page, and never
     adds a link. "Otherwise" means more than 2,000 raw rows (BR-010 Family
     A), an unavailable read, or a failed placement. The page never shows a
     threshold-specific text, count or reason (BR-010: "never disclose …
     the reason for withholding or a distinct threshold signal").
   - **Interrupted**, in a chain with family links: a later page's F is over
     the limit, throws, or its placement, Store or host read fails. All of
     these give the **same** answer: no page is served, rows already shown
     stay, and Retry repeats the same continuation. Going over the limit
     mid-chain therefore never looks different from a failure, and nothing
     is spliced. A reader who starts again explicitly gets a chain without
     family links if the parent is still over the limit.
   - **Known loss or change**, where the read completed and established a
     difference:
     - X is no longer admitted, or X's generation differs from the
       chain's (ARS-024 section 9): the existing journal rule applies (the O3 fallback,
       filtered by ADR-014 section 5, or the single unavailable answer), and
       the chain ends;
     - a consumed occurrence changed: a changed read, which starts fresh.

     **Precedence** (ARS-023 B8 precedence 1). A loss is established when
     N_X completes with another generation of X, or when a completed
     admission refuses X. Then the journal rule applies **even if** F, the
     Store or another read failed in the same request. A failed placement
     establishes nothing by itself. Interrupted applies only when no loss
     is established.

     Stale controls are never replayed.
   - **Witness fallback.** Family notes and inclusive figures exist only on
     the retained scope. The witness fallback keeps its own family links
     (ADR-005 §B), filtered by ADR-014 section 5.

### Inclusive statistics

7. **Walk and bounds.**
   - **Walk.** Level order from S. Within a level, order is (`time.created`,
     ID), used only to order. Each node is read with F, and its admitted
     children are pre-checked for B1 by one EngineeringHistory call per
     level, which throws on a Store error. Only pre-eligible children
     continue. A second arrival at an ID makes the descendant scope
     unavailable. The answer **sends** no handle other than the selected
     Session's own. To qualify the counted lifetimes, the owner runs one
     registry issuance per answer over S and the descendants the walk read
     (ARS-024 L1). That records at most one private generation, with its
     registry handle, per lifetime. It is never sent, and a repeated visit
     allocates nothing new ([ARS-025](../spec/ars-025-family-dashboard-projection-and-wire.md)
     section 7).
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
   - **Attribution** (BR-012 at `ed95113b`; ADR-014 section 5). Each measure
     has an **attributed** partition (matched facts) and an **attribution not
     established** partition, shown beside it. Different facts are excluded.
     The attribution qualification is kept separate from the U2 subtotal
     qualification. A reported recipient never counts as family evidence.
   - **Known replacement** (ADR-014 section 4). If S, or any node the walk
     reaches, has a known replacement, the descendant join through that node
     is unsupported. S's combined figures, and those of every ancestor whose
     walk passes through that node, show own figures only, marked
     "descendant coverage unknown", exactly as for a Family A overflow. No
     prefix subtotal is released and no reason is given.
   - **Links are independent.** Statistics never add, remove or disable a
     note.

### Handles and reachability

8. **Owner-only, lifetime-bound handles (ADR-014 section 6).**
   - **Server** ([ARS-024](../spec/ars-024-session-reference-registry.md)).
     Session handles stay 64 lowercase hexadecimal characters. The owner's
     in-memory registry issues one handle per generation, the same for one
     lifetime between detected live changes on every route, whatever an
     optional read did. There is no capacity cutoff; ARS-024 L1 bounds
     memory by measurement. Every admitted child gets a handle; a child
     with an incomplete native record makes the family read unavailable,
     never shorter. Handles end with the owner lifetime (ARS-024 I3), so
     O2 lasts until then.
   - **Page title states** (`464d24ea`, QA `b09ab709`; there are no
     evidence states under ARS-024). Every
     state of a **mounted** name is pinned and never evicted, **however
     many are mounted**. That covers the rail, the parent, the selected
     Session, a full chain of 2,000 notes, statistics members and named
     returns ("Back to …"), all at once. ARS-022's `HANDLE_BOUND` (2,000)
     limits **unmounted** states only.
     - Evicting an unmounted state raises the page-wide `floor` as
       ARS-022 P3 states. A pinned state keeps its own request number, so
       no older answer can bring back an earlier value for it, mounted or
       not.
     - A return target kept only in `history.state` is unmounted until it
       is shown again. It then shows its pinned value if it was mounted
       throughout, or **Title unavailable** until a newer answer, never an
       older one.
     - Memory grows with what is mounted, which the page itself bounds; S-W
       measures it with the rail and a full chain together.
   - **Back and return.** The return target is the occurrence identity (rule
     4) at its chain position. On Back the chain is read again, and the
     lifetimes of both parent and child are rechecked through their tags. If
     that occurrence is no longer at that position with the same identity,
     DS-004's "This view changed" and nearest-control rule applies. A link is
     never replayed.
   - **ARS-022.** The Session-handle wire is unchanged: 64 hexadecimal
     characters, with no evidence value. ARS-022 amendment A1's sealed
     wire is withdrawn; its pinning rule (8.6) stays.
   - **Action handles** have their own bound (`src/session-actions.ts:37,79`)
     and are unaffected.

### Rail

9. **Rail paging.** A chain never claims completeness. `end-reached` means
   only that this chain ended. "No top-level Sessions to show" requires a
   single native read that returned no rows. Otherwise ADR-004 is unchanged:
   `{ project, parentID: null }` in update order by cursor, with its known
   churn gap (Q-W W5). This is project-wide behavior ADR-004 already accepted.

   **Not done:** designer `2e97ff52` prefers newest-created first. The only
   bounded realization of that (one read of up to L roots, ordered by
   creation, with update order above L) makes the visible order flip when
   hidden roots push the count past L. That is a threshold signal the
   operator has not approved (`9d6784a9` approves only the two family
   limits), so it is not adopted. It would be reconsidered if the operator
   approves such a rail signal or OpenCode offers a creation-ordered list.

**Bounds.**
- **Fixed by BR-010 and BR-012, not adjustable:** C = 2,000 and R_max =
  20,000. S-W measures them and can never lower them.
- **Proposed, S-W may adjust:** N_max 500, and B as ARS-020's row budget
  unless S-W shows that team counts need more.

**Scoped F cost evidence** (`bab2809e`, exact stock builds, native F only):
- 2,000 children, worst cohort: p95 111.69 ms, maximum 211.11 ms;
- a 2,001-row read still materializes about 738 KB.

This covers F alone. It is not evidence for a full traversal or a merged
page, and it approves no cap.

## Session identity

See [ADR-014](adr-014-session-generations.md), second design: best-effort
attribution from per-role private fingerprints (BR-013 and OC-003 at
`ed95113b`). Earlier revisions' generation rules are withdrawn.

## Options and comparison

| Option | Bounded | Every eligible child | Eligible-only answers | Signal or cost | Disposition |
| --- | --- | --- | --- | --- | --- |
| **W (chosen)** | Yes | Within C | Within C and R_max | The Family A signal per family read, accepted | Chosen under `9d6784a9` |
| PW. Whole project read | Yes | Within P | Within P | Project-wide signal; whole project per request | Alternative in Family A |
| B-paged (ADR-009) | Yes | Unproven under churn | Within the ceiling | Same as W | Superseded |
| D. Index | Yes | After lag | Yes | R1–R4 | Not needed; not covered by `caeaf386` or `47e370ca` |
| DB. Parent-keyed read | Yes | Within C | Within C | New columns | Needs a new grant; not proposed |
| Defer | — | Flat access kept | — | No notes or inclusive figures | Not chosen |

## Decisions and what remains

**Accepted** (`9d6784a9`, written into BR-010 and BR-012 at `93e7d77c`):

| Limit | Effect |
| --- | --- |
| More than 2,000 raw immediate child rows at X | X's family notes **and** reported-recipient links are withheld as a whole, so the branches below can become unreachable. X's combined figures, and those of every ancestor whose traversal reaches X, show own figures only, marked as such, with descendant coverage unknown |
| More than 20,000 raw rows in one traversal | Only that combined answer changes; no link changes |
| Exactly 2,000 or exactly 20,000 | Triggers neither |
| Either overflow | No prefix subtotal, and no hidden identity, count, reason or distinct threshold signal |

U2: a combined figure is always a recorded subtotal, even when no limit was
reached.

**Remaining:**
1. **Independent critique** of ADR-014's second design and of this
   revision.
2. **Sequencing.** The roots-only rail replaces the flat catalog only in the
   same release as family notes, so that every eligible child has a path.
   Until then ADR-004's flat catalog stays.
3. **Dispatch.** The dispatch architect applies ADR-014 section 7 to every
   reported-recipient link, replacing ARS-023's Q-B0. Notes cover every
   child that no call links to.

**Not needed:** native database columns beyond OC-003's `slug` and
`time_created`, an index, a delay, or a rail signal. There is no Session-handle
wire change (ARS-024). Fingerprint marks are ADR-014's authorized
persistence.

## Consequences

- **Good.** No silent cutoff, no splicing and no silently split tie.
  Interruption is kept apart from known loss. No false omission, at N_max or
  at the budget. A full note chain keeps every visible name. Going over a
  limit is indistinguishable from any other unavailable read. Detected
  replacements are kept apart, and uncertain attribution is qualified
  (ADR-014). Session handles have no capacity cutoff (ARS-024).
- **Price.**
  - Each Timeline page recomputes the sequence and reads F.
  - A walk makes up to N_max + 1 native calls.
  - Busy parents restart readers.
  - Pinned title states use page memory, to be measured.
  - Fingerprint reads and classification add ADR-014's costs.
- **Neutral.** No change to permissions, ADR-008 or titles. O2 and O3 are
  restricted to the issuing lifetime by ADR-014 section 5.

## Confirmation

**Q-W still open (reviewer; isolated, synthetic):**
- W2: a same-path foreign project absent; a non-default workspace child
  refused; `sessionIsLocal` admitting an alias path and refusing another
  directory; forks, if a supported path exists.
- W7 and W8 are ADR-014's.

**S-W cost:** F at 50, 500 and 2,000; a merged page at 2,000 notes; a walk at
N_max; registry memory per generation (ARS-024 L1); page memory with C + 2 pinned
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
- **K4** Established loss first: a completed admission that refuses X, or
  N_X showing another generation of X, applies the existing journal rule
  and ends the chain, **also when** F or the Store failed in the same
  request. Only
  without an established loss, Interrupted (F, placement or Store failure,
  **or F over C on a later page**) means Retry on the same continuation
  with rows kept, and the answers are byte-identical apart from handles. A chain whose first
  page had no family links never adds a note or a link.
- **K3b Ties:** a new equal-time note joining a fully shown tie group, and a
  change inside a group split across pages, each start fresh.
- **K5 Family A** (BR-010, BR-012 verification):
  - (a) exactly 2,000 versus 2,001 raw children at S, including a hidden row
    crossing the limit: at 2,001 no note and no reported-recipient link, the
    parent's own events intact, and the answer indistinguishable from an
    unavailable family read;
  - (b) 2,000 versus 2,001 at a nested parent: S and every ancestor reaching
    it lose combined figures and keep own figures marked "selected Session
    only, descendant coverage unknown";
  - (c) 20,000 versus 20,001 traversal rows with every parent below C: only
    the combined answer changes; Timeline links and navigation are
    unchanged;
  - (d) N_max or the budget, with the exactly-filled cases claiming no
    omission;
  - (e) no prefix subtotal on either overflow, and no menu or ancestor
    route to a withheld branch.
- **K6** BR-012 and SC-012 examples, with separate coverage for team and for
  tools and loads.
- **K7** An unavailable placement snapshot never gives a smaller result.
- **K8** A hollow child gets a note and counts as a member.
- **K9** A second arrival makes the scope unavailable.
- **K10 Rail:** no chain is mixed; there is no automatic refresh; no chain
  claims completeness; root order is ADR-004's.
- **K11 Attribution:** ADR-014's held-slice cases applied to family notes,
  occurrence identity, inclusive figures with both partitions, tokens and
  return. For a known-replacement parent: notes kept and qualified, combined
  figures own-only. A note is suppressed only by a bound start with a usable
  control. A historical call never suppresses a note.

**Reconsider if** OpenCode caps or splits F; S-W misses its targets; OpenCode
exposes a creation-ordered or workspace-aware list; the operator approves a
rail signal; or ADR-014 changes.

## References

- ADR-009 (unmerged; `arch/adr-009-family-d-investigation-e3d57090`,
  `6207e92`).
- Critic QA `e96de78c`, `633a3ce4`, `6abec105`; concerns `ae160211`,
  `dbcc014c`, `b46d4a08`, `ea893694`, `5e23af2e`, `2142d30f`, `0a43c444`;
  Q-W `955b4a80`; designer `2e97ff52`.
- [ARS-020](../spec/ars-020-session-skill-load-statistics.md);
  [ARS-022](../spec/ars-022-session-title-identity.md).
