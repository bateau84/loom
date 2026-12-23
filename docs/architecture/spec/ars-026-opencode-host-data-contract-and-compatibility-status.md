---
type: Architectural Specification
title: "ARS-026 — OpenCode host data contract and dashboard compatibility status"
description: "Exact realization of ADR-018: the contract elements E1–E17 the placement reader checks on any OpenCode release (setup, including a setup run of ADR-011's live-connection proof and a single-SQLite-library witness; per-read binding and engine controls; schema with D-1 guards G1 and G2; per-row agreement), their reason codes, states and lifetimes; the compatibility status object, its POST /dashboard/status route and its loom_agents field; the page and warning text per reason; the release watch's inputs W1–W22, generated baseline and issue; and conformance tests. Replaces ADR-012's version profile and digest checks for dashboard-placement and dashboard-family only."
tags: [loom, dashboard, opencode, compatibility, admission, wire, specification]
timestamp: 2026-12-19T00:00:00Z
---

# ARS-026 — OpenCode host data contract and dashboard compatibility status

**Status:** Proposed, second revision, with
[ADR-018](../decisions/adr-018-opencode-host-data-contract-compatibility.md),
after Critic QA in session `ses_d71ae9f28ffeb6Ef3jNUKL2YPs`. Owner
decision D-1 is decided (option A, 2026-12-19): guards G1 and G2 (E15,
E16) are part of the contract and fail closed. **Sections 2–5 are
implemented** on the local branch `impl/ars-026-release-independent-dashboard-e3d57090` (see
"Implementation status" in section 7); independent review and installed
acceptance on 2.6.4 (section 7 item 7) are open. Section 6, the release
watch, is not implemented.

## 1. Purpose and scope

The placement reader (ADR-011, `src/placement-reader.ts`) and the
dashboard page must agree on two things: which facts about the serving
OpenCode process and its database must hold for the dashboard to read it,
and how a failure is reported. This replaces the version-profile and
executable-digest checks of ADR-012 for `dashboard-placement` and
`dashboard-family`. Everything in ADR-011 that this document does not
name is unchanged: the section 3 proof itself, the section 4 per-read
order, finalization and latches, section 5 effects, section 6
eligibility, section 7 route coverage and section 8's allowlist (except
the additions in section 5 below).

**Example (success).** OpenCode 2.6.4 reports channel `latest`; the
serving child's arguments are `serve --stdio --port 0`; the candidates are
`<home>/.local/share/opencode/opencode.db` and
`<home>/.local/share/opencode/opencode-latest.db`; only the first is held
by the process with SQLite's shared lock, so it is R; no executable
mapping other than the executable contains SQLite; `sqlite_version()` is
`3.53.4`; the database has a `workspace` table and the five `session_v2`
columns and no other workspace-like column. The reader binds, the status
is
`{"state":"available","reason":null,"element":null,"found":null,"consecutive_failures":0,"host":{"version":"2.6.4","channel":"latest"}}`,
and the dashboard reads.

**Example (failure).** A later release declares `workspace_id` as
`INTEGER`. The first snapshot refuses with `schema`, the routes answer
`{"status":"unavailable"}` as today, the status becomes
`{"state":"degraded","reason":"schema","element":"session_v2.workspace_id","found":"INTEGER","consecutive_failures":1,"host":{"version":"2.7.0","channel":"latest"}}`,
and the page shows the structural message of section 4.

## 2. Contract elements

Phase **setup** runs once in `bindPlacementReaderOnHost`, in the order
E1, E2, E3, E4, E5, E6, E7, E17, E8. A failure leaves the reader unbound
for the lifetime. Nothing opens a SQLite connection before E8, and
nothing opens R before the first snapshot. Phase **proof** runs before
and after every snapshot (ADR-011 section 3 and section 4 step 8). Phase
**snapshot** runs inside every snapshot, in the order E9 (step 2
controls), E10, E15, E11, E16, E12, E13, E9 (step 8 checks). Phase
**row** is ADR-011 section 6, outside the reader.

