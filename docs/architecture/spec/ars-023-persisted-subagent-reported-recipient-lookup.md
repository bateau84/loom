---
type: Architectural Specification
title: "ARS-023 — Dispatch occurrences in the Timeline and the reported-recipient link from the persisted report and the finish-time recipient fingerprint"
description: "Part A: A0 presents eligible subagent starts as dispatch starts with no outcome, no wire change and no new read (independently deliverable); optional A1 adds the paired host outcome from ADR-007 pairing in the page's own Loom snapshot, with no additional native dispatch lookup. Part B: provisional candidates are chosen from the frozen population P(b) on row-local Loom conditions only; pairing count, key uniqueness and classes are decided at the final release over the authorized eligible population J(b) (journal facts without different rows); host results from ADR-011 snapshots of at most 50 keys bind only to the exact provisional occurrence and status; author and recipient classes are computed once, at the final synchronous release, so later ADR-014 evidence can only revoke. R4 guards every JSON read behind typeof and strict json_valid in CASE, so one malformed part leaves only that call unbound; uniqueness counts every part first. Consumed-prefix evidence is three separately comparable owner-side digests (merged sequence, outcomes, bindings) with a decision table: the merged sequence is compared only when every note input, including every batch, is known, so a suppressed note never yields a false change, while a known outcome change is still a changed read. Chain modes and precedence follow ADR-013 rule 6. Consumes ADR-014 as available and the shared handle contract as written and unreviewed; captures and stores nothing. Reported, not actual delivery."
tags: [loom, dashboard, sessions, dispatch, sqlite, opencode, specification]
timestamp: 2026-12-18T00:00:00Z
---

# ARS-023 — Dispatch occurrences and the reported-recipient link

**Status:** Proposed contract, seventh revision, base `915d301`.
- Amendment 7 (S-C1e binary check, `9313e557`): H15 now also holds for
  the embedded source of exactly the two reviewed binaries, SHA-256
  `68a16c6e3c1ee6d1872bfdc8d5f42aeedfed863cfff3fc4a69e895678d9e025b` (2.5.1) and `25c545e46011ddbed9db0bd66c6fd5da406548572e51c74e4b918ed1f02761e6` (2.6.1). The check read the binaries
  statically and did not run them. The outstanding binary-check gap is
  removed. No rule or other qualification claim changes.
- Amendment 6 (stock lifecycle evidence, on `79d6c05`): reconciles the
  stock proofs with observations `1047e6a6`, `728dc70a`, `76b8a66e` and
  source research `67dbfc39`.
  - On 2.6.1 the default depth limit **hides** `subagent`. A call by that
    name reaches only Loom's before-hook, so it is a **start without a
    finish**, not a paired error (H16).
  - On 2.5.1 the depth refusal runs the tool and gives a paired `error`
    finish.
  - A failure after progress has a deterministic stock trigger on both
    pins only under the non-default `experimental.codemode_agents=true`
    (H17). It is used in a disposable proof and makes that configuration
    neither supported nor qualified.
  - No rule of Part B changes. No finish is fabricated, and nothing is
    relaxed. Adds H16 and H17, and corrects "Failed calls versus
    pre-progress refusals", the coverage table, D2, S1 and S-C1e.
  - Adds "Observed stock evidence and remaining proof" to the Part B
    stock proof.
- Family composition (Action `e3d57090`): read together with ADR-014 at
  `e6be130`, which settles I8. ADR-014 section 7 rule 1 now reads only a
  completed finish's `result.metadata.sessionID`, and its confirmation
  carries S-C1 for that field plus S-C1e. "Depends on" links the generation
  documents in this tree. No rule of this specification changes.
- Qualification closure (critic approval of `ee077e9`): H15 is scoped to
  the inspected stock package sources and makes no claim about binary
  bytes (extended to the two reviewed binaries by amendment 7). D12 and the fixture handoff now follow amendment 2's recipient
  guard: raw R4 never returns a child ID with a raw U+0000. ADR-012
  section 6 cites H1–H15, D1–D27, S-C1 and S-C1e.
- Amendment 5 (failed calls and `sep(G)`): in the inspected stock package sources of both pinned versions, no
  path sets `error.metadata`, so a positive error report is not produced
  there (H15). Failed calls are therefore **never candidates** (B1 condition 2)
  and never bind; they keep family navigation only. Stock proof S-C1e
  replaces the positive error proof. B9 condition 3 now uses ARS-024's
  `sep(G)` at `d6bf809`, so an earlier generation whose fingerprint is
  unknown or under another key also vetoes a match. Corrects H8's
  "Result", B1, B9 U2 and U3, C2, the coverage table, D2, D27 and S1, and
  adds H15, D27 R3a–R3c and R11, and S-C1e.
- Amendment 4 (critic adjudication on `6a6d824`): `recipientLifetime`
  follows ADR-014 section 7 at `433ced8`, which is stricter than the
  general positional downgrade. Equal-tag live generations of c's ID make
  every case unestablished, before, at or after `openHw`. The finish row
  is the mark's subject, not its observation time. Classification needs
  this answer's exact issuance of c. Corrects B9 U3, "Reported-child mark"
  and D27 R1–R10. Its equal-tag wording is refined to `sep(G)` by
  amendment 5.
- Amendment 3 (reported-child interface, F3b and F6): B9 U2 and U3, and
  "Reported-child mark". The mark's subject is the finish row. It is
  classified once against c's admission in this answer, and both
  currencies are rechecked at release. A raw child ID in a stored mark is
  forbidden. Adds D27. Its use of ARS-024 section 7.3's positional rule is
  superseded by amendment 4.
- Amendment 2 (raw U+0000 and release): R4 adds a byte-wise U+0000 guard
  on `data` and on the returned `session_v2.id`, comparisons are dense, and
  acceptance is separated from release after the shared close. It answers
  review concerns `a413586d` and `77fdb4c8`. See B3, B4 guard 2,
  "Recipient guard", "Result acceptance and release", D6, D11–D13 and the
  component handoff.
- Amendment 1 (exact text): Loom keys, X's ID and the returned child ID
  must be **exact** (well-formed, no U+0000 and no U+FFFD), so that no
  UTF-16 to UTF-8 conversion can create a false link. It answers concern
  `bd118dc8` and result `730ae520` on component `9fc39336`. See B1
  condition 4, B4 "Exact text across the binding", D26 and the component
  handoff.
- It resolves two counterexamples raised by critic session
  `ses_d772a4144ffe4sbhpKSTjQ9VC1` on `915d301`:
  - C_seq depended on notes, which depend on bindings: B8 now has
    decision table V1–V4, and the F5 and F6 traces include a previously
    suppressed note;
  - base uniqueness assumed admission: B1 now selects on row-local
    conditions only, and decides uniqueness at the release over the
    authorized eligible population J(b), with examples Y1–Y7.
- It reads ADR-014 as available (`d849614` plus its uncommitted amendment)
  and hands back interface needs N1–N4 (B9).
- Sixth revision (`915d301`) resolved the blockers raised on `edb479a`:
  - classification happens only at the final release, never at base (B1,
    B2, B6), with worked traces W1 and W2;
  - consumed-prefix evidence is three separately comparable components
    (B8), with worked proof traces for F5 and F6.
- It answers the fixture evidence of `a74473d` (workspace `538e044b`):
  DEF-1 and AMB-1 to AMB-5 (B3, B4, D5, D6, D9, D11, D12, D17, D18).
- Fifth revision (`edb479a`): the frozen population P(b) and failure
  precedence, answering the same critic on `ff08c93`.
- It aligns Part A with DS-004 at `5922dc8a`, and B9 and B10 with ADR-014
  and ADR-013 at `02ffa95`.
- It applies operator decision `b5ac80ef-1972-43f0-b3fd-b43269626bf3` and
  the governing requirements at `ed95113b`.
- It keeps the answers to QA `0b7c1d9a-da80-4cc2-ac03-04e6e4192090` and
  concerns `b37e852e-e8b4-4a7d-baec-8a7f35556b52` and
  `421747c9-3352-4a01-9293-0a6742bcdd5d` (fourth revision).
- It consumes ADR-014 and ADR-013 at `02ffa95` as written and not yet
  reviewed, adding no identity requirement of its own (B9).

It realizes [ADR-015](../decisions/adr-015-reported-dispatch-recipient-from-persisted-subagent-part.md).

- **Part A:** A0 can be implemented now and delivered on its own. A1 is
  optional (DS-004 `5922dc8a`).
- **Part B** consumes ADR-014 section 7 (`recipientLifetime`, the
  reported-child mark and the author marks) and section 6 (handles). It
  defines no capture of its own. Section B9 is the integration contract.
  Isolated synthetic fixtures that need no mark may proceed. Part B is not
  releasable until ADR-014's amendment is reviewed and its held slices F3,
  F5 and F6 exist.

