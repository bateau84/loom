---
type: Architectural Decision
title: ADR-006 — Show witnessed Session–Action associations and Plans by Action on the local site
description: Which Session–Action ties count, when Action and Plan content has an affirmative basis, Session-scoped handles, the exact dependencies of a task status, the actual release boundary, routes and wire for Plan view (M2), the gaps at the integrated base and the answerable options.
tags: [architecture, history, dashboard, sessions, plans, disclosure]
timestamp: 2026-12-16T00:00:00Z
---

**Status:** Proposed, second revision; **not accepted and grants nothing.**
It corrects the first proposal (`3ae71a6`) after the independent QA
`819c166c` (concern `14029c6f`, verdict fail); see "Revision history". The
architect has settled which ties count, the handles, the exact dependencies
of a status, the release boundary and the wire. At the integrated base no
Action or Plan field has an affirmative basis, so **Plan view cannot be
released on today's sources** (see "Gaps at the integrated base"). Three
questions for the user (A, S and T below) replace questions P and L of
result `0ff32479`, which are withdrawn; General reconciles them with the
critic before asking. Base: Loom `30a2004e155ff9e5884d6a2c2b8035e44d672b34`;
all `src/` line references are at that commit.

# Show witnessed Session–Action associations and Plans by Action on the local site

## Decision

The local site shows a Session–Action association, an Action or Plan field,
or a task status only when it has an **affirmative basis**: either this
serving Loom instance witnessed the write that produced it at this Location,
or the user has granted that class of source. Nothing is borrowed from shared
state the instance did not witness, and where no basis exists the page uses
an honest neutral form ("Action 1", "No visible Plan") rather than a guess.

Concretely:

1. **Ties.** A Session is associated with an Action only through a write this
   instance witnessed for that Session: a journal fact recorded under the
   Action (available today), or the Session saving the Action's Plan or
   selecting the Action here (needs the witness extension W, not built). The
   shared current selection and the Plan's recorded saver are never used.
2. **Handles.** Action handles and "Action N" labels are scoped to one
   Session. No identifier tells the reader that two Sessions share an Action.
3. **Statuses.** A task status is released only when every input that decides
   it is eligible: the Action's current title and goal, the whole current Plan
   revision, and the latest completion or reopening report for that task from
   any Session. Otherwise the Plan's statuses are withheld as a unit.
4. **Titles.** A written title is shown only when its write has an affirmative
   basis under the user's source choice (S) **and** the user approves written
   titles (T). Otherwise the neutral name is shown.
5. **Release boundary.** Eligibility is decided from the witness, which only
   this owner writes, and from row bytes whose SHA-256 the owner compares in
   the same synchronous block that serializes **those same bytes** and hands
   them to the response. A writer in another process can make the answer stale
   after that point but cannot make an ineligible source eligible. The answer
   claims to be consistent as read, not current at the moment of sending.

**Example.** Session 4 recorded thirty facts while Action X was selected. In
another worktree of the project, Session 9 saved X's Plan and reported task 2
complete; earlier, before this Loom instance started, X was created. Session 4
shows Related Actions "Action 1". With today's sources, nothing about X's Plan
has a basis here, so the page shows Timeline and the entry "Action 1 · No
visible Plan" (if the user answers A1). With W built and S1 chosen, the Plan
would still not show, because it was saved elsewhere. With S2 chosen, the Plan
shows with neutral task names, or written names with T1, and task 2's status.

## Satisfies

- [BR-010: installed Session timeline increment](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md),
  Plan view and **Specification choice** (lines 77–95): direct ties only;
  every reader-visible association kept; separately authorized Plans by
  Action, never defaulted or merged; Timeline unchanged; current intent shown
  apart from a report's revision; no protected association through
  availability, labels or counts; no claim that no Plan exists.
  **Not satisfied:** Plan view needs answers S and T and, for S1, the witness
  extension W; Plan-save and selection ties need W; DS-004 task names need T1.
  See "Gaps at the integrated base".
