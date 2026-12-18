---
type: Architectural Specification
title: "ARS-023 — Dispatch occurrences in the Timeline and the reported-recipient link from the persisted report and the finish-time recipient fingerprint"
description: "Part A: A0 presents eligible subagent starts as dispatch starts with no outcome, no wire change and no new read (independently deliverable); optional A1 adds the paired host outcome from ADR-007 pairing in the page's own Loom snapshot and puts it in the consumed-prefix hash, with no additional native dispatch lookup. Part B: provisional candidates from a frozen population P(b) are looked up in ADR-011 snapshots of at most 50 keys (exhaustive in-engine columns including session_part.ordinal; only an existing non-fork child ID returned); host results bind only to the exact provisional occurrence and status; a final synchronous release recomputes pairs and uniqueness from P(b) only, while later ADR-014 evidence may only revoke. Chain modes and precedence follow ADR-013 rule 6: established loss, completed changed read, interruption, first-page modes. Consumes ADR-014 at 02ffa95 (C1 finish metadata, no progress, independent family) as written and unreviewed; captures and stores nothing. Reported, not actual delivery."
tags: [loom, dashboard, sessions, dispatch, sqlite, opencode, specification]
timestamp: 2026-12-18T00:00:00Z
---

# ARS-023 — Dispatch occurrences and the reported-recipient link

**Status:** Proposed contract, fifth revision, base `ff08c93`.
- It resolves the two remaining contradictions raised by critic session
  `ses_d772a4144ffe4sbhpKSTjQ9VC1` on `ff08c93`:
  - the frozen population versus later evidence (B2);
  - failure precedence (B8).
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
  reported-child mark and the author marks) and section 6 (tokens). It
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
  journal attribution and tokens (ADR-014, generation architect);
- family membership and paging (ADR-013);
- wording (DS-004);
- placement (ADR-011);
- profiles (ADR-012).

## Derived from

- [ADR-015](../decisions/adr-015-reported-dispatch-recipient-from-persisted-subagent-part.md).
- [BR-010](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md),
  [BR-012](../../requirements/requirements/learning-retrospectives/br-012-session-statistics-by-scope.md),
  [BR-013](../../requirements/requirements/learning-retrospectives/br-013-separate-session-generations.md)
  and [OC-003](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md#private-session-fingerprint-exception)
  at `ed95113b`.
- DS-004 at `5922dc8a`: "Isolated Part A · calls without recipients" and
  "Family path and reported recipients".

## Depends on

- [ADR-007](../decisions/adr-007-retained-session-journal-and-entry-evidence.md):
  facts, the pairing predicate (same observer epoch: `src/store.ts:481–517`,
  `src/retained-journal.ts:193` at `168b104d`), one Loom snapshot per answer.
- ADR-013 seventh revision (`arch/adr-013-family-enumeration-e3d57090`,
  `02ffa95`, proposed): E(X) on native evidence, the Family A limit, the
  merged sequence and occurrence identity (rule 4), the continuation (rule
  5), and the chain modes and their interruption, loss and change rules
  (rule 6).
- [ADR-011](../decisions/adr-011-database-workspace-admission.md) and
  [ADR-012](../decisions/adr-012-opencode-host-compatibility-profiles.md),
  amended by ADR-015.
- [ARS-022](ars-022-session-title-identity.md).
- **ADR-014** (generation architect, session
  `ses_d77b96160ffemJ8mQpqeDIRwWg`; `02ffa95`, amended after QA `18e692cf`,
  not yet reviewed; only F1 and F2 may proceed):
  - section 4 classification of author marks (matched, different,
    unestablished);
  - section 5 route rules;
  - section 6 tokens, within the ARS-022 wire;
  - section 7 reported-child capture and `recipientLifetime`;
  - capability `session-fingerprint-read`.

  Section B9 lists exactly what is consumed and what is still open.

## Host facts relied on

Read at OpenCode `v2.5.1` (`d98c6c18`) and `v2.6.1` (`a16cfc23`). Lines are
under `packages/core/src/`. None has been observed on an installed host;
stock proof S1–S6 does that.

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
- **Pre-progress refusal.** This covers the depth limit (2.5.1 default 1,
  2.6.1 default 2), an unknown or primary agent, a permission denial, a
  missing Session, and a Session that is not X's child (H9). No child was
  created or selected. The persisted failure metadata has no
  progress-derived `sessionID`.
- **Failure after progress.** For example, prompting the child fails. The
  persisted failure metadata carries the progress `sessionID` unless
  `error.metadata` overrides it (H8). Loom's after-hook sees only `error`
  (H9). Capturing the progress value (H14) is not granted (B9, C2). So
  such a call has a mark only if its hook-visible `error.metadata` carries a
  string `sessionID`. ADR-014 section 7 at `02ffa95` covers that case (C1).
- **Result.**
  - A pre-progress refusal is never bound.
  - A failed call binds only if ADR-014's capture marked it and every
    Part B condition holds.
  - Otherwise the call stays unbound, and the child keeps its family
    navigation.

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
- `outcome` is `null` ("Host outcome: unknown") when the finish is absent,
  unpaired or ambiguous, or its status is neither `completed` nor `error`.
- It never says "running", refusal or assignment success.
- **No additional native dispatch lookup.** A1 issues no host statement of
  its own and no identity or fingerprint read. ADR-007 admission and ADR-011
  placement for X run as today.
- **Changed prefix.** With A1, each consumed start's `outcome` joins the
  consumed-prefix hash (`consumedBy`, `src/retained-journal.ts:241–242`). A
  shown outcome that changes therefore gives `revised`, which DS-004 shows
  as "This view changed. Reload the current version.", and the view starts
  fresh.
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

### B1. Candidates (provisional at base, final at release)

A start `s` and finish `e` of X are a candidate pair if and only if all of
the conditions below hold over the frozen population P(b), X's rows with
`seq ≤ b` (B2).
They are evaluated provisionally in the base snapshot, to choose what to
look up, and **again at the final release** (B2 step 4.3). Only the second
evaluation counts.
1. both are retained facts of X shown by the journal, and **both author
   marks are matched** to X's current fingerprint (ADR-014 sections 4 and
   7, condition 3). A finish's author mark is copied from its start, and a
   finish with no matched start has none.
   - Starts whose attribution is **unestablished** are still presented by
     Part A under the journal's attribution rule, but are never candidates.
   - **Different** rows are excluded from X altogether (ADR-014 section 5).
