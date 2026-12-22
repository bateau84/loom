---
type: Architectural Design
title: ARD-022 — Find and open Sessions from every project in the serving database
description: "One read-only listener lists and opens eligible top-level Sessions from every project in the verified OpenCode database, whichever instance serves. Placement outside the serving directory needs recorded release evidence (D-1 is not extended); without it the rail shows the serving directory only and says why. Roots are grouped page-locally under neutral working-directory labels; a Session whose execution directory may differ from its Location goes under Unknown. Each Session's Loom records are found by its Session ID across Loom's own Stores."
tags: [architecture, history, dashboard, sessions, admission, placement, compatibility]
timestamp: 2026-12-22T00:00:00Z
---

**Status:** Proposed. Not implemented. Written against requirements commit
`b3d1a371` (BR-010 and BR-011 after the operator's scope choice A, Loom
answer `17515586-f513-4155-b7f9-fc8cbeb8cff3`) on top of the published code
at `8d8743b9`. On the user's current OpenCode 2.6.4 host the cross-project
part **cannot be admitted yet**: no release has recorded placement
evidence, and the probe that evidence needs may not be possible on a
stock host (see "What still blocks the user's host"). An independent
critique is recommended before implementation relies on this design.

# Find and open Sessions from every project in the serving database

## Problem and proposed solution

Today the local site lists only the top-level Sessions of the OpenCode
instance that won the port, in that instance's own project and directory.
Which Sessions a person can find therefore depends on which instance
started first. The operator chose (scope A) to find current and past
Sessions from every project in the serving process's verified database,
including projects with no running instance, grouped by each Session's own
working directory, with the same result whichever compatible instance
serves.

The design keeps one listener and one owner, and changes three things:

1. **Which roots are listed.** When the serving OpenCode release has a
   recorded placement check, the owner reads OpenCode's own global Session
   list (all projects) and admits each root with the existing placement
   snapshot, now judging each row against its own project. Without such a
   record it keeps today's list (the serving directory only) and the page
   says that other directories and projects are withheld and why. D-1's
   presumption is never used outside the serving project and directory.
2. **How they are grouped.** Each root carries a neutral group token: a
   working-directory ordinal that stays the same for the owner's lifetime,
   or **Unknown working directory**. The page groups each page's roots in
   order of first appearance, as BR-010 specifies.
3. **Where each Session's Loom records are read from.** Loom keeps one
   Store per project. To open a Session from another project, the owner
   finds the one Loom Store that holds records for that Session ID, among
   Loom's own Stores, and reads it read-only. Timeline, entry, recorded
   statistics and Plans read from that Store. The same rule applies to the
   serving project's own Sessions, so the serving instance never sees more
   than another would.

**Example.** The database holds projects Atlas (instances running in
`~/src/atlas`), Beacon (running in `~/src/beacon`) and Cairn (no instance
running; Loom recorded work there last week). Atlas wins the port.

- *With a recorded placement check for the running release:* the rail's
  first page holds roots from all three projects in OpenCode's
  recent-update order, for example A1, B1, A2, C1. They appear in three
  sections, "Working directory 1" (A1, A2), "Working directory 2" (B1) and
  "Working directory 3" (C1). Opening C1 reads Cairn's Loom Store, which
  holds C1's records, and shows C1's Timeline and recorded activity. If
  Beacon had won the port, the same roots, groups and figures would
  appear; only the handles and ordinal numbers would differ.
- *Without such a record (today on 2.6.4):* the rail lists A1 and A2 only,
  in one section, and says: Sessions from other directories and projects
  aren't shown, because Loom has no recorded check of how OpenCode 2.6.4
  records workspace placement; a Loom update that records this check will
  show them. If Beacon had won, it would list B1 only, with the same
  notice. Nothing claims the list is complete.

**Important limits.** Cross-project discovery lags each new OpenCode
release until its placement check is recorded and shipped in a Loom update.
A Session whose execution directory may differ from its Location goes under
**Unknown working directory**. Labels never show paths. Records of a
Session found in two Loom Stores are not merged; that Session's history is
unavailable.

## Satisfies

