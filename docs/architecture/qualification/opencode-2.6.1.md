---
type: Qualification Report
title: OpenCode 2.6.1 compatibility profile
description: The source settlement (A1–A10; G1 and G3 closed by source; G2 hook shape closed by source with component obligations C1–C7 open), the reviewed-build evidence and the bounded installed proof for the OpenCode 2.6.1 dashboard profile under ADR-012. Dashboard capabilities only. Unproven; no profile exists in code.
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
| A9 | ADR-005 §B family facts | `parent_id` set only at creation (`projector.ts:1024`); a fork stores `parent_id: null` (`:188–189`); `session.update` has no parent field (`server/src/handlers/session.ts:296–324`); a client may set `parentID` at create (`:159–161`); the subagent tool still reuses an existing child (`core/src/tool/plugin/subagent.ts:123–161`); list `parentID` filter unchanged (researcher) | Settled; witness hooks in G2 |
| A10 | ADR-010 titles and ADR-004 native catalog facts | Plugin `promise/session.ts` changes are additive only (an experimental `SessionStep` hook); the researcher reports a new folder-missing create error and a changed `Session.NotFoundError` mapping | Settled in G1 |

## Gaps G1–G3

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
- **G2 — witness hooks: hook shape closed by source; component tests open.**
  Every tool-hook event a 2.6.1 host emits comes from three trigger sites, all
  built by the same event builder; the new 2.6.1 producers add no trigger site,
  field or phase. Loom takes witness facts only from the tool hooks, its own
  tool routes and review-companion receipts, never from Session hooks. Which
  events each changed producer actually emits, and the component tests that
  must show Loom's handling of them, are in
  "G2: producer-to-event map and component obligations" below. G2 is not
  settled until those tests pass. ADR-005 §B needs no change.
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

## G2: producer-to-event map and component obligations

Settled by the qualification owner on `8b242868` after reviewer concern
`c330fcba` and assessment `24c68ee1` (finding `35a80213`). Host source is
`v2.6.1` `a16cfc23` unless a line says otherwise; Loom source is `449df227`,
which `a873e413` does not change in `src/`.

### What the witness can observe

- **Only three host sites emit tool-hook events:** `packages/core/src/tool.ts:260`
  (`execute.before`), `:275` (`execute.after` with `status: "error"`, from
  `fail`) and `:298` (`execute.after` with `status: "completed"`, from
  `complete`). All three use the event builder at `tool.ts:248–257`. `v2.5.1`
  has the same three sites (`tool.ts:259,274,297`). No other
  `hooks.trigger("tool", …)` call exists in `packages/*/src` at either tag.
- **The plugin receives the typed shape plus `info`.** `ToolHooks`
  (`packages/plugin/src/promise/tool.ts:51–80`, the same file at both tags):
  `tool`, optional `info`, `codemode` (boolean), `sessionID`, `agent`,
  `messageID`, `id`, `input`; the finish adds `status` with `result` or
  `error: Tool.Error`. The promise adapter passes the host's event spread, with
  `info.execute` wrapped as a promise function (`promise/adapter.ts:279–305`).
- **The error is a tagged class, not a plain object.** `Tool.Error` is
  `Schema.TaggedError` `"Tool.Error"` with `message`, optional `error` (any
  defect) and optional `metadata` (`packages/schema/src/tool.ts:116–120`, the
  same lines at `v2.5.1`). Tools that fail with `ToolFailure` hand over a
  subclass (`packages/ai/src/schema/errors.ts:411`); anything else is wrapped,
  and a permission settlement travels in `error`
  (`core/src/tool/runtime.ts:99–111`).
- **Loom's side.** The hooks skip `loom.`/`loom_` tools and Sessions this
  instance does not own (`src/plugin.ts:2516–2537`). The error is reduced to
  `{ format: "loom-tool-error/v1", message }` before hashing (`:2541–2543`).
  The observer reads only `sessionID`, `agent`, `messageID`, `id`, `tool`,
  `input`, `status` and the result or reduced error (`src/context.ts:364–387`).
  A finish that cannot pair is still recorded, with the reason
  `missing-start`, `already-finished-host-call`, `observer-restarted`,
  `capture-gap`, `ambiguous-host-call`, `actor-mismatch` or `input-mismatch`
  (`src/store.ts:488–496`). The timeline turns a start into `tool-started`
  and a finish with status `completed` or `error` into `tool-finished`,
  whatever the pairing (`src/engineering-history.ts:409–419`).

### Producer map

