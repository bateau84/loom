---
type: Architectural Decision
title: ADR-014 — Best-effort Session lifetime attribution with private keyed fingerprints per role and occurrence
description: "Realizes BR-013, BR-010 (reported recipient, amended), BR-012 (attribution) and OC-003's private fingerprint exception at ed95113b. Loom keeps one keyed private fingerprint of a Session's slug and creation time per role of each record (author, origin or reference, selection, and the reported child at dispatch finish), written at the event, never by a later lookup. Records are never dropped: a missing input means no fingerprint. Readers classify each attribution as matched, different or unestablished; only matched evidence supports a link, different evidence separates, and unestablished activity stays visible and qualified. No generation records, ends or ID-only events. Fingerprints are advisory: they never relax or replace ADR-011 placement and are read by a separate statement. Session handles become sealed and lifetime-bound, which removes handle-table saturation and keeps O2 until restart. Supersedes the held design of this ADR."
tags: [architecture, history, identity, sessions, store, dashboard, dispatch]
timestamp: 2026-12-18T00:00:00Z
---

**Status:** Proposed, second design. It **replaces** the first design of this
ADR, held after critic QA `b5a704d3` (fail). Commit `df7d053` keeps that design
as the record of the rejected approach. Not implemented, reviewed, installed or
activated.

**Authority.**
- Requirements `ed95113b` (result `d9fe4780`), which supersedes `93e7d77c`:
  BR-010, BR-012, BR-013 and OC-003's "Private Session fingerprint
  exception".
- Operator adjustment `b5ac80ef` on Action
  `e3d57090-6332-4e77-9edf-b81ef452a3a5`.
- Family A and Dispatch A (`9d6784a9`) are unchanged.

**Coordination.**
- The reported-recipient owner (ARS-023, branch
  `arch/dispatch-a-reported-recipient-e3d57090`, `baae9ad`) consumes section 7.
  This ADR does not edit that branch.
- The other branch also uses the number ADR-014. Integration renumbers one of
  them.

# Best-effort Session lifetime attribution with private fingerprints

## Decision

1. **One fingerprint shape.** For a native Session row, `fp = HMAC-SHA256(K,
   "loom.session-fp.v1" ‖ id ‖ slug ‖ time_created)`. The key K is private to
   the Loom Store. The fingerprint exists only when both `slug` and
   `time_created` are read and valid. It is never an invented value
   (OC-003).
2. **Fingerprints are kept per role and occurrence, not per Session.** A Loom
   record carries a separate **mark** for each role it has:
   - **author**: the Session that did it;
   - **origin or reference**: each other Session it names;
   - **selection**: the Session that owned the work selection;
   - **reported child**: only on a `subagent` finish.

   A mark is written **at the event**, or copied from the record that
   introduced that Session. It is never written by a later lookup of the
   current occupant (BR-013).
3. **No lifetime state machine.** There are no generation records, no
   lifetime ends and no events that close anything. A deletion event, a
   "not found" result or a read result is never used as end evidence. This
   removes the failure modes in `04b34a51`, `ffc9166e`, `cd679ffe` and
   `b5a704d3` by construction.
4. **Readers classify, they never write.** Each attribution of a record to a
   target lifetime is **matched**, **different** or **unestablished**
   (section 4).
   - Matched supports best-effort continuity, qualified where a reader could
     mistake it for certainty.
   - Different separates the two lifetimes.
   - Unestablished activity stays visible and qualified. It is never
     asserted to belong to the current occupant.
   - Only matched evidence can support a link. A matching fingerprint alone
     never establishes an event, edge or call.
5. **Fingerprints are advisory and separate from placement.** They never
   admit, relax, widen or replace ADR-011 placement, `sessionIsLocal`, B1 or
   Family A. They apply only after admission. They are read by a separate
   statement, so a failure to read them never changes a placement result.
6. **Writes are never lost.** Tracking failure leaves a mark missing and keeps
   the record.

## Satisfies

