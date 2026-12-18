---
type: Architectural Specification
title: "ARS-020 — Session skill-load statistics"
description: "One owner-only projection and one read route that count recorded tool calls and successful native skill loads for a selected Session and its eligible direct child Sessions, with exact coverage and null-not-zero rules."
tags: [loom, dashboard, sessions, statistics, skills, specification]
timestamp: 2026-12-16T00:00:00Z
---

# ARS-020 — Session skill-load statistics

**Status:** Proposed contract with a local backend built on the baseline `94800221`. The projection, the route and the conformance cases S1–S10 below exist and pass locally. A first independent review failed two points (handles issued before eligibility; recorded work identity folded when its Action cannot be shown); the correction passed an independent recheck. The page that shows these numbers is built locally on the visual base (DS-004, "Skill-load records in the supporting column"). Not proven on an installed host, not activated. The Architect's contract (Loom Action `e3d57090`, record `050e7b59`) numbered this ARS-019; that number already belongs to [ARS-019](ars-019-independent-permission-admission.md), so this specification is ARS-020.

An operator watching a Session asks how much skill use it recorded and how it split between the main Session and the Sessions it created. Loom can answer that from rows it already keeps. It cannot say that a skill was applied, which dispatch created a child, how long anything ran, or which files were edited. This specification fixes what is counted, what each number means, and what is never shown as a number.

## Derived from

