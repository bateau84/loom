---
type: Architectural Specification
title: "ARS-023 — Reported-recipient lookup from the persisted subagent tool part"
description: "Exact contract for Dispatch A: which retained subagent calls are looked up, the read-only in-engine SQLite statements on session_part and session_v2 inside an ADR-011 snapshot, the guards, the only values that reach Loom, the binding rule against ADR-013's eligible family and BR-013 generations, the chain modes, the wire field and the fixture and stock evidence."
tags: [loom, dashboard, sessions, dispatch, sqlite, opencode, specification]
timestamp: 2026-12-18T00:00:00Z
---

# ARS-023 — Reported-recipient lookup from the persisted subagent tool part

**Status:** Proposed contract (realizes [ADR-014](../decisions/adr-014-reported-dispatch-recipient-from-persisted-subagent-part.md)).
Nothing is implemented, qualified, installed or activated. The two host
facts it relies on were read in OpenCode source at both supported tags. They
have not been observed on an installed host. That observation is the stock
proof in "Conformance verification". Loom Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5`. Grant: operator decision
`9d6784a9-cf6b-4d1f-9d34-fb2ee24e82a8` (Dispatch A), as written into BR-010
at `93e7d77c`.

**What the two sides agree on.** The dashboard owner has a retained
`subagent` tool call of Session X: Loom's own finish row, with X's ID, the
host message ID and the host call ID. OpenCode stored the same call as one
row of its `session_part` table, and the call's result metadata in that row
names the Session the call reported as its recipient. The owner asks SQLite,
inside the read-only snapshot ADR-011 already uses, one question per call:
"Is there exactly one such part, completed, naming an existing Session that
was created as X's child and is not a fork?" SQLite evaluates the question
inside the engine. Loom receives only a row count and, at most, that child's
Session ID. Loom then links the call to the child only if the child is in
the answer's eligible family (ADR-013) and the Session generations agree
(BR-013). Every other outcome leaves the call **unbound**, with no reason
shown.

**Example (bound).** X has two retained `subagent` calls, `call_1` and
`call_3`, separated by a `read` call. Each has one completed part naming
`ses_C`; `ses_C.parent_id = X` and it is not a fork; `ses_C` is in E(X);
the generation checks hold. Both calls show **Reported recipient** with
`ses_C`'s handle and title, as two distinct occurrences. `ses_C` gets no
family note.

**Example (unbound).** A third call's part names `ses_S`, a Session created
under another parent. The statement returns `recipient: null` for that key.
The call shows no control and no hint. `ses_S` is not affected anywhere.

## Purpose and scope

In scope:
- selecting retained calls to look up;
- the SQLite statements and their guards;
- what Loom may receive;
- the binding rule;
- the chain modes;
- the one wire field;
- the conformance evidence.

Out of scope, owned elsewhere:
- family membership, notes, paging and handles (ADR-013);
- generation identity (the Identity B owner; interface in "Generation
  input");
- presentation wording (DS-004, through the designer);
- placement admission (ADR-011);
- host profiles (ADR-012).

This specification grants nothing beyond the Dispatch A grant: no prompt,
result or other part content to Loom, no retained receipt, no native write,
no raw original and no wider access.

## Derived from

- [ADR-014](../decisions/adr-014-reported-dispatch-recipient-from-persisted-subagent-part.md):
  the decision and why the alternatives lost.
- [BR-010](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md)
  at `93e7d77c`: "Reported recipient (Dispatch A)", "Immediate family limit
  (Family A)" and their verification paragraph.
- [BR-013](../../requirements/requirements/learning-retrospectives/br-013-separate-session-generations.md)
  at `93e7d77c`: never redirect a reference to a replacement or combine
  recipients across generations.

## Depends on

- [ADR-011](../decisions/adr-011-database-workspace-admission.md): bound
  database, per-read order, finalization, latches, effects (sections 3–5).
  This specification adds statements; nothing else in ADR-011 changes.
- [ADR-012](../decisions/adr-012-opencode-host-compatibility-profiles.md):
  the profile fields and capability gate added in its "Dispatch A amendment".
- ADR-013 (branch `arch/adr-013-family-enumeration-e3d57090`, `a6a6af6`):
  E(X), Family A limit, merged occurrence sequence, chain mode, handles.
- [ADR-007](../decisions/adr-007-retained-session-journal-and-entry-evidence.md):
  eligible retained facts, start and finish pairing, one Loom snapshot per
  answer.
- [ARS-022](ars-022-session-title-identity.md): the `{ handle, title }`
  Session identity.
- Identity B (owner: architecture session `ses_d77b96160ffemJ8mQpqeDIRwWg`):
  the generation view in "Generation input". **Until it exists, every chain
  is in `unsupported` mode.**

## Host facts relied on

Read at OpenCode `v2.5.1` (`d98c6c183c72d0f9aa66108721b2a27c04936df2`) and
`v2.6.1` (`a16cfc2336b4e7a1f9ce2f0f9b218eb35c22a222`). Where only one line
pair is given, the lines are the same at both tags.

| # | Fact | 2.5.1 | 2.6.1 |
| --- | --- | --- | --- |
| H1 | Table `session_part (message_id TEXT NOT NULL, session_id TEXT NOT NULL, ordinal INTEGER NOT NULL, type TEXT NOT NULL, call_id TEXT, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL)`, primary key `(message_id, ordinal)`, index `session_part_session_message_idx (session_id, message_id, ordinal)`, foreign keys to `session_message` and `session_v2` with `ON DELETE CASCADE` | `core/src/session/sql.ts`; migration `20261029002625_session_part` | identical table definition; none of the three added migrations touches it |
| H2 | `PRAGMA foreign_keys = ON` on the host connection, so deleting a Session deletes its parts | `core/src/database/database.ts:46` | file identical |
| H3 | A part row is `{ message_id, session_id, ordinal, type: data.type, call_id: data.type === "tool" ? data.id : null, data }`, and `data` is the whole part (`type`, `id`, `name`, `time`, `state`, …) | `core/src/session/projector.ts:61–70` | `:62–71` |
| H4 | A tool part's `state` becomes `{ status: "completed", input, content, metadata }` on `session.tool.success`, copying the event's metadata; a later success is ignored once the state is not `running` | `core/src/session/message-updater.ts:363–381` | `:365–381` |
| H5 | The event's metadata is what remains after **every** plugin `execute.after` hook has run | `core/src/tool.ts:288–303` | `:289–304` |
| H6 | The native `subagent` tool's own metadata is `{ sessionID: child.id, status: "running" }` | `core/src/tool/plugin/subagent.ts:188–194` | `:212–217` |
| H7 | The hook event's `messageID` is the assistant message ID, and the call ID is the provider call ID, the same values the part row is keyed by | `runner/step.ts:137–142`; `tool.ts:250–255,699–706` | `runner/step.ts:134–136`; `tool.ts:705–707` |
| H8 | A fork copies the parent's parts, with the same `call_id`, into the fork Session, and stores the fork with `parent_id: null` | `projector.ts:301–316`; ADR-005 B1 | `projector.ts:303–317`; 2.6.1 record A9 |
| H9 | Parts are rewritten or deleted when a message's content is replaced (`projector.ts:544–559,788`) | yes | yes (`:548–559,789`) |
| H10 | `subagent` is registered with `codemode: false`; nested calls get their own IDs and hooks (2.6.1: synthetic `call_<messageID>_…`) and have no part row of their own. Whether a nested call can reach `subagent` at all is unverified; a nested call with no part fails R4 | `subagent.ts:76`; `tool.ts:389–407` | `subagent.ts:88`; `tool.ts:829–841` |
| H11 | `context.progress({ sessionID })` is published only as an ephemeral event, never persisted | `runner/publish-stream-event.ts:585–596`; `runner/live-tool-metadata.ts:8` | `:594–599` |

H5 sets the ceiling of what this lookup can show. The persisted value is the
recipient OpenCode **recorded as reported**, after any plugin's after-hook
could have rewritten it. That is why the label is **Reported recipient** and
why the binding guards below require more than the value alone.

Whether a part row exists for assistant messages written before migration
`20261029002625_session_part` is **unverified**. Such calls fail the lookup
and stay unbound, which is a safe outcome.

## Contract

### 1. Lookup candidates (Loom side)

Candidates come from the answer's one Loom snapshot (ADR-007) on the
**retained** scope. The witness fallback (ADR-005 §B, O3) never looks up
and never binds.

A finish fact `f` of Session X is a candidate if and only if all of these
hold:
1. it is an eligible retained fact of X under ADR-007's fact rule in this
   snapshot;
2. `kind = observation`, `phase = "finished"`, `tool = "subagent"`
   (exact, case-sensitive), `status = "completed"`, and
   `finish_pairing = "paired"`;
3. `message_id` and `call_id` are strings of 1 to 200 UTF-16 code units
   containing no U+0000;
4. no other eligible `phase = "finished"` fact of X in the snapshot has the
   same (`message_id`, `call_id`). If another one does, every fact sharing
   that key is excluded (**ambiguous**);
5. the generation view (section 6) returns, for `f`, the same established
   generation it returns as X's current generation in this answer.

A fact that is not a candidate is **unbound**. Failed calls
(`status = "error"`) are not candidates in this contract; see "Coverage and
failure behavior".

**Bound D.** At most D = 500 candidates per Session per answer (proposed;
S-D confirms or lowers it). D + 1 candidates puts the chain in `unsupported`
mode (section 7). Candidates are X's own visible facts, so this count reveals
nothing about Sessions the reader cannot see.

### 2. Reader operation and per-read order

The placement reader gets one new operation, `recipients(X, keys)`, where
`keys` is the ordered list of candidate (`message_id`, `call_id`) pairs.
It runs ADR-011's per-read order unchanged:
1. the gate;
2. the section 3 proof;
3. steps 1–5 of section 4: open, `PERSIST_WAL`, pragmas, `BEGIN`, migration
   inventory, `session_v2` columns;
4. the steps R1–R4 below;
5. section 4 steps 7–8: `journal_mode`, `COMMIT`, finalization, the post-close
   proof, the release check and the latches.

Everything happens in one synchronous turn, as in ADR-011. `recipients` with
zero keys opens nothing; it still requires a reader that can answer, as
ADR-011's empty catalog page does.

Steps R1–R3 are the **schema guard**. If any guard check fails, the read is
unavailable for this read only, with reason code `dispatch-schema`. No
statement touches `session_part` rows, and nothing latches.

**R1. `session_part` shape.**
```sql
SELECT name, type, pk FROM pragma_table_info('session_part')
```
The result must be exactly this set:

| name | type | pk |
| --- | --- | --- |
| `message_id` | `TEXT` | 1 |
| `session_id` | `TEXT` | 0 |
| `ordinal` | `INTEGER` | 2 |
| `type` | `TEXT` | 0 |
| `call_id` | `TEXT` | 0 |
| `time_created` | `INTEGER` | 0 |
| `time_updated` | `INTEGER` | 0 |
| `data` | `TEXT` | 0 |

**R2. Index required for cost.**
```sql
SELECT seqno, name FROM pragma_index_info('session_part_session_message_idx')
```
The result must be exactly `(0, session_id)`, `(1, message_id)`,
`(2, ordinal)`.

**R3. Family columns.**
```sql
SELECT name, type FROM pragma_table_info('session_v2') WHERE name IN ('parent_id', 'fork_session_id')
```
The result must be exactly `(parent_id, TEXT)` and `(fork_session_id, TEXT)`.

**R4. Lookup.** Keys go in batches of at most 50, in candidate order. Each
batch runs one execution of this fixed statement, from one prepare site:

```sql
SELECT k.key AS i,
  (SELECT count(*) FROM session_part AS p
     WHERE p.session_id = ?1
       AND p.message_id = json_extract(k.value, '$[0]')
       AND p.call_id = json_extract(k.value, '$[1]')) AS part_rows,
  (SELECT c.id FROM session_part AS p
     JOIN session_v2 AS c
       ON c.id = json_extract(p.data, '$.state.metadata.sessionID')
     WHERE p.session_id = ?1
       AND p.message_id = json_extract(k.value, '$[0]')
       AND p.call_id = json_extract(k.value, '$[1]')
       AND p.type = 'tool'
       AND json_type(p.data, '$.id') = 'text'
       AND json_extract(p.data, '$.id') = json_extract(k.value, '$[1]')
       AND json_type(p.data, '$.name') = 'text'
       AND json_extract(p.data, '$.name') = 'subagent'
       AND json_type(p.data, '$.state.status') = 'text'
       AND json_extract(p.data, '$.state.status') = 'completed'
       AND json_type(p.data, '$.state.metadata.sessionID') = 'text'
       AND c.parent_id = ?1
       AND c.fork_session_id IS NULL) AS recipient
