---
type: Architectural Decision
title: ADR-012 — Admit OpenCode hosts by per-version compatibility profiles checked in the serving process, not by one executable digest
description: "Replaces ADR-011's single executable SHA-256 and the single qualified host version with exact per-version compatibility profiles. The serving process is judged by its reported OpenCode version, its running Bun and SQLite, its launch arguments and the database file it actually holds, never by where or how OpenCode was installed. Supports 2.5.1 and, once qualified, 2.6.1 together; unknown versions and engines fail closed. ADR-011's integrity, lifecycle and workspace guarantees are unchanged."
tags: [architecture, opencode, compatibility, upgrade, dashboard, admission, sqlite]
timestamp: 2026-12-18T00:00:00Z
---

**Status:** Proposed, first revision. Not implemented and not qualified; the
release candidate (`rc/startup-test-adr011-e3d57090`, published baseline
`449df227c69a4c8339f4a37c5e373c4f173386af`) still checks the 2.5.1 digest and
refuses 2.6.1. Loom Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`. Authority:
the user's approval "Add support for OpenCode 2.6.1. Replace the single
hardcoded executable hash with compatibility checks that accommodate future
upgrades. Preserve database integrity and workspace isolation checks", and the
user's binding requirement "There should not be a required path, since there are
so many ways of installing opencode" (both relayed in this assignment,
2026-12-18). Operator decision `47e370ca` (read placement from the database;
nothing is served on an unknown placement) still governs. The 2.6.1 profile
values depend on a separate source comparison of 2.5.1 and 2.6.1; the items it
must settle are listed in [the 2.6.1 profile record](../qualification/opencode-2.6.1.md).
One product decision is open (P-1, below); the recommended answer keeps the
current guarantee.

# Admit OpenCode hosts by per-version compatibility profiles checked in the serving process

## Decision

Loom stops recognising a supported OpenCode by the SHA-256 of its executable.
When the dashboard owner starts inside a serving OpenCode process, it checks
what that process **is and does**, using only evidence available inside the
process:

1. **Which OpenCode code runs:** the version the host reports to the plugin
   (`ctx.app.version`) must have a **compatibility profile**. Profiles exist
   for exact versions only: 2.5.1 now, 2.6.1 once qualified.
2. **Which database engine runs:** the running Bun (`Bun.version` and
   `Bun.revision`) and the SQLite that a `:memory:` probe reports must be an
   engine qualified for that profile.
3. **How the process was started:** the arguments after the program name must
   match the profile's launch form (`serve --stdio`, as `opencode --standalone`
   starts it). The program name itself, its directory and its file name are
   never examined.
4. **Configuration:** the same P1 conditions as ADR-011 (no database
   overrides; `XDG_DATA_HOME` unset or absolute).
5. **Which database it holds:** the one file in the host-resolved data
   directory whose name follows the host's own naming rule **and** that this
   process holds open with live SQLite WAL locks, found from the kernel's
   descriptor table, not assumed to be called `opencode.db`.
6. **What that database contains:** at every read, the migration inventory and
   the `session_v2` columns that the profile records.

Nothing depends on where or how OpenCode was installed: no executable path,
prefix, package manager, wrapper location, `PATH` order or file name is
required or read. An unknown version, another engine, another launch mode, an
override, an ambiguous database or a schema mismatch makes placement
**unavailable**, exactly as an unsupported host is today. Adding a future
version means adding a profile after a source comparison and qualification
(section "Adding a version"); there is no version range and no automatic
admission.

**Why this design.** The digest did several jobs at once: it fixed the
OpenCode code, the build channel that names the database, the embedded Bun and
the embedded SQLite. Each job now has its own check against the running
process, so a compatible build passes wherever it is installed, and an
incompatible one still fails for the reason that actually matters.

**Example.** The user's 2.6.1 comes from the npm package
`@opencode/cli-linux-x64@2.6.1` and is started through `~/.bun/bin/opencode`.
The same bytes copied to `/custom tools/stock261` and started through a symlink
`/tmp/links/opencode` behave identically: in both cases the serving child runs
`serve --stdio --port 0`, reports 2.6.1, Bun 1.4.4 and SQLite 3.53.4, and holds
`~/.local/share/opencode/opencode.db`, whose migrations are 2.6.1's. Placement
is read and the dashboard works, subject to the 2.6.1 qualification. A 2.6.2
for which Loom has no profile is refused as `unsupported-host`; the same 2.6.1
code run under a differently built Bun is refused as `unsupported-engine`.

**Limits.** Support stays as narrow as ADR-011 P1: Linux x86_64, an unplaced
owner, `serve --stdio` with the default data path. The background service,
foreground `serve`, `OPENCODE_DB` (P2) and other overrides remain unsupported.
Each OpenCode release still needs a Loom release with its profile before the
dashboard works on it. The host's own version report is trusted (section 2).

## Satisfies

- [Layered engineering history (BR-010)](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md):
  keeps ADR-011's participating-scope boundary (no Session placed in another
  workspace is admitted) and extends it to every profiled version.
- [Local history startup (BR-011)](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md):
  still read-only; no database or WAL write, no sidecar creation (ADR-011
  section 5, unchanged).
- [Protected source and derived report access (OC-003)](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no text or credential read. The new inputs are metadata (section 8), compared
  and dropped.
- The user's no-required-path requirement (2026-12-18), as the constraint in
  "Decision drivers" item 2. It is captured here because no requirement
  document holds it yet; the requirements owner should record it (see the
  handoff for this Action).

Not satisfied here: the 2.6.1 qualification itself (Q-H1 below), activation,
installed acceptance, and the non-dashboard capabilities on 2.6.1 (section 1).

## Problem

- **The digest is tied to one build, not to compatibility.** The user's
  installed 2.6.1 (npm `@opencode/cli-linux-x64@2.6.1`, executable digest
  `25c545e46011ddbed9db0bd66c6fd5da406548572e51c74e4b918ed1f02761e6`) was
  refused as `artifact` before the engine check, and the page showed
  **Catalog unavailable** (reviewer assessment `8e19790d`; installed baseline
  `1a124fac`). Earlier, concern `4c0eb98d` recorded an `opencode` on `PATH`
  whose digest differed from the qualified one although the ELF build ID
  matched; its cause was not established. A digest changes with any repack,
  rebuild or distribution, so it cannot follow the user's requirement that the
  way OpenCode is installed must not matter.
- **One qualified version at a time.** The 2.5.1 qualification policy allows
  exactly one host version (`src/host-version.ts`,
  [OpenCode 2.5.1 adoption candidate](../qualification/opencode-2.5.1.md)).
  Supporting 2.6.1 that way drops 2.5.1; the user requires both.
- **What the digest actually guaranteed** (ADR-011 section 1 item 2), and what
  replaces each part:

| Job the digest did | Why it matters | Replacement (this decision) |
| --- | --- | --- |
| Fixed the OpenCode code: data-path rule, launch meaning, schema meaning, family facts | ADR-011 sections 1–2 and ADR-005 §B cite source at one tag | Exact host version → profile with facts cited at that version's tag; cross-checked against the database's own migration inventory at every read |
| Fixed the build channel, which names the database file | ADR-011 section 2 derived `opencode.db` | The held file in the data directory that matches the host's naming rule (section 3) |
| Fixed the embedded Bun | ADR-011 sections 4–5 cite Bun `bun-v1.4.4` (`38afee6c`) for `close(true)`, `fileControl` and the single statically linked SQLite | `Bun.version` and `Bun.revision` of the running process |
| Fixed the embedded SQLite | Section 5 cites SQLite 3.53.4 | The executed `sqlite_version()` probe (already in ADR-011) |
| Fixed platform and architecture (Linux x86_64 artifact) | All observations ran there | Explicit `process.platform` and `process.arch` checks |

**Question:** how does Loom admit compatible OpenCode hosts, including later
compatible releases, from evidence about the serving process rather than its
installation, without weakening any ADR-011 guarantee or admitting an
unverified host?

Outside this decision: the background service, P2 and overrides (unchanged,
still unsupported), Family D, other platforms, and the qualification of
non-dashboard capabilities on 2.6.1.

## Decision drivers

1. **ADR-011 guarantees unchanged:** workspace placement judged at snapshot
   acquisition, read-only effects, descriptor lifecycles, latches, the stop
   gate and same-request ordering. Outside the envelope nothing is served on an
   unknown placement (`47e370ca`).
2. **No required installation path** (user requirement): no executable path,
   prefix, package manager, wrapper location, `PATH` priority or file name may
   be required. The serving process and its compatibility are evaluated, not
   how or where it was installed.
3. **Positive binding to the host's database**, never a guess or a free
   search, and no silent support for overrides.
4. **Fail closed** on unsupported hosts, with no version range or blind
   bypass, and no claim that future versions work.
5. **A cheap, explicit path for a new version**, so an upgrade does not need a
   redesign.
6. **Minimal new inputs**, no credential reads.

## Options and comparison

| Option | Outcome |
| --- | --- |
| **A. Digest allowlist** (add `25c545e4…` beside `68a16c6e…`) | Smallest change, but fails driver 2: every repack, rebuild or distribution of the same version is a new digest, so support would still depend on how OpenCode was installed. Each upgrade needs a digest for every distribution channel. Rejected. |
| **B. Exact per-version profiles, checked against the running process; database found from held files (chosen)** | Meets every driver. Cost: a profile table, a source comparison per OpenCode release, and trust in the host's version report (section 2). |
| **C. Version-agnostic compatibility**: admit any version whose database migrations and `session_v2` columns exactly match a qualified profile and whose engine is qualified | Would keep the dashboard working on patch releases without a Loom release. But OpenCode can change where placement is recorded without a migration that Loom can see, and its workspace model changed repeatedly in 2026 (migrations `workspace`, `add_session_workspace_id`, `workspace-name`, `workspace_domain`, `nullable_workspace_binding`, `space`). A missed change would admit a Session placed in another workspace without any signal, which `47e370ca` forbids. Not chosen; kept as product decision P-1. |
| **D. Version range** (for example any 2.x ≥ 2.5.1) | A blind bypass of every cited fact. Rejected by driver 4. |
| **E. Native placement**: read the workspace from the host's own Session records | Simpler and needs no private schema, but at 2.5.1 and 2.6.0 plugin `list` and `get` remove `workspaceID` (comparison `f85654ad`). Kept as a per-profile choice: a profile may use it when the conditions in section 1 hold for that version. Whether 2.6.1 qualifies is a source-comparison item. |
| **F. Find any held database with an OpenCode-like schema** | Loom itself holds several WAL databases in the host process (`src/store.ts:130`, `src/evaluation-store.ts:145`, `src/learning.ts:72`, `src/quota-state.ts:232`), and other plugins may too. Telling them apart would mean opening other components' databases. Rejected. |
| **G. Keep the derived name `opencode.db`** and drop only the digest | Works for official builds, but turns the build channel, a property of how OpenCode was built, into a fixed path assumption: a build with another channel uses `opencode-<channel>.db` and would be refused. Option B's binding removes that assumption at no extra risk. Rejected. |

## The contract

This decision changes only the parts of ADR-011 named below. Everything else in
ADR-011 (sections 3–8 not mentioned here, the latch set, the stop gate, route
coverage, the allowlist) applies unchanged to every profile.

### 1. Compatibility profiles

A profile records, for **one exact OpenCode version**, the facts Loom relies on
and where they were read:

| Field | Meaning | 2.5.1 value |
| --- | --- | --- |
| `version` | Exact `ctx.app.version` string | `2.5.1` |
| `source` | Upstream tag and full commit at which every fact below was read | `v2.5.1`, `d98c6c183c72d0f9aa66108721b2a27c04936df2` |
| `engines` | Qualified engine identities: Bun version, full `Bun.revision`, SQLite version, and the source citation set for ADR-011 sections 4–5 | Bun `1.4.4`, revision `38afee6c…` (full value to be recorded from H0), SQLite `3.53.4` |
| `launch` | Accepted arguments after the program name | `serve`, then `--stdio` once, optionally `--port <digits>` and `--hostname <value>`, nothing else |
| `configuration` | Every environment input that changes database resolution at `source`, and its required state | `OPENCODE_DB`, `OPENCODE_DISABLE_CHANNEL_DB`, `OPENCODE_TEST_HOME` absent; `XDG_DATA_HOME` absent or absolute and non-empty |
| `dataDirectory` | The host's data-directory rule | `join(XDG_DATA_HOME or join(homedir, ".local", "share"), "opencode")` |
| `databaseName` | Every file name the host's rule can produce with the overrides absent | `opencode.db`, or `opencode-<channel>.db` with the channel characters the source allows |
| `migrations` | The complete migration ID inventory | The 75 IDs of `migration.gen.ts` at `d98c6c18` |
| `sessionColumns` | The `session_v2` contract | `id` `TEXT` primary key; `project_id`, `workspace_id`, `directory` `TEXT`; `time_updated` `INTEGER` |
| `placementSource` | `database` (ADR-011) or `native` (option E) | `database` |
| `capabilities` | The version-gated Loom capabilities this version is qualified for | `dashboard-placement`, `dashboard-family`, `semantic-native-read`, `request-local-routing` |
| `evidence` | Qualification record IDs | ADR-011 "Evidence to date" |

**Rules.**

- Profiles are a frozen constant in one source module, changed only by a
  reviewed code change. No configuration, environment variable, option or file
  can add, edit or select a profile. Version matching is an exact string
  comparison; an absent or empty version has no profile.
- Every capability gate that today compares `ctx.app.version` with
  `QUALIFIED_OPENCODE_HOST` asks instead whether the profile for that exact
  version lists the capability. A version can be qualified for the dashboard
  and not for request-local routing. The dashboard needs `dashboard-placement`
  (catalog, select, journal, entry, statistics and Plan reporter admission all
  pass through it, ADR-011 section 7) and `dashboard-family` (ADR-005 §B family
  links and ARS-020 children). Titles (ADR-010) and the catalog (ADR-004) have
  no gate of their own; they are reachable only through placement admission, so
  their cited facts are part of the `dashboard-placement` qualification.
- `placementSource: native` may be chosen for a version only if, at that
  version's source: the plugin's Session `get` and `list` return the Session's
  workspace from the same stored record they return the directory from; an
  unplaced Session is distinguishable from an unknown value; and the field is
  part of the supported plugin contract. Eligibility is then judged on the
  native record that admitted the Session (ADR-011 section 6 without the
  snapshot), and the ADR-011 reader is not used for that version. Otherwise the
  profile uses `database`.

### 2. Owner setup (replaces ADR-011 section 1 items 2 and 3)

Checked once at owner setup, in this order. Each failure leaves placement
**unbound** with the reason shown; nothing is opened before step 9.

1. `process.platform === "linux"` (`platform`).
2. `process.arch === "x64"` (`platform`). This keeps the architecture the
   digest implied; arm64 needs its own qualification run.
3. The owner is unplaced (`owner-placed`).
4. A profile exists for the exact `ctx.app.version` and lists
   `dashboard-placement` (`unsupported-host`).
5. `/proc/self/cmdline` **after its first element** matches the profile's
   `launch` form (`unsupported-launch`). The first element (program path and
   name) is never read or compared.
6. The profile's `configuration` holds in `process.env` captured now
   (`unsupported-config`).
7. The data directory D from the profile's rule is absolute and canonical:
   `realpath(D) === D` (`data-directory`).
8. The global `Bun` exists, and `Bun.version` and `Bun.revision` equal one of
   the profile's `engines` (`unsupported-engine`). These are properties of the
   running process, so they are the same wherever the executable lies.
9. The engine probe: `SELECT sqlite_version()` on a separate `:memory:`
   connection equals that engine's SQLite version. As in ADR-011, a failure
   binds a reader that is already latched (`engine-version`).

`/proc/self/exe` is no longer read or hashed. Binding therefore no longer
streams the executable at startup.

**What the version report rests on.** `ctx.app.version` is the host's own
statement through the supported plugin interface. Same-account software is
trusted with the native store (ADR-004, ARD-021), so a host that misreports its
version is outside the threat model, as a modified executable was before. The
report is also cross-checked at every read: a host applies its own migrations
at startup, so a database whose inventory does not match the claimed version's
profile is refused (section 4). **Residual, stated:** a modified build that
reports a qualified version, keeps that version's schema and changes where
placement is recorded would not be detected. The digest would have caught a
modified binary of that kind; under the trust model this is not defended.

### 3. Finding the database (replaces ADR-011 section 2's single file name)

ADR-011 derived the full path R, including the file name the build channel
fixes. R is now found per read, synchronously, before the unchanged ADR-011
section 3 proof, with no Loom connection open:

1. For each entry of `/proc/self/fd`, read its link text and the identity
   (device, inode) of its target. An entry is a **candidate** when its link
   text, after removing a trailing ` (deleted)`, has the directory exactly D and
   a file name matching the profile's `databaseName`.
2. Group candidates by identity. Exactly one identity is required. None is
   `descriptors` (no held database); more than one is `binding-ambiguous`. A
   candidate marked ` (deleted)` counts toward ambiguity and can never be R.
3. R is that candidate's path. `lstat(R)` must show the candidate's identity
   (`file-identity`). Then ADR-011 section 3 runs unchanged on R: file facts,
   R-wal and R-shm descriptors, and this process's SQLite lock rows.
4. After the connection closes, ADR-011 section 4 step 8 repeats steps 1–3
   and requires the same R and identity, in addition to its own checks.

Link text is compared with D and dropped. It is never kept, logged, returned or
used to open anything; SQLite opens R by its ordinary path, never a `/proc`
path. Loom's own databases live under `XDG_STATE_HOME/loom` with the `.sqlite`
suffix (`src/plugin.ts:417–421`), so they are never candidates.

**Why this is still a positive binding.** D comes from the host's own
data-directory rule and the name pattern from the host's own resolution source.
The file must be held by this process with SQLite's WAL locks. Only the build
channel, which the digest used to fix, is no longer assumed. This differs from
the rejected basename search (ADR-011 option A′): it is confined to the host's
directory and naming rule, any second candidate (including a deleted file the
host still holds) refuses, and the lock proof is unchanged. The residual of
ADR-011 section 3 (the host's file renamed out of D while another in-process
connection holds a new file at R in WAL mode) is unchanged.

**Overrides are still refused.** `OPENCODE_DB`, `OPENCODE_DISABLE_CHANNEL_DB`
and `OPENCODE_TEST_HOME` must be absent (section 2 step 6). The binding never
follows an override; P2 and service mode stay unimplemented.

### 4. Snapshot changes (ADR-011 section 4)

- Step 4: every ID of the profile's `migrations` is present, none sorts after
  the profile's newest, and there are at most 1,000 rows. Older unknown IDs are
  allowed, as before.
- Step 5: the profile's `sessionColumns`.

The SQL allowlist, the order of statements, finalization, the release check
and the latch set are unchanged.

### 5. Engine facts (ADR-011 section 5)

ADR-011 section 5 and the Bun facts of section 4 hold only for an engine whose
citations were read at its own tag. Each profile engine names that citation
set. Today there is one: Bun `bun-v1.4.4` (`38afee6c`) with SQLite 3.53.4. A
profile cannot list a new engine until those functions are re-read at the new
tag and ADR-011 W3 passes on it.

### 6. Inputs read (amends ADR-011 section 8)

Added: `ctx.app.version`; `process.arch`; `Bun.version` and `Bun.revision`;
the link text of `/proc/self/fd` entries (compared with D and dropped).
Removed: `/proc/self/exe`. The environment list is the profile's
`configuration` plus `HOME` through `os.homedir()`; for 2.5.1 it is the same
five names as ADR-011. `/proc/self/environ` is still never read. Reason codes
stay fixed strings: `unsupported-host`, `unsupported-engine` and
`binding-ambiguous` are added, `artifact` is retired.

### 7. Several installations, upgrades and rollback

Each serving process is judged by itself. The launcher that started it, and any
other installation on the machine, do not matter.

| Situation | Result |
| --- | --- |
| The same version installed several ways (npm, Bun global, copied binary, symlinked or renamed launcher, wrapper script that `exec`s it) | Each serving process is admitted if its engine and database checks pass. |
| The same version built with a different Bun (for example from source with a distribution's Bun) | `unsupported-engine` until that engine is qualified for the profile. |
| A launcher from one installation starts a serving child from another | The child is judged. If it is another version, its own profile applies. |
| Two versions running at once on one shared database | The newer host migrates the database at start. From then on the older host's reads find newer migrations and are refused (`migration-inventory`); the newer host is admitted. |
| Upgrade from 2.5.1 to 2.6.1 | 2.6.1 migrates the database at start; admitted (H4). |
| Rollback from 2.6.1 to 2.5.1 on a database 2.6.1 has migrated | Refused (`migration-inventory`) for as long as that database carries 2.6.1 migrations. Loom never changes the database. Whether 2.5.1 starts at all on such a database is upstream behavior, not established. |
| An older Loom (digest check) on 2.6.1 | Refused as `artifact`, as observed. |
| A new OpenCode version with no profile | `unsupported-host`; the catalog shows **Catalog unavailable** until a Loom release adds a profile. |

### 8. Adding a version

This is how the design accommodates future upgrades without a version range:

1. **Source comparison** between the nearest profiled version and the new one,
   at exact tags, for each fact a profile carries and each fact the dashboard
   cites: data-directory and file-name rule, launch handling, environment
   inputs, migration inventory and `session_v2` definition, where placement is
   written and whether plugin Session records expose it, how the host opens and
   keeps its database (one connection per process, WAL, read locks held for the
   connection's life), the Bun version pin, ADR-005's three `parentID` source
   points and witness hooks, ADR-010's title source, and ADR-004's native
   `list`, `get` and location facts.
2. **Depth of requalification:**
   - unchanged facts and an already qualified engine: the H-items of Q-H1 for
     that version (location independence, refusals, binding, schema, a reduced
     W3, W4, W5 and the route smoke);
   - any changed fact: the architect revises the affected ADR section before a
     profile is written;
   - a new engine: the section 5 re-read and a full ADR-011 W3.
3. **A reviewed code change** adds the profile with its evidence record IDs.

The dashboard is unavailable on a new version between its release and this
change. That is the price of driver 1; P-1 is the alternative.

## Open product decision

**P-1 — admitting a version that has no profile.** Recommended: **(a) exact
profiles only.** Alternative: (b) also admit a version without a profile when
its database's migration inventory and `session_v2` definition exactly equal a
profiled version's and its engine is qualified for that profile.

- (a) keeps decision `47e370ca` as written; every OpenCode upgrade leaves the
  dashboard unavailable until Loom ships a profile.
- (b) keeps the dashboard working across releases that change no schema, but
  accepts that a release which moves placement without a migration would show
  Sessions placed in another workspace, with no warning. That is a weaker
  guarantee than today's and needs the operator's explicit acceptance.

The architecture works either way; (b) would add one rule to section 2 step 4
and a fixture set, nothing else. Until decided, (a) applies.

## Consequences

- **Positive:** support no longer depends on installation path, method,
  wrapper, symlink, file name or `PATH`; 2.5.1 and 2.6.1 can be supported
  together; refusals name the real reason (`unsupported-host`,
  `unsupported-engine`, `binding-ambiguous`); startup no longer reads the whole
  executable.
- **Negative:** each OpenCode release needs a profile release and a source
  comparison; the profile table is maintained; the host's version report is
  trusted (section 2 residual); one more synchronous scan of `/proc/self/fd`
  link text per read (cost to be measured with W8).
- **Neutral:** every ADR-011 guarantee, latch and route rule is unchanged.
  Support limits are unchanged except that the build channel no longer matters.
- **Reversible:** nothing is stored or migrated.
- **Technology impact:** users are no longer tied to one distribution; Loom
  maintainers carry the per-release comparison; no new authority or data.

## Confirmation

**Q-H1, one synthetic qualification per profiled version** (owner: the
qualification reviewer). Linux x86_64, disposable profiles and synthetic data,
no live database, no global installation, no credential. Evidence classes are
ADR-011's: *native* means the stock artifact runs the candidate; *fixture* means
real SQLite files built from scratch with a holder connection; *component* means
injected process evidence through the test-only seam. A native item is never
replaced by a weaker class. Retained 2.6.1 artifact and harness: workspace
`3bc2928a-f9c5-4622-b293-dd70b7c48efe` (assessment `8e19790d`).

- **H0 engine identity (native).** In the serving process of the stock 2.5.1
  and 2.6.1 artifacts, the candidate records `Bun.version`, the full
  `Bun.revision` and its executed `sqlite_version()`. They must equal the
  profile engine whose citations were read; otherwise stop and return to the
  architect. Metadata already observed for 2.6.1 (`8e19790d`: Bun 1.4.4,
  `process.versions.sqlite` 3.53.4) does not replace this.
- **H1 installation independence (native, positive).** The same stock 2.6.1
  bytes, each started with `--standalone`, each serving child bound and
  returning available reads with the same admission for the same synthetic
  Sessions:
  (a) the npm package layout in a disposable prefix with its launcher symlink;
  (b) a copy in a directory whose path contains a space, under another file
  name (for example `/custom tools/stock261`);
  (c) a symlinked launcher with a third name in another directory
  (`/tmp/links/opencode` → (b); launching was observed in `1a124fac`, binding
  was not);
  (d) a shell wrapper that `exec`s (b);
  (e) (b) started by absolute path with a decoy `opencode` of another version
  first on `PATH`.
  Plus the stock 2.5.1 artifact copied to an arbitrary location (regression).
  Pass: every case bound, no reason code, available reads.
- **H2 unsupported runtime (refusals before any database open).**
  Native: the stock 2.6.0 artifact → `unsupported-host`; stock 2.6.1 service
  mode → `unsupported-launch`. Component: an absent, empty or unprofiled
  version; a profiled version with another `Bun.revision` and with no `Bun`
  global; `bun <script> serve --stdio` arguments; another architecture.
  Each: unbound with the exact reason, and the page shows **Catalog
  unavailable**.
- **H3 database binding.** Native: `XDG_DATA_HOME` set to an absolute
  disposable path binds the file in that directory, while Loom's own stores are
  held in the same process. Fixture: a held `opencode-beta.db` in D binds
  (channel independence); two held names in D → `binding-ambiguous`; a held
  deleted file plus a new held file of the same name → `binding-ambiguous`; a
  held file only outside D, or a name outside the rule → `descriptors`; a
  symlink in D's path → `data-directory`.
- **H4 schema and versions.** Fixture: ADR-011 K1–K7 against the 2.6.1
  inventory. Native: a stock 2.5.1 profile upgraded by stock 2.6.1 is admitted;
  stock 2.5.1 started on that migrated profile is refused as
  `migration-inventory` (or, if 2.5.1 does not start, that observation is
  recorded instead).
- **H5 the ADR-011 W items on 2.6.1.** W3 effects (1,000 checks with a writer,
  the same gates), W4 with a genuine workspace row written by a 2.6.1 host, W5
  placed-before and placed-after acquisition, a W6 route smoke in a browser
  (catalog with exact titles, select, journal with family links, entry,
  statistics with children), and W8 reader cost including the descriptor scan.
- **H6 static.** No `/proc/self/exe` read and no digest constant; the profile
  table is frozen and unreachable from configuration; the first
  `/proc/self/cmdline` element is never read; the SQL allowlist is unchanged.

**Current evidence.** Only the refusal of 2.6.1 by the digest check and its
launch through a symlinked path with a space are observed (`8e19790d`,
`1a124fac`). Every H item above is pending, and no SQL against a 2.6.1 database
has run.

**Reconsider if** OpenCode exposes placement or its resolved database path to
plugins (switch that profile to `native` or bind to the exposed path); the host
opens more than one database in D; the operator chooses P-1 (b); a profiled
version's engine changes; or builds with other engines become common enough to
justify qualifying them.

## Changes to authoritative documents

- [Database workspace admission (ADR-011)](adr-011-database-workspace-admission.md): pointer notes in
  section 1 items 2–3, section 2, section 4 step 4 and section 8 to this
  decision. Its text keeps describing the implemented 2.5.1 candidate until
  this decision is accepted and implemented.
- [Live witnessed Session timeline (ADR-005)](adr-005-live-witnessed-session-timeline.md) "Host version":
  pointer note; the family gate becomes the `dashboard-family` capability.
- [OpenCode 2.5.1 adoption candidate](../qualification/opencode-2.5.1.md):
  the single-host policy is proposed for replacement here.
- New: [OpenCode 2.6.1 compatibility profile](../qualification/opencode-2.6.1.md),
  the items the source comparison must settle and the profile values.
