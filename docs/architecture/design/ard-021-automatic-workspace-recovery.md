---
type: Architectural Design
title: "Draft: automatic managed workspace recovery"
description: "Linux-first automatic recovery history for ordinary managed directories, with retained revisions independent of workspace lifetime."
tags: [loom, architecture, workspaces, recovery, storage]
timestamp: 2026-12-16T00:00:00Z
---

# Automatic managed workspace recovery

**Status: PROPOSED / NOT IMPLEMENTED.** This draft records the maintainer's
2026-12-16 workspace-recovery discussion and a candidate architecture for review.
It extends, rather than replaces, the existing managed-workspace design.

## What the user wants

A temporary directory created with `loom_workspace` should be recoverable
without an agent remembering to commit or back up its work. An agent writes
files normally using the native tools. Loom records recoverable changes
automatically. Only when something goes wrong does the agent need to discover
and use recovery operations through Loom's existing help and usage guide.

For example, an agent creates `design.md` and `findings.md`. Loom captures
both. The agent subsequently overwrites the design and accidentally removes the
findings. An authorized agent can inspect available revisions and recover either
file. If the entire workspace disappears prematurely, an authorized agent can
reconstruct the last retained state into a usable managed directory.

The objective is recovery of meaningful states, not a journal of every
filesystem mutation. A file created and deleted between successful captures may
be unrecoverable. Loom must communicate that limit rather than imply universal
undo. This draft proposes a stronger target for stable states following
completed tools, subject to qualification below.

### Scope

- Linux, Loom-created ordinary directories on supported local filesystems,
  initially scratch and ordinary work directories (including promoted scratch).
- No changes to normal workspace creation, native file tools, agent duties or
  existing owner/holder/disposition rules. Once enabled by the applicable
  policy, history is automatic; no versioning or commit call is required.
- Recovery of previously captured file contents and whole-directory states,
  including recorded deletion and rename effects. Restore is deliberate;
  recording is automatic.
- Linked Git worktrees, general project directories, Windows/macOS, remote
  migration, continuous syscall journaling, process isolation and new
  Evaluator execution are outside the first increment. Recovery does not
  replace Git or the existing evidence-preservation requirement.

## Proposed structure

Keep the directory a normal filesystem directory. Use Linux filesystem change
notifications to identify dirty paths, capture settled contents into a
Loom-owned content-addressed store (objects identified by content digest), and
publish ordered revision manifests describing additions, replacements and
deletions. A manifest may reference existing unchanged objects rather than
duplicate them. Store recovery data outside every active workspace, scoped to
the project, and retain it across removal and Loom restart.

```text
existing loom_workspace create
          |
          v
  ordinary managed directory <-- normal agent tools
          |
   change notifications + existing tool lifecycle
          |
          v
  bounded capture/reconciliation
          |
          +--> immutable file objects
          +--> revision manifests + registry association
                          |
                 authorized recovery
                     /          \
                one file     new managed directory
```

The current workspace manager retains identity, ownership, permissions and
lifecycle. A capture component owns watching, dirty-state tracking and bounded
reconciliation. The recovery store owns immutable contents and revision
membership. The project ledger associates durable captures with workspace ID,
time, capture reason, completeness and available native execution evidence.
It does not need to contain every file byte or every raw event.

A lightweight revision index enables reconstruction without scanning every
historical object. The initial directory state and subsequent accepted
manifest changes must specify a complete recoverable tree. A deletion is a
change to membership, not removal of a still-referenced content object.
Publish no new revision for an unchanged tree; any change in coverage or
capture health remains visible independently.

## Automatic capture

1. At successful ordinary workspace creation, establish an empty baseline and
   register observation before returning the path. The workspace allocation
   contract remains unchanged; if observation is unavailable, report recovery
   as degraded, not silently enabled.
2. Watch directory changes (including newly created subdirectories) using
   inotify or an equivalent Linux facility. Coalesce successive events;
   prioritize settled writes and reconcile dirty paths. Events are hints,
   not durable content or proof of a complete state.
3. Reconcile dirty managed workspaces at native tool execution boundaries,
   including failed/cancelled calls where the host delivers an outcome.
   Use the existing before/after hooks; do not scan the entire workspace
   inventory for every tool call. An after-hook is a useful capture opportunity,
   not proof of quiescence or the writer's identity. Capture pending changes
   before managed removal where the existing quiescence and removal preflight
   permit; handle orderly host shutdown when practical.
