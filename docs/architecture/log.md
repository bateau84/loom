---
type: Log
title: "Architecture documentation history"
description: "Structural changes to the architecture documentation bundle."
tags: [loom, documentation, history]
timestamp: 2026-12-23T00:00:00Z
---

## 2026-12-23

- A third defect found by independent review is corrected on the same local,
  unpushed branch: a resumed search that met `changed` kept the superseded
  rows and the obsolete cursor on screen until its fresh first page arrived, so
  repeated More activations started further fresh pages from that cursor.
  [ARS-025](spec/ars-025-family-dashboard-projection-and-wire.md) status line
  updated; the contract text is unchanged. The changed chain now leaves the
  page when the owner answers, the restart is charged to the bound when it is
  issued and is the only one in flight, and Back or Forward during it drops the
  answer. Covered by a gated real-owner Chrome case and a native test.
- [ADR-007](decisions/adr-007-retained-session-journal-and-entry-evidence.md)
  reconciled with the accepted newest-first direction (BR-010 `450a3c77`,
  [ARS-025](spec/ars-025-family-dashboard-projection-and-wire.md) `1836c658`,
  [DS-004](../design/design-spec/ds-004-loom-ltd-journal.md) `4772bec3`). Its
  fixed coverage note, the order bullet and its worked example now read
  newest first, with an amendment note on the order bullet. Admission,
  retained rows, tie order, bounds, handles and directory scope are unchanged.
  ARS-025 section 10 needed no edit: its accepted preface already says the
  examples predate newest-first order and that sections 2, 3 and 3.1 govern, so
  the observed-wire examples stay as recorded.
- [ADR-005](decisions/adr-005-live-witnessed-session-timeline.md): its governing
  text ("Private projection") already says newest first since `450a3c77`, so
  nothing there changed. The "Order" item of its first-review correction
  (commit `873b188`, E2E-001) says oldest first as historical evidence; it is
  kept as written and gains one labelled note that points to the governing text.
- Two defects found by independent review of the browser half of newest-first
  order are corrected on the same local, unpushed branch.
  [ARS-025](spec/ars-025-family-dashboard-projection-and-wire.md) status line
  updated; the contract text is unchanged. Focus after an appended page is
  read at the render that replaces the rows, so a reader who moves into a
  standalone finish while the page loads lands on that finish's own control
  inside its call. An interrupted entry link keeps the pages it read and offers
  Retry on the same continuation, and an interrupted entry link or named return
  keeps the restarts it had used when the next continuation is `changed`.
  Both are covered by real-owner Chrome checks and by native tests.
- Local integration of the directory-path rail (`016c87e4`), the newest-first
  Timeline server and browser halves (`e2fef004`) and the DS-004 design
  revision (`4772bec3`), with no pin or contract change. Where the branches
  met, [BR-010](../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md)
  and [ARS-025](spec/ars-025-family-dashboard-projection-and-wire.md) are the
  accepted `450a3c77` and `1836c658` text. Only the ARS-025 status line, the
  display-escape and preview-placement paragraphs and the directory branch's
  observed-evidence note are carried from the directory branch. The
  preview-placement deviation from DS-004's "beside the button" stays open
  for the design owner. Not pushed and not reviewed independently.
- [ARS-028](spec/ars-028-resource-reservations.md): added from `main` (`f0219aa`, where it is numbered ARS-020). The number is ARS-028 here because ARS-020 is already the [skill-load statistics specification](spec/ars-020-session-skill-load-statistics.md). The supported global `resources` section and its optional `loom_resource` runtime are carried so a global `.loom.yaml` that already uses them is not rejected by strict validation, which refused every native request while model routing was omitted or off.
- [ARD-022](design/ard-022-cross-project-session-discovery.md) (seventh revision, directory part only) and [ARS-025](spec/ars-025-family-dashboard-projection-and-wire.md) section 2: each admitted rail directory group carries the exact admitting `path` for the group display only, and the page labels, continuity and path disclosure replace the neutral numbers. The directory part is implemented on a local, unreleased branch based on `983f817f` and is not reviewed. ARS-025's Confirmation items 6 and 7 are the conformance evidence. The newest-first Timeline half of the same BR-010 amendment is a separate revision and is not part of this entry. The README's Sessions-list paragraph describes the new headings.
- Browser half of newest-first Timeline order implemented locally and not
  pushed, on top of the server commits. [ARS-025](spec/ars-025-family-dashboard-projection-and-wire.md)
  status line updated; the contract text is unchanged. The page accepts only
  descending retained and O3 chains, restores an O3 reading by the time and
  count of its last row, restarts a `changed` search from a fresh first page
  at most twice, and applies section 3.1's focus rules. Two wording items
  the page now shows are for their owners to confirm and are not edited
  here: [DS-004](../design/design-spec/ds-004-loom-ltd-journal.md) still
  says "oldest first" and "later activity" in its coverage note, reading
  note and paging copy, and
  [ADR-007](decisions/adr-007-retained-session-journal-and-entry-evidence.md)
  quotes the fixed coverage note with "oldest first". The page says "newest
  first" and "older activity" as ARS-025 section 3.1 directs. ARS-025
  section 10's examples are still oldest first.
- Server half of newest-first Timeline order implemented locally and not
  pushed. [ARS-025](spec/ars-025-family-dashboard-projection-and-wire.md)
  status line updated; the contract text is unchanged. The retained path
  computes the fixed upper edge's candidates and binds the whole tie group in
  its continuation; the O3 position carries `upperSeq`, `head` and `group`.
  One scope limit: the retained start-binding digest still covers the rows
  through the boundary key, not a whole split tie group. The legacy
  `RetainedJournal.page` read, which nothing routes, is still oldest first.
- Follow-up for the critic's two findings on `dbe4a363`. It supersedes the
  entries below where they differ. Proposed, not implemented.
  - [ARS-025](spec/ars-025-family-dashboard-projection-and-wire.md)
    section 3.3: only committed facts can be left out by the fixed edge.
    A child's creation time is no longer taken as proof that its note was
    added; a note above the edge gives `changed`. `newestChild` is
    removed, and no child inventory is tracked.
  - [ARS-025](spec/ars-025-family-dashboard-projection-and-wire.md)
    section 4.2: the O3 position binds its boundary tie group as the
    retained `resumes` does, so a new equal-time row in or just after a
    split 51+ group gives `changed`. An O3 restore keeps the last time and
    the count of rows at it, and reads through that many rows at that
    time. Confirmation item 4 adds the 51+ tie and equal-time append
    cases.
  - [ADR-013](decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md)
    rule 4 and [ADR-005](decisions/adr-005-live-witnessed-session-timeline.md)
    match.
- Revision for critic QA `2f99f0e6` (concern `d864f2cc`) on `8dbe3b9c`. It
  supersedes the entry below where they differ. Proposed, not
  implemented, review pending.
  - [ARS-025](spec/ars-025-family-dashboard-projection-and-wire.md)
    section 3.3: each retained and O3 chain browses below a fixed upper
    edge set by its first page: the ledger boundary, the head tie key and
    the newest raw child creation time.
    - Later pages leave out only facts and notes that are provably added
      after it, strictly newer than it and unrelated to every decision for
      the rest.
    - Related or unprovable additions, consumed edits and ties at the edge
      still give `changed`.
    - Admission, lifetime and association checks stay fresh.
    - A return or deep-link search restarts at most twice on `changed`
      (section 6).
  - [ARS-025](spec/ars-025-family-dashboard-projection-and-wire.md)
    sections 3, 3.1 and 4.2: `parseWitnessed` joins the order seams; an O3
    restore uses the last loaded time, kept in memory only; five ordered
    focus rules cover both pair directions, continuation and terminal
    pages. Undated occurrences are recorded as defensive, because the
    composed owner can produce neither undated facts nor undated notes.
  - [ADR-013](decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md)
    rule 4 now records the fixed edge as chosen, replacing "not chosen",
    and [ADR-005](decisions/adr-005-live-witnessed-session-timeline.md)
    records the O3 edge.
- Amendment for [BR-010](../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md) at `450a3c77` (proposed, not implemented, review pending):
  - [ARS-025](spec/ars-025-family-dashboard-projection-and-wire.md)
    section 3 and 4.2: the retained and O3 Timelines are newest first.
    Only the time direction of the one shared comparator changes: ties
    keep their stable internal order and the undated group stays last.
    Continuations are unchanged in form, and new activity makes the next
    page `changed`. Section 3.1: `paired_entry` stays on the later raw
    member, now usually the start, decided by the shared comparator. A
    finish loaded first moves into its call when the start arrives, and
    its focus moves with it. Section 2: rail directory groups carry the
    exact admitted `path` for the group display only. The page splits it
    on `/`, keeps groups by token, and puts the path only in text nodes of
    that display. The Confirmation lists the seams and the evidence owed.
  - [ADR-013](decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md)
    rule 4 and [ADR-005](decisions/adr-005-live-witnessed-session-timeline.md)
    "Private projection": the newest-first direction. ADR-013 records why
    a first-page continuation anchor was not chosen.
  - [ARD-022](design/ard-022-cross-project-session-discovery.md), seventh
    revision: decision 3 "Path for display". The constraint, the OC-003
    row, the grouping invariant, proof obligation 7 and the example are
    narrowed to that display.

## 2026-12-22

