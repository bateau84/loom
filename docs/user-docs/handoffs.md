---
type: Playbook
title: "Useful handoffs and independent review"
description: "Guides context handoffs, fresh-session recovery and independent review."
tags: [loom, handoff, review]
timestamp: 2026-11-27T00:00:00Z
---

# Useful handoffs and independent review

Keep the useful work outside the conversation so the next task can start fresh.
Loom uses its existing result records and work selection. It does not add a report
stage, dispatch agents, decide when to resume, or certify that the work is complete.

## One result, two readers

At a useful stopping point, write one ordinary result for the caller and the next
specialist. State the goal and source revision; decisions or changes; observed
evidence and limits; unfinished work; and the next useful step. Link to actual
code, documents and evidence through `artifact_refs`. Do not duplicate a large
architecture document or save every speculative branch of the conversation.

When relevant, name the exact installed skill IDs that materially shaped the
work as optional review pointers. This is not an exhaustive skill-use record or
a required compliance field. A reviewer chooses current assessment and QA
skills independently from the task and artifacts, and may add or reject those
pointers; they should not mechanically replay every implementation skill.

The native handback carries the Action ID, destination task ID and exact result
ID. The receiving session can select work with:

```json
{"action_id":"ACTION_ID","node_id":"NEXT_TASK_ID","mode":"continuation","handoff_id":"RESULT_ID"}
```

`handoff.record_id` is kept outside sampled history. It points to the exact
existing `kind:result` record, even if newer results crowd it out of the normal
context preview. It is not a full-text injection or a newly generated summary.
The source task can differ from the destination, but the Action must match.
Missing, wrong-kind and cross-Action pins fail before saving the selection.

Check the destination task's rules before acting. A compact continuation may
show “Retry transient GET failures” and still omit an exception. If
`task.criteria_omitted` is present, pass `task.read_plan.input` to `loom_plan`
and find the node whose `id` matches `task.id` in `result.nodes`. Read its
full `criteria` list. The request pins the revision you saw. If the plan has
changed since then, refresh the selection and reconcile the changes.

Read the full result without inheriting the destination task's filter:

```json
{"operation":"query","action_id":"ACTION_ID","record_id":"RESULT_ID"}
```

Check the source revision, current applicability and remaining proof. A matching
task definition does not prove that code or evidence is fresh. A pinned result
can still be wrong, outdated or incomplete. Recording or handing off unfinished
work does not make the original task complete.

`handoff_id:null` clears a pin; selecting a different task or Action drops an
inherited pin. A new explicit pin is allowed with the new selection.

Assessment and QA serve different purposes: assess conformance to the stated
goal and obligations; challenge plausible failures, regressions and shared
assumptions. When useful, load the corresponding `ASSESSMENT.md` or `QA.md`
with the role-scoped companion tool, using exact current skill IDs. Loading a
lens is not performing review or proving independence. See [Assessment and QA
skill companions](review-companions.md) for role, permission and availability
limits.

## Preserve operational follow-up

Permanent requirements, architecture and design documents describe the system.
Use Loom records for useful work context: an implementation check that remains
to be done, a review finding, a temporary blocker or a next step. Keep team-wide
commitments in their existing issue, PR or task, and reference that authoritative
record. Loom does not synchronize its status or provide team-wide delivery.

Choose the existing record that fits the information:

| Information to preserve | Existing route |
| --- | --- |
| Work performed, pending verification or a useful handoff | `kind:result`, with evidence, limits and the next check |
| A suspected or confirmed problem | `kind:concern`, stating support and uncertainty |
| A conclusion that needs supporting evidence | `kind:claim` |
| An assessment or challenge of the work | `kind:assessment` or `kind:qa`, with a scoped verdict |
| Material input owned by someone else | `operation:ask`, routed to the actual decision owner |
| A team commitment | The existing shared work record; retain its reference in Loom |

Record only information that could affect later engineering work. State the
recognizable subject, its source revision or what is unknown, the needed action
or check, and the evidence limits. Do not add a recurring metadata checklist or
an entry for every incidental observation.

### Architect, Coder and Reviewer