Nothing is implemented, qualified, installed or activated. Loom Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5`.

**Authority.**
- `9d6784a9`: Dispatch A, Family A.
- `b5ac80ef`: as recorded by General on that Action, it permits:
  - storing the reported child's private keyed fingerprint when a dispatch
    finishes;
  - a narrow read of `slug` and `time_created` for that purpose (exercised
    only by ADR-014, never by ARS-023);
  - historical dispatches without reliable evidence keeping family-only
    links.

  It forbids:
  - raw slug or fingerprint exposure;
  - new prompt or result retention;
  - native writes and dropped records;
  - a current-ID-only substitute;
  - historical backfill presented as fact.

  It does not authorize live activation or publication.
- **Governing requirements: `ed95113b` (record `d9fe4780`), superseding
  `93e7d77c`:**
  - BR-010 "Reported recipient (Dispatch A, amended)";
  - BR-012 "Attribution";
  - BR-013 "Separate detected Session replacements";
  - OC-003 "Private Session fingerprint exception".

**Fail-closed attribution.** A recipient link appears only on a reliable
match. Missing, incomparable, stale or conflicting evidence never yields a
link, and never yields a claim of continuity or replacement. Every
otherwise authorized record is preserved. Tracking failure never drops or
rejects a record (BR-013, OC-003); ADR-014 section 3 realizes that.

**What the sides agree on.**
- **Part A.** Each eligible `subagent` start of X is presented as a dispatch
  start at its own time (A0). Optionally, the paired host outcome is added
  (A1). Part A never carries a recipient.
- **Part B.** When a `subagent` call finishes, ADR-014's capture stores a
  private **reported-child mark**: a keyed fingerprint of the ID, slug and
  creation time of the child the hook saw reported. ARS-023 captures nothing
  itself.

  At answer time, for a start/finish pair that is unique in the frozen
  population P(b) and whose author marks match X, SQLite checks inside ADR-011's
  read-only snapshot whether exactly one persisted part has that key and
  names an existing non-fork child c of X. It returns at most c's ID.
  `recipientLifetime(e, c, coherentRow(c))` then classifies the finish's mark
  against c's row, using the row from the snapshot that independently
  admitted c into E(X).

  Only **matched**, for a child in E(X) with a usable control, makes the
  start a **Reported recipient** link. **Different** or **unestablished**
  leaves the call unbound. The child then keeps its family note, which
  depends only on native evidence (ADR-013).

The label reports what the call named. It never claims delivery, a run or
completion.

**Example (bound).** A new call to `ses_C` finishes, and ADR-014 marks the
finish with `fp(ses_C)`. Later the persisted part names `ses_C`, which is in
E(X), and its row in that family snapshot gives the same fingerprint. The
start shows **Reported recipient**, and `ses_C` has no note.

**Example (unbound, recreated).** `ses_C` was later deleted and recreated
with the same ID and parent. Its new slug or creation time gives a different
fingerprint, so the result is **different** and the call is unbound. The
replacement child keeps its own family note, under ADR-013's rules.

**Example (legacy).** A call that finished before marks existed has no
reported-child mark. It stays unbound, even though its persisted part names
an eligible child. That child keeps its family navigation.

## Purpose and scope

In scope:
- dispatch presentation and outcome (Part A);
- candidates, the SQL, binding, per-child versus whole-source failures,
  the final release, ordering, cost, wire and evidence (Part B);
- the integration contract with ADR-014 (B9).

Out of scope, owned elsewhere:
- the fingerprint, its key, marks, capture at finish, `recipientLifetime`,
  journal attribution and Session handles (ADR-014, generation architect);
- family membership and paging (ADR-013);
- wording (DS-004);
- placement (ADR-011);
- profiles (ADR-012).

## Derived from

- [ADR-015](../decisions/adr-015-reported-dispatch-recipient-from-persisted-subagent-part.md).
- [BR-010](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md),
  [BR-012](../../requirements/requirements/learning-retrospectives/br-012-session-statistics-by-scope.md),
  [BR-013](../../requirements/requirements/learning-retrospectives/br-013-separate-session-generations.md)
  and [OC-003](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md) (section "Private Session fingerprint exception")
  at `ed95113b`.
- DS-004 at `5922dc8a`: "Isolated Part A · calls without recipients" and
  "Family path and reported recipients".

## Depends on

- [ADR-007](../decisions/adr-007-retained-session-journal-and-entry-evidence.md):
  facts, the pairing predicate (same observer epoch: `src/store.ts:481–517`,
  `src/retained-journal.ts:193` at `168b104d`), one Loom snapshot per answer.
- [ADR-013](../decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md)
  seventh revision (proposed, not implemented; first read at `02ffa95`):
  E(X) on native evidence, the Family A limit, the merged sequence and
  occurrence identity (rule 4), the continuation (rule 5), and the chain
  modes and their interruption, loss and change rules (rule 6).
- [ADR-011](../decisions/adr-011-database-workspace-admission.md) and
  [ADR-012](../decisions/adr-012-opencode-host-compatibility-profiles.md),
  amended by ADR-015.
- [ARS-022](ars-022-session-title-identity.md).
- [ADR-014](../decisions/adr-014-session-generations.md) at `e6be130`
  (generation architect; proposed, not implemented; first read at
  `02ffa95`):
  - section 4 classification of author marks (matched, different,
    unestablished), realized by ARS-024 section 7;
  - section 5 route rules;
  - Session handles (B10), realized by ARS-024's registry; section 6's
    sealed handles are withdrawn;
  - section 7 reported-child capture, completed finishes only (I8), and
    `recipientLifetime`;
  - capability `session-fingerprint-read`.
- [ARS-024](ars-024-session-reference-registry.md): classification at a
  position, `sep(G)`, issuance and the release checks of section 9.
- [ARS-025](ars-025-family-dashboard-projection-and-wire.md): the family
  page body that carries B10's `dispatch` field.

  Section B9 lists exactly what is consumed and what is still open.

## Host facts relied on

Read at OpenCode `v2.5.1` (`d98c6c18`) and `v2.6.1` (`a16cfc23`). Lines are
under `packages/core/src/`, except H15, which was read in the published
package builds and checked statically in the two reviewed binaries (its
own row). None has been observed on an installed host;
stock proofs S1–S6 and S-C1e do that.

| # | Fact | 2.5.1 | 2.6.1 |
| --- | --- | --- | --- |
| H1 | `session_part` columns, in order: `message_id, session_id, ordinal, type, call_id, time_created, time_updated, data`. Primary key `(message_id, ordinal)`. Index `session_part_session_message_idx (session_id, message_id, ordinal)`. Foreign keys `ON DELETE CASCADE` | `session/sql.ts`; migration `20261029002625_session_part` | identical |
| H2 | `session_v2.slug TEXT NOT NULL`, `time_created INTEGER NOT NULL`, `parent_id TEXT`, `fork_session_id TEXT` | `session/sql.ts`; `database/schema.sql.ts` | identical in these columns |
| H3 | `PRAGMA foreign_keys = ON` | `database/database.ts:46` | identical |
| H4 | `call_id` = tool part `id`; `data` = the whole part | `session/projector.ts:61–70` | `:62–71` |
| H5 | Success → state `completed` with the event metadata; failure → state `error` with the event metadata | `session/message-updater.ts:363–400` | `:365–400` |
| H6 | Success metadata is the after-hook event's `result.metadata` after **all** after-hooks | `tool.ts:288–303`; `runner/publish-stream-event.ts:599–616` | `tool.ts:289–304` |
| H7 | The subagent's own success metadata is `{ sessionID, status: "running" }` | `tool/plugin/subagent.ts:188–194` | `:212–217` |
| H8 | Failure metadata is `failureSnapshot(progress, error.metadata)`, the last progress merged with the after-hook-visible error metadata (the latter wins) | `runner/step.ts:172–173`; `runner/publish-stream-event.ts:121–125,385–401` | `runner/step.ts:168–179`; `:390–407` |
| H9 | Progress `{ sessionID }` is published only after the depth limit, agent, permission and existing-child parentage checks, and child creation or selection. It is not persisted on its own (`runner/live-tool-metadata.ts:8`) and is not part of the after-hook's input | `subagent.ts:94–163`; `publish-stream-event.ts:585–596` | progress at `subagent.ts:187`; `:594–599` |
| H10 | The hook `messageID` and call ID equal the part key | `runner/step.ts:137–142`; `tool.ts:250–255,699–706` | `runner/step.ts:134–136`; `tool.ts:705–707` |
| H11 | A fork copies parts with the same `call_id` and has `parent_id: null` | `projector.ts:301–316` | `:303–317` |
| H12 | Parts are rewritten or deleted when content is replaced | `projector.ts:544–559,788` | `:548–559,789` |
| H13 | `subagent` has `codemode: false`; nested calls have their own IDs and no part | `subagent.ts:76`; `tool.ts:389–407` | `:88`; `tool.ts:829–841` |
| H15 | **No stock failure carries `error.metadata`.** `Tool.Error` has an optional `metadata`. Every `ToolFailure` the subagent tool constructs has only `message` and, sometimes, `error`; only the success path adds `metadata: { sessionID, status }`. The runtime's error path passes the tool's own failure to the after-hook. `normalizeToolError` and `settleError` keep `metadata` only if it is already present. The bundled after-hooks either replace `error` without metadata (Plan, tool-input repair) or redact metadata that already exists (env-secret); none adds a `sessionID`. So, in these sources, `error.metadata.sessionID` is never a string at any after-hook of a stock subagent call. **Scope:** read in the `@opencode/core` and `@opencode/schema` package builds of each version listed here, and checked statically in the embedded JavaScript of exactly two binaries: 2.5.1 SHA-256 `68a16c6e3c1ee6d1872bfdc8d5f42aeedfed863cfff3fc4a69e895678d9e025b` and 2.6.1 SHA-256 `25c545e46011ddbed9db0bd66c6fd5da406548572e51c74e4b918ed1f02761e6` (S-C1e, `9313e557`). In both, `Tool.Error` has an optional `metadata`, all ten subagent failure constructors carry only `message` and sometimes `error`, only success adds `metadata: { sessionID, status }`, `normalizeToolError` and `settleError` keep only existing metadata, and no bundled after-hook adds a `sessionID`. H15 makes **no claim about any other build's bytes** or about non-stock plugins, and the check ran nothing. S-C1e's genuine failures record what the installed binaries showed for the failures they exercised, and nothing more. B1 condition 2 does not depend on H15; H15 only explains why no supported link is lost | `schema/dist/tool.js:24–28`; subagent section of `dist/chunks/project-mhd7he0a.js:104–162` (prompt failure `:149`, success metadata `:162`); `project-29xt24vf.js:184–191,606–616`; `project-a5xdngd6.js:65–80`. Binary `68a16c6e…` (byte offsets): `Tool.Error` class `Xe`; `normalizeToolError` `nR` @180056358; `settleError` `JR` @179207607; after-hooks @184635675 (env-secret), 184905485 (Plan), 185073032 (console watch), 185129670 (input repair) | `schema/dist/tool.js:24–28`; `pdf-2r7htmdp.js:113–175` (`:162`, `:175`); `pdf-t64s95ez.js:188–195,621–632`; `pdf-4xcmkk24.js:65–80`. Binary `25c545e4…` (byte offsets): `Tool.Error` class `Ve`; `normalizeToolError` `Mm` @181925527; `settleError` `vO` @180978561; after-hooks @186611049, 186896519, 187096337, 187161446 |
| H16 | **The depth limit differs by build.** On 2.6.1, `SessionContext.select` hides `subagent` at the depth limit, and the registry snapshot drops hidden tools. A call by that name triggers `tool.execute.before`, then returns `Tool.Error` "No tool named …" without `executeTool`, completion or failure, so `tool.execute.after` is not invoked. With a static configuration, the subagent tool's own depth branch is unreachable. Only a configuration change between selection and execution could reach it; that race is untested and not deterministic. On 2.5.1 nothing is hidden: the depth refusal runs inside the tool and reaches the after-hook. Code Mode's `agent()` / `agent.start` depth refusal runs inside `execute` and is no subagent hook event on either build. Read in the `@opencode/core` package builds (`67dbfc39`); observed on the stock binaries in `1047e6a6` (2.5.1) and `728dc70a` (2.6.1) | no hiding in `SessionContext.select`; depth refusal inside the tool | `pdf-0h570kba.js:277–279`; `pdf-t64s95ez.js:436–444,547–549`; tool branch `pdf-2r7htmdp.js:114–118` |
| H17 | **A failure after progress has one deterministic stock trigger, and it is non-default.** With `experimental.codemode_agents=true` (default off in release builds), a Code Mode `execute` script creates a worker child with `agent.start`, keeps its ID, awaits `close()` (which marks the child closed) and returns the ID. An ordinary `subagent` follow-up to that child then passes the parent and child checks, publishes progress, and fails in `sessions.prompt` (`requireOpen`, `ClosedError`). The tool maps this to a `ToolFailure` without `metadata`. The persisted failure metadata carries the progress `sessionID` (H8), and Loom's after-hook sees no `error.metadata.sessionID` (H15). Read in the package builds (`67dbfc39`); observed on both stock binaries in `728dc70a` | `project-y9hefp5z.js:167–180,311–340,416–419`; `project-1cdmfdeq.js:90,154–183`; `project-mhd7he0a.js:144–149` | `pdf-geqqjk2e.js:353–366,557–586,697–700`; `pdf-pm8rwgdb.js:75,155–184`; `pdf-2r7htmdp.js:157–162` |
| H14 | Progress is published as the ephemeral server event `session.tool.progress` `{ sessionID, assistantMessageID, id, metadata }`. It is in `SessionEvent.Definitions`, so a plugin can subscribe to it through `event.subscribe`. Delivery is an asynchronous stream, not ordered against the after-hook | `runner/publish-stream-event.ts:585–596`; `schema/src/session-event.ts:550–557,722`; `plugin/host.ts:706–722` | `schema/src/session-event.ts:551–558,724`; `plugin/host.ts:710` |

Paths in H14 under `schema/` are under `packages/schema/src/`, not
`packages/core/src/`. H14 is recorded for information only. No grant
covers using it, and the contract does not use it (B9, C2).

**After-hook rewrites.** Loom's after-hook sees `result.metadata` after
earlier hooks and before later ones. The persisted value is the one left
after all of them (H6). So:

| Rewrite of `sessionID` | Loom's finish-time recipient | Persisted report | Result |
| --- | --- | --- | --- |
| None | c | c | Bindable |
| By a hook running **before** Loom's, to c′ | c′ | c′ | Bindable to c′ if c′ is an eligible child of X: the accepted "reported" limit |
| By a hook running **after** Loom's, to c′ | c | c′ | ADR-014's fingerprint includes the ID, so c′ ≠ c gives **different** → unbound, whatever the slugs and times |
| To text that is not a Session ID | that text (not a child) or none | not a child | Unbound |

**Failed calls versus pre-progress refusals.**
- **Pre-progress refusal.** This covers an unknown or primary agent, a
  permission denial, a missing Session, a Session that is not X's child,
  and, **on 2.5.1 only**, the depth limit (default 1) (H9). No child was
  created or selected. The persisted failure metadata has no
  progress-derived `sessionID`. Each gives a paired `error` finish.
- **Depth limit on 2.6.1 (default 2): a start without a finish** (H16).
  The tool is hidden, so only Loom's before-hook runs. Loom records the
  start and no finish, so there is no candidate and A1's outcome is
  `null`. No child is created, and there is no mark, no binding and no
  note. A proof never fabricates a finish for it.
- **Failure after progress.** For example, prompting the child fails. On
  the pinned stock builds the only deterministic trigger is H17's
  non-default Code Mode sequence. The
  persisted failure metadata carries the progress `sessionID` unless
  `error.metadata` overrides it (H8). Loom's after-hook sees only `error`
  (H9). Capturing the progress value (H14) is not granted (B9, C2). So
  such a call has a mark only if its hook-visible `error.metadata` carries a
  string `sessionID`. ADR-014 section 7 at `02ffa95` covers that case (C1).
- **Stock sources (H15).** In the inspected stock package sources of both
  pinned versions, no failure carries `error.metadata`, so the hook-visible `error.metadata.sessionID` is
  never a string. Only a non-stock hook running before Loom's could supply
  one, and that is not a supported source.
- **Result (amendment 5).**
  - **A failed call never binds**, whether it is a pre-progress refusal or
    a failure after progress, and whatever its marks (B1 condition 2).
  - Its start stays a dispatch start (A0), with outcome `error` under A1.
    The child keeps its family navigation (ADR-013 rule 1; BR-010 "when
    supported").
  - **Revisit trigger:** a newly pinned build whose stock subagent tool
    sets a string `metadata.sessionID` on a failure after the child is
    selected, proven at Loom's shipped hook by a positive S-C1e. B1
    condition 2 and ADR-014 section 7 rule 1 are then amended together.

**Older messages.** Whether messages written before migration
`20261029002625_session_part` have part rows is unverified. They are legacy
in any case.

## Part A — Dispatch calls without recipients

DS-004 at `5922dc8a` ("Isolated Part A · calls without recipients",
lines 289–298) defines two slices. **A0 is independently deliverable. A1
is optional.** Neither implies that tracking or Part B is available, and
neither depends on ADR-013 or ADR-014.

**A0. Start presentation (independently deliverable).**
- Every eligible retained journal **start** whose stored tool name is
  exactly, case-sensitively, `subagent` is presented as a dispatch start at
  that entry's own recorded time. Its attribution and existing detail links
  are kept.
- **No outcome line.**
- A finish stays a finish at its own time with its existing host status. It
  is never a second dispatch. A finish without an eligible start is shown
  only as a finish, never as a reconstructed start or a guessed pairing.
- Failed calls and repeated starts stay distinct.
- **No wire change.** The page uses the existing journal fact fields.
- **No new read.** There is no additional native or Loom read, and the
  consumed-prefix hash is unchanged.
- **Unchanged:**
  - entry details;
  - other tools;
  - witness-only rows;
  - statistics;
  - the existing Session list, family and skill-record navigation, with
    their exact returns.

  A0 adds and removes no family note.
- No recipient label, link, placeholder, reason or hint.
- DS-004's fixed coverage wording, chosen once for the build.

**A1. Paired host outcome (optional, on top of A0).** Every journal
tool-call entry gains:

```text
dispatch: null | { outcome: "completed" | "error" | null, reported_recipient: null }
```

- `dispatch` is non-null exactly on A0's starts.
- `outcome` is the paired finish's stored host status under ADR-007's
  existing pairing predicate ("Evidence links", conditions 1–7; `paired` and
  `finishOf`, `src/retained-journal.ts:584–610` at `168b104d`). It is
  computed in the page's own single Loom snapshot (`withOwnerSnapshots`,
  `:237–260`), against the same read boundary.
- When ADR-014's author classes exist, condition 7 counts over the
  authorized eligible population J(b) of B1, so A1 and Part B pair alike
  (need N2, B9).
- `outcome` is `null` ("Host outcome: unknown") when the finish is absent,
  unpaired or ambiguous, or its status is neither `completed` nor `error`.
- It never says "running", refusal or assignment success.
- **No additional native dispatch lookup.** A1 issues no host statement of
  its own and no identity or fingerprint read. ADR-007 admission and ADR-011
  placement for X run as today.
- **Changed prefix.** With A1, each consumed start's `outcome` joins the
  consumed-prefix evidence. A shown outcome that changes therefore gives
  `revised`, which DS-004 shows as "This view changed. Reload the current
  version.", and the view starts fresh.
  - With A1 alone it joins the existing hash (`consumedBy`,
    `src/retained-journal.ts:241–242`).
  - With Part B it is the separately comparable component C_out (B8), so
    it can still be compared when a binding cannot be computed.
- **Routes.** The journal route only. The entry-detail route has no
  `dispatch` key.

**A2. Conformance (Part A).** Isolated, synthetic Store fixtures. No native
database, live data or runtime activation.
- P1: two starts separated by `read` give two dispatch starts, and the
  finishes stay at their own times (A0).
- P2: with A0 alone, there is no outcome line and the response bytes are
  identical to today's apart from presentation; the consumed hash is
  unchanged.
- P3: a finish without a start gives no dispatch start.
- P4: a start with tool `Subagent` or `subagent2` is not a dispatch.
- P5: with A1, an error finish gives `error`; no finish, an unpaired finish
  or an ambiguous key gives `null`.
- P6: with A1, page 1 shows start s at seq 40 with `null`. Its finish
  arrives at seq 120 before page 2 is read with boundary 130. Page 2 is
  `revised`. Without A1, the same interleaving continues normally.
- P7: the entry route has no `dispatch` key. The witness fallback has no
  outcome. No family note is added or removed.
- P8: the host statements issued are exactly those of the existing journal
  route, with A0 and with A1.

## Part B — Reported recipient

### B1. Candidates: row-local selection at base, uniqueness and class at release

**Two populations of X's rows at or before `b`.**
- **Fact(b):** the rows with `seq ≤ b` that pass the journal's one fact
  rule (ADR-007 "Whose rows"; `factRule`, `src/retained-journal.ts:96–127`
  at `168b104d`). A classified (protected), `system`, unreadable or
  malformed row is not a fact. That rule reads Loom only.
- **J(b), the authorized eligible population:** Fact(b) without the rows
  whose ADR-014 author class is **different**, classified against
  `coherentRow(X)` from N_X (ADR-014 sections 4 and 5). Unmarked rows and
  **unestablished** rows stay in J(b), because the journal shows them.
  J(b) exists only at the final release.

**Where each condition is evaluated.** The base column uses no native read
and assumes no admission of X. Every base condition is **row-local**: it
reads only the start and finish rows themselves. So it gives the same
answer at base and at release for the same rows, and base selection is a
superset of the final candidates. Nothing excluded at base could have bound.

| # | Condition on (`s`, `e`) | Base L₀ (select what to look up) | Final release L_f (decides) |
| --- | --- | --- | --- |
| 1 | `s`, `e` ∈ Fact(b) | yes | yes |
| 2 | `s.tool = e.tool = "subagent"`, phases `started` and `finished`, `e.status` is `completed` (amendment 5: an `error` finish is never a candidate, even with marks) | yes | yes |
| 3 | ADR-007 pairing conditions 1–6, all row-local (`e.start_id = s.id`, `captured-at-start`, agent, the six equal fields, no capture gap) | yes | yes |
| 4 | `message_id` and `call_id` are **exact keys** (B4 "Exact text across the binding"): 1 to 200 UTF-16 code units, well-formed (no lone surrogate), no U+0000 and no U+FFFD | yes | yes |
| 5 | **Marks present:** author marks on `s` and `e` (the finish's copied from the start), and a reported-child mark on `e`, all written with their rows, so at `seq ≤ b` | yes | yes |
| 6 | `s`, `e` ∈ J(b) | **no** (needs N_X) | yes |
| 7 | ADR-007 pairing condition 7, counted over J(b) | **no** | yes |
| 8 | **Key unique in J(b):** exactly one `started` and one `finished` row of J(b), of any tool and any attribution, carry this `message_id` and `call_id` | **no** | yes |
| 9 | Author classes of `s` and `e` **matched**; then `recipientLifetime` **matched** (B2 steps 6.4–6.5) | **no** | yes |

- A finish without a reported-child mark is never a candidate: every legacy
  finish, and every finish captured where the fingerprint reader was not
  bound (ADR-014 L2). Its call is unbound, and its child keeps its family
  navigation.
- Each finish names at most one start (condition 3), so there are at most
  as many candidates as eligible finishes. There is no candidate-count
  cutoff.
- **Hidden rows never decide.** A classified, unreadable or different row
  is outside J(b), so it can neither make a key non-unique nor make one
  unique. An **eligible** duplicate, including an unpaired finish Loom
  recorded with the same key (`already-finished-host-call`, no `start_id`;
  `src/store.ts:486–516`), is in J(b) and rejects the key.
- Condition 7 and condition 8 use the same J(b). Condition 7 is ADR-007's
  own pairing count. Part B needs the journal to evaluate it over J(b) when
  author classes exist, so that A1's outcome and the binding agree. That is
  interface need N2 (B9).
- **Revocation is preserved, and nothing new is inferred.**
  - Evidence after `b` changes only the conflict and live-mismatch state
    (ADR-014 section 4). That moves a row only between matched and
    unestablished, never into or out of **different**. So it never changes
    J(b), and never makes a key unique.
  - A key that becomes unique only at release, because a row up to `b` was
    removed between L₀ and L_f, still had its candidate selected at base,
    so it was looked up. The answer then reflects L_f's rows throughout,
    and the removed row is not shown either.
  - A final candidate with no exact host result (B2 "Exact occurrence") is
    unbound.

**Examples (normative).** X's candidate is `s` at seq 40 and `e` at seq 60,
with key K, reporting C, and every other condition holding. Each row
lists one extra row of X with key K at `seq ≤ b`.

| # | Extra row | In Fact(b) | In J(b) | Looked up at base | Final |
| --- | --- | --- | --- | --- | --- |
| Y1 | none | — | — | yes | bound |
| Y2 | a start written by X's previous lifetime (author class **different**) | yes | no | yes | bound; the row is not shown |
| Y3 | a classified (protected) start | no | no | yes | bound |
| Y4 | a malformed or unreadable finish | no | no | yes | bound |
| Y5 | an unpaired finish (`already-finished-host-call`, no author mark, so unestablished) | yes | yes | yes | unbound (condition 8); condition 7 still holds, because the row has no `start_id`, so A1's outcome stays `completed` |
| Y6 | an unmarked start (unestablished) | yes | yes | yes | unbound (condition 8) |
| Y7 | none, but after the base a mark creates a conflict on X, so `s` becomes unestablished | — | J(b) unchanged | yes | unbound (condition 9): revocation |

### B2. Answer procedure: one sequence of snapshots, final-only classification

**Inputs and where each comes from.** No snapshot spans a yield. Each
native input keeps the snapshot it was read in, and nothing claims those
snapshots agree with one another.

| Input | Read in | Used at |
| --- | --- | --- |
| `b`; P(b) candidates (B1) | Base Loom snapshot L₀ | Selection only |
| X's admission; `coherentRow(X)` | X's ADR-007/ADR-011 admission snapshot N_X, with ADR-014's fingerprint statement in it | Release block; X's author classes |
| E(X); `coherentRow(c)` per member; Session handles | ADR-013 family read snapshots N_F | Membership; recipient class; control |
| R4 result per candidate | One host batch snapshot N_Bᵢ per ≤ 50 candidates | Persisted report |
| Rows of P(b), marks, ADR-014 conflict and epoch state | Final Loom snapshot L_f | Final pairs; every classification |

**Exact occurrence.**
- Each host result is stored under the provisional candidate's full
  identity: (`s.seq`, `s.id`, `e.seq`, `e.id`, `message_id`, `call_id`,
  `e.status`). R4 also binds `e.status`.
- At the final release, a result applies only to a final pair with exactly
  that identity and status. Any other pair, including one with the same
  message and call key, is unbound.

**Classification only at the final release; revocation by construction.**
- No class is computed at base, and nothing is reported as matched before
  step 6.
- The compared marks are always those on rows in P(b): the author marks of
  `s` and `e`, and the reported-child mark of `e`.
- Loom evidence after `b` enters only through ADR-014's conflict and epoch
  state in L_f. By ADR-014 section 4 (`02ffa95`, lines 266 and 280–281),
  that state can only turn **matched** into **unestablished**: "the
  conflict overrides the match", and a late direct mark "only downgrades
  matches to unestablished". It can never create a match.
- So, against the same native rows, the final class is never stronger than
  the class the marks up to `b` alone would give. Later Loom evidence can
  only revoke. ARS-023 needs no base-time match to guarantee that.

**Steps.**
1. **L₀ (synchronous).** Read `b` (ADR-007 step 1). Select the provisional
   candidates from P(b) with their identities. No class, order, note or
   hash is computed.
2. **N_X (asynchronous).** X's admission and placement (ADR-007 step 2,
   ADR-011). ADR-014's separate fingerprint statement in the same snapshot
   gives `coherentRow(X)`.
3. **N_F (asynchronous; ADR-013).** E(X) on native evidence, each member's
   `coherentRow(c)`, and its Session handle under the shared handle
   contract (B10). A reported recipient is never an input.
4. **N_B₁…N_Bₖ (each one synchronous turn; yields between).** R1–R4 for
   at most 50 provisional candidates each.
5. **L_f (one synchronous turn).** ADR-007 step 3 release block, using
   N_X's result.
6. **Inside L_f, in order:**
   1. classify, through ADR-014's author-class interface (B9 U1, need N1),
      against `coherentRow(X)` from N_X and with L_f's conflict and
      live-mismatch state: every candidate row, and every row of Fact(b)
      that shares a candidate's key or correlation key;
   2. form J(b) for those rows (B1);
   3. evaluate B1 conditions 1–8, giving the final pairs;
   4. keep the final pairs whose author classes of `s` and `e` are both
      matched;
   5. for each of those whose exact identity has an N_B result naming c,
      with c ∈ E(X) from N_F: compute
      `recipientLifetime(e.seq, c, coherentRow(c))` with `coherentRow(c)`
      from N_F;
   6. bindings (B6);
   7. notes (B7, ADR-013);
   8. merged order and ties (ADR-013 rule 4);
   9. the page window and the consumed-prefix evidence (B8).

**Proposed amendment: candidate selection only for a Session readable here
([ARD-022](../design/ard-022-cross-project-session-discovery.md) decision 5;
not implemented).** Once the rail lists Sessions from other directories,
step 1 would read the real journal rows and marks of a Session X whose
records this owner may not read. Step 1 is therefore split:

1. **L₀ (synchronous, before `hPre`).** Read `b` only, in the bridge's
   `decide` transaction, as today, and record the mark-schema state
   (`inspectSessionMarkSchema`, a schema inspection only). No statement
   reads X's rows or marks.
   The order "b, then `hPre`, then N_X" is unchanged, so b ≤ `hPre`.
2. **N_X** as step 2. Its placement verdict is `readable-here`,
   `eligible-elsewhere` or refused (ADR-011 amendment for ARD-022).
3. **N_F** as step 3, only for a `readable-here` X, as today.
4. **L₀′, inside issuance's Store snapshot.** Only for a `readable-here`
   X with recipients wanted: in the same `source.decide` transaction that
   gives `hPost` and `marksSince` (ARS-024 section 3), and **before**
   `issueAnswer` runs, select P(b)'s provisional candidates at the **same**
   `b` from step 1, by the same row-local rule. If the selection fails, the
   transaction throws before issuance, nothing is issued, and the answer is
   the same transient failure that a failed L₀ gives today (ARS-025 step
   5b). For an `eligible-elsewhere` or refused X, L₀′ never runs.
5. Steps 4–6 follow unchanged, over the candidates of L₀′.

**Why the deferred selection equals today's.** P(b) is selected from ledger
rows with `seq ≤ b` and their ledger-subject marks. Those cannot change
after b is read:

- `b` is read in a read transaction, so every row with `seq ≤ b` is
  committed.
- No production statement updates or deletes a ledger row.
- A ledger row's author and reported-child marks are written in that row's
  own write transaction (`src/session-lifetime-marks.ts:378`,
  `src/store.ts:661`). The only mark deletions are the focus-subject
  triggers.

So any later snapshot holds the same rows and marks at or below b, and L₀′
selects the same candidates that L₀ would have. One condition is checked
rather than assumed: the mark-schema state that the selection reads
(`inspectSessionMarkSchema`) must equal the state L₀ observed. Otherwise
L₀′ fails as above. Loom evidence after b still enters only through L_f
(the rule above), so nothing about revocation changes.

**Residual, stated rather than hidden.** c's native row may change
between N_F, N_Bᵢ and L_f, and so may X's after N_X. This answer does not
detect that. The next answer reads them again, and handle resolution
rechecks the destination's current lifetime (B10).

**What "matched" means here.** The final class compares marks written at
or before `b` with native rows read after `b` (N_X, N_F), under L_f's
conflict state. It is a statement about those reads, made once, at the
final release. It never claims that the pair was matched at `b` or at any
earlier snapshot.

**Worked trace W1 (one answer, bound).**
1. L₀: `b = 100`. P(100) holds `s` (seq 40) and `e` (seq 60), with key K,
   status `completed`. Both carry author marks, and `e` carries a
   reported-child mark. K has exactly one started and one finished row, so
   (`s`, `e`) is a provisional candidate. No class is computed.
2. N_X: X is admitted, giving `coherentRow(X)`.
3. N_F: C ∈ E(X), giving `coherentRow(C)` and C's handle h(C).
4. N_B₁: R4 for (40, 60, K, `completed`) returns C. The result is stored
   under that exact identity.
5. L_f: the release block passes.
6. Inside L_f:
   1. (40, 60) is still final;
   2. K's rows in Fact(100) are `s` and `e` only, so J(100) holds both;
   3. both author marks are matched to `coherentRow(X)`;
   4. `recipientLifetime(60, C, coherentRow(C))` is matched;
   5. `s` binds to C, with handle h(C);
   6. C's note is suppressed;
   7. the order and the page are computed.

**Worked trace W2 (E2, revocation).** Steps 1 to 4 are as in W1. C's ID
already has direct author marks fp1, then fp2. Between N_B₁ and L_f, a
direct author mark fp1 for C's ID commits at seq 103, completing fp1, fp2,
fp1.
- In L_f step 6.5, ADR-014 reports a conflict on C, so the class is
  `unestablished`.
- Every final pair whose host result names C is unbound.
- Nothing was shown as matched earlier, so nothing is retracted.

**Interleavings (normative).** Start s at seq 40 and finish e at seq 60,
with key K, status `completed`, reporting child C; the base read has
`b = 100`.

| # | Between the base and the final release | This answer | The next answer (`b = 130`) |
| --- | --- | --- | --- |
| E1 | A second finish e2 with key K is committed at seq 105. Loom records it unpaired (`already-finished-host-call`, no `start_id`) | e2 is outside P(100), so K stays unique and s binds to C | e2 is in P(130). ADR-007 condition 7 still holds for (s, e), because e2 has no `start_id`, so A1's outcome stays `completed`. But e2 is in J(130), so condition 8 counts two finished rows with K: s is not a final candidate and is unbound. If page 1 consumed s with its link, C_bind differs and page 2 is a changed read (B8) |
| E2 | A mark at seq 103 establishes a conflict on C's ID | Revoking (W2): `recipientLifetime` is `unestablished`, so **every** start whose result names C is unbound | Same |
| E3 | A mark at seq 104 establishes a conflict on X that leaves s's author class unestablished | Revoking: s is not matched, so it is unbound and shown under the journal's attribution rule | Same |
| E4 | X records an unrelated `read` at seq 102 | No effect | It sorts after the boundary key, so the chain continues (ADR-013 K3) |
| E5 | Nothing; the persisted part's status is `error` | R4's status check gives `NULL`, so s is unbound | Same |
| E6 | Nothing; the base read held two starts with key K at seq 40 and 45 | (40, 60) is looked up, because base selection is row-local, but condition 8 fails at the release, so it is unbound; nothing names 45 | Same |

No atomicity is claimed across batches. Each host result comes from exactly
one snapshot. There is no broader read.

### B3. Schema guard (R1–R3)

These run once per snapshot, before R4. A mismatch gives `dispatch-schema`:
no part rows are read, and nothing latches. Each statement has an
`ORDER BY`, so "exactly" means the listed rows **in the listed order**,
compared densely, index by index (B4 "Dense comparison").
- **R1:** `SELECT name, type, pk FROM pragma_table_info('session_part') ORDER BY cid`
  must return exactly:
  - `message_id TEXT 1`
  - `session_id TEXT 0`
  - `ordinal INTEGER 2`
  - `type TEXT 0`
  - `call_id TEXT 0`
  - `time_created INTEGER 0`
  - `time_updated INTEGER 0`
  - `data TEXT 0`
- **R2:** `SELECT seqno, name FROM pragma_index_info('session_part_session_message_idx') ORDER BY seqno`
  must return exactly `(0, session_id)`, `(1, message_id)`, `(2, ordinal)`.
- **R3:** `SELECT name, type FROM pragma_table_info('session_v2') WHERE name IN ('parent_id', 'fork_session_id') ORDER BY name`
  must return exactly `fork_session_id TEXT`, then `parent_id TEXT`.

The host DDL declares lower-case `text` and `integer`. The pinned engine
reports standard type names in upper case, so R1 and R3 compare upper case
(fixture `a74473d`, "declared-type case", checked and cleared).

`slug` and `time_created` are not read by ARS-023. They are read only by
ADR-014's own fingerprint statement, under its own capability.

**Host layout, verified per profile.** Read from the published
`@opencode/core` builds of `2.5.1` and `2.6.1`. Both the migration
`20261029002625_session_part` and the fresh-install schema have identical
text:
- `session_part` is an ordinary **rowid** table (no `WITHOUT ROWID`).
- Its primary key `(message_id, ordinal)` is therefore a separate automatic
  index.
- `data` is `text NOT NULL`, and `call_id` is nullable `text` that is **in
  no index**.

The builds read are `dist/chunks/project-4hxekhyz.js:1–25` and
`project-htssnh51.js` (2.5.1), and `pdf-4hxekhyz.js:1–25` and
`pdf-d4xgf0qk.js` (2.6.1). No installed host database was read. R1–R3 do
not guard the layout, because R4's results do not depend on it; only cost
does (B4 "Cost").

**Virtual tables.** Only the built-in eponymous `pragma_table_info` and
`pragma_index_info` are used. Both come from the `pragma.c` module, whose
internal statement is finalized when its cursor closes
(`src/pragma.c:2939–2953`, SQLite 3.53.4, as ADR-011 cites). That happens
when the outer statement is finalized, inside Bun's tracked set. There is no
table-valued function and no parsing of Loom-supplied JSON.

**Triggers and `trusted_schema`.**
- `trusted_schema = 0` restricts functions and virtual tables only inside
  schema objects. It does not restrict them in top-level statements. D11
  runs every statement under it.
- The host schema does have triggers on `session_part`: the search
  triggers `session_search_part_insert`, `_update` and `_delete`
  (`dist/chunks/*-94b7bebx.js:208–210` in both builds).
- They fire only on writes. R1–R4 only read, on a query-only reader, so
  they never run. There is no view or expression index on these tables.

### B4. Lookup statement (R4)

One fixed statement, one prepare site. Its text is generated at build time
with 50 fixed rows.

```sql
WITH k(i, mid, cid, st) AS (VALUES
  (0, ?2, ?3, ?4), (1, ?5, ?6, ?7), … , (49, ?149, ?150, ?151)),
g AS (
  SELECT p.message_id AS mid, p.call_id AS cid, count(*) AS part_rows, min(p.ordinal) AS ord
  FROM session_part AS p
  WHERE p.session_id = ?1
    AND p.message_id IN (SELECT mid FROM k WHERE mid IS NOT NULL)
    AND p.call_id IN (SELECT cid FROM k WHERE cid IS NOT NULL)
  GROUP BY p.message_id, p.call_id),
u AS (
  SELECT k.i AS i, coalesce(g.part_rows, 0) AS part_rows,
    CASE WHEN g.part_rows = 1 THEN (
      SELECT
        CASE WHEN typeof(q.data) = 'text' THEN
          CASE WHEN instr(CAST(q.data AS BLOB), x'00') = 0 THEN
            CASE WHEN json_valid(q.data, 1) = 1 THEN
              CASE WHEN json_type(q.data, '$.id') = 'text'
                    AND json_extract(q.data, '$.id') = k.cid
                    AND json_type(q.data, '$.name') = 'text'
                    AND json_extract(q.data, '$.name') = 'subagent'
                    AND json_type(q.data, '$.state.status') = 'text'
                    AND json_extract(q.data, '$.state.status') = k.st
                    AND json_type(q.data, '$.state.metadata.sessionID') = 'text'
              THEN json_extract(q.data, '$.state.metadata.sessionID') END
            END
          END
        END
      FROM session_part AS q
      WHERE q.message_id = g.mid AND q.ordinal = g.ord AND q.session_id = ?1
        AND q.type = 'tool')
    END AS reported
  FROM k LEFT JOIN g ON g.mid = k.mid AND g.cid = k.cid
  WHERE k.mid IS NOT NULL)
SELECT u.i AS i, u.part_rows AS part_rows,
  (SELECT s.id FROM session_v2 AS s
   WHERE s.id = u.reported AND s.parent_id = ?1 AND s.fork_session_id IS NULL
     AND instr(CAST(s.id AS BLOB), x'00') = 0) AS recipient
FROM u
ORDER BY u.i
```

**Parameters.**
- `?1` is X's ID.
- Each row binds `message_id`, `call_id` and the Loom finish status.
- Unused rows bind `NULL`.

**Exact text across the binding.** SQLite compares the UTF-8 bytes it
holds. A JavaScript string reaches those bytes, and comes back from them,
through conversions that are not always one-to-one:
- On the pinned Bun 1.4.4 and SQLite 3.53.4, a bound string with a lone
  UTF-16 surrogate arrives as U+FFFD. So `"c\ud800"` and `"c\udbff"` bind
  as the same key, and either one finds a part whose `call_id` holds
  `"c\ufffd"` (component `9fc39336`, characterization test
  `tests/dispatch-recipient-lookup-native.test.ts:467–474`; concern
  `bd118dc8`).
- The same loss can happen elsewhere: in the host's own write of
  `call_id`, in SQLite's decoding of a `\u` escape for a lone surrogate in
  `data`, and in Bun's decoding of stored bytes that are not valid UTF-8.
  ARS-023 does not depend on which of these replace with U+FFFD and which
  keep invalid bytes.

**Rule.** A value is **exact** when it is a string of 1 to 200 UTF-16 code
units that is well-formed (`String.prototype.isWellFormed()`), and has no
U+0000 and no U+FFFD.
- An exact string has exactly one UTF-8 encoding, and that encoding
  decodes back to the same string. Every lossy step above yields U+FFFD or
  bytes that are not valid UTF-8, and an exact value contains neither. So
  equality of an exact value with stored text, in SQLite or in Loom, holds
  only when the two strings are equal. No false link can come from a
  conversion.
- **The rule applies to** both Loom keys (B1 condition 4), X's ID bound as
  `?1`, and the returned `recipient` (per-call acceptance below).
- **Cost.** A key or child ID that really contains U+FFFD, or a lone
  surrogate, is never bound. Its call is unbound, with family navigation
  only. That is fail-closed, and host IDs are expected to be ASCII
  `[unverified]`.

**Per key, not per batch.**
- A Loom key that is not exact fails B1 condition 4. It is row-local, so it
  is decided at base: the call is never a candidate, is never sent to R4,
  and is unbound. Its neighbours are unaffected.
- X's ID is exact by construction, because ADR-014 section 6 makes an
  admitted ID outside Loom's `uid` alphabet (`src/model.ts:11–14`, ASCII)
  an incomplete native record. If it were not exact, Part B would select no
  candidate, every call would be unbound, and nothing would fail.
- **`dispatch-input`** is the batch binder's own precondition check. It
  refuses the batch before anything is prepared when `?1`, any bound key,
  any status, or the row count breaks B4's parameter contract. B1 makes
  that unreachable, so a `dispatch-input` means a defect in Loom. It is an
  optional dispatch failure (B8): it never latches, never binds, and binds
  nothing. It never turns a malformed key into a batch failure on its own,
  because such a key cannot reach the binder.

**Uniqueness before validity.** `g` counts **every** part of X with the
key: any `type`, any `data`, valid or not. Nothing is filtered out before
the count. A key with two parts gives `NULL` even if only one of them is
well-formed, so a malformed duplicate can never make the other part
unique.

**Malformed data is per call, never per batch** (fixture `a74473d`
DEF-1). On SQLite 3.53.4, `json_extract` and `json_type` raise
`malformed JSON` for text that is not JSON, and for a BLOB that is not
JSONB. Under r3, one such part in a requested key aborted the whole batch
of 50 as `dispatch-error`, and so lost unrelated valid associations. R4 now
reaches those functions only through four nested `CASE` guards. SQLite
documents `CASE` as lazy, short-circuit evaluation (SQL Language
Expressions, section 7). The guards are:
1. `typeof(q.data) = 'text'`: a BLOB, or any non-text value, gives `NULL`.
2. `instr(CAST(q.data AS BLOB), x'00') = 0`: **no raw U+0000 byte anywhere
   in the stored value**.
   - SQLite's text functions stop at the first U+0000. `length(X)` is
     documented as counting code points "prior to the first U+0000"
     (SQLite core functions). On the pinned Bun 1.4.4 and SQLite 3.53.4, in
     both profiles, a valid report followed by a raw U+0000 and junk, stored
     as TEXT, gave `length` 109 against 114 bytes as a BLOB, and
     `json_valid(data, 1) = 1`. R4 then bound it: a batch of [valid, bad]
     returned [C1, C1] instead of [C1, `NULL`] (review concern `a413586d`,
     component `9fc39336`). So `json_valid` alone does not see the whole
     stored value.
   - `instr` on two BLOBs is documented as byte-wise, so this guard sees
     every byte. The host writes `JSON.stringify` output, which escapes
     U+0000 as `\u0000`, so a raw U+0000 byte means the value is not what
     the host wrote. It gives `NULL` for that call alone.
   - An **escaped** `\u0000` is valid JSON and passes this guard. Inside a
     path value it yields a string containing U+0000, which can never equal
     an exact key, and as `sessionID` it can name only a `session_v2.id`
     containing U+0000. The recipient guard below and the per-call exact
     rule exclude that. That is the separate escaped-NUL case.
   - It returns only a number, inside the engine. If the host database were
     UTF-16 encoded, the cast bytes would contain zero bytes and every call
     would be unbound: fail closed, never a false link. The host encoding
     is expected to be UTF-8 `[unverified]`; stock proof S1 records it.
3. `json_valid(q.data, 1) = 1`: strict RFC-8259 text only. This never raises
   for a fixed flag of 1 (SQLite JSON functions, `json_valid`). JSON5 text,
   such as single quotes, unquoted keys, comments or trailing commas, gives
   `NULL`. That settles AMB-5: the persisted part is accepted only as strict
   JSON, as the host writes it. Nesting beyond SQLite's JSON depth limit is
   not valid either, and gives `NULL`.
4. Only then the four typed paths.

A part that fails a guard gives `reported = NULL`, so that call alone is
unbound. Its neighbours in the batch are unaffected. **No `AND` ordering is
relied on for safety**: the `AND` chain runs only on text already known to
be valid, where none of its terms can raise.

**Recipient guard.** `instr(CAST(s.id AS BLOB), x'00') = 0` keeps a
`session_v2.id` that contains a raw U+0000 inside the engine. The ID is
never handed to the driver, whose decoding past an embedded U+0000 ARS-023
does not rely on. The per-call exact rule (below) still applies to every
returned ID.

**Statement rules.**
- **A non-unique key gives `NULL` in-engine.** A recipient is produced only
  when exactly one part of X carries the key.
- **The status must agree** with Loom's finish status.
- **The relation is to X.**
  - X, X's parent, X's **sibling**, a grandchild, a fork, a fork's copied
    part (H11) and an unrelated Session all give `NULL`.
  - An **eligible other child of X** can be returned. It then binds only if
    `recipientLifetime` is **matched** for it, which needs the finish's mark
    to have been taken of that same ID.
- **Only these columns are read.** This list is exhaustive, and inside the
  engine only:
  - `session_part`: `session_id`, `message_id`, `ordinal`, `call_id` and
    `type`, and `data`.
    - `data` is examined whole only by `typeof`, the U+0000 byte test and
      `json_valid`, which return nothing but a type name, a position and a
      truth value, inside the engine. Its values are read
      only at the four JSON paths `$.id`, `$.name`, `$.state.status` and
      `$.state.metadata.sessionID`.
    - `ordinal` is used only in `g` (`min(p.ordinal)`) and in `u`'s
      full-key lookup. It is never returned.
  - `session_v2`: `id` (also by the U+0000 byte test), `parent_id` and
    `fork_session_id`.

  No `session_message` row, input, content, error, output or `native` field
  is returned, and `session_part.time_created` and `time_updated` are not
  read. This grants no access to content.

**Cost (expected; unproven until D17 and S-D).** This is per batch, on the
verified rowid layout.
- **`g`** probes `session_part_session_message_idx` once per **distinct
  message** in the batch, on (`session_id`, `message_id`).
  - `call_id` is in no index. So **every** part of that message costs one
    table-row fetch to read `call_id`, even when the batch names one key in
    it.
  - `data` is the last column, so the fetch should not load `data`'s
    overflow pages.
  - The cost of `g` therefore grows with the total parts of the distinct
    messages named, not with the number of keys.
- **`u`** makes one equality probe on the full key (`message_id`,
  `ordinal`) per unique key. `json_valid` then parses that one part's whole
  `data`, so this step is linear in the part's size. SQLite's JSON parse
  cache should serve the following path reads.
- **`recipient`** makes one equality probe on `session_v2.id` per non-null
  report.
- **Grouping.** Keys concentrated in one message share one probe, but not
  that message's row fetches.
- **Totals.** Snapshots per page are ⌈N / 50⌉. The work in each depends on
  the distinct messages, their part counts and the sizes of the unique
  parts, so total work is **not** shown to be linear in N. Neither the plan
  nor the cost is proven. D17 checks the plan on fixtures, and S-D measures
  cost on stock hosts.

**Result acceptance and release.** Acceptance is a check of values; release
is a lifecycle step. They are separate.
- **Acceptance** may run inside the snapshot, as soon as R4's rows are
  materialized, because it reads only copied primitive values (integers,
  strings and `NULL`), never an engine object. Its output is
  **provisional**.
- **Release.** A provisional result of a snapshot is used (for E(X),
  `recipientLifetime`, a handle or a binding) only after that snapshot's
  shared ADR-011 close completes with **no latch condition**: no finalize,
  rollback or close throw, and no lock-row, `close-residue` or
  `release-unverifiable` finding (ADR-011 "Complete latch set").
  - If close latches, every provisional result of that snapshot is
    discarded. The outcome is the latch (ADR-011, B5), not
    `dispatch-result`, and nothing binds.
  - The component's interface may return a provisional result; the shared
    reader owns release. That ownership is the integration's, ADR-011's
    reader (B5).
- **Dense comparison.** Every check below, and every R1–R3 comparison in
  B3, tests **each required index explicitly**: the array length equals the
  expected count, and every index from 0 to count − 1 is an own element. A
  missing element (a hole), an extra element or a non-array row is a
  mismatch. Iteration that skips holes, such as `every` over a sparse
  array, never counts as a check (review concern `77fdb4c8`).
- **Batch level.** Any of these failing gives `dispatch-result` for the
  batch, because it means the engine broke R4's contract:
  - one row per bound key, with `i` covering them once, in order;
  - `part_rows` is an integer ≥ 0;
  - `recipient` is `NULL` or a string;
  - `recipient` is `NULL` whenever `part_rows ≠ 1`.
- **Per call.** These check a single value, never the batch. A non-null
  `recipient` that fails one gives **that call unbound**, the same as a
  missing part:
  - the value is **exact** (above): 1 to 200 UTF-16 code units,
    well-formed, no U+0000 and no U+FFFD.

  This settles the NUL half of AMB-4, and the decoding half of the
  surrogate case. A `session_v2.id` stored as invalid UTF-8 decodes with
  U+FFFD, so it can never equal a different ID that decodes the same way.
  The check is in Loom, on the copied value, because SQLite string
  functions are not defined past an embedded NUL. Like every acceptance
  result, it is provisional until release.

**Handling of the returned ID.** It is held in memory only for this answer,
and used only for the E(X) membership test, `recipientLifetime` and the
handle. It is never stored or logged.

**Remaining batch failures.** After these changes, a `dispatch-error` comes
only from the engine or the source, never from the content of one part: an
I/O, memory, interrupt or corruption error, or a busy snapshot. Each is an
optional dispatch failure under B8.

### B5. Engine effects and compound latches

ADR-011 section 5 applies unchanged.

**Non-latching errors.** `dispatch-input` (B4 "Per key, not per batch"),
`dispatch-schema`, `dispatch-error` (any SQLite error) and `dispatch-result`
never latch. SQLite message text is never read
into output.

**Compound latches.** A batch shares ADR-011's reader, so every ADR-011
latch condition raised during a batch latches that reader for **every
route**:
- finalize, rollback or close throws;
- a changed host lock row;
- `close-residue`;
- `release-unverifiable`;
- an engine-contract failure.

That is deliberate: Loom may be holding host locks or descriptors. Batching
multiplies the exposure by ⌈N / 50⌉ per page.

### B6. Binding rule (reported child, not actual delivery)

This replaces revision 2's identity question (Q-B0) with ADR-014 section
7's binding rule. The finish mark is qualified, best-effort evidence, not
absolute continuity. A candidate (s, e) binds to c if and only if all of
these hold:
1. B4 returned `part_rows = 1` and `recipient = c`, and c passed B4's
   per-call acceptance. The persisted report names c, a non-fork child of
   X.
2. c ∈ E(X), admitted **independently** by ADR-013 under the Family A limit.
   It is not admitted by this binding.
3. Both author marks of s and e are **matched** to `coherentRow(X)`,
   classified once, at the final release (B2 step 6.4).
4. `recipientLifetime(e.seq, c, coherentRow(c))` is **matched**, classified
   once, at the final release (B2 step 6.5). No earlier match is claimed or
   required.
   - It asks only whether the child named by the persisted report is the
     lifetime Loom's hook saw reported at finish.
   - It does **not** ask whether the call delivered work to, created or ran
     c.
5. The pair is final at the final release, and the host result belongs to
   its exact provisional identity and status (B2 "Exact occurrence").
6. A usable control exists: a Session handle for the lifetime of
   `coherentRow(c)` under the shared handle contract (B10), with its ARS-022
   title state.

Otherwise the call is unbound, with no reason shown:
- **different** bars the link even with the same ID, parent and title
  (BR-010);
- **unestablished** gives family navigation only, under ADR-013's rules.

A binding attaches only to start `s`. It is evaluated per key, nothing
propagates, and repeated starts to one child are distinct occurrences. The
binding is the start's call target (ADR-013 rule 4). A change in binding
between pages is a changed read, detected through C_bind (B8).

**Fingerprint uniqueness.** A replacement with the same ID, slug and creation
time matches (ADR-014 L1). The child can also be replaced between selection
and the finish hook (ADR-014 L4). A match is best-effort and never proves
the call, an edge or an event.
- Every **Reported recipient** control carries a fixed qualification as a
  page constant, so the limitation is clear where the link is read. Its
  wording belongs to DS-004. Because every link rests on the same kind of
  match, no per-link wire field is needed.
- The common coverage passage repeats the limitation.

**Not family evidence.** A binding is never family evidence. It adds
nothing to membership, notes' eligibility, B1 or any BR-012 count.

### B7. Notes yield only to a usable link

- Family membership and notes are ADR-013's, on native evidence only.
  Dispatch never creates, withholds or admits a family member (ADR-014
  section 5 at `02ffa95`).
- A note for c is suppressed only when at least one start in the final
  sequence of B2 step 6 is bound to c under B6, with a usable control.
- A parent with a known replacement keeps its notes on their own native
  evidence, with the attribution qualification (ADR-014 section 5).

### B8. Chain modes, failure classes and precedence

**Two modes, both fixed on the first page.**
- **Family mode** (ADR-013 rule 6 at `02ffa95`):
  - `family-links`: F succeeded within the Family A limit;
  - `no-family-links`: F was over the limit, unavailable, or its placement
    failed. Then every call is unbound, there are no notes, and DS-004's
    generic unavailable family treatment applies.
- **Dispatch mode:**
  - `recipients`: only in a `family-links` chain, with the capability and
    every first-page batch completing;
  - otherwise `outcomes-only`: Part A alone, with no R1–R4 on any later
    page.

Both modes are stored in the owner-side continuation position (ADR-013
rule 5). Neither changes within a chain, and both are redecided only on a
fresh start.

**Consumed-prefix evidence: three separately comparable components.** One
combined hash cannot show which part changed when part of a read failed.
So the position keeps three digests over the consumed prefix, each with
its own computability rule.

| Component | Covers | Computable on a later page when | Owner |
| --- | --- | --- | --- |
| **C_seq** | ADR-013 rule 5's sequence evidence over the **merged** sequence, facts and notes: consumed occurrence identities, tie qualification and the tie-group hash, with every call control's **target removed** | Only when every input to the consumed notes is known: N_X and L_f; in a `family-links` chain also this page's family read; in a `recipients` chain also **every** N_Bᵢ. A note for c depends on whether any start in the whole read binds to c (B7), so one failed batch leaves every note unknown | ARS-023 rule, ADR-013 content (N4) |
| **C_out** | With A1: for each consumed start, in `seq` order: (`seq`, `id`, `outcome`). Facts only, never notes | N_X and L_f | ARS-023 |
| **C_bind** | For each consumed start, in `seq` order: (`seq`, `id`, the bound destination's **handle identity** under the shared handle contract, or `unbound`). Handle identity is what ADR-013 rule 4 already uses as a call's target, not the encoded token | In a `recipients` chain: N_X, N_F, every N_Bᵢ and L_f all succeed. In an `outcomes-only` chain every entry is `unbound`, so N_X and L_f suffice | ARS-023 |

- **Which starts are consumed (C_out's and C_bind's domain).** The starts
  of J(b) with tool `subagent` whose merged key is at or before the stored
  boundary key.
  - A fact's merged key is (time class, time, rank, `seq`) from its own
    Loom row, and facts rank before notes (ADR-013 rule 4). So the domain
    is decided by key comparison alone. It does not depend on notes,
    bindings, page sizes, or how many occurrences filled earlier pages.
    Merged paging, the count and the tie-group hash, stays C_seq's.
  - When page 1 ended inside a tie group, the comparison is still on the
    full merged key, which is unique.
  - J(b) needs X's author classes, which come from ADR-014's per-row class
    call against `coherentRow(X)` from N_X (B9 U1, need N1). No owner map,
    stored fingerprint or token content is used.
  - If N_X completes and X's lifetime differs from the chain's, that is an
    established loss (precedence 1), decided before any comparison.

**Decision table for a later page,** after precedence 1 (no established
loss). ✓ means computable and compared; — means not computable and
ignored.

| # | Reads that completed | C_seq | C_out | C_bind | Verdict |
| --- | --- | --- | --- | --- | --- |
| V1 | N_X or L_f failed | — | — | — | Interrupted |
| V2 | N_X and L_f; in a `family-links` chain the family read failed or went over the limit | — | ✓ | ✓ only in `outcomes-only` | Changed read if a ✓ component differs; otherwise interrupted |
| V3 | N_X, L_f and the family read; in a `recipients` chain some N_Bᵢ failed | — | ✓ | — | Changed read if C_out differs; otherwise interrupted |
| V4 | Every read the chain's modes need | ✓ | ✓ | ✓ | Changed read if any differs; otherwise continue |

**No false difference.** A component is computed only from inputs that
are all known. In particular, C_seq is never computed with a binding
assumed `unbound`: that would bring back a note suppressed on an earlier
page, and report a change that did not happen (B8 F6 trace).

- **Form.** Each component is `HMAC-SHA256(K_i, label ‖ canonical list)`,
  using the owner instance key, with labels `loom.prefix.seq.v1`,
  `loom.prefix.out.v1` and `loom.prefix.bind.v1`. A component that is not
  computable in an answer is recorded as such and compared with nothing.
- **No retained recipient mapping.**
  - For dispatch, the position adds only three fixed-size keyed digests to
    what ADR-013 rule 5 and rule 6 already keep (the count, the boundary
    and tie keys, X's lifetime tag and the modes). It
    keeps no list of starts, no
    recipient's ID or handle, and no (start, child) pair.
  - The digests live only in the owner-side position, in memory, and never
    leave the owner (ADR-013 rule 5). They are dropped when the chain ends
    or the instance restarts, and are never persisted, logged or sent.
  - C_bind's content is exactly the call targets that ADR-013 rule 5's
    single hash already covers today; only its separation is new. Recovering
    a mapping from it would need the owner key and a guessed mapping, which
    is no more than the owner already holds while it serves the page.
- **Without Part B**, A1's single `consumedBy` extension (A1, "Changed
  prefix") is equivalent to C_seq plus C_out, because nothing can fail
  separately.

**Coordination with ADR-013 (shared sequence inputs).**
- ADR-013 rule 4's occurrence identity keeps the target, unchanged in
  meaning.
- ARS-023 asks only that rule 5's stored hash omit the call control's
  target, which C_bind carries instead. Any target change is still a
  changed read, through C_bind.
- ADR-013 keeps its tie checks. C_seq's computability rule above is
  ARS-023's, because only Part B makes notes depend on batches (need N4).
  Nothing else in ADR-013 changes.

**Classes.**
- **Per-call uncertainty** (folded into the answer; never changes a mode):
  - no reported-child mark;
  - author or recipient class not matched at the final release;
  - non-unique key;
  - missing or rewritten part;
  - status disagreement;
  - child not in E(X);
  - pair not final, or not the exact provisional occurrence;
  - no usable control;
  - ADR-014's fingerprint read absent or failing, since ADR-014 defines that
    as unestablished.
- **Optional dispatch failure:**
  - the capability is absent;
  - the reader is unbound, unavailable or latched;
  - `dispatch-input`, `dispatch-schema`, `dispatch-error` or
    `dispatch-result` in any batch.
- **Transient failure** (no completed evidence of change):
  - a Loom snapshot, placement, Store or host read failure that does not
    establish a loss;
  - a later page's F that throws or goes over the Family A limit (ADR-013
    rule 6 treats that as interruption);
  - an optional dispatch failure on a later page.
- **Established loss:** a read that completed and established that X is no
  longer admitted, or that X's lifetime tag differs from the chain's
  (ADR-013 rule 6).
- **Completed changed read:** at least one **computable** component differs
  from the stored one.

**Precedence on a later page.** Exactly one treatment per answer, first
match wins:
1. **Established loss.**
   - The existing journal rule applies: the O3 fallback filtered by
     ADR-014 section 5, or the single unavailable answer.
   - The chain **ends**. Content from the superseded chain is cleared, never
     appended to.
   - This holds even when an optional or transient failure happened in the
     same answer. That failure is not reported.
2. **Completed changed read.** Some computable component differs. DS-004
   shows "This view changed". Superseded material is cleared, and the view
   starts fresh. A component that could not be computed is ignored.
3. **Interrupted.** Every computable component is equal, and at least one
   is not computable.
   - No page is served. Rows already shown stay; they are still admitted
     under the last completed read.
   - Retry repeats the same continuation in the same modes. There is no
     automatic restart, and nothing is spliced.
4. **Continue.** All three components are computable and equal.
5. **Per-call uncertainty** is folded into the answer.

**First page.**
- A family failure gives `no-family-links`, and therefore `outcomes-only`.
- An optional dispatch failure with family success gives `family-links`
  with `outcomes-only`: every member keeps its note, and no call links.
- A mandatory failure of X's own read follows the journal rule.

**Why this cannot loop.**
- Every page looks up all candidates of P(b); there is no page-local
  selection. So a dispatch failure that recurs deterministically also hits
  the first page of a fresh chain, which then runs `outcomes-only` and never
  calls R1–R4.
- Going over the Family A limit, if it persists, gives `no-family-links` on
  a fresh first page.
- Retry never redecides modes, and a fresh start happens only by changed
  read, established loss, or the reader starting again.

**Interleavings (normative; the set is closed).**

| # | Situation | Treatment |
| --- | --- | --- |
| F1 | Page 1: F succeeds; batch 2 of 3 gives `dispatch-error` | `family-links` + `outcomes-only`: every member has its note, no call links, and later pages issue no R1–R4 |
| F2 | Page 1 in `recipients` mode; page 2's host batch fails before any completed difference | Interrupted: page 1 rows stay; Retry runs page 2 again in `recipients` mode |
| F3 | Page 2: F reads 2,001 raw children | Interrupted, identical to F2, provided C_out and C_bind (if computable) are equal. A fresh start gives `no-family-links` |
| F4 | Page 2: placement completes and X is no longer admitted, while a batch also failed | Established loss: journal rule, chain ends, page-1 content cleared; the batch failure is not reported |
| F5 | Page 2: the snapshot completes, and an outcome consumed on page 1 changed; a batch also failed | Completed changed read via C_out: "This view changed", start fresh |
| F6 | Page 2: the snapshot completes, nothing computable differs, and a batch failed | Interrupted (as F2), not a changed read |
| F7 | Page 1: F unavailable | `no-family-links`: calls unbound, no notes, generic family unavailability; Part B never runs |
| F8 | Page 2: the Store snapshot throws | Interrupted; Retry |

**Worked proof traces for D14.**

The common page 1 is a `recipients` chain with A1 and `family-links`, at
`b = 100`. Its consumed prefix ends after these two starts:
- `s1`: seq 40, finish 60, bound to C with handle identity h(C), outcome
  `completed`;
- `s2`: seq 70, no finish in P(100), outcome `null`, unbound.

C ∈ E(X), and C's creation time sorts between `s1` and `s2`. So C's family
note would lie inside the consumed range, but page 1 **suppressed** it,
because `s1` is bound to C (B7). C_seq¹ records the range without it.

The stored digests are:
- C_out¹ = H[(40, `completed`), (70, `null`)];
- C_bind¹ = H[(40, h(C)), (70, `unbound`)];
- C_seq¹.

- **F5, a known outcome change while the binding is unknown.**
  1. `s2`'s paired finish commits at seq 110, after the boundary key, so it
     is not in the consumed range.
  2. Page 2 is read at `b = 130`. N_X, L_f and the family read complete,
     and N_B₁ gives `dispatch-error` (V3).
  3. C_seq² is not computable: whether C's note is in the range depends on
     `s1`'s binding, which is unknown.
  4. C_out² = H[(40, `completed`), (70, `completed`)], which is not C_out¹.
  5. C_bind² is not computable.
  6. Verdict: completed changed read, through C_out only.

  **D14 proof obligation:** run F5 twice, with a test double that would
  have made C_bind² equal to C_bind¹, and with one that would have made it
  differ. The verdict and the response bytes must be identical, which
  shows the verdict rests on C_out alone.
- **F6, unknown binding only.**
  1. No new facts are committed. N_X, L_f and the family read complete,
     and N_B₁ gives `dispatch-error` (V3).
  2. C_out² equals C_out¹. C_seq² and C_bind² are not computable.
  3. Verdict: interrupted.
  4. **Trap.** Computing C_seq² with `s1` assumed unbound would bring back
     C's note inside the range, so C_seq² would differ and report a change
     that did not happen. V3 forbids that.

  **Retry, two continuations:**
  - (a) N_B₁ succeeds (V4). `s1` is still bound, so C's note stays
    suppressed: C_seq², C_out² and C_bind² all equal: continue.
  - (b) Before the Retry, a conflict on C commits (E2). `s1` is unbound, so
    C_bind² = H[(40, `unbound`), (70, `unbound`)] and C's note returns into
    the range. Both C_bind² and C_seq² differ, a true change: changed read.

  **D14 proof obligation:** both continuations happen, and before Retry
  nothing shows a change. The fixture includes C's suppressed note in the
  range, and an instrumented double asserts that no C_seq digest is
  computed in V3.
- **Binding-only change with all reads complete (E1, next answer).** Page
  2 runs at `b = 130`, with e2 in P(130).
  1. C_out² equals C_out¹, because `s1`'s ADR-007 pair is intact.
  2. C_bind² has (40, `unbound`), so it differs. C's note returns, so
     C_seq² differs too.
  3. Verdict: changed read (V4).

### B9. Integration with ADR-014 (as available)

**What is available.** ADR-014 and ADR-013 on branch
`arch/adr-013-family-enumeration-e3d57090`: commit `d849614`, plus the
generation architect's uncommitted ADR-014 amendment read in workspace
`b2c076d4` on 2026-12-18. It is still the second design, amended after QA
`18e692cf` and not yet reviewed. Changes from `02ffa95` that matter here:
- tokens are stateless sealed handles (section 6), with **no owner map and
  no stored fingerprint**;
- the success field for C1 is `result.metadata.sessionID` (section 7);
- an in-memory live-mismatch set downgrades matches (section 4).
- Only ADR-014's F1 (pure core) and F2 (isolated P1 reader fixture) may
  proceed.
- F3 (capture), F5 (handles) and F6 (`recipientLifetime`) are held until that
  amendment is reviewed.

ARS-023 consumes the interface **as written there and not yet reviewed**.
It adds no identity requirement of its own: no extra mark, role, check or
evidence beyond what ADR-014 itself specifies. If review changes the
interface, Part B is re-checked against it.

ADR-014 owns the fingerprint, the key, every mark, capture at dispatch
finish, `recipientLifetime`, classification and handles. ARS-023 captures
nothing and stores nothing.

**Consumed.**

| Item | ADR-014 as available | Used by |
| --- | --- | --- |
| U1 Author marks and classification | Sections 2–4: matched, different or unestablished against a target, here `coherentRow(X)` from N_X; conflict from direct author marks and the live-mismatch set. Returns the class only | B1 conditions 6 and 9, B2 steps 6.1 and 6.4, B6.3 |
| U2 Reported-child mark (**C1 covered**) | Section 7 and ARS-024 section 8 (reported-child lookup shape): at `tool.execute.after` of a **completed** finish, `result.metadata.sessionID`, only if a string in `uid` (ARS-023 consumes no error-finish mark: B1 condition 2, H15; ADR-014 rule 1's error branch is routed as I8); written only when X and the child are both admitted in one snapshot and the child is X's non-fork child with matching creation times; one direct HMAC mark on the finish's own ledger row, `session_id` null (see "Reported-child mark" below) | B1 condition 5 |
| U3 `recipientLifetime(finishSeq, c, coherentRow(c))` | Section 7 at `433ced8`, which is **stricter** than section 4's general positional downgrade (ARS-024 section 7.3) and is not loosened by it: matched only when the mark is comparable and equal to c's current fingerprint, c's ID has no conflict, c's current generation G has g = 0 or **`sep(G)`** (ARS-024 section 7.1 at `d6bf809`; an earlier generation with an unknown fingerprint or another key fails it) at any position, and c's admitted generation is its last. `finishSeq` identifies the mark; it is not the observation time. The HMAC includes the ID | B2 step 6.5, B6.4 |
| U4 Session handles | Section 6, the shared handle contract, which is still evolving. ARS-023 relies only on the properties listed in B10, not on an encoding | B6.6, B8 (C_bind), B10 |
| U5 Route rule | Section 5: different rows are excluded; unestablished rows are shown qualified and never support a link | B1 J(b), condition 9 |
| U6 Independent family | Section 5 and ADR-013 rule 1: membership on native evidence only; a note yields only to a usable bound link; notes stay under a known replacement | B7 |
| U7 Capability `session-fingerprint-read` | Section "Advisory identity" and F2 | Release gate |

**Reported-child mark: subject, position and currency (F3b and F6).**
This states how ARS-023 consumes the mark. ADR-014 section 7 owns the
mark, and ARS-024 owns classification and currency.
- **Subject: the finish row, never the child.** The mark is the row
  (`subject = 'ledger'`, `subject_id` = the finish's own ledger `seq`,
  `role = 'reported-child'`, `kind = 'direct'`, `session_id` NULL, `basis`
  NULL, `ledger_hw` NULL). The table's primary key (`subject`,
  `subject_id`, `role`) allows one per finish. It is written in the
  finish's own savepoint, with that insert's row ID (ADR-014 rule 3.2).
- **The child appears only inside `fp`.** `fp = HMAC-SHA256(K,
  "loom.session-fp.v1" ‖ id ‖ slug ‖ time_created)` over the reported
  child (ADR-014 section 1). A stored reported-child mark that names the
  child by raw ID, in `session_id` or anywhere else, is **forbidden**
  (ADR-014 section 2, section 7 "Retention"; OC-003). The table's `CHECK`
  refuses it. No copied reported-child mark exists.
- **The mark verifies; it never supplies the recipient.** The candidate
  child ID comes only from R4's persisted report (B4). The mark is found
  by its finish's `seq`, never by a child ID. It is then compared with c's
  current fingerprint. Nothing recovers an ID from it.
- **The finish row is the subject, not the observation time.** The mark is
  a direct mark of the finish row, found by the finish's own `seq`. ARS-024
  section 7.1's exception, where a finish matched exactly to its start
  takes the start's `seq`, applies to the copied **author** mark only.
  - The child was observed during the call, and the capture read happens
    before the finish row is written (ADR-014 rule 3.2, "Timing"). So
    `finishSeq` bounds the observation from above. It never shows which of
    two indistinguishable lifetimes was observed.
  - **No position test decides the class.** ARS-024 section 7.3's
    positional downgrade is a general rule for other items. It never turns
    a reported-child case into matched (ADR-014 section 7 at `433ced8`).
- **Classification: ADR-014 section 7, all conditions.** It returns
  matched only when all of these hold:
  1. the mark is comparable to, and equal with, c's current fingerprint;
  2. c's direct history is established, with no conflict (ADR-014 section
     4);
  3. c's current generation G has g = 0, or **`sep(G)`** holds (ARS-024
     section 7.1 at `d6bf809`, ADR-014 section 7): G's fingerprint is
     known, and **every** earlier generation of c's ID has a known
     fingerprint under G's key that differs from G's.
     - An earlier generation whose fingerprint is unknown, or under
       another key, is **incomparable**. It might have been observed and
       written a mark equal to G's, so `sep(G)` fails.
     - When g ≥ 1 and `sep(G)` fails, no case is matched, at any position:
       a comparable equal mark is unestablished, and a comparable unequal
       mark is different;
  4. c's admitted generation is its ID's last generation;
  5. c's admission is this answer's own issuance (next bullet).

  Otherwise it is unestablished, or different for a comparable unequal
  mark. A genuine later report of the current lifetime is also
  unestablished while `sep(G)` fails, because marks cannot tell the
  lifetimes apart. This holds until restart, when the registry is
  empty and matches stay qualified (ADR-014 section 4).
- **Against what: exactly this answer's issuance.** c's current
  fingerprint and generation come from the fresh admission that this
  answer's own `issue` produced when it admitted c into E(X). That is the
  issuance whose handle the binding uses (ARS-024 section 9). An admission
  with the same ID, generation or handle value that came from **another
  read, another answer or another registry** is not this issuance. It
  never classifies as matched. c's direct history is read in L_f's Store
  snapshot.
- **Family-only fallback.** Whenever the class is not matched, the call is
  unbound and c keeps its family note and navigation (B6, B7; ADR-013
  rule 1). Nothing else is withheld.
- **Currency is rechecked separately at release** (ARS-024 section 9).
  Classification does not replace it.
  - X: `current(hX)`, otherwise established loss (V19).
  - c: `current(hc)` for the bound handle and every family note's handle,
    otherwise the answer is not released (V20): unavailable on a first
    page, interrupted on a later page, and never a note for the superseded
    generation.
  - Both: the caller loss wins (V36g).

**Interface needs (handed back to General).** ARS-023 needs these from
the generation owner, ADR-007 and ADR-013. It never needs a fingerprint,
key, tag or owner-map entry.
- **N1. A per-row author-class call inside L_f.** For a ledger row of X
  and X admitted in N_X, return only matched, different or unestablished,
  under L_f's conflict and live-mismatch state. Section 4 defines the
  class; the call shape, and that it may run over every row B2 step 6.1
  names, need confirming. Without N1, Part B cannot form J(b).
- **N2. Pairing over J(b).** With fingerprints in use, ADR-007's condition
  7 counts over J(b) (Fact(b) without different rows), so that A1's
  outcome and Part B agree (B1). Owners: ADR-007 at integration, and the
  generation owner for section 5's "never combined".
- **N3. Handle identity.** Within one owner instance, the same lifetime
  gives an equal, comparable handle identity between detected changes.
  Section 6 (deterministic sealed plaintext) states this; C_bind relies
  only on it, and the ARS-022 amendment A1 owns the wire field.
- **N4. ADR-013 rule 5 and rule 6 consumer notes** (B8): the C_seq
  computability rule and the split of the target into C_bind.

**No progress capture (C2).** ADR-014 section 7.3 rejects it, and no grant
covers it. A failed call never binds (amendment 5, B1 condition 2), so
progress could not help in any case.

**Earlier items.** At `02ffa95`, ADR-014 section 7 resolves I1, I2, I3 and
I5 and accepts I4 as its L2. One stale citation remains, I6: ADR-014 section
7 cites "ARS-023 H8" for a fork having `parent_id` null. That fact is H11
here. It is routed to the generation architect and is not a blocker.

**I8, settled by ADR-014 at `e6be130`.** Rule 1's former error branch
(`error.metadata.sessionID`) had no source in the inspected stock package
sources of either pinned version (H15), and ARS-023 consumes no
error-finish mark (amendment 5), so such a mark would keep a fingerprint
that nothing may use (OC-003). ADR-014 section 7 rule 1 now reads only a
completed finish's `result.metadata.sessionID`; an `error` finish has no
lookup key and no mark. Its confirmation carries S-C1 for that field and
S-C1e. ARS-023's guarantee still does not depend on the writer: B1
condition 2 refuses an error finish whatever is stored.

**Proceeds now without ADR-014.**
- A0 and A1.
- The Part B fixtures that need no mark: D3–D9, D11–D13, D17 and D18,
  plus D14's fault and mode cases that need no binding (F1, F3, F7, F8).

A test double of U1–U4 may support development of the other fixtures. It
never counts as release evidence.

**Constraints.**
- ARS-023 never receives a fingerprint, key, slug, creation time or tag.
- No raw identifier appears in a response, log, warning, URL, browser
  state, derived report or the wire.
- Equality is never presented as proof of uniqueness.
- A reported recipient is never family evidence and never counted.

**Release dependency.** ADR-014's own review outcome and its own
confirmation for sections 6 and 7, including its stock proof S-C1, scoped
by amendment 5: the success field at Loom's shipped hook, and S-C1e for
failures (Part B stock proof). ARS-023 names no further identity evidence.

### B10. Wire

```text
dispatch: null | { outcome: "completed" | "error" | null,
                   reported_recipient: null | { handle, title } }
```

- Non-null `reported_recipient` appears only on a start bound under B6.
  - `handle` is a Session handle under the **shared handle contract**
    (ADR-014 section 6), which is still evolving. ARS-023 relies only on
    these properties of it:
    - it is opaque and owner-bound, and fits the ARS-022 handle field, so
      this key adds no new wire shape;
    - it is issued only for a destination lifetime with a tag, and never
      resolves to another lifetime;
    - it has a **handle identity**, comparable within one owner instance,
      which ADR-013 rule 4 uses as a call's target and C_bind digests (B8).
  - The encoding, length and derivation belong to the shared contract. If
    it changes, B10 follows it, provided those properties still hold.
  - `title` follows ARS-022.
- `dispatch` exists only with A1, and Part B ships only with A1. With A0
  alone the key is absent, and the
  response bytes are unchanged.
- No reason, count, mode, slug or fingerprint.
- Journal route only; the entry-detail route has no `dispatch` key.
- The page labels the control **Reported recipient**, with DS-004's
  best-effort description beside every control.

## Coverage

| Situation | Outcome |
| --- | --- |
| New completed call; final pair in P(b) with exact provisional identity and status; author classes of s and e matched at the final release; reported-child mark; one part, strict JSON, status agrees, names non-fork child c of X; c ∈ E(X) independently; `recipientLifetime` matched at the final release; usable handle and title | Bound on the start |
| The key's one part is not text, not strict JSON (malformed, JSON5, too deep), or BLOB | That call unbound; every other call in the batch unaffected (B4, DEF-1) |
| Returned ID longer than 200 code units or containing U+0000 | That call unbound (B4 per-call acceptance) |
| Loom key or returned ID not exact: a lone surrogate, U+FFFD, or invalid UTF-8 decoded with U+FFFD | That call unbound; never sent to R4 when it is a key; the rest of the batch unaffected (B4 "Exact text across the binding") |
| Second finish with the same key committed after `b` (B2 E1) | No effect in this answer; unbound in the next, which is a changed read if the link was consumed |
| Later evidence: conflict or known replacement on c (E2) | Every start bound to that lifetime of c is unbound |
| Later evidence weakening X's author class (E3) | The affected calls are unbound |
| Unrelated fact after `b` (E4) | No effect; the chain continues |
| Host result whose identity or status differs from the final pair | Unbound |
| Two new calls name c | Two bound starts |
| Legacy finish, or finish captured without a bound fingerprint reader (no mark) | Unbound; family navigation per ADR-013 |
| Start or finish author class unestablished | Presented by Part A under the journal's attribution rule; not a candidate |
| Start or finish author class different | Excluded from X (ADR-014 section 5) |
| Hook after Loom's rewrote the report | `different`; unbound |
| Hook before Loom's rewrote it to another eligible child of X | Bound to that child (reported limit) |
| Child recreated with a different slug or creation time | `different`; unbound; the replacement's note per ADR-013 |
| Child recreated with identical ID, slug and creation time | Matched residual (ADR-014 L1); qualified |
| Child replaced between selection and the finish hook | Mark describes the replacement (ADR-014 L4); residual |
| Failed call, any kind, even with a reported-child mark | Not a candidate (B1 condition 2); unbound; family navigation. The inspected stock sources of either pin produce no string `error.metadata.sessionID` (H15) |
| Failed call after progress | Persisted progress `sessionID`, no mark, unbound (C2 rejected) |
| Pre-progress refusal (both pins; the depth limit on 2.5.1 only) | Paired `error` finish; unbound; no child |
| Depth limit on 2.6.1 (hidden tool, H16) | Start without finish: no candidate, A1 outcome `null`, no mark; no child |
| Start without finish; unpaired; other observer epoch | No candidate; A1 outcome `null` |
| Finish without start | No dispatch; shown as a finish |
| Loom key or part key not unique in P(b) | Unbound (`NULL` in-engine for the part key) |
| Names X, X's parent, X's sibling, a grandchild, a fork or an unrelated Session | Unbound |
| Child ineligible (any ADR-013 or Family A reason) | Unbound; indistinguishable from a missing part |
| X has a known replacement | Notes stay on native evidence with the attribution qualification; links per B6 |
| Fingerprint read capability absent or failing | Every call unestablished; unbound; not a source failure |
| First page: family failure or over the limit | `no-family-links`: no notes, no links; Part B never runs (F7) |
| First page: optional dispatch failure, family success | `family-links` + `outcomes-only`: all notes, no links (F1) |
| Later page: transient failure, F over the limit, or optional dispatch failure | Interrupted; rows already shown stay; Retry in the same modes (F2, F3, F6, F8) |
| Established loss of X, also with any other failure | Journal rule; chain ends; superseded content cleared (F4) |
| Completed changed read, also with an optional failure | "This view changed"; start fresh (F5) |
| ADR-011 latch in a batch | Reader latched for every route |

## Compatibility

- **Qualification gates (unchanged in kind).**
  - The `dashboard-dispatch-recipient` capability may be listed in an
    unreleased, non-activated qualification candidate solely to run the stock
    proof.
  - A release lists it for a build only with all of these:
    - that build's passed D, S and S-D record IDs;
    - `session-fingerprint-read` listed for the same build;
    - ADR-014's amendment reviewed and its own confirmation for sections 6
      and 7 passed (B9 "Release dependency").
- **Part A.** A0 needs no capability, wire change or new read. A1 needs
  no capability and adds no native dispatch lookup.
- **Versions.** H1–H14 are re-read for any new version. A change returns to
  the architect.
- **Drift.** R1–R3 refuse it.
- **Wire.** A1 and B10 share the `dispatch` key. Owner and page ship
  together. The shared handle contract keeps the ARS-022 handle field
  (B10).
- **Rollback.** Removing the capability gives Part A. ADR-014's marks are
  unaffected, and their retention is ADR-014's.

## Security

**Trust.** Same-account plugins are trusted with the native store. A hook
running before Loom's can redirect the report to another child of X. The
label limits the claim.

**Crossing into Loom at answer time (ARS-023).** Integers and, for unique
keys only, the ID of an existing non-fork child of X, in memory only.

**At finish.** Nothing from ARS-023. ADR-014 section 7 alone reads and
marks.

**Stored by ARS-023.** Nothing. ADR-014 stores only its OC-003 marks.

**Not exposed.** Raw slug, fingerprint, key or recipient ID beyond the
issued handle: not in responses, logs, URLs, browser state or derived
reports.

**No new grant.** A match, a restart or recovery never grants a read or
share of source content (OC-003). A bound link gives only the navigation
that ADR-013 already permits for that child.

**Oracle.** An ineligible child behaves like a missing part at the wire
and in every Loom output. Raw R4 rows differ (`part_rows` 1 versus 0); they
stay inside the reader and are never exposed (D9).

**Malformed parts.** A part's content can no longer fail a batch, so one
hostile or corrupt part cannot suppress other calls' links (B4).

## Conformance verification

These are obligations; none has run.

**Part A.** A2, P1–P8.

### Part B fixtures

**Setup.**
- Real SQLite under Bun 1.4.4 and SQLite 3.53.4, following the ADR-011 W7
  rules.
- DDL taken verbatim per profile, with synthetic rows: the `session_part`
  statements of `20261029002625_session_part` and the search triggers, as
  read in B3 "Host layout". It is a rowid table in both profiles.
- ADR-014's marks and `recipientLifetime` (its F1 to F3 and F6, held until
  its amendment is reviewed), or a test double conforming to B9 U1–U4 until
  they exist. A double never counts as release
  evidence.
- Run per profile.

- **D1 exact:** two marked completed calls to `ses_C` give two bound starts
  and no note.
- **D2 legacy and failures:**
  - an unmarked finish naming `ses_C` is unbound, with navigation per
    ADR-013;
  - a failure after progress with a persisted report and no mark is
    unbound;
  - a 2.5.1-shaped depth refusal (a paired `error` finish) is unbound,
    with A1 `error`;
  - a 2.6.1-shaped depth call (a start, no finish, H16) is unbound, with
    A1 `null` and no mark;
  - a synthetic `error` finish that carries author marks and a
    reported-child mark equal to c, with every other condition holding,
    is not a candidate, reaches no R4 batch, and is unbound; c keeps its
    note and A1 shows `error` (amendment 5);
  - a failure after progress has no mark and is unbound.
- **D3 status:** a status disagreement is unbound.
- **D4 missing:** a part deleted or a caller deleted is unbound.
- **D5 uniqueness:** two part rows give raw `recipient` `NULL`; two Loom
  starts or finishes are unbound. Uniqueness before validity: one valid and
  one malformed part with the same key give `part_rows = 2` and `NULL`;
  two malformed parts likewise, with no error.
- **D6 shape and strict JSON (DEF-1, AMB-5):**
  - name, `$.id` and `type` mismatches are unbound;
  - for each malformed form in fixture `a74473d` (empty text, unterminated
    object, truncated member, unterminated array, bare word, trailing
    garbage, non-JSONB BLOB, truncated copy of a valid part), in a batch
    with a valid control key: R4 **does not throw**, the malformed key
    gives `part_rows = 1` and `NULL`, and the control still binds;
  - JSON5 forms (single quotes, unquoted keys, comments, trailing commas)
    give `NULL`, even where every path would match;
  - nesting deeper than SQLite's JSON limit gives `NULL`, with no error;
  - an otherwise valid JSONB BLOB gives `NULL`;
  - the earlier 2,000,000-character and 500-deep valid parts still bind;
  - **raw U+0000 in stored TEXT** (concern `a413586d`), each in a batch
    [control, bad] on both profiles, asserting [C1, `NULL`] with no error:
    - (a) `JSON.stringify(validReport(C1)) + "\u0000junk"` stored as TEXT,
      so that `length(data)` is less than `length(CAST(data AS BLOB))` and
      `json_valid(data, 1) = 1` (assert both as preconditions);
    - (b) a valid report whose `$.id` string value is written with a raw
      U+0000 byte inside it;
    - (c) a raw U+0000 as the first byte of `data`;
  - **escaped `\u0000`** (the separate case): a report whose `$.id` is
    `"c\u0000"` (escaped) gives `NULL`, because it cannot equal an exact
    key; and one whose `sessionID` is `"ses_C1\u0000x"` (escaped) gives
    `NULL`, with a hostile `session_v2` row of that ID under X present;
  - a `session_v2` child of X whose ID holds a raw U+0000 byte, named by an
    otherwise valid part: `NULL` in-engine (the recipient guard), and the
    control in the same batch still binds.
- **D7 canary:**
  - non-text, non-ID and non-child `sessionID` values;
  - canaries in input, content, error and output;
  - assert unbound, and the canary absent from raw results (prepare-site
    probe), the store, logs and responses.
- **D8 relation:**
  - X, X's parent, X's sibling, grandchild, fork copy: `NULL`;
  - another eligible child of X whose ID the finish's mark was taken of
    (hook before Loom's): bound;
  - a persisted report rewritten after Loom's hook: `different`, unbound.
- **D9 equivalence (K1), at the wire (AMB-3):** each ineligibility gives
  response bytes identical, after handle mapping, to a missing part. Raw R4
  rows are expected to differ (`part_rows` 1 versus 0). The fixture asserts
  the raw difference, and that `part_rows` reaches no output, log or
  response.
- **D10 recreation:**
  - different slug or creation time: unbound;
  - identical ID, slug and creation time: bound, with the qualification
    present (ADR-014 L1);
  - the replacement's navigation follows ADR-013.
- **D11 guards and virtual tables:**
  - schema changes give `dispatch-schema` with no part row read;
  - R1–R3 compare rows in their `ORDER BY` order (AMB-4); R3's rows
    arrive as `fork_session_id`, then `parent_id`;
  - lower-case `text` and `integer` host DDL passes R1 and R3;
  - the search triggers on `session_part` exist in the fixture DDL and
    never fire;
  - `trusted_schema = 0`;
  - Bun's tracked statements reach zero before close;
  - dense comparison (concern `77fdb4c8`): a test double returns R1's rows
    with index 0 deleted and the length kept (a sparse array), and
    separately with an extra row and with a non-array row. Each gives
    `dispatch-schema`, and R4 is never prepared.
- **D12 errors:** `dispatch-error` and `dispatch-result` do not latch and do
  not bind. In addition:
  - a `dispatch-error` is produced only by injected engine or source faults
    (for example an interrupt or an I/O error), never by part content;
  - per-call acceptance (AMB-4): a `session_v2` child of X whose ID has 201
    code units, named by an otherwise valid part, gives that call unbound
    and leaves the rest of the batch bound; it is not `dispatch-result`;
  - a child ID with a **raw** U+0000 never leaves raw R4: the B4 recipient
    guard gives `NULL` in-engine (D6). Loom's per-call U+0000 rule is
    defence in depth and is asserted only with a reader double that
    returns such an ID: that call is unbound, the rest of the batch is
    bound, and it is not `dispatch-result`;
  - a structural violation injected through a test double of the reader
    (a missing `i`, a non-integer `part_rows`) is `dispatch-result`;
  - a sparse R4 row array (an index deleted, length kept), and a row array
    with a hole in one row, are `dispatch-result`, and nothing binds.
- **D13 latch and release:**
  - an injected close throw gives **Catalog unavailable** next;
  - **release after close:** a batch whose acceptance succeeded, followed by
    an injected finalize, rollback or close throw, or a changed lock row,
    has every provisional result discarded: nothing binds, no E(X) test or
    handle uses them, and the outcome is the latch, not `dispatch-result`;
  - the same batch with a clean close releases exactly the accepted
    results.
- **D14 chain modes and precedence:** run B8 F1 to F8 exactly as tabled,
  and B8 decision-table rows V1 to V3 (one injected failure each) and V4
  (none),
  each from a fresh chain with injected faults, and assert the tabled
  treatment. In addition:
  - F1: page 2 and later issue no R1–R4;
  - F2 and F8: Retry returns byte-identical rows; nothing restarts
    automatically;
  - F3: a fresh start after F3 gives `no-family-links` on page 1;
  - F4: no row of the ended chain remains on screen state, and the batch
    failure is not reported;
  - F5 and F6: run B8's worked proof traces exactly, including both F5
    test doubles (verdict and bytes identical, so the verdict rests on
    C_out alone) and both F6 Retry continuations;
  - E1 next answer: a binding-only change with all reads complete is a
    changed read through C_bind, with C_out equal;
  - the owner-side position holds no start list, no recipient's ID or
    handle, and no (start, child) pair; beyond ADR-013's own fields it
    holds only the three digests;
  - loop check: a deterministic `dispatch-error` on every batch gives
    page 1 `outcomes-only`, and that chain reaches its last page;
  - batches completing out of order give the same ordered sequence;
  - Back returns to the exact start.
- **D15 notes:**
  - a member with no usable control keeps whatever ADR-013 gives it;
  - `unestablished` never suppresses a note;
  - dispatch never creates a note.
- **D16 frozen population and final-only classification:** run B2's
  worked traces W1 and W2, then E1 to E6 exactly as tabled. Assert that no
  class is computed before L_f (an instrumented double of ADR-014's
  classifier records every call with its snapshot). Commit the "between" step after the base snapshot and
  before the final release, and read the next answer with `b = 130`. Assert
  both columns. In addition:
  - E1: the row at seq 105 appears in neither the occurrences nor the
    uniqueness count of this answer;
  - E2: two starts bound to C at seq 40 and 70 are both unbound;
  - E5 variant: a host result stored for (s 40, e 60, `completed`) is not
    applied to a final pair whose finish row or status differs;
  - in every case, notes, order, page window and hash are computed after
    the bindings, in the same synchronous turn;
  - E6: the (40, 60) lookup happens and its result is discarded at the
    release.
- **D16a eligible population (B1 Y1–Y7):** run each row of B1's example
  table as tabled, with the extra row committed at `seq ≤ b` (Y7: the
  conflicting mark after the base). Assert, for each:
  - the base selection is the same in every row (row-local only), and no
    native read happens before it;
  - the final verdict, and that a row outside J(b) is not shown;
  - Y2 to Y4: the hidden row changes no count and no response byte,
    compared with Y1;
  - Y5 and Y6: the eligible duplicate rejects the key;
  - Y7: J(b) is unchanged and only condition 9 fails.
- **D17 query plan (fixture only; AMB-1, AMB-2):** on the verified host
  layout, a rowid table with the verbatim DDL of both profiles, before and
  after `ANALYZE`:
  - `g`: `SEARCH p USING INDEX session_part_session_message_idx
    (session_id=? AND message_id=?)`, not covering;
  - `u`: an equality search on the full key, through either
    `session_part_session_message_idx (session_id=? AND message_id=? AND
    ordinal=?)` or the primary key's automatic index (`message_id=? AND
    ordinal=?`). Both are accepted, because each is a single-row probe;
  - `recipient`: an equality search on `session_v2.id`;
  - no `SCAN` of `p`, `q`, `s`, `session_part` or `session_v2`.

  `WITHOUT ROWID` runs are rehearsals and not evidence, because neither
  profile uses that layout. This is a fixture observation, not proof of
  stock cost.
- **D18 effects and static:**
  - ADR-011 fixture effect checks;
  - one prepare site per statement;
  - the allowlist lists R1–R4;
  - no `json_each`;
  - no `data` paths beyond the four;
  - the columns read by R4 are exactly B4's exhaustive list, including
    `ordinal`; no `slug` or `time_created` in any ARS-023 statement;
  - the only whole-value functions on `data` are `typeof`, the byte test
    `instr(CAST(q.data AS BLOB), x'00')` and `json_valid(…, 1)`, in that
    nesting order; every `json_type` and `json_extract` sits inside B4's
    innermost `CASE`;
  - the production R1–R4 text equals B3 and B4 byte for byte;
  - closed wire;
  - ARS-023 code writes nothing to the Store.
- **D19 author marks:**
  - a start or finish with an unestablished author mark is not a
    candidate, and Part A presents it under the journal's attribution
    rule;
  - a different author mark excludes the row;
  - a finish with no matched start has no author mark and never binds.
- **D20 restart and stale:**
  - a marked call still binds after a Loom and host restart, with a new
    handle;
  - an unmarked older call stays unbound with family navigation;
  - a `different` result established between two pages is not undone by a
    slower response for the earlier page.
- **D21 detected replacement:**
  - with equal slug and creation time, a conflict on c's ID gives
    `unestablished`, and the call is unbound;
  - a delayed response after the detected replacement does not bind.
- **D22 OC-003 channels:** every response,
  log, URL, browser state and derived report is scanned. None holds a slug,
  fingerprint, key or recipient ID beyond the issued handle.
- **D23 not family evidence:** a binding changes no E(X), note eligibility,
  B1 or BR-012 figure.
- **D24 handle after mismatch:** issue a bound control, replace the child,
  then follow the earlier control. Handle resolution (ADR-014 section 6)
  does not open the replacement.
- **D25 no progress capture:** static and fixture checks find no
  subscription to `session.tool.progress`, and no held progress value, in
  ARS-023 code (C2 is rejected).
- **D27 reported-child mark, writer and consumer (F3b, F6; B9
  "Reported-child mark"):** method-neutral, on synthetic Stores only.
  - **Writer.**
    - W1: success finish, `result.metadata.sessionID` = c, X and c
      admitted in one snapshot, c is X's non-fork child: exactly one row
      ('ledger', finish `seq`, 'reported-child', 'direct', `session_id`
      NULL, `basis` NULL, `ledger_hw` NULL). Its `fp` equals
      `HMAC-SHA256(K, "loom.session-fp.v1" ‖ c ‖ slug ‖ time_created)`, and
      its `subject_id` is the finish insert's own row ID.
    - W2: an `error` finish gives no mark and is still written (amendment
      5). This is ADR-014 section 7 rule 1 at `e6be130` (I8): an error
      finish has no lookup key, whatever its metadata. R11 still holds for
      any mark stored by another writer.
    - W3: no mark, and the finish still written, for each of: a non-string
      value; an ID outside `uid`; not X's child; a fork; a parent time
      mismatch; a child time mismatch; the child not admitted; a lookup
      exception; a parity disagreement; K off; the capability absent; an
      ADR-011 latch.
    - W4: a failing mark insert rolls back its nested savepoint, and the
      finish is kept.
    - W5: a direct insert of a reported-child row with a non-null
      `session_id`, a `kind` of `copied`, or a non-null `basis` is refused
      by the table. A second reported-child row for the same finish is
      refused by the primary key.
    - W6: a canary child ID appears in no mark row and in no new column
      after capture. The pre-existing `result_digest` is a hash and is not
      compared.
    - W7: no subscription to `session.tool.progress` (C2).
  - **Consumer.** Start at `seq` 40 and finish at 60, matched exactly;
    every other binding condition holds. Separability is ARS-024 section
    7.1's `sep(G)` at `d6bf809`.
    - R1 (first generation, positive): c has one live generation, g = 0,
      and the mark equals c's current fingerprint: **matched**, and the
      start binds.
    - R2 (separable, positive): c has generations A, then B. Both
      fingerprints are known under one key and differ, so `sep(B)` holds.
      A mark of B gives **matched**. A mark of A gives **different**.
    - R3 (`sep` fails by equality; the critic's trace): `s` at 40 observes
      A. The registry then records A, B, A′, with A′'s fingerprint equal
      to A's,
      and `openHw` of A′ = 50. The finish commits at 60, with a mark equal
      to A′'s, and so also to A's, fingerprint: **unestablished**.
      - Run the finish at 45, 50 and 60, that is before, at and after
        `openHw`. All three give unestablished.
      - The same holds when the capture genuinely observed A′.
      - This catches a consumer that applies ARS-024 section 7.3's
        positional rule, which would match at 60.
      - In each case `s` is unbound, and c keeps its family note.
    - R3a (incomparable earlier generation, unknown fingerprint): c has
      generations A, then B (current). A has no fingerprint, for example
      because its slug had no UTF-8 form. B's is known. A mark equal to B
      gives **unestablished**, and an unequal comparable mark gives
      **different**. Run the finish at 45, 50 and 60, with B's `openHw` =
      50; the class is the same at all three.
    - R3b (incomparable earlier generation, another key): as R3a, but A's
      fingerprint is known under another `key_id`. Same results.
    - R3c (one incomparable among several): A and B are known, under G's
      key and different from G's, but a third earlier generation is
      incomparable. **unestablished** for an equal mark. This catches a
      consumer that checks only the immediately preceding generation, or
      only equality.
    - R4: a child admission that is not its ID's last generation gives no
      match.
    - R5: c's direct history unestablished (two marks with one `seq`), or a
      conflict on c's ID, gives **unestablished** for an equal mark.
    - R6: the persisted report names c′, whose mark was taken of c (a
      rewrite after Loom's hook), gives **different**.
    - R7 (exact issuance): give the consumer a child admission with the
      same ID, generation and handle value as this answer's issuance, but
      produced by another read, another answer or a second registry. It
      never gives matched: unestablished, or a refusal of the input. `s`
      is unbound, and c keeps its family note.
    - R8: a mark under another `key_id` gives **unestablished**.
    - R9: c superseded after the family read, before release: the answer
      is not released, with no link and no note for the superseded
      generation. X superseded: established loss. Both: the caller loss
      wins.
    - R10 (static): the consumer reads the reported-child mark only by
      (`subject`, `subject_id` = finish `seq`, `role`), never by a child ID,
      and no position comparison feeds `recipientLifetime`.
    - R11 (failed call): R1's setup with the finish's status `error`. It
      is not a candidate, `recipientLifetime` is not called, and `s` is
      unbound; c keeps its note.
- **D26 exact text across the binding (B4):**
  - two Loom keys that differ only in a lone surrogate (`"c\ud800"`,
    `"c\udbff"`), and one containing U+FFFD (`"c\ufffd"`), with a host
    part keyed `"c\ufffd"`: none is a candidate, none reaches R4, all are
    unbound, and an exact control key in the same answer still binds;
  - the binder, given any of those keys directly, returns `dispatch-input`
    with no statement prepared and nothing bound; it does not latch;
  - a part whose `data` has `"id":"c\ud800"` as an escape, with an exact
    Loom key: unbound, with no error;
  - a `session_v2` child of X whose ID is stored as invalid UTF-8 (a
    fixture row written as a cast BLOB), named by an otherwise valid part:
    the returned ID contains U+FFFD, so that call is unbound and the rest of
    the batch is bound (not `dispatch-result`);
  - exact non-ASCII keys and IDs round-trip and bind: `"c_é"`, and an
    astral `"c_\u{1F600}"`;
  - the oracle of the differential run applies the same exact rule on both
    sides.

### Fixture handoff for `a74473d` (sixth revision)

The synthetic fixture at `a74473d` (branch
`test/ars023-r1-r4-synthetic-d-e3d57090`, workspace `538e044b`) transcribed
the third revision. To become evidence for this revision it changes as
follows. It stays test-only, with no native or live database.
1. **Statements.** Replace R1–R3 and R4 with B3 and B4 of this revision,
   byte for byte. That covers the ordered guards, the `u` CTE, and the
   final `recipient` subquery.
2. **DEF-1 becomes a pass.** Each "DEFECT DEF-1" characterization becomes
   a D6 assertion: no throw, `part_rows = 1`, `recipient` `NULL` for the
   malformed key, and the control still bound in the same batch.
   - The "DEF-1 scope" case keeps its duplicates: two malformed parts with
     one key give `part_rows = 2` and `NULL`.
   - Add one valid and one malformed part with the same key: `part_rows =
     2` and `NULL` (uniqueness before validity, D5).
3. **AMB-5 becomes a pass.** JSON5 parts give `NULL` (D6).
4. **AMB-4.**
   - R3 asserts ordered rows (D11).
   - Raw R4 returns an over-long child ID unchanged. The per-call
     rejection is Loom's, after close, so it is asserted on the reader's
     output, not in raw SQLite (D12).
   - Raw R4 never returns a child ID with a raw U+0000: the recipient
     guard `instr(CAST(s.id AS BLOB), x'00') = 0` gives `NULL` in-engine
     (B4 "Recipient guard", amendment 2, D6). Loom's per-call U+0000 rule
     is asserted only with a reader double (D12).
5. **AMB-3 stays a characterization.** Raw `part_rows` differs, and D9's
   wire equivalence stays an integration case.
6. **AMB-1 and AMB-2.**
   - Use the verbatim rowid DDL as the evidence layout. `WITHOUT ROWID` runs
     are rehearsals.
   - Assert D17's plan lines. Retire the expectation that `r` uses the
     primary key.
   - Keep the observation that `call_id` is in no index, as B4 "Cost" now
     states.
7. **Differential oracle.**
   - The oracle uses strict parsing (`JSON.parse` on text only), with
     BLOB, JSON5 and over-deep input giving `NULL`.
   - Duplicate member names at one of the four paths are outside the
     comparison. The host writes `JSON.stringify` output, which has none,
     and `JSON.parse` keeps the last value. SQLite's behaviour for them is
     pinned separately as a characterization.
8. **Mutations that must be killed**, in addition to the existing 15:
   - drop the `typeof` guard;
   - use flag 6 instead of 1;
   - move any `json_type` or `json_extract` out of the innermost `CASE`;
   - filter `g` by `json_valid`;
   - drop `ORDER BY` from R3.
9. **Still deferred.** The todo cases stay deferred, except that D12's
   "DEF-1 decides" note is settled: part content is never a source failure.

### Component handoff for `9fc39336` (exact text)

The private component at `9fc39336` (branch
`impl/dispatch-recipient-lookup-component-e3d57090`, workspace `63da7529`)
follows the seventh revision. For the exact rule it changes only as
follows. It stays private and unconnected, with no native or live database.
1. `usableId` (`src/dispatch-recipient-lookup.ts:118–119`) becomes B4's
   exact rule: add well-formedness and no U+FFFD. It already applies to
   the keys, `?1` and the returned ID.
2. `bindingsOf` keeps refusing as `dispatch-input`. The per-call recipient
   rule in `accept` keeps giving `null`, not `dispatch-result`.
3. The "OPEN QUESTION" characterization
   (`tests/dispatch-recipient-lookup-native.test.ts:467–474`) becomes a
   D26 pass assertion: both keys refuse, and nothing binds.
4. The differential oracle's `usable` uses the same rule.
5. Mutations that must be killed: drop the well-formed check; drop the
   U+FFFD check; apply either only to keys or only to the recipient.

The B1 per-key exclusion itself belongs to the integration, outside the
component. Until then, `dispatch-input` is the component's only defence.

**Amendment 2 (raw U+0000, dense rows, release).**
6. **SQL.** Replace R4 with B4 of amendment 2, byte for byte: the
   `instr(CAST(q.data AS BLOB), x'00') = 0` guard between `typeof` and
   `json_valid`, and the recipient guard on `s.id`. Update the pinned
   SHA-256 of the production text and the allowlist entry. R1–R3 are
   unchanged.
7. **Dense comparison.** `sameRows` (`src/dispatch-recipient-lookup.ts:141–143`)
   and `accept` check every required index explicitly, as B4 "Dense
   comparison" states, instead of `every`.
8. **Provisional results.** `accept` (`:195`) may keep running inside the
   snapshot, but its output is provisional. The component returns it
   marked as such, or releases it only after its own `finalize` and the
   shared close report no latch. With a `finalize` throw it already returns
   `lifecycle-failure` with `latch: true` and no rows; keep that.
9. **Fixtures** (D6, D11, D12, D13 above), exactly:
   - D6 (a)–(c), the two escaped-`\u0000` cases and the raw-U+0000
     `session_v2.id` case, each as [control, bad] → [C1, `NULL`] on both
     profiles, with (a)'s `length` and `json_valid` preconditions asserted;
   - D11 sparse, extra-row and non-array R1 doubles → `dispatch-schema`,
     R4 never prepared;
   - D12 sparse R4 rows → `dispatch-result`;
   - D13 accepted-then-latched → nothing released; clean close → exactly
     the accepted results;
   - the existing reviewer reproduction `[valid, bad] → [ses_C1, ses_C1]`
     becomes a pass asserting `[ses_C1, null]`.
10. **Mutations that must be killed:** drop the U+0000 guard; move it after
    `json_valid`; apply it to the text instead of the BLOB cast (for
    example `instr(q.data, char(0))`); drop the recipient guard; revert
    `sameRows` to `every`; release before close.

### Part B stock proof (reviewer; builds `68a16c6e…` and `25c545e4…`)

**Setup.**
- Isolated and synthetic: driver S, `--standalone`, a disposable data
  directory, canaries, no credentials and no external requests.
- Launch form P1, so the fingerprint reader is bound.
- The qualification candidate lists `dashboard-dispatch-recipient` and
  `session-fingerprint-read`, and includes ADR-014's capture.
- The reviewer may read only the disposable database, read-only, as an
  oracle.

- **S1 keys and marks.** Each genuine call's Loom pair key matches one part.
  Each completed call has a reported-child mark. Cover:
  - a new child;
  - a follow-up;
  - a follow-up to a running child;
  - a prompt failure after progress through H17's non-default Code Mode
    sequence, recorded as non-default, in a disposable proof only: the
    persisted part's `state.metadata.sessionID` names the child, Loom's
    after-hook flag is false, the finish is paired with status `error`,
    there is no mark, and the call is unbound (amendment 5);
  - a depth call: on 2.5.1 a paired `error` finish with no mark; on 2.6.1
    a start with no finish and no mark (H16). Neither is fabricated;
  - an abort: record whether a Loom finish exists;
  - Code Mode in the same message.
- **S-C1e failed calls (amendment 5), per build, at Loom's shipped
  hook.** This is the honest replacement for a positive error proof,
  which the inspected stock sources of either pin do not produce (H15).
  It is **qualification** evidence for the candidate build only. It
  satisfies none of the release conditions by itself (ADR-012 section 6). It needs no fabricated metadata,
  no progress subscription and no source beyond the existing after-hook
  event.
  - **Static check of each binary, recorded as found.** For each reviewed
    binary, by its SHA-256, the reviewer checks whether the embedded
    subagent tool has a failure constructor with `metadata`, and whether
    the error path or the bundled after-hooks add any (H15's items). The
    result is recorded for that binary only. If the bundle cannot be
    inspected, the reviewer records that. H15 then stays a statement about
    the package sources, with no binary claim. **Recorded** for
    `68a16c6e…` and `25c545e4…` in `9313e557`: both match H15's items.
  - **Genuine failures.** Each supported pre-progress refusal (unknown
    agent, primary agent, permission denial, missing Session, not X's
    child, and the depth limit on 2.5.1), and a failure after progress
    through H17's non-default sequence. For each, record the following:
    - at Loom's own after-hook, one flag: whether
      `error.metadata.sessionID` is a string. The value itself is never
      retained;
    - in the disposable database, read only: one `finished` row with
      status `error` and the hook's key, and a count of 0 reported-child
      marks on that row. These are counts, not values;
    - in the answer: the start is unbound, A1 shows `error`, and the
      child, where one exists, keeps its family note.
  - **2.6.1 depth limit (H16), recorded separately.** It has no
    after-hook, so the flag does not apply. Record one `started` row with
    the hook's key, 0 `finished` rows for that key and 0 reported-child
    marks. In the answer, the start is unbound with A1 outcome `null`, and
    no note arises from it.
  - **Pass.** The flag is false on every genuine failure, and every other
    item holds. A true flag on a genuine stock failure is a host-fact
    defect. It goes back to the architect (the H15 revisit trigger), and
    the call still never binds.
  - **Discrimination.** The oracle names the finish row positively by its
    key and status, so it does not rely on a null lookup. B1 condition 2
    makes the call unbound whether or not the part key is unique, so the
    collapse noted in concern `52aac540` does not affect this proof.
- **S2 binding.** Distinct controls on repeated starts; notes for the rest;
  the same after restart.
- **S3 rewrites.** A second plugin whose after-hook runs before Loom's, and
  then one whose after-hook runs after Loom's, rewrite `sessionID`, each to
  another child of X, to X's sibling, and to canary text. The outcomes follow
  the rewrite table; the canary is absent everywhere.
- **S4 recreation.** If a supported flow recreates an ID, an old call never
  binds the replacement unless the ID, slug and creation time are identical
  (the residual).
- **S5 host safety.** ADR-011 W3 comparisons in quiet windows with
  concentrated batches: no latch.
- **S6 bytes.** A scan for canaries, slug values and fingerprints: none.
- **S-D cost.** Per build, part `data` 1 KiB and 256 KiB:
  - (a) N ∈ {50, 500, 2,000, 10,000} candidates over separate messages;
  - (b) the same N all naming one child;
  - (c) **same message:** one assistant message with M ∈ {50, 200} parallel
    subagent calls among 1,000 parts.

  Measure the longest synchronous turn, snapshots per page, total time per
  page, Loom memory and host request p99. The proposed per-turn p99 target
  is 25 ms. A miss in (c) returns to the architect for batch shaping; an
  unacceptable total goes to the operator. No cutoff is assumed.

### Observed stock evidence and remaining proof (amendment 6)

All of the following is capture-level evidence on the stock binaries
(`68a16c6e…`, `25c545e4…`), reported by the reviewer and not independently
validated by Loom. None of it is downstream or release evidence.

| Case | 2.5.1 | 2.6.1 | Record |
| --- | --- | --- | --- |
| Completed new child and follow-up | Flag string, 1 reported-child mark per completed finish | Same | `1047e6a6` |
| Pre-progress refusals (unknown or primary agent, missing Session, not X's child, permission denial) | Flag false, paired `error` finish, 0 marks | Same | `1047e6a6` |
| Depth limit | Flag false, paired `error` finish, 0 marks | Start only: before-hook only, no after-hook and no paired finish (`728dc70a`); 1 `started` row with a direct author mark, no finish and 0 reported-child marks (`76b8a66e`) (H16) | 2.5.1: `1047e6a6`. 2.6.1: `728dc70a`, `76b8a66e`; source `67dbfc39`, binary `9313e557` |
| Failure after progress (non-default Code Mode, H17) | Part metadata names the child, flag false, paired `error` finish, 0 marks | Same | `728dc70a`, `67dbfc39` |

`1047e6a6` was inconclusive only because it lacked the 2.6.1 depth case
and a failure after progress. `728dc70a` supplies both.

**Downstream Timeline proof still required** (composition, after the F4
and F5 integration holds of ADR-014 lift). The same cases, through the
real owner and route, must give:

| Case | Timeline answer |
| --- | --- |
| Completed call | `dispatch.outcome: "completed"`; `reported_recipient` is the child only when B6 holds with a usable control, otherwise `null`, and the child keeps its note |
| Pre-progress refusal; 2.5.1 depth | `dispatch.outcome: "error"`, `reported_recipient: null`; no note arises from the call |
| 2.6.1 depth | A dispatch start with `dispatch.outcome: null` and `reported_recipient: null`; no finish fact and no note from the call |
| Failure after progress | `dispatch.outcome: "error"`, `reported_recipient: null`; the closed child keeps its family note when it is an eligible member of F |

**Remaining mandatory stock gaps.**
- S1: a follow-up to a running child, an abort (whether a Loom finish
  exists), and Code Mode in the same message.
- S2–S6 and S-D: not covered by these records.
- The 2.6.1 configuration-change race between selection and execution
  (H16) is untested. It is a residual, not a supported trigger, and no
  proof depends on it.

### Composition (independent reviewer)

The real owner and reader, ADR-013's family read and ADR-014's real marks,
`recipientLifetime` and handles, against D1, D2, D8, D10, D14, D15, D16
and D19 to D25. This starts only after ADR-014's amendment is reviewed and
its held slices exist.

## References

- Operator decisions `9d6784a9` and `b5ac80ef`.
- Requirements `ed95113b`.
- ADR-014 and ADR-013 at `02ffa95` (branch
  `arch/adr-013-family-enumeration-e3d57090`; amended after QA `18e692cf`,
  not yet reviewed), read again at `e6be130` for this composition.
- QA `0b7c1d9a` and concerns `b37e852e`, `421747c9` on `cfe81ad`, applied
  in revision 4.
- DS-004 at `5922dc8a`, "Isolated Part A · calls without recipients"
  (lines 289–298) and "Family path and reported recipients".
- Critic session `ses_d772a4144ffe4sbhpKSTjQ9VC1` on `ff08c93` (B2 and B8
  contradictions), answered in revision 5.
- [ADR-008](../decisions/adr-008-assignment-prompt-launch-and-return-sources.md),
  amended by ADR-015.
- [DS-004](../../design/design-spec/ds-004-loom-ltd-journal.md) at `5922dc8a`.
