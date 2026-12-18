---
type: Architectural Specification
title: "ARS-023 — Dispatch occurrences in the Timeline and the reported-recipient link from the persisted report and the finish-time recipient fingerprint"
description: "Part A (no recipient, no additional native dispatch lookup): subagent starts are presented as dispatches with the paired host outcome from ADR-007 pairing in the same Loom snapshot, outcome included in the consumed-prefix hash. Part B: provisional candidates from a base snapshot are looked up in ADR-011 snapshots of at most 50 keys (exhaustive in-engine columns including session_part.ordinal; only an existing non-fork child ID returned); at a final synchronous release limited to the same cutoff, caller admission, author classes, eligible pairs and key uniqueness, and ADR-014 recipientLifetime are re-established before bindings, notes, order and hash. Deterministic failure precedence: mandatory first, family, optional (first page outcomes-only, later page interrupted with Retry), changed read only on completed evidence. Consumes the held ADR-014 proposal at 4a51f9e; captures and stores nothing; no progress capture. Reported, not actual delivery."
tags: [loom, dashboard, sessions, dispatch, sqlite, opencode, specification]
timestamp: 2026-12-18T00:00:00Z
---

# ARS-023 — Dispatch occurrences and the reported-recipient link

**Status:** Proposed contract, fourth revision, base `cfe81ad`.
- It applies operator decision `b5ac80ef-1972-43f0-b3fd-b43269626bf3` and
  the governing requirements at `ed95113b`.
- It answers QA `0b7c1d9a-da80-4cc2-ac03-04e6e4192090` (fail) and concerns
  `b37e852e-e8b4-4a7d-baec-8a7f35556b52` and
  `421747c9-3352-4a01-9293-0a6742bcdd5d`.
- It consumes the generation architect's ADR-014 and ADR-013 at `4a51f9e` as
  available. That proposal failed QA `18e692cf` and is held (B9).

It realizes [ADR-015](../decisions/adr-015-reported-dispatch-recipient-from-persisted-subagent-part.md).

- **Part A** (presentation and outcome together) can be implemented now,
  in isolation, as DS-004 `4efef7af` requires.
- **Part B** consumes ADR-014 section 7 (`recipientLifetime`, the
  reported-child mark and the author marks) and section 6 (sealed handles).
  It defines no capture of its own. Section B9 is the integration contract,
  including the inconsistencies still open. Isolated synthetic fixtures
  that need no mark may proceed. Part B is not releasable until ADR-014
  passes QA and the B9 items are settled.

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
  at its own time, with its paired host outcome, which is required. Part A
  never carries a recipient.
- **Part B.** When a `subagent` call finishes, ADR-014's capture stores a
  private **reported-child mark**: a keyed fingerprint of the ID, slug and
  creation time of the child the hook saw reported. ARS-023 captures nothing
  itself.

  At answer time, for a start/finish pair that is unique in the present
  snapshot and whose author marks match X, SQLite checks inside ADR-011's
  read-only snapshot whether exactly one persisted part has that key and
  names an existing non-fork child c of X. It returns at most c's ID.
  `recipientLifetime(e, c, nativeRow(c))` then classifies the finish's mark
  against c's row, using the row from the snapshot that independently
  admitted c into E(X).

  Only **matched**, for a child in E(X) with a usable control, makes the
  start a **Reported recipient** link. **Different** or **unestablished**
  leaves the call unbound. The child then keeps its family note, unless
  ADR-013 withholds it.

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
  journal attribution and sealed handles (ADR-014, generation architect);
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
- DS-004 at `4efef7af`: "Isolated Part A · calls without recipients" and
  "Family path and reported recipients".

## Depends on

- [ADR-007](../decisions/adr-007-retained-session-journal-and-entry-evidence.md):
  facts, the pairing predicate (same observer epoch: `src/store.ts:481–517`,
  `src/retained-journal.ts:193` at `168b104d`), one Loom snapshot per answer.