4. Resume observation and reconcile admitted existing directories on host
   restart, preserving the previous committed revision and marking any
   observation gap. Missing or identity-changed roots must not be adopted or
   interpreted as a successful removal or a complete empty revision.

Linux inotify can lose events on queue overflow, does not recursively watch
subdirectories by itself, and does not identify the writing process. A
notification can also arrive after the relevant file has disappeared. Use
bounded rescan/reconciliation on gaps, watch registration races and restart;
do not claim that such a scan recovers missed historical bytes. See the
[Linux inotify manual](https://man7.org/linux/man-pages/man7/inotify.7.html).

Capture serializes publication per workspace across cooperating Loom instances.
For directories with concurrent writers, record a revision as complete only
when the required enumeration and reads establish a stable supported state.
An incomplete or changed read must not replace the last good recovery point
with a success-shaped manifest. Retry within bounded work or expose the gap.
Ordinary tools need not wait for a background writer that may never become
idle. Native permission, authority and tool results remain native.

Proposed qualification target: with capture enabled, a supported directory,
sufficient capacity and no overlapping/external writers, show that the stable
state following a completed native tool is persisted before a subsequent
destructive tool can lose it. Verify real hook ordering and the limits for
nested/opaque Code Mode calls and background processes on the installed host.
If this cannot be established without slowing or obstructing normal work,
return the precise recovery window and alternative to the maintainer; do not
claim a completed-tool guarantee. Intermediate mutations are out of scope.

## Retained state and failure handling

- Use stable workspace and revision identifiers, not directory paths as
  historical identity. Capture metadata includes native Session/tool-call
  references only where correlation is supported; concurrent or unobserved
  changes are unattributed rather than credited to the most recent agent.
- Retain regular file bytes, directory structure, safe relative names, and
  relevant ordinary modes (notably executable bits) for supported trees.
  Decide support for symlinks and hard links explicitly before claiming
  complete fidelity. Do not traverse external links, other mounts, special
  files or nested repositories; identify excluded/unsupported entries, and
  qualify partial captures. Do not promise full POSIX metadata fidelity.
- Publish immutable objects durably before committing a referencing manifest;
  validate object identity and membership on recovery. A crash or full disk
  during capture must leave earlier committed revisions usable. Reconcile
  incomplete publications and unreachable objects without making them
  available as complete revisions.
- Use bounded capture work, storage capacity and history age/size limits.
  Surface current recovery coverage, latest recoverable revision, gaps and
  expiry through existing workspace reads. Do not silently claim persistence
  when storage is full, a watch failed or capture is off. Normal work continues
  under the existing nonblocking observation policy.
- Directory lifetime and recovery-history lifetime are separate. Normal
  authorized workspace removal need not erase retained recovery history;
  an explicit discard of working data is not itself a request to purge
  recovery data. Apply a documented, bounded retention policy, with expiry
  preventing future recovery and reclamation preserving objects referenced
  by any retained revision. Define explicit purging separately and resolve
  whether discard should purge under a maintainer-approved policy. This
  proposal does not authorize indefinite retention, arbitrary data collection,
  or any new automatic removal of active workspaces.

## Recovery experience and boundaries

Extend the existing `loom_workspace` discovery surface, rather than add a
new routine agent workflow or require a separate tool family. Proposed
operations (names and wire schema are illustrative):

| Intent | Input and observable result |
| --- | --- |
| Inspect history | Workspace ID, optional path/revision; paginated revisions, changed/deleted paths, capture limitations and expiry. |
| Recover file | Workspace ID, historical revision and relative file path; return the recovered file in an authorized active managed directory. |
| Reconstruct workspace | Historical workspace ID and exact retained revision; create a fresh registered directory with that tree, returning its new ID and path. |

Use the existing read/create/manage distinctions at actual effect boundaries.
History admission and restore must check actual caller, project scope, relevant
history/content access and destination authority; possession of an ID or digest
is not a grant. Automatic collection requires a defined admission policy for
Loom-created directories and retained data; it must not broaden native access
or prompt the agent for every capture. The maintainer must settle the
configuration/default and retention policy before production activation.

Treat a file restore to a currently absent path as the common case. For
replacement of an existing file, require explicit overwrite intent and preserve
the existing recoverable state before replacing it. Honor actual registered
use and quiescence constraints for conflicting destructive effects; refuse
unsupported or conflicting destinations without modifying them. Use validated
staging and publish restored data only after verification. Interrupted restore
must be visible; no false success or destructive automatic retry.

Reconstruct into a new manager-allocated directory with its own registry
identity, owner and holders. Preserve a source workspace/revision association
so history remains inspectable. Do not change the previous workspace's
`removed` or `attention` state, infer holder release, or adopt a path that has
been replaced. A reconstruction of an earlier revision does not erase later
revisions. This preserves the existing non-destructive reconciliation contract;
recovery does not retrospectively certify cleanup.

The future session timeline and Evaluator can reuse the same retained revision
references and bounded change descriptions where authorized. They are consumers
of the recovery history, not prerequisites for it; raw bytes are not
automatically injected into agent context or released to another recipient.

## Why not OverlayFS?

| Option | Benefits | Limit and cost |
| --- | --- | --- |
| Ordinary directory + observer and object store (proposed) | Existing workspace paths; no mounting; independent per-file recovery and deduplication. | Needs explicit capture, reconciliation and durable storage; races mean uncaptured bytes cannot be guaranteed. |
| OverlayFS + exported layers | Kernel tracks the writable upper layer, including changes relative to a base. Useful for isolation or copy-on-write branching. | Does not preserve a sequence of immutable layers without an external checkpoint/export mechanism. Mount lifecycle and consistent sealing introduce complexity for active writers. |
| Snapshotting filesystem | Cheap native snapshots and filesystem-specific incremental export can support stronger capture boundaries. | Additional storage configuration and filesystem dependence; not necessary for the agreed recovery purpose. |

Because the user does not require every intermediate write, the first approach
is the smallest candidate that addresses both recovery cases. Revisit native
snapshotting only if the stable-state recovery target or measured workload makes
ordinary capture insufficient.

## Acceptance and remaining decisions

Implementation is accepted only after the following observable checks, not
because the watcher emitted events or a manifest was written:

- Create a directory using the existing tool, perform ordinary native writes,
  including nested files, and observe durable revisions without recovery calls,
  a manual commit, or an Action. An unchanged tool does not add a revision.
- Overwrite, rename and delete captured files; recover exact historical contents
  and expected executable bit and paths. Verify later revisions remain intact.
- Delete the entire directory outside Loom, and separately remove a legitimately
  quiescent workspace through Loom. Restart Loom and reconstruct each from an
  exact retained revision in a newly registered directory; original lifecycle
  history and identity remain unchanged.
- Exercise burst writes, newly added subdirectories, overflow/watch loss,
  concurrent writers, failed/cancelled tools and a crash during capture.
  Recover a previous valid state; unavailable or incomplete newer coverage is
  reported. No unsupported actor attribution.
- Inject a failed object/manifest publication and storage exhaustion. No dangling
  promised revision, loss of earlier retained data, or false recovery success.
  Exercise expiry/garbage collection with shared referenced contents.
- Demonstrate permission refusal, another project's history, unsupported file
  types, changed directory identity, destination conflict and interrupted restore;
  no unintended read or write beyond the authorized managed scope.
- Qualify an installed native host journey and the stable completed-tool
  target described above, plus representative scratch workload latency and
  storage use. Preserve current workspace cleanup and tool discovery behavior.

Before implementation acceptance, settle the retention defaults and limits,
capture admission (including relationship to `ledger.capture`), supported
tree fidelity, and the completed-tool target under actual native hook semantics.
These are specific review decisions, not agent-facing workflow steps.
No runtime implementation, installed-host qualification, retention numbers or
production activation is claimed by this draft.

## Derived from

- [Trustworthy semantic engineering knowledge](../../anchors/semantic-engineering.md):
  routine capture belongs to Loom; existing managed working data and disclosure
  boundaries are preserved.

## Depends on

- [Managed scratch and work](ard-020-managed-workspaces.md), including native
  authority, owner/holder separation, identity validation and receipt-based
  reconciliation.
- [Implementation boundaries](ard-001-implementation-boundaries.md), including
  native authority and nonblocking observation.
- [Tool discovery contract](../spec/ars-013-tool-discovery.md).

## Implementation references

At the inspected main baseline
[`5d84e8bd68151522533e44d8565d63a9552022ea`](https://github.com/bateau84/loom/commit/5d84e8bd68151522533e44d8565d63a9552022ea),
[workspace management](../../../src/workspaces.ts) defines ordinary directory
and worktree types, stable IDs and lifecycle states, and
[plugin integration](../../../src/plugin.ts) registers the workspace tool and
native `execute.before`/`execute.after` hooks. These are candidate integration
points, not evidence that recovery is implemented or the hooks guarantee capture.
See also [workspace usage](../../user-docs/tools.md#managed-scratch-and-work)
and [PR #295](https://github.com/bateau84/loom/pull/295).
