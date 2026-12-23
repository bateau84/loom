# Loom — Action-based OpenCode plugin

**Breaking redesign draft. Not a drop-in replacement for the old Loom bundle.**

> **Working default-off candidate on a local branch. Not released, not fully
> qualified, not activated.**
> This checkout builds the local read-only site described under
> [Configuration](#configuration) from one set of components, with two
> production capabilities switched off: Session attribution (no host profile
> lists the capability that would enable it) and reported dispatch recipients
> (passed to the Timeline as disabled). See the implementation status in
> [ARS-025](docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md).
> Those two capabilities remain off. **[All sessions](#all-sessions)** uses a separate
> record origin check. Its installed test covers two Linux OpenCode 2.6.6
> processes, both start orders, restart and listener takeover. The earlier
> project journal smoke run was at `d54aba5`. Independent review, integration with
> [ADR-017](docs/architecture/decisions/adr-017-partial-direct-author-mark-index.md),
> any release decision and any activation are still open.
>
> The local site admits a Session only after checking its workspace placement in
> the serving OpenCode host's own database ([ADR-011](docs/architecture/decisions/adr-011-database-workspace-admission.md)).
> **Which OpenCode releases the dashboard works on** is decided at run time, not
> by a release list ([ADR-018](docs/architecture/decisions/adr-018-opencode-host-data-contract-compatibility.md),
> [ARS-026](docs/architecture/spec/ars-026-opencode-host-data-contract-and-compatibility-status.md)):
> the placement reader checks the facts it relies on (contract elements E1–E17)
> in the running process and its database, and binds on any release where they
> hold. The reported version and channel are shown and logged, never compared,
> and the executable is not hashed. The facts are: Linux; the owner not inside
> a workspace. The serving process must use either the default `serve --service`
> launch or a single `--stdio` with no `--service` (stock `opencode --standalone`).
> Service mode also checks for conflicting database paths among locked files.
> Both modes require `OPENCODE_DB`,
> `OPENCODE_DISABLE_CHANNEL_DB` and `OPENCODE_TEST_HOME` unset and
> `XDG_DATA_HOME` unset or absolute; exactly one of `opencode.db` and the
> channel's `opencode-<channel>.db` held open by this process with SQLite's
> shared lock at setup; no loaded native library besides the executable that
> carries SQLite; SQLite 3.53.4 or later; and, in every read, the migration,
> `workspace` and `session_v2` shapes of ARS-026 section 2, with no
> workspace-, placement- or location-named column beside `workspace_id`.
> The project journal reports which check failed. `POST
> /dashboard/status` answers the compatibility status, and `loom_agents`
> carries it as its last field, `dashboard`. This is implemented and tested
> with fixtures on a local branch; installed acceptance on OpenCode 2.6.4
> (ARS-026 section 7 item 7) is still open.
>
> - **Unsupported configurations** include a foreground `serve` without
>   `--stdio`, a nonstandard service command line, any `OPENCODE_DB` or other data-path override,
>   any other operating system, an owner inside a workspace, and a database or
>   process where a contract element fails. The reader normalizes signed Linux
>   inode numbers to their unsigned representation. On btrfs subvolumes and overlay
>   filesystems the device and inode that `/proc` reports can differ from
>   `stat`; the dashboard then turns itself off with a reason
>   (`loaded-code-unreadable` or `database-not-held`) and reads nothing, so no
>   harm is done. The reader has no variant for these. There the placement check
>   is unavailable, so the site does not admit Sessions from the host's records;
>   it shows its unavailable answer, apart from the narrow fallback for facts
>   this instance itself recorded (ADR-011 O3, settled: that witness exception
>   only).
> - **Evidence so far** (reviewed records, each for its stated case only; see
>   ADR-011 "Evidence to date"): W3 reader effects passed on the stock host; W4
>   (a genuine workspace row), W5 (consistency) and the W7 upgrade from 2.4.2
>   passed in isolated runs, with a test-only oracle for the admission verdict;
>   the K1–K12 fixture cases passed only under Bun 1.4.4 and SQLite 3.53.4 and are
>   skipped on other engines; W8 covers reader cost only. For W6 (route
>   coverage), each cell of the evidence map now has a reviewed record in its
>   stated class: the unavailable-verdict branches of six routes by controlled
>   fault injection (route handling, not natural occurrence) and the O3 cases on
>   the unmodified installed package. No overall W6 or full-qualification verdict
>   is recorded, and route-level cost and non-retention are not shown. The four
>   owner questions (O1 to O4) are decided; those are permissions, not test
>   results, and the evidence still outstanding is listed in ADR-011 "Still
>   unproven or open". O1 covered `opencode --standalone`. The later
>   [cross-project qualification](docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md#cross-project-history)
>   also covers the stock 2.6.6 service.
> - **2.6.1 evidence so far** (the unreleased dashboard candidate profile;
>   see [its record](docs/architecture/qualification/opencode-2.6.1.md), each
>   result for its stated case only). Installed, in isolated runs of the one
>   supported launch form (Linux x86_64, stock build, `serve --stdio`, default
>   data path; the refusal checks exercise others):
>   launch independence (H1), the exact database name (H3, positive
>   components), the launch and configuration refusals and their "catalog
>   unavailable" page (H2), native upgrade and rollback between 2.5.1 and 2.6.1
>   (H4), the reader's effects and stop order (H5 W3), the workspace-row and
>   consistency snapshots (W4, W5), bounded reader cost (W8), and a browser
>   **smoke** check of the installed site (catalog, journal with family links,
>   entry, statistics), which is not every route. Fixture, static and component
>   results (the pinned WAL fixture cases, the H6 static checks, the missing
>   Session and witness-hook tests) are not host runs. None is a release
>   qualification: independent review and a separate full gate are still open.
>   The published baseline `449df227` still checks one 2.5.1 digest and
>   refuses 2.6.1. These records were made under the profile check that
>   ADR-018 has since replaced for the dashboard; they are not evidence of the
>   runtime contract.
> - **What the evidence above does not cover.** The installed runs and the W6
>   route cells were observed on earlier revisions (`1d8421ee` for the 2.6.1
>   installed runs, `4e86c19a` for the W6 cells), both before the route
>   assembly that serves the site described under Configuration. They show
>   what the earlier site did on a stock host, not the assembled site.
>   One later record, reviewer assessment `f7fb93a5` (agent-reported, not
>   independently validated by Loom), is a focused, default-off installed smoke
>   of the assembled site at `d54aba5`: a detached clean clone on both
>   SHA-pinned stock Linux builds, 2.5.1 and 2.6.1, started with
>   `--standalone`, driven by keyboard in Chrome 158 at 1280×850. It observed
>   one parent row in the roots list and 13 retained occurrences including two
>   separate family-only child notes. The host outcomes shown matched the
>   native results, with no recipients. The inclusive subtotal was 2 loads, 6
>   finished calls, 2 completed skill calls and 0 skill errors. Opening each
>   child and using **Back to Session** returned to the matching parent link.
>   That is earlier-commit smoke evidence only: `c5e3dae`, this checkout's
>   code tip, is 15 commits after `d54aba5`, and nothing here qualifies the
>   exact tip. The record itself says it is not the full gate: the migration
>   check and a 51-child proof are separate and not recorded in this
>   checkout, and nothing was published. This checkout records no independent
>   code review of the assembly. Its tests (fixture, component and page level) are
>   not host runs.
> - **No activation:** this is a candidate, not a released or qualified build,
>   and nothing here promises that it will be installed or enabled in any
>   OpenCode configuration.

Loom helps agents organize work, recover its context and manage owned scratch and
work directories. OpenCode retains native permission and execution authority.
Loom does not own agent definitions, general engineering skills, models, general
Git operations or a mandatory workflow state machine. This repository contains the plugin and its own tests,
configuration example, documentation and migration helper.

## What is implemented

- `.loom.yaml`: layered settings, external-agent role mapping and live reads.
- Automatic, bounded role instructions in the current agent's model context.
  Native agent definitions, permissions, tools and model settings are untouched.
- Actions shared across sessions in the same project, with optional plans.
- Optional Phase → Wave → Task → Subtask levels and dependency validation.
- Task context with goals, parent/dependency context and recent ledger entries.
- Persistent observations, claims, results, Assessment and QA records.
- Reported completion/reopening, durable attributed questions/answers and complete
  relational `full_thread` history with explicit part/cursor continuation.
- Usage documentation returned directly by tool search.
- A bundled native `loom` skill, discoverable and loaded on demand.
- Sixteen standard tools including `loom_history` for selective engineering history and
  its shared JSON/Markdown/HTML dashboard, `loom_review` for protected review
  mandates, `loom_objective` for source-linked reconstruction, `loom_trends`,
  `loom_insights`, `loom_tweak`, `loom_trace`, `loom_agents`, `loom_action`,
  `loom_plan`, `loom_context`, `loom_record`, `loom_dispatch`, `loom_workspace`,
  `loom_assessment`, and `loom_qa`.
- Managed scratch/work directory and linked-worktree lifetimes, with durable
  ownership, active users, explicit cleanup disposition and native permissions.
- Read-only, paginated OpenCode 2.2.0 native Session discovery via `loom_action sessions`,
  optionally filtered by Action; includes native archive status, without changing Sessions.

A conversation needs no Action. An Action needs no plan. A task does not need to
pass through fixed review stages. Revision checks prevent lost edits; they are
not execution grants. Replanning does not erase earlier evidence or results.

## Before using this branch

**Do not replace or pull this branch into your active OpenCode config root.**
The original skills are now preserved separately at
[github.com/bateau84/skills](https://github.com/bateau84/skills) (its `skills/`
Git tree matches the former Loom `skills/` tree). Native OpenCode still owns
skill installation and discovery; Loom does not load skills from GitHub.
Export agent definitions, launchers, themes, profiles and any private settings
separately before replacing a config-root checkout. The migration is deliberately
not automatic: legacy exported prompts may reference removed Loom tools.
Current native agent mappings use the migrated definitions; do not reinstall
removed external Loom skills. The bundled `loom` skill is the usage guide.
See [Migration](docs/user-docs/migration.md) for other installations and legacy exports.

The alpha milestone is useful Research → Worker handoff and fresh-session
resumption with trustworthy history, clear tool guidance, and one tested manual
backup/restore procedure. The former assignment/delivery sender is retired;
its acceptance does not qualify this replacement. A historical real native handoff,
completion/replan/removal and independently checked fresh-Session recovery trial
also passed its declared scope; it sent no automatic continuation. Successful
context reads now survive selection-save failures with a separate truthful outcome.
See the [alpha policy and evidence limits](docs/user-docs/operating-policy.md),
[coordination direction](docs/architecture/design/ard-002-coordination.md) and
[manual stopped-writers backup/restore](docs/user-docs/manual-backup-restore.md).

For recorded engineering work, `loom_history` provides a compact Action or
Session overview, selective branch expansion, and shared Markdown/HTML views.
The [read-only history dashboard](docs/architecture/design/ard-008-learning-engineering-history.md) expands
included details locally; further reads use the displayed authorized tool
requests. It is an explicit read snapshot, not an automatically refreshed UI.

Advanced storage recovery, maintenance/capacity modes, strict WAL-growth quotas,
scheduling, a continuously connected dashboard and legacy import are deferred,
not alpha prerequisites.
For evaluation, [retrospective populations](docs/architecture/design/ard-010-learning-retrospective-populations.md)
preview one objective and an explicit question, then freeze exact source membership,
versions, relationship basis and gaps through `loom_review freeze-population`.
Human and agent views read that same durable manifest through `loom_history`.
Later records, relationships and Plan changes do not enter it. Preparation can
consume this distinct population; Evaluator execution remains disconnected.

[Original-source resolution](docs/architecture/design/ard-011-learning-original-source-resolution.md) now
pins supported originals during a new preview and retrieves them through
`loom_history population-source`. The bounded views include the caller's native
user text and tool fields, exact GitHub commit/file objects, explicit CI
attempt/job logs and digest-verified artifact archives. External reads reuse an
already authenticated `gh`; no account setup is performed. Each continuation
checks the frozen version and current access. Old reference-only populations
remain unchanged. Native full history and cross-Session raw release require the
[source-owner interface described in the upstream handoff](docs/architecture/spec/ars-003-learning-native-source-handoff.md).

No history-size or whole-process resource guarantee is advertised. The Action
`paused`, `cancelled` and `completed` labels record intent/progress; they do not
interrupt an OpenCode session or certify successful delivery.

## Managed scratch and work

Use `loom_workspace` for working directories that Loom should track:

- **Scratch** serves one operation, such as a targeted test checkout. Remove it
  promptly after the operation and required evidence capture, once it is unused.
- **Work** holds resumable state, such as an implementation worktree. Keep it
  across sessions and restarts until the owning work is resolved and needed
  outputs are safely retained, or explicitly discard it with a reason.

Storage uses `AGENT_WORKSPACE_ROOT`, otherwise
`${XDG_DATA_HOME:-$HOME/.local/share}/agent-workspaces`. Creation checks the actual
location and rejects known tmpfs/ramfs roots and reported exhausted volumes; choose
a disk with suitable capacity. `get` reports bounded usage and available volume
space. Loom does not silently use `/tmp` or reserve space. Directory age,
session end, Action completion and an empty list of active users do not authorize
deletion. A clean Git status is not proof that a worktree contains no unique work.

The read, create, manage and remove permissions are independently grantable.
Loom can surface retained-workspace reminders; it runs no background cleanup
daemon and cannot contain unrelated shell writes. Its Git operations are limited
to registered linked worktrees. See the [workspace tool contract](docs/user-docs/tools.md#managed-scratch-and-work)
and [ownership and cleanup design](docs/architecture/design/ard-020-managed-workspaces.md).
Core and registered-callback checks do not qualify installed-host permissions or
agent cleanup behavior; those remain separate acceptance evidence.

## Loading the plugin

Qualified host: **OpenCode 2.5.1** (adoption candidate), with the plugin SDK
kept at `@opencode/plugin@2.4.2` in `package.json` and `bun.lock`. Host and
SDK are separate identities. Every host-gated capability asks the frozen
profile table in `src/host-version.ts` whether the profile of the exact
reported version lists it, and fails closed on any other host, including
2.4.2, 2.5.0 and 2.6.0. 2.5.1 has semantic native read and request-local
routing; the 2.6.1 profile lists no capability. The dashboard (workspace-placement
admission and family links) is not profile-gated: it works on any release whose
running process and database satisfy the ARS-026 runtime contract (see the
note at the top), and installed acceptance on 2.6.4 is still open. Isolated native installation, scripted-provider, question,
routing guard, recovery and Stage 3/4 CI target CLI 2.5.1 with SDK 2.4.2.
**The candidate is not permission to enable new host capabilities.**
Qualification requires terminal checks against the exact released candidate.

Results for OpenCode 2.4.2 and earlier remain historical. The
2.2.6-only offline experiment recovery scanner still rejects newer native
databases until separately qualified. Its existing 2.2.6 negative controls
run on an isolated legacy host, not as claimed scanner support for newer hosts.
The Code Mode search fixture stays pinned to 2.0.29.
This change does not upgrade a developer's installed CLI or configuration.
See [2.5.1 adoption candidate](docs/architecture/qualification/opencode-2.5.1.md),
[historical 2.4.2 compatibility candidate](docs/architecture/qualification/opencode-2.4.2.md),
[historical 2.3.0 host qualification](docs/architecture/qualification/opencode-2.3.0.md),
[historical 2.2.6 compatibility plan](docs/architecture/history/opencode-2.2.6.md) and
[installed-host validation](docs/user-docs/installed-host-validation.md).

**Model-routing boundary:** SDK 2.4.2 with CLI 2.5.1 remains unqualified for
managed-subscription initial routing. The production adapter stays
`not-connected`, and the early `model.request` guard continues to deny
opt-in routing with `LOOM_MODEL_ROUTING_HOST_UNQUALIFIED`.
Explicitly disabled routing preserves native OpenCode behavior.
No test-only billing attestation proves real provider eligibility;
see [model routing](docs/architecture/design/ard-013-model-routing.md).

**Bun support: `>=1.4.2 <2.0.0`. Use Bun 1.4.2 to reproduce validation.**
The exact tested baseline is recorded in `.bun-version` and used by the CI jobs.
This is a supported minimum based on that tested baseline, not a claim that
1.4.2 was the first release to fix the issue or that every newer release was tested.

**Bun 1.3.14 is not supported with the pinned SDK.** The local review found that
its missing-module value is not an `Error` instance. OpenCode's resolver then
fails while probing absent optional `tui`/`rpc` entrypoints even though `server.ts`
resolves. The correction is to stop advertising that runtime, not add dummy TUI
or RPC files, patch the SDK, or ignore resolver failures.

Before testing, check `bun --version` and `bun --revision`, select the baseline
with your normal Bun installation method, and run `bun run test:native` in the
separate plugin checkout. The resolver test checks real server loading and absent
optional entrypoints; an unsupported test runtime fails with a version message.
`.bun-version` and `engines.bun` declare the boundary; they do not install or
upgrade Bun, replace OpenCode's embedded runtime, or enforce plugin loading.
Changing the Bun executable on PATH does not establish the runtime used inside a
packaged OpenCode executable. Test that installed host separately using
[the boot probe](docs/user-docs/installed-host-validation.md) before switching normal work.
The boot probe still proves only loading and equivalent intact empty-ledger checks,
not two-agent behavior, meaningful-record persistence, or graceful teardown.

The capture-gap repair also requires a **full OpenCode host restart on first
installation**; hot-upgrading cannot recover uncertainty discarded by the old
implementation. See [Evidence pairing](docs/architecture/design/ard-005-evidence-reliability.md).
The CI jobs install Loom dependencies from the committed lockfile with frozen
installation and a lock-stability check. The separately installed host's dependency
graph remains a separate concern. The historical manual ledger-only procedure retains its isolated
meaningful-record restore evidence. Its companion manifest-bound two-database
procedure verifies learning candidates and trial history with real SQLite and
public readers, without qualifying native Session continuity or live disaster recovery.

### Install or update the candidate in a separate checkout

Keep the candidate in its own checkout, outside your active OpenCode
configuration root (see "Before using this branch"). Adding its path to a
configuration loads the plugin on that host, so do it only on a host where you
mean to test this unreleased, unactivated candidate. The steps load the
candidate; they do not qualify the host or the build.

**Install**

1. In the separate plugin checkout, at the commit you want to test, run
   `bun install --frozen-lockfile` (Bun `>=1.4.2 <2.0.0`, as above).
2. Add that checkout to your existing OpenCode configuration, without replacing
   your other entries. Keep one Loom entry only; to change the dashboard port,
   edit that entry instead of adding a second one (see Configuration):

   ```json
   {
     "plugins": ["/absolute/path/to/loom"]
   }
   ```

3. Configure external agent names in `.loom.yaml`; start from
   [examples/loom.yaml](examples/loom.yaml). The file is read at the next relevant
   hook or tool call. No background watcher or model request is used for reload.
4. Start OpenCode. A first installation needs a full host restart (see above).

**Update**

1. Stop OpenCode so that no Loom writer is running and no SQLite connection to
   the Store is open. Before upgrading an existing Action Store, preserve its
   original files and sidecars offline with the
   [manual stopped-writers procedure](docs/user-docs/manual-backup-restore.md).
   Do not upgrade an existing Store without that preserved copy.
2. In the same plugin checkout, move to the new commit and run
   `bun install --frozen-lockfile` again. Do not pull it into your OpenCode
   configuration root.
3. Start OpenCode again. Loom does not reload its code inside a running host.
   Each plugin lifetime builds its routes, Session handles and tracking decision
   once, so only a new OpenCode process serves the new checkout.

Moving the plugin checkout back to an earlier commit does not undo changes a
newer build made to the Store, and it does not make the earlier build safe for
an upgraded Store. Do not start an earlier build against an upgraded Store
unless you have established that it is compatible with that Store. Otherwise,
with OpenCode stopped, restore the separately preserved, verified compatible
snapshot first. The manual procedure restores and verifies on separate copies:
it does not change which Store an OpenCode process opens. Before restarting,
establish and verify that the earlier writer will use the compatible restored
Store. If you cannot, leave OpenCode stopped. Then reinstall the earlier commit
and restart. See
[state and rollback](docs/user-docs/migration.md#state-and-rollback). Until the
host's placement check binds, the site answers "Catalog unavailable" (see
Configuration).

## Configuration

The plugin attempts to listen on `127.0.0.1:4319` at startup. Set the
OpenCode plugin option `dashboardPort` to an integer from 1 through 65535
to select another port. Replace the checkout's existing plugin entry rather
than adding a second entry, for example:

```jsonc
{ "plugins": [{ "package": "/absolute/path/to/loom", "options": { "dashboardPort": 4320 } }] }
```

### All sessions

Restart the OpenCode processes with the same Loom checkout and dashboard port.
Open [All sessions](http://127.0.0.1:4319/) on the machine running OpenCode.
Linux OpenCode 2.6.6 has been tested with both the default service and
`opencode --standalone`, including mixed launches. After updating Loom, let
running work finish before restarting the background service. Close the
clients, run `opencode service stop`, then reopen OpenCode. Reload the page
after a change of listener.
The list covers eligible roots and children across directories in this
OpenCode profile, including archived sessions. The serving process checks
workspace placement. Separate profiles, workspace sessions and unsupported
launches are outside this view. If the host check fails, the session list
shows its reason. **Project journal** provides more detail.

Search by title or directory, or paste the `ses_…` ID from an OpenCode export.
Pick a session, then narrow the timeline by event, exact tool name (such as
`subagent`, `bash` or `skill`), agent, recorded Plan revision or UTC end date.
Open a finish to see its recorded start-to-finish interval when the two
observations agree. A subagent tool interval measures the call. It does not
establish when a background child stopped or whether its work succeeded.
Revision 12 means revision 12 in any Action associated with these records.
It never relabels earlier work using the current Plan.

The timeline covers the selected session alone. **Older** and **Newer** move
between bounded pages. A read pins the newest ledger sequence. **Refresh**
includes later writes. A session can be listed without any verified history.
Cross-project reading requires the same local Loom state directory and
records captured by this build with a verified origin. Other local programs
can read the ordinary site, including titles, paths and authored text.

#### Inspecting a session family

Select a root or child. The first report view reads that session and its
descendants, including archived children. Large reads show progress. **Stop**
pauses the read and **Refresh report** builds a new snapshot. Sessions without
eligible records are shown separately in the coverage count.

| View | What to inspect |
| --- | --- |
| **Family** | Per-agent activity, tool starts, finishes and errors, skill and review lens loads, assessments and QA verdicts. Select a recipient to see their dispatches. |
| **Dispatches** | New deliveries, resumes, interruptions, failures and unknown outcomes. Filter by recipient, delivery, outcome or UTC date. Open **Evidence** to check the caller's record or select the recipient to follow the child. **Back to report** restores the filters. |
| **Initiatives** | Choose an Action to see its ledger across eligible contributing sessions in that store, including sessions outside the family. Choose a Plan revision, then a Wave or Task to include its recorded descendants. **No proven revision** keeps records with missing historical links visible. |

One attempt is one recorded dispatch start. A failed call is unsuccessful even
if no child received it. New dispatches and resumes count confirmed deliveries.
**Dispatch time** runs from the observed start to the matched child stop.
**Tool call** measures the invocation alone. A normal stop says nothing about
the quality of the work. Missing or ambiguous stops leave dispatch time unknown.
The report uses recorded facts and omits private evaluation records and raw
tool inputs and outputs.

#### Reading pre-upgrade history

Older stores lack proof of which OpenCode profile and session lifetime wrote
each record. To inspect their records separately, run this in the Loom checkout
under the same account and `XDG_STATE_HOME` as OpenCode.

```sh
bun run history:open
```

For a different port, append the port number. Open the printed private link,
select the session, choose **Open older records** and pick a store. The link
authorizes access to the indexed unverified records for two hours. Keep it
private. Rerunning the command replaces the index and ends the previous
authorization. Check the terminal for skipped stores. An ID match alone cannot
prove these are the same session, so the views remain separate. The command
copies no ledger text and does not rewrite historical entries. Run it again
after upgrading to this index format. **Family**, **Dispatches** and
**Initiatives** then read the selected older store separately. Native
subagent calls can be matched to surviving OpenCode history. Older explicit
Loom dispatches without a captured receipt cannot be reconstructed.

See the [retrieval contract and qualification](docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md#cross-project-history)
for the boundaries and reproduction commands.

### Project journal

The original [project journal](http://127.0.0.1:4319/journal) retains its own
family, statistics, Actions and Plans views. Its scope and limits follow.

The **Sessions** list is **roots only**. It says "Top-level only. Find child
Sessions in the parent's Timeline." and lists the eligible top-level Sessions of
every project in the verified OpenCode database that the serving OpenCode
process holds, including projects with no running instance, on every page
including **Browse Sessions**: archived, inactive, unplanned and recordless
roots are included, and a child Session is never a row. A Session whose parent
is merely unknown is not treated as a root. Which Sessions you can find does not
depend on which project started first; which histories you can read here may
differ, and the page says so under the list's heading. Rows are in **expandable
groups**, one button per working directory in the order each group first appears
on the page, every group closed when the page opens. A button shows the group's own
directory in full when it fits and otherwise its last folder, with parent folders
added where two groups would read alike (`client/main` and `server/main`). Hover,
keyboard focus or a tap shows the complete path (Escape hides the hover or focus
preview), an abbreviated group's full path appears once under its button while the
group is open, and it is the button's accessible description. Paths are shown as plain text only in these
group headings: no other route, address, saved setting or log carries one. A
Session whose working directory Loom cannot establish is in **Unknown working
directory**, which has no path. Each page keeps the order the host gives. **Opening a Session you can find but
this OpenCode instance cannot verify** shows "History unavailable here" in place
of its history, with no Retry: its title and the way back remain, and no other
instance is claimed to show the same history. Timeline, statistics, family links,
Actions and Plans open only for a Session this instance can read, as before.
The list "may be incomplete": **Refresh Sessions** reads it again from
the first page, and **Previous Sessions** and **More Sessions** page through
it. Each Session is
named by its exact current OpenCode title, read from the same OpenCode record
that admitted the Session for that request and shown as plain text after the
words “OpenCode title:”; a Session whose title is missing, or cannot be shown
whole, says “Title unavailable” with no reason and no number. A title can be
changed in OpenCode and can be the same as another Session's, so a Session is
identified by Loom's opaque handle, not by its title; each link also says where
it is among its group (for example “Sessions · row 2 on this page”). Loom
never writes a title anywhere: not to Loom's records or logs, the address, the
browser's history state or tab title, or any browser storage. A rename shows on
the next read and does not interrupt the view you are in. The site adds no file
paths or native identifiers of its own to the Session list or the journal. Text
that agents wrote, and the text of a title, is a separate matter; see the
warning below the limits.

Selecting a Session opens its **Timeline**, the default view: a dated journal,
oldest recorded time first (entries sharing a time are marked as relative order
unknown), read from that Session's own records in the project's Loom Store.
Eligible records from before this OpenCode process started are included, so a
Session whose eligible records were retained is readable after a restart. That
is not every past Session or row: records Loom cannot read or that are
classified, records beyond the bound, and Sessions that are no longer in this
site's scope are left out (see the limits). Each entry shows when Loom
recorded it, which configured agent acted, and whether Loom observed the step or
the agent reported it. A tool call adds the tool name and the host's status
("completed" or "error"). A skill load or review lens adds which one. An agent's
record adds its verdict, as the agent's own, and the first 200 characters of its
text.

**Child Sessions and dispatch calls are separate things in the Timeline.** A
child Session is reached from its parent's Timeline, never from the list. For
each eligible immediate child, the Timeline holds one quiet **Child Session
created** note at the child's proven creation time, marked "Family
relationship only." and carrying a numbered control ("Open child Session ·
link n"). A child with no comparable creation time is shown as **Child
Session · placement unknown** under **Time unknown**, outside the dated
sequence. Notes are not entries: they do not count in the team or any figure.
A note says only that the child exists under this Session. It does not say
which call, if any, started it. In this candidate **no dispatch call links to a
child Session or names a recipient**: the reported-recipient capability is off,
so the Timeline selects no recipient and the coverage note says "Dispatch calls
aren't linked to child Sessions." The calls themselves are described under the
limits below. Opening a child shows that child's own Timeline, with a named
return that goes back to the exact note. A family that cannot be read shows
"Child Session navigation unavailable" beside the Timeline, and the rows that
are independently eligible stay usable. A Session with more than 2,000 immediate
child rows gets no child notes or controls at all, and its activity figures
fall back to this Session only; the page does not say why.

**When a Session has moved or been replaced.** If normal access to a
Session is lost, an issued reference can still show what this OpenCode
instance itself witnessed ("Showing only what this OpenCode instance itself
recorded for this Session."). That view gives no new access: no title, no
retained journal and no retained statistics. With Session tracking off, as in
this candidate, it shows only activity inside the reference's observed
lifetime window, and witnessing does not verify which Session lifetime the
activity belongs to, so no attribution label appears. On a known refused
replacement no activity is left to show and the answer is unavailable. Under **Family links · time
unknown** it links a family target only when that target is admitted afresh in
the same answer. A target that has moved stays unlinked, and its eligible
activity is kept. This is the operator's "Option A" ruling for a tracking-off
instance-only view, as
[ARS-025](docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md)
records it; see also
[DS-004](docs/design/design-spec/ds-004-loom-ltd-journal.md#when-a-session-moves-or-is-replaced).

Above the Timeline and the Plan, a compact **Recorded activity** summary shows
the figures of one answer about the selected Session, the same answer that
feeds the **Session team** and the **Skill-load records** in the supporting
column: skill loads recorded, finished tool calls (all tools), and skill tool
calls completed and ended in error. The answer is **inclusive**: this Session
plus the eligible descendants Loom counted, with "Subtotal · counted Sessions
only" beside every figure and breakdown. That label is not a family total and
does not say a Session was left out. Each Session and each fact is counted once
for a measure, so two finished dispatch calls count as two tool calls but the
work of their one shared child counts once. Opening a child Session starts a
new read rooted there, which never includes its parent or siblings. When the
combined figures cannot be given, the answer is for this Session alone: then the
summary says "Combined figures unavailable" and "This Session only · descendant
coverage unknown", and no descendant figure or total is shown. Only where the
owner tracks Session identity is every figure split into two partitions that are
never added together, "Attributed · best effort" and "Provisional · Session
attribution not established". Tracking is off in this candidate, so each figure
is one block with no attribution label. A recorded zero is shown
as 0; "Not counted" (nothing counted in that scope) is a different state with no
number and is never 0; "Recorded activity unavailable" says nothing about
whether anything was recorded. "0 recorded loads" means Loom counted finished
tool calls but no successful skill load; skill tool calls may still have run.
A read that fails says "Couldn't read recorded activity" and offers **Retry**; an
answer that is not the expected one says "Unexpected answer" and shows no
number. An answer that says the link names a superseded lifetime ("changed", the
same body the Timeline uses) says "This view changed" in the panel, the team and
the records, with no figure, team count or Retry; it is not read again, it names
no title, the rest of the view stays, and the Session view's own Back to Sessions
(and named return) are the way back. The summary is read when the Session is opened and does not update
while the page is open; a late answer does not move the control a reader is on.
The route that sends this answer is the one assembled with the rest of the
site ([ARS-025](docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md)
section 7); the earlier route shape is no longer served.

Beside the journal, a supporting column holds the **Session team**, the
Related Actions of the Session and its **Skill-load records** (below about 1100 px
the column becomes a row above the journal, with the team and the records
closed until opened). The team is Loom's count of recorded entries, by the agent
that acted, across every page and every counted Session of the answer: entries,
not people, and not only the entries loaded so far. The records are Loom's counts
of completed native skill tool calls that returned skill text, by skill, agent
and the work recorded, one row per recorded group (equal-looking rows are not
merged; an Action's title is shown only when it may be). Rows are listed by count,
most first, and equal counts keep the order Loom sent. A count is a record, not
proof the skill was applied. Both are read when the Session is opened and do not
update while the page is open. A portrait is
shown only for a configured agent named exactly General, Coder, Reviewer,
Debugger or Researcher; anyone else gets a plain monogram. A portrait says
nothing about role or authority. The fixed coverage note, with its list of what
is left out, is under **Coverage and limitations**, directly below a short
visible line that says the records are Loom's own and can be incomplete.

**Entry details** opens Loom's record of a step in place: the authored text
exactly as recorded, its references, and links along relations Loom validated
when it wrote the record. A record links to the observations it cites in the
same Session, an answer to its question, and a tool finish to its start. A
followed link has a named return to the same entry. An opened entry shows its own
attribution in the Timeline's words ("Session attribution: best effort" or
"Provisional · Session attribution not established"), and nothing when the owner
does not track. A link the owner does not give is not shown at all: the entry
still shows what it recorded, without a control and without a reason. An entry
answer that says the link names a superseded lifetime ("changed", the Timeline's
own body) turns the Session view into "This view changed" in place, with the Session's
name unchanged, no Retry, and the Session view's named return and Back to
Sessions as the way back; the handle is not asked about again. The same view
is shown when the entry answers "changed" while the Session is redisplayed with
Back, Forward or a switch from Plan to Timeline; an "unavailable" answer there is
still the page-level "This view changed" with Start again. From then on, for as long
as the page lives (nothing is stored), nothing more is asked about that Session's
handle: not its Actions, Plans, entries or Timeline, whether by a link, Back, Forward
or reads still queued; its Plan view and Plan links are gone, and Back to Sessions and
any named return stay. An answer that links to its own Session is refused wherever it
arrives, so it observes no title even after the entry was closed. A link from an
answer to its question in a different Session needs Session attribution and is
not shown while tracking is off, as in this candidate. Links within the same
Session are unaffected, and a citation that names another Session is never
linked. Child Session
notes, controls and the journal's family reads exist exactly when the placement
reader has bound (ARS-026), whatever OpenCode version is reported. Otherwise
they are withheld, and the site does not substitute a guess.

When a Session is tied to an Action with a saved Plan, a **Plan** view appears
beside Timeline: the saved Plan as written, each task's status (Open, Reported
complete, Needs reconfirmation or Validity unknown) and its last report. With
several readable Plans the view shows **Plans by Action**: separate panels,
closed at first, each naming its Action and Plan revision, which open
independently and are never merged. A report is the agent's own claim and is not
independently checked. A Session with no readable Plan shows Timeline alone, and
a read that fails says so without claiming that the Session has no Plans.

**Plan controls.** A task can carry a control to the journal entry of its
deciding report. The site releases it only as a fresh reporter control: the
Session that made the report must be admitted again in the same answer, and the
report must be matched to that Session. The report can belong to
another Session this site has admitted, so following the control can open a
different Session's journal, with a named return. No control is released for
any task of a Plan when more than 50 tasks have reports. **In this candidate
tracking is off, so no Plan task has a control.** Each task shows its report
with no control and no reason, and the rest of the Plan is unchanged.

Only where the owner tracks Session identity, which this candidate does not,
Related Actions and the Plan view say how
well each Action is tied to the Session being read, in visible text and in the
Timeline's words. Each tie of an Action (recorded activity, saved the Plan, current
selection) shows its own label beside it, "Session attribution: best effort" or
"Provisional · Session attribution not established"; an Action whose ties all agree
shows that label once after its ties. Each Plan panel's heading, closed or open,
carries the label for its Action, which is the best of its ties. The label qualifies
the association, never the Plan's text, progress or a task. Without tracking there
is no label and the tie line is the earlier one. A Plan whose answer describes the
association differently from the list it was offered by (another attribution for the
same Action, or another revision) is "This view changed", and starting again reads the
list afresh. A tracking decision that differs between a Plan and its list, or between
the pages of one list, is not an answer the contract allows: it is "Unexpected answer",
as is a Plan that links a task while tracking is off and a task link whose keys are not
`session` then `entry`. Where the owner
withholds progress the page says "Progress isn't available for this Plan" once and
still shows the saved Plan; a task whose report has no link just shows the report,
with no control and no reason. Neither route is a title observation. The Actions
and Plan routes send the ARS-025 section 11 shapes, with `tracking` and each
tie's attribution; the earlier ADR-006 bodies are no longer served.

Limits of what the site shows:

- Loom's own structured fields are left out: tool inputs, results and error
  text, skill text, fingerprints, record IDs and other native identifiers, the
  dispatch prompt, the subagent return and which call started a child Session.
  The coverage note says so for the last three, and what a host status does not
  say ("Dispatch prompt unavailable. Return unavailable. Dispatch calls aren't
  linked to child Sessions. Host outcomes describe tool calls, not whether the
  assigned work succeeded."). Loom has no eligible source for those three, so
  it does not infer an assignment from family, timing or names, and a child
  Session's **Child Session created** note (above) is never attached to a call.
  In the retained
  Timeline, a start whose tool is exactly `subagent` is labelled "Tool call ·
  Dispatch started", in its own row at its own time, with one more line,
  "Host outcome: completed", "Host outcome: error" or "Host outcome: unknown".
  The outcome is the host status of that start's finish, shown only when the
  start and the finish pair uniquely in both directions by the same rule that
  links them in entry details, as Loom's records stand when the page is read.
  Without such a finish (none yet, an unpaired or an ambiguous one) the line says
  unknown, which does not mean the call is still running or was refused. It
  reports what the host said for the call, not whether the assigned work
  succeeded, and the row still names no child Session or recipient. The finish
  stays its own "Tool finished" row with its own host status. If a finish is
  recorded, or a pairing breaks, for a start you have already read, the next
  page is the changed view and the Session reads again from the start. Entry
  details, including the links Loom validated when it wrote a start and its
  finish, are unchanged, say nothing of an outcome and keep "Tool started". A
  start that only this instance witnessed has no tool name and no outcome, and
  keeps "Tool started".
- The journal is not a complete history. Work Loom did not record, other
  instances' unrecorded work and some later activity can be missing. A Session
  with nothing verified says so without claiming that nothing happened.
- A Session that moves to another worktree or is deleted loses its retained
  journal at this site. If the serving instance itself witnessed facts for it,
  only those facts remain, shown as the instance-only view described under
  "When a Session has moved or been replaced".
- A journal is bounded at 100,000 facts and pages are read one request at a
  time, so reaching a late entry in a very long journal can take many requests.
  Load capacity has not been measured.
- Authored text is not filtered. See the warning below.
- Assistive-technology review and WCAG certification have not been done, and no
  other host is qualified.

**Warning: local readers, and text agents wrote.** Programs on the same computer
can read what the site serves, and an unrelated website cannot. Leaving out
Loom's structured fields (above) does not make what is shown free of sensitive
material. A Session's OpenCode title can be generated from the first message
and recent conversation, can be named after a dispatch description, and can be
set by any plugin, so it can contain chat or dispatch text, file paths, native
IDs or secrets. It is shown exactly as OpenCode holds it (or not at all) and is
neither detected nor redacted. Eligible authored text and references are shown exactly as stored and
unredacted (the list shows the first 200 characters, and Entry details shows
the whole text): record statements, questions with their context and choices,
answers, artifact references and attachments, and the Plan names, goals and
criteria that agents saved. Because agents wrote them, they can contain file
paths, native Session or call IDs, quoted tool output or other sensitive text.
The page shows that text as inert text, which stops it from running or acting on
the page. It does not hide or redact it. Treat everything the site serves as
readable by every program on this computer. See
[ADR-005](docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md),
[ADR-006](docs/architecture/decisions/adr-006-session-action-associations-and-plans.md),
[ADR-007](docs/architecture/decisions/adr-007-retained-session-journal-and-entry-evidence.md),
[ADR-008](docs/architecture/decisions/adr-008-assignment-prompt-launch-and-return-sources.md)
and [DS-004](docs/design/design-spec/ds-004-loom-ltd-journal.md).

If the port is occupied, the other running instances retry that port every
two seconds. After the listener exits, reload the page to get new handles
from the successor. An instance whose Loom failed to start does not take the port. Other listener errors are reported as warnings
without disabling the plugin. Loopback binding does not prevent an independently
configured proxy. See
[ADR-004](docs/architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md).

Precedence, from low to high:

1. `$OPENCODE_CONFIG_DIR/.loom.yaml`, or
   `${XDG_CONFIG_HOME:-~/.config}/opencode/.loom.yaml`.
2. `<project-working-directory>/.loom.yaml`.
3. `<project-working-directory>/.loom.local.yaml`.

On Linux the optional [resource manager](docs/architecture/spec/ars-028-resource-reservations.md)
adds `loom_resource` for shared CPU and memory reservations. Set `resources.enabled`,
`resources.capacity` and `resources.reservations` globally. Only `resources.defaults`
can vary by project or local override. Restart hosts when changing machine controls.

Mappings merge, lists replace. `agents.<name>: null` removes an inherited entry;
`enabled: false` disables Loom guidance and companion-loader access for that agent. Native agent descriptions
are the default; the Loom description is a coordination-only override. A role can
belong to many agents and an agent can have many roles. Missing configured agents
are reported by `loom_agents`; no placeholder agents or permissions are created.
`roles.<role>.description` is returned as
`loom_agents.result.role_descriptions[role]` for role discovery and native delegation.
The shared map also includes described roles not currently assigned to an agent;
roles without a configured description have no entry. Cross-reference it with
`agents[].roles` and the agent's availability. Descriptions are coordination
metadata, not injected instructions, automatic matching or permissions.
`roles.<role>.instructions` remains the additional injected role guidance.

Supported sections are `version`, `agents`, `roles`, `instructions`, `context`,
`ledger`, and optional `model-routing`, `model-classes`, and `model-aliases`.
Unknown settings fail validation. OpenCode still owns provider credentials,
installed model definitions, and native permissions. **Historical 2.1.4 candidate behavior:** Loom's dormant adapter can assign exact native models and reasoning variants from
verified provider/connection evidence and guards against unknown or unapproved
paid requests at provider dispatch. It never switches providers during
a running native stream. Initial selection now reads the shared,
per-account SQLite quota state across this user's OpenCode processes, and
each managed request needs an atomic reservation before dispatch. Only
native OpenCode ChatGPT OAuth with the known Codex integration evidence is
recognized as included without a separate billing attestation; quota state
alone never authorizes paid or subscription use. A classified native quota,
rate-limit or auth failure updates shared state, but the plugin does not
invent successful request accounting or a provider reset. Once the active
model becomes unavailable, its request is rejected rather than switched or
silently charged to OpenCode's global default.
`loom_agents` exposes `model_routing_runtime` and selected/unavailable
agents. See [model routing](docs/architecture/design/ard-013-model-routing.md) and
[shared subscription quota](docs/architecture/design/ard-014-shared-subscription-quota.md) for the
exact host/account-affinity and recovery limits. The current
No current SDK 2.2.0 host is qualified for managed routing, including CLI 2.1.4.
Invalid configuration continues to disable guidance and
automatic capture instead of applying a partial or stale role mapping;
do **not** treat an invalid-startup configuration as an enforced billing
policy. Diagnostics remain available through `loom_agents`; native tools
remain usable.

Each file is limited to 64 KiB. Context budgets are **characters, not tokens**:
there is no fabricated tokenizer-independent `max_tokens` guarantee. The schema
is a first implementation, not an implementation of every earlier sketch.

## OKF documentation profile

The repository-root [`.okf-profile.yaml`](.okf-profile.yaml) configures
`okf-mcp` document relationships; it is **not** a Loom agent, model or
provider setting. Start `okf-mcp` with the repository root as its working
directory. Explicit `--profile .okf-profile.yaml` loading fails if the
profile is invalid; auto-discovery can instead fall back to untyped links.
Restart `okf-mcp` after changing the profile.

A separate `okf-mcp --validate` command checks document conformance in its own
short-lived process; it does **not** prove the running MCP server has reloaded
the profile. After restarting, inspect `graph_integrity.profile_loaded` and
query real `depends-on`/`references` links. A false value means the graph
is using a default or otherwise inactive profile.

The profile maps observed document headings to `references` and `depends-on`
links, with no mandatory relationship-count invariants. It does not establish
runtime-model routing correctness or a validated live documentation graph.

## Bundled Loom skill

Loading this plugin also registers the native skill **`loom`**. Agents can discover
its description and load the guide with OpenCode V2's regular tool:

```ts
skill({ id: "loom" })
```

The [guide](src/skills/loom/SKILL.md) ships inside the plugin and has a real package
path. No separate skill installation, global-directory copy or network fetch is
needed. The public `server.ts` entrypoint composes the existing core plugin with
this skill; `src/plugin.ts` remains the internal core implementation.

Only metadata is advertised until OpenCode loads the skill. The V2 `autoinvoke`
flag is enabled for discovery; it does **not** inject the full guide at startup.
Native skill permissions still apply, and Loom does not force loading, rewrite
agents or eagerly inject the guide. Companion loaders are separate tools with role checks. The guide is available
without an Action or configured role, including when `instructions.enabled` is
false. General engineering and review skills remain external.

The skill transform preserves an existing skill with the same ID, including its
visibility settings. Rename or remove an old custom `loom` skill to use the
bundled one. Reload replays registration without duplicating the entry, and
unloading removes this plugin's contribution, not other skills. Update the guide
alongside changes to Loom's tools. The guide body is read during plugin setup;
an already loaded host needs plugin re-registration and a fresh native skill
load to use an updated body, not just a YAML reread. This documentation change
does not reload or restart the host. The guide describes typed OQ routing through native OpenCode 2.2.0 APIs,
legacy fail-closed manual questions, one-shot best-effort first-answer resume,
and complete stored history.
See [collaboration](docs/architecture/design/ard-003-collaboration.md). Historical assignment/delivery records
remain inert; guide loading or configuration cannot authorize/replay old intents.

## Agent experience

Start with the [tool guide and Research → Worker example](docs/user-docs/tools.md).
It covers operation inputs, side effects, exact dependency-record retrieval,
replanning, review records and fresh-session resumption. Usage is also registered
directly in tool descriptions and returned by tool search; agents do not need to
fetch this Markdown first. See [tool discovery](docs/architecture/spec/ars-013-tool-discovery.md). Live-model
usefulness of the guidance remains separate from scripted-host feasibility.

For work worth retaining, optionally create an Action and save a Plan if useful.
Pass the Action and Task IDs in the native delegation message. The receiving
agent calls `loom_context` once with those IDs to select work and get its context.
Future model turns receive that context automatically for configured agents.
Unconfigured agents get no automatic Loom instructions or context injection,
but can still load the bundled skill.

This is an explicit task selection, not a permission/attachment gate. Native
execution is never gated by it. The current implementation intentionally does not
infer a child's task from its parent's *current* selection, which might have
changed after dispatch. Fully automatic native handoff remains future work.

Ask uses `question`, explicit Boolean `blocking`, and exactly one of
`recipient:{kind:"agent"|"role"|"dispatcher"|"user",id?:string}` (preferred)
or legacy `to_agent` (manual), or a verified existing destination `session_id`.
Provide `id` for agent/role, not for dispatcher/user. Explicit Session delivery
requires native `loom.question.deliver` permission for `session:<destination ID>`
evaluated for the actual caller. See [the delivery policy](docs/architecture/decisions/adr-001-cross-session-delivery-authorization.md).
Optional `context`, `context_attachments`, `reference:{action_id,kind,id}`, or
explicit `action_id` association without a `reference`.
Answer uses `question_id`, `answer`, optional `context_attachments`;
`attachments` is not an alias. The native caller determines author/Session;
Action association is optional and unchanged by answering.

On OpenCode 2.2.0, a typed agent/role OQ from a top-level Session attempts
native subagent delegation, including the host's depth and permission checks.
Blocking direct OQs use foreground native execution and return a single
tool result; nonblocking direct OQs use native background completion.
Neither sends a duplicate Loom answer notice.
Questions raised inside child Sessions reach the dispatching Session, which
can delegate to a suitable role or ask the user. A primary agent must ask
the user via native interaction; Loom cannot independently verify that a
relayed user answer genuinely came from the user. New typed OQs accept answers from the verified direct child Session and agent,
or, for forwarded OQs, only from the child explicitly bound by the dispatcher
using `loom_record bind-respondent` after native delegation.
Native model choice prefers the specialist's configured model over the
asker's. Legacy `to_agent` questions
stay fail-closed and manual. Dispatch admission is not execution, answer,
or approval; no automatic retry is promised. Blocking is advisory, not a gate.

Only the FIRST committed blocking legacy v1, forwarded typed v2, or explicitly
Session-addressed v2 answer
qualifies for best-effort Loom resumption of the exact asking Session.
Direct typed OQs use native continuation. Later/nonblocking answers
do not submit separate Loom resume input. No retries, transfers, recovery replay
or consumption guarantee: crash after commit may permanently lose resume.
Missing/moved/inaccessible targets fail visibly, never retarget; current native
agent/model/permissions remain unchanged. Target checks are not leases; the
5000ms deadline bounds waiting, not cancellation of started I/O. Admission is not
processing or completion. Answer durability and separate SYSTEM outcome annotation
are independent. General assignment/delivery operations AND views are retired.

`loom_record query view:full_thread` requires explicit Action/node OR Session
scope. It returns escaped complete stored content, actual authors/IDs/links and
qualifications, with `next_cursor` and labelled oversized-record parts. Follow the
cursor with the same scope until null; a short page can still be incomplete.
No recursive evidence expansion, invented raw bodies, cross-project/native Session
reads, frozen concurrent snapshot or perpetual-cursor guarantee is provided.

For [historical evidence discovery](docs/architecture/design/ard-007-learning-historical-evidence.md),
`loom_record query` also supports metadata-only or allowlisted exact-record field
projections, source-Session/kind filters and inclusive `through` sequence bounds.
`loom_trace` adds explicitly authorized historical child inventory, native tool-part
metadata and exact status/dispatch references. Raw part reads and body matching are
limited to the caller's current native context; exported/cross-Session raw release
remains blocked on the native source-owner authorization boundary. These read-only
views do not change complete Stage 3 batches or enable Evaluator execution.

Use `loom_record` to record useful results, claims, Assessment or QA findings.
Choose relevant skills independently. Use `loom_assessment` to load `ASSESSMENT.md`
and `loom_qa` to load `QA.md` from the installed skill. The enabled caller needs
the corresponding existing `assessment` or `qa` role in `.loom.yaml`; native
skill permissions still apply. No Action, Plan, prior skill receipt or mandatory
review stage is required. Missing companions are reported, never substituted.
OpenCode's flat `<skill-id>.md` entries are supported too: any companion lives
under a separate `<skill-id>/` sibling directory to avoid mixing review lenses
between flat skills. The bundled `loom` skill has no companions, so its result
is `available:false`, not a path error.
See [Assessment and QA companions](docs/user-docs/review-companions.md) for configuration,
examples and limits. Loading instructions and recording findings are separate;
neither guarantees independent review. `loom_record add` stores results,
claims, concerns, Assessment and QA under the calling Session when no Action
is selected. `session_only:true` forces Session scope even if another Action
is selected; existing Action-linked records are unchanged. Reviews still
require a verdict. `loom_context` with
`{"mode":"independent"}` works without an Action and reads no Loom work
history, but does not save a selection or erase prior native conversation.

## Evidence and privacy

The host observer records start and finish separately, with session/message/call
IDs and input/result digests. It never stores raw tool arguments or output. Use
the source session and call IDs to find the original result through OpenCode;
use explicit result/claim records and artifact references for useful summaries.
Missing starts stay unattributed; unfinished starts are not success. An in-flight
call retains its original work association when the Session changes tasks.

Action-linked records may cite existing observations in that Action;
Session-only records may cite unscoped observations from their own Session.
Observations come from host capture, not `loom_record add`. A link is
not proof that a statement is true. A stored review PASS is not an Action PASS.
`contract_match` means that the plan/goal fingerprint matches, **not** that code,
external facts or the evidence itself have been revalidated. Records remain
available when a task changes or disappears from a new plan revision.

Data is stored separately from old Loom state under
`${XDG_STATE_HOME:-~/.local/state}/loom/actions-v1/<project-key>/ledger.sqlite`.
Different projects use different databases; project worktrees can share Action
history. The plugin checks the actual Session location before handling its calls.
Do not sync this private database into source control. It is local history, not a
security boundary against other programs running as your user. Capture can be
disabled with `ledger.capture: off`. Explicitly recorded text is not redacted;
never put credentials or other secrets in a result, claim or artifact reference.

Before an upgrade, preserve state using the [offline procedure](docs/user-docs/manual-backup-restore.md).
Retired sender tables are preserved without operational hydration or sending.
Meaningful populated history has a frozen synthetic preservation fixture; that is
not universal migration or installed-host acceptance. No destructive repair or
legacy workflow-ledger import is provided. See
[state and rollback](docs/user-docs/migration.md#state-and-rollback).

## Development

See the maintained [test, script and CI guide](docs/user-docs/testing.md) for every entrypoint,
fixture, prerequisite, safety boundary and workflow trigger.

Use the Bun version in `.bun-version` (currently **1.4.2**).

```sh
bun --version
bun install --frozen-lockfile
bun run typecheck
bun run test:core       # Node 22.16+; core tests use actual SQLite
bun run test:native     # Bun/SQLite + registered plugin-hook and parser tests
```

Tests isolate config and state in temporary directories. No paid inference is
required by CI. The native contract test uses a fake host API with real Bun
primitives; it does **not** replace a live OpenCode installation smoke test.

The [Stage 2 review foundation](docs/user-docs/learning-review-stage2.md) records persistent
review mandates, historical reconstruction, retry authority and qualified host limits.

The [Stage 4 preparation increment](docs/user-docs/learning-stage4-preparation.md) adds
declared Evaluator/Audit methods, immutable source manifests and recoverable
canonical review linkage. Its authorized readers expose existing originals;
genuine Evaluator reasoning and native dispatch remain unavailable.

The [restricted execution lifecycle](docs/architecture/design/ard-012-learning-restricted-execution.md)
adds immutable admission, exclusive effect ordering and outcome recovery behind
a trusted authority interface. Controlled-provider tests exercise that consumer;
the production authority adapter remains absent. The [original-work audit handoff](docs/user-docs/learning-evaluator-s3-handoff.md)
specifies the separate authorization and qualification needed for genuine reasoning.

The [durable interpretation increment](docs/architecture/design/ard-017-learning-evaluator-interpretations.md)
validates a recovered original Evaluator result and publishes its findings,
recommendations, evidence links and uncertainty through the existing evaluation
store. `loom_insights` exposes authorized report pages in JSON, Markdown or HTML.
Controlled results qualify publication and recovery mechanics; they do not
establish genuine reasoning or enable production execution.

See [Design and implementation boundaries](docs/architecture/design/ard-001-implementation-boundaries.md) and [Coordination](docs/architecture/design/ard-002-coordination.md);
[the alpha operating policy](docs/user-docs/operating-policy.md) defines the narrower release scope.
