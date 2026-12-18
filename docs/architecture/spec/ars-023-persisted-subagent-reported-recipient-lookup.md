---
type: Architectural Specification
title: "ARS-023 — Dispatch occurrences in the Timeline and the reported-recipient lookup from the persisted subagent tool part"
description: "Part A, independently implementable now: which retained subagent calls become dispatch occurrences in the parent Timeline, their outcome enrichment, paging identity and wire, with no SQL and no recipient. Part B, blocked on a stated identity dependency: the read-only in-engine session_part check inside ADR-011 snapshots, its guards, the only values that reach Loom, per-key binding against ADR-013's eligible family, usable-link note suppression, optional-failure behavior, fanout strategy and evidence."
tags: [loom, dashboard, sessions, dispatch, sqlite, opencode, specification]
timestamp: 2026-12-18T00:00:00Z
---

# ARS-023 — Dispatch occurrences and the reported-recipient lookup

**Status:** Proposed contract, second revision. It answers the static
critique of `6399a1c` (critic session `ses_d772a4144ffe4sbhpKSTjQ9VC1`, no
result record). It realizes
[ADR-015](../decisions/adr-015-reported-dispatch-recipient-from-persisted-subagent-part.md).
- **Part A** can be implemented now. It uses no SQL and releases no
  recipient.
- **Part B** is blocked until the identity dependency B0 is met. The
  identity owner's ADR-014 is held (critic QA `b5a704d3`), and nothing in
  this document assumes its rejected mechanism. In particular, there is no
  stored recipient mapping and no presumed lifetime predicate.

