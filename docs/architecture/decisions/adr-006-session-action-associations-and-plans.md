---
type: Architectural Decision
title: ADR-006 — Show a Session's associated Actions and their saved Plans on the local site
description: "Plan view (M2) from existing Loom Store sources: the selected Session's own direct ties to Actions, each Action's saved Plan verbatim with expandable details and reported progress, exact independent exclusions, one read snapshot per answer, two routes behind the ADR-004 gate; task links as a separate increment."
tags: [architecture, history, dashboard, sessions, plans]
timestamp: 2026-12-16T00:00:00Z
---

**Status:** Proposed, fourth revision. **Implemented locally** as the
projection and routes (t2-2, independent review PASS at `45907cd`) and the
page (t2-3). The page passed the independent controlled installed review
(E2E-002, assessment `f0eddd16`, at `8a19251`); it is **not activated**. Task links
(Part B) are realized by [ADR-007](adr-007-retained-session-journal-and-entry-evidence.md)
section 4, implemented, and passed the controlled installed review E2E-003
(assessment `8b81450e`); they are integrated into the local line and not activated.
See "Implementation status".
No user question and no further specification round is needed. It
replaces the blocked revision `6b23336` and the earlier proposals `3ae71a6`
and `88fa4ca` (see "Revision history"). Product basis: the user's direct
decisions `07809f57` (Plan and task names verbatim, details expandable) and
`79c64835` (the site is for the operator to understand and trace their own
current and past work), the specifier's BR-010 deltas `dddabd44` and
`f2f8bc8e` with concern `75d90110`, and the accepted design (DS-004, SC-008
to SC-011, US-008 to US-010, prototype `docs/design/prototypes/loom-ltd.html`). Source: Loom `30a2004e155ff9e5884d6a2c2b8035e44d672b34`;
`src/` is unchanged at the current integration `f964f140add4f32fb6ffca2e0b84e1f91a6f3d71`.

# Show a Session's associated Actions and their saved Plans on the local site

## Decision

When the reader opens a Session, the local site lists every Action that
Session is directly tied to in Loom's own records. For each Action it shows
the saved Plan exactly as written: the Action's title as the Plan's name, the
saved revision, every task's name in its hierarchy and dependencies, each
task's reported progress, and, on expansion, the task's saved outcome,
context, acceptance criteria and planning details. Past work is included: the
source is the project's Loom Store, not the live witness of the first journal.

Two read-only routes behind the existing local gate serve the page and any
local program. Each answer is read from one Store snapshot and handed to the
response in the same synchronous turn. Nothing is captured, stored or
changed, and no host data is read.

**Example.** Session 4 created Action "Fix cache expiry" and saved its Plan
(revision 3, five tasks), then recorded results under Action "Regression
coverage", whose Plan another Session saved before this OpenCode instance
started. Opening Session 4 shows Related Actions "Fix cache expiry" (saved
the Plan, current selection) and "Regression coverage" (recorded activity),
and a **Plan** view offering both Plans, collapsed. Expanding "Fix cache
expiry" shows its tasks verbatim with their progress; expanding a task
shows its saved outcome and criteria. The Timeline is unchanged.

**What is not shown:** Actions the Session is not directly tied to, other
projects' Stores, native originals, the primary transcript, and the text of
completion reports (evidence drill-down, M3).

## Satisfies

- [BR-010: installed Session timeline increment](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md),
  Plan view and **Specification choice**, with the specifier's deltas
  `dddabd44` and `f2f8bc8e`: the direct ties BR-010 names (current selection, authored Action
  ledger activity, attributable Plan save); every association kept, including
  Actions without a Plan; Plans separate by Action, never defaulted or merged;
  existing names and saved details verbatim and expandable; current intent
  shown apart from a report's revision; Timeline unchanged. This decision
  covers that Plan view and is **implemented** as described under
  "Implementation status". It does **not** claim BR-010 satisfied: the installed
  Plan view is a controlled installed review (E2E-002), and BR-010's genuine-work
  verification (an operator-selected past Session, genuine multi-Action and
  unplanned work, original drill-down) is the parent acceptance at M4, which
  neither this decision nor E2E-002 replaces. Task links (Part B) stay separate.
  The verdicts and evidence are recorded in the Loom Action, not here.
- [BR-011: local startup](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md):
  two read-only routes behind the unchanged gate.
