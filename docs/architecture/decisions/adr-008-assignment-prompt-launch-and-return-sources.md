---
type: Architectural Decision
title: ADR-008 — Assignment evidence on the local site — dispatch prompt, launch receipt and subagent return
description: No existing eligible exact source exists for a native dispatch prompt, a call's launch receipt or a subagent return; the site shows none of them, claims no assignment binding, and offers no capture choice because no reliable receipt provenance exists at the pinned host.
tags: [architecture, history, dashboard, sessions, disclosure, assignments]
timestamp: 2026-12-16T00:00:00Z
---

**Status:** Accepted; launch-receipt and binding part superseded by
[ADR-015](adr-015-reported-dispatch-recipient-from-persisted-subagent-part.md)
(proposed) once that is accepted. As originally accepted, for the **static
unavailable disposition only**: the
dispatch prompt, the launch receipt and the subagent return are unavailable on
the local site, and no assignment binding is claimed. Nothing else in this
document is accepted: the withdrawn receipt choice stays withdrawn, and the
"future proposal" conditions are a description of a gap, not a request or an
authorization. The outcome is within existing authority and needed no user
answer. **No user choice is offered.** Static decision: no code, capture,
persistence, configuration or runtime change.

**Amendment (ADR-015; proposed, not implemented).** The operator granted
Dispatch A (`9d6784a9-cf6b-4d1f-9d34-fb2ee24e82a8`). It was then adjusted by
`b5ac80ef-1972-43f0-b3fd-b43269626bf3`, and the requirements are BR-010 and
OC-003 at `ed95113b`. Together they permit:
- a read-only, in-engine check of the persisted `session_part` and the
  parent and fork evidence;
- at dispatch finish, a private keyed fingerprint of the reported child.

Under
[ADR-015](adr-015-reported-dispatch-recipient-from-persisted-subagent-part.md)
and [ARS-023](../spec/ars-023-persisted-subagent-reported-recipient-lookup.md),
the **launch receipt** row below no longer means "unavailable" for this site.

Part A of ADR-015 (no database read) shows each retained `subagent` start
as a dispatch start (A0), optionally with its host outcome (A1), and no
recipient. Under Part B, a retained
`subagent` start, completed or failed, can show **Reported recipient** when
all of these hold:
- its start/finish pair is unique among the answer's eligible facts up to
  the read boundary (journal facts without rows of a different Session
  lifetime), decided at the answer's final release;
- both its author marks are matched to the caller (ADR-014), classified
  once, at the answer's final release;
- its finish carries ADR-014's reported-child mark;
- exactly one persisted part has the key;
- that part names a non-fork creation child of the caller;
- the child is independently in the eligible family;
- ADR-014's `recipientLifetime` is matched for that child, also at the
  final release;
- a usable, lifetime-bound control exists.

That realizes the receipt this decision's "future proposal" conditions
described: the transcript call's own persisted receipt, wording limited to a
reported recipient, and explicit user approval.
- **Retained:** only ADR-014's OC-003 mark. There is no raw ID, report copy,
  prompt or result. Dispatch itself retains nothing.
- **Hook value:** used only by ADR-014 to take that mark at finish, never as
  the recipient itself. The recipient always comes from the persisted part,
  so reason 1 below still holds for the link.
- **Calls without a mark,** including all earlier calls, stay unbound with
  family navigation only.

**Unchanged:**
- the dispatch prompt and the subagent return stay unavailable;
- Loom's own dispatch binding stays ineligible;
- nothing about delivery, a new run, effective instructions or completion is
  claimed.

**Superseded:** the fixed coverage passage's third sentence ("This site does
not show which call sent work to a child Session") and the rule "No entry
carries an assignment label, control or placeholder". Replacement wording
belongs to DS-004. It must stay identical for every Session and must say
that a reported recipient is not delivery or completion. Until the page
changes, the published passage stays as accepted.

**Current implemented behavior.** No assignment label, Dispatch prompt or
Subagent return disclosure exists, and none is planned. The page's fixed coverage
passage below is carried by the page (ADR-007 section 5), verbatim and identical
for every Session. Local page tests show it, and the controlled installed review
E2E-003 (assessment `8b81450e`, candidate `92e702e`) saw it in every Session it
exercised, with no assignment binding, prompt or return claimed. It is integrated
into the local line and not activated. The unmet promises under "What stays unmet"
stay unmet. The unmet promises under "What stays unmet" stay unmet.