2. `s.tool = e.tool = "subagent"`, phases `started` and `finished`;
   `e.status` is `completed` or `error`;
3. the full pairing predicate holds both ways;
4. `message_id` and `call_id` are strings of 1 to 200 code units, with no
   U+0000;
5. **unique in P(b):** exactly one eligible start and one eligible finish
   of X in P(b), of any tool, carry this key;
6. **usable finish evidence exists:** `e` carries an ADR-014
   **reported-child mark** (written with `e`, so at sequence ≤ `b`). A
   finish without one is **not** a candidate. That includes every legacy
   finish, and every finish captured where the fingerprint reader was not
   bound (ADR-014 L2). Its call is unbound, and its child keeps its family
   navigation.

There is no candidate-count cutoff.

### B2. Answer procedure: frozen population, revoking evidence, final release

**Two kinds of input.** The answer separates them.
- **Frozen population P(b).** X's ledger rows with `seq ≤ b`, where `b` is
  this answer's read boundary (ADR-007 step 1).
  - Occurrences, pairs, key uniqueness (B1.5), outcomes and the page are
    computed **only** from P(b).
  - A row with `seq > b` never enters this answer. It does not add an
    occurrence, complete a pair, or make a key non-unique, even if it was
    committed before the final release.
- **Revoking evidence.** ADR-014's classification state is read as it stands
  at the final release, including marks written after `b`. Examples are a
  conflict on an ID, a known replacement, or a changed epoch.
  - It may only **weaken** an association.
  - A call binds only if it was matched in the base snapshot **and** is
    still matched at the final release.
  - Unrelated facts after `b` have no effect on this answer.

**Exact occurrence.**
- Each host result is stored under the provisional candidate's full
  identity: (`s.seq`, `s.id`, `e.seq`, `e.id`, `message_id`, `call_id`,
  `e.status`). R4 also binds `e.status`.
- At the final release, a result applies only to a final pair with exactly
  that identity and status. Any other pair, including one with the same
  message and call key, is unbound.

**Steps.**
1. **Base snapshot (provisional).** Read `b`. From P(b), select the
   provisional candidates (B1) with their identities and base classes.
   Nothing is fixed yet.
2. **Family read.** ADR-013 independently decides E(X) for the chain and
   each member's `coherentRow(c)` (ADR-014 section 6). A reported recipient
   is never an input to E(X).