- [BR-011: local startup](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md):
  two read-only routes behind the unchanged gate.
- [OC-003: disclosure](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no persistent capture, retention or export; a contributor without a basis
  withholds its dependent view as a unit; no access is justified by default.
- Authority on the Timeline Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`:
  `5ed61997` and `ea24432b` (Timeline and Plan views; several Actions and
  Plans, none chosen or merged), `a47d738d` (local-host audience), `cbbab647`
  (automatic eligible history, not a grant over every source), `8ae14312` as
  scoped by `3910cd8b` (occurrence-bound continuation of journal facts only),
  A1 `d5148b03` and B1 `6f9cb905` (journal classes only).

## Depends on

- [ADR-005 — witnessed Session timeline and its release contract](adr-005-live-witnessed-session-timeline.md):
  occurrence binding, the committed-writer witness and `sessionTimeline`
  verification. Its §B wire and `releasedFact` are unchanged.
- [ADR-004 — neutral Session catalog without pairing](adr-004-local-host-session-catalog-without-pairing.md):
  the gate, limits, shared Session handle table and single unavailable answer.

## What the integrated source supplies

| Source | Where | Witnessed at `30a2004`? | Attribution |
| --- | --- | --- | --- |
| Ledger row of Session S with `action_id` A | `ledger`; the hashed record includes `action_id` and `session_id` (`src/store.ts:528–534`) | Yes, inside `witness.bound` for S: record add, ask, answer, complete, reopen (`src/plugin.ts:2179,2189,2294,2339,2352`), non-Loom tool hooks (`:2511,2533`), companions (`:2655`) | Occurrence-bound (ADR-005) |
| Loom's own tool calls (`loom_action`, `loom_plan`, `loom_context`) | — | **No observation at all**: the hooks return early for Loom tools (`src/plugin.ts:2506,2521`) | — |
| Current selection | `focus`, one row per Session ID, overwritten in place (`src/store.ts:140,404–420`); written by `loom_context` (`src/plugin.ts:2080–2096`, `src/context.ts:37`) and `loom_action create` (`src/store.ts:214–220`) | No | None: any Location's instance writes the same row |
| Plan revision and saver | `plans`, one immutable row per revision; `saved_by` is the caller's actor (`src/store.ts:245–257`); written by `loom_plan save` (`src/plugin.ts:2077`) | No | Caller-supplied Session and agent, no Location |
| Action title, goal, state | `actions`, updated in place (`src/store.ts:214–235`) | No | **None**: the Action record has no writer field (`src/model.ts:4`) |
| Task status | Latest `completion` or `reopen` row of the Action for the task, from any Session (`src/collaboration.ts:448–470`), compared with the work reference of the current Action and Plan (`:110–138`) | Only when that row happens to be witnessed | Per row |

The work-reference hash a status compares against covers the Action's title
and goal and the full contracts of the task, its ancestors, its transitive
dependencies and its contained descendants (`src/collaboration.ts:110–138`).
So an Action title edit made anywhere changes a status without any Plan or
report change.

## Which ties count

| Tie | Basis | Disposition |
| --- | --- | --- |
| **Witnessed journal fact under A**: an admitted row of S that `sessionTimeline` verifies and releases as a fact, whose verified bytes carry `action_id` A | Witness, today | **Eligible with answer A1.** Covers recorded reports and observed non-Loom tool, skill and lens activity while A was selected. |
| **Witnessed Plan save**: S saved a revision of A's Plan here, observed by W | Witness extension W | **Eligible with answers A1 and W built.** Means authorship of that revision, not execution (BR-010). Today: **gap**. |
| **Witnessed selection**: S selected A here (`loom_context` or `loom_action create`), observed by W | Witness extension W | **Eligible with answers A1 and W built.** States that S selected A here at that time; no claim that A is still selected. Today: **gap**. |
| Current selection read from `focus`, Plan `saved_by`, any unwitnessed ledger row | None | **Never used**, never counted. |
| Shared title, proximity, child relation, matching node name | None | **Never a tie** (BR-010). |

An absent or unwitnessed tie produces no entry, label number, count, control
or wording, and the Timeline is unchanged. The page never says a Session has
no Action or no Plan.

**Correction to the first proposal.** It said a Session that selected an
Action would almost always also have a witnessed fact for it. Loom's own tools
are not observed, so a Session that only selects, plans and saves through Loom
tools has no witnessed fact unless it records a report. Plan-save-only and
selection-only Sessions are exactly the cases BR-010 names, and today they
show no association.

## Handles are scoped to one Session

- The owner issues an Action handle per (owner generation, Session handle,
  Action): random, at least 128 bits, accepted only together with its own
  Session handle. The same Action reached from two Sessions has two unrelated
  handles.
- Labels are numbered per Session: "Action 1", "Action 2", in the recorded
  order of each Action's first tie in that Session.
- Consequence: no identifier links Sessions. Content still can: identical
  written titles, or an identical Plan structure and revision, let a reader
  infer that two Sessions worked on the same Action. That inference is part of
  what answers S and T release and is stated in those questions.

## Exact dependencies of a task status

For task n of Action A, the released status depends on exactly:

1. **Action row** A: its current title and goal (whole current row).
2. **Plan row**: the whole current (highest) revision of A's Plan; the task's
   ancestors, transitive dependencies and contained descendants are all inside
   it.
3. **Latest report**: the highest-`seq` `completion` or `reopen` row of A for
   n, from any Session, **and** the fact that no later one exists.

All three are read in one owner snapshot. Each must have a basis under answer
S. If any input of any task in the Plan lacks one, **every status of that Plan
is withheld** and the page says "Task status isn't shown here" for the whole
Plan. Withholding all statuses, never one, keeps an unwitnessed report from
being located; the single bit that statuses are absent is the dependent-view
withholding DS-004 prescribes ("A denied contributor withholds its dependent
view"). No status word is ever computed from a subset of the inputs, so no
false "Open" or "Reported complete" is possible.

Released status words and reasons when the inputs qualify: `open`,
`reported-complete`, `needs-reconfirmation` (reason `changed-since-report`),
`validity-unknown` (reason `processing-limit`), and `reported_revision` (the
Plan revision of the report's work reference). A status input that cannot be
read (classified, legacy-affected) withholds the statuses the same way.

## Affirmative basis for Action and Plan content

| Content | Basis needed | Today |
| --- | --- | --- |
| Plan structure (revision, kinds, hierarchy, dependencies by position) | Under S1: the current revision was saved here, witnessed by W. Under S2: the user's grant. | **Gap** under S1 (no W); available under S2 |
| Statuses | All inputs above qualify under S | **Gap** under S1; available under S2 |
| Action title as written | The current Action row's value was written here, witnessed by W (S1), or the grant (S2); **and** answer T1 | **Gap**: no witness and the row has no writer at all |
| Task title as written | The current Plan revision was saved here (S1) or the grant (S2); **and** answer T1 | **Gap** under S1 |
| Action goal, state, revision, creation time; task outcome, context, criteria, roles, skills, agent; `saved_by`; report text, author, Session, time; authored node IDs; record IDs; ledger positions | — | **Withheld** under every answer |

**Neutral fallback.** Without a basis for a title, the page shows "Action 1"
or "Task 3" (kind and position) and the note "Titles aren't shown here". It
never derives a name from a prompt, path or node ID (DS-004 "Project and
Session navigation", item 2). Neutral names do not meet DS-004's "task
names"; that requirement stays unresolved under T2.

**Safe content.** A witnessed write proves where and by whom a title was
written, not that its text is free of copied prompt or transcript wording.
Releasing written titles is therefore a disclosure choice for the user (T),
never implied by provenance.

## Release boundary

What is actually enforced, per answer:

- **Eligibility** is decided only from (a) the witness, an in-memory structure
  only this owner writes, and (b) row bytes the owner reads and compares, by
  SHA-256, with what the witness recorded (S1), or with nothing (S2, where the
  grant covers any value). The comparison, the derivation and the
  serialization use **one read of the bytes**, and the serialized bytes are
  handed to the response in the same synchronous turn. Nothing in this
  process can interleave; a writer in another process can commit afterwards,
  which makes the answer stale but cannot change what was eligible or insert
  unread bytes into it.
- **Freshness is not claimed.** The response is one consistent snapshot. The
  wire carries the Plan revision; the page labels the Plan "Revision r, as
  read at HH:MM". A change after the read appears on the next read, and a
  revision mismatch between the list and the Plan shows "This view changed".
- **Why no write-lock fence.** Holding SQLite's write lock (`BEGIN IMMEDIATE`)
  from read to send would make "current at send" true, but the Store
  connection waits up to 2 s for a busy lock (`src/store.ts:130`), blocking
  the plugin's single event loop, and while held it stalls every Loom writer,
  including capture hooks. No accepted requirement needs currentness at the
  instant of sending once the answer is labelled as read, and the local-host
  audience can already read the Store directly (ADR-004), so a race discloses
  nothing new to it. Rejected.
- **Continuation after a move.** Under S1, eligibility of a witnessed Plan
  save, selection or Action write must outlive a move of the writing Session,
  as journal facts do; `8ae14312` covers journal facts only (`3910cd8b`).
  Answer A1 and S1 therefore include that continuation. Without it the owner
  would need the writer's current Location, an asynchronous host read that
  cannot hold through send.

## Gaps at the integrated base

| Gap | Impact | What would close it | Owner |
| --- | --- | --- | --- |
| No witness of Loom's own Plan saves, selections or Action writes | No Plan-save-only or selection-only association (BR-010 examples); under S1 no Plan, status or title ever qualifies | Witness extension W (below): design only, not coded | Architect (design, here); General (scope of t2-2) |
| Action rows carry no writer | No title has provenance under S1 until W observes a later write of that Action | W; an Action created before the instance started qualifies only after a witnessed update | Same |
| No approval of written titles | Neutral names only; DS-004 task names unmet | Answer T1 | User through General |
| No approval of associations or Plan content | Nothing in this ADR can be released | Answers A and S | User through General |
| Task-to-journal-entry links | DS-004 links "when established"; none is established in M2 | Entry identities, likely with evidence drill-down (M3) | Later decision |

**Witness extension W (design only).** Run `loom_action create/update`,
`loom_plan save` and the selection write of `loom_context` inside
`witness.bound(toolContext.sessionID, …)`. The Store reports each write
(table, key, SHA-256 of the encoded row) to the same observer, which applies
the existing commit, read-back and invalidation rules. Release compares the
current row's bytes with a witnessed hash. No persistent capture; nothing
survives a restart.

## Questions for the user (route through General after reconciliation)

They replace P and L of `0ff32479`. Ask them separately. None may be inferred
from BR-010, DS-004 or `cbbab647`.

**A — "May a Session's page list the Actions this Loom instance saw that
Session work on here?"**

- **A1 Yes, neutrally.** Entries "Action 1", "Action 2", numbered per Session,
  for Actions the Session recorded activity under here, and (once W exists)
  whose Plan it saved or which it selected here. They stay listed for the life
  of the serving instance even after the Session moves, like journal facts.
- **A2 No.** No Related Actions and no Plan view; Timeline only.

Useful today with A1 alone: Related Actions from journal activity, each "No
visible Plan". **Blocks:** everything else in this ADR.

**S — "Where may a Plan shown on this site come from?"**

- **S1 Only what this instance recorded here.** A Plan shows when its current
  revision was saved here while this instance runs; statuses show when the
  Action's current title and goal, the Plan and every deciding report were
  recorded here; such writes stay eligible here after the writer moves.
  Requires W. Reduced: after a restart, and for Actions created or planned
  before it or elsewhere, nothing shows until rewritten here; long-running
  Actions rarely show statuses.
- **S2 The project's Plans, for an Action this Session is listed under.** The
  current Plan and statuses are read from the project Store whoever wrote
  them, in any worktree or Location of the project and before this instance
  started. This is a project-wide source grant without contributor provenance:
  text written elsewhere, including wording an agent copied from a prompt,
  can reach any local program on this host. Statuses show only words, never
  who, where or when. Does not need W for the Plan itself.
- **S3 No Plans.** Related Actions only (with A1); BR-010 Plan view stays
  unresolved.

**Blocks:** Plan view (t2-2 read path, t2-3 page), E2E-002 setup. S1 also
blocks on W being scheduled.

**T — "How are Actions and tasks named in Plan view?"**

- **T1 As written,** but only where S gives that title a basis (with S1, a
  title written here; with S2, any title of the project). Shown as inert text.
- **T2 Neutral** ("Action 1", "Task 3") everywhere; DS-004 task names unmet.

Consequence of T1: authored text up to 500 characters reaches local
programs, and identical titles reveal that two Sessions share an Action.
**Blocks:** the `title` keys of the wire and the page's naming.

## Owner, seam and programmatic read

- **Owner:** the core setup closure in `src/plugin.ts`. New module
  `src/session-actions.ts` (`createSessionActions`) holds the Session-scoped
  Action handle table and list continuations and owns the release block. It
  receives the shared Session handle table, the witness, the Store's
  `EngineeringHistory` and the lifetime signal; `server.ts` passes it to the
  listener as for the journal.
- **Projection:** owner-only, synchronous `EngineeringHistory` methods
  `sessionAssociations` and `sessionPlan`, sharing the verifier of
  `sessionTimeline` (the verified event gains an internal `action_id`;
  `releasedFact` and the §B wire do not change). Statuses come from
  `Collaboration.progressSnapshot` (from the earlier partial work), so they
  equal Loom's own progress for the same snapshot. `releasedAssociation` and
  `releasedPlan` are the single projection to the wire.
- **Programmatic read:** the same loopback routes, readable by local programs
  (`a47d738d`). No Loom tool, MCP operation or public history read (`67933f32`;
  ADR-003).
- **Not used:** native permission checks, a borrowed Session or agent, the
  catalog's `select`, any host read.

## Routes and wire

Both: `POST`, JSON body at most 1 KiB, ADR-004 gate and limits; every
unavailability is `{"status":"unavailable"}` byte for byte, so forged, stale,
foreign and failed requests are indistinguishable; a malformed body that
passed the gate gets an empty 400.

**`POST /catalog/session/actions`** `{ "handle": string, "continuation"?: string }`:

```json
{
  "session": { "handle": "…", "label": "Session 4" },
  "actions": [
    { "handle": "…", "label": "Action 1", "plan_revision": 3 },
    { "handle": "…", "label": "Action 2", "plan_revision": null }
  ],
  "continuation": null
}
```

At most 50 per page in first-tie order. `title` appears only with T1 and a
basis. `plan_revision` is set only when the Plan qualifies under S, otherwise
`null` ("No visible Plan"). The continuation is an opaque 64-hex token bound
to the owner, the Session and the identity of the associations already
returned; a changed range is unavailable ("This view changed"). If a needed
handle cannot be issued (table full), the whole answer is unavailable, so no
association is dropped silently.

**`POST /catalog/session/plan`** `{ "handle": string, "action": string }`:

```json
{
  "session": { "handle": "…", "label": "Session 4" },
  "action": { "handle": "…", "label": "Action 1" },
  "plan": {
    "revision": 3,
    "statuses": true,
    "nodes": [
      { "ref": 0, "kind": "phase", "parent": null, "depends_on": [], "status": "open" },
      { "ref": 1, "kind": "task", "parent": 0, "depends_on": [], "status": "needs-reconfirmation", "reason": "changed-since-report", "reported_revision": 2 }
    ]
  }
}
```

The Action handle must be one issued for this Session and its tie is proved
again in the request. `plan` is `null` without a qualifying Plan; `nodes: []`
is an empty saved Plan. `statuses: false` means the Plan's statuses are
withheld; then no node carries `status`, `reason` or `reported_revision`.
`title` keys appear only with T1 and a basis. The whole Plan (at most 300
nodes, `src/model.ts:99`) is one response; no node paging.

## Release block

One synchronous block, no `await`, callback, timer or host read:

1. Owner live and witness active; otherwise unavailable.
2. Resolve the Session handle and the Action handle or continuation in the
   owner's maps; otherwise unavailable.
3. One owner snapshot: verify the incarnation and every admitted row of the
   Session (as `sessionTimeline`); derive its ties; for the request read the
   Action row, the current Plan row and the latest reports once; under S1
   compare their SHA-256 with the witness; derive statuses from those same
   bytes.
4. Issue handles, serialize from those bytes, hand to the response.

Any exception gives unavailable.

## Disposition of the earlier partial projection

The partial projection in workspace `b3cbc9f1-dd1c-4648-aac3-bee3bc378142`
(uncommitted on `d85d320`; result `ab037a6a`, status `d8e98a24`) **stays
preserved**; this ADR does not ask for its removal.

| Part | Disposition |
| --- | --- |
| `Collaboration.progressSnapshot` (caller owns the snapshot) | **Port** when t2-2 starts; `progress` is unchanged between `d85d320` and `30a2004` (`src/collaboration.ts:471–481`). |
| `sessionAction` with an `async authorize` callback | **Not adopted.** No implementer exists under local trust; its awaits cannot meet the release block; its ties (current `focus`, any ledger row for the pair, `saved_by`) have no basis. |
| Tests for absent versus empty Plans, stale paging, progress equality | **Reuse the cases** against the witnessed owner. |
| Callback and denied-callback tests; its BR-010, BR-011, index and log edits | **Not reused**; the edits are stale. |

Concerns `1d43ec88`, `6aeef5cb` and `1e1e4193` asked for a production
consumer with native caller context. Under `a47d738d` the site inherits no
OpenCode identity and the owner asserts no native permission (ADR-004), so
there is no such caller; the authority they sought is replaced by the witness
and the user's answers, checked by the owner. They are retired when this ADR
is accepted and stay open until then. Proposal `b98a138d` is superseded on
ties and kept on "no historical rebinding" and "status from
`collaboration.progress`".

## Options considered

1. **Affirmative basis only, with neutral fallback and user-chosen sources
   (chosen).** Every released item has a witness or a grant; nothing derived
   from a subset of inputs.
2. **Count current selection and Plan `saved_by` (first architecture proposal
   `b98a138d`, partial `ab037a6a`).** Shared, unattributed state; borrows
   another Location's activity. Rejected.
3. **Release Plans and titles because Plan reads are Action-wide inside Loom
   (first revision's L1 as framed).** No contributor provenance; offered to
   the user only as the explicit grant S2.
4. **Status from witnessed reports only, ignoring Action edits (first
   revision's L2).** A remote title or goal edit flips the true status; would
   release false words. Replaced by the exact dependencies.
5. **Cross-Session stable Action handles.** Releases an unapproved
   cross-Session relation. Replaced by Session-scoped handles.
6. **Write-lock fence through send.** See "Release boundary". Rejected.
7. **Embed associations in the journal response.** Changes the accepted §B
   wire. Rejected.

## Consequences

- **Positive:** no released item lacks a basis; no false status word; no
  identifier links Sessions; the release claim matches what is enforced.
- **Negative:** today only neutral Related Actions from journal activity can
  be offered; Plan view needs S and T and, under S1, W; under S1 Plans and
  statuses are sparse; under S2 project text without provenance reaches local
  programs; every request re-verifies the whole Session.
- **Neutral:** ADR-004's catalog and ADR-005's journal are unchanged.

**Reconsider if** the user rejects all offered options; W proves infeasible
for a route; OpenCode adds location to hook events or a synchronous
current-location guarantee; the deployment becomes multi-user; or M3 adds
journal entry identities (then task links).

## Confirmation

Local, with real Store instances, the real witness, owner, listener and page
(owner: coder; independent review afterwards). Expected outcomes depend on
the answers; each case names its condition.

1. *Another Location sharing the Store:* a second Store object writes
   reports under A for S and saves A's Plan; no association, title or status
   comes from those writes. Under S1 the Plan is not shown; under S2 it is,
   with no writer in any byte.
2. *Plan-save-only Session:* with W, an association; without W, none, and its
   answer is byte-identical to a Session with no tie.
3. *Unwitnessed current selection as the only tie:* no association, byte-identical
   to no tie, no Plan control.
4. *Remote Action title or goal edit with no Plan or report change:* under S1
   the statuses are withheld as a unit; under S2 they are recomputed; a status
   is never computed from a subset.
5. *Report from an unwitnessed Session:* under S1 statuses withheld for the
   whole Plan, the same bytes whichever task it concerns.
6. *Action without a Plan; empty saved Plan:* `plan_revision: null`; revision
   with `nodes: []`.
7. *Revision changed between reads:* each answer is self-consistent; the page
   shows "This view changed" on a mismatch; no splice.
8. *Restart:* all handles and continuations unavailable; nothing backfilled.
9. *Handles:* an Action handle used with another Session's handle, forged or
   stale, gives the same unavailable bytes; the same Action in two Sessions
   gets unrelated handles and per-Session labels.
10. *Several Actions:* all listed, none defaulted; the Plan route needs an
    explicit Action.
11. *Neutral fallback:* without T1 or a basis, no `title` key appears in any
    byte and the page says "Titles aren't shown here".
12. *Release block:* a probe shows nothing yields between the hash comparison
    and the hand-over; the serialized title equals the bytes that matched the
    witness; key sets exactly as above; no withheld field in any byte.

Installed (E2E-002; owner: reviewer; genuine work): the BR-010 "Increment
verification" as far as the accepted answers permit, plus the cases above
that need a second Location or a restart.

## Revision history

- **First proposal, `3ae71a6`.** Ties from witnessed journal facts only; Action
  handles shared across Sessions; questions P (titles or neutral) and L
  (project Plan or only what this instance saw) in result `0ff32479`.
- **Independent QA `819c166c` (fail), concern `14029c6f`.** Five findings,
  all accepted and resolved here: (1) titles and contributors lacked an
  affirmative basis: now required, with a neutral fallback and the gap stated;
  (2) shared Action handles linked Sessions: now Session-scoped; (3) L2 let a
  remote Action edit flip a status: the exact dependencies now include the
  Action row and statuses are withheld as a unit; (4) Plan-save-only and
  selection ties were ignored, and Loom tools leave no observation: now
  recognised when witnessed, with the missing witness stated as a gap; (5) a
  read savepoint and the absence of `await` were presented as a fence: the
  enforced boundary is now stated, freshness is not claimed, and a write-lock
  fence is rejected with reasons.

## Changes to other documents (apply at integration, after acceptance)

Not applied here; the integrator applies them with the answers' wording.

- **Decisions index** and **architecture log:** add ADR-006 with its status.
- **ADR-004** "What source eligibility is still needed?": give Plans their own
  row pointing here.
- **DS-004** "Plan · what was intended": per-Session "Action N"; "No visible
  Plan"; "Titles aren't shown here"; "Task status isn't shown here" for
  withheld statuses; "Revision r, as read at HH:MM"; no task-to-entry link in
  M2; "This view changed" on a revision mismatch.
- **BR-010:** text unchanged; add this ADR under "Realized by". Plan-save and
  selection ties are recognised only when witnessed (realization note).
- **ADR-005:** no change; if W is built, its "Bound routes" table gains the
  three Loom writes, recorded with that implementation.