- [Layered engineering history (BR-010)](/docs/requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md)
- [DS-004 — Loom journal](/docs/design/design-spec/ds-004-loom-ltd-journal.md) (Team panel; the operator's priority that usefulness comes first and that parentage, load, launch, elapsed time and unknown are kept apart)
- [ADR-007](/docs/architecture/decisions/adr-007-retained-session-journal-and-entry-evidence.md) (retained journal, one fact rule, admission on every read, family links)

## Depends on

- [ADR-007](/docs/architecture/decisions/adr-007-retained-session-journal-and-entry-evidence.md): the fact rule, the row bound, admission, family eligibility and the single synchronous release block.
- [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md): the catalog's handles; Session titles follow [ARS-022](/docs/architecture/spec/ars-022-session-title-identity.md).
- [ADR-008](/docs/architecture/decisions/adr-008-assignment-prompt-launch-and-return-sources.md): why dispatch identity, target agent and return time are unavailable.

## Scope

In: recorded successful native skill-load receipts and recorded finished tool calls, for the selected admitted Session and its eligible direct native children, grouped by skill, acting agent and the Action and task recorded on the receipt. Out: tool counts by tool ID, file edits, dispatch counts or identity, target agents, durations, grandchildren, a parent, the `this-instance` fallback, and any change to capture, the Store schema, configuration or `loom_history`. No new data is captured or retained. Everything counted is a fact under ADR-007's one fact rule at one read boundary.

## Seam

`RetainedJournal.skillStatistics`, reached as `EngineeringHistory.sessionSkillStatistics({ members, boundary, issue })`, reads every member in one `withOwnerSnapshots` snapshot. `members` is the selected Session first, then its children in the host's list order. `issue(session)` is the owner's synchronous callback that gives a child its handle; it is called only after the selected Session and that child are found eligible in the same snapshot, and a child it cannot serve is left out. The projection uses the same `factRule`, `requireEligible` and `agentLabel` as the journal, and the entry route's work derivation (Action title and task ID only; no task title or revision). The owner, `createSessionJournal(...).statistics(handle, send)`, reuses admission, the child read (`readRetainedChildren`, shared with the family links), `handles.issue` and the one synchronous hand-over of `finish`.

## Order of one request

1. Take the read boundary `M` (`ledgerBoundary()`).
2. Admit the selected Session. Not admitted gives the one unavailable answer, **even when this instance witnessed rows for it**: counts never come from the witness fallback. On the qualified host only, read its direct children from the host (at most 50 rows; the creation-time parent is the Session; no fork; same project, workspace and directory). Otherwise read none.
3. One synchronous block, no await: the owner is live and the handle resolves; project at `M`. In that one snapshot the selected Session must be eligible or the answer is unavailable, and nothing else has been done. Each child is then checked for eligibility, and only an eligible child is given its handle, before it is counted. A child that is not eligible is omitted with no trace: it takes no handle slot and no "Session N" label number, so it cannot change a visible peer's label or leave the peer without a slot. A child that cannot be given a handle (the table is full) is left out and spends none of the budget. Then serialize and send once.

## Wire

`POST /catalog/session/statistics`, body `{ "handle": string }`, the same loopback, Origin, header and 1 KiB gate as the other routes. A missing or non-string handle is 400. Anything else that cannot be answered is the one unavailable body.

```
{ session: { handle, title },
  children_read: boolean,            // false only when the host is not qualified; constant for a site
  members: [
    { session: { handle, title }, relation: "selected" | "child", counted: true,
      tool_calls_recorded: int,      // tool-finished facts, any tool
      skill_tool_calls: { completed: int, error: int },   // tool-finished facts whose tool is "skill"
      skill_loads: int | null,       // skill-loaded facts; null only when tool_calls_recorded is 0 and no skill-loaded fact exists
      groups: [ { skill, agent, work: { action, task: string | null } | null, count: int >= 1,
                  content_check: { included, not_included, not_checked } } ] }
    | { session: { handle, title }, relation: "child", counted: false } ] }
```

Each `session` is an ARS-022 identity: its `title` comes from this request's admission record for the selected Session and from the admitted child-list row for a child (first shipped as `label`).

The groups of a member add up to its `skill_loads` and are empty when it is null. The three `content_check` values add up to the group's count. A group is one skill, one shown agent label and the Action and task the row **recorded**. That recorded identity keys and orders the groups but is never sent as a key, and `work` is only what may be shown: the recorded Action ID is never sent, and the recorded task node ID appears only as `work.task` inside a non-null `work`, as ADR-007's class table shows it ("Action title and task node ID"). So two Actions with one title stay two groups. Unscoped work, work recorded under an Action that cannot be shown, and the same Action with two tasks are also separate groups, and every group with no Action shown has `work: null`. Several groups can therefore look alike on the wire; the wire does not say which is unscoped and which is unavailable, and a reader must not merge or compare them. Order: skill, agent (by code unit), work null last, then Action title, recorded Action identity (none first), recorded task (none first). No record ID, ledger position, digest, native identifier, entry handle or skill text is sent.

## Budget and coverage

The members share one budget of counted facts (tool-finished plus skill-loaded) equal to the journal's row bound. The selected Session is counted first. The first child whose addition would exceed the budget, and every later child, is returned as `counted: false` and shows no number. The budget is decided from visible facts only, so a classified, `system`, unreadable or after-boundary row can never move it. A child that is not eligible (a fork, another directory, over the row bound, unreadable) is not listed at all and was never given a handle. A child that is listed but over the budget has a handle and no number.

## What a reader may be told

The page increment shows these words unchanged.

- Counts are Loom's records of completed native skill tool calls that returned skill text. A load is not proof that the skill was applied.
- Work is the Action and task selected in the Session when the call started.
- A child is OpenCode's creation-time child of the Session. It is not proof which call started it.
- Children this site cannot read, children beyond 50, and a child's own children are not included, and their number is not shown.
- `skill_loads: null` reads "Not counted: Loom recorded no tool calls for this Session", never 0. `counted: false` reads as not counted, never 0.

An unreadable child list is not told apart from a Session with no children (ADR-007 already works this way for family links); `children_read` says only whether the host qualifies for reading them.

## Conformance

The cases are in `tests/dashboard-statistics-native.test.ts` (with `tests/helpers/retained-owner.ts`) and `tests/dashboard-listener-native.test.ts`. They run through the real Store, ledger file, witness, journal owner, handle table and listener; only the native Session reads are faked, and a bound is crossed by the injected `limits.rows`.

| Case | Shows |
| --- | --- |
| S1 | Counts equal the journal's facts across every page at one boundary: totals, per-skill-and-agent tallies, content checks, and work as the entry route shows it. |
| S2 | Classified, system-agent, unreadable, duplicate-member and after-boundary rows are in no count and change no byte. |
| S3 | Null, zero, error and completed-without-receipt are four different answers. |
| S1b | Unscoped, missing-Action and same-title work are separate groups, work-less groups sort last, and no recorded identity is sent. |
| S4 | A fork, a child elsewhere and an over-bound child are omitted and the answer equals a native list without them; a grandchild's facts are never counted; an unadmitted classification makes the answer unavailable. |
| S4b | An ineligible child, even the first in native order, takes no handle slot (no label number exists since ARS-022), before or after the selected Session's check, and a child that cannot be issued a handle spends no budget. |
| S5 | An unqualified host reads no children and says so. |
| S6 | An unadmitted Session has no statistics even with witnessed rows; a stale or forged handle gives the same bytes. |
| S7 | The budget cuts in native order; hidden rows move nothing. |
| S8 | The key set is closed and no identifier, digest, input, result or skill text appears. |
| S9 | An owner that ended after admission or during the child read answers unavailable, and the answer is sent once. |
| S10 | The route obeys the gate, the 1 KiB bound and the 400 rule, and hands over the owner's bytes. |

## Limits and open work

- The backend and the page have not been run on stock OpenCode 2.5.1 with the built revision. That is not claimed here.
- A count of facts says what Loom recorded, not what happened. A skill call whose receipt Loom did not write is a tool call and not a load.
- The number of groups is bounded by the number of facts (at most the row bound), not by a separate cap. A Session with very many distinct skill, agent and work combinations returns a correspondingly large answer.
- The Team panel and every number of dispatches, durations and file edits stay unbuilt. The page shows no total over the Sessions, because the members that are missing from the answer (unreadable, beyond 50, over the budget, a child's own children) would make it read as one. They need a source Loom does not have (ADR-008) or new authorized capture.