Nothing is implemented, qualified, installed or activated. Loom Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5`. Grant: operator decision
`9d6784a9-cf6b-4d1f-9d34-fb2ee24e82a8` (Dispatch A), as written into BR-010
at `93e7d77c`.

**What the sides agree on.**
- **Part A.** Every retained `subagent` call start of Session X is shown as a
  dispatch at its own time. It is enriched with its paired outcome. It never
  carries a recipient.
- **Part B**, once B0 is met. For a call whose start and finish are a unique
  eligible pair, the owner asks SQLite, inside ADR-011's read-only snapshot,
  whether exactly one persisted part has that call's key and names an
  existing non-fork child of X. Loom receives at most that child's ID, and
  only when the key is unique. The start occurrence shows **Reported
  recipient** only if the child is in E(X), the identity dependency holds,
  and the control is usable. Every other outcome leaves the call unbound,
  with no reason shown.

**Example (Part A).** X starts `subagent` at 10:02, `read` at 10:03, and
`subagent` again at 10:05. The second subagent call ends in an error at
10:06. The Timeline shows two dispatch occurrences, at 10:02 (outcome
completed) and 10:05 (outcome error), plus each finish at its own time.
Every eligible child of X has its family note.

**Example (Part B, bound).** In the same journal both starts' keys are
unique, and each matches one part naming `ses_C`, a non-fork child of X in
E(X). B0 holds for both. Both starts show **Reported recipient** with
`ses_C`'s handle, and `ses_C` has no note.

**Example (Part B, unbound).** A third call's part names `ses_S`, a child of
X's parent: X's sibling, not X's child. The in-engine join returns `NULL`.
The start shows no control and no hint.

## Purpose and scope

In scope:
- dispatch occurrences, their outcome and identity across pages (Part A);
- lookup candidates, the SQL and its guards, what crosses into Loom,
  binding, note suppression, failure classes, fanout strategy, the wire and
  evidence (Part B).

Out of scope, owned elsewhere:
- family membership, notes, paging and handles (ADR-013);
- Session generations and journal attribution (identity owner, ADR-014,
  held);
- wording (DS-004);
- placement (ADR-011);
- profiles (ADR-012).

Grants nothing beyond Dispatch A: no part content, prompt or result to
Loom, no retained receipt or recipient mapping, no native write and no
wider access.

## Derived from

- [ADR-015](../decisions/adr-015-reported-dispatch-recipient-from-persisted-subagent-part.md).
- [BR-010](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md)
  at `93e7d77c`: "Dispatch in the Timeline", "Reported recipient (Dispatch
  A)", "Immediate family limit (Family A)", "Specification choice" and their
  verification paragraph.
- [BR-013](../../requirements/requirements/learning-retrospectives/br-013-separate-session-generations.md)
  at `93e7d77c`.
- DS-004 at `8cb7dcb7`: "Dispatch and family navigation".

## Depends on

- [ADR-007](../decisions/adr-007-retained-session-journal-and-entry-evidence.md):
  eligible retained facts, the full start-and-finish pairing predicate, one
  Loom snapshot per answer. Pairing requires the same observer epoch
  (`src/retained-journal.ts:193`; `src/store.ts:481–517` at `168b104d`).
- ADR-013 (`arch/adr-013-family-enumeration-e3d57090`): E(X), the Family A
  limit, the merged occurrence sequence, chain mode, handles.
- [ADR-011](../decisions/adr-011-database-workspace-admission.md) and
  [ADR-012](../decisions/adr-012-opencode-host-compatibility-profiles.md),
  as amended by ADR-015 (Part B only).
- [ARS-022](ars-022-session-title-identity.md): `{ handle, title }`.
- **Identity owner** (architecture session `ses_d77b96160ffemJ8mQpqeDIRwWg`):
  - the journal's generation-aware eligibility, which Part A and Part B
    take as given;
  - the dependency B0, which Part B needs.

## Host facts relied on

Read at OpenCode `v2.5.1` (`d98c6c183c72d0f9aa66108721b2a27c04936df2`) and
`v2.6.1` (`a16cfc2336b4e7a1f9ce2f0f9b218eb35c22a222`). Lines are `core/src/…`.
None of these facts has been observed on an installed host; the stock proof
in Part B does that.

| # | Fact | 2.5.1 | 2.6.1 |
| --- | --- | --- | --- |
| H1 | `session_part (message_id TEXT NOT NULL, session_id TEXT NOT NULL, ordinal INTEGER NOT NULL, type TEXT NOT NULL, call_id TEXT, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL)`, primary key `(message_id, ordinal)`, index `session_part_session_message_idx (session_id, message_id, ordinal)`, foreign keys `ON DELETE CASCADE` to `session_message` and `session_v2` | `session/sql.ts`; migration `20261029002625_session_part` | identical; none of the three added migrations touches it |
| H2 | `PRAGMA foreign_keys = ON`: deleting a Session deletes its parts | `database/database.ts:46` | file identical |
| H3 | Part row: `type = data.type`, `call_id = data.id` for tool parts, `data` is the whole part (`type`, `id`, `name`, `time`, `state`, …) | `session/projector.ts:61–70` | `:62–71` |
| H4 | On `session.tool.success` the state becomes `completed`, copying the event metadata. On `session.tool.failed` it becomes `error`, copying the event metadata. Neither applies once the state has left `running` (or `streaming` for a failure) | `session/message-updater.ts:363–400` | `:365–400` |
| H5 | **Success metadata** is what remains after every plugin `execute.after` hook | `tool.ts:288–303`; `runner/publish-stream-event.ts:599–616` | `tool.ts:289–304` |
| H6 | The `subagent` tool's own success metadata is `{ sessionID: child.id, status: "running" }` | `tool/plugin/subagent.ts:188–194` | `:212–217` |
| H7 | **Failure metadata** is `failureSnapshot(progress, error.metadata)`: the call's last progress value merged with the after-hook-visible error metadata, the latter winning per key | `runner/step.ts:172–173`; `runner/publish-stream-event.ts:121–125,385–401` | `runner/step.ts:168–179`; `:390–407` |
| H8 | `subagent` publishes progress `{ sessionID: child.id, status: "running" }` only after: the depth limit, agent resolution, permission, and the existing-child parentage check (or child creation) | `subagent.ts:94–163` | `:≈118–187` (progress at `:187`) |
| H9 | Progress is ephemeral and never persisted, except through H7 | `runner/publish-stream-event.ts:585–596`; `runner/live-tool-metadata.ts:8` | `:594–599` |
| H10 | The hook's `messageID` is the assistant message ID and its call ID is the provider call ID, the part's key values | `runner/step.ts:137–142`; `tool.ts:250–255,699–706` | `runner/step.ts:134–136`; `tool.ts:705–707` |
| H11 | A fork copies the parent's parts with the same `call_id` into the fork, which has `parent_id: null` | `projector.ts:301–316` | `:303–317` |
| H12 | Parts are rewritten or deleted when message content is replaced | `projector.ts:544–559,788` | `:548–559,789` |
| H13 | `subagent` has `codemode: false`. Nested calls get their own IDs (2.6.1: `call_<messageID>_…`) and no part row. Whether a nested call can reach `subagent` is unverified | `subagent.ts:76`; `tool.ts:389–407` | `:88`; `tool.ts:829–841` |

**Consequences used below.**
- **Refusals carry no recipient.** By H7–H8, a refusal before progress has
  no progress-derived `sessionID` and no child was created or selected.
  This covers the depth limit (2.5.1 default depth 1, 2.6.1 default depth 2),
  an unknown or primary agent, a permission denial, a missing session and a
  session that is not X's child. Unless an after-hook adds one, its
  persisted failure metadata has no `sessionID`.
- **Later failures carry the progress value.** A failure after progress,
  such as a prompt failure or an abort, persists the progress `sessionID`
  unless an after-hook overrode it.
- **Both are reported values.** Success metadata (H5) and failure metadata
  (H7) can both be changed by plugins. The label stays **Reported
  recipient**.
- **Older messages may have no part.** Whether assistant messages written
  before migration `20261029002625_session_part` have part rows is
  unverified. Such calls fail Part B and stay unbound.

## Part A — Dispatch occurrence projection (no SQL, no recipient)

Part A depends only on ADR-007, ADR-013 and the journal's eligibility rule
in force. It makes no database read and releases no recipient. It can ship
while B0 is pending.

**A1. Input.** The answer's one Loom snapshot of X's eligible retained facts
on the retained scope. The journal's generation-aware eligibility is applied
by its owner. Part A does not re-derive it. The witness fallback (ADR-005 §B)
has no Part A enrichment.

**A2. Dispatch occurrence.** Every eligible **start** fact of X with
`phase = "started"` and `tool = "subagent"` (exact, case-sensitive) is a
dispatch occurrence. It is placed at the start fact's position in ADR-013's
merged sequence. Its time is the start's recorded time.
- A finish fact is never a dispatch occurrence. It stays its own occurrence
  at its own time, as ADR-007 shows it ("a finish time alone dates only the
  finish").
- A finish with no eligible paired start never creates a dispatch
  occurrence. **No start is invented.**
- Failed calls are preserved as facts. Their start is a dispatch occurrence
  like any other.

**A3. Outcome.** A dispatch occurrence's `outcome` is the host status
(`"completed"` or `"error"`) of its finish, when ADR-007's full pairing
predicate holds both ways in this snapshot. Otherwise it is `null`. `null`
covers no finish yet, an unpaired finish and an ambiguous pair. Outcome says
only what the host status says, never task or assignment success (ADR-007).

**A4. Identity across pages.** A dispatch occurrence's identity in ADR-013
rule 4 is the start fact's identity plus its `outcome` and `target`. In Part
A `target` is always `unbound`. A change in outcome between pages, such as a
finish arriving, changes a consumed identity. That is a changed read: the
chain starts fresh, and a stale control is never replayed. The enrichment
belongs to exactly that start occurrence on every page where the start
appears. It is never moved to the finish, or to another call with the same
child.

**A5. Notes.** With no recipient, every member of E(X) gets ADR-013's family
note.

**A6. Wire (journal route only).** Every tool-call entry of the journal
response carries exactly one added key:

```text
dispatch: null | { outcome: "completed" | "error" | null, reported_recipient: null }
```

- `dispatch` is non-null exactly on A2 occurrences, and `null` on every
  other entry.
- In Part A, `reported_recipient` is always `null`.
- The **entry-detail route is unchanged**: it carries no `dispatch` key and
  no recipient, and it never exposes a target.
- Owner and page reject any other key (closed wire).

**A7. Conformance (Part A).** Every case also asserts that no `session_part`
or other host database statement was issued.
- **P1.** Two `subagent` starts separated by `read`: two dispatch
  occurrences at the start times, finishes at their own times.
- **P2.** A start with an error finish: outcome `error`. A start with no
  finish: outcome `null`.
- **P3.** A finish with a missing or unpaired start: no dispatch occurrence.
- **P4.** A finish arriving between page 1 and page 2: a changed read.
- **P5.** The entry route for a dispatch start: no `dispatch` key.
- **P6.** Every E(X) member has a note.
- **P7.** The witness fallback: no `dispatch` enrichment.

## Part B — Reported recipient (blocked until B0)

### B0. Identity dependency (owner: identity architect)

Part B releases nothing until the identity owner provides, by a mechanism
of its choosing and within an accepted grant, an answer to **one question
per candidate**. Neither a stored recipient mapping nor any particular
predicate is assumed here.

Let:
- s and e be the candidate's paired start and finish, in Loom's recording
  order;
- c be the child ID returned by B4;
- G(c) be c's generation as **admitted in this answer** for E(X).

> **Q-B0.** Is G(c) the generation of ID c that existed when the call's
> tool execution selected or created c?

The selection or creation happens strictly between s and e (H8 and H5/H7),
so equivalently:
1. at most one generation of c began within [s, e];
2. no generation of c ended within [s, now];
3. G(c) is the generation alive at e.

Q-B0 has two answers: `established` or `not-established`. Anything
unavailable is `not-established`. It must be answered **without** the
call's recipient as input.

The answer must not rest on equal IDs, titles, parents or creation times
(BR-013). The three cases the mechanism must decide correctly:

| Case | What makes it hard | Required answer |
| --- | --- | --- |
| **First launch before the child writes** | c was created inside [s, e]. Loom holds no record of c at all; the only native evidence is c's row. A mechanism that opens a generation at c's first Loom record has nothing to open | `established` when c is unchanged since its creation inside [s, e]; otherwise `not-established` |
| **Empty child** | c never writes. No later Loom evidence for c ever arises | Same as above, at any later answer |
| **Delayed finish versus recreated ID** | e is recorded well after c was selected. c may be deleted and recreated, with the same ID and the same parent, inside (s, e) or after e. A rule anchored at e alone would accept a replacement created inside (s, e) | `not-established` whenever any boundary in conditions 1–3 occurred, or cannot be excluded |

A finish recorded in another process is already excluded, because pairing
requires the same observer epoch. That rule bounds [s, e] to one Loom
process, but within that process the interval can still be long (H5 runs
after hooks; prompt admission can wait).

**The caller side is not a B0 question.** That s and e belong to X's
admitted generation is the journal's eligibility rule (A1). The host fact
that X's current row still has the part (H2 cascade) is a necessary
condition (B7), never a sufficient one. Message-ID reuse by import is
unverified.

If the identity owner resolves BR-013 by a scoped revision instead of a
mechanism, the requirement owner must state whether reported links are
covered. Until then, Part B is blocked.

### B1. Candidates

A start `s` and finish `e` of X are a candidate pair if and only if all of
these hold in the answer's full current Loom snapshot (all of X's facts, not
only the page):
1. both are eligible retained facts of X (A1), attributed to X's admitted
   generation;
2. `s.tool = e.tool = "subagent"`, `s.phase = "started"`,
   `e.phase = "finished"`;
3. ADR-007's full pairing predicate holds both ways: `e.start` is `s` and
   `s.finish` is `e`;
4. `e.status` is `"completed"` or `"error"`;
5. `message_id` and `call_id` are strings of 1 to 200 UTF-16 code units, with
   no U+0000;
6. **the Loom key is unique**: exactly one eligible start and exactly one
   eligible finish of X, of any tool, carry this (`message_id`, `call_id`).

There is **no candidate-count cutoff**. Every candidate is looked up under
B2.

### B2. Reader operation and fanout strategy

`recipients(X, keys)` runs ADR-011's per-read order unchanged for each
**batch**. A batch is at most 50 (`message_id`, `call_id`, `status`) triples,
in candidate order. The order for a batch is:
1. the gate;
2. the section 3 proof;
3. section 4 steps 1–5;
4. steps R1–R4 below;
5. section 4 steps 7–8: `journal_mode`, `COMMIT`, finalization, the
   post-close proof, release check and latches.

**Batch rules.**
- Each batch is one synchronous turn, as ADR-011 requires.
- The owner yields to the event loop between batches, so the host's thread
  is blocked for at most one batch at a time.
- A page with N candidates makes ⌈N / 50⌉ snapshots.
- Nothing is cached between batches, pages or answers.
- Zero candidates means no snapshot.

**Consistency.**
- Each key's result comes from exactly one snapshot.
- No atomicity is claimed across keys or batches, as with ADR-013's
  placement batches.
- A change between pages is caught by the occurrence identity (A4) as a
  changed read.

The total cost is linear in N. Whether it is acceptable is S-D's question.
A limit is an operator decision, not a default (see "Decision gaps" in
ADR-015).

### B3. Schema guard (R1–R3)

These run once per snapshot, before R4. Any mismatch makes the read
unavailable with reason `dispatch-schema`. No statement reads `session_part`
rows, and nothing latches.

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
  must return exactly `(parent_id, TEXT)` and `(fork_session_id, TEXT)`.

**Virtual-table rationale.** The only virtual tables used are the built-in,
eponymous pragma tables `pragma_table_info` (already used by ADR-011) and
`pragma_index_info`. Both come from the same `pragma.c` virtual-table module.
That module finalizes its internal statement when its cursor closes
(`src/pragma.c:2939–2953` at SQLite 3.53.4, as ADR-011 cites). That cursor
closes when the outer statement is finalized. So neither creates a statement
outside Bun's tracking, and neither can leave the connection busy at
`close(true)`.

The earlier `json_each(?)` input is **removed**. Keys are passed as a fixed
`VALUES` list (R4), so no table-valued function and no parsing of
Loom-supplied JSON is involved.

`PRAGMA trusted_schema = 0` restricts functions and virtual tables used
inside schema objects (views, triggers, defaults, index expressions). It does
not restrict them in a top-level statement. The host schema adds no view,
trigger or expression index on these tables. Fixture D11 checks every
statement under `trusted_schema = 0`.

### B4. Lookup statement (R4)

One fixed statement, one prepare site. Its text is generated once at build
time from the fixed rows shown.

```sql
WITH k(i, mid, cid, st) AS (VALUES
  (0, ?2, ?3, ?4), (1, ?5, ?6, ?7), … , (49, ?149, ?150, ?151)),