- ADR-013 revision 6 (`arch/adr-013-family-enumeration-e3d57090`,
  `4a51f9e`, proposed): E(X), the Family A limit, the merged sequence, chain
  mode, lifetime-bound occurrence identity, and note withholding for a
  known-replacement parent.
- [ADR-011](../decisions/adr-011-database-workspace-admission.md) and
  [ADR-012](../decisions/adr-012-opencode-host-compatibility-profiles.md),
  amended by ADR-015.
- [ARS-022](ars-022-session-title-identity.md).
- **ADR-014** (generation architect, session
  `ses_d77b96160ffemJ8mQpqeDIRwWg`; `4a51f9e`, proposed, not QA'd):
  - section 4 classification of author marks (matched, different,
    unestablished);
  - section 5 route rules;
  - section 6 sealed, lifetime-bound handles;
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
  string `sessionID`, and only if ADR-014 confirms C1.
- **Result.**
  - A pre-progress refusal is never bound.
  - A failed call binds only if ADR-014's capture marked it and every
    Part B condition holds.
  - Otherwise the call stays unbound, and the child keeps its family
    navigation.

**Older messages.** Whether messages written before migration
`20261029002625_session_part` have part rows is unverified. They are legacy
in any case.

## Part A — Dispatch calls with host outcomes (no recipient)

DS-004 (`4efef7af`, "Isolated Part A · calls without recipients") requires
the outcome line. Part A is therefore **one deliverable**: the presentation
(A1) and the outcome (A2) ship together. Presentation without the outcome
does not satisfy DS-004.

**A1. Presentation.**
- Every retained journal **start** entry whose stored tool is exactly
  `subagent` is presented as a dispatch at that entry's own recorded time.
- A finish stays a finish at its own time. It is never a second dispatch.
- A finish without an eligible paired start is shown only as a finish. It
  is never a reconstructed start or a guessed pairing.
- Failed calls and repeated starts to one child stay distinct.
- Starts are whatever the journal shows today. If ADR-014 is later accepted,
  its route qualification applies to the row; Part A does not depend on it.
- **Unchanged:**
  - entry details;
  - other tools;
  - the witness fallback (no outcome there);
  - statistics;
  - the existing Session list, family and skill-record navigation, with
    their exact returns.

  Part A neither adds nor removes family notes. Notes arrive only with
  ADR-013's family path.
- No recipient label, link, placeholder, reason or hint.

**A2. Outcome.** Every journal tool-call entry gains:

```text
dispatch: null | { outcome: "completed" | "error" | null, reported_recipient: null }
```

- `dispatch` is non-null exactly on the `subagent` start entries of A1.
- `outcome` is the paired finish's stored host status. It requires
  ADR-007's existing pairing predicate, "Evidence links" conditions 1–7, as
  implemented by `paired` and `finishOf`
  (`src/retained-journal.ts:584–610` at `168b104d`).
- `outcome` is `null` (DS-004: "Host outcome: unknown") when the finish is
  absent, unpaired or ambiguous, or its status is neither `completed` nor
  `error`.
- It is computed **in the same single Loom snapshot** as the page
  (`withOwnerSnapshots`, `src/retained-journal.ts:237–260`), against the
  same read boundary.
- It states the host status only. It never says "running", refusal or
  assignment success.
- **No additional native dispatch lookup.**
  - A2 issues no host statement of its own, no ARS-023 R1–R4, and no
    identity or fingerprint read.
  - The read still performs ADR-007 admission and ADR-011 placement for the
    selected Session exactly as today, and its usual Loom reads.
- **Changed prefix.** Each `subagent` start's `outcome` is part of the
  consumed-prefix hash. That hash is `consumedBy`
  (`src/retained-journal.ts:241–242`), which today hashes `seq`,
  `recorded_at`, `tied`, `id`, `kind`, `agent` and `bytes`.
  - When a finish pairs, or stops pairing, with a start already consumed by
    an earlier page, the continuation fails as `revised`.
  - DS-004 then shows "This view changed. Reload the current version." The
    view starts fresh, never appending to or replaying a stale control.
- **Cost.** One pairing evaluation per `subagent` start in the consumed
  prefix and the page, inside the existing snapshot. The B1 journal ceiling
  bounds it.
- **Routes.** The journal route only. The entry-detail route has no
  `dispatch` key.
- **Coverage passage.** The page appends DS-004's fixed Part A passage for
  every Session, including empty and witness views. The wording is
  DS-004's.

**A3. Conformance (Part A).** Isolated, synthetic Store fixtures. No native
database, live data or runtime activation.
- P1: two starts separated by `read` give two dispatches, with finishes at
  their own times.
- P2: an error finish gives `error`; no finish, an unpaired finish or an
  ambiguous key gives `null`.
- P3: a finish without a start gives no dispatch.
- P4: a finish pairing with a start consumed on page 1 makes page 2
  `revised`.
- P5: the entry route has no `dispatch` key.
- P6: Part A adds and removes no family note, and existing navigation and
  returns are unchanged.
- P7: the witness fallback has no outcome.
- P8: across the read, the statements issued to the host are exactly those
  of the existing journal route. A2 adds none.

Part A depends on neither ADR-013 nor ADR-014.

## Part B — Reported recipient

### B1. Candidates (provisional at base, final at release)

A start `s` and finish `e` of X are a candidate pair in a Loom snapshot
limited to `seq ≤ b` if and only if all of the conditions below hold in it.
They are evaluated provisionally in the base snapshot, to choose what to
look up, and **again at the final release** (B2 step 4.3). Only the second
evaluation counts.
1. both are retained facts of X shown by the journal, and **both author
   marks are matched** to X's current fingerprint (ADR-014 sections 4 and
   7, condition 3). A finish's author mark is copied from its start, and a
   finish with no matched start has none.
   - Starts whose attribution is **unestablished** are still presented by
     Part A with the journal's qualification, but are never candidates.
   - **Different** rows are excluded from X altogether (ADR-014 section 5).
