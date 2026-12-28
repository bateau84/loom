---
type: Architectural Design
title: "Managed scratch and work"
description: "Owned working directories with explicit lifetimes, native permission, durable accountability and non-destructive recovery."
tags: [loom, architecture, workspaces, lifecycle, storage]
timestamp: 2026-12-28T00:00:00Z
external_refs:
  - relation: implemented_by
    path: src/workspaces.ts
  - relation: implemented_by
    path: src/plugin.ts
  - relation: implemented_by
    path: src/tool-help.ts
---

# Managed scratch and work

Loom manages the lifecycle of directories and linked Git worktrees that it
creates. A targeted test checkout should disappear after its result is retained;
an unfinished implementation worktree must survive the end of its creating
Session. Both need an accountable owner and a concrete final disposition.
This capability implements the maintainer's 2026-12-13 scratch/work direction.
It does not claim installed-host qualification or agent compliance from source
contracts and controlled tests.

## Vocabulary

| Term | Meaning |
| --- | --- |
| Managed workspace | One Loom-created directory or linked Git worktree, identified by a registry ID. It is not a native execution sandbox or a replacement for OpenCode's project/workspace identity. |
| Scratch | Data for one operation. Remove it promptly after the operation and required evidence capture, once consumers have stopped. |
| Work | Resumable state retained across Sessions and restarts until the owning work is resolved and needed output is preserved, or the owner explicitly discards it with a reason. |
| Owner | The Session accountable for the resource's disposition. Ownership survives Session end and can be explicitly handed off. |
| Holder | A Session that registered active use. There may be several holders; releasing one does not delete data or release the others. |
| Retention | The current logical lifetime, `scratch` or `work`. `retain` promotes scratch to work without moving its path. |
| Storage class | The initial lifetime used to allocate the path. It remains unchanged after promotion; it is not cleanup authority. |
| Disposition | The owner's explicit account of removed contents: intentionally `discard` them, or report that required output was `preserved` with actual references. |

An Action or Plan node may describe the work but is optional. Creation freezes
the valid current selection as historical association; later selection changes
do not reassign the resource. Labels, age, a review date, an ended Session and an
empty holder set do not by themselves establish that deletion is safe.

## Responsibilities and storage

| Component | Responsibility |
| --- | --- |
| Native OpenCode host | Establish the actual calling Session and agent, project location, cancellation and operation/resource permission. |
| Loom plugin | Expose `loom_workspace`, validate native ownership transfer targets, and surface bounded cleanup reminders at existing work/context boundaries. |
| Workspace manager | Allocate unique paths, maintain owner/holders and lifecycle, perform narrow filesystem/Git operations, and refuse unsafe cleanup. |
| Existing project Store | Retain registry changes and attributed lifecycle observations in the same SQLite ledger. |
| Calling agent | Choose the lifetime, stop consumers, preserve required output, attest quiescence truthfully and resolve or hand off retained resources. |

The root is `AGENT_WORKSPACE_ROOT`, otherwise
`${XDG_DATA_HOME:-$HOME/.local/share}/agent-workspaces`. Paths are selected by the
manager as `<root>/<initial scratch|work>/<project scope>/<UUID>`. The configured
root must be absolute and canonical without symlink components. Creation rejects
known tmpfs/ramfs roots and reported exhaustion of available blocks or inodes.
Choose a disk with suitable capacity; this is not quota
management, a capacity reservation or a global `TMPDIR` override. There is no
silent `/tmp` fallback or adoption of arbitrary pre-existing directories.

The registry's current retention is authoritative. A promoted work directory can
still reside beneath `scratch/`; deleting a category directory would destroy
that distinction. Registered paths remain stable for commands, open files and
handoffs. `request_id`, scoped to the creating Session and project, makes an
identical create retry return the existing record. A conflicting request or work
association is rejected; retrying a removed allocation does not recreate it.

`get` adds a bounded live usage measurement and readable volume capacity.
Apparent and allocated bytes cover at most 10,000 visited entries; partial or
unavailable measurements retain that qualification. Symlink targets and nested
mounts are excluded, shared/hard-linked blocks can be counted more than once,
and free space may change immediately. `list` and reminders do not traverse every
workspace to compute size. These observations support storage decisions without
claiming a complete physical allocation account or reserved future capacity.

## Use and ownership

Successful creation makes the creator both owner and holder. Another Session
inspects and acquires the resource before use. `release` requires
`quiescent:true`, an explicit attestation that that holder's use has stopped.
An owner may release a different holder only with its Session ID, a reason and
the same attestation. Loom does not infer process termination from native Session
idleness or closure.

`retain` is an owner operation with a reason and optional UTC `review_after`.
The date requests review; it is never a deletion deadline. `handoff` transfers
accountability to a verified native Session in the same project location under
current native manage permission. This permits explicit recovery by a new
authorized Session without pretending that the original owner is still active.
Handoff does not release holders or grant permission to remove anything.

