---
type: Architectural Specification
title: "ARS-026 — OpenCode host data contract and dashboard compatibility status"
description: "Exact realization of ADR-018: the contract elements E1–E14 the placement reader checks on any OpenCode release (setup, per-read binding, engine, schema, per-row agreement), their reason codes and lifetimes; the compatibility status object, its POST /dashboard/status route and its loom_agents field; the page and warning text per reason; the release watch's watched files W1–W17 and ledger row; and conformance tests. Replaces ADR-012's version profile and digest checks for dashboard-placement and dashboard-family only."
tags: [loom, dashboard, opencode, compatibility, admission, wire, specification]
timestamp: 2026-12-19T00:00:00Z
---

# ARS-026 — OpenCode host data contract and dashboard compatibility status

**Status:** Proposed with [ADR-018](../decisions/adr-018-opencode-host-data-contract-compatibility.md).
Sections 1–4, 6 and 7 do not depend on owner decision D-1. Section 2.6
gives the one addition D-1 option B would make; under option A it does not
apply. Not implemented.

## 1. Purpose and scope

The placement reader (ADR-011, `src/placement-reader.ts`) and the
dashboard page must agree on two things: which facts about the serving
OpenCode process and its database must hold for the dashboard to read
it, and how a failure is reported. This replaces the version-profile and
executable-digest checks of ADR-012 for `dashboard-placement` and
`dashboard-family`. Everything in ADR-011 that this document does not
name is unchanged: the section 3 proof, the section 4 per-read order,
finalization and latches, section 5 effects, section 6 eligibility,
section 7 route coverage and section 8's allowlist (except the inputs in
section 5 below).

**Example (success).** OpenCode 2.6.4 reports channel `latest`; the
serving child's arguments are `serve --stdio --port 0`; R is
`<home>/.local/share/opencode/opencode.db`; the process holds R with
SQLite's shared lock; `sqlite_version()` is `3.53.4`; `session_v2` has the
five columns. The reader binds, the status is
`{"state":"ready","reason":null,"element":null,"found":null,"host":{"version":"2.6.4","channel":"latest"}}`,
and the dashboard reads.

**Example (failure).** A later release declares `workspace_id` as
`INTEGER`. The first snapshot refuses with `schema`, the routes answer
`{"status":"unavailable"}` as today, the status becomes
`{"state":"ready","reason":"schema","element":"session_v2.workspace_id","found":"INTEGER","host":{"version":"2.7.0","channel":"latest"},"last_read":"unavailable"}`,
and the page shows the schema message of section 4.

## 2. Contract elements

Phase **setup** runs once in `bindPlacementReaderOnHost`, in the listed
order, and a failure leaves the reader unbound for the lifetime. Phase
**proof** runs before and after every snapshot (ADR-011 section 3 and
section 4 step 8). Phase **snapshot** runs inside every snapshot.
Phase **row** is ADR-011 section 6, outside the reader.

| ID | Phase | Check | Reason code | Status `element` |
| --- | --- | --- | --- | --- |
| E1 | setup | `process.platform === "linux"` | `platform` | `platform` |
| E2 | setup | `ctx.location.workspaceID === undefined` | `owner-placed` | `owner-workspace` |
| E3 | setup | `ctx.app.channel` is a non-empty string of at most 64 code units | `host-channel` | `ctx.app.channel` |
| E4 | setup | `/proc/self/cmdline`, ignoring element 0: element 1 is `serve`; `--stdio` appears exactly once; `--service` does not appear. Every other argument is ignored. | `unsupported-launch` | `launch` |
| E5 | setup | ADR-011 section 1 item 5, P1 only, unchanged (including the empty-value refusals of section 8) | `unsupported-config` | the first failing name of `OPENCODE_DB`, `OPENCODE_DISABLE_CHANNEL_DB`, `OPENCODE_TEST_HOME`, `XDG_DATA_HOME`, `HOME` |
| E6 | setup and proof | R = `join(data, name)` where `data` is ADR-011 section 2's data directory and `name` is `opencode.db` when the channel is one of `latest`, `dev`, `beta`, `next`, `prod`, else `opencode-<channel with every character outside [a-zA-Z0-9._-] replaced by ->.db`; `realpath(dirname(R)) === dirname(R)` | `data-directory` | `data-directory` |
| E7 | proof | ADR-011 section 3, unchanged: file identities, descriptors, lock rows | `file-identity`, `descriptors`, `locks`, `proc-unreadable` | `database-binding` |
| E8 | setup | On a separate `:memory:` connection, `SELECT sqlite_version()` matches `^3\.(\d+)\.(\d+)$` and (minor, patch) ≥ (53, 4). A failure binds an already latched reader, as today. | `engine-version` | `sqlite_version`, `found` = the returned string if it is at most 32 characters of `[0-9.]`, else `null` |
| E9 | snapshot | ADR-011 section 4 step 2 controls and step 8 release and lock checks, unchanged, with their latches | `persist-wal`, `journal-size-limit`, `close-residue`, `release-unverifiable`, `post-close-locks`, `post-close-identity`, `close-failed`, `lifecycle-failure` | `engine-controls` |
| E10 | snapshot | `SELECT id FROM migration LIMIT 1001` (still the statement that acquires the read snapshot): at most 1,000 rows, every `id` a string. **No comparison with any list.** | `migration-table` | `migration` |
| E11 | snapshot | `pragma_table_info('session_v2')`: `id` declared `TEXT` with `pk = 1`; `project_id`, `workspace_id`, `directory` declared `TEXT`; `time_updated` declared `INTEGER` (case-insensitive, as today). Other columns are ignored. | `schema` | `session_v2.<first failing column, in the order listed>`; `found` = its declared type (at most 32 characters of `[A-Za-z0-9 ()_,]`, else `null`), or `null` when the column is missing |
| E12 | snapshot | Row shape, unchanged (`src/placement-reader.ts:535–536` at `4c56b22e`) | `row-shape` | `session_v2-row` |
| E13 | snapshot | `PRAGMA journal_mode` returns `wal` | `journal-mode` | `journal-mode` |
| E14 | row | ADR-011 section 6, unchanged: project, directory, `typeof(workspace_id) = 'null'`, update time against the native record; a binding contradiction makes the snapshot unavailable | row refused, or `contradiction` for the snapshot | `session_v2-agreement` |

