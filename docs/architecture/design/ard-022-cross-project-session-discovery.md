---
type: Architectural Design
title: ARD-022 — Find and open Sessions from every project in the serving database
description: "Operator scope A with D-1 extended by the user: one read-only listener lists eligible top-level Sessions from every project and directory in the verified OpenCode database, whichever instance serves, grouped page-locally by each Session's own project and Location directory or under Unknown working directory. A Session's Loom records are read only from the Store that a prospective Session Store binding names; the binding is written by the Loom instance that writes the Session's records, keyed by the verified database. Sessions without a binding, including older ones, show a closed records-unavailable outcome. No Store is searched."
tags: [architecture, history, dashboard, sessions, admission, placement, stores]
timestamp: 2026-12-22T00:00:00Z
---

**Status:** Proposed, third revision. Not implemented. It realizes the
operator's scope choice A (Loom answer
`17515586-f513-4155-b7f9-fc8cbeb8cff3`) and the user's decision to extend
D-1 to every directory and project in the same verified database (Loom
answer `6b6d333d-d27b-4ae1-b35c-57fecd65f2d7`, "D-1, as recommended"). The
requirements text in BR-011 that still limits D-1 to the serving directory
is being updated by the specifier in parallel; this design follows the
recorded decision, not that older text. Written on `553660ba`, over
requirements commit `b3d1a371` and code `8d8743b9`. OpenCode source facts are
cited at `v2.6.6`, the tested reference. No version is compared at runtime.

**Readiness.** Ready for implementation as one first usable slice: eligible
roots from every project, working-directory groups, and Session records
read only through a verified Session Store binding (contract
[Session Store binding (ARS-027)](../spec/ars-027-session-store-binding.md)). Nothing is blocked. See
"Proof obligations" for what an implementation must show.

# Find and open Sessions from every project in the serving database

## What the system will do

The local site lists the top-level Sessions of every project in the
database that the serving OpenCode process holds and Loom has verified,
including projects with no running instance. A person sees the same
Sessions and the same groups whichever compatible OpenCode instance won
the port. Opening a Session shows its Timeline, entries, recorded
statistics and Plans from the one Loom Store that is recorded as holding
that Session's records. If no such record exists, for example because the
Session was last recorded before this release, the page says that its
Loom records are not linked instead of showing an empty or partial history.

**Example.** The database holds projects Atlas (an instance runs in
`~/src/atlas`), Beacon (an instance runs in `~/src/beacon`) and Cairn (no
instance; its Sessions were recorded last week by an older Loom). Atlas wins
the port.

- The rail's first page receives A1, B1, A2, C1 in OpenCode's recent-update
  order. It shows three sections in order of first appearance: "Working
  directory 1" (A1, A2), "Working directory 2" (B1), "Working directory 3"
  (C1). If Beacon had won, the same Sessions would be in the same sections;
  only handles and ordinal numbers would differ.
- Opening B1 reads Beacon's Store, because Beacon's Loom recorded a binding
  for B1 when it wrote B1's first record after this release. The Timeline
  equals what Beacon's own dashboard would show.
- Opening C1 shows "Loom records aren't linked for this Session". Cairn's
  Store may well hold C1's rows, but nothing positively says so, and Loom
  does not go looking. When Cairn next runs this Loom and records anything
  for C1, C1 becomes readable.

**Important limits.**

- Labels never show paths; aliases of one directory form separate groups.
- History recorded only before this release is not linked, **including
  older Sessions of the serving directory that today's dashboard shows**.
  This is the cost of launch-order independence (decision 4).
- A Session whose records sit in two Stores is not merged; it is
  unavailable.
- Placed Sessions stay excluded under D-1 and its guards; D-1's accepted
  residual now applies to every project and directory in the database.

## Satisfies

