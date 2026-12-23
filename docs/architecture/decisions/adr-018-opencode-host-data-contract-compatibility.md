---
type: Architectural Decision
title: ADR-018 — Admit any OpenCode release whose serving process meets Loom's runtime data contract, instead of pinning releases and executable digests
description: "Supersedes ADR-012's per-release profiles and executable digests for the dashboard capabilities. The dashboard works on any OpenCode release when, in the serving process, Loom's runtime checks hold: Linux, an unplaced owner, stdio or the stock service launch with additional descriptor checks, the default database location, a database file proven held by the host's live WAL connection at setup and before and after every read, no second SQLite library mapped into the process, SQLite 3.53.4 or later with the read-only controls confirmed on every read, and per-read schema checks: a workspace table, the session_v2 columns Loom reads with their declared types and no other placement-like column, plus per-row agreement with the native record. The version is a label, shown and logged, never compared. A failure names the running version and the failed contract element on the page, in loom_agents and in the warning line, and tells permanent failures from transient ones. A scheduled source and schema watch opens an issue when a release changes anything Loom relies on; it never gates support. The user decided D-1 = A (presume workspace placement on unchecked releases under two fail-closed guards); the remaining engine question, R-1 (the host's database work on another thread), is resolved by evidence as an ordering matter only."
tags: [architecture, opencode, compatibility, upgrade, dashboard, admission, sqlite]
timestamp: 2026-12-20T00:00:00Z
---

