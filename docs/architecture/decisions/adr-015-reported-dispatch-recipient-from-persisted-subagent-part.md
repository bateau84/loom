---
type: Architectural Decision
title: ADR-015 — Show dispatch calls in the parent Timeline now, and link a call to its reported recipient through a read-only in-engine check of the persisted tool part once Session identity is settled
description: "Dispatch A realized in two independent parts. Part A (no SQL, no recipient): every eligible retained subagent start is a dispatch occurrence with its paired outcome; every eligible child keeps its family note. Part B (blocked on one identity question, Q-B0): inside ADR-011 snapshots of at most 50 keys, SQLite checks the unique persisted part of a unique eligible start/finish pair and returns at most the ID of an existing non-fork child of the caller; Loom binds the start only for a child in E(X) with Q-B0 established and a usable control. No prompt or result text reaches Loom, nothing is retained, no candidate cutoff is assumed, and the label is Reported recipient. Amends ADR-008, ADR-011 and ADR-012."
tags: [architecture, history, dashboard, sessions, dispatch, sqlite, opencode]
timestamp: 2026-12-18T00:00:00Z
---

**Status:** Proposed, second revision, answering the static critique of
`6399a1c` (critic session `ses_d772a4144ffe4sbhpKSTjQ9VC1`, no result
record).
- Renumbered from ADR-014, which belongs to the identity owner's
  `adr-014-session-generations.md`.
- Realizes operator decision `9d6784a9-cf6b-4d1f-9d34-fb2ee24e82a8`
  (Dispatch A), recorded in BR-010 at `93e7d77c`.
- **Part A is ready for review and implementation. Part B is blocked** on
  the identity dependency Q-B0 ([ARS-023](../spec/ars-023-persisted-subagent-reported-recipient-lookup.md)
  B0). The identity owner's ADR-014 is held (critic QA `b5a704d3`).

