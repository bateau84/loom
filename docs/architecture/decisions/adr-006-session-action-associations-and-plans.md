---
type: Architectural Decision
title: ADR-006 — Session–Action associations and Plans by Action on the local site (blocked)
description: Why Plan view (M2) cannot be released from the sources and authority at the integrated base, what is settled for when it can, the exact missing capability and product boundary, and the smallest useful next action.
tags: [architecture, history, dashboard, sessions, plans, disclosure]
timestamp: 2026-12-16T00:00:00Z
---

**Status:** **Blocked** at a product boundary; third revision. Not accepted
and grants nothing. It replaces the proposals `3ae71a6` and `88fa4ca` after
the independent QAs `819c166c` and `f3bf98d2` (concerns `14029c6f`,
`3d9ff0cd`); see "Revision history". All question sets offered earlier (P
and L in result `0ff32479`; A, S and T in `cc4e7ec3`) are **withdrawn**: none
of their answers could deliver a useful Plan. Base: Loom
`30a2004e155ff9e5884d6a2c2b8035e44d672b34`; all `src/` line references are at
that commit.

# Session–Action associations and Plans by Action on the local site (blocked)

## Decision

**Plan view cannot be released from the sources and authority that exist at
the integrated base, and no technical mechanism inside this milestone can
close the gap.** A useful Plan needs its task names. Task names and Action
titles are free text that agents write and copy, and nothing in Loom can
establish that a given title is eligible for the local host: provenance shows
who submitted a row, not where its words came from. Releasing titles needs a
**product decision** that defines Plan and Action titles as a releasable label
class and the obligation that makes them safe to release. That decision
belongs to the user through the requirements owner; it is not an architecture
choice and must not be implied by a source grant.

Until it exists, the Timeline stays as delivered (ADR-005) and nothing in this
document is built. The settled parts below remain valid for the design that
follows the product decision.

## Satisfies

- [BR-010: installed Session timeline increment](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md),
  Plan view and **Specification choice** (lines 77–95): **not satisfied;
  blocked** as stated here. Its requirement text is unchanged.
- [OC-003: disclosure](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md)
  and DS-004 "Entry and access" (lines 52–66): the reason for the block. A
  dependent view needs positive eligibility for its contributing sources, and
  protected material must not reach the browser.