**Status:** Proposed, second revision, ready for acceptance. It answers
Critic QA in session `ses_d71ae9f28ffeb6Ef3jNUKL2YPs` (verdict: sound with
fixes, six findings, all resolved; see "Revision history"). Owner
decision **D-1 is decided: option A** (the user, 2026-12-19). Its guards
G1 and G2 are fail-closed contract elements. The one engine question
outside D-1, **R-1** (section 5), is resolved by evidence: moving the
host's database work to another thread would be a matter of ordering
only, not of integrity. The runtime contract (ARS-026 sections 2–5) is
implemented on the local branch `impl/ars-026-release-independent-dashboard-e3d57090`, pending
independent review and installed acceptance on 2.6.4; the release watch is
not implemented. The exact
contract is in
[ARS-026](../spec/ars-026-opencode-host-data-contract-and-compatibility-status.md).
Loom Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`, written against the
published preview `timeline-integration-e3d57090` at `4c56b22e`.

**Authority.** The user's requirement of 2026-12-19, after upgrading to
2.6.4: "i just upgraded to 2.6.4. it cant be dependent on version like
this, i think. new updates come all the time for opencode". Read as
accepted product intent: supported operation must not depend on an exact
OpenCode release or executable hash, and an ordinary release must work
without a Loom code change, as long as the data Loom needs is still there
and means the same. It answers ADR-012's open question P-1 ("anything
without a reviewed entry") with "admit on runtime evidence". BR-011's
sentence "Matching database structure alone does not establish placement
meaning" is not waived wholesale. The user accepted one presumption, for
workspace placement only (D-1, recorded in BR-011). The revised
[BR-011](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md)
"OpenCode compatibility" (requirements branch
`docs/br-011-release-independent-e3d57090`: `bfa9375`, and `b505777`,
which records D-1) is the requirement this decision realizes.

# Admit any OpenCode release that meets the runtime data contract

## Decision

The dashboard stops asking "is this an OpenCode release Loom has
reviewed?". It asks only "does this serving process, right now, give Loom
the data it reads, in the form it reads it, through a connection Loom can
prove is the host's own?". Every safety property the exact profiles
served is kept. Each is either checked at runtime against the running
host or, where no sound runtime check exists, named as a presumption:
workspace placement under the user's decision D-1 (section 5). The one
engine question without a runtime check, R-1, is resolved by evidence.

1. **No release or build pin for the dashboard.** `ctx.app.version` is not
   compared with anything for `dashboard-placement` or `dashboard-family`.
   The executable digest is no longer computed. Both capabilities depend
   only on the placement reader binding (ARS-026 section 2).
2. **What is checked instead** (ARS-026 section 2, elements E1–E17):
   - at owner setup: Linux; an unplaced owner, with no other
     workspace-like field set on `ctx.location`; stdio or the stock service
     launch with additional descriptor checks (ARS-026 E4 and E7); the P1
     configuration of ADR-011 (default database location); the database
     file R, chosen from the two names the host can give it and proven
     held by the host's live WAL connection (the ADR-011 section 3 proof,
     now also run once at setup); **no second SQLite library** mapped into
     the process (E17); the engine, `sqlite_version()` 3.53.4 or later
     within SQLite 3;
   - before and after every snapshot, unchanged from ADR-011: the section
     3 proof on R, the `PERSIST_WAL` read-back, the negative
     `journal_size_limit`, the descriptor release check and the lock
     comparison, with the same latches;
   - in every snapshot: the `migration` table is readable (no exact
     list); a `workspace` table with an `id` column exists (guard G1);
     `session_v2` has the five columns Loom reads with their declared
     types and primary key, and no other column whose name contains
     `workspace`, `placement` or `location` (guard G2); rows have the
     expected shape;
     the journal mode is WAL;
   - for every Session row: project, directory and update time agree with
     the native record the host itself returned (ADR-011 section 6,
     unchanged).
3. **Messages name the reason and say what helps.** A failure gives a
   status with the running version and the failed contract element. The
   page tells permanent failures (stays off until the cause changes) from
   transient ones (retry) and from latches (restart OpenCode). It replaces
   today's "reopen this page after Loom has restarted". `loom_agents`
   carries the same status, and the warning line says it once (ARS-026
   sections 3 and 4).
4. **New releases are watched, not gated.** A scheduled workflow compares
   each new release's source and schema facts with the last checked
   release and opens an issue when any of them changes (section 6). It
   never changes what an installed Loom admits.

**Example.** The user's 2.6.4 is the npm package
`@opencode/cli-linux-x64@2.6.4`, started as `opencode --standalone`. Its
serving child is `opencode.exe serve --stdio --port 0`, reports channel
`latest`, embeds Bun 1.4.4 (`38afee6c8`) and SQLite 3.53.4, and holds
`~/.local/share/opencode/opencode.db` with SQLite's shared lock (observed
read-only on 2026-12-19, "Evidence"). Its database has the same 78
migrations as 2.6.1, a `workspace` table and the same `session_v2`
columns. Today that host is refused as `unsupported-host` before anything
is checked. Under this decision it passes every element and the dashboard
opens. If a later release renamed `session_v2.directory`, the page would
say "OpenCode 2.7.0's database isn't in the form the dashboard reads
(session_v2.directory isn't declared the way the dashboard reads it). The dashboard stays off for this
OpenCode until Loom supports the change." and nothing would be served.

## Satisfies

- [Local history startup and OpenCode compatibility (BR-011)](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md),
  as narrowed by the user's 2026-12-19 requirement: judged by checks of
  the serving host, not by a hash; executable path, name, launcher,
  package manager and `PATH` order still do not matter; no new database
  path or launch mode; workspace isolation and database integrity on
  success and refusal; refusal when placement cannot be checked safely.
  The sentence on structure and placement meaning is satisfied through
  runtime agreement and, for workspace placement, the user's D-1
  presumption with its two guards (section 5). Condition 3 (no possibility
  of compromising concurrent writes) rests on E17 and the ADR-011
  controls; R-1 (another thread) is resolved by evidence (section 5).
- [Layered engineering history (BR-010)](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md):
  the participating-scope boundary of ADR-011 on every admitted release.
- [Protected source and derived report access (OC-003)](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new text, credential or retention. The status carries only fixed
  reason codes, fixed element names, the host's version and channel
  labels, a SQLite version string, a declared column type and a count.

Not satisfied here: the BR-011 text change (requirements owner), the
non-dashboard capabilities (section 7), activation and installed
acceptance.

## Problem

ADR-012 admits a host only if `ctx.app.version` has a profile and the
SHA-256 of `/proc/self/exe` equals a reviewed build of that profile
(`src/host-version.ts`, `src/placement-reader.ts:576–584` at `4c56b22e`).
OpenCode ships releases often: the commits tagged `v2.6.0`, `v2.6.1` and
`v2.6.3` are dated 2026-12-17 and `v2.6.4` 2026-12-18, nine days after
`v2.5.1` (2026-12-09), and the user runs the newest. Each release needs a
reviewed Loom code change before the dashboard works. Until then every
dashboard route answers `{"status":"unavailable"}` (ARS-025 section
12.3). The reason (`unsupported-host`) goes only to `console.warn`
(`src/plugin.ts:511–516`). The plugin API has no log domain
(`packages/plugin/src/promise/plugin.ts` at `v2.6.4` lists none), and the
serving child's stderr does not reach `~/.local/share/opencode/log/opencode.log`
(no `Loom:` line in it, observed 2026-12-19). The page then says "Retry,
or reopen this page after Loom has restarted" (`src/dashboard-page.ts:1141`),
which is wrong: a restart changes nothing.

**Question:** how does the dashboard keep every safety property the
profiles served while working on any release whose data is still the data
Loom reads?

### What the profile pin served, and what replaces it

| Property the pin gave | Why it was needed (ADR-011, ADR-012) | Replacement in this decision |
| --- | --- | --- |
| The database path and file name | R must be the file the host opened, derived positively, never searched | R is one of two names the host can derive from the reported channel: `opencode.db` or `opencode-<sanitized channel>.db` (`database-path.ts:4–13`). Exactly one must pass the ADR-011 section 3 proof at setup (E6–E7); that one is fixed for the lifetime and re-proven before and after every read. A changed release-channel list no longer matters. **Limit:** the proof shows that *this process* holds R as a live SQLite WAL database, not that R is the catalog the host's Session service uses. A second in-process connection on a candidate name is the same residual ADR-011 section 2 accepts under its trust model (same-account software and plugins are trusted with the native store). |
| The launch form | Only the standalone stdio child has a derivable path (ADR-011 O1) | Exactly one `--stdio` and no `--service`, or exactly `serve --service`. For the latter, ARS-026 E7 resolves the process’s SQLite shared-lock descriptors at setup to exclude a second OpenCode root after the service environment merge. The candidate must still be the proven default path and its main-file identity must persist across reads. |
| The embedded SQLite version | Section 5's no-write and no-delete arguments cite SQLite 3.53.4 | `sqlite_version()` ≥ 3.53.4 within SQLite 3, plus the per-read controls that already confirm the behavior on this host: `PERSIST_WAL` read-back, negative `journal_size_limit`, read-only open, the descriptor release check and the unchanged-lock check, each latching. Section 5 relies on documented SQLite interfaces (`SQLITE_FCNTL_PERSIST_WAL`, `SQLITE_OPEN_READONLY`, `query_only`, WAL locking), stable across SQLite 3. |
| **The same SQLite library, on the same thread** | ADR-011 sections 4–5: Loom's connection must share the host's in-process inode and lock table, so Loom's close cannot release the host's POSIX locks and Loom's first read reuses the host's `-shm` node. The snapshot's single synchronous turn excludes the host's own close only if the host's calls run on the same JavaScript thread. | **Same library: runtime witness E17. Same thread: resolved by evidence (R-1, section 5).** The critic's proposed witness, that the descriptor count on R and `-shm` does not grow across the open, fires too late. Opening R adds one descriptor in both cases. The harm from a second library happens during Loom's first statement: a library that does not share the host's `-shm` node opens `-shm` itself and asks `F_GETLK` about byte 128. `F_GETLK` never reports the calling process's own locks, so the library sees no lock, takes it and truncates the host's `-shm` to 3 bytes (SQLite `version-3.53.4` `src/os_unix.c:4850–4900`, `unixLockSharedMemory`). No count Loom takes afterwards undoes that. **E17 checks before anything is opened instead.** At setup it reads `/proc/self/maps` and refuses if any mapped executable file other than the running executable contains SQLite's header string `SQLite format 3\0`, which every native SQLite implementation carries, or cannot be read. The host's connection is open before plugin setup (next rows but one), so its library is among the files checked. Observed on the running 2.6.4 server: the only executable mappings are `opencode.exe`, the system libraries and three add-ons Bun extracts to `/tmp` (pty, file watcher, one other), and only `opencode.exe` contains the string. A second copy *inside* the executable is excluded by the Bun build: one SQLite amalgamation for `bun:sqlite` and `node:sqlite` (ADR-011 section 4 step 1). The watch tracks the driver: the host's `#sqlite` import resolves under Bun to `sqlite.bun.ts`, which uses `@effect/sql-sqlite-bun` 4.1.0 over `bun:sqlite` (`packages/core/package.json` `imports`; `sqlite.bun.ts` blob `75760a3d` at all three tags; W17, W19–W21). **Same thread** has no runtime witness, but researcher evidence shows another thread would affect only ordering, not integrity (R-1). |
| The exact migration inventory | "Same schema as reviewed" | The columns Loom reads, with their declared types and primary key, plus the `workspace` table, in every snapshot. Older or newer migration lists no longer matter, so two hosts of different releases on one database both work while the columns hold. |
| That the database is open when Loom first checks | ADR-012 did not need it: it never ran the section 3 proof at setup | Now needed, because E7 runs at setup. OpenCode builds its database as a global service (`makeGlobalNode`, `packages/core/src/database/database.ts`), and a Location (whose plugins include Loom) boots only after the Stage-1 globals are built (`packages/core/src/location-services.ts:51–88`, blob `64ac109e` at all three tags). Building that layer opens the connection, sets WAL mode and applies migrations. So the database is open and held before Loom's setup runs. The watch tracks both files. A release that opened the database lazily would make the setup proof fail with a message naming it (fail closed, visible). |
| Trust that the bytes behave as their reviewed source | A same-labelled build of other code could place Sessions differently | Same-account software is trusted with the native store (ADR-004, ARD-021); hostile builds are outside the trust model. What remains is "does an unreviewed upstream release still mean the same by these fields?". For `project_id`, `directory` and `time_updated` the per-row agreement with the native record answers it at runtime. For `workspace_id` nothing does at runtime: D-1 (decided A) presumes it under guards G1 and G2. The owner's own placement comes from the host's public plugin API (`ctx.location`, `Location.Info.workspaceID`), not from database structure; E2 also refuses any other set workspace-like key. |
| Family links' parent immutability | `parent_id` is written only at creation (ADR-005 §B) | Watched source (W15, W16). A wrong family link shows only "created as a child of"; it admits no Session. |