At `ed95113b`:
- **BR-013**:
  - "Track the author separately from each origin or reference and from the
    Session owning a work selection … For a delayed result preserve the
    supported original occurrence and selection, not whatever is current at
    finish. Do not inherit a predecessor's selection by identifier alone. The
    child reported at dispatch finish is a separate role" (sections 2 and 3).
  - "comparable matching fingerprints support best-effort continuity … Make
    that limitation clear … A matching fingerprint alone never establishes an
    event, edge or call. A known replacement or conflicting evidence
    overrides a match" (section 4).
  - "Once a mismatch … is established, an older response cannot restore a
    superseded association or make it actionable. A delayed lookup of the
    current occupant cannot identify a past actor, target or selection"
    (sections 3, 4 and 6).
  - "tracking failure alone must not drop or reject them … Uncertainty never
    relaxes admission. Where a safe read depends on an unsupported
    association, that part is unavailable" (sections 3 and 5).
  - The O2 and O3 clauses (section 5) and "A move alone is not a
    replacement".
- **BR-010**, "Reported recipient (Dispatch A, amended)": section 7.
- **BR-012**, "Attribution": section 5, under statistics.
- **OC-003**, "Private Session fingerprint exception": sections 1, 2 and 8.

## Advisory identity versus native placement

| Concern | Placement (ADR-011, unchanged) | Fingerprint (this ADR) |
| --- | --- | --- |
| Decides whether a Session may be read at all | Yes | Never |
| Effect of failure | The answer is unavailable, as today | The mark is missing, so attribution is unestablished |
| Statement | ADR-011's existing allowlisted statements | A **separate** statement in the same snapshot: `SELECT id, slug, time_created FROM session_v2 WHERE id IN (…)`, up to 50 IDs |
| Effect on O2 and O3 | Unchanged | Restricts O2 and O3 to the issuing or admitting lifetime. Never extends them |

The fingerprint read is a new capability (`session-fingerprint-read`) in the
ADR-012 profiles. It is listed for a version only after fixture proof on that
version. Where it is absent, every mark is missing and every route behaves as
for unestablished evidence.

**Where fingerprints exist.** The plugin `Session.Info` has no `slug` at
either pinned build (`packages/schema/src/session.ts:32–47` at `d98c6c18` and
`a16cfc23`). So both inputs are available only through ADR-011's in-engine
reader, which is bound only in launch form P1 today. Records captured by
processes without a bound reader have missing marks (limit L2).

## 1. Fingerprint and keys (the common contract)

**Inputs.** All three are read in one statement, in one snapshot:
- `id`: a string of 1 to 200 UTF-16 code units with no U+0000;
- `slug`: a non-empty string of at most 256 code units with no U+0000;
- `time_created`: a safe non-negative integer.

Any other value gives **no fingerprint**.

**Encoding.** Each field is UTF-8, preceded by its byte length as an unsigned
32-bit big-endian integer. `time_created` is written as a decimal string. The
domain tag is as given in the Decision.

**Store key K.**
- **Storage.** Table `session_fingerprint_key` with a single row:
  `key BLOB(32)` and `key_id BLOB(8)`, where
  `key_id = HMAC(K, "loom.key-id.v1")[0..8]`.
- **Creation.** Created only by a **writer** that needs it, inside `BEGIN
  IMMEDIATE`, with `INSERT OR IGNORE` and then a read. Concurrent processes
  therefore converge on one key. Readers never create a key; without one,
  every comparison is unestablished.
- **Loss or replacement.** If the key is lost or replaced, older marks carry
  another `key_id` and become **incomparable**, which means unestablished,
  never different.
- **No rotation feature.**
- **Never disclosed.** Never in a response, log, URL, browser state,
  `loom_history`, export or derived report (OC-003). It travels only inside
  the Store file, under the Store's existing protection.

**Instance key K_i.** 32 random bytes in memory for one process. It is used
only for Session handles (section 6). A restart invalidates all of them.

## 2. Marks: roles and where they come from

**Table `session_lifetime_mark`** in the project Store, in addition to the key
table. No existing table and no `learning.*` store changes.

