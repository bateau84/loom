---
type: API Reference
title: "Seventeen tools, optional structure"
description: "Documents Loom tools, input contracts, scopes and failure semantics."
tags: [loom, tools, api]
timestamp: 2026-12-28T00:00:00Z
---

# Seventeen tools, optional structure

Loom retains goals, context and attributed history. OpenCode owns execution,
native delegation, skills, models and permissions. A conversation needs no Action;
an Action needs no Plan. Live tool search is the syntax authority; the bundled
native `loom` guide teaches use without requiring this document to be fetched.
Use an Action when substantive work needs continuity across agents or Sessions;
use a Plan when dependencies, distinct tasks or resumption needs make structure
useful, not simply because work takes multiple steps.

| Tool | Purpose |
| --- | --- |
| `loom_agents` | Existing native roster, roles, configuration/capture diagnostics |
| `loom_action` | Create/list/update a goal, or read native Session inventory and archive status |
| `loom_trace` | Inspect permitted Session structure, child identities, tool-part metadata and exact fields; state coverage gaps |
| `loom_history` | Discover connected history, preview selected populations, inspect frozen originals; JSON, Markdown or HTML |
| `loom_insights` | Read bounded observational Action/project ledger metadata; no success-rate claims |
| `loom_objective` | Recover one source-linked objective, child-agent handbacks, runtime checks and corrective attempts |
| `loom_trends` | Compare a bounded, explicitly selected objective population over source-start and reporting windows; no causal verdict |
| `loom_tweak` | Preserve provisional fingerprinted tweak proposals and trials; never activate them |
| `loom_plan` | Read/replace optional intended work and relationships |
| `loom_dispatch` | Delegate engineering through a bound native subagent; native permissions and depth apply |
| `loom_context` | Read selection, explicitly select work or clear selection |
| `loom_record` | Concerns, results, claims, Assessment/QA, completion/reopen, questions/answers and history |
| `loom_channel` | Coordinate two top-level Sessions across directories and repositories |
| `loom_workspace` | Own scratch/work directories and linked worktrees, preserve continuation and explicitly clean up unused data |
| `loom_review` | Privately freeze, read and relate protected review mandates; unqualified recipient-specific delivery stays withheld |
| `loom_assessment` | Load an installed skill’s ASSESSMENT.md; requires the enabled caller’s assessment role |
| `loom_qa` | Load an installed skill’s QA.md; requires the enabled caller’s qa role |

Except agents, context and lenses, requests require an explicit `operation`. UPPERCASE example IDs and zero hashes are placeholders, not stored objects; replace them with returned IDs or verified references. Search the needed tool once for its callable path and contract.

Structured responses remain JSON text with `result` and optional `config_errors`.
All `loom_record` query views accept explicit `response_format:"json"`; it is
already the default except for `full_thread`. Markdown is supported only for
`full_thread`; omit `response_format` for record writes.
`loom_history` defaults to JSON and returns document text directly for explicit
`response_format:"markdown"` or `"html"`.
The Assessment/QA loaders and `loom_record` `view:full_thread` return
**Markdown by default**, because they contain readable documents or history.
Use `response_format:"json"` on those calls for the original JSON envelope,
including exact metadata and cursors. In Code Mode, JSON.parse only JSON
responses. Join multiple Markdown lens responses into one string rather than
returning an array (which Code Mode JSON-escapes), and surface each failed call.
Direct tool calls already return Markdown. Await writes before using IDs or ending the script. Sequence dependent
calls. Use `Promise.allSettled` for independent calls and inspect every outcome;
this is not an atomic multi-write transaction. Use the exact callable search path.

## Coordinate two OpenCode windows

When you know the other Session's ID, **neither window needs to join a
channel**. Use an Open Question if an answer matters to your work. Send a
direct message to report a change, such as a merged PR.

Both windows need Loom on the same machine and OS account, sharing
`XDG_STATE_HOME` (default `~/.local/state`). The working directories, Git
repositories, OpenCode processes and OpenCode databases may differ. Each
unarchived top-level Session becomes reachable during a normal model turn
with Loom. Keep both processes running. They can be idle. No Action or Plan
is required.

### Ask about a dependency

From the client repository, use the verified API Session ID in Code Mode
after tool discovery. Replace the placeholders with actual IDs.

```js
return await tools.loom.record({
  operation: "ask",
  session_id: "API_SESSION_ID",
  question: "Which revision of PR #123 should I test? Please include the merge SHA.",
  blocking: true
})
```

The API Session receives a notice with retrieval instructions. It can also
find pending questions with `{operation:"query",view:"inbox"}` and follow
`next_after` as `after`. Read the question before answering.

```js
return await tools.loom.record({operation:"query", view:"thread", question_id:"QUESTION_ID"})
```

```js
return await tools.loom.record({
  operation: "answer",
  question_id: "QUESTION_ID",
  answer: "PR #123 merged at abc1234. Test that revision."
})
```

Loom saves the answer in the asking project. The first committed answer to
a blocking question can wake the client Session once. It can then read
`view:"thread"` with the same question ID and verify the reported revision.
Nonblocking questions use the same reply path without a wake. Keep the
asker's Loom process available for cross-project thread reads and answers.
The inbox retains a preview. The peer gains no general access to the other
project's history. Include the context needed to answer in the question.

### Send a direct message

For a status update, use `tools.loom.channel` with the **other** Session's ID.
The API Session can send a PR update as follows.

```js
return await tools.loom.channel({
  operation: "send", session_id: "CLIENT_SESSION_ID", message: "PR #123 merged at abc1234."
})
```

In the client Session the notice identifies the sender. Read with
`{operation:"read",session_id:"API_SESSION_ID"}`. Reply with `operation:"send"`
using that same peer ID. Pass either `session_id` or `channel`, never both.

### Pair by name if the Session ID is unknown

Agree on a distinctive name, such as `api-prs`. Both top-level Sessions
join that name. The first join returns `waiting` immediately. The second
returns `paired` and can send the first update. Joining alone never wakes
a Session.