## Decision drivers

1. The user's requirement: no dependence on an exact release or
   executable hash; ordinary releases work without a Loom change.
2. ADR-011's guarantees unchanged: positive binding to the host's own
   database, read-only effects, latches, the stop gate, placement judged at
   snapshot acquisition, fail closed on an unknown placement (`47e370ca`).
3. Never guess meaning: a missing or changed element refuses, and only the
   features that need it. What cannot be checked is named as a
   presumption and decided by the owner.
4. The reason for a refusal reaches the user in words they can act on.
5. Minimum machinery: reuse the checks the reader already runs.

## Options and comparison

| Option | Mechanism | Outcome |
| --- | --- | --- |
| **A. Keep ADR-012 and add profiles faster** | Every release gets a reviewed profile entry, perhaps generated by CI | Still a Loom release per OpenCode release; the user's requirement is not met. Rejected. |
| **B. Version ranges** (for example "2.6.x") | Admit any version in a reviewed range | Still version-dependent; a range says nothing about the data. Rejected. |
| **C. Native placement through the plugin API** | Use `session.get`/`list` instead of the database | Not available: at `v2.5.1`, `v2.6.1` and `v2.6.4` the public `Location.PublicRef` and `PublicInfo` omit `workspaceID` (`packages/schema/src/location.ts:14–32`, blob `205329e5` at all three tags). Stays a reconsider trigger. |
| **D. Runtime data contract on the serving process (chosen)** | The checks of "Decision", item 2 | Version-independent; reuses the reader's own runtime proofs; refuses when the data Loom reads is missing or not provably the host's. Cost: the meanings in D-1 rest on structure and the watch on a release nobody has checked. |
| **E. D plus a full DDL fingerprint of `session_v2`** | Refuse when any column of the table changes | OpenCode adds columns to `session_v2` often (`time_suspended`, `time_idle`, `time_busy` and others are appended to its DDL). This would refuse ordinary releases for columns Loom never reads. Rejected; guard G2 (D-1) covers the one kind of added column that matters. |
| **F. D plus a remote compatibility list fetched at startup** | Loom downloads a list of checked releases | A new network dependency and trust root for a local, read-only dashboard; offline hosts would fail. Rejected. |
| **G. Loaded-library witness** | At setup, read `/proc/self/maps` and refuse if any mapped executable file other than the running executable contains SQLite | **Adopted as E17**, with a scan for SQLite's header string rather than an ELF symbol reader: an add-on that embeds SQLite with hidden symbols still carries the string, and no parser is needed. A host connection moved to another thread needs no witness (R-1). |

