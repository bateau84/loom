---
type: Architectural Decision
title: ADR-012 — Admit OpenCode hosts by per-version profiles of reviewed builds, judged on the serving process wherever it is installed
description: "Replaces ADR-011's single executable SHA-256 and the single qualified host version with exact per-version profiles. A profile lists the reviewed official builds of that version (executable digest, package provenance, build channel) and the dashboard capabilities they are qualified for. The serving process is judged by the executable it actually runs, never by its path, name, launcher, package manager or PATH order. The database path is derived exactly from the verified build's channel by the host's own rule, and ADR-011's lstat, descriptor and lock proof is unchanged. 2.5.1 and 2.6.1 are profiled; 2.6.1 is limited to the dashboard."
tags: [architecture, opencode, compatibility, upgrade, dashboard, admission, sqlite]
timestamp: 2026-12-20T00:00:00Z
---

**Superseded for the dashboard by [ADR-018](adr-018-opencode-host-data-contract-compatibility.md)
(proposed, 2026-12-19).** After the user's requirement that the dashboard
must not depend on an exact OpenCode release, `dashboard-placement` and
`dashboard-family` no longer use profiles, executable digests or the
migration inventory. They depend only on the runtime data contract of
[ARS-026](../spec/ars-026-opencode-host-data-contract-and-compatibility-status.md).
P-1 below is answered for the dashboard by ADR-018 (admit on runtime
evidence; its decision D-1 was decided A by the user on 2026-12-19). The profile table, the
build rules and section 6 remain in force only for `semantic-native-read`,
`session-fingerprint-read` and `dashboard-dispatch-recipient`, until those
get their own decision.

[Loom omits managed model routing](../design/ard-001-implementation-boundaries.md) (see “Product and ownership”).
The `request-local-routing` profile entry and its tests below document a
past experiment, not an active capability or a pending compatibility
decision. The rest of this record preserves the original proposal and evidence.