FROM json_each(?2) AS k
ORDER BY k.key
```

**Parameters.**
- `?1` is X's Session ID.
- `?2` is a JSON array that Loom serializes from the batch:
  `[[message_id, call_id], …]`, at most 50 pairs.

**Statement rules.**
- The statement text is fixed. Only the parameters vary.
- No other column, table or JSON path is read. This includes `session_message`,
  `$.state.input`, `$.state.content`, the part's `output`, `native`,
  `executed` and `time` fields, and every other `session_v2` column.
- `?1` is used in both the part key and `c.parent_id`. That is what makes a
  fork's copied parts (H8), and parts belonging to any other Session, fail.

**Result acceptance (Loom side, after close).** For each batch:
1. exactly one row per input pair;
2. `i` covers `0 … n−1` exactly once;
3. `part_rows` is an integer ≥ 0;
4. `recipient` is either `NULL` or a string of 1 to 200 code units.

Any violation makes the whole `recipients` read unavailable, with reason
code `dispatch-result`. Nothing partial is used.

**What reaches Loom.** Only `i`, `part_rows` and `recipient`. `recipient` can
only be the primary key of an existing `session_v2` row whose `parent_id` is
X and whose `fork_session_id` is null. It is never text taken from a part,
even when the part's metadata was rewritten into arbitrary text. The engine
reads and parses the full `data` value of the matched rows inside SQLite's
memory for the connection. That memory belongs to the connection and is
released at close. No part content is returned, logged, stored or sent.

### 3. Engine effects

The lookup adds only read statements to ADR-011's read transaction. Every
effect in ADR-011 section 5 applies unchanged: no write, no WAL frames, no
WAL or `-shm` deletion, no checkpoint, no sidecar creation. The JSON
functions are built in, so `trusted_schema = 0` does not affect them. An
SQLite error inside R4, such as malformed JSON in `data`, is an ordinary
unavailable read with reason code `dispatch-error`. The SQLite message text
is never read into a response or a log.

### 4. Binding rule

For candidate `f` with key index `i`, `f` is **bound** to Session `c` if and
only if all of these hold:
1. `part_rows = 1` and `recipient = c` (the report is unambiguous and names
   an immediate creation child that is not a fork);
2. `c ∈ E(X)` for this answer. E(X) is ADR-013's eligible family: the native
   family read F within the Family A limit, `sessionIsLocal`, ADR-011
   placement and B1. An X over the Family A limit has no E(X), so nothing is
   bound (BR-010: "Do not restore them via dispatch links");
3. the generation view (section 6) returns an established current generation
   `g_c` for `c` equal to the generation of `c`'s E(X) member, and
   `existedAt(g_c, f) = established`.

Otherwise `f` is **unbound**. The rule is evaluated per key and nothing
propagates:
- a bound call never makes another call to the same child bound;
- an unbound call never removes another call's binding;
- two bound calls to one child are two occurrences.

**Family notes.** An E(X) member that no candidate anywhere in the read is
bound to gets ADR-013's family note. A member bound by at least one call gets
no note. "Anywhere in the read" means the whole recomputed occurrence
sequence (ADR-013 rule 4), not the current page.

### 5. Output to the Timeline sequence

For every tool-call finish fact in X's retained sequence, the dispatch step
produces `target`:
- `{ session: c }` when `f` is bound;
- `unbound` for every other tool fact, `subagent` or not.

`target` is part of the fact's occurrence identity in ADR-013 rule 4, so the
continuation hash covers it.

### 6. Generation input (required interface; owned by Identity B)

BR-013 requires that a reference never be redirected to a replacement
Session and that recipients from two generations never be combined. The lookup does
not derive generations. It consumes a per-answer **generation view** from the
Identity B owner, which must provide three functions:

| Function | Returns |
| --- | --- |
| `current(sessionID)` | The established current generation of that ID for this answer, or `unestablished` |
| `factGeneration(f)` | The established generation a retained fact belongs to, or `unestablished` |
| `existedAt(g, f)` | `established` only if generation `g` had begun and had not ended at the point fact `f` was recorded, in Loom's own recording order. Otherwise `not-established` |

Properties ARS-023 relies on. Identity B's contract must guarantee them:
- **No proof by coincidence.** None of the functions treats an equal ID,
  title, parent or creation time, or wall-clock order, as proof. BR-013
  forbids it, and ADR-013 explains why such times prove nothing.
- **Unmarked history.** For history that carries no generation marker, a
  function returns `unestablished` unless Identity B's own accepted basis
  establishes the generation. This lookup never upgrades a value.
- **Consistency.** The view is consistent within one answer and is computed
  without the call's recipient. Identity B records Session generations, never
  call recipients. If it recorded recipients, it would become the forbidden
  retained receipt.
- **Availability.** If the view is unavailable, the chain is in `unsupported`
  mode on its first page, and later pages are interrupted.

**Consequence.** Historical calls are bound only where Identity B can
establish both the caller's fact generation and the child generation at
the call. Where it cannot, the call stays unbound and the child keeps its
family note. See "Decision gaps" in ADR-014.

### 7. Chain modes

The mode is fixed on a chain's first page, like ADR-013 rule 6.

**`supported`.** All of these hold:
- the profile of the exact host version lists `dashboard-dispatch-recipient`
  (ADR-012);
- the placement reader is bound;
- the chain carries family notes (ADR-013);
- the generation view is available;
- the candidate count is at most D;
- `recipients` succeeded.

**`unsupported`.** Anything else on the first page. No call in the chain is
bound. If the chain carries family notes, every E(X) member gets one. No
notice, label or reason distinguishes `unsupported` from "no call was bound".

**Later pages in `supported` mode.**
- **Interrupted.** `recipients` is unavailable, the generation view is
  unavailable, or the Loom snapshot fails. No page is served, rows already
  shown stay, and Retry repeats the continuation.
- **Changed read.** The candidate count now exceeds D, or any occurrence
  identity in the consumed prefix changed, including a gained or lost binding
  (H9 rewrites and deletions, eligibility, generations). The chain starts
  fresh. A stale control is never replayed.

### 8. Wire

Every tool-call entry in the journal response and in the entry response
carries exactly one added key:

```text
reported_recipient: { handle: <ARS-022 handle>, title: <ARS-022 title or null> } | null
```

**Rules for the key.**
- It is `null` for every unbound call and for every non-`subagent` tool. It
  is never absent, so its presence reveals nothing.
- There is no reason, count, candidate flag or mode on the wire.
- The handle and title follow ARS-022 and ADR-013 rule 8, using the native
  record that admitted `c` into E(X).
- Past the handle bound, ADR-013 rule 8 applies, and the call is unbound.

**Page constants.**
- The page labels the control **Reported recipient**.
- The common coverage passage changes as specified in ADR-014. Its exact
  words are the designer's (DS-004).

Owner and page reject any other key, as the closed-wire tests do today.

## Coverage and failure behavior

| Situation | Outcome |
| --- | --- |
| Completed call; one part; names a non-fork child of X in E(X); generations established | Bound |
| Same child named by two calls | Two bound occurrences |
| Part missing (rewritten, deleted, message predates the table, caller deleted) | Unbound |
| Two or more parts with the key, or two Loom finish facts with the key | Unbound (ambiguous) |
| Part not `tool`, name not `subagent`, `$.id` ≠ key, status not `completed` | Unbound |
| `metadata.sessionID` absent or not text (object, number, array) | Unbound; nothing from it reaches Loom |
| Names a nonexistent Session, X itself, a sibling, a grandchild, a fork or a Session of another parent | Unbound |
| Rewritten by another plugin's after-hook to a **different child of X** | Bound to that child. This is the accepted "reported" limit (H5); the label says what the call reported, not delivery |
| Child not in E(X) (`sessionIsLocal`, placement, B1, other project, Family A over limit) | Unbound, and indistinguishable from "part missing" |
| Generation of fact or child unestablished, or child recreated after the call | Unbound |
| Failed call (`status = "error"`) | Unbound; not a candidate |
| Witness fallback journal | Never looked up; unbound |
| Schema guard fails; SQLite error; result malformed | Read unavailable (`dispatch-schema`, `dispatch-error`, `dispatch-result`). First page: `unsupported`. Later page: interrupted |
| ADR-011 latch, envelope, binding or busy | As ADR-011: unavailable; first page `unsupported`, later page interrupted |
| Over D candidates | `unsupported` on the first page; changed read later |

The reason codes are internal and fixed, like ADR-011's. They are never sent
to the page or logged with IDs.

## Compatibility

- **Versions.** The capability `dashboard-dispatch-recipient` is listed in
  an ADR-012 profile only after that version's fixture and stock evidence
  pass. H1–H11 are source-identical in the cited respects at 2.5.1 and 2.6.1.
  Any other version, or a profile without the capability, is `unsupported`.
  A new version needs its own source comparison of H1–H11. A changed fact
  goes back to the architect (ADR-012 section 4).
- **Schema drift.** R1–R3 refuse any change to the shape they check. A
  migration inventory mismatch already makes placement unavailable (ADR-012
  section 3).
- **Wire.** The added key is required in both directions in one release. An
  older page receiving it rejects the response, and the owner and page ship
  together, as with ARS-022.
- **Rollback.** Removing the capability gives `unsupported` everywhere. No
  stored state exists to migrate.

## Security

**Trust boundary.** The host database belongs to the same account. Plugins
running as the user are trusted with the native store (ADR-004, ADR-011
section 2, ADR-012). A plugin can make a call report a different child of X
(H5). The lookup cannot detect that, and the label limits the claim.

**What crosses into Loom.** Integers and IDs of existing child Sessions of
X, as listed in section 2. Prompt text, result text, other metadata, part
content and message rows never reach Loom values.

**Retention.** None. No ledger row, column, cache or log entry is created
for a lookup or a binding. Each answer reads again. Identity B's generation
metadata is a separate grant (BR-013) and must not record recipients.

**Oracle risk.** The statement compares only Loom-supplied keys with host
keys, and the answer is a Session ID that the family read already discloses
to eligible readers through E(X). An eligible reader can learn that a
visible call names a visible child. They learn nothing about an ineligible
Session, because an ineligible child gives the same `null` as "part missing".

**Disclosure added on the page.** The per-call binding and its timing. The
tool ID `subagent` and the host status are already shown (ADR-007), and the
family already is (B1, ADR-013).

## Conformance verification

These are obligations; none has run. Records go to the Action's operational
record, not here.

### Fixture cases (implementer, then independent reviewer)

**Setup.** Real SQLite under the pinned engine (Bun 1.4.4, SQLite 3.53.4),
following the ADR-011 W7 rules. Each database is built from scratch with each
profile's DDL, taken verbatim from the host migrations, plus synthetic rows.
Run every case per profile (75- and 78-ID inventories).

- **D1 exact.** Two completed calls to `ses_C`, separated by a `read` call;
  both bound; two occurrences; no note for `ses_C`.
- **D2 reuse.** A follow-up call reusing `ses_C` is bound; a third call to a
  new child `ses_D` is bound; notes for neither.
- **D3 failed.** An error part whose metadata names `ses_C` is unbound; with
  no other call naming `ses_C`, it gets a note.
- **D4 missing.** The part is deleted (as by H9) or the caller is deleted
  (cascade, H2): unbound.
- **D5 ambiguity.** Two part rows with the key: unbound. Two Loom finish
  facts with the key: both unbound.
- **D6 shape.** Name `task`; `$.id` mismatch; status `running`; `type` not
  `tool`: unbound.
- **D7 canary.** `metadata.sessionID` is an object, an array, a number, and
  a string that is not a Session ID. Each `state.input`, `state.content` and
  output carries a unique canary. Assert:
  - unbound in every case;
  - the canary is absent from every value returned by the statement
    (captured by a test-only probe at the prepare site), from responses, the
    ledger, logs and warnings.
- **D8 relation.** Names X itself; a sibling (another parent); a grandchild;
  a nonexistent ID; a fork with copied parts (H8). In the fork's own
  Timeline, the copied part does not bind, because `parent_id` is not the
  fork. All unbound.
- **D9 eligibility equivalence (K1 style).** The named child is ineligible
  in each of these ways in turn: placed in a workspace, other project, B1
  fails, X over the Family A limit. Each response is byte-identical, after
  token mapping, to the response where the part is missing.
- **D10 generations.** Uses a fake generation view:
  - the child was deleted and recreated with the same ID and parent after
    the call: unbound;
  - the fact's generation is unmarked and unestablished: unbound;
  - all established: bound;
  - view unavailable: `unsupported` on the first page, interrupted later.
- **D11 guards.** Each changed independently: column type, missing index,
  missing `fork_session_id`. Each gives `dispatch-schema`, and no statement
  reads `session_part` rows (asserted by the prepare-site probe).
- **D12 errors.** Malformed JSON in `data`: `dispatch-error`, no partial
  binding, no message text anywhere. A result with a missing or duplicate
  `i`: `dispatch-result`.
- **D13 bounds.** Exactly D and D + 1 candidates: `supported` and
  `unsupported`; no partial links in either.
- **D14 chain.** A binding lost between pages gives a changed read. A
  `recipients` failure on page two is interrupted, with Retry. Back returns
  to the exact occurrence, or "This view changed" (ADR-013 K2–K4).
- **D15 query plan (fixture only).** `EXPLAIN QUERY PLAN` shows a search of
  `session_part` using `session_part_session_message_idx` for both
  subqueries.
- **D16 no effects.** ADR-011's fixture effect checks (database and WAL
  bytes, no sidecar) hold with the lookup statements added.
- **D17 static.**
  - Exactly one prepare site holds each of R1–R4.
  - The SQL allowlist test lists them.
  - No source file selects `session_message` or `data` other than through
    the four JSON paths in R4.
  - The wire key set is closed.

### Stock proof (reviewer; per build, 2.5.1 `68a16c6e…` and 2.6.1 `25c545e4…`)

**Setup.** Isolated and synthetic, as in Q-W `955b4a80`: driver S,
`--standalone`, disposable data directory, synthetic prompts carrying
canaries, no credentials and no external requests. The reviewer may inspect
only the disposable database, read-only, to build the oracle. That is not a
read of the user's native data.

- **S1 hook = persisted.** For every genuine `subagent` call, the Loom finish
  row's (`session_id`, `message_id`, `call_id`) matches exactly one
  `session_part` row, and `recipients` returns `part_rows = 1`. Cover:
  - a new child;
  - a follow-up reusing that child;
  - a follow-up to a running child;
  - a depth-limit refusal (2.5.1 depth 1, 2.6.1 depth 2) as an error part;
  - a Code Mode `execute` turn in the same message.
- **S2 binding.** The page shows **Reported recipient** on each completed
  call, distinct for repeated calls, and notes only for children no call
  names. After a host and Loom restart the same bindings appear, with
  generations established by Identity B for these new facts.
- **S3 rewrite limit.** A second synthetic plugin's after-hook rewrites
  `metadata.sessionID`:
  - to a sibling child of X: bound to the sibling (the documented limit);
  - to a non-child: unbound;
  - to arbitrary text with a canary: unbound, and the canary absent
    everywhere.
- **S4 deletion and recreation.** Recreating a child ID after deletion, if a
  supported flow can do it (ADR-013 W7), never binds an old call to the
  replacement.
- **S5 host safety.** ADR-011 W3 descriptor and lock comparisons in quiet
  windows that include the lookup statements; no latch.
- **S6 bytes.** Every response and log after S1–S4 is scanned for canaries
  and part fields: none.
- **S-D cost.** Snapshot duration with 50 and 500 candidates and part
  `data` of 1 KiB and 256 KiB, on both builds. The proposed target is p99
  ≤ 25 ms of synchronous turn per answer on the reference machine. A miss
  lowers D, or returns a size guard to the architect for review. The
  numbers are proposed, not measured.

### Composition (independent reviewer)

The real dashboard owner with the real reader, ADR-013's family read and the
real Identity B view, against D1, D3, D9 and D10. A fake reader alone does not
satisfy this.

## References

- Operator grant `9d6784a9-cf6b-4d1f-9d34-fb2ee24e82a8`; feasibility handback
  (this architect, same Action) on the persisted part as the exact recorded
  receipt and its after-hook ceiling.
- [ADR-008](../decisions/adr-008-assignment-prompt-launch-and-return-sources.md):
  why the hook value was not the receipt; amended by ADR-014.
- [DS-004](../../design/design-spec/ds-004-loom-ltd-journal.md) at `8cb7dcb7`:
  dispatch rows, family notes, return.