| Column | Meaning |
| --- | --- |
| `subject` | `ledger`, `focus` or `plan` |
| `subject_id` | The ledger `seq`, the focus Session ID, or the Plan's Action ID and version |
| `role` | `author`, `reference:<field>`, `selection` or `reported-child` |
| `session_id` | The Session the mark describes. **Null** for `reported-child`, because the child ID is not retained |
| `fp`, `key_id` | The fingerprint and the ID of the key that made it |
| `basis` | `at-event` or `copied` |

The primary key is (`subject`, `subject_id`, `role`).

**Who writes each mark.** From the static inventory of `168b104d`
(`ses_d77256b41ffesYAwrSnoc5IRGl`) and the code cited.

| Record | author | origin or reference | selection |
| --- | --- | --- | --- |
| Tool start (`startObservation`, `src/store.ts:426–451`) | at event | — | copied from the focus mark, read in the same transaction |
| Tool finish matched to its start (`src/store.ts:477–516`) | copied from the start | — | the start's selection; the finish never re-reads focus |
| Tool finish with no matched start | **none** (a later lookup is forbidden) | — | none |
| Question | at event | — | — |
| Answer by B to A's question (`src/collaboration.ts:351–415`) | B, at event | A, copied from the question's author mark | — |
| Delivery, task report or other reference to an earlier record | actor, at event | copied from the introducing record's mark | — |
| Reference to a destination verified live at the event | actor, at event | at event (the same read) | — |
| Work selection (`focus`, `src/store.ts:300–302`) | the selecting Session, at event | — | — |
| Plan save (`plans.saved_by`) | the saving Session, at event | — | — |
| System bindings and annotations | the actor, at event, if the record has one; otherwise none | copied, or none | — |
| `subagent` finish | as for any finish | — | — plus **reported-child**, section 7 |

## 3. Writing rules

