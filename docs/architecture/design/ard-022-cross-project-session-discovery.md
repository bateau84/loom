---
type: Architectural Design
title: ARD-022 — Find Sessions from every project in the serving database
description: "First milestone of scope A with D-1 extended: one read-only listener lists eligible top-level Sessions from every project and directory in the verified OpenCode database, whichever instance serves, grouped page-locally by each Session's own project and Location directory or under Unknown working directory. History reading is unchanged: Sessions the serving instance has always read keep today's path through its own Store; any other eligible Session answers a closed history-unavailable body that never reads as empty. Read parity across launch orders is not claimed. Reading beyond the milestone needs provenance that no committed Store row carries; the design assesses per-row host-database provenance and asks one question about Sessions with older records."
tags: [architecture, history, dashboard, sessions, admission, placement, stores]
timestamp: 2026-12-22T00:00:00Z
---

**Status:** Proposed, fourth revision. Not implemented. It realizes scope A
(Loom answer `17515586-f513-4155-b7f9-fc8cbeb8cff3`) and the user's
extension of D-1 (Loom answer `6b6d333d-d27b-4ae1-b35c-57fecd65f2d7`) as
accepted in requirements commit `136370cd` (BR-011) and design commit
`4983ab26` (DS-004 rail). Neither commit is on this branch yet; where this
branch's copies of BR-011 or DS-004 differ, those commits are the
authority. This revision answers critic session
`ses_d6247ec07ffe4ChpH5nE9C3CP6` on `1f9aec31` (see "Revision history").
OpenCode facts are cited at `v2.6.6`, the tested reference; no version is
compared at runtime.

**Readiness.** Milestone 1 (decisions 1–5) is ready for implementation.
Reading other Sessions' history beyond it is assessed, not settled
(decision 6), and depends on one answer about older records (the question
at the end).

# Find Sessions from every project in the serving database

## What milestone 1 does

The local site lists the top-level Sessions of every project in the
verified database that the serving OpenCode process holds, including
projects with no running instance. The list and its groups are the same
whichever compatible instance won the port.

History reading does not widen. A Session that the serving instance can
read today (`sessionIsLocal`: its own project, workspace and real
directory) opens exactly as today, from that instance's own Loom Store. Any
other listed Session opens to a closed **history unavailable** answer: Loom
can't show its records from this instance. That answer never reads as an
empty journal or zero activity, and the site never claims that every
instance would show the same history.

**Example.** The database holds projects Atlas (an instance runs in
`~/src/atlas`), Beacon (an instance runs in `~/src/beacon`) and Cairn (no
instance). Atlas wins the port.

- The rail's first page is supplied as A1, B1, A2, C1. It shows three
  closed groups in first-seen order, "Working directory 1" (A1, A2),
  "Working directory 2" (B1) and "Working directory 3" (C1). If Beacon had
  won, the same Sessions would appear in the same groups.
- A1 opens to its Timeline and recorded statistics, from Atlas's Store, as
  today.
- B1 and C1 open to "history unavailable from this instance". Their title
  and the way back remain. If Beacon had won, B1 would open and A1 would
  not; milestone 1 does not hide that difference.

## Satisfies

| Obligation | Disposition |
| --- | --- |
| [BR-010, installed Session timeline increment](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md#installed-session-timeline-increment): roots across every project of the verified database, including inactive ones; no separate databases, profiles or placed Sessions; membership alone grants nothing | Decisions 1 and 2. |
| BR-010: grouping by each root's own established working directory, neutral labels, **Unknown working directory**, page-local first-appearance order, groups may recur | Decision 3, with DS-004 `4983ab26` rules 3 and 4 and "Directory disclosures". |
| BR-010: children only through the immediate parent; the B1 rule (relationship established, both journals independently eligible) | Decision 4; B1 unchanged. |
| BR-010: opening a root selects it for Timeline and statistics | Decision 5: for Sessions readable today, unchanged; otherwise the closed `history-unavailable` answer. |
| [BR-011](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md) at `136370cd`: launch order must not change which Sessions can be **found** | Decisions 1–3: no input depends on the serving instance. |
| BR-011: … or **read**; "do not guess that association or disclose dependent history without verifying it" | **Not met by milestone 1, and not claimed.** History is read only where today's authority holds (the serving instance's own Store, ADR-007), so readability still depends on which instance serves. Decision 6 and the question at the end cover the rest. |
| BR-011: extended D-1, no version gate, isolated-workspace Sessions excluded; a failed condition never presents the remaining inventory as complete | Decision 1; ADR-018 D-1 guards unchanged. |
| [BR-012](../../requirements/requirements/learning-retrospectives/br-012-session-statistics-by-scope.md): missing figures unavailable, not zero | Decision 5: no figure for a Session whose history is unavailable. |
| [OC-003](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md) | The browser receives only an opaque group token and closed codes. |
| [QS-006](../../requirements/quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md) | Rail bounds unchanged (50 per native page, 6 pages, stop at 20, at most 69). |

