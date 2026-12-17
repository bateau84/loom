---
type: Qualification Report
title: OpenCode 2.6.1 compatibility profile
description: The source settlement (A1–A10), the reviewed-build evidence and the remaining gaps for the OpenCode 2.6.1 dashboard profile under ADR-012. Dashboard capabilities only. Unproven; no profile exists in code.
tags: [opencode, upgrade, compatibility, qualification]
timestamp: 2026-12-18T00:00:00Z
---

# OpenCode 2.6.1 compatibility profile

Status: **UNPROVEN. No 2.6.1 profile exists in code, and Loom refuses 2.6.1
today.** This record supports the proposed
[per-version profiles of reviewed builds (ADR-012)](../decisions/adr-012-opencode-host-compatibility-profiles.md).
The 2.6.1 profile is for the **dashboard only** (`dashboard-placement`,
`dashboard-family`); semantic native read and request-local routing are not
qualified for 2.6.1 and keep refusing it. The plugin SDK stays at 2.4.2. Loom
Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`.

## Reviewed build

| Fact | Value | Evidence |
| --- | --- | --- |
| Origin | npm `@opencode/cli-linux-x64@2.6.1`, `package/bin/opencode` | `8e19790d`, `e0b6780b` |
| Package | tarball SHA-256 `d757e7082fcd6f5490f9af54ec253cfb733b1e176e9fc565abb5baec1575bbae`, matching the registry's published integrity values | `8e19790d` |
| Executable SHA-256 | `25c545e46011ddbed9db0bd66c6fd5da406548572e51c74e4b918ed1f02761e6` | `8e19790d`, `e0b6780b`, H0 `b6fc144e` |
| Reported labels | `ctx.app.version` 2.6.1, `ctx.app.channel` `latest` | H0 `b6fc144e` |
| Engine | Bun 1.4.4, revision `38afee6c84fcf48c0edb2466aa4b27d287a59c30`; executed `sqlite_version()` 3.53.4 on a fresh `:memory:` connection | H0 `b6fc144e` |
| Database held | `<data>/opencode/opencode.db` with `-wal` and `-shm`; `SHARED` read lock on bytes 1073741826–1073742335, `-shm` read lock on byte 128, no WAL lock | H0 `b6fc144e` (observer, not the candidate reader) |
| Launch | symlinked `--standalone` CLI and its `serve --stdio --port 0` child, same executable, from `/custom tools/stock261` | `1a124fac`, H0 `b6fc144e` |

No other official 2.6.1 build (baseline or musl variant, release archive) has
been obtained or reviewed; each would need its own entry.

## Source settlement, `v2.5.1` → `v2.6.1`

Tags: `v2.5.1` = `d98c6c183c72d0f9aa66108721b2a27c04936df2`; `v2.6.1` =
`a16cfc2336b4e7a1f9ce2f0f9b218eb35c22a222`. Read by the architect for ADR-012's
second revision and by the researcher (`e0b6780b`, final handback in session
`ses_d79c2b786ffeKeX3WidDev5cwb`).

| # | Question | Finding | Status |
| --- | --- | --- | --- |
| A1 | Tag, Bun pin, engine | `package.json:8` `bun@1.4.4` at both tags; H0 executed engine above | Settled |
| A2 | Data directory and file-name rule | `packages/cli/src/database-path.ts`, `packages/util/src/global-roots.ts`, `packages/util/src/global.ts` byte-identical. Release channels `latest`, `dev`, `beta`, `next`, `prod` → `opencode.db`; others → `opencode-<sanitised channel>.db` (`database-path.ts:4–13`). Channel and version are build-time defines (`packages/cli/src/version.ts:8–9`, `packages/cli/script/build.ts:242–246`, `packages/script/src/index.ts:20–40`) | Settled |
| A3 | Resolution environment inputs | `OPENCODE_DB`, `OPENCODE_DISABLE_CHANNEL_DB` (`database-path.ts:6–9`) and the data-root inputs; unchanged | Settled |
| A4 | Launch | `commands/handlers/serve.ts`, `services/standalone.ts` and `util/process.ts` byte-identical; `--standalone` starts `process.execPath serve --stdio --port 0` unless the executable's base name is `bun`, `node` or `nodejs` (`util/process.ts:5–11`) | Settled; the runtime-name case is an ADR-012 open question |
| A5 | Environment handling before the database opens | `server-process.ts` differs only in the comment at lines 79–80; `app` labels at 104–108, `databasePath(global.data)` at 116 (2.5.1: 103–107, 115) | Settled |
| A6 | How the host opens its database | `packages/core/src/database/database.ts` and `sqlite.bun.ts` unchanged (researcher; `database.ts` byte-identical); H0 observed the locks | Settled |
| A7 | Migrations and `session_v2` | 78 IDs: the 75 of 2.5.1 plus `20261209191917_session_media_blobs` (new table `blob_ref_v2`, indexes), `20261210063519_automation_timeout` (`automation.timeout`), `20261211112203_session_asset` (new table `session_asset`); none alters `session_v2`; `migration.ts` byte-identical | Settled |
| A8 | Placement writes and native exposure | `session_v2.workspace_id` written on create (`projector.ts:1023`), move (`:1050`) and fork from the parent (`:192`), the same sites as 2.5.1 (`:995`, `:1022`, `:191`). Plugin `get` and `list` exposure of the workspace not re-read for 2.6.1; the profile uses the database, so this only affects ADR-012's reconsider trigger | Settled for the database source |
| A9 | ADR-005 §B family facts | `parent_id` set only at creation (`projector.ts:1024`); a fork stores `parent_id: null` (`:188–189`); `session.update` has no parent field (`server/src/handlers/session.ts:296–324`); a client may set `parentID` at create (`:159–161`); the subagent tool still reuses an existing child (`core/src/tool/plugin/subagent.ts:123–161`); list `parentID` filter unchanged (researcher) | Settled for the three source points; witness hooks are gap G2 |
| A10 | ADR-010 titles and ADR-004 native catalog facts | Plugin `promise/session.ts` changes are additive only (an experimental `SessionStep` hook); the researcher reports a new folder-missing create error and a changed `Session.NotFoundError` mapping | Gap G1 |

## Remaining gaps before the 2.6.1 profile is used

The ADR-012 mechanism and the 2.5.1 profile can be implemented now. The 2.6.1
entry may be written with these marked open, but it must not be part of a
release candidate until each is closed with a source citation at `a16cfc23` or
a qualification observation:

- **G1 — native records the dashboard reads (A10).** The Session record fields
  ADR-004, ADR-010 and ARS-022 rely on (`id`, `title`, `projectID`,
  `location.directory`, `time.updated`, `parentID`) and the `list` cursor
  paging at 2.6.1; and how a missing Session now fails from plugin `get`, so
  that Loom's admission still treats every such failure as not admitted. A
  component case with the 2.6.1 error shape is required.
- **G2 — witness hooks (A9).** The host events and tool parts ADR-005 §B's
  witness records, at 2.6.1, given the reported changes (synthetic
  `wake_on_restart`, subagent join and wait with a default depth of 2,
  cross-Session tools, Code Mode run state). The witness must still record only
  the facts its rules allow; any new shape it cannot classify is left out.
- **G3 — location closing (A5, A6).** The researcher reports changed
  closed-location semantics. Show that the plugin owner's dispose and ADR-011's
  stop gate still precede the host's database close for a stdio host, or
  return to the architect.
- **Carried from ADR-011, both versions:** the native `time.updated` and the
  column `time_updated` are assumed to share a unit (ADR-011 implementation
  choice 5). At 2.6.1 the projector writes `time_updated: event.created` on
  move (`projector.ts:1051`). W5 on 2.6.1 must show it.

## Required before a 2.6.1 profile is relied on

G1–G3 closed; ADR-012 Q-H1 H1–H6 for this build; independent critique of
ADR-012's second revision; independent review of the implementation. Installed
workflows pinned to `@opencode/cli@2.5.1` stay as they are.