1. **At the event.** An "at event" mark is computed from a fingerprint read
   made while handling that event: in its hook or its tool call, before the
   write. Every Session the write names is read in one statement. A record
   that continues an earlier record copies that record's mark and never reads
   again (BR-013: "A delayed lookup of the current occupant cannot identify a
   past actor").
2. **Atomic and never lost.**
   - `insertLedger` and the focus and Plan writers wrap the existing insert
     together with its marks in a `SAVEPOINT`. That works under a caller's
     transaction and in autocommit alike. The static inventory found no single
     surrounding transaction (`src/store.ts:519–528`).
   - The marks are inserted in a **nested** savepoint. If that insert fails,
     only the nested savepoint is rolled back. The record is kept and its mark
     is missing.
   - A failed fingerprint read is a missing mark, never a rejected write.
3. **Selection at a start.**
   - If the focus mark and the start's author mark are comparable and
     **different**, the selection belonged to another lifetime. It is not
     copied into the start, which is recorded as unscoped, as today for no
     selection.
   - If they are equal, the selection applies.
   - Otherwise it is copied as today, and readers treat the tie as
     unestablished.
   - A selection change during a call never affects that call. The call's
     ties come from its start.
4. **Copying a missing mark gives a missing mark.** No fallback to a read.

## 4. Classification

**Comparing marks.** Two marks are **comparable** when both exist and share a
`key_id`. A target lifetime T is one of:
- the current fingerprint of an admitted Session, computed in the answer's
  snapshot;
- the lifetime bound to a handle (section 6).

For a record r in a role R, against T:

| Condition | Class |
| --- | --- |
| The mark is missing, incomparable, or T has no fingerprint | **unestablished** |
| Comparable and unequal | **different** |
| Comparable and equal, and the Session ID has no **conflict** | **matched** |
| Comparable and equal, but the Session ID has a conflict | **unestablished**: the conflict overrides the match |

**Conflict.** In Loom's recording order (`seq`), the comparable marks for one
Session ID show a fingerprint recurring after a different one, such as
fp1, fp2, fp1. Equal fingerprints then cannot tell the lifetimes apart.

**Known replacement.** A Session ID with at least two distinct comparable
fingerprints, including the current one. It is derived from stored marks and
the current read. It is never written by a read, and so it is persistent by
construction: an older response cannot undo it.

**Which comparisons are allowed (OC-003: role and occurrence only).**
- A record's author mark only against the target whose activity is shown.
- A reference mark only for the link it names.
- A selection mark only against the same record's author mark.
- A reported-child mark only in section 7.

No other comparison or join is allowed.

## 5. Route rules

**General rule.** For each route and target T:
- **matched** records are shown as attributed;
- **different** records are excluded from T and never combined with it;
- **unestablished** records are shown with the qualification "attribution not
  established". They are never asserted to belong to T, and they never create
  or support a link, tie, edge or count attributed to T.

| Route | T | Notes |
| --- | --- | --- |
| Journal and entries | Current fingerprint of the admitted Session | Entry handles open only for rows that are shown. The B1 ceiling counts every row shown |
| References (question, answer, delivery, task report, reporter) | Each referenced Session's current fingerprint | A link needs the reference **matched**. Different or unestablished means no link and no reason, with the activity kept |
| Action ties and Plans | Current fingerprint, or the handle's lifetime for O2 | A tie needs author **and** selection matched, or a matched Plan-save author. Unestablished ties are shown qualified; different ties are excluded |
| **O2** (valid issued handle, until restart) | The handle's lifetime, with **no fresh placement admission** and no native read | Title-neutral Actions and Plans under the rule above. A replacement gets a different handle and so never reaches them. A fresh reporter link still needs current admission and a matched reference |
| **O3** (witness fallback) | The witness handle's lifetime | Witnessed rows are ledger rows admitted inside `SessionWitness.bound` and carry author marks. Same rule, no title, no retained substitute |
| Family notes (ADR-013) | Parent X's current fingerprint | Native evidence: the child row names X and passes admission. If X has a **known replacement**, a child note needs a matched reported-child link from a start of X's matched lifetime; otherwise it is **withheld** individually and silently, because the association is unsupported |
| Reported-recipient links | Section 7 | — |
| Statistics (BR-012) | Each member's current fingerprint | Each measure has two partitions: **attributed** (matched) and **attribution not established**, shown beside it and kept separate from the U2 subtotal qualification. Different rows are excluded. A reported recipient never counts as family evidence. A member reached only through a withheld association is not counted, and no tally is claimed for it |

A **move** changes neither `slug` nor `time_created`. Source at both pins
writes `slug` only at creation (`core/src/session/projector.ts:192` and
`:997` at `d98c6c18`; `:193` and `:1025` at `a16cfc23`). So a move never
changes the classification.

## 6. Session handles and exact return

The bounded handle table of ADR-004 and ARS-022 is replaced by **sealed,
lifetime-bound handles**. This removes saturation (concern `0a43c444`,
`6eb794cf`) and keeps O2 "until restart".

- **Handle.** `AES-SIV(K_i, {v1, kind: session, id, tag})`, base64url, at most
  128 characters. AES-SIV is deterministic, so a Session gets the same handle
  for the whole life of the instance.
- **Tag.** `HMAC(K_i, fp ‖ key_id)[0..16]`, or a fixed "unfingerprinted"
  value. The handle contains neither the fingerprint nor the key.
- **No table and no bound.** No eviction, and issuance never fails. A restart
  invalidates every handle.
- **Resolution on fresh-admission routes.** Decrypt, admit the ID natively,
  and require the current tag to equal the handle's tag. Otherwise the answer
  is unavailable, and never a substitute.
- **Resolution on O2 and O3.** Use the tag with no native read.
- **Exact return (DS `1698843d`, "Open and return").** An occurrence's
  identity is (relationship, start occurrence or note, destination handle).
  Return rechecks the lifetimes of both parent and child through their tags.
  If either differs, DS-004's "This view changed" or **Back to Sessions**
  applies. A stale control is never replayed, and an older response cannot
  make a superseded association actionable.
- **ARS-022 amendment.** The wire changes from 64 hexadecimal characters to a
  sealed handle of at most 128 base64url characters. The owner and the page
  ship together, as before. Title states are keyed by handle, so an older
  title response for another lifetime cannot overwrite the current one.

## 7. Dispatch finish handoff (reported child; replaces ARS-023 Q-B0)

**Capture (this ADR).**
- **Where.** Loom's `tool.execute.after` handling of a `subagent` call of
  Session X with key (`message_id`, `call_id`).
- **Recipient ID.** If the hook's output metadata has a string `sessionID` r,
  Loom reads r's fingerprint at that event. r is used only as the input of
  that statement and of the HMAC, and is never retained.
- **Mark.** A valid read stores a `reported-child` mark on the finish row
  (`session_id` null). Nothing else from the output is read.
- **Missing.** If the reader is unbound, r is missing, or the read fails,
  there is no mark.

**Read interface for the reported-recipient owner.** In the answer's snapshot:

```text
recipientLifetime(finishSeq, c, nativeRow(c)) -> "matched" | "different" | "unestablished"
```

It returns **matched** only if all of these hold:
- the finish has a reported-child mark;
- c's current fingerprint, from the same snapshot that admitted c into E(X),
  is comparable to it and equal;
- c's ID has no conflict.

The HMAC includes the ID. So if a later after-hook rewrote the metadata
(ARS-023 H5), the persisted c differs from r and the result is **different**.

**Binding rule** (replaces ARS-023 B0's three conditions; the owner amends
B6). A candidate (s, e) binds to c only if all of these hold:
1. ARS-023's exact persisted report names c (B4, the owner's lookup);
2. c is in E(X) under Family A;
3. s and e both have author marks **matched** to X's current fingerprint;
4. `recipientLifetime(e, c, …)` is **matched**;
5. a usable handle exists, which is always true under section 6.