**Acceptance record.** The targeted critic reconciliation of this revision
passed (QA `0a892887-7295-4a39-8b5b-8da94624c6ac`, same-session reassessment of
corrected commit `49ecb490f75f0dcab5a066e01c224fc1ed8b61f1`, blob
`8d4bec76ac19fc801db23fc8545d5e7268853255`, for the static unavailable
disposition only). The architect's handback is
`4ffa4481-4b58-4436-997a-769e84961acc`. Accepted by General on Timeline Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5`, task t3-3. Neither review observed an
installed host.

Sources: Loom at `30a2004e155ff9e5884d6a2c2b8035e44d672b34`, and OpenCode 2.5.1
at `d98c6c183c72d0f9aa66108721b2a27c04936df2`. The OpenCode lines cited for
`packages/core/src/tool/plugin/subagent.ts` and `packages/core/src/tool.ts` were
re-read from the public source at that commit. Other OpenCode lines come from
the t3-2 research (`5939a3f6`). Nothing was observed on an installed host.

This revision replaces proposal `96439cc` after critic QA `896242b7` (changes
required) and concern `16235ba5`. That proposal offered an in-memory "Started
Session N" link (L-1) built from values observed in a hook. Those values have no
reliable provenance, and the wording was wrong, so the choice is withdrawn (see
"Why no launch receipt is offered"). ADR-006 and ADR-007 are left to the
parallel tasks t2-1 and t3-1. This decision does not amend them. ADR-007 is
cited here by name only; its content is integrated separately, and nothing in
the accepted disposition depends on it.

# Assignment evidence on the local site: dispatch prompt, launch receipt and subagent return

## Decision

The local site shows **no dispatch prompt, no launch receipt and no subagent
return**, and claims **no assignment binding** of any kind. No existing source
holds any of them exactly, attributably and eligibly for this site:

- **Dispatch prompt: unavailable.** Loom stores only a digest. The stored text
  exists only in OpenCode's native message parts, which are excluded as raw
  native originals. Even that stored text is not the instructions the child
  actually worked from (see "Stored prompt is not the effective prompt").
- **Launch receipt (the recipient a call reported): unavailable** *(at this
  decision; now realized under ADR-015 from the persisted part, not the hook
  value; see the amendment above)*. OpenCode's
  result names a recipient Session. Loom sees that value only inside a hook,
  where other hooks may already have changed it, and keeps only a digest. No
  positive source establishes the receipt exactly for the call the transcript
  shows.
- **Subagent return: unavailable.** It exists only in native messages.
  OpenCode's report is tied to the child, not to a call: it carries no call ID.

Parent and Child Session links (ADR-005 B1) remain the only child navigation.
They state family only, never which call sent work to the child.

**Common coverage note (accepted wording; carried by the page; seen in the controlled installed review E2E-003; not activated).**
The page's coverage note has one fixed passage, identical for every
Session and independent of any Session's contents:
"Dispatch prompt unavailable. Return unavailable. This site does not show which
call sent work to a child Session." No entry carries an assignment label,
control or placeholder. The journal does not say which entries are dispatches,
so a per-entry label would reveal that.

## Satisfies

- [BR-010: Installed Session timeline increment](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md):
  "a child relationship alone proves neither the assignment text nor
  successful execution". This is preserved: nothing is inferred from family,
  timing, names, flags or text. **Not satisfied:** Increment verification's
  "follow a native assignment into child evidence" and "inspect an original and
  return". See "What stays unmet".
- [DS-004: Timeline · Assignments](../../design/design-spec/ds-004-loom-ltd-journal.md):
  the disclosures require "actual, individually eligible values tied to that
  exact call". None exist, so none is shown. "Return unavailable" is said once,
  for every Session, where disclosure permits.
- [OC-003: Protected source and derived-report access](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new capture or retention, and none is proposed.

Authority on Timeline Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`:

- Show the actual prompt and return only from an eligible, correctly attributed
  source: `cfd42b2a-792b-4485-ac78-2dc26242d85b` and
  `cbbab647-b48e-4782-bf26-af4913808af3`.
- No raw native originals and no new capture: `cbbab647` and
  `a47d738d-b9d3-485d-b7e4-77e91ca44501`.
- No eligible exact prompt or return, and child progress that does not prove
  dispatch: `5368e0c1-de71-463c-b09a-6733193e5278` and
  `3b0c250e-a0d0-40d6-8a2b-ff28c01e6f11`.
- Family links state family only: B1 `6f9cb905-1ac4-4529-8bc1-7b56a01acc9a`.
- Feasibility research: `5939a3f6-1936-4bee-87a3-4f436ca02eff`.
- This revision's review: QA `896242b7-677b-4698-ad3e-d5be391cdc3f` and
  concern `16235ba5-4b72-4338-85c6-8136e2f49600`.

## Where each item exists today