- Authority on the Timeline Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`:
  `5ed61997`, `ea24432b`, `a47d738d`, `cbbab647` (automatic eligible history,
  "not an operator grant over every source"), `8ae14312` as scoped by
  `3910cd8b` (journal facts only), A1 `d5148b03`, B1 `6f9cb905`.

## Depends on

- [ADR-005 — witnessed Session timeline and its release contract](adr-005-live-witnessed-session-timeline.md):
  occurrence binding, the committed-writer witness, `sessionTimeline`.
- [ADR-004 — neutral Session catalog without pairing](adr-004-local-host-session-catalog-without-pairing.md):
  gate, limits, Session handle table.

## The tested source path

The only path at `30a2004` that could carry independently eligible task names
for real Plans of several Actions in one Session is: a **witnessed Plan save**
(the Session saves a revision through `loom_plan`, observed by an extension of
the ADR-005 witness) giving the revision's structure and names, plus statuses
derived from the Action row and the reports. Each step was checked against the
source.

| Step | What the source gives | Result |
| --- | --- | --- |
| Tie from a witnessed save | Plan rows are immutable, one per revision (`src/store.ts:245–257`), so a save witnessed here stays re-verifiable by hash for the instance's life. No witness of Loom's own tools exists: the tool hooks return early for them (`src/plugin.ts:2506,2521`) and `loom_plan save` is not bound (`:2077`). | **Valid design; capability absent** (witness extension not built). |
| Per-field provenance of names | `savePlan` stores the whole submitted node list (`src/store.ts:245–257`); nodes have no author or origin field (`src/model.ts:3`). A save that copies earlier titles forward is indistinguishable, field by field, from one that wrote them. Comparing with earlier revisions can find values copied **within Loom**, but not text pasted from a prompt, transcript or another source. | **Absent primitive**: per-field origin. Even with it, origin is not eligibility. |
| Action title and goal | `update` re-encodes the whole row; a state-only update rewrites the inherited title and goal unchanged (`src/store.ts:221–234`). The Action record has no writer field (`src/model.ts:4`). A witnessed update therefore proves only that someone here resubmitted values first written anywhere. | **Absent primitive**: per-field origin of Action text. |
| Eligibility of the text itself | No classification, restriction or disclosure class exists for Action or Plan rows. Ledger classification (`ledger_semantic_classification`) applies to ledger rows only and is computed from each row's own bytes by triggers (`src/semantic-reader.ts:24–30,99`). | **Absent primitive and product boundary**: nothing marks a title as a releasable label. |
| Structure (kinds, hierarchy, dependencies) | Comes from the same immutable revision row; carries little content. | Releasable in principle, but **not useful alone**: a Plan of "Task 1 … Task 17" does not show intended work (DS-004 "task names"). |
| Derived status | Status compares the latest report's work-reference hash with the current Action title and goal and the full contracts of the task's ancestors, dependencies and descendants (`src/collaboration.ts:110–138,448–470`). A status word is therefore derived from Action and Plan text whose eligibility cannot be established. | **Blocked** with the names. Inputs and boundary are settled below for later use. |

**Conclusion.** The path ends at a primitive that is not technical: a
positive statement that the words in Plan and Action titles may be shown to
the local host. Witness provenance cannot supply it, and a project-wide source
grant would release whatever text is there, including protected copies
(DS-004 lines 61–66). Both are excluded.

## Why neutral associations alone do not advance M2

A list of "Action 1, Action 2 · No visible Plan" from witnessed journal
facts is implementable today, but M2's promised outcome is to choose each
Plan by Action and read the intended work (BR-010 "Increment verification":
"choose each Plan by Action and switch back to the same complete authorized
Timeline"). Neutral entries show no Plan, cannot be compared with Loom's own
Plan reads, and leave every M2 verification step unmet. Building them now
would add routes, handles and wire that the eventual label decision may
reshape. **Do not build them alone.**

## Settled for the design that follows

These survive the block and bind the later design.

- **Ties.** Only positive, attributable ties count. (1) A witnessed journal
  fact of the Session whose verified bytes carry the Action (available
  today). (2) A witnessed Plan save by the Session, re-verifiable because Plan
  rows are immutable (needs the witness extension). The shared `focus` row,
  Plan `saved_by` and unwitnessed ledger rows are never used.
- **Selection.** Only a **verified current selection** counts: at release the
  Session's current `focus` row must equal, by SHA-256, a selection write the
  instance witnessed for that Session here. The row is overwritten in place
  with no history (`src/store.ts:404–420`), so once it changes, the earlier
  write cannot be re-verified and the tie ends: no continuation after a move
  or overwrite. A selection is therefore not an independent occurrence like a
  journal fact. (Needs the witness extension.)
- **Handles.** Action handles and "Action N" labels are scoped to (owner
  generation, Session, Action) and accepted only with their own Session
  handle; no identifier links Sessions.
- **Status inputs.** For task n of Action A, exactly: the current Action row
  (title and goal), the whole current Plan revision, the highest-`seq`
  `completion` or `reopen` row of A for n from any Session, and the absence of
  a later one. A status is never computed from part of its inputs; if any
  input is not eligible, all statuses of that Plan are withheld together.
- **Revision snapshot versus mutable state.** A Plan revision row is
  immutable, so "revision r contained these nodes" stays true after send. The
  Action row, "which revision is current" and "which report is latest" are
  mutable; a response is consistent as read and is labelled "as read", never
  current at send. That is a freshness limit, not an eligibility one.
- **Restrictions through handoff.** A restriction that can change between
  read and send must have a serialization point with the release. At
  `30a2004` the only restriction touching status inputs is ledger
  classification, which changes only when a row's bytes change or when the
  classification is regenerated for a schema change (`src/semantic-reader.ts:99`).
  For witnessed inputs, a byte change is caught by the hash comparison in the
  release block; a regeneration between that check and the hand-over is not
  serialized with it. **Absent primitive:** a restriction generation that
  every restricting write advances in its own transaction and that the release
  can hold through hand-over without a universal writer lock. The label
  decision must say which restrictions apply to titles before this can be
  designed; none exists today.
- **Owner and wire shape.** A core-closure owner module, owner-only
  synchronous `EngineeringHistory` reads sharing the `sessionTimeline`
  verifier, routes behind the ADR-004 gate, the single unavailable answer, no
  host read, no Loom tool. Exact keys wait for the label decision.

## Exact blocker and smallest useful next action

| Blocker | Kind | Owner |
| --- | --- | --- |
| No positive eligibility for Plan and Action title text on the local host | **Product boundary** | User, through the requirements owner (specifier) and General |
| Per-field origin of titles, and restrictions on them that hold through hand-over | Absent primitives, defined by the product decision | Architect, after it |
| Witness of Loom's own Plan saves and selections | Absent capability, designable now | Architect and coder, after it |

**Smallest useful next action:** the requirements owner asks the user one
product question and records the answer as a requirement change, not an
architecture choice: *should Loom treat task names and Action titles as a
reader-facing label that agents must write without protected or copied
conversation content, so that the local site may show them?* The answer has
to settle at least whether existing titles are covered or only titles written
after the rule, who may withdraw a label, and whether withdrawal must take
effect for an answer already being sent. With that rule, the architect
designs per-field label provenance, the restriction boundary and the release
of names, structure and statuses together. Without it, M2 is closed as
"blocked at label eligibility" and only the Timeline ships.

## Disposition of the earlier partial projection

Workspace `b3cbc9f1-dd1c-4648-aac3-bee3bc378142` (uncommitted on `d85d320`;
result `ab037a6a`, status `d8e98a24`) **stays preserved**. Its
`Collaboration.progressSnapshot` refactor fits the settled status inputs and
may be ported when a Plan design is accepted; its `async authorize` callback
is not adopted (no implementer under local trust, and it cannot hold through
send); its document edits are stale. Concerns `1d43ec88`, `6aeef5cb` and
`1e1e4193` stay open: the native caller they asked for does not exist under
`a47d738d`, but the authority that would replace it (label eligibility) does
not exist yet either.

## Consequences

- **Positive:** no release rests on borrowed state, copied text or a blanket
  grant; the reason for the block and its owner are explicit.
- **Negative:** BR-010 Plan view, DS-004 "Plan · what was intended" and
  E2E-002 stay unmet; Related Actions are not shown.
- **Noted outside this decision:** the accepted §B journal checks ledger
  classification in its synchronous block the same way, so a classification
  regeneration between check and hand-over is equally unserialized there.
  General and the critic decide whether that matters for the journal; it is
  not reopened here.

**Reconsider if** the user defines a releasable label class, OpenCode or Loom
gains field-level provenance or classification for titles, or the requirement
changes so that Plan view without task names is useful.

## Revision history

- **`3ae71a6`, first proposal.** Ties from witnessed journal facts; Action
  handles shared across Sessions; questions P and L. QA `819c166c` failed it
  on five findings.
- **`88fa4ca`, second proposal.** Affirmative basis or neutral fallback;
  Session-scoped handles; exact status inputs; witnessed save and selection
  ties; release boundary restated; questions A, S and T. QA `f3bf98d2`
  (concern `3d9ff0cd`) confirmed handles, status inputs and the save tie, and
  found: a state-only Action update and copy-forward saves make inherited text
  look witnessed; neither witness nor a project grant excludes protected
  copies; a selection's lifetime contradicted its current-row check; and a
  restriction changing after read was not held through hand-over. It advised
  not to offer S2 or T1 and that neutral ties are partial, not M2.
- **This revision.** Accepts those findings. Tests the one source path that
  could deliver useful Plans, finds that it ends at a product boundary, limits
  selection to a verified current selection, names the absent primitives, and
  withdraws all user options.

## Changes to other documents (apply at integration)

Not applied here; shared files are written by the integrator.

- **Decisions index** and **architecture log:** add ADR-006 as blocked.
- **ADR-004** "What source eligibility is still needed?": Plans "Not
  released; blocked at label eligibility (ADR-006)".
- **DS-004** "Second slice" "Next" paragraph: Plan view is blocked at the
  eligibility of task names (ADR-006), not merely unbuilt.
- **BR-010:** unchanged; add this ADR under "Realized by" only when a Plan
  design is accepted.
