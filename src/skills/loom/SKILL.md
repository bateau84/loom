# Loom usage guide

## Keep Loom optional

A conversation needs no Action. An Action needs no Plan. OpenCode owns Sessions, execution, delegation, skills, models and permissions. Loom retains intent/history and manages registered working directories; an optional Linux resource pool coordinates intensive shell workloads. Roles restrict companion loaders.

## Choose the shortest route

| Need | Tool and operation |
| --- | --- |
| Known record ID | `loom_record query`. |
| Unfamiliar history | `loom_history read`. |
| Connected attempts/fixes | History `trajectory` / `source.query`. |
| Objective identity | `loom_objective find` / `list`. |
| Retrospective membership | History `preview-population`, review `freeze-population`. |
| Native evidence | `loom_trace` timeline/children/parts/source. |
| Goals / Session inventory | `loom_action`. |
| Intended work / selection | `loom_plan` / `loom_context`. |
| Findings, pending work, OQs | `loom_record`. |
| Intensive shell work when enabled | `loom_resource reserve` with `capacity: "auto"` or explicit CPU and memory. Wait for `granted`, use ordinary shell calls, then `release`. |
| Scratch / resumable work | `loom_workspace`. |
| Protected review mandate | `loom_review`; no execution grant. |
| Evaluations / blockers | `loom_insights`; deterministic, no genuine reasoning. |
| Compare / propose | `loom_trends` / `loom_tweak`; no causal proof or activation. |
| Roster / review lenses | `loom_agents` / `loom_assessment` / `loom_qa`. |

Discover syntax; use verified IDs/hashes and unchanged returned requests. Except agents/context/lenses, supply `operation`.

### Code Mode

Use discovered paths. Parse JSON result/config_errors once. `response_format:json` is query-only. Assessment/QA and full_thread default to Markdown; history supports Markdown/HTML.

Use `Date.now()`, not `performance.now()` or Node globals. `text.length` is UTF-16 units; bytes do not establish token savings.

Await writes before IDs. Use `Promise.allSettled` and inspect outcomes; sequence dependent calls.

## Start or resume work

Actions support continuity; Plans support dependencies/resumption. For native delegation, `loom_agents {}` exposes roles and availability. Reuse/list Actions before `create` with title/goal; `result.id` is the ID. Read the Plan before editing.

Save all nodes with `expected_revision` (initially 0); preserve IDs and resolve conflicts. Action revisions are separate. Plans record intent, not scheduling; chat/docs do not save them. Report failed saves.

Select Action/node through `loom_context`; retain original `work_ref`. Each child selects its own work. Hand off goal/revision, IDs, constraints, decisions, evidence/limits, next step, verified producer Sessions and any same-Action `handoff_id`.

Independent first review: fresh Session, `mode:"independent"`; only Loom context history is withheld. No Action means no saved selection.

At review start query `loom_history {"operation":"skill-loads","session_id":"PRODUCER_ID"}` per producer; follow `navigation.next` and match reused Sessions. Choose relevant `skill_ids` and domains; without history, use the work. Pass `{"skill":"ID"}` to `loom_assessment` (Reviewer) or `loom_qa` (Critic). Permissions apply; missing companions return `available:false`. Record findings before comparison; loading a lens does not establish acceptance.

## Own scratch and work directories

**Scratch** serves one operation: remove it after required evidence capture and stopped use. **Work** survives Sessions/restarts until its owning work is resolved and outputs preserved, or explicitly discarded with a reason.

Search `loom_workspace`. Create with stable `request_id`, retention and purpose; keep `result.id` and owner in the handoff. Worktrees are detached; native permission also admits configured Git filters.

Use `get` for state/bounded usage, then `acquire` before use. `retain` promotes scratch with a reason without moving it; registry retention, not the category path, governs cleanup. `handoff` transfers ownership to a verified local Session without releasing holders.

Stop consumers, preserve outputs, then `release` with `quiescent:true`. Foreign release requires the current owner, holder ID and reason. Owner `remove` requires no holders, quiescence and disposition: `discard` with reason, or `preserved` with reason and actual refs. Quiescence/refs are caller attestations. Git guards still protect changes/commits; `discard_generated` permits named relative scratch outputs, not force removal. Local refs do not prove publication.

Read/create/manage/remove permissions are separate; denial/failure permits no manual bypass. Root: `AGENT_WORKSPACE_ROOT`, else `${XDG_DATA_HOME:-$HOME/.local/share}/agent-workspaces`; no silent `/tmp` fallback. `reconcile` keeps uncertain effects in `attention`. Completion/primary-context reminders request inspection, not a gate; selected independent context omits details. Age, Session end, labels or clean Git status never prove safe deletion. No background cleaner. Local tests do not qualify installed-host behavior.

## Read evidence before using conclusions

Read records with `loom_record query`, action_id and record_id, without a node filter.

For Session records use `source_session_id`+`record_id` with native read permission. Use `projection:"fields"`+`fields` for content, `projection:"metadata"` for inventory. Only exact reads give full statements. Empty results prove no absence. `contract_match:null` is unknown; a match is not correctness.

### Discover, connect, then inspect

If advertised, `discover` takes a natural `question`; copy `navigation[].input`. Dormant by default.

Start with one action_id/session_id and optional literal match. Selectors combine with AND. Follow `trajectory` for connections without the text filter. Submit `expand`, group `details` and `navigation` requests unchanged: they include `operation`, selectors, `through`, owner boundaries/versions and cursors. Changed versions require a fresh read. Use `source.query` via `loom_record` for exact originals.