| Obligation | Disposition |
| --- | --- |
| [BR-010, installed Session timeline increment](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md#installed-session-timeline-increment): roots across every project of the verified database, including inactive ones; no separate databases, profiles or placed Sessions; membership alone grants nothing | Decisions 1 and 2. |
| BR-010: group by each Session's own established working directory; neutral labels; **Unknown working directory**; no path disclosure; page-local order of first appearance, relative order kept, groups may recur | Decision 3. DS-004 rules 3 and 4 (distinct owners never merged) are followed. Visible wording is DS-004's. |
| BR-010: opening a root selects it for Timeline and recorded statistics; grouping changes no family, count or access | Decisions 4 and 5. |
| BR-010: archived roots and forks listed; missing parent not root evidence; children only through the immediate parent | ADR-013 and ARS-025 section 2 unchanged; decision 2 only drops the project filter. |
| [BR-011](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md): with the same database, evidence, permissions and established placement, launch order does not change which Sessions can be found and read; listener ownership grants no evidence | No input to eligibility, grouping or Store choice depends on the serving instance (decisions 1–4). The serving instance's own Store gets no special path. |
| BR-011, D-1 as extended (Loom answer `6b6d333d`): the safeguarded presumption, no version allowlist, isolated workspace Sessions excluded | Decision 1: ADR-018's D-1 presumption with guards G1 and G2, per row, every project and directory. |
| BR-011, version and installation independence | Nothing compares a version or executable. |
| [BR-012, Session statistics by scope](../../requirements/requirements/learning-retrospectives/br-012-session-statistics-by-scope.md): independent counts; missing figures unavailable, not zero | Decision 5: figures only from a bound Store; consolidated only within one Store and only when every Session in the walk is bound to it. |
| [OC-003, protected source and derived-report access](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md) | The browser receives a group token and closed reason codes. Paths stay in Loom's private state (the binding registry) and in memory. |
| [QS-006, progressive history navigation](../../requirements/quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md) | Rail bounds unchanged (50 per native page, 6 native pages, stop at 20, at most 69). The added registry lookup and second connection are measured on synthetic fixtures under QS-006's latency measure. |

## Constraints

- **One database, one profile.** Only the database the serving process holds
  and ADR-011 section 3 has proven is read. A binding recorded against any
  other database file is ignored.
- **No placed Session.** Every admitted row has `workspace_id` SQL `NULL` in
  a snapshot where G1 and G2 hold and the owner is unplaced (E2).
- **No version allowlist, no release pin.**
- **No search for records.** Loom never lists its state root or opens a Store
  to find out whether it holds a Session. A Store is opened only when a
  binding names it.
- **No write disconnected from the deliverable.** The binding is written
  only on the path that writes the Session's records, and ships in the same
  slice as the reader that uses it.
- **Read-only browsing.** No route writes the OpenCode database, a Store or
  the binding registry.
- **Native tool paths are not widened.** Questions, delivery, reminders and
  recording keep `sessionIsLocal` (`src/plugin.ts:518–522`). Eligibility in
  this design is visibility on the local site only.

## Decisions

### 1. Eligibility: the extended D-1 presumption, judged per row

A Session S is **eligible** on a read when:

1. its native record N (from `session.list` or `session.get`) passes
   ADR-013's row checks, has a string `location.directory`, and has no own
   key naming a workspace or placement that holds a value; and
2. the ADR-011 placement snapshot of that read has S's row with
   `project_id` = `N.projectID`, `directory` = `N.location.directory`
   (exact string), `typeof(workspace_id) = 'null'`, the update-time check
   and no binding contradiction; and
3. the snapshot's contract held: owner unplaced (E2), G1 and G2, and every
   other ARS-026 element.

This is ADR-011 section 6 with one change: item 2 compares a row with **its
own** native record's project instead of the owner's. No `realpath` is
taken, so Sessions whose directory no longer exists remain eligible. The
in-snapshot (F2) and after-close decisions keep one shared function
(rule R8).

Every dashboard route (rail, select, Timeline, entry, statistics, Actions,
Plan reporter links, family links, question links) uses this predicate
in place of `sessionIsLocal`. It admits everything `sessionIsLocal` plus the
snapshot admits today, because both already require a matching unplaced
row; the difference is the owner-project and real-directory tests, which
made results depend on the serving instance.

**Rejected:** keeping `sessionIsLocal` for the serving directory and the
predicate elsewhere (two rules give launch-order-dependent edge cases for
alias spellings); comparing real paths for every row (stats other
projects' paths, fails for deleted directories).

### 2. Native catalog: OpenCode's global list

At `v2.6.6` the plugin's `ctx.session.list` is `Session.list` with every
filter optional (`packages/core/src/plugin/host.ts`; `SessionStore.list`
adds a project condition only when given; `ListAllInput` also exists at
`v2.5.1`, `v2.6.1` and `v2.6.4`). `session.get` is global too. Neither runs
the per-Session Location middleware (`packages/protocol/src/groups/session.ts`),
so reading another project's Session starts nothing for that project.

- Roots: `{ parentID: null, limit: 50 }`. Families: `{ parentID, limit: 2001 }`.
- ADR-013's checks stay (simple ID, no repeat, requested parent, no fork in
  a family, valid creation time). "Belongs to another project" no longer
  fails a read; each row's project is checked in the snapshot.
- Each child is judged by decision 1 on its own row. A child is never
  reached from a more distant ancestor.

### 3. Grouping: each Session's own project and Location directory

**Key.** The pair (`N.projectID`, exact `N.location.directory` string) of
the native record that decision 1 admitted, which the same snapshot's row
has just matched. Including the project keeps DS-004's rule that lookalikes
from different owners are never merged.

**Unknown working directory** when the snapshot shows that OpenCode may
run the Session in a separate execution directory, or when that cannot be
checked. At `v2.6.6` the experimental `machines` feature stores one in
`session_v2.metadata` under `$opencode_experimental_cwd` and strips it from
the public record (`packages/core/src/session/cwd-store.ts`).

- **Check.** The row statement gains one column computed inside SQLite:
  `CASE WHEN metadata IS NULL THEN 0 WHEN typeof(metadata)='text' AND json_valid(metadata) THEN json_type(metadata,'$."$opencode_experimental_cwd"') IS NOT NULL ELSE NULL END`.
  `0` groups by the key; `1` or `NULL` is Unknown. If
  `pragma_table_info('session_v2')` does not declare `metadata` as `TEXT`,
  the statement without the column runs and every row is Unknown. Grouping
  never refuses admission.
- **Labels.** A private per-lifetime map from key to an ordinal in order of
  first release (1, 2, 3, …), bounded at 4,096 keys; an answer that would
  exceed it is unavailable with a fixed report. An answer dropped by a guard
  assigns none. The wire carries only `{"kind":"directory","ordinal":n}` or
  `{"kind":"unknown"}`.
- **Page order** (BR-010 specification choice): one section per group in
  order of first appearance among the roots of that response; roots keep
  their wire order inside a section; a group may recur on another page
  under the same ordinal. Nothing is sorted across responses.
- **Rejected:** real-path keys (foreign file-system reads, deleted
  directories); grouping by the stored execution directory (private,
  path-bearing, no runtime witness); a key without the project (merges
  owners).

### 4. Where a Session's records are: a prospective Session Store binding

A Loom Store is per project clone:
`<state>/loom/actions-v1/<digest(project id, project canonical path)>/ledger.sqlite`
(`src/plugin.ts:426–431`). Nothing recorded today says which Store holds a
given Session's records for a given database.

**Rule.** Every Loom instance whose placement source has bound a reader
records, in a Loom-owned binding registry, "Store *scope* (identity
*store_id*) holds records for Session S, written while the host database
was file R with device and inode (*dev*, *ino*)". It records this at the
Store's single ledger insert point, before the first ledger row for S in
that lifetime. A reader resolves an eligible S by looking up bindings for
its own proven R and S:

| Bindings found | Outcome |
| --- | --- |
| exactly one, and the named Store opens, passes its checks and reports the recorded `store_id` | read S's records from that Store |
| none, or the named Store reports another `store_id` | `not-linked` |
| two or more | `ambiguous`; never merged |
| the registry or the named Store cannot be read, or its format is unsupported | `unreadable` (transient; Retry) |

The serving instance's own Sessions follow exactly this rule. When the
bound scope is the owner's own, the owner's existing connection is used;
that is an optimization, not a different authority.

The exact registry schema, writer and reader protocol are contract
[Session Store binding (ARS-027)](../spec/ars-027-session-store-binding.md).

**Why per Session, not per directory.** The second revision proposed a
directory association recorded at setup. It gives silent wrong answers:

- a Session moved between projects or clones has rows in two Stores, but a
  directory lookup finds only the current one and shows a partial history;
- an instance in a subdirectory or under another spelling of a directory
  records a key that the Session's Location string does not match;
- a project whose canonical path changed has two Stores for one directory,
  which makes every Session there ambiguous.

A per-Session binding written where the rows are written makes a move
visible as `ambiguous`, and is exact for subdirectories and spellings. It
costs one registry write per Session per lifetime.

**Rejected:**

| Option | Why |
| --- | --- |
| Search Stores for rows with S's ID | A search, not a binding; opens Stores that nothing names; first revision. |
| Backfill bindings from each instance's own Store at setup | The rows' database is unknown: a Store can hold rows written against another profile's database. Also a bulk write disconnected from any read. |
| Fall back to the serving instance's own Store for unbound Sessions | Restores today's legacy history only when that instance serves, which BR-011 forbids. |
| Bind from the read path when an owner sees rows in its own Store | Browsing would write, and launch order would decide which Sessions get bound. |
| Hash OpenCode's `project.worktree` | Another OpenCode table; `worktree` keeps the first canonical path, so a moved project finds an old Store. |