| Call to `tools.loom.channel` | Result |
| --- | --- |
| `{operation:"join",channel:"api-prs"}` | Returns the pair state, latest message sequence and peer Session ID when paired. The first two distinct Sessions occupy the pair. |
| `{operation:"send",channel:"api-prs",message:"PR #123 merged at abc1234"}` | Stores a message in the named channel and requests a notice. |
| `{operation:"read",channel:"api-prs",after:0}` | Reads the named channel in both directions. |
| `{operation:"close",channel:"api-prs"}` | Ends the named pair and deletes its messages for both participants. Direct messages and Open Questions remain separate. |

Names are case-sensitive, 1–64 ASCII letters, digits, dots, underscores or
hyphens, starting with a letter or digit. After a restart, rejoin named
channels from the same Session and directory.

### Delivery and retention

Each message and live peer question requires native `loom.question.deliver`
permission for the exact destination. A stored message confirms storage only.
The receiving plugin attempts to notify the peer, which can start a model
turn. Loom does not monitor GitHub or retry missed notices. Check the inbox
or read the conversation after a missed notice. Verify PR status independently.
Avoid secrets and acknowledgement loops. Other code running under the same OS
account can access the shared state.

Direct and named messages accept 1–2,000 Unicode characters with nonblank
text. Read both directions oldest first, ten at a time. Pass `next_after`
as `after` until null. `earlier_messages_expired` indicates a gap. Loom keeps
the last 100 messages per conversation, expiring after seven days without a
send or join. Open Questions use the asking project's ledger and survive
message expiry. Native transcripts and exports have their own retention.

### Native prompts on a single server

If the user has requested coordination and both Sessions are visible to one
local OpenCode 2.6.6 server, a direct prompt may be enough. Find the exact
Session with `tools.opencode.session.search({scope:"all", directory:"/absolute/path/to/api"})`
when available. Check the title and directory and resolve any ambiguity first.
Ask explicitly for a return message. For example, in Code Mode after discovery,

```js
return await tools.opencode.session.prompt({
  sessionID: "VERIFIED_API_SESSION_ID",
  queue: true,
  text: "Which PR unblocks the client? When merged, use opencode.session.prompt to reply to the originating session with the PR URL and merge SHA. Report blockers too."
})
```