| Obligation | Disposition |
| --- | --- |
| [BR-010, installed Session timeline increment](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md#installed-session-timeline-increment): find roots across every project of the verified database, including inactive projects; no separate databases, profiles or placed Sessions; membership alone grants nothing | Satisfied by decisions 1–3 and 5 **when the serving release has recorded placement evidence**. Without it the increment is withheld with an explanation (decision 1), as BR-011's D-1 scope limit requires. |
| BR-010: group by each Session's own established working directory, neutral distinguishable labels, **Unknown working directory**, no new path disclosure, page-local order | Satisfied by decision 4 and the rail contract. Exact visible label text belongs to [DS-004](../../design/design-spec/ds-004-loom-ltd-journal.md). |
| BR-010: opening a root selects it for the Timeline and recorded statistics; grouping changes no family, count or access | Satisfied by decisions 5 and 6. |
| BR-010: archived roots and forks independently listed; missing parent not root evidence; children only through the immediate parent | Unchanged rules of ADR-013 and ARS-025 section 2; decision 2 only removes the owner-project filter. |
| [BR-011](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md): with the same database, evidence, permissions and established placement, launch order must not change which Sessions can be found and read; listener ownership grants no evidence access | Satisfied by decisions 1, 2 and 5: with recorded evidence, no admission or Store choice depends on the serving instance. Without evidence the precondition "same established placement" does not hold, and the withheld scope is explained. |
| BR-011, D-1 scope limit: D-1 only within the serving project and directory; elsewhere placement established without D-1, otherwise safe, explained refusal and no claim of completeness | Satisfied by decision 1. |
| BR-011, version independence within the D-1 scope | Preserved: the serving-directory scope compares no version. Only the widening to other directories and projects depends on a recorded label, which BR-011 requires ("an unknown label alone cannot substitute for placement evidence"). |
| [BR-012, Session statistics by scope](../../requirements/requirements/learning-retrospectives/br-012-session-statistics-by-scope.md): independent counts; missing figures unavailable, not zero | Decision 6: each Session's figures come from its own Store; a family whose recorded Sessions span Stores has no consolidated figure. |
| [OC-003, protected source and derived-report access](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md) | No new text leaves the owner: a group token, a scope word and a reason code. The metadata check returns one integer from inside SQLite. |
| [QS-006, progressive history navigation](../../requirements/quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md) | Rail bounds unchanged (50 rows per native page, 6 native pages, stop at 20 rows, at most 69). The Store lookup adds per-read latency, to be measured under QS-006's latency measure; no target is assumed. |

Not satisfied here: the placement evidence record for any release, the
visible wording (DS-004), installed acceptance, and the open questions at
the end.

## Constraints

- **D-1 is not extended.** Its presumption applies only to a Session whose
  project is the serving instance's project and whose directory resolves to
  the serving instance's directory, with no workspace (today's
  `sessionIsLocal`, `src/plugin.ts:518–522`). Every other Session needs
  placement established without D-1.
- **No new placement basis is invented.** BR-011 names three ways placement
  is established: runtime agreement, recorded release evidence, D-1. For
  whether a Session belongs to a workspace there is no runtime witness: the
  plugin API omits `workspaceID` at 2.6.4 (`Location.PublicRef`,
  `packages/schema/src/location.ts`). So outside the D-1 scope only
  recorded release evidence remains.
- **Everything ADR-011, ADR-018 and ARS-026 guarantee is kept**: the proof
  that the database is the host's own, the read-only controls and latches,
  the D-1 guards G1 and G2, per-row agreement with the native record, the
  explained refusals and the status route.
- **One database, one profile.** Only the database the serving process holds
  (ADR-011 section 3) is read. Separate OpenCode profiles and databases are
  never combined.
- **No path disclosure.** No path, directory name or basename reaches the
  browser, the status, `loom_agents` or a warning.
- **Read-only.** Browsing writes no OpenCode record and no Loom Store
  content, and changes no work or selection.

## System structure and responsibilities