n AS (
  SELECT k.i, k.mid, k.cid, k.st,
    (SELECT count(*) FROM session_part AS p
       WHERE p.session_id = ?1 AND p.message_id = k.mid AND p.call_id = k.cid) AS part_rows
  FROM k WHERE k.mid IS NOT NULL)
SELECT n.i AS i, n.part_rows AS part_rows,
  CASE WHEN n.part_rows = 1 THEN (
    SELECT s.id FROM session_part AS p
      JOIN session_v2 AS s ON s.id = json_extract(p.data, '$.state.metadata.sessionID')
    WHERE p.session_id = ?1 AND p.message_id = n.mid AND p.call_id = n.cid
      AND p.type = 'tool'
      AND json_type(p.data, '$.id') = 'text' AND json_extract(p.data, '$.id') = n.cid
      AND json_type(p.data, '$.name') = 'text' AND json_extract(p.data, '$.name') = 'subagent'
      AND json_type(p.data, '$.state.status') = 'text' AND json_extract(p.data, '$.state.status') = n.st
      AND json_type(p.data, '$.state.metadata.sessionID') = 'text'
      AND s.parent_id = ?1 AND s.fork_session_id IS NULL)
  END AS recipient
FROM n ORDER BY n.i
```

**Parameters.**
- `?1` is X's ID.
- Each row binds `message_id`, `call_id` and the Loom finish status
  (`completed` or `error`).
- Unused rows bind `NULL` and are dropped by `WHERE k.mid IS NOT NULL`.

**Statement rules.**
- **A non-unique key returns `NULL` in-engine.** `recipient` is computed only
  when exactly one part of X has the key, so an ambiguous key never yields an
  ID.
- **Status must agree.** The part's state status must equal the Loom finish
  status. A disagreement is conflicting evidence and yields `NULL`.
- **The relation is to X.** `s.parent_id = ?1 AND s.fork_session_id IS NULL`
  selects a non-fork creation child of X.
  - X itself, X's parent, X's **sibling** (another child of X's parent), a
    grandchild, a fork and an unrelated Session all yield `NULL`.
  - A fork's copied parts (H11) never match, because they belong to the
    fork's ID and the fork's children are not named by them.
  - An **eligible other child of X**, one that is not the child the call
    actually used, is a valid match if a plugin rewrote the report. That is
    the accepted "reported" limit.
- **No other data is read.** No other column, table or JSON path is read,
  including `session_message`, `$.state.input`, `$.state.content`,
  `$.state.error` and `native`.

**Result acceptance (after close).**
- Rows equal the bound non-null rows.
- `i` covers them exactly once.
- `part_rows` is an integer ≥ 0.
- `recipient` is `NULL` or a string of 1 to 200 code units, and is `NULL`
  whenever `part_rows ≠ 1`.

Anything else makes the read unavailable with reason `dispatch-result`.
Nothing partial is used.

**What reaches Loom.** Integers, and the primary key of an existing
`session_v2` row that is a non-fork child of X. That key is never text taken
from a part, even if a plugin rewrote the metadata into arbitrary text.
SQLite reads and parses the matched rows' full `data` inside the
connection's memory, which is released at close. Nothing from it is
returned, logged, stored or sent.

### B5. Engine effects and latches (compound)

R1–R4 are read statements in ADR-011's read transaction. ADR-011 section 5
applies unchanged: no write, no WAL frames, no deletion, no checkpoint, no
sidecar.

**Errors.** `dispatch-schema`, `dispatch-error` (any SQLite error, such as
malformed JSON) and `dispatch-result` never latch. The SQLite message text
is never read into a response or log.

**Compound latches.** A `recipients` batch shares ADR-011's reader. Every
ADR-011 latch condition therefore applies to it **and latches the shared
reader for the owner's lifetime**:
- finalize, rollback or close throws;
- a lost or changed host lock row;
- `close-residue`;
- `release-unverifiable`;
- an engine-contract failure.

An optional dispatch read can therefore make placement, and so the catalog,
journal admission, family and statistics, unavailable on every route. This
is deliberate: those conditions mean Loom may be holding host locks or
descriptors, whatever statement ran. They must stop all further opens.

B2's batching multiplies the number of snapshots, and with it the exposure
to such events, by ⌈N / 50⌉ per page. S5 must therefore run at concentrated
fanout.

### B6. Binding rule

A candidate (s, e) with result `(part_rows, recipient)` is **bound** to c if
and only if all of these hold:
1. `part_rows = 1` and `recipient = c`;
2. c ∈ E(X) in this answer, under the Family A limit. Over the limit there
   is no E(X) and nothing binds;
3. Q-B0 is `established` for (s, e, c);
4. a **usable control** exists: a Session handle for c is issued in this
   answer (ADR-013 rule 8) with its ARS-022 title state.

Otherwise the candidate is unbound. The binding attaches to the **start
occurrence** s only.

The rule is evaluated per key and nothing propagates:
- a bound start never binds another start to the same child;
- an unbound start never removes another start's binding;
- two bound starts to one child are two occurrences.

**Failed calls.** A failed call (`error`) binds only through its own
persisted failure metadata (H7). A refusal before progress (H8) has no
child and normally no `sessionID`, so it stays unbound.

### B7. Note suppression only after a usable link

An E(X) member c loses its family note only if at least one start occurrence
in the whole recomputed sequence is **bound** to c under B6, including a
usable control. A binding without a usable control, or any unestablished
condition, keeps the note. The suppression decision is made after B6 and
never on R4's result alone.

The host part existing under X's current row (H2) is required by R4's key
match. It does not substitute for B6.3.

### B8. Failure classes and chain modes

The mode is decided on a chain's first page.

**Mandatory failures.** Failure of the Loom snapshot, or of the journal's
generation-aware eligibility or attribution, follows the existing journal
and ADR-013 rules: unavailable or witness fallback on a first page,
interrupted with Retry on a later page. Dispatch adds nothing to these.

**Optional failures.** Each of these is an optional failure:
- the capability is absent;
- the reader is unbound or unavailable for a batch;
- a non-latching dispatch error;
- Q-B0 is unavailable;
- a handle cannot be issued.

They never make the journal unavailable or interrupted on their own.
- **First page:** the chain runs as Part A only. No recipient appears
  anywhere in the chain, and every E(X) member gets its note.
- **Later page of a chain with recipients:** a consumed occurrence's target
  can no longer be verified, so it is a **changed read**. The chain starts
  fresh and its mode is decided again. A stale control is never replayed.

**Latching failures.** B5's latches are optional for dispatch. Their effect
on placement is mandatory for every route, as ADR-011 states.

### B9. Wire

Part A's key, with `reported_recipient` filled:

```text
dispatch: null | { outcome: "completed" | "error" | null,
                   reported_recipient: null | { handle, title } }