2. `s.tool = e.tool = "subagent"`, phases `started` and `finished`;
   `e.status` is `completed` or `error`;
3. the full pairing predicate holds both ways;
4. `message_id` and `call_id` are strings of 1 to 200 code units, with no
   U+0000;
5. **unique in the present snapshot:** exactly one eligible start and one
   eligible finish of X, of any tool, carry this key;
6. **usable finish evidence exists:** `e` carries an ADR-014
   **reported-child mark** (written with `e`, so at sequence ≤ `b`). A
   finish without one is **not** a candidate. That includes every legacy
   finish, and every finish captured where the fingerprint reader was not
   bound (ADR-014 L2). Its call is unbound, and its child keeps its family
   navigation.

There is no candidate-count cutoff.

### B2. Answer procedure: provisional base, final release

The base snapshot only **selects** what to look up. Nothing in it is final.
Every fact that decides a binding, a note, the order or the continuation is
re-established at the **final release**, against the same cutoff `b`.

1. **Base snapshot (provisional).** Loom, read boundary `b` (ADR-007 step
   1). Select the provisional candidates (B1) and their keys. No order, note
   or hash is fixed here.
2. **Family read.** ADR-013 independently decides E(X), each member's
   `nativeRow(c)`, and the handles. `nativeRow(c)` comes from ADR-014's
   separate fingerprint statement, in the snapshot that admitted c. A
   reported recipient is never an input to E(X).
3. **Host batches.** At most 50 provisional candidates per ADR-011
   snapshot. Each batch is one synchronous turn: gate, section 3 proof,
   section 4 steps 1–5, R1–R4, section 4 steps 7–8. The owner yields between
   batches, and stores each result by key.
