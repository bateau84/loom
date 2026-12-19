---
type: Architectural Decision
title: ADR-018 — Admit any OpenCode release whose serving process meets Loom's runtime data contract, instead of pinning releases and executable digests
description: "Supersedes ADR-012's per-release profiles and executable digests for the dashboard capabilities. The dashboard works on any OpenCode release when, in the serving process, the checks Loom already makes at runtime hold: Linux, an unplaced owner, the standalone stdio launch, the default database location derived from the host's reported channel and proven held by the host's live WAL connection, SQLite 3.53.4 or later with the read-only controls confirmed on every read, the session_v2 columns Loom reads with their declared types, and per-row agreement with the native record. The version is a reported label, shown and logged, never compared. A failed check names the running version and the missing contract element on the page, in Loom's diagnostics and in the warning line. New releases get evidence from a scheduled release watch, which never makes support conditional on a Loom change. One owner decision (D-1, the meaning of workspace_id on releases no one has checked) is open."
tags: [architecture, opencode, compatibility, upgrade, dashboard, admission, sqlite]
timestamp: 2026-12-19T00:00:00Z
---

**Status:** Proposed. Ready for acceptance except for one owner decision,
**D-1** (section 5): whether Loom may presume that `session_v2.workspace_id`
keeps its meaning on an OpenCode release that nobody has checked yet. The
recommended answer (D-1 option A) needs no other change in this document;
option B adds one guard, described in section 5. Nothing here is
implemented. The contract is in
[ARS-026](../spec/ars-026-opencode-host-data-contract-and-compatibility-status.md).
Loom Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`, written against the
published preview `timeline-integration-e3d57090` at `4c56b22e`.

**Authority.** The user's requirement of 2026-12-19, after upgrading to
2.6.4: "i just upgraded to 2.6.4. it cant be dependent on version like
this, i think. new updates come all the time for opencode". Read as
accepted product intent: supported operation must not depend on an exact
OpenCode release or executable hash, and an ordinary release must work
without a Loom code change, as long as the data Loom needs is still there
and means the same. It narrows two earlier positions:
[BR-011](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md)'s
"does not … guarantee support for later releases" and ADR-012's open
question P-1 ("anything without a reviewed entry"), which this answers with
"admit on runtime evidence". BR-011's sentence "Matching database structure
alone does not establish placement meaning" is **not** waived by this
document; section 5 shows where it still bites and asks the owner.

# Admit any OpenCode release that meets the runtime data contract

## Decision

The dashboard stops asking "is this an OpenCode release Loom has
reviewed?" and asks only "does this serving process, right now, give Loom
the data it reads, in the form it reads it, through a connection it can
prove is the host's own?". Every safety property that the exact profiles
served is kept, but each is checked at runtime against the running host
instead of being inferred from a release pin.

1. **No release or build pin for the dashboard.** `ctx.app.version` is not
   compared with anything for `dashboard-placement` or `dashboard-family`.
   The executable digest is no longer computed. Both capabilities depend
   only on the placement reader binding (ARS-026 section 2).
2. **What is checked instead** (ARS-026 section 2, elements E1–E14):
   - at owner setup: Linux; an unplaced owner; the launch is `serve` with
     exactly one `--stdio` and no `--service` (other arguments are
     ignored); the P1 configuration of ADR-011; a reported channel; the
     database path R derived from that channel by the host's own rule; and
     the engine: `sqlite_version()` is 3.53.4 or later within SQLite 3;
   - before and after every snapshot, unchanged from ADR-011: the proof
     that this process holds R in WAL mode with SQLite's shared lock, the
     `PERSIST_WAL` read-back, the negative `journal_size_limit`, the
     descriptor release check and the lock comparison, with the same
     latches;
   - in every snapshot: the `migration` table is readable (it no longer has
     to match an exact list), `session_v2` has the five columns Loom reads
     with their declared types and primary key, rows have the expected
     shape, the journal mode is WAL;
   - for every Session row: project, directory and update time agree with
     the native record the host itself returned (ADR-011 section 6,
     unchanged).
3. **Messages name the reason.** A failed check gives a status with the
   running version and the failed contract element. The page shows it
   instead of today's "reopen this page after Loom has restarted", Loom's
   diagnostics (`loom_agents`) carry it, and the warning line says it once
   (ARS-026 sections 3 and 4).
4. **Evidence for new releases comes from a release watch**, a scheduled
   CI job that checks every new OpenCode release against this contract
   and the placement meaning. Its result is recorded; it never gates the
   installed plugin (section 6).

**Example.** The user's 2.6.4 is the npm package
`@opencode/cli-linux-x64@2.6.4`, started as `opencode --standalone`. Its
serving child is `opencode.exe serve --stdio --port 0`, reports channel
`latest`, embeds Bun 1.4.4 (`38afee6c8`) and SQLite 3.53.4, and holds
`~/.local/share/opencode/opencode.db` with SQLite's shared lock (observed
read-only on 2026-12-19, section "Evidence"). Its database has the same 78
migrations as 2.6.1 and the same `session_v2` columns. Today that host is
refused as `unsupported-host` before anything is checked. Under this
decision it passes every element, and the dashboard opens. If a later
release renamed `session_v2.directory`, the page would say: "OpenCode 2.7.0
stores Sessions differently from what the dashboard reads
(session_v2.directory is missing). The dashboard stays off for this
OpenCode until Loom supports the change." and nothing would be served.

## Satisfies

- [Local history startup and OpenCode compatibility (BR-011)](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md),
  as narrowed by the user's 2026-12-19 requirement: judged by
  compatibility checks of the serving host, not by a hash; executable
  path, name, launcher, package manager and `PATH` order still do not
  matter; no new database path or launch mode; workspace isolation and
  database integrity on success and refusal; refusal when placement cannot
  be checked safely. The sentence on structure and placement meaning is
  satisfied only with D-1 decided (section 5).
- [Layered engineering history (BR-010)](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md):
  the participating-scope boundary of ADR-011 on every admitted release.
- [Protected source and derived report access (OC-003)](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new text, credential or retention. The status carries only fixed
  reason codes, fixed element names, the host's version and channel
  labels and a SQLite version string.

Not satisfied here: the BR-011 text change (requirements owner), the
non-dashboard capabilities (section "Outside this decision"), activation
and installed acceptance.

## Problem

ADR-012 admits a host only if `ctx.app.version` has a profile and the
SHA-256 of `/proc/self/exe` equals a reviewed build of that profile
(`src/host-version.ts`, `src/placement-reader.ts:576–584` at `4c56b22e`).
OpenCode ships releases often: the commits tagged `v2.6.0`, `v2.6.1` and
`v2.6.3` are dated 2026-12-17 and `v2.6.4` 2026-12-18, nine days after
`v2.5.1` (2026-12-09), and the user runs the newest. Each one
needs a reviewed Loom code change before the dashboard works, and until
then every dashboard route answers `{"status":"unavailable"}` (ARS-025
section 12.3). The reason (`unsupported-host`) goes only to `console.warn`
(`src/plugin.ts:511–516`). The plugin API has no log domain
(`packages/plugin/src/promise/plugin.ts` at `v2.6.4` lists none), and the
serving child's stderr does not reach `~/.local/share/opencode/log/opencode.log`
(no `Loom:` line in it, observed 2026-12-19). The page then says "Retry,
or reopen this page after Loom has restarted" (`src/dashboard-page.ts:1141`),
which is wrong: a restart changes nothing.

**Question:** how does the dashboard keep every safety property the
profiles served while working on any release whose data is still the data
Loom reads?

### What the profile pin served, and what replaces it

| Property the pin gave | Why it was needed (ADR-011, ADR-012) | Replacement in this decision |
| --- | --- | --- |
| The database path rule | R must be the file the host opened, derived positively, never searched | R derived from the reported channel by the host's rule, then the section 3 proof that this process holds R in WAL mode with SQLite's shared lock, before and after every read. A changed path rule makes the proof fail; it cannot bind another file. |
| The channel, hence the file name | The name follows the channel (`database-path.ts:4–13`) | `ctx.app.channel` as reported. A wrong label gives a path the process does not hold, which the proof refuses. |
| The embedded SQLite and Bun behavior | Section 5's no-write and no-delete arguments cite SQLite 3.53.4 | `sqlite_version()` ≥ 3.53.4 within SQLite 3, plus the per-read controls that already confirm the behavior on this host: `PERSIST_WAL` read-back, negative `journal_size_limit`, read-only open, the descriptor release check and the unchanged-lock check, each latching. What section 5 relies on are documented SQLite interfaces (`SQLITE_FCNTL_PERSIST_WAL`, `SQLITE_OPEN_READONLY`, `query_only`, WAL locking), stable across SQLite 3. |
| The launch form | Only the standalone stdio child has a derivable path (ADR-011 O1) | Kept: `serve`, exactly one `--stdio`, no `--service`. Other arguments no longer refuse, because the path proof, not the argument list, establishes which database is used. |
| The exact migration inventory | "Same schema as reviewed"; refusing a host on a database a newer host migrated | The columns Loom reads, with their declared types and primary key, checked in every snapshot. Older or newer migration lists no longer matter. A host on a database another release migrated is admitted if the columns hold. |
| Trust that the bytes behave as their reviewed source | A same-labelled build of other code could place Sessions differently | Same-account software is trusted with the native store (ADR-004, ARD-021); hostile builds are outside the trust model. What remains is the question "does an unreviewed upstream release still mean the same by these columns?". For `project_id`, `directory` and `time_updated` the per-row agreement with the native record answers it at runtime. For `workspace_id` no runtime witness exists (section 5). |
| Family links' parent immutability | `parent_id` is written only at creation (ADR-005 §B) | Release watch evidence; a change is a release-watch failure (section 6). A wrong family link shows only "created as a child of"; it admits no Session. |

## Decision drivers

1. The user's requirement: no dependence on an exact release or
   executable hash; ordinary releases work without a Loom change.
2. ADR-011's guarantees unchanged: positive binding to the host's own
   database, read-only effects, latches, the stop gate, placement judged at
   snapshot acquisition, fail closed on an unknown placement (`47e370ca`).
3. Never guess meaning: a missing or changed element refuses, and only the
   features that need it.
4. The reason for a refusal reaches the user in words they can act on.
5. Minimum machinery: reuse the checks the reader already runs.

## Options and comparison

| Option | Mechanism | Outcome |
| --- | --- | --- |
| **A. Keep ADR-012 and add profiles faster** | Every release gets a reviewed profile entry, perhaps generated by CI | Still a Loom release per OpenCode release; the user's requirement is not met. Rejected. |
| **B. Version ranges** (for example "2.6.x") | Admit any version in a reviewed range | Still version-dependent; a range says nothing about the data. Rejected. |
| **C. Native placement through the plugin API** | Use `session.get`/`list` instead of the database | Not available: at `v2.5.1`, `v2.6.1` and `v2.6.4` the public `Location.PublicRef` and `PublicInfo` omit `workspaceID` (`packages/schema/src/location.ts:14–32`, identical blob `205329e5` at all three tags). Stays a reconsider trigger. |
| **D. Runtime data contract on the serving process (chosen)** | The checks of section "Decision", item 2 | Version-independent; reuses the reader's own runtime proofs; refuses exactly when the data Loom reads is not there or not provably the host's. Cost: the meaning of `workspace_id` on an unchecked release rests on structure plus the release watch (D-1). |
| **E. D plus a full DDL fingerprint of `session_v2`** | Refuse when any column of the table changes | OpenCode adds columns to `session_v2` often (for example `time_busy`, `idle_outcome`); this would refuse ordinary releases again for columns Loom never reads. Rejected. |
| **F. D plus a remote compatibility list fetched at startup** | Loom downloads a list of checked releases | A new network dependency and trust root for a local, read-only dashboard; offline hosts would fail. Rejected. |

## The decision in detail

### 1. Version and build are labels

`ctx.app.version` and `ctx.app.channel` are read once at owner setup. The
version is only shown and logged (ARS-026 section 3, sanitized). The
channel derives R. Neither selects a profile. `/proc/self/exe` is no
longer read, so startup no longer streams a 270 MB executable.

### 2. Checks and where they run

ARS-026 section 2 lists every element with its reason code. Setup
elements refuse the binding for the owner's lifetime (status
`unsupported`). Per-read elements make that read unavailable, or latch
the reader exactly as ADR-011 already says. Schema elements are per-read
because a newer host can migrate a shared database while this one runs.

### 3. What fails, and what stays available

| Failure | Effect |
| --- | --- |
| A setup element (platform, owner, launch, configuration, channel, data directory, engine) | Placement unbound for the lifetime: every dashboard route answers the unavailable body, as today. Status `unsupported` (or `latched` for the engine probe). Nothing else in Loom changes. |
| A per-read binding or schema element | That read is unavailable. The routes behave as ADR-011 section 7 already says for an unavailable snapshot. The next read decides again. |
| A latching element | The reader latches for the lifetime, as today. Status `latched`; the page says to restart OpenCode. |
| Witnessed facts (ADR-005 §B), Actions and Plans under issued handles (O2) | Unchanged: they never depended on the profile. |

### 4. Reported status

One status per plugin lifetime, owned by the placement source, read by
the page through a new `POST /dashboard/status` route and by `loom_agents`
(ARS-026 sections 3 and 4). It carries the state, the reason code, the
failed element (a fixed name, and for a declared type or SQLite version
the found value), and the host's version and channel. It never carries a
path, Session ID, handle or any database value.

### 5. Owner decision D-1: the meaning of `workspace_id` on an unchecked release

**What can be checked at runtime and what cannot.** For a Session the
host's own `session.get` or `list` returned, the database row must agree
on project, directory and update time; a release that changed what those
columns mean would make the rows disagree and be refused. For
`workspace_id` there is no such witness: the plugin API hides workspaces
(option C), and an owner outside a workspace never sees a placed Session
through any public call. So on a release nobody has checked, "NULL means
not in a workspace" rests on the column being there with its type.

**The residual case.** A future release keeps `session_v2.workspace_id`
as a TEXT column but stops writing placement there (for example it moves
placement to another table). A Session that a second host with a
workspace provider placed in a workspace, in the same project and the same
directory as this owner, would then show `NULL` and be admitted to this
owner's dashboard until the release watch catches it and Loom ships a
refusal. Preconditions: a second host with a workspace provider on the
same database; never observed; the user's database has 0 workspace rows
and 0 Sessions with a workspace (read-only count, 2026-12-19). The data
exposed would be the Session's title and Loom's own records about it, on
the loopback dashboard of the same account.

This is the case BR-011 names ("Matching database structure alone does
not establish placement meaning"). Only the requirements owner, here the
user, can accept it.

| Option | Behavior on a release not yet checked by the release watch | Residual | Change to this design |
| --- | --- | --- | --- |
| **A (recommended).** Presume the meaning while the structural contract holds | Dashboard works whenever ARS-026 E1–E14 hold | The residual case above, until a Loom release refuses the breaking OpenCode release | None |
| **B.** As A, but if the database has any workspace row, require that the release is in Loom's bundled list of checked releases | Users without workspaces: as A. Users with workspaces: dashboard unavailable with reason `workspace-meaning-unchecked` until a Loom release lists the version | Presumes that a Session cannot be in a workspace when no workspace row exists | One more statement, `SELECT EXISTS (SELECT 1 FROM workspace)`, a bundled list (not a profile: version and evidence record only), and one reason code |
| **C.** Keep per-release review (ADR-012) | Refused until a Loom release | None beyond today | Rejects the user's requirement |

Recommendation: **A**. It is the only option that meets the user's
requirement for every user, the residual needs a configuration that has
never been seen, and the release watch bounds how long it can last. B is
the right choice if the owner wants BR-011's sentence kept strictly for
users who actually use workspaces. Under either option BR-011's
compatibility section needs a text change by the requirements owner.

### 6. Release watch: evidence without gating

A scheduled CI workflow (daily, and on demand) finds each new
`@opencode/cli` release and records evidence for it. It never changes
what an installed Loom admits.

1. **Package.** Download the release's `@opencode/cli-linux-x64` tarball
   into a disposable directory and check it against the registry's
   published integrity. Record the version, the integrity, the executable
   SHA-256 (as evidence, never as a gate), the embedded Bun and SQLite
   versions, and the migration count and newest ID.
2. **Source watch.** Compare, at the release's tag and the last checked
   tag, the files whose facts this decision and ADR-011 cite (ARS-026
   section 6 lists them, W1–W17). An identical file passes without
   review; a changed file is listed for architect review, with the
   release still admitted meanwhile.
3. **Native contract run.** Start the stock release with `--standalone`
   in a disposable home with synthetic data, then check that the reader
   binds, an eligible Session is admitted, and the status is `ready`.
4. **Placement meaning.** On a shared synthetic database, a host with a
   test workspace provider places a Session in a workspace in the same
   project and directory as the owner. Pass: the row has a non-NULL
   `workspace_id`, and the dashboard refuses it while it admits an
   unplaced Session.
5. **Result.** Append a row to the release ledger
   (`docs/architecture/qualification/opencode-release-ledger.md`, created
   by the first run). On a failure of step 3 or 4, or a source-watch
   change that the architect rules a change of meaning, open an issue.
   The fix is a Loom change that **refuses** that release on the affected
   element. Refusing a breaking release needs a code change. Supporting an
   ordinary release does not.

### 7. Outside this decision

- `semantic-native-read`, `request-local-routing`, `session-fingerprint-read`
  and `dashboard-dispatch-recipient` stay under ADR-012's profiles
  (sections 1 and 6), so on 2.6.4 they still refuse. The user's
  requirement probably applies to them too. Each needs its own contract
  (ARS-023 R1–R3 are already runtime schema guards). That is a separate
  decision; activating tracking or recipients is excluded here.
- Service mode, P2, overrides, other platforms (ADR-011 O1): unchanged.

## Evidence for 2.5.1, 2.6.1 and 2.6.4

Source read at `v2.5.1` `d98c6c18`, `v2.6.1` `a16cfc23` and `v2.6.4`
`a448ad5c` (`github.com/anomalyco/opencode`). The installed 2.6.4 was
inspected read-only on 2026-12-19: `opencode --version`, the package
files, `/proc/<pid>/cmdline`, `/proc/<pid>/fd` and `/proc/locks` of the
running serving child, and an `immutable=1` read-only open of the
database for schema and counts. Nothing was written and no process was
restarted.

| Element (ARS-026) | 2.5.1 | 2.6.1 | 2.6.4 |
| --- | --- | --- | --- |
| E4 launch: `--standalone` starts `serve --stdio` | `standalone.ts` blob `2e4cbc1c`, `serve.ts` `5e1337a1` | same blobs | same blobs; running child observed: `opencode.exe serve --stdio --port 0` |
| E5–E6 path rule (`database-path.ts`, `global-roots.ts`, `global.ts`) | `958449c3`, `a9324e49`, `5fe51f82` | same | same; R = `~/.local/share/opencode/opencode.db` |
| E7 the host holds R in WAL mode | W1 (`a2a0cf90`) | H0 (`b6fc144e`) | observed: one descriptor each on R, R-wal, R-shm; `READ` lock on R bytes 1073741826–1073742335 and on R-shm byte 128 for the serving child; `st_dev` `fc01` = lock device `fc:01` |
| E8 engine | Bun 1.4.4, SQLite 3.53.4 (W0, probe `0f574c37`) | Bun 1.4.4 `38afee6c`, SQLite 3.53.4 executed (H0) | binary embeds `Bun v1.4.4 (38afee6c8)` and the string `3.53.4`; **executed probe not yet run** (installed acceptance) |
| E10 `migration` table | 75 IDs | 78 IDs | 78 IDs, identical list to 2.6.1 (`migration.gen.ts`); live database: 78 rows, newest `20261211112203_session_asset` |
| E11 `session_v2` columns | ADR-011 step 5 (qualified) | unchanged (ADR-012) | live database: `id` TEXT pk 1; `project_id`, `workspace_id`, `directory` TEXT; `time_updated` INTEGER |
| Placement meaning sources (`location.ts`, `schema/location.ts`, `session/info.ts`, `session/schema.ts`, `workspace.ts`, `workspace/sql.ts`) | blobs `a4366ce8`, `205329e5`, `b64e938c`, `175ec982`, `12cedcba`, `0706a792` | same | same. 2.6.1→2.6.4 changes that mention `workspaceID` (`automation.ts`, `config.ts`, Session visibility) read `session.location.workspaceID` as placement; none writes it differently |
| Placement writer and reader (what NULL means) | ADR-011 (Q-D1) | `projector.ts` blob `350c453f`, `session/info.ts` `b64e938c` | same blobs as 2.6.1. At `v2.6.4`: Session create and move write `workspace_id: event.data.location.workspaceID ?? null` (`session/projector.ts:1023,1050`), a fork copies the parent's (`:192`), and the row is read back as `workspaceID: row.workspace_id ?? undefined` (`session/info.ts:46`). So NULL still means "not in a workspace" |
| Plugin API hides workspace (option C) | `PublicRef` omits `workspaceID` | same | same |
| Today's gate | admitted | admitted | refused `unsupported-host` |
| **Under this decision** | **meets E1–E14** (by the recorded evidence) | **meets E1–E14** (by the recorded evidence) | **meets E1–E13 by inspection; E8's executed probe and E14 (per-row agreement) need the installed run** |

2.6.0 and 2.6.3 also carry the same 78 migrations (`migration.gen.ts` at
their tags), so they would be admitted on the same terms.

**No release fails the contract.** As a counterexample for the
conformance tests, a database whose `session_v2.directory` is missing, or
whose `workspace_id` is declared `INTEGER`, fails E11 and must refuse.

## Consequences

- **Positive:** ordinary OpenCode releases work without a Loom release;
  two hosts of different releases on one database both work; rebuilt or
  distribution-packaged OpenCode works when it meets the contract; the
  startup no longer hashes the executable; the user sees why the
  dashboard is off.
- **Negative:** on a release nobody has checked, `workspace_id`'s meaning
  is presumed (D-1); a breaking release is refused only after the release
  watch catches it and Loom ships a refusal; section 5's citations of
  SQLite 3.53.4 become a reliance on documented SQLite behavior for newer
  versions, still checked per read by the existing controls.
- **Neutral:** every ADR-011 guarantee, latch, route rule and allowlist
  is unchanged except the step 4 inventory comparison and the step 1
  item 2 digest; the unavailable body is unchanged.
- **Reversible:** nothing is stored or migrated; restoring profiles is a
  code change.

## Confirmation

ARS-026 section 7 gives the conformance tests. The load-bearing ones:

- **Version independence.** Component: a host reporting any version
  (absent, empty, `9.9.9`, the 2.5.1 or 2.6.1 label) with a conforming
  database binds and reads; a static check finds no comparison of
  `ctx.app.version` or the executable digest in dashboard gating.
- **Each element refuses with its own reason and message**, on a fixture
  per element, including the two E11 counterexamples above and a channel
  whose derived path the process does not hold.
- **Installed acceptance on the user's 2.6.4** (owner: reviewer): the
  stock standalone host, an eligible Session readable on the page, the
  status `ready`, the executed `sqlite_version()` recorded, ADR-011 W3
  re-run on 2.6.4 for the per-read controls, and the refusal page wording
  for one forced setup failure.
- **Release watch** produces its first ledger row for the then-latest
  release, including the placement-meaning probe.

**Reconsider if** the plugin API exposes a Session's workspace (then use
it and drop the database read for placement); the release watch finds a
release that changes placement meaning without changing the checked
columns (then D-1 option A's premise failed); SQLite 4 or a different
embedded engine appears; or the owner decides D-1 option B or C.

## Changes to authoritative documents

- [OpenCode host compatibility profiles (ADR-012)](adr-012-opencode-host-compatibility-profiles.md):
  superseded for the dashboard capabilities (sections 1–4 as they apply
  to `dashboard-placement` and `dashboard-family`); its profiles remain
  for the capabilities in section 7 above.
- [Database workspace admission (ADR-011)](adr-011-database-workspace-admission.md):
  section 1 items 2–4, section 4 step 4 and section 8 inputs follow this
  decision.
- [Live witnessed Session timeline (ADR-005)](adr-005-live-witnessed-session-timeline.md)
  "Host version": the family gate follows the placement binding.
- [Family dashboard projection and wire (ARS-025)](../spec/ars-025-family-dashboard-projection-and-wire.md)
  sections 12.3 and 12.8: no version gate; the status route of ARS-026.
- BR-011 "OpenCode compatibility": text change routed to the requirements
  owner (not changed here).