- [OC-003: disclosure](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new capture, retention or export; the routes read only Action, Plan,
  selection and ledger rows of the project Store and never protected,
  enriched or native original sources.
- Authority on the Timeline Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`:
  `07809f57`, `79c64835`, `5ed61997`, `ea24432b`, `a47d738d`, `cbbab647`.

## Depends on

- [ADR-004 — neutral Session catalog without pairing](adr-004-local-host-session-catalog-without-pairing.md):
  gate, limits, Session handle table, single unavailable answer.
- [ADR-005 — witnessed Session timeline](adr-005-live-witnessed-session-timeline.md):
  the Timeline and its wire stay as they are; ties, Plans and progress do not
  use the witness. Only the separate task-link increment (Part B) would amend
  the journal wire.

## Real constraints

These are properties of the existing sources, not visibility policy.

| Constraint | What the source fixes | Consequence |
| --- | --- | --- |
| **Access** | The serving plugin instance owns one Loom Store per project (`src/plugin.ts:388–390`) and reaches Sessions only through handles its catalog or journal issued (ADR-004, ADR-005). | Plan view covers Sessions this instance can list, and Actions and Plans of its own project Store. Other OpenCode instances and other projects are not reachable; that is the existing inventory limit, not a choice to hide them. |
| **Association** | Loom records three direct ties, all keyed by the native Session ID that ran the Loom write: ledger rows with `session_id` S and `action_id` A (`src/store.ts:520–534`); Plan revisions whose `saved_by.session_id` is S, set by the plugin from the native tool context (`src/plugin.ts:685,2077`; `src/store.ts:245–257`); and S's current selection (`focus`, `src/store.ts:259–262,404–420`). `Store.hasActionActivity` already reads the first two (`src/store.ts:395–402`). | An Action is shown only with one of these ties, never by title, proximity or another Session's activity. A Session that worked without any Loom record under an Action has no tie. A selection is current state: a cleared or changed selection no longer counts, and is reported as "current selection" only. |
| **Revision** | Plan revisions are immutable rows, one per save, and are all kept (`src/store.ts:237–257`); the current one is the highest. A Plan has no title or description of its own (`src/model.ts:3–5`). | Plan view shows the current revision and, per task, the revision a report was made against. The Action's title names the Plan. Earlier revisions stay readable for a later increment. |
| **Progress** | Status is Loom's existing derivation: the latest completion or reopening report for a task from any Session, compared with the current Action and Plan (`src/collaboration.ts:110–138,448–480`). | Status words mean exactly what `loom_record` progress means. "Reported complete" is never shown as verified. |
| **Snapshot** | Reads use one SQLite read snapshot (`withOwnerSnapshots`, `src/semantic-reader.ts:132–145`); other processes can commit afterwards. | Each answer is consistent as read. The page shows "Revision r" and re-reads on Back; a different revision shows "This view changed". No answer claims to be current at the moment it is sent. |

**Difference from the first journal (ADR-005).** The journal releases only
ledger rows the live instance witnessed, because its contract was built on
the question of where each row was recorded. Plan view does not depend on
that: Actions and Plans have no Location, and the ties are the Session's own
records in the project Store. So Plan view shows past work, Plans saved
before the instance started and Plans saved from another worktree of the
same project, and it survives a restart. The journal's own live-only scope is
unchanged here (see "Derived restrictions").

## What each answer contains

| Item | Source | Shown |
| --- | --- | --- |
| Action title | `actions` row | Verbatim; it is the Plan's name (`dddabd44`). |
| Action goal and state | `actions` row | Verbatim, as the Action's goal and state ("what the work aimed to accomplish", `f2f8bc8e`), never as a Plan description. |
| Ties | The three ties above | Which apply: `activity`, `plan-save`, `selection`. |
| Plan revision | `plans` | Number of the current saved revision. |
| Plan saver | `saved_by.agent` | Configured agent ID, shown under the A1 rule (the simple-identifier pattern, otherwise `Agent`). |
| Task identity and structure | Plan node `id`, `kind`, `parent`, `depends_on` | Verbatim. |
| Task name | Node `title` | Verbatim. |
| Task details | Node `outcome`, `context`, `criteria` | Verbatim when saved; absent keys when not saved, never substituted. |
| Planning details | Node `agent`, `roles`, `skills` | Verbatim, labelled as planned agent, roles and skills, not as the description (`dddabd44` defines the description as outcome, context and criteria). |
| Progress | `progressSnapshot` and the deciding report row | `state` and `reason` as Loom derives them, and the last report: its kind (`completion` or `reopen`), its own recorded revision (a completion's `work_ref.plan_revision`; a reopening's `data.plan_revision`, `src/collaboration.ts:240–253`), its configured agent ID (A1 rule) and its recorded time (`created_at`). Who acted and when are in scope (`f2f8bc8e`, `79c64835`); the report text and the reporting Session are not shown. |
| Not in any answer | — | Report text, record IDs, ledger positions, native Session IDs, Store IDs, paths, other Actions. |

All text is rendered as inert, selectable text; nothing in it is followed,
linked or interpreted.

## Owner and seam

- **Owner:** the core setup closure in `src/plugin.ts`. New module
  `src/session-actions.ts` (`createSessionActions`) holds a Session-scoped
  Action handle table and list continuations and runs the release block. It
  receives the shared Session handle table (`createSessionHandles`), the
  Store and the lifetime signal. The core cleanup carries it as
  `dashboardActions`; `server.ts` passes it to `startDashboardListener`.
- **Projection:** two owner-only, synchronous, read-only `EngineeringHistory`
  methods, `sessionActions(sessionID, page)` and `sessionPlan(sessionID,
  actionID)`, each inside one `withOwnerSnapshots` read. Statuses use
  `Collaboration.progressSnapshot`. Restricted rows are handled as in
  "Independent exclusions": ties **filter** classified rows per tie kind and
  never call the throwing guards (`requireLegacyScope`, `requireLegacyLedger`,
  `src/store.ts:265–275`, `src/semantic-reader.ts:187–197`) over a whole
  Session or pair.
- **Handles:** a random handle of at least 128 bits per (owner generation,
  Session, Action), accepted only with its own Session handle; 2000 entries,
  cleared on dispose. A handle is issued only for an Action tied to that
  Session in the same read, so the Plan route cannot reach an unrelated
  Action. The Action ID itself is never a route input.
- **Programmatic read:** the same loopback routes (`a47d738d`). No Loom tool
  or MCP operation is added.
- **Not used:** the witness, native permission checks, host reads, the
  catalog's `select`. (Part B, task links, would use the journal owner.)

## Routes and wire

> **Proposed amendment, review pending:** for handles issued by the Session
> registry, [ARS-025 section 11](../spec/ars-025-family-dashboard-projection-and-wire.md)
> adds `tracking`, a per-tie `attribution` and `action.attribution`, and
> links Plan tasks only as fresh reporter controls (ARS-024 section 9). The
> bodies below stay the current implemented wire until that integration.

Both: `POST`, JSON body of at most 1 KiB, the ADR-004 gate and limits; every
unavailability (forged, stale or foreign handle, ended owner, failed read) is
`{"status":"unavailable"}` byte for byte; a malformed body that passed the
gate gets an empty 400.

**`POST /catalog/session/actions`** `{ "handle": string, "continuation"?: string }`

In both routes `session` carries the handle only: they make no native read of
the Session, so they carry no title ([ARS-022](../spec/ars-022-session-title-identity.md)
section 4; first shipped with the "Session N" label).

```json
{
  "session": { "handle": "…" },
  "actions": [
    { "handle": "…", "title": "Fix cache expiry", "goal": "…", "state": "active",
      "ties": ["plan-save", "selection"], "plan": { "state": "saved", "revision": 3 } },
    { "handle": "…", "title": "Regression coverage", "goal": "…", "state": "active",
      "ties": ["activity"], "plan": { "state": "none" } }
  ],
  "continuation": null
}
```

- Order: Action creation time, then Action ID (stable, independent of tie
  kind). At most 50 per page; the continuation is an opaque 64-hex token
  bound to the owner, the Session and the position, 64 remembered.
- `plan.state`: `saved` (with `revision`; an empty saved Plan is `saved`),
  `none` (no revision saved), `unavailable` (the Plan row cannot be read
  within the processing bounds). The page says "No saved Plan" and "Plan
  unavailable" respectively and offers **Plan** only if at least one entry is
  `saved`.

**`POST /catalog/session/plan`** `{ "handle": string, "action": string }`

```json
{
  "session": { "handle": "…" },
  "action": { "handle": "…", "title": "Fix cache expiry" },
  "plan": {
    "state": "saved", "revision": 3, "saved_by": "planner", "progress": "shown",
    "nodes": [
      { "id": "fix", "kind": "task", "title": "Correct TTL (v2)", "parent": "m1", "depends_on": ["repro"],
        "outcome": "…", "criteria": ["…"],
        "progress": { "state": "needs-reconfirmation",
                      "last_report": { "kind": "completion", "revision": 2, "agent": "coder",
                                       "recorded_at": "2026-12-15T12:07:00.000Z" } } },
      { "id": "repro", "kind": "task", "title": "Reproduce stale reads", "parent": "m1", "depends_on": [],
        "progress": { "state": "open",
                      "last_report": { "kind": "reopen", "revision": 2, "agent": "reviewer",
                                       "recorded_at": "2026-12-15T12:30:00.000Z" } } }
    ]
  }
}
```

- The whole current revision in one answer: at most 300 nodes and 524,288
  stored characters (`src/model.ts:17,99`). No node paging, so details never
  come from another revision.
- Optional node keys appear only when saved: `outcome`, `context`,
  `criteria`, `agent`, `roles`, `skills`. `progress.reason` appears only
  where Loom's derivation gives one (`processing-limit` for
  `validity-unknown`); `last_report` appears only when a report exists.
- `plan.progress` is `shown` or `withheld`. `withheld` means a status input
  is independently restricted (see "Independent exclusions"); then no node
  has a `progress` key and the page says "Progress isn't available for this
  Plan", the same words whatever the cause. Plan text is still shown.
- `plan.state` `none` or `unavailable` carries no other keys.

## Release block

One synchronous block, no `await`, callback, timer or host read:

1. Owner live; otherwise unavailable.
2. Resolve the Session handle, and the Action handle or continuation, in the
   owner's maps; otherwise unavailable.
3. In one read snapshot: derive the Session's ties; for the Plan route,
   require the requested Action among them, then read the Action row, the
   current Plan row and the progress inputs.
4. Issue handles, serialize, hand to the response.

Any unexpected exception gives unavailable. Restricted inputs are not
exceptions: they are filtered or withheld inside the same read as described
in "Independent exclusions", so one restricted row never takes down the list,
another Action's Plan or the Timeline. Actions and Plans carry no restriction
of their own, so nothing else must be held through the hand-over.

**Redisplay.** The page never redisplays a stored answer. Back, Forward, a
named return and a revision mismatch all re-read through the same routes, so
every exclusion is applied again (DS-004 "Recheck eligibility before
redisplaying material").

## Independent exclusions

What is enforced, exactly:

| Exclusion | Mechanism | Effect |
| --- | --- | --- |
| Native originals, primary transcript, protected and enriched stores (learning and evaluation databases, semantic record bodies) | Never read: the routes read only the `actions`, `plans` and `focus` tables and ledger rows' `action_id`, `session_id`, kind and progress fields | Cannot reach the wire. |
| Semantically classified ledger rows (`ledger_semantic_classification`) | **Ties:** an `activity` tie counts only unclassified rows (`NOT classifiedLedgerSQL`), per (Session, Action); `plan-save` and `selection` ties do not read the ledger and stand on their own. **Progress:** if any `completion` or `reopen` row of the Action is classified, `progressSnapshot` raises the classification error (`requireLegacyLedger`, `src/collaboration.ts:449`); the owner catches that error for this Plan only and returns `progress: "withheld"`. | A tie that rests only on restricted rows is absent, with no hint; other ties, Actions and the Timeline are unaffected. No status is computed from part of its inputs. |
| Classification not yet admitted for the current schema generation (`classificationAdmitted` false) | Checked first, without revalidating the whole ledger (as `sessionTimeline` does) | The actions route answers unavailable, because `activity` ties cannot be told apart from restricted ones; the Plan route returns `progress: "withheld"`. The Timeline keeps its own ADR-005 behaviour. |
| A field or value independently identified as restricted and reused in a Plan or Action (BR-010, `fbf8137b`) | **Rule:** such a value stays restricted. If an applicable source decision identifies a Plan or Action field, value or its lineage as restricted, the owner withholds the affected disclosure before the wire and again on every re-read. If the release cannot enforce that identification, the affected disclosure (that field, or the Plan's text when the field cannot be isolated) does not ship. **At `f964f140`:** no source decision identifies any Plan or Action field, value or lineage as restricted; Actions and Plans carry no restriction or origin field (`src/model.ts:3–5`). | Ordinary Plan and Action text with no independently established restriction is shown as written. Not following references inside Plan text is **not** offered as proof against a known restriction. Arbitrary, unattributed pastes are **not** detected, filtered or certified safe; an examiner's knowledge that a fixture was pasted, without an applicable source identifying it, is not a supported exclusion test. |

## Derived restrictions and their reconciliation

`79c64835` asks which earlier limits were derived by agents rather than
accepted by the user.

| Restriction | Origin | Reconciliation |
| --- | --- | --- |
| Plans "not released" (ADR-004 table) | Derived, pending eligibility | Replaced by this decision. |
| Witness-only ties, title provenance, label class, neutral "Action N", withheld goal and details (earlier ADR-006 revisions) | Derived | Withdrawn by this revision. |
| Live-only journal and its closed "never in the response" list (tool and skill names, outcomes, text) (ADR-005 §B) | Derived from the record-origin question (`b806a8ba`, `5317309e`); `8ae14312` was a user choice inside that framing, kept by `f2f8bc8e` for witnessed facts | **Not changed here; resolved by [ADR-007](adr-007-retained-session-journal-and-entry-evidence.md).** `f2f8bc8e` required retained history to be proven separately, without reconstituting the witness. ADR-007 reads the Session's own retained rows for an admitted Session and keeps the witness only as the fallback, and so closes the task-link gap for past reports. |
| Localhost, read-only, no pairing, no inherited native permissions, no protected or enriched material, raw native originals or primary transcript | Accepted (`a47d738d`, `cbbab647`) | Kept. |
| "Explicit positive source-owner eligibility at release" (`cbbab647`) | Accepted wording | Realized as: the project's Loom owner reads its own Store for the selected Session's own ties, consistent with `f2f8bc8e` ("a Session need not have run in the serving process to be readable from an independently eligible retained source"). Not per-field approval and not live-only. |

## Grounding in the accepted design

The page follows DS-004 "Plan · what was intended" and the prototype
`docs/design/prototypes/loom-ltd.html`: Related Actions, **Plans by Action**
panels collapsed when there are several, one Plan opened directly, the status
words, "View plan · N tasks". The prototype's data is fixture data: its Plan
names ("Correct cache expiry"), "Action 01" numbering and task-to-event
numbers illustrate the layout. Source truth differs in three ways the page
follows:

- A saved Plan has no name of its own; its panel uses the owning Action's
  title (`dddabd44`) and shows the saved revision.
- Actions are named by their titles, not numbers.
- The core Plan view shows a task's status and last report without a link to
  a journal entry; the link is the separate increment in "Task links
  (Part B)".

Scenarios covered: SC-008 (no Plan control for an unplanned Session), SC-010
(two Plans by Action, a Plan revised after a report, an empty saved Plan, one
Plan, "This view changed"), SC-011 (restart, reload and a stale view start a
fresh read). How the specifier's clauses are realized:

- **"A field or value independently identified as restricted remains
  restricted when reused in a Plan or Action"** (BR-010 as clarified by
  `fbf8137b`) and "not a blanket grant to underlying raw reads" (`f2f8bc8e`):
  realized by the supported-source exclusions in "Independent exclusions";
  an applicable known restriction that the release cannot enforce stops the
  affected disclosure from shipping.
- **No same-Store origin shortcut** (`f2f8bc8e`): Plan view makes no claim
  about where work ran. Its ties are the selected Session's own records,
  identified by the native Session ID Loom wrote from the host tool context
  or hook event, for a Session the catalog admitted.

## Task links (Part B, separate increment)

**Realized by [ADR-007](adr-007-retained-session-journal-and-entry-evidence.md)
section 4, which replaces the mechanics below.** ADR-007 gives the contract that
is built: `progress.last_report.entry = { "session", "entry" }` exactly when the
deciding report row is identified by record identity and is a fact of the
reporting Session's eligible retained journal; the task positions considered are
fixed by the visible answer (more than 50 positions with a last report means no
links and no Session is probed); the Plan route first reads the admission of each
reporting Session, and a roster of deciding reports that cannot be settled is the
single unavailable answer; the page reads the target's journal up to its
100,000-fact bound, not 1,000 pages. The Plan route's other behavior is unchanged.
It is implemented and passed the controlled installed review E2E-003 (assessment
`8b81450e`), integrated into the local line, not activated. The original
description follows as the intent it realizes.

DS-004 and SC-010 let the reader follow a task to "the exact related journal
entry when established". This is **not part of the core Plan view (t2-2)**,
which neither changes nor depends on the journal wire. It is a separate,
coordinated change, scheduled by General after t2-2:

- **Journal wire amendment (ADR-005 §B), applied together with its page
  parser:** each released fact gains one key, `entry`, an opaque 64-hex token
  per (owner generation, record), stable across pages, held by the journal
  owner. The page's strict parser accepts exactly `agent`, `kind`,
  `recorded_at` today (`src/dashboard-page.ts:260`), so the wire and the
  parser change in the same commit, with ADR-005 updated.
- **Exact membership:** a task offers a link only when its deciding report
  row (a `completion` shown as `completion-reported`, a `reopen` shown as
  `reopened`) is, by record identity, a fact that the reporting Session's
  journal releases in a verification performed in the same synchronous block
  (`sessionTimeline` over that Session's admitted rows). Matching by time,
  agent or kind is never used.
- **Plan answer:** `progress.last_report.entry = { "session": <Session handle>,
  "entry": <token> }` only in that case.
- **Page:** the link opens that Session's journal as a new destination, reads
  pages until the token appears (at most 1,000 pages, as for a named return),
  focuses the entry, and Back returns to the Plan with the task focused; an
  entry no longer found gives "This view changed".

**Limit (resolved by ADR-007):** this section first said a report the journal
does not release (recorded before the serving instance started, or not witnessed
by it) gets no link until the journal's retained-history scope is decided. That
scope is now decided: a retained report of an admitted Session gets a link when
ADR-007 section 4 holds, and a report the journal does not release still gets
none. Report text and evidence are the entry details of ADR-007 (M3).

## Reuse of the earlier partial projection

Workspace `b3cbc9f1-dd1c-4648-aac3-bee3bc378142` (uncommitted on `d85d320`;
result `ab037a6a`) stays preserved and is now largely compatible:

| Part | Disposition |
| --- | --- |
| `Collaboration.progressSnapshot` | **Port**; `progress` is unchanged between `d85d320` and `f964f140` (`src/collaboration.ts:471–481`). |
| Tie routing in `sessionAction`: selection, ledger activity, Plan save | **Port** as the synchronous tie derivation, **replacing** its pair-wide `requireLegacyScope` throw with the per-tie classification filter of "Independent exclusions". |
| `plan.revision === 0` versus empty Plan; progress equal to `collaboration.progress` after completion and replanning; ties independently supported | **Port the tests.** |
| `async authorize` callback, `contributors` list, version digest and node paging | **Not adopted**: no implementer under local trust, and node paging is unnecessary for one bounded revision. |
| Its BR-010, BR-011, index and log edits | **Not reused**; stale. |

Concerns `1d43ec88`, `6aeef5cb` and `1e1e4193` (no production consumer with
native caller context) are resolved by this owner: under `a47d738d` there is
no native caller; they retire when this decision is accepted.

## Options considered

1. **Existing Store ties and saved Plans, one snapshot (chosen).** No new
   capture or mechanism; covers past work and planning-only Sessions.
2. **Witness-only ties and Plans (earlier revisions).** Hides past work and
   needs a witness of Loom's own writes; based on a derived restriction.
   Withdrawn.
3. **Action IDs as route inputs.** Would let a request read any Action of the
   project, including unrelated ones. Rejected in favour of tie-bound handles.
4. **Write-lock fence through send.** Not needed: no answer claims
   currentness and no restriction is held. Rejected.

## Consequences

- **Positive:** the operator sees their Plans as written, including past
  work, with honest progress and missingness; no new capture; small code
  surface reusing existing reads.
- **Negative:** a Session with no Loom record under an Action shows no
  association; report text waits for M3; every Plan request reads up to one
  full revision.
- **Neutral:** ADR-004's catalog and ADR-005's journal are unchanged by the
  core; Part B amends the journal wire separately.

**Reconsider if** the journal's retained-history scope changes (then task
links cover past reports), Loom gains a Plan-level name or description field,
or a source decision begins to identify restricted Plan or Action fields,
values or lineage (then the owner must enforce it, or the affected
disclosure does not ship).

## Confirmation

Local, with real Store instances, the real owner, listener and page (owner:
coder; independent review afterwards):

1. **Planning-only Session:** S runs only `loom_action create` and `loom_plan
   save`. S lists the Action with ties `plan-save` and `selection`; the Plan
   shows verbatim.
2. **Two Plans in one Session:** S records under A and B, both with saved
   Plans whose names have punctuation and mixed case. Both are listed, neither
   is defaulted, each Plan route returns its own revision, names match the
   stored bytes, and the Timeline answer is byte-identical to before.
3. **Past work:** a Store populated before the owner started shows the same
   ties and Plans; so does the Store after a restart (with fresh handles).
4. **No tie:** S2 recorded under A, S did nothing under A: A is absent from
   S's list, and no handle for A works with S's handle.
5. **Handles:** forged, stale, or another Session's Action handle gives the
   unavailable bytes.
6. **Details:** a task without outcome, context or criteria has no such keys;
   the page shows nothing in their place.
7. **Plan states:** no saved revision gives `none`; an empty saved revision
   gives `saved` with `nodes: []`; an oversized stored Plan gives `unavailable`.
8. **Progress:** after a completion and a replanning, states equal
   `loom_record` progress for the same snapshot and `last_report.revision` is
   the completion's `work_ref.plan_revision`. After a completion, a reopening
   at revision 2 and a replanning to revision 3, the task is `open` with
   `last_report` `{ kind: "reopen", revision: 2 }`, not 3. Agent and time equal
   the report row's `agent` (A1 rule) and `created_at`.
9. **Selection:** clearing S's selection removes the `selection` tie on the
   next read.
10. **Revision change:** a save between the list and the Plan request gives a
    self-consistent new revision; the page shows "This view changed" on a
    mismatch and never mixes revisions.
11. **Restricted tie only:** S's only rows under A are classified: A is
    absent from S's list, the answer is byte-identical to one without those
    rows, S's other Actions are listed, and S's Timeline answer is unchanged.
    The same with a `plan-save` tie for A as well: A is listed with
    `ties: ["plan-save"]` only.
12. **Restricted status input:** one `completion` row of A is classified: A's
    Plan answer has `progress: "withheld"`, no node has `progress`, all Plan
    text is present, and another Action's Plan in the same Session shows its
    progress.
13. **Classification not admitted:** the actions route answers unavailable,
    the Plan route answers `progress: "withheld"`, and the Timeline follows
    ADR-005; no whole-ledger revalidation runs inside the request.
14. **Redisplay:** after a status input becomes classified, Back re-reads and
    shows `withheld`; no earlier answer is redisplayed.
15. **Known restricted reuse:** the supported-source cases are 11–14
    (an out-of-scope or classified contributor whose ineligibility the
    sources establish, withheld on first read and on redisplay, Timeline
    usable). At `f964f140` no applicable source identifies a Plan or Action
    field, value or lineage as restricted, so there is no further positive
    case to run; a fixture merely known to the examiner to be pasted is not
    a test. If such a source exists when t2-2 is implemented, add the case:
    the identified value reused in a Plan or Action is withheld on first read
    and redisplay, or the affected disclosure does not ship.
16. **Never in any answer:** report text, the reporting Session, record IDs,
    ledger positions, native Session IDs, Store IDs or paths.
17. **Release block:** a probe shows nothing yields between the read and the
    hand-over.
18. **Journal untouched:** the journal route's bytes are unchanged by the
    core; its page parser still accepts exactly three fact keys.

Part B (task links): checked by ADR-007's Confirmation (the task-link cases),
which replaces this paragraph's witnessed-only wording: a report the retained
journal releases gives `last_report.entry` and following it focuses that exact
entry; a report the journal does not release gives no `entry`; matching by time,
agent or kind never produces one; the page's parser accepts the optional key and
rejects any other. Item 18 above describes the core Plan view as it was before
Part B and stays true of it.

Installed, controlled (E2E-002; owner: reviewer; ordinary installed plugin,
desktop browser, a scripted local model provider and the registered Loom tools,
no live data). It can establish the installed Plan view for BR-010 "Increment
verification" with the additions of `dddabd44` and `f2f8bc8e`:

- two independently expandable Plans in one Session, with each Plan's expanded
  task details restored by Back and Forward only while its revision is the one
  read;
- a planning-only Session and an unplanned Session with no Plan control
  (SC-008);
- an earlier report against a changed revision (SC-010);
- names with punctuation and case and a task without details, compared with
  `loom_plan` read and `loom_record` progress;
- a retained Store read fresh after a restart, with report times labelled as when
  Loom recorded them;
- a denied or out-of-scope contributor whose ineligibility the supported
  sources establish (a classified status row), withheld on first read and on
  redisplay after the change, with the Timeline and other Plans intact.

Genuine work (BR-010's parent acceptance at M4, operator-selected; fixture and
scripted data cannot qualify): a genuine past Session produced before the
serving instance started, read fresh after a restart, showing its real goal,
saved Plan, tasks and revision; a genuine Session with two independently
expandable Plans; genuine unplanned work; and the work trail to permitted
originals, with return.

Part B on genuine work, which M4 owns: a task link followed into the journal and
back, where the report is released by that journal.

## Implementation status

What is built, and what is not (system facts; the review and gate record is in
the Loom Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`).