Historical WorkRefs differ from current Plan; unplanned history uses observed groups or labelled chronology. Highlights are not exhaustive; claims/reviews are not verification. Preserve failures, contradictions and gaps. References grant no access; source/contributor permissions apply. `through` is an append bound, not a frozen population.

### Identify or author the retrospective objective

Actions can have many objectives or none. `loom_objective find` is exact-source lookup: `{"operation":"find","source_type":"ledger-record","source_id":"RECORD_ID"}`. Use `result.items[].id`; inspect ambiguity. Native sources need Session/message identity. `list` browses labels; follow navigation.

Empty lookup does not block reading. For authorized authored objectives, `create` uses actual source IDs, label and distinct `unit_key`; keep `result.id`. Link truthful phase/assessment, uncertainty and authorship. Do not invent dispatch, causation or review membership, or create merely to enable a read.

### Preview, approve, freeze, inspect

1. Preview through history: `{"operation":"preview-population","selection":{"objective_id":"OBJECTIVE_ID","question":"What corrected this failure and what remains unverified?"},"limit":20}`. Omit boundaries initially; reuse returned requests, never history pins or guessed partial boundaries.
2. Inspect membership/exclusions/gaps via `navigation.next`. Ordinary discovery need not exhaust branches. Preview creates no population ID.
3. Apply existing authorization or obtain approval for this exact selection. Changed scope needs a new preview; approval is not a Boolean/tool operation.
4. Send approved `freeze` unchanged to `loom_review`; retain `population_id`/`manifest_sha256`. Freeze saves membership/versions, not bodies or execution authority.
5. Follow `inspect`/`navigation.next` for `content_json` fragments. Preparation sources also use population hash, not preparation hash. Verify SHA-256 before parsing. Missing/changed/unsupported originals need fresh preview/freeze.

Investigation and preparation grant no source/execution authority or genuine-reasoning proof.

## Write and review honestly

Every agent records results, claims and concerns, distinguishing suspected from confirmed. General routes blockers; a critic checks evidence. Handoff is not resolved work. Consolidate with source Action/`record_id`; concern IDs are not observation `evidence_ids`. Append follow-ups. Keep work status in [continuity](../../../docs/user-docs/handoffs.md#preserve-operational-follow-up), not system docs.

`evidence_ids`: same-Action or same-Session unscoped observations only. Observations retain digests, not bodies; artifact_refs are unverified pointers. `session_only:true`: query caller history including Actions, or add in Session scope; no work IDs. Never record credentials/secrets; text is not redacted.

`complete`: original `work_ref` + actual outcome; result alone is not completion. Check `view:progress` for changed contracts. No parent/Action cascade or acceptance. `reopen` appends reason; Action labels never stop execution.

## Questions: route material unknowns

Investigate facts within your role. Route consequential scope choices to dispatcher, judgment to role/agent, approval to user. Recorded assumptions do not authorize changed goals, behavior or risk.

Ask needs question, blocking, and one typed recipient, session_id or legacy to_agent. Agent/role needs id. action_id conflicts with reference; caller is author. Native peer delivery needs permission; denial stores nothing.

Legacy recipient is NOT contacted (`policy-capability-unavailable`). For dispatcher targets, answer directly even after consultation. For agent/role OQs, natively delegate and bind the verified child. For user targets, ask the user and cite their actual decision.

Only child blocking agent/role asks routed through a parent get this `target-not-local` guidance: no send; saved ID cannot bind/answer. Hand back actual question, needed decision and blocked work; parent may consult. Typed answer needs a fresh routed ask. Explicit peer `session_id` remains answerable. `outcome-unknown` may follow effects; never retry blindly.

Answer question_id with supported content and context_attachments.

Multi-choice uses one choice_id or cannot-select with reason; no text answer. Read thread/inbox for questions/replies. An answer is not necessarily approval or resolution. Only FIRST committed eligible blocking answers attempt exact-asker resume. No retries; 5000ms bounds waiting, not I/O, not an atomic lease. Do not repeat an answer to try delivery. Historical records remain readable.

## Native and complete stored history

`loom_trace`: timeline shows caller context/export; children lists direct children; parts gives metadata; source reads exact fields. Raw fields/matching are caller-only; export/cross-Session reads allow structure/status/dispatch. Page cursors, pin hashes. History may be incomplete, exports unverified and inner calls hidden. Masking is best effort; never store transcripts/secrets.

Exhaust ledger/thread only when complete history is required:

```json
{"operation":"query","view":"full_thread","action_id":"ACTION_ID","node_id":"TASK_ID","limit":20}
```

Or use session_id, never Action/node; no selection fallback. Local Store, not native bodies; membership means authorship/direct replies, not notices/names. Markdown default; JSON wraps scope/markdown/next_cursor. Page unchanged scope until null; oversized records advance on their final part. Cursors bind scope/location/version, not snapshot; invalid data cannot advance. Ledger uses `next_after` as `after` with filters.

## Recover without guessing

For removed tasks, read recovery/Plan/history. Select current task, Action-only or `{"clear":true}`; never infer replacement by title. `loom_context {}` reads saved selection.

After `selection.status:"save-failed"`, inspect `persisted` (reference/null/"unknown"); injection follows it. Failed clear throws. Unreadable context does not mean task removal; Plan/ledger reads do not select. Never assume an error changed selection.
