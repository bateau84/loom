---
type: Architectural Decision
title: ADR-006 — Show witnessed Session–Action associations and Plans by Action on the local site
description: Which Session–Action ties count, which Action and Plan fields may reach the local host, the synchronous release block, the owner seam, routes and wire for Plan view (M2), and the disposition of the earlier partial projection.
tags: [architecture, history, dashboard, sessions, plans, disclosure]
timestamp: 2026-12-16T00:00:00Z
---

**Status:** Proposed; **not accepted and grants nothing.** The architect has
decided which ties count, the owner, the release block, the routes and the
handling of the earlier partial work. Two disclosure choices belong to the
user and are unanswered: how Actions and tasks are named (question P) and
whether Plan state from elsewhere in the project may be shown (question L);
both were prepared in Timeline Action result
`0ff32479-97ac-4fe1-900a-a835cc0c38b7`. The contract becomes accepted only
after both answers are recorded and this document is updated to the chosen
options, as ADR-005 §B was. Base: Loom `30a2004e155ff9e5884d6a2c2b8035e44d672b34`;
all `src/` line references are at that commit.

# Show witnessed Session–Action associations and Plans by Action on the local site

## Decision

A Session shows an Action under **Related Actions** only when this serving
Loom instance itself witnessed and can still verify a journal fact of that
Session that was recorded under that Action. That is the same evidence that
already makes the fact visible in the Session's journal (ADR-005), read from
the same verified row bytes. The current selection and the saver of a Plan
are shared, unwitnessed state; neither creates an association. An association
the instance cannot prove is left out without any trace, and the Timeline
stays exactly as it is.

For each shown Action the site offers its current Plan as a read-only
document: hierarchy, task kinds, dependencies, the Plan revision and the
DS-004 status words. Whether the Action and its tasks appear with their
written titles or with neutral names (P), and whether a Plan saved or a task
reported complete somewhere else in the project may be shown (L), are the
user's choices. Everything else is fixed below.

Two new routes behind the ADR-004 gate serve the page and any local program
alike. Each answer is built and handed to the response in one synchronous
block with no host read, the same rule as the journal. The asynchronous
authorization callback of the earlier partial projection is retired; its
progress refactor is kept.

**Example.** Session 4 has 120 witnessed facts. Thirty of them were recorded
while Action X was selected and five are results the agent recorded for
Action Y. A planner in another worktree of the same project saved Action Z's
Plan while Session 4 had Z selected, but Session 4 recorded nothing under Z.
The reader opens Session 4 and sees Related Actions "Action 1" (X) and
"Action 2" (Y), and a **Plan** view offering both Plans, collapsed, each with
its revision. Z does not appear, and nothing on the page shows that it was
left out. With P1 the panels also carry X's and Y's titles; with P2 they do
not. With L2, Y's Plan would show only if this instance had witnessed its
current revision being saved here.

**Price.** Ties that are real but unwitnessed are not shown: a Session that
only selected an Action, or only saved its Plan, or worked before this
instance started, has no association here. Under L1 the Plan itself is
project state, not a fact bound to this Location; under L2 most Plans vanish
after a restart. No task links to a journal entry yet.

## Satisfies

- [BR-010: installed Session timeline increment](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md),
  Plan view paragraphs and **Specification choice** (lines 77–95): direct
  ties only, never titles or proximity; every reader-visible association kept,
  including Actions without a visible Plan; separately authorized Plans chosen
  by Action, never defaulted or merged; Timeline unchanged by the choice;
  current intent shown separately from a report's recorded revision; no
  protected association through switch availability, labels or counts; no
  claim that no Plan exists when availability is unknown. **Not satisfied
  until P and L are answered and the result is implemented and installed-reviewed
  (E2E-002).** Task-to-journal-entry links are not delivered (see "Task links").
- [BR-011: local startup](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md):
  two read-only routes behind the unchanged gate.