| Item | Exact value exists | Held by Loom | Bound to one call |
| --- | --- | --- | --- |
| Dispatch prompt | **Native only.** In the parent's tool-part input (t3-2: OC `message-updater.ts:317–379`), and as the text passed to the child (OC `subagent.ts:165–173`) | Digest only (`src/context.ts:335`). Loom's own dispatch tool keeps `prompt_sha256` only (`src/engineering-dispatch.ts:8–16`) | Natively, the tool part belongs to its call |
| Launch receipt | **Native only.** The result `{ sessionID, status: "running" }` and `metadata { sessionID, status }` (OC `subagent.ts:19–28,188–194`), persisted as the call's tool part after every after-hook has run (OC `tool.ts:288–303`) | Digest of the result (`src/context.ts:348`), observed inside Loom's own after-hook (`src/plugin.ts:2520–2533`) | Natively, but see below for why Loom cannot establish it |
| Subagent return | **Native only.** The child's last assistant text, and the parent's synthetic background-result message when delivered (t3-2: OC `subagent-report.ts:57–74`, `completion.ts:66–95`) | Nothing | **No**: the report carries child, agent, description and time, but no call ID (t3-2: OC `subagent-report.ts:196–216`) |

Loom's own dispatch binding was checked and is **not** eligible. For calls made
through Loom's dispatch tool, the optional learning store keeps a parent →
child → input-message binding (`src/engineering-dispatch.ts:8–16,48–53`;
`src/plugin.ts:1292–1320`). That store is not covered by the ledger witness, so
it has no occurrence-bound release basis. Those calls make no journal fact,
because Loom's hooks skip Loom tools (`src/plugin.ts:2506,2521`). The binding
stores the prompt as a digest and explicitly infers no completion
(`src/plugin.ts:1320`).

## Stored prompt is not the effective prompt

Even where the exact stored prompt exists natively, it is not proof of what the
child worked from:

- A new child receives the text with a fixed prefix ("You are a subagent spawned
  by another session.") (OC `subagent.ts:168–171`).
- A follow-up passes the bare prompt to an existing child, finished or running.
  A follow-up to a running child **joins its current run** (OC
  `subagent.ts:41–43,56,111–125,160–172`).
- Hooks may rewrite the call's input before it runs. The subagent tool itself
  rewrites empty fields (OC `subagent.ts:200–209`), and before-hooks run for
  every call (OC `tool.ts:258–259,371–384`).
- The child's agent, model and system context also shape its instructions (OC
  `subagent.ts:126–150`).

## Why no launch receipt is offered

A launch receipt could only ever say "this call **reported** Session N as its
recipient". It cannot say that a new child or a new run started, what
instructions took effect, that work was delivered, or that anything completed:

- A follow-up to an existing child reuses it (OC `subagent.ts:111–125,143–144`).
  A follow-up to a running child joins that run (OC `subagent.ts:56,160–162`).
- The tool returns `status: "running"` straight after admitting the prompt
  (OC `subagent.ts:165–188`). Completion is reported separately, and the report
  has no call ID.

There is also no positive basis for even the reported recipient at the pinned
host:

1. **The hook value is not the receipt.** OpenCode builds the after-hook event,
   runs every registered after-hook, and then persists whatever the event holds
   (OC `tool.ts:288–303`). Loom cannot know whether another plugin's hook ran
   earlier and changed the result or metadata. What Loom observes is therefore
   not established as the value OpenCode recorded for the call.
2. **The call may not be the transcript's call.** A before-hook can redirect a
   call to another tool (OC `tool.ts:371–384`). Nested `tool.call` invocations
   get their own call IDs and hooks, distinct from the call the transcript shows
   (OC `tool.ts:389–407`). Whether a nested call can reach the subagent tool,
   which is registered with `codemode: false` (OC `subagent.ts:76`), is
   **[unverified]**. Neither the tool name nor the `codemode` flag nor the
   call's ID shape proves a top-level call.
3. **Loom's pairing is not proof.** A finished row may be unmatched or
   ambiguous (`src/store.ts:481–517`). No join across such observations is
   allowed.
4. **The authoritative value is a native original.** The persisted tool part is
   the exact receipt, but reading it is a raw native read. That read is excluded
   for this site, and the plugin SDK offers it only to the calling Session's own
   native caller (`src/plugin.ts:1545–1557`).

Because no reliable provenance exists, offering a choice would not enable a
supported capability, so **no choice is offered**.

A future proposal would first need **all** of these. They are listed only so
the gap is clear, not as a request to capture anything:

- A positive native source that gives the exact persisted receipt of the
  transcript's own call. Examples would be an immutable host receipt or a
  reader-scoped native read, under the occurrence binding. Opaque, redirected,
  nested and unmatched invocations would be omitted.