3. **Host batches.** At most 50 provisional candidates per ADR-011
   snapshot. Each batch is one synchronous turn: gate, section 3 proof,
   section 4 steps 1–5, R1–R4, section 4 steps 7–8. The owner yields between
   batches.
4. **Final release.** One synchronous turn with one Loom snapshot. Over
   P(b), in this order:
   1. X's admission and release block (ADR-007 step 3);
   2. X's eligible rows and their author classes, with the revoking
      evidence;
   3. the final pairs: ADR-007 conditions 1–7, B1 conditions 1–6, and B1.5
      over X's eligible starts and finishes in P(b);
   4. for each final pair whose exact identity has a host result naming
      c ∈ E(X): `recipientLifetime(e.seq, c, coherentRow(c))`, with the
      revoking evidence;
   5. bindings (B6);
   6. notes (B7, ADR-013);
   7. merged order and ties (ADR-013 rule 4);
   8. the page window and the consumed-prefix hash. The hash includes
      outcomes (A1), bindings and the chain modes (B8).

**Interleavings (normative).** Start s at seq 40 and finish e at seq 60,
with key K, status `completed`, reporting child C; the base read has
`b = 100`.

| # | Between the base and the final release | This answer | The next answer (`b = 130`) |
| --- | --- | --- | --- |
| E1 | A second finish e2 with key K is committed at seq 105 | e2 is outside P(100), so K stays unique and s binds to C | e2 is in P(130): K has two finishes, the pair fails ADR-007 condition 7, and s is unbound. If page 1 consumed s with its link, page 2 is a changed read and the view starts fresh |
| E2 | A mark at seq 103 establishes a conflict on C's ID | Revoking: `recipientLifetime` is `unestablished`, so **every** start bound to that lifetime of C is unbound | Same |
| E3 | A mark at seq 104 establishes a conflict on X that leaves s's author class unestablished | Revoking: s is not matched, so it is unbound and shown with the journal's qualification | Same |
| E4 | X records an unrelated `read` at seq 102 | No effect | It sorts after the boundary key, so the chain continues (ADR-013 K3) |
| E5 | Nothing; the persisted part's status is `error` | R4's status check gives `NULL`, so s is unbound | Same |
| E6 | Nothing; the base read held two starts with key K at seq 40 and 45 | Neither is a candidate (B1.5), so neither is looked up or bound | Same |

No atomicity is claimed across batches. Each host result comes from exactly
one snapshot. The persisted part and c's native row are not rechecked at
the final release. Their later changes surface in the next answer, and
through token resolution, which rechecks the current tag and epoch
(ADR-014 section 6). There is no broader read.

### B3. Schema guard (R1–R3)

These run once per snapshot, before R4. A mismatch gives `dispatch-schema`:
no part rows are read, and nothing latches.
- **R1:** `SELECT name, type, pk FROM pragma_table_info('session_part')`
  must return exactly:
  - `message_id TEXT 1`
  - `session_id TEXT 0`
  - `ordinal INTEGER 2`
  - `type TEXT 0`
  - `call_id TEXT 0`
  - `time_created INTEGER 0`
  - `time_updated INTEGER 0`
  - `data TEXT 0`
- **R2:** `SELECT seqno, name FROM pragma_index_info('session_part_session_message_idx')`
  must return exactly `(0, session_id)`, `(1, message_id)`, `(2, ordinal)`.
- **R3:** `SELECT name, type FROM pragma_table_info('session_v2') WHERE name IN ('parent_id', 'fork_session_id')`
  must return exactly `parent_id TEXT` and `fork_session_id TEXT`.

`slug` and `time_created` are not read by ARS-023. They are read only by
ADR-014's own fingerprint statement, under its own capability.

**Virtual tables.** Only the built-in eponymous `pragma_table_info` and
`pragma_index_info` are used. Both come from the `pragma.c` module, whose
internal statement is finalized when its cursor closes
(`src/pragma.c:2939–2953`, SQLite 3.53.4, as ADR-011 cites). That happens
when the outer statement is finalized, inside Bun's tracked set. There is no
table-valued function and no parsing of Loom-supplied JSON.