| # | 2.6.1 change | Source | Witness-hook events it causes | Disposition |
| --- | --- | --- | --- | --- |
| P1 | Synthetic notices marked `wake_on_restart`, replayed at boot | `session/synthetic.ts:49–63`; `session/execution/restart.ts:1171–1177` | None. The mark and the wake call no hook; the woken turn's tool calls are ordinary calls (P4–P6) | Absence settled by source; no fixture, because any fixture would invent an event |
| P2 | Subagent join (`subagent_join` flag) | `session/execution.ts:167`; `session/execution/subagent-report.ts:52–67`; `session/subagent-completion.ts:92`; `tool/plugin/cancel.ts:61`; `tool/plugin/subagent.ts:21–31,57–68,212` | None of its own. It changes background-result delivery and the `subagent` tool's text; the `subagent` call keeps the typed pair | Delivery: absence settled by source. The `subagent` pair is covered by `a873e413` (t1, t2) |
| P3 | Default subagent depth 1 → 2 | `session/subagent-depth.ts:13` (`v2.5.1`: `?? 1`); refusal `tool/plugin/subagent.ts:100–109` | A depth-1 child's `subagent` call can now complete, so a grandchild Session's ordinary pairs appear; at the limit, a `subagent` finish with `status: "error"` and a `ToolFailure` | C3 |
| P4 | `wait` tool (new) | `tool/plugin/wait.ts:15,121–139` (`codemode: false`); offered only when `tool/wait-guidance.ts:3–6` holds | A direct pair with `tool: "wait"`, `codemode: false`, that can stay open while other Sessions' pairs run; finish `completed` or `error` | C2 |
| P5 | Cross-Session tools `create` and `prompt` (new, local environment only) | `tool/plugin/cross-session.ts:87–98,133–140`; refusals `:74–83`; qualified name `codemode/tool.ts:1477–1481`; a Code Mode-only tool called at top level runs as a Code Mode call (`tool.ts:718–725,733–753`) | Pairs named `opencode.session.create` / `opencode.session.prompt` with `codemode: true` in the caller's Session, finishing `completed` or with a `ToolFailure`; the target Session then runs its own ordinary pairs under its own ID. The notice it adds through the `context`, `compaction` and `generate` Session hooks (`:56–72`) is not a witness input | C4 |
| P6a | Code Mode nested calls (direct-offer and `wait` changes in 2.6.1) | `tool.ts:390–409,742–758`; `codemode/tool.ts:770–782` | An outer `execute` pair (`codemode: false`) enclosing nested pairs with `codemode: true`, each with its own call ID and the same `messageID` | C5 |
| P6b | Code Mode errors | `tool.ts:264–277`; `tool/runtime.ts:99–111` | A nested or outer finish with `status: "error"` and a `Tool.Error`, possibly carrying a permission settlement in `error` | C1, C5 |
| P6c | Code Mode refusal after the before hook | `tool.ts:380,729,740,771`; durable start `:458–459` | A start with no finish | C6 |
| P6d | Code Mode resume, re-run and run-state format (resumes across builds that share `run-state/1`; a `v2.5.1` snapshot is not resumed) | `tool.ts:372–385,506–531,778–804`; `codemode/tool.ts:362–372,433–445,770–772` | A finish with no start in this process (resumed outer `execute` or durable nested wait); a second finish for an idempotent nested call re-run with its recorded ID; for a discarded `v2.5.1` snapshot, no finish is established from source | C7 |

### Component obligations

Each test drives Loom's registered `execute.before` and `execute.after`
hooks with events built as the adapter delivers them. Each one asserts that
the witness stays `active`, that the released projection is exactly
`agent`, `kind` and `recorded_at` and contains no tool name, input, output or
error text, and that no other Session gains a row. These tests show Loom's
handling only; that the host emits these events rests on the source above.

| ID | Status | What the test must show |
| --- | --- | --- |
| C1 | Open. `a873e413` `tests/session-witness-plugin-native.test.ts:162` uses `{ message }`, which is not the host's error | Every event carries `info` with a function `execute` and a non-plain schema value. Error finishes carry a real `Tool.Error` built from `Tool` in `@opencode/plugin/effect` (the declared 2.4.2 dependency re-exports `@opencode/schema/tool`, whose fields match `a16cfc23`), with `error` set to an `Error` whose cause refers to itself and with nested `metadata`; plus one instance of a subclass mirroring `ToolFailure`. The finish is `tool-finished:error`; its `result_digest` equals that of the same finish with a `{ message }` error, which shows the reduction; `input_digest` is the same with and without `info`; no serialization warning |
| C2 | Open | P4: an owned Session's `wait` start, then a complete pair in a second owned Session, then the `wait` finish; then a `wait` pair that ends in a C1 error. Each Session's timeline holds only its own pairs, in order, and every finish pairs (`captured-at-start`) |
| C3 | Open | P3: in an owned child Session, a `subagent` pair ending in a C1 `ToolFailure` with the depth-limit message gives `tool-finished:error`; an owned grandchild Session's pair is recorded under the grandchild only. Family and statistics handling of grandchildren is already covered by `tests/dashboard-statistics-native.test.ts:148` (S4) |
| C4 | Open | P5: inside an outer `execute` pair, nested `opencode.session.prompt` (completed) and `opencode.session.create` (C1 error) pairs with `codemode: true`; then a pair in an owned target Session is recorded under the target only, and a pair in a Session this instance does not own writes nothing |
| C5 | Open | P6a and P6b: an outer `execute` start; two nested pairs with distinct IDs and the outer `messageID`, one completed and one ending in a C1 error whose `error` holds a settlement-like defect; the outer finish ends in a C1 error. All finishes pair, in host order |
| C6 | Open | P6c: a nested start with no finish, followed by further pairs under the same `messageID`, leaves one `tool-started` without a finish and does not disturb the later pairs |
| C7 | Open | P6d: (i) a second plugin instance on the same ledger receives only the outer `execute` finish whose start the first instance recorded: one `tool-finished`, attribution beginning `observer-restarted`; (ii) a repeated finish with the same IDs: attribution beginning `already-finished-host-call`; (iii) a finish with no start: attribution beginning `missing-start`. If the harness cannot run two instances on one ledger, case (i) returns to the qualification owner and is not dropped |

P1 and P2's delivery are settled as absences, not tested: no witness-hook
event exists to put in a fixture. This disposition would be wrong if
`a16cfc23` had a tool-hook trigger outside `tool.ts:260,275,298`, or if Loom
recorded a witness fact from a Session hook. Both were checked by search
(`git grep 'trigger("tool"'` at both tags; the `witness.bound` call sites in
`src/plugin.ts`). G2 is settled when C1–C7 pass and are independently
reviewed. No installed item is added for G2, and none of the dashboard installed
proof below is replaced by these tests.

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
| G1, G2 components | A 2.6.1-shaped `SessionNotFoundError` from `get` is not admitted; G2 obligations C1–C7 above pass |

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