Nothing is implemented, qualified, installed or activated. Loom Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5`. Base `168b104d`. Requirements are at
`93e7d77c` (BR-010, BR-012, BR-013), the design is DS-004 at `8cb7dcb7`, and
family membership is ADR-013 (`arch/adr-013-family-enumeration-e3d57090`).

# Dispatch calls in the Timeline and their reported recipient

## Decision

**Part A: dispatch occurrences, now.** Every eligible retained `subagent`
start of Session X is a dispatch occurrence at its own time among X's other
tool calls. It is enriched with the host outcome of its paired finish.
- Finishes stay their own occurrences.
- No start is invented for a finish without one.
- Failed calls are preserved.
- Every eligible child keeps its family note.
- The enrichment appears only in the Timeline (journal route), never in
  entry detail.
- There is no database read and no recipient.

**Part B: reported recipient, after Q-B0.** For a start whose start and
finish are a **unique eligible pair** in the full current snapshot, the
owner asks SQLite, inside ADR-011's read-only snapshot, about the call's
persisted part:
- **The question:** does exactly one persisted part of X have this key, with
  the same status, naming an existing non-fork child of X?
- **Batching:** at most 50 keys per snapshot. Each snapshot is one
  synchronous turn, with yields between batches and no candidate cutoff.
- **What Loom receives:** at most the child's ID, and only for a unique key.

The start shows **Reported recipient** only if all of these hold:
- the child is in ADR-013's E(X), within the Family A limit;
- the identity owner establishes Q-B0;
- a usable control (handle and title) is issued.

A family note is suppressed only by such a usable link. Every other outcome
leaves the call unbound, with no reason shown.

**What the link means.** OpenCode recorded that this call, completed or
failed, reported this child as its recipient. Plugins can change that
record. The link does not prove delivery, a new run, effective instructions,
execution, completion, the prompt or the return.

**Example.** Root R calls `subagent` twice to child C, with a `read` between.
A third call creates D, and then prompting D fails, so the tool ends in an
error. A depth-limited fourth call is refused before any child exists. E was
created by another client.
- **Part A:** four dispatch starts, the last two with outcome `error`, and
  notes for C, D and E.
- **Part B**, with Q-B0 established: both C starts and the D start show
  **Reported recipient**. The D call's persisted failure metadata carries its
  progress `sessionID`. The refused call is unbound. The notes remain only
  for E.

## Satisfies

- [BR-010](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md)
  at `93e7d77c`:
  - "Dispatch in the Timeline" (Part A): call time, distinct repeats
    including failed attempts, a finish dates only the finish;
  - "Reported recipient (Dispatch A)" (Part B, pending Q-B0);
  - "Do not restore them via dispatch links": binding requires E(X);
  - "Specification choice": a note for each child without a usable link.
- [BR-013](../../requirements/requirements/learning-retrospectives/br-013-separate-session-generations.md):
  - no recipient is released unless Q-B0 establishes the child's generation;
  - no recipient mapping is stored.
- DS-004 `8cb7dcb7`, "Dispatch and family navigation":
  - **met:** one dispatch per call; the control directly under the call;
    unlinked without hints; notes only without a linked call;
  - **wording:** belongs to the designer.
- [OC-003](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new content, capture or retention.

**Not satisfied here:** Q-B0 (identity owner); wording (designer); family
membership (ADR-013); installed proof; the separate exact-assignment proof.

## Depends on

- [ADR-007](adr-007-retained-session-journal-and-entry-evidence.md):
  facts, pairing, snapshot.
- ADR-013: E(X), notes, sequence, handles.
- [ADR-011](adr-011-database-workspace-admission.md) and
  [ADR-012](adr-012-opencode-host-compatibility-profiles.md), amended below
  (Part B only).
- Identity owner (`ses_d77b96160ffemJ8mQpqeDIRwWg`):
  - the journal's generation-aware eligibility (Parts A and B);
  - Q-B0 (Part B).

## Problem

BR-010 asks for each dispatch among the caller's tool calls. Where the
persisted native report unambiguously identifies an eligible immediate
creation child, it asks for a link to that **Reported recipient**. BR-013
forbids redirecting any reference to a recreated Session.

ADR-008 recorded why no source was eligible before the grant. The grant now
allows exactly one more read: an in-engine check of `session_part` and the
parent and fork evidence, with no text to Loom and nothing retained.

The identity mechanism that BR-013 needs is not settled. The question is how
to deliver what is independent of identity now, and specify the rest so
that it cannot release a recipient on a guess.

## Decision drivers

1. **Stay within the grant.** No text reaches Loom; no receipt or mapping is
   retained.
2. **No link from a guess.** Only a unique eligible pair with a unique
   persisted key binds, and only its own start.
3. **One eligibility path.** E(X) decides both notes and links. A note
   yields only to a usable link.
4. **Generations stay separate** without assuming an identity mechanism.
5. **Host safety and bounded blocking.** ADR-011's guarantees are
   unchanged. Blocking is bounded per turn. There is no hidden cutoff.
6. **Ship what is independent.** Part A first.

## Options and comparison

| Option | Outcome |
| --- | --- |
| **Part A now; Part B as an in-engine join in ADR-011 snapshots of at most 50 keys, gated on Q-B0 (chosen)** | Within the grant; independent delivery; no recipient until identity is settled; per-turn blocking bounded |
| Part B with a fixed candidate cutoff (the first revision's D = 500) | Rejected: an unapproved limit that would silently remove every link from busy Sessions |
| All candidates in one snapshot | Rejected: unbounded synchronous blocking of the host's thread |
| Page-local lookup only | Rejected: DS-004 decides notes "across pages, not from calls loaded so far" |
| Store recipient bindings, or generation-stamped bindings | Rejected: a retained receipt or mapping is not granted (BR-010, BR-013) |
| Return the raw `metadata.sessionID` or the part `data` | Rejected: text could reach Loom |
| `json_each` over a Loom JSON parameter | Replaced by a fixed `VALUES` list: one fewer virtual table, and no parsing of input |
| Bind from `parent_id`, timing, title or agent | Rejected: a guess |
| Release Part B with the identity rule unsettled | Rejected: BR-013 |

## Consequences

**Positive.**
- Part A ships dispatch occurrences and outcomes without any new read.
- When Q-B0 is met, calls link to the child they reported, completed or
  failed, with repeats distinct and notes consistent across pages.

**Negative.**
- **Reported limit:** a plugin can redirect a report to another child of X,
  and the link follows it.
- **Linear cost:** each page re-reads all candidates, ⌈N / 50⌉ snapshots per
  page. That is linear in N, not yet measured (S-D), and multiplies the
  exposure to ADR-011's latches, which then disable placement on every route.
- **Identity limits history:** recipients stay absent until Q-B0. Historical
  calls may stay unbound where identity cannot be established for them.
- **Schema coupling:** Loom depends on `session_part` and four JSON paths per
  host version.

**Neutral.** Capture, the Store schema, O2, O3, titles, the witness fallback
and the prompt and return unavailability are unchanged.

## Changes to other documents

Applied on this branch:
- **ADR-008:** the launch-receipt and binding disposition is superseded by
  ADR-015 Part B once accepted. Prompt and return stay unavailable. The
  coverage passage's third sentence and "no assignment label" are superseded
  for wording by DS-004. The passage stays identical for every Session.
- **ADR-011:**
  - the allowlist gains R1–R4;
  - multiple batch snapshots per answer;
  - the virtual-table note;
  - the compound latch effect;
  - the journal route row.
- **ADR-012:**
  - the `dispatchRecipient` field;
  - the `dashboard-dispatch-recipient` capability, allowed in a
    qualification candidate and listed in a release only with that build's
    evidence;
  - H1–H13 in the source comparison.

Routed to owners. This branch does not edit them.
- **DS-004 (designer):**
  - Part A presentation: dispatch at the start, outcome, finish separate;
  - Part B: **Reported recipient** wording and the coverage passage;
  - replace "Exact target also established and eligible" with "reported
    recipient";
  - a failed call can carry a reported recipient; a refusal cannot.
- **ADR-007 (integration):**
  - the journal tool-entry key `dispatch` (ARS-023 A6 and B9);
  - the entry route is unchanged;
  - the withheld row becomes "Prompt and return withheld (ADR-008); reported
    recipient per ADR-015".
- **ADR-013 (its architect):** rule 4's "Historical tool facts carry no child
  ID … whatever Dispatch A decides" no longer holds. The sequence consumes
  ARS-023's start-occurrence `target` and outcome.
- **Identity owner:**
  - Q-B0 and its three cases (ARS-023 B0);
  - the held ADR-014 section 7 assumed stored binding rows, which this
    decision does not provide.
- **Index and log:** at integration.

## Decision gaps

1. **Q-B0 (identity owner, with the requirement owner).** Part B cannot
   release anything until Q-B0 is answerable for:
   - first launch before the child writes;
   - an empty child;
   - a delayed finish versus a recreated ID.

   If identity is resolved by scoping BR-013 instead, the requirement owner
   must say whether reported links are in scope.
2. **Cost limit (operator, only if S-D requires it).** No cutoff is assumed.
   If S-D shows unacceptable totals, the operator chooses a limit and its
   visible effect, as for Family A.
3. **Wording (designer).**

## Confirmation

The obligations are in ARS-023 "Conformance verification":
- Part A: P1–P7;
- Part B: D1–D18, S1–S6, S-D and composition.

The decisive checks are:
- P3: no invented start;
- P5 and D18: the entry route stays unchanged;
- D5: a non-unique key gives `NULL` in-engine;
- D7 and S6: no text reaches Loom;
- D8: siblings and forks never bind; another child of X does;
- D10: the Q-B0 cases;
- D13: compound latch;
- D15: notes persist without a usable link;
- S-D: concentrated fanout.

**Reconsider if:**
- OpenCode exposes an immutable pre-hook recipient, or a call ID on subagent
  reports;
- `session_part` or the JSON paths change;
- S-D fails;
- identity resolves in a way that makes Q-B0 unanswerable;
- the grant changes.