**Status:** Proposed, second revision, approved for design and bounded
implementation by Critic QA `585f5557`, with a source closure addendum (end of
this document; not yet critiqued). **Implemented in the local candidate, not
released:** runtime commit `f37733f` (profile table, channel rule and
capability gates; README `1d8421ee`) puts this decision in code, with profiles
for 2.5.1 (all four capabilities) and 2.6.1 (dashboard only). Two baselines must
not be confused. The **published baseline**
`449df227c69a4c8339f4a37c5e373c4f173386af` checks one 2.5.1 digest and refuses
2.6.1; the words "today" and "currently" in the sections below describe that
baseline. The **implemented candidate** admits the two reviewed builds, is not
pushed, installed or activated, and no release qualification of 2.6.1 is recorded (see
"Remaining hard stops" and the [2.6.1 record](../qualification/opencode-2.6.1.md),
"Known results and what remains"). The first revision (`1133f87d`)
failed Critic QA `a9590c22` (concern `c123d556`): it found the database among
held file names instead of deriving it from the build channel, so it accepted an
`opencode-beta.db` that the beta channel can never produce, and it treated the
version and channel labels as proof of code and engine identity, although they
are build-time inputs. This revision derives R exactly from a verified build's
channel, keeps ADR-011's lstat, descriptor and lock proof unchanged, and admits
only reviewed builds. Loom Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`.

**Authority.** The user's approval "Add support for OpenCode 2.6.1. Replace the
single hardcoded executable hash with compatibility checks that accommodate
future upgrades. Preserve database integrity and workspace isolation checks";
the user's requirement "There should not be a required path, since there are so
many ways of installing opencode"; the accepted
[BR-011](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md),
its "OpenCode compatibility" section (accepted at
`39d019112faa893331f21f66743171758404f2d8` on branch
`docs/requirements-261-e3d57090`; integrated as `e51bb68d595eac0f727e830531b959abb7591763`,
which has the identical tree); operator decisions `47e370ca` and `1b97b43a`.

**Inputs this revision relies on.** OpenCode source at `v2.5.1`
(`d98c6c183c72d0f9aa66108721b2a27c04936df2`) and `v2.6.1`
(`a16cfc2336b4e7a1f9ce2f0f9b218eb35c22a222`), read for this revision; the
researcher's comparison (`e0b6780b`, final handback in session
`ses_d79c2b786ffeKeX3WidDev5cwb`); the 2.6.1 H0 observation `b6fc144e`
(reviewer, pass); the 2.6.1 refusal baseline `8e19790d` and `1a124fac`.

# Admit OpenCode hosts by per-version profiles of reviewed builds

## Decision

Loom keeps verifying **which build** of OpenCode is serving the dashboard,
because the version and channel a build reports are only labels set when it was
built (`packages/script/src/index.ts:20–40` and `packages/cli/script/build.ts:242–246`
at `v2.6.1`). Anyone can build different code with the label 2.6.1. What
changes is that a build is recognised by its **content**, wherever it lies, and
that several reviewed builds and several versions can be supported at once:

1. **Profile by exact version.** The host-reported `ctx.app.version` selects a
   profile. There are two: 2.5.1 and 2.6.1. No range, no fallback.
2. **Reviewed build by content.** The SHA-256 of the executable the serving
   process actually runs (`/proc/self/exe`, which the kernel resolves to the
   running file however it was reached) must equal one of the profile's
   **reviewed builds**. Each reviewed build records its package of origin, the
   package's published integrity, its channel, and the evidence that its
   embedded Bun and SQLite are those ADR-011 section 5 cites. The host's
   reported `ctx.app.version` and `ctx.app.channel` must equal what that build
   recorded.
3. **Exact database path.** R is derived exactly as the host derives it
   (`packages/cli/src/database-path.ts:4–13`, identical at both tags), from the
   verified build's channel: `opencode.db` for `latest`, `dev`, `beta`, `next`
   and `prod`; otherwise `opencode-<channel with characters outside
   [a-zA-Z0-9._-] replaced by ->.db`. The data directory rule, the P1
   configuration rules and ADR-011 section 3's lstat, descriptor and lock
   proof are unchanged. Nothing is inferred from which files happen to be open.
4. **Launch form.** The arguments after the first `/proc/self/cmdline` element
   must be the stdio form, as ADR-011 section 1 item 4 says. The first element
   (the program's path and name) is read with the rest but ignored.
5. **Database content per profile.** At every read, the profile's migration
   inventory and the unchanged `session_v2` columns (ADR-011 section 4).

The executable's location, file name, launcher, symlinks, wrapper scripts,
package manager and `PATH` order are never compared. Two installations of the
same reviewed build behave identically. A build Loom has not reviewed is refused
as `artifact`, even if it reports a profiled version; a version without a
profile is refused as `unsupported-host`.

**Scope of 2.6.1.** The 2.6.1 profile qualifies only the dashboard
capabilities: placement admission (which gates catalog, titles, select,
journal, entry, statistics and Plan reporter links) and family links. It grants
nothing to semantic native read or request-local routing, which keep refusing
2.6.1. The plugin SDK stays at `@opencode/plugin@2.4.2`. Installed workflows are
not expanded.

**Example.** The user's 2.6.1 comes from npm `@opencode/cli-linux-x64@2.6.1`.
Started as `~/.bun/bin/opencode --standalone`, or copied to
`/custom tools/stock261` and started through the symlink `/tmp/links/opencode`,
the serving child is the same file content (SHA-256 `25c545e4…`), reports 2.6.1
and channel `latest`, and holds `<data>/opencode/opencode.db`, which the reader
derives and proves as in ADR-011. The H0 run (`b6fc144e`) observed exactly this.
The same source rebuilt by a distribution has other bytes and is refused as
`artifact` until reviewed. A beta build would use `opencode.db` too; a build
with the channel `local` would use `opencode-local.db`.

## Satisfies

- [Local history startup and OpenCode compatibility (BR-011)](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md):
  2.6.1 alongside 2.5.1 for the standalone configuration; the serving host is
  judged by its build and behavior, not by one hardcoded hash; executable path,
  file name, launcher, package manager and `PATH` priority do not affect access
  for a reviewed build; no new database path or launch mode; refusal when
  placement meaning cannot be established; structure alone never admits; the
  issued-handle and witness exceptions are unchanged; read-only.
- [Layered engineering history (BR-010)](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md):
  ADR-011's participating-scope boundary on both profiles.
- [Protected source and derived report access (OC-003)](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new text or credential read; the new inputs are `ctx.app` labels.

Not satisfied here: the 2.6.1 qualification itself (Q-H1 H1–H6), activation,
installed acceptance, and every non-dashboard capability on 2.6.1.

## Problem

- **One digest, one version.** ADR-011 section 1 item 2 accepts one
  executable digest, and `src/host-version.ts` one host version. The npm
  2.6.1 executable (`25c545e46011ddbed9db0bd66c6fd5da406548572e51c74e4b918ed1f02761e6`,
  identical to `@opencode/cli-linux-x64@2.6.1` `package/bin/opencode`,
  `e0b6780b`) is refused as `artifact` and the page shows **Catalog
  unavailable** (`8e19790d`). Supporting 2.6.1 by swapping the pin would drop
  2.5.1, which the user requires.
- **Labels are not provenance.** `OPENCODE_VERSION` and `OPENCODE_CHANNEL` are
  build-time defines taken from the build environment or the git branch
  (`packages/script/src/index.ts:20–40`, `packages/cli/script/build.ts:242–246`;
  `packages/cli/src/version.ts:8–9` falls back to `local`). A same-labelled
  build from other code could place Sessions differently or share locks
  differently with the schema unchanged. Only the content of the build ties it
  to the source Loom reviewed.
- **The channel fixes the file name.** The host derives the database name from
  the embedded channel (`database-path.ts:4–13`). Any binding that guesses the
  name from open files can accept a name the host never produces.

**Question:** how does Loom support several OpenCode versions and builds,
independent of installation, while every admitted build is one whose behavior
was reviewed and the database is the one that build resolves?

Outside: the background service, foreground `serve`, P2 and overrides (still
unsupported), Family D, other platforms, and non-dashboard capabilities.

## Decision drivers

1. ADR-011's guarantees unchanged: placement at snapshot acquisition,
   read-only effects, descriptor lifecycles, latches, the stop gate,
   same-request ordering; nothing served on an unknown placement (`47e370ca`).
2. BR-011: location, name, launcher, package manager and `PATH` must not
   matter for an otherwise compatible host; structure alone never establishes
   placement meaning; no new path support or launch mode.
3. Exact, source-derived binding to the host's database.
4. Admitted code is code whose behavior was reviewed: no unprofiled fallback,
   no version range, no claim about later releases.
5. A new version or build is an explicit, reviewable addition.

## Options and comparison

| Option | Outcome |
| --- | --- |
| **A. Swap the single digest for 2.6.1's** | Drops 2.5.1; still one pin. Rejected. |
| **B. Per-version profiles, each with a set of reviewed builds identified by executable digest; R derived from the verified build's channel (chosen)** | Location-independent (a digest is of content, not path); supports several versions and several official builds; keeps ADR-011's binding and proof unchanged. Cost: each new release or new official build needs a reviewed entry; a rebuild of the same source is refused until reviewed. |
| **C. Profiles keyed by version label, engine identity checked through `Bun.version`/`Bun.revision` (first revision)** | Labels are build inputs, not provenance (Critic `c123d556`); a same-labelled build from other code would pass. Rejected. |
| **D. Find R among held files in the data directory (first revision)** | Accepts names the channel rule cannot produce (an `opencode-beta.db`) and repeats the search rejected in ADR-011 (option A′, QA `54a562c8`). Rejected. |
| **E. Admit any version or build whose schema matches a profile** | BR-011: matching structure alone does not establish placement meaning. Rejected; any broader rule is product decision P-1. |
| **F. Native placement through plugin Session records** | Not available: plugin `get` and `list` do not return the workspace at 2.5.1 and 2.6.0 (`f85654ad`), and 2.6.1 was not shown to change that. Stays a reconsider trigger. |
| **G. Hash only the embedded JavaScript bundle** | Would tolerate repacks of the same bundle, but needs a parser for Bun's executable format and still pins the runtime separately. No observed official build differs from another in the runtime alone. Rejected as unneeded machinery. |

## The contract

Only the parts of ADR-011 named here change. All else in ADR-011 applies to
every profile.

### 1. Profiles and reviewed builds

| Field | Meaning | 2.5.1 | 2.6.1 |
| --- | --- | --- | --- |
| `version` | Exact `ctx.app.version` | `2.5.1` | `2.6.1` |
| `source` | Tag and commit every cited fact was read at | `v2.5.1`, `d98c6c183c72d0f9aa66108721b2a27c04936df2` | `v2.6.1`, `a16cfc2336b4e7a1f9ce2f0f9b218eb35c22a222` |
| `builds` | Reviewed builds (below) | one | one |
| `launch` | Arguments after the first element | `serve`, `--stdio` once, optionally `--port <digits>` and `--hostname <value>` | same (`commands/handlers/serve.ts`, `services/standalone.ts:17–20` identical) |
| `configuration` | P1 rules | ADR-011 section 1 item 5 | same (`database-path.ts`, `global-roots.ts`, `global.ts` identical; `server-process.ts` differs only in a comment, lines 79–80) |
| `migrations` | Complete inventory | 75 IDs (`migration.gen.ts` at `d98c6c18`) | 78 IDs: the 75 plus `20261209191917_session_media_blobs`, `20261210063519_automation_timeout`, `20261211112203_session_asset` |
| `sessionColumns` | `session_v2` contract | ADR-011 section 4 step 5 | same (none of the three migrations alters `session_v2`) |
| `capabilities` | Version-gated Loom capabilities | `dashboard-placement`, `dashboard-family`, `semantic-native-read`, `request-local-routing` | `dashboard-placement`, `dashboard-family` only |

A **reviewed build** records:

| Field | 2.5.1 build | 2.6.1 build |
| --- | --- | --- |
| `sha256` of the executable | `68a16c6e3c1ee6d1872bfdc8d5f42aeedfed863cfff3fc4a69e895678d9e025b` | `25c545e46011ddbed9db0bd66c6fd5da406548572e51c74e4b918ed1f02761e6` |
| `origin` | Stock 2.5.1 Linux x86_64 artifact, as recorded in Q-D1 and W0 (`a2a0cf90`) | npm `@opencode/cli-linux-x64@2.6.1`, `package/bin/opencode`; tarball SHA-256 `d757e7082fcd6f5490f9af54ec253cfb733b1e176e9fc565abb5baec1575bbae`, matching the registry's published integrity (`8e19790d`) |
| `channel` | `latest` (W0) | `latest` (H0 `b6fc144e`) |
| `engine` | Bun 1.4.4, SQLite 3.53.4 (W0; executed probe `0f574c37`) | Bun 1.4.4, revision `38afee6c84fcf48c0edb2466aa4b27d287a59c30`, executed SQLite 3.53.4 (H0) |
| `evidence` | ADR-011 "Evidence to date" | `8e19790d`, `b6fc144e`, `e0b6780b`; Q-H1 H1–H6 pending |

**Rules.**

- Profiles and builds are one frozen constant in source, changed only by a
  reviewed code change. No configuration, environment variable, option or file
  can add, edit or select one.
- A build entry is added only with: the package or release asset it comes from,
  the published integrity of that package checked against the downloaded bytes,
  the executable digest, its channel and engine observed in its own serving
  process (an H0 run), and the source comparison for its version. A build from
  any other origin, including a rebuild of the same tag, is not admitted (P-1).
- Every capability gate that compares `ctx.app.version` with
  `QUALIFIED_OPENCODE_HOST` today asks instead whether the profile of that exact
  version lists the capability: `src/plugin.ts:2711` (`familyQualified`) asks
  for `dashboard-family`; `src/semantic-native-read.ts:55,64` for
  `semantic-native-read`; `src/request-local-model-routing.ts:46` for
  `request-local-routing`. On 2.6.1 the last two stay refused.

### 2. Owner setup (replaces ADR-011 section 1 items 2 and 3)

Once, at owner setup. A failure leaves placement **unbound** with the reason
shown, and nothing is opened before step 8.

1. `process.platform === "linux"` (`platform`).
2. The owner is unplaced (`owner-placed`).
3. A profile exists for the exact `ctx.app.version` and lists
   `dashboard-placement` (`unsupported-host`).
4. `/proc/self/cmdline`, ignoring its first element, matches the profile's
   `launch` (`unsupported-launch`).
5. The profile's `configuration` holds in `process.env` captured now
   (`unsupported-config`).
6. The SHA-256 of `/proc/self/exe`, streamed once, equals a build of that
   profile, and `ctx.app.channel` equals that build's `channel` (`artifact`).
7. R is derived from the profile's data-directory rule and the build's
   channel by the host's rule; `realpath(dirname(R)) === dirname(R)`
   (`data-directory`).
8. The engine probe: `SELECT sqlite_version()` on a separate `:memory:`
   connection equals the build's SQLite version; a failure binds an already
   latched reader (`engine-version`), as in ADR-011.

Per read, ADR-011 sections 3 and 4 run unchanged on R, with the profile's
inventory in step 4.

**Why `/proc/self/exe` is path-independent.** It names the file the process is
executing, after the kernel has resolved symlinks; a copy, a hard link, a
renamed file, a file reached through a wrapper that `exec`s it, or a file
replaced on disk after start all give the bytes that are actually running. An
upgrade in place while the host runs therefore does not change the result for
that process.

**What the build check does not cover.** Bytes are compared, not behavior; a
reviewed build is trusted to behave as its source does. Same-account software
and other plugins remain trusted with the native store (ADR-004, ARD-021), as
in ADR-011 section 2.

### 3. Several installations, upgrades and rollback

Each serving process is judged by itself.

| Situation | Result |
| --- | --- |
| A reviewed build installed by npm, Bun, pnpm, a copied file, a renamed file, a symlinked launcher or a wrapper that `exec`s it, anywhere, with any `PATH` order | Admitted when the other checks pass: the bytes are the reviewed ones. |
| `--standalone` with another installation first on `PATH` | The child is the launcher's own executable: `selfCommand()` returns `process.execPath` (`packages/cli/src/util/process.ts:5–11`, identical at both tags), so `PATH` does not choose it. |
| An executable whose file name is `bun`, `node` or `nodejs` (any case, any extension) | Upstream treats it as a runtime and starts the child with an extra entry-point argument (`util/process.ts:6–10`). The launch check refuses it as `unsupported-launch` because the serving process's own command line is not `serve --stdio`, not because of the name. Not tested with a runtime-named executable; see "Open questions". |
| The same version from another origin (rebuild, distribution package built from source, unreviewed official variant such as a baseline or musl build) | `artifact` until a reviewed build entry is added. |
| Two versions on one shared database | The newer host migrates at start; the older host's reads then find newer migrations and are refused (`migration-inventory`). |
| Upgrade 2.5.1 → 2.6.1 | 2.6.1 migrates at start and is admitted (H4). |
| Rollback 2.6.1 → 2.5.1 on a database 2.6.1 migrated | Refused (`migration-inventory`) while the database carries 2.6.1 migrations. Loom never changes the database. Stock 2.5.1 was observed to start and bind on one disposable database that 2.6.1 had migrated, with the reader refusing that way (H4 native, record `d887b025`); that is one observation, not a statement about every database. |
| An older Loom on 2.6.1 | `artifact`, as observed (`8e19790d`). |
| A version with no profile | `unsupported-host`; **Catalog unavailable** until a Loom release adds a profile. |

### 4. Adding a version or a build

1. **Source comparison** of the facts a profile carries and the dashboard
   cites, between the nearest profiled tag and the new tag (see
   [the 2.6.1 profile record](../qualification/opencode-2.6.1.md) for the list,
   A1–A10).
2. **Build evidence:** package or asset, published integrity, executable
   digest, and an H0 run recording channel, Bun revision and executed SQLite.
3. **Requalification:** with unchanged facts and the same engine, Q-H1 for that
   version; a changed fact returns to the architect before any entry is
   written; a new engine needs the ADR-011 section 5 re-read and a full W3.
4. **A reviewed code change** adds the entry with its record IDs.

### 5. Inputs read (amends ADR-011 section 8)

Added: `ctx.app.version` and `ctx.app.channel`. Unchanged: `/proc/self/exe`
(streamed for the digest), `/proc/self/cmdline`, the five environment names,
`/proc/self/fd`, `/proc/locks`. `/proc/self/environ` is still never read.
Reason codes: `unsupported-host` is added; `artifact` now also covers a channel
that disagrees with the matched build.

### 6. Dispatch A amendment (ADR-015; proposed, not implemented)

[ADR-015](adr-015-reported-dispatch-recipient-from-persisted-subagent-part.md)
adds one profile field and one capability. Both are frozen constants under
the rules of section 1. This section follows ARS-023 revision 7 through
amendment 5 and its qualification closure. **Qualification** (the stock
proof, including S-C1 and S-C1e) and **release** (listing the capability)
stay separate: passed qualification evidence is a release precondition,
never a release.

| Field | Meaning | 2.5.1 | 2.6.1 |
| --- | --- | --- | --- |
| `dispatchRecipient` | The ARS-023 R1–R3 expectations (the `session_part` columns and primary-key positions, the `session_part_session_message_idx` columns, the `session_v2` `parent_id` and `fork_session_id` columns) and the four JSON paths of R4, with the native tool name `subagent` and the statuses `completed` and `error` (only `completed` finishes are looked up: ARS-023 B1 condition 2) | As ARS-023, read at `d98c6c18`; the `session_part` DDL (a rowid table, `call_id` in no index) and its write-only search triggers also checked in the published 2.5.1 build (ARS-023 B3) | Same: the `session_part` definition, `partRow`, the success and failure states, the failure snapshot, and the subagent metadata and progress are source-identical in the cited respects at `a16cfc23`, and the published 2.6.1 build has the same `session_part` DDL text (ARS-023 B3) (ARS-023 H1–H14). ARS-023 H15, that no stock subagent failure sets `error.metadata`, was read in the published 2.5.1 and 2.6.1 package builds only. It makes no claim about the reviewed binaries' bytes |
| capability `dashboard-dispatch-recipient` | Gates `recipients` and every reported recipient (ARS-023 Part B). Part A needs no capability. ADR-014's marks are gated by its own `session-fingerprint-read` | **Qualification candidate:** may be listed, unreleased and not activated, solely to run the stock proof. **Release:** listed only together with the record IDs of this build's passed D1–D27, S1–S6, S-C1e and S-D evidence and ADR-014's evidence named in ARS-023 B9 (including S-C1 for the success field at Loom's shipped hook, as scoped by ARS-023 amendment 5), with `session-fingerprint-read` listed for the same build, and only after ADR-014's `02ffa95` amendment, as revised through `e6be130` (which settles ARS-023 I8), is reviewed and its held slices exist (ARS-023 B9 "Release dependency") | Same rule |

Without the capability, ARS-023 runs Part A only: dispatch occurrences, no
recipient, every family note kept. Placement and family are not affected.

**Section 4 addition.** When adding a version, the source comparison must
also re-read ARS-023 H1–H15, with H15 re-read in the new version's
published package build. A change to any of them goes back to the
architect before the capability is listed in a release. A new version
whose stock subagent failures set `metadata.sessionID` is H15's revisit
trigger (ARS-023 H8 "Result").

**Section 5 addition.** No new host input. The data read by the `recipients`
statements is listed in ADR-011 section 8 (ADR-015 amendment).

## Open questions

- **P-1 — anything without a reviewed entry (pending; no broadening assumed).**
  A future version without a profile, or a same-version build from another
  origin, is refused today. Option A keeps it so. Option B would admit some of
  them on other evidence; BR-011 already excludes database structure as that
  evidence, so B would need a new basis and an owner decision. Until decided, A
  applies.
- **Clarified by the requirements owner: what "otherwise compatible" excludes.**
  The BR-011 owner (session `ses_d79b71a3cffeQSnnndSxx08zkC`)
  clarified BR-011's "an otherwise compatible host" for two cases.
  An executable named `bun`, `node` or `nodejs` follows a different upstream
  launch path (section 3): its child gets an extra entry-point argument, so the
  actual launch form is not `serve --stdio` and may be refused as
  `unsupported-launch`. A rebuilt package has bytes that were not reviewed and
  may be refused as `artifact`. In both cases the reason is the actual launch
  form or the unreviewed bytes, never an executable name or path, and package
  managers that install the reviewed bytes stay supported. There is no fallback
  for either case: it is P-1 above, which stays pending. This replaces the
  earlier request that the owner confirm this reading.

## Consequences

- **Positive:** two versions at once; any installation path, name, launcher,
  package manager or `PATH` order for reviewed builds; exact R for every
  channel; ADR-011's binding and proof unchanged; non-dashboard capabilities
  explicitly not granted on 2.6.1.
- **Negative:** every release and every additional official build needs a
  reviewed entry; rebuilt distributions are refused; the startup still streams
  the executable once.
- **Neutral:** every ADR-011 guarantee, latch and route rule is unchanged.
- **Reversible:** nothing is stored or migrated.

## Implementation outline

For the implementer, within this contract:

- `src/host-version.ts`: replace `QUALIFIED_OPENCODE_HOST` with the frozen
  `HOST_PROFILES` table of section 1 and a `hostCapability(version, name)`
  predicate; migrate the three gates of section 1.
- `src/placement-reader.ts`: the binding takes `{ version, channel }` from
  `ctx.app` (passed by `src/dashboard-placement.ts`); setup follows section 2;
  `defaultDatabasePath` applies the channel rule of `database-path.ts:4–13`
  with the build's channel; `readSnapshot` uses the profile's inventory;
  sections 3–5 of ADR-011 are untouched. The 2.6.1 migration IDs come from
  `migration.gen.ts` at `a16cfc23`, recorded with that path and commit.
- Tests: the channel rule (each release channel, `beta` → `opencode.db`,
  `local` → `opencode-local.db`, a channel with a `/` sanitised); a channel
  differing from the matched build; a reviewed digest under a version label of
  the other profile; unknown, empty and absent versions; the first cmdline
  element ignored (any path, any name) while the rest is checked; K1–K7 against
  both inventories; capability gates on 2.6.1 (family on, semantic read and
  routing off); a static check that no path, name or `PATH` value is compared.

## Confirmation

**Q-H1 per profiled build** (owner: qualification reviewer). Linux x86_64,
disposable profiles and synthetic data, no live database, no global
installation, no credential. Evidence classes as ADR-011. Order: A1–A10
settled, then H0, then H1–H6.

- **H0 build and engine (native).** Done for 2.6.1 (`b6fc144e`, pass): the
  symlinked `--standalone` CLI and its `serve --stdio --port 0` child ran digest
  `25c545e4…`; `ctx.app` reported 2.6.1, channel `latest`; Bun 1.4.4 revision
  `38afee6c84fcf48c0edb2466aa4b27d287a59c30`; an executed `sqlite_version()` on a
  fresh `:memory:` connection returned 3.53.4; the serving process held R
  (`<data>/opencode/opencode.db`), R-wal and R-shm with the `SHARED` read lock
  on bytes 1073741826–1073742335 and the `-shm` read lock on byte 128, and no
  WAL lock. That run used an observer, not the candidate reader.
- **H1 installation independence (native, positive, BR-011 verification).**
  The reviewed 2.6.1 bytes, each started with `--standalone`, each reaching an
  eligible Session (not merely starting): (a) the npm package layout in a
  disposable prefix with its launcher symlink; (b) a renamed copy outside
  `PATH` in a directory whose path contains a space, with another OpenCode
  installation first on `PATH`; (c) a symlinked launcher of a third name in
  another directory; (d) a wrapper script that `exec`s (b). The same for the
  reviewed 2.5.1 bytes in an arbitrary location. Pass: same result in every
  case.
- **H2 refusals before any database open.** Native: the stock 2.6.0 artifact
  (`unsupported-host`); stock 2.6.1 in service mode (`unsupported-launch`).
  Component: absent, empty or unprofiled version; a reviewed digest with the
  other profile's version; a channel differing from the build; an unreviewed
  digest with a profiled version (`artifact`); the `bun <script> serve --stdio`
  argument form. Each leaves the page at **Catalog unavailable**.
- **H3 exact R.** Component: the channel rule for every release channel,
  `local` and a sanitised channel. Fixture, as ADR-011 K12: a symlink at R and
  a replaced R refused (unchanged proof). Native: `XDG_DATA_HOME` set to an
  absolute disposable path binds that directory's `opencode.db`.
- **H4 schema and versions.** Fixture: K1–K7 against the 78-ID inventory.
  Native: a 2.5.1 profile upgraded by 2.6.1 admitted; 2.5.1 started on it
  refused (`migration-inventory`), or that 2.5.1 does not start, recorded.
- **H5 ADR-011 W items on 2.6.1.** W3 (1,000 checks with a writer, same
  gates), W4 (a genuine workspace row written by a 2.6.1 host), W5 placed
  before and after acquisition, a browser route smoke (catalog with exact
  titles, select, journal with family links, entry, statistics with children),
  and W8 reader cost.
- **H6 static.** Profiles frozen and unreachable from configuration; no
  comparison of executable path, name or `PATH`; SQL allowlist unchanged; the
  three capability gates use the profile.

**Reconsider if** plugin Session records expose placement or the resolved
database path; a profiled version's engine or channel rule changes; official
builds start differing in the runtime only (option G); or the owner decides P-1.

## Changes to authoritative documents

- [Database workspace admission (ADR-011)](adr-011-database-workspace-admission.md):
  pointer notes at section 1 item 2, section 2, section 4 step 4 and section 8.
  Its text describes the implemented 2.5.1 candidate until this decision is
  implemented.
- [Live witnessed Session timeline (ADR-005)](adr-005-live-witnessed-session-timeline.md)
  "Host version": the family gate becomes the `dashboard-family` capability.
- [OpenCode 2.5.1 adoption candidate](../qualification/opencode-2.5.1.md):
  the single-host policy is proposed for replacement here.
- [OpenCode 2.6.1 compatibility profile](../qualification/opencode-2.6.1.md):
  the A1–A10 settlement, the build evidence and the remaining gaps.

## Addendum: source closure on `463fd412`

Gaps G1–G3 of [the 2.6.1 profile record](../qualification/opencode-2.6.1.md)
are closed by source at both tags (researcher report `b9524c53`, architect
reading of `v2.5.1` `d98c6c18` and `v2.6.1` `a16cfc23`). The decision above is
unchanged; this addendum records the rulings that follow.

**G1 and G2 need no design change.** Session `list` and `get` fields and
paging are unchanged. The new `SessionNotFoundError` from the 2.6.1 promise
adapter is one more thrown error, and Loom's shared admission refuses on any
thrown error (`src/session-catalog.ts:150–162` at `449df227`). The witness hooks
carry no new field or phase from the new 2.6.1 producers. Which tool-hook
events each changed producer causes, and component obligations C1–C7 that
had to pass before G2 was settled, are in the 2.6.1 record, "G2:
producer-to-event map and component obligations" (added on `8b242868` after
reviewer concern `c330fcba`). C1–C7 have since been executed and their
fixtures statically reviewed; the record states the result and its scope.

**G3 is adjudicated against ADR-011's stop gate, and the guarantee holds.**
ADR-011 section 4 promises that a snapshot is one synchronous turn, that the
owner's dispose latches the source before anything else, and that a check made
while the host is stopping fails section 3 and opens nothing. Its section 5
premise 1 needs the host's connection to stay open, holding `SHARED`, while any
Loom snapshot runs. At both tags the host stops in this order:

1. The location's `LocationLifecycle.shutdown` finalizer closes permissions,
   forms and RPC (`packages/core/src/instance.ts:213–218`,
   `location-lifecycle.ts:73–87`).
2. Plugin finalizers run (`plugin/supervisor.ts:131–133`); Loom's disposer
   latches placement first (`src/plugin.ts:2736`).
3. The database, a global node (`database/database.ts:111`), closes last,
   because global scope is forked first (`location-services.ts:54–55`).

So the host's database connection outlives the placement source at both tags,
which is stronger than ADR-011 needs. In the window between steps 1 and 2 a
dashboard request may still arrive. Its native `get` or `list` may then fail
(for example on the closed location), and the admission refuses it. A placement
read in that window still finds the host's connection and locks, so ADR-011
sections 3–5 apply unchanged; the dashboard routes use no permission, form or
RPC service. The 2.6.1 `Permission.CancelledError` and closed-location changes
affect tool calls that ask for permission, which the dashboard does not make.
**Ruling:** no change to ADR-011 or to this decision. The installed W3.6
normal stop on 2.6.1 remains required: the source order is a prediction, and
only the stop run shows that the dispose marker precedes the host's database
close on the reviewed build.

**Installed proof is bounded to what is granted.** The 2.6.1 profile grants
only `dashboard-placement` and `dashboard-family`. Its required installed proof
is the dashboard list in the 2.6.1 record (H1–H6, including W3 with the normal
stop, W4, W5 with the timestamp unit, the browser route smoke, W8, and the G1
and G2 components). The installed workflows for semantic native read,
request-local routing, learning, questions, T04 and T05 are not part of it,
because those capabilities are not granted on 2.6.1 and their gates keep
refusing it. That is not a waiver: granting any of them later needs that
capability's own qualification, and no gate of a granted capability is
skipped.

**Path policy, upstream launch rules and build review are separate rules.**

| Rule | What decides | What Loom reads |
| --- | --- | --- |
| Path policy | Nothing: location, file name, symlinks, wrappers, package manager and `PATH` order never decide admission | The executable's location and name are never compared; the first `/proc/self/cmdline` element is read with the rest and ignored |
| Upstream launch rule | OpenCode's own `selfCommand()` (`util/process.ts:5–11`): an executable whose base name is `bun`, `node` or `nodejs` starts its child with an extra entry-point argument | The arguments after the first element; that child's arguments do not match the launch form, so it is refused as `unsupported-launch`. The refusal comes from the launch form, not from the name |
| Build review | The content of the running executable | The SHA-256 of `/proc/self/exe`; an unreviewed build is refused as `artifact` wherever it is installed |

**Remaining hard stops** (each stops the dashboard on 2.6.1, or the
qualification, until resolved; none is waived):

1. The 2.6.1 proof is recorded, each result for its stated case only (details,
   records and limits in the 2.6.1 record). Installed, on the one admitted launch
   form (P1; the H2 cases exercise refusals of others): H1, H2 (native decisions and the "catalog unavailable" display),
   H3 (positive components), H4 (native upgrade and rollback), H5 W3.0–W3.8
   including the G3 stop order, W4 and W5 (controlled snapshots), a browser
   route **smoke** (not every route) and bounded W8 reader cost. Fixture,
   static and component: the pinned WAL fixture receipt (H3 K10 and K12, K1–K7
   for both inventories), H6 static, the G1 component test and G2 components
   C1–C7. None is a release qualification; the G2 and G1 component results
   are not 2.6.1 host runs. Open: independent review of the assembled
   documentation and of the implementation, the separate full gate of the
   final composition, and any failure or a stop showing the host's database
   closing before the placement dispose, which would return to the architect.
2. The W5 timestamp-unit assumption: observed equal in integer milliseconds on
   2.6.1 for the controlled cases of the 2.6.1 record, row 8; it remains
   evidence for those cases, not a general proof.
3. P-1 (anything without a reviewed entry) stays pending; until decided there
   is no fallback.
4. The former requirement question is clarified by the BR-011 owner (session `ses_d79b71a3cffeQSnnndSxx08zkC`):
   an actual unsupported launch form (for example a runtime-named executable's
   child) and unreviewed rebuilt bytes may be refused, never for a name or
   path, and there is no P-1 fallback. They stay refused as `unsupported-launch`
   and `artifact`. A runtime-named executable has not been run against a stock
   host: it is a stated limit, not a tested one.
5. Implementation exists in the local candidate (`f37733f`) but is not
   published, independently accepted as a whole, installed or activated. At the
   published baseline `449df227` it did not exist. The migration planned by
   Critic QA `585f5557` (`tests/test_host_versions.py` and the native test and
   harness imports of `QUALIFIED_OPENCODE_HOST` move to the profile table, with
   no workflow expansion) is done in the candidate; the constant no longer
   exists in `src/`.
