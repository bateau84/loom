---
type: Architectural Design
title: ARD-022 — Find and open Sessions from every project in the serving database
description: "Operator scope A: one read-only listener for every eligible project in the verified OpenCode database. Ready now: today's serving-directory path unchanged, neutral working-directory grouping and an accurate limited-coverage notice. Specified but conditional: a prospective record of which Loom Store each project clone of this database uses. Blocked: per-row placement evidence for Sessions outside the D-1 scope, which stock OpenCode does not offer; without it, or a user decision to extend D-1, no other directory or project is listed. Discovery and retained reading are separate deliveries with closed route outcomes."
tags: [architecture, history, dashboard, sessions, admission, placement]
timestamp: 2026-12-22T00:00:00Z
---

**Status:** Proposed, second revision. Not implemented. Written against
requirements commit `b3d1a371` (BR-010 and BR-011 after the operator's
scope choice A, Loom answer `17515586-f513-4155-b7f9-fc8cbeb8cff3`) on the
published code at `8d8743b9`. This revision answers critic session
`ses_d62ee9121ffeNuVee1yRH4OBCn` on the first revision (`9a2fe87d`); see
"Revision history". OpenCode facts cited here were read from source at
`v2.6.6`, which is the tested reference, not a gate: nothing compares the
running version.

**Readiness.** Three parts are ready for implementation: the unchanged
local path, grouping and the limited-coverage notice. A fourth, the Store
association record, can be specified (contract C2) but helps only if
discovery ever ships. **Cross-project discovery is blocked.** It needs
per-row placement evidence (contract C1 below), and research found no
stock OpenCode source for it at `v2.6.4` or `v2.6.6` (decision 2). Unless
OpenCode changes, the only other route is the user extending D-1, which is
still undecided. Retained reading of another project's Sessions depends on
discovery and on the association record.

# Find and open Sessions from every project in the serving database

## Problem and proposed solution

Today the local site lists only the top-level Sessions of the OpenCode
instance that won the port, in that instance's own project and directory.
The operator chose (scope A) to find current and past Sessions from every
eligible project in the serving process's verified database, including
projects with no running instance, grouped by each Session's own working
directory, with the same result whichever compatible instance serves.

Two things stand between today's site and that result:

1. **Placement.** A Session may be shown only if Loom can establish that it
   is not in an isolated OpenCode workspace. The user's presumption D-1
   covers only the serving instance's own project and directory, and has
   not been extended. For every other Session, admission needs evidence
   about **that Session's row**. Evidence that a tested release writes
   placement correctly is not enough: Loom cannot tell which release wrote
   a row, and several releases can share one database. Stock OpenCode
   offers no such per-row evidence (contract C1, decision 2).
2. **Records.** Loom keeps one Store per project clone. The serving
   instance knows its own Store, but not which Store another project's
   clone uses. Nothing records that today. Searching every Store for a
   Session ID was rejected, because a search binds nothing positively.

So the design delivers in separate, independently useful parts:

| Part | What it gives | State |
| --- | --- | --- |
| A. Local path | Today's rail, select, Timeline, entry, statistics and Plans for the serving directory, unchanged | Unchanged code path |
| B. Grouping | Rows grouped page-locally under neutral working-directory labels, or **Unknown working directory** | Ready |
| C. Limited-coverage notice | The rail says that it shows the serving directory only, and why; nothing claims completeness | Ready |
| D. Store association record | Each Loom instance whose dashboard database is verified records which Store its project clone and directory use, for that database | Specified as C2; prospective; useful only with E |
| E. Discovery across projects | Roots from every eligible project in the rail, select and title | **Blocked**: C1 has no stock source; otherwise needs a D-1 extension |
| F. Retained reading across projects | Timeline, entry, statistics and Plans for those roots, from the associated Store | Blocked on E; uses D |

**Example.** The database holds projects Atlas (an instance runs in
`~/src/atlas`), Beacon (an instance runs in `~/src/beacon`) and Cairn (no
instance running; Loom recorded work there last week). Atlas wins the port.