Otherwise:
- **different** bars the link, even with the same ID, parent and title
  (BR-010);
- **unestablished** leaves the call unbound, with family navigation only.

Older calls have no mark, so they keep family-only links. No historical finish
is manufactured.

**Boundary.**
- **This ADR owns** the fingerprint, the key, marks, capture and
  `recipientLifetime`.
- **The ARS-023 owner owns** candidates, B4, chain modes and the wire.

## 8. History before fingerprints

Rows without marks are **unestablished** everywhere: visible and qualified,
never backfilled from current metadata, never attributed to the current
occupant, and never the basis of a link. Nothing is excluded in bulk, and no
record is rewritten.

## 9. Limits (best-effort, BR-013 status)

- **L1 Both inputs unchanged.** A replacement with the same `slug` and
  `time_created`, such as a replay that keeps the slug and time, matches.
  Slugs come from 899 values, so a same-millisecond replacement also matches
  with probability about 1/899. Matched answers carry the best-effort
  qualification where readers could take them as certain; the wording is the
  designer's.
- **L2 Coverage.** Marks exist only where the fingerprint reader is bound
  (P1 today). Elsewhere activity is unestablished and qualified. Widening
  this needs ADR-011 and ADR-012 qualification of other launch forms, not a
  new permission.
- **L3 Event-to-read window.** For a record with no origin, a replacement
  between the host event and Loom's read in the same handler gives a wrong
  "at event" mark. It is not detectable.
- **L4 Recipient window.** If the child is replaced between selection and the
  finish hook, the mark describes the replacement.
- **L5 Known-replacement parents** lose child notes that no matched link
  supports.
- **L6 Store copies** carry K, under the Store's existing protection.

## Options considered

| Option | Disposition |
| --- | --- |
| Generation records with ends E1–E3 (first design of this ADR) | Rejected: ID-only, late events and stale reads (`b5a704d3`) |
| One fingerprint per Session ID, compared at read | Rejected: conflates author, reference and selection (`6eb794cf`) |
| Native durable event log | Not available: event persistence is off in stock builds (researcher `ses_d772ba145ffe1ofNL5OzxeJqxY`) |
| Read `session_message` existence at read time | Not authorized by OC-003 |
| Handle table with LRU eviction | Rejected: would end O2 before restart |
| **Per-role keyed marks, classified at read, with sealed handles (chosen)** | Within OC-003 and BR-013; no native write |

## Technology impact

- **Who benefits.** The operator, who sees detected replacements kept apart
  and uncertain attribution qualified instead of silently merged.