## Constraints

- **Existing history access is preserved.** Every Session readable today
  stays readable with the same content. No prospective retirement.
- **No Store is searched, and no new record claims old rows.** Milestone 1
  writes nothing new and opens no Store but the owner's own.
- **No version gate, one database, one profile, no path disclosure,
  read-only browsing** (BR-011).
- **Native tool paths are not widened.** Questions, delivery, reminders and
  recording keep `sessionIsLocal` (`src/plugin.ts:518–522`).

## Decisions

### 1. Discovery eligibility: the extended D-1 presumption, per row

A Session S is **eligible** on a read when its native record N passes
ADR-013's row checks and has a string `location.directory`, and the ADR-011
snapshot of that read has S's row with `project_id` = `N.projectID` (its
**own** project, not the owner's), `directory` = `N.location.directory`
(exact string), `typeof(workspace_id) = 'null'`, the update-time check and
no binding contradiction, with E2, G1, G2 and the other ARS-026 elements
holding. No `realpath` is taken, so a Session whose directory no longer
exists stays eligible.

The predicate answers three ways in the same snapshot, through the one
function that F2 and the after-close decision share (rule R8):

| Answer | Condition | Used by |
| --- | --- | --- |
| `readable-here` | eligible, and `sessionIsLocal(N)` held before the snapshot | every route, as today |
| `eligible-elsewhere` | eligible, `sessionIsLocal(N)` false | rail and select list it; reading routes answer `history-unavailable` |
| `refused` | anything else | omitted, or the uniform `unavailable`, as today |