## The decision in detail

### 1. Version and build are labels

`ctx.app.version` and `ctx.app.channel` are read once at owner setup. The
version is only shown and logged (ARS-026 section 3, sanitized). The
channel names the second candidate file. Neither selects a profile.
`/proc/self/exe` is no longer read, so startup no longer streams a 270 MB
executable.

### 2. Checks and where they run

ARS-026 section 2 lists every element with its reason code and phase.
Setup elements, including the first section 3 proof, refuse the binding
for the owner's lifetime (status `unsupported`). Per-read elements make
that read unavailable (status `degraded`), or latch the reader exactly as
ADR-011 already says (status `latched`). Schema elements run per read,
because a newer host can migrate a shared database while this one runs.

### 3. What fails, and what stays available

| Failure | Effect |
| --- | --- |
| A setup element | Placement unbound for the lifetime: every dashboard route answers the unavailable body, as today. Status `unsupported` (or `latched` for the engine probe). The page says the dashboard stays off and why. |
| A per-read structural element (schema, migration table, workspace table, row shape, journal mode, guards) | That read is unavailable (ADR-011 section 7). Status `degraded`. The page says what is missing and that the dashboard stays off until Loom supports the change. |
| A per-read binding element (E7 after a successful setup proof), busy, open or SQLite error, contradiction | That read is unavailable. Status `degraded`. The page offers Retry; after three consecutive such failures it says restarting OpenCode may help. |
| A latching element | The reader latches for the lifetime, as today. Status `latched`; the page says to restart OpenCode. |
| Witnessed facts (ADR-005 §B), Actions and Plans under issued handles (O2) | Unchanged: they never depended on the profile. |

### 4. Reported status

One status per plugin lifetime, owned by the placement source, read by
the page through a new `POST /dashboard/status` route and by `loom_agents`
(ARS-026 sections 3 and 4). It carries the state, the reason code, the
failed element, a bounded found value where one helps, the count of
consecutive failed reads, and the host's version and channel labels. It
never carries a path, Session ID, handle or row value.

### 5. What Loom presumes on a release nobody has checked

Some facts the dashboard relies on cannot be checked at runtime. They
hold at 2.5.1, 2.6.1 and 2.6.4 by source ("Evidence"). On a release the
watch has not compared, or whose changes nobody has read yet, Loom
presumes them while every runtime check passes. The user decided
placement meaning (D-1). R-1, about threads, is resolved by evidence.