| Component | What it does | Change |
| --- | --- | --- |
| Placement source (`src/dashboard-placement.ts`) | Binds the one placement reader and owns the compatibility status | Also decides, once per lifetime, the **scope**: `all-projects` when the serving host's reported version has a recorded placement check, else `serving-directory`. Reports it in the status. |
| Placement-evidence registry (new constant module) | Lists the OpenCode version labels whose placement meaning has an accepted evidence record | New. Empty until a record is accepted. A static test ties every entry to its record. |
| Placement reader (`src/placement-reader.ts`) | One read-only snapshot of the host database per read | The row statement also returns whether a Session's metadata holds OpenCode's experimental execution-directory key (decision 4). |
| Admission predicate (`src/placement-admission.ts`) | Judges a snapshot's rows against their native records; used inside and after the snapshot (rule R8) | Judges each row against **its own native record's project**, and in `serving-directory` scope also against the owner's project. One predicate, both callers, as today. |
| Native inventory (`src/native-family-inventory.ts`) | Reads roots and immediate families from `ctx.session.list` | In `all-projects` scope, roots use `{ parentID: null }` and families `{ parentID }` with no project filter; a row of another project no longer fails the read. In `serving-directory` scope, unchanged. |
| Roots catalog (`src/session-roots-catalog.ts`) and route owner | One rail page; select | Rows gain a group token; the page answer gains `scope`. Admission uses the scope's rule. |
| Store locator (new, inside the owner) | Finds which Loom Store holds a Session's records | New (decision 5). Stateless per request. |
| Foreign Store reader (new, inside the owner) | Reads another project's Loom Store read-only for one request | New. Never migrates or writes. |
| Timeline, entry, statistics and Plan owners | Answer the Session routes | Take the Store the locator returns instead of the owner's fixed Store. |
| Page (`src/dashboard-page.ts`) and DS-004 | Render | Group sections, the scope notice. Wording is DS-004's. |

## Decisions

### 1. Where placement outside the serving directory comes from: a recorded check of the running release

**Rule.** A root is admitted on one of two bases, and on no other:

- **D-1 basis**: the Session passes today's `sessionIsLocal` (owner project,
  owner's workspace, real directory equal to the owner directory). The
  existing D-1 presumption and guards apply.
- **Release-evidence basis**: the serving host's reported version label
  (`host.version` as ARS-026 section 3 sanitizes it) is a key of the
  placement-evidence registry. Then any Session whose snapshot row has no
  workspace and agrees with its native record is admitted, in any project
  and directory.

The scope is fixed for the owner's lifetime, because the label is read once
at setup (ARS-026 E3). The release-evidence basis admits a superset of the
D-1 basis with the same row predicate, so under it D-1 decides nothing.

**What a placement evidence record must contain.** BR-011 leaves the method
to architecture. A record for version V is accepted only with all of:

1. the source facts at V's tag that the D-1 meaning rests on: Session create
   and move write `workspace_id` from `location.workspaceID ?? null`, a fork
   copies its parent's, the row is read back as `workspaceID`
   (`session/projector.ts`, `session/info.ts`, W14–W15), and the `session_v2`
   and `workspace` definitions (S1) record placement nowhere else;
2. BR-011's "placement meaning per release" probe on an installed V: a
   Session that a second instance with a workspace provider placed in a
   workspace is refused, while an unplaced one is admitted, **repeated for a
   root in another project and directory than the serving instance**; and
3. an independent reviewer's acceptance of the record.

Records live at
`docs/architecture/qualification/placement-evidence-<version>.md`. A release
that the release watch reports as changed in W10, W11, W14, W15, W23 or S1
gets no entry without a new record.

**Alternatives.**

| Option | Mechanism | Why it loses or wins |
| --- | --- | --- |
| A. Extend D-1 to every project and directory | Presume `workspace_id IS NULL` means unplaced everywhere | Simplest and release-independent, but the user explicitly did not accept that risk outside the original scope (BR-011 scope limit). Not available to architecture. |
| B. Refuse only when the database has workspace rows | Admit other projects while `workspace` is empty | A different presumption (it still assumes `workspace` is the only record of placement). It was D-1's option B, not chosen; using it here would invent an approval. |
| C. Runtime witness | Ask OpenCode for each Session's workspace | Not available: the plugin API strips `workspaceID` (ADR-018 option C). Stays a reconsider trigger. |
| D. Executable digest of checked builds | Bind evidence to bytes, as ADR-012 did | Breaks BR-011 installation independence: the same release from another package manager has another digest. |
| **E. Recorded evidence keyed by the reported version label (chosen)** | Constant registry, exact label match | The only basis BR-011 leaves. The label is what BR-011's verification compares. Residual: a non-upstream build that reports a checked label but places Sessions differently. That is inside ADR-018's trust model (same-account software is trusted; hostile builds are outside it). |