**Removed.** The profile lookup (`unsupported-host`), the executable
digest and channel-to-build match (`artifact`), and the inventory
comparison (`migration-inventory`). `src/host-version.ts` stops being an
input of the placement reader and of `familyQualified`.

**Rules.**

- No element reads `ctx.app.version`. It is read only for the status
  (section 3).
- Elements are evaluated in table order within a phase; the first failure
  is the reported one.
- The thresholds (SQLite 3.53.4, 1,000 migration rows, 64 code units) are
  constants in source. No configuration, environment variable, option or
  file changes them.
- Under ADR-018's capability rule, `dashboard-family` is available exactly
  when `dashboard-placement` is: the family gate (`familyQualified`) is
  `true` once the reader has bound and `false` before and otherwise.

### 2.6 D-1 option B only (not part of the contract under option A)

If the owner chooses option B, E15 is added in phase snapshot, after E11:
`SELECT EXISTS (SELECT 1 FROM workspace)` is `0`, or the reported version
is in a frozen source list of versions with a passed release-watch row;
otherwise `workspace-meaning-unchecked`, element `workspace`. A missing
`workspace` table counts as `0`. The statement joins ADR-011 section 8's
allowlist; it reads no column value.

## 3. Compatibility status

One value per plugin lifetime, owned by the placement source
(`src/dashboard-placement.ts`), updated synchronously by the binding's
settle continuation and by every snapshot result.

```ts
type DashboardCompatibility = {
  state: "starting" | "ready" | "unsupported" | "latched" | "stopped"
  reason: string | null      // a reason code of section 2, or null
  element: string | null     // the element name of section 2, or null
  found: string | null       // only for E8 and E11, as section 2 bounds it
  host: { version: string | null; channel: string | null }
  last_read?: "available" | "unavailable"   // only when state is "ready" and a read has happened
}
```

| State | When | `reason`, `element`, `found` |
| --- | --- | --- |
| `starting` | binding not settled | `null` |
| `ready` | bound and not latched | `null` when no read has happened or the last read was available; otherwise the last unavailable read's values, with `last_read: "unavailable"` |
| `unsupported` | a setup element failed (E1–E7 at setup) | that element |
| `latched` | E8 failed, or any latching per-read element | the element that latched |
| `stopped` | disposed, or bound after stop | `null` |

- `host.version` is `ctx.app.version` if it is a string of at most 64
  characters matching `^[0-9A-Za-z.+_-]+$`, else `null`. `host.channel`
  applies the same rule to `ctx.app.channel`. These are display values
  only.
- The status never holds a path, Session ID, handle, title, row value or
  error message text. A row refusal (E14) does not change the status.
- Keys are emitted in the order of the type above; `last_read` is absent
  unless stated.

### 3.1 The status route

`POST /dashboard/status`, request body `{}`. Same listener, loopback
binding and cross-site request checks as every ARS-025 route; no Session
handle; no title observation (ARS-022 P3: title-neutral). Response: HTTP
200 with the JSON object of section 3. Any other body is HTTP 400 with the
existing malformed-request answer of the listener. The route answers in
every state, including before the reader binds, because it is served by
the placement source and not by the dashboard owners of ARS-025 section
12.1.