- *With parts A–C (ready now):* the rail lists Atlas's roots A1 and A2
  under "Working directory 1". Above them it says that Sessions from other
  directories and projects aren't shown, because Loom can't establish
  whether they are in an OpenCode workspace. If Beacon had won, it would
  list B1 with the same notice.
- *If C1 ever exists, or the user extends D-1 (parts E and F, with D):* the rail lists A1, B1, A2 and C1 in
  OpenCode's recent-update order, in three sections. Opening C1 reads
  Cairn's Store, which the association record names for Cairn's directory,
  if Cairn ran this Loom version at least once. Otherwise C1 opens to a
  closed "records not available" outcome that says why.

**Important limits.** Labels never show paths. A Session that OpenCode may
run in a separate execution directory is grouped under Unknown. Stores
written before the association record existed are not found. Family
figures are never added up across projects.

## Satisfies

| Obligation | Disposition |
| --- | --- |
| [BR-010, installed Session timeline increment](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md#installed-session-timeline-increment): roots across every project of the verified database, including inactive ones; no separate databases, profiles or placed Sessions; membership alone grants nothing | **Blocked** (part E): contract C1 has no stock source, and D-1 has not been extended. Parts A and C keep today's scope and say so, as BR-011's D-1 scope limit requires. |
| BR-010: grouping by each Session's own established working directory, neutral labels, **Unknown working directory**, no path disclosure, page-local order | Satisfied by part B, for the roots listed. Visible wording is [DS-004](../../design/design-spec/ds-004-loom-ltd-journal.md)'s. |
| BR-010: opening a root selects it for the Timeline and recorded statistics; grouping changes no family, count or access | Part A unchanged for local roots; part F for others (blocked). |
| [BR-011](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md): launch order must not change which Sessions can be found and read, given the same database, evidence, permissions and established placement | Would hold once part E exists (through C1 or a D-1 extension) and associations are recorded: no admission or Store choice then depends on the serving instance. Today the precondition does not hold (D-1 is per serving directory), and part C explains the withheld scope. |
| BR-011, D-1 scope limit: D-1 only within the serving project and directory; elsewhere placement established without D-1, otherwise a safe, explained refusal and no claim of completeness | Satisfied by parts A and C. |
| BR-011, version independence | Preserved: no part compares the running version. |
| [BR-012, Session statistics by scope](../../requirements/requirements/learning-retrospectives/br-012-session-statistics-by-scope.md): independent counts; missing figures unavailable, not zero | Part F: per-Session figures from each Session's own associated Store; no family figure across projects or Stores. |
| [OC-003, protected source and derived-report access](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md) | The browser receives a group token, a scope word and closed reason codes. The metadata check returns one integer from inside SQLite. The association record holds paths only in Loom's private state. |
| [QS-006, progressive history navigation](../../requirements/quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md) | Rail bounds unchanged (50 rows per native page, 6 native pages, stop at 20 rows, at most 69). Part F's extra read is measured on stated synthetic fixtures, not on the operator's data. |

## Constraints

- **D-1 is not extended.** It applies only to a Session that passes today's
  `sessionIsLocal` (owner project, owner workspace, real directory equal
  to the owner directory; `src/plugin.ts:518–522`), with the ADR-011
  snapshot and the D-1 guards. Nothing in this design widens it.
- **No admission by release identity.** A version label, executable digest
  or list of tested releases never admits a Session. Release evidence says
  how one release writes; it says nothing about who wrote a given row.
- **No invented approval.** No reviewer sign-off, record acceptance or user
  confirmation is a runtime precondition. Ordinary review of the code and
  documents stays as it is.
- **No search for records.** Loom never scans its state root or opens Stores
  to find a Session. A Store is read only when a recorded association
  names it.
- **One database, one profile.** Only the database the serving process holds
  (ADR-011 section 3) is read. Associations recorded for another database
  are ignored.
- **No path disclosure; read-only browsing.** As today (ADR-004, BR-011).

## Decisions

### 1. Today's scope: the serving directory, explained

Admission stays exactly as today: `sessionIsLocal` plus the ADR-011
placement snapshot, on every route (part A). The rail answer gains `scope`,
with the single value `serving-directory`, and the compatibility status
gains the same scope with the reason `placement-unestablished`
([ARS-025 section 2](../spec/ars-025-family-dashboard-projection-and-wire.md#2-rail-roots-pages-catalogsessions),
[ARS-026 section 3](../spec/ars-026-opencode-host-data-contract-and-compatibility-status.md#3-compatibility-status)).
The page shows the notice (part C):

- what is shown: Sessions from this OpenCode instance's own directory;
- what is not, and why: Sessions from other directories and projects,
  because Loom can't yet establish whether they are in an OpenCode
  workspace;
- what helps: nothing the reader can do from the page. It offers no Retry,
  no restart and no promised update, because none of them would change
  the scope.

"No more Sessions" is worded as the end of the serving directory's list,
never of all Sessions. The status carries the reported OpenCode version as
today; the notice does not blame the version, because the cause is not the
release.

### 2. Missing contract C1: per-row placement evidence

Discovery outside the D-1 scope needs a predicate on **one Session's row**
that, evaluated inside the ADR-011 snapshot that admits the row:

1. is true only if the Session is outside every OpenCode workspace at
   snapshot acquisition, **whichever release wrote the row**;
2. is false, or cannot be evaluated, for a Session placed in a workspace,
   including by another instance on the same database;
3. fails closed: a missing, renamed or differently typed input makes the
   row not admitted and the scope explained, never admitted;
4. reads no title, message or other text beyond what ADR-011 section 8
   allows, or names exactly what it adds; and
5. has a falsifying fixture on the tested reference release (`v2.6.6`): a
   placed Session fails the predicate, an unplaced one passes.

`typeof(workspace_id) = 'null'` alone does not meet item 1: it is the D-1
presumption.

**What research found (session `ses_d62ee9111ffe9JwJzr6VwGUZvq`, stock
`v2.6.4` and `v2.6.6`).** No stock source meets C1:

- `session.get` and `session.list` return `Location.PublicRef`, which omits
  `workspaceID`. The plugin API carries no per-row placement.
- Live Session created and moved events carry an optional placement, but
  only for the operation the current writer is performing at that moment.
  They are volatile, and stock OpenCode offers no persisted replay of them.
- A move does not record which release wrote it.
- Stock OpenCode offers no workspace provider that could place a root, so
  an installed control with a placed root cannot be built. Item 5's fixture
  can only be a synthetic database.

So C1 has **no current realization**. In particular:

- An observed event without a placement says only how that one operation
  was written. It proves nothing about the Session's current placement,
  about its earlier history, or about what another instance on the same
  database did while this one was not watching. Loom does not treat it as
  evidence, alone or combined with a release identity.
- Recording observed events from now on (prospective per-row evidence)
  would inherit the same gap: a later move by an unobserved writer could
  place the Session. Unless someone defines and tests a source that closes
  that gap, prospective event recording is **not** a candidate.

Outside the serving directory, scope A therefore stays withheld until one
of two things changes. Either OpenCode exposes real per-row placement (see
"Reconsider if"), or the user extends D-1. BR-011 leaves that extension
open, and this design does not assume it.

**Rejected realizations** (first revision and alternatives):

| Option | Why it is not used |
| --- | --- |
| Registry of tested release labels (a release pin) | A tested release does not establish who wrote a row; the label is not evidence about a row. |
| Executable digest of tested builds | Same gap; also breaks BR-011 installation independence. |
| Admit while the `workspace` table is empty | A different presumption (D-1's unchosen option B). |
| Admit after observing an unplaced created or moved event | Says nothing about the current placement, earlier history or other writers (above). |
| Extend D-1 | The user's decision, not architecture's. |

### 3. Native catalog for discovery (ready for part E)

When C1 exists, the owner lists roots with OpenCode's global list. At
`v2.6.6` the plugin's `ctx.session.list` is `Session.list` with every filter
optional (`packages/core/src/plugin/host.ts`; `SessionStore.list` adds the
project condition only when given; `ListAllInput` also exists at `v2.5.1`
and `v2.6.1`). `session.get` is global too, and neither runs the per-Session
Location middleware (`packages/protocol/src/groups/session.ts`). Reading
another project's Session therefore starts nothing for that project.

- Roots: `{ parentID: null, limit: 50 }`; families: `{ parentID, limit: 2001 }`.
  ADR-013's row checks stay. A row of another project no longer fails the
  read; its project is checked per row.
- ADR-011 section 6 item 2 compares each row with **its own** native
  record's project. Directory equality, update time, contradiction and the
  unplaced owner are unchanged. C1 is added to the same predicate, which
  the in-snapshot and after-close decisions share (rule R8).
- Until C1 exists, the project-filtered list of today is kept. A global
  list full of withheld rows would push local roots past the scan bound.

### 4. Grouping by working directory (part B, ready)

**What grouping covers today, and what it would cover later.** Today every
admitted root has passed `sessionIsLocal`, so its Location directory
resolves to the serving directory. The present group key is therefore that
resolved serving directory. The page has at most two sections, the serving
directory and **Unknown working directory**, and aliases of the serving
directory never split into separate groups. That much is viable now. If
discovery (part E) ever exists, a root outside the D-1 scope is keyed by the
exact `location.directory` string of the native record that admitted it,
which the same snapshot's row has just matched. Nothing about that later key
is settled by C1 or by a D-1 extension.

In both cases the exception is a Session for which OpenCode may hold a separate execution
directory: at `v2.6.6` the experimental `machines` feature stores one in
`session_v2.metadata` under `$opencode_experimental_cwd` and strips it from
the public record (`packages/core/src/session/cwd-store.ts`). For such a
Session the Location directory may not be where it works. It is grouped
under **Unknown working directory**, as it is whenever the check cannot be
made. Whether any current tool writes that key on a given host is not
checked here.

- **Check.** The placement reader's row statement gains one column computed
  inside SQLite: `0` when `metadata` is SQL `NULL`; `1` or `0` for whether
  valid JSON text has that key; `NULL` otherwise. Only this integer leaves
  SQLite. If `pragma_table_info('session_v2')` does not declare `metadata`
  as `TEXT`, the statement without the column runs and every row is
  Unknown. Grouping never refuses admission.
- **Labels.** The owner keeps, per lifetime, a private map from group key to
  an ordinal in order of first release. The browser receives the ordinal or
  `unknown`. An answer dropped by a guard assigns none. The map is bounded
  (4,096 keys); an answer that would exceed it is unavailable, with a fixed
  report.
- **Rejected:** grouping by Location always (silently mislabels Sessions
  with an execution directory); grouping by the stored execution directory
  (private, path-bearing, no runtime witness, changes on every change of
  directory); grouping by real path (stats other projects' paths, fails for
  deleted directories). Two spellings of one directory form two groups,
  which never merges distinct directories.

### 5. Which Store holds a Session's records: a prospective association record (part D)

Loom's Store path is `<state>/loom/actions-v1/<digest(project id, project
canonical path)>/ledger.sqlite` (`src/plugin.ts:426–431`). Clones of one
repository share a project ID but not a canonical path, so they have
separate Stores. A Session's rows are written by the Loom instance whose
`sessionIsLocal` admitted it, that is, the instance running in the
Session's directory.

**Record.** After its placement reader binds (so the database file R is
proven to be the host's own, ADR-011 section 3), each Loom instance upserts
one association into a Loom-owned registry:

| Field | Source | Trust |
| --- | --- | --- |
| database identity: canonical path of R, its device and inode at binding | the bound reader | proven at setup and before every read |
| project ID, project canonical path | host-supplied `ctx.location.project` | the same input that already names this instance's Store |
| directory | host-supplied `ctx.location.directory`, as given | the same input `sessionIsLocal` uses |
| Store scope | the instance's own Store path | derived from the two fields above |
| first and last recorded time | Loom clock | display only, never decides |

**Resolution.** For an admitted Session S, the owner looks up associations
whose database identity equals its own bound R (path, device and inode),
whose project ID is S's native project, and whose directory is exactly S's
native `location.directory`.

| Lookup result | Outcome |
| --- | --- |
| exactly one Store scope | read S's records from that Store |
| none | `not-associated`: no Loom instance of this version has recorded a Store for that directory and database. Stores written before the record existed fall here. |
| two or more Store scopes | `ambiguous`: never merged |

The owner's own Sessions keep reading the owner's own Store directly (part
A). That Store is the one the owner's own association names, so the
serving instance gets the same binding as any other instance would.

**Why this realization.** It binds positively from the trusted setup path,
needs no scan and no new OpenCode table, and keeps profiles apart through
the database identity. A replaced database file (new inode) leaves old
associations unused until instances record again. It is prospective:
history becomes reachable only for clones that run this Loom version.
**Legacy Stores are honestly unavailable**; nothing tries to infer them.

**Rejected:** scanning Stores for the Session ID (a search, not a binding;
first revision); hashing the project ID with OpenCode's `project.worktree`
(another OpenCode table, and `worktree` keeps the first canonical path, so
a moved project silently finds an old Store); asking the project's running
instance (fails for inactive projects).

**Lifecycle.** Written at each setup whose reader binds, and refreshed when
recorded again. Never deleted automatically; it stays with Loom's other
state when Loom is removed, like the Stores. Bounded (4,096 associations per
registry); beyond that, a new association is not recorded, with a fixed
report, and its directory stays `not-associated`. Reading it writes
nothing. The exact storage format is contract C2 below.

**Value is conditional.** Part D helps only if part E is ever delivered,
through C1 or a D-1 extension. It is small and prospective: the later it
ships, the less history it can reach. Recording it early is a planning
choice, not a requirement.

### 6. Route semantics once discovery exists (parts E and F)

Every route first admits S with the decision 3 predicate on a fresh native
read and snapshot. Admission decides whether anything about S is shown; the
association only decides where its records are read. Each route keeps a
closed set of outcomes:

| Route | Outcomes for S outside the D-1 scope |
| --- | --- |
| Rail, select | Unchanged bodies (ARS-025 sections 2 and 2.1). |
| Timeline, entry | The existing answer from the associated Store (ADR-007 rules unchanged, read boundary from that Store); `changed`; the uniform `unavailable` when S is not admitted or a read failed; and, only for an admitted S, a new closed body `records-unavailable` with reason `not-associated`, `ambiguous` or `unreadable` (Store missing, an unsupported format, or a failed read; only `unreadable` offers Retry). |
| Recorded activity | Per-Session figures from S's own associated Store, or `records-unavailable`. A consolidated family figure only when every Session with records in the walk resolves to S's Store; otherwise that figure is unavailable. **Never added up across projects or Stores.** |
| Actions and Plan | From the associated Store, or `records-unavailable`. Reporter links need each reporter's own admission. O2 unchanged. |
| Family links | Native family read and the decision 3 predicate per child; no Store needed. |
| Links named in retained records | Shown only if the target is admitted by a fresh read now; a record never admits. |
| Generation evidence | The intervening-mark probe answers `unknown` outside the D-1 scope, which can only make a handle unverified (ARS-024 L2). |

**Foreign Store reader.** A Store other than the owner's own is opened for
one request and closed before the answer is released. It never creates the
file or runs DDL or a migration; it sets `query_only` and `busy_timeout = 0`,
runs only the owners' existing read statements in one read transaction,
and stays on the owner's thread. Creating WAL sidecars in Loom's own state
directory is allowed. Formats the current readers cannot read without
migration answer `unreadable`.

The exact `records-unavailable` wire is contract C3; its wording is
DS-004's. Neither is needed before part E.

## Missing contracts

| Contract | Needed for | Owner | What it must settle |
| --- | --- | --- | --- |
| C1 — per-row placement evidence | Part E | No stock source exists (decision 2). Architecture if OpenCode exposes one; otherwise the user, by deciding whether to extend D-1 | Decision 2, items 1–5 |
| C2 — association registry format | Part D | Architecture, in an ARS | One Loom-owned SQLite file (for example `<state>/loom/store-associations-v1.sqlite`), its table, key and bound, concurrent upserts from several processes, the read-only lookup, file permissions as Loom's other state |
| C3 — `records-unavailable` body | Part F | Architecture (ARS-025), with DS-004 wording | Exact body, served only after admission, page views and focus |

## Invariants and guarantees

| Guarantee | Owner | Enforcement | Falsified by |
| --- | --- | --- | --- |
| No Session outside the D-1 scope is shown until part E exists | Admission predicate | `sessionIsLocal` stays required | A fixture root in another project or directory never appears on any route |
| No placed Session is admitted | Admission predicate | ADR-011 section 6, plus C1 outside the D-1 scope | A placed fixture root is refused in every scope |
| The rail never claims completeness beyond its scope | Roots catalog and page | `scope` on every answer; scoped end wording | Every `serving-directory` answer shows the notice; none says "all Sessions" |
| Grouping discloses no path and bypasses no admission | Roots catalog | Ordinal or `unknown` only; groups formed from admitted rows | Canary paths absent from every body; Unknown holds only admitted roots |
| Records come from a Store named by a recorded association for this database | Owner (part F) | Lookup by database identity, project and directory; no scan | A Store with matching rows but no association is never opened; another database's associations are ignored |
| Read-only browsing | Placement reader, foreign Store reader | ADR-011 controls; `query_only`; no write statement | Database and Store content unchanged across browsing on fixtures |
| No cross-project figures | Statistics owner | Consolidation only within S's Store | A family spanning two Stores shows no consolidated figure |

## Failure handling and security

- Placement source failures keep ARS-026's messages.
- An association that cannot be recorded never affects setup or any other
  feature; it leaves that directory `not-associated`, with a fixed report.
- **Security.** The audience is unchanged (local host, single-user
  workstation, ADR-004), but once part E exists one listener exposes every
  eligible project's history instead of one. ADR-004's shared-host
  reconsider trigger then weighs more.

## Verification and remaining uncertainty

All checks run on fixtures or disposable installed instances; none reads the
operator's live data or state.

1. **Part A unchanged.** Every existing rail, select, Timeline, entry,
   statistics and Plan test passes, with identical bodies apart from the
   added `scope` and `group` keys.
2. **Part B.** On the route today: an alias spelling of the serving
   directory joins the serving directory's section, and a root with the
   execution-directory key appears under Unknown. On the grouping function,
   with keys supplied by a fixture: a page given as A1, B1, A2 has section A
   with A1 then A2, and section B with B1. A continuation with A3 keeps A's
   ordinal. Also cover
   two similar directory names, a root with the execution-directory key
   (Unknown), `metadata` not declared `TEXT` (all Unknown, none refused),
   identically titled roots and the ordinal bound.
3. **Part C.** The notice on every rail answer and its scoped end wording;
   the status `scope` in `/dashboard/status` and `loom_agents`.
4. **Part D.** Recorded after binding only; not recorded when binding
   fails; two processes upserting at once; a second clone of the same
   project; another database's associations ignored; a replaced database
   file; the bound reached.
5. **Parts E and F (once part E exists).** Launch order A then B, B then A, and
   concurrently, with a third project that has retained records and no
   instance. Compare complete root sets across pages and each root's
   Timeline and figures. Separate profiles and placed Sessions add no
   entries. Each `records-unavailable` reason, and no cross-project family
   figure.
6. **Latency.** Part F's added lookup and second connection, measured under
   QS-006 on stated synthetic fixture sizes.

**Reconsider if** the plugin API exposes a Session's workspace, or OpenCode
persists placement with its writer in a form a plugin can read (either could
satisfy C1); OpenCode publicly exposes a Session's
execution directory (decision 4); the user extends D-1; operators often
meet `not-associated` for legacy Stores (a trusted legacy source would need
its own decision); the deployment becomes multi-user.

## Implementation slices

Ready now, independent of C1, each verifiable on its own:

1. **Limited-coverage notice:** rail `scope`, status `scope`, page notice
   and scoped end wording. No admission change.
2. **Grouping in today's scope:** the metadata column, group tokens (the
   resolved serving directory, or Unknown), the ordinal map and page
   sections.

Conditional, not scheduled by this design:

3. **Association record:** C2, the writer at setup and the lookup module.
   No route uses it before part F, and part F waits on part E. Building it
   early only buys reachable history for clones that run it before
   discovery ships. Whether that is worth it now depends on whether
   discovery will ever be delivered, which is the user's D-1 decision.

Blocked: part E (needs C1, which has no stock source, or a D-1 extension)
and part F (needs part E, C2 and C3). Installed proof of slices 1–2 shows
only the serving directory.

## Revision history

The second revision answers critic session `ses_d62ee9121ffeNuVee1yRH4OBCn`
on `9a2fe87d`:

- **Removed** the tested-release-label registry as an admission basis.
  Release evidence is not writer provenance. Discovery now waits for
  per-row evidence (C1).
- **Removed** the mandatory reviewer acceptance of an evidence record, which
  was an invented approval step.
- **Removed** the Store locator that searched every Store for a Session ID.
  It is replaced by a prospective association recorded from the trusted
  setup path, keyed by the verified database; legacy Stores are unavailable.
- **Removed** cross-project family figures; consolidation stays within one
  Store.
- **Removed** live measurements and observations of the operator's state
  root; verification is fixture-based.
- **Separated** discovery (part E) from retained reading (part F), with
  closed route outcomes, and made the local path, grouping and the
  limited-coverage notice independent deliveries.
- `v2.6.6` is the tested source reference; nothing compares versions.
- **Recorded** the research result (decision 2): stock OpenCode `v2.6.4` and
  `v2.6.6` offer no per-row placement evidence. Observed events are not
  evidence, and no release pin is used.
- **Narrowed** present grouping to the resolved serving directory plus
  Unknown. The association record is conditional, not a ready slice.

## Changes to authoritative documents

- [Placement admission per row (ADR-011)](../decisions/adr-011-database-workspace-admission.md):
  the metadata column now; the per-row project comparison and C1 only with
  part E. Amendment note updated.
- [Rail wire (ARS-025 section 2)](../spec/ars-025-family-dashboard-projection-and-wire.md#2-rail-roots-pages-catalogsessions):
  `group` and `scope`. Amendment updated.
- [Compatibility status (ARS-026 section 3)](../spec/ars-026-opencode-host-data-contract-and-compatibility-status.md#3-compatibility-status):
  status `scope`; watch fact W23 now, and W24–W26 only with part E.
  Amendment updated; the version exception is withdrawn.
- [Single-owner catalog (ADR-004)](../decisions/adr-004-local-host-session-catalog-without-pairing.md):
  the "several projects at once" trigger is taken up here. Note updated.
- [Retained journal rows (ADR-007 "Whose rows")](../decisions/adr-007-retained-session-journal-and-entry-evidence.md#whose-rows):
  the Store is the associated one, for Sessions outside the D-1 scope only.
  Amendment updated.
- [Journal design specification (DS-004)](../../design/design-spec/ds-004-loom-ltd-journal.md):
  group sections, labels, the scope notice and, later, the
  `records-unavailable` views. Not edited here; the design owner's.

## Depends on

- [ADR-011 — Database workspace admission](../decisions/adr-011-database-workspace-admission.md)
- [ADR-018 — OpenCode host data contract compatibility](../decisions/adr-018-opencode-host-data-contract-compatibility.md)
- [ARS-026 — Host data contract and compatibility status](../spec/ars-026-opencode-host-data-contract-and-compatibility-status.md)
- [ADR-007 — Retained Session journal](../decisions/adr-007-retained-session-journal-and-entry-evidence.md)
- [ADR-013 — Whole-family reads](../decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md)
- [ARS-024 — Session reference registry](../spec/ars-024-session-reference-registry.md)
- [ARS-025 — Family dashboard projection and wire](../spec/ars-025-family-dashboard-projection-and-wire.md)