| Part | State |
| --- | --- |
| Owner module `src/session-actions.ts`, the two `EngineeringHistory` projections and the two gated routes | Built. Reviewed on its own at `45907cd` (PASS `46a0bf26`), at the local boundary of the real Store, owner module, projection and listener. Exercised on the installed plugin through the page during the controlled installed review at `8a19251` (E2E-002, assessment `f0eddd16`, evidence `4b87696a`): the installed browser reached the real routes, and so the same owner module and projection, which are unchanged since `45907cd`. That run used a scripted model provider and no live data. |
| The page: view links, Related Actions, Plan panels, task details, statuses, changed-view and unavailable states, Back and Forward across views | Built in t2-3 on top of `45907cd`. Passed the independent controlled installed review (E2E-002, assessment `f0eddd16`, evidence `4b87696a`) at `8a19251`, assembled with the real owner module, projection and routes; see DS-004 "Third slice". Not activated. |
| Closed wire on the page | The page accepts only the exact answers described under "Routes and wire". Anything else (an extra key, an unknown tie, state or kind, a repeated handle, another Session's handle, a revision that is not a positive integer, a parent that is not of a higher level, a dependency outside the revision) is one plain failure and nothing is rendered. |
| History entries | A Session entry records its view and, for a Plan entry, the Plans the reader had open with their revisions and which of their task details were expanded (as positions in that revision, never text), plus how many Actions had been read. Back re-reads all of it through the same routes and opens the remembered details only in a Plan whose revision is the one read. A Plan or Action that moved since, or is no longer listed, is the changed view and nothing of the old Plan is shown. No handle, title or text goes into an address. |
| Report times | The Plan view says "Times are when Loom recorded each report". A report retained from an earlier process is shown under that wording; the Timeline's own wording about this OpenCode instance stays on the journal. |
| Task links (Part B) | Built through ADR-007 section 4 (owner, `last_report.entry`, and the page's report link with its named return to the Plan). Passed the controlled installed review E2E-003 (assessment `8b81450e`, candidate `92e702e`: the saved Plan's task link opened the exact entry and Back returned to the task); integrated into the local line, not activated. The installed review E2E-002 above was of the Plan view without them. |
| Report text, evidence disclosures | Built as ADR-007's entry details; same review and integration status as task links. |

Honest limits of what has been shown: the installed review (E2E-002) was a
controlled run (ordinary installed plugin, desktop Chromium at 1280 and 320 CSS
px with doubled text, a scripted local model provider, registered Loom tools, no
live data). It does not establish genuine past work or a restart of a real
operator's OpenCode instance (BR-010's parent acceptance at M4), task links
(Part B), assistive-technology review or activation.