4. **Final release.** One synchronous turn with one Loom snapshot, still
   limited to `seq ≤ b`. Facts after `b` are not part of this answer. In
   this order:
   1. **Caller.** X's journal admission and release block (ADR-007 step 3),
      as for every journal read.
   2. **Eligible rows and classes.** Recompute X's eligible rows at `≤ b`,
      and each row's current author class under ADR-014 section 4. A
      conflict recorded since step 1 on X's own ID can change a class
      without changing any stored row or mark.
   3. **Eligible pairs.** Recompute, for every `subagent` start, ADR-007's
      full pairing predicate (conditions 1–7) and B1 conditions 1–6. The key
      uniqueness of B1.5 is evaluated over **X's eligible starts and
      finishes at `≤ b`**, the same population as B1. A pair is final only
      if it passes now.
   4. **Recipient class.** For each final pair that has a step 3 host
      result naming c ∈ E(X), evaluate `recipientLifetime(e.seq, c,
      nativeRow(c))` in this snapshot.
   5. **Bindings** under B6.
   6. **Notes** under B7 and ADR-013.
   7. **Merged order and ties** (ADR-013 rule 4).
   8. **The page window**, and the consumed-prefix hash, which includes
      each start's outcome, binding and the chain mode (B8).
5. **What fails closed at the final release.**
   - A pair that is no longer final, or was never looked up, is
     **unbound**. Examples: its class changed, its pair broke, its key
     became duplicated among eligible facts, or it became a candidate only
     after step 1.
   - A detected conflict or known replacement on c's ID unbinds **every**
     start whose binding relies on that lifetime of c, not just one of
     repeated calls.
   - A key collision unbinds only the call that carries that key.
   - A class change on X's own rows affects exactly the rows whose class
     changed. Rows that are no longer eligible leave the answer as the
     journal's own rules say.

   All of these are per-call outcomes, never source failures.

No atomicity is claimed across batches. Each host result comes from exactly
one snapshot. The only native state not rechecked at the final release is
the persisted part and c's native row. Their later changes surface through
the next answer and through the sealed handle's lifetime check at
resolution (ADR-014 section 6). There is no broader read.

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
4. `recipientLifetime(e.seq, c, nativeRow(c))` is **matched**.
   - It asks only whether the child named by the persisted report is the
     lifetime Loom's hook saw reported at finish.
   - It does **not** ask whether the call delivered work to, created or ran
     c.
5. Conditions 2 to 4 and the pair itself hold at the final release
   (B2 step 4).
6. A usable control exists: an ADR-014 section 6 sealed handle bound to the
   lifetime of `nativeRow(c)`, with its ARS-022 title state.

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

Dispatch never **suppresses** a family note unless at least one start in
the final sequence of B2 step 4 is bound to the member under B6, with a
usable control.

Dispatch never **creates** a note either. Whether an unlinked member gets a
note is ADR-013's decision. That includes ADR-013's and ADR-014's
withholding for a known-replacement parent; see B9, item I2.

### B8. Failure classes, precedence and chain mode

**Chain mode.** The first page of a Timeline chain decides its mode:
- `recipients`: Part B is active;
- `outcomes-only`: Part A alone.

The mode is part of the consumed-prefix hash (B2 step 4.8). It never
changes within a chain, and it is redecided only when the reader starts
fresh.

**Per-call or per-child uncertainty.** That call is unbound, that child's
navigation follows ADR-013, and the rest of the answer is unaffected. This
covers:
- no reported-child mark (legacy, or an unbound fingerprint reader);
- an author class of s or e not matched at the final release;
- `recipientLifetime` **different** or **unestablished**;
- non-unique keys;
- a missing or rewritten part;
- a status disagreement;
- the child not in E(X);
- a pair that is not final at the final release;
- no handle.

These are never source failures and never change the mode. ADR-014's
capability `session-fingerprint-read` being absent, or its read failing,
belongs here too: ADR-014 defines it as missing marks or no `nativeRow`.

**Optional source failure.** This covers:
- the capability `dashboard-dispatch-recipient` is absent;
- the reader is unbound, unavailable or latched;
- `dispatch-schema`, `dispatch-error` or `dispatch-result` in any batch.

**Mandatory failure.** This covers:
- a Loom snapshot fails (base or final release);
- X's own journal admission or placement fails (ADR-007, ADR-011).