Read, create, manage and remove use independent native actions:
`loom.workspace.read`, `loom.workspace.create`, `loom.workspace.manage` and
`loom.workspace.remove`. The last covers destructive cleanup, including its
required inspection. The tool checks the actual caller and affected resources;
neither discovery nor a historical owner field is a permission grant. A refused
managed operation does not authorize a raw filesystem or Git bypass.

## Removal and preservation

Removal requires the current owner, no registered holders, `quiescent:true` and
a truthful disposition. `preserved` requires actual references, which remain
caller-reported unless independently verified. `discard` permits intentional
abandonment with a reason; it does not require fabricated preservation evidence.
Neither choice bypasses the filesystem or Git guards.

The manager checks recorded path/root identity and canonical location, refuses
special files, nested Git repositories and directories on another filesystem,
and bounds its content inspection. Linux also checks mount points. Git worktrees
are created detached from a verified commit in the
current repository. Their removal checks registration and common repository
identity, tracked changes, untracked/ignored outputs and commits reachable only
through that worktree's HEAD/reflog. Required commits must have a preserving
repository reference. A clean status alone is insufficient, and a local reference
is not proof of external publication. Git operations disable repository hooks;
workspace-create permission admits local checkout and its configured Git filters.

Only scratch worktrees may name explicit relative `discard_generated` paths for
untracked/ignored generated output. Paths cannot escape the workspace or cover
tracked files. Worktree removal uses Git's removal operation without force;
ordinary recursive deletion is not substituted. The owner must preserve source
changes and other required output before retrying blocked cleanup.

This is cooperative management, not an operating-system containment boundary.
It cannot enumerate every external consumer or prevent separately authorized
native shell writes. Quiescence and the meaning of saved artifacts therefore
remain explicit caller responsibilities.

## Durable transitions and recovery

| State | Meaning |
| --- | --- |
| `creating` | Creation intent is recorded; filesystem/Git allocation has not been recorded complete. |
| `active` | The resource is available for registered use or explicit cleanup. |
| `removing` | Removal intent is recorded; the destructive transition is in progress. |
| `removed` | Removal is recorded complete. Registry/history remain readable. |
| `attention` | An interrupted or inconsistent transition needs inspection. |

Each registry transition and its normal `workspace-lifecycle` observation commit
together in the project ledger. The record retains the actual native actor,
frozen work association and exact `last_record_id`. Filesystem/Git effects cannot
share that SQLite transaction: create/remove first persist an intent, execute the
effect and verify its postconditions, then persist a completion receipt before
the final lifecycle outcome. The receipt and its `create-effect-completed` or
`remove-effect-completed` observation commit together. An interrupted effect
remains inspectable instead of being reported as success or silently retried as
deletion. A failed cleanup preflight preserves any earlier unresolved operation
and its problem; it cannot turn an incomplete allocation into an active one.

`reconcile` checks the recorded resource and Git registration, refuses takeover
while the recorded operation process may still run, and reconciles registry state
without deleting files or inferring holder release. Pending creation becomes
active only with its completion receipt and valid current postconditions:
recorded identity, suitable volume, an empty ordinary directory, or the intended
initial worktree commit with an intact clean checkout and matching registration.
Pending removal becomes removed only with its completion receipt and absence of
both the directory and any original-path Git registration. Mere directory or
registration existence is not creation proof, and absence is not removal proof.

A crash before the receipt commits, partial effects, pre-existing absence or a
changed identity retain `attention` and any unresolved operation. This includes
older incomplete registry entries that have no receipt. Even if the physical
effect happened to finish, uncertainty is preserved until it can be investigated;
reconciliation does not search for moved directories or adopt them. A removed
resource is not resurrected. The ledger preserves lifecycle observations after
removal for direct record/history inspection.

## Reminders and validation boundaries

Plan completion responses request cleanup inspection without deleting data or
adding a completion gate. The next configured primary context can include a
small current registry summary when native workspace read permission allows.
It considers at most 50 verified direct children and exposes up to three entries;
explicit `list` pagination supports further inspection. Selected independent
Action context suppresses that summary; a Session-only independent read does not
save a navigation mode. Refusal preserves ordinary work
context without disclosing workspace details. Inspect the resource and resolve,
retain or hand it off according to its actual state. There is no timed background
cleaner and no cleanup guarantee while the host is closed.

Core and registered-callback tests can establish state transitions, refusal,
recovery, attribution and permission requests under controlled conditions. They
do not establish installed-host permission behavior, automatic process discovery,
agent adherence or full workload capacity. Those require separate qualification;
existing installed-host evidence and unrelated historical tool counts retain
their original scope.

## Derived from

- [Semantic engineering Anchor](../../anchors/semantic-engineering.md), managed working data boundary.

## Depends on

- [Implementation boundaries](ard-001-implementation-boundaries.md).
- [Tool discovery contract](../spec/ars-013-tool-discovery.md).

## References

- [Workspace operations and examples](../../user-docs/tools.md), managed scratch/work section.

## Source files

- [Workspace manager](../../../src/workspaces.ts), [plugin integration](../../../src/plugin.ts) and [public help](../../../src/tool-help.ts). The bundled usage guide is `src/skills/loom/SKILL.md`.