**Consequence (stated, not a choice left open).** On the first run of this
release, every Session's history is `not-linked` until a Loom instance
writes a record for it. Older Sessions that are never touched again stay
`not-linked`, including those of the serving directory that today's
dashboard shows from its own Store. A Session with no Loom records at all
is also `not-linked`, because Loom cannot tell "never recorded" from
"recorded before binding". The page must word it that way, never as "no
records" (DS-004).

### 5. Route semantics

Every Session route first checks its handle as today, then judges S with
decision 1 on a fresh native read and snapshot, then resolves S's binding
with decision 4. Eligibility decides whether anything about S is shown; the
binding only decides where its records are read.

| Route | Outcomes |
| --- | --- |
| Rail, select | Unchanged bodies, plus `group` on rail rows (ARS-025 section 2). |
| Timeline, entry | Existing answer from the bound Store (ADR-007 rules unchanged; read boundary M from that Store); `changed` (T4) before anything else, as today; the uniform `unavailable` when S is not eligible or the read failed; for an eligible S without a usable binding, `{"status":"records-unavailable","reason":"not-linked"\|"ambiguous"\|"unreadable"}`. |
| Session statistics | Figures from the bound Store, or `records-unavailable`. The consolidated family figure only when every Session in the walk is bound to the same Store; otherwise only that figure is unavailable. Never added up across Stores; an unbound Session is never zero. |
| Actions and Plan | From the bound Store, or `records-unavailable`. Reporter links need each reporter's own eligibility. O2 unchanged. |
| Family links | Native family read and decision 1 per child; no Store needed. |
| Links in retained records | Shown only if the target is eligible on a fresh read now; a record never admits. |
| Generation evidence | The intervening-mark probe reads marks only when S is bound to the owner's own Store; otherwise it answers `unknown`, which can only make a handle unverified (ARS-024 L2). |
| Witness fallback (ADR-005 §B) | Unchanged: facts this lifetime witnessed. |

`records-unavailable` is served only after S is judged eligible on this
read, so it discloses nothing the rail does not. Only `unreadable` offers
Retry. Exact bodies: ARS-025 amendment.

## Implementation boundaries

| Boundary | File | Change |
| --- | --- | --- |
| Eligibility predicate | `src/placement-admission.ts` | Expected project from each row's native record, not the owner; no `realpath`. One function for F2 and after-close. |
| Placement reader | `src/placement-reader.ts` | `readLookup(request, projectID)` no longer takes the owner project for dashboard reads; the row statement adds the execution-directory column (ADR-011 section 8). Exposes the proven database identity (canonical path, `dev`, `ino`) of a bound, unlatched reader to the binding writer and resolver. |
| Native inventory | `src/native-family-inventory.ts` | No project filter; another project's row no longer fails the read; the `isLocal` pre-check becomes the shape check of decision 1 item 1. |
| Owner composition | `src/dashboard-routes.ts` (`composeDashboardOwners`, lines 160–180) | `isLocal` replaced by the eligibility predicate; `store`/`db` replaced by a Session Store resolver that each owner calls per request. |
| Roots catalog and bridge | `src/session-roots-catalog.ts`, `src/roots-source-bridge.ts` | Group key from the admitted row; ordinal map; `group` on rows. |
| Binding writer | `src/store.ts` (`insertLedger`, lines 675–681) and a new `src/session-store-binding.ts` | Before the INSERT, `binder.ensure(session_id)` per ARS-027 W2. A binding failure never reaches the ledger write. |
| Binding resolver and foreign Store reader | `src/session-store-binding.ts` | ARS-027 R1–R7. |
| Composition | `src/plugin.ts` | Builds the writer in every instance over the placement source's identity, `projectScope` and the Store's `store_id`; native tool paths keep `sessionIsLocal`. |
| Page | `src/dashboard-page.ts`, DS-004 | Sections, `records-unavailable` views. |