**Consequences.** On a release without a record the site behaves as today
for its own directory and explains the rest. Every new OpenCode release
withholds the cross-project scope until a Loom update records its check.
This follows from D-1 not being extended, and is the user's open question
in BR-011 ("Whether the user accepts the same risk for additional
directories or projects remains open").

### 2. Which native catalog: the global list when the scope is all projects

At v2.6.4 `ctx.session.list` is OpenCode's `Session.list` with every filter
optional (`packages/core/src/plugin/host.ts`: `list: sessions.list`;
`SessionStore.list` adds a project, directory or parent condition only when
given, and `ListAllInput` exists at v2.5.1, v2.6.1 and v2.6.4). Neither
`session.list` nor `session.get` runs the per-Session Location middleware
(`packages/protocol/src/groups/session.ts`), so reading a Session of
another project boots no Location and loads no plugin for it.

- **`all-projects`:** roots are read with `{ parentID: null, limit: 50 }`;
  a family with `{ parentID, limit: 2001 }`. The native row checks of
  ADR-013 stay (simple ID, no repeat, requested parent, no fork in a family,
  valid creation time); "belongs to another project" stops failing the
  read, and the project becomes a per-row fact checked by the snapshot.
- **`serving-directory`:** unchanged: `{ project, parentID: null }` and
  `{ project, parentID }`, then `sessionIsLocal`.

Keeping the project-filtered list when the scope is withheld avoids sparse
pages: a global list full of withheld rows would push the serving
directory's roots behind the six-page scan bound. Reading the catalog from
the database instead was rejected in ADR-011 (option D) because it reads
title text, and the global native list makes it unnecessary.

### 3. Per-row admission: each row against its own project

ADR-011 section 6 is kept with one change: item 2's "`project_id` = owner
project = `N.projectID`" becomes "`project_id` = `N.projectID`, and in
`serving-directory` scope also = owner project". Directory equality, no
workspace, the update-time check, the binding contradiction and the
"owner is unplaced" item are unchanged. In `all-projects` scope no
`realpath` of another project's directory is taken: the native and
database directory strings must be equal, and the directory may no longer
exist (inactive projects stay listed).

The in-snapshot decision of the F2 lookup and the after-close decision keep
using one function (R8). Every route that admits a Session (rail, select,
Timeline, entry, statistics, Plan reporter links, family links, question
links) uses this rule instead of calling `sessionIsLocal` directly. Native
tool paths that use `sessionIsLocal` (questions, delivery, reminders) are
**not** widened.

### 4. The working directory used for grouping, and when it is Unknown

**Rule.** A root's group key is the exact `location.directory` string of
the native record that admitted it, which the same snapshot's row has just
matched, **unless** that snapshot shows that OpenCode holds a separate
execution directory for the Session. Then, and whenever that cannot be
checked, the root goes under **Unknown working directory**.

**Why.** At v2.6.4 a Session's Location directory is where it was created
or moved to. OpenCode can also keep a separate execution directory, written
by its experimental `machines` feature into `session_v2.metadata` under the
key `$opencode_experimental_cwd` and stripped from the public record
(`packages/core/src/session/cwd-store.ts`, `cwd.ts`). With that key present,
the Location directory may not be where the Session works, and the
execution directory itself has no runtime witness. The OpenCode host on
which this design was written (2026-12-22) offers its agents machine-named
paths and a tool that changes a Session's working directory, so the case is
realistic. Whether that tool writes this key was not verified.

**Check.** The placement reader's row statement gains one column computed
inside SQLite: `0` when `metadata` is SQL `NULL`, `1` or `0` for whether a
valid JSON text `metadata` has that key, and `NULL` for anything else. Only
this integer leaves SQLite. If `pragma_table_info('session_v2')` does not
show `metadata` declared `TEXT`, the statement without the column runs and
every row is Unknown. Grouping evidence never refuses admission.

**Alternatives.** Grouping by the Location directory always is simpler but
silently mislabels Sessions with an execution directory. Reading the stored
execution directory and grouping by it would read a private, path-bearing,
experimental value with no runtime agreement, and it changes on every
directory change. Grouping by real path would stat other projects' paths
and fail for deleted directories. Two spellings of one directory therefore
form two groups; that never merges distinct directories.

**Labels.** The owner keeps, for its lifetime, a private map from group key
to an ordinal assigned in order of first release (1, 2, 3, …). The browser
receives only the ordinal or `unknown`. An answer dropped by a guard
assigns no ordinal. The map is bounded (`GROUP_ORDINAL_BOUND`, 4,096 keys);
an answer that would exceed it is unavailable with a fixed report, as the
owner's other table bounds are. The ordinal discloses only how many
distinct directories this lifetime has already shown.

### 5. Which Loom Store holds a Session's records: the one with records for its Session ID

Loom keeps one Store per project identity:
`<state>/loom/actions-v1/<digest(project id, project canonical path)>/ledger.sqlite`
(`src/plugin.ts:426–431`). Another project's canonical path is not
available to the serving instance, the Store records no project identity,
and clones of one repository share a project ID but have separate Stores.

**Rule.** For Session S on one request, the Store locator considers every
candidate Store: the owner's own Store and every other
`actions-v1/<name>/ledger.sqlite` under the serving instance's own Loom
state root that is a regular file, not a symbolic link, owned by the
process user and not group- or other-writable, at most
`STORE_CANDIDATE_BOUND` (256) candidates. In each it asks only whether a
ledger row with `session_id = S` that ADR-007's "Whose rows" would not
exclude as a `system` row exists. The result is:

| Result | When | Routes |
| --- | --- | --- |
| **bound** | exactly one readable candidate has such a row | read S's records from that Store |
| **none, complete** | no candidate has one and every candidate was readable | S has no Loom records: the existing empty Timeline and statistics wording |
| **none, incomplete** | no readable candidate has one and at least one was unreadable | unavailable (transient; Retry) |
| **ambiguous** | two or more readable candidates have one | unavailable; records are never merged across Stores |

A candidate that cannot be read is skipped when S is bound elsewhere; its
records are "records it cannot read", which ADR-007's fixed coverage note
already covers. The owner's own Store is a candidate like any other, so the
serving instance gets the same binding as any other instance would.
Session IDs are unique, so a match is positive evidence that the Store
holds S's records. Nothing is cached between requests: a Store that gains
S's records later is seen by the next read.

**Alternatives.**

| Option | Why it loses or wins |
| --- | --- |
| Digest of the project ID and OpenCode's `project.worktree` | Reads another OpenCode table and a path, and `worktree` keeps the first canonical path (`upsertProject` never updates it). For a moved project it finds the old Store and silently shows older history only. |
| A project marker that each Loom setup writes beside its Store | Adds a persisted format and a write at setup; Stores written before the change are unmatched until their project runs again, so inactive projects would show no history. Clones still need a directory rule. |
| Ask the project's running Loom instance | Fails for inactive projects, which the requirement includes. |
| **Session-ID presence across Loom's own Stores (chosen)** | No new write, no new OpenCode coupling, works for Stores written by earlier Loom versions and for clones, detects ambiguity. Cost: one indexed lookup (`ledger_session`) per candidate per request. |

**Foreign Store reader.** A bound Store other than the owner's own is
opened for one request and closed before the answer is released. It never
creates the file, never runs DDL or a migration, sets `query_only` and
`busy_timeout = 0`, and runs only the owners' existing read statements plus
the presence statement, inside one read transaction. Opening may create the
WAL sidecars in Loom's own state directory; that is allowed, and no Store
content is written. It accepts only Store formats the current readers can
read without migration (`PRAGMA user_version` and the private schema
generation the own-Store reader checks); otherwise the route is
unavailable. The connection stays on the owner's thread (ARS-026 rules).

### 6. Authority for an opened Session in another directory or project

Every Session route first admits S with decision 3 on a fresh native read
and placement snapshot, then locates its Store with decision 5. Admission
decides whether anything about S is shown; the Store binding only decides
where its records are read.

| Route or link | Rule |
| --- | --- |
| Timeline, retained answer (ADR-007) | S's rows from its bound Store, ADR-007 "Whose rows" unchanged; read boundary M is that Store's own largest ledger `seq`. The witnessed fallback (ADR-005 §B, `8ae14312`) still applies only to facts this lifetime witnessed. |
| Entry (ADR-007) | From S's bound Store. A question Session link needs that Session's own admission. |
| Recorded activity (ARS-020, BR-012) | Each Session's figures from its own bound Store. A consolidated family figure needs every Session in the walk that has records to be bound to the **same** Store; otherwise it is unavailable, never a partial sum or zero. |
| Actions and Plan (ADR-006) | From S's bound Store. Plan reporter links need each reporter's own admission. The O2 rule (an issued handle's Plan without fresh admission) is unchanged. |
| Family links and children (ADR-013) | The family read of decision 2; each child admitted by decision 3. A child is never reached from a more distant ancestor. |
| Stale retained links | A Session named in a retained row is linked only if it is admitted by a fresh read now. A retained reference never admits. When the target is not admitted, no link is shown and nothing says why (existing rule). |
| Generation evidence (ADR-014, ARS-024) | The intervening-mark probe reads only the owner's own Store, where only D-1-scope Sessions have marks. For every other Session it answers `unknown`, which can only make a handle unverified (ARS-024 L2), never admit or refuse. |

## Main flows

**Rail page, `all-projects`.** Observe, read the global roots page, take
one placement snapshot of its rows, admit each row against its own project,
assign group tokens, issue handles, stop on the existing bounds, release.
Whole native pages only.

**Rail page, `serving-directory`.** Today's flow, plus group tokens and
`scope: "serving-directory"`. The page shows the scope notice above the
list. "No more Sessions" is worded as the serving directory's, never as all
Sessions.

**Open a root from another project.** Timeline request with the handle →
fresh `get` → snapshot → admitted under the release-evidence basis → Store
locator → bound to Cairn's Store → read-only connection → ADR-007 read →
close → release. Recorded activity repeats the admission and the lookup.

**Coverage of states.** Basis D-1 or evidence; root in the serving
directory, another directory of the serving project, another project, an
inactive project, a deleted directory; with or without an execution
directory; Store bound, none (complete or not) or ambiguous; Store in the
current or an older format.

## Invariants and guarantees

| Guarantee | Precondition | Owner | Enforcement | Falsified by |
| --- | --- | --- | --- | --- |
| No Session outside the D-1 scope is shown without recorded evidence for the serving release | Scope fixed at setup | Placement source and admission predicate | Scope decided from the registry; predicate requires owner project in `serving-directory` scope | A fixture host with an unrecorded label and a root in another project or directory: the root never appears in any route |
| No placed Session is admitted in any scope | Per-read snapshot | Admission predicate | `typeof(workspace_id) = 'null'` on every row | A placed root of another project on a recorded label is refused |
| Launch order does not change found or readable Sessions | Same database, Loom state root, recorded label | Native inventory, predicate, Store locator | No input depends on the serving instance in `all-projects` scope | Start A then B, B then A and concurrently: equal root sets across pages; each root's Timeline and figures equal |
| A Session's records come from exactly one Store, or none | Session IDs unique | Store locator | Presence test across all candidates per request; ambiguity unavailable | A Session with rows in two Stores is unavailable; with rows in one, shows them |
| Grouping never discloses a path or bypasses admission | — | Roots catalog | Wire carries an ordinal or `unknown` only; groups formed from admitted rows | Canary paths absent from every body; Unknown contains only admitted roots |
| Read-only | — | Placement reader, foreign Store reader | ADR-011 controls; `query_only`, no write statement, no DDL | Database and Store content byte-identical (excluding sidecars) before and after browsing |
| Missing figures stay unavailable | — | Statistics owner | Per-Session binding; consolidated only for one Store | Cross-Store family shows no consolidated figure; an uncounted Session is not zero |

## Failure handling and explanations

| Failure | What the user sees |
| --- | --- |
| No recorded check for the serving release | Rail notice: names the reported version (or that none was reported), that Loom has no recorded check of how this release records workspace placement, that other directories and projects are therefore not shown, and that a Loom update recording the check helps. No Retry. Same reason in the status, `loom_agents` and the warning line. |
| Placement source unavailable, latched or unsupported | Unchanged (ARS-026 section 4). |
| Store ambiguous, older format, or none with unreadable candidates | The Session's existing unavailable wording ("History isn't available for this Session right now", with Retry). The unavailable body stays uniform. This is a known limit; a Session-level reason would need its own contract and DS-004 wording. |
| Group ordinal table full | That rail answer unavailable, fixed report; restart resets it. |
| More than 256 candidate Stores | Store lookups unavailable, fixed report. |

**Security.** The assets are other projects' Session titles and Loom
records. The audience is unchanged (local host, single-user workstation,
ADR-004), but one listener now exposes every project's eligible history
instead of one project's. ADR-004's shared-host reconsider trigger applies
with more weight. Cross-site and loopback rules are unchanged.

## Impact

- **Who benefits:** the operator, who finds work without knowing which
  instance started first.
- **New burdens:** each OpenCode release needs a placement evidence record
  and a Loom update before cross-project discovery returns on it; the
  probe the record needs may require a workspace provider that a stock
  install does not offer. Maintainers carry the record process; the
  operator carries the lag.
- **Changed meanings:** "the Sessions of this site" now means those of the
  database, not of the serving instance; "No more Sessions" must say which
  scope ended.
- **Power:** listener ownership no longer decides what is visible.
- **Other uses:** the Store locator could be reused to aggregate history
  across projects; it stays inside the dashboard owner, read-only and per
  request.

## Verification and remaining uncertainty

### Confirmation

1. **Scope decision.** Fixtures with the registry injected at composition
   (never by configuration): an unrecorded label, a recorded label, an
   absent and an empty label. Only the recorded label gives
   `all-projects`; the others give `serving-directory`, with the same rail
   as today for the serving directory.
2. **Admission.** On a recorded label: roots of three projects, one with no
   instance, one with a deleted directory, a placed root, an archived root,
   a fork, alias spellings; each route (rail, select, Timeline, entry,
   statistics, Plan links, family links) admits and refuses the same
   Sessions.
3. **Grouping.** A page supplied as A1, B1, A2: A then B with A1, A2 and B1;
   a continuation with A3 keeps A's ordinal; two similar directory names;
   a root with the execution-directory key (Unknown); `metadata` not
   declared `TEXT` (all Unknown, none refused); identically titled roots.
4. **Store locator.** Bound, none-complete, none-incomplete, ambiguous;
   own Store and a foreign Store; an older-format foreign Store; a foreign
   Store whose sidecars are absent; more than 256 candidates. Store content
   unchanged after each read.
5. **Launch order (BR-011).** On installed instances with a recorded label:
   A then B, B then A and concurrently, plus a third project with retained
   Sessions and no instance; compare complete root sets across pages and
   each root's Timeline and figures. Separate profiles and placed Sessions
   add no entries.
6. **Unchanged scope.** On the user's 2.6.4 today: the serving directory's
   list, Timeline and figures equal the current build's, plus the notice;
   no regression in ARS-026 refusals.
7. **Latency.** Store lookup on the user's real state root (27 Stores,
   about 9.4 GB, observed 2026-12-22) measured under QS-006's latency
   measure for the Timeline first page.

### What still blocks the user's host

Cross-project admission on 2.6.4 needs a placement evidence record for
2.6.4. Its source facts are already recorded (ADR-018 "Evidence", 2.6.4
column: `projector.ts:192,1023,1050`, `info.ts:46`, the live `session_v2`
and `workspace` definitions). **Missing: the installed placement probe.**
It needs a Session placed in a workspace by a second instance. At v2.6.4
workspace providers are core services (`packages/core/src/workspace/provider.ts`)
and the plugin registration surface offers none
(`packages/plugin/src/promise/registration.ts`). Whether a stock 2.6.4 can
place a Session in a workspace without credentials is **unverified**. The
smallest check: read v2.6.4 for a built-in provider reachable from the CLI
or SDK and, if one exists, run the probe in a disposable data directory. If
none exists, whether source facts plus a Loom-side refusal on a fixture
database count as recorded evidence is the requirements owner's decision
about BR-011's verification; this design does not assume it.

### Open questions (owner: requirements owner, then the user)

1. **Per-release lag.** With D-1 not extended, cross-project discovery
   stops on every new release until a record ships. Does the user accept
   that, or extend D-1 (BR-011's open question)? Blocking only for the
   product promise on new releases; not for implementation.
2. **Writer release.** "Placement established for a release" is realized
   for the **serving** release. A row written by another instance of an
   unchecked release on the same database is judged by the serving
   release's evidence. Loom cannot see which release wrote a row. If the
   requirement means every writing release, the extended scope needs a new
   decision. Non-blocking under the literal reading.
3. **Sessions with an execution directory.** They go under Unknown. If the
   owner wants them grouped by that directory, the private value must be
   read and its meaning recorded per release. Non-blocking.

### Reconsider if

The plugin API exposes a Session's workspace (replace decision 1's evidence
registry with runtime agreement); OpenCode exposes a Session's execution
directory publicly (decision 4); the user extends D-1; the Store lookup's
measured latency is unacceptable (consider a per-lifetime index with
per-read revalidation); operators often meet ambiguous or older-format
Stores (a Session-level reason contract); the deployment becomes
multi-user.

## Implementation slices

Each slice can be verified on its own. The first two change nothing visible
on 2.6.4 except the notice and grouping.

1. Scope decision, registry, status field, the generalized predicate,
   global inventory mode and the rail `scope` with its notice. Proven on
   fixtures with an injected label (confirmation 1, 2, 6).
2. Grouping: the metadata column, group tokens, ordinal table, page
   sections (confirmation 3).
3. Store locator, foreign Store reader and the route owners' per-Session
   Store, including the consolidated-statistics rule and `unknown` marks
   outside the D-1 scope (confirmation 4).
4. Evidence record for 2.6.4, if the probe is feasible, then installed
   launch-order acceptance (confirmation 5, 7).

Installed proof of slices 1–3 on 2.6.4 shows only the serving directory.
Cross-project behavior on a real host is unproven until slice 4.

## Changes to authoritative documents

- [Placement admission per row (ADR-011)](../decisions/adr-011-database-workspace-admission.md):
  section 6 item 2 compares each row with its own native project (decision
  3); section 8 adds the metadata column. Amendment note added.
- [Rail wire (ARS-025 section 2)](../spec/ars-025-family-dashboard-projection-and-wire.md#2-rail-roots-pages-catalogsessions):
  rail rows gain `group`, the page answer gains `scope`. Amendment added.
- [Compatibility status and release watch (ARS-026 section 3)](../spec/ars-026-opencode-host-data-contract-and-compatibility-status.md#3-compatibility-status):
  the status gains `scope`; the "no version comparison" rule gains the
  evidence-registry exception; the watch gains W23–W26. Amendment added.
- [Single-owner catalog (ADR-004)](../decisions/adr-004-local-host-session-catalog-without-pairing.md):
  its "several projects at once" reconsider trigger is taken up here. Note
  added.
- [Retained journal rows (ADR-007 "Whose rows")](../decisions/adr-007-retained-session-journal-and-entry-evidence.md#whose-rows):
  "the project Store" becomes the Store decision 5 binds. Amendment added.
- [Journal design specification (DS-004)](../../design/design-spec/ds-004-loom-ltd-journal.md):
  group sections, labels and the scope notice wording. Not edited here; the
  design owner's.

## Depends on

- [ADR-011 — Database workspace admission](../decisions/adr-011-database-workspace-admission.md)
- [ADR-018 — OpenCode host data contract compatibility](../decisions/adr-018-opencode-host-data-contract-compatibility.md)
- [ARS-026 — Host data contract and compatibility status](../spec/ars-026-opencode-host-data-contract-and-compatibility-status.md)
- [ADR-007 — Retained Session journal](../decisions/adr-007-retained-session-journal-and-entry-evidence.md)
- [ADR-013 — Whole-family reads](../decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md)
- [ARS-024 — Session reference registry](../spec/ars-024-session-reference-registry.md)
- [ARS-025 — Family dashboard projection and wire](../spec/ars-025-family-dashboard-projection-and-wire.md)