An Architect finishes a decision about cache refresh. The implementation still
needs verification. The following examples assume an existing relevant Action;
no Plan is required. Replace uppercase placeholders with observed identities
and source references. These statements illustrate attribution, not executed
verification evidence.

Record the handoff with `loom_record`, keeping the architecture document focused
on the decision and its rationale:

```json
{"operation":"add","action_id":"ACTION_ID","kind":"result","statement":"Cache refresh: architecture at ARCHITECTURE_REVISION requires readers to retain the previous entry until replacement succeeds. Implementation verification is pending. Check replacement failure in src/cache.ts; current implementation behavior has not been established.","artifact_refs":["ARCHITECTURE_REFERENCE","SHARED_WORK_REFERENCE"]}
```

Retain the returned `result.id` as the origin. A later Coder who knows the Action
and subject can discover the record with `loom_history` without knowing the
Architect's Session or record ID:

```json
{"operation":"read","action_id":"ACTION_ID","match":"cache refresh"}
```

Inspect each relevant original using its returned `source.query` with
`loom_record`. Literal matching searches authored prose and selected observed
metadata, **not `artifact_refs`**. A concern-only or PASS-only filter can hide
the correction, contrary evidence or assessment. Follow returned continuation
requests when relevant results span pages. A default context or history overview
is not an exhaustive list of obligations.

After working on the behavior, the Coder appends the actual result and limits:

```json
{"operation":"add","action_id":"ACTION_ID","kind":"result","statement":"Cache refresh follow-up to Action ACTION_ID record ORIGIN_RECORD_ID: at IMPLEMENTATION_REVISION, the replacement-failure test retained the previous entry. This reports that check only; concurrent-reader behavior and independent review remain unverified.","artifact_refs":["IMPLEMENTATION_REFERENCE","TEST_EVIDENCE_REFERENCE"]}
```

Only write that claim after performing the stated check. `evidence_ids` may
add valid host-observation IDs in the permitted scope; they cannot contain the
origin result or concern ID. References to external test output remain pointers,
so a later reader must inspect the actual evidence under current permission.