## Invariants and guarantees

| Guarantee | Owner | Enforcement | Falsified by |
| --- | --- | --- | --- |
| Launch order does not change eligible roots, groups or record outcomes | Predicate, inventory, resolver | No input depends on the serving instance | Instances in A and B, served in either order and concurrently: equal root sets across pages, equal group membership, equal outcome and content per root |
| No placed Session is shown | Predicate | `typeof(workspace_id)='null'` per row; G1, G2, E2 | A fixture root of another project with `workspace_id` set is refused on every route |
| Records come only from a Store a binding names for this database | Resolver | Lookup by proven R and S; `store_id` check; no listing of the state root | A Store with S's rows and no binding is never opened; a binding for another database identity is ignored |
| A Session's records are never merged across Stores | Resolver | Two bindings give `ambiguous` | A moved fixture Session with rows in two Stores is unavailable |
| Missing figures stay unavailable | Statistics owner | Consolidation only within one bound Store, all Sessions bound | A family with one unbound child shows no consolidated figure |
| Grouping discloses no path and bypasses no eligibility | Roots catalog | Ordinal or `unknown`; groups from admitted rows | Canary paths absent from every body |
| Browsing is read-only | Reader, resolver | `query_only`, read-only opens, no write statement | Database, registry and Store contents unchanged across browsing |
| Recording never depends on the binding | Binding writer | Failures absorbed; retried on next write | Registry made unwritable: ledger writes still succeed |

## Proof obligations

All on fixtures or disposable installed instances; none reads the
operator's live data or state.

1. **Eligibility.** Roots in three projects (one with no instance, one
   with a deleted directory), a placed root, an archived root, a fork,
   alias spellings, a child in another project than its parent. Every route
   admits and refuses the same Sessions. G1, G2 and E2 refusals unchanged.
   A Session admitted today stays admitted.
2. **Grouping.** A page given as A1, B1, A2: section A with A1 then A2,
   section B with B1; a continuation with A3 keeps A's ordinal; two projects
   with the same directory string form two groups; the execution-directory
   key gives Unknown; `metadata` not declared `TEXT` makes all Unknown and
   refuses none; the ordinal bound.
3. **Binding writer.** Written before the first ledger INSERT for S in a
   lifetime and once per lifetime; not written while the reader is unbound
   or latched; an unwritable or locked registry leaves ledger writes intact
   and is retried; two processes writing at once; every Store write that
   carries a Session's records passes through `insertLedger` (a test that
   enumerates the Store's session-keyed writes; `[unverified]` today).
4. **Resolver.** Each outcome of decision 4: one binding; none; another
   database identity only; a replaced database file (new inode); a replaced
   Store (other `store_id`); two Stores; a non-hex or symlinked Store path;
   a Store owned by another user or group-writable; an unsupported Store
   version; a missing registry; an unreadable registry. The resolver opens
   no Store other than the one named (asserted by an open spy).
5. **Launch order (BR-011).** Installed `v2.6.6`, two instances in different
   projects plus a third project with bound records and no instance: A then
   B, B then A, and concurrently; complete root sets, groups and each
   root's Timeline and figures compared. Separate profiles add nothing.
   Placed-root exclusion is proven on fixture databases only: stock
   OpenCode offers no way to place a root (research session
   `ses_d62ee9111ffe9JwJzr6VwGUZvq`).