`trusted_schema = 0` restricts functions and virtual tables only inside
schema objects. It does not restrict them in top-level statements, and the
host schema has no view, trigger or expression index here. D11 runs every
statement under it.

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
r AS (
  SELECT k.i AS i, coalesce(g.part_rows, 0) AS part_rows,
    CASE WHEN g.part_rows = 1 THEN (
      SELECT s.id FROM session_part AS q
        JOIN session_v2 AS s ON s.id = json_extract(q.data, '$.state.metadata.sessionID')
      WHERE q.message_id = g.mid AND q.ordinal = g.ord AND q.session_id = ?1
        AND q.type = 'tool'
        AND json_type(q.data, '$.id') = 'text' AND json_extract(q.data, '$.id') = k.cid
        AND json_type(q.data, '$.name') = 'text' AND json_extract(q.data, '$.name') = 'subagent'
        AND json_type(q.data, '$.state.status') = 'text' AND json_extract(q.data, '$.state.status') = k.st
        AND json_type(q.data, '$.state.metadata.sessionID') = 'text'
        AND s.parent_id = ?1 AND s.fork_session_id IS NULL)
    END AS recipient
  FROM k LEFT JOIN g ON g.mid = k.mid AND g.cid = k.cid
  WHERE k.mid IS NOT NULL)