`readable-here` is exactly today's admission, so nothing readable today is
lost. **Rejected:** one rule with real-path comparison for all rows (reads
other projects' paths, fails for deleted directories); listing only
`readable-here` roots (fails BR-010 and BR-011 discovery).

### 2. Root catalog: OpenCode's global list

At `v2.6.6`, `ctx.session.list` is `Session.list` with every filter
optional (`packages/core/src/plugin/host.ts`; `SessionStore.list` adds the
project condition only when given; `ListAllInput` also exists at `v2.5.1`,
`v2.6.1`, `v2.6.4`). `session.get` is global. Neither runs the per-Session
Location middleware (`packages/protocol/src/groups/session.ts`), so reading
another project's Session starts nothing for that project.

- First roots page `{ parentID: null, limit: 50 }`; continuations
  `{ cursor, limit: 50 }` as today (`src/native-family-inventory.ts:137`).
- The roots read no longer fails on a row of another project
  (`native-family-inventory.ts:112`); each row's project is judged in the
  snapshot. All other ADR-013 row checks stay.

### 3. Groups: each root's own project and Location directory

- **Key:** (`N.projectID`, exact `N.location.directory`) of the admitted
  record; the same snapshot's row has just matched both. With the project
  in the key, lookalikes from different owners never merge (DS-004 rule 3).
  Aliases of one directory form separate groups.
- **Unknown working directory** when OpenCode may run the Session in a
  separate execution directory, or when that cannot be checked. At
  `v2.6.6` the experimental `machines` feature stores one in
  `session_v2.metadata` under `$opencode_experimental_cwd` and strips it from
  the public record (`packages/core/src/session/cwd-store.ts`). The row
  statement gains one column computed in SQLite,
  `CASE WHEN metadata IS NULL THEN 0 WHEN typeof(metadata)='text' AND json_valid(metadata) THEN json_type(metadata,'$."$opencode_experimental_cwd"') IS NOT NULL ELSE NULL END`;
  `1` or `NULL` is Unknown. If `metadata` is not declared `TEXT`, the
  statement without the column runs and every root is Unknown. Grouping
  never refuses.
- **Wire token, not a number.** DS-004 `4983ab26` numbers groups on the page
  in first-seen order per visit and never matches groups by label or
  ordinal. So the owner sends an opaque token: a random 64-hex value per key,
  kept in a private per-lifetime map bounded at 4,096 keys (an answer that
  would exceed it is unavailable with a fixed report; a guard-dropped
  answer assigns none). The page numbers tokens itself. A new owner lifetime
  gives new tokens, so the page treats group continuity as not established.
- **Order:** one section per token in order of first appearance in each
  response; wire order inside a section (A1, B1, A2 gives A [A1, A2],
  B [B1]).

### 4. Families: the freshly admitted parent's project, B1 unchanged

A family is read only from a Session P whose history is readable here
(decision 5), with `{ project: P.projectID, parentID: P.id, limit: 2001 }`,
where `P.projectID` comes from P's native record in **this** read. A row of
any other project still fails the family read, as today. Each child must be
`readable-here` and its own journal eligible in the same snapshot (B1,
ADR-007 "Family links (B1)"). A child that is eligible elsewhere gets no
link and no placeholder. Children are never reached from a more distant
ancestor.

Because only readable parents are walked, `P.projectID` equals the owner's
project in milestone 1. The query names the parent's project anyway, so
that a later reading increment cannot inherit the owner's project by
accident.

### 5. Reading routes

| Route | `readable-here` | `eligible-elsewhere` |
| --- | --- | --- |
| Select | today's body | today's body (title and handle) |
| Timeline, entry, Session statistics, Actions and Plan | today's bodies and rules, unchanged | `{"status":"history-unavailable","reason":"not-verified-here"}` |
| Family links, question links, Plan reporter links | target must be `readable-here` (B1) | no link |
| Generation evidence | unchanged | not read |

- `history-unavailable` follows the handle checks and `changed`, and is
  served only to an `eligible-elsewhere` S on this read. It discloses
  nothing the rail does not.
- It offers no Retry: retrying here cannot change it. The page keeps the
  title and the way back and says that history from other directories is
  not available from this instance. It must not say "no records", show
  zero, or suggest another instance would show the same thing (DS-004
  wording).
- The reading routes keep their present composition: the owners still
  receive `isLocal`, the owner's `store` and `db` (`src/dashboard-routes.ts:160–180`).
  They gain only the three-way answer.

### 6. Reading beyond milestone 1: what provenance exists, and the options

**What committed Store data proves today** (read at `553660ba`):

| Fact | Where | What it can prove |
| --- | --- | --- |
| Store location | `actions-v1/<digest(project id, canonical path)>/ledger.sqlite` (`src/plugin.ts:429–431`) | One-way: a reader that knows both inputs can recompute it. Another instance knows the project ID, not the clone's canonical path. |
| Row owner | `ledger.session_id` only (`src/store.ts:170`) | Which Session a row is about, not which host database or profile it was written against. |
| Store identity | `review_store_identity.store_id`, a random UUID made at first open (`src/review-requests.ts:214–223`) | Which Store file this is; a copy or restore keeps the same value. |
| Host database, writer release | not recorded | — |

So no existing row can be tied to the verified host database, and no Store
other than the owner's can be found without searching. Reading another
instance's existing records would need a new presumption. That is not an
architecture decision.

**Options for a reading increment:**

| Option | What it reads remotely | Why it wins or loses |
| --- | --- | --- |
| P1. Per-row host-database provenance (recommended next increment) | Only rows stamped with the reader's own proven database | See below. Never claims old rows; atomic with each row. |
| P2. A Session-to-Store registry only (`1f9aec31`, ARS-027) | Every row for S in the named Store | Withdrawn: a binding written today would claim rows written before it. |
| P3. A directory association at setup (`553660ba`) | Every row in that directory's Store | Withdrawn: silent partial history after a move, mismatched subdirectories and spellings. |
| P4. Search Stores for S's rows | Every match | Excluded: an ID-only scan. |
| P5. Stamp legacy rows during a migration | Old rows | Excluded: their database is unknown, so the stamp would be invented. |
| P6. Stop at milestone 1 | Nothing | BR-011's read clause stays unmet. |

**P1 in outline** (not yet a boundary; settled only after the question
below):

- **Verified new rows.** While its placement reader is bound and unlatched,
  each Loom instance writes, **in the same transaction** as each ledger row,
  a row in a new additive Store table
  `ledger_host_database(seq INTEGER PRIMARY KEY, database_key TEXT NOT NULL)`,
  where `database_key` names the proven database (canonical path, device,
  inode). A row without a stamp is unverified, permanently. The table is
  created like the Store's other additive tables; nothing existing is
  rewritten.
- **Locating the Store.** The same instance publishes "Session S has
  stamped rows in Store *scope*, `store_id`, for `database_key`" in a
  Loom-owned registry. Publication only locates. The rows are verified by
  their stamps inside the Store.
- **Lifecycle and rollback.** A rolled-back ledger write rolls back its
  stamp. A publication that fails or is lost only leaves S not located (an
  explicit unavailable answer). It is retried at S's next write, and can be
  repaired at setup by republishing from the Store's own stamped rows,
  which is provenance-backed and bounded per startup, not an ID-only scan.
  A published Session whose stamped rows were rolled back shows no stamped
  history, which is true.
- **Copied and restored Stores.** Stamps travel with their rows and remain
  true statements about how each row was written. A copy at another scope is
  found only if a writer publishes it; two published Stores for S are
  ambiguous and never merged. A copy placed over the original keeps its
  `store_id`, so it cannot be told apart, and it shows the stamped rows it
  holds. A restore that loses rows shows fewer rows. A replaced host
  database file (new inode) changes `database_key`, so rows stamped before
  the replacement stop being verified.
- **What a remote reader would show.** A Session whose rows in that Store
  are all stamped for this database reads the same from any instance. Older
  Sessions, and Sessions recorded partly before the stamping release, have
  unstamped rows. Remotely they get the question's answer. Locally, decision
  5 still shows them in full.

## Invariants and guarantees (milestone 1)

| Guarantee | Owner | Enforcement | Falsified by |
| --- | --- | --- | --- |
| Launch order does not change the listed roots or their grouping | Predicate, inventory, roots catalog | No serving-instance input in eligibility, the global list or group keys | Instances in A and B, served A then B, B then A and concurrently: equal root sets across pages and equal group membership |
| Everything readable today stays readable, unchanged | Reading routes | `readable-here` equals today's admission; owners unchanged | Every existing route test passes with identical bodies |
| No history is shown without today's authority | Reading routes | `eligible-elsewhere` answers `history-unavailable` before any Store read | A foreign root with matching rows in a fixture Store shows nothing from it |
| Unavailable is never empty or zero | Routes, page | Closed body; DS-004 wording | No "no records", zero figure or empty Timeline for an `eligible-elsewhere` Session |
| No placed Session is listed | Predicate | `workspace_id` NULL per row; G1, G2, E2 | A placed root of another project never appears |
| Grouping discloses no path or count | Roots catalog | Random tokens; page-side numbering | Canary paths absent; tokens unrelated to key count |
| B1 holds | Family reads | Parent's project; child `readable-here` and journal eligible | A child in another directory gets no link |

## Proof obligations (milestone 1)

All on fixtures or disposable installed instances; none reads the
operator's live data or state.

1. **Eligibility.** Roots in three projects (one inactive, one with a
   deleted directory), a placed root, an archived root, a fork, alias
   spellings: each is `readable-here`, `eligible-elsewhere` or `refused` as
   decision 1 says. G1, G2 and E2 refusals unchanged.
2. **Unchanged reading.** All existing Timeline, entry, statistics, Actions,
   Plan, family and witness tests pass byte-for-byte for `readable-here`
   Sessions.
3. **Closed unavailable.** For an `eligible-elsewhere` Session on every
   reading route: `history-unavailable` with no Retry; no Store read (open
   spy); no figure.
4. **Groups.** A1, B1, A2 gives A [A1, A2], B [B1]; a continuation with A3
   carries A's token; two projects with one directory string give two
   tokens; the execution-directory key gives Unknown; `metadata` not `TEXT`
   gives all Unknown and refuses none; the token bound.
5. **Families.** Family query carries the parent's freshly read project; a
   row of another project fails the family read; an eligible-elsewhere child
   gets no link.
6. **Launch order, discovery only.** Installed `v2.6.6`, two instances in
   different projects plus an inactive third: A then B, B then A,
   concurrently. Root sets across pages and group membership are equal.
   History outcomes are recorded and **expected to differ** by serving
   instance. Placed-root exclusion is proven on fixture databases only:
   stock OpenCode cannot place a root (research session
   `ses_d62ee9111ffe9JwJzr6VwGUZvq`).
7. **Native paths unchanged.** Questions, delivery, reminders and recording
   still refuse Sessions outside `sessionIsLocal`.

## Question for the requirements owner and the user

**Older records and remote reading.** No committed Store row records which
host database it was written against, so Loom can verify only rows written
after a stamping release (P1). Under P1, what should another instance show
for a Session whose records are only partly stamped, such as any Session
recorded before that release?

- **Option A (recommended): history only when complete.** Another instance
  shows the history only when every row for S in the located Store is
  stamped for this database; otherwise `history-unavailable`, "earlier
  records are only available from this Session's own instance". The
  Session's own instance shows everything, as today. Nothing remotely is
  ever partial. A Session with any unstamped row stays readable only from
  its own instance, permanently, because its early rows can never be
  stamped.
- **Option B: verified part, marked partial.** Another instance shows the
  stamped rows with a visible "earlier records not shown" range, and no
  statistics for S. More is readable, but every Timeline must carry a
  partial-coverage contract, and the two views of one Session differ.

Either way, BR-011's read-parity clause can only hold for Sessions recorded
entirely after the stamping release. Retiring today's local reading would
restore parity by hiding history, which the user has excluded. Milestone 1
does not depend on the answer.

## Residuals and reconsider triggers

- **D-1 residual, database-wide**, as the user accepted (BR-011 at
  `136370cd`).
- **Exposure.** One loopback listener now lists every project's eligible
  titles. ADR-004's shared-host trigger weighs more.
- **Reconsider if** the plugin API exposes a Session's workspace or
  execution directory; OpenCode publishes per-Session placement with its
  writer; the answer above chooses B; or the deployment becomes multi-user.

## Revision history

- **Fourth revision** (this), after critic session
  `ses_d6247ec07ffe4ChpH5nE9C3CP6` on `1f9aec31`:
  - Restored existing history access. Withdrew the blanket switch to
    binding-only reading, which retired history readable today.
  - Withdrew ARS-027, whose binding claimed rows written before it.
  - Corrected the family query to the freshly admitted parent's project,
    and kept B1.
  - Replaced server ordinals with opaque tokens, per DS-004 `4983ab26`.
  - Stopped claiming launch-order read parity.
  - Assessed the committed provenance and the reading options (decision
    6), leaving one question.
- **Third revision** (`1f9aec31`): D-1 extension; per-Session registry
  binding.
- **Second revision** (`553660ba`): withdrew the release registry, the
  reviewer step, the Store search and cross-Store figures.
- **First revision** (`9a2fe87d`).

## Changes to authoritative documents

- [D-1 extension (ADR-018)](../decisions/adr-018-opencode-host-data-contract-compatibility.md#d-1-decided-option-a-the-user-2026-12-19):
  note; guards unchanged.
- [Placement admission (ADR-011)](../decisions/adr-011-database-workspace-admission.md):
  per-row project for discovery, the three-way answer, the execution-directory column.
- [Retained journal rows (ADR-007)](../decisions/adr-007-retained-session-journal-and-entry-evidence.md#whose-rows):
  Store authority unchanged; the closed body for eligible-elsewhere Sessions.
- [Rail and route wire (ARS-025 section 2)](../spec/ars-025-family-dashboard-projection-and-wire.md#2-rail-roots-pages-catalogsessions):
  global roots read, group token, `history-unavailable`, family query.
- [Release watch (ARS-026 section 3)](../spec/ars-026-opencode-host-data-contract-and-compatibility-status.md#3-compatibility-status):
  W23–W26.
- [Single-owner catalog (ADR-004)](../decisions/adr-004-local-host-session-catalog-without-pairing.md):
  "several projects" trigger taken up for discovery.
- [Session Store binding (ARS-027)](../spec/ars-027-session-store-binding.md):
  withdrawn.
- [Journal design (DS-004)](../../design/design-spec/ds-004-loom-ltd-journal.md):
  the `history-unavailable` view wording; the design owner's.

## Depends on

- [ADR-011 — Database workspace admission](../decisions/adr-011-database-workspace-admission.md)
- [ADR-018 — OpenCode host data contract compatibility](../decisions/adr-018-opencode-host-data-contract-compatibility.md)
- [ARS-026 — Host data contract and compatibility status](../spec/ars-026-opencode-host-data-contract-and-compatibility-status.md)
- [ADR-007 — Retained Session journal](../decisions/adr-007-retained-session-journal-and-entry-evidence.md)
- [ADR-013 — Whole-family reads](../decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md)
- [ARS-024 — Session reference registry](../spec/ars-024-session-reference-registry.md)
- [ARS-025 — Family dashboard projection and wire](../spec/ars-025-family-dashboard-projection-and-wire.md)