```

- `reported_recipient` is non-null only on a start occurrence bound under
  B6. Its handle and title follow ARS-022 and ADR-013 rule 8, from the native
  record that admitted c into E(X).
- There is no reason, count, candidate flag or mode on the wire.
- The entry-detail route has no `dispatch` key. No route other than the
  journal releases a target.
- The page labels the control **Reported recipient**. Coverage wording
  belongs to DS-004.

## Coverage and failure behavior

| Situation | Outcome |
| --- | --- |
| Unique eligible pair, `completed`; one part, status `completed`, names a non-fork child of X in E(X); Q-B0 established; handle issued | Bound on the start |
| Same as above, `error`; persisted failure metadata names such a child (H7) | Bound on the start |
| Two calls name the same child | Two bound start occurrences |
| Refusal before progress (depth limit, agent, permission, missing or foreign session) | Unbound; no child; outcome `error` shown (Part A) |
| Start without finish, unpaired, or a pair of another observer epoch | Not a candidate; outcome `null` (Part A) |
| Finish without an eligible start | No dispatch occurrence; the finish is shown as such |
| Loom key not unique; part key not unique | Unbound; `recipient` is `NULL` in-engine for a non-unique part key |
| Part missing (H12, cascade, older messages, nested call) | Unbound |
| Status disagreement; name not `subagent`; `$.id` mismatch; not `tool` | Unbound |
| `metadata.sessionID` absent or not text | Unbound; nothing reaches Loom |
| Names X, X's parent, X's sibling, a grandchild, a fork or an unrelated Session | Unbound (`NULL` in-engine) |
| Names an eligible other child of X (report rewritten) | Bound to that child: the accepted reported limit |
| Child not in E(X) (any ADR-013 or B1 reason; Family A over the limit) | Unbound; indistinguishable from a missing part |
| Q-B0 not established | Unbound; the note stays |
| Handle bound reached | Unbound; the note stays per ADR-013 rule 8 |
| Optional failure on the first page / a later page | Part A only / changed read |
| Mandatory failure | Existing journal and ADR-013 rules |
| ADR-011 latch during a batch | Reader latched for every route (B5) |

## Compatibility

- **Qualification candidate versus release.** The
  `dashboard-dispatch-recipient` capability (ADR-012 §6) may be listed in an
  unreleased, non-activated **qualification candidate**, solely so the stock
  proof can run. A **release** lists it for a build only together with the
  record IDs of that build's passed D, S and S-D evidence. If the evidence
  fails, the release omits it, and that build runs Part A only. Part A needs
  no capability beyond the existing journal.
- **Versions.** H1–H13 are source-identical in the cited respects at both
  tags. A new version re-reads them (ADR-012 §4), and a changed fact returns
  to the architect.
- **Schema drift.** R1–R3 refuse it. A migration inventory mismatch already
  makes placement unavailable.
- **Wire.** `dispatch` is added in Part A, and `reported_recipient` stays
  `null` until Part B. Owner and page ship together (closed wire).
- **Rollback.** Removing the capability gives Part A only. There is no
  stored state.

## Security

**Trust.** Same-account plugins are trusted with the native store (ADR-004,
ADR-011, ADR-012). A plugin can make a call report another child of X (H5,
H7). This cannot be detected; the label limits the claim.

**What crosses into Loom.** Integers, and IDs of existing non-fork children
of X, only for unique keys. No prompt, result, error text or other part
content.

**Retention.** None. No row, column, cache or log entry is written for a
lookup or a binding. No recipient mapping is stored by any component for
this feature.

**Oracle.** Keys are Loom's own. An ineligible child gives the same `NULL`
or unbound result as a missing part, so nothing about an ineligible Session
is revealed.

**Disclosure added.**
- Part A: dispatch category (already implied by the visible tool ID) and the
  outcome on the start.
- Part B: the per-call reported binding.

## Conformance verification

These are obligations; none has run.

### Part A

P1–P7 (A7).

### Part B fixtures

**Setup.** Real SQLite under Bun 1.4.4 and SQLite 3.53.4, following the
ADR-011 W7 rules. The DDL is taken verbatim from each profile's migrations,
with synthetic rows and a fake Q-B0. Run every case per profile.

- **D1 exact.** Two completed calls to `ses_C`, separated by `read`: two
  bound starts; no note for `ses_C`.
- **D2 reuse and failure.**
  - A follow-up to `ses_C`: bound.
  - A failed call whose error metadata names `ses_D`, created by that call:
    bound on its start.
  - A depth-limit refusal (no `sessionID`): unbound.
- **D3 status.** Loom `completed` with part `error`, and the reverse:
  unbound.
- **D4 missing.** Part deleted (H12); caller deleted (cascade): unbound.
- **D5 uniqueness.**
  - Two part rows with one key: `recipient` `NULL` in-engine (asserted on
    the raw result) and unbound.
  - Two Loom starts, or two finishes, with one key: unbound.
- **D6 shape.** Name `task`; `$.id` mismatch; not `tool`: unbound.
- **D7 canary.**
  - `metadata.sessionID` as an object, array, number, non-ID string, and a
    string equal to an ID that is not a child.
  - Canaries in input, content, error and output.
  - Assert unbound, and the canary absent from every raw result value
    (prepare-site probe), response, ledger row, log and warning.
- **D8 relation.**
  - X; X's parent; X's sibling; a grandchild; nonexistent: `NULL`.
  - Fork with copied parts: `NULL` in the fork's Timeline.
  - Another eligible child of X: bound (the rewrite limit).
- **D9 equivalence (K1).** The named child is ineligible in each way (placed,
  other project, B1, Family A over the limit). Each response is
  byte-identical, after token mapping, to the missing-part case.
- **D10 Q-B0 cases with a fake identity answer.** Bound only when
  established:
  - first launch before the child writes;
  - empty child;
  - recreation inside (s, e) and after e;
  - delayed finish.
- **D11 guards and virtual tables.**
  - Column type change, missing index, missing `fork_session_id`:
    `dispatch-schema`, with no `session_part` row read (probe).
  - All of R1–R4 run under `trusted_schema = 0`.
  - The statement count Bun tracks returns to zero before `close(true)`.
- **D12 errors.** Malformed JSON gives `dispatch-error`. A malformed result
  gives `dispatch-result`. Neither latches; neither binds partially.
- **D13 latch.** An injected close throw during a batch latches the reader;
  the next catalog request is **Catalog unavailable**.
- **D14 chain.**
  - Binding lost between pages: changed read.
  - Optional failure on page 2: changed read, fresh chain in Part A mode.
  - Mandatory failure on page 2: interrupted, with Retry.
  - Back returns to the exact start occurrence, or "This view changed".
- **D15 note suppression.** Binding established but handle bound reached:
  the note stays. Binding with Q-B0 not established: the note stays.
- **D16 query plan (fixture only).** Both subqueries search `session_part`
  using `session_part_session_message_idx`.
- **D17 effects.** ADR-011's fixture effect checks hold with R1–R4.
- **D18 static.**
  - One prepare site per statement.
  - The allowlist names R1–R4.
  - There is no `json_each`, and no select of `data` beyond the R4 paths.
  - Closed wire; the entry route has no `dispatch` key.

### Part B stock proof (reviewer; per build `68a16c6e…` / `25c545e4…`)

**Setup.** Isolated and synthetic, as in Q-W `955b4a80`: driver S,
`--standalone`, a disposable data directory, synthetic canaries, no
credentials and no external requests. The qualification candidate lists
the capability. The reviewer may read only the disposable database,
read-only, to build the oracle.

- **S1 hook = persisted.** Each genuine `subagent` call's Loom pair key
  matches exactly one part (`part_rows = 1`). Cover:
  - a new child;
  - a follow-up;
  - a follow-up to a running child;
  - a depth refusal (2.5.1 depth 1, 2.6.1 depth 2): an error part without a
    `sessionID`;
  - a prompt failure after progress: an error part with the progress
    `sessionID` and a paired Loom `error` finish;
  - an abort after progress: record whether a Loom finish exists. Without
    one, the call is not a candidate and shows outcome `null`;
  - Code Mode in the same message.
- **S2 binding.** Distinct controls on repeated starts; notes only for
  unbound children; the same after restart, where Q-B0 holds.
- **S3 rewrite limit.** A second plugin rewrites the success metadata, and
  separately the error metadata:
  - to another child of X: bound to it;
  - to X's sibling: unbound;
  - to canary text: unbound, and the canary absent everywhere.
- **S4 recreation.** If a supported flow recreates an ID (ADR-013 W7), an old
  call never binds the replacement.
- **S5 host safety.** ADR-011 W3 descriptor and lock comparisons in quiet
  windows that include concentrated `recipients` batches: no latch.
- **S6 bytes.** A canary and part-field scan of every response and log: none.
- **S-D concentrated fanout cost.**
  - **Shape.** One X with N ∈ {50, 500, 2,000, 10,000} candidates:
    - (a) all naming one child;
    - (b) spread over 2,000 children (the Family A maximum).
  - **Part sizes.** `data` of 1 KiB and 256 KiB.
  - **Builds.** Both.
  - **Measurements:**
    - the longest single synchronous turn;
    - snapshots per page;
    - total `recipients` time per page;
    - Loom memory delta;
    - host request latency p99 while pages are read.
  - **Proposed target:** a single turn at p99 ≤ 25 ms. The totals are
    reported as measured.
  - **On failure:** a missed per-turn target returns to the architect (batch
    size). An unacceptable total goes to the operator for a limit decision.
    No cutoff is assumed.

### Composition (independent reviewer)

The real owner and reader, with ADR-013's family read and the identity
owner's real Q-B0, against D1, D2, D9, D10 and D15. A fake reader or fake
Q-B0 alone does not satisfy this.

## References

- Operator grant `9d6784a9`. Identity owner's held ADR-014 and critic QA
  `b5a704d3`: the reasons no stored mapping or first-fact generation is
  assumed.
- [ADR-008](../decisions/adr-008-assignment-prompt-launch-and-return-sources.md),
  amended by ADR-015.
- [DS-004](../../design/design-spec/ds-004-loom-ltd-journal.md) at `8cb7dcb7`.