SELECT r.i AS i, r.part_rows AS part_rows, r.recipient AS recipient
FROM r
ORDER BY r.i
```

**Parameters.**
- `?1` is X's ID.
- Each row binds `message_id`, `call_id` and the Loom finish status.
- Unused rows bind `NULL`.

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
    `type`, plus the four JSON paths `$.id`, `$.name`, `$.state.status`
    and `$.state.metadata.sessionID` of `data`.
    - `ordinal` is used only in `g` (`min(p.ordinal)`) and in `r`'s
      primary-key lookup.
    - `ordinal` is never returned.
  - `session_v2`: `id`, `parent_id` and `fork_session_id`.

  No `session_message` row, input, content, error, output or `native` field
  is read, and `session_part.time_created` and `time_updated` are not read.
  This grants no access to content.

**Cost (expected; unproven until D17 and S-D).**
- `g` should need one index range scan per **distinct message** in the
  batch. Filtering on `call_id` touches only index and leading columns.
- `data` is the last column, so its overflow pages should be loaded only for
  the at most one primary-key lookup per unique key in `r`.
- Grouping helps when keys are concentrated in one message.
- The number of snapshots per page is linear in the candidates
  (⌈N / 50⌉). The work inside each snapshot depends on the distinct
  messages, the parts per message and the part sizes, so total work is
  **not** shown to be linear.
- Neither the query plan nor the cost is proven. D17 checks the plan on
  fixtures; S-D measures cost.

**Result acceptance (after close).**
- One row per bound key, `i` covering them once.
- `part_rows` is an integer ≥ 0.
- `recipient` is `NULL` whenever `part_rows ≠ 1`, and is otherwise `NULL`
  or a string of 1 to 200 code units.

Otherwise the result is `dispatch-result`.

**Handling of the returned ID.** It is held in memory only for this answer,
and used only for the E(X) membership test, `recipientLifetime` and the
handle. It is never stored or logged.

### B5. Engine effects and compound latches

ADR-011 section 5 applies unchanged.

**Non-latching errors.** `dispatch-schema`, `dispatch-error` (any SQLite
error) and `dispatch-result` never latch. SQLite message text is never read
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
1. B4 returned `part_rows = 1` and `recipient = c`. The persisted report
   names c, a non-fork child of X.
2. c ∈ E(X), admitted **independently** by ADR-013 under the Family A limit.
   It is not admitted by this binding.
3. Both author marks of s and e are **matched** to X's current fingerprint
   (B1.1).
4. `recipientLifetime(e.seq, c, coherentRow(c))` is **matched**, both in
   the base snapshot and at the final release.
   - It asks only whether the child named by the persisted report is the
     lifetime Loom's hook saw reported at finish.
   - It does **not** ask whether the call delivered work to, created or ran
     c.
5. The pair is final at the final release, and the host result belongs to
   its exact provisional identity and status (B2 "Exact occurrence").
6. A usable control exists: an ADR-014 section 6 token for the lifetime of
   `coherentRow(c)`, with its ARS-022 title state.

Otherwise the call is unbound, with no reason shown:
- **different** bars the link even with the same ID, parent and title
  (BR-010);
- **unestablished** gives family navigation only, under ADR-013's rules.

A binding attaches only to start `s`. It is evaluated per key, nothing
propagates, and repeated starts to one child are distinct occurrences. The
binding is part of the start occurrence's identity (ADR-013 rule 4), so a
change in binding between pages is a changed read.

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
  sequence of B2 step 4 is bound to c under B6, with a usable control.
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

Both modes are in the consumed-prefix hash. Neither changes within a chain,
and both are redecided only on a fresh start.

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
  - `dispatch-schema`, `dispatch-error` or `dispatch-result` in any batch.
- **Transient failure** (no completed evidence of change):
  - a Loom snapshot, placement, Store or host read failure that does not
    establish a loss;
  - a later page's F that throws or goes over the Family A limit (ADR-013
    rule 6 treats that as interruption);
  - an optional dispatch failure on a later page.
- **Established loss:** a read that completed and established that X is no
  longer admitted, or that X's lifetime tag differs from the chain's
  (ADR-013 rule 6).
- **Completed changed read:** the read completed far enough to compare, and
  the comparable part of the consumed prefix differs. That covers the
  occurrences, outcomes, order and ties, notes and bindings that could be
  computed.

**Precedence.** Exactly one treatment per answer, first match wins:
1. **Established loss.**
   - The existing journal rule applies: the O3 fallback filtered by
     ADR-014 section 5, or the single unavailable answer.
   - The chain **ends**. Content from the superseded chain is cleared, never
     appended to.
   - This holds even when an optional or transient failure happened in the
     same answer. That failure is not reported.
2. **Completed changed read.**
   - DS-004 shows "This view changed". Superseded material is cleared, and
     the view starts fresh.
   - If a batch failed in the same answer, only the parts that could be
     computed are compared. A difference there is completed evidence.
3. **Transient failure on a later page.**
   - **Interrupted:** no page is served. Rows already shown stay; they are
     still admitted under the last completed read. Retry repeats the same
     continuation in the same modes.
   - There is no automatic restart, and nothing is spliced.
4. **Failure on the first page.**
   - A family failure gives `no-family-links`, and therefore
     `outcomes-only`.
   - An optional dispatch failure with family success gives `family-links`
     with `outcomes-only`: every member keeps its note, and no call links.
   - A mandatory failure of X's own read follows the journal rule.
5. **Per-call uncertainty** is folded into the answer.

**Why this cannot loop.**
- Every page looks up all candidates of P(b); there is no page-local
  selection. So a dispatch failure that recurs deterministically also hits
  the first page of a fresh chain, which then runs `outcomes-only` and never
  calls R1–R4.
- Going over the Family A limit, if it persists, gives `no-family-links` on
  a fresh first page.
- Retry never redecides modes, and a fresh start happens only by changed
  read, established loss, or the reader starting again.

**Interleavings (normative).**

| # | Situation | Treatment |
| --- | --- | --- |
| F1 | Page 1: F succeeds; batch 2 of 3 gives `dispatch-error` | `family-links` + `outcomes-only`: every member has its note, no call links, and later pages issue no R1–R4 |
| F2 | Page 1 in `recipients` mode; page 2's host batch fails before any completed difference | Interrupted: page 1 rows stay; Retry runs page 2 again in `recipients` mode |
| F3 | Page 2: F reads 2,001 raw children | Interrupted, identical to F2. A fresh start gives `no-family-links` |
| F4 | Page 2: placement completes and X is no longer admitted, while a batch also failed | Established loss: journal rule, chain ends, page-1 content cleared; the batch failure is not reported |
| F5 | Page 2: the snapshot completes, and an outcome consumed on page 1 changed; a batch also failed | Completed changed read: "This view changed", start fresh |
| F6 | Page 2: the snapshot completes, nothing computable differs, and a batch failed | Interrupted (as F2), not a changed read |
| F7 | Page 1: F unavailable | `no-family-links`: calls unbound, no notes, generic family unavailability; Part B never runs |
| F8 | Page 2: the Store snapshot throws | Interrupted; Retry |

### B9. Integration with ADR-014 (as available)

**What is available.** ADR-014 and ADR-013 at `02ffa95` (branch
`arch/adr-013-family-enumeration-e3d57090`): the second design, amended
after QA `18e692cf`.
- Only ADR-014's F1 (pure core) and F2 (isolated P1 reader fixture) may
  proceed.
- F3 (capture), F5 (tokens) and F6 (`recipientLifetime`) are held until that
  amendment is reviewed.

ARS-023 consumes the interface **as written there and not yet reviewed**.
It adds no identity requirement of its own: no extra mark, role, check or
evidence beyond what ADR-014 itself specifies. If review changes the
interface, Part B is re-checked against it.

ADR-014 owns the fingerprint, the key, every mark, capture at dispatch
finish, `recipientLifetime`, classification and tokens. ARS-023 captures
nothing and stores nothing.

**Consumed.**

| Item | ADR-014 at `02ffa95` | Used by |
| --- | --- | --- |
| U1 Author marks and classification | Sections 2–4: matched, different or unestablished; conflict and epoch from direct author marks | B1.1, B2 step 4.2, B6.3 |
| U2 Reported-child mark (**C1 covered**) | Section 7: at `tool.execute.after`, `output.metadata.sessionID` for success and `error.metadata.sessionID` for error, only if a string; guarded by its own `session_v2` row check with `parent_id = X` and placement; HMAC mark, `session_id` null | B1.6 |
| U3 `recipientLifetime(finishSeq, c, coherentRow(c))` | Section 7: matched only with a comparable, equal mark and no conflict on c's ID; the HMAC includes the ID | B2 step 4.4, B6.4 |
| U4 Tokens | Section 6: 64 lowercase hex, so **the ARS-022 wire is unchanged**; resolution requires the current tag and epoch; no token without a tag | B6.6, B10 |
| U5 Route rule | Section 5: unestablished rows are shown qualified and never support a link | B1.1 |
| U6 Independent family | Section 5 and ADR-013 rule 1: membership on native evidence only; a note yields only to a usable bound link; notes stay under a known replacement | B7 |
| U7 Capability `session-fingerprint-read` | Section "Advisory identity" and F2 | Release gate |

**No progress capture (C2).** ADR-014 section 7.3 rejects it, and no grant
covers it. A failed call binds only through U2's finish metadata. A failure
after progress whose `error.metadata.sessionID` is not a string stays
unlinked.

**Earlier items.** At `02ffa95`, ADR-014 section 7 resolves I1, I2, I3 and
I5 and accepts I4 as its L2. One stale citation remains, I6: ADR-014 section
7 cites "ARS-023 H8" for a fork having `parent_id` null. That fact is H11
here. It is routed to the generation architect and is not a blocker.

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
confirmation for sections 6 and 7, including its stock proof S-C1. ARS-023
names no further identity evidence.

### B10. Wire

```text
dispatch: null | { outcome: "completed" | "error" | null,
                   reported_recipient: null | { handle, title } }