## Revision history

- **`3ae71a6`.** Witness-only ties; shared Action handles; questions P and L.
  QA `819c166c` failed it.
- **`88fa4ca`.** Affirmative basis, Session-scoped handles, exact status
  inputs; questions A, S and T. QA `f3bf98d2` failed it (copied text, mutable
  restrictions, selection lifetime).
- **`6b23336`.** Blocked at task-name eligibility, pending a product decision.
- **This revision.** `07809f57`, `79c64835` and `f2f8bc8e` supply the product
  basis and remove the live-only premise for Plans. Plan view now reads
  existing Store ties and saved Plans. Of QA `f3bf98d2`'s points: copied text
  is handled under "Independent exclusions" (as clarified below); the
  mutable-restriction point no longer applies, because no
  restriction exists on Actions or Plans to hold; selection is current
  selection only; and task links are added from DS-004 and SC-010.
- **Correction after QA `7f0dc5cf` (concern `9ae2ba2a`).** Accepted, no
  change to the core: (1) arbitrary-copy detection is stated as unsupported
  and the enforced exclusions are listed exactly; (2) restricted ledger rows
  are filtered per tie and withhold only that Plan's progress, instead of the
  throwing guards taking down the list or Timeline; (3) a reopening keeps its
  own recorded revision (`data.plan_revision`) apart from a completion's
  `work_ref`; (4) the reporter's agent and time are stated as in scope, the
  report text and reporting Session as not; (5) task links are split into
  Part B with exact report membership and a coordinated journal wire and
  parser change, so t2-2 does not touch ADR-005's wire.
