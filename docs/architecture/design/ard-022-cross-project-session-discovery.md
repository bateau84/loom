---
type: Architectural Design
title: ARD-022 — Find Sessions from every project in the serving database
description: "First milestone of scope A with D-1 extended: one read-only listener lists eligible top-level Sessions from every project and directory in the verified OpenCode database, whichever instance serves, grouped page-locally by each Session's own project and Location directory or under Unknown working directory. History reading is unchanged: Sessions the serving instance has always read keep today's path through its own Store; any other eligible Session answers a closed history-unavailable body that never reads as empty. Read parity across launch orders is not claimed. Reading beyond the milestone needs provenance that no committed Store row carries; the design assesses per-row host-database provenance and asks one question about Sessions with older records."
tags: [architecture, history, dashboard, sessions, admission, placement, stores]
timestamp: 2026-12-23T00:00:00Z
---

**Subsequent implementation.** [ARS-025 cross-project history](../spec/ars-025-family-dashboard-projection-and-wire.md#cross-project-history) implements the per-row approach in section 6 for the All sessions view. It separates unverified records behind an operator grant. The first milestone described below remains the project journal at `/journal`.

**Status:** Proposed, seventh revision. The server side of milestone 1 (catalog,
history owners and their composition) and the rail wire and page of its browser
side are implemented on local branches, not released (see "Implementation
status"). It realizes scope A
(Loom answer `17515586-f513-4155-b7f9-fc8cbeb8cff3`) and the user's
extension of D-1 (Loom answer `6b6d333d-d27b-4ae1-b35c-57fecd65f2d7`) as
accepted in requirements commit `136370cd` (BR-011) and design commit
`4983ab26` (DS-004 rail), with DS-004's first-milestone text at `3e86bfbf`,
all merged into this branch, so the linked BR-011 and DS-004 are that
authority. The exact rail wire, decoder and page grouping are in ARS-025
section 2. The fifth and sixth revisions answer critic session
`ses_d623fb664ffex1OmSMGPZRB2S3` on `7ff3ca32` and `9cbc2a23` (see "Revision history").
OpenCode facts are cited at `v2.6.6`, the tested reference; no version is
compared at runtime.
The seventh revision (BR-010 at `450a3c77`) releases each admitted
directory group's exact path on rail rows for display. It is proposed, not
reviewed. Its directory part is implemented on a local, unreleased branch
based on `983f817f` (decision 3, "Path for display"; "Implementation status").

**Readiness.** Milestone 1 (decisions 1–5) is ready for implementation. It
is a partial, discovery-only increment of BR-010 and BR-011: it gives the
same listed Sessions whichever instance serves, **not** the same readable
history.
Reading other Sessions' history beyond it is assessed, not settled
(decision 6), and depends on one answer about older records (the question
at the end).

# Find Sessions from every project in the serving database

## Implementation status

Implemented on the local branch `impl/ard022-server-composition-1533d57f` (server only, not merged, not released). It joins the catalog slice
(`1533d57f`), the history owners (`6767a792`: the registry's `local` flag, the Timeline, entry, statistics and Actions/Plan answers) and the governing
specification (`b52c0bc6`). The browser side is a separate slice on the local branch `impl/roots-wire-browser-rail-5c31aa49`, which merges both (below).

| Part | State |
| --- | --- |
| Global native root list, no project or directory input (decision 2) | Done: `NativeFamilyInventory.roots`. |
| Per-row eligibility under the row's own project (decision 1) | Done for the rail and select (`admitSnapshot` with `WHOLE_DATABASE`, one function for the in-snapshot and after-close decisions, R8) and, through `awayComposition` (`src/foreign-history.ts`), for X of the Timeline, entry and statistics routes: their placement snapshots run under the `database` scope, and a record the path check refused is `eligible-elsewhere` exactly when that snapshot admitted it. Where the path check admits a record its project is the owner's, so those routes answer as before. |
| Scope per issued row (ARS-024 "Who passes which scope") | Done: the rail and select await the owner's `sessionIsLocal` on each native record before its placement snapshot and pass `issueScopedAnswer` `readable-here` only when it returned true and the snapshot admitted the row; every other admitted row is `eligible-elsewhere`. A path check that throws fails the request. Scope never changes a listed row, its order, group or any byte. |
| Execution-directory column, opaque group token and `unknown` (decision 3) | Done as data (`RootsPage.rows[].group`), sent by the roots route owner and read by the page on the browser slice below. |
| Decision 4: families of a readable parent, B1 | Done: `NativeFamilyInventory.family(parentID, project)`. The Timeline and statistics owners pass the project of the parent's own record from the read that admitted it (each descendant's from the family read that admitted it); a row of another project still fails the read. A child that is not readable here has no link. |
| Decision 5: reading routes (`local`, `history-unavailable`) | Done: the Timeline and statistics send `{"status":"history-unavailable","reason":"not-verified-here"}` whole (`src/dashboard-routes.ts`); Actions and Plan answer it from the registry's `local` before any read; entry cannot name an entry for such a Session and answers unavailable. A replacement answers `changed` first (V48). Native tool paths (`sessionIsLocal`, `src/plugin.ts`) are unchanged. |
| Rail wire `{handle, title, group}` and the page's directory disclosures | Done on `impl/roots-wire-browser-rail-5c31aa49` (not released): the roots route owner sends each row as exactly `handle`, `title`, `group`; the page decodes it strictly, groups each response page-locally in first-occurrence order with per-visit numbering, and keeps the DS-004 disclosure, return, paging and narrow-width behavior. No token reaches the DOM, history state, requests or storage. |
| Directory path on rail groups (seventh revision, decision 3) | Done on a local, unreleased branch based on `983f817f`; not reviewed: the roots route owner sends each directory group `{kind, token, path}` (`path` is the exact admitting directory; an empty directory is `unknown`), and the page shows each group by its own path (whole when it fits, otherwise its last folder with parent context where names collide), with the full path on hover, keyboard focus, tap, inline on expansion and as the button's accessible description. The neutral numbers are gone. A path is text in that display only. ARS-025 section 2 and Confirmation items 6 and 7 are the contract; the page's observed evidence is a native suite and a real-Chrome qualifier, not independent review or installed-host acceptance. |
| "History unavailable here" body on the page | Done on the same branch: the page accepts exactly `{"status":"history-unavailable","reason":"not-verified-here"}` and shows the DS-004 text in place of history, with no Retry, counts or status read. The server composition above sends it. This is not a claim of history read parity: only that a listed Session whose history is not verified here is never shown as empty. |
| Not done | Reading beyond milestone 1 (P1, a separate decision); the pinned evidence fixtures are re-pinned by `c1789ea5` and carry its owner's sealed evidence only for the identical reader, consumer and tests (see "Evidence gate"); installed-host acceptance of the assembled product is not claimed by either slice. |

**Evidence gate.** `src/placement-reader.ts` changed in the catalog slice (`f4b8a8c1`), so the evidence-class fixture suites (`PIN.readerSha256` in
`tests/helpers/placement-wal-fixture.ts`) did not run as evidence until the reader was re-pinned. The test-only pin revision `c1789ea5` (over `2b574a2a`;
workspace `f5b60207-150b-4a2b-aef8-22761c4ec36c`) moves only `readerSha256`, from `97aa115e…` to `cf66e41a…`. Its owner reports that the unchanged reader
`cf66e41a…` passed sealed evidence on Bun 1.4.4 and SQLite 3.53.4: the primary suites 283 pass, 0 skip, and the affected suites 1276 pass, 0 skip. That
evidence covers exactly the reader (`src/placement-reader.ts` `cf66e41a…`), consumer (`src/dashboard-placement.ts` `bcbc2461…`) and test bytes of that
revision. This branch carries the pin and leaves both source files byte-identical to it, but did not re-run that evidence, and the browser slice's own
test files were not part of it. No installed-host acceptance and no full-gate claim is made; the earlier rehearsal (`LOOM_ADR011_K_REHEARSAL=1`, Bun
1.4.5, SQLite 3.54.1) is superseded for the reader's evidence and proves nothing beyond itself.

## What milestone 1 does

The local site lists the top-level Sessions of every project in the
verified database that the serving OpenCode process holds, including
projects with no running instance. The list and its groups are the same
whichever compatible instance won the port.

History reading does not widen. A Session that the serving instance can
read today (`sessionIsLocal`: its own project, workspace and real
directory) opens exactly as today, from that instance's own Loom Store, and
so does every reference this instance issued while it could read it. A
Session newly selected from another directory opens to a closed **history
unavailable** answer (or "This view changed" if it was replaced): Loom
can't show its records from this instance. That answer never reads as an
empty journal or zero activity, and the site never claims that every
instance would show the same history.

**Example.** The database holds projects Atlas (an instance runs in
`~/src/atlas`), Beacon (an instance runs in `~/src/beacon`) and Cairn (no
instance). Atlas wins the port.

- The rail's first page is supplied as A1, B1, A2, C1. It shows three
  closed groups in first-seen order, each headed by its own directory:
  `/home/ada/src/atlas` (A1, A2), `/home/ada/src/beacon` (B1) and
  `/home/ada/src/cairn` (C1). A path that does not fit is shortened to its
  last folder, and the full path is offered on hover, keyboard focus or
  tap (DS-004 draft `88ce2398`). If Beacon had won, the same Sessions
  would appear in the same groups with the same paths.
- A1 opens to its Timeline and recorded statistics, from Atlas's Store, as
  today.
- B1 and C1 open to "history unavailable from this instance". Their title
  and the way back remain. If Beacon had won, B1 would open and A1 would
  not; milestone 1 does not hide that difference.

## Satisfies

| Obligation | Disposition |
| --- | --- |
| [BR-010, installed Session timeline increment](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md): roots across every project of the verified database, including inactive ones; no separate databases, profiles or placed Sessions; membership alone grants nothing | Decisions 1 and 2. |
| BR-010: grouping by each root's own established working directory, **Unknown working directory**, page-local first-appearance order, groups may recur | Decision 3, with DS-004 `4983ab26` rules 3 and 4 and "Directory disclosures". |
| BR-010 at `450a3c77`: show each known admitted group's working directory, in full when it fits, otherwise shortened with the full path available by hover, keyboard and touch; groups stay distinct when names coincide; no path on unrelated routes, in addresses, storage or logs | Decision 3, "Path for display", realized in ARS-025 section 2. The presentation is DS-004 draft `88ce2398`, "Directory disclosures". |
| BR-010: children only through the immediate parent; the B1 rule (relationship established, both journals independently eligible) | Decision 4; B1 unchanged. |
| BR-010: opening a root selects it for Timeline and statistics | Decision 5: Sessions readable today, and every existing local reference, are unchanged; a new selection from elsewhere gets `changed` or the closed `history-unavailable` answer. |
| [BR-011](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md) at `136370cd`: launch order must not change which Sessions can be **found** | Decisions 1–3: no input depends on the serving instance. |
| BR-011: … or **read**; "do not guess that association or disclose dependent history without verifying it" | **Not met by milestone 1, and not claimed.** History is read only where today's authority holds (the serving instance's own Store, ADR-007), so readability still depends on which instance serves. Decision 6 and the question at the end cover the rest. |
| BR-011: extended D-1, no version gate, isolated-workspace Sessions excluded; a failed condition never presents the remaining inventory as complete | Decision 1; ADR-018 D-1 guards unchanged. |
| [BR-012](../../requirements/requirements/learning-retrospectives/br-012-session-statistics-by-scope.md): missing figures unavailable, not zero | Decision 5: no figure for a Session whose history is unavailable. |
| [OC-003](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md) | The browser receives an opaque group token and closed codes. Only on rail rows of a directory group does it also receive that group's exact directory, as BR-010 at `450a3c77` permits. |
| [QS-006](../../requirements/quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md) | Rail bounds unchanged (50 per native page, 6 pages, stop at 20, at most 69). |

## Constraints

- **Existing history access is preserved.** Every Session readable today
  stays readable with the same content. No prospective retirement.
- **No Store is searched, and no new record claims old rows.** Milestone 1
  writes nothing new and opens no Store but the owner's own.
- **No version gate, one database, one profile, read-only browsing**
  (BR-011). D-1 grants no path disclosure. The only path released is
  BR-010's rail group display (decision 3, "Path for display").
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
  ordinal. So the owner sends an opaque token computed, not stored:
  `token = hex(HMAC-SHA256(groupSecret, u32be(len(p)) ‖ p ‖ u32be(len(d)) ‖ d))`,
  where `p` and `d` are the UTF-8 project ID and exact Location directory
  and `groupSecret` is 32 random bytes made when the owner is composed,
  held only in owner memory, and zeroed when it stops.
  - **Bounded and never blocking.** Memory is one secret, whatever the
    number of groups. No table can fill, so no page is ever refused for
    grouping. The length prefixes make distinct keys distinct inputs.
  - **Continuity.** The same key gives the same token for the whole owner
    lifetime, across pages and refreshes. A new lifetime has a new secret,
    so every token changes and the page treats group continuity as not
    established (DS-004 "Directory disclosures").
  - **The token discloses nothing.** Without the secret, a token cannot be
    checked against a guessed path. Tokens are not ordered and reveal no
    count.
  - **Rejected:** a random token per key in a lifetime table, the fourth
    revision. Its bound would eventually refuse rail pages, and with no
    bound its memory would be unbounded.
- **Order:** one section per token in order of first appearance in each
  response; wire order inside a section (A1, B1, A2 gives A [A1, A2],
  B [B1]).
- **Path for display** (seventh revision; BR-010 at `450a3c77`). A
  directory group also carries `path`: the exact `d` that keyed its
  token, read from the same admitting record, unchanged and sent only on
  rail rows. It is for display only, and the token stays the only group
  identity. Two tokens with one path stay two groups. Nothing is matched
  by path, label or spelling, including across owner lifetimes.
  - An empty directory is now `unknown`, like one that is not well-formed
    text.
  - `unknown` never carries or guesses a path.
  - No route other than the rail carries a path, and neither do
    addresses, storage, requests or logs. No new read, metadata or table
    is added.
  - The exact wire and page rules are in ARS-025 section 2.
  - **Rejected:**
    - the folder name only, which cannot tell `client/main` from
      `server/main` and gives no full path to disclose;
    - a separate route for paths, which would be a new disclosure surface;
    - sending a name beside the path, which is redundant when the page
      splits on `/`.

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

### 5. Reading routes: new selections from elsewhere, existing local references

Listing Sessions from elsewhere means the rail now issues handles for them.
Two kinds of request must stay apart:

- a **new selection from elsewhere**: a handle whose generation was only
  ever issued by `eligible-elsewhere` reads, so this owner never held
  reading authority for it;
- an **existing local reference**: a handle whose generation some
  `readable-here` read or capture has issued, now or earlier, including
  stale and superseded handles and every continuation.

The registry tells them apart with a set-once `local` flag per generation
(ARS-024 amendment, "local authority per generation"). No other state is
added.

**Issuance is unchanged and runs for both kinds.** Every route keeps
ARS-024's inputs in their order: `hPre` and `startObs` before X's native
read, then the path check and the placement snapshot. Then one
`issueAnswer`, whose `hPost` and `marksSince` come from the owner Store
snapshot. The Timeline's L0 still reads the ledger boundary b before
`hPre` (`src/session-timeline-owner.ts:329–338`), but no longer X's rows.
Today, with tracking on, L0 also selects X's provisional candidates from
X's real journal rows and marks (`src/retained-timeline.ts:195–202`). That
selection (L0′) is deferred to the issuance transaction and runs only for a
`readable-here` X, at the same b, before `issueAnswer`. Rows and marks at
or below b cannot change after commit, so L0′ selects the same candidates
(governing amendment:
[ARS-023 B2](../spec/ars-023-persisted-subagent-reported-recipient-lookup.md)).
The remaining reads (`b`, `hPre`, `hPost`, `marksSince`) are registry
inputs and read none of X's records.

**Decision, in the final release block.**

| Request | `readable-here` X | `eligible-elsewhere` X, generation `local` | `eligible-elsewhere` X, not `local` |
| --- | --- | --- | --- |
| Rail, select | today's body | today's body | today's body |
| Timeline first page, entry, Session statistics | today's precedence and bodies | today's outcome for a completed read that refused X (ARS-025 step 5a: the journal rule, O3 when it applies) | **step 4c:** `changed` if the handle is superseded or superseded by T4 in this request; otherwise `{"status":"history-unavailable","reason":"not-verified-here"}` |
| Timeline continuations (retained or O3) | today | today (5a ends a retained chain; an O3 continuation stays O3) | cannot arise (only `TimelinePage` and O3 answers issue continuations); unavailable |
| Actions, Plan (O2; no native read) | today | today, including superseded handles | `history-unavailable`, before any Store read |
| Family, question and Plan reporter links | the target must be `readable-here` (B1) | no link | no link |

- In ARS-025 steps 3–10, "admitted now" means `readable-here`, which is
  today's admission. An existing local reference whose generation is
  unchanged therefore gets exactly today's answers (ARS-024 V47). No wider
  parity is claimed. With a replacement, an away read may now give the T4.
  The precedence then follows ARS-024 V48 (A→B→A): `changed` before
  `history-unavailable`, and a new generation never inherits `local`.
- **The Store read boundary.** For an `eligible-elsewhere` X, the owner
  picks the statement set from the snapshot's verdict before running any
  of it. So no candidate selection, journal rows, facts, entries,
  statistics, ties, Plans or family reads run.
- **The final decision.** It is made after issuance, in one synchronous
  turn that reads the generation guard and `local` in that turn (ARS-024
  amendment, "Read point"); for a `readable-here` X that turn is L_f, as
  today. Changes completed before the turn are observed, including a
  concurrent capture issuance that supersedes the generation or sets
  `local` (ARS-024 V49). Later changes affect only later requests.
- `history-unavailable` offers no Retry, keeps the title and the way back,
  and never reads as an empty journal, "no records" or zero activity. It
  never suggests that another instance would show the same thing (DS-004
  wording).
- The owners keep their composition (`src/dashboard-routes.ts:160–180`):
  `isLocal`, the owner's `store` and `db`. They gain the three-way verdict
  and `local`.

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
| No history is shown without today's authority | Reading routes, registry | The verdict selects statements before any read of X's records; O2 refuses generations without `local` before any Store read | A new selection from elsewhere, with matching rows planted in the owner's fixture Store, releases nothing from them on any route |
| Existing local references keep today's answers | Registry, reading routes | "Admitted now" means `readable-here` in steps 3–10; `local` is set-once | ARS-024 V44–V47 and the existing precedence tests, with X moving away and back |
| `changed` keeps its precedence for new selections | Reading routes | Issuance runs for every eligible read; step 4c before `history-unavailable` | A replaced Session listed from elsewhere answers `changed`, not `history-unavailable` |
| Unavailable is never empty or zero | Routes, page | Closed body; DS-004 wording | No "no records", zero figure or empty Timeline for an `eligible-elsewhere` Session |
| No placed Session is listed | Predicate | `workspace_id` NULL per row; G1, G2, E2 | A placed root of another project never appears |
| Grouping discloses no count and never blocks a page; a path appears only as its own group's display | Roots catalog, roots route owner, page | Keyed digest under a lifetime secret; `path` copied from the admitting record onto rail rows only; the page renders it as text in the group display only; no table | Canary paths of excluded Sessions absent; each `path` equals its record's directory; no path on other routes, in addresses, storage, requests, logs or DOM attribute values; tokens stable within a lifetime and different across lifetimes; 10,000 distinct directories on fixture pages all answer |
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
3. **New selections from elsewhere.** On every reading route, a handle
   issued only by `eligible-elsewhere` reads gives `history-unavailable`
   with no Retry and no figure. A replacement detected in the request gives
   `changed` instead. With tracking on and recipients wanted, a statement
   spy shows that no candidate selection, journal, fact, entry, statistics,
   tie, Plan or family statement runs for X on any route. L0 reads only `b`
   and the mark-schema state. `b`, `hPre`, the native read, the snapshot,
   `hPost` and `marksSince` still run in that order. Rows planted in the
   owner's Store for X are never read or released.
4. **Deferred selection equals today's.** For a `readable-here` X, with a
   second writer committing rows and marks between L0 and issuance, L0′'s
   candidates equal those a selection at L0 would give. A mark-schema
   state that differs from L0's, or a failed L0′, gives the transient
   failure (step 5b) with nothing issued. Recipient answers are
   byte-identical to today's.
5. **Existing local references, unchanged generation.** A handle issued
   while X was `readable-here`, with no replacement since, gets today's
   outcomes after X moves away: on a first page the journal rule (O3 when
   witnessed); a retained continuation ends its chain; an O3 continuation
   stays O3; Actions and Plan keep O2. ARS-024 V44–V47 pass.
6. **Replacement and races.** ARS-024 V48 (A→B→A) and V49 (a concurrent
   capture completing before, and after, the final turn). X moves between
   the rail answer and the request, in both directions. Each answer
   reflects every change completed before its final turn and nothing
   later.
7. **Groups.** A1, B1, A2 gives A [A1, A2], B [B1]; a continuation with A3
   carries A's token; two projects with one directory string give two
   tokens; the same key gives the same token across pages and a different
   one after an owner restart; the execution-directory key gives Unknown;
   `metadata` not `TEXT` gives all Unknown and refuses none; pages with
   10,000 distinct directories are all answered. Seventh revision: each
   directory group's `path` equals its admitting record's directory; an
   empty directory and Unknown rows carry none; one directory string under
   two projects gives two groups with equal paths; ARS-025 Confirmation
   items 6 and 7 for this amendment hold.
8. **Families.** Family query carries the parent's freshly read project; a
   row of another project fails the family read; an eligible-elsewhere child
   gets no link.
9. **Launch order, discovery only.** Installed `v2.6.6`, two instances in
   different projects plus an inactive third: A then B, B then A,
   concurrently. Root sets across pages and group membership are equal.
   History outcomes are recorded and **expected to differ** by serving
   instance. Placed-root exclusion is proven on fixture databases only:
   stock OpenCode cannot place a root (research session
   `ses_d62ee9111ffe9JwJzr6VwGUZvq`).
10. **Native paths unchanged.** Questions, delivery, reminders and recording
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

- **Seventh revision** (this): BR-010 at `450a3c77` (operator preview
  feedback on `983f817`) replaces neutral group headings with each
  admitted group's own directory. Decision 3 gains "Path for display".
  The constraint, the OC-003 row and the grouping invariant are narrowed
  to that display. Admission, the catalog, tokens, grouping order,
  families and reading routes are unchanged.
- **Sixth revision** (this): a route correction after critic session
  `ses_d623fb664ffex1OmSMGPZRB2S3` on `9cbc2a23`.
  - X's provisional candidate selection, which read real journal rows
    and marks in L0 with tracking on, is deferred to the issuance
    transaction for `readable-here` X only (ARS-023 B2 amendment).
  - Parity is claimed only for unchanged generations (V47), replacement
    precedence is fixed by V48, and the final synchronous turn's
    observation of concurrent capture by V49.
  - Grouping, the catalog and everything else are unchanged.
- **Fifth revision** (this), after critic session
  `ses_d623fb664ffex1OmSMGPZRB2S3` on `7ff3ca32`:
  - Corrected "no Store read before deciding": ARS-024's `hPre`,
    `marksSince` and `hPost` and the Timeline's L0 read run for every
    eligible read, and `changed` keeps its precedence (step 4c).
  - Separated new selections from elsewhere from existing local references
    with a set-once `local` flag per generation (ARS-024 amendment).
    Today's answers are kept for local references, including O2.
  - Replaced the bounded token table with a keyed digest under a lifetime
    secret, so grouping can never refuse a page.
  - Merged the accepted authority (`136370cd`, `4983ab26`) into this
    branch.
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

- [D-1 extension (ADR-018)](../decisions/adr-018-opencode-host-data-contract-compatibility.md):
  note; guards unchanged.
- [Placement admission (ADR-011)](../decisions/adr-011-database-workspace-admission.md):
  per-row project for discovery, the three-way answer, the execution-directory column.
- [Retained journal rows (ADR-007)](../decisions/adr-007-retained-session-journal-and-entry-evidence.md):
  Store authority unchanged; the closed body for eligible-elsewhere Sessions.
- [Session reference registry (ARS-024 section 2)](../spec/ars-024-session-reference-registry.md):
  the set-once `local` flag per generation, I6, vectors V44–V49 and its read point.
- [Answer procedure (ARS-023 B2)](../spec/ars-023-persisted-subagent-reported-recipient-lookup.md):
  L₀ reads `b` only; X's candidate selection (L₀′) runs in the issuance transaction for a `readable-here` X.
- [Rail and route wire (ARS-025 section 2)](../spec/ars-025-family-dashboard-projection-and-wire.md):
  global roots read, group token and path, `history-unavailable`, family query.
- [Release watch (ARS-026 section 3)](../spec/ars-026-opencode-host-data-contract-and-compatibility-status.md):
  W23–W26.
- [Single-owner catalog (ADR-004)](../decisions/adr-004-local-host-session-catalog-without-pairing.md):
  "several projects" trigger taken up for discovery.
- [Session Store binding (ARS-027)](../spec/ars-027-session-store-binding.md):
  withdrawn.
- [Journal design (DS-004)](../../design/design-spec/ds-004-loom-ltd-journal.md):
  the `history-unavailable` view wording and the directory display (draft
  `88ce2398`); the design owner's.

## Depends on

- [ADR-011 — Database workspace admission](../decisions/adr-011-database-workspace-admission.md)
- [ADR-018 — OpenCode host data contract compatibility](../decisions/adr-018-opencode-host-data-contract-compatibility.md)
- [ARS-026 — Host data contract and compatibility status](../spec/ars-026-opencode-host-data-contract-and-compatibility-status.md)
- [ADR-007 — Retained Session journal](../decisions/adr-007-retained-session-journal-and-entry-evidence.md)
- [ADR-013 — Whole-family reads](../decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md)
- [ARS-024 — Session reference registry](../spec/ars-024-session-reference-registry.md)
- [ARS-025 — Family dashboard projection and wire](../spec/ars-025-family-dashboard-projection-and-wire.md)
