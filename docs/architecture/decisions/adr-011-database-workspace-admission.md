---
type: Architectural Decision
title: ADR-011 — Check a Session's workspace placement in the serving host's own database before the local site admits it
description: "Dashboard admission adds one read-only SQLite snapshot of five session_v2 columns from the exact database path a stock OpenCode 2.5.1 stdio-mode server resolves, verified as held by a live WAL connection in that process; placement is judged at snapshot acquisition; fail closed everywhere else; per-route coverage and open owner questions."
tags: [architecture, history, dashboard, sessions, admission, sqlite, opencode]
timestamp: 2026-12-17T00:00:00Z
---

**Status:** Proposed, second revision after Critic QA `913b24a9` (concern
`54a562c8`), which failed the first revision (`6080d18`). Not implemented,
not qualified, not activated. Loom Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5`, based on `397a8bf`. Authority:
operator decision `47e370ca` ("Read from the database. eventual-consistent is
acceptable in this scenario"). Governing findings: workspace gap `dbf8781c`,
Q-D1 `c0479b65`, OpenCode 2.6.0 comparison `f85654ad`, Titles B `63fb2495`.
**Open before activation:** owner questions O1–O3 ("Open owner questions") and
qualification Q-W1. Implementation may be specified against this revision;
nothing may rely on the first revision's basename binding or helper fallback.

# Check a Session's workspace placement in the serving host's own database before the local site admits it

## Decision

Before the local site releases anything about a Session, the dashboard owner
reads that Session's **workspace placement** from the OpenCode database the
serving process uses. It reads five columns of one table in one short read-only
SQLite snapshot. A Session is admitted only if, **in that snapshot**, its row has
no workspace (SQL `NULL`), belongs to the owner's project, and has the same
directory as the native record the existing check admitted.

**What changed from the first revision.** The database is no longer found by
matching a file name among open files. Its path is **derived**, as the host
derives it, for exactly one stock launch mode and configuration whose inputs the
pinned source fixes (section 2). The process is then required to hold a live
SQLite WAL connection on that exact file (section 3). Lock and write behavior
rests on cited SQLite source, not on test samples (section 5).

Native reads still list the catalog, check real paths and supply titles
(ADR-004, ADR-010). The database adds only placement.

**Price.** Support is narrow: Linux, the stock 2.5.1 binary, its `serve --stdio`
mode (which OpenCode itself uses for `--standalone`), the default database path,
and an owner that is not itself in a workspace. The TUI's normal connection to
the background service is **outside** (O1). Everywhere else the site is
unavailable. Loom depends on OpenCode's private schema per version.

**Example.** The operator runs `opencode --standalone` in `~/src/atlas` on
Linux. The TUI starts `opencode serve --stdio --port 0`, whose database is
`~/.local/share/opencode/opencode.db`. An SDK host sharing that database has
placed `ses_W` in workspace `wrk_1` with the same directory. The native page
returns `ses_A`, `ses_B`, `ses_W`. One snapshot shows `ses_W` with a workspace,
so the page lists `ses_A` and `ses_B`. If `ses_B` is placed into `wrk_1` after
that snapshot was acquired, this page still lists it; the next read refuses it.

## Satisfies

- [BR-010](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md):
  restores the participating-scope boundary assumed by ADR-004 and ADR-007,
  within the envelope. Coverage stays partial and stated.
- [BR-011](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md):
  read-only. No write to the database or its WAL, no sidecar creation (section 5).
- [OC-003](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no text, credential or retention. Five metadata columns, compared and dropped.
- [QS-006](../../requirements/quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md):
  bounded paging kept; no other claim.

Not satisfied: activation, the parent increment's installed acceptance, Family D.

## Problem

Native plugin `list` and `get` remove `workspaceID` at 2.5.1 and 2.6.0
(`f85654ad`), so dashboard admission cannot refuse a same-project,
same-directory Session placed in a workspace (`dbf8781c`). Such a row needs
another host with a workspace provider on the shared database. None has been
observed; the lifecycle does not exclude it (Q-D1 item f).

**Question:** how does the dashboard owner read a Session's placement from the
database the serving host actually resolved and keeps open, without writes,
sidecar creation, credential reads or new text?

Outside: native tool paths using `sessionIsLocal` (questions, delivery,
reminders, `src/review-companions.ts:115`), Family D, titles, other platforms.

## Decision drivers

1. The accepted guarantee holds inside the envelope; outside it nothing is
   served on an unknown placement (`47e370ca`).
2. **Positive binding** to the host-resolved database, not a search.
3. No write to the database or WAL, no sidecar creation, no lock disruption;
   only SQLite's own reader coordination (section 5).
4. Minimum metadata; no credential read, including the process environment
   record that holds the server password.
5. Consistency stated at the point SQLite fixes it, with no historical claim.

## Options and comparison

| Option | Outcome |
| --- | --- |
| **A. Derive the host path for one qualified launch, prove a live WAL connection on it, read placement in-process (chosen)** | Positive binding within a narrow envelope; source-backed effects. |
| A′. Basename search among open files (first revision) | Rejected by QA `54a562c8`: cannot identify the host's connection when the real file is renamed or replaced and another triplet matches. |
| B. Accept the gap / C. wait for upstream | Rejected by the operator. |
| D. Read the catalog from the database | Reads title text; forbidden by `47e370ca`. |
| E. Copy the files | Plain file opens drop the host's POSIX locks (`packages/core/src/database/database.ts:88`); torn copies; credentials on disk. |
| F. Helper process | Not adopted and **not an automatic fallback**. It would need its own decision: it loses in-process lock sharing and the same-turn ordering. |
| G. Read `/proc/self/environ` for the launch environment | Rejected: in stdio mode it still contains `OPENCODE_PASSWORD`, which the host removes only from `process.env` (`packages/cli/src/server-process.ts:87–90`); reading it is a credential read. |

## The contract

### 1. Supported envelope

Checked at owner setup, and parts 1–3 again before every snapshot. Any miss
makes placement **unavailable** (section 7).

1. `process.platform === "linux"`.
2. **Stock artifact.** SHA-256 of `/proc/self/exe` equals a qualified stock
   2.5.1 Linux artifact: initially `68a16c6e3c1ee6d1872bfdc8d5f42aeedfed863cfff3fc4a69e895678d9e025b`
   (Q-D1). Computed once per owner lifetime by streaming read, before the first
   check. This fixes the resolution code (OpenCode `d98c6c18`, tag v2.5.1),
   `OPENCODE_CHANNEL`, and the embedded Bun and SQLite.
3. **Embedded engine.** `sqlite_version()` on Loom's connection equals the
   version whose source section 5 cites: `3.53.4`, the amalgamation in Bun
   `bun-v1.4.4` (`src/jsc/bindings/sqlite/sqlite3.c`), the version
   `package.json` pins at `d98c6c18` (`packageManager: bun@1.4.4`). That the
   release artifact embeds it is `[unverified]` until Q-W1 W0. Any other version
   requires re-reading the cited functions at that tag before reliance.
4. **Launch mode.** `/proc/self/cmdline` after the executable is `serve`
   followed by `--stdio`, optionally `--port <digits>` and `--hostname <value>`,
   and nothing else. That is mode `stdio` (`packages/cli/src/commands/handlers/serve.ts:9–11`).
   OpenCode starts this form itself for `--standalone`
   (`packages/cli/src/services/standalone.ts:18–20`). `--service`, the default
   foreground mode and every other command are unsupported.
5. **Configuration.** In `process.env` captured at owner setup: `OPENCODE_DB`
   unset; `OPENCODE_DISABLE_CHANNEL_DB` unset; `XDG_DATA_HOME` unset or
   absolute; `OPENCODE_TEST_HOME` unset.
6. The owner is unplaced: `ctx.location.workspaceID === undefined`.

### 2. The exact host-resolved path

In stdio mode the host resolves the database once, at
`packages/cli/src/server-process.ts:115`: `databasePath(global.data)`.

- `Object.assign(process.env, ServiceConfig.processEnv(config.env))` at line 80
  is a no-op outside service mode: `config` is `{}` (line 71) and
  `processEnv(undefined)` returns `undefined`
  (`packages/cli/src/services/service-config.ts:139–140`). Before line 115 the
  host removes only `OPENCODE_PTY_HANDOFF` and the two password variables
  (lines 49–50, 87–90).
- `global.data` is `join(XDG_DATA_HOME || join(os.homedir(), ".local", "share"), "opencode")`,
  fixed at module load (`packages/util/src/global-roots.ts:5,13`;
  `packages/util/src/global.ts:12–13`).
- With `OPENCODE_DB` and `OPENCODE_DISABLE_CHANNEL_DB` unset, the name is
  `opencode.db` if the binary's channel is one of `latest`, `dev`, `beta`,
  `next`, `prod`, else `opencode-<channel>.db`
  (`packages/cli/src/database-path.ts:4–13`). The channel is fixed by the
  artifact digest; Q-W1 W0 records it.
- `Database.layer` opens that absolute path verbatim
  (`packages/core/src/database/database.ts:75–79`) once for the process.

Loom computes **R** with the same rule from the same process's `os.homedir()` and
the captured variables. R must be canonical: `realpath(dirname(R)) === dirname(R)`.
Otherwise the kernel's descriptor path would differ from R, so the check is
unavailable.

**What this derivation rests on, and its residual.** The host reads these
inputs once, before plugins load, and the pinned source changes none of them.
A component loaded before Loom that rewrote `HOME` or `XDG_DATA_HOME` would make
Loom compute a different R. Section 3 then refuses unless that other file is
also held by a live WAL connection in this process. Same-account software and
other plugins are trusted with the native store (ADR-004; ARD-021); defending
against them is not a requirement. Accidental cases (a stale copy, another
channel's file, a file at another path) can never be chosen, because no search
takes place.

### 3. Proof of a live WAL connection on R

Synchronous, immediately before each snapshot, with no Loom connection open.

1. `lstat` of `R`, `R-wal` and `R-shm`: regular files, not symlinks, owned by
   the process's user, not group- or other-writable. `R` has non-zero size.
   `R-journal` does not exist.
2. `/proc/self/fd` holds a descriptor whose target identity (device, inode)
   equals each of the three.
3. `/proc/locks` lists, for this process ID, a POSIX `READ` lock on R's inode
   covering bytes 1073741826–1073742335 (SQLite `SHARED_FIRST`, `SHARED_SIZE`:
   `src/os.h:160–166`), and a POSIX lock on R-shm's inode at byte 128 (the
   dead-man-switch byte, `UNIX_SHM_DMS`: `src/os_unix.c:4602–4603`; `SQLITE_SHM_NLOCK` is 8).

With no Loom connection open, these locks belong to another SQLite connection in
this process. That connection has R open in WAL mode and has mapped its shared
memory. In WAL mode a connection keeps its database `SHARED` lock until it
closes (`src/pager.c:1863–1875` ends a read without unlocking the database).
This is the premise section 5 depends on, checked rather than assumed.

**Residual, stated.** If R were renamed or replaced after the host opened it,
and another in-process SQLite connection held the new file at R in WAL mode, the
check would pass against a file the host does not use. Q-W1 W2 shows the
ordinary case (replacement without such a connection) is refused. The combined
case is not defended (section 2 trust model).

### 4. One placement snapshot

All in one JavaScript turn; no `await` from open to close. The host runs its
`bun:sqlite` calls on the same thread (`@effect/sql-sqlite-bun` 4.1.0
`SqliteClient`: "Busy waits block the event loop because `bun:sqlite` is
synchronous"). Host transactions that span its own fiber yields can be open
while the snapshot runs; WAL readers do not wait for them.

1. `new Database(R, { readonly: true, create: false })` from `bun:sqlite`. On
   Linux, Bun links one SQLite amalgamation for `bun:sqlite` and `node:sqlite`,
   "one library, one POSIX-lock inode map" (Bun `bun-v1.4.4`
   `scripts/build/config.ts:1051–1056`; `scripts/build/deps/sqlite.ts` header).
   Never another SQLite library, `immutable`, `nolock`, shared cache or a
   `/proc` path.
2. `PRAGMA query_only = 1`, `PRAGMA busy_timeout = 0`, `PRAGMA trusted_schema = 0`.
3. `BEGIN` (deferred: **no snapshot yet**).
4. `SELECT id FROM migration LIMIT 1001`. **This statement acquires the read
   snapshot**: its first database access runs `sqlite3PagerSharedLock` →
   `pagerBeginReadTransaction` → `sqlite3WalBeginReadTransaction`
   (`src/pager.c:5488–5491`), which fixes the WAL frame bound at that instant.
   Require ≤ 1,000 rows, every ID of the 2.5.1 inventory present (75 IDs of
   `packages/core/src/database/migration.gen.ts` at `d98c6c18`) and none sorting
   after its newest. Older unknown IDs are allowed (legacy seeding,
   `packages/core/src/database/migration.ts:82–124`).
5. `SELECT name, type, pk FROM pragma_table_info('session_v2')`: `id` `TEXT` primary
   key; `project_id`, `workspace_id`, `directory` `TEXT`; `time_updated` `INTEGER`.
6. `SELECT id, project_id, typeof(workspace_id), directory, time_updated FROM session_v2 WHERE id IN (…)`,
   at most 50 IDs from the native reading.
7. `PRAGMA journal_mode` must return `wal`.
8. `COMMIT`; close in `finally`. Then repeat section 3 step 1 for all three
   files: identical identities, `R-journal` absent. Otherwise discard as unavailable.

`SQLITE_BUSY` or any error is unavailable. No retry and no busy wait on the
host's thread.

### 5. Effects on the host's files (source: SQLite 3.53.4)

**Allowed coordination**, which every SQLite reader performs and which changes
no database or WAL content:

- Advisory locks through the process-wide inode table keyed by device and inode
  (`src/os_unix.c:1527–1586`). Loom's `SHARED` acquire and release only adjust
  the in-process count while the host holds `SHARED`; the OS lock changes only
  when the count reaches zero (`src/os_unix.c:2240–2250`). WAL read-slot locks
  in shared memory are taken briefly.
- Writes into the mapped `-shm` wal-index: a read mark (`src/wal.c:3190–3199`)
  and, only if the wal-index header is invalid, its rebuild from the WAL.
- Descriptors on `R` and `R-wal`. Loom opens **no** `-shm` descriptor, because
  the host's shared-memory node for that inode already exists and is reused
  (`src/os_unix.c:4971–4973`; the DMS lock in section 3 shows it exists). On
  close, Loom's descriptors are deferred, not closed, while the host holds
  locks, because closing would drop them (`src/os_unix.c:1246–1255,2357–2364`).
  They are reused on the next open (`findReusableFd`, `src/os_unix.c:6369`).

**Excluded, and why:**

| Effect | Prevention |
| --- | --- |
| Write to R or R-wal | Read-only open, `query_only`, fixed `SELECT`s. |
| Checkpoint, WAL truncate or delete on Loom's close | Needs an `EXCLUSIVE` database lock (`src/wal.c:2520–2546`); refused while another connection in the process holds `SHARED` (`src/os_unix.c:2030–2033`). |
| WAL delete at open | Happens only for a zero-page database (`src/pager.c:3401–3402`); R's size is checked non-zero. |
| `-shm` creation | No `-shm` open occurs (shared-memory node reused). |
| `-wal` creation | The WAL is opened with create flags (`src/wal.c:1725`) only after it is found to exist (`src/pager.c:3392–3407`). SQLite removes a WAL only under `EXCLUSIVE`, impossible while the host holds `SHARED`. An external unlink between section 3 and the open is outside the contract. If it happened, the post-close identity check discards the result, but an empty `-wal` could remain. That is the only residual filesystem effect, and it needs outside tampering. |
| Hot-journal rollback | `R-journal` must be absent; the database is in WAL mode. |

Sampled evidence (Q-W1) confirms these on the artifact; it does not replace them.

### 6. Eligibility and consistency

A dashboard answer may include Session `S` only if:

1. a native reading `N` (list row or `get`) of `S` passed the existing
   project and real-path check; **and**
2. a snapshot acquired after `N` completed (section 4, step 4) contains `S`'s
   row with `project_id` = owner project = `N.projectID`, `directory` = `N.location.directory`,
   `typeof(workspace_id)` = `null`, and `time_updated` ≥ `N`'s update time; **and**
3. the owner is unplaced.

**Eligibility is judged at snapshot acquisition, and only there.** All five
values come from one snapshot. `N` supplies only the title and the real path of
the same directory string; when `N` and the snapshot disagree, `S` is refused,
so no decision mixes two states. No claim is made about earlier placement. A
Session that was in a workspace and left it before acquisition is eligible, and
ADR-007's retained journal then shows all its own rows, as it already does for
earlier directories ("No origin claim").

**Binding contradiction.** A `time_updated` older than `N`'s cannot occur for the
file the host read. It makes the whole snapshot unavailable, not just the row.
A backward clock step can cause a false alarm, which fails closed.

**Fresh reads.** Every route read takes its own snapshot. Nothing is cached
between reads, pages or continuations.

| Change committed | Before acquisition | After acquisition |
| --- | --- | --- |
| Placed into a workspace | Refused | Shown in this answer; refused by the next read |
| Removed from a workspace | Admitted | Refused in this answer; admitted by the next read |
| Deleted | Refused | Shown in this answer; refused by the next read |
| Moved to another directory or project | Refused | Shown in this answer; refused by the next read |
| Renamed or archived | Not placement; unchanged | Unchanged |

There is still no fence between acquisition and release (ADR-007).

### 7. Route and release coverage

"Unavailable" means the placement source failed (envelope, binding, schema,
busy, contradiction). "Refused" means a row failed section 6.

| Route (owner) | Sessions checked | Placement unavailable | Row refused |
| --- | --- | --- | --- |
| Catalog page (`src/session-catalog.ts` `page`) | Every row `isLocal` passed, one snapshot per native page | **Whole request unavailable**, so the page shows **Catalog unavailable**. Rows already scanned are dropped. | Row omitted. A page with zero admitted rows keeps today's empty wording, which stays distinct from unavailable. |
| Catalog select (`select`) | The selected Session | Unavailable | Unavailable |
| Journal (`respond`) | Selected Session; on the first page, parent and child-list rows (batch) | Selected Session: admission failed, so ADR-007's occurrence-bound fallback (ADR-005 §B witnessed facts) or unavailable. Family: links omitted, as for any failed family read. | Same as unavailable |
| Entry (`entry`) | Selected Session; the answer's question Session if different | Selected: unavailable (no fallback, as today). Question Session: not admitted, so no question link. | Same |
| Statistics (`statistics`, ARS-020) | Selected Session and child-list rows | **Unavailable**, not a smaller count | Child omitted from the count |
| Plan reporter links (`src/session-actions.ts` `plan`) | Each reporting Session, admitted before the block | Reporter not admitted, so no link for its tasks | Same |
| Actions list and Plan body for the selected handle (`list`, `plan`) | **None today:** released for any issued handle without fresh admission | Not checked (O2) | Not checked (O2) |
| Witness fallback and witness family links (ADR-005 §B) | None: facts this instance witnessed stay eligible where recorded (user rule `8ae14312`) | Unaffected (O3) | Unaffected |
| Cross-Session citations | Not linked (ADR-007) | — | — |

Handles are issued only for Sessions admitted under this rule, or under the
witness exception.

### 8. What is never read, kept or exposed

Only `migration.id`, the five `session_v2` columns, `pragma_table_info` for
`session_v2`, and `journal_mode`. No other table: in particular none of
`credential`, `env_secret`, `account`, `machine`, permission, message or part.
Fixed strings in one module. Of the process environment, only the five named
variables are read; `/proc/self/environ` is never read. Nothing is persisted,
cached across reads, logged, returned or sent. Warnings carry a fixed reason
code, never a path, ID or handle. The offline recovery scanner
(`docs/user-docs/experiment-recovery.md`) is a separate case.

## Open owner questions

- **O1 — support narrowing (blocks usefulness, not implementation).** The
  supported launch is `serve --stdio` with the default path, for example
  `opencode --standalone`. The TUI's normal connection to the background
  service (`serve --service`, started by `packages/cli/src/services/service-config.ts:156`)
  is **unsupported**. In service mode the host merges `env` from the service
  configuration (server-process line 80), and that file also holds the service
  password. Loom has no positive source for the merged values without reading
  it, and `/proc/self/environ` does not contain them. `OPENCODE_DB` overrides
  are also unsupported. If the operator's daily launch is service mode, the
  dashboard is unavailable there. **Changed by:** a host read of the resolved
  database path, or an owner decision on reading only the service
  configuration's `env` field.
- **O2 — existing ADR-006 rule.** The Actions list and Plan body for a handle
  already issued are released without a fresh admission
  (`src/session-actions.ts:103–160`), so placement is enforced at issuance only.
  A Session placed into a workspace later keeps its Actions and Plan visible
  until restart, exactly as a directory move does today. This decision does
  not change ADR-006. Requiring fresh admission there is an ADR-006 change.
- **O3 — literal tension.** `47e370ca` says not to serve "when … admission is
  unknown". The ADR-005 §B witness fallback (user rule `8ae14312`) serves an
  instance's own witnessed facts when admission fails or is unavailable. Those
  facts were recorded at this unplaced owner's Location, so they are not
  foreign-workspace content. This decision keeps `8ae14312` unchanged. If the
  operator means otherwise, only that table row changes.
- **Conditional:** if Q-W1 W4 cannot use a genuine SDK host, a direct fixture
  write into the disposable database needs owner permission.

## Consequences

- **Positive:** the workspace guarantee is enforced for dashboard admission, at
  a stated instant, against any writer of the shared database, inside the envelope.
- **Negative:** narrow support (O1). Per-version pinning of the artifact digest,
  SQLite version, migration inventory and schema. A once-per-lifetime hash of
  the executable. A brief synchronous read on the host thread each check.
- **Changed meaning:** "admitted" means "eligible at the placement snapshot's
  acquisition".
- **Reversible:** nothing is stored or migrated.

**Security assessment (design adequacy; not implementation proof).**

| Claim | Basis | Finding | Check |
| --- | --- | --- | --- |
| The file is the one the host resolved | Pinned resolution source for one mode plus artifact digest (sections 1–2) | Adequate; residual of section 2 stated | W1, W2 |
| A live connection holds it | Kernel descriptors and locks (section 3) | Adequate; residual of section 3 stated | W2 |
| No write or sidecar creation | SQLite 3.53.4 source (section 5) | Adequate if the engine version matches | W0, W3 |
| No credential or text read | Allowlist; no environ read | Adequate by construction | Static test, W8 |

**Technology impact.** The operator benefits; maintainers carry per-release
qualification; the host carries a short synchronous read. No new authority or
data. Widening the reader is a visible code change (static test).

## Confirmation

**One synthetic qualification, Q-W1** (owner: qualification reviewer). It runs
on Linux, with disposable profiles and synthetic data, against the stock 2.5.1
artifact in `serve --stdio` and the Loom candidate. No live database. **Pass**
only if every item holds:

- **W0 artifact:** record the digest, `process.versions.bun`, `sqlite_version()`
  and channel. If SQLite ≠ 3.53.4, stop: section 5 must be re-cited first.
- **W1 binding positive:** a standalone child and a directly launched
  `serve --stdio` bind R with `XDG_DATA_HOME` unset and set to an absolute path.
- **W2 binding negative (each unavailable):** service mode; default foreground
  mode; `OPENCODE_DB` set; `XDG_DATA_HOME` relative or through a symlink;
  modified executable; R replaced while the host runs (no live lock on the new
  inode); a sidecar replaced between check and close; `R-journal` present.
- **W3 effects:** across 1,000 checks while a second host writes: this
  process's `/proc/locks` entries for R and R-shm are unchanged before and after
  each check; no `-shm` descriptor is opened by Loom; descriptor count is
  stable; with writers paused, R and R-wal bytes are unchanged and R-wal is
  never removed or created by Loom; no new file appears in the data directory;
  `integrity_check` of a copy taken after all hosts stop is `ok`.
- **W4 genuine workspace row:** an SDK-embedded 2.5.1 host with a stub workspace
  provider, writing the same database, places Sessions at the owner's directory.
- **W5 consistency, both directions:** a test-only pause between `N` and
  acquisition, and between acquisition and release. Every row of the section 6
  table, including removal from a workspace, behaves as stated in both
  columns, and each following fresh read shows the later state.
- **W6 coverage:** every route row of section 7, including catalog unavailable
  versus empty, statistics unavailable, and the unchanged O2 and O3 behavior.
- **W7 schema and contradiction:** missing pinned migration, newer migration,
  changed column type, older `time_updated` → unavailable. A database upgraded
  from 2.4.2 is accepted.
- **W8 cost and retention:** per-check synchronous time (median, 95th
  percentile, maximum) at 1k/10k/50k rows with a writer, and busy counts,
  reported. No Loom state, log or response contains fixture placement values.

**Component tests** (implementer): the path rule and envelope; descriptor and
`/proc/locks` parsing through a test-only reader; every section 4–7 case on
real synthetic WAL files; a static test that the module's SQL is exactly
section 4.

**If a premise fails** (W0 version, W3 effects): stop and return to the
architect. There is no automatic switch to another mechanism.

**Reconsider if** OpenCode exposes placement or the resolved database path to
plugins, O1 is decided, the schema or naming changes, or W8 cost is material.

## Changes to authoritative documents

ADR-003, ADR-004 and ADR-007 carry pointer notes to this decision (first
revision). When ADR-009 integrates (branch
`arch/adr-009-family-d-investigation-e3d57090`, `6207e92`), replace its row
"Reading the native database directly — Excluded by the brief and by ADR-004"
with a pointer here (dashboard admission only), and record that Family D's
indexing and release are unchanged.
