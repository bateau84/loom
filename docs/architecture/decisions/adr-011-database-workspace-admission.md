---
type: Architectural Decision
title: ADR-011 — Check a Session's workspace placement in the serving host's own database before the local site admits it
description: "Dashboard admission adds one read-only, short SQLite snapshot of four session_v2 columns from the database file the serving OpenCode process itself holds open; Linux, stock 2.5.1 and an unplaced owner only; eventual consistency as of the snapshot; fail closed everywhere else."
tags: [architecture, history, dashboard, sessions, admission, sqlite, opencode]
timestamp: 2026-12-17T00:00:00Z
---

**Status:** Proposed; ready for qualification Q-W1 and isolated
implementation. Not implemented, not qualified, not activated. Loom Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5`, based on the local title line at
`397a8bf`. Authority: operator decision `47e370ca` ("Read from the database.
eventual-consistent is acceptable in this scenario"), which replaces the
upstream-first path. Governing findings: workspace gap `dbf8781c`, Q-D1
assessment `c0479b65`, OpenCode 2.6.0 source comparison `f85654ad`, Titles B
local acceptance `63fb2495`. An independent critique is recommended before
implementation relies on this record.

# Check a Session's workspace placement in the serving host's own database before the local site admits it

## Decision

Before the local site releases anything about a Session, the dashboard owner
reads that Session's **workspace placement** from the OpenCode database that
the serving process itself has open. It reads four columns of one table in a
short read-only SQLite snapshot, and admits the Session only if the database
says it has **no workspace** (an SQL `NULL`), and its project and directory
match the native record that the existing check already admitted.

Everything else about admission stays native: the catalog is still listed
through `ctx.session.list`, a selection is still checked with
`ctx.session.get`, the real-path rule of `sessionIsLocal` still applies, and
titles still come from the native record (ADR-010, ARS-022). The database adds
exactly one fact the native plugin reads remove: whether the row is
workspace-placed.

**Why this option.** On stock OpenCode 2.5.1 and 2.6.0 the Promise plugin's
Session `list` and `get` strip `workspaceID` (`f85654ad`; ADR-009 "Q-D1 result
and workspace disposition"), so ADR-004's "foreign workspace rows are excluded"
and ADR-007's "same project, same workspace" are not enforced (`dbf8781c`).
The operator rejected waiting for upstream and rejected accepting the gap. The
`session_v2.workspace_id` column is the very value native `get` and `list`
decode into `Location.Ref` (`packages/core/src/session/store.ts:156–201`,
`packages/core/src/session/sql.ts:28–41` at OpenCode `d98c6c18`). Reading it is
the smallest change that enforces the accepted guarantee.

**Price.** Loom now depends on a private OpenCode storage layout, pinned per
host version: an OpenCode upgrade makes the local site unavailable until the
new version is qualified. The check runs only on Linux, inside a stock CLI-family
server process, for an owner that is itself not in a workspace. Everywhere
else the site says **Catalog unavailable** rather than serving rows whose
workspace is unknown. Each check briefly blocks the host's JavaScript thread
while the snapshot runs.

**Example.** The operator runs `opencode serve` on Linux in `~/src/atlas`. A
separate SDK host on the same database has placed Session `ses_W` in workspace
`wrk_1` with the same directory. The catalog's native page returns `ses_A`,
`ses_B` and `ses_W`, all with project `atlas` and directory `~/src/atlas`. The
owner takes one snapshot of those three IDs: `ses_A` and `ses_B` have
`workspace_id` `NULL`, `ses_W` has `wrk_1`. The page shows `ses_A` and `ses_B`
only. If `ses_B` is moved into `wrk_1` a second later, the page already shown
is not corrected, and the next read (a select, a journal read or the next page)
refuses it.

## Satisfies

- [BR-010: layered history](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md):
  restores the participating-scope boundary that discovery and history
  navigation assume (ADR-004, ADR-007). Coverage remains partial and is stated.
- [BR-011: local startup](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md):
  the site remains read-only. The database is opened read-only and the
  procedure below never writes to the database or its WAL.
- [OC-003: source restrictions](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new capture, retention or export. The four columns are compared in memory
  and discarded; no title, path or other text is read from the database.
- [QS-006: progressive navigation](../../requirements/quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md):
  not addressed here beyond keeping bounded paging; the snapshot is bounded by
  the existing native page size.

Not satisfied here: activation, the parent increment's installed acceptance,
and Family D (ADR-009), whose release and indexing are unchanged.

## Problem

Dashboard admission must refuse a Session of the owner's project and directory
that is placed in a different workspace. No supported plugin read can tell such
a row from an unplaced one at the 2.5.1 pin (ADR-009 table "Is there a
supported authoritative read"). Such rows can exist only if another host
process with a workspace provider shares the database. None has been observed,
and the accepted lifecycle does not exclude it (Q-D1 `c0479b65`, item f).

The decision question: **which read gives the dashboard owner the
workspace placement of a Session, bound to the database the serving host
actually uses, without writes, new text capture or a guessed source?**

Outside this decision: native tool paths that also use `sessionIsLocal`
(questions, delivery, workspace reminders, `src/review-companions.ts:115`);
Family D; title behavior; working-directory grouping; other platforms.

## Decision drivers

1. **The accepted guarantee holds** within the supported envelope, and nothing
   is served where it cannot be established (`47e370ca`: no serving with
   unknown database identity, schema or admission).
2. **Bound to the serving host's database,** not to a path Loom reconstructs.
   A wrong, stale or copied file must produce *unavailable*, never an answer.
3. **No harm to OpenCode:** no write, migration, checkpoint, lock disruption
   or WAL deletion, and no material stall of the host.
4. **Minimum data:** placement metadata only. No credential tables, no text.
5. **Eventual consistency as accepted,** stated exactly, no stronger promise.
6. **Least machinery:** reuse native reads and `bun:sqlite`, which Loom already
   uses (`src/plugin.ts:13`).

## Options and comparison

| Option | Mechanism | Outcome |
| --- | --- | --- |
| **A. In-process read-only placement snapshot, bound by the files the process holds open (chosen)** | Same `bun:sqlite` library as the host; per check, find the host's database through `/proc/self/fd`, open it read-only, read four columns for the IDs in hand inside one synchronous transaction, close. | Enforces the guarantee on Linux. Pinned to the storage layout. |
| B. Accept the gap | Correct ADR-004/007 to say workspace is not enforced; operator accepts the risk. | Rejected by the operator (`47e370ca`). |
| C. Wait for an upstream read or filter | ADR-009's reopen list. | Rejected by the operator. |
| D. Read the catalog from the database | Replace `ctx.session.list` with SQL over `session_v2`. | Loses: reads title text from the database (forbidden by `47e370ca`), re-implements native paging and filters, couples more columns. Adds nothing to A's guarantee. |
| E. Copy the database files and read the copy | The pattern of the offline recovery scanner (`docs/user-docs/experiment-recovery.md`). | Loses: in-process `open`/`close` of the live file releases the host's POSIX locks (OpenCode warns of this at `packages/core/src/database/database.ts:88`); a copy of a live WAL database can be torn; it puts credential tables on disk. |
| F. Separate helper process | A subprocess with its own SQLite reads `/proc/<host pid>/fd` and the database. | Safe for locks, but adds a binary dependency, spawn latency per check and an asynchronous gap between the native read and the snapshot. **Kept as the fallback** if Q-W1 shows in-process reading is unsafe. |
| G. Reconstruct the path from the environment | Mirror `databasePath` (`packages/cli/src/database-path.ts:4–13`). | Loses as a binding: in service mode the host computes its data directory *before* merging the service environment, then reads `OPENCODE_DB` *after* (`packages/cli/src/server-process.ts:61,80,115`), so a plugin can compute a different file than the host opened. Used only as a name filter in A. |

A wins because it is the only option that enforces the guarantee, reads no
text, and binds to what the host actually opened. Its main risk, in-process
lock safety, is specific and testable (Q-W1, W3), with F as a fallback that
keeps the rest of this decision.

## The contract

### 1. Supported envelope

All must hold, at every check. Otherwise the placement source is
**unavailable** (section 5).

- `process.platform === "linux"` and the Bun runtime that provides `bun:sqlite`.
- `ctx.app.version` is in Loom's qualified placement set, initially exactly
  `"2.5.1"`. 2.6.0 joins only after Q-W1 passes on it and its migration
  inventory is pinned. The Loom SDK pin (2.4.2) is unchanged.
- The owner is unplaced: `ctx.location.workspaceID === undefined`. An owner in a
  workspace keeps today's behavior (every row refused) by being unavailable.
- `OPENCODE_DB` is not `":memory:"`.
- The plugin runs inside the OpenCode server process that opened the database
  (stock `serve`, `serve --stdio`, service mode and the TUI's server; each mode
  is supported only once Q-W1 W1 has shown it). Plugins are loaded in that
  process (`packages/plugin/src/runtime-modules.ts:88–105`).
  SDK-embedded hosts, injected database clients and workerd are not supported;
  their database is not found by the binding and they are unavailable.
- Local filesystem only. Network filesystems are unsupported for WAL by SQLite
  itself; no detection is added.

### 2. Binding to the serving host's database

Done synchronously, immediately before each snapshot, with no Loom connection
to the file open.

1. **Expected file name** `N`, following the host's own rule
   (`packages/cli/src/database-path.ts:4–13`): the base name of `OPENCODE_DB`
   when it is set and non-empty; otherwise `opencode.db` when `ctx.app.channel`
   is one of `latest`, `dev`, `beta`, `next`, `prod`, or
   `OPENCODE_DISABLE_CHANNEL_DB` is `1` or `true`; otherwise
   `opencode-<channel with [^a-zA-Z0-9._-] replaced by ->.db`.
2. **Held files.** Enumerate `/proc/self/fd`. For each entry, `readlink` and
   `stat` through the descriptor. Keep absolute paths of regular files; ignore
   sockets, pipes, anonymous inodes and paths ending in ` (deleted)`.
3. **Exactly one main file.** Among held regular files whose base name is `N`,
   there must be exactly one device-and-inode pair, at one path `P`. If
   `OPENCODE_DB` is absolute, `P` must also equal it after resolving its parent
   directory with `realpath`. Zero or several → unavailable.
4. **Live WAL sidecars.** `P-wal` and `P-shm` must also be held open as regular
   files. `lstat` of `P`, `P-wal` and `P-shm` must give regular files (not
   symlinks) whose device and inode equal the held ones, owned by the process's
   user, not group- or other-writable. `P-journal` must not exist.

**Why this is a credible binding.** The serving process holds its database and
both WAL sidecars open for as long as it runs (WAL mode is set at
`packages/core/src/database/database.ts:42`). A stale copy, a wrong channel
file, a default-path file left over from before `OPENCODE_DB` was set, or a
file Loom's environment would compute after environment drift is not held open
with live sidecars by this process, so it is never chosen. The **threat model**
is accidental misbinding. Same-account software is already trusted with the
native store (ADR-004; ARD-021 "A local program on the same account can already
read the native store"); defending against it is not a requirement.

### 3. One placement snapshot

All steps run synchronously in one JavaScript turn: no `await` from opening to
closing. The host's own database calls run on the same thread
(`@effect/sql-sqlite-bun`, `packages/core/src/database/sqlite.bun.ts`), so the
snapshot never interleaves with the host's in-process transactions.

1. `new Database(P, { readonly: true, create: false })` from `bun:sqlite`,
   the same library instance the host uses. Never a second SQLite library
   (`better-sqlite3`, `node:sqlite`, a subprocess in-process), and never
   `immutable`, `nolock`, shared cache or a `/proc/self/fd/…` path.
2. Read-only settings: `PRAGMA query_only = 1`, `PRAGMA busy_timeout = 0`,
   `PRAGMA trusted_schema = 0`. No statement that changes the database, its
   journal mode or its WAL (no `journal_mode = …`, `wal_checkpoint`,
   `optimize`, `ANALYZE`, `VACUUM`).
3. `BEGIN` (deferred), then these fixed statements only:
   - `PRAGMA journal_mode` must return `wal`.
   - `SELECT id FROM migration LIMIT 1001`: at most 1,000 rows; every ID of
     the pinned inventory for `ctx.app.version` must be present (2.5.1: the
     75 IDs of `packages/core/src/database/migration.gen.ts` at `d98c6c18`), and
     no ID may sort after the newest pinned ID. Older unknown IDs are tolerated
     because legacy installs seed this table from the Drizzle journal
     (`packages/core/src/database/migration.ts:82–124`).
   - `SELECT name, type, pk FROM pragma_table_info('session_v2')` must contain
     `id` (`TEXT`, primary key), `project_id`, `workspace_id` and `directory`
     (all `TEXT`).
   - `SELECT id, project_id, typeof(workspace_id) AS workspace_type, directory
     FROM session_v2 WHERE id IN (?, …)` with at most 50 bound IDs (the native
     page size), each an ID from the native reading.
4. `COMMIT`, then close the connection, in a `finally`.
5. After closing, `lstat(P)` must still give the bound device and inode;
   otherwise discard the result as unavailable.

`SQLITE_BUSY` or any other error is **unavailable for this check**; there is
no retry inside the check and no busy wait on the host's thread.

### 4. The admission rule and exact consistency

A dashboard answer may include Session `S` only if all of these hold:

1. **Native reading.** A native list row or `get` of `S` passes the existing
   `sessionIsLocal` project and real-path check.
2. **Later placement snapshot.** After that native reading completed, and
   before the answer is released, one snapshot (section 3) of the same owner
   operation returned a row for `S` with `project_id` equal to the owner's
   project and to the native row's `projectID`, `directory` exactly equal to
   the native row's `location.directory`, and `workspace_type` `null`. An empty
   string or any workspace ID refuses.
3. **Unplaced owner** (section 1).

**What this guarantees.** A snapshot that starts after a native read sees every
commit that native read saw (same file, WAL read snapshot semantics). So any
workspace placement, move or deletion committed **before the snapshot starts**
is honored by that answer. One committed **after** it starts is not detected
by that answer and is honored by the next read that takes a new snapshot.
Staleness is bounded by the owner operation (one browser request), not by a
timer. There is still no fence between admission and the release (ADR-007
"There is no fence"); no answer claims to be current when sent.

**Per case.** Delete: no row, refused. Move to another directory or project:
mismatch or the native check refuses. Move into a workspace at the same
directory: `workspace_type` is `text`, refused. Fork: inherits its parent's
workspace (`packages/core/src/session/projector.ts:191`), checked like any row.
Rename and archive: not placement; unchanged. A row that changes between the
native read and the snapshot is refused for that answer, never admitted on a
mix of states.

**Where it applies.** One predicate shared by every dashboard read that admits
a Session: the catalog page and `select` (ADR-004), titles (ADR-010, unchanged
source), journal and entry reads and task links (ADR-007), family links
(ADR-005 §B), and the Plan route's reporter admission (ADR-006). Snapshots are
batched per native page or `get`. The ADR-005 witness and its fallback are
unchanged.

### 5. Failure outcomes

| Situation | Answer |
| --- | --- |
| A row fails rule 2 | That row is refused, like any other refusal; the scan continues. |
| Placement source unavailable (envelope, binding, schema, journal mode, busy, error) on a catalog page or `select` | The single unavailable answer, so the page shows **Catalog unavailable**, never an empty list (ARD-021 item 3). |
| Unavailable during a journal, entry or task-link read | Admission failed (read error): ADR-007's occurrence-bound fallback applies unchanged. |
| Unavailable | One warning with a fixed reason code, no path, Session ID or handle (ADR-004 owner rules). |

### 6. What is never read, kept or exposed

- Only the `migration.id` column, the four `session_v2` columns above and the
  two pragmas. No other table, in particular none of `credential`,
  `env_secret`, `account`, `machine`, permission, message or part tables. The
  statements are fixed strings in one module; no dynamic table or column names.
- Nothing from the database is persisted, cached across operations, logged,
  placed in a response or sent anywhere. The values are compared and dropped.
- No new file is created in the OpenCode data directory, and the database file
  is never opened with ordinary file APIs (that would drop the host's locks).

### 7. Separate from offline recovery

`tools/inspect_experiment_recovery.py` reads **private copies** of **stopped**
databases for an explicit operator recovery action
(`docs/user-docs/experiment-recovery.md`). This decision covers a different
case: a live, read-only, in-place placement read by the serving process for
dashboard admission only. Neither grants anything to the other.

## Consequences

- **Positive.** The accepted workspace guarantee is enforced for every
  dashboard read within the envelope, against any writer of the shared
  database. ADR-004 and ADR-007 become true as written, within that envelope.
- **Negative.** Loom depends on OpenCode's private schema, migration IDs,
  file naming and WAL mode; each upgrade needs Q-W1 before the site works on
  it. On macOS, Windows, SDK-embedded hosts and workspace-placed owners the
  dashboard is unavailable. Each check blocks the host thread briefly; the
  cost is unmeasured until Q-W1 (W7).
- **Changed meaning.** "Admitted" for the dashboard now means "admitted as of
  the placement snapshot", stated above. Native tool paths keep the old
  predicate, whose workspace clause is still unenforced; they are outside this
  decision.
- **Reversible.** Removing the module restores today's behavior. Nothing is
  migrated or stored.

**Technology impact.** The beneficiary is the operator, who gets the scope the
site promises. The new burden falls on maintainers (version pinning and
qualification per OpenCode release) and on the host (brief synchronous
reads). Control does not shift: Loom gains no write path and no new data, and
the operator can disable the site. A plausible misuse is widening the reader
to other tables or columns; section 6 and the static test in Confirmation keep
that a visible code change, not a configuration.

**Security assessment (design adequacy, not implementation proof).**

| Claim | Basis | Finding | Remaining check |
| --- | --- | --- | --- |
| The file read is the serving host's database | Held-descriptor binding with live sidecars and name rule (section 2) | Adequate against accidental misbinding under the stated threat model | Q-W1 W1, W2 |
| Reading does not disturb the host | Same SQLite library in-process (shared lock bookkeeping), read-only flags, no plain file opens, no checkpoint | Adequate if the library is shared; this is the main premise | Q-W1 W3 |
| No credential or text exposure | Fixed four-column allowlist, nothing retained | Adequate by construction | Static test and W8 |
| Workspace-placed rows are refused | Reads the column native reads decode | Adequate by source | Q-W1 W4, W5 (first genuine workspace row) |

## Confirmation

**Decisive experiment Q-W1** (owner: qualification reviewer; isolated, Linux,
disposable profile and database, synthetic data only, stock 2.5.1 binary
SHA-256 `68a16c6e…` as in Q-D1, the Loom candidate build; no live database).
The decision is feasible as written if all pass:

- **W1 binding positive:** each supported launch mode, with the default path
  and with absolute and relative `OPENCODE_DB`, binds the file the host opened.
- **W2 binding negative:** `OPENCODE_DB=:memory:`, a symlinked `OPENCODE_DB`, a
  stale copy at the default path while the host uses `OPENCODE_DB`, service
  environment drift of `XDG_DATA_HOME`, and a second held file with the same
  name each give unavailable, never another file's rows.
- **W3 host safety:** across 1,000 check cycles while a second host process
  writes: the host's POSIX locks in `/proc/locks` are unchanged, neither host
  sees errors or `SQLITE_BUSY` it would not see without Loom, the descriptor
  count is stable, and with writers paused the database and WAL bytes are
  unchanged and the WAL is not removed. `PRAGMA integrity_check` on a copy taken
  after both hosts stop is `ok`.
- **W4 genuine workspace row:** an SDK-embedded 2.5.1 host with a stub workspace
  provider, sharing the database, creates a Session in a workspace at the
  owner's directory and moves an unplaced Session into it and back. The catalog,
  `select`, journal and links refuse while placed and readmit on the next read
  after it is moved back. This is the first runtime proof Q-D1(f) lacked.
- **W5 consistency boundary:** with a test-only pause between native read and
  snapshot, a move into a workspace, a deletion and a move out committed in the
  pause are refused; the same changes committed after the snapshot appear in
  that answer and are refused on the next read.
- **W6 schema guard:** a database upgraded from 2.4.2 by 2.5.1 is accepted; a
  missing pinned migration, an extra newer migration and a changed column type
  give unavailable.
- **W7 cost:** per-check synchronous time (median, 95th percentile, maximum)
  with 1,000, 10,000 and 50,000 Session rows while another host writes, and the
  number of busy outcomes. Reported, not pre-judged.
- **W8 no retention:** no file is created in the OpenCode data directory; no
  Loom state file, log or response contains the fixture's workspace ID or
  database directory values.

**Component tests** (implementer): the name rule; the descriptor parser through
a test-only table; real synthetic WAL SQLite files for every section 3 and 4
case (`NULL`, `''`, `wrk_x`, missing row, project or directory mismatch,
journal mode not WAL, `-journal` present, symlink, busy); catalog unavailable
versus empty; journal fallback; and a static test that the module's SQL is
exactly the section 3 statements.

If W4 cannot be produced with a genuine SDK host, stop and return to General:
a direct fixture write into the disposable database needs the owner's explicit
permission (`47e370ca` lists database writes as not authorized). If W3 fails,
switch the mechanism to option F and repeat W1–W8.

**Reconsider if** OpenCode exposes workspace placement through a supported
plugin read or filter (retire this module), the schema or file naming changes,
another platform is needed, or W7 shows a cost the owner finds material.

## Changes to authoritative documents

Applied with this record, as pointers (the bodies change when this is
implemented):

- **ADR-003, ADR-004, ADR-007:** a note at each workspace rule that dashboard
  enforcement of the workspace clause depends on this decision.

To apply when ADR-009 is integrated (it is on branch
`arch/adr-009-family-d-investigation-e3d57090`, `6207e92`): in the table "Is
there a supported authoritative read", replace "Reading the native database
directly — Excluded by the brief and by ADR-004" with a pointer to this
decision (operator decision `47e370ca`, dashboard admission only); in
"Disposition", record that admission is resolved by this decision within its
envelope and that Family D's readiness, indexing and release are unchanged.