A Reviewer starts with the accepted decision, current implementation and source
evidence, following [independent first assessment](#keep-first-assessments-independent).
The Reviewer records their own scoped assessment before reconciling earlier
conclusions. Then they recover the original and follow-ups, including contrary
evidence. In this convention, searching the original ID with `match` in the same
Action finds follow-up statements that explicitly cite it; query the origin
itself by exact ID. A prose ID does not create a typed history edge. When an
Objective already serves the work, its optional `addresses`, `assesses` or
`supersedes` links can make the connection traversable through `trajectory`.
Do not create an Objective merely to make an ordinary record usable.

Record what the assessment established, the subject and revision it covers,
the original record ID, evidence references and remaining limitations. A
reviewer's `verdict:pass` remains an attributed assessment; Loom does not certify
the reviewer's independence or that the whole obligation is satisfied.

### Recovery and disposition limits

Without an Action, omit `action_id` to write under the calling Session. If work
is already selected but the record concerns different work, use
`session_only:true`. Give the next agent the originating Session identity; it
can use history `read` with `session_id`, then the returned exact queries, under
the normal evidence permissions. No Action or Plan needs to be created.

A later Session's follow-up is stored under that later Session. Searching the
original Session does not automatically recover it. Retain each producer Session
ID in the handoff, or use an existing appropriate Action or Objective association
when the work already has one. A record's textual citation alone does not make
cross-Session follow-ups discoverable from the original.

Ordinary history requires a known Action, Session or Objective scope. Existing
Action lists and native Session inventory can help locate a scope; they do not
provide project-wide subject search. If the scope cannot be established, report
that recovery is incomplete. Natural-question `discover` is available only when
the installed schema advertises the controlled capability; it is dormant in
the default plugin. A missing match does not prove that no obligation exists.

Reconcile the origin, subsequent evidence and the authoritative work record to
decide what remains actionable. Completing a Session, task or Action, handing
off work, or waiting does not resolve a concern. Later results and assessments
do not remove earlier records from context or history. Loom currently has no
automatic outstanding/resolved view; its "Authored concerns" count is not an
open-obligation count. A dismissal or superseding decision should retain its
actual decision source, scope and reason, without presenting it as verification.

Recheck applicability after changed requirements, decisions, code or file
locations. A familiar path or an old PASS does not establish the current subject
or revision. Report unknown applicability and denied or unavailable evidence
explicitly. Preserve the original reference rather than replacing it with a
guessed successor. References grant no access or execution authority.

Records persist in the local project Store. Restarting that Store is different
from cross-machine continuity; external artifact contents and shared status are
not copied. Use the supported [backup and recovery procedure](manual-backup-restore.md)
when needed, and retain shared obligations in their authoritative system.

## Keep first assessments independent

Fresh sessions can still receive old opinions through automatic context. To avoid
that, the caller provides accepted goals/requirements, current artifacts and
source evidence, then the new reviewer selects independent context **before**
reading work history:

```json
{"action_id":"ACTION_ID","node_id":"REVIEW_TASK_ID","mode":"independent"}
```

This view reads current Action/task/related contracts and computes the normal
`work_ref` without reading ledger or collaboration history. It withholds results,
claims, concerns, Assessment/QA verdicts, reported progress, questions and answers
from both the tool response and later automatic context blocks. Missing-task
recovery follows the same policy. `history_withheld:true` means not presented,
not absent or resolved. The original work reference still needs to be retained
before doing work; a processing limit may leave it unavailable, as reported.

First record the reviewer's own observations. Then switch explicitly:

```json
{"mode":"continuation"}
```

Read exact known finding IDs and relevant paged history, compare them with current
evidence, and reconcile unresolved defects before the final verdict. The normal
view remains sampled; merely switching modes does not prove reconciliation.
Follow-up reviews can use prior findings immediately and resume useful context.
They should not be labelled independent rediscovery.

This policy is a context aid, not a security boundary or proof of independence.
It cannot remove opinions already present in native messages, sanitize task text
or configuration instructions, block explicit history reads, or change native
question-answer notifications. Starting fresh and choosing an appropriate source
packet remain the caller's responsibility. No hidden finding is auto-dismissed.

## Persistence, limits and recovery

Mode and pin are optional fields in the existing saved selection JSON. No new
ledger kind, database table, migration, mandatory report or tool is introduced.
Old selections default to continuation. Ordinary reads and explicit reselection
retain the saved mode; explicit mode/pin changes also save without repeated IDs.
Creating an Action or clearing selection resets the preferences. Clear cannot
combine with work IDs, mode or pin.

Unreadable saved selection still permits explicit navigation. Without a readable saved preference,
explicit navigation keeps the legacy continuation default. A fresh independent
assessment must explicitly choose `mode:"independent"` before reading history;
explicit selection does not prove that earlier opinions are absent. Invalid modes fail visibly. Selection write failures are reported;
`persisted` identifies the old selection, null, or unknown. Later automatic
context follows that persisted state, not the failed request. Retry in a fresh
session before claiming isolation. A removed task is not silently replaced.

The existing character budget covers the response and configuration diagnostics.
Summaries can be excerpted; exact handoff IDs remain usable for full reads.
Independent context deliberately omits reported progress and history, not the
required work. Source files and full plan reads still provide the detailed input.
Older plugin versions ignore these preferences: use the installed tool schema
and help to establish support before relying on the mode.

## Verification scope

`tests/context-policy.test.mjs` covers selection policy and rendering with a
bounded Store test double that throws on forbidden history reads.
`tests/context-handoff.test.mjs` covers actual SQLite persistence, exact handoff
reads and write failures. `tests/context-handoff-native.test.ts` uses the public
plugin with a simulated OpenCode host to check schemas, saved mode, automatic
injection, missing-task recovery and full dependency-result reads.

These tests do not establish that an LLM will follow the review procedure or that
live OpenCode delegation preserves a particular prompt. Model-driven trials and
installed-host acceptance remain separate evidence. No test is claimed passed
merely because its fixture is present.

## Implementation references

- [Loom tool reference](tools.md) defines the native context selection,
  exact record reads and handoff parameters used above.
- [Read consistency](../architecture/spec/ars-010-read-consistency.md) explains why selection and context
  reads are not permanent snapshots or proof of successful persistence.