```

- Non-null `reported_recipient` appears only on a start bound under B6.
  - `handle` is the ADR-014 section 6 Session token: 64 lowercase
    hexadecimal characters, the existing ARS-022 handle shape. The wire is
    unchanged.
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
| New completed call; final pair in P(b) with exact provisional identity and status; author classes of s and e matched at base and final; reported-child mark; one part, status agrees, names non-fork child c of X; c ∈ E(X) independently; `recipientLifetime` matched at base and final; usable token and title | Bound on the start |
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
| Failed call with string `error.metadata.sessionID` at finish | Marked by ADR-014 (C1); bound if every condition holds |
| Failed call after progress without it | No mark; unbound (C2 rejected) |
| Pre-progress refusal | Unbound; no child |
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
  together. ADR-014's tokens keep the ARS-022 wire.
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

**Oracle.** An ineligible child behaves like a missing part.

## Conformance verification

These are obligations; none has run.

**Part A.** A2, P1–P8.

### Part B fixtures

**Setup.**
- Real SQLite under Bun 1.4.4 and SQLite 3.53.4, following the ADR-011 W7
  rules.
- DDL taken verbatim per profile, with synthetic rows.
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
  - a depth refusal is unbound;
  - a failure whose finish-time `error.metadata.sessionID` is a string, and
    is marked under ADR-014 C1, is bound when every condition holds;
  - a failure after progress without it has no mark and is unbound.
- **D3 status:** a status disagreement is unbound.
- **D4 missing:** a part deleted or a caller deleted is unbound.
- **D5 uniqueness:** two part rows give raw `recipient` `NULL`; two Loom
  starts or finishes are unbound.
- **D6 shape:** name, `$.id`, `type` mismatches are unbound.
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
- **D9 equivalence (K1):** each ineligibility gives bytes identical, after
  token mapping, to a missing part.
- **D10 recreation:**
  - different slug or creation time: unbound;
  - identical ID, slug and creation time: bound, with the qualification
    present (ADR-014 L1);
  - the replacement's navigation follows ADR-013.
- **D11 guards and virtual tables:**
  - schema changes give `dispatch-schema` with no part row read;
  - `trusted_schema = 0`;
  - Bun's tracked statements reach zero before close.
- **D12 errors:** `dispatch-error` and `dispatch-result` do not latch and do
  not bind.
- **D13 latch:** an injected close throw gives **Catalog unavailable** next.
- **D14 chain modes and precedence:** run B8 F1 to F8 exactly as tabled,
  each from a fresh chain with injected faults, and assert the tabled
  treatment. In addition:
  - F1: page 2 and later issue no R1–R4;
  - F2 and F8: Retry returns byte-identical rows apart from tokens; nothing
    restarts automatically;
  - F3: a fresh start after F3 gives `no-family-links` on page 1;
  - F4: no row of the ended chain remains on screen state, and the batch
    failure is not reported;
  - F5 versus F6: the only difference is a computable prefix difference;
  - loop check: a deterministic `dispatch-error` on every batch gives
    page 1 `outcomes-only`, and that chain reaches its last page;
  - batches completing out of order give the same ordered sequence;
  - Back returns to the exact start.
- **D15 notes:**
  - a member with no usable control keeps whatever ADR-013 gives it;
  - `unestablished` never suppresses a note;
  - dispatch never creates a note.
- **D16 frozen population and revoking evidence:** run B2 E1 to E6
  exactly as tabled. Commit the "between" step after the base snapshot and
  before the final release, and read the next answer with `b = 130`. Assert
  both columns. In addition:
  - E1: the row at seq 105 appears in neither the occurrences nor the
    uniqueness count of this answer;
  - E2: two starts bound to C at seq 40 and 70 are both unbound;
  - E5 variant: a host result stored for (s 40, e 60, `completed`) is not
    applied to a final pair whose finish row or status differs;
  - in every case, notes, order, page window and hash are computed after
    the bindings, in the same synchronous turn.
- **D17 query plan (fixture only):** `g` uses
  `session_part_session_message_idx` per message; `r` uses the primary key
  on (`message_id`, `ordinal`). This is a fixture observation, not proof of
  stock cost.
- **D18 effects and static:**
  - ADR-011 fixture effect checks;
  - one prepare site per statement;
  - the allowlist lists R1–R4;
  - no `json_each`;
  - no `data` paths beyond the four;
  - the columns read by R4 are exactly B4's exhaustive list, including
    `ordinal`; no `slug` or `time_created` in any ARS-023 statement;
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
    token;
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
- **D24 token after mismatch:** issue a bound control, replace the child,
  then follow the earlier control. Token resolution (ADR-014 section 6)
  does not open the replacement.
- **D25 no progress capture:** static and fixture checks find no
  subscription to `session.tool.progress`, and no held progress value, in
  ARS-023 code (C2 is rejected).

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
  - a prompt failure after progress: persisted `sessionID`, and no mark
    unless the hook-visible `error.metadata` carried one (C1);
  - a depth refusal: neither;
  - an abort: record whether a Loom finish exists;
  - Code Mode in the same message.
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

### Composition (independent reviewer)

The real owner and reader, ADR-013's family read and ADR-014's real marks,
`recipientLifetime` and tokens, against D1, D2, D8, D10, D14, D15, D16
and D19 to D25. This starts only after ADR-014's amendment is reviewed and
its held slices exist.

## References

- Operator decisions `9d6784a9` and `b5ac80ef`.
- Requirements `ed95113b`.
- ADR-014 and ADR-013 at `02ffa95` (branch
  `arch/adr-013-family-enumeration-e3d57090`; amended after QA `18e692cf`,
  not yet reviewed).
- QA `0b7c1d9a` and concerns `b37e852e`, `421747c9` on `cfe81ad`, applied
  in revision 4.
- DS-004 at `5922dc8a`, "Isolated Part A · calls without recipients"
  (lines 289–298) and "Family path and reported recipients".
- Critic session `ses_d772a4144ffe4sbhpKSTjQ9VC1` on `ff08c93` (B2 and B8
  contradictions), answered in revision 5.
- [ADR-008](../decisions/adr-008-assignment-prompt-launch-and-return-sources.md),
  amended by ADR-015.
- [DS-004](../../design/design-spec/ds-004-loom-ltd-journal.md) at `5922dc8a`.