- [ADR-004](decisions/adr-004-local-host-session-catalog-without-pairing.md): its scope-note quote is marked superseded by ARD-022 milestone 1 / DS-004 "First milestone"; the decision text is otherwise unchanged. The README's Sessions-list paragraph now describes the eligible-Session discovery, neutral expandable groups and the "History unavailable here" limitation. The page keeps "History unavailable here" for an unchanged foreign Session on Back and Forward (only a replacement is "This view changed") and sends Shift+Tab from that heading to Back to Sessions.
- [ARS-025](spec/ars-025-family-dashboard-projection-and-wire.md): the ARD-022 section 2 amendment is no longer labelled "not implemented" (it is implemented on local, unreleased branches), and section 12.6 now states the entry route's read order as built: step 2 takes only the boundary, a second `ownerRead` for `answerQuestionSession` follows an admitted X (3b), and an X eligible but not readable here is issued as a scoped read and decided as `unavailable`, `changed` or `history-unavailable` (`decideAway`) in the final synchronous block. No behavior changed; the text now matches `src/entry-route-owner.ts`.
- [ARD-022](design/ard-022-cross-project-session-discovery.md): the "Evidence gate" note no longer says the reader evidence is unrequalified. The test-only pin `c1789ea5` (reader `cf66e41a…`) is merged, and the note carries its owner's sealed evidence (Bun 1.4.4, SQLite 3.53.4; primary suites 283 pass / 0 skip, affected suites 1276 pass / 0 skip) only for the identical reader, consumer and test bytes. It was not re-run on this branch, and no installed-host or full-gate claim is made.
- [ARD-022](design/ard-022-cross-project-session-discovery.md) browser slice: the page's scope line is now DS-004's first-milestone text ("Which Sessions you can find does not depend on which project started first. Which histories you can read here may differ."), replacing the earlier "other open instances aren't included" line, which no longer matched what the rail lists.
- [ARD-022](design/ard-022-cross-project-session-discovery.md): "Implementation status" now also records the browser slice on
  `impl/roots-wire-browser-rail-5c31aa49` (rail wire `{handle, title, group}` from the roots route owner, the page's strict decoder and directory
  disclosures, and the page's closed "History unavailable here" body), merged with the server composition below. Neither slice is released or
  accepted as a whole product.
- [ARD-022](design/ard-022-cross-project-session-discovery.md): "Implementation status" records the server composition on
  `impl/ard022-server-composition-1533d57f` (catalog `1533d57f`, history owners `6767a792`, governing `b52c0bc6`): per-row proven scope for the rail
  and select, the `database`-scope placement and verdict for the Timeline, entry and statistics routes, the family read under the parent's project,
  and the closed history-unavailable bodies on the Timeline and statistics routes. The rail wire `group` and the page are not part of it.
- UI handoff for [ARD-022](design/ard-022-cross-project-session-discovery.md)
  milestone 1, with DS-004 at `3e86bfbf` merged:
  - [ARS-025](spec/ars-025-family-dashboard-projection-and-wire.md)
    section 2 fixes the exact rail row `{handle, title, group}`, the strict
    page decoder, the page-local sections and row cues, and per-visit
    numbering and continuity by token, with no token in the DOM or the
    address.
  - [ARS-024](spec/ars-024-session-reference-registry.md) adds
    `issueScopedAnswer` and says who passes which scope; scope and `local`
    never enter a handle or the wire.
  - Removed the file fragments from ARD-022 and ARS-027 links, which the
    OKF link test rejects.
- Sixth revision of [ARD-022](design/ard-022-cross-project-session-discovery.md)
  after critic session `ses_d623fb664ffex1OmSMGPZRB2S3` on `9cbc2a23`:
  - [ARS-023 B2](spec/ars-023-persisted-subagent-reported-recipient-lookup.md#b2-answer-procedure-one-sequence-of-snapshots-final-only-classification)
    amendment: L₀ reads the boundary only, and X's provisional candidates
    are selected in the issuance transaction, at the same boundary, for a
    `readable-here` X only.
  - [ARS-024](spec/ars-024-session-reference-registry.md#2-state): parity
    is claimed for unchanged generations only (V47); A→B→A replacement
    precedence is V48; concurrent capture is V49; `local` is read in the
    final synchronous turn.
  - The ARS-025 route notes match.
- [ARD-022](design/ard-022-cross-project-session-discovery.md): added
  "Implementation status". The server catalog slice of milestone 1 (global
  root list, per-row eligibility under each row's own project, the
  execution-directory column and the opaque group token as data) is
  implemented on a local branch. The wire, the page, decision 5 and the
  family read are not.
- Fifth revision of [ARD-022](design/ard-022-cross-project-session-discovery.md)
  after critic session `ses_d623fb664ffex1OmSMGPZRB2S3` on `7ff3ca32`:
  - ARS-024's registry inputs and the Timeline's L0 read run for every
    eligible read, so `changed` keeps its precedence.
  - A set-once `local` flag per generation
    ([ARS-024 amendment](spec/ars-024-session-reference-registry.md#2-state))
    separates new selections from elsewhere from existing local references.
    Local references keep today's answers, including O2.
  - Group tokens are a keyed digest under a lifetime secret, so grouping
    never refuses a page.
  - ARS-025, ADR-007 and ADR-011 notes match. Merged the accepted
    authority (BR-011 `136370cd`, DS-004 `4983ab26`) into this branch.
- Fourth revision of [ARD-022](design/ard-022-cross-project-session-discovery.md)
  after critic session `ses_d6247ec07ffe4ChpH5nE9C3CP6`, against BR-011 at
  `136370cd` and DS-004 at `4983ab26`:
  - Milestone 1 lists eligible roots from every project under extended
    D-1 and groups them with opaque tokens that the page numbers.
  - Today's history reading is kept unchanged. Other listed Sessions answer
    `history-unavailable` and never read as empty. Read parity across
    launch orders is not claimed.
  - The family query uses the freshly admitted parent's project; B1 is
    unchanged.
  - Committed Store rows carry no host-database provenance. Per-row
    provenance (option P1) is the recommended next reading increment; one
    question on partly stamped Sessions is open.
  - Withdrew [ARS-027](spec/ars-027-session-store-binding.md). Amendment
    notes in ADR-018, ADR-011, ADR-007, ADR-004 and ARS-025 now match.
- Third revision of [ARD-022](design/ard-022-cross-project-session-discovery.md)
  after the user extended D-1 to every directory and project in the
  verified database (Loom answer `6b6d333d`):
  - One per-row eligibility rule on every dashboard route, judged against
    each row's own project; OpenCode's global native list; groups keyed by
    each Session's project and Location directory, or Unknown.
  - New [ARS-027](spec/ars-027-session-store-binding.md): a prospective
    Session Store binding, written at the Store's ledger insert point and
    keyed by the proven host database. Records are read only through it;
    older Sessions show `records-unavailable` with reason `not-linked`.
  - Amendment notes in [ADR-018](decisions/adr-018-opencode-host-data-contract-compatibility.md)
    (D-1 extension), ADR-011, ADR-007, ADR-004, ARS-025 (rail `group`,
    `records-unavailable`) and ARS-026 (no status change; W23–W26). The
    second revision's scope field, notice and directory association are
    withdrawn. Updated the designs and specifications indexes.
- Revised [ARD-022](design/ard-022-cross-project-session-discovery.md)
  after critic session `ses_d62ee9121ffeNuVee1yRH4OBCn` and the placement
  research. These replace the first proposal, listed below:
  - Withdrawn: admission by tested release label, the reviewer-acceptance
    step, the Store search by Session ID and cross-project family figures.
  - Research on stock OpenCode `v2.6.4` and `v2.6.6` found no per-row
    placement evidence. Observed events are not treated as evidence, so
    listing other projects is blocked unless the user extends D-1.
  - Ready now: the serving-directory scope, unchanged; grouping by the
    resolved serving directory or Unknown; and a limited-coverage notice.
  - Specified but conditional: a prospective Store association keyed by
    the verified database.
  - The amendment notes in ADR-004, ADR-007, ADR-011, ARS-025 section 2
    and ARS-026 section 3 now match. The version-comparison exception and
    watch facts W24–W26 are withdrawn.
- Proposed [ARD-022](design/ard-022-cross-project-session-discovery.md)
  for the operator's scope choice A (BR-010 and BR-011 at `b3d1a371`).
  Roots from other directories and projects need a recorded placement
  check of the serving release; D-1 is not extended. Without one, the
  rail keeps the serving directory and says why. Roots are grouped by a
  neutral working-directory ordinal, or Unknown when OpenCode may hold a
  separate execution directory. Each Session's Loom Store is the one that
  holds records for its Session ID. Pointer amendments in
  [ADR-004](decisions/adr-004-local-host-session-catalog-without-pairing.md),
  [ADR-007 "Whose rows"](decisions/adr-007-retained-session-journal-and-entry-evidence.md#whose-rows),
  [ADR-011](decisions/adr-011-database-workspace-admission.md),
  [ARS-025 section 2](spec/ars-025-family-dashboard-projection-and-wire.md#2-rail-roots-pages-catalogsessions)
  (rail `group` and `scope`) and
  [ARS-026 section 3](spec/ars-026-opencode-host-data-contract-and-compatibility-status.md#3-compatibility-status)
  (status `scope`, the registry exception, W23–W26). Updated the
  [designs index](design/index.md). Nothing is implemented; no placement
  evidence record exists for any release.

## 2026-12-21

- Clarified [ARS-025 §3.2 ordinary capture eligibility](spec/ars-025-family-dashboard-projection-and-wire.md#32-requested-subagent-name):
  a selector veto never overrides existing input digest rejection.
- Clarified [ARS-025 §3.2 selector conflicts](spec/ars-025-family-dashboard-projection-and-wire.md#32-requested-subagent-name):
  only `agent` supplies the requested name; three other keys can veto
  capture but never supply a value.
- Proposed [ADR-019](decisions/adr-019-requested-subagent-name-storage.md)
  and [ARS-025 §3.2](spec/ars-025-family-dashboard-projection-and-wire.md#32-requested-subagent-name)
  under `05bdcade`. The requested name belongs to one new start and
  stays outside general ledger readers. Updated the [decisions](decisions/index.md)
  and [specifications](spec/index.md) indexes.
- Proposed [ARS-025 §3.1](spec/ars-025-family-dashboard-projection-and-wire.md#31-compact-retained-calls-proposed-amendment)
  and updated the [specification index](spec/index.md). Page retained
  occurrences unchanged, fold exact pairs only in view, and bind existing
  skill evidence to continuation checks without adding capture.

## 2026-12-20

- Corrected [ADR-012's current scope](decisions/adr-012-opencode-host-compatibility-profiles.md)
  and the [decisions index](decisions/index.md): `request-local-routing`
  is historical evidence, not a capability awaiting a decision.
- Recorded the user's [support-tool boundary](design/ard-001-implementation-boundaries.md#product-and-ownership).
  Omit managed routing rather than adding transport enforcement, approvals
  or an upstream dependency. Removed routing from [ADR-018's open compatibility scope](decisions/adr-018-opencode-host-data-contract-compatibility.md#7-outside-this-decision).
- Reclassified [ARD-013 through ARD-016](design/index.md) and the
  [routing, send identity and billing investigations](qualification/index.md)
  as historical. The local preparation proposal `26743b3b` is superseded
  for routing only. The request-local fixture `19ac0451` and HTTP fixture
  `86074754` remain local experimental references, not published features
  or proof of per-send coverage.

## 2026-12-19

- Accessibility fix after `c90f8a8` (reviewer session `ses_d715a9122ffeuk1Sf3nsELuuw2`): a Timeline read again that is still unavailable announces its reason, and the panel's Retry keeps focus while it is shown; recorded in the [ARS-026](/docs/architecture/spec/ars-026-opencode-host-data-contract-and-compatibility-status.md) implementation status.

- Implemented the Retry control of [ARS-026](/docs/architecture/spec/ars-026-opencode-host-data-contract-and-compatibility-status.md) section 4.1 on the Timeline's unavailable panel and Recorded activity (reviewer session `ses_d715a9122ffeuk1Sf3nsELuuw2`, after `6d4311b`); the implementation status says where it shows.

- After installed acceptance of preview `c0d225e`, for reviewer session `ses_d715a9122ffeuk1Sf3nsELuuw2`: [ARS-026](/docs/architecture/spec/ars-026-opencode-host-data-contract-and-compatibility-status.md) section 4.1 rules that a failed status request on any route shows a neutral text (network failure, or an unexpected answer) and never the Session-specific one, and that every view showing an access reason has the heading "Dashboard unavailable".

- Implemented the [ARS-026](/docs/architecture/spec/ars-026-opencode-host-data-contract-and-compatibility-status.md) ruling of `2842980` on `impl/ars-026-release-independent-dashboard-e3d57090`: a failed status request shows one of the two neutral texts on every route, and every access view is headed "Dashboard unavailable". The ARS-026 implementation status records the views it applies to.

- Implemented the [ARS-026](/docs/architecture/spec/ars-026-opencode-host-data-contract-and-compatibility-status.md) amendments of `a334e66` and `7fdf0f6` on `impl/ars-026-release-independent-dashboard-e3d57090`: the access reason on every Session route and on rail continuations, version-free positive absence (no NotFound table and no version input in `native-session-loss.ts`; the Timeline and statistics owners no longer take a host version), and the neutral `schema` wording. The ARS-026 implementation status records how the page maps section 4.1 onto its views. W22 and the rest of the release watch stay unimplemented.

- For reviewer finding (session `ses_d715a9122ffeuk1Sf3nsELuuw2`), [ARS-026](/docs/architecture/spec/ars-026-opencode-host-data-contract-and-compatibility-status.md) section 4.1 now words `schema` failures neutrally, because `found` is null for a missing column, an empty type and an overlong type alike; section 2 Rules state that limit and the btrfs and overlayfs identity limit of E17 and ADR-011 section 3, which fail closed. The ADR-018 example follows the new wording.

- Answered two coder questions on the ARS-026 implementation (`929424f`) in [ARS-026](/docs/architecture/spec/ars-026-opencode-host-data-contract-and-compatibility-status.md). Section 4.1 applies on every route that can answer the unavailable body: with a status other than `available`, the reason replaces the route's generic sentence inside its own view; with `available`, the Session-specific view is unchanged. Section 2's positive absence of a Session no longer depends on the version: a closed set of two exact tags, safe because admission is unchanged; watched as W22. Pointer note in [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) section 4.3.

- Recorded the implementation of [ARS-026](/docs/architecture/spec/ars-026-opencode-host-data-contract-and-compatibility-status.md) sections 2–5 on `impl/ars-026-release-independent-dashboard-e3d57090` (from `4c56b22`, with the documentation branches merged): the placement reader binds on E1–E17 with no version, digest or migration-list input; the placement source owns the compatibility status, its warning line and `POST /dashboard/status`; `loom_agents` ends with `dashboard`; the page shows the section 4.1 text. ARS-026 gains "Implementation status" in section 7, naming the values the specification left open and how the code fills them. Status lines in [ADR-018](/docs/architecture/decisions/adr-018-opencode-host-data-contract-compatibility.md) and both indexes follow. Review, installed acceptance on 2.6.4 and the release watch are open.

- Advisory amendments after critic approval of `a9ad064`: guard G2 (ARS-026 E16) also matches `location`; no `session_v2` column at `v2.5.1`, `v2.6.1` or `v2.6.4` matches. ADR-018 section 5 states that D-1 covers placement recorded anywhere other than `workspace_id`. ARS-026 section 2 records E17's reliance on Bun extracting add-ons to readable files, with its fail-closed cases and the accepted miss of packed add-ons. R-1 is recorded as resolved by researcher evidence (`ses_d719ee7c5ffelQVwaRZsABsPpZ`: thread-safe SQLite build, process-wide inode table, a 200-cycle Worker experiment), with the constraint that Loom's connection stays on one thread and the plain-file residual stated.

- Revised [ADR-018](/docs/architecture/decisions/adr-018-opencode-host-data-contract-compatibility.md) and [ARS-026](/docs/architecture/spec/ars-026-opencode-host-data-contract-and-compatibility-status.md) for Critic QA `ses_d71ae9f28ffeb6Ef3jNUKL2YPs` and the user's D-1 decision (option A). The critic's descriptor-count witness for the same-library premise is unsound, because SQLite's `-shm` attach can truncate the host's wal-index on Loom's first read (`os_unix.c:4850–4900` at `version-3.53.4`). It is replaced by a setup check that no mapped executable file other than the running executable contains SQLite (E17). The same-thread part is reported to the owner as R-1. The WAL proof also runs at setup; the states are now `available` and `degraded`; the channel list and the `serve` argument check are removed; E2 refuses other set workspace-like keys; guards G1 and G2 fail closed; the release watch is a generated-baseline source and schema diff that opens an issue. The [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md) and [ADR-012](/docs/architecture/decisions/adr-012-opencode-host-compatibility-profiles.md) pointer notes follow. Requirement documents are unchanged on this branch; BR-011 is revised on `docs/br-011-release-independent-e3d57090` (`bfa9375`, `b505777`).

- Added [ADR-018](/docs/architecture/decisions/adr-018-opencode-host-data-contract-compatibility.md) and [ARS-026](/docs/architecture/spec/ars-026-opencode-host-data-contract-and-compatibility-status.md) (both proposed) after the user's requirement, on upgrading to 2.6.4, that the dashboard must not depend on an exact OpenCode release ("it cant be dependent on version like this … new updates come all the time for opencode"). The dashboard capabilities move from ADR-012's per-release profiles and executable digests to a runtime data contract checked on the serving process; refusal reasons reach the page, `loom_agents` and the warning line; a scheduled release watch records per-release evidence without gating support. Pointer amendments in [ADR-012](/docs/architecture/decisions/adr-012-opencode-host-compatibility-profiles.md) (superseded for the dashboard), [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md), [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md) "Host version" and [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) sections 12.3 and 12.8. Owner decision D-1 and the BR-011 text change are routed to the user and the requirements owner; nothing is implemented.

- Recorded the local implementation status of the ARS-025 route assembly (Action `e3d57090`) in [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md): every Session-handle route and the page are served by one set of owners composed over one registry, bridge, reader slot, witness, entry codec and history; the legacy table, catalog, journal and Actions owners leave the listener; both production capabilities stay disabled. Status wording only; no rule changed. Review, ADR-017 integration, activation and the remaining legacy-owner test migration are still open.

## 2026-12-18

- Reconciled the O3 handoff in [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) with the isolated owner at `d91a6e59`, for reviewer assessment `91db4f59` (concern `0babde63`). Documentation only; the code already conformed, and no rule changed.
  - Sections 12.4, 12.5, 12.9 and 12.10 name `WitnessAccess.answer(request, send)` in place of `WitnessAccess.page` and a route-run family preflight. The owner reads the family through its own dependencies and calls `send` exactly once in its synchronous guarded block. The three entries, `refused` on each of them and the 50-read ceiling are unchanged.
  - Section 12.1 adds the shared `SessionWitness`. Section 12.3 records the Timeline owner's `recipientCapability()`: explicit, independent of tracking, and disabled when absent.
  - Two ARS-025 statements corrected to match the owner: a failed link condition 1–3 prevents the family preflight, while a failed condition 4 or 5 withholds links after it; a disabled recipient capability skips recipient candidate selection and the host recipient batch only.
  - The O3 row of the [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) gate table now separates the dormant implementation, which is present and statically supported, from its qualification, which is owed.

- Recorded the ADR-017 qualification evidence in [ADR-017](/docs/architecture/decisions/adr-017-partial-direct-author-mark-index.md) (Status and the new Confirmation subsection "Recorded results"), with matching updates to [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) L6 and Confirmation, the [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md) section 2 pointer and the decisions index. Documentation only, from `62ef87b`; no decision, policy or scope change and no release approval.
  - I1, I2, I7 and I8's `index_xinfo` check: reviewer assessment `0636a32e` passed `b4d3a70` against `5dce886`, on static review and producer logs only. It rechecks the failed `de08b8dd`, whose concern `3c4ce846` (name-only inspection; earlier Store unproven) `375fd42` resolved. Neither record itemizes I2's sub-checks or the fault subset. Minor concern `0ee6959b` concerns the user documentation on that branch.
  - I4, I5, I6 and I9: reviewer assessment `9df585b1` (metrics `2c57a4ce`, concern `7e3fa142`), `94aade3` against `5dce886`, on synthetic data with a fixture native placement database and no host run. At 100,000 marks the roots page fell from 528.8–698.3 to 28.9–64.9 ms p50 and the warm 2,001-Session Timeline from 20.6–22.9 s to 148–262 ms p50. The hot author's probe is not improved, and some hot-author and one-writer tails were worse.
  - I3 and the rest of I8 (V1–V43, C1–C9, no message naming a value) stay pending. `2e6b430` is confirmed as an ancestor of `fd1d394c`.
- Recorded reviewer assessment `ad5ca12c` in the ADR-016 status ([ADR-016](/docs/architecture/decisions/adr-016-owner-read-transaction-containment.md) implementation status, the ADR-016 row of the [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) gate table, [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) section 12.10, both indexes).
  - It executed ADR-016 Confirmation 1–11 at `fd1d394c` for the isolated owners and the roots bridge, F5 capture's `decide` included: 697 pass, 0 fail, 7,572 assertions, and all ten mutants killed.
  - Only those proofs are marked met. A green combined run, listener wiring, activation and release stay owed. No other change.

- Consolidated the approved documentation on `docs/o3-option-a-composition-e3d57090`. The ADR-016 status `bd8c907` is fast-forwarded, the F3a hold 1 and C6 reconciliation `b15d937` is merged, and the approved [ADR-017](/docs/architecture/decisions/adr-017-partial-direct-author-mark-index.md) line `4b02de8` is merged with `69b0b0c`'s S-W measurements. Documentation only. Option A, the gate evidence and each reviewer's scope are unchanged; the F3a, C1–C9 and ADR-016 rows are taken verbatim from their sources.
  - The [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) entry in the spec index now names the L1 memory measurement and the L6 continuity-check cost with ADR-017's proposed index. The decisions index gains the ADR-017 entry.
- Aligned ADR-017 with the composition base `fd1d394c`, for critic QA `aae1f392` and its minor concern `92eb25c4`. No decision change.
  - `marksSinceFromStore` at `fd1d394c` (`2e6b430`) reads every key in `(hw, hPre]` with no row cutoff. The statement table and I3 now say so. I3 compares it like for like without the index and reintroduces no cutoff or key filter. The `94aade3` `LIMIT 100001` and its `unknown` overflow case are removed from the oracle.
  - `SessionMarkCleanupError` means a failed cleanup step only. A failed initial `RELEASE` whose unwind succeeds keeps its local or mandatory class. "No partial shape" means that no partial schema is committed.
  - Confirmation's before and after are the integration base without and with the index.
  - The Status says the approval covers an isolated opt-in implementation only and relies on I1–I9, none of which has run.

- Reconciled the F3a hold 1 wording on branch `docs/f3a-hold1-c6-reconcile-e3d57090`, from `782a073`.
  - [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md)'s hold 1 reopen proof and F3a row, and the F3a row of [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md)'s gate table, now say that hold 1 is met in the scope of critic QA `caca5218` (result `9a1cab7c` at `016bc3da`, 34 pass and 0 fail).
  - The proof's tests are carried as the patch-equivalent cherry-picks `d91f90f`/`dd6225a`/`5441333`, matched by `git patch-id --stable`. `016bc3da` is not an ancestor of `74a96be` or `782a073`.
  - The test file and the `main-5d84e8b` and `published-168b104d` fixtures are byte-identical at `016bc3da`, `74a96be` and `782a073`.
  - The run on the integrated composition is owed.
- Narrowed ARS-024 C6 per review `5a0da402`: the comparison covers the instrumented steps' trace, not fixture setup, and a hook's `undefined` return is serialized as `null` in both trees.
- No authority, O3, ADR-016 or release hold changed. Documentation only.
- Reconciled the ADR-016 status with reviewer handoff `20360b83`, which supersedes assessment `f754563d`, on `782a073`. Documentation only; no rule, runtime, configuration or hold changes.
  - [ADR-016](/docs/architecture/decisions/adr-016-owner-read-transaction-containment.md)'s implementation status now lists the owner wiring as implemented: the Timeline final read, O2, O3 with `remember` after the read, statistics and entry. Its reviews are named with what each covers:
    - `9281a028` for the core and the bridge;
    - `20360b83` for `c8e8f6c`, `16cbfa8` and `25dccd76`, against Confirmation 2, 3, 9 and 10.
  - The obligations still owed are listed: a run by someone other than the producer, a green combined run, live data, activation, release acceptance, owner-level review of Confirmation 1, 5, 7, 8 and the rest of case 11, and the flagged outside items.
  - Aligned the ADR-016 row of the [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) gate table, [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) section 12.10, and both indexes. ARS-024's F3a and C1–C9 rows are unchanged.
- Composed the approved O3 Option A documentation on one local branch, `docs/o3-option-a-composition-e3d57090`, over `fd1d394c` (which already holds `74a96be` and `49061e9`): ARS-024/ADR-014 `66a0eb2`, ARS-025 `f2863f3`, and BR-013/DS-004/SC-011 `1bf1236`. Documentation only. No hold is lifted, nothing is implemented, and ADR-017 is unchanged.
  - [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md), for critic QA `dde20735` and concern `7b9312fb`:
    - section 12.5 cites [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) section 7.4 condition 5 at `66a0eb2` as the controlling contrary-evidence check at X's end and the target's end;
    - W(G) is refreshed for the pinned H in the final owned read, and no current handle is substituted;
    - the stale "owed" paragraph on the contrary check is removed;
    - the Status records the `dde20735` approval for an isolated, dormant owner implementation only;
    - section 12.10 records that the ADR-016 O2 and O3 wiring is present at `fd1d394c`, with its review state.
  - ARS-024:
    - the K-off failure label for an unavailable snapshot is renamed "placement unavailable", because ADR-011 already uses "unplaced" for an owner with no workspace. The admission rule is unchanged;
    - gate table: critic QA `caca5218` is recorded at its scope, F3a hold 1 is met at `016bc3da` (not an ancestor of `fd1d394c`), and holds 2 and 3 and the combined base `35a03b8` are met within the scope of critic QA `3a57df2c`;
    - the ADR-016 row records the owner wiring `f208310`, its failed review `f754563d` and the unreviewed follow-up proofs at `16cbfa8`;
    - the O3 row records `dde20735`.

- Corrected [ADR-017](/docs/architecture/decisions/adr-017-partial-direct-author-mark-index.md) at `f840ac8` for critic QA `62e9c47a` (approved for isolated opt-in implementation only) and concern `aa8d72d9`, documentation only, with no decision or policy change:
  - The index adds no uniqueness rejection, but maintaining it can still fail with mandatory storage failures, which keep ADR-014 rule 3.2's class.
  - A fresh install must validate exactly the six-object shape before release; the install failure classes stay distinct from mark-write failures.
  - The statement table now lists every direct-mark consumer, including family statistics and the retained Timeline, with each one's order, bound and overflow outcome.
  - I1 checks exact-six install, fault classes and no new uniqueness rejection.
  - I2 adds the frozen earlier writers (`5d84e8b`, `168b104d`) on a six-object Store against an unmarked control.
  - I3 compares ordered rows only for `ORDER BY`, complete multisets otherwise, overflow outcomes instead of truncated prefixes, and consumer outcomes; index plans differ by design.
  - I7 is preservation and change detection, not authentication of the intended definitions.
- Revised [ADR-017](/docs/architecture/decisions/adr-017-partial-direct-author-mark-index.md) (second revision, against `94aade3`; file renamed from `adr-017-batched-continuity-probe-per-answer.md`) after evaluator result `4eb11f2c` and critic QA `f2576dc3` (concerns `26e5ac6d`, `905fba3b`). The tested batched statement is rejected: one walk of the mark primary key, but a request-table scan inside it, 6.4–6.7 s for 2,001 Sessions at 100,000 marks. The decision is now one non-unique, non-covering partial index `session_lifetime_mark_direct_author` on `(session_id, subject_id)` for direct ledger author marks, part of the opt-in private Loom schema only and created only at a fresh install; never in OpenCode's native database. Schema inspection accepts five or six exact objects; a five-object Store is never changed. Measured feasibility: 26.8–27.4 ms for 50 probes and 54–66 ms for 2,001 at 100,000 marks. A hot author's own history is unchanged (54.8 against 58.4 ms). ADR-017 lists every statement on the mark table and its plan and order effect, the compatibility of each Store and writer, the backup paths, three choices for the requirements owner or user (accepting the remaining cost, any future migration of existing Stores, disk use), and checks I1–I9. [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) returns to its pre-batch sections 3 and 13 (no interface change) and its L6 and Confirmation now point at the index; [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md) section 2 names the proposed index; ADR-016 returns to its `94aade3` text. No production code, configuration or activation.
- Added [ADR-017](/docs/architecture/decisions/adr-017-partial-direct-author-mark-index.md), first revision `1cf0f66` (proposed, against `94aade3`; superseded by its second revision, entry above) as the remedy for [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) L6, after assessment `5545a993` and concern `99416605` measured about 1.2 s of synchronous `issueAnswer` for a 50-Session page at 100,000 marks. An answer with two or more intervening-mark probes runs them as one statement whose rows are exactly the union of the per-ID rows, and evaluates each Session with today's code. Any failure falls back to the per-ID probes. There is no schema change, cutoff, cap, broader read, retention or grant. Single-probe answers, capture included, are unchanged, and the requirements owner judges their remaining cost. A partial index is the named next step, with its compatibility proof. ARS-024 sections 3 and 13 gain the batch form; L6 now carries the 3.53.4 plan, the `5545a993` measurements and critic `258ad4d4`'s qualifications (issuance is per issuing observation, the baseline restarts at a replacement, and quadratic growth needs repeated probing of one stable generation). The Confirmation marks the larger-history check measured and adds the ADR-017 evidence as owed. ADR-016's binding text covers the batch form. Separate finding: `marksSinceFromStore` has a 100,000-row cutoff and other divergences from section 3; it is routed to the F4 owner and not changed.
- Recorded the S-W capacity measurements in [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) (assessment `7a9c33bb`, concern `6ae3ee91`, at `31ab45d`). L1 now gives the measured 678–679 heap bytes per generation instead of the 0.5 KB estimate; this is a sizing correction, not a failed limit, and no cap follows. New L6 records that each continuity check scans every ledger-subject mark row since the generation's set-once baseline, across all Sessions, so its cost grows with ledger activity during the owner lifetime; repeated issuance of one author rose from 0.354 to 1.388 ms median over 1,020 pairs. Confirmation adds a specific S-W larger-history check before release, whose results go to the requirements owner; any remedy keeps every transition and probe result, and no scan cutoff or capacity cap is allowed. No transition, window, route rule, wire or authority changed.
- Corrected [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) section 7.4 for critic QA `3df72cb9`, concern `0696e570`, finding 1, at `7bb8e39`.
  - New condition 5: a contrary direct author mark recorded after a generation was issued (`upM` set) withholds family links at X's end and at the target's end, even when the handle is current and the creation time is equal. Historical rows inside the window are still shown.
  - With K on, target handles are pinned before the first native await and never selected again. With K off, targets are pinned by their own observation, and placement covers only genuine targets.
  - The K-off link oracle separates read failed, refused and unplaced.
  - Section 7.2's refused-replacement input reaches every O3 entry.
  - No access, retention or permission is added.

  The route architect adopts this by reference in ARS-025 (`f2863f3`). Documentation only.
- Realized the user's decision for O3 in an instance with K off (`7a815ba3`, on question `7b46c5bd`, settling `964e9505`: option A) in [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) sections 7.2 and 7.4 and in [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md)'s O3 row and L9.
  - Unbound witnessed rows inside the reference's live window are shown with `attribution: null`.
  - The refused-replacement exclusion still applies.
  - Links go only to targets admitted independently and freshly in the same answer, so moved targets stay unlinked.
  - V17b applies only with K on.
  - No capture read, access, retention or permission is added.

  The gate table records critic QA `caca5218` at its stated scope: F5 capture `74a96be` is eligible for local, default-off qualification composition only, and F3a hold 1 is met by `9a1cab7c`. The BR-013 wording is the specifier's. F5 integration stays **Blocked**. Documentation only.
- Ruled on critic QA `a4779e9c`, concern `0c357582`, findings 1–3, in [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md).
  - New section 7.4 is the lifetime rule for O3 witness family links in an instance with K on:
    - no fresh placement of either Session, so moved parents and children keep their links in both directions;
    - X's end needs the request's own refused record with an equal `time.created`;
    - the target's end needs its own capture binding, read through the new read-only `registry.handleOf` (section 13), with an equal `time.created` and a bound row shown under it;
    - there is no creation-order test and no bare-ID lookup, and a refused replacement of X gives no links.
  - Section 7.2 excludes unbound rows under a refused replacement.
  - Section 7.2 also records that O3 in an instance with K off is open, because the requirements owner's V17b ruling conflicts there with BR-013, ADR-014 X3 and ADR-014 L9. This waits for the requirements owner's decision.
  - ARS-025 section 12.5 (route architect, `3540b0e`/`8fd96b7`) must adopt section 7.4 before O3 wiring.

  F5 stays **Blocked**. Documentation only.
- Corrected the O3 portions of [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) at `08840ce` for critic QA `3df72cb9` finding 2, concern `0696e570` (review pending; no permission, access, retention or configuration).
  - Evidence: X's refusal evidence (`refused`) is handed beside every `journal-rule` and reaches `WitnessAccess` on the first page, continuation and retained fallback, independent of `family`, with no second read of X.
  - Tracking on: target handles are pinned before the first native await and never re-selected.
  - Tracking off: placement and issuance cover genuine family targets only, and zero admitted targets still use a confirmed `Store.ownerRead`.
  - Both modes: H-current guards links only, and an O3 answer makes at most `FAMILY_READ_BOUND` native Session reads, X's included.
  - Finding 1, the contrary-evidence check at both link ends, is requested from the ARS-024 owner. O3 links are not ready until it is written.

- Amended the O3 portions of [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) (sections 4.2, 12.4, 12.5, 12.9, 12.10, Confirmation) at `687447b` for critic QA `a4779e9c` findings 1–3, concern `0c357582` (review pending; no activation, permission, access, retention or shared configuration).
  - Tracking on: ARS-024 section 7.4 at `3899d94`. Targets get no fresh placement or issuance, their evidence is their own binding through `handleOf`, the tests are equality only, and moved targets keep links.
  - Tracking off: the user's Option A (`7a815ba3`). Unbound rows inside the live window are sent with `attribution: null`, except on a refused replacement. Links go only to targets admitted fresh and issued in the same answer, so moved targets stay unlinked. There is no `handleOf` or fingerprint lookup.
  - Both modes: X's guard applies in both directions, and a superseded reference gets no links. O3 tokens bind to exactly their handle. The guard and `send` run in one synchronous block. Nothing substitutes across modes, generations or tables.
  - Aligned with ARS-024 sections 7.2 and 7.4 at `7bb8e39` (notice `ef5387ba`). A tracking-off target also needs a row shown under its issued reference. With tracking off, a refused replacement leaves no row, so the answer is unavailable. The window has only live bounds (ADR-014 L9).

- Clarified [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) section 11 for the page at `06cf0ce` and minor concern `e6ac940e` (no access, server behavior or O3 section changed). List and Plan `action.attribution` may differ in either direction, and the page shows the changed view. A differing `tracking`, or a task link with `tracking: false`, cannot occur and is malformed. ADR-006 interior objects are closed sets with no normative order. O2 still answers a superseded handle, while the page keeps its no-repost rule. The task-links summary now says issuance may narrow the viewer only by T4, before classification.

- Narrow follow-up to [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) at `8fd96b7` for critic QA `303718c0` and concern `78531b22` (review pending; no access added; no O3 section changed).
  - Section 12.6: a null `cur` forbids only the cross-Session question control; the eligible own question is decided by ARS-024 rule 1 under X's boundary; an X that is not admitted ends the route before any probe of the question's Session.
  - Section 12.3 and Confirmation: an empty placement reader slot (pending, unsupported, failed, disposed) is unavailable on every route; a ready reader with no lending mark owner is placement-only and still served.
  - Section 11.3: the Plan's issuance may only narrow the viewer by T4; a withheld control removes one task link while the Plan is still sent; the cases where the whole answer fails are listed.

- Corrected [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) at `3540b0e` for critic QA `a4779e9c` findings 4 and 5 only (critic Session `ses_d758e6cafffeVocqtZbgTPUGTS`; review pending; nothing implemented or wired; no access added or relaxed).
  - Finding 4 (section 11.3, 12.9): the Plan answer is a preflight that releases nothing, then one final `bridge.source.decide`. In it, one issuance over every admitted reporter read runs before `tiesOf` (a T4 for the viewed Session's ID closes its window first), then `sessionPlan` and per-task control decisions from the same admitted reads. The V27b guard, serialization and `send` run in one synchronous block, as for every non-O3 owner.
  - Finding 5 (sections 4.1, 5, 11.1, 12.1, 12.3, 12.6): Action handles and retained Timeline continuations open only with the exact Session handle, before any read or fallback. The entry route requires `id` and `isLocal` for X and for the question target. The bridge's F2 lookup runs only while the mark owner lends a key; otherwise snapshots are placement-only.
  - The O3 conflict (concern `0c357582`) is not addressed: sections 4.2, 12.4 and 12.5 are unchanged pending a separate ruling.

- Extended [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) for the route composition handoff (Action `e3d57090`, base `35a03b8`; review pending; nothing implemented, no hold lifted).
  - Section 11: the Actions and Plan wire under an issued reference (O2). Each kept tie carries `attribution`, the Plan carries `action.attribution`, and both carry `tracking`. Different-lifetime ties and Actions left with no tie are not sent. Every unavailability is the one unavailable body, and progress withholding is unchanged. A Plan task links only as an ARS-024 section 9 rule 2 reporter control, read and decided inside one outermost owned read. Continuations are bound to the request handle.
  - Section 12: one bridge, registry, reader slot, family inventory, entry codec and `EngineeringHistory` per plugin lifetime. Every handle-taking route moves to the registry in one change. Also: one tracking decision through `SessionMarkOwner.lend()`; `WitnessAccess.holds` for O3 continuation ownership; route-made O3 first-page family reads, whose parent evidence comes from the Timeline owner's own refused read, with ancestry guards (no family links under a superseded reference); the entry route's read order; the statistics journal from the one `EngineeringHistory`; and the family capability pin.
  - [ADR-006](/docs/architecture/decisions/adr-006-session-action-associations-and-plans.md) "Routes and wire" and [ADR-007](/docs/architecture/decisions/adr-007-retained-session-journal-and-entry-evidence.md) section 4 gain short notes pointing to it.
- [ARS-023](/docs/architecture/spec/ars-023-persisted-subagent-reported-recipient-lookup.md) amendment 7 (S-C1e binary check `9313e557`, concern `20ddd877`): H15 now also holds for the embedded source of exactly the two reviewed binaries, SHA-256 `68a16c6e…` (2.5.1) and `25c545e4…` (2.6.1), checked statically. The outstanding binary-check gap is removed, and the 2.6.1 depth evidence is attributed per record. No rule or other qualification claim changes. Documentation only.
- Corrected the [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) section 14 Confirmation row: the first comparison with `7411801` had 23 steps, not 18, and compared normalized projections (named in the row), so its result is scoped to them. Recorded the literal tracking-off comparison (unnormalized database bytes, statement text and parameters, host-read order and returns, under four declared substitutions: byte-identical for every tracking-off variant) and the C9 scanner of `63ea04d`. No requirement or section 14 text changed.
- Updated the [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) section 14 Confirmation row with the direct comparison against `7411801` (tracking-off traces, rows and host reads identical; tracking-on differs only by the allowed capture statements) and the proof-gap tests of `5a69f83`. No requirement or section 14 text changed. The integration gate still waits for independent review and the critic's decision.
- Recorded the F5 capture implementation in [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) Confirmation (`51872eb`, `69eb89f` over `35a03b8`). Section 14 is implemented as an isolated qualification composition, default off: one registry and one roots-source bridge per plugin lifetime beside the witness, a capture module that takes one observation, one snapshot and at most one issuance per event, and a paired finish that takes its start's binding. The Confirmation lists the evidence of one offline run and what it does not show; the integration gate still waits for independent review and the critic's decision. No requirement, wire body or section 14 text changed.
- Corrected [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) section 14 for critic QA `f596b8f0`, concern `7d649ff1` (named by reference correction `1bd0456c`), at `4416f5e`.
  - Section 14.4 decides the binding by transition alone. An admitted read with lookup `absent`, or `slug` with a null `cur`, is issued: T1 or T4 binds with no author mark, as in the approved model (`1455dc5` `tests/ars024/model.ts:299–301`). This keeps O3 qualification for a generation whose `fp` is null.
  - T3 (issued, keeps the generation, unbound) and a refused read (no registry change, unbound) are separate rows.
  - Section 14.5 step 4 makes the unmatched finish follow the existing recording policy. With capture disabled after the start, an unpaired finish, for example one with a changed input digest, writes no row (`4bf5b1a` `src/store.ts:597`).
  - Read counts are unchanged.
  - C2, C5, C7 and section 14.7 are aligned, and so is [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md) rule 3.1's witness-binding bullet.

  The gate table records two reviews within their stated scope:
  - `9281a028`: static recheck pass of `2afa6a2`, tests only, runtime unproven;
  - `a100535b`: mechanical-only pass of the composition `4bf5b1a`.

  A reviewed combined base and hold 1's reopen proof are still owed. F5 stays **Blocked**. Documentation only.
- Corrected [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) section 14 for critic QA `24d63d34`, concern `927e6628`, at `3a61d56`.
  - Section 14.4 sorts capture outcomes into four classes:
    - optional misses, which leave the Store writable and write the record unbound;
    - the existing hook stop on an aborted lifetime;
    - retirement through a latched bridge, after which no write succeeds;
    - defensive mappings that one observation cannot reach: `issueAnswer`'s `unavailable` and `aborted`, and a foreign transaction.
  - C2 tests each class with its own oracle, and C8 covers retirement.
  - Section 14.5 separates eligibility for the reported-child lookup, checked before the child read, from the final pairing, which comes after it. C5 and C7 cover the eligible-but-unpaired and ineligible cases, with exact read counts.
  - No access, read or retry is added.

  For concern `8481cbc5`, [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md) F3a hold 1 now promises no new refusal and no downgrade support. The frozen `3f08da9` and `c9ffcfa` writers refuse a reopen because of the existing version rule (v2 since `e1c6a66`), identically with and without the objects. Main `5d84e8b` is the version-compatible earlier writer, and its reopen-and-write proof is owed, with a no-opt-in control. ADR-014 also updates its "Reconsider" trigger and the F3a row (holds 2 and 3 have named coverage per `24d63d34`). The ARS-024 gate table is updated. F5 stays **Blocked**. Documentation only.
- Specified the capture side of ADR-014 slice F5 in [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) section 14, from architect result `66bf027f` on `7411801` and `79d6c05`.
  - There is one registry and one roots-source bridge per plugin lifetime. The routes and capture share them whatever the tracking state; with tracking off, capture makes no registry call.
  - One placement snapshot per capture gives both the direct mark and the issued read. An observation is issued at most once.
  - The witness binding `{id, g}` is set only on T1, T2 or T4. A finish takes its binding from its paired start, with no author observation. The completed-only reported-child lookup stays separate and issues nothing.
  - Section 14 also gives the failure outcomes, the access limits and conformance tests C1–C9.

  [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md) rule 3.1's witness-binding bullet and F5 row now point to section 14. ARS-024's Confirmation gains "Integration gate for F5", which separates the evidence that exists from what is owed: the critic's integration decision, ADR-014's F3a holds 1–3, ADR-016's `decide` on the owned-read core, one composition base, and C1–C9. F5 stays **Blocked**. Documentation only; no grant, activation or release.
- [ARS-023](/docs/architecture/spec/ars-023-persisted-subagent-reported-recipient-lookup.md) amendment 6, stock lifecycle evidence (`1047e6a6`, `728dc70a`, `76b8a66e`, `67dbfc39`). The default 2.6.1 depth limit hides `subagent`, so the call is a start with no finish (H16). The 2.5.1 depth refusal gives a paired `error` finish. The only deterministic stock trigger for a failure after progress is the non-default `experimental.codemode_agents=true` sequence (H17), used in a disposable proof only. The amendment corrects the refusal text, the coverage table, D2, S1 and S-C1e, and records the observed evidence, the downstream Timeline proof still required and the remaining stock gaps. No Part B rule changes, no finish is fabricated, and nothing is relaxed. Documentation only.
- Reconciled the status of [ADR-016](/docs/architecture/decisions/adr-016-owner-read-transaction-containment.md) (concern `d85d90f8`: the ADR said "not implemented" next to a documented primitive). The ADR now separates what exists on the local, unpublished branch `impl/store-owner-read-adr016-e3d57090` from what is still to be wired:
  - Implemented, not reviewed, not activated: the neutral core `ownedReadTransaction`, `Store.ownerRead`, and the roots source bridge's `decide`, with `marksSince` scoped to its call.
  - Not implemented: the Timeline final read, O2 ties and controls, O3 (with the `remember` move) and statistics, so the owner-level parts of Confirmation cases 2, 9 and 10 and the owner-level mutants of case 11 stay open.
  - The decision text and ARS-025 section 1 are unchanged: they describe the accepted target.
- Revised [ADR-016](/docs/architecture/decisions/adr-016-owner-read-transaction-containment.md) for critic concern `c05bf3ac` and QA `de01e8a7` at `79d6c05`. On the entry path, a transaction lost in a swallowed direct-mark read and reopened by a nested cited-finish read passed the bridge's `inTransaction` check and was committed by its `COMMIT`. The changes:
  - The bridge's `decide` now runs on the same exact-name owned-read core as `Store.ownerRead`, and `BEGIN`/`COMMIT` leave the bridge.
  - `marksSince` works only during its call.
  - The zero-statement guarantee covers every connection the owner cannot isolate. A free, non-retirable adapter may still answer the bridge's autocommit hPre read, but no transaction is opened on it.
  - A dropped answer keeps its registry issuance and writes no continuation. O3's `remember` moves after the owned read.

  [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) section 1 is updated to match. No wire body changes. Documentation only.

- Added [ADR-016](/docs/architecture/decisions/adr-016-owner-read-transaction-containment.md) for findings `9bd623d4`, `ecb52c39` and `377f1ee8`, extending ruling `6deb66de`. Every isolated owner answer takes its outermost Loom Store read through one Store method:
  - it refuses, with no statement, a connection that is in a transaction or cannot say, and an adapter that cannot be contained;
  - it opens a savepoint named uniquely for the call;
  - it returns a value only after `RELEASE` of that exact name succeeds and the connection reports no transaction;
  - otherwise it rolls back, confirms, and hands an unconfirmed end to `Store.containUnclosedTransaction`.

  A Timeline answer for a Session that is not admitted reads nothing from the Store. Nested `withOwnerSnapshots`, the roots source bridge and the mark path are unchanged. [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) section 1 points to it, and no wire body changes. Documentation only.

- Added [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) section 4.4, the entry detail route, for owner method `c1c64e0` on `1eb9001`. A superseded or just-superseded X handle gives `{"status":"changed"}`. The requested entry is released only if it is matched or unestablished, with a new `attribution` key; a different entry gives the unavailable body, because entry handles open only for rows that are shown (ADR-014 section 5). ARS-024 rule 1 applies to `start`, `finish`, same-Session citations and same-Session questions, and rule 2 to cross-Session questions. Cross-Session citations stay unlinked. No new permission. Documentation only.
- Owner coordination for `ba59f57` in [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) section 7. Statistics gains the `{"status":"changed"}` body of ARS-024 section 6 for a superseded or just-superseded handle. The page shows "This view changed" in the panel with no figures and no Retry, and offers the named return or Back to Sessions. N_max and B stay an inclusive subtotal. They give own-only only when a read member is lost in the final snapshot; F overflow, R_max, a second arrival and a known replacement give own-only. [ADR-013](/docs/architecture/decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md) rule 7's "issues no handles" now reads "sends no handle other than the selected Session's". The owner's private registry generations are one per lifetime and do not grow with visits. Documentation only.
- Narrowed [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) section 4.1 with a new section 4.3, on stock observation `04b34a51`. A positive absence is a completed refusal (step 5a): X's `get` rejects with this profile's exact `_tag` (`Session.NotFoundError` on 2.5.1, `SessionNotFoundError` on 2.6.1), a matching `name` if present, and a `sessionID` equal to X's ID. So is a record that was read but not admitted, such as X moved out of scope. Every other rejection is a transient failure (step 5b). A retained continuation on a positive absence follows the journal rule and is never `interrupted`. Admission itself is unchanged. Added two outcome fixtures. Documentation only.
- Brought the family composition to its final inputs: design `5b89006` (after `5922dc8a`) and ARS-025 `2c8703d` (after `c48e37a`, which it supersedes for the combined documents: the directed witness return key and DS-004's O3 placement, handoff `61333a48` as corrected by `616cefe8`). Updated the model-gate wording, keeping every active hold:
  - [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) status and Confirmation, [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md)'s F4 row, [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) section 9 and the indexes: the pure-model gate V1–V43 passed at `1455dc5` (run `0c56429e`, critic QA `01cf4ea4`) and approves the model only. Integration stays held by ADR-014's holds and until ARS-024 is accepted for integration; nothing approves activation or release;
  - ADR-014's F6 row and ARS-025 section 3: the isolated projection `cd34e81` passed targeted static review `88bfa069`, and still needs the owner's ARS-023 D27 R7 proof and the completed-only status and consumer integration (`f520b4c`). The F6 hold is unchanged.

  Documentation only; no new grant.
- Composed the family documentation for integration (Action `e3d57090`) on branch `compose/family-integration-e3d57090`: generation owner `e6be130` (including the I8 settlement), design `5922dc8a` and Dispatch A `e23a403`, all from base `168b104d`. Added [ADR-015](/docs/architecture/decisions/adr-015-reported-dispatch-recipient-from-persisted-subagent-part.md) and [ARS-023](/docs/architecture/spec/ars-023-persisted-subagent-reported-recipient-lookup.md) to the decision and specification indexes, and noted ADR-015's proposed amendments on the ADR-008, ADR-011 and ADR-012 entries. Reconciled cross-references without changing any rule:
  - ARS-023 and ADR-015 record I8 as settled by ADR-014 at `e6be130`, and their "Depends on" sections link ADR-013, ADR-014, ARS-024 and ARS-025 at their current state;
  - ADR-012 section 6 points to ADR-014 as revised through `e6be130`;
  - ADR-014 section 7 cites ARS-023 H15 with its approved scope (inspected stock package sources, no claim about binary bytes), and its S-C1e entry defers to ARS-023's at `e23a403`.

  Documentation only; no new grant.
- Recorded Dispatch A, which had no entry here: [ADR-015](/docs/architecture/decisions/adr-015-reported-dispatch-recipient-from-persisted-subagent-part.md) and [ARS-023](/docs/architecture/spec/ars-023-persisted-subagent-reported-recipient-lookup.md), revisions 4–7 (`ff08c93`, `edb479a`, `915d301`, `6269c6e`) with amendments to [ADR-008](/docs/architecture/decisions/adr-008-assignment-prompt-launch-and-return-sources.md), [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md) and [ADR-012](/docs/architecture/decisions/adr-012-opencode-host-compatibility-profiles.md) section 6. Revision 7's amendments:
  - 1 (`ed15467`): exact keys and child IDs;
  - 2 (`2b1d7dc`): the raw U+0000 guards, dense rows and release after the shared close;
  - 3 and 4 (`6a6d824`, `18d1d54`): the reported-child mark's subject, exact issuance and the equal-tag veto;
  - 5 (`ee077e9`): failed calls never bind (host fact H15), stock proof S-C1e, and `sep(G)`;
  - the qualification closure (`e23a403`): H15 scoped to the inspected package sources, the U+0000 fixture instructions aligned with the recipient guard, and ADR-012 section 6's references.

  Each revision's reasons are in the documents' status sections.
- Aligned [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) with DS-004 at `5b89006` (designer concern `dd8f1501`). Section 6 adds the witness return key `{origin, control: "witness", direction, target, hint}`, matched only in the O3 first page by direction and destination. Retained notes, recipients and witness controls never substitute for one another. The search keeps progress and retries the same continuation on `interrupted`. An answer in the other scope is "This view changed", and only an unavailable origin offers Back to Sessions. Section 4.2 points to DS-004's placement of the O3 links. Documentation only.
- Corrected [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) for the wire points of assessment `c56632f0` on `e6be130`. The 200 subject-unavailable reply on select, Timeline, entry and statistics stays a null title observation, as ARS-022 P3 and DS-004 state; an unavailable rail page, actions and Plan replies, `changed` and `interrupted` are title-neutral. Rail, retained Timeline and O3 continuations are exactly 64 lowercase hexadecimal characters, as issued, and the examples are shortened accordingly. The O3 witness-only links are not a header-grid exception; the designer owns their placement. Documentation only.
- Applied ARS-023 I8 (amendment 5 at `ee077e9`) to [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md) section 7: only a completed `subagent` finish's `result.metadata.sessionID` can give a reported-child mark on the pinned stock builds. An `error` finish has no failure-metadata lookup and no mark, and keeps its finish, outcome `error` and family navigation. The revisit trigger is a positive S-C1e on a new pin. The Confirmation's dispatch item and S-C1 now cover the success field only, and S-C1e is the failure proof. [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) section 3 gains the error-finish row. Documentation only.
- Aligned the `recipientLifetime` scope with the critic's ruling (session `ses_d772a4144ffe4sbhpKSTjQ9VC1`): ADR-014 section 7's equal-tag veto prevails regardless of the finish's `seq`, because a delayed observation of an earlier generation can commit after `openHw`. The section 4 author-mark positional rule is unchanged. c's fingerprint and generation must come from this answer's own coherent issuance (ARS-023 D27 R7). Updated [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md) section 7, [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) section 7.3 and [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) section 3. No new permission. Documentation only.
- Ruled on question `0ac746f9` (dispatcher answer `9e277aed`): [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) section 7.3's positional downgrade applies to author marks only. It does not replace [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md) section 7's "no equal-tag live generations" condition on `recipientLifetime` (ARS-023 B9 U3). That condition means a child whose current generation has g ≥ 1 and is not separable (`sep(G)`); such a child is never matched, before or after `openHw`. Only the fresh retained Timeline read classifies a reported-child mark. [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) section 3 gives the class table and the expected unestablished result for the post-`openHw` case at `19b344a`. Documentation only.
- Clarified recorded task IDs in statistics (concern `3f523957`, question `8e187e4a`): [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) section 7 replaces "Internal Action and task IDs are never sent" with the existing release of ADR-007's class table, which [ARS-020](/docs/architecture/spec/ars-020-session-skill-load-statistics.md) already uses. The recorded Action ID is never sent. The recorded task node ID is sent verbatim as `work.task` only inside a non-null `work`, and neither is sent when `work` is null. Groups are keyed by recorded IDs and never merged by wire values. ARS-020's Wire sentence now says the same. No new disclosure. Documentation only.
- Clarified [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) section 2 against `168b104` and owner candidate `ab2ff62`: a rail response is whole native pages, `ROW_TARGET` 20 is a stopping threshold, and a response holds at most 69 rows (19 + 50); the page accepts up to its existing `MAX_ROWS` 200. Added section 2.1, the select bodies, including `{"status":"changed"}` from ARS-024 section 6. Documentation only.
- Corrected [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) section 4.1 for reviewer findings `18bfeee3` and `b665e537` on `000aa8d`: on a retained continuation, step 5b (`interrupted`) applies only while the request handle's generation is current at the final release; otherwise step 6's established loss decides under any module status (ARS-024 section 9 row 1). Narrowed the journal-rule note and added the failed-and-superseded fixture with traces. Documentation only.
- Corrected [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) section 4.1 for reviewer findings `ef35d1aa` and `6cb3610b` on `9c8914c`: step 5 splits into 5a (a completed refusal is an established loss: the journal rule, the chain ends) and 5b (a failed admission read on a retained continuation is `interrupted` with Retry; the first-page rule is unchanged; an O3 continuation stays O3). An O3 body replaces only a retained chain; an O3 page after an O3 continuation is appended. Added the outcome-case fixtures to section 10. Documentation only.
- Revised [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) for reviewer findings `5f192d30` and `df7d70e8` on `1fa4a3f`: the return identity is the sealed `fact.entry` plus the child handle (notes: parent, relationship, child handle), with the ordinal as a hint only; one ordered precedence of ARS-024 section 6 then section 9; the O3 body gains `tracking` and per-row `attribution`, with null titles and family links only without a continuation; an O3 continuation versus a fresh fallback; recorded zero versus not counted; `by_work` from the component's finest groups in its order; example bodies. ARS-024 release row 1 now points to section 6 for an admitted, superseded X. Documentation only.
- Added [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md), the family dashboard projection and wire contract for parallel page and owner work (against `1851ccd`, ADR-013, ARS-024, ARS-023 `2b1d7dc`, DS-004 `5922dc8a`, requirements `ed95113b`, components at `f2743208`). It adds no route, gate or scope; the one component change is attribution partitions in `consolidateStatistics`. ADR-013 points to it.
- Qualified the V16 shorthand in [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) (concern `017336b1`): neither class gives a cross-Session control; a same-Session link is refused for different and allowed for an eligible unestablished record. Documentation only.

- Ruled in [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md) rule 3.5 on F3a `e4abd2b` (over `f2743208`):
  - actor versus origin: only the actor gets a direct `author` mark; `system` records have none;
  - the closed `ref:` list: `ref:question_id` on answers and respondent bindings, and `ref:answer_id` and `ref:question_id` on answer-resume annotations, each copied only from the source's author mark;
  - copies with no author mark;
  - `basis` for linked records, and `create` as an explicit selection write;
  - a selection that is no longer current applies as today, without a check or a copy;
  - who proves a genuine mismatch, and who checks the stored key.

  The F3a integration holds now also state where installation runs, the installation-failure policy, the older-writer tests and the schema-generation revalidation obligations. Documentation only.

- Amended [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) for the executed model `c698c11` and critic QA `993df373` (concerns `702f6c94`, `3eb1c94e`); the verified release guard `95b6b3c` is not reopened:
  - I3: one registry per owner lifetime, never cleared and reused; an aborted answer is abandoned; checks compare handles, not `(id, g)`.
  - I3b: conflicts across every pair of reads, then T7, then the newest read with a known fingerprint as the one representative.
  - T6 before T2: a `same` read that began before a non-separable generation was created is stale (stale-equal A→B→A).
  - Section 7.3: a comparable unequal mark stays different under an unestablished history (V16).
  - Control rule 2: r eligible in this answer and a direct mark; vector input consistency rules.
  - Section 9: family-scan coverage of consumed recipients confirmed for `95b6b3c`; statuses the module cannot return fail closed.
  - New section 13: stable production interface for the registry and fingerprint capture.
  - Vectors V16, V17b, V23, V27 and V28 corrected; V37–V43 added; gate V1–V43; conversion table for the model red cases `eb6b26d`.
- Aligned [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md), [ADR-013](/docs/architecture/decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md) and [ARS-022](/docs/architecture/spec/ars-022-session-title-identity.md) to ARS-024 as operative: the sealed Session wire, evidence and instance keys are withdrawn; ARS-022 8.6 pinning stays for title states.

  Documentation only.

- Ruled in [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) section 9 on the precedence of the release checks against ARS-023 B8 (`2b1d7dc`), for integrating `41f7a62`:
  - caller loss at release first, even over a module `changed`;
  - then a known difference (`changed`);
  - then interruption;
  - a release stop on an otherwise continuing answer is Interrupted on a later page, and on a first page the plain unavailable body, with no fallback and nothing stored;
  - a stop is never a changed read by itself.

  Vectors V36a–V36g; gate V1–V36. Documentation only.

- Amended [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) for model `5242b5d` and the requirements owner's ruling on it (`ses_d77b995adffeGs6zx0rkGMS02e`):
  - F1: no contrary mark under a null fingerprint or another key.
  - F2: a qualified explicit tie below a non-separable lower bound.
  - F3: T3 raises `lastObs` and sets the baseline only as the newest observation.
  - F4 and V17b: O3 binding rules under a null fingerprint.
  - One (`startObs`, `hPre`) pair per native read, and one observation per ID per answer.
  - F2 fixture `9e56b59`: U+FFFD slugs are absence, and a parent time mismatch is absence.
  - Vectors V3, V7, V11, V13, V15, V17b and V25 corrected; V29–V35 added; the model gate is now V1–V35.

  Documentation only.

- Applied a narrow delta to [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) for critic QA `e3bcc96b` and `235c2e8b` (concerns `0e731254`, `1e95c2f4`, `046d8226`, `69ea74f1`):
  - a separate continuity baseline with an intervening-mark check;
  - stale-observation rules using `lastObs` (T6) and the private F2 `mismatch` (T7), with the parent's time bound in the child shape;
  - separable generations, and bounds that are none rather than 0;
  - the V7 ruling: ADR-014's table now points to the positional downgrade;
  - witness rows bound only on T1, T2 or T4;
  - no stale recipient fallback;
  - control guards, the same-lifetime rule for same-Session links, and no inherited control;
  - vectors V3, V7, V11, V13, V15, V16, V20, V21, V23 and V25–V27 corrected, and V3b, V15b, V17b, V21b, V21c, V27b and V28 added.

  The model gate is now V1–V28. F3a is unchanged. Documentation only.

- Reconciled [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) section 9 with the BR owner's ruling on Q1 (`ses_d77b995adffeGs6zx0rkGMS02e`, against `e6a6cf9`):
  - Cross-Session question links and Plan task reporters are already admitted in the same answer, so the earlier premise was wrong.
  - A cross-Session control now needs the target's current independent admission, the linked record's own direct author mark equal to the current fingerprint, and no known conflict. No previously issued handle is required.
  - Otherwise the existing no-handle path withholds only the link object.
  - Same-Session record links are unchanged. T5 and generations without a creation time are withdrawn. O2 and O3 never borrow a control's authority.
  - The live downgrade now applies only when marks cannot separate the generations.
  - Added model input facts and vectors V22–V27. The model gate is now V1–V27.

  Documentation only.

- Added [ARS-024](/docs/architecture/spec/ars-024-session-reference-registry.md) (proposed) for critic QA `d8db8b65` (concerns `1b356114`, `eb77a495`). Changes:
  - It shows that a stateless handle cannot keep one handle per lifetime and also carry the issuance baseline that O2 and O3 need.
  - It replaces client-carried evidence with an in-memory, uncapped registry of Session generations, with set-once baselines and today's 64-hex handles.
  - It specifies an executable transition table (T1–T6; same, changed and unverified), route behavior for old and new references, per-item windows, caller and recipient release checks, the single F2 lookup semantics, and vectors V1–V21.
  - Journal-link and Plan-reporter mentions are routed to the BR owner (Q1).

  Pointer and status edits:
  - [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md): sections 4–6 superseded in part, pending review; time mismatch is an ordinary absence; N1 release check; E1 delayed finish needs exact pairing; codec draft `5995831` obsolete; F4 and F5 blocked.
  - [ARS-022](/docs/architecture/spec/ars-022-session-title-identity.md) A1: pinning kept; minimum length corrected to 67.
  - [ADR-013](/docs/architecture/decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md): note identity by handle; K4 and rule 6 put established loss before interruption.

  Documentation only.

- Corrected [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md), [ADR-013](/docs/architecture/decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md) and [ARS-022](/docs/architecture/spec/ars-022-session-title-identity.md) amendment A1 for critic QA `b09ab709` (concerns `82f14f97`, `b5deb003`, `464d24ea`). Changes:
  - the Session handle holds only the live generation, creation-time tag and ID; strength class, issued count, slug tag and O2 match tag move to separate optional evidence;
  - four failure classes: permanent absence, optional failure (null evidence, handle and Session kept), positive incoherence, mandatory ADR-011 latch;
  - live generations per ID with a once-set `retiredHw`, so live A→B→A rejects the old handle and accepts the fresh one;
  - per-item lower and upper bounds for O2 and O3, with interleaving examples E1–E5, `ledger_hw` on Plan and focus marks, and unestablished bounds when the issued count exceeds the history;
  - F1 rulings on `dedc9ccf` (duplicate `seq` before the key filter) and `6fb52eeb` (forward comparison of `m`, no HMAC inversion);
  - answers N1–N4 for ARS-023 `6269c6e`; ADR-013 rule 5 accepts the C_seq/C_bind split;
  - every mounted title and evidence state pinned, whatever the count;
  - slice F3a (keys, marks, triggers, author, selection and Plan writes) isolated from handle resolution, with its integration holds;
  - the obsolete backup wording removed.

  Documentation only.

- Corrected [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md), [ADR-013](/docs/architecture/decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md) and [ARS-022](/docs/architecture/spec/ars-022-session-title-identity.md) amendment A1 in one change. It applies the BR owner's rulings on selection, citations and the O2 boundary (`ses_d77b995adffeGs6zx0rkGMS02e`) and critic follow-up `1cf29c30` (concerns `f42b854d`, `b1750ffb`), and reconciles the F1 candidate `dedc9ccf`. Changes:
  - canonical encoding;
  - coherent creation time before any slug, with a strict fork filter;
  - focus triggers, with a selection block resting only on the current focus mark and the author fingerprint;
  - membership-preserving history;
  - change points per evidence basis, with the remaining ambiguity stated rather than ordered;
  - fixed token strength classes;
  - backup verifiers that suppress private tables by name;
  - live-mismatch precedence for `recipientLifetime`;
  - DS-004 outcome terms.

  Supersedes the uncommitted draft of handoff `b67078be`. Documentation only.

- Folded the BR owner's X1–X3 resolutions (`ses_d77b995adffeGs6zx0rkGMS02e`) and critic follow-up `fb647e69` (concerns `13a45bcb`, `30fb03e9`) into one amendment of [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md) and [ADR-013](/docs/architecture/decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md), and added proposed amendment A1 to [ARS-022](/docs/architecture/spec/ars-022-session-title-identity.md):
  - X1: live mismatches held in memory until restart, no fifth persistent role. X2: stateless sealed Session tokens, deterministic per lifetime and epoch, 68–270 characters, no capacity cutoff, no issuance watermark. X3: selection and historical ties preserved, qualified; an established conflict blocks inheritance before validation.
  - Admission inside the snapshot before any fingerprint; ledger-only direct history with the current fingerprint separate; author-mark basis; focus digests against older writers; per-row witness bindings; O2 and O3 bounded by the change point; no catalog truncation; backup verifiers never print private tables; success field `result.metadata.sessionID`.
  - ADR-013 occurrence identity gains outcome, tie class, destination epoch, and note epoch and conflict.

  Only F1 and F2 may proceed. Documentation only.

- Amended [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md) and revised [ADR-013](/docs/architecture/decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md) to its seventh revision. Inputs: critic QA `18e692cf` (concerns `3d046491`, `043814e4`), ARS-023 `cfe81ad` B9 (C1 covered, C2 rejected, I1–I5 resolved), feasibility `45ed49c7` and `8c58142c`, DS-004 `5922dc8a`, and the scoped F cost evidence `bab2809e`. ADR-014 changes:
  - Selection: focus marks are mutable and replaced atomically; implicit selection applies only on matched evidence, and ties come from three separate bases.
  - Marks: direct marks only for Sessions admitted in the same snapshot; copied marks for references; conflict and epoch from direct marks only.
  - Keys and handles: the singleton key is created in its own transaction; owner-only HMAC-SHA256 tokens from a native lifetime tag, with no AES-SIV and the ARS-022 wire unchanged.
  - O2 and O3: O2 shows matched ties only; O3 uses the witness's own tag.
  - Failures: capture authority is guarded, optional and mandatory failures are tabulated, and ADR-011 latches are kept.

  ADR-013 now keeps family independent of dispatch, has a note yield only to a usable link, treats C and R_max as fixed, and adopts the tokens. Open: X1 (reader-only replacements) and X2 (handle capacity). Only F1 and F2 may proceed. Documentation only.

- Replaced the held design of [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md) with best-effort Session attribution under requirements `ed95113b` and operator adjustment `b5ac80ef`. It defines per-role keyed private fingerprints of `slug` and `time_created`, marks written at the event or copied from the origin, and no lost writes. Readers classify each attribution as matched, different or unestablished, with a conflict downgrade. There are no lifetime ends. The fingerprint read is separate from ADR-011 placement. Sealed lifetime-bound handles are adopted, and `recipientLifetime` is the dispatch interface replacing ARS-023's Q-B0. Revised [ADR-013](/docs/architecture/decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md) to its sixth revision: lifetime-bound occurrence identity, the tie-group continuation check, sealed handles, and attribution partitions in statistics. Merged `ed95113b` into the branch. Documentation only.

- Held [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md) after critic QA `b5a704d3` (fail) with concerns `cd679ffe` and `6eb794cf`, and W8 evidence `04b34a51` with concern `ffc9166e`. Its lifetime-end rules (E1–E3), origin-copied stamps and fail-closed capture are unsafe, and slice I-1 is held entirely. The document is kept as the record of the rejected approach. ADR-013's status now says that generation-dependent behavior waits on the identity decision. Documentation only.

- Proposed [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md) for BR-013 at `93e7d77c` (record `a60fe245`) and the operator's Identity B (`9d6784a9`): Loom-owned generation tables, lifetime ends recorded only on positive evidence (E1 observed deletion, E2 absence on a writer's native read, E3 different creation fields), origin-bound stamping for records that continue earlier records, per-route rules that keep O2 and O3 bound to the issuing or admitting generation until restart, qualified or withheld history from before tracking, family membership by recorded parent generation, and the generation checks handed to the dispatch owner. No stronger supported immutable signal exists for plugins at `d98c6c18`. Residual R (an unobserved replacement with identical creation fields) is raised as owner Decision R. Slice I-1 is release-independent groundwork. Revised [ADR-013](/docs/architecture/decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md) to its fifth revision: Family A as written at `93e7d77c` (notes and reported-recipient links withheld together, indistinguishable from other unavailable reads, over-limit mid-chain treated as interruption, ancestor combined figures unavailable with own figures kept), identity moved to ADR-014, rail creation-order threshold not adopted, K4, K5, K10 and K11 updated. Documentation only.

- Revised [ADR-013](/docs/architecture/decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md) to its fourth revision after Critic QA `6abec105` and concerns `2142d30f` and `0a43c444`. Withdrew revision 3's sealed incarnation handles, the per-read incarnation re-admission and the attribution limit by recorded time. Recorded the cross-route evidence that every Loom route keys a Session by native ID while OpenCode can reuse a deleted ID, and that no supported signal proves which generation a record belongs to; this is surfaced as operator decision I. Bound tie boundaries and qualifications in the continuation, separated interruption from known loss, made exact-bound reads give no omission, kept ARS-022's 64-hex handle wire with larger bounds and pinned mounted title states, and placed the rail's creation-order threshold (designer `2e97ff52`) inside Family A as a signal. Documentation only.

- Revised [ADR-013](/docs/architecture/decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md) to its third revision after Critic QA `633a3ce4`, concerns `b46d4a08`, `dbcc014c`, `ea893694` and `5e23af2e`, and Q-W `955b4a80`. Continuations now bind the ordered occurrence prefix, and family mode is fixed for a chain, with interrupted versus changed failure rules. Session handles are sealed to the incarnation (amending ADR-004's capped table). The C, R_max and eligible-only effects are separated; K1 becomes a controlled-equivalence test and K5 is split. Omission evidence is fixed at N_max, and the entry budget now covers team counts. Inclusive figures are subtotal only (U2 settled by the caller). An attribution limit and a table of safety limits for deletion and recreation are added. The rail gets an interim coverage correction and a stable-order fix that awaits the designer. Family A and Dispatch A stay pending with the operator. Documentation only.

- Revised [ADR-013](/docs/architecture/decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md) against DS-004 at exactly `8cb7dcb7` (not `3fec195`), alongside `6cae1e8b`. The scope is narrowed to family membership, creation time and inclusive statistics; dispatch identity and binding are left to a separate decision. Family notes are now paged together with the parent's events and placed over the whole read, and a continuation whose consumed range gains or loses an eligible child starts fresh. Coverage follows DS-004's read states, separately for team and for tools and loads. The research result that historical tool facts carry no child ID is recorded, and Q1 and QA `e96de78c` are stated as still governing cursor paging. Documentation only.

- Proposed [ADR-013](/docs/architecture/decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md) on the requirements amendment `6cae1e8b` (BR-010 Timeline child links, BR-012 consolidated statistics with team counts): a Session's children are enumerated by one unpaged native list call per request (pinned OpenCode source: `limit` has no maximum and one call is one SQLite statement), then admitted by real path, ADR-011 placement and B1 before anything is counted or shown. It supersedes the child paging and walk bounds of the unmerged ADR-009 drafts and recommends closing the Option D investigation (`caeaf386`). One owner decision (U1, the per-family ceiling bit) and one requirements question (U2, the meaning of "complete") are open. Documentation only; no runtime, test or accepted decision changed.

- Corrected the W3 and H4 rows of the [2.6.1 record](/docs/architecture/qualification/opencode-2.6.1.md) after review concern `b2354857` and assessment `e099477b` (fail: the W3 summary): H4 is three clean launches over one disposable database (`d887b025`), not one launch; W3 is 100 counted quiet windows plus two recovery windows, with the whole-process descriptor sets compared only there, and, separately, 1,000 concurrent checks during 12,000 writer updates under the database-descriptor gate only (`e17c74f0`). Reconciled the former requirement question in [ADR-012](/docs/architecture/decisions/adr-012-opencode-host-compatibility-profiles.md) (hard stop 4 and "Open questions"; the same qualification record's A4 row and closing paragraph) with the clarification of the BR-011 owner (session `ses_d79b71a3cffeQSnnndSxx08zkC`, as given in the assignment; no Loom record of it was found): an actual unsupported launch form and unreviewed rebuilt bytes may be refused, never for a name or path, and there is no P-1 fallback, which stays pending. Replaced the rollback row's "not established" with the single H4 observation. Documentation only; no accepted decision, requirement or qualification result changed, no new claim, and no runtime, test or gate change.

- Added the later installed, fixture and static results to the [2.6.1 record](/docs/architecture/qualification/opencode-2.6.1.md) and removed the statements that H4, W4/W5, the browser smoke, W8 and the "catalog unavailable" display were unproven; documentation only, no runtime or test change, no accepted decision changed. Installed (the one admitted launch form, runtime `1d8421ee`): H2 UI `47275885`, H4 native upgrade and rollback `d887b025`, H5 W4 and W5 controlled snapshots, a browser route smoke and bounded W8 reader cost `4ce1026b` (which supersedes the incomplete run `52d4c505` only for its missing close receipt), with H1 and positive H3 `7601ad09`, H2 native decisions `28b07d3d` and W3 `e17c74f0` carried unchanged. Fixture, static and component: the pinned WAL fixture receipt `e8b30f40` (83 pass, 0 fail, none skipped, at `a89cb166`; H3 K10 and K12, K1–K7 for both inventories), H6 static `a25bf8ba`, the G1 missing-Session component test and C1–C7. The browser result is stated as a smoke check, not every route; the G1 and G2 component results are stated as not host runs; no result is a release qualification. [ADR-012](/docs/architecture/decisions/adr-012-opencode-host-compatibility-profiles.md) hard stops 1 and 2, the [decisions index](/docs/architecture/decisions/index.md), the [qualification index](/docs/architecture/qualification/index.md), [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md), the [2.5.1 record](/docs/architecture/qualification/opencode-2.5.1.md) and the README were aligned. The earlier entries below are kept as history.

- Reconciled the remaining statements that still described the earlier state, after reviews `d9f1b2a6` (fail: assembled documentation needs reconciliation) and `5f122879` (concern); documentation only, no runtime or test change, no accepted decision changed, and the unreconciled items named in the entry below are now done. The published baseline `449df227` (one 2.5.1 digest, refuses 2.6.1) is now kept apart from the implemented local candidate (runtime `f37733f`, README `1d8421ee`, unpublished, not installed or activated). [ADR-012](/docs/architecture/decisions/adr-012-opencode-host-compatibility-profiles.md) status and hard stops, [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md) amendment note and its "ADR-012" notes, the [decisions index](/docs/architecture/decisions/index.md), the [qualification index](/docs/architecture/qualification/index.md), [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md), the [2.5.1 record](/docs/architecture/qualification/opencode-2.5.1.md) and the README state which of the two they describe. The [2.6.1 record](/docs/architecture/qualification/opencode-2.6.1.md) status no longer says no profile exists in code; it gains "Known results and what remains" with only the known results and their scopes (H1 and positive H3 pass; H2 native refusal decisions pass; H5 W3.0–W3.8 pass on one controlled P1 launch; W4/W5 inconclusive; browser smoke and W8 not run; H4 not started; H6 and the G1 component without a recorded result), and G2 components C1–C7 are marked passed at component scope (sandboxed synthetic stores, 7 pass at `a89cb166`; static fixture review `6df0dc38`; no 2.6.1 host run). Source closure, the component passes and the installed passes do not replace the unproven items. The README gained a 2.6.1 evidence bullet.

- Reconciled the architecture documents with the implemented per-version host profiles (runtime commit `f37733f`, [ADR-012](/docs/architecture/decisions/adr-012-opencode-host-compatibility-profiles.md)); documentation only, no runtime change, no accepted decision changed. The constant `QUALIFIED_OPENCODE_HOST` no longer exists, so [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md) ("Host version", the journal host gate), [ADR-007](/docs/architecture/decisions/adr-007-retained-session-journal-and-entry-evidence.md) (family links, route steps, test 20) and the [OpenCode 2.5.1 adoption candidate](/docs/architecture/qualification/opencode-2.5.1.md) (current-policy note, policy, version sources, runtime gates, fixture) now describe the gate as the `dashboard-family`, `semantic-native-read` and `request-local-routing` capabilities of the profile of the exact reported version. The original single-host wording is kept as marked history. Also replaced the fragment link to BR-011 in ADR-012's authority paragraph with a plain document link and cited the integrated commit `e51bb68` (identical tree to the cited `39d0191`), as the Action instructed (a plain document link, not a heading fragment); the other BR-011 fragment links in the requirements indexes and logs are outside this change. Not reconciled here and still describing the earlier state: ADR-012's own status ("Not implemented") and its "Implementation outline", [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md)'s pointer notes, and the [OpenCode 2.6.1 compatibility profile](/docs/architecture/qualification/opencode-2.6.1.md) status ("no 2.6.1 profile exists in code"); their owners decide those status changes.

- Reopened G2 of [the OpenCode 2.6.1 dashboard profile](/docs/architecture/qualification/opencode-2.6.1.md) after reviewer concern `c330fcba` and assessment `24c68ee1`: the hook shape stays closed by source, but G2 now needs component obligations C1–C7. Added a producer-to-event map from `a16cfc23`. Synthetic wake and subagent-join delivery emit no tool-hook event (settled as absences). Depth 2, `wait`, cross-Session tools and the Code Mode nesting, error, refusal and resume paths each map to typed `execute.before`/`execute.after` events with a test obligation. C1 replaces the message-only error double with the SDK's tagged `Tool.Error` and the adapter's `info`. [ADR-012](/docs/architecture/decisions/adr-012-opencode-host-compatibility-profiles.md) points to the map. No code changed.

- Closed G1–G3 for [the OpenCode 2.6.1 dashboard profile](/docs/architecture/qualification/opencode-2.6.1.md) by source (report `b9524c53`, both tags) and added a source closure addendum to [ADR-012](/docs/architecture/decisions/adr-012-opencode-host-compatibility-profiles.md) on `463fd412` (second revision approved for design and bounded implementation by Critic QA `585f5557`). G1: unchanged list and get fields and paging; the new `SessionNotFoundError` fails closed through Loom's catch-all admission. G2: witness hooks unchanged. G3: at both tags `LocationLifecycle.shutdown` runs before plugin cleanup, Loom latches placement first, and the global database closes last; ADR-011's stop gate holds, and the 2.6.1 W3.6 normal stop stays required. The required installed proof is bounded to the granted dashboard capabilities with no waiver. Path policy, the upstream runtime-name launch rule and build review are recorded as separate rules. Remaining hard stops are listed. No code changed.

- Revised [ADR-012](/docs/architecture/decisions/adr-012-opencode-host-compatibility-profiles.md) to its second revision after Critic QA `a9590c22` (concern `c123d556`). The first revision found the database among held file names and accepted an `opencode-beta.db` the beta channel cannot produce; it also treated build-time version and channel labels as proof of code and engine. Now each exact-version profile lists reviewed builds by executable digest with package provenance, channel and engine evidence; R is derived exactly from the verified build's channel by the host's rule (`database-path.ts:4–13`, identical at `v2.5.1` and `v2.6.1`) and ADR-011's lstat, descriptor and lock proof is unchanged; the first `/proc/self/cmdline` element is ignored. 2.6.1 (`a16cfc23`, npm `@opencode/cli-linux-x64@2.6.1`, digest `25c545e4…`, H0 `b6fc144e`) is profiled for the dashboard only; semantic native read and request-local routing stay 2.5.1-only; SDK 2.4.2 kept. Satisfies the BR-011 "OpenCode compatibility" amendment `39d01911`. P-1 stays pending with no broadening. [The 2.6.1 profile record](/docs/architecture/qualification/opencode-2.6.1.md) now holds the A1–A10 settlement (78 migrations, none altering `session_v2`) and the remaining gaps G1–G3. ADR-011, ADR-005, the 2.5.1 report and the indexes were aligned. No code changed.

- Proposed [ADR-012](/docs/architecture/decisions/adr-012-opencode-host-compatibility-profiles.md) on the user's approval to support OpenCode 2.6.1 and replace the single executable hash, and the user's requirement that no installation path be required. The serving process is judged by exact per-version compatibility profiles (reported version, running `Bun.version`/`Bun.revision` and SQLite, launch arguments after the program name, P1 configuration, the single file in the host's data directory that it holds with SQLite WAL locks, and the profile's migration inventory and `session_v2` columns), so 2.5.1 and 2.6.1 can be supported together and the build channel no longer fixes the database name. Unknown versions, engines and launch modes, overrides and ambiguous bindings fail closed; product decision P-1 (admitting a version without a profile) is open with exact profiles recommended. Added [the OpenCode 2.6.1 compatibility profile](/docs/architecture/qualification/opencode-2.6.1.md) (unproven: observed digest refusal `8e19790d`, baseline `1a124fac`; source-comparison items A1–A11 pending). Pointer notes in [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md) (status, section 1 item 2, section 2, section 4 step 4, section 8, "Reconsider if"), [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md) "Host version" and [the 2.5.1 adoption candidate](/docs/architecture/qualification/opencode-2.5.1.md) policy. No code changed; ADR-011's guarantees and the implemented 2.5.1 behavior are unchanged.

## 2026-12-17

- Settled the owner-question status of [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md) per record `1b97b43a`: O1 chose `opencode --standalone`; O2 and O3 stand by existing authority (ADR-006 unchanged; only the ADR-005 and ADR-007 original-occurrence witness exception `8ae14312` remains on an admission failure, with no title, retained content or new grant); O4 was authorized solely for an isolated, disposable foreground refusal test. The README, decisions index and ADR no longer call O3 or O4 open. The ADR separates these permissions from test results: the foreground refusal is now recorded as observed (`e5235788`, `unsupported-launch` before any placement read; refusal case only, not a supported mode), and the remaining qualification items stay listed under "Still unproven or open". The "Evidence to date" table, the foreground bullet of Confirmation W2 and the driver D references follow. No guarantee changed.

- Corrected three statements in [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md) after reviewer concern `87caac5b` and assessment `c0aae1b7`: the engine probe (section 1 item 3 and W0) is observed, not pending, because the reader's own in-host `sqlite_version()` read 3.53.4 in the W3 run `0f574c37`; the "still unproven" list no longer says the service was not run, since the default-path service refusal ran (`6cfc7dbe`) while a service with an absolute `OPENCODE_DB`, P2 and overrides were not; and the "Price" paragraph and O1 now separate designed P2 from what the candidate implements (P1 only, every service launch refused), so option (a) is not advice for this candidate. O1 is recorded as decided in favor of `opencode --standalone` as confirmed by the user and reported by the dispatcher; no service is enabled and no configuration changes. The README and decisions index follow. Foreground `serve` (O4), the red native gate, W3 as one continuous run, route-level retention and ARS-022 browse-only state remain unproven as before. No guarantee changed.

- Corrected the status of [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md) to the reviewed evidence for the release candidate `rc/startup-test-adr011-e3d57090` (base `a281948`, startup-test isolation `9de4bc8`, ADR-011 `23026cb` on `813d7e9`; runtime source byte-identical to `4e86c19`). The README and the ADR now state the exact support: P1 only (Linux x86_64, stock 2.5.1, `serve --stdio` with the default path, which stock `--standalone` starts and which the qualification runs used), with the background service, data-path overrides, other executables and other hosts unsupported and default foreground `serve` unproven. A new "Evidence to date" lists the reviewed records and their limits: W2 service refusal `6cfc7dbe` and 2.6.0 refusal `b33753fc`, W3 `0f574c37`, W4 `c8768b9a`, W5 `5925cdb2`, W6 route cells (map `730478d2`, follow-up `79204f84`: controlled fault injection for six unavailable-verdict branches, unmodified installed O3; no overall W6 verdict), W7 upgrade `7dc804b3` and fixtures `ddb7ae69`, W8 reader cost `74b0b6bf`; the earlier "not implemented", "unintegrated" and "fakes only" statements and the README's unsupported label for `--standalone` were removed as inaccurate. The candidate is not activated and no activation is promised. No guarantee or open owner question changed.

- Clarified two route facts after review `527e5c74` and concern `57b9d056` on `d685122e`, in [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md) section 7 and [ARS-022](/docs/architecture/spec/ars-022-session-title-identity.md) section 4: a catalog row's title is the record of the native page whose placement snapshot admitted it (an earlier page that refused the same Session never supplies it), and a native page with nothing left to place makes no snapshot but is unavailable, not an empty list, when the source is unbound, latched or disposed. No guarantee weakened; fake-reader tests only.

- Recorded the isolated route composition of [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md) in a new "Implementation status" section: the section 6 judgement and every route row of section 7 are composed behind a required placement dependency on the managed work branch `w6w7-route-composition-e3d57090` (reader candidate `1d199c5` unchanged, this decision at `21e5de8`), tested against fake readers and fake verdicts only. Listed the five choices the decision did not fix and what stays unproven (W6 on a real host, W7 at runtime, W8 not run). Updated the pointer notes in ADR-003, ADR-004 and ADR-007 from "not implemented" to "isolated, unintegrated, not activated". No requirement, guarantee or open owner question changed.

- Bounded W6 and W2 evidence in [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md): routes receive an unavailable verdict without a reason, so each route branch is proven once by any cause; natural evidence is required where a natural cause reaches the branch (catalog at startup) and controlled qualification-seam evidence, labelled as such, where only a failure after admission does; a per-branch evidence map for candidate `4e86c19a` lists what assessments `dc353e5e`, `d8d7eebb` and `7968d00f` showed and what is still not shown. W2 records the native service refusal of `6cfc7dbe` as `unsupported-launch` (P1-only candidate) and finds no credential-free stock workflow for the foreground case, which stays under O4. No requirement relaxed.

- Assigned evidence classes to W2 and W7 in [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md): a stock 2.5.1 host applies all migrations, so missing or newer migrations, changed column types, older `time_updated`, replaced files and `R-journal` are proven on real SQLite fixtures built from scratch on the pinned engine with a holder connection (cases K1–K12), never by editing native files; the native items remaining are service with P1, default foreground (owner question O4), an unqualified genuine artifact in place of a modified one, the positive schema reads, and a stock 2.4.2 to 2.5.1 upgrade of disposable data. W6 cites user answer `8ae14312` for O3. Fixture evidence never stands in for a native item.

- Separated the stdio P1 normal-stop outcome from the launch driver in [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md) after runs `74fcecd9` and `8e6f5ddd`: the required outcome is an end-of-input stop with no signal, shown by the host's own wait status, the absence of `shutdown started` and the deadline messages on its captured standard error, the plugin dispose marker and disappearance; driver S uses the stock standalone CLI with the runner as child subreaper, `OPENCODE_PRINT_LOGS=1` and `SIGKILL` to the CLI only, with session, terminal and positive-control preconditions; driver D (runner-minted password and one activation request) is optional owner question O4. Earlier runs are not passes. No gate weakened.

- Clarified W3 in [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md) after run `2589f91f` (concern `d4c6ca20`) and candidate `63a62a1` (concern `ce154c42`): the descriptor criterion is split into a database-descriptor gate applied at every sample and a whole-process gate applied only in counted quiet windows (at least 100 checks; blocked if unattainable); a stable two-host baseline and run order precede the first check; the normal stdio P1 stop is closing the host's standard input, evidenced by exit code 0, no teardown-deadline message and the plugin dispose marker; an unreadable or lower post-close descriptor count latches as `release-unverifiable`; W3.8(b) suppresses the reader's `ROLLBACK` in the test seam only and must prove the transaction was open at close. No guarantee weakened.

- Clarified close semantics and W3.8 in [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md) after concern `a8499a18` on candidate `4f0ca8a`: in Bun `38afee6c`, `close(true)` finalizes every tracked statement and falls back to `sqlite3_close_v2` on `SQLITE_BUSY` while reporting success, so an unfinalized statement does not make the close fail; release is decided by a new post-close count of R-wal and R-shm descriptors (`close-residue`, latched) and by external observation, not by return values; W3.8 now runs a throwing statement, a real unfinalized-statement cleanup and a simulated close refusal as separate cases, with explicit latch expectations and stop conditions. No guarantee weakened.

- Aligned W3 in [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md) with assessment `313fc9cc`: the engine probe runs once at owner setup, and a per-read order (gate, section 3 proof, then open) makes "opens nothing" exact; W3.3 shows persistent descriptors' access mode through `/proc/<pid>/fdinfo` and transient opens through directory `inotify` open and close events; W3.8 requires observed clean state after real faults, with a recovery close the latch does not replace; observed versus source-only evidence is listed. No guarantee changed.

- Clarified the P1 reader contract in [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md) for candidate `923bf6d` (concern `f8ac8bf0`): `sqlite_version()` runs on a separate in-process `:memory:` connection, which is authoritative because Linux Bun links one SQLite statically; the SQL allowlist and the five environment variables are listed completely, with empty values refused; the post-close proof repeats all of section 3 and a changed host lock row latches; the latch set adds the engine-contract failures; `/proc/locks` must report the same device as `stat`. No guarantee changed.

- Clarified the W3 observation boundary in [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md): while hosts run, the external observer opens no database file and uses only `/proc/<pid>/fd` (descriptors), the system-wide `/proc/locks` (locks), `stat` and a directory `inotify` watch; W3.4's byte comparison during the run is replaced by paused control and check windows with no write events and unchanged inode, size, `mtime` and `ctime`; byte integrity stays after stop. No guarantee changed.

- Corrected [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md) after Critic QA `d17a451a` (concern `0b233678`): `PERSIST_WAL` is set and queried through an 8-byte `Int32Array` (Bun rejects shorter buffers), and both calls must return `SQLITE_OK` with a read-back of `1`; W2's replacement refusal is marked unexercised; the timestamp check is limited to placement at acquisition (titles are not made current); the shared-lock, negative journal-size and initialized-database premises, deterministic finalization on every error path with a lifetime latch, and a stop gate are explicit; W3 gains a pre-workload version and binding gate, an outside-the-host observer and fault injection. No code or database access.

- Revised [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md) after reviewer concern `d735cc88` and prerequisite result `a2a0cf90`: section 5 now separates the main descriptor (read-only, deferred while locks are held, reused) from the WAL descriptor (no-lock, closed at once, no POSIX lock to lose) and the `-shm` (not opened); database writes are excluded by the read-only descriptor, WAL and `-shm` deletion by `SQLITE_FCNTL_PERSIST_WAL`, and sidecar creation by a cited lock-ordering invariant, not by detection. Service mode is supported with an absolute `OPENCODE_DB` (read from the post-merge process environment, no configuration read); the default-path service stays an owner question (O1). W3 is go on a disposable stock harness. No code or database access.

- Revised [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md) after Critic QA `913b24a9` (concern `54a562c8`): the database is no longer found by name among open files but derived by the stock 2.5.1 resolution rule for `serve --stdio` with the default path, then required to be held by a live WAL connection (descriptors and `/proc/locks`); lock, write and sidecar effects cite SQLite 3.53.4 source; eligibility is judged at read-snapshot acquisition with no historical claim; every dashboard route's coverage is stated; owner questions O1 (service mode unsupported), O2 (ADR-006 issued-handle content) and O3 (witness fallback versus `47e370ca`) are open; no automatic helper fallback; one synthetic qualification Q-W1. No code or database access.

- Added [ADR-011](/docs/architecture/decisions/adr-011-database-workspace-admission.md) on the operator's decision `47e370ca`: dashboard admission reads a Session's workspace placement from the serving OpenCode process's own database (read-only, four columns, one synchronous snapshot, bound through the files the process holds open), with exact eventual consistency, a Linux/2.5.1 envelope and fail-closed outcomes; decisive qualification Q-W1 defined. Pointer notes added to [ADR-003](/docs/architecture/decisions/adr-003-session-catalog-and-content-authority.md), [ADR-004](/docs/architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md) and [ADR-007](/docs/architecture/decisions/adr-007-retained-session-journal-and-entry-evidence.md); the ADR-009 correction is listed for when that branch integrates. No code, database access or qualification run.

- Reworked the ARS-022 rail evidence after the targeted review `1446b7ad`: the rail is fitted to the room the window actually has for it as the masthead, the window and the scroll change (a fixed 66 px offset failed for a taller masthead), and the evidence lists the measured masthead heights and sizes and states that the text-size and spacing settings are synthetic. No contract change.

- Corrected the ARS-022 rail evidence after the targeted review `77c9fc40`: the sticky rail is now no taller than the window below the header, and the late-title proof for a focused rail row (its cue and focus ring included) is stated for the measured row counts and window sizes only. No contract change.

- Corrected the ARS-022 conformance evidence again after the targeted review `f8c71d2e`: the subject-unavailable reply is a null observation, not neutral (HTTP 500, transport failure and malformed bodies are the neutral cases tested), and the late-reflow claims are limited to the cases measured after the whole reply, now including a modest title with the records at 320 px and a focused rail link at 1280 px. No contract change.

- Corrected the conformance evidence in [ARS-022](/docs/architecture/spec/ars-022-session-title-identity.md) after the independent review `256f2445`: the abandoned-navigation reversal on the entry route is proved, the records route can be the newer request on a return, and what is proved is now listed apart from what is not. The build gained request correlation before a title is observed, focus and reading-place anchoring for a late title, and exact title spacing; no contract change.

- Recorded the local build of [ADR-010](/docs/architecture/decisions/adr-010-exact-native-session-titles.md) and [ARS-022](/docs/architecture/spec/ars-022-session-title-identity.md) in their status lines and in the ARS-022 conformance section: the owner names each Session from its admitting record and the page orders title observations by request number, with the fake-host owner tests, the page tests and a fixture Chrome run done and the installed proof and independent review still owed. No contract change.

- Corrected the DS-004 dependency of [ADR-010](/docs/architecture/decisions/adr-010-exact-native-session-titles.md) when the title-only commits were composed: it now names the title-only DS-004 amendment (`5b71c61`, `2dfbb6f`, branch `design/titles-b-e3d57090`) instead of the pending family and descendant amendment `3fec1958`, which is not a dependency of Titles B. No wire shape, rule or conformance obligation changed.

- Revised [ADR-010](/docs/architecture/decisions/adr-010-exact-native-session-titles.md) and [ARS-022](/docs/architecture/spec/ars-022-session-title-identity.md) after Critic QA `b86db0a8` (concern `75a2b3dc`). The page now keeps one title state per Session handle, replaced only by an observation from a later-sent request (an unavailable answer about that Session on a route that admits it counts as `null`; a floor covers dropped states), so out-of-order completions across routes cannot revive a title after `null`, unavailable or rename; mounted names and named returns follow that state; discriminating reversed-completion tests are specified. Rules that keep native IDs and paths off the site are stated as field-provenance rules; text inside an exact title is released under `caeaf386` without detection or redaction, and General confirms the "no raw identifiers" reading before activation. Label removal is limited to Session labels (question choice labels unchanged). The persistence guarantee is limited to application-controlled destinations; browser-owned retention is not claimed. Matching wording in [ADR-004](/docs/architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md) (owner confirmation) and [ARD-021](/docs/architecture/design/ard-021-paired-local-session-discovery.md).
- Added [ADR-010](/docs/architecture/decisions/adr-010-exact-native-session-titles.md) and [ARS-022](/docs/architecture/spec/ars-022-session-title-identity.md) on the user's Titles B decision (`caeaf386`), which supersedes the interim narrow title contract (`d827effe`) for individually eligible Sessions. A Session is now named by its exact current OpenCode title, read from the native record that admitted it in the same request, or **Title unavailable**; titles that fail fixed checks (1–512 UTF-16 units, well formed, no control or line/paragraph separators, a visible character) are withheld, never rewritten; identity is the handle alone; no title in Loom state, logs, handles, the address, `history.state` or `document.title`. The `this-instance` journal and the Plans routes carry no title. No source-recognizable independent restriction exists today; none is inferred from title text. Not implemented.
- Narrowly amended the documents that defined the neutral label: [ADR-003](/docs/architecture/decisions/adr-003-session-catalog-and-content-authority.md) (catalog identity rule), [ADR-004](/docs/architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md) (amendment note, representation table, provider contract, owner and page rules, owner confirmation), [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md) §B (field table, family-link label, never-sent list, example wire), [ADR-006](/docs/architecture/decisions/adr-006-session-action-associations-and-plans.md) (Plans `session` is handle only), [ADR-007](/docs/architecture/decisions/adr-007-retained-session-journal-and-entry-evidence.md) (example wire, page names), [ARS-020](/docs/architecture/spec/ars-020-session-skill-load-statistics.md) (member identity) and [ARD-021](/docs/architecture/design/ard-021-paired-local-session-discovery.md) (identity and persistence rules). Each keeps what first shipped as history beside the new rule.

## 2026-12-16

- Removed review-pending wording from [ARS-020](/docs/architecture/spec/ars-020-session-skill-load-statistics.md)'s status and limits and from the [ADR-007](/docs/architecture/decisions/adr-007-retained-session-journal-and-entry-evidence.md) slice row (status that belongs to the work record, not to lasting specifications); the local-versus-installed distinction is kept. No wire shape, rule or conformance case changed.

- Reconciled [ARS-020](/docs/architecture/spec/ars-020-session-skill-load-statistics.md) and the [ADR-007](/docs/architecture/decisions/adr-007-retained-session-journal-and-entry-evidence.md) slice-table row with the page that now shows the counts: the specification's status records that the correction passed its independent recheck and that the page is built locally and not independently reviewed; its seam example now includes the owner's synchronous `issue` callback (the advisory in the recheck); and it says why the page shows no total over the Sessions. No wire shape, rule or conformance case changed.

- Corrected [ARS-020](/docs/architecture/spec/ars-020-session-skill-load-statistics.md) after independent review: a child is given its handle only after the selected Session and that child are found eligible in the same snapshot (so an omitted child takes no handle slot or label number, and a child that cannot be given a handle spends no budget), and a skill group is keyed by the Action and task the row recorded, so work whose Action cannot be shown no longer folds into one group. Nothing is added to the wire and no accepted decision changed. Review verdicts stay in the Loom Action.

- Added the proposed [ARS-020](/docs/architecture/spec/ars-020-session-skill-load-statistics.md) (Session skill-load statistics) and its row in the [ADR-007](/docs/architecture/decisions/adr-007-retained-session-journal-and-entry-evidence.md) slice table: one owner-only projection and one read route that count recorded tool calls and successful native skill loads for a Session and its eligible direct children, from existing retained rows only. The Architect's contract called it ARS-019, a number [ARS-019](/docs/architecture/spec/ars-019-independent-permission-admission.md) already holds. A local backend exists; independent review, installed proof, the page and activation are open. No accepted decision changed and no requirement was waived.

- Reconciled the status of the retained Session journal after the independent controlled installed review (E2E-003, assessment `8b81450e`, candidate `92e702e`) in [ADR-007](/docs/architecture/decisions/adr-007-retained-session-journal-and-entry-evidence.md) (status, "Implementation status", its Confirmation note and its change list), [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md), [ADR-006](/docs/architecture/decisions/adr-006-session-action-associations-and-plans.md) (Part B task links), [ADR-004](/docs/architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md) ("Ordinary history" row), [ADR-008](/docs/architecture/decisions/adr-008-assignment-prompt-launch-and-return-sources.md) (the fixed passage was seen in the controlled run) and the decisions index: the retained journal, entry details and task links passed the controlled run, are integrated into the local integration line and are not activated. Still open: genuine-work acceptance (M4), QS-006 and load capacity, a full WCAG and assistive-technology review, other hosts, inspecting a call's input or result, and following an assignment into child evidence. No accepted decision changed and no requirement was waived. Review verdicts and evidence stay in the Loom Action.

- Reconciled the architecture documents with the assembled local candidate of the retained Session journal ([ADR-007](/docs/architecture/decisions/adr-007-retained-session-journal-and-entry-evidence.md), static contract `f3d9380`): ADR-007 is now accepted for implementation and records its "Implementation status" (the retained journal, entry route, typed links and task links are built; installed proof E2E-003 is pending; the repository gate has not run on the assembled candidate; not activated; a measured long-journal cost is recorded as advisory with no optimization). Applied the changes ADR-007 listed: [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md) (status, "Fields" and "Route" notes, the 1,000-page cap superseded), [ADR-006](/docs/architecture/decisions/adr-006-session-action-associations-and-plans.md) (Part B realized by ADR-007, its "Limit" and live-only restriction resolved, implementation status), [ADR-004](/docs/architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md) ("Ordinary history" row) and [ADR-008](/docs/architecture/decisions/adr-008-assignment-prompt-launch-and-return-sources.md) (the fixed passage is on the assembled local page, not an installed one), and added ADR-007 to the decisions index. No accepted decision changed and no requirement was waived: inspecting a call's input or result and following an assignment into child evidence stay unmet. Review verdicts and evidence stay in the Loom Action.

- Reconciled the status of the Plan view after the independent controlled installed review (E2E-002, assessment `f0eddd16`, candidate `8a19251`) in [ADR-006](/docs/architecture/decisions/adr-006-session-action-associations-and-plans.md) (status, "Implementation status" and its limits), the Plans row of [ADR-004](/docs/architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md) and the decisions index: the Plan view passed the controlled run and is not activated; genuine-work acceptance (M4), task links (Part B) and assistive-technology review stay open. Review progress is not carried in these documents.

- Corrected [ADR-006](/docs/architecture/decisions/adr-006-session-action-associations-and-plans.md) after the installed review of the Plan view: its "Satisfies" no longer says BR-010 is satisfied (the decision is implemented; the controlled installed run and BR-010's genuine-work acceptance at M4 are distinct and neither is claimed), its Confirmation separates the controlled installed checks from the genuine-work checks without dropping any obligation, and "Implementation status" records the corrected page behavior (task details restored per revision on Back; report times labelled as recorded by Loom). Verdicts and evidence stay in the Loom Action.

- Added [ADR-006](/docs/architecture/decisions/adr-006-session-action-associations-and-plans.md) to the decisions index and recorded its "Implementation status": the projection and routes (t2-2) passed independent review at `45907cd`, the page (t2-3) is built on it, and neither is installed-verified or activated; task links (Part B) are not built. The Plans row of [ADR-004](/docs/architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md)'s eligibility table now points to ADR-006, and its "Changes to other documents" section lists what was applied.

- Recorded [ADR-008](/docs/architecture/decisions/adr-008-assignment-prompt-launch-and-return-sources.md), accepted for the static unavailable disposition only: the dispatch prompt, the launch receipt and the subagent return are unavailable on the local site and no assignment binding is claimed. This is the corrected revision (commit `49ecb490`, blob `8d4bec76`); it withdraws the in-memory "Started Session N" choice of the earlier proposal (`96439cc`), and no user choice is offered. It passed the targeted critic reconciliation (QA `0a892887`), static only; no installed host was observed. Added a pointer in [ADR-003](/docs/architecture/decisions/adr-003-session-catalog-and-content-authority.md) and the decisions index entry. Nothing is built: the fixed coverage passage is proposed wording for the page's next change and is not on the page. BR-010's "follow a native assignment into child evidence" and "inspect an original and return", and the M4 assignment drill-down as written, stay unmet; no requirement was changed or waived. [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md) is unchanged and ADR-007 is cited by name only. No runtime change.

- Reconciled the status of M1 in [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md) (status, Decision, BR-010 line, "Implementation status (§B)", milestone table), [ADR-004](/docs/architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md), [ARD-021](/docs/architecture/design/ard-021-paired-local-session-discovery.md) and the decisions index: the §B journal passed the independent installed review E2E-001 (assessment `46c372b5`, candidate `4dd1c93`, runtime `f99d6ab`) within the recorded limits and is integrated into the local integration line, unpushed and not activated. M1 is the first journal only; Plan view, evidence drill-down and genuine-work acceptance remain. No accepted decision changed and no runtime file was touched.

- Recorded in [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md) the fourth correction after the third installed review (assessment `03b0dfee`): the invoking link is focused only on a genuine return from the journal it opened, decided by the traversal (the child's entry records which entry opened it), so a later ordinary Back and Forward keeps the reader's place. Page-only; no accepted decision changed.

- Recorded in [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md) the third correction after the second installed review (assessment `5d937354`): the return boundary now includes how many entries of the last recorded time were read (an equal-time group can be split across pages), the reading position is saved and restored separately from focus on Back, Forward and named return, and the cost wording of the second correction is made precise. Page-only; the wire, projection and eligibility are unchanged and no accepted decision changed.

- Recorded in [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md) the second correction after the installed follow-up review (assessment `e80b8fa8`): a continuation now carries an identity of the whole range already read and is honoured only while that range, tie qualifications included, is unchanged (otherwise the owner's one unavailable answer and the changed-view recovery), and Back or a named return re-read the range read before. Updated the projection description and removed the "not replayed after Back" limit. The wire is unchanged; no accepted decision changed.

- Recorded in the "Implementation status (§B)" of [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md) the correction (commit `873b188`) after the first independent review (E2E-001 FAIL `ed145212`): a link now needs the linked Session's own journal to verify, over every admitted row, in the synchronous release block, and the projection orders and pages by recorded time with ties flagged and kept together. Aligned the projection description, the "not yet implemented" sentence in the Decision, and the wire notes (unchanged). No accepted decision changed; whether the tie qualification should become an explicit wire field is left to the architect and General.

## 2026-12-15

- Explained how [compact continuation](/docs/architecture/design/ard-004-context-relevance.md#compact-output) preserves whole criteria and points back to the selected Task's Plan revision.

- Added an "Implementation status (§B)" section to [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md) and updated its status, "Standing", "Host version" (family links read and released only on the exact qualified host, `ctx.app.version === QUALIFIED_OPENCODE_HOST`), BR-010 line and milestone-table row: §B is implemented locally in runtime commit `596dbcf` (gated `POST /catalog/session/timeline`, journal page, shared handle table), with independent review and installed confirmation pending. Updated the matching rows in [ADR-004](/docs/architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md) and [ARD-021](/docs/architecture/design/ard-021-paired-local-session-discovery.md) and the ADR-005 entry in the [decisions index](/docs/architecture/decisions/index.md). No accepted decision changed.

- Recorded the accepted release contract (§B) in [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md) after the user chose A1 (answer `d5148b03`: show the configured agent ID from the witnessed row when it is a simple identifier, otherwise `Agent`) and B1 (answer `6f9cb905`: neutral Parent/Child Session links between independently eligible journals, forks excluded, family only). Specifies the fields, the family-link rule based on OpenCode's creation-time `parentID`, the hold-through-send block, the route and its confirmation. Corrects proposal `6925ce65`: at OpenCode 2.5.1 a fork is stored without a parent. Retitled ADR-005 and updated [ADR-004](/docs/architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md), [ARD-021](/docs/architecture/design/ard-021-paired-local-session-discovery.md) and the decisions index. Not implemented; no code change.

- Recorded the user's occurrence-bound eligibility rule (answer `8ae14312`) in [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md): facts the serving instance has already witnessed stay eligible at the Location where they were recorded for that instance's life, even after the Session moves, is archived, renamed or deleted; no post-move facts, backfill or restart persistence. Added the table of release checks that are now synchronous and marked the release-fence blocker settled. Vocabulary and child relations still block; no release is authorized. Updated [ADR-004](/docs/architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md), [ARD-021](/docs/architecture/design/ard-021-paired-local-session-discovery.md) and the decisions index to match. No code change.

- Updated the "Implementation status" of [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md) and its index entry for the exact runtime `91224f7` (adds the native skill content shape), the passed installed review of the default selector, and the changed-runtime repository gate. Marked the installed per-route proof passed for the default selector and idle moves only. The decision text and the blocked positive release are unchanged.

- Added an "Implementation status" section to [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md) and updated its index entry: the private witness and projection are implemented in local commits `8409a1f` and `9bb4c4b`, independently reviewed and gated, not integrated or installed. Records how the throw rule, bounded classification and whole-prefix kind check were realized. The decision, the closed positive release and the installed per-route proof are unchanged.

- Recorded [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md): the serving instance privately witnesses ledger rows it committed for the same Session as a host event delivered through its own Location (exact original sequence, encoded-bytes digest, outermost commit or rollback, physical Store incarnation; invalidate on uncertainty) and projects them into closed owner facts. Positive release on the local site is proposed only and not authorized: it needs an approved field vocabulary, a basis for child relations and a release fence that holds through the synchronous handoff. The installed timeline milestone stays open. This replaces earlier versions (`32d9d50`, `d502758`) that released names, links and text without a positive basis. Updated [ADR-004](/docs/architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md) and [ARD-021](/docs/architecture/design/ard-021-paired-local-session-discovery.md) to point to it. No code change.

- Recorded [ADR-003](/docs/architecture/decisions/adr-003-session-catalog-and-content-authority.md) (inventory versus content authority) and [ADR-004](/docs/architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md): the local site serves the neutral Session catalog of the instance that won the bind, with no pairing. Pairing was withdrawn by the operator, so [ARD-021](/docs/architecture/design/ard-021-paired-local-session-discovery.md) no longer describes it (file name kept). The catalog slice is implemented; installed proof is pending and no history content is released.

- Recorded the passed independent installed review of the neutral catalog at `bf51efc` in [ADR-004](/docs/architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md) and [ARD-021](/docs/architecture/design/ard-021-paired-local-session-discovery.md), replacing “installed proof pending” in the previous entry for this slice. The proof covers the single-owner catalog only and carries the multi-process, occupant and cross-site checks from an earlier run. Corrected ADR-004's account of the earlier test misses: stripped styles hid only the narrow-width defect; the Back to Sessions defect needed a move between Sessions that the old test never made with that control. No requirement or runtime change.

## 2026-12-13

- Added [managed scratch and work](/docs/architecture/design/ard-020-managed-workspaces.md): stable owned paths, logical retention, separate holders/owners, transactional lifecycle observations, explicit disposition and non-destructive recovery. Reconciled the current [implementation boundary](/docs/architecture/design/ard-001-implementation-boundaries.md) and [tool discovery contract](/docs/architecture/spec/ars-013-tool-discovery.md). Historical installed-host evidence remains unchanged; the new capability requires separate installed qualification.

## 2026-12-12

- Corrected the next-iteration host instruction in [ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) to the integrated 2.5.1 host and separate 2.4.2 SDK, retaining historical evidence limits and outstanding qualification.

- Qualified the 2.4.2 historical host statements in ARS-017/018 against the integrated 2.5.1 host gate and separate 2.4.2 SDK; no new semantic-path qualification.

- Clarified [ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) proposed selected-insufficient and unknown-applicability boundaries; no runtime or host qualification. Targeted re-review pending.

- Corrected hosted artifact and runner-local audit wording in the [native review qualification](/docs/architecture/qualification/native-review-qualification.md).

## 2026-12-11

- Corrected [ARS-013](/docs/architecture/spec/ars-013-tool-discovery.md) catalog limits and packaged registration versus authorization, and clarified historical source pins, receipt-label scope and the bounded T04 observation in the [2.5.1 candidate](/docs/architecture/qualification/opencode-2.5.1.md). No historical source was requalified.
- Added the [OpenCode 2.5.1 adoption candidate](/docs/architecture/qualification/opencode-2.5.1.md): a local, unmerged candidate that moves the single qualified host to 2.5.1, keeps SDK `@opencode/plugin@2.4.2` and separates host and SDK identities. Installed qualification is pending. The 2.4.2 records remain history.
- Reconciled [ARS-013](/docs/architecture/spec/ars-013-tool-discovery.md) with actual registration: fifteen tools, including `loom_dispatch`, instead of fourteen. Also recorded that on the 2.5.x Code Mode catalog the inline budget is 0, so the namespace shows `loom (15 tools, none shown)` and discovery relies on `search`.

## 2026-12-10

- Added a PF6 status update to the [E03 agent-half record](/docs/architecture/qualification/e03-agent-half-record.md): over-reservation confirmed on the registered reproduction and corrected in `8409b96` (PR #289; exact inspections reserve 3 slots), not shown to explain every E03 refusal or the observed handle invalidation, with the regression's scope and limits. CI on the integrated revision and F11 remain open; the "narrower request" hint and the indistinguishable refusal code remain open product items. E03 evidence unchanged.

## 2026-12-09

- Added the [E03 agent-half record](/docs/architecture/qualification/e03-agent-half-record.md): a scripted-producer fixture with a real consumer on production `69ee949`, blinded two-scorer adjudication (41 items: 35 C, 6 P, 0 X), agent half UNPROVEN, not FAIL, no comparative claim, product findings PF1–PF7 for separate assessment. E03 is not accepted; human and accessibility witnesses and CI `partial` coverage remain open; the legacy arm will not be run for E03. No production, requirement or policy change.

## 2026-12-08

- Scoped the [E01 record](/docs/architecture/qualification/e01-property-disposition.md)'s revocation and stale-reference statements to the denied resources actually used (a view-only deny of B's history view plus the exact external deny), and recorded that record-level exact-pin access after that deny was not tested in E01 and was observed available in E03 step 0.
- Added a sentence to the integration section of the [E01 record](/docs/architecture/qualification/e01-property-disposition.md) disclosing that the correction PR later added a zero-permission-decision derivation of a run's latest completed attempt (SC-003, DS-002), which leaves E01 request counts and the E01 test file unchanged; it is outside the E01 evidence and this closure, requalification was not requested, and the record also states that the correction PR tree no longer equals the evidence tree and that the earlier identical-tree statements describe the state at closure. Disclosed in ARS-016 §5 step 3, ARS-017, ARS-018 and the architecture log on the correction PR.
- Updated the [E01 record](/docs/architecture/qualification/e01-property-disposition.md) to state that the correction PR head is a rewrite of the verified `3b9e8f5e` with an identical tree; evidence identities are unchanged.
- Added the strict typecheck of the E01 noninterference test file as a non-blocking test-maintenance follow-up and corrected the identity and typecheck statements in the [E01 record](/docs/architecture/qualification/e01-property-disposition.md) after pre-publication review.
- Added an integration note to the [E01 record](/docs/architecture/qualification/e01-property-disposition.md) (section "Integration into `main`"): the production correction, the noninterference regression tests and this record integrate through separate draft PRs; integrated commit identities may differ from the evidence identities; integration CI is not qualification evidence. Labelled the T04 runner terminal-case check as a non-blocking maintenance follow-up.
- Closed bounded E01 by maintainer decision: the [E01 final qualification record](/docs/architecture/qualification/e01-property-disposition.md) now records the five-property method, evidence on local candidate `e1e490bb` (installed R3 pair, offline noninterference, and the installed T04 run at pack `7320012b…` with independent review PASS for the grouped, terminal-rejection, cancellation and capacity witnesses at the controlled product/native boundary) and its limitations, and an [ARS-017 §7](/docs/architecture/spec/ars-017-semantic-engineering-access.md) annotation keeps the accepted three-axis departure from A1's "actual installed" wording. Full A1 conformance is not claimed (H2 clause open, three-axis departure, C02 M02 host-level no-retry/fallback not tested, pending-assertion settlement a recorded host limitation). Still open: H2 300-Session selectively denied qualification, the T04 runner terminal-case check follow-up (non-blocking), the targeted E02 recheck, and E03. No requirement, production or policy change.
- Latest-attempt derivation (option D) for the CI forward result: [ARS-016](/docs/architecture/spec/ars-016-semantic-engineering-knowledge.md) §5 step 3, [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md) §3 and [ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) I4 state that a completed head-qualified run-list row establishes its own latest attempt with no extra read at every partial exit after the run list (window stop, budget stop and a GitHub-side unavailable, incomplete or limit error on a later unit), and that replay re-derives it and fails closed on any change. This restores the rerun that the E01 production correction hid (SC-003, DS-002, ARS-016 K2). It follows the bounded E01 closure and makes zero permission decisions: every E01 request count (22 control, 24 denied) and the unchanged offline E01 test stay as they were, so no E01 requalification is needed. This is a disclosure, not a new qualification claim. The installed T06 journey is the check of the latest-attempt premise.

## 2026-12-07

- E01 production correction (local, unpublished): [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md) §2.3/§3 record the fixed CI forward window, planned owner work and the compare/reselect rules; [ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) I4 names the offline witness. Accepted scope, requirements and the 24/8/16 ceilings are unchanged; the optional third attempt is no longer part of an unpinned forward result. Independent review outstanding.
- E01 R2 (local, unpublished): the E01 planning paragraph of ARS-017 §3 is superseded by the refusal-neutral two-view rule (decision view for choices, spend view for every actual cost, sticky generic unavailable on a physical shortfall); the unproven aggregate-bytes sentence is withdrawn. Requirements and the 24/8/16 ceilings unchanged.

## 2026-12-06

- Added the [T08 narrow installed retained-CI-citation recovery qualification and reconciliation](/docs/architecture/qualification/t08-narrow-installed-ci-recovery.md): the accepted redacted independent-review record for production `8cc119b` with harness `bfbca6f`, unchanged, plus its disposition of the T08 test harness. Not qualified: later `main` (`6a5499c`), E01, full E02, E03 and #227, which stay open; historical call `0020` stays PROBABLE. No raw receipts, oracle or credentials; no production, requirement or policy change.

## 2026-11-30

- A02.5: resolved specification gaps from [C02](https://github.com/bateau84/loom/issues/227#issuecomment-7291636676) in [ARS-016](/docs/architecture/spec/ars-016-semantic-engineering-knowledge.md), [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md), [ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) and [ARS-019](/docs/architecture/spec/ars-019-independent-permission-admission.md): retain authorized owner-resolution pins across restart independently of legacy fields/handles; distinguish current-host requested potentially interactive discovery from future H2 non-prompting admission; separate typed read actions from standalone recording-reference offers and origin bindings. Preserve accepted architecture, attention refinements, H1/H2/ARS-003/Q5 and proposed bounded staging. Targeted D02 and independent C02.1 re-review outstanding. No research, production behavior, requirement or policy expansion, upstream posting or merge.

- A02.4: reconciled [ARS-016](/docs/architecture/spec/ars-016-semantic-engineering-knowledge.md), [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md), [ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) and [ARS-019](/docs/architecture/spec/ars-019-independent-permission-admission.md) with [completed H1.1](https://github.com/bateau84/loom/pull/272#issuecomment-7289385544). H1 transport PASS/full HTML delivery unavailable; ordinary new text/structured views require actual source/dependency/recipient/use/provider/native retention eligibility, historical authorized possession distinguished from new disclosure, ARS-003/Q5 and H2 separate. Staged retained-knowledge intermediate remains proposed pending explicit maintainer approval; final D02.2 handoff, no production or policy change, experiment, upstream posting or merge.

- A02.3: [ARS-019](/docs/architecture/spec/ars-019-independent-permission-admission.md) and reconciled [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md)/[ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) specify the proposed supported non-interactive independent exact-unit authorization contract building on upstream #64787, H2 and a separately useful bounded retained-knowledge intermediate recommendation. No existing general mixed-domain owner route established; host support, qualification and maintainer staging/publication decisions outstanding. A02.2 original archive 15386382265 privately preserved, hash/byte readback verified; no upstream publication, production change, permission expansion or requirement reduction.

- A02.2: [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md) and [ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) permit staged exact-resource group success without treating scalar refusal as independent admission. Native 2.4.2 installed qualification: 25/300 Sessions, four assertions each under preallow, selective group denial, independent refusal/termination and final resource capacity verified (qualification-only e0a7eff/run 46434063369). General mixed-permission ordinary discovery remains a specific unresolved host/architecture dependency; preserve all ceilings, C01.1, noninterference and assembled QS. No production or authority change.

- A02.1: reconciled [ARS-016](/docs/architecture/spec/ars-016-semantic-engineering-knowledge.md), [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md) and [ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) against pinned DS-003 #270. Specify registered public operations, sparse recording, recipient-bound navigation, conservative foreground caps, producer compatibility, conditional native file report delivery and H1 qualification. No runtime or authority change; combined independent review and actual qualification outstanding.

- A02: proposed [ARS-016](/docs/architecture/spec/ars-016-semantic-engineering-knowledge.md) and [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md) on the integrated C01.1 foundation. Specify ordinary recording, owner-qualified CI/document associations, independent source admission and selected authorization union, shared decision foundation, exact inspection and fresh selection; retain native and learning boundaries and assembled QS obligations. Documentation only; review and runtime qualification outstanding.

- A01.1: reconciled [ARD-019](/docs/architecture/design/ard-019-semantic-engineering-knowledge.md) and [ADR-002](/docs/architecture/decisions/adr-002-compose-qualified-engineering-relationships.md) with C01's three major findings and architecture-side OKF defect. Allocate ordinary decision-foundation production, concrete GitHub revision and document reverse lookup, independently authorized discovery and useful fresh selection; retain D01, D1/D2, ARS-003, existing learning and reserved policy. Read-only GitHub lookup reproduced; no runtime change or acceptance claim.

- Added [ARD-019](design/ard-019-semantic-engineering-knowledge.md) and [ADR-002](decisions/adr-002-compose-qualified-engineering-relationships.md) for independent A01 architecture review. Retain canonical source ownership and qualified composition; separate ordinary knowledge access from retrospective admission. Incorporate the bounded R06.1 historical discovery qualification without changing source-release authority or selecting a native lineage mechanism. No runtime, requirements or execution-policy change.

## 2026-11-28

- Added explicit Session evaluation subjects, bounded incremental learning and selective prior-original contracts in ARD-018/ARS-015. Rebuilt qualification remains separate from unavailable earlier workspace receipts.
- Integrated [durable Evaluator interpretations](design/ard-017-learning-evaluator-interpretations.md) into the architecture design inventory during the S5 rebase. Updated its governing-contract links and inbound references without changing the production authority or genuine-reasoning qualification boundary.
- Corrected S5 revision/list source-validation capacity and registered-reader authorization work: shared bounded publication/readback admission, invocation-local exact-source deduplication, batched pre-read permissions and fresh complete final disclosure decisions. Added registered multi-revision and greater-than-500-member qualification with explicit performance-measurement limits.

## 2026-11-27

- Established the [architecture bundle](/docs/architecture/index.md) as part of the documentation reorganization.
- Reorganized existing documents and metadata, updated link destinations, and retained their substantive wording and evidence bytes.
- Assigned ARD, ADR, and ARS filenames by document kind. Existing draft, proposed, implemented, blocked, and historical qualifications remain unchanged.