**Precedence.** When several apply to one answer, exactly one outcome is
given, in this order:
1. **Mandatory failure** wins. The existing journal rules apply:
   - the occurrence-bound fallback or unavailable for X;
   - **interrupted with Retry** for a failed later page.

   The optional failure is not reported separately. Example: a latch raised
   during a batch also makes X's placement unavailable on the next read.
   That next read follows the mandatory rule.
2. **Family read failure** (ADR-013). DS-004's "Child Session navigation
   unavailable" treatment applies, with no notes and no reported links.
   Dispatch adds nothing.
3. **Optional source failure:**
   - **On a first page.** The chain starts in `outcomes-only` mode. Part A
     is shown, with no recipient anywhere, and notes follow ADR-013.
   - **On a later page of a `recipients` chain.** This is an **interrupted**
     continuation, not a changed read, because there is no completed
     evidence that anything changed. DS-004's interrupted treatment
     applies: the still-admitted rows are kept, and Retry is offered at that
     place. Retry repeats the same page in the same mode. Nothing restarts
     automatically, so there is no loop.
4. **Changed read.** Only completed evidence, meaning a mismatched
   consumed-prefix hash, gives DS-004's "This view changed". It covers
   outcomes, bindings, order or mode. The chain then starts fresh.
5. Per-call uncertainty is folded into the answer.

**Why this cannot loop.** Every page looks up **all** candidates of the
present snapshot (B1 has no page-local selection). So an optional failure
that recurs deterministically also occurs on the first page of a fresh
chain, which then runs `outcomes-only`. Part A never invokes Part B. Every
fresh chain therefore reaches every page, either in `recipients` mode or in
`outcomes-only` mode.

### B9. Integration with ADR-014 (as available; held)

**What is available.** ADR-014 and ADR-013 at `4a51f9e` (branch
`arch/adr-013-family-enumeration-e3d57090`) are the generation architect's
current proposal.
- Critic QA `18e692cf-e99b-4aff-97d0-bbf54bf9e43d` **failed** them. It holds
  full F1/F2, activation, and the dependent capture and routes until its
  listed corrections are made.
- It allows only bounded F1 pure encoding and comparison, and isolated F2
  fixture work.
- ARS-023 therefore consumes this interface **as a held proposal**. Nothing
  here assumes its approval or its current shape after correction.

ADR-014 owns the fingerprint, the key, every mark, capture at dispatch
finish, `recipientLifetime`, classification and sealed handles. ARS-023
**captures nothing and stores nothing**: there is no second recipient
capture. This section is the whole interface.

**Consumed (held at `4a51f9e`; re-check after its correction).**

| Item | ADR-014 at `4a51f9e` | Used by |
| --- | --- | --- |
| U1 Author marks and classification | Sections 2–4: a start's author at the event; a finish's author copied from the start; matched, different or unestablished; a conflict downgrades a match | B1.1, B2.4.2, B6.3 |
| U2 Reported-child mark | Section 7 "Capture": on the `subagent` finish row, `session_id` null, written at the event | B1.6 |
| U3 `recipientLifetime(finishSeq, c, nativeRow(c))` | Section 7: matched only with a mark, a comparable equal fingerprint of c's row from the snapshot that admitted c into E(X), and no conflict on c's ID. The fingerprint includes the ID | B2.4.4, B6.4 |
| U4 Sealed, lifetime-bound handles | Section 6: resolution requires the current tag; an older response cannot make a superseded association actionable | B6.6, B10 |
| U5 Route rule for unestablished rows | Section 5: shown qualified, never supporting a link | B1.1 |
| U6 Capability `session-fingerprint-read` | Section "Advisory identity" and F2 | Release gate |

**Proceeds now without ADR-014.**
- Part A.
- Isolated synthetic Part B fixtures that need no mark: D3 to D9, D11 to
  D14, D17 and D18.

The binding fixtures (D1, D2, D10, D15, D16, D19 to D24) may use a test
double of U1–U4 for development only. A double never counts as release
evidence.