| ID | Phase | Check | Reason code | Status `element` |
| --- | --- | --- | --- | --- |
| E1 | setup | `process.platform === "linux"` | `platform` | `platform` |
| E2 | setup | `ctx.location` is an object; `ctx.location.workspaceID` is absent or `undefined`; and no other own key of `ctx.location` has a name containing `workspace` or `placement` (any case) with a value other than `undefined` | `owner-placed` | `owner-workspace` |
| E3 | setup | Labels only, never a refusal: `ctx.app.version` and `ctx.app.channel` are read once and kept for the status (section 3) and for E6 | — | — |
| E4 | setup | Ignore element 0 of `/proc/self/cmdline`. The remaining arguments include exactly one `--stdio` and no `--service`, or are exactly `serve --service` with support for resolving locked descriptors. | `unsupported-launch` | `launch` |
| E5 | setup | ADR-011 section 1 item 5, P1 only, unchanged (including section 8's empty-value refusals) | `unsupported-config` | the first failing name of `OPENCODE_DB`, `OPENCODE_DISABLE_CHANNEL_DB`, `OPENCODE_TEST_HOME`, `XDG_DATA_HOME`, `HOME` |
| E6 | setup | The candidates are `join(data, "opencode.db")` and, when the channel is a non-empty string, `join(data, "opencode-" + channel with every character outside [a-zA-Z0-9._-] replaced by "-" + ".db")`, where `data` is ADR-011 section 2's data directory. `realpath(data) === data` | `data-directory` | `data-directory` |
| E7 | setup, then proof | **At setup:** ADR-011 section 3 is evaluated on each candidate. Exactly one must pass. It becomes R for the lifetime. Service mode also requires the uniqueness and identity checks below. **Per read** apply section 3 on R. | setup: `database-not-held` (none passes), `database-ambiguous` (both pass), `proc-unreadable`; per read: `file-identity`, `descriptors`, `locks`, `proc-unreadable` | `database-binding` |
| E17 | setup | **Single SQLite library.** Read `/proc/self/maps`. For every mapping with `x` permission that names a file, take its identity from the line's own device and inode fields. Ignore the mapping when that identity equals `stat("/proc/self/exe")`, which resolves to the running file even when it was replaced on disk. Every other such file must open by its path as a regular file whose `fstat` identity equals the line's identity, and must not contain the 16 bytes `SQLite format 3\0` (SQLite's database header string, which any native SQLite implementation carries), streamed once. Each identity is scanned at most once. Mappings named `[vdso]`, `[vsyscall]`, `[anon:…]` or with no name are not files and are ignored. A mapping whose name ends in ` (deleted)` or starts with `/memfd:` fails. | `sqlite-library` (a file contains the string), `loaded-code-unreadable` (cannot stat, open or read, deleted, memfd) | `loaded-code` |
| E8 | setup | On a separate `:memory:` connection, `SELECT sqlite_version()` matches `^3\.(\d+)\.(\d+)$` and (minor, patch) ≥ (53, 4). A failure binds an already latched reader, as today. | `engine-version` | `sqlite_version`; `found` = the returned string if it is at most 32 characters of `[0-9.]`, else `null` |
| E9 | snapshot | ADR-011 section 4 step 2 controls and step 8 release and lock checks, unchanged, with their latches | `persist-wal`, `journal-size-limit`, `close-residue`, `release-unverifiable`, `post-close-locks`, `post-close-identity`, `close-failed`, `lifecycle-failure` | `engine-controls` |
| E10 | snapshot | `SELECT id FROM migration LIMIT 1001` (still the statement that acquires the read snapshot): at most 1,000 rows, every `id` a string. **No comparison with any list.** | `migration-table` | `migration` |
| E15 | snapshot | **Guard G1 (D-1).** `SELECT name FROM pragma_table_info('workspace')` returns a row whose `name` is `id` | `workspace-table` | `workspace.id` |
| E11 | snapshot | `SELECT name, type, pk FROM pragma_table_info('session_v2')` (statement unchanged): `id` declared `TEXT` with `pk = 1`; `project_id`, `workspace_id`, `directory` declared `TEXT`; `time_updated` declared `INTEGER` (case-insensitive, as today). Other columns are ignored by this element. | `schema` | `session_v2.<first failing column, in the order listed>`; `found` = its declared type (at most 32 characters of `[A-Za-z0-9 ()_,]`, else `null`), or `null` when the column is missing |
| E16 | snapshot | **Guard G2 (D-1).** In the same `pragma_table_info('session_v2')` rows, no column other than `workspace_id` has a name containing `workspace`, `placement` or `location` (any case). None matches at `v2.5.1`, `v2.6.1` or `v2.6.4`. | `placement-column` | `session_v2.<that column>` (the first in table order); `found` = `null` |
| E12 | snapshot | Row shape, unchanged (`src/placement-reader.ts:535–536` at `4c56b22e`) | `row-shape` | `session_v2-row` |
| E13 | snapshot | `PRAGMA journal_mode` returns `wal` | `journal-mode` | `journal-mode` |
| E14 | row | ADR-011 section 6, unchanged: project, directory, `typeof(workspace_id) = 'null'`, update time against the native record; a binding contradiction makes the snapshot unavailable | row refused, or `contradiction` for the snapshot | `session_v2-agreement` |

**Service mode (E4, E7).** The stock Linux service can merge environment
configuration after fixing its data root (ADR-011 section 2). The default
path computed by Loom still has to pass every E5–E7 check. At setup, also
account for every SQLite main-file shared lock held by this PID (POSIX
READ, bytes 1073741826–1073742335, excluding waiters). Match each device
and inode to the process's own open descriptors, resolve the matching
descriptor paths, and check each resolved identity. A missing or changed
descriptor fails with `proc-unreadable`. Exactly one distinct path named
`opencode.db` or `opencode-<sanitized channel>.db` across all roots must
remain, and it must be R. A mismatch refuses with `database-not-held` and
a second path with `database-ambiguous`. These paths are discarded. They
cannot supply additional candidates. The main-file device and inode proven
at setup must still agree before each snapshot. A replacement latches
`file-identity` before any SQLite open. The check uses neither service
configuration nor the original process environment.

**Removed.** The profile lookup (`unsupported-host`), the executable
digest and channel-to-build match (`artifact`), the inventory comparison
(`migration-inventory`), the release-channel list, and the requirement
that the first argument of a stdio launch is `serve`. `src/host-version.ts` stops being an
input of the placement reader and of `familyQualified`.

**Rules.**

- No element compares `ctx.app.version` with anything.
- Within a phase, elements run in the order given above, and the first
  failure is the reported one.
- The thresholds and patterns (SQLite 3.53.4, 1,000 migration rows, 64
  code units, `workspace` and `placement` for E2, `workspace`, `placement` and `location` for E16, the 16-byte header string) are
  constants in source. No configuration, environment variable, option or
  file changes them.
- **G1 and G2 fail closed.** They refuse whenever their statement fails
  or returns rows that cannot be read as strings. They are lifted only by a
  reviewed Loom change backed by recorded release evidence (BR-011 D-1).
  The G2 pattern must not be narrowed to names seen in checked releases.
- **E17's scope.** It proves that, at setup, no native code other than
  the running executable that could contain SQLite is mapped. The host's
  database connection is open before plugin setup (ADR-018, premise
  table), so its library is among the mappings checked. A library mapped
  later cannot be the one serving the host's already open connection.
  E17 does not cover a second SQLite copy inside the executable itself;
  the watch tracks that through W17 and W19–W21.
- **`found` for `schema` does not say why the column failed.** It is
  `null` when the column is missing, when its declared type is empty, and
  when the type is longer than 32 characters or has other characters. It
  is the declared type when `id` has type `TEXT` but is not the primary
  key. The section 4.1 wording is therefore neutral ("isn't declared the
  way the dashboard reads it") and never claims "missing" for `schema`.
- **Filesystems where `/proc` and `stat` disagree on identity.** E17
  compares the device and inode that `/proc/self/maps` prints with
  `stat`/`fstat`, as ADR-011 section 3 does for `/proc/locks`. On btrfs
  subvolumes and overlay filesystems these can differ. E17 then fails
  closed with `loaded-code-unreadable` (a mapped file whose `fstat` does
  not match its maps line), and the section 3 proof fails closed at
  setup with `database-not-held` when R lies on such a filesystem. The
  supported envelope is local filesystems where they agree. Observed
  read-only on 2026-12-19 on the user's running 2.6.3 server: every
  executable mapping's maps identity equals `stat` for the ext2/3/4-family
  root filesystem (system libraries, the executable) and for tmpfs (Bun's
  add-ons in `/tmp`), and the replaced executable, shown ` (deleted)`,
  equals `stat("/proc/<pid>/exe")` (`fc01:29146122`). For R, ext4 was
  observed in ADR-011 W1 (2.5.1) and the same device in this inspection
  (2.6.4).
- **E17 relies on how Bun loads add-ons today.** Bun extracts the native
  add-ons embedded in a compiled executable to ordinary readable files
  (observed on 2.6.4: three files under `/tmp/.bun-<uid>-…`) and maps them
  from there. If a Bun release loaded them from `memfd`, unlinked them
  after loading, or shipped the runtime as a shared library mapped beside
  the executable, E17 fails closed (`loaded-code-unreadable`, or
  `sqlite-library` for a runtime library that carries SQLite). The source
  watch does not show this; only installed acceptance on that release
  does. **Accepted miss:** an add-on whose SQLite code is packed or
  compressed on disk does not carry the header string in readable form,
  and E17 does not detect it.
- **Loom's connection stays on one thread.** The placement connection,
  the `:memory:` probe connection and every statement prepared on them
  are created, used, finalized and closed on the JavaScript thread that
  runs the placement source. They are never passed to, or used from, a
  Worker: in SQLite's multi-thread mode, which Bun configures, one
  connection used from two threads is not serialized (ADR-018 section 5,
  R-1). A static test pins that the reader module neither imports nor
  posts to a Worker.
- **Residual, not checked.** Code in the host process that opens and
  closes R, `-wal` or `-shm` as a plain file releases the process's POSIX
  locks on it (ADR-018 section 5). Loom never reads R or its sidecars as
  files.
- **Positive absence of a Session, without a version** (amends ARS-025
  section 4.3). A rejected native `get` of Session X is an established
  loss (ARS-025 step 5a) when the rejection is an object whose `_tag` is
  exactly one of the closed set `"Session.NotFoundError"` and
  `"SessionNotFoundError"`, whose `name`, if present, equals that same
  `_tag`, and whose `sessionID` is a string equal to X's ID. Every other
  rejection stays a transient failure (step 5b), as before. The rule does
  not read `ctx.app.version`. A tag is never matched by pattern, prefix,
  substring or message. Source: 2.5.1 raises the internal
  `Session.NotFoundError` (observation `04b34a51`). The promise adapter of
  2.6.1 raises `SessionNotFoundError`, and that adapter is byte-identical
  at `v2.6.4` (`packages/plugin/src/promise/adapter.ts:33,226,325`).
  Accepting either tag on any release is safe: admission is unchanged
  (any rejection means "not admitted"), so a wrong match can only end a
  continuation as "no longer available" instead of offering Retry. It
  never admits anything. A release that renames the error degrades to a
  transient failure (Retry), and the watch reports it (W22).
- `dashboard-family` is available exactly when `dashboard-placement` is:
  `familyQualified` is `true` once the reader has bound and `false`
  before and otherwise.

## 3. Compatibility status

One value per plugin lifetime, owned by the placement source
(`src/dashboard-placement.ts`), updated synchronously by the binding's
settle continuation and by every snapshot result.

```ts
type DashboardCompatibility = {
  state: "starting" | "available" | "degraded" | "unsupported" | "latched" | "stopped"
  reason: string | null      // a reason code of section 2, or null
  element: string | null     // the element name of section 2, or null
  found: string | null       // only for E8 and E11, as section 2 bounds it
  consecutive_failures: number  // unavailable snapshots since the last available one; 0 unless state is "degraded"
  host: { version: string | null; channel: string | null }
}
```

| State | When | `reason`, `element`, `found` |
| --- | --- | --- |
| `starting` | binding not settled | `null` |
| `available` | bound, not latched, and no snapshot yet or the last snapshot available | `null` |
| `degraded` | bound, not latched, and the last snapshot unavailable for a non-latching reason | that snapshot's values |
| `unsupported` | a setup element failed (E1, E2, E4–E7, E17) | that element |
| `latched` | E8 failed, or any latching per-read element | the element that latched |
| `stopped` | disposed, or bound after stop | `null` |

- `host.version` is `ctx.app.version` if it is a string of at most 64
  characters matching `^[0-9A-Za-z.+_-]+$`, else `null`. `host.channel`
  applies the same rule to `ctx.app.channel`. These are display values
  only.
- `consecutive_failures` resets to `0` on an available snapshot and counts
  each unavailable one; it never exceeds 1,000,000.
- The status never holds a path, file name, Session ID, handle, title,
  row value or error message text. A row refusal (E14) does not change the
  status.
- Keys are emitted in the order of the type above.

**Proposed amendment ([ARD-022](../design/ard-022-cross-project-session-discovery.md); not implemented).**
The status object is unchanged. Section 2's rule "No element compares
`ctx.app.version` with anything" stands without exception. D-1's guards G1
and G2 now protect every project and directory in the verified database
(user decision `6b6d333d`), with the same codes and messages.

Watch additions (section 6):

- **W23** blob of `packages/core/src/session/cwd-store.ts`: the
  execution-directory key that ARD-022 decision 3 checks for grouping.
- **W24** blob of `packages/core/src/plugin/host.ts`: the plugin's
  `session.list` and `session.get` wiring to global reads.
- **W25** blob of `packages/protocol/src/groups/session.ts`: no Location
  middleware on `session.list` and `session.get`.
- **W26** blob of `packages/core/src/session/store.ts`: optional list
  filters (`ListAllInput`).

Like every watch fact, they open an issue and never gate support.

### 3.1 The status route

`POST /dashboard/status`, request body `{}`. Same listener, loopback
binding and cross-site request checks as every ARS-025 route; no Session
handle; no title observation (ARS-022 P3: title-neutral). Response: HTTP
200 with the JSON object of section 3. Any other body is HTTP 400 with the
listener's existing malformed-request answer. The route answers in every
state, including before the reader binds, because it is served by the
placement source and not by the dashboard owners of ARS-025 section 12.1.

### 3.2 `loom_agents`

The `loom_agents` result gains the key `dashboard`, with the section 3
object, as the last key of `result`. It is present whenever the plugin
lifetime has a placement source, and `null` otherwise.

## 4. Messages

### 4.1 Page

**Where it applies.** On every route that can answer the unavailable
body: the rail, select, Timeline (first page and continuation), entry and
statistics. Each time such an answer arrives, the page posts
`/dashboard/status` once. What it shows depends on the state:

- **State other than `available`** (`starting`, `degraded`,
  `unsupported`, `latched`, `stopped`): the cause is the dashboard's
  access to OpenCode, not this Session. On the rail with no earlier
  answer to keep (the case that today shows `src/dashboard-page.ts:1141`),
  the message replaces the view. On every other route, and on a rail
  continuation, the message is shown in that route's existing view, in
  place of its generic sentence, and the view keeps its own controls and
  its way back (DS-004: **Back to Sessions**, the return key). "History
  isn't available for this Session right now" is not shown in this case,
  because it wrongly points at the Session.
- **State `available`**: the dashboard reads OpenCode normally, so the
  cause is this Session (deleted, moved, renamed out of scope, or a stale
  handle). The route keeps its existing view and wording unchanged
  (ARS-025, DS-004). Only on the rail with no earlier answer is the
  `available` row below shown.
- `changed` and `interrupted` bodies are not the unavailable body. They
  keep their existing views and do not post the status.

The status route is title-neutral (section 3.1), so this adds no title
observation. The status describes the most recent snapshot. It is read
right after the answer, so it normally describes that answer's own read;
a concurrent request may have taken a newer one, which is accepted,
because both describe the same dashboard access.

The page shows the message for the state and reason,
followed by "OpenCode <host.version>" when `host.version` is not null,
or "OpenCode did not report its version" when it is null. The text
"reopen this page after Loom has restarted" is removed.

**When the status request itself fails**, on every route including the
Session routes, the cause is unknown, so the page must not blame the
Session. It shows the route's view, with its controls and way back, with
this text in place of the generic sentence (Retry control: yes):

- network failure (no HTTP answer): "Loom isn't answering. Retry.";
- any HTTP answer other than a section 3 object (another status, a
  malformed or unexpected body): "Loom couldn't say why this isn't
  available right now. Retry."

"History isn't available for this Session right now" is shown only for
status `available`.

**Heading.** Wherever the page shows an access reason (any state other
than `available`) or one of the two texts above, the view's heading is
"Dashboard unavailable". It replaces headings that name another cause,
such as "This view changed" on the entry and rail-continuation views.
Status `available` keeps each route's existing heading.

`<v>` is `host.version` or "this version"; `<element>` and `<found>` are
the status values.

| State, reason | Text (exact) | Retry control |
| --- | --- | --- |
| `starting` | Loom is still checking this OpenCode instance. Retry in a moment. | yes |
| `unsupported`, `platform` | The dashboard reads OpenCode's database only on Linux. | no |
| `unsupported`, `owner-placed` | This OpenCode instance is running inside a workspace. The dashboard serves only instances outside a workspace. | no |
| `unsupported`, `unsupported-launch` | This OpenCode launch is unsupported. Use the default OpenCode service or start OpenCode with `opencode --standalone`. | no |
| `unsupported`, `unsupported-config` | The dashboard reads only OpenCode's default database location, and <element> changes it here. | no |
| `unsupported`, `data-directory` | OpenCode's data directory is reached through a symbolic link, so Loom can't confirm which database file OpenCode uses. | no |
| `unsupported`, `database-not-held`, `database-ambiguous`, `proc-unreadable` | Loom couldn't confirm which database file OpenCode <v> is using (<reason>). The dashboard stays off for this OpenCode process. Restarting OpenCode may help if the database was moved or replaced. | no |
| `unsupported`, `sqlite-library`, `loaded-code-unreadable` | This OpenCode process has loaded native code that Loom can't rule out as a second copy of SQLite (<reason>), so reading its database might not be safe. The dashboard stays off for this OpenCode process. | no |
| `latched`, `engine-version` | OpenCode <v> runs SQLite <found or "of an unknown version">. The dashboard needs SQLite 3.53.4 or later. | no |
| `latched`, any other | The dashboard stopped reading OpenCode's database to keep it safe (<reason>). Restart OpenCode to try again. | no |
| `degraded`, `schema`, `migration-table`, `workspace-table`, `placement-column`, `row-shape`, `journal-mode` | OpenCode <v>'s database isn't in the form the dashboard reads (<element>, then: for `schema`, " isn't declared the way the dashboard reads it", followed by "; its declared type is <found>" when `found` is not null; for `workspace-table`, " is missing"; for `placement-column`, " is new"; for the others, nothing). The dashboard stays off for this OpenCode until Loom supports the change. | no |
| `degraded`, any other, `consecutive_failures` < 3 | Loom couldn't read OpenCode's database just now (<reason>). Retry. | yes |
| `degraded`, any other, `consecutive_failures` ≥ 3 | Loom hasn't been able to read OpenCode's database for the last <consecutive_failures> tries (<reason>). Retry; if it keeps failing, restart OpenCode. | yes |
| `available` | This OpenCode instance isn't providing its Session catalog right now. That does not mean there are no Sessions. Retry. | yes |
| `stopped` | This OpenCode instance is shutting down. | no |

The page escapes every inserted value as text and never shows the
status's JSON.

### 4.2 Warning line

On each change of (`state`, `reason`, `element`), except into `available`
and into `starting`, the placement source calls the existing `warn` once
with exactly:

`Loom: dashboard <state>: <reason> (<element>[ = <found>]); OpenCode <version or "unknown"> channel <channel or "unknown">`

The existing de-duplication of `warn` stays. This is best effort: the
plugin API has no log domain, and the serving child's stderr is not part
of OpenCode's log file. Sections 4.1 and 3.2 are the surfaces the user
relies on.

## 5. Inputs and statements (amends ADR-011 section 8 and ADR-012 section 5)

- **Added inputs:** `/proc/self/maps`; `stat` and a streamed read of each
  executable file it names other than the running executable (E17),
  searched only for the 16-byte header string and not kept; `stat` of
  `/proc/self/exe` (identity only, no read).
- **Removed input:** the streamed read of `/proc/self/exe`.
- **Unchanged inputs:** `ctx.app.version` (status only), `ctx.app.channel`,
  `ctx.location`, `/proc/self/cmdline`, the five environment names,
  `/proc/self/fd`, `/proc/locks`. `/proc/self/environ` is never read.
- **SQL allowlist:** one statement is added on the placement connection,
  `SELECT name FROM pragma_table_info('workspace')` (E15), from the same
  built-in `pragma.c` module ADR-011 section 4 already covers. E16 uses
  the existing `session_v2` statement.

## 6. Release watch

Workflow `.github/workflows/opencode-release-watch.yml`, triggered by
`schedule` (daily) and `workflow_dispatch`. It runs no OpenCode code and
never commits.

**Jobs.**

1. `compare`, permissions `contents: read` only. It finds the newest
   `@opencode/cli` version on npm, fetches the matching OpenCode tag as
   text (`git fetch --depth=1` of the tag; nothing in it is executed), and
   runs Loom's own script `scripts/opencode-release-facts.ts`. The script
   extracts the facts below and writes them as JSON in the baseline's
   format. It compares them with
   `tests/fixtures/opencode-release-watch/baseline.json` and uploads the
   facts and the list of differences as an artifact.
2. `report`, permissions `issues: write`, needs `compare`. It runs only
   Loom's own script on the artifact. It opens one issue labelled
   `host-compat-watch` when the list of differences is not empty and no
   open issue with that label names the same version.

**Facts** (the baseline holds the same keys):

| ID | Fact |
| --- | --- |
| W1–W16 | Blob IDs of `packages/cli/src/database-path.ts`, `packages/util/src/global-roots.ts`, `packages/util/src/global.ts`, `packages/cli/src/server-process.ts`, `packages/cli/src/commands/handlers/serve.ts`, `packages/cli/src/services/standalone.ts`, `packages/cli/src/util/process.ts`, `packages/core/src/database/database.ts`, `packages/core/src/database/migration.ts`, `packages/core/src/session/sql.ts`, `packages/core/src/workspace/sql.ts`, `packages/core/src/location.ts`, `packages/schema/src/location.ts`, `packages/core/src/session/info.ts`, `packages/core/src/session/projector.ts`, `packages/server/src/handlers/session.ts` |
| W17 | `packageManager` of the root `package.json` (the Bun version) |
| W18 | Blob ID of `packages/core/src/location-services.ts` (database open before plugin setup) |
| W19 | The `#sqlite` entry of `packages/core/package.json` `imports` |
| W20 | Blob ID of `packages/core/src/database/sqlite.bun.ts` |
| W21 | The `@effect/sql-sqlite-bun` version: its specifier in `packages/core/package.json` and, when that is `catalog:`, the version in the root `package.json` catalog |
| W22 | Blob ID of `packages/plugin/src/promise/adapter.ts` (the Session-not-found error shape) |
| S1 | The `CREATE TABLE` text of `session_v2` and of `workspace` in `packages/core/src/database/schema.gen.ts`, whitespace-normalized |
| S2 | The ordered migration IDs of `packages/core/src/database/migration.gen.ts` |

**Baseline.** Generated by the same script from a tag
(`--baseline <tag>`), never written by hand. It changes only through an
ordinary reviewed pull request, after an architect has read the issue for
the release it records. The first baseline is generated from `v2.6.4`.

**What an issue leads to.** The architect reads the changed facts. If a
change alters a meaning Loom relies on, a Loom change refuses that release
on the affected element (BR-011: recorded evidence may only add such a
refusal, or lift a D-1 guard refusal). Otherwise the baseline is
regenerated. An installed Loom never reads the baseline, the issue or the
network.

**Deferred.** A native contract run and the placement-meaning probe
(BR-011 "Placement meaning per release") are not part of the watch until
they are shown to work in CI without credentials. Until then they are
done in installed acceptance, and BR-011's follow-up obligation is met by
the source watch plus that installed check.

## 7. Conformance verification

Specification checks (now): every reason code in section 2 has exactly
one state and one section 4.1 row; every state of section 3 has a row.

Implementation tests (owner: coder; review: reviewer):

1. **Version independence.** A synthetic host with a conforming database
   binds and admits with `ctx.app.version` absent, `""`, `"9.9.9"`,
   `"2.5.1"`, `"2.6.1"` and `"2.6.4"`, and with an executable whose bytes
   match no earlier profile. A static test: no import of `host-version.js`
   from `placement-reader.ts` or `dashboard-placement.ts`, and
   `familyQualified` derives from the binding only.
2. **One fixture per element**, each producing its reason code, element,
   `found` and state:
   - E2: `workspaceID` set; a key `workspaceRef` with a value; a key
     `placement` with a value (all refuse); a key `workspaceRef` set to
     `undefined` (admits).
   - E4 admits `serve --stdio --port 0`, `x serve --stdio` and the stock
     `serve --service` with descriptor proof. It refuses two `--stdio`
     flags, mixed launches and other service argument combinations.
     Exercise both service startup orders with
     `python3 qualification/installed_service_history.py` on Linux. Add
     `--mixed` for service and standalone ownership handover in both orders.
   - E6–E7: channel `latest` with only `opencode.db` held; channel
     `local` with only `opencode-local.db` held (both admit); both held
     (`database-ambiguous`); neither held (`database-not-held`); a channel
     with `/` sanitized.
   - E17: a synthetic maps file listing a library that contains the
     header string (`sqlite-library`); one that does not (admits); a
     deleted mapping and a `/memfd:` mapping (`loaded-code-unreadable`);
     the executable's own mapping, also when shown ` (deleted)` (ignored,
     matched by identity).
   - E8: `3.53.3` (refuse), `3.53.4` and `3.54.0` (admit), `4.0.0`
     (refuse).
   - E10: an older and a newer migration list than 2.6.1's (both admit);
     1,001 rows (refuse).
   - E15: no `workspace` table; a `workspace` table without `id` (both
     refuse).
   - E11: `directory` missing; `workspace_id` declared `INTEGER`.
   - E16: added columns `workspace_ref`, `PlacementID` and `location_id`
     (each refuses); an added column `time_busy` (admits).
   - Positive absence: with `ctx.app.version` `"2.5.1"`, `"2.6.1"`,
     `"2.6.4"`, `"9.9.9"` and absent, both tags with a matching
     `sessionID` are a loss (5a); a mismatched `sessionID`, a different
     `name`, `"NotFoundError"`, `"Session.NotFound"` and a non-object are
     transient (5b). A static test: `native-session-loss.ts` has no
     version parameter and no version table.
3. **Unchanged guarantees.** ADR-011 K1–K12 and the latch set pass with
   the inventory comparison removed; a test pins that E10 is still the
   first statement after `BEGIN`, and that nothing opens R before the
   first snapshot or any SQLite connection before E8.
4. **Status.** The route answers in each state with the exact key order,
   before binding and after dispose; values are sanitized per section 3;
   no path, file name, ID or handle appears (property test over the
   reader's evidence and E17's inputs).
5. **Page.** On select, Timeline (first page and continuation), entry and
   statistics: an unavailable answer with status `degraded` or
   `unsupported` shows the section 4.1 message inside the route's view
   with its way back, and not "History isn't available for this Session
   right now"; the same answer with status `available` shows the route's
   existing view unchanged. A failed status request (network failure, and
   separately a non-200 or malformed answer) shows the matching text of
   section 4.1, never the Session-specific text. Every access-reason view,
   including entry and a rail continuation, has the heading "Dashboard
   unavailable", not "This view changed". Each section 4.1 row renders its text, including the switch
   at three consecutive failures; a hostile `host.version` is rejected by
   section 3 and never reaches the DOM; the old restart text is absent.
6. **Warning line.** Exactly one line per change, in the section 4.2
   format.
7. **Installed acceptance on 2.6.4** (owner: reviewer): ADR-018
   "Confirmation", including E17 on the real process (expected: the three
   Bun-extracted add-ons and the system libraries contain no header
   string, as observed read-only on 2026-12-19).
8. **Release watch.** With a baseline generated from `v2.6.1`, a run for
   `v2.6.4` reports exactly the facts that differ between those tags. With
   a baseline from `v2.6.4`, it reports none. `report` opens no duplicate
   issue.

### Implementation status

Sections 2–5 and conformance items 1–6 are implemented and tested with
fixtures on `impl/ars-026-release-independent-dashboard-e3d57090`. Item 7 (installed acceptance, owner: reviewer) and
item 8 with section 6 (the release watch) are not done. Where this
specification leaves a value open, the implementation chooses as follows:

- `element` is `null` for the per-read reasons that section 2 gives no
  element: `busy`, `open-failed`, `sqlite-error`, `internal-error`,
  `reentrant` and `invalid-ids`. The page shows them with the "any
  other" degraded rows.
- The E11 and E16 column name is reported only when it is at most 64
  characters of `[A-Za-z0-9_]`; otherwise `element` is `session_v2` and
  the name is not shown.
- In the warning line, a `null` reason or element is written `none`
  (for example `dashboard stopped: none (none)`).
- A binder that throws instead of answering leaves the status
  `unsupported` with reason `internal-error` and no element; the page shows
  the generic unsupported text "The dashboard can't read OpenCode's
  database here (<reason>). The dashboard stays off for this OpenCode
  process."
- Section 4.1 on the Session routes (as amended at `a334e66` and
  `2842980`): the page does not call the select route
  (`/catalog/session`); it opens a Session with the Timeline's first
  page, so "select" is that open. Only a section 3 status with state
  `available` keeps a route's view, wording and heading. Any other state,
  and a failed status request (its two neutral texts), replaces the
  route's own generic sentence and heading:
  - the Timeline's unavailable panel, on a first page, a continuation, a
    reload or a redisplay: heading "Dashboard unavailable", and the text
    in place of its sentence;
  - the changed view, where the route already showed it (an entry, a
    rail continuation, an entry link, or a return that reads on or
    re-reads opened entries): heading "Dashboard unavailable" in place of
    "This view changed", and the text in place of its sentence;
  - statistics: the Recorded activity sentence only. The team and
    skill-load sentences stay, and so does the Session view's heading,
    which is the Session's title, not a cause;
  - the rail with no earlier answer: heading "Dashboard unavailable" for
    every state but `available`, whose row keeps "Catalog unavailable".
  These views keep their existing controls: the Session view's way back,
  the changed view's Start again, and the rail's Retry. Where the text's
  row has a Retry control (and for both failed-status texts), the
  Timeline panel shows its own Retry button, which reads the Timeline
  again, and Recorded activity shows its existing Retry, which reads the
  statistics again. Both are native buttons with the page's focus ring.
  A Timeline read again (the panel's Retry, Reload, or choosing Timeline)
  that is still unavailable announces the panel's heading and text, not
  "Timeline.". After the panel's Retry, focus stays on Retry while it is
  shown; otherwise it goes to the Timeline heading.

## Depends on

- [ADR-018 — runtime data contract](../decisions/adr-018-opencode-host-data-contract-compatibility.md)
- [ADR-011 — database workspace admission](../decisions/adr-011-database-workspace-admission.md)
- [ARS-025 — family dashboard projection and wire](ars-025-family-dashboard-projection-and-wire.md)
