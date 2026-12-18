---
type: Architectural Decision
title: ADR-014 — Link a retained subagent call to its reported recipient through a read-only in-engine check of the persisted tool part
description: "Dispatch A realized: inside ADR-011's bound read-only snapshot, SQLite checks the exact persisted session_part of a retained completed subagent call and returns at most the ID of an existing non-fork creation child of the caller. Loom binds only children in ADR-013's eligible family whose BR-013 generation is established at the call. No prompt or result text reaches Loom, nothing is retained, and the label is Reported recipient. Amends ADR-008, ADR-011 and ADR-012."
tags: [architecture, history, dashboard, sessions, dispatch, sqlite, opencode]
timestamp: 2026-12-18T00:00:00Z
---

**Status:** Proposed. It realizes operator decision
`9d6784a9-cf6b-4d1f-9d34-fb2ee24e82a8` (Dispatch A), recorded in BR-010 at
`93e7d77c`. It needs independent critique before anyone relies on it.
Nothing is implemented, qualified, installed or activated. Loom Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5`. Base `168b104d`. Governing
requirements are at `93e7d77c` (BR-010, BR-012, BR-013), superseding
`6cae1e8b`. The design is DS-004 at `8cb7dcb7`. Family membership is ADR-013
at `a6a6af6` (separate branch). Identity B belongs to architecture session
`ses_d77b96160ffemJ8mQpqeDIRwWg`.

# Link a retained subagent call to its reported recipient

## Decision

When a parent Session's Timeline contains a retained, completed `subagent`
call, the dashboard owner asks the bound OpenCode database whether that
exact call's persisted tool part names a Session that exists, was created
as the caller's child and is not a fork. The question is evaluated entirely
inside SQLite, within the same kind of read-only snapshot ADR-011 already
takes. Loom receives a row count and, at most, the child's Session ID.

The call becomes a link labelled **Reported recipient** only if two more
conditions hold:
- the child is in the answer's eligible family E(X), as defined by ADR-013
  (Family A limit, `sessionIsLocal`, placement, B1);
- the BR-013 generation view establishes that the caller's fact and the
  child's current generation belong together at the call.

Every other outcome leaves the call unbound, with no reason shown. An
eligible child that no call is bound to keeps its family note.

The exact contract is
[ARS-023](../spec/ars-023-persisted-subagent-reported-recipient-lookup.md).

**What the link means.** OpenCode recorded that this call reported this child
as its recipient. That record is taken after every plugin's after-hook has
run, so a plugin can change it. The link does not show delivery, a new run,
effective instructions, execution, completion, the prompt or the return.

**Example.** Root R calls `subagent` twice to child C, with a `read` call
between. A third call creates child D and is then aborted, so it ends in an
error. A fourth child E was created by another client. The Timeline shows:
- the two C calls, each with its own **Reported recipient** control;
- the aborted call, unbound;
- notes for D and E.

D has a note because no completed call is bound to it.

## Satisfies

- [BR-010](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md)
  at `93e7d77c`:
  - **Reported recipient (Dispatch A).**
  - "Do not restore them via dispatch links": binding requires E(X), which
    does not exist over the Family A limit.
  - The verification paragraph: exact link, varied call, fork, parent and
    generation, unbound calls, independent notes, no text crossing the
    boundary, no retained receipt.
- [BR-013](../../requirements/requirements/learning-retrospectives/br-013-separate-session-generations.md):
  never redirect an old reference to a replacement, and never combine
  recipients across generations. This is met through the generation input
  of ARS-023 section 6.
- DS-004 `8cb7dcb7`, "Dispatch and family navigation": a control directly
  under the call; one control per proven call, even to the same child;
  otherwise unlinked without target hints; notes only for children with no
  linked call.
- [OC-003](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new content, capture or retention.

**Not satisfied here:**
- presentation wording (designer);
- Identity B's generation view (its owner);
- family membership (ADR-013);
- installed proof;
- the separate exact-assignment proof, which BR-010 keeps distinct from a
  reported link.

## Depends on

- [ADR-011](adr-011-database-workspace-admission.md): the bound reader,
  amended as described below.
- [ADR-012](adr-012-opencode-host-compatibility-profiles.md): profiles,
  amended as described below.
- [ADR-007](adr-007-retained-session-journal-and-entry-evidence.md):
  retained facts, pairing and the snapshot.
- [ADR-005](adr-005-live-witnessed-session-timeline.md) §B: B1.
- ADR-013 (`a6a6af6`): E(X), notes, sequence and handles.
- Identity B (owner session `ses_d77b96160ffemJ8mQpqeDIRwWg`): the generation
  view.

## Problem

BR-010 now asks for each dispatch among the caller's tool calls, linked to
its reported recipient where the persisted native report identifies it
unambiguously. ADR-008 recorded why no source was eligible at the time:
- Loom's hook value is not the recorded value (another hook may change it);
- the hook's call may not be the transcript's call;
- Loom's pairing is not proof;
- the persisted part is a raw native original that the site may not read.

The operator has now granted exactly one more source: a read-only, in-engine
check of the persisted `session_part` and the parent and fork evidence for
the match, with no text reaching Loom and nothing retained. The question is
how to realize that grant precisely, inside the existing bound reader, so
that no guess, no other call and no other generation can produce a link.

## Decision drivers

1. **Stay within the grant exactly.** `session_part` and the `session_v2`
   parent and fork columns only. No prompt or result text reaches Loom
   values. No receipt is retained.
2. **No link from a guess.** Title, agent, proximity, creation time and
   family alone never bind. One call's match never binds another call.
3. **Eligibility is shared, not duplicated.** A recipient must be in the
   same E(X) that family notes use, so one admission path decides both.
4. **Generations stay separate** (BR-013), including for historical facts.
5. **Host safety and cost.** ADR-011's lock, descriptor and no-write
   guarantees are unchanged. The added work is bounded and indexed.

## Options and comparison

| Option | Outcome |
| --- | --- |
| **A1. In-engine projection inside ADR-011's snapshot, returning only a child ID joined to `session_v2` (chosen)** | Within the grant. Uses the existing bound reader, its proof and latches. Arbitrary metadata text cannot reach Loom, because the join returns only an existing row's key. Works for history wherever part rows and generations exist. |
| A2. Select the raw `metadata.sessionID` string and check it in Loom | Rejected: a plugin can rewrite the value into arbitrary text, possibly copied from the prompt, and it would then reach Loom. That breaks driver 1. |
| A3. Select the part `data` and parse it in Loom | Rejected: prompt and result text would reach Loom. Outside the grant. |
| A4. A separate database connection or helper for the lookup | Rejected: it would repeat ADR-011's binding, proof and latches for no gain (ADR-011 option F). |
| B. Capture the recipient at call time (after-hook or progress event) | Not granted ("no new retained receipt"). No history. The after-hook value is no stronger than the persisted one (H5), and the progress event is ephemeral (H11). |
| C. Family notes only | Remains the outcome whenever binding is unsupported. As the only behavior, it would not meet the accepted Dispatch A target. |
| Bind from `parent_id` and timing without the part | Rejected: it is a guess. Reuse and siblings break it (BR-010, ADR-005). |

## Consequences

**Positive.**
- Calls link to the child they reported, for history and new work, wherever
  the part row exists and Identity B establishes the generations.
- Repeated calls stay distinct.
- Notes and links come from one E(X), so neither can bridge an ineligible
  branch or the Family A limit.

**Negative.**
- **The `reported` ceiling.** A plugin that rewrites the recorded recipient
  to another child of the same caller produces a link to that child. This
  cannot be detected, and it is accepted by the grant's label.
- **Historical links are limited by generations.** They appear only where
  Identity B can establish generations for unmarked history (see "Decision
  gaps").
- **Schema coupling.** Loom now depends on the private `session_part` shape
  and four JSON paths per host version.
- **Cost.** Each Timeline page recomputes the lookup for all candidates (at
  most D = 500, proposed) inside one synchronous snapshot on the host's
  thread. The duration is not measured yet (S-D).
- **Dependency.** Until Identity B ships its view, every chain is
  `unsupported`, meaning no links, only notes.

**Neutral.**
- No change to capture, the Store schema, O2, O3, titles, the witness
  fallback or prompt and return unavailability.

## Changes to other documents

Applied on this branch:

- **ADR-008.** The launch-receipt and binding disposition is superseded for
  this site by this decision. The dispatch prompt and the return stay
  unavailable. The fixed coverage passage's third sentence no longer holds
  once a link can appear. Its replacement wording belongs to the designer.
  The architecture constraint is that the passage stays identical for every
  Session and says that a reported recipient is not delivery or completion.
- **ADR-011.** Section 8's allowlist and "never read" list gain the ARS-023
  statements and nothing else, and the journal route row gains the lookup.
- **ADR-012.** A `dispatchRecipient` profile contract and the
  `dashboard-dispatch-recipient` capability, held back until qualification
  passes. Source comparison facts H1–H11 are added to section 4.

Routed to their owners. This branch does not edit them.

- **DS-004 (designer).** Replace the row heading "Exact target also
  established and eligible" with the reported-recipient rule and the label
  **Reported recipient**. Provide the coverage passage replacing ADR-008's
  third sentence. State that an unbound dispatch carries no hint, and that a
  failed call is unbound. Note that "Exact target" is no longer the wording,
  because the target is reported, not established.
- **ADR-007 (architecture, at integration).** The table rows "Dispatch
  prompt, return, launch receipt, binding: Withheld (ADR-008)" become
  "Prompt and return withheld (ADR-008); reported recipient per ADR-014". Add
  the tool-entry wire key from ARS-023 section 8.
- **ADR-013 (its architect).** Rule 4's "Historical tool facts carry no child
  ID, so every eligible child in retained history gets a note, whatever
  Dispatch A decides" no longer holds. A historical call binds where its part
  and generations allow. The sequence consumes ARS-023 section 5 `target`.
- **Index and log** of `docs/architecture`: entries for ADR-014 and ARS-023
  and the amendments, consolidated at integration.

## Decision gaps

1. **Historical links versus BR-013** (requirement owner and Identity B
   owner, through General). BR-010 asks for links on historical calls. BR-013
   withholds any association whose generation attribution cannot be
   established, and forbids claiming that new metadata proves past identity.
   Where Identity B has no supported basis for unmarked history, historical
   calls stay unbound with notes. The operator should know that historical
   links may in practice be rare or absent until Identity B states its basis.
   This ADR does not choose a weaker rule.
2. **Identity B interface** (Identity B owner). ARS-023 section 6 states the
   three functions and four properties it needs. If Identity B cannot provide
   `existedAt` without recording recipients, dispatch links stay
   `unsupported`. Recording recipients would be the ungranted receipt.
3. **Coverage passage wording** (designer, DS-004). The architecture
   constraint is stated above.
4. **Failed calls** (architecture, later). OpenCode's failure path merges the
   pre-hook progress value into persisted metadata
   (`publish-stream-event.ts:121–125,390–399` at 2.5.1). That is unverified
   across all failure paths. Failed calls stay unbound until that is
   source-qualified and separately reviewed.
5. **Bounds and cost** (S-D). D = 500 and the 25 ms target are proposals.

## Confirmation

The fixture, stock and composition obligations are in ARS-023's
"Conformance verification". The decisive ones are:
- D7 and S6: no canary or part field reaches any Loom value or byte;
- D8: forks, siblings and other parents never bind;
- D9: an ineligible child is indistinguishable from a missing part;
- D10 and S4: no binding across a recreated ID;
- S1 on both builds: the hook's (session, message, call) key equals the
  persisted part key;
- S5: ADR-011's host-safety comparisons still pass with the lookup added.

**Reconsider if:**
- OpenCode adds an immutable, pre-hook recipient field or a call ID to
  subagent reports;
- `session_part` or the four JSON paths change in a profiled version;
- S-D misses its target;
- Identity B cannot supply the generation view;
- the operator changes the grant.