**Open question to the generation owner (C1).** Section 7 reads "the hook's
output metadata". For an `error` finish, the after-hook-visible value is
`error.metadata` (H8). Please state whether section 7 covers C1. Reading it
is within OC-003's "at dispatch finish, the reported child of that exact
call". Until it is confirmed, failed calls are unbound.

**Not requested: progress capture (C2).** Holding `session.tool.progress`
values (H14) would be a new capture or access of host evidence beyond the
hook output at finish.
- BR-010 at `ed95113b` authorizes nothing "beyond the reported-recipient
  check and OC-003's private fingerprint exception".
- The grants `9d6784a9` and `b5ac80ef` do not include it.
- So C2 is **not part of this contract**, and no grant is inferred.
- A failure after progress whose hook output lacks a string `sessionID`
  stays unbound, with family navigation only.
- Adopting C2 would need an operator decision first. H14 and D25 are kept
  only as the record of what such a decision would need.

**Inconsistencies to resolve before release.** These were found against
`4a51f9e` and are flagged to the generation architect and ADR-013's owner.
None is resolved by assumption here.
- **I1. ADR-013 rule 1, internal.** It says both "every member of E(X) that
  no call in the read links to gets one note" and "Historical tool facts
  carry no child ID, so every eligible child in retained history gets a
  note, whatever Dispatch A decides". The second sentence contradicts the
  first once Part B links exist. ARS-023 follows the first.
- **I2. Note withholding for a known-replacement parent.** ADR-014 section 5
  and ADR-013 say that if X has a known replacement, a child note "also
  needs a matched reported-child link". But under rule 1, a child that a call
  links to gets no note. So the condition is never met, and every child of a
  known-replacement X loses its note.
  - That includes legacy children, whose calls have no marks. BR-010 says
    older calls without a fingerprint "keep the tool activity and
    independently supported family navigation".
  - BR-013 says to preserve "family links on their own evidence", but also
    that "where a safe read depends on an unsupported association, that part
    is unavailable".
  - QA `18e692cf` also lists "independent family edges" among the
    corrections it holds ADR-014 for.
  - Whether withholding is intended needs the generation owner, and if it
    conflicts, the requirement owner. ARS-023 B7 defers to whatever ADR-013
    decides, and never uses a link to admit a member.
- **I3. Stale references in ADR-014 section 7.** It cites "ARS-023 H5" for
  the after-hook rewrite; it is H6 here. It cites "B0's three conditions";
  that is B6 here. It also says "the other branch also uses the number
  ADR-014"; this decision is already ADR-015.
- **I4. Coverage limit L2.** Marks exist only where the fingerprint reader
  is bound, which today is launch form P1 only. Part B links therefore exist
  only for calls finished in such processes. This is accepted as
  best-effort, but DS-004's coverage passage must say so.
- **I5. Usable handle.** ADR-014 says "a usable handle exists, which is
  always true under section 6". ARS-023 still requires the ARS-022 title
  state, so a control is usable only when ARS-022 issues one. This is not a
  conflict, but the binding needs both.

**Constraints (unchanged by delegation).**
- ARS-023 never receives a fingerprint, key, slug or creation time.
- No raw identifier appears in a response, log, warning, URL, browser
  state, derived report or the wire (OC-003).
- Equality is never presented as proof of uniqueness.
- A reported recipient is never family evidence and is never counted
  (BR-012).

**Evidence required from the generation owner for release.** All of these
come after ADR-014 passes QA:
- ADR-014 P-12 (reported child);
- P-8 (older response);
- P-14 (privacy);
- P-9 (failures);
- P-15 (placement unchanged).

### B10. Wire

```text
dispatch: null | { outcome: "completed" | "error" | null,
                   reported_recipient: null | { handle, title } }
```

- Non-null `reported_recipient` appears only on a start bound under B6.
  - The handle is ADR-014 section 6's sealed, lifetime-bound handle, at most
    128 base64url characters, as amended into ARS-022.
  - The title follows ARS-022 and ADR-013 rule 8.