- **Clarification `fbf8137b` (concern `5ac84d67`).** The earlier copied-text
  row claimed that not following references was enough and showed a reused
  value as written even if a restriction identified it. Replaced by the rule:
  a field or value independently identified as restricted stays restricted
  when reused in a Plan or Action; the owner withholds it on first read and
  redisplay, or the affected disclosure does not ship. No source identifies
  one at `f964f140`; arbitrary pastes are not detected or certified safe.
  BR-010's verification wording and copy sentence follow `fbf8137b`.

## Changes to other documents

**Applied** (on the t2-3 branch, with the page): BR-010, with the
specifier's text from `f2f8bc8e` and the Plan insert and verification
addition of `dddabd44`, their sources, and this ADR under "Realized by"; the
decisions index and architecture log (this ADR); the requirements log and the
learning-retrospectives index entry for BR-010; the Plans row of ADR-004's
eligibility table; DS-004 "Plan · what was intended" (Related Actions, "No
saved Plan" and "Plan unavailable", task and planning details, last report,
"Progress isn't available for this Plan", "This view changed") with its
"Third slice", and "Entry and access" in the design owner's wording from
`f2f8bc8e`, with the one-instance limits kept in the slice notes.

**Applied with Part B** (local integration; ADR-007 "Changes to other
documents"): **ADR-005 §B**'s `entry` key, fact-key list and parser, as ADR-005's
status, "Fields" and "Route" notes and ADR-007's wire; this ADR's Part B and
"Limit" paragraphs and the live-only row of "Derived restrictions", resolved above;
the Plan route's reporting-Session admission pre-read, recorded in Part B.