6. **Legacy truthfulness.** A Store with S's rows and no binding gives
   `not-linked`, not empty, on Timeline, entry, statistics and Plans.
7. **Native paths unchanged.** Questions, delivery, reminders and recording
   still refuse a Session outside `sessionIsLocal`.
8. **Latency.** The registry lookup and second connection, measured on
   stated synthetic sizes under QS-006.

## Residuals and reconsider triggers

- **D-1 residual, now database-wide.** A future release that stops writing
  placement into `workspace_id` while keeping the guards' structure would
  let a placed Session from any project appear, until Loom ships a refusal.
  The user accepted this by extending D-1.
- **Binding trusts the writer's host inputs.** Store scope comes from
  `ctx.location.project`, as the Store itself does. Same-account software is
  trusted (ADR-004).
- **Exposure.** One loopback listener now shows every project's eligible
  history. ADR-004's shared-host trigger weighs more.
- **Reconsider if** the plugin API exposes a Session's workspace (replace
  the presumption with runtime agreement); OpenCode exposes the execution
  directory publicly; operators report many `not-linked` older Sessions
  they need (a trusted legacy source would need its own decision); a
  family's consolidated figure is often unavailable because of unbound
  children; the deployment becomes multi-user.

## Revision history

- **Third revision** (this). The user extended D-1 (`6b6d333d`). Removed
  the scope field, the limited-coverage notice and the withheld-scope
  states. Replaced the per-directory association with a per-Session binding
  written on the record-writing path, specified in ARS-027. Folded
  discovery and retained reading into one first usable slice, because the
  binding writer may not ship before its reader.
- **Second revision** (`553660ba`), after critic session
  `ses_d62ee9121ffeNuVee1yRH4OBCn`: withdrew the release-label registry, the
  invented reviewer acceptance, the Store search and cross-Store family
  figures; recorded that stock OpenCode has no per-row placement evidence.
- **First revision** (`9a2fe87d`).

## Changes to authoritative documents

- [D-1 (ADR-018)](../decisions/adr-018-opencode-host-data-contract-compatibility.md#d-1-decided-option-a-the-user-2026-12-19):
  extension note; guards unchanged.
- [Placement admission (ADR-011)](../decisions/adr-011-database-workspace-admission.md):
  section 6 item 2 per row; section 8 execution-directory column; section 7
  routes use the predicate.
- [Retained journal rows (ADR-007 "Whose rows")](../decisions/adr-007-retained-session-journal-and-entry-evidence.md#whose-rows):
  the Store is the bound Store.
- [Rail and Session route wire (ARS-025)](../spec/ars-025-family-dashboard-projection-and-wire.md#2-rail-roots-pages-catalogsessions):
  `group` on rail rows; `records-unavailable` body; global native read.
- [Compatibility status and watch (ARS-026 section 3)](../spec/ars-026-opencode-host-data-contract-and-compatibility-status.md#3-compatibility-status):
  no status change; watch facts W23–W26.
- [Single-owner catalog (ADR-004)](../decisions/adr-004-local-host-session-catalog-without-pairing.md):
  "several projects" trigger taken up.
- [Session Store binding (ARS-027)](../spec/ars-027-session-store-binding.md): new.
- [Journal design specification (DS-004)](../../design/design-spec/ds-004-loom-ltd-journal.md):
  section names, Unknown and the three `records-unavailable` views; the
  design owner's.

## Depends on

- [ADR-011 — Database workspace admission](../decisions/adr-011-database-workspace-admission.md)
- [ADR-018 — OpenCode host data contract compatibility](../decisions/adr-018-opencode-host-data-contract-compatibility.md)
- [ARS-026 — Host data contract and compatibility status](../spec/ars-026-opencode-host-data-contract-and-compatibility-status.md)
- [ADR-007 — Retained Session journal](../decisions/adr-007-retained-session-journal-and-entry-evidence.md)
- [ADR-013 — Whole-family reads](../decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md)
- [ARS-024 — Session reference registry](../spec/ars-024-session-reference-registry.md)
- [ARS-025 — Family dashboard projection and wire](../spec/ars-025-family-dashboard-projection-and-wire.md)
- [ARS-027 — Session Store binding](../spec/ars-027-session-store-binding.md)
