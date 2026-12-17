---
type: Qualification Report
title: OpenCode 2.6.1 compatibility profile
description: The source settlement (A1–A10, G1–G3 closed by source), the reviewed-build evidence and the bounded installed proof for the OpenCode 2.6.1 dashboard profile under ADR-012. Dashboard capabilities only. Unproven; no profile exists in code.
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
| A9 | ADR-005 §B family facts | `parent_id` set only at creation (`projector.ts:1024`); a fork stores `parent_id: null` (`:188–189`); `session.update` has no parent field (`server/src/handlers/session.ts:296–324`); a client may set `parentID` at create (`:159–161`); the subagent tool still reuses an existing child (`core/src/tool/plugin/subagent.ts:123–161`); list `parentID` filter unchanged (researcher) | Settled; witness hooks closed in G2 |
| A10 | ADR-010 titles and ADR-004 native catalog facts | Plugin `promise/session.ts` changes are additive only (an experimental `SessionStep` hook); the researcher reports a new folder-missing create error and a changed `Session.NotFoundError` mapping | Settled in G1 |

## Gaps G1–G3: closed by source

Closed on ADR-012 `463fd412`, from the researcher's follow-up report
`b9524c53` and the architect's own reading of both tags (`v2.5.1`
`d98c6c18`, `v2.6.1` `a16cfc23`). These are source findings; the installed
behavior they predict is still proven by the items under "Installed proof
required for the dashboard profile".

- **G1 — native records the dashboard reads: closed.** Plugin Session
  `list` and `get`, their record fields (`PublicSessionInfo`, `Info`) and the
  `ListCursor` paging are unchanged; the only addition is a store fallback by
  subpath (`b9524c53`). The plugin promise interface adds only an experimental
  `SessionStep` hook (`packages/plugin/src/promise/session.ts`). A missing
  Session now fails as `SessionNotFoundError` (`_tag`, `sessionID`,
  `message`) from the promise adapter
  (`packages/plugin/src/promise/adapter.ts:226,325` at `v2.6.1`; no such
  mapping at `v2.5.1`). Loom's shared admission treats every thrown error,
  whatever its shape, as not admitted (`src/session-catalog.ts:150–162` at
  `449df227`: `catch { return { admitted: false } }`), so the new error fails
  closed. ADR-004, ADR-010 and ARS-022 need no change.
- **G2 — witness hooks: closed.** The prompt, context, tool and permission
  hook event shapes, and the fact classification of Loom's observer and Session
  timeline, are unchanged. The new producers (synthetic `wake_on_restart`,
  subagent join and wait with a default depth of 2, cross-Session tools, Code
  Mode Session ID, offers and run state) add no hook field or phase; the witness
  projection already drops Code Mode names (`b9524c53`). ADR-005 §B needs no
  change.
- **G3 — stop order: closed for the ADR-011 guarantee.** At both tags, with
  the files concerned byte-identical (`location-lifecycle.ts`,
  `location-services.ts`, `location-service-map.ts`, `plugin/supervisor.ts`,
  `database/database.ts`):
  1. the per-location instance adds a finalizer that runs
     `LocationLifecycle.shutdown` (`packages/core/src/instance.ts:213–218` at
     `v2.6.1`, `206–211` at `v2.5.1`), which closes permissions, forms and RPC
     and publishes the shutdown event (`location-lifecycle.ts:73–87`). It runs
     before plugin cleanup (`b9524c53`);
  2. the plugin supervisor is a location node whose finalizers unload plugins
     (`plugin/supervisor.ts:131–133,288`). Loom's owner disposer latches the
     placement source first (`src/plugin.ts:2736` at `449df227`), then aborts
     its lifetime and closes its own stores;
  3. the database is a global node (`database/database.ts:111–116`), and
     global scope is forked first so that it closes last, after every
     location instance (`location-services.ts:54–55`).

  Adjudication is in ADR-012, "Addendum: source closure on `463fd412`".
- **Carried from ADR-011, both versions:** native `time.updated` and column
  `time_updated` are assumed to share a unit (ADR-011 implementation choice 5);
  at 2.6.1 the projector writes `time_updated: event.created` on move
  (`projector.ts:1051`). W5 on 2.6.1 must show it.

## Installed proof required for the dashboard profile

Bounded to what the 2.6.1 profile grants (`dashboard-placement`,
`dashboard-family`). No item is waived, and nothing here grants another
capability.

| Item | What it must show on the reviewed 2.6.1 build |
| --- | --- |
| H1 | An eligible Session is readable through `--standalone` from (a) the npm layout, (b) a renamed copy outside `PATH` in a path with a space, with another installation first on `PATH`, (c) a symlinked launcher of a third name, (d) an `exec` wrapper; the renamed-outside-`PATH` case also on 2.5.1 |
| H2 | 2.6.0 → `unsupported-host`; 2.6.1 service mode → `unsupported-launch`; the component refusals of ADR-012 |
| H3 | Exact R with `XDG_DATA_HOME` absolute; channel-rule components; ADR-011 K12 symlink and replacement refusals |
| H4 | 2.5.1 → 2.6.1 upgrade admitted; 2.5.1 on the migrated database refused or not starting, recorded |
| H5 W3 | ADR-011 effects with a writer, including the W3.6 normal stop on 2.6.1: the placement dispose marker appears, the stop gate latches, no Loom descriptor remains, and the host's lock rows are unchanged until the host itself closes (the G3 prediction) |
| H5 W4, W5 | A genuine workspace row written by a 2.6.1 host is refused; placed-before and placed-after acquisition; the timestamp unit |
| H5 W6 smoke | Browser: catalog with exact titles, select, journal with family links, entry, statistics with children; a missing Session gives the not-admitted answer |
| H5 W8 | Reader cost on 2.6.1 |
| H6 | Static: profiles frozen, no path, name or `PATH` comparison, SQL allowlist unchanged, gates use profiles |
| G1, G2 components | A 2.6.1-shaped `SessionNotFoundError` from `get` is not admitted; witness fixtures with each new producer classify as before or are left out |

**Not required, because not granted:** semantic native read, request-local
routing and the installed workflows that exercise them (questions with the
compatibility witness, routing guard and acceptance, Stage 3/4 learning,
historical evidence, instruction variants, T04, T05). On 2.6.1 those
capabilities stay refused, which H6 and a unit test of the three gates show.
Granting any of them later needs its own qualification; this record does not
waive it.

## Required before a 2.6.1 profile is relied on

The installed proof above (ADR-012 Q-H1 H1–H6 for this build) and independent
review of the implementation. ADR-012's second revision was approved for design
and bounded implementation by Critic QA `585f5557`; the source closure addendum
has not yet been critiqued. Installed
workflows pinned to `@opencode/cli@2.5.1` stay as they are.
