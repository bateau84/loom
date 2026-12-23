---
type: Architectural Specification
title: "ARS-025 — Family dashboard projection and wire"
description: "Family dashboard wire for roots, Timeline, Recorded activity, Actions and Plans. Covers owner handles, return, attribution, limits and shared route lifetime. Section 3.1 proposes compact retained calls with phase-specific evidence, receipt-backed skill names and stale-read checks. The BR-010 amendment proposes newest-first Timeline order and the exact admitted directory path on rail groups."
tags: [loom, dashboard, family, timeline, statistics, wire, specification]
timestamp: 2026-12-23T00:00:00Z
---

# ARS-025 — Family dashboard projection and wire

**Status:** Proposed contract. Section 3.1's approved grouping is unchanged by
the proposed requested-name extension in 3.2. Neither relies on the
earlier implementation claims below. Only 3.2 extends capture, under
`05bdcade`; neither enables recipient links or tracking. Section 2's ARD-022
amendment (the rail's `group`, the `history-unavailable` body) and section
12.6's order for it are implemented on local, unreleased branches (ARD-022
"Implementation status"); the rest of this status line is unchanged.
The BR-010 amendment at `450a3c77` (newest-first Timeline order in
section 3 and 4.2, and the admitted directory path on rail groups in
section 2) is a proposed contract and not reviewed. Its server half for the
retained and O3 Timelines (newest-first order, the fixed upper edge of
section 3.3, `paired_entry` on the later member, the O3 `upperSeq`, `head`
and split-tie `group`) is implemented on a local, unpushed branch. The
browser half for the Timeline (newest-first decoding of both chains, the O3
time-and-count restore, at most two fresh restarts on `changed`, and focus
rules 1–5) is implemented on the same branch (`86f06430`, tests
`c18eee5a`) and qualified in Chrome against the real owners. A follow-up
on that branch (`cd6b4b3a`) reads focus at the render that replaces the
rows (rules 2 and 3 no longer use the focus held when the page was asked
for) and lets an interrupted entry link or named return keep its pages,
its target, the same continuation on Retry and the fresh restarts it had
already used (section 6). A second follow-up (`a643c802`) charges a
restart when it is issued, makes it the only one in flight and retires the
changed chain's cursor and rows at once. The directory
half (the admitted `path` on rail groups, with the page's labels and path
disclosure in section 2) is implemented on a separate local, unreleased
branch (`016c87e4`, based on `983f817f`). A local integration branch
combines the three and both follow-ups. Neither it nor any part has been
reviewed independently, and installed-host acceptance is not claimed. Every release
gate is open.

Proposed contract for parallel page and owner work, revised
for reviewer findings `5f192d30` and `df7d70e8` on `1fa4a3f`, and extended
by sections 11 and 12 for the route composition handoff, then corrected
for critic QA `a4779e9c` findings 4 and 5 and its follow-up `303718c0`,
and amended for findings 1–3 (O3) under ARS-024 section 7.4 and the
user's Option A. O3 is approved by critic QA `dde20735` (static) for an
isolated, dormant owner implementation only, read together with ARS-024
at `66a0eb2`; the rest of sections 11 and 12 is still under review. The route
assembly of section 12 is implemented locally (below); the rest is as it
was. It adds no route, gate or scope. Integration stays under
ADR-014's slice holds (F4, F5) and ARS-024's Confirmation.

**Implementation status of the route assembly** (Action `e3d57090`, local
branch `bc-session-handle-routes-assembly-e3d57090` over `0ae762c` and the
reviewed browser `14572ff`; unpublished, default off, not reviewed
independently). Sections 12.1, 12.2, 12.4 and 12.9 are implemented in
`src/dashboard-routes.ts` and `src/plugin.ts`:
- the plugin composes ONE set of owners per lifetime, when the placement
  reader binds, over its one registry, roots bridge, reader slot, witness,
  entry codec and `EngineeringHistory` (`composeDashboardOwners`); until
  then, and for good when the reader never binds, every route answers the
  one unavailable body;
- every Session-handle route (rail, select, Timeline, entry, statistics,
  Actions, Plan) and the page switch together; the legacy handle table,
  catalog, journal and Actions owners are no longer built or served;
- the Timeline route asks `WitnessAccess.holds` first, hands X's refused
  record to the one O3 `answer(request, send)` on every entry, and each
  owner serializes in its own synchronous `send` (12.9);
- both production capabilities are DISABLED: the mark gate is the unchanged
  release gate (no profile lists `session-fingerprint-read`), so no
  fingerprint SQL or private schema is used, and the reported-recipient
  capability is passed as `() => false`, so no recipient candidate is
  selected and no host batch is asked;
- the fixed coverage passage ends with the Part B-off sentence "Dispatch
  calls aren't linked to child Sessions." in every view (DS-004).

Not done here: independent review; ADR-017 integration; any activation or
unqualified grant; migration of the legacy-owner tests that still compile
against the retired `startDashboardListener(port, { catalog, journal,
actions })` shape (listed in the Action's handback). Proof:
`tests/dashboard-routes-assembly-native.test.ts` (the real plugin, listener
and page), `tests/dashboard-page-native.test.ts` (50 pass on this wire).

**Revision for BR-010 at `450a3c77`** (operator preview feedback on
`983f817`). It adds no route, request field, stored state, log, capture
or access, and changes neither Plan order nor statistics.

| Requirement | Change | Where |
| --- | --- | --- |
| Newest first across real pages, ties kept together in a stable order, undated items apart, the same for child creation notes | One shared order is reversed for comparable times only. Ties keep their existing internal order, and the undated group stays last. The O3 projection follows the same rule. A chain browses below a fixed upper edge set by its first page | 3 "Order and groups", 3.3, 4.2; ADR-013 rule 4; ADR-005 |
| A paired call stays at its start, also when the start arrives on a later page | `paired_entry` is still placed on the later member in raw order, and that member is now usually the start. The owner decides "later" with the shared order, not with its own time comparison | 3.1 |
| Show the working directory of each admitted group, with the full path available | A rail `directory` group gains `path`: the exact directory its token was computed from. The token is still the only group identity. Nothing else is released, and no other route carries a path | 2 |

**Revision for critic QA `2f99f0e6`** (concern `d864f2cc`, on
`8dbe3b9c`). The wire, privacy rules and the user's decisions are
unchanged.

| Finding | Change | Where |
| --- | --- | --- |
| One unrelated append before each continuation made every later page `changed`, so **More** and an exact return could never reach an older occurrence that is still available | A chain browses below a fixed upper edge set by its first page. Later pages leave out only facts and notes that are provably added after the edge, strictly newer than it and unrelated to the chain. Anything else still gives `changed`: consumed edits, ties at the edge, receipts, mates, bindings and rows that are not provably added. Fresh admission, lifetime and association checks run on every page. A search restarts at most twice on `changed` | 3, 3.1, 3.3, 4.2, 5, 6; ADR-013, ADR-005 |
| The O3 decoder `parseWitnessed` still required oldest first, and an O3 restore by row count stops short after newer activity | Both are seams. The O3 restore uses the last loaded row's time, kept in memory only | 3 "Page", 4.2 |
| Focus with no new visible row and in the start-first direction was unspecified | Five ordered focus rules covering both pair directions, continuation and terminal | 3.1 |
| An undated retained fact was required, but the journal cannot produce one | Undated occurrences are defensive. Neither undated facts nor undated notes can come from the composed owner; they are proven at the module and wire boundaries | 3, Confirmation item 1 |

**Revision for critic follow-up on `dbe4a363`.** The fixed edge for
unrelated committed facts, fresh authorization and scope are unchanged.

| Finding | Change | Where |
| --- | --- | --- |
| A child's native creation time was used as proof that its note was added after the first page. It does not prove that: the child may have existed but been refused, linked or over a bound, and the time comes from another writer's clock | Notes are never left out. A note above the edge takes ordinary stale handling and gives `changed`. `newestChild` and the family-read creation maximum are removed; no child inventory is tracked | 3, 3.3, 5, Confirmation item 4 |
| O3 splits a tie group of 51 or more, but its position bound only the consumed prefix, so a new equal-time member could be served inside the split group. A restore by time alone could also stop or overrun inside such a group | The O3 position binds the boundary as `resumes` does: a `group` digest inside a split group, and no kept equal-time row after a whole one. The restore keeps the last time T and the count k of rows at T, and reads until k rows at T, an older row, or the end | 4.2, Confirmation item 4 |

**Revision for `5f192d30` and `df7d70e8`.**

| Finding | Change | Where |
| --- | --- | --- |
| An ordinal could restore a different but identical recipient call after the prefix changed | The return identity is the fact's sealed `entry` plus the child handle; a note's identity is the parent, the relationship and the child handle. The ordinal is a search hint only | 6 |
| Unconditional "superseded gives changed" and the first-page mappings conflicted with ARS-024 section 6 and section 9 | One ordered precedence: the fresh-read checks of ARS-024 section 6 first, then the release table of section 9. A superseded handle gives `changed` only when the ID is admitted now; otherwise the journal rule applies | 4 |
| Today's witness facts cannot tell a shown row from a qualified one (V17) | The O3 body gains `tracking` and a per-row `attribution`; titles are always null | 4.2 |
| An O3 continuation was not distinguished from a fresh fallback | An O3 body that answers a retained request is a fresh first page; an O3 continuation pages ordinarily, and a scope switch is `changed` | 4.2 |
| A supported empty partition versus unknown; omission disclosure | A zero inside a counted state is a recorded zero; unknown is never zero; no omission is sent (BR-012 does not require one) | 7 |
| `by_work` | Taken from the finest groups, never aggregated by visible label | 7 |
| Exact observed wire | Example bodies | 10 |

**Revision for the route composition handoff** (Action `e3d57090`,
architect handback on `4bf5b1a`, base `35a03b8`). It closes two gaps that
blocked wiring the routes onto one registry. No hold is lifted, nothing
is implemented, and no grant is added.

| Gap | Change | Where |
| --- | --- | --- |
| The Actions and Plan routes had no wire for O2: ADR-014 section 5 and DS-004 require qualified Action ties and Plan context to be labelled, and ADR-006's body has no attribution | The list sends each kept tie with its attribution; the Plan sends the Action's association attribution; both send `tracking`. Progress withholding is unchanged. A Plan task link is released only as an ARS-024 section 9 rule 2 reporter control | 11 |
| The interface rulings for one registry lifetime were not recorded | One registry, bridge, reader slot, entry codec and EngineeringHistory per plugin lifetime; one handle space switched at once; one tracking decision; which table owns an O3 continuation; who reads the O3 first page's family and how its parent evidence is guarded; the entry route's reads; the statistics journal; the family capability assumption | 12 |

**Correction for critic QA `a4779e9c`, findings 4 and 5 only** (critic
Session `ses_d758e6cafffeVocqtZbgTPUGTS`, on `3540b0e`). It adds no access,
relaxes nothing and wires nothing. The O3 conflict of concern `0c357582`
is not addressed here. Sections 4.2, 12.4 and 12.5 are unchanged and wait
for a separate ruling (Confirmation).

| Finding | Change | Where |
| --- | --- | --- |
| 4: reporter issuance ran after the viewer's tie classification, so a T4 from this answer's own read could leave a new-lifetime tie inside the old window. The roster preflight and the final read were not separated. Only linked, eligible reporters reached issuance, so admitted reads were dropped. The release guard and the write could be split by a Promise | A preflight that releases nothing, then one final `bridge.source.decide`: issuance over every admitted read first, then `tiesOf`, `sessionPlan` and the per-task decisions. The release guard (V27b), serialization and `send` run in one synchronous block, and the same holds for every non-O3 owner | 11.3, 12.9 |
| 5: handles could be accepted by native ID, and fall back, before exact binding was checked. The question target's identity and path check were not required. Supplying the reader with the gate off would run the F2 lookup without a successful binding | Action handles and retained continuations open only with the exact Session handle, decided before any read or fallback. Both the entry route's X and its question target t need `id` and `isLocal`. The optional lookup runs only while `lend()` is non-null; otherwise reads are placement-only | 11.1, 4.1, 5, 12.1, 12.3, 12.6 |

**Follow-up for critic QA `303718c0` and concern `78531b22`** (on
`8fd96b7`, finding 5 narrowed). This adds no access and changes no O3
section.

| Finding | Change | Where |
| --- | --- | --- |
| `8fd96b7` withheld every question link under a null `cur`. That contradicts section 4.4, ARS-024 rule 1 and `src/entry-question-link.ts:239–244` at `c8e8f6c` | Only the cross-Session control needs a known `cur(t)`. The eligible own question is decided by rule 1 under X's boundary. An X that is not admitted stops the route before any probe of the question's Session | 12.6 |
| An empty placement reader slot and a missing mark owner were described together | An empty slot is unavailable on every route. A ready reader with no lending mark owner is placement-only: served, unestablished, rule 1 links kept, cross-Session controls withheld | 12.3, Confirmation |
| The Plan wording did not bound what issuance may change, or separate a withheld control from a failed answer | Issuance may only narrow by T4. A withheld control removes one task's link and the Plan is still sent. The cases where the whole answer fails are listed | 11.3 |

**O3 for critic QA `a4779e9c` findings 1–3** (concern `0c357582`) on
`687447b`. It adds no activation, permission, access, retention or shared
configuration.

| Finding | Change | Where |
| --- | --- | --- |
| Fresh admission of O3 targets lost links when they moved, and the creation-time inequalities were not V35 | Tracking on: ARS-024 section 7.4 at `3899d94`, with no fresh placement or issuance for targets, target evidence from its own capture binding through `handleOf`, and equality only | 12.5 |
| A new child of a refused replacement could point at the old, still-current handle | X's guard applies to both directions. A refused replacement, a superseded reference, or no record gives no links. Unbound rows on a refused replacement are not sent | 4.2, 12.5 |
| With tracking off, the V17b rule excluded every witness row | The user's Option A, as ARS-024 at `7bb8e39` realizes it. Unbound rows inside the live window are sent with `attribution: null`. On a refused replacement no row is left, and the answer is unavailable. Links go only to targets admitted fresh, issued in the same answer and with a row shown, so moved targets stay unlinked | 4.2, 12.5 |
| (with the above) | Guard and `send` in one synchronous block; O3 tokens bound exactly to their handle; no fallback substitution between modes, generations or tables | 4.2, 12.4, 12.5, 12.9 |

**O3 handoff reconciled with the owner at `d91a6e59`** (reviewer
assessment `91db4f59`, concern `0babde63`, static). The implementation
already conformed; the text named an obsolete interface. No rule,
permission, access, retention or configuration changes.

| Finding | Change | Where |
| --- | --- | --- |
| The text had the route run the family preflight and call `WitnessAccess.page` | `WitnessAccess.answer(request, send)` runs the preflight inside the owner and calls `send` once. The route makes no family read. The three entries and `refused` are unchanged, as are the single synchronous guarded handover and the 50-read ceiling | 12.4, 12.5, 12.9, 12.10 |
| The shared witness and the recipient capability were not recorded | `SessionWitness` is added to the shared instances. The Timeline owner's `recipientCapability()` is an explicit decision, independent of tracking, and disabled by default | 12.1, 12.3, 12.10 |
| Two statements contradicted the owner (reviewer `ses_d74d29ffdffeX5ydGjldcyfpKM`, at `41a7d62`) | A failed condition 1–3 prevents the family preflight; a failed condition 4 or 5 withholds links after it. A disabled recipient capability skips recipient candidate selection and the host recipient batch only, not X's admission read or the ordinary family read | 12.3, 12.5, Confirmation |

**ADR-016 status reconciled with reviewer handoff `20360b83`** (on
`782a073`). Only the evidence statement changes: no rule, permission,
access, retention or configuration.

| Finding | Change | Where |
| --- | --- | --- |
| The owner wiring was cited as failed (`f754563d`), with unreviewed follow-up proofs | `20360b83` supersedes `f754563d` and passes the wiring, its composition and its preservation, by static and retained-log review only | 12.10 |

**Composition and minor alignment for critic QA `dde20735` and concern
`7b9312fb`** (on `f2863f3`, composed over `fd1d394c` with ARS-024
`66a0eb2` and BR-013/DS-004/SC-011 `1bf1236`). It adds no permission,
access, retention or configuration, and changes no rule.

| Finding | Change | Where |
| --- | --- | --- |
| Section 12.5 still pinned ARS-024 at `7bb8e39`, and the Confirmation still delegated the contrary veto to ARS-024 | ARS-024 section 7.4 condition 5 at `66a0eb2` is cited as the controlling check at X's end and the target's end, and the stale "owed" paragraph is removed | 12.5, Confirmation |
| ARS-024's K-off oracle called an unavailable snapshot "unplaced", which ADR-011 already uses for an owner with no workspace | ARS-024 renames the failure label "placement unavailable". The admission rule is unchanged, and this section already says "unavailable placement" | ARS-024 section 7.4 |
| `dde20735`: refresh W(G) for the pinned H in the final read, and never substitute a current handle | Stated in the release block | 12.5 |
| The ADR-016 wiring of the O2 sites was described as separate future work | It is present at `fd1d394c`, and its review state is cited | 12.10 |

**O3 correction for critic QA `3df72cb9` finding 2** (concern `0696e570`)
on `08840ce`. It adds no permission, access, retention or configuration.
Finding 1, the contrary-evidence check, is ARS-024's. It was owed at
this revision and is now ARS-024 section 7.4 condition 5 at `66a0eb2`
(answer `163b4c57`), adopted below.

| Finding | Change | Where |
| --- | --- | --- |
| X's refused-replacement evidence rode the nullable first-page family input. So it was missing exactly on a mismatch, a retained fallback and a continuation | A separate `refused` input on every O3 entry, handed beside every `journal-rule`, independent of `family`, with no second read of X | 4.2, 12.5, 12.10 |
| A target's handle could be re-selected after the native awaits | Pin `{T, gT, HT}` before the first await, and use only that pin. A same-time generation that becomes current meanwhile is never chosen | 12.5 |
| With tracking off, placement and issuance ran for every candidate | Only genuine family targets get the path check, placement and issuance | 12.5 |
| With tracking off and no admitted target, no owned read was named | `WitnessAccess.page`'s own `Store.ownerRead` with a confirmed end, also for zero candidates, a continuation and a fallback | 12.5 |
| H-current was not scoped | It is a link guard only: a superseded H drops links and keeps its rows | 12.5 |
| The read ceiling was stated only for candidates | At most `FAMILY_READ_BOUND` native Session reads per O3 answer, X's included | 12.5 |

**Consumer clarification for the page at `06cf0ce`**, which also aligns the
summary flagged by minor concern `e6ac940e`. This changes no access or
server behavior and no O3 section.

| Question | Ruling | Where |
| --- | --- | --- |
| Can `action.attribution` differ between the list and a later Plan read? | Yes, in either direction, legitimately. The page shows the changed view for that Plan, never two labels and never an unexpected answer | 11.2, 11.4 |
| `tracking` differing, or a task link with `tracking: false` | Impossible under 12.3, so the answer is malformed, not changed | 11.2, 11.4 |
| Interior ADR-006 key order | Not normative: closed sets, no order | 11.2 |
| O2 under a superseded handle versus the page's no-repost rule | Both hold: the server serves O2, and the page does not post a handle it knows is superseded | 11.4 |
| `e6ac940e`: the task-links summary said a reporter never changes the viewer | Issuance may narrow by T4 before classification; nothing afterwards changes the viewer | 11.3 |

## What this does and why

The family dashboard needs one wire contract that the owner and the page
can build at the same time:
- **the rail** lists only top-level Sessions;
- **the Timeline** shows one ordered sequence of the Session's facts and
  its children's family notes, with dispatch outcomes and reported
  recipients;
- **Recorded activity** shows one inclusive answer for the Session and its
  eligible descendants;
- **Related Actions and Plan** show the Actions and Plans tied to the
  lifetime the handle names, with each tie's attribution (section 11).

Section 12 says how all of these routes share one Session registry for
the life of the plugin, so a handle issued by one route means the same
lifetime on every other route.

The decisions already exist: ADR-013 (family read, sequence, continuation,
walk), ARS-023 B8 and B10 (dispatch), ARS-024 (handles, release checks),
ADR-014 section 5 (attribution) and DS-004 at `5922dc8a` (what the reader
sees). This specification fixes the bytes between them. It reuses the
existing routes, request bodies and fact shape, and changes only what
those decisions require.

**One normal example.** The reader opens Session X. The page posts
`{ "handle": hX }` to `/catalog/session/timeline`. The owner reads X's
whole child list (F), admits the children, issues their handles, and
returns 50 occurrences:
- a `subagent` start, with `dispatch.outcome` `"completed"` and a
  `reported_recipient` naming child c;
- two facts at the same time, both with `tied: true`;
- a **Child Session created** note for child d, created at 10:02;
- `family: "links"`, and a `continuation`.

The page numbers the two child controls "link 1" and "link 2". The reader
opens link 2. The page stores the return key (section 6). On Back, it
reads the chain again from the first page and refocuses link 2.

**Important limits.**
- No response carries a native ID, ledger `seq`, record ID, digest, raw
  count, reason, limit signal, slug or fingerprint.
- Different-lifetime facts are never sent.
- Attribution labels appear only when the owner supports tracking.

## Satisfies

- [BR-010, newest-first Session Timeline and directory group display](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md)
  at `450a3c77`:
  - "Show comparable Session Timeline events newest first" through "This
    changes neither Plan order, statistics, evidence eligibility nor
    capture": section 3 "Order and groups" and section 4.2 (order, ties,
    undated items, notes, paging, reading order); section 6 (exact links
    and returns, unchanged); sections 7 and 11 are unchanged.
  - "A finish shown with its start can be newer than entries above it":
    section 3.1.
  - The left menu's working-directory display for known admitted groups:
    section 2. The wire releases the path; how much of it fits, the
    abbreviation and the hover, keyboard and touch disclosure are DS-004's
    (draft `88ce2398`, "Directory disclosures"), within section 2's rules.
  - The verification paragraph ("Verify starts A, B followed by B's
    finish and A's error ...", the continuation traversal and the two
    same-name directories): Confirmation, "BR-010 at `450a3c77`".
