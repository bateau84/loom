---
type: Architectural Decision
title: ADR-011 — Check a Session's workspace placement in the serving host's own database before the local site admits it
description: "Dashboard admission adds one read-only SQLite snapshot of five session_v2 columns from the exact database path a stock OpenCode 2.5.1 server resolves (stdio with the default path, or stdio or service with an absolute OPENCODE_DB), verified as held by a live WAL connection; source-cited descriptor lifecycles with enforced no-write and no-delete controls and a lock-ordering invariant against sidecar creation; placement judged at snapshot acquisition; fail closed elsewhere; per-route coverage and open owner questions."
tags: [architecture, history, dashboard, sessions, admission, sqlite, opencode]
timestamp: 2026-12-18T00:00:00Z
---

**Status:** Proposed, third revision. The second revision (`f9c8983`)
answered Critic QA `913b24a9` (concern `54a562c8`), which failed the first
(`6080d18`). This revision corrects section 5 after reviewer concern
`d735cc88` (prerequisite result `a2a0cf90`: W0 and W1 observed, W2 partial) and
adds service mode with an absolute `OPENCODE_DB`. Fourth revision corrects it
after Critic QA `d17a451a` (concern `0b233678`): the `fileControl` buffer size,
the W2 replacement claim, the scope of the timestamp check, and explicit
premises, finalization and a stop gate. (At that revision nothing was
implemented or qualified. The present stage is "Stage of the code" below, and the
evidence recorded so far is "Evidence to date"; nothing is activated.)
Critic QA `d17a451a` reviewed stdio with the default path (P1)
only; service mode and P2 remain unreviewed. A fifth clarification settles the P1 reader
contract points raised with candidate `923bf6d` (concern `f8ac8bf0`): where
the version check runs, the complete SQL allowlist and environment list, the
post-close proof, the complete latch set and the lock-table device rule. A later
clarification (concern `a8499a18`) states what `close(true)` does in the
pinned Bun, adds a release check after close, and splits the W3.8 fault cases
so that a real unfinalized-statement cleanup is proven separately from a
simulated close refusal. A further clarification (run `2589f91f`, concerns
`d4c6ca20` and `ce154c42`) separates the database-descriptor gate from a
whole-process gate in quiet windows, adds a stable two-host baseline and run
order, defines the normal stdio stop, latches when release cannot be
verified, and states how W3.8(b) keeps its transaction open. The latest
(runs `74fcecd9`, `8e6f5ddd`) separates the required normal-stop outcome
from the launch driver and adds a standalone driver that needs no runner
credential. The W2 and W7 confirmation now names an evidence class per case,
with rules for real SQLite fixtures built from scratch. W6 now separates
natural from controlled evidence and maps each route branch to its
evidence, and W2 records the observed service refusal (`unsupported-launch`). Loom Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5`, based on `397a8bf`. Authority:
operator decision `47e370ca` ("Read from the database. eventual-consistent is
acceptable in this scenario"). Governing findings: workspace gap `dbf8781c`,
Q-D1 `c0479b65`, OpenCode 2.6.0 comparison `f85654ad`, Titles B `63fb2495`.
**Owner questions are settled; qualification evidence is still pending.** O1 to
O4 are decided (record `1b97b43a`; see "Open owner questions"). Those decisions
are permissions and rulings, not test results. What is still outstanding before
any activation is the test evidence listed under "Still unproven or open", and
the separate activation decision, which this document does not make.
Implementation may be specified against this revision; nothing may rely on the
first revision's basename binding or helper fallback.

**Stage of the code (release candidate; not activated).** The reader
candidate (`1d199c5`, section 4 reader), the route composition below, the
page-scoped catalog title and unavailable-empty-scan correction (`7862b53`;
review `0460f095`, pass for that isolated run only), the K1–K12 real-SQLite
fixture cases (`5390aaf`, `a281948`; fixture qualification `ddb7ae69`, pass for
`tests/placement-reader-wal-fixture-native.test.ts` only) and a test-only
isolation of global configuration in the failed-startup tests (`9de4bc8`) are
composed on the release-candidate branch `rc/startup-test-adr011-e3d57090`.
Earlier work branches were `w3-placement-reader-candidate-e3d57090` (reader) and
`w6w7-route-composition-e3d57090`. This is a candidate, not a released or
activated build, and this document makes no promise that it will be activated;
that is a separate decision. The route composition was tested against fake
readers and fake verdicts; the reader was qualified in isolation on the stock
2.5.1 host (see "Evidence to date"). The route cells of W6 are each recorded in their stated class
(see "Evidence to date"), with no overall W6 verdict, and route-level retention
and cost are not shown (W8). The code
implements P1 only (section 1): there is no service-mode, P2 or override variant.

**Amendment (ADR-012; implemented in the local candidate, not released).** [ADR-012](adr-012-opencode-host-compatibility-profiles.md)
replaces the single executable digest and the single 2.5.1 pin with
exact per-version profiles, each listing reviewed builds by executable digest,
so that 2.5.1 and 2.6.1 (dashboard only) can both be supported and no
installation path, name, launcher or `PATH` order matters. It changes section 1
item 2, the channel input of section 2 (now the verified build's channel), the
inventory of section 4 step 4 and the inputs of section 8; the section 3 proof
and every guarantee, latch and route rule here are unchanged. ADR-012 is
implemented in the local candidate (runtime commit `f37733f`), which is not
published, installed or activated. The text below describes the **published
baseline** `449df227` (one 2.5.1 digest, one qualified version) wherever it
speaks of "the digest", "the single pin" or "the qualified host", and the
guarantees, latches and route rules, which the candidate keeps. Where a passage
carries an "ADR-012" note, the note states the candidate's behaviour. The
evidence recorded here was gathered on the 2.5.1 host under the baseline; it is
not evidence for the 2.6.1 profile, whose own results are in the
[2.6.1 record](../qualification/opencode-2.6.1.md).

**Amendment (ADR-018; proposed, not implemented).** [ADR-018](adr-018-opencode-host-data-contract-compatibility.md)
replaces ADR-012's profiles for this reader. Section 1 item 2 (the
executable digest) is removed and replaced by a setup check that no
mapped executable file other than the running executable contains SQLite
(ARS-026 E17); item 3 accepts SQLite 3.53.4 or later within SQLite 3;
item 4 requires exactly one `--stdio` and no `--service` and compares
nothing else; section 2's file name is whichever of `opencode.db` and
`opencode-<sanitized ctx.app.channel>.db` passes section 3 at setup
(exactly one must); section 3 also runs once at setup; section 4 step 4
checks only that the `migration` table is readable (at most 1,000 string
IDs), and the snapshot adds the D-1 guards (a `workspace` table with `id`;
no other `session_v2` column named like `workspace` or `placement`);
section 8 adds `/proc/self/maps` and `pragma_table_info('workspace')` and
no longer reads `/proc/self/exe`. The section 3 proof itself, sections
4–7, the latches and every guarantee are unchanged. Exact elements, reason codes
and the reported status are in
[ARS-026](../spec/ars-026-opencode-host-data-contract-and-compatibility-status.md).

**Amendment (ARD-022; proposed, not implemented).**
The user extended D-1 to every directory and project in the verified
database (Loom answer `6b6d333d`; BR-011 at `136370cd`). For dashboard
routes:

- Section 6 item 2 compares each row's `project_id` with **its own** native
  record's project, not the owner's. Directory equality (exact string),
  `typeof(workspace_id) = 'null'`, the update-time check, the binding
  contradiction and the unplaced owner are unchanged. No `realpath` is
  taken. The F2 and after-close decisions still share one function (R8).
- The predicate answers `readable-here` (eligible, and `sessionIsLocal` held
  before the snapshot: exactly today's admission), `eligible-elsewhere`
  (eligible, not `sessionIsLocal`) or `refused`. The rail and select list
  both admitted kinds, and every admitted read is issued with its scope
  (ARS-024). Section 7's reading routes keep today's admission: only a
  `readable-here` Session's records are read. An `eligible-elsewhere`
  Session gets today's refused outcome for a reference issued while it was
  readable, and otherwise `changed` or ARS-025's `history-unavailable` body.
- Native tool paths (questions, delivery, reminders, recording) keep
  `sessionIsLocal`.
- Section 4 step 6 and section 8 gain one column on the row statement,
  computed inside SQLite:
  `CASE WHEN metadata IS NULL THEN 0 WHEN typeof(metadata)='text' AND json_valid(metadata) THEN json_type(metadata,'$."$opencode_experimental_cwd"') IS NOT NULL ELSE NULL END`.
  It is used only for grouping and never refuses a row. When
  `pragma_table_info('session_v2')` does not declare `metadata` as `TEXT`,
  the existing statement runs instead.

**Amendment (ADR-015; proposed, not implemented).**
[ADR-015](adr-015-reported-dispatch-recipient-from-persisted-subagent-part.md)
realizes operator grant `9d6784a9` (Dispatch A). It adds one reader
operation, `recipients` (ADR-015 Part B), specified in
[ARS-023](../spec/ars-023-persisted-subagent-reported-recipient-lookup.md).

**How `recipients` runs.**
- Each **batch** of at most 50 keys is one snapshot under this document's
  per-read order, sections 3 to 5, finalization and latches, unchanged.
- Between section 4 steps 5 and 7, a batch runs three schema guard
  statements and one fixed lookup statement. They read `session_part` and
  the `session_v2` columns `id`, `parent_id` and `fork_session_id`.
- An answer may take ⌈N / 50⌉ snapshots, yielding between them.
- Loom receives only integers and, for unique keys only, the ID of an
  existing non-fork child Session of the caller.

`slug` and `time_created` are never read by `recipients`. They are read
only by ADR-014's separate fingerprint statement, under its own capability
and amendment.

**Virtual tables.** The only ones used are the built-in
`pragma_table_info` and `pragma_index_info`, from the same `pragma.c` module
that section 4's finalization argument already covers. No table-valued
function is used.

**Compound latches.** A latch raised during a `recipients` batch latches
this shared reader for every route. The dispatch lookup is optional, but its
host-safety failures are not.

Sections 7 and 8 below carry the changes. Placement admission itself is
unchanged.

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
derives it, for stock launch modes and configurations whose inputs the pinned
source fixes (section 2). The process is then required to hold a live
SQLite WAL connection on that exact file (section 3). Lock and write behavior
rests on cited SQLite source, not on test samples (section 5).

Native reads still list the catalog, check real paths and supply titles
(ADR-004, ADR-010). The database adds only placement.

**Price.** Support is narrow: Linux, the stock 2.5.1 binary, an owner that is
not itself in a workspace, and either `serve --stdio` (which OpenCode itself
uses for `--standalone`) with the default path (P1), or, as designed here,
`serve --stdio` or `serve --service` with an absolute `OPENCODE_DB` (P2). **The
release candidate implements P1 only**; P2 is designed but not implemented, so
the candidate refuses every service launch. The background service with its
default path is **outside** (O1). Everywhere else the site is unavailable.
Loom depends on OpenCode's private schema per version.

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
| G. Read `/proc/self/environ` for the launch environment | Rejected: in stdio mode it still contains `OPENCODE_PASSWORD`, which the host removes only from `process.env` (`packages/cli/src/server-process.ts:87–90`), and in service mode it can hold `OPENCODE_SERVER_PASSWORD` (not removed there). Reading it is a credential read. |
| H. Read the service configuration's `env` | Rejected without an owner decision: the same file holds the service password (O1). |

## The contract

### 1. Supported envelope

Checked at owner setup, and parts 1–3 again before every snapshot. Any miss
makes placement **unavailable** (section 7).

1. `process.platform === "linux"`.
2. **Stock artifact.** SHA-256 of `/proc/self/exe` equals a qualified stock
   2.5.1 Linux artifact: initially `68a16c6e3c1ee6d1872bfdc8d5f42aeedfed863cfff3fc4a69e895678d9e025b`
   (Q-D1). Computed once per owner lifetime by streaming read, before the first
   check. This fixes the resolution code (OpenCode `d98c6c18`, tag v2.5.1),
   `OPENCODE_CHANNEL`, and the embedded Bun and SQLite. *ADR-012 (implemented in the local candidate)
   replaces the single digest with the reviewed builds of the profile for the
   exact reported host version; the digest is still of `/proc/self/exe`, so
   location, name and launcher do not matter.*
3. **Embedded engine.** `SELECT sqlite_version()` equals the version whose
   source section 5 cites. It runs on a **separate in-process `bun:sqlite`
   `:memory:` connection** (no file opened), never on the placement
   connection, **once, at owner setup**, after items 1–2 and 4–6 and before
   any read. It is not repeated per read, because a per-read probe would open a
   connection before the section 3 proof (see "Per-read order", section 4). A
   failure latches. This is authoritative for the placement
   connection: on Linux, Bun links one SQLite amalgamation statically for every
   connection in the process (Bun `bun-v1.4.4` `scripts/build/config.ts:1051–1056`),
   and `Database.setCustomSQLite` cannot load another library there (it returns
   `false` without `LAZY_LOAD_SQLITE`, `src/jsc/bindings/sqlite/JSSQLStatement.cpp:1142–1168`
   at `38afee6c`). The required version is `3.53.4`, the amalgamation in Bun
   `bun-v1.4.4` (`src/jsc/bindings/sqlite/sqlite3.c`), the version
   `package.json` pins at `d98c6c18` (`packageManager: bun@1.4.4`). Q-W1 W0
   observed the artifact's build metadata report Bun 1.4.4 and SQLite 3.53.4
   (`a2a0cf90`); the Loom reader's own executed check was observed in the combined
   W3 run (`0f574c37`): it ran native in-memory `sqlite_version()` in the host
   process and read 3.53.4. Any other version requires re-reading the cited
   functions at that tag before reliance.
4. **Launch mode.** `/proc/self/cmdline` after the executable is `serve`
   followed by exactly one of `--stdio` or `--service`, optionally
   `--port <digits>` and `--hostname <value>`, and nothing else
   (`packages/cli/src/commands/handlers/serve.ts:9–11`). OpenCode starts the
   stdio form for `--standalone` (`packages/cli/src/services/standalone.ts:18–20`)
   and the service form for its background service
   (`packages/cli/src/services/service-config.ts:156`). The default foreground
   mode and every other command are unsupported.
5. **Configuration**, in `process.env` captured at owner setup (after the
   host's line 80 merge, section 2). `OPENCODE_TEST_HOME` unset. Then one of:
   - **P1, default path (stdio only):** `OPENCODE_DB` and
     `OPENCODE_DISABLE_CHANNEL_DB` unset; `XDG_DATA_HOME` unset or absolute.
   - **P2, absolute override (stdio or service):** `OPENCODE_DB` is an
     absolute path other than `:memory:`.
   Service mode with P1, and any relative `OPENCODE_DB`, are unsupported (O1).
6. The owner is unplaced: `ctx.location.workspaceID === undefined`.

### 2. The exact host-resolved path

*ADR-012 (implemented in the local candidate) keeps this derivation exactly, taking the channel from the
matched reviewed build (which must equal `ctx.app.channel`) and applying the
host's full channel rule (`database-path.ts:4–13`: the five release channels,
including `beta`, give `opencode.db`). Overrides stay refused.*

In stdio and service mode the host resolves the database once, at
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

**Service mode with P2.** At line 80 the host copies the service
configuration's `env` (minus `XDG_STATE_HOME`) into `process.env`, then line 115
reads `OPENCODE_DB` from that same object. The plugin runs later in the same
process and reads the same object, so it sees the value the host used, whether
it came from the launch environment or the configuration, without reading the
configuration. `path.resolve(data, absolute)` returns the absolute path, so the
data directory, which the host fixed at module load from the *pre-merge*
environment, does not matter. This is why P1 is not offered in service mode: the
data directory could come from a pre-merge `XDG_DATA_HOME` or `HOME` that the
merge has since overwritten, and no permitted source shows the pre-merge value.

Loom computes **R** with the same rule from the same process's `os.homedir()` and
the captured variables (under P2, R is `OPENCODE_DB` itself). R must be canonical: `realpath(dirname(R)) === dirname(R)`.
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
   `/proc/locks` prints the device as hexadecimal `major:minor` of the inode's
   superblock (`i_sb->s_dev`; Linux `fs/locks.c:2981–2983` on the current
   mainline, the running kernel's source not separately pinned). It must equal
   the `st_dev` from `stat`. Where the two differ (for example btrfs
   subvolumes or overlay filesystems) the check is unavailable; the supported
   envelope is a local filesystem where they agree, observed for ext4 in W1.

With no Loom connection open, these locks belong to another SQLite connection in
this process. That connection has R open in WAL mode and has mapped its shared
memory. In WAL mode a connection keeps its database `SHARED` lock until it
closes (`src/pager.c:1863–1875` ends a read without unlocking the database).
This is the premise section 5 depends on, checked rather than assumed.

**Residual, stated.** If R were renamed or replaced after the host opened it,
and another in-process SQLite connection held the new file at R in WAL mode, the
check would pass against a file the host does not use. The ordinary case
(replacement without such a connection) is expected to be refused, because no
live lock exists on the new inode, but that refusal has **not been exercised**:
the prerequisite run (`a2a0cf90`) performed no replacement and had no Loom
candidate. W2 must show it. The combined case is not defended (section 2 trust
model).

### 4. One placement snapshot

**Per-read order.** (1) Gate: not disposed, not latched, lifetime live. (2)
Section 3 proof. (3) Only then open the placement connection and run steps
1–8. A read that stops at (1) or (2) creates no SQLite connection of any kind
and opens no file descriptor; that is what "opens nothing" means in W3.7. The
engine probe of section 1 item 3 belongs to owner setup, not to a read.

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
2. Before any statement, set and confirm persistent WAL on Loom's own file
   handle. Bun rejects a typed-array argument shorter than 8 bytes before calling
   SQLite (Bun `38afee6c` = `bun-v1.4.4`,
   `src/jsc/bindings/sqlite/JSSQLStatement.cpp:1936–1939`), returns other
   status codes as a number and throws only on `SQLITE_ERROR` (`:1960–1970`).
   SQLite reads and writes the first `int` of the buffer (`unixModeBit`,
   `src/os_unix.c:4118–4126,4183–4184`). So:
   - `set = new Int32Array([1, 0])`; `db.fileControl(constants.SQLITE_FCNTL_PERSIST_WAL, set)`
     must return `0` (`SQLITE_OK`);
   - `query = new Int32Array([-1, 0])`; the same call with `query` must return
     `0`, and then `query[0]` must equal `1`.
   Any throw, any non-zero return or any other value is unavailable.
   Then `PRAGMA query_only = 1`, `PRAGMA busy_timeout = 0`, `PRAGMA trusted_schema = 0`,
   and the read-only query `PRAGMA journal_size_limit`, which must return a
   negative number (SQLite's default `-1`; the Bun build does not change it,
   `scripts/build/deps/sqlite.ts`). Never set `journal_size_limit`, and never
   run `wal_checkpoint` or `wal_autocheckpoint`.
3. `BEGIN` (deferred: **no snapshot yet**).
4. `SELECT id FROM migration LIMIT 1001`. **This statement acquires the read
   snapshot**: its first database access runs `sqlite3PagerSharedLock` →
   `pagerBeginReadTransaction` → `sqlite3WalBeginReadTransaction`
   (`src/pager.c:5488–5491`), which fixes the WAL frame bound at that instant.
   Require ≤ 1,000 rows, every ID of the 2.5.1 inventory present (75 IDs of
   `packages/core/src/database/migration.gen.ts` at `d98c6c18`) and none sorting
   after its newest. Older unknown IDs are allowed (legacy seeding,
   `packages/core/src/database/migration.ts:82–124`). *Under ADR-012
   (implemented in the local candidate) the inventory and the step 5 columns come from the profile of
   the reported host version.*
5. `SELECT name, type, pk FROM pragma_table_info('session_v2')`: `id` `TEXT` primary
   key; `project_id`, `workspace_id`, `directory` `TEXT`; `time_updated` `INTEGER`.
6. `SELECT id, project_id, typeof(workspace_id), directory, time_updated FROM session_v2 WHERE id IN (…)`,
   at most 50 IDs from the native reading.
7. `PRAGMA journal_mode` must return `wal`.
8. `COMMIT`. After the connection is closed (finalization below), repeat the
   **whole** section 3 proof in the same turn: identities, descriptors and lock
   rows. The host process's lock rows on R and R-shm must equal those sampled
   before the open. A lost or changed lock row is unavailable **and latches**
   (it would mean the premise that Loom leaves host locks intact failed).
   **Release check:** the number of `/proc/self/fd` entries whose identity is
   R-wal, and the number whose identity is R-shm, must equal the counts sampled
   before the open. Only Loom's code runs during the synchronous turn, so an
   extra entry is Loom's connection still holding the WAL; that is unavailable
   **and latches** with its own reason code (`close-residue`). **Release
   unverifiable** also latches, with its own reason code
   (`release-unverifiable`): `/proc/self/fd` cannot be read after the close,
   or either count is lower than before the open. A lower count cannot happen
   under the premises (the host's own connection cannot close during Loom's
   turn), and an unreadable table hides a possible residue. Neither may be
   left to the next read: its pre-open sample would then include a leaked
   descriptor as baseline and pass. So every read ends either with release
   verified or with the source latched. Any other difference (identity,
   descriptor, `R-journal` present) is unavailable without a latch, and the
   next read's section 3 decides again.

`SQLITE_BUSY` or any error is unavailable. No retry and no busy wait on the
host's thread.

**Deterministic finalization, including every error path.** Statements are
created with `db.prepare` (not the cached `db.query`), and every one is
finalized in a `finally`. If a transaction is open, `ROLLBACK` runs in that
`finally` (a read transaction holds nothing to undo). The connection is then
closed with `db.close(true)`, which finalizes and closes now rather than
deferring to finalizers (Loom already relies on this, `src/plugin.ts`
dispose, `src/plugin.ts:2574` at `397a8bf`).

**What `close(true)` does at the pin** (Bun `38afee6c` = `bun-v1.4.4`). The
argument is passed to the native close as `force` (`src/js/bun/sqlite.ts:504–509`;
`src/jsc/bindings/sqlite/JSSQLStatement.cpp:1675–1688`). The forced close
(`JSSQLStatement.cpp:2680–2707`) first finalizes **every statement Bun tracks
for the connection**, including any the reader failed to finalize, then calls
`sqlite3_close`. If that returns `SQLITE_BUSY`, Bun calls `sqlite3_close_v2`
and reports `SQLITE_OK`. It clears its handle before returning and throws only
for another code; `sqlite3_close` returns only `SQLITE_OK`, `SQLITE_BUSY` or,
for an invalid handle, `SQLITE_MISUSE` (`src/main.c:1266–1300`). Consequences:
- An unfinalized reader statement does **not** make the close fail. Bun
  finalizes it, the close succeeds, and nothing latches. This is expected.
- A connection SQLite still finds busy after Bun's finalization (a statement
  Bun does not track, or an unfinished backup) becomes a "zombie": Bun reports
  success, but SQLite keeps the connection, its descriptors and its locks
  until it drains (`src/main.c:1319–1320,1375–1383`). The return value cannot
  show this. The reader creates none of those: only `db.prepare` statements
  (all tracked), no `db.run` or `db.exec`, no user functions, no backup, and
  its only virtual table, the built-in `pragma_table_info`, finalizes its
  internal statement when its cursor closes (`src/pragma.c:2939–2953`), which
  happens when Bun finalizes the outer statement. So no zombie is expected;
  the release check of step 8 detects one if it happens. All of this happens before the synchronous turn ends. If finalize,
rollback or close throws, the result is unavailable and the placement source
is **latched unavailable for the rest of the owner's lifetime**: no further
connection is opened, because an unclosed connection may still hold locks and
descriptors. A fixed reason code is reported.

**The latch is not the cleanup.** The latch governs future opens; it does not
release this connection. The reader tracks every statement it prepared. If
`close(true)` throws, it finalizes every tracked statement and calls
`close(true)` once more, in the same turn, and the source latches (reason: close
failed). At the pin this second call is a no-op if the native close had already
run, because Bun clears its handle first (`JSSQLStatement.cpp:1678,2705`); it is
the real release only if the throw happened before the native close ran. So
neither call's return value is evidence of release. **Release is decided only
by the step 8 release check and lock comparison**, and in W3 by the external
observation. A connection still holding R-wal or R-shm after this (reason
`close-residue`) keeps its descriptors and its share of the `SHARED` count, so
the host's own shutdown can no longer checkpoint or remove its WAL. That
outcome latches and fails W3; the latch prevents more such connections but does
not undo this one.

**Complete latch set.** The source latches, for the owner's lifetime, on:
a finalize, rollback or close call that throws; a lost or changed host lock
row after close, a `close-residue` or a `release-unverifiable` (step 8); and
the engine-contract failures, which are properties of the
linked library and cannot recover by retrying: wrong `sqlite_version()`, a
`fileControl` call returning non-zero or throwing, a read-back other than `1`,
and a non-negative `journal_size_limit`. The `fileControl` checks run before
any statement, so the pager has not taken a lock or opened the WAL when they
fail (it does so on its first shared lock, `src/pager.c:5318–5482`). Everything
else (envelope, binding, busy, schema, migration inventory, journal mode,
timestamp contradiction, identity after close) is unavailable for that read
only. Owner dispose sets the state to disposed, which is also final.

**Stop gate.** A snapshot starts only if the owner's lifetime is not aborted
and section 3 passes in the same turn. When the owner is disposed, it latches
the source unavailable before anything else. Because each snapshot is one
synchronous turn on the thread the host uses for its database, a snapshot that
has started finishes, closed, before the host can close its own connection or
the owner can be disposed. A check attempted while the host is stopping fails
section 3 and opens nothing.

### 5. Effects on the host's files (source: SQLite 3.53.4)

The second revision said both Loom descriptors are deferred on close. That was
wrong for the WAL (concern `d735cc88`). The corrected account follows, and each
excluded effect is either **enforced** (a mechanism makes it impossible on
Loom's connection) or **excluded by a source invariant** (it would require a
step that cannot happen while the host holds its lock). Sampled evidence (Q-W1)
confirms these on the artifact; it does not replace them.

**Descriptor lifecycles.**

| File | Open | Close | Lock consequence |
| --- | --- | --- | --- |
| `R` (main) | `O_RDONLY` (`readonly: true`; `src/os_unix.c:6665`). First reuses a deferred descriptor of the same inode and the same read-only flag (`findReusableFd`, `:6369–6414`, main database only, `:6629–6631`). | While the inode has locks held in this process, the descriptor is **deferred**, not closed, because closing any descriptor of an inode drops all of the process's POSIX locks on it (`:1246–1255`, `:2357–2364`). It is closed after the last lock clears, that is after the host's own connection closes. | None. At most one deferred read-only descriptor accumulates, because each later open reuses it. |
| `R-wal` | `O_RDWR\|O_CREAT` (`src/wal.c:1725`; `src/os_unix.c:6666–6667`), only after the file is found to exist (`src/pager.c:3392–3407`). Opened with no-lock methods: every non-main file is `UNIXFILE_NOLOCK` (`src/os_unix.c:6775–6776`). | Closed **immediately** with `close()` (`nolockClose`, `:2410`; `src/wal.c:2560`). | None. SQLite never places a POSIX lock on the WAL file (WAL locks live in `-shm`), so the process holds no lock there to lose. W1 observed no WAL lock row for the host (`a2a0cf90`). |
| `R-shm` | **Not opened.** The wal-index node for the database inode already exists, owned by the host's connection, and is reused (`src/os_unix.c:4971–4973`); section 3's lock on byte 128 shows it exists. | Loom's mapping reference is dropped; the node stays with the host. | None. |

**Allowed coordination** (every SQLite reader does this; it changes no database
or WAL byte):

- Lock counting in the process-wide inode table (`src/os_unix.c:1527–1586`).
  Loom's `SHARED` raises and lowers an in-process count; the OS lock changes
  only when the count reaches zero (`:2240–2250`), which cannot happen while
  the host holds `SHARED`.
- Short WAL read-slot locks in `-shm`, and writes into the mapped `-shm`
  wal-index: a read mark (`src/wal.c:3190–3199`) and, only if the wal-index
  header is invalid, its rebuild from the WAL. These change shared memory, not
  the database or the WAL.

**Excluded effects:**

| Effect | How it is excluded |
| --- | --- |
| Any write to `R` | **Enforced by the OS.** Loom's main descriptor is `O_RDONLY`, including a reused one (flags must match, `src/os_unix.c:6402–6403`); a write through it fails. |
| Write transaction (WAL frames) | **Enforced by SQLite:** read-only open and `query_only`; SQLite writes WAL frames only when committing a write transaction. |
| WAL or `-shm` deletion, or WAL truncation, on Loom's close | **Enforced by `SQLITE_FCNTL_PERSIST_WAL = 1`** on Loom's handle, confirmed by `SQLITE_OK` and a read-back of `1` through an 8-byte buffer (section 4 step 2): `sqlite3WalClose` then never deletes the WAL or `-shm`, and truncates only if `journal_size_limit` ≥ 0, which Loom never sets and checks is negative (`src/wal.c:2538–2563`). `PERSIST_WAL` does not stop a checkpoint; that is the next two rows. Independently, the close-time checkpoint needs an `EXCLUSIVE` lock (`:2528–2530`), refused at once while another connection in the process holds `SHARED` (`src/os_unix.c:2030–2033`). |
| Checkpoint writing the database | Needs that `EXCLUSIVE` lock; if it were ever granted, its writes to `R` go through the `O_RDONLY` descriptor and fail. Loom issues no checkpoint statement. |
| WAL deletion at open | Happens only when the database has zero pages (`src/pager.c:3401–3402`). `R` must have non-zero size (section 3); an initialized SQLite database never becomes empty. |
| Hot-journal rollback | A read-only connection returns `SQLITE_READONLY_ROLLBACK` instead of rolling back (`src/pager.c:5333–5336`); `R-journal` must also be absent. |
| `-wal` creation | **Excluded by a source invariant, not by a flag.** No SQLite or Bun API opens the WAL without `O_CREAT`. Loom's connection takes `SHARED` on `R` (`src/pager.c:5318`) *before* it tests that the WAL exists and opens it (`:5482`). From that moment the process holds an OS `SHARED` lock. A conforming SQLite connection deletes a WAL only after taking `EXCLUSIVE` (`src/wal.c:2528–2546,2561–2563`), which that lock prevents in every process on the host. So once the existence test passes, the WAL cannot disappear before the open, and `O_CREAT` has nothing to create. Only a non-SQLite actor unlinking a live WAL could make it create a file. That act already corrupts the host's database (SQLite, "How To Corrupt An SQLite Database File", deleting or renaming files in use) and is outside the supported lifecycle. The post-close identity check would detect the result; it does not prevent it. |
| `-shm` creation | Not opened (table above). If the node were missing, the `-shm` file still cannot have been deleted, for the same `EXCLUSIVE` reason (`src/wal.c:2559`), so `O_CREAT` would again have nothing to create. |

**Premises that remain (W3 confirms them on the artifact).**

1. **Shared lock held.** The host keeps its connection open with `SHARED` held
   for its whole life (section 3, checked before each snapshot). Because the
   host's `bun:sqlite` calls and Loom's snapshot run on the same JavaScript
   thread, the host cannot close its connection during Loom's synchronous turn.
   This is what makes the close-time `EXCLUSIVE` attempt fail.
2. **Negative journal size limit.** `PERSIST_WAL` stops deletion, not a
   checkpoint; with it set, SQLite truncates the WAL on close only if
   `journal_size_limit` ≥ 0 (`src/wal.c:2547–2555`). Loom never sets it and
   checks it is negative (section 4 step 2).
3. **Initialized, stable database.** `R` is a non-empty, initialized stock
   database in WAL mode, not being replaced (section 3).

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

**What the timestamp check does not claim.** It is a consistency check that the
snapshot and `N` read the same database; the admission claim is about
**placement** at acquisition only. The title is still `N`'s, under ADR-010's
rule that a title comes from the native record that admitted the Session; a
rename committed between `N` and acquisition is not reflected and is not
claimed. Nothing here makes titles, archive state or any other `N` field
current as of the snapshot.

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
| Catalog page (`src/session-catalog.ts` `page`) | Every row `isLocal` passed, one snapshot per native page | **Whole request unavailable**, so the page shows **Catalog unavailable**. Rows already scanned are dropped. | Row omitted. A page with zero admitted rows keeps today's empty wording, which stays distinct from unavailable. A native page with no `isLocal` row asks for no snapshot (the reader refuses a read of zero IDs), but still needs a source that can answer: an unbound, latched or disposed source makes the request unavailable, never an empty list. A row's title is from the record of the native page whose snapshot admitted it (ARS-022 section 4). |
| Catalog select (`select`) | The selected Session | Unavailable | Unavailable |
| Journal (`respond`) | Selected Session; on the first page, parent and child-list rows (batch). *ADR-015 Part A* (A0 and optional A1) adds no host statement. *ADR-015 Part B:* plus `recipients` batches of at most 50 keys for every provisional candidate pair of the selected Session (ARS-023 B1–B2) | Selected Session: admission failed, so ADR-007's occurrence-bound fallback (ADR-005 §B witnessed facts) or unavailable. Family: links omitted, as for any failed family read. *ADR-015:* an unavailable batch is an optional failure. On a first page with family links, the chain runs outcomes-only (notes, no links). On a later page it is a transient failure: interrupted, rows already shown kept, Retry in the same modes, no automatic restart. Precedence (ARS-023 B8, after ADR-013 rule 6) is: an established loss of the selected Session ends the chain even with any other failure; then a completed changed read restarts; then interruption. A latch raised during a batch latches the reader for every route (section 4). | Same as unavailable |
| Entry (`entry`) | Selected Session; the answer's question Session if different | Selected: unavailable (no fallback, as today). Question Session: not admitted, so no question link. | Same |
| Statistics (`statistics`, ARS-020) | Selected Session and child-list rows | **Unavailable**, not a smaller count | Child omitted from the count |
| Plan reporter links (`src/session-actions.ts` `plan`) | Each reporting Session, admitted before the block | Reporter not admitted, so no link for its tasks | Same |
| Actions list and Plan body for the selected handle (`list`, `plan`) | **None today:** released for any issued handle without fresh admission | Not checked (O2) | Not checked (O2) |
| Witness fallback and witness family links (ADR-005 §B) | None: facts this instance witnessed stay eligible where recorded (user rule `8ae14312`) | Unaffected (O3) | Unaffected |
| Cross-Session citations | Not linked (ADR-007) | — | — |

Handles are issued only for Sessions admitted under this rule, or under the
witness exception.

### 8. What is never read, kept or exposed

**SQL allowlist, complete.** On the placement connection: exactly the section
4 statements (the three `PRAGMA` settings and the read-only
`PRAGMA journal_size_limit` query of step 2, `BEGIN`, the three `SELECT`s,
`PRAGMA journal_mode`, `COMMIT`) and `ROLLBACK` in finalization. On the
separate `:memory:` connection: `SELECT sqlite_version()` only. Nothing else,
fixed strings, one prepare site. Data read: `migration.id`, the five
`session_v2` columns and `pragma_table_info('session_v2')`. No other table: in
particular none of `credential`, `env_secret`, `account`, `machine`,
permission, message or part.

*ADR-015 (proposed).* The `recipients` operation adds exactly ARS-023 R1–R4,
and nothing else:
- `pragma_table_info('session_part')`;
- `pragma_index_info('session_part_session_message_idx')`;
- the `session_v2` family-column check;
- the fixed lookup statement.

The lookup reads, inside the engine only:
- the `session_part` columns `session_id`, `message_id`, `ordinal`,
  `call_id` and `type`. `ordinal` is used only to group and to look up by
  the full key, and is never returned;
- `data`, examined whole only by `typeof`, a byte test for U+0000 and
  strict `json_valid(…, 1)`,
  inside `CASE` guards, and read only at the four JSON paths `$.id`,
  `$.name`, `$.state.status` and `$.state.metadata.sessionID`. A malformed,
  BLOB or JSON5 part, or one with a raw U+0000 byte, gives `NULL` for its own
  key and never an engine error
  (ARS-023 B4);
- the `session_v2` columns `id` (also by a byte test for U+0000), `parent_id`
  and `fork_session_id`.

Keys are bound as a fixed `VALUES` list of 50 parameter triples.

**Result columns:**
- an integer index;
- an integer count;
- a `session_v2` primary key or `NULL`. A returned key longer than 200
  code units, containing U+0000, or not exact (a lone surrogate or U+FFFD;
  ARS-023 B4), makes that key unbound, not the batch
  a `dispatch-result`.

The key is `NULL` in-engine unless exactly one part has the key. Every
other part field, every message row and all prompt and result content stay
unread by Loom code and unreturned. The
`message` table and the rest of the list above are still never read.

**Environment, complete.** Only these five are read, from `process.env` at
owner setup: `OPENCODE_DB`, `OPENCODE_DISABLE_CHANNEL_DB`,
`OPENCODE_TEST_HOME`, `XDG_DATA_HOME`, and `HOME` through `os.homedir()`
(which must be absolute). For P1 "unset" means absent: an empty
`OPENCODE_DB` is refused (the host's `??` would keep it,
`packages/cli/src/database-path.ts:6`), and an empty `XDG_DATA_HOME` is also
refused although the host treats it as unset (`packages/util/src/global-roots.ts:5`).
That second refusal is a deliberate fail-closed narrowing, not a guarantee
change. `/proc/self/environ` is never read. Nothing is persisted,
cached across reads, logged, returned or sent. Warnings carry a fixed reason
code, never a path, ID or handle. The offline recovery scanner
(`docs/user-docs/experiment-recovery.md`) is a separate case.
*ADR-012 (implemented in the local candidate) section 5 adds `ctx.app.version` and `ctx.app.channel`;
everything else read here is unchanged.*

## Open owner questions

All four questions below are now settled (record `1b97b43a`, the operator's
replies as relayed by the Action's General agent). The heading keeps its name
because other sections cite it. Each entry says what was decided; the test
evidence that still has to be collected is a separate matter, listed under
"Still unproven or open".

- **O1 — service mode with the default path (decided: choice (b)).** Static
  source settles service mode only when `OPENCODE_DB` is absolute (P2, section
  2). With the default path, the host fixed its data directory from the
  environment it was launched with, before merging the service configuration's
  `env`. The only sources of that earlier value are `/proc/self/environ` or the
  configuration itself, and both can hold credentials. The operator's choices
  were:
  (a) run the background service with an absolute `OPENCODE_DB`, set in its
  launch environment or in the service configuration's `env` (Loom reads
  neither file), for example the default file's own absolute path. **This
  needs P2, which is not implemented: the release candidate refuses every
  service launch** (observed for the default path, `6cfc7dbe`; the same launch
  check precedes the configuration check, so an absolute `OPENCODE_DB` is
  refused the same way). It is therefore not advice for the present candidate;
  it would be a later change;
  (b) use `opencode --standalone` with the default path; or
  (c) authorize reading only the `env` field of the service configuration,
  which is a credential-bearing file (a new design would follow).
  **Decision:** the operator chose (b), `opencode --standalone` (record
  `1b97b43a`: the intended test configuration is standalone). No service is
  enabled and no OpenCode configuration or service setting is changed or
  recommended; the dashboard stays unavailable under the default-path service,
  and (a) and (c) are not pursued.
- **O2 — existing ADR-006 rule.** The Actions list and Plan body for a handle
  already issued are released without a fresh admission
  (`src/session-actions.ts:103–160`), so placement is enforced at issuance only.
  A Session placed into a workspace later keeps its Actions and Plan visible
  until restart, exactly as a directory move does today. This decision does
  not change ADR-006. Requiring fresh admission there is an ADR-006 change.
  **Settled** (`1b97b43a`, by existing authority): ADR-006 stands. The Actions
  and Plan of a valid issued handle, each independently eligible, stay
  title-neutral; a reporter link created fresh still needs a current admission.
- **O3 — literal tension.** `47e370ca` says not to serve "when … admission is
  unknown". The ADR-005 §B witness fallback (user rule `8ae14312`) serves an
  instance's own witnessed facts when admission fails or is unavailable. Those
  facts were recorded at this unplaced owner's Location, so they are not
  foreign-workspace content. This decision keeps `8ae14312` unchanged. If the
  operator means otherwise, only that table row changes. **Settled**
  (`1b97b43a`, by existing authority): the only exception left when admission
  fails is the original-occurrence witness exception of ADR-005 and ADR-007
  (`8ae14312`): no title, no retained content and no new grant.
- **Conditional:** if Q-W1 W4 cannot use a genuine SDK host, a direct fixture
  write into the disposable database needs owner permission.
- **O4 — qualification driver (optional).** W3 can run with driver S
  (standalone CLI, no runner credential; W3 item 6). Driver D instead has the
  runner mint a one-time password for a disposable host and send one
  authenticated request to activate the project. It keeps runner-owned input
  and a simpler stop, but the qualification rules currently exclude a runner
  credential and direct API requests. Only the owner can allow that; without
  it, driver S is used. Neither choice changes a guarantee or a gate.
  **Settled** (`1b97b43a`): the operator authorized a single-use password
  solely for an isolated, disposable foreground refusal test. It is not
  permission for live credentials, installation or activation, and not general
  driver D authority; W3 stays on driver S. The permission is separate from
  the result: the foreground refusal was then observed (`e5235788`, "Evidence
  to date"). The service case needed no credential (`6cfc7dbe`).

## Implementation status (isolated route composition)

**Stage:** work first done on `w6w7-route-composition-e3d57090` (based on the
reader candidate `1d199c5` with this decision at `21e5de8`), now composed with the
later corrections listed under "Stage of the code" on the release-candidate
branch `rc/startup-test-adr011-e3d57090`. The reader
(`src/placement-reader.ts`, `src/placement-qualification.ts`) is byte-for-byte
unchanged from `1d199c5`, the code the isolated qualification records below
reviewed. Not activated. The composed routes have route-level evidence on a real
host for the cells of the W6 map (see "Evidence to date"), no overall W6 verdict.

**What this candidate supports.** Exactly P1 (section 1): Linux x86_64, the stock
2.5.1 executable (digest `68a16c6e…`), an owner that is not in a workspace, run
as `serve --stdio` (optionally `--port` and `--hostname`) with the default data
path and `OPENCODE_DB`, `OPENCODE_DISABLE_CHANNEL_DB` and `OPENCODE_TEST_HOME`
unset and `XDG_DATA_HOME` unset or absolute. Stock `opencode --standalone`
starts that child (`serve --stdio --port 0`); the W2 (2.6.0), W3, W4, W5, W7
and W8 runs below used it (Driver S). The background service is **not
supported**: with the default path the stock CLI's service was observed to be
refused as `unsupported-launch`; the launch check (`src/placement-reader.ts:482`)
precedes the configuration check, so the code refuses a service with an absolute
`OPENCODE_DB` the same way, which no run exercised. Also unsupported: any
`OPENCODE_DB` or other data-path override, any other executable (the stock 2.6.0
artifact was observed to be refused as `artifact`), another operating system or
architecture, and an owner inside a workspace. `--standalone` is supported in
the sense above and is not excluded. A default foreground `serve` (without
`--stdio`) is not supported: it was observed once to be refused as
`unsupported-launch` before any placement read (`e5235788`). Where the check is unsupported it is unavailable, as the route table
below says.

**What exists.** One new module, `src/dashboard-placement.ts`, and a required
`placement` dependency on the three route owners. A route cannot be built without
it, so there is no ungated dashboard.

| Part | Behavior |
| --- | --- |
| Section 6 judgement (`createPlacementCheck`) | For native records already admitted by `sessionIsLocal`, one synchronous snapshot per at most 50 Sessions, taken after those native reads. A Session is eligible only if its row has `typeof(workspace_id)` `null`, the owner's project (and the native record's), the native record's directory, and `time_updated` not older than the native update time. An absent row (deleted), a placed row, another project or another directory is a **refusal** of that Session only. |
| Contradiction | A row older than its native record makes the **whole** check unavailable, including rows it would have refused anyway. |
| Unknown | The source is not bound, the reader reports any reason, a snapshot returns a Session nobody asked about, a native record lacks a comparable fact (no integer update time, project or directory), or two records of one Session disagree: the whole check is **unavailable**. |
| Production source (`startPlacementAdmission`) | Binds `bindPlacementReader` for this process without delaying plugin setup; takes only the owner's project, workspace and lifetime. Until it binds, and for good when it does not (not Linux, owner in a workspace, not `serve --stdio` with the default path, other artifact), every check is unavailable. There is no service-mode, P2 or override variant. It is disposed first when the owner stops. |
| State | None. No cache, no stored row, ID, title or path, and no log other than the fixed reason codes of "What is never read, kept or exposed". |

| Route (section 7) | Composition |
| --- | --- |
| Catalog page | One snapshot per native page. Unavailable: the whole request is unavailable and rows already scanned are dropped. Refused rows are omitted; a page of refusals is the ordinary empty page, a different answer from unavailable. No placement read is made for rows the scope check refused, and none for a page with no row left to place; that page is still unavailable when the source is unbound, latched or disposed (`reader.state()`, which asks no host). |
| Catalog select, entry (selected Session), statistics (selected Session) | The Session passes the shared admission (`get`, `sessionIsLocal`, then its own snapshot). Refused and unavailable are the one unavailable answer. No fallback. |
| Journal | A refused or unavailable placement is a failed admission: the occurrence-bound fallback of ADR-007 (witnessed facts only, no title, no retained substitute) or the one unavailable answer. A parent is admitted like the Session; the children of the first page share one snapshot. A refused one is unlinked. An unavailable children snapshot unlinks the children and does not make the journal unavailable. |
| Statistics | The children share one snapshot. Refused: omitted from the count. Unavailable: the whole answer is unavailable, never a smaller count. |
| Entry, question Session | Admitted like any Session; refused or unavailable: no question link and the not-admitted bytes. |
| Plan reporter links | Each reporting Session passes the full admission, placement included; otherwise its tasks have no link. |
| Actions list and Plan body for an issued handle (O2) | Unchanged: released without a fresh admission and without asking the source. |
| Witness fallback and witness family links (O3) | Unchanged: placement is not asked for them. |

**Choices this ADR did not fix** (an implementer's reading; the architect may
overrule any of them without changing the guarantee):

1. A native record that cannot be compared (for example it has no integer
   `time.updated`) makes the check unavailable. Silently refusing it would show an
   empty list for Sessions that exist.
2. More than 50 Sessions in one request are read in several snapshots, each after
   the native reads. One unavailable snapshot makes the request unavailable.
3. The journal's parent and children, and the statistics' children, are separate
   snapshots from the Session's own admission.
4. The binding is started at setup and is unavailable until it settles, instead of
   delaying plugin setup by the executable hash.
5. The native record's update time is read as `time.updated`, the field existing
   code already reads. That it uses the same unit as the database column
   `time_updated` is assumed from section 6 and **unverified** against a host.

**Evidence to date.** The native runs below were isolated, synthetic and
sandboxed on the stock Linux 2.5.1 artifact (except the 2.4.2 and 2.6.0 hosts they
name). They exercised the reader candidate `1d199c5`, which is byte-identical in
`4e86c19a` and in this branch, against the decision text named in each record
(`21e5de8` or `813d7e9`, not this revision). Each record is an agent's reviewed
result, cited by its Loom record ID, not a fact Loom verified. Each pass is for
the stated case only and does not carry to another launch mode, artifact or
item.

| Item | Record | What is shown, and its boundary |
| --- | --- | --- |
| W2 service refusal | `6cfc7dbe` (reviewer, pass) | The stock CLI without `--standalone` started `serve --service` with the default path; the P1-only candidate refused it as `unsupported-launch` before any configuration check or read. That case only. Item 5's service P1-versus-P2 rule is unreachable until P2 exists. The service was stopped by the stock `service stop`; that is not a W3.6 normal stop. |
| W2 unqualified executable | `b33753fc` (reviewer, pass) | The stock 2.6.0 artifact (digest `ec9508cf…`) started with `--standalone` (detached `serve --stdio --port 0`) loaded the plugin; the candidate refused it as `artifact` and made no read. That case only. |
| W2 default foreground | `e5235788` (reviewer, pass) | Refusal case only. One foreground `serve --hostname 127.0.0.1 --port 4096` on the stock 2.5.1 artifact was activated by the stock `models --server` client, using the one-case disposable credential that O4 authorized (supplied through the child's environment, not printed). The candidate in the same process refused it as `unsupported-launch` before any configuration, hash or engine check and made no placement read; SIGTERM ended it with the normal exit 143 and the disposal marker. This shows the P1-only candidate refuses a foreground launch. It is not a supported mode, not general driver D authority, and not the service observation counted twice. |
| W3 effects (W3.0–W3.8) | `0f574c37` (reviewer, pass) | Combined result for the exact reader on stock 2.5.1, Driver S only (the `--standalone` CLI and its `serve --stdio` child). It includes the reader's own in-host `sqlite_version()` reading of 3.53.4. It rests on the original observations plus one separately authorized supplemental bracket that closed the stopping-read descriptor gap (`55f23172`). It is **not** one continuous run, not product wiring, not the full Q-W1 result and not approval to activate. |
| W4 genuine workspace row | `c8768b9a` (reviewer, pass for W4) | An SDK-embedded 2.5.1 fixture host with a stub workspace provider wrote the same default database; the candidate's snapshot showed the placed Session's workspace as text and the default Session's as null, with the stock plugin's own native record omitting the workspace. The admission verdict there is a test-only oracle, not the product route. |
| W5 consistency | `c8768b9a`, then `5925cdb2` (reviewer, pass) | The first run proved only default-to-placed with commit before acquisition and stopped on a fixture no-outbound guard (concern `9a2d0859`). After the fixture was corrected, `5925cdb2` observed the 11 remaining cases (22 snapshots); with the first run's case they complete W5. Verdicts are the test-only oracle's on native reads and the real reader's rows, not a fabricated or integrated production route. |
| W6 coverage | `730478d2` (architect, evidence map at `23026cb`); `79204f84` (reviewer, pass) | The map lists, for `4e86c19a`, what was observed natively (the catalog page unavailable at startup, each route's refusal, O2 and O3 own-journal facts after a move) and what was not shown. The follow-up `79204f84` then reached each remaining cell in its stated class: six unavailable-verdict branches by controlled fault injection (catalog later page and select, journal selected and family, entry, Plan reporter; statistics stays `7968d00f`), and the O3 witness family links and no-witness-after-restart cases on the unmodified installed package. Controlled cells prove route handling, not natural occurrence. A targeted follow-up: no overall W6 or Q-W1 verdict is recorded here, and no browser or other W gate was rerun. |
| W7 upgrade from 2.4.2 | `7dc804b3` (reviewer, pass) | A stock 2.4.2 host created two unplaced Sessions; the stock 2.5.1 host then migrated the same disposable profile and the candidate's reading was available; the test-only oracle admitted the first of them. That case only. |
| W7 fixtures K1–K12 | `ddb7ae69` (reviewer, pass) | `tests/placement-reader-wal-fixture-native.test.ts`, 53 pass, 945 expects, at `a2819487` under Bun 1.4.4 and SQLite 3.53.4. These cases are skipped on any other engine, and fixture evidence never stands in for a native item. |
| W8 reader cost | `74b0b6bf` (reviewer, pass) | Reader cost only: 100 synchronous checks of 50 Sessions at each of 1,000, 10,000 and 50,000 rows with a writer running, all available, none busy; medians 1.20, 1.37 and 2.23 ms, p95 1.74, 1.86 and 2.63 ms, maxima 2.69, 2.10 and 4.91 ms (one descriptive run, not a service level). Route-level cost and non-retention are **not** shown, and the earlier stop concern `0212fd51` stays unresolved. |

Tests in the repository: `tests/dashboard-placement-native.test.ts` (the section 6
judgement and the production source over a fake reader, with static constraints),
`tests/dashboard-placement-routes-native.test.ts` (every route row of section 7
through the real routes, stores, witness, handle tables and listener, plus the real
check behind the real catalog), and `tests/dashboard-placement-plugin-native.test.ts`
(the real core setup, its dispose, and the production default failing closed).
These show the composition, not the engine: the reader's own checks stay in
`tests/placement-reader-native.test.ts`, whose one static assertion now names the
dashboard's placement module as the only production importer.
`tests/placement-reader-wal-fixture-native.test.ts` holds the K1–K12 fixture cases.

**Still unproven or open (not claimed).**

- Support beyond P1: the background service, a foreground `serve`, P2 and any
  override are not implemented. Only two refusals were run: the default-path
  service (`6cfc7dbe`) and one default-path foreground `serve` (`e5235788`). A
  service with an absolute `OPENCODE_DB`, a foreground `serve` with other
  arguments, P2 and the overrides were not run.
- W3 as one continuous run, W3 in any mode other than Driver S, and any
  product-wiring or activation decision.
- W6 as an overall verdict, the natural occurrence of the controlled branches
  (not reachable on a stock host), and the assembled candidate through the
  installed plugin and a browser against a genuine workspace row.
- W8 beyond the reader: the cost of one synchronous snapshot per native page and
  per family read on the host's thread through the routes, and non-retention
  through the Loom Store.
- Owner questions are not on this list: O1 to O4 are settled (`1b97b43a`).
  This list is test evidence only.
- The reader's header still says "UNCONNECTED CANDIDATE. Nothing imports this
  module". That is no longer true on this branch. The reader is unchanged by
  instruction, so the comment stays until its next revision.

## Consequences

- **Positive:** the workspace guarantee is enforced for dashboard admission, at
  a stated instant, against any writer of the shared database, inside the envelope.
- **Negative:** narrow support (O1, settled as (b)). Per-version pinning of the artifact digest,
  SQLite version, migration inventory and schema. A once-per-lifetime hash of
  the executable. A brief synchronous read on the host thread each check.
- **Changed meaning:** "admitted" means "eligible at the placement snapshot's
  acquisition".
- **Reversible:** nothing is stored or migrated.

**Security assessment (design adequacy; not implementation proof).**

| Claim | Basis | Finding | Check |
| --- | --- | --- | --- |
| The file is the one the host resolved | Pinned resolution source for the supported modes plus artifact digest (sections 1–2) | Adequate; residual of section 2 stated | W1, W2 |
| A live connection holds it | Kernel descriptors and locks (section 3) | Adequate; residual of section 3 stated | W2 |
| No database write; no WAL or `-shm` deletion | `O_RDONLY` descriptor; `PERSIST_WAL` confirmed by `SQLITE_OK` and read-back `1`; negative `journal_size_limit`; shared lock held (sections 4–5) | Enforced on Loom's handle, under the stated premises | W3 |
| No sidecar creation | Lock-ordering invariant, SQLite 3.53.4 source (section 5) | Adequate within the supported lifecycle; not enforceable by flag | W0, W3 |
| No credential or text read | Allowlist; no environ read | Adequate by construction | Static test, W8 |

**Technology impact.** The operator benefits; maintainers carry per-release
qualification; the host carries a short synchronous read. No new authority or
data. Widening the reader is a visible code change (static test).

## Confirmation

**One synthetic qualification, Q-W1** (owner: qualification reviewer). It runs
on Linux, with disposable profiles and synthetic data, against the stock 2.5.1
artifact in the section 1 launch modes and the Loom candidate. No live database. **Pass**
only if every item holds:

- **W0 artifact:** **observed for the artifact** (`a2a0cf90`): digest
  `68a16c6e…`, Bun 1.4.4, SQLite 3.53.4, channel `latest`.
  `sqlite_version()` executed by the Loom reader on its `:memory:` connection
  in the host process was **observed** as 3.53.4 in the combined W3 run
  (`0f574c37`; also in the W7 upgrade run `7dc804b3`). If it is not 3.53.4, stop.
- **W1 binding positive:** P1 **observed natively** for a standalone child
  and a direct `serve --stdio`, with `XDG_DATA_HOME` unset and absolute
  (`a2a0cf90`; no Loom candidate). The same with the Loom candidate binding R
  was observed as part of the combined W3 run (`0f574c37`, "Evidence to date").
  P2 in stdio and service mode, with `OPENCODE_DB` in the launch environment
  and, for service, in the configuration's `env`, is **not implemented and not
  run**.
- **W2 binding negative (each unavailable from the Loom candidate).** Each
  case has one evidence class (see "Evidence classes" below); a case cannot
  move to a weaker class because its stronger proof failed or is awkward.
  - **Native, observed** (assessment `97451e58`, driver S, candidate
    `1d199c5`): relative `OPENCODE_DB`, relative `XDG_DATA_HOME`, and
    `XDG_DATA_HOME` through a symlink, each refused at owner setup.
  - **Native, observed: service mode with the default path** (assessment
    `6cfc7dbe`, reader identical in `1d199c5` and `4e86c19a`). The stock CLI
    without `--standalone` started `serve --service` itself and opened the
    project with its own stored password; the runner read no configuration.
    The candidate refused with **`unsupported-launch`**, not
    `unsupported-config`: the qualified candidate implements P1 only, so its
    launch check (section 1 item 4, `src/placement-reader.ts:482`) accepts
    only the stdio form and runs before the configuration check of item 5.
    This shows that a P1-only reader refuses every service launch. It does
    **not** exercise item 5's rule "service with P1 refused, service with P2
    accepted", which a P1-only reader cannot reach; that becomes a required
    native case if P2 is ever implemented. The service was stopped through
    the stock `service stop`, which signals the service host; that is
    adequate for a refusal case and is not a W3.6 normal stop.
  - **Native, still required:**
    - *default foreground mode*: no documented stock workflow opens a project
      on a foreground `serve` without the runner holding a credential. The
      host prints its password on standard output (`server-process.ts:227–228`)
      and loads plugins only for an authenticated request that names a
      location (`server/src/location.ts:57–85`); the stock CLI reaches a given
      server only through `--server` with `OPENCODE_PASSWORD`
      (`cli/src/services/server-connection.ts:34–38`), otherwise it uses the
      background service or a standalone child (`:51–60`); pairing links exist
      only for the background service (`cli/src/commands/handlers/pair.ts:16–20,29`).
      So the case needed O4, which the operator granted for this one case
      (`1b97b43a`). **Observed** (assessment `e5235788`): the foreground launch
      was refused as `unsupported-launch`, as for the service, but by its own
      run; counting the service observation for it was not done;
    - *unqualified executable*: a genuine stock artifact with a different
      digest (the 2.6.0 Linux artifact of comparison `f85654ad`, digest
      recorded) in stdio P1. This replaces "modified executable": the check
      is a digest comparison, so a genuine other artifact tests it without
      altering any file. If that artifact cannot load the candidate plugin,
      the case is **unproven** natively and the digest rule rests on
      component cases. **Observed** (assessment `b33753fc`, reader identical
      in `1d199c5` and `4e86c19a`): the stock 2.6.0 artifact (digest
      `ec9508cf…`), started with `--standalone`, loaded the candidate plugin,
      which refused with `artifact` and made no read. That case only; no service
      or foreground case was part of it.
  - **Fixture, on the pinned engine:** R replaced while a connection holds
    the old inode; a sidecar replaced between check and close; `R-journal`
    present. Producing these under a stock host means altering its files,
    which is excluded. The refusal depends only on the reader's own process
    state (`/proc/self/fd`, `/proc/locks`, `lstat`), which a fixture holder
    connection reproduces with real files, descriptors and locks
    (component cases K9–K11). Residual: not observed inside a stock host.
- **W3 effects (stdio P1 first; repeat for any mode W1 admits):** across
  1,000 checks while a second host writes the same database:
  **Observation boundary (all of W3).** A separate observer process, in the
  same PID namespace and `/proc` mount as the hosts, collects every measurement.
  While any host runs it opens **none** of R, R-wal or R-shm, in or outside the
  host; it uses only:
  - `/proc/<host pid>/fd/<n>`: `readlink` for the path and `stat` through the
    link for device and inode. This is the per-process descriptor table; it
    shows which files a process holds open, not locks.
  - `/proc/locks`: the kernel's single system-wide lock table. Each row gives
    the lock kind (`POSIX`), mode (`READ` or `WRITE`), owner PID (as seen from
    the reader's PID namespace), `major:minor:inode` and byte range. There is no
    per-process `/proc/<pid>/locks`. Rows are matched to a host by PID and to a
    file by the device and inode from the descriptor `stat`.
  - `stat` of the three paths (inode, size, `mtime`, `ctime`).
  - An `inotify` watch on the data directory for `IN_MODIFY`, `IN_ATTRIB`,
    `IN_CREATE`, `IN_DELETE`, `IN_MOVED_FROM` and `IN_MOVED_TO`. A directory
    watch opens no file inside it. Events carry no PID; attribution comes from
    the paused windows and control windows in item 4.
  The observer opens database files only after every host has stopped (item 6).
  The candidate's own section 3 check reads `/proc/self/fd` and `/proc/locks`
  in the host process; that is part of the design, not a measurement, and opens
  no database file outside SQLite.
  0. **Before any workload:** record W0 (executed `sqlite_version()` = `3.53.4`
     on the candidate's separate `:memory:` connection in the host process,
     section 1 item 3, reported by the candidate) and confirm the
     binding (section 3 passes and R equals the stock host's descriptor target
     seen by the observer). If either fails, the **runner** stops the
     qualification (the candidate's latch is the product behavior and is
     checked separately, it does not continue the run);
  1. after every check, both `fileControl` calls returned `0`, the query slot
     read `1`, and `PRAGMA journal_size_limit` was negative;
  2. the host process's `/proc/locks` rows for R and R-shm are identical
     before and after every check, and no row ever appears for R-wal;
  3. **descriptors, persistent and transient**, still without opening the
     files:
     - *persistent:* two gates, because the guarantee is about the database
       files while the host process also opens and closes unrelated
       descriptors (sockets, watchers, its own files) at any time. In run
       `2589f91f` the reader host fell from 32 to 21 descriptors while the
       writer host started, with no Loom read in flight and the database
       descriptors and lock rows unchanged (concern `d4c6ca20`); a whole-process
       count is not a statement about Loom.
       - **Database-descriptor gate, every sample of the whole run, including
         concurrent checks.** Of the reader host's descriptors, those whose
         device and inode equal R, R-wal or R-shm must be exactly the host's
         own set recorded at host start (8/9/10 in
         W1 and in run `2589f91f`) plus at most one added R descriptor
         whose access mode in `/proc/<host pid>/fdinfo/<n>` (`flags:` masked
         with `O_ACCMODE`) is `O_RDONLY`. That added descriptor appears at the
         first check and keeps the same number afterwards. No added descriptor
         ever refers to R-wal or R-shm. `fdinfo` is a `/proc` file of the
         descriptor, not the database file. Each read's in-process release
         check (section 4 step 8) adds an exact, per-read attribution for the
         sidecars, because only Loom's code runs in that turn.
       - **Whole-process gate, in counted quiet windows only.** A change to
         the rest of the descriptor set can be attributed to Loom only when the
         host is otherwise quiet. With both hosts idle, a control window whose
         first and last whole-set samples are identical is followed by a check
         window of equal length; the whole set after the check window must
         equal the set before it, except the one permitted R descriptor at the
         first check of the run. A control window that changes is void and
         repeated, not failed. At least 100 checks must fall in counted quiet
         windows; if the host never becomes quiet enough within the run
         budget, the result is **blocked**, not passed. A per-check leak of any
         descriptor repeats every check, so it shows in these windows.
       - **Outside counted windows**, whole-set changes are recorded with the
         runner's read log and not gated. A change with no Loom read in flight
         is the host's: the candidate performs no I/O except at owner setup
         and during a read (verified in the candidate's source before the run;
         a timer or background task in the reader voids this attribution). A
         leak that would occur only during concurrent writing and only outside
         a read's sidecars is not observable this way; the database-descriptor
         gate and the release check still cover R-wal and R-shm there;
     - *transient*, which sampling cannot see: the `inotify` watch of item 4
       also records `IN_OPEN`, `IN_CLOSE_WRITE` and `IN_CLOSE_NOWRITE`. In a
       counted window (same control-window rule), per check: R has at most one
       `IN_OPEN` in the whole run (the first check; later checks reuse the
       deferred descriptor, which needs no `open`); R-wal has exactly one
       `IN_OPEN` and one `IN_CLOSE_WRITE` (opened read-write, then closed);
       R-shm has none. An `IN_Q_OVERFLOW` voids the window. Events carry no
       PID, so attribution again rests on idle hosts and control windows;
  4. **no write, creation, removal or truncation by a check**, shown without
     opening the files: with both hosts idle (no request in flight), alternate
     a *control window* with no Loom checks and a *check window* of equal
     length containing a block of checks. A window counts only if the
     preceding control window had no `inotify` event and no `stat` change for
     R and R-wal; otherwise it is void and repeated, not failed. In a counted
     check window: no `IN_MODIFY`, `IN_ATTRIB`, create, delete or move event
     for R or R-wal; no create, delete or move for R-shm; and inode, size,
     `mtime` and `ctime` of R and R-wal unchanged. Writes into the mapped
     `-shm` are allowed coordination (section 5) and raise no `inotify` event.
     This replaces the earlier byte comparison during the run, which would have
     required opening live files; byte-level integrity is checked after stop
     (item 6). The evidence is that no write system call changed those files
     during the window; it is not a byte hash;
  5. no new file appears in the data directory;
  6. after all hosts stop normally, the host's own shutdown leaves R only (as
     in W1), and `integrity_check` of a copy is `ok`. **Normal stop for stdio
     P1: required outcome.** The host under test (the `serve --stdio` process
     that holds R) ends through the stop its mode supports, end of input on
     its standard input (`packages/cli/src/server-process.ts:229–233,252–265`
     at `d98c6c18`), with **no signal delivered to it**; it then closes its
     scopes, including the plugin scope (`packages/core/src/plugin.ts:257–267`).
     All of this evidence is required, collected by the runner without opening
     database files:
     - the host's own wait status, collected by the runner: exited, code `0`,
       not killed by a signal;
     - on the host's standard error, captured by the runner, none of the fixed
       strings `shutdown started` (logged only when a `SIGTERM` or `SIGINT`
       starts teardown, `packages/cli/src/shutdown-deadline.ts:23`),
       `shutdown did not finish` or `received … again` (`:26,36`), matched
       without retaining the rest of the output;
     - the candidate plugin's dispose marker, with the host's PID, written
       outside the data directory by the plugin's own finalizer and reporting
       the reader's final state as disposed;
     - the observer seeing the process gone, and then only R in the data
       directory.
     A host killed by a signal reports it in its wait status; a handled
     `SIGTERM` or `SIGINT` logs `shutdown started`. So the first two items
     together show that no signal stopped the host. A stop that needed a
     signal, a hangup or a kill is **not** a normal stop: items 6 and 7 are
     unproven for that run, and the stop phase is rerun. If a normal stop
     hangs and the teardown report names Loom, stop W3 and return.

     **Launch drivers: harness method, not outcome.** A host started directly
     with `serve --stdio` loads no project, and so no plugin, until an
     authenticated request names a location (project locations come from
     request middleware, `packages/server/src/location.ts:57–85`; every
     `serve --stdio` host has a password, `server-process.ts:85–97`).
     Run `8e6f5ddd` saw clean end-of-input exits but no plugin start. The
     public stock workflow that does activate the project is the standalone
     CLI (`opencode --standalone`), which mints a one-time password, starts
     `serve --stdio --port 0` as a child and owns its input
     (`packages/cli/src/services/standalone.ts:17–37`); run `74fcecd9` saw it
     start and dispose the plugin, but stopped it through a signal path. That
     CLI's normal exit signals the child (its scope finalizer sends `SIGTERM`,
     `packages/util/src/cross-spawn-spawner.ts:585`, and an exit hook kills
     detached groups, `:45–48`), so its own quit can never produce the
     required outcome. The supported driver is therefore:
     - **Driver S (standalone, no credential handled by the runner).** The
       runner makes itself the child subreaper (`PR_SET_CHILD_SUBREAPER`)
       before launch, so it can collect the host's wait status after the CLI
       is gone. It starts `opencode --standalone` in the project directory on
       a terminal it owns, with `OPENCODE_PRINT_LOGS=1`, so the CLI passes its
       standard error, a pipe the runner owns, to the host, and the host's
       logs go there (`standalone.ts:29`; `packages/util/src/observability/logging.ts:159–161`).
       To stop, the runner sends `SIGKILL` to the **CLI only**, never to the
       host. The kernel then closes the CLI's end of the host's input, which
       the source names as the end of the lease even when the CLI is killed
       (`standalone.ts:26–27`); no CLI code runs afterwards, so neither the
       finalizer's `SIGTERM` nor the exit hook can fire. The runner keeps the
       terminal open until it has collected the host's wait status.
       Preconditions, each observed before W3.0 through `/proc` only: the host
       is a child of the CLI with arguments `serve --stdio --port 0` and the
       pinned executable hash; the host is in a different session from the
       CLI and has no controlling terminal (`/proc/<pid>/stat` session and
       `tty_nr` 0; the spawner starts children detached, `cross-spawn-spawner.ts:573`),
       so the CLI's death sends it no hangup; and a **positive control** on a
       separate disposable host under the same driver: a `SIGTERM` sent to
       that host must produce `shutdown started` on the captured standard
       error, which shows the channel carries the host's log and that its
       absence means something. `OPENCODE_PRINT_LOGS=1` changes only where
       logs are written; it is recorded as a harness variation.
     - **Driver D (direct, owner choice O4).** The runner starts
       `serve --stdio --port 0` itself, owns its input and standard error,
       mints a one-time password into `OPENCODE_PASSWORD` exactly as the
       standalone CLI does, and makes one authenticated request naming the
       project directory to activate it; end of input is the stop. This is
       the stock mechanism without the terminal client, but it makes the
       runner create and use a credential and send a direct API request, which
       the qualification's current rules exclude. It is used only if the owner
       authorizes it.
     Limits of driver S: the end of input is caused by the kernel when the CLI
     dies, not written by the runner; "no signal" rests on the wait status
     plus the absent log line, with the positive control, and on there being
     no other process in the namespace able to signal the host. The terminal
     client stays connected during W3 and may keep the host busy; if the
     quiet windows of item 3 cannot be reached, W3 is **blocked**, not passed.
     Earlier runs are not passes: `74fcecd9` stopped through `SIGTERM`, and
     `8e6f5ddd` never started a plugin;
  7. a check run while the host is stopping, after owner dispose, or with
     section 3 failing, is unavailable and opens nothing. "After owner
     dispose" uses the test-only seam to dispose the owner on a running host.
     "While stopping" sends a read through the scratch plugin's own command
     channel after the dispose marker and before the process exits; if no such
     window can be reached, that sub-case is reported **unrun**, not passed.
     For both, "opens nothing" is shown by the candidate's connection log (no
     SQLite connection of any kind) and by the observer (no `IN_OPEN` on R or
     R-wal, no added descriptor);
  8. **fault cleanup, observed on the real engine, not inferred from a return
     value or the latch.** Faults come from a test-only injection point that
     the production wiring cannot enable. Each fault runs in its own counted
     window (item 4 rules) on a fresh owner, and each is judged by the same
     observed clean state: after the read, no Loom descriptor on R-wal or
     R-shm, at most the one deferred `O_RDONLY` R descriptor (item 3), lock
     rows equal to before (item 2), one R-wal `IN_OPEN` matched by one
     `IN_CLOSE_WRITE` (item 3), and the in-process release check of section 4
     step 8 passed. The three faults are separate cases; none stands in for
     another:
     - **(a) throwing statement** (real engine): a statement call throws after
       the read transaction started. Expected: unavailable for that read, **no
       latch**, clean state, and the next read on the same owner is available.
     - **(b) real unfinalized-statement cleanup** (real engine, no simulated
       refusal): the step 4 `SELECT` is stepped once and then neither reset nor
       finalized, the transaction is left open, and the real `close(true)` is
       called. To keep the transaction open, the injection also suppresses the
       reader's own `ROLLBACK` for that read; this is test-only and leaves
       production unchanged (`ROLLBACK` always runs when a transaction is
       open). The injection must prove it took effect, from the reader, just
       before the close: the stepped statement not finalized, `ROLLBACK` not
       run, and `db.inTransaction` `true` (Bun `sqlite.ts:455`, which is
       `!sqlite3_get_autocommit`, `JSSQLStatement.cpp:1532`). If any of these
       is not shown, the case is invalid and rerun, not passed. Expected from
       the pinned source: Bun finalizes the statement, `sqlite3_close`
       succeeds and rolls back the open transaction while closing
       (`src/main.c:1383,1398,1407`); the close does not throw, the recovery
       path does not run, **no latch** (the read itself is reported
       unavailable with the injection's reason), clean state, and the next read
       on the same owner is available. This is the case that proves real file
       and lock release for an unfinalized statement. The production
       `ROLLBACK` path is exercised by (a), where a throw after the first
       `SELECT` leaves a transaction open.
     - **(c) simulated close refusal** (reader logic only): the injection makes
       the first `close(true)` call throw before it reaches Bun, so the
       connection is really still open. Expected: the recovery close of
       section 4 runs and really releases it, **latched** with the close-failed
       reason, clean state, and no later read on that owner creates a
       connection. (c) shows the reader's recovery and latch; it is not evidence
       that the engine refuses or releases anything on its own.
     A zombie connection (`close-residue`) cannot be produced on the real
     reader, because it creates nothing that keeps the connection busy
     (section 4); its detection is covered by component tests only, and its
     absence in production rests on the cited source plus the release check.
     **W3.8 passes only when (a), (b) and (c) each pass with external
     observation.** A pass from (c), from a component test or from a mock never
     substitutes for (b).
  **What W3 observes and what rests on source.** Observed: lock rows,
  persistent descriptors and their access mode, file events and metadata,
  clean state after faults. Source only, not observable without opening live
  files or tracing the host: the open flags of the transient WAL descriptor
  beyond write versus read (`src/wal.c:1725`); that Loom does not memory-map R,
  since writes through a mapping raise no `inotify` event (SQLite's default
  `mmap_size` is 0, `src/sqliteInt.h:1114–1118`, the Bun build does not change
  it, and Loom never sets it); temporary files outside the data directory (none
  expected for these statements); and the in-process lock counting of
  section 5, which W3 sees only as unchanged lock rows. Tracing the host
  process (`strace`) is not used: it would record unrelated arguments of the
  host, which can include credentials.
  **Go for W3** on a disposable stock harness once a candidate implements
  sections 3–5: the excluded effects rest on enforcement or a cited source
  invariant, not on sampling. **No-go** stays only for a live or shared database.
- **W4 genuine workspace row:** an SDK-embedded 2.5.1 host with a stub workspace
  provider, writing the same database, places Sessions at the owner's directory.
- **W5 consistency, both directions:** a test-only pause between `N` and
  acquisition, and between acquisition and release. Every row of the section 6
  table, including removal from a workspace, behaves as stated in both
  columns, and each following fresh read shows the later state.
- **W6 coverage:** every route row of section 7, including catalog unavailable
  versus empty, statistics unavailable, and the unchanged O2 and O3 behavior.
  **Natural versus controlled.** A route sees only "available with these IDs"
  or "unavailable": `createPlacementCheck` returns `{ available: false }`
  with no reason (`src/dashboard-placement.ts`, reason codes go only to the
  fixed report). So a route's handling of "unavailable" does not depend on
  the cause, and is proven once per route branch by any cause. Whether each
  cause really makes the reader unavailable is proven separately, by W2, W3,
  W7 and the fixture cases. After handles exist, no ordinary stock workflow
  makes the source unavailable inside a request: schema, files and locks are
  fixed while the host runs, `busy` is not controllable, a latch or dispose
  would refuse the first admission too or make the whole response
  unavailable (`handles.live()`), and the window between two snapshots of
  one request is not reachable from outside. The only natural unavailability
  is before the reader binds, when no handle exists yet. Therefore:
  *natural* evidence is required where a natural cause reaches the branch
  (the catalog at startup); *controlled* evidence, through the qualification
  seam on the real stock host, is required for branches only a failure after
  admission reaches. A controlled run must show the fault fired (`fired()`),
  the per-call reader log (which call was available, which unavailable), no
  latch, an available repeat on the same owner, and the refused contrast. It
  is labelled controlled, never installed-unmodified, and it proves the
  route's handling, not that the failure occurs naturally.
  **Evidence map for candidate `4e86c19a`** (assessments `dc353e5e`,
  `d8d7eebb`, `7968d00f`; agent-reported):

  | Section 7 row | Placement unavailable | Row refused |
  | --- | --- | --- |
  | Catalog page | Natural at startup: whole page unavailable, distinct from a later empty page (`dc353e5e`; startup reason consistent with source, not logged). Not shown: rows already scanned dropped when a later snapshot of the same request fails (controlled) | Observed: placed Session omitted; empty wording distinct (`dc353e5e`) |
  | Catalog select | Not shown (controlled) | Observed: moved child's handle unavailable (`dc353e5e`) |
  | Journal, selected | Not shown (controlled) | Observed: O3 fallback to this instance's own witnessed facts after a move (`d8d7eebb`) |
  | Journal, family links | Not shown (controlled) | Observed: moved child omitted, other child kept (`dc353e5e`) |
  | Entry | Not shown (controlled) | Observed: child report and question entries unavailable, cross-Session link omitted (`d8d7eebb`) |
  | Statistics | **Controlled, observed** (`7968d00f`): parent admitted, children snapshot unavailable, whole body unavailable, no latch, same-owner repeat counts both children. Natural occurrence: not shown and not reachable | Observed: moved child not counted (`dc353e5e`, `7968d00f`); placed selected Session unavailable (`d8d7eebb`) |
  | Plan reporter links | Not shown (controlled) | Observed: reporter links omitted after the move (`d8d7eebb`) |
  | Actions and Plan body (O2) | Not checked by design | Observed: issued Actions and Plan still visible after the move (`d8d7eebb`) |
  | Witness fallback and links (O3, answer `8ae14312`) | Unaffected by design | Observed: own-journal facts kept at the original handle after a move (`d8d7eebb`). Not shown: witness family links; nothing kept after restart |

  W6 passes only when every "Not shown" cell above is observed in its stated
  class. Each controlled run follows the statistics run's pattern.

  **Follow-up on `4e86c19a`** (assessment `79204f84`, reviewer, pass; agent-reported).
  A targeted follow-up on the unchanged candidate, not a W6 or Q-W1 verdict and
  not approval to merge, publish or activate. Every cell above marked not shown
  was reached in its stated class:
  - *Controlled* (a qualification entry composing the real core, check,
    listener, reader and Store on the stock P1 host; one injected
    throwing-statement fault per named request, `fired()` once, a fixed
    internal-error report, no latch, balanced descriptors, an available repeat
    on the same owner and a refused-row contrast): a later catalog page
    unavailable makes the whole response unavailable, drops the rows already
    scanned and gives no continuation; catalog select; journal selected (an
    owner without a witness is unavailable, a current-owner parent gives this
    instance's facts); journal family (only the children batch, or only the
    parent snapshot, failing: the selected body is unchanged except for the
    omitted link); entry (the report locator unavailable, and a failing
    question Session alone leaves the answer entry without its question link);
    Plan reporter (the whole Plan and deciding report unchanged except for the
    missing reporter link). These prove the routes' handling of an unavailable
    verdict, not that it occurs naturally, and they make no unmodified-installed
    claim.
  - *Unmodified installed* (O3): the actual installed package and listener, a
    native parent and dispatched child that each ran a local skill, both moved to
    a provisioned workspace. The old handles showed exactly the closed
    projection of their own seven observed facts plus reciprocal witness-only
    links with null titles. After a stop and a new unmodified owner on the same
    profile, both Sessions still existed natively, were re-admitted by moving
    them back, and the seven retained facts were recovered; while placed in a
    workspace again, fresh handles were unavailable with no witness and no
    family. The first restart attempts stopped on the driver's blanket startup
    diagnostic; the final harness accepts only that exact pair. This does not
    claim measured source loss or a startup failure of the serving unplaced
    owner, and it does not independently assert that the old handles expired.

  So each cell of the map now has a reviewed record in its stated class. Whether
  W6 passes as a whole is the qualification owner's verdict and is not recorded
  here; the browser and the other W gates were not rerun, and statistics stays as
  in `7968d00f`.
  For O3 this is the user's answer `8ae14312` (choice A): facts this instance
  verified stay where they were recorded for the serving process's lifetime,
  even after move, archive, rename or deletion; nothing new from the moved
  Session, no backfill, nothing kept across restart.
- **W7 schema and contradiction.**
  - **Fixture, on the pinned engine** (component cases K1–K7): missing pinned
    migration, newer migration, more than 1,000 migration rows, changed column
    type, older `time_updated` → unavailable. A stock 2.5.1 host applies every
    migration when it starts, so it cannot present these databases, and
    editing a native database is excluded. The reader decides them only from
    what SQLite returns for the section 4 statements, so a fixture built from
    scratch on the same engine exercises the same decision.
  - **Native, required:** the positive form of each check, on a database the
    stock host created (all 75 IDs, the pinned column types, a reading
    available); W3.0 and the W3 reads supply it.
  - **Native, required: upgrade from 2.4.2** (**observed**, assessment
    `7dc804b3`, pass: that case only; see "Evidence to date"). A stock 2.4.2 artifact (digest
    recorded) creates a disposable profile with synthetic Sessions; the stock
    2.5.1 host then starts on the same profile and migrates it itself; the
    candidate's reading is available and admits a 2.4.2-created unplaced
    Session. Only the stock hosts write; Loom writes nothing. If 2.4.2 keeps
    its data somewhere 2.5.1 does not resolve as R, stop and return to the
    architect rather than copying files.
- **W8 cost and retention:** per-check synchronous time (median, 95th
  percentile, maximum) at 1k/10k/50k rows with a writer, and busy counts,
  reported. No Loom state, log or response contains fixture placement values.

**Component tests** (implementer): the path rule and envelope; descriptor and
`/proc/locks` parsing through a test-only reader; every section 4–7 case on
real synthetic WAL files; a static test that the module's SQL is exactly
section 4.

**Evidence classes.** *Native* means the stock 2.5.1 artifact (or the named
stock artifact) runs the candidate in Q-W1. *Fixture* means a component case
on real SQLite files built from scratch by the test. A fixture case is valid
evidence only for a decision the reader makes from its own process state and
the section 4 results; it never stands in for a case listed as native, and a
native case that fails is a failure, not a reason to fall back. Fixture rules:
- **Engine and code.** Run under Bun 1.4.4 with `sqlite_version()` 3.53.4
  recorded, on Linux, on a local filesystem where `/proc/locks` and `stat`
  report the same device (section 3); the reader module's hash equals the
  candidate's. Another engine version makes the run not evidence.
- **Built from scratch.** Test code creates the database with only the tables
  and columns section 4 reads (`migration(id)`, and `session_v2` with the five
  columns and their pinned types); the 75 migration IDs come from a test
  constant recorded with the source path and commit (`migration.gen.ts` at
  `d98c6c18`). No OpenCode file is copied, opened or edited.
- **Holder connection.** A second connection in the test process opens the
  fixture in WAL mode and runs a read, so it holds `SHARED` and the `-shm`
  byte-128 lock, as the host does; section 3 then runs on real descriptors
  and lock rows. The candidate is bound through the test-only seam with an
  injected envelope (artifact digest, launch mode, environment), because the
  test runner is not the stock artifact; the seam stays unreachable from
  production.
- **Discriminating.** Every negative differs from a positive fixture in one
  property, and the positive fixture must be available and admit the expected
  Sessions in the same run, so a negative cannot pass by failing for an
  unrelated reason. Each case asserts the exact reason code and latch state.

Required fixture cases (expected result: unavailable, no latch, unless stated):
- **K1** one pinned migration ID missing; **K2** one ID sorting after the
  newest; **K3** 1,001 migration rows; **K4** older unknown IDs present →
  available (positive).
- **K5** a changed type for each of the five columns, a missing column, and
  `id` not the primary key, one fixture each.
- **K6** `time_updated` older than the supplied native reading → the whole
  snapshot unavailable.
- **K7** eligibility: non-null `workspace_id`, other directory, other
  project, missing row → that Session refused; the others in the same
  snapshot unaffected; more than 50 IDs handled as section 4 step 6 states.
- **K8** journal mode not WAL (fixture in rollback mode; no `-wal` or `-shm`)
  → refused by section 3 before any open.
- **K9** `R-journal` present; **K10** R replaced by rename while the holder
  keeps the old inode; **K11** a sidecar replaced between check and close
  through a test-only pause → unavailable after close, no latch.
- **K12** no live lock (holder closed); R a symlink; R group- or
  other-writable. File-owner mismatch needs privileges the test does not
  have; it is covered through the test-only `lstat` reader only, and stated
  as such.
Component evidence never satisfies W3, W3.8 or any native item above.

**If a premise fails** (W0 version, W3 effects): stop and return to the
architect. There is no automatic switch to another mechanism. In W3 the runner
stops on any of: a W3.0 failure; any observed Loom descriptor on R-wal or R-shm
after a read ends; a changed host lock row; an added R descriptor that is not
`O_RDONLY`; an R-wal `IN_OPEN` without a matching `IN_CLOSE_WRITE`; any
`close-residue` or `release-unverifiable`; a database-descriptor gate
failure at any time; a whole-process change in a counted quiet window; in (b),
a throw, a recovery close or a latch (the pinned Bun
contract above would then be wrong); in (a) or (b), a latch or an unavailable
next read; in (c), no latch, a later connection on the latched owner, or an
unclean state. A void window is repeated, not a stop. A whole-process
descriptor change outside a counted window, with the database-descriptor gate
holding, is recorded, not a stop.

**Run order for stdio P1** (each step gated before the next): verify the
artifact and candidate hashes; start the reader host and the writer host,
each through driver S of item 6 (driver D is not authorized; O4 covered only
the one foreground refusal test), with its
preconditions and positive control observed; complete the writer's setup
(seeded Sessions) with no Loom read; take the **stable two-host baseline** of
the reader host: three whole-set descriptor samples at least one second apart,
identical, with the database descriptors and lock rows equal to those recorded at host
start, and no
Loom read in flight; then W3.0, the quiet windows (items 3–5) and the
concurrent checks; W3.8 on fresh owners; finally the normal stop of item 6.
Changes before the baseline are not attributed to Loom, because Loom has not
read yet; the database-descriptor gate applies from host start.

**Reconsider if** OpenCode exposes placement or the resolved database path to
plugins, the owner wants the background service supported (O1 chose
`--standalone`), the schema or naming changes, Bun exposes a way to open
the WAL without `O_CREAT`, or W8 cost is material. A new host version is
handled by ADR-012 (implemented in the local candidate), not by changing the digest.

## Changes to authoritative documents

ADR-003, ADR-004 and ADR-007 carry pointer notes to this decision (first
revision). When ADR-009 integrates (branch
`arch/adr-009-family-d-investigation-e3d57090`, `6207e92`), replace its row
"Reading the native database directly — Excluded by the brief and by ADR-004"
with a pointer here (dashboard admission only), and record that Family D's
indexing and release are unchanged.