- ID-only, in-memory retention for the serving instance's life, released only
  under the B1 conditions (immutable `parentID`, no fork, both journals
  verify, handle room).
- Wording limited to "Reported recipient: Session N".
- **Explicit user approval of what any receipt display reveals.** Showing a
  receipt on an entry reveals that the entry was a **subagent call** (a tool
  category ADR-007 withholds). It also reveals that **its after-hook reported
  completion**. Both hold **even if the user chooses ADR-007's O-2** (no
  outcome shown). This would be an exception to ADR-007, and only the user can
  approve it.

Even then a receipt would not prove a new child, a new run, effective
instructions, delivery, completion or a return.

## What stays unmet

| Promise | State | Owner |
| --- | --- | --- |
| BR-010 Increment verification "follow a native assignment into child evidence" | **Unmet**: family links only, with no call-level edge | General reports it to the user; acceptance meaning for M4 belongs to the requirement owner (specifier, with the user through General) |
| BR-010 "inspect … available originals" and "inspect an original and return" | **Unmet**: native originals withheld | Requirement owner, through General |
| DS-004 Assignments: Dispatch prompt and Subagent return disclosures, "Link to a later return", launch receipt label | **Not built**: no eligible values. The common coverage note says "Return unavailable" | DS-004 delta after acceptance |
| M4 "assignment-to-child drill-down" on genuine work | **At risk / unmet as written** | General and the user |
| t3-2 native assignment feasibility | Complete as research (`5939a3f6`), and relied on above. It decided nothing | — |
| M2 Plan view | **Independent** of this decision | t2-1 onward |

## Options and comparison

1. **Unavailable with a common coverage note, and no choice offered
   (chosen).** It keeps every exclusion and claims nothing without positive
   provenance.
2. **Offer an in-memory receipt from the after-hook (L-1 in `96439cc`).**
   Withdrawn. The hook value is not established as the recorded receipt, the
   call may not be the transcript's, "Started" is false for follow-ups, and it
   would reveal the subagent category and completed status without approval.
3. **Infer an edge from family, timing, names or creation order.** Rejected:
   it does not bind, and reuse breaks it (BR-010, DS-004).
4. **Release Loom's own dispatch binding.** Rejected: it has no witness basis,
   it covers Loom-routed calls only, and it makes no journal fact.
5. **Capture the exact prompt and return.** Not offered. It would reverse the
   accepted exclusions, and the return still could not be bound to one call.

## Consequences

- **Positive:** nothing is claimed about assignments without exact,
  attributable provenance, and the common note keeps the missing evidence
  visible in neutral form.
- **Negative:** the assignment part of BR-010's increment and of M4 cannot pass
  as written.
- **Neutral:** no runtime change. The only page change this decision asks for is
  the fixed sentence in the coverage note, which the page carries.

**Reconsider if** OpenCode provides an immutable, reader-scoped receipt for a
transcript call or adds a call ID to subagent reports, or the user changes the
exclusion of raw native originals or the no-new-capture rule. Any such change
needs its own decision and explicit user approval of the receipt exception
described above. *(Exercised: the user approved Dispatch A,
`9d6784a9`; see ADR-015. The prompt and return parts of this decision are
not affected.)*

## Confirmation

The targeted critic reconciliation required before acceptance is recorded in
the status section above.

The page is checked locally (`tests/dashboard-entries-native.test.ts`
case 24 for the passage; the closed-wire cases for the page accepting no assignment
key; the family-link tests in `tests/dashboard-page-native.test.ts`). The response-byte
checks belong to the reviewed t3-4 owner tests. The conditions are:

- No response byte holds prompt, return, description, recipient, child-by-call
  or native call data.
- The coverage passage, including "Return unavailable", is identical for
  every Session.
- No entry carries an assignment label, control or placeholder.
- B1 family links behave as accepted.

Installed proof of this negative outcome belonged to M3's end-to-end review
(E2E-003), which passed as a controlled run: the passage appeared identically in
all exercised Sessions, and no response held a prompt, return or assignment edge or
disclosure. That is the controlled run only; the site is
not activated, and nothing claims a genuine-work or other-host conformance.

## Changes to other documents

Applied in the local integration that accepted this decision (documentation
only):

- **DS-004:** a section "Assignment evidence on the local site (ADR-008)" states
  that the local site shows no Dispatch prompt, Subagent return or launch
  receipt, and records the fixed coverage passage as proposed wording for the
  page's next change. The intended Assignments design in DS-004 is unchanged.
- **ADR-003 "What can a selected Session reveal?"**: a pointer to this
  decision.
- **ADR-005 and ADR-007:** no change.
- **BR-010:** no change. The M4 acceptance meaning of the unmet criteria goes
  to the requirement owner.