- **New burdens.**
  - Two tables, one extra read statement per write and per answer, and
    classification on every route.
  - An ARS-022 wire change.
  - A private key, whose loss makes every older mark unestablished.
- **Meaning.** "Matched" is best-effort and qualified, never proof.
- **Control.** No permission, audience or native write changes; placement is
  untouched.
- **Privacy.** The key, fingerprints and `slug` never leave the Store. The
  reported-child mark is the only retained trace of a recipient, and it is
  not invertible without K.

## Implementation slices (bounded; none activates anything)

| Slice | Content | Depends on |
| --- | --- | --- |
| **F1 Core** | Fingerprint function, key table and lifecycle, mark table, classification and conflict rules, sealed-handle codec. Pure, synthetic tests only | — |
| **F2 Reader** | Separate fingerprint statement in the ADR-011 reader; ADR-012 capability `session-fingerprint-read`; fixture on both pinned DDLs; placement results byte-identical with and without it | F1 |
| **F3 Capture** | Savepoint marks on ledger, focus and Plan writes; at-event and copied rules; selection decision at start; reported-child mark at `subagent` finish | F1, F2 |
| **F4 Routes** | Section 5 on journal, entries, B1, references, ties and Plans, O2, O3 and statistics partitions; qualification constants from the designer | F1–F3 |
| **F5 Handles and family** | Section 6, the ARS-022 amendment, and ADR-013 occurrence identity and return | F1, F4 |
| **F6 Dispatch interface** | `recipientLifetime`, consumed by ARS-023 Part B | F1–F3 |

## Confirmation (synthetic; implementer, then independent reviewer)

All cases run on a real Store and synthetic native SQLite built from the
pinned DDL, with no live data.

- **P-1 Move:** matched, nothing withheld.
- **P-2 Reuse, slug changed:** different, separated on every route.
- **P-3 Reuse, time changed:** different, separated on every route.
- **P-4 Reuse, both unchanged:** matched **and qualified** (L1). A recurrence
  conflict downgrades to unestablished.
- **P-5 A's question answered by B:** author B, reference A copied. After A is
  replaced, no link and the activity is kept.
- **P-6 Selection changed mid-call:** the call keeps the start's selection.
  The predecessor's selection is never applied to a replacement's start.
- **P-7 Late finish after replacement:** the finish takes the start's author.
  An unmatched finish has no author mark.
- **P-8 Older response arriving last:** cannot restore a link or make a stale
  handle resolve.
- **P-9 Missing inputs and failures:** remove each input in turn, deny the
  reader, fail the mark insert, and interrupt during explicit writes. In
  every case the records are kept, the marks are missing, and history is
  usable and qualified.
- **P-10 Key handling:** key lost or replaced gives incomparable marks, never
  different ones. Concurrent first use converges on one key.
- **P-11 O2 and O3 before and after restart:** the issuing lifetime only, no
  fresh placement; nothing survives restart.
- **P-12 Reported child:** a future link after restart; an older unbound call
  with family navigation; a missing finish mark; a later hook rewriting the
  metadata (different); a delayed response after a detected replacement.
- **P-13 Handles:** 100,000 distinct Sessions issue handles with no failure
  and bounded memory. Exact return rechecks both lifetimes.
- **P-14 Privacy:** no key, fingerprint, slug or recipient ID in responses,
  logs, URLs, browser state, `loom_history`, exports or derived reports.
- **P-15 Placement unchanged:** placement results are identical with the
  fingerprint statement on, off and failing.

**Reconsider if** OpenCode adds a supported lifetime identifier or `slug` to
plugin `Session.Info`; P-15 fails; or the operator changes OC-003.

## References

- Requirements `ed95113b` (`d9fe4780`); operator `b5ac80ef` and `9d6784a9`.
- Critic `b5a704d3`, `cd679ffe`, `6eb794cf`, `0a43c444`; W8 `04b34a51`,
  `ffc9166e`.
- ARS-023 `baae9ad`; DS-004 `1698843d`.
- Inventory `ses_d77256b41ffesYAwrSnoc5IRGl`; researcher
  `ses_d772ba145ffe1ofNL5OzxeJqxY`.