- No reason, count, mode, slug or fingerprint.
- Journal route only; the entry-detail route has no `dispatch` key.
- The page labels the control **Reported recipient**, with the fixed
  best-effort qualification (B6; wording DS-004).

## Coverage

| Situation | Outcome |
| --- | --- |
| New completed call; at the final release: unique eligible pair, author classes of s and e matched to X, reported-child mark, c ∈ E(X) independently, `recipientLifetime` matched; host lookup: one part, status agrees, names non-fork child c of X; handle | Bound on the start |
| Author class of X's rows changes between the base and the final release (for example a conflict on X) | Only the affected rows change; their calls are unbound if no longer matched |
| Conflict on c detected before the final release | Every start bound to that lifetime of c is unbound |
| Candidate appears only after the base snapshot | Unbound in this answer (not looked up) |
| Two new calls name c | Two bound starts |
| Legacy finish, or finish captured without a bound fingerprint reader (no mark) | Unbound; family navigation per ADR-013 |
| Start or finish author mark unestablished | Start shown qualified by Part A; not a candidate |
| Start or finish author mark different | Excluded from X (ADR-014 section 5) |
| Hook after Loom's rewrote the report | `different`; unbound |
| Hook before Loom's rewrote it to another eligible child of X | Bound to that child (reported limit) |
| Child recreated with a different slug or creation time | `different`; unbound; the replacement's navigation per ADR-013 |
| Child recreated with identical ID, slug and creation time | Matched residual (ADR-014 L1); qualified |
| Child replaced between selection and the finish hook | Mark describes the replacement (ADR-014 L4); residual |
| Conflict on c's ID (fp1, fp2, fp1) | `unestablished`; unbound |
| Failed call with string `error.metadata.sessionID` | Bound only if ADR-014 confirms C1 and all conditions hold |
| Failed call after progress, with no string `sessionID` in the hook-visible `error.metadata` | Unbound (progress capture is not granted) |
| Pre-progress refusal | Unbound; no child |
| Start without finish; unpaired; other observer epoch | No candidate; A2 outcome `null` |
| Finish without start | No dispatch; shown as a finish; no author mark |
| Loom key or part key not unique | Unbound (`NULL` in-engine for the part key) |
| Names X, X's parent, X's sibling, a grandchild, a fork or an unrelated Session | Unbound |
| Child ineligible (any ADR-013 or Family A reason) | Unbound; indistinguishable from a missing part |
| X has a known replacement | Per ADR-013 and ADR-014 section 5 (see B9 I2) |
| Pair no longer final at the final release | That call unbound |
| Fingerprint read capability absent or failing | Every call unestablished; unbound; not a source failure |
| Optional source failure | First page: `outcomes-only` chain. Later page: interrupted, Retry in the same mode (B8) |
| Optional and mandatory failure together | Mandatory rule wins (B8) |
| Consumed prefix differs (outcome, binding, order or mode) | Changed read; start fresh |
| Mandatory failure | Journal and ADR-013 rules |
| ADR-011 latch in a batch | Reader latched for every route |

## Compatibility

- **Qualification gates (unchanged in kind).**
  - The `dashboard-dispatch-recipient` capability may be listed in an
    unreleased, non-activated qualification candidate solely to run the stock
    proof.
  - A release lists it for a build only with all of these:
    - that build's passed D, S and S-D record IDs;
    - ADR-014's B9 evidence;
    - `session-fingerprint-read` listed for the same build;
    - ADR-014 accepted after QA;
    - B9 I1 and I2 resolved.
  - Part A needs no capability, and adds no native dispatch lookup.
- **Versions.** H1–H14 are re-read for any new version. A change returns to
  the architect.
- **Drift.** R1–R3 refuse it.
- **Wire.** A2 and B10 share the `dispatch` key. Owner and page ship
  together, as does ADR-014's ARS-022 handle change.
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

**Part A.** A3, P1–P8.

### Part B fixtures

**Setup.**
- Real SQLite under Bun 1.4.4 and SQLite 3.53.4, following the ADR-011 W7
  rules.