- [BR-010, compact tool calls and call labels](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md) (Installed Session timeline increment)
  at `e55f879b`: section 3.1 covers retained pairs and existing eligible
  skill receipts only. Section 3.2 specifies the separate `05bdcade`
  request-name direction under [OC-003's narrow exception](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md) (requested subagent name exception).
- [QS-006](../../requirements/quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md):
  bounded traversal, identity, access and return checks in 3.1 contribute
  to, but do not replace, its full planned/unplanned investigation.
- **BR-010** (at `ed95113b`): immediate-family navigation through notes and
  reported recipients, the Family A boundary without a threshold signal,
  continuation that never splices (sections 3–5).
- **BR-012**: one inclusive tally, a subtotal, separate team and tool/load
  states, attribution kept apart from scope (section 7).
- **BR-013**: different facts excluded, unestablished facts provisional,
  one handle per lifetime (sections 3, 6).
- **OC-003**: nothing private on the wire (all sections, "Important
  limits").
- **DS-004** at `5922dc8a`: "Project and Session navigation", "Session
  titles and lookalikes", "Dispatch and family navigation", "Recorded
  activity across the family", "Recovery and continuity".
- **ADR-013** rules 1–9; **ARS-023** B7, B8 and B10 at `2b1d7dc`;
  **ARS-024** sections 6, 9 and 13; **ARS-022** sections 1–6 and 8.6.
- **ADR-014** section 5, rows "Action ties" and "O2", and **DS-004** "When
  a Session moves or is replaced" and "Plan · what was intended": per-tie
  and Plan-context labels, excluded different-lifetime ties, fresh
  reporter links (section 11).
- **ADR-006** wire, release block and independent exclusions, unchanged
  except for the added keys; **ADR-007** section 4 cutoff and roster
  loop, with condition 2 superseded as section 11.3 states.
- **ARS-024** section 14.1 at `4416f5e` (one registry per lifetime) and
  **ADR-016** (one outermost owned read per answer): section 12.

## 1. Common rules

- **Routes and requests are unchanged** (`src/dashboard-listener.ts:18`):
  `POST` with the existing origin, header, `application/json` and
  1,024-byte body rules. A malformed body is 400, and everything else that
  fails the listener's checks is 404, as today.

  | Route | Request |
  | --- | --- |
  | `/catalog/sessions` | `{ "continuation"?: string }` |
  | `/catalog/session/timeline` | `{ "handle": string, "continuation"?: string }` |
  | `/catalog/session/statistics` | `{ "handle": string }` |
  | `/catalog/session` (select) | `{ "handle": string }` |

  The entry, actions and plan routes keep their requests. Their bodies
  change only as sections 4.4 (entry) and 11 (actions, plan) state.
  Select keeps its request and its success and unavailable bodies, and
  gains the `changed` body that ARS-024 section 6 already requires
  (section 2.1).
- **The one unavailable body** is `{"status":"unavailable"}`, byte for byte,
  for every kind of unavailability on every route (`src/session-journal.ts:38`).
- **Session identity** is ARS-022's `{ "handle": string, "title": string |
  null }`, exactly these two keys, in this order.
  - `handle`: 64 lowercase hexadecimal characters, issued per generation by
    this answer's own `issueAnswer` (ARS-024 section 13). No answer names
    a Session it did not admit in that same request.
  - `title`: `releasedTitle` of the native record that admitted that
    Session **in this request** (ARS-022 sections 2–4):

    | Position | Admitting record |
    | --- | --- |
    | rail row | that root's row in the native list page |
    | viewed Session (`session`) | its own admission read |
    | family note child, reported recipient | that child's row in F |

    `null` is shown as **Title unavailable**. An O3 (`this-instance`)
    answer always has `title: null` for every identity in it (DS-004 O3:
    "never a title").
  - **Title observations** (ARS-022 P3, unchanged; DS-004 at `5922dc8a`,
    "Session titles and lookalikes"):
    - a retained Timeline, a rail page, a select `ok` answer and a Recorded
      activity answer observe every identity they carry;
    - an O3 body is an accepted **missing-title** observation (`null`) for
      its Session and its included links ("The instance-only journal
      explicitly supplies missing titles");
    - the **subject-unavailable** reply, HTTP 200 with the exact body
      `{"status":"unavailable"}`, is **not neutral** on the routes that
      admit their subject natively: select (`/catalog/session`), Timeline,
      entry and statistics. It is a `null` observation for the request's
      own `handle` and clears that Session's name everywhere when it wins
      under P3, on a first or a later page;
    - **title-neutral** (no observation): an unavailable **rail** page; a
      Session's absence from a rail page or a family read; the actions and
      Plan routes, including their unavailable body; `changed` and
      `interrupted`, which carry no identity; a network failure, a non-200
      status, and a malformed answer.
- **Continuations.** Every non-null `continuation` on the rail, retained
  Timeline and O3 bodies is an opaque owner-table key of **exactly 64
  lowercase hexadecimal characters**, as the issuers produce it:
  `randomBytes(32).toString("hex")` in `src/session-catalog.ts:69` and
  `src/session-journal.ts:87–89` at `168b104`, and
  `src/session-roots-catalog.ts:100–102` at `ab2ff62`; the retained
  projection at `19b344a` uses its owner's `remember`. This is the format
  ADR-005 ("Continuation") and ADR-006 already state.
  - The page accepts exactly `^[0-9a-f]{64}$` for these three bodies. Any
    other value makes the answer malformed. The broader pattern at
    `4ac451f` (`CONT`, `src/dashboard-page.ts:271`) must be narrowed to
    this.
  - The page posts the token back unchanged and never parses it.
- **Closed key sets.** Every object has exactly the keys listed, in the
  order listed. The page treats any other shape as a malformed answer:
  - it makes no title observation from it (ARS-022 P3);
  - on Recorded activity it shows **Unexpected answer** (section 7).
- **Times on the wire** use the format of today's `recorded_at`.
  - A note's `created_at` is `new Date(time.created).toISOString()` of the
    native value.
  - `null` means "not comparable", never "unknown because hidden".
- **Store reads (owner side).** Each owner answer takes every outermost Loom
  Store read through the owned read of
  [ADR-016](../decisions/adr-016-owner-read-transaction-containment.md):
  `Store.ownerRead`, or the roots bridge's `decide` for registry decisions
  and the entry answer of section 4.4.
  - The owned read refuses, with no statement, a connection that is already
    in a transaction or cannot say.
  - It releases a value only after its own exactly named savepoint was
    released and the connection reports no transaction.
  - It hands an unconfirmed end to the Store's containment.
  - A refusal or a failed end is the owner's failed Store read: on the
    Timeline the failed L_f of section 4.1, on the entry route and
    statistics the unavailable answer of sections 4.4 and 7.
  - A dropped answer writes no continuation.
  - A Timeline answer for a viewed Session that is not admitted reads
    nothing from the Store.
  - No wire body changes.
- **Tracking presentation** (`tracking`). The owner decides it once per
  instance, when the reader binding settles (ADR-014 section 1, "Decided
  once"). It never varies by Session, call, error or link count (DS-004
  "Fixed coverage wording").
  - `true`: attribution labels and partitions are sent.
  - `false`: the `attribution` keys are `null` and figures are sent
    unsplit (section 7).

## 2. Rail: roots pages (`/catalog/sessions`)

```ts
type RootsPage = {
  status: "ok"
  rows: SessionIdentity[]                      // whole native pages; at most ROW_TARGET − 1 + NATIVE_PAGE_LIMIT = 69 admitted roots
  continuation: string | null                  // owner-sealed; never the native cursor
  coverage: "end-reached" | "more-available" | "scan-incomplete"
  empty: boolean
}
```

**Owner.** `NativeFamilyInventory.roots(continuation?)`
(`src/native-family-inventory.ts:53–58` at `f2743208`) gives
`{ rows, next, empty }`. Then:
- placement and admission run as today (ADR-004, ADR-011);
- each native page read is one observation (ARS-024 I3a), and each
  admitted row is issued through `issueAnswer`;
- `next` is kept only in the owner's continuation table
  (`CONTINUATION_BOUND` 64). The page sees an opaque string.
- `coverage` keeps its existing meaning. Under ARS-024 there is no handle
  cap, so `scan-incomplete` comes only from the scan bound (`src/session-catalog.ts:290`)
  or an aborted owner.

**Page size.** A response is made of **whole native pages**, as today
(`src/session-catalog.ts:16–20` and `:286–290` at `168b104`). `ROW_TARGET`
(20) is a stopping threshold, not a cap. After each native page the owner
stops at the first of:
- the native list has ended: `end-reached`;
- the rows shown in this response number at least 20: `more-available`;
- this response has read `SCAN_PAGE_BOUND` (6) native pages:
  `scan-incomplete`.

So a response holds at most 19 rows from earlier native pages plus at most
`NATIVE_PAGE_LIMIT` (50) from the last: **at most 69 rows**. It may hold
fewer than 20, including none, when it ends or hits the scan bound.

A native page is never cut. The native cursor resumes only at a native
page boundary, so rows dropped from a cut page could not be reached by any
continuation, and the owner keeps no offset within a native page. The
existing title tests rely on a 69-row response
(`tests/session-titles-native.test.ts:209–222` at `168b104`).

**`empty`** is `true` only when all of these hold:
- the request has no `continuation`;
- its first native read returned no row at all (`RootPage.empty`);
- `continuation` is `null`.

Otherwise it is `false`. A page whose rows were all refused is never
empty. The page shows "No top-level Sessions to show" only for
`empty: true`.

**Page.**
- Every page carries the rail copy "This list may be incomplete. Refresh
  to check for changes."
- Rows render in wire order; the page never sorts.
- The page accepts any `rows` length up to its existing bound `MAX_ROWS`
  (200, `src/dashboard-page.ts:240` and `:598` at `168b104`) and never
  assumes 20. A longer array is an unexpected answer, as today. Row cues
  ("Sessions · row n on this page") count the rows of the response, up to
  69.
- A handle already shown in this chain is not shown again: equal handles
  are the same lifetime, so this never merges lookalikes.
- Refresh drops the chain and posts `{}`.
- Rows are roots only. No child rows, counts or nesting appear.

**Amendment ([ARD-022](../design/ard-022-cross-project-session-discovery.md) milestone 1; implemented on local branches, not released).**
This contract is implemented in two slices, neither released nor accepted as a
whole product: the server owners, and the roots wire with the page's grouping
and its **History unavailable here** body. ARD-022 "Implementation status" names
the branches and what each does and does not claim.
The rail lists eligible roots from every project of the verified database.
Each row names its working-directory group by an opaque token and, for a
directory group, by that group's exact directory (BR-010 at `450a3c77`).
Milestone 1 is a partial, discovery-only increment: it does not give the
same readable history whichever instance serves. The page design is DS-004
at `3e86bfbf` ("Directory disclosures" and "First milestone"). The
directory display is DS-004 draft `88ce2398` ("Directory disclosures"),
which is not yet accepted. Its layout choices do not change this wire.

**Wire, exact.**

```ts
type RootsPage = {
  status: "ok"
  rows: Array<{
    handle: string                     // 64 lowercase hex, as today
    title: string | null               // exact native title or null, as today
    group: { kind: "directory"; token: string; path: string } | { kind: "unknown" }
  }>
  continuation: string | null
  coverage: "end-reached" | "more-available" | "scan-incomplete"
  empty: boolean
}
```

Example:
`{"status":"ok","rows":[{"handle":"<64 hex>","title":"Fix cache","group":{"kind":"directory","token":"<64 hex>","path":"/home/ada/src/client/main"}},{"handle":"<64 hex>","title":null,"group":{"kind":"unknown"}}],"continuation":null,"coverage":"end-reached","empty":false}`

- Keys appear in exactly the order of the type, in the page, in each row and
  in each `group`. `token` matches `^[0-9a-f]{64}$`. `path` is a string of
  at least one UTF-16 code unit. The unavailable body, the bounds above,
  `empty`, `coverage` and the continuation are unchanged.
- **Owner.** The roots route owner sends each catalog row as
  `{handle, title, group}`. It builds `group` afresh with exactly `kind`,
  plus `token` and `path` for `directory`, and copies nothing else from the
  catalog. No project, scope, `local`, ordinal or count is sent.
  - `path` is exactly the `location.directory` string of the record that
    admitted the row: the same string that keyed `token`, from the same
    record and snapshot (`groupOf`, `src/session-roots-catalog.ts:188–194`
    at `450a3c77`). It is copied unchanged, with no normalization, real
    path, home-directory shortening, trimming, case change or derived name.
  - A directory string that is empty, or that is not well-formed text (a
    lone surrogate, as today), gives `{"kind":"unknown"}`. Every other
    `unknown` rule is unchanged. An `unknown` group never carries a path,
    and no path is guessed for it from titles, other rows or the project.
  - A path is sent only on rail rows, and only for a group that the rail
    already shows. An excluded or refused Session contributes no row and so
    no path. No owner or the listener logs a path or a token. The listener
    logs only `error.message` of a server error
    (`src/dashboard-listener.ts:142` at `450a3c77`), and this is unchanged.
- **Strict decoder (page).** In `parsePage`, a row is accepted only when its
  keys are exactly `handle`, `title`, `group` in that order, `handle` and
  `title` pass today's identity check, and `group` is exactly
  `{"kind":"unknown"}` or
  `{"kind":"directory","token":<64 hex>,"path":<non-empty string>}`. Any
  other key, order, kind, token or path makes the whole answer unexpected
  ("Loom gave an unexpected answer"), as today. A token keeps one path for
  as long as the owner lives, because the token is computed from the path
  and the project. So a token that arrives with a different path from the
  one this visit already holds for it also makes the answer unexpected. Two
  tokens may carry the same path, for example the same directory string
  under two projects. They stay two groups. A repeated handle in one
  answer is skipped, as today, only when its `group` equals the first
  occurrence's (the same `kind`, `token` and `path`); otherwise the answer
  is unexpected. The select route (section 2.1) and every other route that
  names a Session keep `{handle, title}`: `group` and `path` appear only on
  rail rows.
- Native read: the first page `{ parentID: null, limit: 50 }` with no
  project filter; continuations `{ cursor, limit: 50 }` as today. A row of
  another project no longer fails the read. Rows are admitted by ARD-022
  decision 1, and each is issued with its scope (ARS-024,
  `issueScopedAnswer`). The rail answer is identical whatever the scopes
  are. Select (section 2.1) answers today's `{handle, title}` body for both
  admitted kinds and issues with the same scope rule.
- `token` comes from ARD-022 decision 3: a keyed digest of the admitted
  record's project and exact Location directory under a secret held for
  the owner's lifetime. No table, no bound, and no answer is refused for the
  number of groups. `unknown` when the execution directory may differ or
  cannot be checked. Releasing `path` does not change how the token is
  computed. The token still discloses nothing, and it is still the only
  thing that identifies a group.

**Page grouping, per response.**

- One section per group in order of first appearance in that response's
  `rows`; rows keep wire order inside a section. All `unknown` rows of a
  response form one **Unknown working directory** section, at the position
  of the first `unknown` row; that implies no common location. A, B, A
  gives A [1st, 3rd], B [2nd].
- The secondary row cue ("Sessions N on this page") counts rows in the
  page's grouped reading order, including rows in closed groups, so
  toggling never renumbers. Today it counts wire order.
- Nothing is merged across responses, sorted by label, or used to predict
  history availability. No group is marked unreadable (DS-004).

**Labels, per response** (BR-010 at `450a3c77`; DS-004 draft `88ce2398`).
The neutral **Working directory N** headings are replaced. A directory
group's heading text is derived only from its own `path` and, to tell
groups apart, from the `path` of the other groups in the same response.
DS-004 decides when the full path fits, how much parent context
an abbreviation shows, and how the full path is offered by hover,
keyboard and touch. So that two implementations shorten a path the same
way, the page splits it like this:
- The separator is `/` and nothing else. `\` and every other character
  are ordinary text. Let `q` be `path` with all trailing `/` removed. If
  `q` is empty (the path is only `/` characters), the label is `path`
  unchanged, so a filesystem root stays intact.
- A suffix of k folders, for k ≥ 1, is the text of `q` after its k-th
  last `/`, or all of `q` when `q` has fewer than k `/`. The last folder
  is the suffix with k = 1. Every label is therefore an exact substring of
  `path`.
- Folder names and suffixes are compared by exact UTF-16 code units, with
  no case folding, Unicode normalization or trimming.
- **Display escapes**, applied to a label or path only when it is shown, so
  that the wire, the comparison above and the token are unaffected:
  - A control or invisible format or direction character is shown as
    `\u` and four uppercase hexadecimal digits (`\u0007`).
  - The path's own backslash is shown doubled (`\\`). So `\u0007` is
    always the control character, and a path that holds a backslash,
    `u`, `0007` is shown as `\\u0007`. The display is exactly reversible.
- **Preview placement.** The full-path preview opens below its heading and
  stays inside what the reader can see of the rail and the window. Where the
  room below is too short it opens above the heading instead. Where neither
  side holds the whole path, it takes the larger side and scrolls inside
  itself, and the whole path is still the button's description and, on
  opening the group, the inline line. It is never over its own heading. The
path line is never a keyboard stop (`tabindex="-1"`), so a preview that
scrolls inside itself does not take Tab, and its limits belong to the preview
alone: the open group's inline line has none and scrolls with the rail.
  DS-004 draft `88ce2398` says "beside" the button. A rail that scrolls
  has no room beside it at narrow widths, so this placement is a
  deviation that the design owner must accept or amend.
- Assumption: Loom's owners run on POSIX hosts. Every CI workflow runs on
  `ubuntu-latest`, and no Windows support is claimed in the documents read
  for this amendment. On a host that uses `\`, a path without `/` has one
  folder and is shown whole. That is less compact but never wrong. Before
  Windows support is claimed, the owner must also send its separator.
  That would be a contract change.

**Continuity, per visit.**

- The page keeps, in memory only, a map from token to that token's `path`
  and its open or closed state. A token seen again, on another page or
  after **Refresh Sessions**, keeps its open or closed state. The map
  holds only tokens of rows this visit received. A different abbreviation
  after paging, refreshing or resizing changes neither the state nor the
  row order (DS-004 draft).
- A reload, new tab or fresh visit starts an empty map, with every group
  closed. An owner restart gives new tokens, so its groups start closed.
  Group continuity is then not established. The page never matches groups
  by path, label or similar spelling, even when a new token carries a path
  equal to an old one.
- **Exact return.** On **Back to Sessions**, the group that contains the
  invoking handle in the rechecked page is expanded and that link focused.
  If the handle is gone: "This view changed", focus on **Refresh Sessions**
  (DS-004).
- **No leak of tokens.** Tokens are never shown, spoken, put in the DOM
  (no `id`, `data-*`, `aria-*`, `title` or text), in addresses, history
  state, storage, the console or a report.
- **Path disclosure is limited to the group display.** A `path`, or text
  derived from it, appears only as text nodes inserted as text, never as
  markup:
  - the group's heading;
  - its full-path preview;
  - its inline full-path line;
  - the element that the heading button's accessible description refers
    to by ID. That ID is generated by the page, never derived from a token
    or path.

  A path never appears in an attribute value (`id`, `class`, `data-*`,
  `title`, `aria-label`, `aria-description`, `href`, `style`). It also
  never appears in addresses, history state, storage, a request body, the
  console, a report, another view or any other route's body. The
  **Unknown working directory** group has no path, preview or path
  description.
- The pager (**Previous Sessions**, **More Sessions**, the continuation
  trail), selection (handle-based **Current**, "Contains current Session"
  on a closed group) and the title states are unchanged. The page's list
  model gains `group`, including `path`, per row.

**History for a Session listed from elsewhere (ARD-022 decision 5).** The
new body:

```json
{"status":"history-unavailable","reason":"not-verified-here"}
```

No other key or value. It carries no Session and no title, so it changes no
title state. The page shows DS-004 `3e86bfbf`'s **History unavailable here**
text below the selected Session's heading, offers no Retry, and keeps
**Back to Sessions** and the selection. It never words it as an empty
journal, "no records" or zero activity.

*Routes with a fresh admission read* (Timeline, entry, Session statistics):

- The registry order is unchanged and runs for both kinds: steps 1 and 2 of
  section 4.1; L₀, which now reads the ledger boundary `b` and the
  mark-schema state only (ARS-023 B2 amendment); `hPre` and `startObs`; X's
  native read, the path check and the placement snapshot; then one
  `source.decide` transaction giving `hPost`, `marksSince` and
  `issueAnswer`. None of these reads X's journal rows or marks.
- **X's candidate selection is deferred.** The provisional candidates (L₀′)
  are selected only for a `readable-here` X with recipients wanted, inside
  that same issuance transaction, before `issueAnswer`, at the same `b`.
  ARS-023's B2 amendment shows that this gives the same candidates as
  today's L₀ and keeps a failed selection a transient failure (step 5b).
  For any other X, no statement that reads X's records runs at all: no
  candidate selection, journal rows, facts, entries, statistics, family
  read or child link.
- In steps 3–10, "X is admitted now" means `readable-here`, which is today's
  admission. An `eligible-elsewhere` X counts as a completed read that
  refused X (step 5a), exactly as today, **unless** the request's
  generation has `local = false`. Then a new step **4c**, placed after step
  4, decides: `changed` when the handle is superseded, or superseded by T4
  in this request; otherwise `history-unavailable`. Continuations reach
  step 4c only if malformed, because only `TimelinePage` and O3 answers
  issue them; there the answer is unavailable.
- **Final synchronous decision.** For an `eligible-elsewhere` X, the answer is
  decided after issuance, in one synchronous turn that reads the generation
  guard (`current`: supersession of the request's generation) and `local` in
  that turn (ARS-024 amendment, "Read point"). For a `readable-here` X, L_f
  is that turn, as today. Changes that complete before the turn, including a
  concurrent capture issuance that supersedes the generation or sets
  `local`, are observed. Later changes affect only later requests.
- **Parity for local references** is claimed only for an unchanged
  generation (ARS-024 V47). With a replacement, precedence follows V48:
  `changed` before `history-unavailable`, and `local` is never inherited by
  a new generation.

*Routes without a native read* (Actions and Plan, section 11):
`registry.resolve(handle)` exposes `local`. A generation with
`local = false` gets `history-unavailable`, decided in the route's one
synchronous turn before any Store read; nothing else is released. Because
`local` never reverts, a generation found `local` stays so through the
answer's reads. Every other answer, including O2 for superseded local
handles, is unchanged.

**Family read (ARD-022 decision 4).** Families are read only for a Session P
that is `readable-here` in this request, with `{ project: P.projectID,
parentID: P.id, limit: 2001 }`, where `P.projectID` comes from P's native
record in the same read. A row of another project still fails the family
read. A child is linked only when it is `readable-here` and its journal is
eligible in the same snapshot (B1).

### 2.1 Select (`/catalog/session`)

Select is a handle-only fresh read (ARS-024 section 6). Its bodies:

| Body | When |
| --- | --- |
| `{"status":"ok","title":string\|null}` | X is admitted by this read, and `issue` gives T2 or T3 with the request's own handle |
| `{"status":"changed"}` | X is admitted by this read, and the handle is superseded, or this read superseded it (T4). No title and no handle |
| `{"status":"unavailable"}` | Everything else: an unknown handle, T6, T7, X not admitted, a failed read, an ended owner |

- `changed` is byte-identical to the Timeline's `changed` body. The
  listener sends it as is, never spreading it into an `ok` body.
- `title` is `releasedTitle` of the record this read admitted.
- **Frontend.** The page at `168b104` does not call select; it opens a
  Session through the Timeline. A page that calls it shows "This view
  changed" for `changed`, and offers the named return or **Back to
  Sessions**. `ok` observes the title. The unavailable body is the
  subject-unavailable reply, a `null` observation for the request's
  handle (section 1). `changed` is title-neutral.

## 3. Timeline: retained answer (`/catalog/session/timeline`)

```ts
type TimelinePage = {                          // no "status" key, as today
  session: SessionIdentity
  scope: "retained"
  tracking: boolean                            // section 1
  family: "links" | "unavailable"              // fixed for the whole chain (ADR-013 rule 6)
  occurrences: Occurrence[]                    // at most 50, in merged order (ADR-013 rule 4)
  continuation: string | null
}

type Occurrence = FactOccurrence | NoteOccurrence

type FactOccurrence = {
  occurrence: "fact"
  dated: boolean                               // false: the final "Time unknown" group
  tied: boolean                                // shares (time class, time) with another occurrence
  attribution: "best-effort" | "provisional" | null
  fact: RetainedFact                           // unchanged; section 3.1 adds siblings on tool occurrences only
}

type NoteOccurrence = {
  occurrence: "note"
  dated: boolean
  tied: boolean
  attribution: "provisional" | null
  created_at: string | null                    // null exactly when dated is false
  child: SessionIdentity
}
```

**`RetainedFact`** is exactly today's `releasedRetainedFact`
(`src/retained-journal.ts:715–717` at `f2743208`): `kind`, `recorded_at`,
`agent`, `entry`, the per-kind keys, and on tool-call facts `dispatch`.
`dispatch` follows ARS-023 B10 unchanged:

```ts
dispatch: null | { outcome: "completed" | "error" | null,
                   reported_recipient: null | SessionIdentity }
```

- A non-null `reported_recipient` appears only on a `subagent` start that
  B6 bound with a usable control. The bound child must be a member of F in
  this answer, and its identity is that member's.
- With `family: "unavailable"`, every `reported_recipient` is `null` and
  there is no note.
- **Recipient class.** The class is `recipientLifetime` (ADR-014 section
  7). It is computed only on this fresh read, against the child's **last**
  generation, and **without** ARS-024 section 7.3's positional downgrade
  (ARS-024 section 7.3, "Scope of the downgrade"):

  | Child c's current generation G | Reported-child mark on the finish | Class | `reported_recipient` |
  | --- | --- | --- | --- |
  | g = 0, or `sep(G)` holds | comparable and equal to c's `cur` | matched, if B6's other conditions hold | c's identity |
  | g ≥ 1 and not `sep(G)` | comparable and equal, finish `seq` ≤ `openHw` | unestablished | `null` |
  | g ≥ 1 and not `sep(G)` | comparable and equal, finish `seq` > `openHw` | unestablished | `null` |
  | any | comparable and unequal | different | `null` |
  | any | an `error` finish: no lookup and no mark (ADR-014 section 7 rule 1; ARS-023 B1 condition 2, H15) | never a candidate | `null`; `dispatch.outcome` stays `"error"` |
  | any | none; c's `cur` unknown; c admitted under a generation that is not its last; or c's `cur` and generation not from this answer's own issuance of c (a cached reference with the same ID, generation or handle) | unestablished | `null` |

  An unbound call keeps its `dispatch.outcome`, its start and finish facts
  keep their own attribution, and c's family note is unaffected when c is
  in F. The third row is the case of question `0ac746f9`, ruled by the
  critic (session `ses_d772a4144ffe4sbhpKSTjQ9VC1`): the equal-tag veto
  holds regardless of the finish's `seq`, because a delayed observation of
  an earlier generation can commit after `openHw`. The isolated projection
  at `19b344a` (`src/retained-timeline.ts:187`) classified it through
  `classifyFresh`, which applies the downgrade. Its successor `cd34e81`
  uses the position-free `sep` veto and a confirmed fingerprint key
  (targeted static review `88bfa069`); the owner's R7 proof and the
  completed-only status and consumer integration (`f520b4c`) are still
  owed. The ARS-023 U3 and D27 consumer cases are in ARS-023 amendments 4
  and 5 (R1–R11).

The `parent` and `children` keys of today's body are **removed**. The
header grid of family links goes. Family navigation is the notes and
recipients, and the return comes from the page's own history (DS-004:
"usable immediate-parent Timeline navigation as one outcome").

**Attribution** (ADR-013 "Identity"; ADR-014 section 5).
- A matched fact is `"best-effort"`. DS-004's label is "Session
  attribution: best effort".
- An unestablished fact is `"provisional"`: "Provisional · Session
  attribution not established".
- A different fact is **never sent**. `readDispatchPage` already drops it
  from J(b) (`src/dispatch-recipient.ts` at `f2743208`, `joined`).
- A note is `"provisional"` only when ADR-014 section 4 establishes a known
  replacement of X; otherwise it is `null`. The note is family
  relationship only ("Family relationship only"), not an attributed fact.
- With `tracking: false`, every `attribution` is `null`.

**Order and groups** come from `readOccurrencePage`
(`src/occurrence-sequence.ts:154` at `450a3c77`). `dated` and `tied` are
its `PlacedOccurrence` fields, unchanged.
- **Newest first** (BR-010 at `450a3c77`). The merged key keeps its four
  parts: time class, time, rank and stable key. Only the direction of
  time changes. Among dated occurrences, the later time comes first.
  - **Ties.** Occurrences with an equal time class and time keep today's
    internal order: facts before notes, then ascending `seq` or child ID.
    That order is the same on every request and every page, and it claims
    no precedence. The tie keeps "Relative order unknown".
  - **Undated.** Undated occurrences, notes included, stay one final
    group after every dated occurrence. So the first page starts with
    the newest dated occurrence, and the undated group is reached by
    continuing.
  - **Which undated occurrences can occur.** At `450a3c77` the composed
    owner produces none:
    - A retained fact without a journal time fails the read
      (`src/retained-journal.ts:384`, `JournalGap("row")`).
    - A native child without a safe-integer `time.created` fails the
      whole family read (`src/native-family-inventory.ts:128–129`), so the
      chain has no notes at all.

    The undated rules above are therefore defensive. They hold for any
    input `readOccurrencePage` accepts (`time: null`, `created: null`), and
    the page must render such a body. They are proven at the module and
    wire boundaries (Confirmation item 1), not through the assembled
    owner. If a future host change makes a child's creation time
    incomparable without failing the family read, the undated note becomes
    real and needs its own owner test.
  - **Notes.** Child creation notes follow the same rule by `created_at`.
- **One comparator.** The direction belongs to `compareMergedKeys` and
  `factKey` (`src/occurrence-sequence.ts:79–86`). Every user of the merged
  order takes it from there, and no second ordering is kept:
  - the sort, the page cut and the tie cut;
  - `resumes`, and the C_seq prefix and group hashes;
  - the C_out and C_bind ranges (`compareMergedKeys(...) <= 0`,
    `src/dispatch-recipient.ts:311–325`);
  - section 3.1's choice of the later pair member.

  "Consumed" still means "at or before the boundary key in merged order",
  which is now display order. ADR-013 rule 5's wording ("later means
  strictly greater than the boundary key in merged order") holds as
  written.
- A page holds at most 50 occurrences (`SESSION_TIMELINE_LIMITS.page`) and
  never ends inside a tie group, unless the group alone is longer.
- **A chain browses below a fixed upper boundary** (section 3.3). Its
  first page fixes the chain's upper edge. Later pages leave out only
  committed facts that are provably added after that edge, strictly newer
  than it and unrelated to anything in the chain. Family notes are never
  left out; one that is new above the edge gives `changed`. So new activity in a
  running Session does not make **More** or a return search fail.
  Anything else that changes what the chain covers still gives `changed`,
  as before. The wire, the 64-entry table and section 4.1's precedence
  are unchanged.
- **Page.** The page renders in wire order and never sorts.
  - It renders a group of `tied` occurrences with "Relative order
    unknown".
  - It renders undated occurrences under **Time unknown**. An undated note
    reads **Child Session · placement unknown**.
  - It renders a dated note as **Child Session created**, "Family
    relationship only".
  - Day headings follow the occurrences, so they now descend.
  - Its order checks accept exactly this sequence: dated times that never
    increase, an equal time across neighbours only when both are `tied`
    (retained scope), then the undated group. There are three checks, and
    all three change together:
    - within a retained page, `orderedOccurrences`
      (`src/dashboard-page.ts:864`);
    - across pages of either scope, `grow` (`:1475`);
    - within an O3 page, the decoder `parseWitnessed` (`:908`), which today
      rejects any O3 page whose times go down. It must reject a page whose
      times go up instead.

    Any other sequence makes the chain the changed view, as an
    out-of-order answer is today.
  - Reading order, Tab order and the "link n" cues follow the displayed
    order. Loading an older page appends below, so existing link numbers
    do not change.
- The raw chain never moves an occurrence between groups or interleaves
  pages. Section 3.1 permits one presentation exception for paired phases.

**Family mode.**
- `family` is decided on the first page and repeated unchanged on every
  later page (ADR-013 rule 6; `Modes.family` of the stored position).
- `"unavailable"` covers an over-limit F, an unavailable read and a failed
  placement alike. The page shows **Child Session navigation unavailable**
  beside Timeline. Nothing on the wire tells the causes apart.
- The dispatch mode (`recipients` or `outcomes-only`) is **not** sent. An
  outcomes-only chain simply has null recipients.

**Owner projection** (components at `f2743208`).
1. `NativeFamilyInventory.family(X)`. `over-limit`, or a failure, gives
   `FamilyRead { status: "over-limit" | "failed" }`. The family's `raw`
   count never leaves the owner.
2. Placement and B1 for every child. F is one observation, and every
   admitted child is issued through `issueAnswer`. That gives
   `FamilyMember { child, lifetime: handle, created, handle }`: under
   ARS-024 the lifetime tag is the generation handle.
3. `readDispatchPage`, then `releaseDispatchPage` with the
   `GenerationGuard` bound to `registry.current` (ARS-024 section 13), and
   the release mapping of ARS-024 section 9.
4. Map each `DispatchItem`:
   - a fact gives a `FactOccurrence`, whose `fact` is
     `releasedRetainedFact`;
   - `item.dispatch.handle` becomes the recipient's `SessionIdentity`
     (from the member's F row);
   - a note gives a `NoteOccurrence`, whose `child` is the member's
     identity.
5. The `DispatchPosition` goes into the owner's continuation table
   (`JOURNAL_CONTINUATION_BOUND` 64). The page gets an opaque string.

### 3.1 Compact retained calls (proposed amendment)

Page **occurrences**, not cards. For example, start A, then start B,
then B's finish, a family note, then A's error were recorded in that
order. Newest first (section 3), page one holds A's error, the note and
B's finish, and page two holds starts B and A. Before page two loads,
the reader sees A's error, the note and B's finish as separate entries.
When page two loads, B's finish moves into call B and A's error into
call A, each at its start's position. The result reads: the note, call B,
call A. Both calls are now below the note, although the note falls
between the two finishes in recorded time. Each finish keeps its own
time, status, agent, attribution, evidence and return target. Selecting
only A's finish shows that finish at its own position.

Pairing inside a page misses competitors and split pairs. Paging synthetic
calls instead would change tie boundaries and hide the position needed
for a phase-only selection. Use the existing final owner read and one
presentation pass over the validated chain; no new route or stored index.

**Owner decision.** At each request's boundary b, use the complete J(b)
of [ARS-023](ars-023-persisted-subagent-reported-recipient-lookup.md),
not the response slice, provisional lookup set, visible labels or statistics.
This is X's eligible retained facts after lifetime exclusions in the final
snapshot. Use the same per-source release restrictions on the relation
and label as on their contributors. No denied fact may affect a pairing
or label, even through counts, errors or continuation. Family A's separate
raw limit still applies. A failed required read is not an empty set.
Apply section 4.1 and the synchronous release guard of 12.9 unchanged.

1. Reuse the all-tool `pairedFinishes` decision in `src/dispatch-recipient.ts`
   at `2d3aa77`: [ADR-007](../decisions/adr-007-retained-session-journal-and-entry-evidence.md)
   conditions 1–7 over J(b), in both directions. Require the exact
   captured-at-start reference, increasing ledger sequence, same recorded
   actor, tool, message, call, epoch, correlation key and input digest,
   no start gap, unique start for the key and unique attributed finish
   for the start. Missing required evidence or contradiction gives no
   pair. Both completed and error finishes qualify. An unpaired extra
   finish stays separate; it cannot take the paired finish's place.
   Do not apply recipient eligibility or promote either attribution.
2. Independently index eligible `skill` phases and `skill-load-result`
   receipts by exact nonempty stored `(message_id, call_id)` within X.
   Count carriers **before** testing pairing, success, agent or recorded
   work. Require exactly one such start, one finish and one receipt,
   the exact pair above, `completed`, and receipt sequence strictly after
   finish. A second finish even without a visible start, or two identical
   receipts, defeats the label. Require receipt and finish to agree on
   stored agent, Action and node (including absence), and recorded
   `work_scope` (structural equality, no conflict or substitution from
   current work). Missing optional work on both is not a match key.
   Require no contradictory lifetime evidence. Use only the independently
   releasable receipt's exact `skill_id` within the native writer's
   1–200 UTF-16 code units. Otherwise release no label. Receipt ambiguity
   alone does not undo a proven phase pair.

   This is an association within eligible recorded evidence, not proof
   against missing history. `src/plugin.ts:2644–2662` at `2d3aa77` writes
   that receipt after an asynchronous registry read, without a finish ID.
   Neither adjacency, a matching name, a companion load nor registry
   contents identify the call. Extend the private `timelineRows` projection
   only with the stored comparison fields and version evidence needed here.
   Use bounded maps and streamed row comparisons within the existing
   journal ceiling (100,000 facts); no per-call rescans, entry requests,
   raw input/result reads, new host lookup or capture. Keep only fixed-size
   comparison evidence per large value, not whole records in the maps.

**Closed wire.** On retained `tool-started` and `tool-finished` occurrences
only, append these two required keys in order **after** `fact`, not inside
it. Section 3.2 appends one further key only for `subagent`. All other
shapes, including entry detail and the restricted O3 fallback, are unchanged.

| Key | Value |
| --- | --- |
| `paired_entry` | On the later member in **raw merged order**, the earlier member's exact sealed `fact.entry` string, otherwise `null`. Newest first, the later member is usually the start; inside a tie it is the member with the larger `seq`. The owner decides "later" only with section 3's comparator (`compareMergedKeys` over `factKey`), never with its own time or `seq` comparison. Today's `isLater` in `src/retained-timeline.ts:411–412` at `450a3c77` compares times oldest first and must be replaced by that comparator. Never send a future handle. |
| `recorded_skill` | The receipt's `skill_id` string (not the receipt record ID) as plain text on both eligible phases, even when only one is loaded; otherwise `null`. It names the requested skill, not application or delivery. |

For a mate on a prior page, reproduce its handle from its verified
row version using the same owner entry codec in the final snapshot.
Do not load another page of bodies, trust a client-supplied map or
advance on a sealing failure (same failure as sealing `fact.entry`).

Resolve the backward reference only against earlier raw facts of this
exact Session handle and retained chain, including this page. Reject the
whole malformed page before appending: unknown or missing keys, bad types
or bounds, absent target, reuse of either phase, same phase, unequal tool
or agent, unequal labels, label on another tool or error, or a paired
dispatch outcome inconsistent with its finish. These checks do not
establish authority; only the owner decides the relation. Each phase
keeps its own `entry`. Send neither internal keys nor a group handle.
Replace owner, closed decoder and fixtures together. Section 10's tool
examples describe the earlier envelope; missing amendment keys are not
an alternate encoding. Mixed builds follow existing unexpected-answer
recovery, never local matching.

**Continuation.** Keep the 50-occurrence limit, tie cuts, 64-position
table, opaque handle binding, family modes and B8 precedence. Recompute
at each new b, over the chain's window W of section 3.3. Pairs, labels,
outcomes, bindings and every comparison below use W and never a row
section 3.3 leaves out. Include in each tool fact's private sequence evidence its
entry version, exact mate identity and version or null, and label or null
with supporting receipt identity, version and attribution if present.
Identity and version here are ledger sequence, record ID and exact row
digest; include each contributing phase's attribution. Include receipt
row version in its own evidence too. This covers the entire split tie
as well as consumed rows. Also bind the ordered tool and receipt evidence
through the stored full boundary key into the existing fact-only `C_out`
comparison alongside, not instead of, its dispatch outcomes (same
computability, ledger sequence order, unambiguous separate tuple).
No note or target enters that comparison. Store only the resulting keyed
digests, never label text, in the continuation.

Thus a known change to a consumed association, even from an off-page
competitor, same-length edit or newly recorded mate, gives `changed`
even if family reads failed, subject to higher-priority loss. Merely
loading a previously established mate does not. Never guess an unavailable
component. Preserve `interrupted` and same-token retry for transient
failure as in 4.1; never splice on loss, scope change or stale response.
Discard superseded content and derived state together. No added logs,
URLs, browser history payloads or persistent labels.

**Presentation and return.** Derive groups after validation and selection.
Only when both members are present, render once at the start and suppress
only the finish's standalone rendering. A day heading left empty by a
move is not rendered. Preserve time-unknown and tie qualifications on
each phase and its original peers, including across pages. A grouped
finish can be newer than the entries above it and does not establish
order against any neighbouring row. Open details stay open across a
move. A pair can complete in two directions when a page is appended:
- **Finish first (the usual case).** The finish was loaded on an earlier
  page and stood alone. The appended page holds its start. The finish's
  old row goes, and it moves down into the call at the start's row,
  which is a new row of this page.
- **Start first.** The start was loaded earlier, and the appended page
  holds its finish. This happens when one tie group longer than a page
  is split, or when a clock set-back records the finish at an earlier
  time than its start. The start's existing row gains the finish. The
  finish makes no new row.

**Focus after an appended page.** The page applies the first rule that
matches:
1. **A return or deep-link search is running** (section 6). Its own
   rules decide: the found control, the next page, or the lost-return
   recovery. Nothing below applies.
2. **Focus was inside a row this render removed** (a finish that moved,
   finish first). Focus goes to that finish's **Finish details** control
   in its call, instead of falling to the document.
3. **The continuation control still had focus and another page remains.**
   Focus stays on **More**.
4. **The page added a new visible row.** Focus goes to the first one, in
   display order. A call row counts as new when its start is on this
   page, even if its finish came earlier. A finish absorbed into an
   earlier start (start first) is not a new row.
5. **No new visible row** (every occurrence of the page was absorbed
   into earlier calls, start first):
   - another page remains (continuation): focus goes to **More**;
   - the chain has ended (terminal): focus goes to the call that absorbed
     the page's first finish. If there is none, focus goes to the Session
     heading, as today.

   `src/dashboard-page.ts:3464–3469` at `450a3c77` implements rules 3 and
   4 and the Session-heading fallback only.

The announcement counts the page's occurrences as today. Its wording
("later entries … added") is DS-004's and must say "older" now. The order
of the rules is architecture. The exact wording, and whether rule 5's
terminal target suits readers, are for DS-004 to confirm.
Keep A1's independent outcome on a lone dispatch start. Keep every receipt
and family-only creation note in place, with unknown placement separate;
no call supplies a child link or suppresses a note in this slice.
Keep section 7 independent: two entries for the acting agent, one finished
call, loads from receipts only, no entries from notes or labels.

Key details, focus, reading anchor and return by Session handle and
individual `entry`, never by card, ordinal, tool or label. Preserve open
details and focus through regrouping; restore only against a fresh validated
chain and fresh entry checks. If absent, use existing changed-view recovery,
not the other phase. Do not change section 6 child return keys.

**Conformance.** Compare real owner bytes with the closed browser reader
and keyboard return for the example above, both phases inside one tie,
a 51-member tie, unknown placement, single-phase selection, a first page
containing only finishes whose starts are on later pages, and a finish
that has focus when its start arrives. Verify raw traversal and counts
against ungrouped sources. Repeat after restart with new handles, delayed
and duplicate receipts, competing off-page phases, missing work evidence,
denied contributors, replacement, late replies and family outage together
with a changed label. Check unchanged retry versus changed recovery,
malformed backward links, inert markup, zero private fields, unchanged
O3 and no writes. For QS-006's large planned and unplanned fixtures record
calls, UTF-8 bytes, latency and whether exhaustive enumeration was needed;
compare equivalent authorized reads without inferring production speed.

### 3.2 Requested subagent name

For a new dispatch by General with requested name Reviewer, show
“General requested Reviewer” even if the tool failed. That says nothing
about who received it. An old call to the same child remains generic.

**Source and validation.** At the existing authorized automatic
`execute.before` capture of an exact case-sensitive `subagent` tool,
take only the current invocation's `event.input.agent`. This is not
`event.agent` (caller). The input must be a non-null, non-array plain
record with one unambiguous own data property `agent` of primitive string
type. Use the existing Session agent identifier alphabet and limit
(`src/record-labels.ts:4–7` at `2d3aa77`): 1–64 ASCII characters,
first alphanumeric, remainder alphanumeric, period, underscore or hyphen.
Match the entire original value including the final character; no trimming,
case conversion, coercion, truncation, normalization or fallback string.
Do not restrict the ID to the current roster.

Use the same before event and input snapshot as the start digest
(`src/plugin.ts:2593–2610`, `src/context.ts:366–373` at `2d3aa77`).
No additional host read or await. The hook fixture at
`tests/dashboard-routes-assembly-native.test.ts:193` illustrates this
shape, not universal host support. When the host cannot establish this
meaning uniquely, evidence conflicts, the value is invalid or reading
it is unsafe, omit the name without rejecting an otherwise eligible
start. The caller differing from the request is not a conflict.

**Selector conflicts.** The native `Input` schema declares `agent` and
the tool resolves `input.agent` in `packages/core/src/tool/plugin/subagent.ts`
([v2.5.0](https://github.com/anomalyco/opencode/blob/v2.5.0/packages/core/src/tool/plugin/subagent.ts#L30-L44)
and [v2.5.1](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/core/src/tool/plugin/subagent.ts#L98),
lines 30–44 and 98; [v2.6.1](https://github.com/anomalyco/opencode/blob/v2.6.1/packages/core/src/tool/plugin/subagent.ts#L36-L50),
lines 36–50 and 110). None defines a second selector. The following is
Loom's conservative ambiguity check under OC-003, not host alias support:

- Validate `agent` first. Without it, omit the name even if every other
  field agrees. Otherwise check exactly `subagent_type`, `name` and
  `to_agent` as **vetoes only**. For each case-sensitive top-level key,
  absence of an own property passes. A present own property (enumerable
  or not) passes only if it is a data property whose primitive string
  equals the validated `agent` exactly. All three checks must pass.
- An unequal value (including case only), invalid value (including null,
  undefined or a non-string), accessor, failed descriptor inspection or
  detected duplicate of any of the four keys omits **only the name
  from an otherwise eligible start**.
  Inspect own descriptors without invoking getters. Do not search inherited
  or nested fields, parse strings, reconstruct pre-decoding duplicates,
  log or persist comparison values, or report which check failed.
- Thus `agent=Reviewer` alone or with `name=Reviewer` admits `Reviewer`.
  Adding `to_agent=reviewer` or `subagent_type=null` vetoes it. A lone
  `name=Reviewer` supplies nothing. Unrelated fields such as `description`,
  `model` and `sessionID` are not vetoes. Never use wrapper contents,
  prompts, results, the after hook, configuration, Session titles or
  family evidence as alternative sources.

**Ordinary capture eligibility is unchanged.** Never invoke a selector
getter. A non-enumerable own selector accessor vetoes the name but is
ignored by the ordinary digest: preserve the otherwise eligible start.
An enumerable own selector accessor makes the original input
unserializable: preserve the existing capture-gap path, with no start
and no private name (`src/model.ts:71–97`, `src/context.ts:366–373` at
`242d7970`). Do not strip fields, substitute a digest, retry with altered
input or change marking or pairing. Verify both cases through the hook
with zero getter calls. No capture when skipped, disabled or outside
current ownership.

**Persistence.** Apply [ADR-019](../decisions/adr-019-requested-subagent-name-storage.md)
in `Store.startObservation` only. Do not change ordinary observation JSON
or digest inputs, copy the name onto the finish, collect new skill data
or retain other arguments. Generic record writes cannot provide this metadata. Names
inherit the start's lifecycle and are never independent evidence handles.

**Retained projection.** In the same final snapshot as 3.1, look up
at most one name per eligible `subagent` start by both ledger keys,
within the bounded journal read. Preserve starts without matches. Admit
only a valid stored name under that exact start's current disclosure;
never use lookalike JSON keys or another attempt. A missing legacy table
or name gives no label. Invalid or conflicting optional evidence gives
no label; a failed required snapshot follows 4.1, not a fabricated absence.
Apply lifetime, source and final release checks unchanged on each read.

- Append required `requested_subagent` immediately after `recorded_skill`
  on retained `subagent` tool occurrences only. Its value is the validated
  string or `null`, with no reason. `recorded_skill` stays `null` there.
  A start uses its own name, even without a finish. A finish uses only
  the name of its independently eligible exact 3.1 start, including on
  error or when that start is off page. An unmatched finish gets `null`.
  Missing means unestablished, not “nobody requested”.
- The consumer rejects a misplaced, absent, invalid or pair-inconsistent
  field under 3.1's closed decoder. Render inert text once per group or
  on the lone selected phase. Only `fact.agent` supplies the caller;
  keep generic `Agent` generic. Preserve attribution qualifiers. Never
  synthesize the other phase, imply delivery, identify a recipient, turn
  the name into a link or affect family notes, statistics or pairing.
- Include each phase's released name or null in **both** private evidence
  comparisons of 3.1, including split ties in sequence evidence. The name
  is outside the ledger digest: a same-length replacement, withdrawal or
  loss of the off-page supporting start must invalidate an affected prefix.
  Use 4.1 precedence and 3.1 redisplay rules. Do not persist the text in
  tokens, logs, URLs, browser state or return keys.
- No new deep link or entry payload. Existing phase links use the same
  Session and sealed entry. Returning or reopening must derive any shown
  name from a fresh authorized Timeline, never the prior card or entry
  details. No additional disclosure through O3, other history, learning,
  exports or agent readers. Retained Timeline owner and page must move
  together; old records require no conversion.

**Confirmation.** Through registered hooks, the Store, retained wire and
browser, compare distinct names on repeated calls, a failed dispatch,
start only, finish only, an ambiguous pair and a pre-change call after
restart. Check 1, 64 and 65 characters, case, final newline, invalid
first character, non-string, inherited, conflicting and missing values,
wrong tool, skipped capture and protected sources. Plant unrelated
argument and result sentinels. Compare raw persistence and disclosure
against the existing digest-only baseline and ADR-019's recovery checks.
Repeat across a page split, same-length change, revoked access, delayed
response, deep return and deletion. Prove no stale name, new link,
reader, skill capture or lookup, and unchanged eligible activity when
the name is omitted. Verify host field semantics on supported builds
before claiming installed coverage.

### 3.3 Fixed upper browsing boundary

Newest first, everything recorded after a first page sorts above it. If
every later page compared the whole recomputed sequence, one unrelated
new fact before each request would make every continuation `changed`.
**More** and the search behind an exact return (section 6) could then
never reach an older occurrence that is still available (critic QA
`2f99f0e6` on `8dbe3b9c`). A chain therefore browses below an upper edge
fixed by its first page. Later pages leave out only committed facts that
are provably newer and unrelated, and keep every other protection.
Family notes are never left out (below).

**Example.** The first page shows facts f60 down to f11, recorded
10:00–09:10. Then the Session records f61 at 10:05, a new call unrelated
to anything shown. **More** still continues: f61 is left out, and page
two starts after f11. If instead the new row were B's finish, and B's
start is in the chain, the chain would answer `changed`. It cannot hide
the finish of a call it covers.

**Edge state** (private, part of the stored `DispatchPosition` and never
on the wire). It is fixed by the chain's first page and copied unchanged
into every later position of the chain:
- `upperSeq` U: that first page's ledger boundary b, which is
  `DispatchPageInput.boundary` (`src/dispatch-recipient.ts:132`).
- `head`: the tie key (time class, time) of the first page's first
  occurrence. A first page with no occurrence has no continuation and
  needs no edge.

**Candidates to leave out.** On a later page, at its own fresh boundary
b, an occurrence is a candidate only if all of these hold:
- **It is a committed retained fact.** A family note is never a
  candidate.
- **Strictly newer than the edge.** Its tie key comes strictly before
  `head` in merged order: a dated time later than `head`'s time, or any
  dated time when `head` is undated. An occurrence that ties with `head`
  (equal time class and time) is never a candidate, even if rank would
  sort it first. So a tie at the edge is never split.
- **Provably added after the first page.** Its ledger `seq` is greater
  than U. Ledger sequences grow on insert, so every row with `seq` ≤ U
  existed at the first page.

Call the candidates E, and the rest of the fresh population W (W = J(b)
and this page's eligible notes, minus E).

**Notes take ordinary stale handling.** A child's native creation time
does not prove when the child became part of this chain. The child may
have existed but been refused, linked or over another bound at the first
page, and creation times come from another writer's clock. So the owner
tracks no child inventory or creation maximum for the edge. A note in W
that sorts above the edge sorts before the consumed prefix and gives
`changed`, exactly as before this section. That includes a newly created
child, a newly admitted one and one whose link was withdrawn. A note at
or below the edge is placed and compared as before.

**Unrelated, or the chain changed.** E is left out only when nothing the
owner decides for W depends on E. For every fact and note of W, these
decisions must be identical when computed over W alone and over W ∪ E:
- its 3.1 pair mate in both directions, or none, including pairing
  uniqueness: a competing start or finish in E defeats a pair;
- a start's dispatch outcome;
- `recorded_skill` and its supporting receipt;
- `requested_subagent` (3.2);
- the recipient binding (B6) of each start;
- whether each note is suppressed by a usable link.

If any decision differs, the chain answers `changed`, with section 4.1's
precedence, as any other known change to the chain. Bounds: one finish
for a call in flight at the edge, a receipt for a skill call in the
chain, or a competing phase all give `changed`. So does a new eligible
child, through its note. Each can happen at most once per such relation
or child, not once per new fact. A candidate that cannot
be judged because a required read failed is not left out by guess: the
page is `interrupted` or unavailable as 4.1 already says.

**Everything else is unchanged and protected.**
- Every page re-admits X fresh and checks its lifetime
  (`owner.lifetime !== after.lifetime` is a loss). Attribution classes,
  association attribution and evidence, the family read, lookups and the
  release guard of 12.9 all run fresh at b, over W. The edge never carries
  an admission, a class or a binding.
- An occurrence that sorts strictly above the edge but is not provably
  added is not a candidate. Examples: a fact with `seq` ≤ U that became
  eligible, and any note. It stays in W, sorts before the consumed prefix,
  and gives `changed`.
- A row added after U that is not strictly newer stays in W. In the
  consumed part, a late commit, an edit or a new tie member changes the
  prefix, tie group or C_out and gives `changed`. Below the boundary it
  simply appears in its place.
- A consumed row that is edited, reclassified, withdrawn or moved
  changes the prefix hash and gives `changed`, whether its new place is
  above the edge or not.
- No row of W may name a row of E: no `paired_entry`, label, outcome or
  link. The decision check above makes such a dangling mate impossible.
  A malformed page that names one is still rejected by the page (3.1).
- The sequence, its prefix and group hashes, C_out and C_bind are
  computed over W. E is never counted as consumed, even though it sorts
  before the boundary key.

**Bounded.**
- The edge is two values in a continuation entry. It lives in the
  existing 64-entry table, dies with its chain and the owner lifetime,
  and is never stored, logged or sent.
- E is still read and verified: existing failures still fail closed, and
  E counts toward the 100,000-fact journal ceiling and the stored-byte
  bound. So a Session that grows without end while a chain is browsed
  ends that chain at the existing limit, not with unbounded work.
- The decision check is one extra linear pass over rows already in
  memory. It adds no read.

**What the reader sees.** A chain shows activity up to its first page.
Newer activity appears when the Timeline is read again from a first page:
Reload, Back, a return, a deep link, opening the Session again or a
`changed` recovery. Each of those takes a new edge. The wire carries no
"newer activity exists" signal, which would be new metadata. DS-004 may
state the rule in fixed text.

**O3.** The instance-only projection uses the same rule with its own
inputs (section 4.2): `upperSeq` is the largest `seq` of the Session's
admitted witness rows at the first page, and `head` is that page's first
`recorded_at`. O3 facts carry no pairs, labels, outcomes or links, so a
candidate there is left out without the decision check. Shown-row
classification and the verification of every admitted row stay per row
and fresh.

## 4. Timeline: outcomes and their precedence

### 4.1 One ordered decision per request

The owner decides the body in this order. The first match wins. Steps 1–5b
are ARS-024 section 6 (fresh read), with ARS-023 B8's split between an
established loss and a transient failure; steps 6–10 are ARS-024 section 9
(the release table), applied only when steps 1–5b did not decide.

| # | Condition | Body |
| --- | --- | --- |
| 1 | The handle is unknown (malformed, never issued, another owner instance, or the owner has already ended), or the continuation is unknown or evicted, or a **retained** continuation was issued under another Session handle than the request's (section 5) | unavailable. This is decided before any read and before every later step, so a mis-bound retained continuation never reaches the journal rule or a fallback |
| 2 | X's `issue` in this request gives T6 or T7 | unavailable (the page retries) |
| 3 | The continuation is an O3 continuation and X is admitted now (a scope switch) | `changed` |
| 4 | X is admitted now, and the handle is **superseded**, or superseded by T4 in this request | `changed`. The body carries no handle; the new generation's handle appears only in later answers that name X |
| 5a | **Established loss by refusal:** X's admission read in this request completed and refused X (current or superseded handle; the module's `owner.status` `lost`). That includes a **positive absence**, the host's own not-found rejection for X's ID (4.3), and a record that was read but not admitted, such as X moved out of scope | the **journal rule**. On a later retained page the chain ends and its rows are cleared (ARS-023 B8 precedence 1) |
| 5b | **Transient admission failure:** X's admission read, or the request's ledger boundary read, failed without completing (`owner.status` `failed`): any rejection that is not a positive absence (4.3) | later **retained** page: `interrupted` **only if** the request handle's generation is still current at the final release (`GenerationGuard.callerCurrent()`); the rows shown stay and Retry posts the same continuation (ARS-023 B8 precedence 3, V1; `src/dispatch-recipient.ts:264–269` at `3f219600`). If it is no longer current, 5b does not apply and step 6 decides. First page: the journal rule, as today. O3 continuation: served as O3 (4.2) |
| 6 | Release row 1: the module returns `lost`, or X's generation is superseded at the final release under **any** module status, including after a failed admission read (ARS-024 section 9 row 1; `src/dispatch-release.ts:34–39` at `3f219600`) | The journal rule as ARS-024 section 6 reads it for a superseded handle: X admitted in this request gives `changed`, as step 4; otherwise the journal rule (O3 or unavailable). The chain ends and superseded content is cleared either way |
| 7 | Release row 2: the module returns `changed` (later page only) | `changed` |
| 8 | Release row 3: `interrupted` on a later page; `unavailable` on a first page | later page: `interrupted`. First page: unavailable (X was admitted, so the journal rule gives no O3) |
| 9 | Release row 4: a release stop, or a status the module cannot return (ARS-024 section 9) | later page: `interrupted`. First page: unavailable, **with no O3 fallback** |
| 10 | Release row 5 | `TimelinePage` |

**The journal rule** (today's `release` in `src/session-journal.ts`, with
ARS-024's filters):
- X is not admitted, or a completed admission refused it: an O3 body (4.2)
  when this instance witnessed rows that the request's reference may show
  under ARS-024 section 7.2; otherwise the unavailable body;
- X is admitted: never O3. A retained continuation whose admission read
  completed and refused X goes to this rule (step 5a), so it becomes a
  fresh fallback, not a scope-switch `changed`. A retained continuation
  whose admission read failed reaches this rule only when the request
  handle's generation is no longer current at the final release (step 6);
  while it is still current, the answer is `interrupted` (step 5b).

**Page handling.**

| Body | On a first page | On a later page |
| --- | --- | --- |
| `TimelinePage` | Render | Append |
| `changed` | The handle names a superseded lifetime. Show "This view changed". Offer the named return or **Back to Sessions**; do not reload this handle | "This view changed. Reload the current version." Clear the chain; the reload posts a fresh first page with the same handle, and its answer is handled by this table's first-page column. Never splice |
| `interrupted` | — (never sent) | Keep the rows shown; Retry posts the **same** continuation |
| unavailable | "History unavailable"; offer **Back to Sessions** | Same, and clear the chain |
| O3 body | Render as an O3 chain | After a **retained** continuation: a **fresh fallback**; discard the retained chain and render this as a new first page of an O3 chain. After an **O3** continuation: append it to the O3 chain (4.2) |

An aborted owner leaves the request to the route's existing abort handling
(ARS-024 section 9 `[unverified]`).

### 4.2 O3 body (`scope: "this-instance"`)

```ts
type WitnessPage = {                           // no "status" key
  session: SessionIdentity                     // title always null
  scope: "this-instance"
  tracking: boolean
  parent: SessionIdentity | null               // today's witness family link; title null
  children: SessionIdentity[]                  // today's witness family links; titles null
  facts: WitnessFact[]
  continuation: string | null
}
type WitnessFact = {
  kind: string                                 // today's released witness fact
  recorded_at: string
  agent: string
  attribution: "best-effort" | "provisional" | null
}
```

- **Rows shown** under the request's reference H → (X, g), by the
  instance's one tracking decision (section 12.3). The mode is fixed for
  the lifetime, so a row is never judged under the other mode as a
  fallback.

  | Row | Tracking on (ARS-024 section 7.2 at `66a0eb2`) | Tracking off (ARS-024 section 7.2 at `66a0eb2`, "Instances with K off"; user decision `7a815ba3`, Option A) |
  | --- | --- | --- |
  | Outside W(G) (ARS-024 section 7.1) | not sent | not sent. With tracking off W(G) has only its live bounds, `lo = openHw` for g ≥ 1 and `up = closeHw` (ADR-014 L9) |
  | Bound to another generation | not sent | not sent (no row is bound with tracking off, ARS-024 section 14.6) |
  | Bound to `{X, g}`, effective mark matched inside W(G) | `"best-effort"` ("shown" in V17) | — |
  | Bound to `{X, g}` otherwise, including a null fingerprint (V17, V31) | `"provisional"` | — |
  | Unbound, inside W(G), with `G.fp` known | `"provisional"` | — |
  | Unbound, inside W(G), with `G.fp` null | not sent (V17b, including a row captured before the reader binding settled) | sent, `attribution: null`: shown qualified, never attributed and never authority for a new tie |
  | Unbound, on a **refused replacement** (below) | not sent | not sent |

  - **Refused replacement** (ARS-024 section 7.2, "Refused replacement
    (O3)"): the request's own completed admission read of X returned a
    record with `id = X` and a `time.created` different from `G.created`.
    That record reaches `WitnessAccess` as `refused` on **every** O3 entry
    (first page, continuation, retained fallback), never through the
    family input (12.5).
    Then every unbound row is excluded under H, whatever the tracking
    state, because nothing particular to G's lifetime places it there.
    With tracking off every row is unbound, so no row is left, and the
    journal rule gives the unavailable body (section 4.1). With the same
    `time.created`, or with no record, the table applies unchanged.
  - With tracking off, every `attribution` is `null` and no row is
    claimed as attributed or provisional. The rows are "this instance's
    witnessed activity inside the observed lifetime window, without
    verified attribution" (Option A). This adds no read: the window and
    the witness are already server memory.
- `parent` and `children` are today's witness family links (ADR-005 §B),
  filtered by the same section 7.2 rules. As today, they are read only for
  a request **without** a continuation (`src/session-journal.ts:275–277`
  at `f2743208`). Every later O3 page, and every fresh fallback answering
  a retained continuation, has `parent: null` and `children: []`. They are
  not retained-family notes, and an O3 body has no notes, recipients or
  `family` key. Section 12.5 gives the link rule for each tracking mode:
  which reads are made, and which evidence may name a parent or a
  child.
- **These are witness-only eligible links, not a header-grid exception.**
  Section 3 removes the header grid of family links from the retained
  Timeline. ARS-025 fixes only these O3 keys and their filtering. Their
  presentation is DS-004's "Instance-only family navigation (O3)" at
  `5b89006`: one **Family links · time unknown** list inside Timeline,
  after the loaded entries, with **Open parent Session** first and **Open
  child Session · link n** in supplied order. Empty `parent` and
  `children` on a later O3 page neither retract nor repeat the first
  page's links. Their return keys are in section 6.
- **Order, newest first** (BR-010 at `450a3c77`; ADR-005 "Order"). The O3
  projection (`EngineeringHistory.sessionTimeline`,
  `src/engineering-history.ts:574–584` at `450a3c77`) orders shown facts
  by `recorded_at` descending. Equal times keep ascending `seq`, a stable
  place that is not an order claim, and stay together.
  - A continuation resumes at the first fact that is older than the stored
    `{ recorded_at, seq }` position, or equal in time with a larger `seq`.
  - **Fixed upper edge** (section 3.3, "O3"). The stored position becomes
    `{ recorded_at, seq, consumed, group?, upperSeq, head }`. It is still
    owner memory in the witness access table (`Position`,
    `src/session-witness-access.ts:140`), and its first two fields are the
    resume point, as before.
    - A first page sets `upperSeq` to the largest admitted `seq` and
      `head` to its first fact's `recorded_at`.
    - A later page leaves out admitted rows with `seq` > `upperSeq` and
      `recorded_at` > `head`. It computes order, ties, `consumed` and the
      tie cut over the rest.
    - Every admitted row, left out or not, is still verified first. A
      failure still makes the Session unavailable (ADR-005 section A).
    - A row with `seq` ≤ `upperSeq` that is now newer than `head`, or any
      change inside the consumed range, is `revised` and gives `changed`,
      as before.
  - **The boundary's tie group is bound whole.** A page normally ends at
    a tie group's end. Only a group that alone fills the page from its
    first row is split, so a group of 51 or more spans pages
    (`src/engineering-history.ts:586–591`). Today the position binds only
    the consumed prefix (`consumedBy`, `:579`). A new row at the boundary
    time with a larger `seq` sorts just after the position, so it is served
    on the next page inside a group already partly shown. When the
    consumed members were already `tied`, no consumed flag changes, so
    today nothing reveals it. The O3 position therefore binds the boundary
    exactly as the retained chain does (`resumes`,
    `src/occurrence-sequence.ts:137–145`; ADR-013 rule 5). All of this is
    computed over the rows the fixed edge keeps.
    - **Inside a split group** (the next kept row has the boundary's
      `recorded_at`): the position stores `group`, the same digest as
      `consumed` taken over every kept row at that time, served or not, in
      order. A later page continues only if its recomputed group at that
      time has exactly that digest.
    - **At a group's end**: `group` is absent, and a later page continues
      only if no kept row after the consumed prefix has the boundary's
      `recorded_at`.
    - Otherwise the range is `revised` and the page gets `changed`. So a
      new equal-time member is always detected, whether it lands in a
      split group or just after a whole one, and a split group is served
      exactly as first bound.
    - The boundary time is never later than `head`. So a row at the
      boundary time is never strictly newer than the edge: the edge never
      leaves it out, and it always reaches this check.
  - O3 facts always have a canonical time
    (`src/engineering-history.ts:565`), so O3 has no undated group.
  - **Page decoder and restore.**
    - The page derives O3 ties from neighbours, as before. It applies the
      descending order checks of section 3, without the retained tie flag.
      That includes the per-page check in `parseWitnessed`
      (`src/dashboard-page.ts:908`), which today rejects a newest-first O3
      page.
    - O3 rows carry no entry handle, so a restore on Back cannot find the
      reader's last row by identity. Today it reads until the chain holds
      as many rows as before (`reach` depth, `src/dashboard-page.ts:519`,
      `:527`, `:3143–3144`). Newest first, a fresh first page with newer
      activity would stop short of where the reader was. So the page
      keeps, in the same in-memory `reach` entry, the `recorded_at` T of
      the last loaded O3 row and the number k of loaded rows recorded at
      exactly T. Neither goes into history state or storage.
    - The restore reads pages until one of these holds:
      - the chain holds at least k rows at T;
      - it holds a row strictly older than T;
      - it ends.

      A split tie group of 51 or more rows is therefore restored through
      as much of it as the reader had loaded, and no further. Rows at T
      keep ascending `seq`, and rows added later have larger `seq`. So the
      first k rows at T in the fresh chain are the ones the reader had,
      unless one was removed; the restore then reads on to the older row
      or the end.
    - This replaces the depth, which today is used only when `through` is
      empty, which means O3. Retained chains restore by `through` (the
      last occurrence's key) as today.
  - The only other caller of this projection is the legacy
    `src/session-journal.ts:190`, which is no longer composed (Status). It
    takes the same order; no ascending option is kept.
- **O3 continuation.** An O3 body's `continuation` continues the O3 chain
  ordinarily (ADR-005 §B paging), and the page **appends** each later O3
  page. Each later O3 page runs steps 1–5b again:
  - while X is not admitted, whether its admission read refused it or
    failed, it is served as O3;
  - once X is admitted again, the continuation belongs to the other scope,
    so step 3 gives `changed`, and a fresh first page gives the retained
    Timeline;
  - a witness range that was revised under the continuation is `changed`;
    any other witness failure is unavailable, as today.
- **Fresh fallback versus continuation.** An O3 body sent in answer to a
  retained request (steps 5a or 6) is always a first page of a new O3
  chain. It never continues the retained chain, and its continuation is an
  O3 continuation.
- **Exact token binding; no substitution.**
  - An O3 continuation opens only with exactly the Session handle it was
    stored for (12.4). Posted with any other handle, even one for the
    same Session, it is unknown to both tables, so section 4.1 step 1
    gives unavailable. It is never read as a retained continuation, a
    fresh first page or a fallback.
  - The O3 body never stands in for an unavailable outcome that section
    4.1 decided before the journal rule, and nothing retained stands in
    for O3 content.
  - A link that fails its rule is omitted. It is never replaced by another
    link, another generation of the same Session, or a link of the other
    tracking mode (12.5).

### 4.3 Positive absence versus transient failure (X's admission read)

**Amended by [ARS-026](ars-026-opencode-host-data-contract-and-compatibility-status.md)
section 2, Rules (proposed with ADR-018).** The positive-absence tag no
longer depends on the host version: either tag in the table below,
matched exactly with `name` and `sessionID` as stated, is a positive
absence on every release. Every other rejection stays transient. The
per-profile wording below describes the rule it replaces.

Only a rejection that the reviewed host build itself uses for "this
Session does not exist" counts as a completed refusal. A guess from a
generic rejection does not (stock observation `04b34a51`; ADR-012
profiles).

| X's `get(id)` | Class | Step |
| --- | --- | --- |
| Returns a record with `id` equal to X's ID, and placement admits it | admitted | — |
| Returns a record that is not admitted: another ID, outside this project, workspace or directory (X moved), or placement refuses it | completed refusal | 5a |
| Rejects with the **positive-absence shape of this instance's ADR-012 profile**: an object whose `_tag` is exactly the string below, whose `name`, if present, is the same string, and whose `sessionID` is a string equal to X's ID | completed refusal: positive absence | 5a |
| Any other rejection: another build's tag, another or missing `sessionID`, a `SchemaError`, an abort, a timeout, a storage or transport error, a non-object | transient failure | 5b |
| Returns a record without a valid creation time, or placement is unavailable | transient failure | 5b |

| ADR-012 profile | Positive-absence `_tag` | Source |
| --- | --- | --- |
| 2.5.1 | `"Session.NotFoundError"` (internal error, not normalized by the adapter) | `04b34a51`: never-created ID, and after a removal before recreation |
| 2.6.1 | `"SessionNotFoundError"` (the promise adapter's protocol error) | `04b34a51`; `packages/plugin/src/promise/adapter.ts:226,325` at `v2.6.1`; the 2.6.1 record, A10 |

- Each instance matches only its own profile's tag. A tag from the other
  build is a transient failure.
- Admission is unchanged: any rejection still means "not admitted"
  (ADR-012; `src/session-catalog.ts:150–162`). This table only decides
  which step of 4.1 applies on the Timeline.

**Precedence that follows.**
- **Retained continuation, positive absence:** step 5a. The journal rule
  gives a fresh O3 first page when witness rows can be shown, otherwise
  the unavailable body. The chain ends and is cleared; it is **never**
  `interrupted`, so a Session that no longer exists never leaves the
  reader with a Retry that cannot succeed.
- **Retained continuation, transient failure:** step 5b (`interrupted`
  while the caller's generation is current at release), otherwise step 6.
- **First page:** the journal rule in both cases, as before.
- **O3 continuation:** served as O3 in both cases (4.2). A fresh O3 first
  page, requested without a continuation, also follows the journal rule.
- A transient failure that repeats is `interrupted` each time. The reader
  keeps **Back to Sessions** (DS-004), and no retry count is kept.

### 4.4 Entry detail (`/catalog/session/entry`)

The request stays `{ "handle": string, "entry": string }`. The body stays
`{ session, entry: { kind, recorded_at, agent, work, attribution, ...per-kind keys } }`
(`src/session-journal.ts:321`, `releasedEntry` at `1eb9001`), with one
added key, `attribution`, after `work`. The owner method for the question
link is `src/entry-question-link.ts` at `c1c64e0`. This section adds no
permission: each rule below is ADR-014 section 5 ("Journal and entries")
or ARS-024 sections 6 and 9. The route's reads, in order, are in section
12.6.

**Answer for X (ARS-024 section 6, fresh read).** First match wins:
1. Unknown handle, or an entry handle that does not open for X:
   unavailable.
2. X's `issue` gives T6 or T7: unavailable.
3. X is admitted, and the request's handle is superseded or this read
   superseded it (T4): `{"status":"changed"}`, byte-identical to the
   Timeline's. No entry content, link or title is released.
4. X is not admitted, or its read failed: unavailable, as today. The entry
   route has no O3 fallback.
5. Otherwise the requested entry is classified (below).

**Requested entry.** Its class is section 7.3 of ARS-024 against X's
`cur`, on the entry's own effective mark and position (a finish matched
exactly to its start takes the start's, ARS-024 section 7.1):
- **matched:** released, `attribution: "best-effort"`;
- **unestablished:** released, `attribution: "provisional"`, shown
  "Provisional · Session attribution not established";
- **different:** not released. "Entry handles open only for rows that are
  shown" (ADR-014 section 5), so the answer is unavailable, exactly as for
  an entry that is not eligible;
- tracking off (section 1): released with `attribution: null`.

**Links in the entry.**

| Slot | Rule |
| --- | --- |
| `start`, `finish`, and each `links` citation naming X's own record r | ARS-024 rule 1: `{ session: null, entry, kind, recorded_at }` only if r is eligible in this answer's own journal read **and** r's fresh class against X's `cur` is not **different**. An unestablished r keeps the link. Otherwise the slot is `null` and a citation is left out of `links`, as today's no-handle path |
| A `start`, `finish` or citation naming another Session | No link, as today: cross-Session citations are not linked (ADR-007) |
| `question`, same Session | Rule 1, as above |
| `question`, another Session t | ARS-024 rule 2: t's generation handle only with t's own fresh admission in this answer (T1, T2 or T4), a known `cur(t)`, the question's own **direct** author mark comparable and equal to it, an established history and section 7.3 matched, and t's generation still last at the release. Otherwise `question: null`, and the copied choice label is withheld with it; the answer's own text and reason stay (rule 3) |

`c1c64e0` applies rule 1 to the question slot only, and keeps `start`,
`finish` and citations "as today". Those slots must also pass rule 1's
not-different check.

**Page.**
- `changed`: "This view changed". Offer the named return or **Back to
  Sessions**, as for a first-page Timeline `changed` (4.1). Do not post
  this handle again. It is title-neutral (section 1).
- The unavailable body is the subject-unavailable reply: a `null` title
  observation for X (section 1). The page keeps its existing handling of
  an unavailable entry (DS-004 "Read fails or target disappears").
- `attribution` is shown as on the Timeline. The page validates it as one
  of the three values, and treats any other value as a malformed answer.
- A withheld link shows the entry's activity without a control, and no
  reason.

## 5. Continuation rules (owner)

- The continuation string is an owner table key, never state. Its value is
  the `DispatchPosition`: `sequence` (count, boundary key, C_seq prefix and
  group hash), `out` (C_out), `bind` (C_bind), `lifetime` (X's generation
  handle), `modes` and, since BR-010 at `450a3c77`, `upper` (section 3.3:
  `upperSeq`, `head`). `upper` is set by the first page and
  copied unchanged, like `lifetime` and `modes`.
- A later page recomputes the whole sequence in its own snapshot. The
  module decides `page`, `changed` or `interrupted` (ARS-023 B8). The
  release mapping decides the body (section 4).
- **Exact binding first.** A retained continuation opens only with exactly
  the Session handle it was issued under, which is its `lifetime`. Any
  other request handle, even one for the same Session, gives step 1 of 4.1
  (unavailable). It is never read as a loss or a fallback.
- For a continuation bound to the request handle, `lifetime` differing
  from X's current generation is an established loss (`readDispatchPage`:
  `owner.lifetime !== after.lifetime`), decided by 4.1 as before.
- An evicted or unknown continuation gives the unavailable body, as today.

## 6. Handles, titles and return (page)

- **History state** holds handles, the view and return keys only. It never
  holds a title, entry text or count (DS-004; ARS-022 P6). Addresses carry
  none of these either.
- **Title states.** ARS-022 P3 applies per handle: the request **sent last**
  wins. Every mounted name is pinned (ARS-022 8.6; ADR-013 rule 8):
  - the rail;
  - the heading;
  - every note and recipient control, across all loaded pages (up to 2,000
    notes);
  - named returns.
- **Link cues.** The page numbers the displayed child controls (notes and
  reported recipients) from 1, in reading order across loaded pages:
  "Open child Session · link n". O3 witness child links are numbered
  separately, from 1, in `children` order (DS-004 at `5b89006`). The rail
  uses "Sessions · row n on this page". Cues are page-side only and never
  sent.
- **Return key.** When the reader opens a child control, the page stores
  one of:

  ```ts
  type ReturnKey =
    | { parent: string                         // the parent's handle
        control: "recipient"
        entry: string                          // the call's fact.entry, the sealed entry handle
        child: string                          // the recipient's handle
        outcome: "completed" | "error" | null  // the call's dispatch.outcome
        attribution: "best-effort" | "provisional" | null
        hint: number }                         // 0-based position in the loaded chain; a hint only
    | { parent: string
        control: "note"
        child: string                          // the child's handle: one note per child lifetime per chain
        attribution: "provisional" | null
        hint: number }
    | { origin: string                         // the handle of the O3 Session whose list held the control
        control: "witness"
        direction: "parent" | "child"          // O3 `parent` or an entry of O3 `children`
        target: string                         // the destination's handle
        hint: number }                         // 0-based index in `children`; 0 for the parent; a hint only
  ```

  `parent` in the first two shapes is the originating Session, which for
  those controls is always the parent. A witness control can lead up as
  well as down, so its originating Session is named `origin`: following
  **Open parent Session** stores the child as `origin`, and the return
  retraces that visit (DS-004 "Open and return").

- **Why these identities are stable.**
  - An entry handle is sealed deterministically: the same row, with the
    same stored bytes, has the same handle for the owner's lifetime
    (`src/session-catalog.ts:101–110`, `:180–187` at `f2743208`). A changed
    row has a new handle.
  - A child handle names one generation (ARS-024). A replaced child has a
    new handle.
  - The ordinal alone could land on another call with identical text after
    earlier occurrences changed (DS-004 "Distinguish repeated calls ... by
    occurrence, relationship and destination"), so it never identifies.
- **On Back**, the page posts a fresh first page for the originating
  Session (`parent` or `origin`) and searches:
  - **recipient:** in a **retained** chain, loading pages in order until
    the chain ends: a fact with `fact.entry === entry` whose
    `dispatch.reported_recipient.handle === child`, with equal `outcome`
    and `attribution`;
  - **note:** in a **retained** chain, likewise: a note with
    `child.handle === child` and equal `attribution`;
  - **witness:** in the **O3** first page only, because witness links come
    only on a first page: for `direction: "parent"`, `parent.handle ===
    target`; for `"child"`, an entry of `children` with `handle ===
    target`. No later page is read for it.

  Each kind matches only its own source. A retained note or recipient never
  stands in for a witness control, or the reverse, even with an equal
  handle (DS-004: "Retained notes, reported links and witness controls
  never substitute for one another").

  **Newest first** (BR-010 at `450a3c77`) changes none of these rules.
  Returns and entry deep links identify an occurrence by its sealed
  `entry` and child handle, never by position. So after paging or
  regrouping, a return reaches that exact occurrence or phase, not
  whatever now sits in its old place. A repeated link to one child is
  told apart by its call's `entry`. The search still reads pages in
  display order, so an older target needs more pages, within the
  existing 100,000-fact journal ceiling. A grouped finish's return
  focuses that finish's own control inside its call (section 3.1).

  **Searches and the fixed edge** (section 3.3). Every search starts with
  a fresh first page, so it takes a new edge, and its continuations stay
  below that edge. Unrelated activity recorded during the search
  therefore cannot end it. This covers Back, a named return, an entry
  deep link (`src/dashboard-page.ts:1440`) and a restore, all through
  `readThrough` (`:1557–1576`).

  A related addition can still give `changed`, for example the finish of
  a call in flight at the edge. Returning to a parent whose dispatch is
  still running is the common case. So a search that meets `changed` (not
  `interrupted`, unavailable or a scope fallback) starts again from a
  fresh first page, at most two more times per search. Only then does it end
  as "no match" with the existing changed-view recovery. Each new attempt
  is an ordinary fresh read. The retry only reads again and adds no
  product meaning; the bound keeps a busy Session from looping.

  `hint` only decides which loaded page to reveal first while searching.
  It never accepts an occurrence that does not match. A rename alone is not
  a change. The reader can interrupt the search; delayed focus and scroll
  are then cancelled (DS-004).
- **During the search** (cursors and titles):
  - each page is an ordinary request under section 4, with its 64-hex
    continuation; title observations follow section 1 (P3);
  - `interrupted` keeps the progress made, offers **Retry** with the same
    continuation and resumes the search, not a restart or a catalog outage;
  - `changed`, or a fresh fallback that switches scope, ends the search as
    "no match".
- **No match**, or an origin answer in the other scope (a retained origin
  that now answers O3, or an O3 origin that now answers retained): announce
  "This view changed". Focus goes to the nearest surviving control in that
  entry, otherwise the Timeline view control. A lost witness control has no
  entry, so focus goes to the Timeline view control, never to a
  neighbouring child. Only an **unavailable** origin offers **Back to
  Sessions**; a usable O3 answer is not an unavailable origin. A
  replacement is never followed, and a link is never replayed from
  history.

## 7. Recorded activity (`/catalog/session/statistics`)

```ts
type RecordedActivity = {
  session: SessionIdentity
  scope: "inclusive" | "own"
  tracking: boolean
  tools: { state: "not-counted" } | ({ state: "counted" } & Split<ToolCounts>)
  team: { state: "not-counted" } | ({ state: "counted" } & Split<TeamCounts>)
}

// tracking true: both partitions; tracking false: one unsplit partition
type Split<T> = { attributed: T; provisional: T } | { recorded: T }

type ToolCounts = {
  tool_calls_recorded: number                  // finished tool calls, all tools
  skill_tool_calls: { completed: number; error: number }
  skill_loads: number                          // 0 is a recorded zero
  by_skill: { skill: string; count: number; content_check: ContentCheck }[]
  by_agent: { agent: string; count: number; content_check: ContentCheck }[]
  by_work:  { skill: string; agent: string; work: { action: string; task: string | null } | null;
              count: number; content_check: ContentCheck }[]   // one row per finest group; task: the recorded task node ID
}
type ContentCheck = { included: number; not_included: number; not_checked: number }
type TeamCounts = { entries: number; by_agent: { agent: string; entries: number }[] }
```

**Scope** (from `consolidateStatistics`, `src/consolidated-statistics.ts:81–85`
at `f2743208`):

| Component status | Wire | Page |
| --- | --- | --- |
| `subtotal` | `scope: "inclusive"` | "This Session and eligible descendants", and **Subtotal · counted Sessions only** beside every figure and breakdown |
| `selected-only` | `scope: "own"` | **Combined figures unavailable**, then **This Session only · descendant coverage unknown** in place of the inclusive scope |
| `unavailable` | the unavailable body | **Recorded activity unavailable**, and **Team counts unavailable** |
| — (X is admitted, and the request's handle is superseded or this request superseded it, T4; ARS-024 section 6) | `{"status":"changed"}` | See "Changed" below |

**Changed.** Statistics is a handle-only route of ARS-024 section 6, so a
superseded handle never shows figures of X's current lifetime. The owner
decides this from its one issuance, before any figure is read
(`src/session-statistics-owner.ts` at `ba59f57`). The body is
byte-identical to the Timeline's `changed`. The page:
- shows "This view changed" in the Recorded activity panel, with no
  figure, breakdown, Team count or Retry, and offers the named return or
  **Back to Sessions**, as for a first-page `changed` on the Timeline
  (4.1). It does not post this handle again, because that answer would be
  `changed` again;
- treats it as title-neutral (section 1);
- does not clear any other panel of the view because of it: each answer
  decides only its own panel.

DS-004 has no Recorded-activity-specific wording for this state, so the
page uses its general "This view changed" copy. The designer may refine
the wording; the behavior above is the contract.

- `counted_sessions` and `omission` are **not sent**. The figure is always
  a subtotal (U2). DS-004 gives no wording for an established omission, so
  none is shown; this ARS sends nothing extra.
- **Which limit gives which scope** (ADR-013 rule 7, unchanged):
  - over-limit F at any node, more than R_max raw rows, a second arrival,
    or a known replacement: `selected-only` (`scope: "own"`), or
    unavailable when X itself cannot be counted;
  - reaching N_max = 500 descendants read, or the budget B: still
    **inclusive**, a subtotal. An omission there is only an internal fact
    (`more_eligible_unread`, `omission`) and is never sent;
  - the one N_max or B case that becomes `own`: a member that was read
    and used one of the bounded places is ineligible in the final
    snapshot. A hidden member must not decide which visible ones count
    (`src/family-settlement.ts` at `ba59f57`);
  - exactly 500 members, or exactly B entries, with nothing left, is not
    an omission.
- **Handles.** The answer **sends** no handle other than `session`. The
  per-child `members` list of today's body is removed, so statistics
  never become a second family path (DS-004). To qualify counted
  lifetimes, the owner still runs one registry issuance per answer over X
  and the descendants the walk read (ARS-024 L1). That records at most one
  generation, with its private registry handle, per lifetime. It is never
  sent. A repeated visit finds the same generations (T2) and allocates
  nothing, so registry memory grows with distinct lifetimes read, not with
  visits.

**Attribution is separate from scope** (BR-012; DS-004 "Scope and
attribution answer different questions").
- With `tracking: true`, every counted block has `attributed` (matched
  facts) and `provisional` (unestablished facts). Each partition reconciles
  on its own. Different facts are never counted.
- The page shows "Attributed · best effort: n" and "Provisional · Session
  attribution not established: m" for each measure, team count and
  breakdown, and keeps both labels in closed summaries and speech. It never
  shows a sum as the Session's own figure.
- With `tracking: false`, `recorded` is the single block, without labels.
- **A supported zero versus not counted or unknown.** `state` is the
  component's, decided over both partitions together:
  - `tools` is `not-counted` when no finished tool call and no load was
    counted, and `team` when no entry was counted (`figuresOf`). The page
    shows **Not counted**, never 0 (ARS-020: "not counted is never zero");
  - inside `state: "counted"`, a partition with no facts of a measure
    shows a recorded **zero**: a supported answer about counted Sessions;
  - descendant figures under `scope: "own"`, and everything under the
    unavailable body, are **unknown**. The page never shows them as zero
    and never fills a split with zeros.
- **No omission is disclosed.** BR-012 does not require one. The subtotal
  qualification stands for every inclusive answer.

**Ordering and grouping** (owner).
- `by_skill`, `by_agent` and team `by_agent` are the component's
  `by_skill`, `by_agent` and `team.by_agent`, in the component's order: by
  skill name and by agent label (`src/consolidated-statistics.ts:192–217`
  at `f2743208`). The owner does not re-sort.
- `by_work` is the component's **`groups`**: ARS-020's finest groups,
  keyed by the skill, the shown agent and the **recorded** Action and task
  IDs (`figuresOf`, line 183). Each row is `{skill, agent, work, count,
  content_check}` of one group, in the component's order (skill, agent,
  then ARS-020's work order). This is the same row shape as today's
  `groups` (`releasedSkillStatistics`).
  - Two groups with the same visible `work` text stay two rows. Rows are
    never merged by label (DS-004 "Preserve distinct lookalike groups").
  - The component's own `by_work` rollup (`WorkRollup`) is **not** sent.
- **IDs in `work`.** The recorded **Action ID** is never sent. The
  recorded **task node ID** is sent, verbatim, as `work.task`, exactly as
  today's statistics and entry routes send it. This is not a new release:
  ADR-007's class table shows "Work (Action and task)" as "Action title
  (current, as in Plan view) and task node ID" from the row's `node_id`,
  and ARS-020 ("Seam", "Wire") uses that derivation (`src/retained-journal.ts:345`
  and `:662`; the page shows it as "· task" in `src/dashboard-page.ts:1568–1569`,
  both at `168b104`). Precisely:
  - `work` is non-null only when the recorded Action's title may be shown.
    Then `work.task` is the receipt's recorded `node_id` string, or `null`
    when the receipt recorded no task ("no task selected");
  - when `work` is `null` ("No work shown"), neither ID is sent, even when
    one was recorded;
  - no task title, Plan revision or other node field is sent in
    statistics.
- **Grouping is by the recorded IDs, never by the wire values.** Two groups
  with equal `work`, for example `{"action":"Cache","task":"t1"}` under two
  different recorded Actions with one title, stay two rows, as do groups
  with `work: null` for different reasons. The page never merges or
  compares rows by `work` (BR-012; DS-004 "Preserve distinct lookalike
  groups"). Shared fixtures include such a pair.

**Page validation.** Within each partition:
- each `by_skill`, `by_agent` and `by_work` sums to `skill_loads`;
- each row's `content_check` sums to its `count`;
- team `by_agent` sums to `entries`.

A violation, or any other shape, shows **Unexpected answer** with no
numbers. A network failure or non-200 shows **Couldn't read recorded
activity** with Retry. The page shows its own receipt time as the read
time.

**Required component change (owner).** `consolidateStatistics` must count
partitions inside one budget:
- `EligibleFact` gains `attribution: "attributed" | "provisional"`;
- which Sessions are counted is decided once, over all facts (the existing
  budget rule);
- each figure is then tallied per partition, giving `Split`.

Two separate calls are not equivalent: a Session could fit one
partition's budget and not the combined one. Without tracking the owner
labels every fact `provisional` and serializes that block as `recorded`.
That is the one change to how statistics counts. Where statistics gets
its journal is in section 12.7, and section 12.10 lists every seam the
route composition adds.

## 8. Limits

| Limit | Value | Source | Wire effect |
| --- | --- | --- | --- |
| Family A, raw immediate rows | 2,000 (`FAMILY_CHILD_LIMIT`) | BR-010, BR-012 | over it: `family: "unavailable"`; statistics own-only |
| Raw rows per walk | 20,000 (R_max) | BR-012 | statistics own-only; links unchanged |
| Descendants read | 500 (N_max) | ADR-013, S-W may adjust | inclusive subtotal; own-only only if a read member is lost in the final snapshot (section 7) |
| Eligible entries | B = ARS-020 row budget | ADR-013 | inclusive subtotal; own-only only if a read member is lost in the final snapshot (section 7) |
| Timeline page | 50 occurrences | `SESSION_TIMELINE_LIMITS.page` | `continuation` |
| Rail page | Whole native pages: stop after the native page that reaches 20 rows (`ROW_TARGET`); at most 69 rows (19 + `NATIVE_PAGE_LIMIT` 50); at most 6 native pages (`SCAN_PAGE_BOUND`) | ADR-004; `src/session-catalog.ts:16–20` | `continuation`; `scan-incomplete` at the scan bound |
| Continuations kept | 64 per table | today | an evicted one is unavailable |
| Title | 512 UTF-16 units | ARS-022 | longer is `null` |
| Request body | 1,024 bytes | listener | 404 |
| Actions page, tied Actions read | `SESSION_ACTIONS_LIMITS` (`src/engineering-history.ts:355`) | ADR-006 | `continuation`; over the tied bound: unavailable |
| Action handles kept | `ACTION_HANDLE_BOUND` (`src/session-actions.ts:37`) | ADR-006 | a full table: unavailable, never evicts |
| Actions continuations kept | `ACTIONS_CONTINUATION_BOUND` (`src/session-actions.ts:39`) | ADR-006 | an evicted one is unavailable |
| Plan roster rereads | `PLAN_ROSTER_ATTEMPTS` (`src/session-actions.ts:35`) | ADR-007 section 4 | a roster that keeps moving: unavailable |
| Plan task positions linked | `TASK_LINK_POSITIONS` (`src/retained-journal.ts:90`) | ADR-007 section 4 | over it: no task links, no signal |
| Sessions in one bridge snapshot | `SNAPSHOT_IDS` (`src/placement-admission.ts:11`; `src/roots-source-bridge.ts:226`) | ADR-011 section 4 | more is an unavailable snapshot; sections 11.3 and 12.5 stay within it (at most `TASK_LINK_POSITIONS` reporters, at most `FAMILY_READ_BOUND` − 1 candidates) |
| O3 first-page family reads | `FAMILY_READ_BOUND` (`src/session-journal.ts:34`), including X's own read | ADR-005 B1 | links past the bound are omitted, no signal (12.5) |

The rows added for sections 11 and 12 name the existing constants rather
than restate their values; those constants are the authority, and this
specification changes none of them.

No response states a limit, a raw count or which limit applied.

## 9. Parallel work

- **Owner:**
  - the projection of sections 2, 3, 4 and 7 over the named components;
  - the continuation tables;
  - the `consolidateStatistics` partition change;
  - route tests on the fake host with the closed key sets.
- **Page:**
  - rendering, groups, cues, title states, pinning, return keys and
    validation (sections 2, 3, 4, 6 and 7);
  - all of it against fixture bodies built from these shapes, including
    `family: "unavailable"`, `tracking: false`, `changed`, `interrupted`,
    an O3 body on a later page, `scope: "own"` and a sum violation.
- **Owner, sections 11 and 12:** the Actions and Plan routes over
  `SessionReferenceTies` and `ReporterControls`, and the composition
  seams of section 12.10, with their route tests.
- **Page, section 11:** the per-tie and Plan-context labels, and the
  validation of the new keys.
- **Shared fixtures:** the bodies of sections 10 and 11.5, plus one JSON
  body per row of the tables in sections 4, 7 and 11. Both sides test
  against the same files.
- **Not unblocked here:** activation, F4 and F5 integration (ADR-014 holds;
  ARS-024 Confirmation). ARS-024's pure-model gate passed (run `0c56429e`,
  critic QA `01cf4ea4`); it approves the model only.

## 10. Example bodies (exact observed wire)

Each example is the complete response body as the listener sends it,
shown pretty-printed; the wire has no whitespace. Handles are shortened
here as `"h_X…"`, and continuations as `"c_1…"`; on the wire each is 64
lowercase hexadecimal characters. Entry handles are shortened as
`"e_…"`. These examples predate section 2's `group` and `path`, section
3's newest-first order and section 3.1's added keys. Where they differ,
sections 2, 3 and 3.1 govern; the examples are not an alternative
encoding.

**Rail, first page.**

```json
{"status":"ok","rows":[{"handle":"h_X…","title":"Fix cache expiry"},{"handle":"h_Y…","title":null}],
 "continuation":"c_1…","coverage":"more-available","empty":false}
```

**Select.**

```json
{"status":"ok","title":"Fix cache expiry"}
{"status":"changed"}
{"status":"unavailable"}
```

**Rail, confirmed empty.**

```json
{"status":"ok","rows":[],"continuation":null,"coverage":"end-reached","empty":true}
```

**Timeline, retained first page with tracking.** The `subagent` start is
bound to child c. Two claims are tied. Child d has a dated note, and
child e an undated one.

```json
{"session":{"handle":"h_X…","title":"Fix cache expiry"},
 "scope":"retained","tracking":true,"family":"links",
 "occurrences":[
  {"occurrence":"fact","dated":true,"tied":false,"attribution":"best-effort",
   "fact":{"kind":"tool-started","recorded_at":"2026-12-18T10:00:00.000Z","agent":"coder","entry":"e_1…","tool":"subagent",
           "dispatch":{"outcome":"completed","reported_recipient":{"handle":"h_c…","title":"Run tests"}}}},
  {"occurrence":"fact","dated":true,"tied":true,"attribution":"best-effort",
   "fact":{"kind":"claim","recorded_at":"2026-12-18T10:01:00.000Z","agent":"coder","entry":"e_2…","excerpt":"Cache fixed","truncated":false}},
  {"occurrence":"fact","dated":true,"tied":true,"attribution":"provisional",
   "fact":{"kind":"claim","recorded_at":"2026-12-18T10:01:00.000Z","agent":"coder","entry":"e_3…","excerpt":"Tests pass","truncated":false}},
  {"occurrence":"note","dated":true,"tied":false,"attribution":null,
   "created_at":"2026-12-18T10:02:00.000Z","child":{"handle":"h_d…","title":"Run tests"}},
  {"occurrence":"fact","dated":true,"tied":false,"attribution":"best-effort",
   "fact":{"kind":"tool-finished","recorded_at":"2026-12-18T10:05:00.000Z","agent":"coder","entry":"e_4…","tool":"subagent","status":"completed","dispatch":null}},
  {"occurrence":"note","dated":false,"tied":false,"attribution":null,
   "created_at":null,"child":{"handle":"h_e…","title":null}}],
 "continuation":null}
```

The two child controls are "link 1" (the recipient c) and "link 2" (the
note for d), then "link 3" (e). Opening link 1 stores
`{"parent":"h_X…","control":"recipient","entry":"e_1…","child":"h_c…","outcome":"completed","attribution":"best-effort","hint":0}`.

**Timeline, family unavailable and no tracking.** No note, no recipient
and no attribution; the dispatch outcome is still sent.

```json
{"session":{"handle":"h_X…","title":"Fix cache expiry"},
 "scope":"retained","tracking":false,"family":"unavailable",
 "occurrences":[
  {"occurrence":"fact","dated":true,"tied":false,"attribution":null,
   "fact":{"kind":"tool-started","recorded_at":"2026-12-18T10:00:00.000Z","agent":"coder","entry":"e_1…","tool":"subagent",
           "dispatch":{"outcome":"completed","reported_recipient":null}}}],
 "continuation":"c_2…"}
```

**Timeline, other outcomes.**

```json
{"status":"changed"}
{"status":"interrupted"}
{"status":"unavailable"}
```

**Outcome cases** (one shared fixture each; X's handle is current unless
stated):

| Request | X's admission read | Witness rows showable | Body | Page result |
| --- | --- | --- | --- | --- |
| Retained continuation | failed; X's generation still current at the final release | any | `{"status":"interrupted"}` (5b) | Rows kept; Retry posts the same continuation |
| Retained continuation | failed; another answer superseded X's generation (for example by T4) before the final release | yes / no | O3 first page / unavailable (6, journal rule; X was not admitted in this request) | Retained rows cleared; the chain ends. Never `interrupted` |
| Retained continuation | refused | yes | O3 first page (5a) | Retained rows cleared; O3 chain starts |
| Retained continuation | rejected with this profile's positive-absence shape for X's ID (4.3) | yes / no | O3 first page / unavailable (5a) | Chain cleared; never `interrupted` |
| Retained continuation | rejected with another build's tag, or a mismatched or missing `sessionID` (4.3) | any | `{"status":"interrupted"}` (5b, X's generation current) | Rows kept; Retry |
| Retained continuation | refused | no | unavailable (5a) | "History unavailable"; chain cleared |
| Retained continuation | admitted, chain lifetime differs | any | `{"status":"changed"}` (4 or 6) | Chain cleared; reload |
| First page | failed | yes | O3 first page (5b, journal rule) | O3 chain starts |
| First page | failed | no | unavailable (5b, journal rule) | "History unavailable" |
| O3 continuation | refused or failed | yes | O3 page | Appended to the O3 chain |
| O3 continuation | admitted | any | `{"status":"changed"}` (3) | Chain cleared; reload gives the retained Timeline |

Traces for the two failed-admission retained cases, with handle `h0` for
generation g0 and a stored retained continuation:
- **Current:** steps 1–4 do not match (`h0` is known, no `issue` runs
  because X was not admitted, there is no O3 continuation, and X is not
  admitted). 5a does not match (the read did not complete). 5b: the read
  failed, it is a retained continuation, and `callerCurrent()` is true at
  the final release, so the body is `interrupted`.
- **Superseded:** the same up to 5b, but `callerCurrent()` is false at the
  final release, so 5b does not apply. Step 6 matches (g0 superseded under
  any module status). X was not admitted in this request, so the journal
  rule gives the O3 first page or the unavailable body, and the chain ends.

**O3 fresh fallback** (step 5a: X's admission read completed and refused
X when a later retained page was requested). Titles are null, the unbound row is provisional, and
a fallback carries no family links.

```json
{"session":{"handle":"h_X…","title":null},"scope":"this-instance","tracking":true,
 "parent":null,"children":[],
 "facts":[{"kind":"tool-started","recorded_at":"2026-12-18T10:00:00.000Z","agent":"coder","attribution":"best-effort"},
          {"kind":"claim","recorded_at":"2026-12-18T10:01:00.000Z","agent":"coder","attribution":"provisional"}],
 "continuation":"c_3…"}
```

**Recorded activity, inclusive with tracking.** Two `by_work` rows have
the same visible work text, because they are distinct groups.

```json
{"session":{"handle":"h_X…","title":"Fix cache expiry"},"scope":"inclusive","tracking":true,
 "tools":{"state":"counted",
  "attributed":{"tool_calls_recorded":4,"skill_tool_calls":{"completed":2,"error":0},"skill_loads":2,
   "by_skill":[{"skill":"sql","count":2,"content_check":{"included":2,"not_included":0,"not_checked":0}}],
   "by_agent":[{"agent":"coder","count":2,"content_check":{"included":2,"not_included":0,"not_checked":0}}],
   "by_work":[{"skill":"sql","agent":"coder","work":{"action":"Cache","task":null},"count":1,"content_check":{"included":1,"not_included":0,"not_checked":0}},
              {"skill":"sql","agent":"coder","work":{"action":"Cache","task":null},"count":1,"content_check":{"included":1,"not_included":0,"not_checked":0}}]},
  "provisional":{"tool_calls_recorded":1,"skill_tool_calls":{"completed":0,"error":0},"skill_loads":0,
   "by_skill":[],"by_agent":[],"by_work":[]}},
 "team":{"state":"counted",
  "attributed":{"entries":6,"by_agent":[{"agent":"coder","entries":6}]},
  "provisional":{"entries":2,"by_agent":[{"agent":"coder","entries":2}]}}}
```

The provisional `skill_loads` of 0 is a recorded zero inside a counted
scope.

**Recorded activity, superseded handle.**

```json
{"status":"changed"}
```

**Recorded activity, own figures without tracking.**

```json
{"session":{"handle":"h_X…","title":"Fix cache expiry"},"scope":"own","tracking":false,
 "tools":{"state":"not-counted"},
 "team":{"state":"counted","recorded":{"entries":3,"by_agent":[{"agent":"coder","entries":3}]}}}
```

The page shows **Combined figures unavailable**, **This Session only ·
descendant coverage unknown**, **Not counted** for tools, and the team
figure without attribution labels.

The shared fixtures of section 9 start from these bodies, with the
shortened handles and continuations expanded to valid 64-character
lowercase hexadecimal values.

## 11. Related Actions and Plan under an issued reference (O2)

**What changes for the reader.** Related Actions and the Plan view keep
their content and their access rules. With tracking on, each tie in
Related Actions gets an attribution label, and each Plan names how well its
Action is tied to this Session. A tie that belongs to another lifetime is
no longer shown. A Plan task links to the reporter's journal entry only
when that reporter is freshly admitted and the report is matched to it.

**Why.** ADR-014 section 5 (row "O2") and DS-004 ("When a Session moves or
is replaced") require each Action tie and the relevant Plan context to be
labelled, and different-lifetime ties to be excluded. ADR-006's bodies
carry no attribution, so the page could not show the labels. The owner
modules that classify ties (`src/session-reference-ties.ts`) and decide
reporter controls (`src/session-reference-controls.ts`) exist at
`35a03b8`, but no route serves them.

**One normal example.** The reader opens Related Actions for handle hX.
The owner resolves hX in the registry, classifies X's ties under hX's own
reference and returns two Actions. "Fix cache expiry" has a `plan-save`
tie that is `best-effort` and a `selection` tie that is `provisional`. The
page shows each label beside its tie. The reader opens its Plan. The Plan
answer says `attribution: "best-effort"`, because one tie is established.
One task's last report was made by Session R. R is admitted fresh in this
answer and its report's author mark matches R, so the task links to R's
entry. Another task's report has no mark, so it shows the report without
a link.

**What stays as ADR-006 decided.**
- The requests: `/catalog/session/actions` `{ "handle": string,
  "continuation"?: string }` and `/catalog/session/plan` `{ "handle":
  string, "action": string }`.
- No native read of the viewed Session, no fresh placement check, and no
  title: `session` is `{ "handle": string }` only (ARS-022 section 4).
  Both routes, their unavailable body included, are title-neutral
  (section 1).
- Which Actions and which ties exist, the release block and the
  independent exclusions. `EngineeringHistory.sessionActions` and
  `sessionPlan` still decide them. Classification under the reference only
  removes or qualifies; it never adds a tie, an Action or a link.
- Order, page size, `plan.state`, the whole-revision Plan, optional node
  keys, `plan.progress` and its one wording.

### 11.1 Which reference classifies the answer

- The request handle is resolved with `registry.resolve(handle)`. The
  routes serve the reference it names, **superseded included**, inside its
  own window W(G), by ARS-024 sections 6 (column "O2") and 7.2. A
  superseded handle is not `changed` here and is never redirected to the
  current generation. Nothing on the wire says that the reference is
  superseded.
- An unknown handle, an ended owner, or a registry that cannot answer
  gives the one unavailable body.
- Each tie is classified on its own basis (explicit, implicit, Plan
  revision, current selection), as ADR-014 section 5 row "Action ties"
  states and `session-reference-ties.ts` implements:

  | Owner class | Wire `attribution` (tracking on) | Visible label |
  | --- | --- | --- |
  | `attributed` | `"best-effort"` | **Session attribution: best effort** |
  | `qualified` | `"provisional"` | **Provisional · Session attribution not established** |
  | excluded | the tie is not sent | none |

- With tracking off (section 1), every kept tie has `attribution: null`
  and no label is shown. Exclusion by window still applies, because it
  needs no fingerprint. Missing marks alone never remove a tie (ADR-014
  section 5, "Missing marks alone never revoke O2").
- An Action left with no kept tie is not sent. Nothing says that a tie or
  an Action was dropped.
- **Action handles** are keyed by (Session handle, Action ID), with
  `ACTION_HANDLE_BOUND`. The Session handle is the exact one the list
  answer was given. A Plan request is accepted only when its Session handle
  is **exactly** the one the Action handle was issued for. Resolving to the
  same native ID is not enough. Any other pairing is unavailable before any
  read, and it never falls back to another handle's answer. So one Action
  listed under an old and a new generation handle has two Action handles,
  each classified under its own reference.
- **List continuations** are bound to the request's Session **handle**,
  not to the native ID, and to the position. A continuation posted with any
  other handle, even one for the same Session, is unavailable, decided
  before any read. One list chain therefore never mixes two references'
  classifications.

### 11.2 Wire

```ts
type Attribution = "best-effort" | "provisional" | null   // null exactly when tracking is false

type ActionList = {                      // /catalog/session/actions; no "status" key
  session: { handle: string }            // the request's own handle, as posted
  tracking: boolean
  actions: ActionSummary[]               // at most SESSION_ACTIONS_LIMITS.page
  continuation: string | null            // 64 lowercase hex
}
type ActionSummary = {
  handle: string
  title: string
  goal: string
  state: "active" | "paused" | "completed" | "cancelled"  // src/model.ts:4, unchanged
  ties: { tie: "activity" | "plan-save" | "selection"; attribution: Attribution }[]
  plan: { state: "saved"; revision: number } | { state: "none" } | { state: "unavailable" }
}

type PlanAnswer = {                      // /catalog/session/plan; no "status" key
  session: { handle: string }            // the request's own handle, as posted
  tracking: boolean
  action: { handle: string; title: string; attribution: Attribution }
  plan: Plan                             // ADR-006's body, unchanged except last_report.entry (11.3)
}
```

- **Closed key sets in this order**, as section 1 states for every body.
  `ties` holds 1 to 3 objects, distinct, in the owner's fixed order
  `activity`, `plan-save`, `selection`.
- `action.attribution` is the best of the Action's kept ties under the
  request's reference: `"best-effort"` when any kept tie is attributed,
  otherwise `"provisional"` (`bestOf` in `src/session-reference-ties.ts`).
  It qualifies the Plan's association with this Session, not the Plan's
  text or progress.
- **Key order applies to the objects this section defines:** the two
  bodies, `session`, `action`, each `ActionSummary`, each tie, and a task
  link's `{ session, entry }`. Inside `plan` (its nodes, `progress` and
  `last_report`), ADR-006's contract is unchanged. Those are closed key
  sets, with optional keys present only when saved, and ADR-006 fixes no
  key order. `entry` is the one added key of `last_report`. A consumer
  validates the set and must not reject an order it does not expect.
- **What may differ between answers.** The list and a later Plan answer
  are separate reads, so their attributions can legitimately differ in
  either direction:
  - higher: a mark or record committed between the two reads newly
    attributes a tie;
  - lower: the reference narrowed by T4 between the reads or in the Plan
    answer's own issuance (11.3 step 7.1), or the mark owner stopped
    lending a key, so its ties are unestablished.

  Neither is a fault. `tracking` cannot differ between successful answers
  for one handle. It is decided once per lifetime (12.3), the mark
  owner's binding is decided when it binds and can only turn off
  afterwards (`src/session-mark-owner.ts:11–21` at `35a03b8`), and no
  handle outlives its lifetime. For the same reason `tracking: false`
  never comes with a task link: no key is ever lent, so ARS-024 rule 2
  cannot hold.
- **Unavailable.** Every `ReferenceTiesUnavailable` reason (`unknown-handle`,
  `no-window`, `untied`, `classified`, `limit`, `defective`, `read-error`,
  `drift`), every `sessionActions` or `sessionPlan` unavailability, a full
  handle table and any unexpected error give `{"status":"unavailable"}`.
  For the Plan route `untied` includes an Action that is tied to the
  Session but not inside this reference's window.
- **Progress withheld.** When `tiesOf` answers `classification:
  "not-admitted"`, the Plan is sent with `progress: "withheld"`, no node
  has a `progress` key and no task is linked, exactly as ADR-006 states
  for an independently restricted status input. The progress shown is
  withheld when either `tiesOf` or `sessionPlan` withholds it.

### 11.3 Plan answer: reads, task links and release

**Two phases.** A Plan answer has a **preflight**, which only gathers
inputs and releases nothing, and **one final owned read**, from which
everything sent is taken. It keeps the roster loop of ADR-007 section 4
and of `src/session-actions.ts` (`PLAN_ROSTER_ATTEMPTS`).

**Preflight** (no part of it is sent, and nothing in it is a release):
1. Owner live; the Session handle resolves (`registry.resolve`); the
   Action handle was issued for **exactly this Session handle** (11.1).
   Otherwise unavailable, with no read.
2. `planRoster` in its own `Store.ownerRead`: the roster key and the
   distinct reporters. None are given beyond `TASK_LINK_POSITIONS`. A
   failed roster read is retried like a moved roster (step 8).
3. For each reporter t: `registry.observe()`, then `get(t)`, with no
   await between them (ARS-024 I3a). The observation's `hPre` is t's
   ADR-007 boundary ("R's boundary read first"); no second boundary
   read is taken. Then the record must have `id === t`, and `isLocal`
   must pass.
4. One `bridge.source.snapshot` for every reporter that passed step 3:
   placement, and the optional lookup only as 12.3 allows.
5. The preflight's result is, for each reporter that the snapshot
   admitted, its **whole `AdmittedRead`** (`id`, `created`, `cur`,
   `lookup` and its `observation`), kept unchanged. A reporter whose read,
   identity, path check or placement failed has no admitted read, and only
   its positions lose their link (ADR-007 section 4).

**Final owned read.** One synchronous block, with no `await`, callback,
timer or Promise resolution from its first statement to `send`:
6. The owner is live, the Session handle still resolves to the same
   reference, and the Action handle still belongs to it.
7. **One** `bridge.source.decide` (ADR-016: the owned read for a
   registry decision; its first read is `hPost`, and it supplies
   `marksSince`). Inside it, in this order:
   1. **Issuance first.** One `registry.issueAnswer` over **every**
      admitted read from step 5, whether or not its reports will be
      linked or are eligible (ARS-024 I3b, and section 9 rule 3:
      "`issue` has already run (T1–T4) for the admitted target"). It runs
      before any classification of the viewed Session, because a reporter
      with the viewed Session's ID can give T4. T4 closes the current
      generation, and W(G) reads that server state. Classifying first
      could place a tie of the new lifetime inside the old reference's
      window. **The only effect this issuance may have on the viewer's
      answer is that T4 narrowing**: the request handle closes at the
      change, so ties after it are excluded. Issuance never widens W(G),
      never moves the request handle to another generation, never makes
      the answer `changed` (O2 serves a superseded reference, 11.1), and
      never adds a tie or raises a class (rule 5). Any other outcome
      leaves the viewer's state as it was. That covers T1–T3 for the
      viewer's ID, a reporter's T6 or T7, and an issuance that is
      `unavailable` or throws. Such an outcome affects only the controls
      (step 9). The registry checks every read and decides every ID
      before it writes, so a refused or throwing issuance changes nothing
      (`src/session-registry.ts:225,247,268` at `35a03b8`).
   2. `tiesOf({ handle, actionId })`: the gate and the Action's
      attribution, under the reference as it stands after 7.1.
   3. `sessionPlan({ session_id, action_id, probed })`, with the roster
      key and, per admitted reporter, its step 3 boundary.
   4. Only when progress is shown and the Plan names task links: the
      control decision for each linked task, from 7.1's issued answer,
      that task's reporter's admitted read from step 5 (the same value,
      never a re-read), the report's `seq` and its eligibility in 7.3.
      Every task decides alone (ARS-024 section 9 rule 2).
8. `sessionPlan` answering `drift` ends this attempt with nothing sent,
   and the answer restarts at step 2, at most `PLAN_ROSTER_ATTEMPTS`
   times in all. After that it is unavailable. The issuance of a dropped
   attempt stays (ADR-016).
9. After the owned read has ended and been confirmed, still in the same
   synchronous block:
   - `controls.release` for each decided control: the generation must
     still be its Session's last (V27b);
   - the request handle still resolves to the same reference;
   - serialize, then `send(bytes)` (12.9).

   **A withheld control is not a failed answer.** Each of these removes
   only that task's `entry` key. The Plan is still sent, with the position
   exactly as read (ARS-024 section 9 rule 3):
   - the reporter has no admitted read;
   - issuance gave it T3, T6 or T7, or the issuance as a whole was
     `unavailable` or threw (every control is then withheld);
   - its marks are unavailable, it is not matched, or `release` refuses
     it (V27b);
   - its entry cannot be sealed.

   **The whole answer fails**, and the unavailable body is sent, only
   when:
   - the owner is not live, or the handles no longer resolve as in step 6;
   - `tiesOf` or `sessionPlan` is unavailable;
   - `drift` persists past `PLAN_ROSTER_ATTEMPTS`;
   - the final owned read is refused or its end cannot be confirmed;
   - an unexpected exception is thrown.

   A refused or failed owned read sends nothing decided in it. An aborted
   lifetime is the existing abort handling.

**One snapshot, one outermost owned read.** ADR-006's release block
requires the tie gate and the Plan read in one read snapshot. ADR-016
refuses a second owned read on a connection that is already in one. So
`tiesOf`, `sessionPlan` and the control decision run inside step 7
through forms that open only a nested `withOwnerSnapshots` (as
`EngineeringHistory` does today). The controls owner is split into its
issuance (7.1) and its per-candidate decision (7.4), which takes the
issued answer instead of issuing again. Called alone, `tiesOf` and
`list` keep their own outermost `Store.ownerRead` (ADR-016, table of
sites). The preflight's roster read in step 2 is outside the final read
and decides nothing sent: the final `sessionPlan` checks the roster key
again (`drift`).

**Task links.** `progress.last_report.entry` is `{ "session": <handle>,
"entry": <entry handle> }`. It is sent only when ARS-024 section 9 rule 2
holds for that task in **this** answer, and `release` agrees at the
final synchronous release (V27b):
- `session` is the generation handle this answer's issuance returned for
  the reporter. It may differ from the request handle, also when the
  reporter is the viewed Session itself. No Session is special-cased
  (rule 5);
- `entry` is sealed by the lifetime's one entry codec (12.1) and opens on
  the entry route under that reporter handle (section 4.4);
- otherwise the key is absent and the position stays exactly as read
  (rule 3). No placeholder, reason or count is sent.
- The answer's issuance may narrow the viewer **only** by T4, and only
  before the viewer is classified (step 7.1). After that, a reporter's
  admission, decision and class never widen or change the viewer's
  window, tie classes or `action.attribution` (rule 5).

**Behavior that replaces the legacy Plan route.** These follow from
ARS-024 section 9, already accepted; this section only places them on
the wire.
- The legacy route links the viewer's own reports without admission and
  issues reporter handles from the legacy Session table
  (`src/session-actions.ts:145–166`). Both stop. ADR-007 section 4
  condition 2 ("R is S"), and condition 4's "shared Session table", are
  superseded for this route by ARS-024 section 9 rules 2 and 5. DS-004
  states the same rule: "Fresh reporter links still need current
  admission."
- So with tracking off, and for unmarked or legacy reports, no task is
  linked (ARS-024 section 9 rule 3: "Unmarked and legacy records, K off
  and an optional miss all withhold the control"). The report itself
  stays visible.

### 11.4 Page

- **Related Actions.** Each tie shows its label in visible text in
  reading order, beside the tie's own words (DS-004 "When a Session moves
  or is replaced"). When all of one Action's ties carry the same value,
  one shared label for that Action's tie line may replace the per-tie
  labels, because that group is unambiguous (DS-004: "One shared label can
  qualify an unambiguous group"). With `tracking: false` the line is
  today's, with no label.
- **Plan context.** Each Plan panel's heading, which names the Action and
  the revision, carries the label for `action.attribution`. That applies
  to the single-Plan view and to each panel of **Plans by Action**. With
  `tracking: false`, no label.
- **Unchanged wording.** "Progress isn't available for this Plan" for
  `progress: "withheld"`. The Related Actions note for an unavailable
  answer, which says this is not a statement that the Session has none.
  A task without `entry` shows its last report without a control.
- **Validation.** `tracking` is a boolean. Every `attribution` is `null`
  exactly when `tracking` is false, and otherwise one of the two strings.
  Each tie object has exactly `tie` and `attribution`. Any other shape is
  handled as today's malformed Actions or Plan answer. These are also
  malformed, because the contract cannot produce them (11.2):
  - a `last_report.entry` in a body with `tracking: false`;
  - a Plan answer, or a later Actions page, whose `tracking` differs from
    the list it follows.

  They are not "This view changed", which would tell the reader that the
  evidence moved. Interior ADR-006 objects are checked as sets, not by
  order (11.2).
- **A Plan whose attribution differs from the list.** When a successful
  Plan answer's `action.attribution` differs from the best of that
  Action's ties in the list it was opened from, the page does not show
  the two labels side by side. It shows the changed view for that Plan
  panel, as DS-004 does for a Plan that moved, and the reload reads the
  list and the Plan again. The difference is legitimate (11.2), so it is
  never an unexpected answer.
- **A handle the page knows is superseded.** The server still answers
  O2 under a superseded handle (11.1). The page's own rule still holds on
  every route, the Actions and Plan routes included: once a fresh answer
  told it a handle is superseded (sections 4.1 and 4.4), it does not post
  that handle again, and shows the changed view without a read. That
  withholds content the server would allow, and is permitted. The server
  keeps answering for any client or page that has not learned it.
- **Title-neutral.** No answer of these routes, including the unavailable
  body, is a title observation (section 1).

### 11.5 Example bodies

**Related Actions, tracking on, one tie of each class.**

```json
{"session":{"handle":"h_X…"},"tracking":true,
 "actions":[
  {"handle":"a_1…","title":"Fix cache expiry","goal":"Stale reads stop after TTL","state":"active",
   "ties":[{"tie":"plan-save","attribution":"best-effort"},{"tie":"selection","attribution":"provisional"}],
   "plan":{"state":"saved","revision":3}},
  {"handle":"a_2…","title":"Regression coverage","goal":"Cover the TTL path","state":"active",
   "ties":[{"tie":"activity","attribution":"provisional"}],
   "plan":{"state":"none"}}],
 "continuation":null}
```

The page shows "saved the Plan · Session attribution: best effort" and
"current selection · Provisional · Session attribution not established"
for the first Action, and one shared provisional label for the second.

**Related Actions, tracking off.**

```json
{"session":{"handle":"h_X…"},"tracking":false,
 "actions":[{"handle":"a_1…","title":"Fix cache expiry","goal":"Stale reads stop after TTL","state":"active",
   "ties":[{"tie":"plan-save","attribution":null}],"plan":{"state":"saved","revision":3}}],
 "continuation":"c_1…"}
```

**Plan, one task linked to a fresh reporter, one not linked.**

```json
{"session":{"handle":"h_X…"},"tracking":true,
 "action":{"handle":"a_1…","title":"Fix cache expiry","attribution":"best-effort"},
 "plan":{"state":"saved","revision":3,"saved_by":"planner","progress":"shown","nodes":[
  {"id":"fix","kind":"task","title":"Correct TTL (v2)","parent":"m1","depends_on":["repro"],
   "progress":{"state":"needs-reconfirmation","last_report":{"kind":"completion","revision":2,"agent":"coder",
     "recorded_at":"2026-12-15T12:07:00.000Z","entry":{"session":"h_R…","entry":"e_…"}}}},
  {"id":"repro","kind":"task","title":"Reproduce stale reads","parent":"m1","depends_on":[],
   "progress":{"state":"open","last_report":{"kind":"reopen","revision":2,"agent":"reviewer",
     "recorded_at":"2026-12-15T12:30:00.000Z"}}}]}}
```

**Plan with progress withheld** (the ledger classification is not
admitted, so only `plan-save` or `selection` ties were read).

```json
{"session":{"handle":"h_X…"},"tracking":true,
 "action":{"handle":"a_1…","title":"Fix cache expiry","attribution":"provisional"},
 "plan":{"state":"saved","revision":3,"saved_by":"planner","progress":"withheld","nodes":[
  {"id":"fix","kind":"task","title":"Correct TTL (v2)","parent":"m1","depends_on":["repro"]},
  {"id":"repro","kind":"task","title":"Reproduce stale reads","parent":"m1","depends_on":[]}]}}
```

Action handles are shortened as `"a_…"` and the reporter handle as
`"h_R…"`; on the wire each is 64 lowercase hexadecimal characters.

## 12. Route composition: one registry lifetime

**What this fixes.** All dashboard routes share one Session registry for
the plugin lifetime (ARS-024 section 14.1 at `4416f5e`). This section
records the interface rulings that let the routes be wired onto it
without each route inventing its own seam. It adds no route, gate or
grant, and lifts no hold.

**Why it matters.** A handle means one lifetime only if every route
resolves it in the same registry. Tracking labels are honest only if
every route reads the same tracking decision. And the 50-read family
bound holds only if exactly one party makes those reads.

The labels R1 to R6 in the headings name the rulings of the route
composition handback (Action `e3d57090`), so review findings can cite
them.

### 12.1 One instance per plugin lifetime

The composition (`createLoomCore`, `src/plugin.ts:398`) creates each of
these exactly once per plugin lifetime, and hands the same instance to
every route that needs it:

| Instance | Used by |
| --- | --- |
| Roots source bridge and Session registry (ARS-024 section 14.1 at `4416f5e`) | rail, select, Timeline, O3 witness access, entry, statistics, actions, plan, and F5 capture |
| Reader slot: the placement source's one shared reader, filled by the placement `bound` callback | the bridge |
| `NativeFamilyInventory` | Timeline, statistics |
| Entry codec (`EntryHandles`) | Timeline, entry, plan |
| `EngineeringHistory` | Timeline, statistics (12.7), actions, plan |
| `SessionMarkOwner`, or none when the mark gate is off | the tracking decision (12.3), F5 capture |
| `SessionWitness` | O3 witness access, F5 capture (ARS-024 section 14). The first owner lifetime that builds a witness access over it claims it, and a witness access for another registry is refused (`createWitnessAccess`, `src/session-witness-access.ts:176–178` at `d91a6e59`) |

- When F4 is wired, the placement `bound` callback is always passed. It
  fills the reader slot, and it forwards to `bindMarkOwner` only when the
  mark gate (`marksGate`) admits this host. With the gate off, the reader
  serves placement-only reads; 12.3 says when the optional lookup may run.
- No route creates, replaces, resets or caches a second instance of any
  row above, or looks up "the current one" later.
- The capture corrections recorded after `4416f5e` (C2, C5 and C7) do not
  change this shared lifetime.

### 12.2 One handle space, switched at once

- Every route that takes or issues a Session handle (rail, select,
  Timeline, entry, statistics, actions, plan) resolves and issues it
  through the registry of 12.1.
- The legacy Session table (`createSessionHandles`) and the legacy
  catalog, journal and actions owners (`dashboardCatalog`,
  `dashboardJournal`, `dashboardActions`, `src/plugin.ts:2799`) leave the
  listener **in the same change**.
- **Why at once.** A handle issued by one table is unknown to the other,
  so a mixed listener would make the page's own handles unavailable on
  some routes. It would also give one Session two handles with different
  meanings. No compatibility layer is added.

### 12.3 One tracking decision (R2)

- `SessionMarkOwner` gains `lend(): { key, keyId } | null`. It is non-null
  only while the owner is on. `keyId` comes from F1's one derivation
  (`src/session-fingerprint.ts:77`), exported, not copied.
- Every consumer derives from it: the bridge's `key()` (ARS-024 section
  14.1 "Key"), the Timeline and statistics `fingerprints()`, O3's
  `tracking()` and the entry owner's tracking. With no mark owner,
  tracking is off.
- **Presentation** (`tracking` on the wire, section 1) is whether the
  owner was on when the reader binding settled. It is decided once and
  does not change in the lifetime (ADR-014 section 1, "Decided once").
  The key is still lent per snapshot. If `lend()` later returns null,
  `cur` is null, so items are unestablished and shown provisional; the
  presentation does not flip.
- **The optional lookup needs a successful binding**, decided
  independently of placement. The bridge reads `lend()` once per snapshot.
  Only when it is non-null does the snapshot use the reader's
  `readLookup` (placement plus the F2 lookup, ARS-024 section 8). That
  means the mark owner bound under its qualification (ADR-012
  `session-fingerprint-read`, which no profile lists today) and is on.
  Otherwise, **provided the placement reader is ready**, the snapshot
  uses the placement-only `read(ids)`:
  - covered cases: the mark gate is off, the host is capability-negative
    for `session-fingerprint-read`, the **mark owner's** binding is
    pending or failed, or the mark owner is off;
  - every admitted ID then gets `lookup: "absent"` and `cur: null`
    (ARS-024 section 8 rule 8: unread is treated as absent);
  - placement decides admission exactly as the placement-only read does,
    and no lookup failure can make that snapshot unavailable;
  - the slug statement never runs.
  So filling the reader slot with the gate off (12.1) gives the routes
  only the placement read they already use under ADR-011. At `35a03b8`
  the bridge always calls `readLookup` (`src/roots-source-bridge.ts:234`).
  That is safe there only because the reader is supplied when the gate is
  on, so this gate must land with 12.1's reader supply. Capture is
  unchanged: it calls the bridge only while the owner is on (ARS-024
  section 14.6).
- **The reported-recipient capability is a separate decision.** The
  Timeline owner takes it as its own optional dependency,
  `recipientCapability(): boolean` (`src/session-timeline-owner.ts:198`
  at `d91a6e59`), for the capability `dashboard-dispatch-recipient`
  (ADR-012; ARS-023 B8). That capability is not yet a `HostCapability`
  (`src/host-version.ts:22`).
  - Tracking does not imply it and does not replace it. The owner reads
    it once per request and keeps nothing.
  - **Disabled by default:** only `true` enables it. When it is absent or
    returns anything else, the owner skips the reported-recipient step
    only: it selects no recipient candidate in the L0 snapshot and makes
    no host recipient batch (`source.recipients`). So a first page stores
    `outcomes-only` for the whole chain.
  - It gates nothing else. X's admission read (`get`, `isLocal`) and the
    ordinary family read (`inventory.family`, with its placement
    snapshots) run whether the capability is enabled, disabled or absent
    (`src/session-timeline-owner.ts:313–314,341` at `d91a6e59`).
  - The composition must therefore pass it explicitly, from the host
    profile's capability. Leaving it out is a supported state, the
    disabled one, not an error.
  - It does not change X's refusal evidence. `journal-rule` carries
    `refused` whether the capability is enabled, disabled or absent
    (`d91a6e59`).
- **Two states that must not be confused:**

  | Placement reader (ADR-011) | Mark owner | Bridge snapshot | Routes |
  | --- | --- | --- | --- |
  | Not yet bound, not supported, bind failed, or disposed: the reader slot is empty | any | unavailable (`src/roots-source-bridge.ts:219–220`); no statement runs on the reader | every F4 route answers unavailable |
  | Ready | lending a key | `readLookup` | as specified, with `cur` from the lookup |
  | Ready | not lending: gate off, capability-negative, its binding pending or failed, or off | placement-only `read(ids)`; every `lookup` is `absent` and `cur` is null | served; attribution is unestablished; cross-Session controls are withheld; rule 1 links stay |

- *ADR-018 (proposed):* "not supported" in the first row of the table
  above means a failed ARS-026 setup element, never a version; the
  placement source keeps ARS-026's status for every row of the table.
- The placement source fills the reader slot only on a successful bind
  (`src/dashboard-placement.ts:83–95`, `placementAdmissionOver`). An
  unsupported or failed bind leaves the slot empty for the lifetime, so
  the first row of the table holds for good. The entry owner is built
  after the reader binding settles. Until then every F4 route answers
  unavailable. Nothing observable is lost: with no bound reader the bridge
  has no snapshot (ARS-024 section 14.1), so no route of this lifetime can
  have admitted a Session or issued a handle yet.

### 12.4 O3: which table owns a continuation (R1)

- `WitnessAccess` gains `holds(handle, continuation): boolean`. It is
  synchronous and read-only, and is true only when the token is a key of
  the O3 position table and is stored for that handle.
- The Timeline route asks it first, and sets `instanceContinuation: true`
  on the Timeline request only when it is true (section 4.1 step 3).
- When the Timeline owner hands over `journal-rule` with its `refused`
  record (12.5), the route calls `WitnessAccess.answer(request, send)`
  once, with its own `send`. The request carries the handle, `refused`
  and one entry:
  - `entry: "first"` when the request had no continuation;
  - `entry: "continuation"` when `holds` was true;
  - `entry: "retained-fallback"` otherwise. That is a retained
    continuation stored for exactly this handle; any other token has
    already given section 4.1 step 1 (unavailable). A token that `holds`
    rejects is never offered to the O3 table under another entry.
- **Why.** Both tables issue the same 64-hex format, so only the O3 table
  can say that a token is its own. The Timeline owner does not see that
  table.

### 12.5 O3 first page: family links (R3)

**What this decides.** Which witness family links an O3 first page may
send under H → (X, g), and which reads make them, in each tracking mode.
The mode is the lifetime's one tracking decision (12.3). It is never
chosen per Session, per target or per failure, so neither mode is a
fallback for the other.
- **Tracking on:** ARS-024 section 7.4 at `66a0eb2` is the authority. A
  moved parent or child keeps its link, through the target's own capture
  binding.
- **Tracking off:** ARS-024 section 7.4 at `66a0eb2`, "Instances with K
  off", is the authority. It realizes the user's decision `7a815ba3`
  (Option A, question `7b46c5bd`). Links go only to targets admitted
  fresh in the same answer, so a moved target is not linked.
- **Both modes, both ends:** ARS-024 section 7.4 condition 5 at `66a0eb2`
  is the controlling contrary-evidence check. It is condition 5 below for
  X's end and the last row of the lifetime-evidence table for the
  target's end. This section restates it and does not change it.

**Who reads the family: the O3 owner, never the route.**
`WitnessAccess.answer(request, send)` (`src/session-witness-access.ts:104–121,412–420`
at `d91a6e59`) runs the whole O3 answer, family preflight included.
- It makes every candidate read through its own dependencies: `get` and
  `isLocal` (the route's native admission read and path check, supplied
  once), and the shared bridge `source`.
- The route supplies no family input, makes no family read and calls no
  page function. It passes the request and its `send`.
- So the family reads are made once, by one party, and the 50-read
  ceiling below holds.

**X's refusal evidence, on every O3 entry.** Rows (section 4.2) and links
both depend on the record that refused X, so that record never travels
with the family reads.
- Beside **every** `journal-rule`, the Timeline owner hands the route
  `refused: { created, parentID, fork } | null`. It is taken from the
  record its own completed admission read of X returned in this request,
  when that record has `id = X` and a valid `time.created`. It is `null`
  for a positive absence, a transient failure or an incomplete read. It
  is route-only and never serialized.
- The route copies `refused` from that handover into the
  `WitnessRequest` on **every** entry: `"first"`, `"continuation"` and
  `"retained-fallback"`. That holds whatever happens to the family: the
  owner may read it, find no candidate, have a read fail, or read none
  because the entry or X's end fails one of conditions 1–3 below.
- `WitnessAccess` applies the refused-replacement row rule (section 4.2)
  on every entry from `refused.created`: a value different from
  `G.created` excludes every unbound row. It uses `parentID` and `fork`
  only for first-page links (below).
- X is never read again for this, on any entry. Each O3 request already
  makes X's own admission read (section 4.1 steps 1–5b).

**When links are considered (both modes).** The body carries links only
when all five conditions below hold. When any fails, the body has
`parent: null` and `children: []`, and its rows are still served by
section 4.2. The owner checks the conditions at two points, with
different effects:
- **Conditions 1–3, before the preflight.** The owner checks them in the
  synchronous start of `answer`, before any await. If one fails, there
  is no family preflight: no pin and no candidate read.
- **Conditions 4 and 5, after the preflight.** The owner judges them in
  the final owned read. If one fails, it selects no link. The candidate
  reads are already made, as is any tracking-off issuance in that read
  (Order and release, below), and nothing from them is sent.

The conditions:
1. The entry is `"first"` (an ordinary first O3 page; section 4.2), and
   `witness.hasRows(X)`. The host is a `dashboard-family` host. Every
   profile that wires F4 lists that capability (12.8), so the owner
   makes no runtime check.
2. H is current (`registry.current(H)`). **A superseded reference gets no
   links.** This is a guard on links only: the rows of a superseded H are
   still served under section 4.2 (ARS-024 section 6, column "O3").
3. `refused` is not `null`, and `refused.created = G.created`. No record
   gives no links. A different `created` is a refused replacement and
   gives no links.
4. At least one row of X is shown under H (section 4.2).
5. **No contrary evidence after G was issued** (ARS-024 section 7.4
   condition 5): W(G) has no upper bound from a contrary mark, so `upM`
   is none (ARS-024 section 7.1). Such a mark is a direct author mark of
   X under `G.keyId` with `fp ≠ G.fp` and `seq > G.issuedHw`. If one
   exists, there is no parent link and no child link, even while H is
   current and `refused.created = G.created`. X's historical rows inside
   W(G) are still sent (section 4.2). With tracking off every `fp` is
   null, so no mark is contrary and the check finds nothing, but it is
   still evaluated (ADR-014 L1).

Conditions 2, 4 and 5 are judged in the final synchronous block (Order
and release, below), on the marks and W(G) that the final owned read
reads for the pinned H. "H is current" plus "a row is shown" is never
continuity evidence by itself.

X is never read again: a second read would break the `FAMILY_READ_BOUND`
count, and it could differ from the record that decided the answer.

**Candidates (both modes).** `witness.sessions()` without X. The parent P
named by `refused.parentID` comes first when it is among them, then the
witness's order. Each candidate gets one native `get`. A candidate whose
`get` fails is left out.
- **The 50 ceiling.** One O3 answer makes at most 50 native Session
  reads, counting X's own admission read by the Timeline owner. The owner's
  bound is `WITNESS_FAMILY_BOUND` = 50 (`src/session-witness-access.ts:78`),
  equal to the journal's `FAMILY_READ_BOUND`. So it reads at most 49
  candidates (`:283`), and a link beyond the bound is omitted with no
  signal. A continuation or a retained fallback makes X's read only.
- The tracking-off placement snapshot holds only genuine family targets
  (below), so it stays within `SNAPSHOT_IDS` (section 8).

**Target handles are pinned before any await (tracking on).** Before the
first candidate `get`, in the synchronous start of `answer`, the owner pins, for each candidate T that has
a witness row bound to a generation that is current at that moment,
`{ T, gT, HT }` with `HT = registry.handleOf({ id: T, g: gT })`. The pin is
synchronous and read-only. After the `get`s, the link rule uses only that
pinned `HT`:
- `HT` must still be current at the final guard;
- the same `{T, gT}` must still have a row shown under `HT`.

`handleOf` is never called again after an await, and no other generation
is selected. A same-time generation that became current meanwhile is
never chosen. A candidate with no pin gets no link. H is resolved before
the first await in the same way: the final block requires the same handle
H, never a re-resolved one.

**Native family evidence (both modes).** T's own record from this request
has `id = T` and is not a fork, and:
- **parent:** T is the `parentID` of X's record from condition 3, and
  X's record is not a fork;
- **child:** T's record has `parentID = X`.

No creation-order test of any kind is made: equality only (ARS-024
section 7.4, "What this does not use").

**T's lifetime evidence, by mode.**

| | Tracking on (ARS-024 section 7.4) | Tracking off (Option A) |
| --- | --- | --- |
| Reads for T beyond its `get` | none: no `observe()`, `isLocal`, placement snapshot or issuance | `registry.observe()` immediately before every candidate's `get` (ARS-024 I3a), because family membership is known only after it. Then, **only for a genuine family target** (its record meets the native family evidence above): the identity check, `isLocal`, one placement-only `bridge.source.snapshot` over those targets (12.3), and the answer's one issuance. A candidate that is not family gets no placement read and no issuance; its observation number stays unused, as ARS-024 I3b allows for an unused read |
| Evidence | the pinned `{T, gT, HT}` (above): `HT` (ARS-024 section 13) is still current; its generation's `created` equals T's `time.created` from this request; and at least one row bound to `{T, gT}` is shown under `HT`. If T has rows bound to more than one generation, only the one pinned before the await can qualify | T is admitted by that snapshot; the answer's one issuance (below) gives T `issued` (T1, T2, T3 or T4); and at least one row of T is shown under its issued reference (section 4.2's tracking-off column). T6, T7, an unavailable or throwing issuance, no admission, unavailable placement or no shown row: no link |
| A target that moved | keeps its link | no link: a target that is not admitted fresh has no lifetime evidence except its ID |
| A target without that evidence | no link, for example one seen only on T3 or before the reader binding settled; never a fresh admission instead | no link; never a bare-ID join or a `handleOf` lookup instead |
| Contrary evidence at T's end (ARS-024 section 7.4) | W(GT) for the pinned `HT` has no `upM`. Otherwise no link to T, and T's own rows are unaffected | the same check on the issued generation; with every `fp` null it finds nothing |
| Link sent | `{ handle: HT, title: null }` | `{ handle: <the handle this answer issued for T>, title: null }` |

**Order and release, all inside `answer`.**
- The preflight runs first, inside the owner, and nothing in it is sent:
  - the pins (tracking on), in the synchronous start;
  - the native `get`s;
  - with tracking off, the observations and, for genuine family targets,
    the path checks and the placement snapshot.

  With no candidate, a continuation or a retained fallback, there is
  nothing to await, and `send` is called before `answer` returns.
- Then, in **one synchronous block** with no `await`, callback, timer or
  Promise resolution from its first statement to `send`:
  - **one final owned read, always with a confirmed end** (ADR-016):
    - the owner's own `Store.ownerRead`: with tracking on, and with
      tracking off when no genuine family target was admitted. That
      includes zero candidates, no family read, a continuation and a
      retained fallback;
    - one `bridge.source.decide` with tracking off and at least one
      admitted genuine family target. It holds first the one
      `issueAnswer` over exactly those targets' reads, then the owner's
      classification and link selection in the same snapshot. The
      targets exclude X, so this issuance cannot change H.

    A refused read, or an end that cannot be confirmed, gives the
    unavailable body and stores nothing;
  - classification of X's rows (section 4.2) and link selection, on W(G)
    refreshed in this owned read for the pinned H, and on W(GT) for each
    pinned or issued target handle. W(G) is never taken from the
    preflight, and no current handle is substituted for H or for a
    target's handle;
  - the contrary-evidence checks at both ends (condition 5 and the
    lifetime-evidence table);
  - the final guards. If H is no longer current, every link is dropped
    and the rows are still sent. Every link's handle (the pinned `HT`, or
    the handle this answer issued) must still be current, or that link
    is dropped. A dropped link is never replaced by the new generation;
  - the owner calls the route's `send` with the answer, **exactly once**.
    The route serializes and writes in that call and never awaits. An
    error thrown by `send` is the route's, and the owner does not answer
    again.
- The O3 position is stored only after the owned read has ended and been
  confirmed (ADR-016).

**Limits** (best effort, never a guessed join):
- ADR-014 L1, for X or T: a replacement with both inputs unchanged
  cannot be detected.
- **Tracking on:** a parent whose ID was taken by another lifetime with a
  consistent record before this instance witnessed it is linked to that
  lifetime. That is the native-naming limit of ADR-014's family
  membership row, not widened here.
- **Tracking off:**
  - a moved parent or child is not linked;
  - rows carry no verified attribution;
  - the window's only bounds are live observations (ADR-014 L9).
- **Neither mode** adds access, retention, a capability or a
  configuration key. The tracking-off target reads are the native get and
  the placement read the routes already make under ADR-011 (12.3). No
  fingerprint lookup runs.

### 12.6 Entry route reads (R4)

Before the entry owner's answer, the route reads in this order:
1. `registry.resolve(handle)`, then `entries.open(entry, id)` for the resolved
   ID. If either fails, the answer is unavailable, with no read.
2. One `Store.ownerRead`. It takes the ledger boundary `b` and nothing else.
   It reads no row of X, because whether X may be read here is not yet known.
3. For X: `observe`, then `get(X)`, with no await between them. The
   record must have `id === X`; then come the path check (`isLocal`) and one
   placement snapshot of that record.
   - **X readable here** (it passes `isLocal` and placement admits it): X is
     admitted.
   - **X refused or not placed:** X is not admitted. The answer is
     unavailable (section 4.4 step 4) and the route **stops here**: it does
     not probe the question's Session and does not call `answer(...)`.
   - **X eligible but not readable here** (only when the composition passes
     its `foreign` seam, and only for X, never for a question's Session): X
     is issued as one scoped read and nothing of it is read: no journal row,
     question, fact, entry or mark, and no owner method. The route also
     **stops here**. Its answer is decided by the final synchronous block
     below, not by step 5.
   - If the identity check, the path check or placement fails to complete,
     X is not admitted.
3b. For an admitted X only: a second `Store.ownerRead` takes
   `answerQuestionSession`, which says which Session asked the question, at
   the **same** boundary `b`. Rows at or below `b` cannot change after `b`
   was read, so it names the Session a read at step 2 would have named. A
   failed read is unavailable.
4. The question slot, by who asked:
   - **X itself** (`answerQuestionSession` names X): no further read. The
     question input is `{ session_id: X, boundary }`, with step 2's
     boundary and no `admission`, because X's own read is it. The slot
     follows ARS-024 section 9 rule 1 (section 4.4, "`question`, same
     Session"). It is linked when the question record is eligible in this
     answer's journal read and its fresh class against X's `cur` is not
     **different**. With `cur` null nothing is different, so the eligible
     own question keeps its link.
   - **Another Session t**, and only after step 3 admitted X: t's
     boundary through `Store.ownerRead`, then `observe`, `get(t)`, the
     identity check `id === t`, `isLocal`, and the snapshot for t. t is
     the Session that `answerQuestionSession` named in step 3b, never
     another. t is never admitted as eligible-elsewhere: a link to it needs
     it readable here (ARD-022 decision 5). If any of these fails, t has no
     `admission`. The control is then withheld (ARS-024 section 9 rule 3),
     and X's answer is unaffected.
5. `answer(...)`, inside the bridge's `decide` (ADR-016). Its issuance,
   decision and V27b guard run in that one synchronous call. An X from the
   eligible-elsewhere case of step 3 does not reach it.

Then, in the same synchronous block as `answer(...)`, with no await (12.9):
- A released entry is wrapped as `{ handle, title: releasedTitle(record) }`,
  using X's record from step 3 (section 1, "Title observations"). It is
  then serialized and sent.
- `abandoned` and unavailable both give the one unavailable body.
- An X that was eligible but not readable here: one scoped issuance
  (`issueScopedAnswer`, with scope `eligible-elsewhere`) and the answer's
  decision (`decideAway`) in this same block. It is unavailable when the
  generation is `local` (today's answer for a refusal), `changed` when a
  never-local handle is superseded before the issuance or by T4 in this
  request, and otherwise the closed `history-unavailable` body (section 2). A
  failed issuance proves nothing about supersession and gives unavailable.
- Both snapshots follow 12.3. With the placement reader ready but no
  successful mark binding, they are placement-only and every `cur` is
  null. That forbids **only** the cross-Session question control, because
  ARS-024 rule 2 needs a known `cur(t)` (rule 3 withholds it). Rule 1
  links, which are the own question, `start`, `finish` and own
  citations, are decided as in section 4.4 and are not withheld for a
  null `cur`. With no placement reader, the snapshot is unavailable and so
  is the answer (12.3).

### 12.7 Statistics journal (R5)

Statistics takes its `journal` from the lifetime's one `EngineeringHistory`.
A read-only accessor exposes the existing private `RetainedJournal`
(`src/engineering-history.ts:431,434`) as `Pick<RetainedJournal,
"ledgerBoundary" | "decide" | "statisticRows" | "statisticStarts">`. That is
`FamilyStatisticsDeps["journal"]` (`src/family-statistics.ts:82`). No
second `RetainedJournal` is created, so its row and page limits stay
defined in one place.

### 12.8 Family capability (R6)

**Amended by [ADR-018](../decisions/adr-018-opencode-host-data-contract-compatibility.md)
and [ARS-026](ars-026-opencode-host-data-contract-and-compatibility-status.md)
(proposed, not implemented).** Neither capability reads a version profile
any more: both hold exactly when the placement reader has bound under
ARS-026's data contract, so the pin test below becomes a test that
`familyQualified` derives from the binding only. The unavailable body of
section 1 is unchanged, byte for byte. The reason a route is unavailable
is reported separately, by ARS-026's `POST /dashboard/status` (title-
neutral, no handle), which the page reads to replace the "reopen this page
after Loom has restarted" text. The bullets below describe the profile
rule this replaces.

- F4 is wired on a `dashboard-placement` host. The O3 family reads of 12.5
  also need `dashboard-family`.
- Every reviewed profile that lists `dashboard-placement` also lists
  `dashboard-family` (`src/host-version.ts:106,120`). So no separate
  runtime gate is added.
- A pin test fails if a profile lists one capability without the other.
  If that ever happens, reconsider this ruling.

### 12.9 Write timing

- **The final guard and the write are one synchronous block.** These run
  with no `await`, callback, timer or Promise resolution between them:
  - each answer's final release guards: owner live; the request handle
    still resolving as decided; `controls.release` or the entry owner's
    `releaseControl` for every cross-Session control (V27b); and the
    Timeline release table and `GenerationGuard.callerCurrent()`
    (section 4.1);
  - serialization;
  - `send(bytes)`.

  Otherwise a capture or another route's issuance could supersede a
  generation between the guard and the write.
- **Who holds `send`:**
  - **Plan:** the route's own block (11.3 step 9), as the existing
    `plan(handle, action, send)` already does.
  - **Entry:** `answer(...)` is synchronous, and the route wraps and sends
    in the same block (12.6).
  - **Timeline (retained answer) and statistics:** their owners return
    Promises today, so the release guard would run before a microtask
    gap. Their final release takes the route's `send` and calls it inside
    the guarded block. The route does not write a body that crossed an
    `await` or a Promise resolution after its guard.
  - **O3:** after the journal rule, the route calls
    `WitnessAccess.answer(request, send)`. The owner runs its own family
    preflight (12.5). Then, in one synchronous block, it runs the final
    owned read, classification and link selection, and the final
    `registry.current` guards on H and on every link handle. It calls
    `send` once, and the route serializes and writes inside that call
    (12.5).
- An owner that has ended before the block leaves the request to the
  route's existing abort handling (section 4.1).
- Continuations and Action handles are written to their owner tables only
  after the owned read has ended and been confirmed (ADR-016).

### 12.10 Seams this adds

| Seam | Section |
| --- | --- |
| `WitnessAccess.holds(handle, continuation)` | 12.4 |
| `SessionMarkOwner.lend()` and the exported `keyId` derivation | 12.3 |
| The Timeline owner hands X's refused admission record beside `journal-rule` (route-only) | 12.5 |
| Every `WitnessRequest` (first, continuation, retained fallback) carries `refused: { created, parentID, fork } \| null`, handed by the Timeline owner beside every `journal-rule`, independent of `family` | 4.2, 12.5 |
| `WitnessAccess.answer(request, send)`: the owner runs the O3 family preflight itself, through its `get`, `isLocal` and `source` dependencies, and calls `send` exactly once. There is no family input from the route. With tracking off it admits genuine family targets only | 12.4, 12.5, 12.9 |
| A synchronous, read-only `WitnessAccess` pin of `{T, gT, HT}` per candidate, taken before the first native await and used unchanged after it (tracking on) | 12.5 |
| `WitnessAccess` selects tracking-on links through witness bindings and `registry.handleOf` (ARS-024 section 13 at `66a0eb2`), and takes the refused record's `created` for the refused-replacement row rule | 4.2, 12.5 |
| The owner's classification and link selection run inside its own `Store.ownerRead`, or inside one `bridge.source.decide` after the tracking-off family issuance | 12.5 |
| `createRetainedTimelineOwner`'s optional `recipientCapability()`: explicit, independent of tracking; absent or not `true` is disabled | 12.3 |
| `EngineeringHistory`'s read-only journal accessor | 12.7 |
| `tiesOf`, `sessionPlan` and the control decision callable inside the Plan answer's one final owned read (`bridge.source.decide`) | 11.3 |
| `ReporterControls` split into one issuance over every admitted read, and a per-candidate decision that takes the issued answer | 11.3 |
| Action handles keyed by (Session handle, Action ID) | 11.1 |
| The bridge's lookup gate: `readLookup` only while `lend()` is non-null, otherwise placement-only `read` | 12.3 |
| The Timeline (retained) and statistics owners release through the route's `send` | 12.9 |
| The capability pin test | 12.8 |
| Removal of the legacy handle table and owners from the listener | 12.2 |

No other component interface changes. The ADR-016 owner wiring (`f208310`)
is present at the composition base `fd1d394c`, including the O2 sites
(`src/session-reference-ties.ts:175,202`,
`src/session-reference-controls.ts:102`) and O3
(`src/session-witness-access.ts:199`). Reviewer handoff `20360b83`
supersedes assessment `f754563d`. It passes the wiring with its
follow-up proofs (`c8e8f6c`), their composition (`16cbfa8`) and
`25dccd76`, by static and retained-log review. Reviewer assessment
`ad5ca12c` then executed ADR-016 Confirmation 1–11 at `fd1d394c` for the
isolated owners and the bridge (697 pass, 0 fail). Nothing is activated,
and the listener and release are not approved (ADR-016 implementation
status; ARS-024 Confirmation, ADR-016 row). Changes for 11.3 must keep
the in-snapshot forms it needs. The bridge and the reader supply are
the F5 capture seam's (ARS-024 section 14.1). Their changes in 12.1 and
12.3 are made by, or agreed with, that seam's owner, and are reviewed
with F4.

## Confirmation

**Ready for downstream work** when this revision is reviewed. Page
and owner can then build in isolation against sections 1–8 and 11, and
the composition against section 12. Review of sections 11 and 12 is
pending; it does not lift ADR-014's F4 and F5 holds.

**BR-010 at `450a3c77`: newest first and directory paths.** Ready for
implementation once this amendment is reviewed. Owner and page change
together, because a page with old order checks would reject every
newest-first answer as the changed view. Mixed builds follow the existing
unexpected-answer and changed-view recovery. All continuation tables are
in memory, so no stored state needs conversion.

*Implementation seams at `450a3c77`.*

| Seam | Change |
| --- | --- |
| `compareMergedKeys`, `factKey`, the note key in `order` (`src/occurrence-sequence.ts:64–126`) | Dated time descending; the tie order, rank, stable key and undated-last are unchanged. Update the module's doc comments |
| `isLater` (`src/retained-timeline.ts:411–412`) | Replace it with the shared comparator (section 3.1) |
| `sessionTimeline` sort and resume (`src/engineering-history.ts:573–584`) | `recorded_at` descending, `seq` ascending inside a tie; resume at the first older fact, or the first equal-time fact with a larger `seq` |
| `DispatchPosition` (`src/dispatch-recipient.ts:101`), `readDispatchPage` (`:279–368`) | Add `upper` (`upperSeq`, `head`; section 3.3). After `population(...)` and the `different` filter, form E from facts only and W. Run the decision check over W and W ∪ E, giving `changed` on a difference. Then compute `pairs`, outcomes, digests, bindings and `readOccurrencePage` over W only |
| `projectTimelineAssociations`, `projectRequestedSubagents` (`src/retained-timeline.ts:440–489`) | Run over W, so no label or name can rest on a row of E |
| `sessionTimeline`, `SessionTimelinePosition` (`src/engineering-history.ts:341`, `:511–595`) and the witness `Position` (`src/session-witness-access.ts:140`, `:271–329`) | O3 edge: `upperSeq` and `head` in the position, E left out after verification and before order, ties and `consumed`. Boundary binding as `resumes`: `group` digest inside a split group, no kept equal-time row after a whole one (section 4.2) |
| `orderedOccurrences`, `grow`, `parseWitnessed` (`src/dashboard-page.ts:864`, `:1475`, `:908`) | Non-increasing dated times; undated last; all three together |
| `reach`, `readDone` and the restore (`src/dashboard-page.ts:517–527`, `:3143–3144`, `:3636`) | O3 restore by the last loaded `recorded_at` T and the count k of loaded rows at T, kept in memory only; read until k rows at T, a row older than T, or the end (section 4.2) |
| `readThrough` and its callers (`src/dashboard-page.ts:1440`, `:1557–1576`, `:3144`) | At most two fresh restarts of a search on `changed` (section 6) |
| `renderSequence` and `more` (`src/dashboard-page.ts:1703`, `:3436–3473`) | Section 3.1's focus rules 1–5 for both pair directions, continuation and terminal |
| Copy that says "oldest first" (`src/dashboard-page.ts:249`, `:2665`, `:3730`) and "Loading later activity…" with its interrupted variants (`:3400`, `:3418`, `:3627`) | DS-004 owns the wording; the strings must change with the order |
| `groupOf` (`src/session-roots-catalog.ts:188–194`), `RootGroup` (`:57`), `groupBody` (`src/roots-route-owner.ts:59–62`) | Add `path` to directory groups; an empty directory gives `unknown` |
| Group decoder, `sameGroup`, the group maps and the heading (`src/dashboard-page.ts:385–389`, `:740–747`, `:1239–1281`) | Section 2's decoder, labels, continuity and path disclosure; drop the neutral numbers |

The C_out and C_bind ranges (`src/dispatch-recipient.ts:311–325`) inherit
the direction from the comparator. Their only change is that they run
over W. `src/family-statistics.ts` and the Plan and Actions routes are not
touched. No pin, profile, `engines` range or host compatibility row
changes.

*Conformance evidence* (owed by implementation, none of it observed
yet). Use the real owner bytes, the closed page decoder and the browser
together:
1. **Order across real pages.**
   - Through the assembled owner and the browser, use a retained chain of
     more than 100 occurrences with a tie that spans a page boundary and
     dated child notes interleaved by `created_at`. Compare the first page
     and the full traversal with every eligible time sorted independently:
     - the newest dated occurrence comes first;
     - nothing is omitted or repeated;
     - the tie stays together, in the same internal order on every
       request.
   - Repeat for O3, including `parseWitnessed` accepting a descending page
     and rejecting an ascending one.
   - **Undated occurrences are defensive** (section 3, "Which undated
     occurrences can occur"):
     - prove them in `readOccurrencePage` with an undated fact and an
       undated note;
     - prove them in `readDispatchPage` with a `FamilyMember` whose
       `created` is `null`;
     - prove them in the page with recorded wire bodies that hold an
       undated note (`dated: false`, `created_at: null`), rendered under
       **Time unknown** and last, and kept last across pages;
     - prove that the assembled owner cannot produce either: a retained
       row without a time fails the read, and a child without
       `time.created` fails the family read.

     Do not require an undated fact from the real retained journal.
2. **BR-010's pair case.** Starts A and B, then B's finish and A's error,
   across a page boundary. Before page two: A's error, then B's finish,
   each standalone. Fully loaded: call B, then call A. There are four
   accessible phase records with their original times and two finished
   calls. Selecting only A's finish shows it at its own position with its
   own handle. A competing match gives no group. The owner's
   `paired_entry` is on the start except inside a tie, and the page
   accepts it.
3. **Focus and return through regrouping** (section 3.1 rules 1–5).
   - Finish first: focus a finish, then load the page with its start.
     Focus is on that finish's control inside the call (rule 2).
   - With **More** focused and pages left, focus stays on **More**
     (rule 3).
   - Otherwise focus goes to the first new row, and a call whose start is
     new counts as one (rule 4).
   - Start first: a tie of 51 or more split across pages, and a clock
     set-back. With a page that holds only absorbed finishes, focus goes
     to **More** when the chain continues, and to the absorbing call when
     it is terminal (rule 5).
   - Follow a repeated child link from the older of two calls to the same
     child, page and regroup, then return by keyboard. Focus lands on that
     occurrence, not the other call.
4. **Fixed upper edge** (section 3.3), owner and browser together.
   - **Unrelated appends do not starve.** Before every **More**, and
     between every page of a return search and of an entry deep link,
     record one new committed fact unrelated to the chain.
     **More** reaches the end of the chain, and the return and deep link
     reach their exact older target. Each visits every occurrence of the
     edge's window once, with nothing repeated, and never shows a row
     added after the first page.
   - **Related appends give `changed`.** Each of these gives `changed`,
     never a page that hides it or names a missing mate: the finish of a
     call in the chain (consumed and not yet consumed), a competing start
     or finish, a receipt for a skill call in the chain, a binding that
     would suppress a note in the chain, and a new tie member at `head`'s
     time. With an in-flight call at the edge whose finish arrives during
     a return search, the search succeeds within its two restarts; a third
     `changed` ends in the changed-view recovery.
   - **Not provably added gives `changed`.** A fact with `seq` ≤ U that
     becomes newer than the edge by becoming eligible.
   - **Notes take ordinary stale handling.** A note above the edge gives
     `changed` on the next continuation: a newly created child, a
     pre-existing child that becomes eligible or loses its suppressing
     link, and a child whose native creation time is earlier than other
     children of the first read. A new child whose note sorts below the
     boundary appears in its place. No child inventory or creation maximum
     is stored.
   - **Consumed edits.** An edited, reclassified or withdrawn consumed row,
     and a late commit inside the consumed range, give `changed`. A late
     commit below the boundary appears in its place.
   - **Fresh checks still apply.** A replacement of X (loss), revoked
     admission (unavailable), a changed attribution class and a changed
     association attribution are each decided as before, with E present.
   - **Bounds.** E rows still count toward the 100,000-fact ceiling, and
     a failing E row still fails verification. The edge appears in no
     response, log, address or browser state.
   - **O3.** The same unrelated-append and consumed-edit cases, and:
     - a tie of 51 or more rows at one `recorded_at`, split across pages:
       every member is served once, in ascending `seq`, with nothing
       repeated or skipped;
     - a new row appended at that time while the group is split (inside
       the group) and after a page that ended at a whole group of two or
       more (just after it): each gives `changed`, never a page that
       serves it as part of the bound group;
     - an unrelated newer row appended during that split group is left
       out and does not give `changed`;
     - a Back restore after newer activity reaches the reader's last row
       by its saved time, and one taken inside the split group loads
       exactly the k rows at T the reader had, not the rest of the group.
5. **Counts and Plan unchanged.** Statistics bodies, Plan and Actions
   bodies, rail row cues and link numbering for already loaded pages are
   byte- or value-identical before and after the change, for the same
   fixtures.
6. **Directory paths.** Use two admitted directories that end in the same
   folder, one directory string under two projects, a root `/` directory,
   trailing `/`, a `\` inside a folder name, an empty directory, a lone
   surrogate, an execution-directory (Unknown) row and an excluded Session
   with a planted canary path.
   - Each `path` equals its own record's directory exactly.
   - Unknown, empty and lone-surrogate rows carry no path.
   - The canary appears nowhere on the wire.
   - Equal paths under two tokens stay two groups.
   - A token that changes path within a visit makes the answer unexpected.
   - Abbreviations follow the split rule.
   - Hover, keyboard and touch each disclose the group's own full path.
7. **No new path exposure.** Scan every other route's body, the
   addresses, `history.state`, Web Storage, request bodies, console
   output, listener logs and DOM attribute values for the planted paths:
   none is found. Paths appear only as text nodes of the group display.
   Tokens appear nowhere in the DOM.
8. **No increased host requirement.** The same `engines` range and
   OpenCode compatibility rows apply; no host call or capture is added.

Observed on the directory branch before integration (not independent
review): the owner and page native tests, and a real-Chrome qualifier that
covers the hover, keyboard, touch, 160 and 320 CSS px, doubled-text and
in-place resize cases above. Evidence for item 6 on the live listener with
the real owners is in the qualifier's Part B. The cross-project
end-to-end suite is evidence-gated and was run only as a rehearsal, which
is not evidence.

**O3 (critic QA `a4779e9c` findings 1–3, `3df72cb9`; concerns `0c357582`,
`0696e570`).** Sections 4.2, 12.4 and 12.5 follow ARS-024 sections 7.2
and 7.4 at `66a0eb2`:
- tracking on: the lifetime rule;
- tracking off: "Instances with K off", which realizes the user's Option
  A (`7a815ba3`);
- both modes: condition 5, the contrary-evidence check at X's end and at
  the target's end.

Critic QA `dde20735` (pass, static) approved O3 for an **isolated,
dormant owner implementation** against ARS-024 at `66a0eb2` and this
section 12.5 **together**, not this specification alone. That approval
makes no runtime, assembly or activation claim. **Owed:** that
implementation, then the O3 tests in the list below, then review. The
BR-013 wording is the specifier's. Nothing here lifts a hold or
activates O3.

**Implemented conformance** needs:
- owner route tests, for each body above, that the bytes have exactly the
  closed key sets and carry no forbidden value;
- page tests against the shared fixtures;
- the `consolidateStatistics` partition tests: a Session that fits the
  combined budget is counted in both partitions, and the partitions add
  up to the unsplit figures;
- DS-004's accessibility and responsive checks on the assembled page.
- **Actions and Plan (section 11)**, as route tests on the fake host:
  - a tie bound outside the reference's window is not sent, and an Action
    left with no tie is not sent;
  - a superseded handle gets its own window's answer, never `changed`,
    and never the current generation's ties;
  - a list continuation posted with another handle for the same Session
    is unavailable;
  - every `ReferenceTiesUnavailable` reason gives the exact unavailable
    body;
  - `classification: "not-admitted"` gives `progress: "withheld"` with
    no node progress and no task link;
  - a task link appears only when ARS-024 rule 2 holds; it is absent for
    the viewer's own unmarked report, with tracking off, and when the
    reporter's generation is superseded before the release (V27b);
  - a roster that moves on every attempt is unavailable after
    `PLAN_ROSTER_ATTEMPTS`;
  - the preflight's roster read releases nothing. Everything sent comes
    from one final `bridge.source.decide`, with the issuance, the tie
    gate, the Plan read and the control decisions inside it, in that
    order;
  - a reporter that is the viewed Session's ID and gives T4 in this
    answer closes the viewer's window **before** `tiesOf` classifies. A
    tie recorded after the close is not shown under the old reference;
  - every admitted reporter read is in the one issuance, including one
    whose report is not eligible or not linked, and each control decides
    from the same `AdmittedRead` the preflight produced;
  - a reporter generation superseded after its decision and before
    `release` withholds the link (V27b). No `await`, callback or Promise
    resolution separates `release` from `send`;
  - an Action handle posted with another Session handle, even one for the
    same Session, is unavailable with no read.
- **Composition (section 12):**
  - **placement reader not bound** (before it settles, unsupported,
    failed or disposed): every F4 route answers unavailable, and no
    statement runs on the reader (12.3);
  - **placement reader ready, mark owner not lending** (gate off,
    capability-negative, mark binding pending or failed, owner off): the
    reader runs no F2 slug statement, placement still admits, and every
    `lookup` is `absent` with `cur` null. An eligible own question,
    `start`, `finish` and own citations keep their rule 1 links. A
    cross-Session question control and every Plan task link are withheld,
    and the answers are still sent;
  - **successful mark binding:** `readLookup` runs (12.3);
  - an entry whose X is not admitted is unavailable, with no read of the
    question's Session (12.6);
  - a Plan reporter given T6 or T7, or an issuance that is unavailable,
    withholds only the links; the Plan is still sent (11.3 step 9);
  - a retained Timeline continuation posted with another handle for the
    same Session is unavailable at step 1. It is never a loss, a
    `changed` or an O3 fallback (section 5);
  - the entry route withholds the question link when t's record has
    another ID or fails `isLocal`, and X's own record must pass both
    (12.6);
  - the Timeline (retained) and statistics answers are written by `send`
    inside their owner's guarded block (12.9);
  - one registry, bridge, entry codec and `EngineeringHistory` are
    reachable through the composition's internal seam, and every route
    holds the same instances;
  - a handle issued by the rail resolves on every other route, and no
    legacy handle table is reachable from the listener;
  - an O3 continuation is served as O3, a retained one as a fresh
    fallback, and a request without a continuation as a first page
    (12.4);
  - the route makes no O3 family read and calls `WitnessAccess.answer`
    once per request; the owner calls `send` exactly once, also when
    `send` throws;
  - with `recipientCapability` absent, or not `true`, the Timeline owner
    selects no recipient candidate and makes no host recipient batch. It
    still makes X's admission read and the ordinary family read, and its
    `journal-rule` still carries `refused`;
  - an O3 first page that fails condition 1, 2 or 3 of 12.5 makes no
    candidate read; one that fails condition 4 or 5 makes the reads and
    sends no link;
  - the O3 first page reads at most `FAMILY_READ_BOUND` − 1 candidates
    and never reads X again;
  - a superseded reference, a refused replacement, a positive absence or
    a transient failure of X gives no family links in either mode. A
    superseded H still gets its rows;
  - the refused-replacement row rule applies on a first page with no
    family read, on an O3 continuation and on a retained fallback.
    No second read of X is made on any of them;
  - no O3 answer makes more than `FAMILY_READ_BOUND` native Session
    reads, counting X's;
  - **tracking on:** a target generation that becomes current during the
    native `get`s, with the same `created`, is not linked; only the
    pinned `HT` can be;
  - **contrary evidence** (ARS-024 section 7.4 condition 5): a direct
    author mark of X after G's issuance with another fingerprint gives no
    parent and no child link while H is current and `refused.created`
    equals `G.created`, and X's rows before that mark are still sent. The
    same mark on GT withholds only the link to T. With tracking off the
    check is evaluated and finds nothing;
  - W(G) is the one read in the final owned read, not the preflight's;
  - **tracking off:** a candidate that is not genuine family gets no
    placement read and no issuance. With zero admitted targets, the page
    still runs in one `Store.ownerRead` with a confirmed end;
  - **tracking on:**
    - a moved parent and a moved child keep their links through their
      bindings and `handleOf`;
    - a target without a bound row shown under a current `HT`, or whose
      `created` differs, is not linked, and no `observe`, `isLocal`,
      snapshot or issuance runs for any target;
    - no creation-order test decides any link;
  - **tracking off:**
    - an unbound row inside W(G) is sent with `attribution: null`;
    - an unbound row on a refused replacement is not sent;
    - a target admitted fresh, issued in this answer and with a row
      shown under its issued reference is linked with that answer's
      handle;
    - a refused replacement leaves no row, so the answer is unavailable;
    - a moved, unadmitted, T6 or T7 target is not linked;
    - no `handleOf` or fingerprint lookup runs;
  - an O3 continuation posted with another handle is unavailable at
    section 4.1 step 1, never a retained continuation or a fallback;
  - a link whose handle is superseded between the owned read and the
    guard is dropped, not replaced, and no `await` separates the guard
    from `send`;
  - pin tests: every profile with `dashboard-placement` lists
    `dashboard-family`; `TASK_LINK_POSITIONS` and `FAMILY_READ_BOUND` − 1
    are each at most `SNAPSHOT_IDS`.

**Reconsider** if:
- ARS-023 B10 changes;
- DS-004 adds wording for an established omission or for a per-instance
  tracking choice;
- ARS-024 section 9's release mapping changes;
- ADR-016's rewiring cannot keep the in-snapshot forms that section 11.3
  needs;
- the F5 seam owner cannot gate the optional lookup on `lend()` (12.3);
- ARS-024 sections 7.2 or 7.4 change, or their alignment with Option A
  differs from sections 4.2 and 12.5;
- a host profile separates `dashboard-placement` from `dashboard-family`
  (12.8);
- DS-004 changes where the Plan-context label sits;
- qualification shows that related additions (section 3.3) still keep
  readers of busy Sessions from reaching older history or finishing a
  return within its restarts;
- new children routinely give `changed` often enough to block return
  searches within their restarts (section 3.3, "Notes take ordinary stale
  handling");
- a child's creation time can become incomparable without failing the
  family read (section 3, undated occurrences);
- Loom claims support for a host whose paths use `\` (section 2, "Labels");
- BR-010 extends path disclosure beyond the rail's group display.

## References

- [ADR-013](../decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md),
  [ADR-014](../decisions/adr-014-session-generations.md) at `1851ccd`,
  [ARS-022](ars-022-session-title-identity.md),
  [ARS-024](ars-024-session-reference-registry.md); ARS-023 at `2b1d7dc`;
  DS-004 at `5922dc8a`; requirements at `ed95113b`.
- Components at `f2743208`: `src/native-family-inventory.ts`,
  `src/occurrence-sequence.ts`, `src/dispatch-recipient.ts`,
  `src/dispatch-release.ts`, `src/consolidated-statistics.ts`; today's
  wire in `src/session-catalog.ts`, `src/session-journal.ts`,
  `src/retained-journal.ts`, `src/dashboard-listener.ts`.
- Model QA `01cf4ea4` (approved); concern `017336b1` (ARS-024 V16
  shorthand, corrected with this specification).
- Sections 11 and 12, read at `35a03b8`:
  [ADR-006](../decisions/adr-006-session-action-associations-and-plans.md)
  ("Routes and wire", "Release block"),
  [ADR-007](../decisions/adr-007-retained-session-journal-and-entry-evidence.md)
  section 4,
  [ADR-005](../decisions/adr-005-live-witnessed-session-timeline.md)
  "Family links (B1)",
  [ADR-016](../decisions/adr-016-owner-read-transaction-containment.md),
  ARS-024 section 14 at `4416f5e`; `src/session-actions.ts`,
  `src/session-reference-ties.ts`, `src/session-reference-controls.ts`,
  `src/session-witness-access.ts`, `src/session-timeline-owner.ts`,
  `src/engineering-history.ts`, `src/family-statistics.ts`,
  `src/host-version.ts`, `src/session-fingerprint.ts`, `src/plugin.ts`.
- O3 (sections 4.2, 12.4, 12.5): ARS-024 sections 7.1, 7.2, 7.4 and 13
  at `66a0eb2` (ruling `f73dd708`, answers `641de461` and `163b4c57`,
  notice `ef5387ba`); the user's decision `7a815ba3` on question
  `7b46c5bd` (Option A), from the decision request `964e9505`; critic QA
  `dde20735` and concern `7b9312fb`.

## Cross-project history

This amendment implements cross-project investigation in [DS-005](../../design/design-spec/ds-005-loom-command-center.md)
on the integration branch. The earlier root-only and local-reader rules still
apply to the project journal at `/journal`. The new page at `/` and `/sessions`
uses the following read-only POST routes with the same loopback, Origin,
header, body-size and script restrictions. No additional agent calls are needed.

| Route | Request | Successful response |
| --- | --- | --- |
| `/catalog/all` | Empty object, exact `session` ID or opaque `continuation` | A page of up to 50 sessions with opaque handles, titles, directory, creation time, child and archive flags, and `next` |
| `/catalog/history` | `handle` and optional `kind`, `agent`, `tool`, positive integer `revision`, inclusive ISO UTC `until`, or the same handle and a continuation | A page of up to 100 facts in descending ledger sequence with kind, time, agent, display fields and opaque entry handle |
| `/catalog/history/entry` | `handle` and `entry` | One rechecked fact with permitted full text, verdict, skill or tool information and recorded revision where available |
| `/catalog/older` | A verified session handle and the operator's short-lived `grant` | Separate unverified store handles for that ID, only on explicit lookup |
| `/catalog/family` | Session `handle`, then the same handle with the returned `report` until complete | Progress with status `reading`, then coverage, activity, recipient totals and initiative options |
| `/catalog/members` | `handle`, `report`, optional `offset` | Up to 50 sessions and their eligible record counts, or null where unavailable |
| `/catalog/dispatches` | `handle`, `report`, optional `offset`, `agent`, `mode`, `outcome` and inclusive UTC date `until` | Up to 50 attempts, total matches, caller evidence and any linked child |
| `/catalog/ledger` | `handle`, `report`, opaque `action`, optional `revision` and `node`, or that action's opaque continuation | Up to 100 facts with contributor and entry handles, historical plan nodes, withheld count and `next` |

Completed pages have status `page`. Follow `next` until null for session,
timeline and ledger cursors, including across empty filtered windows. Inventory is a live OpenCode cursor traversal with no
project, directory, archive or parent restriction. A repeated cursor is an
error. A missing proof is `unmatched`, an ambiguous location is
`history-unavailable`, and a detectable change of session generation or
source is `changed`. Read failures and expired handles are `unavailable`.
Refresh after a listener change. Standby instances retry the same port
every two seconds. No handles transfer between processes.

### Source and read boundary

The existing placement reader admits the SDK record against its own project,
directory and workspace state. The writer derives an origin from the proven
database device and inode, project, directory, native ID and creation time.
It writes the sequence, record ID, origin and digest of the stored bytes to
`ledger_origin` in the transaction that inserts the row. The additive table
starts empty. No history is backfilled. A successful writer publishes its
scope and store UUID under `$XDG_STATE_HOME/loom/history-v1/<origin>/`.
Publication only locates a store. A failed publication can leave committed
history temporarily undiscoverable until another capture republishes it.
The original attribution and reported-child gates remain off.

Every page and detail rechecks native identity and placement. The reader opens
only the named local store read-only, verifies its file and stored identity,
and admits classification inside the same read snapshot as the journal facts.
It retains at most eight read connections. A cold connection or schema change
requires the existing classification equality check across that store.
Subsequent pages seek into the session index, pin the first page's maximum
verified sequence, and inspect up to 512 candidate rows and 1 MiB of record
data per window. The UI replaces each page. An older date or rare filter may
take multiple cancellable requests. There is no total session-size cutoff in
this reader. It assumes the ordinary append-only ledger. A copied database
preserving all identity evidence is indistinguishable by these checks.

The reader uses the retained journal's fact rule. No native tool arguments,
outputs, error bodies or internal link targets are released. A tool duration
is the difference between the two recorded timestamps for an explicitly
linked start and finish with matching agent, origin and invocation fields.
Missing, reversed or mismatched evidence leaves the duration absent. A
revision filter selects a recorded numeric reference, across all Actions
in the selected session. No current Plan or child tree is substituted.

### Family report and initiative ledger

A report follows the profile cursor to the end before walking parent links
from the selected Session. A child may precede its parent or have an archived
ancestor. Each member contributes once. A missing ledger does not remove
descendants. Coverage counts members with eligible records. A partial family
reports subtotals. It never assumes an unseen member recorded zero activity.
The native inventory is live. A refresh is needed to pick up new sessions.

For each admitted store, capture its maximum ledger sequence on the first read.
Walk members in windows of at most 256 candidate records with a 1 MiB target
and allow a single larger bounded record to advance. The caller can suspend
between windows or between batches of 128 dispatch attempts. No transaction
spans requests. At most six in-memory reports survive per listener. Requests
discard reports inactive for 30 minutes. Cost scales with the inventory,
dispatch attempts and distinct labels. The server retains counts and evidence
pins instead of full transcripts. A detail read rechecks its contributor,
source and stored bytes. An ongoing run can finish between batches. Refresh
for new outcomes.

A dispatch requires an admitted start and an unambiguous matching finish
before a host call time can be shown. An unpaired start is still an attempt.
For the native tool the optional OpenCode read matches the caller lifetime,
assistant message, tool part, call, reported child and unique delivery.
Prompt equality is checked inside SQLite. For Loom's own dispatch the
observer retains the recipient name, operation, child digest and exact
delivery receipt digest. Neither path exports native messages. A confirmed
new delivery or resume requires the admitted child of this caller. The
first subsequent idle record must belong to that input alone. A shared or
missing stop gives no elapsed time. A rejected call counts as unsuccessful
without being counted as a delivery. A normal idle reports execution state,
never an assessment verdict. Each delivery is checked independently, even
when the same child has been resumed many times.

Initiatives are discovered through a family fact, keyed by store and Action.
Read the full eligible Action ledger at that store's ceiling. An outside
contributor must independently match its session and origin. The page counts
withheld facts and may still advance. The older-store view additionally
requires each contributor to be present in the grant at its own sequence
ceiling. A replacement grant invalidates the report. Reuse contributor
handles across pages. Opening an entry needs its own contributor's handle.

Omitting `revision` selects all eligible records. A positive revision selects
the saved Plan including its historical node relationships. A selected Wave
or Task includes its descendants. Null selects records without a proven
revision. An observation must resolve its saved WorkRef. Ordinary scoped
reports with a verified origin record the positive Plan revision used by
their subject fingerprint. No earlier record is rewritten or assigned the
current Plan by inference.

### Earlier records

`bun run history:open` explicitly indexes eligible unstamped records from the
local account's recognized stores. The operator opens a private loopback URL.
Its fragment is removed immediately and the grant is used only for explicit
older-record lookups. The mode-0600 index contains lookup digests, source
identities, sequence ceilings and expiry metadata. It contains no raw session
IDs or record text. Each new grant replaces the previous one and expires in
two hours. Each candidate is displayed independently. Stamped rows do not
appear in this view. No match is promoted to a verified session or combined
with verified counts. The selected native session must still be admitted.

### Reproduction

Run from the checkout after `bun install --frozen-lockfile`.

```sh
bun run typecheck
bun test tests/command-center-routes-native.test.ts tests/all-sessions-page-native.test.ts
LOOM_TEST_HISTORY_SCALE=1 bun test --timeout 600000 tests/command-center-scale-native.test.ts tests/cross-project-history-native.test.ts
LOOM_TEST_HISTORY_SCALE=1 bun test --timeout 600000 tests/initiative-ledger-native.test.ts tests/dispatch-history-native.test.ts
python3 qualification/installed_cross_project_history.py
python3 qualification/installed_service_history.py
python3 qualification/installed_service_history.py --mixed
python3 qualification/installed_dispatch_history.py
```

The installed qualification used stock Linux OpenCode 2.6.6, two separate
Git projects, one isolated profile and a scripted provider. It compared the
catalog with native IDs and titles, including children and archives beyond
one page, opened full result text and timed calls, and distinguished sessions
without records. A then B reached 54 sessions. B still read 54 after A exited
and again on a cold restart. B then A reached 56 with two new sessions, and
A still read 56 after B exited. This covers both orders and inactive stores
on that host. The default service reached 58 sessions after restart in
reverse project order. A mixed service and standalone run verified all 7,
then 9 sessions including both listener transfers. Each run used a fixed
copy of the plugin to avoid reloads during a trial. The dispatch trial
checked a native dispatch, an interrupted resume, an explicit Loom dispatch
and a rejected invocation from the original and replacement listeners. It
compared the three measured execution durations to native idle times.
Other launches, workspace placement, different profiles and restoration
over the original file are outside these results.

The scale fixture uses real SQLite writes and simulated time over 22 days,
12 Plan revisions and 58,800 observations. It compares all record identities
across 588 pages while another connection appends, checks 700 revision-10
skill receipts and includes a different origin with the same session ID.
Its 25,200 calls are simulated observations of subagent, Bash and skill calls.
This test measures the reader independently of native process and browser
latency. A second scale check uses a simulated native inventory with identical
titles for two roots and 2,400 children. Each listener opens every record
from the real SQLite stores, including archived children. The activity
check pairs 8,400 calls and leaves child outcomes unknown in the absence
of native evidence. Separate fixtures exercise 3,000 dispatches with native
rounds and 49,135 initiative records from 2,400 contributors across 492
pages. These fixtures contain no operator transcripts.