### 3.2 `loom_agents`

The `loom_agents` result gains the key `dashboard`, with the section 3
object, as the last key of `result`. It is present whenever the plugin
lifetime has a placement source, and `null` otherwise.

## 4. Messages

### 4.1 Page

When a rail page, select, Timeline, entry or statistics answer is the
unavailable body and the page has no earlier answer to keep (the case
that today shows `src/dashboard-page.ts:1141`), the page posts
`/dashboard/status` and shows the message for its state and reason,
followed by "OpenCode <host.version>" when `host.version` is not null. If
the status request fails, it shows "Loom isn't answering. Retry." The text
"reopen this page after Loom has restarted" is removed.

`<v>` is `host.version` or "this version"; `<element>` and `<found>` are
the status values.

| State, reason | Text (exact) | Retry control |
| --- | --- | --- |
| `starting` | Loom is still checking this OpenCode instance. Retry in a moment. | yes |
| `unsupported`, `platform` | The dashboard reads OpenCode's database only on Linux. | no |
| `unsupported`, `owner-placed` | This OpenCode instance is running inside a workspace. The dashboard serves only instances outside a workspace. | no |
| `unsupported`, `host-channel` | OpenCode <v> did not report its release channel, so Loom can't tell which database file it uses. | no |
| `unsupported`, `unsupported-launch` | The dashboard works when OpenCode is started with `opencode --standalone`. This OpenCode process was started another way, for example as a background service. | no |
| `unsupported`, `unsupported-config` | The dashboard reads only OpenCode's default database location, and <element> changes it here. | no |
| `unsupported`, `data-directory` | OpenCode's data directory is reached through a symbolic link, so Loom can't confirm which database file OpenCode uses. | no |
| `unsupported`, any E7 code | Loom couldn't confirm that OpenCode <v> is using its default database file. | no |
| `latched`, `engine-version` | OpenCode <v> runs SQLite <found or "of an unknown version">. The dashboard needs SQLite 3.53.4 or later. | no |
| `latched`, any other | The dashboard stopped reading OpenCode's database to keep it safe (<reason>). Restart OpenCode to try again. | no |
| `ready`, `schema` | OpenCode <v> stores Sessions differently from what the dashboard reads (<element> is <found, or "missing">). The dashboard stays off for this OpenCode until Loom supports the change. | yes |
| `ready`, `migration-table`, `row-shape`, `journal-mode` | OpenCode <v>'s database isn't in the form the dashboard reads (<element>). The dashboard stays off for this OpenCode until Loom supports the change. | yes |
| `ready`, any E7 code, `busy`, `open-failed`, `sqlite-error`, `contradiction` | Loom couldn't read OpenCode's database just now (<reason>). Retry. | yes |
| `ready`, no reason | This OpenCode instance isn't providing its Session catalog right now. That does not mean there are no Sessions. Retry. | yes |
| `stopped` | This OpenCode instance is shutting down. | no |
| `ready`, `workspace-meaning-unchecked` (option B only) | This database uses OpenCode workspaces, and Loom hasn't checked how OpenCode <v> records them yet. The dashboard stays off until a Loom update lists this version. | no |

The page escapes every inserted value as text. It never shows the
status's JSON.

### 4.2 Warning line

On each change of (`state`, `reason`, `element`), except into `ready`
with no reason and into `starting`, the placement source calls the
existing `warn` once with exactly:

`Loom: dashboard <state>: <reason> (<element>[ = <found>]); OpenCode <version or "unknown"> channel <channel or "unknown">`

The existing de-duplication of `warn` stays. This is best effort: the
plugin API has no log domain, and the serving child's stderr is not part
of OpenCode's log file. Sections 4.1 and 3.2 are the surfaces the user
relies on.

## 5. Inputs (amends ADR-011 section 8 and ADR-012 section 5)

Added: none. Removed: `/proc/self/exe`. Still read: `ctx.app.version`
(status only), `ctx.app.channel`, `/proc/self/cmdline`, the five
environment names, `/proc/self/fd`, `/proc/locks`. Still never read:
`/proc/self/environ`. SQL allowlist unchanged (option B adds E15's one
statement).

## 6. Release watch

A scheduled workflow (`.github/workflows/opencode-release-watch.yml`,
daily and `workflow_dispatch`), permissions `contents: read` plus
`issues: write`. It runs on the default branch's Loom and never commits.