#### D-1, decided: option A (the user, 2026-12-19)

**Decision.** On an OpenCode release with no recorded placement
evidence, Loom presumes that `session_v2.workspace_id` NULL means "not in
a workspace" while the runtime contract holds and both guards hold. This
is BR-011's decision D-1 (requirements commit `b505777`).

**Guards** (fail closed; contract elements; ARS-026 section 2):

- **G1, the workspace records still exist** (E15).
  `pragma_table_info('workspace')` lists an `id` column. If a release
  removes or renames the table that workspace placements refer to, Loom
  refuses with `workspace-table`.
- **G2, no other placement-like Session column** (E16). Loom refuses with
  `placement-column`, naming the column, if `session_v2` has any column
  other than `workspace_id` whose name contains `workspace`, `placement`
  or `location` (any case). The pattern is a constant and is not narrowed
  to names seen so far (BR-011 D-1 guard 3). At `v2.5.1`, `v2.6.1` and
  `v2.6.4` the only `session_v2` column matching any of the three words is
  `workspace_id` (37 columns at each tag in `schema.gen.ts`; the same in
  the user's live database), so the guard refuses none of them.

Either guard refuses also when its statement fails. Only a reviewed Loom
change backed by recorded release evidence lifts a guard refusal.

**Extension to every directory and project (user decision, 2026-12-22;
proposed realization, not implemented).** The user extended D-1 beyond the
serving instance's project and directory to every directory and project in
the same verified database ("D-1, as recommended", Loom answer
`6b6d333d-d27b-4ae1-b35c-57fecd65f2d7`; BR-011 at `136370cd`). The
presumption, G1, G2, E2 and the per-row agreement are unchanged; no version
allowlist is added, and placed Sessions stay excluded. The presumption does
not establish which Loom Store holds a Session's history.
[ARD-022](../design/ard-022-cross-project-session-discovery.md) decision 1
realizes it for listing Sessions. The accepted residual below
now covers a Session in any project and directory of that database, not
only this instance's.

**Accepted residual** (the user's acceptance, in BR-011's words). A future
release keeps `workspace_id` with its type, keeps the `workspace` table
and adds no placement-like column, but stops writing placement into
`workspace_id`. A Session that a second OpenCode instance with a
workspace provider placed in a workspace, in this instance's project and
directory, then looks unplaced. It can be shown on this instance's
loopback dashboard until Loom ships a refusal of that release. This needs
two instances on one database, one with workspaces; it had not been
observed by 2026-12-19, when the user's database had 0 workspace rows and
0 placed Sessions (read-only count).

**Related placement facts, not database presumptions.**

- The owner's own placement is read from the host's public plugin API,
  `ctx.location.workspaceID` (`Location.Info`, `packages/schema/src/location.ts:19–27`),
  which Loom is built against. E2 also refuses when any other own key of
  `ctx.location` whose name contains `workspace` or `placement` is set,
  so a renamed field fails closed unless its new name avoids both words.
- **D-1 covers placement recorded anywhere other than `workspace_id`.**
  The presumption is that `workspace_id` is where a Session's placement
  is recorded. If a release records placement, or a new isolation concept
  that separates Sessions sharing project, directory and workspace,
  somewhere the guards do not see (another table, or a column whose name
  avoids all three words), that case is part of D-1's accepted residual:
  Loom may admit such a Session until it ships a refusal of that release.
  The change would show in the watched `session_v2` and `workspace`
  definitions (S1) or the migration list (S2) on the release that adds
  it.

**Alternatives not chosen.** B: refuse an unchecked release when the
database has any workspace row. C: refuse every release until it is
checked (ADR-012).

#### R-1, resolved by evidence: the host's database work on another thread

**The question.** ADR-011 section 4's stop gate and section 5 premise 1
assume the host's database calls run on the same JavaScript thread as
Loom's snapshot, so the host cannot close its connection or give up its
shared lock during Loom's synchronous turn. Nothing at runtime shows
which thread owns the host's connection.

**Resolved without an owner decision** (researcher session
`ses_d719ee7c5ffelQVwaRZsABsPpZ`; the facts below are that session's
findings, not re-run here):

- The SQLite 3.53.4 that Bun 1.4.4 (`38afee6c8`) embeds in OpenCode 2.6.4
  is compiled with `SQLITE_THREADSAFE=1`, and Bun configures
  `SQLITE_CONFIG_MULTITHREAD` at runtime, so SQLite's core and VFS
  mutexes stay on.
- The unix VFS's inode table (`unixInodeInfo`, `inodeList`) is
  process-wide and guarded by `unixBigLock`. `unixClose` defers the real
  `close()` (`setPendingFd`) while the inode still has locks, and
  `unixShmPurge` closes `-shm` only when its reference count reaches 0
  (amalgamation `os_unix.c`, near lines 41548, 42540 and 45010).
- A Bun Worker uses the same library instance (shared-cache experiment).
- Experiment: a Worker opened and closed a connection 200 times while the
  main thread held a read transaction. The locks survived, both in the
  process and as seen from another process (a `wal_checkpoint(TRUNCATE)`
  from outside stayed busy), and `PRAGMA quick_check` returned `ok`.

**Conclusion.** If OpenCode moved its database work to a Worker, that
would affect only the ordering of the stop gate: the host could close
during Loom's turn, and the post-close lock comparison would then see
changed lock rows and latch the reader, a visible refusal. It would not
endanger database integrity. No presumption remains here, and no user
decision is needed. The watch keeps tracking the driver and the database
boot files (W8, W17–W21), because a different driver could bring a
second SQLite copy, which E17 checks.

**Constraint on Loom (ARS-026 section 2, Rules).** Loom's own placement
connection and its statements stay on the one thread that created them.
They are never passed to, or used from, a Worker. In multi-thread mode
SQLite does not serialize one connection used from two threads.

**Residual, outside the dashboard's control.** Code inside the host
process that opens R, `-wal` or `-shm` as a plain file and closes it (for
example to copy or read the database without SQLite) releases all of the
process's POSIX locks on that file. OpenCode's own source notes this
hazard (`packages/core/src/database/database.ts`, comment in
`restrictToOwner`). That is a property of the host and of other plugins,
which ADR-011 section 2's trust model already trusts with the native
store. Loom never does it: its only file reads are of `/proc` entries and
of the mapped add-on files E17 scans, never of R or its sidecars. (A
system `libsqlite3` shared with the host, which matters on macOS, is
outside this Linux-only contract.)

### 6. Release watch: a source and schema diff that opens an issue

A scheduled workflow (daily, and on demand) compares each new
`@opencode/cli` release with the newest release whose facts are recorded
in Loom's generated baseline. It runs no OpenCode code and gates nothing.

1. **Inputs, read as text from the OpenCode repository at the release
   tag:** the blob IDs of the watched files W1–W22 (ARS-026 section 6),
   which include the driver dependency (the `#sqlite` import map,
   `sqlite.bun.ts`, the `@effect/sql-sqlite-bun` version, the Bun version
   in `packageManager`); the `CREATE TABLE` text of `session_v2` and
   `workspace` from `packages/core/src/database/schema.gen.ts`; and the
   ordered migration list from `migration.gen.ts`.
2. **Comparison** with the baseline file
   `tests/fixtures/opencode-release-watch/baseline.json`, which the
   workflow's own script generates from a tag. It is never written by
   hand, and it changes only through an ordinary reviewed pull request
   after an architect has read the reported changes.
3. **Result.** No change: nothing to do. Any change: open one issue
   labelled `host-compat-watch` naming the release and each changed input.
   The architect reads it. Only a change of meaning leads to a Loom change,
   and that change **refuses** the release on the affected element.
   Refusing a breaking release needs a code change; supporting an
   ordinary release does not.
4. **Isolation.** The comparison job has `contents: read` only and
   produces an artifact. A second job with `issues: write` runs only
   Loom's own script on that artifact. No third-party code runs with a
   write token.
5. **Deferred.** A native contract run of the stock release and a
   placement-meaning probe (a host with a workspace provider placing a
   Session) are not part of the watch until they are shown to work in CI
   without credentials. Until then they belong to installed acceptance.

### 7. Outside this decision

- `request-local-routing` is an experimental profile entry, not a feature
  awaiting release-independent support. [Loom omits managed routing](../design/ard-001-implementation-boundaries.md)
  (see “Product and ownership”).
- `semantic-native-read`, `session-fingerprint-read`
  and `dashboard-dispatch-recipient` stay under ADR-012's profiles
  (sections 1 and 6), so on 2.6.4 they still refuse. The user's
  requirement probably applies to them too. Each needs its own contract
  (ARS-023 R1–R3 are already runtime schema guards). That is a separate
  decision; activating tracking or recipients is excluded here.
- Service mode, P2, overrides, other platforms (ADR-011 O1): unchanged.

## Evidence for 2.5.1, 2.6.1 and 2.6.4

Source read at `v2.5.1` `d98c6c18`, `v2.6.1` `a16cfc23` and `v2.6.4`
`a448ad5c` (`github.com/anomalyco/opencode`), and SQLite at
`version-3.53.4` (`src/os_unix.c`). The installed 2.6.4 was inspected
read-only on 2026-12-19: `opencode --version`, the package files,
`/proc/<pid>/cmdline`, `/proc/<pid>/fd` and `/proc/locks` of the running
serving child, and an `immutable=1` read-only open of the database for
schema and counts. Nothing was written and no process was restarted.

| Element (ARS-026) | 2.5.1 | 2.6.1 | 2.6.4 |
| --- | --- | --- | --- |
| E4 launch: `--standalone` starts `serve --stdio` | `standalone.ts` blob `2e4cbc1c`, `serve.ts` `5e1337a1` | same blobs | same blobs; running child observed: `opencode.exe serve --stdio --port 0` |
| E5–E6 path rule (`database-path.ts`, `global-roots.ts`, `global.ts`) | `958449c3`, `a9324e49`, `5fe51f82` | same | same; R = `~/.local/share/opencode/opencode.db` |
| E7 the host holds R in WAL mode | W1 (`a2a0cf90`) | H0 (`b6fc144e`) | observed: one descriptor each on R, R-wal, R-shm; `READ` lock on R bytes 1073741826–1073742335 and on R-shm byte 128 for the serving child; `st_dev` `fc01` = lock device `fc:01` |
| Database open before plugin setup (`location-services.ts`) | blob `64ac109e` | same | same |
| E8 engine | Bun 1.4.4, SQLite 3.53.4 (W0, probe `0f574c37`) | Bun 1.4.4 `38afee6c`, SQLite 3.53.4 executed (H0) | binary embeds `Bun v1.4.4 (38afee6c8)` and the string `3.53.4`; `packageManager` `bun@1.4.4`; **executed probe not yet run** (installed acceptance) |
| Driver (`sqlite.bun.ts`, `#sqlite` → `bun` condition, W17, W19–W21) | blob `75760a3d`; `@effect/sql-sqlite-bun` 4.1.0; `bun@1.4.4` | same | same; `@effect/sql-sqlite-bun` over `bun:sqlite` |
| E17 no second SQLite library | not run (setup check is new) | not run | observed read-only on the running server's `/proc/<pid>/maps`: executable mappings are `opencode.exe`, the system libraries (`libc`, `libm`, `libstdc++`, `libgcc_s`, `libpthread`, `libdl`, `ld-linux`, `libnss_mdns4_minimal`) and three Bun-extracted add-ons in `/tmp` (8.9 MB, 12.8 MB, 0.5 MB); only `opencode.exe` contains `SQLite format 3` |
| E10 `migration` table | 75 IDs | 78 IDs | 78 IDs, the same list as 2.6.1 (`migration.gen.ts`); live database: 78 rows, newest `20261211112203_session_asset` |
| E15 `workspace` table | present (migration `20260225215848_workspace`) | present | live database: `workspace` with `id`, `provider`, `binding`, `created_at`, `last_used_at` |
| E11 `session_v2` columns | ADR-011 step 5 (qualified) | unchanged (ADR-012) | live database: `id` TEXT pk 1; `project_id`, `workspace_id`, `directory` TEXT; `time_updated` INTEGER |
| E16 placement-like names | none besides `workspace_id`, `workspaceID` | same | live `session_v2` DDL: none besides `workspace_id`; `Location.Info` keys `directory`, `workspaceID`, `project` (`schema/location.ts:19–27`) |
| D-1 writer and reader (what NULL means) | ADR-011 (Q-D1) | `projector.ts` blob `350c453f`, `session/info.ts` `b64e938c` | same blobs as 2.6.1. At `v2.6.4`: Session create and move write `workspace_id: event.data.location.workspaceID ?? null` (`session/projector.ts:1023,1050`), a fork copies the parent's (`:192`), and the row is read back as `workspaceID: row.workspace_id ?? undefined` (`session/info.ts:46`) |
| Option C: the plugin API hides workspaces | `PublicRef` omits `workspaceID` | same | same |
| Today's gate | admitted | admitted | refused `unsupported-host` |
| **Under this decision** | **meets E1–E16** by recorded evidence; E17 not yet run | **meets E1–E16** by recorded evidence; E17 not yet run | **meets E1–E17 by inspection, except E8's executed probe and E14's per-row agreement, which need the installed run** |

2.6.0 and 2.6.3 carry the same 78 migrations (`migration.gen.ts` at
their tags), so they would be admitted on the same terms.

**No inspected release fails the contract.** For the conformance tests, a
database whose `session_v2.directory` is missing, whose `workspace_id` is
declared `INTEGER`, or that has no `workspace` table must refuse.

## Consequences

- **Positive:** ordinary OpenCode releases work without a Loom release;
  two hosts of different releases on one database both work; rebuilt or
  distribution-packaged OpenCode works when it meets the contract; the
  startup no longer hashes the executable; the user sees why the
  dashboard is off and whether retrying helps.
- **Negative:** on a release nobody has checked, the D-1 residual
  carries the risk; a breaking release is
  refused only after the watch reports it and Loom ships a refusal; the
  citations of SQLite 3.53.4 become a reliance on documented SQLite
  behavior for newer versions, still checked per read by the existing
  controls.
- **Neutral:** every ADR-011 guarantee, latch, route rule and allowlist
  is unchanged except: the step 4 inventory comparison is removed; one
  statement (`pragma_table_info('workspace')`) is added; the section 3
  proof also runs at setup; the digest is removed. The unavailable body is
  unchanged.
- **Reversible:** nothing is stored or migrated; restoring profiles is a
  code change.

## Confirmation

ARS-026 section 7 gives the conformance tests. The load-bearing ones:

- **Version independence.** Component: a host reporting any version
  (absent, empty, `9.9.9`, the 2.5.1 or 2.6.1 label) with a conforming
  database binds and reads; a static check finds no comparison of
  `ctx.app.version` or the executable digest in dashboard gating.
- **Each element refuses with its own reason, state and message**, on a
  fixture per element, including the three counterexamples above, a
  channel whose derived names the process does not hold, and both
  candidate names held at once.
- **Installed acceptance on the user's 2.6.4** (owner: reviewer): the
  stock standalone host, an eligible Session readable on the page, status
  `available`, E17 passing on the real process, the executed
  `sqlite_version()` recorded, ADR-011 W3 re-run
  on 2.6.4 for the per-read controls, and the page wording for one forced
  setup failure and one forced per-read failure.
- **Watch.** A dry run comparing `v2.6.4` with a baseline generated from
  `v2.6.1` reports only the inputs that differ between those tags, and
  one generated from `v2.6.4` reports no change.

**Reconsider if** the plugin API exposes a Session's workspace (then use
it and drop the database read for placement); the watch reports a change
to the driver or database-boot files (W8, W17–W21; then reread R-1 and
E17); a
release changes placement meaning without changing the checked columns
(the D-1 premise failed); SQLite 4 or a different embedded engine
appears; or E17 refuses a real host (then find which add-on carries
SQLite).