- DDL taken verbatim per profile, with synthetic rows.
- ADR-014's marks and `recipientLifetime` (F1 to F3, F6), or a test double
  conforming to B9 U1–U4 until they exist. A double never counts as release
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
  - only if ADR-014 confirms C1: a marked failure whose
    `error.metadata.sessionID` was set by a hook is bound.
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
- **D14 chain, precedence and order:**
  - an optional failure on page 1 gives an `outcomes-only` chain, whose
    later pages issue no R1–R4;
  - an optional failure on page 2 of a `recipients` chain is interrupted,
    with Retry in the same mode. The kept rows are unchanged, and nothing
    restarts automatically;
  - the same optional failure injected deterministically makes the fresh
    chain's page 1 `outcomes-only`, which then reaches every page (no loop);
  - an optional and a mandatory failure in one answer give the mandatory
    treatment only;
  - a mandatory failure on page 2 is interrupted, with Retry;
  - a consumed-prefix change (outcome, binding, order or mode) gives "This
    view changed";
  - batches completing out of order give the same ordered sequence;
  - Back returns to the exact start.
- **D15 notes:**
  - a member with no usable control keeps whatever ADR-013 gives it;
  - `unestablished` never suppresses a note;
  - dispatch never creates a note.
- **D16 final release:** between the base snapshot and the final release,
  do each of these in turn:
  - add a second eligible finish with a candidate's key: only that call is
    unbound;
  - add an ineligible row with that key (for example, a different author
    class): nothing changes;
  - record a conflict on X's own ID that changes the author class of a
    candidate's start, with no change to its stored rows or marks: that call
    is unbound;
  - record a conflict on c's ID: **every** start bound to that lifetime of
    c, including repeated calls, is unbound;
  - make a new pair final only after the base snapshot: it is unbound in
    this answer;
  - append facts after `b`: nothing changes in this answer.

  In every case, notes, order, page window and hash are computed after the
  bindings, in the same synchronous turn.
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
    candidate, and Part A shows it qualified;
  - a different author mark excludes the row;
  - a finish with no matched start has no author mark and never binds.
- **D20 restart and stale:**
  - a marked call still binds after a Loom and host restart, with a fresh
    sealed handle;
  - an unmarked older call stays unbound with family navigation;
  - a `different` result established between two pages is not undone by a
    slower response for the earlier page.
- **D21 detected replacement:**
  - with equal slug and creation time, a conflict on c's ID gives
    `unestablished`, and the call is unbound;
  - a delayed response after the detected replacement does not bind.
- **D22 OC-003 channels (composition with ADR-014 P-14):** every response,
  log, URL, browser state and derived report is scanned. None holds a slug,
  fingerprint, key or recipient ID beyond the issued handle.
- **D23 not family evidence:** a binding changes no E(X), note eligibility,
  B1 or BR-012 figure.
- **D24 handle after mismatch:** issue a bound control, replace the child,
  then follow the earlier control. It does not open the replacement
  (ADR-014 section 6).
- **D25 no progress capture:** static and fixture checks find no
  subscription to `session.tool.progress`, and no held progress value, in
  dispatch or ADR-014 capture code (C2 is not granted).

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
`recipientLifetime` and handles, against D1, D2, D8, D10, D14, D15, D16
and D19 to D25. This starts only after ADR-014 passes QA.

## References

- Operator decisions `9d6784a9` and `b5ac80ef`.
- Requirements `ed95113b`.
- ADR-014 and ADR-013 at `4a51f9e` (branch
  `arch/adr-013-family-enumeration-e3d57090`; proposed; QA `18e692cf`
  failed, held).
- QA `0b7c1d9a` and concerns `b37e852e`, `421747c9` on `cfe81ad`, applied
  in revision 4.
- DS-004 at `4efef7af`, "Isolated Part A · calls without recipients".
- [ADR-008](../decisions/adr-008-assignment-prompt-launch-and-return-sources.md),
  amended by ADR-015.
- [DS-004](../../design/design-spec/ds-004-loom-ltd-journal.md) at `4efef7af`.