Queueing lets the peer finish its current work. Omitting `queue` steers at
the next step. Delivery alone gives no answer. Native prompts carry the
origin Session ID as metadata and enter the target as user-role input.
A peer's text cannot supply human approval. See the
[OpenCode implementation](https://github.com/anomalyco/opencode/blob/bd15a6c20e7fc1af357e209f5627f184e644c40c/packages/core/src/tool/plugin/cross-session.ts#L130-L148).

## Managed scratch and work

`loom_workspace` tracks agent-created working directories in the current project.
It does not require an Action or Plan. **Scratch** is disposable data for one
operation; finish the operation and retain its required evidence before cleanup.
**Work** is resumable state, such as an implementation worktree; retain it across
sessions and restarts until the owning work is resolved and needed outputs are
preserved, or explicitly discard it with a reason. The same file type can have
either lifetime.

Use the returned workspace ID for later operations. The creating Session becomes
the initial owner and active holder. A holder records a Session using the directory;
ownership records responsibility for its eventual disposition. Releasing use does
not delete the directory. Handoff changes ownership without releasing active holders.
Caller identity comes from the actual native Session, not a supplied actor field.
The optional Action/node association is frozen from the creator's valid selection;
changing selection later does not reassign the workspace.

| Operation | Inputs beyond `operation` | Effect and permission |
| --- | --- | --- |
| `create` | `request_id`, `retention:"scratch"` or `"work"`, `purpose`; optional `kind:"directory"` or `"worktree"`, `ref` for a worktree | Create one owned resource; `kind` defaults to `directory`. `loom.workspace.create`. |
| `list` | Optional `action_id`, `owner_session_id`, `include_removed`, `after`, `limit` | Read the project registry with bounded pagination. `loom.workspace.read`. |
| `get` | `workspace_id` | Read one registered resource with bounded usage and volume information. `loom.workspace.read`. |
| `acquire` | `workspace_id` | Register the caller as an active holder. `loom.workspace.manage`. |
| `release` | `workspace_id`, `quiescent:true`; optional `note`, `holder_session_id`, `reason` | Release use after it has stopped. Releasing another holder requires the current owner and an explicit reason. `loom.workspace.manage`. |
| `retain` | `workspace_id`, `reason`; optional UTC `review_after` | Owner promotes scratch to work or renews its retention reason, keeping the same path. `loom.workspace.manage`. |
| `handoff` | `workspace_id`, `owner_session_id`, `reason` | Transfer ownership to a verified Session in the same project. Active holders remain. `loom.workspace.manage`. |
| `remove` | `workspace_id`, `quiescent:true`, `disposition`; optional `discard_generated` | Owner removes only an unused resource after identity and preservation checks. `loom.workspace.remove`. |
| `reconcile` | `workspace_id` | Inspect an interrupted filesystem transition and record recoverable state without destructive cleanup. `loom.workspace.manage`. |

The four permissions are independent. Read or manage permission does not grant
removal, and a tool's presence in discovery grants none of them. Native checks
apply to the actual caller and affected resources. Never replace a rejected or
failed managed operation with raw filesystem deletion.

For `create`, `get` and single-resource mutations, the response's `result` is the
workspace itself: `id`, `path`, `kind`, `retention`, `storage_class`, `state`,
`purpose`, `owner_session_id`, `created_by`, `holders`, optional `focus`, timestamps,
`revision` and `last_record_id`, with recovery details when applicable. Keep `id`
for later `workspace_id` inputs. `list` returns `result.items` and `next_after`;
pass a non-null `next_after` as `after`. Its default limit is 20, maximum 50;
removed entries are omitted unless `include_removed:true`. Pages read the live
registry, not a frozen historical population.

`get` also returns `usage.status` (`measured`, `partial`, `unavailable` or `removed`),
with `apparent_bytes`, `allocated_bytes`, `entries` and a reason when applicable.
Inspection is capped at `max_entries:10000`. When readable, `volume` reports
`free_bytes` (or `null` if not safely representable), `filesystem_type`,
`is_memory_filesystem` and `exhausted`. This is live bounded measurement, not an
atomic snapshot or quota: symlink targets and nested mounts are excluded, shared
or hard-linked blocks can be counted more than once, and free space can change
immediately. `list` deliberately does not measure usage; use `get` for a selected
resource.

### Create, continue and release

For an isolated test checkout, supply a stable request identifier for that one
allocation and a verified revision:

```json
{"operation":"create","request_id":"targeted-check-1","retention":"scratch","kind":"worktree","purpose":"Run the targeted regression and retain its result.","ref":"VERIFIED_COMMIT"}
```

Reuse the same request identifier only for the same allocation request; a
conflicting request or creation-time work association is rejected. Retrying a
removed allocation returns its record instead of recreating it. Worktrees are
detached at the verified `ref`, defaulting to `HEAD`; branch creation remains a
separate authorized Git operation. Native workspace-create permission admits the
local checkout, including configured Git filters; repository hooks are disabled.
For resumable implementation, choose `work` at
creation. Keep its workspace ID and continuing owner in the existing handoff.
The next authorized Session acquires use before working. If a disposable probe
turns into continuing work, call `retain` before releasing it; the path remains
stable even when its retention changes.

An authorized Session can explicitly take or transfer accountability through
`handoff` to a verified same-project Session; historical owner identity alone does
not grant that permission. `review_after` on `retain` is an ISO UTC timestamp for
review, never an expiry or deletion deadline.

Stop commands and other users that depend on the directory, preserve the needed
result, then release your use:

```json
{"operation":"release","workspace_id":"WORKSPACE_ID","quiescent":true,"note":"The test exited and its evidence is retained in the existing result record."}
```

`quiescent:true` is the caller's attestation that the named use has stopped, not
proof that Loom enumerated every process. A holder may remain after a crash.
The current owner may release that holder only after establishing quiescence and
supplying its Session ID and a reason. A closed or idle Session alone is not such
evidence.

### Remove with an explicit disposition

Removal requires no remaining holders and an explicit account of the contents:

```json
{"operation":"remove","workspace_id":"WORKSPACE_ID","quiescent":true,"disposition":{"kind":"discard","reason":"Disposable test inputs and generated output; the required result is retained."}}
```

Use `disposition:{"kind":"preserved","reason":"...","refs":["ACTUAL_REFERENCE"]}`
when needed outputs were saved elsewhere. References are caller-reported pointers
unless a particular check verifies them; they do not establish durable publication
by themselves. Use `discard` with a truthful reason when the owner intentionally
abandons the contents. Do not invent artifact references to make abandoned work
look preserved. Git preservation checks still apply; neither disposition is a
blanket force-removal flag.

For scratch worktrees, `discard_generated` names explicit relative untracked or
ignored generated paths accepted by the tool's cleanup checks. It is not a
recursive wildcard, an arbitrary absolute path, or permission to erase source
changes. Worktree cleanup checks tracked changes and preserving references for
HEAD/reflog commits, then uses Git-aware removal without force. A local preserving
reference is not evidence of publication elsewhere. Changed identity, active use,
an unsafe path or unpreserved Git state blocks removal and remains inspectable.

### Storage, reminders and recovery

The configured root is `AGENT_WORKSPACE_ROOT`, otherwise
`${XDG_DATA_HOME:-$HOME/.local/share}/agent-workspaces`. It must be absolute and
canonical without symlink components. Creation rejects known tmpfs/ramfs roots;
it also rejects reported exhaustion of available blocks or inodes. Choose a disk
with capacity appropriate for the workload. There is no silent
`/tmp` fallback, global `TMPDIR` change, capacity reservation or disk quota guarantee.
Paths use `<root>/<initial scratch|work>/<project scope>/<UUID>`. Promotion changes
`retention` while `storage_class` and the path stay fixed; never clean up by deleting
an entire category directory. The registry's current retention governs lifecycle.
The registry and its lifecycle observations share the current project's SQLite
ledger. Directories created outside this capability are not automatically adopted.

Plan completion responses request cleanup inspection without adding a completion
gate. The next configured primary context includes a small current registry summary
when native workspace read permission allows; a selected independent Action context
suppresses it. A Session-only independent read does not save a navigation mode.
The summary considers at most 50 verified direct children and returns up to three
entries; use explicit `list` pagination for continuation. Completion and dispatch
responses carry only a generic inspection request.
Read refusal preserves normal work context without workspace details. Loom does not
delete on idle, Session end, Action labels or a review date, and it runs no timed
cleanup daemon or cleanup while the host is closed. Use `get` and `reconcile` after
interruption; reconcile does not delete files, infer holder release or resurrect a
removed resource. Interrupted creation/removal needs a durable completion receipt
and matching current postconditions. A directory or Git registration existing is
not proof that checkout finished; a missing directory is not proof that Loom
removed it. Partial effects and absence without a receipt stay in `attention`
with their unresolved operation, including a crash before receipt recording.
Investigate that uncertainty; a fresh removal request cannot certify a moved or
otherwise missing resource as cleaned up. Retained data remains visible with its owner, reason and next
review information. Lifecycle observations have `phase:"workspace-lifecycle"` and
an exact `last_record_id`; they remain in the ledger after the directory is removed.

The [workspace architecture](../architecture/design/ard-020-managed-workspaces.md)
explains identity, ownership and recovery boundaries. Installed-host permission
behavior and agent lifecycle compliance need their own qualification; local core
and registered-callback checks do not establish either.

## Progressive engineering history

Start with one known Action, Session or objective, without enumerating child Sessions:

```json
{"operation":"read","action_id":"ACTION_ID"}
```

```json
{"operation":"read","session_id":"SESSION_ID"}
```

```json
{"operation":"read","objective_id":"OBJECTIVE_ID"}
```

To find older work outside the initial overview, use question terms and known
categories. Selectors run over the eligible authorized scope before paging:

```json
{"operation":"read","action_id":"ACTION_ID","match":"timeout","record_kinds":["concern","assessment"]}
```

`match` is a literal ASCII-case-insensitive substring (1–200 characters), not a
wildcard or semantic search. Optional `verdict`, `source_session_id`, `node_id`,
`plan_revision` and `has_gaps` selectors combine with AND. `plan_revision` matches
established WorkRefs only; fingerprints cannot establish a report's exact Plan
revision. `has_gaps:true` includes recorded capture and work-scope gaps and
starts without a paired finish in the authorized scope at the cutoff.
A call may still be running. Omit `through` on a fresh read to see a later finish.

After finding a relevant record, submit its complete `trajectory` request unchanged to `loom_history`. It follows explicit objective, review and original
evidence relationships even when related records use different words. The query
replaces the discovery text with the exact seed while retaining scope, page size
and source boundaries. The equivalent new request is:

```json
{"operation":"read","action_id":"ACTION_ID","record_id":"RECORD_ID","related":true}
```

Submit a returned branch/record `expand` or connection group `details` request unchanged to `loom_history` to inspect that group. Historical Plan revisions have actionable
ancestor containers; Sessions contain observed message groups or explicitly
analytical chronology. Related branches can share a captured subject fingerprint
without asserting the same revision or invocation.

Use `navigation.next_records`, `next_branches`, `next_connections` or
`next_relationships` unchanged for continuation. These complete requests include operation, scope, selectors,
seed, `through`, `owner_boundary`, `owner_version` and limit. The separate owner
bounds exclude later objective/review appends; a changed relationship view fails
instead of silently restarting. New work appears on a fresh read;
these bounds are not frozen retrospective membership. `record_id` retrieves that
record with branch context. Exact original references contain the separately
authorized `loom_record` query. Focused reads omit unrelated global branches and
the current intended Plan; coverage distinguishes scoped totals, matches and
omissions.

The shared `connections` groups preserve attributed ObjectiveIndex links and
applicable requester-owned review mandates. Requested members/rechecks remain
separate from observed/retrieved/cited/claimed-inspected scope and declared
outcomes. Candidate, rejected and superseding interpretations retain their
original sources. A scoped pass is not full release acceptance. Other Sessions'
private review manifests and Evaluator preparations are not disclosed or counted.
Optional typed associations use the existing `loom_objective link` operation:
`relation` is supports, contradicts, addresses, assesses, supersedes or contests,
with an earlier distinct ledger source selected by `related_sequence`.
`link-correction` still confirms/rejects an objective association only. These are
authored interpretations, not native dispatch provenance or proof of causation.

See [connected trajectory contracts and boundaries](../architecture/design/ard-009-learning-connected-trajectories.md).

The JSON, Markdown and HTML dashboard share identifiers, relationships and
coverage. The dashboard expands included content with native disclosure controls;
deeper requests are shown as copyable tool inputs. It has no network requests,
automatic refresh, default file write or separate persistence. An explicit save
uses the host's authorized file writer.

The requested scope and every contributing Session require native discovery,
inspection and disclosure permission for `engineering-history`. Every format is
bounded and passes the final assertion on its exact returned bytes. A denied
contributor withholds the entire view, including a contributor excluded by the
selection filters. A reference grants neither original-source
access nor delivery to another recipient.

Counts cover recorded Loom activity. Completion and passing assessments remain
authored claims; verified outcomes and native dispatch totals remain unknown.
Current intended Plans are distinct from exact historical WorkRef branches.
Session views do not expand linked Action or Plan content. Native messages,
protected review/objective relations, and frozen retrospective populations have
their existing independent owners. See [the shared contract and remaining
boundaries](../architecture/design/ard-008-learning-engineering-history.md).


### Controlled retained semantic history (draft local profile)

When the existing history tool actually advertises semantic operations in a qualified controlled profile, ask a natural engineering question with `operation: discover` and `question`. No formal work or contributing record IDs are required. Retained authored meaning, challenge, correction and reported verification are attributed; do not infer current applicability or independent verification. Use returned `navigation[].input` unchanged with `loom.history` (do not transplant a handle into recording or a different Session). Exact fragments are canonical JSON of the encoding/value mapping; concatenate in UTF-16 offset order and verify the complete UTF-8 SHA-256 and owner revision. `response_format: markdown` retains the technical envelope. The normal production route remains dormant; unavailable views are not permission to fetch raw files or retry old readers. External owner association and some standalone reference paths are not yet implemented in T05.

In the E03 controlled evaluation profile, discovery was bounded and could miss differently worded material. The E03-observed insufficient result did not reliably distinguish no selection from selected but insufficient material. In the subsequent controlled candidate, a completed search with no selection returns an insufficient result with a null view and a no-selection limitation; selected material without an adequate basis can instead be returned in an insufficient view. Neither establishes that relevant history is absent. An attributed `does-not-apply` standing alone is not a positive decision basis or a global veto on other evidence; its subject and conditions remain important, and a bare question does not establish that the exclusion applies to the requested incident. Use explicit alternative terminology or an independently known permitted exact subject where useful. Treat available material as evidence to consider, not a verified answer. The temporal request mode is not a statement that earlier evidence applies now; inspect the actual subject, revision and verification scope. Invalidated actions require a fresh safe question or an independently known authorized reference. Generic unavailable is not evidence of denial, absence or a particular internal cause. If overlapping inspections were requested, a separately initiated sequential read may help, but do not automatically repeat a refusal or circumvent authorization.

History-view access and independently addressable exact-record access are separate grants. Withdrawing one does not implicitly withdraw the other; to withdraw all applicable new access, the operator must govern the corresponding resources through the permission owner. Dependency and recipient checks still apply. Previously authorized retained copies are not recalled by invalidating a Loom action. These are existing authority/coverage constraints, not an authorization expansion or a claim that the next-iteration interface refinements have already shipped.

## Source-linked whole-objective history

`loom_objective` is an optional, authored reconstruction index in separate `learning.sqlite`. An Action is not an objective and may contain several goals or no authored goal. `find` requires exact `source_type` and `source_id`; it is not a label or text search. For an original discovered through history, use `source_type:"ledger-record"` and its `source.record_id`. Native identities also need the original Session and, for calls, message ID. `list` browses labels when no source is known. Empty results mean no indexed association, not missing engineering history. Several objectives may share a source; inspect candidate `read` results before choosing. Returned `navigation.next` requests retain the exact selectors/cursors.

`create` is a write: source_type/source_id plus label, with distinct unit_key values for distinct goals sharing an anchor. Use it only within authorization to author that reconstruction. It returns **result.id**, not result.objective_id. Link related originals only with supported phases, assessments and qualifications. Later relationship corrections append history, never erase prior claims. Foreign native Session evidence requires an authorized export. Original source, link author, confidence, authored verdict and missing coverage stay separate. See [the evidence contract](learning-experiments.md).

### From discovery to a frozen population

Start with `history read+match`, then inspect selected `source.query` originals. Resolve their objective via exact-source `find`, or author one only when authorized. Follow `trajectory` for connected work. A missing objective does not block historical investigation; it does block objective population preparation.

Preview with history input `{"operation":"preview-population","selection":{"objective_id":"OBJECTIVE_ID","question":"What corrected this failure and what remains unverified?"},"limit":20}`. Put objective/question inside selection. Omit boundaries initially: live history and retrospective preview have different owner versions. Do not transplant history pins into preview. Follow only preview-returned navigation/selection for subsequent pages.

Review the complete selected membership, exclusions, qualifications and gaps through `navigation.next`; ordinary discovery need not exhaust every branch. Preview remains read-only with population_id:null. Obtain approval for that exact selection, or apply existing authorization, then pass **the returned preview.freeze request unchanged** to `loom_review`. Changed scope needs a new preview. Approval is not an extra field or new operation.

Freeze returns population_id and manifest_sha256. Follow frozen navigation and pass a member's `inspect` request unchanged to history. That read resolves the exact version through its owner or reports missing/changed/unsupported. Use `source_offset`/`source_limit` or follow `navigation.next` unchanged for fragmented originals, concatenate `content_json` in order and verify the frozen SHA-256 before parsing. JSON, Markdown and HTML share coverage and identity. Preparation-source continuation uses the population manifest hash, not the preparation hash. Missing or reference-only sources require a fresh preview/freeze when available; do not retrofit a frozen population. A pointer or hash does not establish inspected content. Ledger-only populations can be investigated across authorized Sessions; those containing private reviews remain requester-only. Neither freeze nor inspection grants source release, Evaluator execution or proof of genuine reasoning. See [frozen population contracts](../architecture/design/ard-010-learning-retrospective-populations.md).

## Read-only longitudinal comparisons

`loom_trends` reads the optional source-linked objective index, not individual bounded `loom_insights` ledger pages. Supply explicit `since_at`, `until_at` (exclusive), `as_of_at`, population mode, and optional grouping/filter. Totals are computed across a frozen high-water-mark objective population on **every** page; `next_cursor` pages original objective IDs without reselecting members during concurrent appends. Unknown outcomes and undated starts remain visible. Counts represent authored judgments with original source IDs, not independently verified task success. Same-source failures are identified as correlated evidence, not independent incidents. Work type, model/provider, host/tool revision, observer/rubric and actual instruction exposure must not be inferred from today’s files or current defaults. See [longitudinal comparison details](learning-experiments.md).

## Evaluator admission assessment

After [durable preparation](learning-stage4-preparation.md), call `loom_insights` with `operation:"evaluation-admission"` and its exact `batch_id`, `request_id`, `manifest_sha256`, and initial `issue.attempt.attempt_id` as `attempt_id`. This read validates the complete existing source population and current canonical issue under the calling Session's native read permissions. It reports capability-specific blockers, consumed or uncertain issue state, and recovery limits. Caller-supplied authority, recipient, account, reservation and retry fields are rejected.

The result is an assessment, with no effect permit or budget reservation. A local issue ID is not a native effect receipt; null accounting does not establish zero spending or permit release of uncertain budget. Capture-off remains inspectable under existing read authority. See the [admission contract and remaining execution obligations](../architecture/spec/ars-005-learning-stage4-admission.md).

The [restricted execution consumer](../architecture/design/ard-012-learning-restricted-execution.md) is an internal owner integration with no production authority adapter. It adds no public execution operation or grant-bearing tool arguments. Genuine execution requires the separately qualified native/account boundary and operator scope described in that document.

## Assessment and QA lenses

At review start, query `loom_history` with `operation:"skill-loads"` for each
known producer Session. Check `reader_capture` for the current host's ability
to issue new receipts. Check `skill_gaps` for bounded producer evidence at
the page cutoff. Choose the relevant recorded skills and any additional
domains the work calls for. Pass each exact skill ID to the role’s loader,
for example `{"skill":"software-engineering"}`. The caller needs the corresponding
role in `.loom.yaml`. Native skill allow/ask/deny still applies.
The loaders return full Markdown companion content, source path and hash, or an
explicit missing-companion message. Set `response_format:"json"` to obtain the
structured result instead. They need no Action or Plan and do not record verdicts
or dispatch work. See [companion configuration and limits](review-companions.md).

For automated availability checks request `response_format:"json"` and use
`result.available`. An error is not a missing file. A valid lens may contain
the word “unavailable”. Empty skill history cannot establish that no skill was used.

## Recover or define work

Discover the actual roster with `loom_agents {}`; role names are not guaranteed IDs.
The response includes `result.role_descriptions`, a map from role IDs to descriptions
declared in `.loom.yaml` (only where a description was set). Match keys against
`result.agents[].roles` and check `available` and `enabled` before native delegation.
The map can include roles no agent currently has. Descriptions guide selection;
they do not automatically assign work or grant permissions.
For existing work use its actual Action ID rather than creating a duplicate.
For a new persistent goal:

```json
{"operation":"create","title":"Explain a setting","goal":"Produce a source-backed explanation with limitations."}
```

Action creation selects it. `list` uses `offset`/`next_offset` (50 per page).
Updates require the Action's current `expected_revision`, not a Plan revision.
State labels active/paused/completed/cancelled do not stop execution or certify success.

With OpenCode 2.1.1, use the same tool to browse **read-only native Sessions**:

`{"operation":"sessions","action_id":"ACTION_ID","limit":20}`

The optional Action ID filters for a current Session selection, authored
Action ledger activity or a saved Plan revision; omit it to list local native Sessions without an Action
filter. The result contains `sessions`, `scanned`, `matched`, and
`next_cursor`. Follow the opaque `next_cursor` with `cursor` until null,
including when a filtered page is empty. An optional `archived:true/false`
filters OpenCode's native archive state. Each entry may contain `selection`,
`has_recorded_activity`, and `archived`. This page is bounded (1–50, default 20),
location-scoped and **does not** retrieve other processes, dispatch work,
archive/unarchive Sessions, prove execution, or change Loom selection.

Read the optional Plan:

```json
{"operation":"read","action_id":"ACTION_ID"}
```

To save, pass `operation:save`, `action_id`, current Plan `expected_revision`
(0 only before first save) and the **complete** `nodes` list. Preserve stable IDs.
Nodes require `id`, `kind`, `title`; kinds are phase/wave/task/subtask. Optional
fields: `outcome`, `criteria`, `context`, `depends_on`, `parent`, `agent`, `roles`,
`skills`. At most 300 nodes; cycles/invalid references fail. Siblings do not
implicitly depend on each other. Plan saves do not dispatch, load skills, enforce
order or complete work. Reread/reconcile stale revisions, never guess a replacement.

When General delegates planning for an existing Action, include its `action_id`.
The planning agent selects it with `loom_context`, reads the existing Plan,
saves the complete revision through `loom_plan`, and leads its human handback
with the next outcome and proof strategy, followed by the Action ID,
saved revision and node IDs. General reads that revision to verify it before
delegating planned work. A chat response or `docs/plan/` document can be a
proposal or supplement, not a saved Loom Plan. Without an Action ID, a
proposal can remain in chat; do not invent an Action to store it. Failed saves
must be reported, not presented as completed planning.

A saved revision includes `saved_by: {session_id, agent}` from the native
caller; older revisions can omit it. `loom_action sessions` can discover
that Session from its Plan write, even after it clears selection. This is
traceability, not proof that the plan was reviewed or executed.

For substantial product work, professional planning guidance can organize the
Plan around milestones without changing Loom's schema. A milestone is a
checkpoint for a meaningful outcome, represented on an ordinary phase or task.
Use the existing fields, for example:

| Field | Example for a local export tool |
| --- | --- |
| `title` | Export and inspect one complete report |
| `outcome` | The operator can create a report and inspect its completed output. |
| `criteria` | Run the real export command from accepted input, read its output, and verify that failure never reports success. |
| `context` | Advances the Action goal of reliable local reporting; this increment covers one format, with later formats still planned. |

Here `criteria` is stored as a list of strings. Phases can group work toward a
milestone; waves arrange execution and do not themselves establish product
progress. A single task may carry a small outcome without either grouping.
Keep required technical prerequisites and accepted guarantees in the plan.
After a demonstration, record evidence, limits and learning in existing result
or review records, then revise affected remaining work. Explain current
capability and the next demonstration before listing IDs. Completion remains
agent-reported: completing tasks does not complete or accept their milestone,
parent or Action, and a milestone does not certify the whole product.

Select work through `loom_context`:

```json
{"action_id":"ACTION_ID","node_id":"TASK_ID"}
```

Retain `result.work_ref` before working. A native delegate receives IDs, goal,
constraints, useful record IDs and the original reference, then selects its own
work. It does not inherit the parent's selection. `{}` reads current selection;
`{"clear":true}` clears it. Selection is attribution, not permission to execute.

For a fresh independent review with no Action, `loom_context`
`{"mode":"independent"}` returns `selected:null`, `history_withheld:true`
and no inherited Loom history. It creates no Action and saves no selection:
there is no Action history to inject. It cannot erase earlier native messages
or prevent explicit history queries. When an Action exists, select it with
`mode:"independent"` to persist a withheld-history view for that work.

Successful context reads survive selection-save failure with separate
`selection.status:save-failed` diagnostics and `persisted` (saved reference,
null, or `unknown` with read error). Later injection follows persisted selection,
not the unsaved request. Failed clear still throws. Removed tasks return recovery
choices; do not guess a replacement from its title. Explicit Plan/history reads
do not change selection. Context is sampled, not complete.

## Read before relying on a conclusion

Use explicit Action plus exact record ID, with no node filter, for a dependency:

```json
{"operation":"query","action_id":"ACTION_ID","record_id":"RECORD_ID"}
```

A record ID alone can inherit the selected task and miss a dependency. Ledger
pages default to 30, max 50; follow `next_after` as `after`. Statements over 600
characters are previews; exact record reads return full stored records within
read limits. `session_only:true` on a ledger query reads the caller's Session,
including records that may also be Action-scoped. On `add`, it instead forces
Session scope for any record kind. Neither use accepts Action/node IDs.
Empty filtered results are not absence proof. `contract_match:null` means unknown;
a matching contract is not code freshness or independent validation.

`add` accepts Action/node or selection, `kind:result|claim|concern|assessment|qa` and
`statement`; Assessment/QA require `verdict:pass|fail|inconclusive`. All five
kinds can also be recorded without an Action, under the actual calling Session:

`{"operation":"add","kind":"qa","verdict":"pass","statement":"Checked the changed behavior and stated its limits."}`

When an Action is selected but the record must remain separate, add
`"session_only":true`. It does not change the saved selection. Session-only
records have no Action contract fingerprint and cannot be pinned as Action
handoff results. Session-only review verdicts are not Action-wide verdicts.
Action records may link same-Action host observations in `evidence_ids`;
Session-only records may link only unscoped host observations from the **same**
Session. `artifact_refs` are unverified pointers. Read your Session-scoped
records with `loom_record {"operation":"query","session_only":true}` or the
explicit Session `full_thread` view. Record actual checks, sources and limits.
No raw tool bodies are captured, and explicit text is not redacted: never
record credentials.

### Concerns and follow-up

Every agent records its own task-related concerns, not only handoffs:

```json
{"operation":"add","action_id":"ACTION_ID","node_id":"TASK_ID","kind":"concern","statement":"Suspected incompatibility; no reproduction yet. Outside this task, not resolved."}
```

Without an Action, concerns are stored under the calling Session. An Action
or task association is optional; concerns need no verdict. State suspected versus confirmed with supporting checks or
unknowns. Documented, outside-task and handed-off do not mean resolved. General
routes blockers through existing native coordination; critic consolidates
patterns with source Action and record IDs, or Session and record IDs for
Session-scoped concerns. Read a known Session record with `source_session_id`
and `record_id`, subject to native evidence permissions. Use `loom_history` for
selective discovery; use `full_thread` only when complete stored history is needed.
Discover actual roster IDs; built-in coordination/qa guidance carries those
responsibilities respectively, without creating or renaming agents.

For example, a later assessment can state `Suspected pattern: Action ACTION_ID
record CONCERN_ID; confirmed mismatch: Action ACTION_ID record OTHER_ID. Neither
resolved by consolidation.` Retrieve each source using the exact query above
(`action_id` plus `record_id`, no `node_id`), even while another task is selected.
Concern IDs are not valid `evidence_ids`. Follow-up appends commentary; it never
replaces the original text or origin. Context may omit or excerpt concerns under
ordinary limits; paged Action/Session full history includes eligible concerns.
Ordinary `add` has no concern lifecycle or structured follow-up field. Optional
`loom_objective link` relationships can connect original records for history
trajectories; they remain attributed interpretations, not verified resolution.
There is no automatic escalation or gate. See
[preserving operational follow-up](handoffs.md)
for the Architect, Coder and Reviewer example and current discovery limits.

## Questions without assignment machinery

Investigate uncertain facts within your responsibility; uncertainty alone is
not an OQ. Before committing to a choice outside your authority that changes
the goal, scope, promised behavior or accepted risk, ask the owner rather than
silently deciding or treating a recorded assumption as authorization. Route
scope to the dispatcher, specialist judgment to a role/agent, and intent or
approval to the user. Continue independent work where safe. An answer is not
necessarily approval or resolution.

The following example is explicitly legacy/manual and does not contact its
recipient. For routed questions use `recipient` as described immediately below.

```json
{"operation":"ask","question":"Does the finding cover empty input?","to_agent":"research","blocking":true,"context":"The cited source is ambiguous.","context_attachments":["SOURCE_REFERENCE"],"reference":{"action_id":"ACTION_ID","kind":"task","id":"TASK_ID"}}
```

Required: `question`, explicit Boolean `blocking`, and exactly one of
`recipient`, explicit destination `session_id`, or `to_agent` (legacy/manual).
An explicit `session_id` names a verified native peer in this location or a
reachable top-level Session in [another project](#coordinate-two-opencode-windows).
The asking project's ledger owns the question and any Action association.
The recipient is one of
`{kind:"agent",id:"AGENT_ID"}`, `{kind:"role",id:"ROLE_ID"}`,
`{kind:"dispatcher"}`, `{kind:"user"}`. Optional `context`,
`context_attachments`, `reference`. Without reference, selection supplies
association; without either, it belongs only to the asking Session. Optional
`action_id` overrides the selected Action association (but not the calling
author), and cannot be combined with `reference`. Explicit Action/node
references are validated, never silently changed.

On OpenCode 2.2.0, a question directed to a single eligible agent/role from a
primary Session invokes OpenCode's native subagent tool with built-in
permission and depth checks; a prompt hook binds the verified child before
native admission. Blocking direct OQs run as native foreground subagents
and return one tool result, without another Loom answer notice.
Nonblocking direct OQs use native background completion to wake later.
A question from a child is relayed to its dispatching Session. When addressed
to the dispatcher, it must answer directly, even if it consults a specialist;
it must not bind that specialist. A forwarded agent/role question requires
native delegation followed by `loom_record` with
`operation:"bind-respondent"`, `question_id`, and the verified child
`respondent_session_id`. Only that child Session can answer, not a sibling.
A user-targeted question from a child reaches the parent for user interaction;
the parent asks the user and cites the actual decision. A primary agent must
ask the user itself through the native interface. Unavailable or ambiguous role
assignments are not auto-dispatched.
This guidance applies only when a child blocking agent/role ask was routed
through its parent and returns `dispatch.reason:"target-not-local"`: no send was
attempted, and the saved ID cannot be bound or answered. Include the actual
question, needed decision and blocked work in the normal native parent handback;
the parent may arrange consultation. A typed answer requires a fresh successfully
routed question. Explicit `session_id` peer asks keep the peer as authorized
respondent and do not use this rule. `outcome-unknown` means an attempted native
operation may have had effects; do not blindly retry it.
When guarded model routing is enabled but the native host is unqualified,
Loom records questions requiring native contact without dispatch
(`dispatch.reason:"model-routing-host-unqualified"`). This avoids
creating children that cannot run a verified model. A primary Session
can still ask the user directly. There is no automatic replay after
a model-routing upgrade.
Explicit `session_id` questions use the same typed answer checks and native
synthetic notice facility as parent-addressed questions, but target the
verified peer Session, including unrelated root Sessions. Native delivery
is best effort: `dispatch.status:admission-observed` does not prove consumption.
The recipient can use `loom_record operation=query view=inbox` to discover
pending questions later without selecting an Action; this is scoped to the
actual calling Session and spans both Action and Session-only questions.
`question_state` (open/answered/all), `after`, `limit` and `next_after`
support bounded traversal. The inbox does not accept a foreign Session ID.

Legacy `to_agent` is still stored with no native contact. For automatic native routing instead, replace `to_agent`
with `recipient:{"kind":"role","id":"research"}` after discovering an eligible
role through `loom_agents`.

`dispatch.status:"admission-observed"` means native delegation was acknowledged,
not OQ resolution. `native_status` distinguishes running/completed work;
it does not verify correctness. Known pre-creation depth/permission denials
return `not-attempted` with a bounded `diagnostic`. Uncertain effects
remain `outcome-unknown`; no automatic retry. Blocking selects foreground
direct delegation, not an approval gate.

```json
{"operation":"answer","question_id":"QUESTION_ID","answer":"Empty input is excluded; see the source limits.","context_attachments":["SOURCE_REFERENCE"]}
```

Text answers require `question_id`, `answer`; optional `context_attachments`.
For a structured `answer_type:"multi-choice"` ask, supply immutable
`choices:[{id,answer},...]` and a typed `recipient` or verified `session_id`.
Legacy `to_agent` is text-only. Reply with `question_id` and `choice_id`, plus an
optional `reason`; or `status:"cannot-select"` and a required `reason` instead.
Do not also submit `answer`. Omitted answer type remains text. See the
[structured contract](../architecture/spec/ars-012-structured-questions.md) for validation, bounds, examples
and unchanged authority/continuation semantics. Actual
author/Session derive from the caller. Typed direct questions enforce the bound native child Session and agent;
forwarded specialist questions require the dispatcher's exact binding
and the native child relationship. Legacy questions preserve their previous behavior. An agent
relaying a user decision must include the real user source; identity checks alone
do not verify it. Association is inherited from the question,
even if nullable or its node was removed; answering does not select the asker's
work. Both canonical attachment fields are string-reference arrays. `attachments`
is never an alias, alone or alongside the canonical field. Old statement,
respondent, background and artifact_refs are not ask/answer inputs.

Only the FIRST committed blocking legacy v1, forwarded typed v2 or explicitly
Session-addressed v2 answer qualifies for one best-effort Loom resume of the original asker. Direct typed
OQs do not send a Loom answer notice: foreground native execution owns blocking
continuation, background native completion owns nonblocking wake-up.
Later/nonblocking answers do not submit Loom resume input. No retries, eligibility
transfer, recovery replay or startup/read reconstruction exists; crash after
commit can permanently lose liveness. Missing/moved/inaccessible targets fail
visibly without retargeting; current native agent/model/permissions stay unchanged.
Target check is not an atomic lease. The 5000ms deadline bounds waiting, not
cancellation of started native I/O. Admission is not consumption or completion.
An eligible response's `resume` and separate SYSTEM annotation qualify the outcome;
annotation failure cannot erase the answer or undo I/O. Never repeat an answer
to try delivery. Read [full outcome details](../architecture/design/ard-003-collaboration.md) (section **One-shot first-answer resume**).

## Query views and complete history

| View | Scope / continuation |
| --- | --- |
| `ledger` (default) | Explicit Action/node or selection, otherwise caller Session; `after`/`next_after` |
| `progress` | Action/node or selection; `offset`/`next_offset` |
| `questions` | Explicit/selected Action, optional explicit node/respondent, question_state open/answered/all; `after`/`next_after`; does not inherit task filter |
| `thread` | Required question_id; optional matching action_id; full question plus paged answers; `after`/`next_after`; no selection required |
| `full_thread` | Explicit Action/node OR Session; `cursor`/`next_cursor`; no selection fallback |

Views other than ledger default to 20, max 50. Prefer `loom_history` when
investigating unfamiliar work, and direct record IDs when known. For deliberately
complete stored relational history:

```json
{"operation":"query","view":"full_thread","action_id":"ACTION_ID","node_id":"TASK_ID","limit":20}
```

Or use `session_id` instead of Action/node. The default response is Markdown
with the exact scope and `next_cursor` at the top. Set
`response_format:"json"` to get `result.format:loom-full-thread/v1`,
`scope`, escaped `markdown` and `next_cursor` as structured fields.
Follow `next_cursor` as `cursor` with
the same explicit scope until null. Do not combine scopes or pass ledger-only
after/session_only/record_id options. It reads the authorized local Loom Store,
not native Session bodies or cross-project databases. Session membership is
authored records/direct question-answer relations including later answers, not
notice destination, admission, assignments or agent-name equality.

Records are deduplicated, sequence-ordered and include full stored content, true
authors/Sessions/times, IDs, links, verdicts, attachment/evidence references,
observation metadata and historical Plan/work_ref qualifications. No recursive
evidence expansion or fabricated raw bodies. Oversized records have labelled
parts with repeated identity; only the final part advances the record. A short
page may still be incomplete. Cursors are scope/location/version-bound, not
perpetual or a frozen concurrent snapshot. Corrupt/unsupported data fails without
advancing; read limits remain. General assignment/delivery operations AND views
are retired; old records remain readable and inert, not current consent.

## Complete and reopen honestly

`complete` takes a truthful `statement` and the exact original retained `work_ref`,
not a fresh reference fetched to relabel old work. Optional `artifact_refs` are
unverified. All node kinds use it; no parent/Action completes automatically.
Original `work_goal`, revisions and qualifications stay in history. Progress is
open/reported-complete/needs-reconfirmation/validity-unknown, not independent
acceptance. `reopen` appends a reason for explicit/selected node; history is not
erased and native side effects are not undone. An answer is a response, not
resolution/approval/permission. Use external professional/review skills natively.

See [operating limits](operating-policy.md), [read consistency](../architecture/spec/ars-010-read-consistency.md)
and [manual stopped-writers backup/restore](manual-backup-restore.md). No read view
promises unlimited readable history or automatic storage repair.