## Revision history

Second revision, for Critic QA in session `ses_d71ae9f28ffeb6Ef3jNUKL2YPs`:

1. Same-library and same-thread premise (major): checked for a runtime
   witness. The proposed descriptor-count witness is unsound (premise
   table, SQLite `os_unix.c:4850–4900`). The library part has a sound
   witness that runs before anything is opened (E17, option G adopted).
   The thread part was first reported to the owner as R-1 and then
   resolved by researcher evidence (item 8). The driver dependency is
   watched (W17–W21).
2. Misdirecting messages (major): the section 3 proof also runs at setup,
   after confirming from source that the database is open before plugins
   are set up. The state `ready` is split into `available` and
   `degraded`. Per-read structural failures share one message. Repeated
   binding failures are reported as persistent after three reads.
3. Version coupling (minor): the hard-coded channel list is replaced by
   the two candidate names, one of which must be proven held; the
   original stdio check requires exactly one `--stdio` and no `--service`.
   ARS-026 E4 and E7 cover the additional service launch. The limit
   "holding R proves the process has R open, not that R is the live
   catalog" is stated.
4. E2 renamed-field gap (minor): E2 now also refuses any other set
   `ctx.location` key whose name contains `workspace` or `placement`; the
   remaining rename case is stated in section 5.
