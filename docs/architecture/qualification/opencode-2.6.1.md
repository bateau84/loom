---
type: Qualification Report
title: OpenCode 2.6.1 compatibility profile
description: The profile values Loom needs to admit OpenCode 2.6.1 under ADR-012, the source-comparison items that must settle them, and what has been observed so far. Unproven; no profile exists in code.
tags: [opencode, upgrade, compatibility, qualification]
timestamp: 2026-12-18T00:00:00Z
---

# OpenCode 2.6.1 compatibility profile

Status: **UNPROVEN. No 2.6.1 profile exists in code, and Loom refuses 2.6.1
today.** This record holds the values a 2.6.1 profile needs under the proposed
[per-version compatibility profiles decision (ADR-012)](../decisions/adr-012-opencode-host-compatibility-profiles.md)
and what must be shown before they are used. Loom Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5`.

## What is observed

From the installed baseline `1a124fac` and reviewer assessment `8e19790d`, on
the published candidate `449df227c69a4c8339f4a37c5e373c4f173386af`:

- The executable comes from npm `@opencode/cli-linux-x64@2.6.1` (package
  digest `d757e7082fcd6f5490f9af54ec253cfb733b1e176e9fc565abb5baec1575bbae`,
  verified against its published integrity values). Its SHA-256 is
  `25c545e46011ddbed9db0bd66c6fd5da406548572e51c74e4b918ed1f02761e6`, the same as
  the user's listener process.
- Started with `--standalone` through a symlink (`/tmp/links/opencode` →
  `/custom tools/stock261`) in an isolated sandbox, the CLI and its
  `serve --stdio --port 0` child ran the same executable. Plugin setup saw app
  version 2.6.1, Bun 1.4.4 and `process.versions.sqlite` 3.53.4.
- The ADR-011 candidate refused it as `artifact` before the engine check and
  stayed unbound; the browser showed **Catalog unavailable**.

Not observed: the full `Bun.revision`, an executed `sqlite_version()` probe,
any SQL against a 2.6.1 database, and any binding. The retained artifact and
harness are in workspace `3bc2928a-f9c5-4622-b293-dd70b7c48efe`.

## Items the source comparison must settle

Each item compares 2.5.1 (`v2.5.1`, `d98c6c183c72d0f9aa66108721b2a27c04936df2`)
with the exact 2.6.1 tag and commit, and gives the 2.6.1 file and line. "Same"
must be shown from source, not assumed from the version number. Any "changed"
answer goes back to the architect before a profile is written (ADR-012 section 8).

| # | Question | Profile field or document affected |
| --- | --- | --- |
| A1 | Tag and full commit of 2.6.1; Bun version pinned (`packageManager`); does the build still link one SQLite statically on Linux? | `source`, `engines` |
| A2 | Data-directory rule (`global-roots.ts`, `global.ts`) and file-name rule (`database-path.ts`), including the allowed channel characters | `dataDirectory`, `databaseName` |
| A3 | Every environment input that changes database resolution, including any new one | `configuration` |
| A4 | `serve` argument handling and what `--standalone` starts (arguments, and whether the child is the same executable or found another way) | `launch`; ADR-012 section 7 |
| A5 | Environment handling before the database opens (`server-process.ts`: password removal, service merge, line numbers) | ADR-011 sections 1 and 2 |
| A6 | How the host opens its database: one connection per process, WAL mode, read lock held for the connection's life, no second database in the data directory | ADR-011 sections 3 and 5 premises; ADR-012 section 3 |
| A7 | Complete migration inventory, and every migration after 2.5.1's newest with what it changes; the `session_v2` definition | `migrations`, `sessionColumns` |
| A8 | Where a Session's workspace placement is written and read; whether any new concept (for example `space`) also isolates Sessions; whether plugin Session `get` and `list` now return the workspace | `placementSource`; ADR-011 sections 6 and "Problem" |
| A9 | ADR-005 §B: the three `parentID` source points and the witness hooks | `dashboard-family` capability |
| A10 | ADR-010 title source and ADR-004 native `list`, `get` and location facts | `dashboard-placement` capability |
| A11 | Native `session.get` read behavior relied on by the installed questions harness, and the semantic-native-read and request-local-routing facts | `semantic-native-read`, `request-local-routing` capabilities (separate qualification) |

## Proposed profile values

To be filled from A1–A10. Until then this table states only the 2.5.1 value
for comparison.

| Field | 2.5.1 | 2.6.1 |
| --- | --- | --- |
| `source` | `v2.5.1`, `d98c6c18…` | pending A1 |
| `engines` | Bun 1.4.4, `38afee6c…`, SQLite 3.53.4 | pending A1 and H0 (metadata observed: Bun 1.4.4, SQLite 3.53.4) |
| `launch` | `serve --stdio [--port <digits>] [--hostname <value>]` | pending A4 |
| `configuration` | `OPENCODE_DB`, `OPENCODE_DISABLE_CHANNEL_DB`, `OPENCODE_TEST_HOME` absent; `XDG_DATA_HOME` absent or absolute | pending A3, A5 |
| `dataDirectory`, `databaseName` | `<data>/opencode`, `opencode.db` or `opencode-<channel>.db` | pending A2 |
| `migrations`, `sessionColumns` | 75 IDs; five columns | pending A7 |
| `placementSource` | `database` | pending A8 |
| `capabilities` | all four | `dashboard-placement`, `dashboard-family` after A9, A10 and Q-H1; the other two only after their own qualification |

## Required before a 2.6.1 profile is used

ADR-012 Q-H1 items H0–H6 for 2.6.1, an independent critique of ADR-012, and
independent review of the implementation. Installed workflows that pin
`@opencode/cli@2.5.1` (`tests/host_versions.py`, the workflow files) stay as
they are until the non-dashboard capabilities are qualified; how they run
against two host versions is part of that separate work.