- [OC-003: disclosure](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new capture, retention or export; a contributor that cannot be read
  withholds the dependent Plan as a unit; field classes released only as the
  user chooses in P and L.
- Authority on the Timeline Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`:
  user clarifications `5ed61997` (Timeline and Plan views of the same Session)
  and `ea24432b` (several Actions and Plans, none chosen or merged), local-host
  audience `a47d738d`, automatic eligible history `cbbab647` (a product policy,
  not a grant over every source), occurrence-bound eligibility `8ae14312` as
  scoped by `3910cd8b`, journal classes A1 `d5148b03` and B1 `6f9cb905`.

## Depends on

- [ADR-005 — witnessed Session timeline and its release contract](adr-005-live-witnessed-session-timeline.md):
  occurrence binding, the committed-writer witness, `sessionTimeline`
  verification and the hold-through-send rule. Its §B wire is unchanged.
- [ADR-004 — neutral Session catalog without pairing](adr-004-local-host-session-catalog-without-pairing.md):
  the gate, limits, shared Session handle table and single unavailable answer.

## Problem

Plan view needs two things the journal did not: an edge from a Session to an
Action, and Action and Plan content. Neither is a journal fact, and several
of the candidate sources are not bound to the Location that serves the page.

What the source at `30a2004` shows:

| Candidate source | Where it lives | Witnessed? | Bound to this Location? |
| --- | --- | --- | --- |
| Ledger row of Session S with `action_id` A | `ledger`, one per project Store. `insertLedger` hashes the encoded record, which includes `action_id`, `session_id` and `agent` (`src/store.ts:528–534`) | Yes, when written inside `witness.bound` for S (`src/session-witness.ts:89–100`): record add, ask, answer, complete, reopen (`src/plugin.ts:2179,2189,2294,2339,2352`), tool hooks (`:2511,2533`), companions (`:2655`) | Yes, by ADR-005 occurrence binding |
| Current selection | `focus`, one mutable row per Session ID, overwritten without history (`src/store.ts:140,404–420`) | No: `loom_context` writes it outside any binding (`src/plugin.ts:2080–2096`) and the witness observes ledger INSERTs only (`src/store.ts:536–550`) | No: every Location's instance writes the same row |
| Plan saver | `plans.data.saved_by`, caller-supplied actor (`src/store.ts:245–257`) | No: `loom_plan save` is not bound (`src/plugin.ts:2075–2079`) and writes no ledger row | No |
| Action title, goal, state | `actions`, mutable (`src/store.ts:225–235`; `src/model.ts:4`) | No | No: Actions belong to the project Store, not a Location |
| Plan revision and nodes | `plans`, one row per revision; node fields `src/model.ts:3`, at most 300 nodes, titles 1–500 characters (`src/model.ts:98–138`) | No | No |
| Task status | Derived from the latest `completion` or `reopen` row of the Action for that node, **from any Session** (`src/collaboration.ts:448–470`) | Only if that row happens to be witnessed | Only then |

Tool-start observations take their `action_id` from the selection, read inside
the same write transaction (`src/store.ts:426–451`); a finish copies its
start's (`:481–517`). So a witnessed observation already records "this call
ran here while this Session had Action A selected". Plan reads today are
Action-only and open to every Loom tool caller in the project
(`src/plugin.ts:2075–2077`), which is why ADR-003 required a composed view
to be separately authorized rather than borrowed from a Session read.

## Decision drivers

1. Accepted occurrence binding: a fact is shown where it was recorded, by the
   instance that witnessed it, and never borrowed from another Location
   (`8ae14312`, `3910cd8b`).
2. BR-010: direct ties only; keep every reader-visible association; never
   leak a protected association through availability, labels or counts.
3. A field class not already approved goes to the user (as A1 and B1 did);
   the architect does not infer a grant from a requirement that something be
   shown "when readable".
4. Every release dependency is immutable or checked synchronously in the
   block that hands the bytes to the response (ADR-005 "Hold through send").
5. Least new machinery: reuse the witness, `sessionTimeline` verification,
   the Session handle table, the gate and `progress` semantics.

## Which ties count

| Tie | Witnessed | Origin-bound | Disposition |
| --- | --- | --- | --- |
| **Witnessed Action-scoped fact**: an admitted row of Session S that `sessionTimeline` verifies **and releases as a journal fact**, whose verified bytes carry `action_id` A | Yes | Yes | **Eligible** under occurrence binding and `cbbab647`, subject to question P for how A is named. Covers authored activity (claims, results, concerns, assessments, QA, completion reports, reopenings, questions, answers recorded under A) and observed activity (tool, skill and lens facts captured while A was selected). |
| Witnessed row of a kind the journal does not release (other observation phases, legacy kinds) | Yes | Yes | **Not a tie.** Every association must rest on a fact the reader can see in the journal. |
| Current selection alone | No | No | **Withheld.** Shared mutable state; a selection set at another Location is indistinguishable from one set here. A Session that selected A and then ran any captured tool call has a witnessed fact for A. |
| Plan save attributed to S | No | No | **Withheld.** Caller-supplied, shared, unwitnessed. Extending the witness to Plan saves is deferred (see "Reconsider if"). |
| Unwitnessed ledger row (another Location, before this instance started, another process, past the 50,000-row witness bound) | No | No | **Withheld**, never counted. |
| Shared title, proximity in time, a child relation, a matching Plan node name | — | — | **Never a tie** (BR-010). |

An **unwitnessed tie is treated as absent from this site**: it produces no
entry, label number, count, placeholder, disabled control or wording, and the
Timeline is unaffected. The page never says that a Session has no Action or
no Plan; it shows Timeline alone (DS-004 "Plan · what was intended").

What an association states: "this Session recorded verified activity here
under this Action". It does not state that the Session executed, completed or
was assigned the Action or any task (BR-001, BR-002), nor that the selection
was made at this Location: the selection row is shared, so a Session moved
from B can carry a selection made at B into a fact witnessed here. The fact
itself remains true where it was recorded.

A row whose `action_id` is missing, not a valid identifier, or names an Action
absent from the snapshot gives no association; the fact itself stays in the
journal. A Session whose journal is unavailable (changed, deleted or
classified row, replaced Store, invalidated or disposed witness) has no
associations either: both routes answer unavailable.

## Which Action and Plan fields may reach the local host

| Field | Class | Disposition |
| --- | --- | --- |
| Action handle (random, at least 128 bits, owner generation) and label "Action N" (numbered at first issue, stable for the owner generation, shared by every Session that shows that Action) | Neutral identity of an eligible association | **Needs answer P** (both P1 and P2 include it). Discloses that two Sessions worked on the same Action. |
| Action title as written | Authored text | **Needs answers P1 and L1.** Under L2 the title is not witnessed, so the Action keeps its neutral label. |
| Action goal, state, revision, creation time | Authored text or mutable metadata | **Withheld.** Not required by BR-010 or DS-004. |
| Plan revision (integer) | Plan metadata | **Needs answer L** (L1: current revision; L2: only a witnessed revision). |
| Node position `ref` (0-based index in the revision), node kind, parent `ref`, dependency `ref`s | Structure | **Needs answer L.** Authored node IDs are never released. |
| Node title as written | Authored text | **Needs answers P1 and L.** Under P2 the page derives "Task 3" from kind and position. |
| Node outcome, context, criteria, roles, skills, agent | Authored text | **Withheld.** |
| Plan saver (`saved_by`) | Session and agent identity | **Withheld.** |
| Status: `open`, `reported-complete`, `needs-reconfirmation`, `validity-unknown`, from `progressAt` in the same snapshot | Derived from other Sessions' reports | **Needs answer L.** |
| Status reason: `changed-since-report` (work reference no longer matches the current Plan), `processing-limit` | Fixed vocabulary | **Needs answer L.** |
| `reported_revision`: the Plan revision of the latest report's work reference, for `reported-complete` and `needs-reconfirmation` | Derived | **Needs answer L.** Lets the page show current intent separately from the revision a report was made against. |
| Report text, report author, reporting Session, report time, record IDs, ledger positions | Authored text, identity | **Withheld.** |
| Task-to-journal-entry link | Cross-Session edge to a fact | **Not delivered in M2** (see "Task links"). |

## Questions for the user (route through General)

Prepared in `0ff32479`. Ask them separately, as A1 and B1 were. Neither
answer may be inferred from BR-010, DS-004 or `cbbab647`.

**P — "What may the local site show about an Action this Session worked on,
and its Plan?"**

- **P1 Names as written.** The Action's title and each task's title exactly as
  written, as inert text, with task kind, hierarchy, dependencies, Plan
  revision and the status words Open, Reported complete, Needs reconfirmation
  and Validity unknown (with a fixed reason and, for a report, the Plan
  revision it was made against). Nothing else from the Action or Plan.
- **P2 Neutral names.** The same structure, revision and statuses, with
  "Action 1" and "Task 3" instead of written titles.

Consequences: P1 meets DS-004 ("task names") and makes Actions recognisable;
it releases authored free text (titles can carry conversation or dispatch
wording) to any local program on this host (`a47d738d`). P2 releases no
authored text, but a reader cannot tell what a task is. Both show that two
Sessions worked on the same Action. Declining both leaves the association
list and Plan view unbuilt. **Blocks:** acceptance of this ADR; the fields and
wire of t2-2; the page content of t2-3; E2E-002.

**L — "When this Session worked on an Action here, may the site show that
Action's current Plan even if it was saved, or a task was reported complete,
somewhere else?"**

- **L1 Project Plan.** Yes. Show the current Plan and its statuses whenever
  the Session has a witnessed association with the Action, even if the Plan
  was saved, or a task reported complete, in another worktree or Location of
  the same project, or before this Loom instance started. A status shows only
  the fixed word, never who reported it, where or when.
- **L2 Only what this instance saw.** Show a Plan only if this Loom instance
  itself witnessed its current revision being saved at this Location while
  running, and witnessed every report that decides a task's status; otherwise
  withhold that Action's Plan as a unit (the association still shows, with
  its neutral label).

Consequences: L1 shows Action-scoped Loom state that every Loom tool caller
in the project can already read, but which is not bound to this Location the
way journal facts are. L2 keeps strict occurrence binding, needs a new
witness of Plan saves, and after any restart shows most Plans only once they
are saved again here; a Plan with any report from elsewhere never shows. The
genuine multi-Plan proof of BR-010 then needs Plans saved during the serving
instance's life. **Blocks:** acceptance; t2-2's owner read path (L2 adds the
witness extension below); the E2E-002 setup.

## Owner, seam and programmatic read

- **Owner:** the core setup closure in `src/plugin.ts`, as for the catalog
  and journal. A new owner module, `src/session-actions.ts`
  (`createSessionActions`), holds the Action handle table and the list
  continuations and owns the ordering rule. It receives the shared Session
  handle table (`createSessionHandles`, `src/session-catalog.ts`), the
  witness, the Store's `EngineeringHistory` and the lifetime signal. The core
  cleanup carries it as `dashboardActions`; `server.ts` passes it to
  `startDashboardListener`.
- **Projection:** `EngineeringHistory` gains two owner-only, synchronous,
  read-only methods sharing one verifier with `sessionTimeline`:
  `sessionAssociations` (verified Action IDs of one Session in first-fact
  order) and `sessionPlan` (one association's Action and current Plan with
  statuses). Both verify the incarnation and **every** admitted row of the
  Session exactly as `sessionTimeline` does and read the Action, Plan and
  status rows inside the same `withOwnerSnapshots` snapshot. Statuses come from
  `Collaboration.progressSnapshot` (ported from the earlier partial work), so
  they equal `loom_record` progress for the same snapshot. The verified event
  gains an internal `action_id`; `releasedFact` and the §B wire do not change.
- **Release functions:** `releasedAssociation` and `releasedPlan` are the one
  projection from owner result to wire, used by the routes and their tests,
  as `releasedFact` is for the journal.
- **Programmatic read:** the same two routes on the loopback listener. Local
  programs, agents included, may read them (`a47d738d`). No Loom tool, MCP
  operation or public `EngineeringHistory` read is added (answer `67933f32`;
  ADR-003).
- **Not used:** native permission checks, `permission.assert`, a borrowed
  Session or agent, the catalog's `select`, and any host read. The routes need
  no host-version gate because they read nothing from the host.

## Routes and wire

Both routes: `POST`, JSON body at most 1 KiB, behind the ADR-004 gate and
limits. Every unavailability is the catalog's `{"status":"unavailable"}`,
byte for byte; forged, stale, foreign and failed requests cannot be told
apart. A malformed body that passed the gate gets an empty 400.

**`POST /catalog/session/actions`** with `{ "handle": string, "continuation"?: string }`:

```json
{
  "session": { "handle": "…", "label": "Session 4" },
  "actions": [
    { "handle": "…", "label": "Action 1", "title": "Fix cache expiry", "plan_revision": 3 },
    { "handle": "…", "label": "Action 2", "title": "Regression coverage", "plan_revision": null }
  ],
  "continuation": null
}
```

- At most 50 associations per page, in the recorded order of each Action's
  first witnessed fact (then `seq`). `title` is present only under P1 with L1.
  `plan_revision` is the current revision when a Plan is releasable under L,
  otherwise `null` ("No visible Plan"; never "no Plan exists"). An empty saved
  Plan has a revision.
- The continuation is an opaque 64-hex token bound to the owner, the Session
  and the associations already returned (their identity, as the journal's
  `consumed`); if those changed, the answer is unavailable and the page shows
  "This view changed". At most 64 are remembered.
- Handles are issued inside the release block only for associations that
  just verified. If one cannot be issued (table full, 2000 entries), the whole
  answer is unavailable, so that no association is silently dropped.

**`POST /catalog/session/plan`** with `{ "handle": string, "action": string }`:

```json
{
  "session": { "handle": "…", "label": "Session 4" },
  "action": { "handle": "…", "label": "Action 1", "title": "Fix cache expiry" },
  "plan": {
    "revision": 3,
    "nodes": [
      { "ref": 0, "kind": "phase", "title": "Correct expiry", "parent": null, "depends_on": [], "status": "open" },
      { "ref": 1, "kind": "task", "title": "Reproduce", "parent": 0, "depends_on": [], "status": "reported-complete", "reported_revision": 3 },
      { "ref": 2, "kind": "task", "title": "Fix", "parent": 0, "depends_on": [1], "status": "needs-reconfirmation", "reason": "changed-since-report", "reported_revision": 2 }
    ]
  }
}
```

- The Action handle must belong to an association of **this** Session, proved
  again in this request; a handle reached through another Session is
  unavailable here. `plan` is `null` when no Plan is releasable;
  `nodes: []` is an empty saved Plan ("No tasks in this revision").
- The whole Plan is one response, in Plan order: at most 300 nodes with
  titles of at most 500 characters (`src/model.ts:99,110`), so no node paging
  and no cross-revision splicing. `title` keys are absent under P2.
- Node keys are exactly `ref`, `kind`, `title` (P1), `parent`, `depends_on`,
  `status`, and when applicable `reason` and `reported_revision`.

**Page rules that follow from the wire** (DS-004 remains the presentation
authority): offer **Plan** only when at least one association has a
`plan_revision`; one Plan opens directly, several appear as collapsed
**Plans by Action** panels with no default; if a Plan response's revision
differs from the panel's announced revision, show "This view changed" and
read the list again rather than mixing revisions; switching back to Timeline
restores the whole Session.

## Release checks and hold through send

There is no asynchronous step. Each request is one synchronous block with no
`await`, callback or timer:

1. Owner `live()` and witness `active`; otherwise unavailable.
2. Resolve the Session handle, and the Action handle or continuation, through
   the owner's maps; otherwise unavailable.
3. In one owner snapshot: verify the incarnation and every admitted row of
   the Session (as `sessionTimeline`); collect the Action IDs of released
   facts; for the requested page or Action read the Action row, the current
   Plan and the status rows. A failure of the Session's verification, or of a
   requested Action not among its associations, is unavailable.
4. Apply L. A status-deciding report or Plan row that cannot be read
   (classified, legacy-affected, over a processing bound other than the one
   `validity-unknown` already names) withholds that Action's Plan as a unit:
   `plan_revision: null`, `plan: null`.
5. Issue handles for the verified associations, serialize and hand the bytes
   to the response write.

Mutable state (Action title, Plan revision, reports) is read once, in that
snapshot, and sent in the same turn, so every response is a consistent state
that was current when sent. A later change produces a different next answer;
nothing is spliced across responses. Any exception in the block gives
unavailable.

**Contributors from other Locations.** Under L1 a status may come from a
report recorded at another Location or before this instance started; it is
released only as the fixed word, reason and revision, never its author,
Session or time. Under L2 the owner additionally requires the current Plan
revision and every status-deciding report to be witnessed and verified
(next section); one that is not withholds the Plan as a unit, never just the
one status.

**Only if L2 is chosen: Plan-save witness.** Wrap `store.savePlan` at
`src/plugin.ts:2077` in `witness.bound`; the Store reports a Plan INSERT
(Action, revision, SHA-256 of the encoded Plan) to the same observer, admitted
by the same commit, read-back and invalidation rules as ledger rows, and
verified by hash at release. Status-deciding reports must be admitted ledger
rows of any Session. Nothing survives a restart.

## Task links

DS-004 links a task to "the exact related journal entry when established".
M2 establishes none: a status can rest on another Session's report, and the
journal wire has no entry identity to link to. The page shows the status and
its reason without a link. A future decision on entry identities (likely with
evidence drill-down, M3) can add one; no task is ever placed over journal
facts by matching current Plan nodes (BR-002).

## Disposition of the earlier partial projection

The partial Session–Action projection in workspace
`b3cbc9f1-dd1c-4648-aac3-bee3bc378142` (uncommitted on `d85d320`; result
`ab037a6a`, status `d8e98a24`) was written before occurrence binding existed.

| Part | Disposition | Reason |
| --- | --- | --- |
| `Collaboration.progressSnapshot` (caller owns the read snapshot) | **Port** into t2-2. `progress` is unchanged between `d85d320` and `30a2004` (`src/collaboration.ts:471–481`). | Lets the owner compute statuses inside its own snapshot with existing semantics. |
| `EngineeringHistory.sessionAction` with an `async authorize` callback | **Do not port.** | Each `await` lets mutable state change before the bytes are sent, so it cannot meet hold-through-send; it has no production implementer; its ties (current `focus`, any `ledger` row for the pair, `plans.saved_by`) are unwitnessed; its version digest covers whole Action and Plan contents that the wire must not depend on. |
| Tests for absent versus empty Plans, stale paging, and progress equal to `collaboration.progress` after completion and replanning | **Reuse the cases**, rewritten against the witnessed owner. | They express BR-010 and DS-004 behavior independent of the callback. |
| Callback, denied-callback and "final membership after last authorization" tests | **Drop.** | They test the retired seam. |
| Edits to BR-010, BR-011, indexes and logs | **Do not reuse.** | Stale; the accepted texts at `30a2004` supersede them. |

Concerns `1d43ec88`, `6aeef5cb` and `1e1e4193` asked for a production
consumer carrying native caller context. Under the local-host audience
(`a47d738d`) the site inherits no OpenCode identity or permission, and the
owner never asserts native permission (ADR-004 "Caller, owner and seam"), so
there is no native caller to supply. The authority they sought is replaced,
not waived: witness eligibility (ADR-005) plus the user's answers to P and L,
checked synchronously by the owner. They are **retired under local trust once
this ADR is accepted**; until then they stay open. The earlier architecture
proposal `b98a138d` is superseded on ties (selection and Plan saver no longer
count) and kept on "no historical rebinding" and "status from
`collaboration.progress` only". The workspace may be removed by its owner
after t2-2 has ported `progressSnapshot`.

## Options considered

1. **Witnessed journal facts as the only tie; Plan content by user choice
   (chosen).** Reuses the witness and verifier; every association is backed by
   a visible journal fact; the remaining disclosure is decided by the user.
2. **Also count current selection and Plan saves (proposal `b98a138d`, partial
   `ab037a6a`).** More associations, but both are shared, mutable and
   unwitnessed; at a multi-Location project they would show another Location's
   activity here, which `3910cd8b` excludes.
3. **Witness selection and Plan saves too.** Adds two observer ports on
   non-ledger tables now, for ties that almost always also produce a witnessed
   fact. Deferred until evidence shows readers miss them.
4. **Embed associations in the journal response.** Changes the accepted §B
   wire (exactly five keys) for every Session. Rejected.
5. **Keep the async authorize callback.** No implementer exists under local
   trust, and it cannot hold through send. Rejected.
6. **Neutral names only, no question.** Would be the architect deciding a
   disclosure class; offered to the user as P2 instead.

## Consequences

- **Positive:** no new capture, persistence or Store schema under L1; Plan
  view rests on the same proven witness and synchronous release as the
  journal; one owner and wire for the page and local programs; the earlier
  blockers are resolved by an authority that exists.
- **Negative:** real but unwitnessed ties are invisible, including a planner
  Session that never recorded activity under its Action; every request
  re-verifies the whole Session (bounded by the 50,000-row witness bound and
  the stored-byte bound); Action handles reveal shared Actions across
  Sessions; under L1 Plan content is not Location-bound; under L2 a new
  observer port and sparse Plans; no task-to-entry links.
- **Neutral:** ADR-004's catalog and gate and ADR-005's journal are unchanged.

**Reconsider if** the user's answers differ from both offered options;
installed review on genuine work shows associations readers need that only a
selection or Plan save establishes (then witness those writes); OpenCode adds
location to hook events or a synchronous current-location guarantee; a
multi-user deployment changes the audience; or M3 introduces journal entry
identities (then add task links).

## Confirmation

**Local, with real Store instances, the real witness, owner, listener and
page script (owner: coder; independent review afterwards):**

1. *Another Location sharing the Store:* a second Store object writes records
   under A for Session S and for S2; neither creates an association at this
   owner, and S2 has no handle. After a move A → B, rows written at B add
   nothing here.
2. *Plan saved from another Location or before start:* under L1 the Plan shows
   with statuses only (no saver, reporter, Session or time in any byte); under
   L2 it is withheld as a unit while the association stays.
3. *Unwitnessed selection as the only tie:* the actions answer is byte-identical
   to that of a Session with no Action at all; no Plan view is offered.
4. *Action without a Plan:* listed with `plan_revision: null`; the plan route
   returns `plan: null`.
5. *Empty saved Plan:* a revision and `nodes: []`.
6. *Plan revision changed between reads:* a revision saved between the list
   and the plan request gives a self-consistent plan response at the new
   revision with recomputed statuses; a list continuation across a changed
   association range is unavailable.
7. *Restart:* old Session and Action handles and continuations are
   unavailable; no association appears until new witnessed activity.
8. *Forged, stale or foreign Action handle:* including a valid handle reached
   through another Session; the same unavailable bytes.
9. *Several Actions:* all are listed in first-fact order; the plan route needs
   an explicit Action; nothing is defaulted or merged.
10. *No leak through availability, labels or counts:* Action label numbers are
    consumed only by eligible associations; a Session whose only tie is
    unwitnessed, or whose report rows are unreadable, differs in no byte,
    label or Plan control from one without that tie or Plan.
11. *Verification failures:* a changed, deleted or classified row of the
    Session, a replaced database, or an invalidated or disposed witness makes
    both routes unavailable.
12. *Statuses* equal `loom_record` progress for the same snapshot after
    completion, reopening and replanning; `reported_revision` equals the
    report's work-reference revision.
13. *Hold through send:* a probe shows nothing yields between verification and
    the hand-over; the response key sets are exactly the ones above; no
    authored node ID, goal, outcome, context, criteria, role, skill, agent,
    record ID or ledger position appears in any byte.

**Installed (E2E-002; owner: reviewer; genuine work, a stub cannot qualify):**
BR-010 "Increment verification": in one genuine Session with several Actions
and several visible Plans, choose each Plan by Action and switch back to the
same complete Timeline by keyboard; an unplanned Session shows Timeline alone;
compare the page with the programmatic route and with Loom's own Plan and
progress reads; controlled cases add an unwitnessed tie, a changed revision
and a withheld Plan.

## Changes to other documents (apply at integration, after acceptance)

Not applied here. The integrator applies them with the answers' wording:

- **Decisions index:** add "Show witnessed Session–Action associations and
  Plans by Action on the local site (ADR-006)" with its status.
- **Architecture log:** one entry for this decision.
- **ADR-004** "What source eligibility is still needed?": split "Plans" out of
  the last row into its own row pointing here, with the accepted P and L.
- **DS-004** "Plan · what was intended": Related Actions use "Action N" (with
  titles under P1); "No visible Plan" for `plan_revision: null`; status
  reasons are the fixed vocabulary; no task-to-entry link in M2; a revision
  mismatch is "This view changed". "Second slice" and "Next" paragraphs: Plan
  view is specified here, pending implementation.
- **BR-010:** requirement text unchanged. Add this ADR under "Realized by".
  The **Specification choice** is realized with witnessed activity as the only
  recognized tie; selection and Plan save are not recognized under occurrence
  binding (a realization note, not a change of meaning).
- **ADR-005:** no change; §B wire and `releasedFact` stay as they are.