5. Release watch: reduced to a generated-baseline source and schema diff
   that opens an issue; the native run and placement probe are deferred;
   no third-party code runs with a write token; no hand-written ledger.
6. D-1 reframed as one decision about presumed placement meaning, with
   guard G1 in option A and G2 optional; letters A, B and C kept.
7. The user then decided D-1 = A with both guards (2026-12-19). G1 and G2
   are fail-closed contract elements (E15, E16).
8. After critic approval of `a9ad064`: G2 also matches `location`; D-1
   covers placement recorded anywhere other than `workspace_id`; E17's
   reliance on Bun's add-on extraction is recorded in ARS-026; R-1 is
   resolved by researcher evidence (`ses_d719ee7c5ffelQVwaRZsABsPpZ`),
   with the one-thread constraint on Loom's connection and the plain-file
   residual stated.

## Changes to authoritative documents

- [OpenCode host compatibility profiles (ADR-012)](adr-012-opencode-host-compatibility-profiles.md):
  superseded for the dashboard capabilities; its profiles remain for the
  capabilities in section 7.
- [Database workspace admission (ADR-011)](adr-011-database-workspace-admission.md):
  section 1 items 2–4, section 2's file name, section 3's timing, section
  4 step 4 and section 8 inputs follow this decision.
- [Live witnessed Session timeline (ADR-005)](adr-005-live-witnessed-session-timeline.md)
  "Host version": the family gate follows the placement binding.
- [Family dashboard projection and wire (ARS-025)](../spec/ars-025-family-dashboard-projection-and-wire.md)
  sections 12.3 and 12.8: no version gate; the status route of ARS-026.
- [BR-011 "OpenCode compatibility"](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md):
  revised by the requirements owner on branch
  `docs/br-011-release-independent-e3d57090` (`bfa9375`, release
  independence; `b505777`, D-1 decided A). This decision realizes that
  text; the requirement documents are not edited on this branch.