**Input.** The newest `@opencode/cli` version on npm that has no row in
the ledger `docs/architecture/qualification/opencode-release-ledger.md`
(created by the first run's pull request, written by a person from the
job's artifact). The comparison tag is the newest tag with a `pass` row.

**Watched files** (path at the OpenCode tag; blob ID compared with the
comparison tag):

| ID | Path | Fact |
| --- | --- | --- |
| W1 | `packages/cli/src/database-path.ts` | file name from channel |
| W2 | `packages/util/src/global-roots.ts` | data directory |
| W3 | `packages/util/src/global.ts` | data directory |
| W4 | `packages/cli/src/server-process.ts` | when the path is resolved; environment handling |
| W5 | `packages/cli/src/commands/handlers/serve.ts` | launch arguments |
| W6 | `packages/cli/src/services/standalone.ts` | `--standalone` child |
| W7 | `packages/cli/src/util/process.ts` | `selfCommand` |
| W8 | `packages/core/src/database/database.ts` | open and locking |
| W9 | `packages/core/src/database/migration.ts` | migration table |
| W10 | `packages/core/src/session/sql.ts` | `session_v2` definition |
| W11 | `packages/core/src/workspace/sql.ts` | workspace table |
| W12 | `packages/core/src/location.ts` | placement on create |
| W13 | `packages/schema/src/location.ts` | public omission of `workspaceID` |
| W14 | `packages/core/src/session/info.ts` | Session info |
| W15 | `packages/core/src/session/projector.ts` | writes of `parent_id`, `workspace_id`, `directory` |
| W16 | `packages/server/src/handlers/session.ts` | update has no parent field |
| W17 | `package.json` `packageManager` | Bun version |

**Steps.** As ADR-018 section 6: package and integrity; source watch;
native contract run (stock `--standalone`, disposable `HOME`, synthetic
data, status `ready`, an eligible Session admitted); placement meaning
(a workspace-placed Session in the owner's project and directory has a
non-NULL `workspace_id` and is refused; an unplaced one is admitted).

**Artifact row** (one line of the ledger table):
`version | npm integrity | executable SHA-256 | Bun | sqlite_version() | migrations (count, newest) | changed W-IDs | contract run | placement probe | outcome (pass, review, fail) | run URL`.
`review` means only watched files changed and both runs passed: the
release is admitted (it always was) and awaits the architect's reading.
`fail` opens an issue labelled `host-compat-break`.

**Not a gate.** The installed plugin never reads the ledger, the
workflow's result or the network.

## 7. Conformance verification

Specification checks (now): every ADR-011 reason code in use maps to
exactly one row of section 2 or is per-read only; every state and reason
of section 3 has a section 4.1 row.

Implementation tests (owner: coder; review: reviewer):

1. **Version independence.** A synthetic host with a conforming database
   binds and admits with `ctx.app.version` absent, `""`, `"9.9.9"`,
   `"2.5.1"` and `"2.6.1"`, and with an executable whose bytes match no
   earlier profile. A static test: no import of `host-version.js` from
   `placement-reader.ts` or `dashboard-placement.ts`, and
   `familyQualified` derives from the binding only.
2. **One fixture per element** E1–E13 produces its reason code, element,
   `found` and state; E11 includes a missing `directory` and
   `workspace_id` declared `INTEGER`; E3 includes a channel `local` whose
   derived `opencode-local.db` is not held (E7 refuses) and a channel
   with `/` sanitised; E8 includes `3.53.3` (refuse), `3.53.4`, `3.54.0`
   (admit) and `4.0.0` (refuse); E10 includes an older and a newer
   migration list than 2.6.1's (both admit) and 1,001 rows (refuse).
3. **Unchanged guarantees.** ADR-011 K1–K12 and the latch set pass with
   the inventory comparison removed; a test pins that E10 is still the
   first statement after `BEGIN`.
4. **Status.** The route answers in each state with the exact key order,
   before binding and after dispose; values are sanitized per section 3;
   no path, ID or handle appears (property test over the reader's
   evidence).
5. **Page.** Each section 4.1 row renders its text; a hostile
   `host.version` is rejected by section 3 and an unsanitized one never
   reaches the DOM; the old restart text is absent.
6. **Warning line.** Exactly one line per change, with the section 4.2
   format.
7. **Installed acceptance on 2.6.4** (owner: reviewer): ADR-018
   "Confirmation".
8. **Release watch.** A dry run against 2.6.4 produces a `pass` row with
   no changed W-ID relative to `v2.6.1`, matching the inspection recorded
   in ADR-018 "Evidence".

## Depends on

- [ADR-018 — runtime data contract](../decisions/adr-018-opencode-host-data-contract-compatibility.md)
- [ADR-011 — database workspace admission](../decisions/adr-011-database-workspace-admission.md)
- [ARS-025 — family dashboard projection and wire](ars-025-family-dashboard-projection-and-wire.md)
