---
type: Architectural Decision
title: ADR-014 — Best-effort Session lifetime attribution with private keyed fingerprints per role and occurrence
description: "Realizes BR-013, BR-010 (reported recipient, amended), BR-012 (attribution) and OC-003's private fingerprint exception at ed95113b, with the BR owner's X1–X3 resolutions and critic follow-up fb647e69. Where ADR-011's reader is bound, Loom keeps a keyed private fingerprint of slug and creation time per record role, read only for Sessions admitted independently inside the same native snapshot at the event, never by a later or arbitrary lookup. Records are never dropped. Normal selection and recording are preserved; only a comparable, different focus mark and author fingerprint for that particular selection block inheriting it, decided before ordinary validation; focus triggers remove stale marks from any writer; missing tracking preserves scoped citations and a valid reselection works. Readers classify attributions as matched, different or unestablished from a ledger-only direct history with the current fingerprint kept separate. Historical Action and Plan navigation stays qualified and is never a new tie. Live mismatches invalidate associations until restart. Session handles and evidence are stateless and sealed with the existing entry-handle construction (67–226 and 67–110 characters, no capacity cutoff); O2 and O3 keep only independently eligible historical items, with change points per evidence basis that are necessary but never proof; no total order is invented. A Session handle carries only the live generation, the creation-time tag and the ID, so it is stable between detected live changes; optional strength travels as separate evidence, and an optional miss never weakens a handle. O2 and O3 apply per-item lower and upper bounds, from marks and live generations, so a matched item after an intervening lifetime is not transferred. F1 increments dedc9ccf and 6fb52eeb are reconciled with named corrections; F3a author, selection and key writes are isolated from handle resolution. Family edges never depend on dispatch. The fingerprint read is advisory and keeps ADR-011's latches."
tags: [architecture, history, identity, sessions, store, dashboard, dispatch]
timestamp: 2026-12-18T00:00:00Z
---

**Status:** Proposed, second design, **amended** after critic QA `18e692cf`
(changes required) and concerns `3d046491` and `043814e4`, and reconciled
with ARS-023 at `cfe81ad` (B9 items C1, C2, I1–I5). It also takes in the
researcher's feasibility findings `45ed49c7` and `8c58142c`, and the BR owner's
resolution of X1–X3 (session `ses_d77b995adffeGs6zx0rkGMS02e`, against
`02ffa95`, `ed95113b` and DS-004 `5922dc8a`; section 10), and the critic's
follow-up on `02ffa95`: QA `fb647e69` with concerns `13a45bcb` (F1 and F2)
and `30fb03e9` (held slices). The BR owner's later rulings on selection,
citations and the O2 boundary (same session, against `d849614`) are applied
in rule 3.3 and section 5. The critic's follow-up on `d849614` (QA
`1cf29c30`, concerns `f42b854d` and `b1750ffb`) is folded in, and the F1
pure candidate `dedc9ccf` is reconciled ("F1 candidate reconciliation").
Critic QA `b09ab709` (concerns `82f14f97`, `b5deb003`, `464d24ea`) is folded
in, with the ruling on F1 increment `6fb52eeb` and ARS-023 `6269c6e`'s
interfaces N1–N4 (findings in section 10, "Critic follow-up `b09ab709`";
N1–N4 in section 7).
**Superseded in part by [ARS-024](../spec/ars-024-session-reference-registry.md),
the operative realization** (critic QA `d8db8b65`, concerns `1b356114`,
`eb77a495`). A stateless handle cannot keep one handle per lifetime and
also carry the issuance baseline that O2 and O3 need, and client-carried
evidence lets omission widen them. ARS-024 replaces:
- section 4, "Live generations" through E5;
- section 5's O2 and O3 rows;
- section 6, which is **withdrawn**. There is no sealed handle, no
  evidence value, no K_seal or K_mac, and no `tag_t`, `tag_s`, `m` or
  issued count. Do not build them.

Session handles stay 64 lowercase hexadecimal characters. An in-memory
registry, one per owner lifetime, issues one per generation, under an
executable transition table. Where this ADR's other sections mention the
withdrawn pieces, ARS-024 governs.
- ARS-024 section 8 is the **single F2 lookup semantics**. It overrides
  rule 3.1's and section 6's statements where they differ.
- ARS-024 section 9 adds the release checks for caller X and recipient c
  to N1 and `recipientLifetime`.

Only F1, F2 (per ARS-024 section 8) and F3a isolated preparation may
proceed. Everything else is held until this amendment and ARS-024 are
reviewed. Not implemented, installed or activated.
The held first design is kept at `df7d053`.

**Authority.**
- Requirements `ed95113b` (result `d9fe4780`): BR-010, BR-012, BR-013 and
  OC-003's "Private Session fingerprint exception".
- Operator adjustment `b5ac80ef`, Action
  `e3d57090-6332-4e77-9edf-b81ef452a3a5`.
- Family A and Dispatch A (`9d6784a9`) are unchanged.

**Coordination.** The dispatch decision is ADR-015 with ARS-023 (branch
`arch/dispatch-a-reported-recipient-e3d57090`, `cfe81ad`). Section 7 is the
whole interface between the two. This document does not edit that branch.

# Best-effort Session lifetime attribution with private fingerprints

## Decision

1. **One fingerprint shape** (section 1):
   `fp = HMAC-SHA256(K, "loom.session-fp.v1" ‖ id ‖ slug ‖ time_created)`.
   It exists only when both inputs are read and valid.
2. **Marks per role and occurrence** (section 2):
   - a **direct** mark is read for a Session that is **admitted in the same
     native snapshot**, at the event;
   - a **copied** mark is taken unchanged from the record that introduced
     that Session.

   Loom never reads a fingerprint by a later lookup, and never for an
   identifier that a request or metadata supplies, except the guarded
   reported child.
3. **Classification at read** (section 4). An attribution is **matched**,
   **different** or **unestablished**.
   - Only direct author marks decide a conflict or a known replacement, so
     they persist by construction.
   - A match is never proof, and never on its own establishes an event, edge
     or call.
4. **Writes are never lost** (section 3). Tracking failure is optional and
   leaves a mark missing. Existing mandatory failures keep their rules.
5. **Advisory, never placement** (section "Advisory identity").
   Fingerprints never admit or widen anything. The fingerprint statement
   runs inside ADR-011's snapshot under ADR-011's latches, and its
   non-latching failures never change a placement result.
6. **Stable handles, optional evidence, bounded tokens** (sections 4 and 6).
   A Session handle holds only the live generation, the creation-time tag
   and the ID, so an optional miss never changes or weakens it. Strength
   travels as separate evidence. O2 and O3 serve an item under a token only
   inside that lifetime's lower and upper bounds; a matched item after an
   intervening lifetime is excluded, never transferred.

## Satisfies

At `ed95113b`:
- **BR-013**, "Attribution at the event", "Evidence strength", "Mismatch or
  stale evidence", "Missing or incomparable evidence", and the O2 and O3
  clause: sections 2–6.
  - "Do not inherit a predecessor's selection by identifier alone": section
    3.3.
  - "A delayed lookup of the current occupant cannot identify a past actor,
    target or selection": sections 2 and 3.1.
  - "an older response cannot restore a superseded association or make it
    actionable": sections 4 and 6.
- **BR-010**, "Reported recipient (Dispatch A, amended)": section 7.
- **BR-012**, "Attribution": section 5, under statistics.
- **OC-003**, "Private Session fingerprint exception": sections 1, 2, 7 and 8.
  Only the four roles are persisted. Capture and readers use each mark only
  for its role and occurrence.

## Advisory identity versus native placement

| Concern | Placement (ADR-011, unchanged) | Fingerprint (this ADR) |
| --- | --- | --- |
| Decides whether a Session may be read | Yes | Never |
| Statement | ADR-011's allowlisted statements | Additional allowlisted statements, run in the **same** read transaction after the placement rows, for admitted IDs only (section 3.1) |
| SQLite error or bad close | ADR-011 latch rules, which stay mandatory | The **same** latch rules apply, because it is the same connection (`src/placement-reader.ts:512–529`) |
| Bad row shape, missing column declaration, invalid value | Refusal, as today | **No fingerprint** for that ID. Never a placement refusal; never a latch |
| Effect on O2 and O3 | Unchanged | Restricts them to the issuing lifetime (section 5). Never extends them |

The new statements are listed for a version only under the ADR-012 capability
`session-fingerprint-read`, after fixture proof on that version. Without the
capability, no fingerprint exists anywhere in that process.

**Coverage.** Plugin `Session.Info` has no `slug` at either pinned build
(`packages/schema/src/session.ts:32–47` at `d98c6c18` and `a16cfc23`). So
only processes with a bound ADR-011 reader, which today means launch form P1,
can write direct marks or issue evidence with slug tags (limit L2).

## 1. Fingerprint, keys and lifecycle

**Inputs.** Read in one snapshot:
- `id`: matches `uid` (`src/model.ts:11–14`), at most 120 characters;
- `slug`: a non-empty string of at most 256 UTF-16 code units with no U+0000
  and no lone surrogate (which has no UTF-8 form and would collide);
- `time_created`: a safe non-negative integer.

Anything else gives **no fingerprint**.

**Canonical encoding.** One rule for every HMAC in this ADR (sections 1
and 6):
- The **domain tag** comes first, as its raw ASCII bytes, with no length
  prefix and no separator. Each tag is a fixed literal, so it needs no
  prefix.
- Every following **field** is its bytes preceded by their length as a
  32-bit big-endian integer. Text fields are UTF-8. `time_created` is its
  shortest decimal string (`String` of a safe integer). Binary fields, such
  as `key_id` or `fp`, are their raw bytes.
- `key_id = HMAC(K, "loom.key-id.v1")[0..8]`: the tag alone, no field.

This is the encoding of the F1 candidate `dedc9ccf`.

**Primitives.** Only standard primitives that exist in both pinned runtimes
are used (`45ed49c7`, Bun 1.4.4 and Node 24.15.0 `node:crypto`):
`createHmac("sha256")`, `randomBytes` and `timingSafeEqual`. No new
construction, no AES-SIV, no new dependency.

**Store key K.**
- **Schema.**

  ```sql
  CREATE TABLE IF NOT EXISTS session_fingerprint_key(
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    key BLOB NOT NULL CHECK (length(key) = 32),
    key_id BLOB NOT NULL CHECK (length(key_id) = 8))
  ```

  where `key_id = HMAC(K, "loom.key-id.v1")[0..8]`.
- **Table creation.** The Store constructor creates the two new tables with
  `CREATE TABLE IF NOT EXISTS`, in its existing single `BEGIN IMMEDIATE`. It
  accepts `user_version` 0–3 and sets 2 when below 2. **No `user_version`
  change.**
- **Key creation.** Only a process whose reader holds the capability creates
  the key **row**. It does so when the reader is first bound, before any
  capture or answer uses fingerprints, in its **own** `BEGIN IMMEDIATE`:
  `INSERT OR IGNORE`, then `SELECT`. Creation is never nested inside another
  Store transaction, because `Store.transaction` and
  `Collaboration.atomic` cannot nest (`src/store.ts:200–203`). The process
  then keeps K in memory.
- **Backups.** The existing backup and restore manifest hashes the
  `ledger.sqlite` schema (`tools/learning-state-backup.py`). Adding the
  tables changes that hash once, so the manifest logic must accept a Store
  with or without the two tables.
  - Backups contain K and the marks, under the backups' existing
    protection (L6).
  - Restoring a backup without K leads to a new K on the next binding, and
    marks from other copies become incomparable, never different.
  - Restoring a backup with K keeps marks comparable.
- **Backup verifiers (`30fb03e9`, `b1750ffb`).** The manual verifier in
  `docs/user-docs/manual-backup-restore.md` ("verify-ledger.py", executed
  verbatim by the native regression, lines 176–210) prints every row of
  every table as JSON. Privacy must not rest on that verifier failing: it
  fails on a non-empty BLOB column, but **passes and prints nothing private
  only by accident** when the tables are empty. So the slice that creates
  the tables (F3) changes, in the same change:
  - every row-printing verifier and report **names** the two private tables
    explicitly, compares their rows for equality between the copies, and
    prints only `TABLE <name> <count> private`, never a row, a key or a
    fingerprint. The suppression is by name, not by column type or by an
    encoding failure;
  - the user documentation: a verifier saved before this change **must not
    be used** on a Store that has these tables, whatever it prints.
    Preserve the stopped copies and use the current verifier.

  No verifier or manifest check is relaxed to accept the tables.
- **If creation or loading fails**, the process has fingerprints off: no
  marks and no O2 match tags (section 6). Records are still written.
  Lifetime tags and tokens use only the instance keys, so they are
  unaffected. This is an optional failure.
- **Decided once.** Whether K is loaded is decided when the reader binding
  settles, before the first handle is issued, and never changes within the
  instance. Handles never depend on it (section 6).
- **Readers** take K from that in-memory copy and **never create** it.
  Processes without the capability never read K.
- **Loss or replacement.** If K is lost or replaced, older marks carry
  another `key_id`. They become **incomparable**, which means unestablished,
  never different. There is no rotation feature.
- **Never disclosed.** K, `key_id`, marks, `slug` and fingerprints never
  appear in a response, log, URL, browser state, `loom_history`, export or
  derived report. Any Store export path must list its tables explicitly and
  must exclude both new tables; the implementer verifies the existing export
  paths.

**Instance keys K_seal and K_mac** (withdrawn with section 6; ARS-024 needs
no instance key). 32 random bytes each, in memory, per
process, zeroed on shutdown, as the entry handles already do
(`src/session-catalog.ts:166–171`). They are used only for Session tokens,
lifetime tags and O2 match tags (section 6). A restart invalidates all of
them.

## 2. Marks: roles, direct and copied

**Table `session_lifetime_mark`** in the project Store. No existing table
and no `learning.*` store changes.

| Column | Meaning |
| --- | --- |
| `subject` | `ledger` or `plan`, which are immutable rows, or `focus`, which is mutable (section 3.3) |
| `subject_id` | The ledger `seq` (a safe integer of at least 1; the ledger's `seq` is `AUTOINCREMENT`, `src/store.ts:141`), the Plan's Action ID and revision, or the focus Session ID |
| `role` | `author`, `ref:<field>`, `selection` or `reported-child` |
| `session_id` | The Session described. **Null** for `reported-child` |
| `fp`, `key_id` | The fingerprint and the key that made it |
| `kind` | `direct` or `copied` |
| `basis` | Ledger `author` marks only: `explicit` (the call named `action_id`), `implicit` (the saved selection was applied) or `none` (no Action). Written in the same savepoint as the author mark, so a record has both or neither. Null elsewhere (`30fb03e9`: a missing selection mark alone cannot tell explicit from implicit) |
| `ledger_hw` | Plan author marks and focus marks only: the Store's highest ledger `seq` read in the same write transaction. Store writes are serialized and `seq` is `AUTOINCREMENT`, so it places the save exactly against ledger rows (section 4, "Bounds"). It is an ordering number, not fingerprint data |
| Focus invalidation | No column. Triggers on `focus` delete the Session's focus mark on every insert, update or delete of its focus row, by any writer (rule 3.3) |

The primary key is (`subject`, `subject_id`, `role`).

**Proposed index** ([ADR-017](adr-017-partial-direct-author-mark-index.md),
on qualification branches only, not integrated). A fresh install would also create the non-unique,
non-covering partial index `session_lifetime_mark_direct_author` on
(`session_id`, `subject_id`), holding only direct ledger author marks.
Schema inspection would then accept two intact shapes: the five objects
above, or those five plus exactly that index. A five-object Store is
never changed. The index is an access path only: it changes no row,
order or rule in this section.

**Rules by record.** The record kinds come from the static inventory of
`168b104d` (`ses_d77256b41ffesYAwrSnoc5IRGl`).

| Record | author | origin or reference | selection |
| --- | --- | --- | --- |
| Tool start (`src/store.ts:426–451`) | direct: the host-supplied hook Session | — | copied from the **current** focus mark, in the same transaction (section 3.3) |
| Finish matched to its start (`src/store.ts:477–516`) | copied from the start | — | the start's selection, never re-read |
| Unmatched finish | **none** | — | none |
| Question | direct | — | — |
| Answer by B to A (`src/collaboration.ts:351–415`) | direct (B) | A, copied from the question's author mark as `ref:question_id` (rule 3.5) | — |
| Delivery, task report or other record referencing an earlier record | direct (the actor) | copied from that earlier record | — |
| A Session ID supplied in tool input or metadata, with no earlier record | direct (the actor) | **none**: no arbitrary-ID read | — |
| Explicit selection (`focus` write) | direct (the selecting Session) | — | — |
| Plan revision (`plans.saved_by`) | direct (the saving Session), with `ledger_hw` | — | — |
| System bindings and annotations | direct, only if the host supplies the actor Session; otherwise none. Today's two system records have none (rule 3.5) | copied, or none, per rule 3.5 | — |
| `subagent` finish | as for any finish | — | — plus `reported-child`, section 7 |

**Direct means admitted in the same snapshot** (section 3.1). Host profiles
and existing ownership are not capture proof. The stock proof S-C1
(Confirmation) shows that the hook's Session ID, message ID and call ID are
the host's at the hook.

## 3. Writing rules

1. **At the event, admitted independently before any fingerprint is read**
   (`13a45bcb`). A supplied ID is a lookup key, never authorization.
   - **Inputs.** For every Session it will mark directly, the capture
     handler makes one host read of that Session's native record at the
     event, and passes the validated native facts (project, directory,
     update time and `time.created`) into one reader call.
   - **Inside the snapshot.** After the placement rows, the reader applies
     the shared admission predicate of ADR-011 section 6 (today evaluated
     after close in `src/dashboard-placement.ts:43–81`) to those facts:
     first the whole-snapshot contradiction rules (an unexpected row, or a
     row older than its native record, gives no fingerprint for any ID),
     then the per-row rule. The fingerprint statement then runs only for
     the IDs that pass, and **binds the native `time.created` in its
     predicate**, so a slug is projected only for a coherent row
     (`b1750ffb`):

     ```sql
     SELECT slug FROM session_v2 WHERE id = ? AND time_created = ?
     ```

     No row means incoherent or gone: no fingerprint. The native facts
     come from the caller's own validated native read; the reader makes no
     host call.
   - **After close.** The existing placement decision runs unchanged. A
     fingerprint is used only for an ID that both decisions admitted. A
     disagreement discards every fingerprint of that call.
   - **What is written.** Sessions not admitted, rows not returned, and
     invalid inputs get no mark. A record that continues an earlier record
     copies that record's mark. A missing mark copies as missing.
   - **Witness binding.** The same admitted row and fingerprint are
     issued in the owner's one registry. Its `{id, g}` is passed to
     `SessionWitness.bound` for that write only on T1, T2 or T4. The
     transition alone decides the binding. A T1 or T4 from an admitted
     read with no fingerprint (lookup `absent`, or a refused slug) is
     bound even though the row has no author mark. So each witnessed row
     carries the lifetime of its own occurrence, or none
     (ARS-024 sections 5 and 14; O3 in ARS-024 section 7.2). A finish
     takes its start's binding from the witness, never a fresh read, so a
     delayed finish cannot acquire a replacement's generation. ARS-024
     section 14 gives the exact order, the tracking-off case and the
     failure outcomes. The section 6 tags this bullet named before are
     withdrawn.
2. **Optional versus mandatory failure.**

   | Failure | Class | Effect |
   | --- | --- | --- |
   | Base record insert, existing validation or authority | Mandatory, unchanged | As today |
   | Disk full, I/O error, corruption or busy during the write | Mandatory, unchanged | The whole write fails as today. A failed tracking statement is not the cause |
   | Capability absent, K off, reader unbound, non-latching fingerprint read failure, invalid input, Session not admitted | Optional | No mark; the record is written |
   | Mark insert fails locally (constraint, bind) | Optional | A nested `SAVEPOINT` is rolled back; the record is kept |
   | ADR-011 latch | Mandatory for placement (ADR-011) | No mark. Capture continues, as today when the reader is unavailable |

   Marks are written inside the record's own write, in a `SAVEPOINT`, which
   works both under a caller's transaction and in autocommit. The static
   inventory found no single surrounding transaction
   (`src/store.ts:519–528`); `withOwnerSnapshots` is the precedent.
   - **Ledger `seq`.** `insertLedger` currently discards `lastInsertRowid`
     unless an observer is attached. The mark step must take the row ID of
     that same insert, inside the same savepoint, before any other insert on
     the connection.
   - **Timing.** The capture read is asynchronous and the write is
     synchronous. The reader call completes and closes its snapshot
     **before** the synchronous write (`observer.after`), and no `await`
     spans an owner snapshot. Only the validated input values cross from the
     read to the write, in memory, and they are dropped after the HMAC.
   - **Read authority and cost.** A capture-time reader call uses ADR-011's
     existing read authority for the purpose OC-003 allows. It is
     **optional**: busy, unavailable or latched gives no mark. Its frequency
     is new, so S-W measures reader cost per captured record before F3 is
     released.
3. **Selection is mutable and precise** (BR owner; `30fb03e9`,
   `b1750ffb`).
   - **Focus invalidation by triggers.** The Store constructor creates, with
     the tables, three triggers `AFTER INSERT`, `AFTER UPDATE` and
     `AFTER DELETE ON focus` that delete the focus mark of that row's
     Session. Triggers are part of the database, so they fire for **every**
     writer, including older Loom versions that know nothing of marks; the
     Store already uses triggers this way
     (`src/semantic-reader.ts:29–31`). A current writer upserts the focus
     row (the trigger removes the old mark) and then inserts the new direct
     mark, with `ledger_hw`, in a nested savepoint, in the same transaction. Clearing the
     selection leaves no mark. So the focus mark, when present, always
     describes the **current** selection write. No content digest and no
     ledger high-water is needed. F3 verifies that the older supported
     versions open a Store with these triggers `[unverified]`.
   - **Implicit selection** (the saved selection applied to a start or a
     record, `src/plugin.ts:632–636,2135–2139`; `src/store.ts:426–451`).
     Normal work selection, recording and **scoped citations** are
     preserved, **with or without tracking**. The saved selection is applied
     as it is today **unless a genuine mismatch for this selection** shows
     that it belongs to another lifetime of the author's ID.
   - **Genuine mismatch for this selection.** It uses only the evidence
     specific to this selection and this record: the current focus mark M
     and the author fingerprint read at this record's event. It holds only
     if **both exist, are comparable, and differ**.

     **Nothing else blocks:** no M (including after an older writer's
     focus write); no author fingerprint; incomparable keys; a conflict or
     recurrence; a live generation; and the stored history. Ledger order is
     **not** used, because a focus write has no ledger `seq` and its order
     against direct history cannot be established without guessing
     (`b1750ffb`). In those cases the selection applies and its tie is
     unestablished, shown qualified (section 5).
   - **Reselection works.** Any focus write replaces M, so a valid
     reselection by the current lifetime applies normally, whatever
     happened before it.
   - **Order.** The decision is made inside the record's own write
     transaction, from M and the author's in-memory fingerprint, **before**
     the existing validation, because validation depends on the scope
     (`src/store.ts:555–572,594–601`).
   - **On a genuine mismatch**, inheritance is blocked: no implicit Action,
     and `work_scope` unscoped. Then **ordinary validation** runs on that
     unscoped record, including the existing scope check of cited
     evidence, so citing observations of the selected Action fails exactly
     as it would with no selection. The error adds a fixed cause and
     remedy: the saved selection was not applied, and the author can name
     `action_id` or select again. Either restores ordinary validation in
     that scope. The error never discloses a fingerprint or why the
     mismatch holds; the wording is the designer's.
   - **Otherwise** the selection applies. The author mark records
     `basis = implicit`, and the start or record copies M as its
     `selection` mark, or records none.
   - **Missing tracking alone never blocks a selection** or its scoped
     citations, and never makes it an established tie (section 5).
   - **Explicit selection in the input** (`action_id` in the call) is the
     author's own act. It is unaffected and records `basis = explicit`.
   - Work-context reminders and other runtime uses of the saved selection
     are unchanged.
4. **No fresh read for references.** A referenced Session gets only a copied
   mark.
5. **Links, origins and copies** (F3a ruling on `e4abd2b`, over
   `f2743208`; line references are at `e4abd2b`). This fixes what rules
   3.1–3.4 leave open for F3a. It adds no role, table, column or record
   behavior.
   - **Actor and origin.**
     - The **actor** is the Session that performs the write: the host's
       tool or hook Session (`actor.session_id`). Only the actor gets a
       **direct** mark, in role `author`, from rule 3.1's admitted read at
       this event. Its `session_id` equals the row's `session_id`, which
       the mark writer already enforces.
     - An **origin** is the author of an earlier record that this record
       names by ID in one of the fields below. An origin gets only a
       **copied** mark, in role `ref:<field>`, whose `session_id` is the
       earlier record's.
     - A record whose `agent` is `system` has no actor. Its row
       `session_id` names an origin, not an author. So it gets **no
       `author` mark** and no `basis`.
   - **Permitted `ref:<field>` roles: a closed list.** `<field>` is the
     name of the record's own `data` member that holds the exact ledger ID
     of the earlier record. That record was already read by the write's
     own validation, in the same transaction.

     | Record | `data` member | Role | Copied from |
     | --- | --- | --- | --- |
     | Answer, `kind = answer` (`src/collaboration.ts:388–391`) | `question_id` | `ref:question_id` | the question's `author` mark |
     | Respondent binding, `format = loom-question-respondent-binding/v1` (`src/collaboration.ts:342–348`) | `question_id` | `ref:question_id` | the question's `author` mark |
     | Answer-resume annotation, `format = loom-answer-resume/v1` (`src/answer-resume.ts:62`, `src/collaboration.ts:444–450`) | `answer_id` and `question_id` | `ref:answer_id`, `ref:question_id` | the answer's and the question's `author` marks |

     - Every other field gets **no** `ref:` mark in F3a. That includes:
       Session IDs in data (`session_id`, `parent_session_id`,
       `asking_session_id`, `respondent_session_id`), because they are
       arbitrary IDs (rule 3.4); arrays such as `evidence_ids`; and
       `previous_report_id`.
     - Extending the list needs an amendment here. The capture API offers
       only these roles, typed, never a free role string. The schema's
       `ref:` pattern stays as it is, with no rebuild.
   - **What may be copied, with or without an author mark.**
     - A copy takes exactly one source mark. A `ref:` role takes the
       source record's `author` mark, never its `selection` or `ref:`
       marks, so links never chain.
     - A missing or malformed source mark copies as missing. Nothing
       stands in for it: not the actor's mark, not the focus mark and not
       a fresh read.
     - Only a matched finish copies into `author` and `selection` (from
       its start). No other record ever writes a copied `author` mark.
     - Each mark stands alone. A record with no author mark, such as a
       system record or an optional miss, still writes its permitted
       copies. A failed copy never removes the author mark.
   - **`basis` for linked records.** `explicit` also covers a call that
     names the record that fixes the Action: an answer takes its
     question's Action (`basis = explicit`), and so does a completion that
     names its `work_ref`. `implicit` and `none` are as in section 2.
   - **Create.** `Store.create` writes no ledger row, so it has no author
     mark and no `basis`. Its selection of the new Action is the creating
     Session's own explicit selection write: a **direct** focus mark with
     `ledger_hw`, as for `select`. A later record that applies that
     selection implicitly records `basis = implicit` and copies that focus
     mark.
   - **A selection that is no longer current at the transaction.** The
     write applies the selection the caller read, **as it does today**
     (normal write preservation). The focus mark M describes only the
     current selection, so M is neither checked nor copied:
     - no block;
     - no `selection` mark;
     - `basis = implicit`;
     - the tie is unestablished, shown qualified (section 5).

     A start reads its selection inside its own transaction, so this
     applies only to records whose caller read the selection earlier.
   - **Genuine mismatch, and who proves it.**
     - A block needs M, the current focus mark of the same selection read
       in this transaction, and the author fingerprint from rule 3.1's
       admitted read **at this event**. Both must be valid, carry the same
       `key_id`, and differ.
     - The capture handler is responsible for that fingerprint. It never
       passes a cached value, a value for another Session, or one derived
       from a supplied ID.
     - The block applies to every ledger write whose Action came from the
       saved selection. That covers starts, `record` and the loom_record
       operations that use `focusFor` (`src/plugin.ts:632–636`,
       `:2135–2139`), questions included.
     - A blocked write proceeds exactly as with no selection. The fixed
       remedy is appended to any error that causes.
     - Explicit, identity-scoped and system writes are never judged.
   - **Normal write preservation.** With marks supplied, the base row and
     every existing statement's effect are those of the untracked write,
     except for a genuine-mismatch block. Omitted, the Store runs exactly
     the statements it ran before (`e4abd2b`). Tests compare the stored row
     with and without capture.
   - **Stored key check: whose responsibility.**
     - `ensureSessionFingerprintKey` is the only creator and the only
       validator of the key row (`key_id = HMAC(K)`), once per process at
       reader binding, in its own `BEGIN IMMEDIATE`. If it is `off`, for
       any reason, tracking is off for the process: no capture argument is
       built (decided once, section 1).
     - The capture handler computes fingerprints only with that loaded K,
       and passes its `key_id`.
     - The mark writer checks shapes only (32 and 8 bytes) and never reads
       the key row on a write.
     - A mark under another `key_id` is incomparable later, never
       different, and cannot block, because a block needs equal key IDs.
       A key read per write would add cost and close no risk within the
       owner-only trust model.

## 4. Classification

**Comparable** means both marks exist with the same `key_id`. A target T is
either:
- a Session's current fingerprint, computed in the answer's snapshot for an
  admitted Session (section 6, coherence);
- a token's lifetime: the O2 match tag in its evidence (section 6).

**Direct history of an ID** (`13a45bcb`, `f42b854d`). The input is the
**direct author marks on ledger records** naming that ID. Focus, Plan,
copied, reference, selection and reported-child marks never enter it.
- A qualifying mark whose `seq` is not a safe integer of at least 1, or
  whose `fp` or `key_id` is malformed, or two qualifying marks with the
  same `seq`, make the whole history **unestablished**: its order cannot
  be trusted, so nothing may rest on it.
- Marks under another `key_id` than the current key are skipped as
  incomparable.
- The rest, ordered by `seq`, with adjacent equal fingerprints collapsed,
  are the **entries**. Each entry keeps its fingerprint and the `seq` of its
  first mark (`firstSeq`).

Its **summary** keeps:
- `keyId`: the key the entries were compared under;
- the **entries themselves**, so that membership can be tested;
- `epoch`: the number of changes between entries;
- `last`: the last entry;
- `recurrence`: whether a fingerprint recurs after a different one.

Counts alone are not enough: histories [A, B] and [C, B] have the same
epoch, last entry and recurrence, but a current A is a conflict only for
the first (`f42b854d`).

The summary is persisted by construction, because marks are stored.

**The current fingerprint is kept separate.** An answer that computes the
current fingerprint c for an admitted Session classifies with both the
summary and c. c counts only when it is under the summary's `keyId` and the
history has an entry; an empty history is never a mismatch.
- **Known replacement:** `epoch ≥ 1`, or c exists and differs from `last`.
- **Conflict:** `recurrence`, or c differs from `last` and equals an earlier
  entry. For example, history [A, B] with current A is a conflict, so an old
  record marked A is **not** reattributed to today's A, although its epoch
  is 1.

| Condition | Class |
| --- | --- |
| Missing, incomparable, or T has no fingerprint | unestablished |
| Comparable and unequal | **different** |
| Comparable and equal, no conflict, and no live downgrade (ARS-024 section 7.3, positional) | matched |
| Comparable and equal, but the ID has a conflict or a live downgrade applies (ARS-024 section 7.3) | unestablished: the evidence overrides the match |

Copied marks never enter the direct history, so a delayed copy cannot
imitate a recurrence. A direct mark that commits late can create a false
conflict. That only downgrades matches to unestablished, which errs toward
qualification.

**Live generations (BR owner, X1; `464d24ea`, `82f14f97`).** Nothing here
is persisted, and there is no fifth persistent role. An owner instance
starts a record for an ID only when it has observed, at two different
times, two different **current** lifetimes of that ID:
- a token, issued while its lifetime was current, resolved against a
  different current lifetime;
- a witness binding, captured as current at its event, that differs from
  the current lifetime.

"Different" means `tag_t` differs, or both have `tag_s` and they differ.

For such an ID the instance keeps an ordered list of **generations**
g = 0, 1, 2, …, each with:
- the lifetime's tags;
- `seenHw`: the ledger high-water mark when this instance observed it
  current, or unknown for the generation that opened the list;
- `retiredHw`: the high-water mark at the observation that superseded it.
  It is set **once**, at the first such observation, and never moved by a
  later mismatch (`82f14f97`).

After that, each fresh read of the ID compares the current lifetime with
the **last** generation and appends one when they differ. A return to tags
equal to an earlier generation is a new generation: live A→B→A gives three
generations, and the third is not the first. The list grows only on
detection, never per visit, and has no cutoff. After a restart it is gone,
the evidence it held is absent, and matches stay qualified.

**Effects until restart.**
- Tokens carry their generation g (section 6). On fresh-admission routes a
  token of a superseded generation never resolves, while a fresh token of
  the current generation does.
- Bounds per generation apply to O2 and O3 (below).
- If two generations of an ID have equal tags (A→B→A), matches to those
  tags are unestablished: marks alone cannot tell which generation wrote
  them.

**Bounds of a lifetime** (`82f14f97`, `b5deb003`). For a token of lifetime
L in generation g, with evidence of strength class S2 or S1 and issued
count n (section 6):
- **Ledger lower bound lo**, the larger of:
  - the `lastSeq` of the n-th entry that is not L, when n ≥ 1;
  - `seenHw` of generation g − 1, when g ≥ 1 and that value is known.
- **Ledger upper bound up**, the smaller of:
  - the `firstSeq` of the first entry that is not L, after skipping the n
    already counted (the **ledger change point**);
  - `retiredHw` of generation g, plus one.

Entries are the collapsed direct history: consecutive equal marks form one
entry. A not-L entry is counted even when it equals an earlier not-L
entry, because L's own entry lies between them (as `6fb52eeb` computes).
Such a mark may be a late commit of the earlier lifetime; it then sets the
upper bound early, which withholds rather than transfers (L10).

**Occurrence position of an item:**
- an item's own ledger `seq`;
- for a copied mark, the origin's `seq`, so a delayed finish of L keeps the
  position of its start;
- for a witnessed finish, its start's `seq`;
- for a Plan revision or a focus selection, its mark's `ledger_hw`.

**Inside or outside:**
- A ledger item is **inside** when lo < position < up.
- A Plan or selection mark with high-water h:
  - against mark bounds it is inside when lo ≤ h and h < up. Store writes
    are serialized and `seq` is `AUTOINCREMENT`, so these comparisons are
    exact;
  - against live bounds it is inside only when h ≥ `seenHw(g − 1)` and
    h < `retiredHw(g)`. The comparison with `retiredHw` is strict because
    a save whose high-water equals it may have followed the observation.
- A Plan, selection or legacy item **without a position** is inside only
  while L has no upper bound on any basis.

**Per item under a token,** in this order:
1. **different** from L → excluded;
2. **outside** → excluded, matched or not. Another lifetime's occupancy
   lies between L and the item, so it is never transferred;
3. **inside** and matched, with no conflict and no equal-tag generations
   → attributed to L;
4. **inside** otherwise → unestablished: shown qualified when
   independently eligible, never attributed.

**Unestablished bounds** (ruling on `6fb52eeb`). If the issued count n is
larger than the comparable not-L history now holds, the token's baseline
is not in the evidence. Examples: a restored older Store, or a lost key.
The mark bounds are then **unestablished**, which is not "none". For that
token, marks attribute nothing and every item is treated as under S0: only
live bounds apply, and items are at most unestablished and qualified.

**Interleaving examples.**
- **E1 (`b5deb003`).** A token for A is issued after A's start at 5, so
  history [A@5] and n = 0. A peer then writes B@6 and an A-like mark @7,
  and A's delayed finish commits @8, copying its start's mark. Here up = 6.
  - @7 is outside, so it is excluded and not transferred.
  - @8 takes position 5 and is attributed **only** when it is a finish
    matched exactly to that start. An equal fingerprint alone never joins
    the two. On a fresh route, the recurrence [A, B, A] makes the start,
    and so the finish, qualified (ARS-024 V4–V6). The record is always
    kept under its Action.
  - B@6 is different, so it is excluded.
- **E1′.** The same case, but with no prior mark: the token is issued at
  empty history, then B@1 and A-like@2. Here up = 1 and @2 is excluded.
  Test this separately from [A, B, A].
- **E2 (`82f14f97`).** A@1, an unmarked eligible row u@2, then B@3.
  - The old A token (n = 0) has up = 3: u is inside and shown qualified.
  - B's token, issued after B@3 (n = 1, lo = 1), also has u inside: shown
    qualified, never attributed and never newly established. A@1 is
    outside for B.
- **E3.** History [B@1]. A token for A is issued with n = 1 and lo = 1.
  - A later C@4 gives up = 4.
  - A's own mark @2 and then a B-like mark @4 also give up = 4: the B-like
    mark is a second not-L entry, even if it is B's delayed commit (L10).
- **E4 (`464d24ea`, live A→B→A, reader only, no marks).**
  - A's token is issued as g0.
  - At high-water 20, a read with that token sees B, giving [A(g0, retired
    20), B(g1, seen 20)].
  - At high-water 30, a read sees A again, giving [… B retired 30, A′(g2,
    seen 30)].
  - The old g0 token: fresh routes reject it; O2 and O3 keep items up to
    20 and exclude later ones.
  - The fresh g2 token: lo = 20, so items after 20 are inside.
  - The g1 token: lo unknown, up = 31.
  - The tags of g0 and g2 are equal, so their matches are unestablished.
- **E5.** A Plan revision saved by A with `ledger_hw` 5, then B@6: inside
  for A's token, and attributed when matched. A revision by an A-like
  author with `ledger_hw` 7 is outside. A legacy revision without a mark
  shows qualified only while A has no upper bound.

Being inside is a **necessary condition only**: it never makes an item
eligible, and it never attributes an item without a match.

**Allowed comparisons (OC-003).**
- An author mark against the target whose activity is shown.
- A reference mark for its own link.
- A selection mark against the same record's author mark.
- A reported-child mark only through `recipientLifetime`.

No other join is allowed.

## 5. Route rules

**General rule.**
- **Matched:** attributed.
- **Different:** excluded from T, never combined.
- **Unestablished:** shown with the qualification "attribution not
  established", never asserted to belong to T, and never the basis of a
  link, tie, edge or attributed count.

| Route | T | Rule |
| --- | --- | --- |
| Journal and entries | Current, coherent fingerprint | General rule. Entry handles open only for rows that are shown |
| References | The referenced Session's current fingerprint | A link needs **matched**; otherwise no link and no reason, with the activity kept |
| **Action ties: three separate bases** | Current fingerprint, or the token's lifetime | **Explicit**: an author mark with `basis = explicit`. **Implicit**: an author mark with `basis = implicit` **and** the record's selection mark. **Plan revision**: the saving author mark. Each basis is classified separately; every mark it needs must be matched. **Matched**: an established tie. **Unestablished**, which includes every legacy record and every record without marks: the historical Action and Plan navigation is **preserved** with its recorded context (`action_id`, `node_id`, Plan revision), labelled "Provisional · Session attribution not established". It is never asserted to belong to today's occupant, and it is never authority for a **new** tie or link (BR owner, X3; DS-004 `5922dc8a`). **Different**, a conflict or a live mismatch: excluded as a tie |
| **O2** (valid issued token, until restart, including a superseded one) | The token's lifetime L, generation g and evidence (section 6) | No fresh placement and no native read. **Every tie shown must be independently eligible** under ADR-006's unchanged release rules ("Release block", "Independent exclusions"). Each tie on each basis (explicit, implicit, Plan revision, current selection) follows section 4, "Per item under a token": different or outside → excluded; inside and matched → attributed; inside otherwise → qualified. A superseded token still serves its own lifetime's items inside its bounds, and never anything after its retirement. **Missing marks alone never revoke O2**. Without evidence, marks attribute nothing and only live bounds apply (L9). A fresh reporter link needs current admission and a matched reference |
| **O3** (witness fallback) | Each witnessed row's own occurrence binding (section 3.1) | The serving instance's witnessed rows only, without fresh admission. **The same per-item rule as O2**, using the row's binding and occurrence position: a binding to another lifetime → excluded; outside the token's bounds → excluded even when the binding equals L (`b5deb003`); inside and bound to L → shown; an unbound row inside → shown qualified when independently eligible under ADR-005 section B. **Missing marks alone never revoke O3**. There is no bare-ID continuity: only a token reaches O3. No title and no retained substitute. ARS-024 sections 7.2 and 7.4 give the current per-row and link rules. **K on:** an unbound row under a null fingerprint is excluded (V17b), and witness family links need the target's own capture binding. **K off** (user decision `7a815ba3`): unbound rows inside the reference's live window are shown with attribution null; under a refused replacement with a different creation time they are excluded; links go only to targets freshly admitted in the same answer, so moved targets stay unlinked. This adds no capture read, no access and no retention |
| Family membership (ADR-013) | — | **Native evidence only, decided once per answer**: the child row names X, is not a fork, and is admitted. Dispatch and reported-child marks are never family evidence |
| Family notes | — | Every member of E(X) without a **usable** bound call gets a note, as ADR-013 rule 1 says. If X has a **known replacement**, notes stay, on their own native evidence, with the attribution qualification. They are never withheld because of dispatch |
| Statistics (BR-012) | Each member's current fingerprint | Two partitions: **attributed** and **attribution not established**, kept separate from the U2 subtotal qualification. Different rows are excluded. If X, or a node reached in the walk, has a known replacement, the descendant join through that node is unsupported. The combined figures that depend on it become own-only with descendant coverage unknown, as for a Family A overflow, and no tally is claimed for it |

A **move** changes neither input: source at both pins writes `slug` only at
creation (`core/src/session/projector.ts:192,997` at `d98c6c18`;
`:193,1025` at `a16cfc23`).

## 6. Session tokens: identity handle and optional evidence (BR owner, X2)

**Withdrawn.** [ARS-024](../spec/ars-024-session-reference-registry.md)
replaces this section: the 64-hex handle stays, issued per generation, and
there is no evidence value. The text below is kept as the record of the
rejected design. It has no implementation authority.

The exact wire contract was ARS-022 section 8 (amendment A1), also withdrawn
except its pinning rule.

**Identity is separate from optional strength** (`f42b854d`, `464d24ea`).
A Session is named by a **handle** whose content never depends on whether
an optional read succeeded. What the advisory read adds travels
separately, as **evidence**. An optional miss therefore never mints a
weaker handle, never changes a handle, and never takes a Session out of an
answer. In this document a **token** is a handle together with the
evidence, if any, that the page holds for it.

- **Handle plaintext:** version (1 byte), live generation g (4, unsigned
  big-endian; 0 unless the ID has a live record, section 4), `tag_t` (16),
  and the ID (1–120 bytes; the `uid` alphabet, `src/model.ts:11–14`, is
  ASCII). That is 22 to 141 bytes.
  - `tag_t = HMAC(K_mac, "loom.tag.t.v1" ‖ id ‖ time_created)[0..16]`, with
    the canonical encoding of section 1. It comes from the native record's
    `time.created`, which every native list and get row carries, so it
    needs neither the reader, the advisory read, nor K.
- **Evidence plaintext:** version (1), strength class (1), issued count n
  (4), a binding `b = HMAC(K_mac, "loom.evidence-bind.v1" ‖ handle
  plaintext)[0..16]` (16), `tag_s` (16, when present) and the O2 match tag
  `m` (16, when present). That is 22 to 54 bytes.
  - `tag_s = HMAC(K_mac, "loom.tag.s.v1" ‖ id ‖ slug ‖ time_created)[0..16]`.
  - `m = HMAC(K_mac, "loom.o2.v1" ‖ key_id ‖ fp)[0..16]`.
  - The binding means evidence is accepted only together with the handle it
    was issued for.
- **Sealing.** Both use the **existing sealed-handle construction** of the
  entry handles (`src/session-catalog.ts:166–198`): AES-256-GCM under a
  per-instance seal key, a 12-byte nonce of `HMAC-SHA256(K_mac, domain ‖
  plaintext)` with the domains `loom.handle-nonce.v1` and
  `loom.evidence-nonce.v1`, distinct AAD and version bytes, and canonical
  unpadded base64url. The keys are random per instance and zeroed on
  shutdown. No new construction, no dependency, no AES-SIV (`45ed49c7`).
  - **Sizes:** a handle is 50–169 sealed bytes, which is **67–226
    characters**. Evidence is 50–82 sealed bytes, which is **67–110
    characters**.

**Strength classes and the four failure classes** (`464d24ea`). ADR-011
latches only lifecycle and engine-contract failures. Busy, schema,
migration inventory and ordinary SQL errors make only that read
unavailable (ADR-011 "Complete latch set"; `src/placement-reader.ts:333–338`,
`:488–529`). So:

| Case in the issuing answer | Handle | Evidence |
| --- | --- | --- |
| **Determined S2**: K on, coherent valid slug | Issued | Class S2 with `tag_s`, `m` and n |
| **Permanent absence**: a missing column declaration, or the row's slug invalid (`slug` is written only at creation at both pins, `projector.ts:192,997` / `:193,1025`) | Issued | Class S1 (`tag_t` only), with n over every entry |
| **K off for the instance** (decided once, section 1) | Issued | Class S0: `tag_s` when valid, no `m`, n = 0 |
| **Optional failure**: the fingerprint statement fails with a non-latching error while placement succeeded | Issued, **unchanged** | `null` in this answer. The page keeps the evidence it already holds (ARS-022 section 8.6). No weaker class is ever issued |
| **Time mismatch** (withdrawn as a separate class; ARS-024 section 8, rule 3): the row exists, but its `time_created` differs from the native `time.created`, or is NULL | An ordinary absence: no slug and no extra gate. A real replacement is detected at the next read whose native `created` differs | — |
| **Mandatory latch** (ADR-011 lifecycle or engine contract) | No answer | — |

The lookup is rule 3.1's statement, `SELECT slug FROM session_v2 WHERE
id = ? AND time_created = ?`. The `CASE` form of `79c8f60` is withdrawn
(ARS-024 section 8).

**Issued count n.** The number of collapsed direct-history entries that are
not L at issuance:
- under S2, by comparing each entry's O2 tag with `m` (below);
- under S1, every entry, because L has no fingerprint;
- under S0, n = 0, with no mark bounds (L9).

L's own new marks never change n.

**How O2 compares `m` with history without reversing an HMAC.** The owner
instance holds K_mac. For each stored direct-history entry (`fp`,
`key_id`), it computes forward `m_e = HMAC(K_mac, "loom.o2.v1" ‖ key_id ‖
fp)[0..16]` and compares `m_e` with the evidence's `m` using
`timingSafeEqual`. An entry is L exactly when they are equal. Neither `fp`
nor K leaves the Store or owner memory, and no HMAC is inverted.

**Stable navigation identity.**
- Within one instance, a Session lifetime has exactly one handle between
  **detected live changes**: the plaintext is only g, `tag_t` and the ID,
  and the nonce is derived from it.
- The handle does not change with slug availability, K, n, an optional
  miss, or another lifetime's direct mark. Those affect only the evidence.
- It changes on restart or when a new live generation is observed.
- No issuance watermark is carried.

**No table, no capacity cutoff.** Resolution decrypts. Nothing is stored
per Session or per visit. The live record of section 4 grows only on
detection. A restart invalidates every handle and every evidence value.

**No bare-ID continuity, and no truncation.** Every admitted row carries an
ID and a `time.created`, so it always gets a handle while the owner is
live. A row whose ID is outside `uid` or whose `time.created` is not a safe
non-negative integer is an **incomplete native record**: as for an
incomparable update time today (`src/dashboard-placement.ts:48–56`), the
whole answer is unavailable, never a shorter list. The catalog's "no
handle" path (`src/session-catalog.ts:278–284`) can then occur only when
the owner has ended.

**Resolution.**
- **Fresh-admission routes:** admit the ID natively. Require `tag_t`
  equal. If the ID has a live record, also require g to be its current
  generation; otherwise g = 0. If `tag_t` differs, a live generation is
  observed (section 4). Otherwise the answer is unavailable, or DS-004's
  "This view changed".
- **O2 and O3:** open the handle and, when supplied, the evidence (its
  binding must match). Apply section 4's bounds for (L, g, evidence). A
  superseded handle still serves its own items inside its bounds.

**Older responses.** A superseded handle never resolves on a fresh route.
Title and evidence states are keyed by handle, so they never cross
lifetimes. The page applies only the newest response for each view and
drops an older one that arrives last (ARS-022 P3).

**Exact return.** The occurrence identity is (relationship, occurrence,
destination handle). Return rechecks both handles.

## 7. Dispatch finish (interface with ADR-015 / ARS-023 `cfe81ad`)

**Capture authority (this ADR).** At Loom's `tool.execute.after` for a
`subagent` call of X with key (`message_id`, `call_id`):
1. **Lookup key r: completed finishes only** (ARS-023 I8, amendment 5 at
   `ee077e9`).
   - A **completed** finish: the after-hook event's
     `result.metadata.sessionID` (ARS-023 H6: `tool.ts:288–303` at
     `d98c6c18`, `:289–304` at `a16cfc23`), only if it is a string, as
     Loom's hook sees it. It is not `output.metadata`, and not the
     evaluator observer's `event.result.output.sessionID`, which is another
     field (`30fb03e9`). Hooks that run later may rewrite the persisted
     value (H6), and content may be rewritten afterwards (H12). Nothing
     proves equality beyond the hook: a later rewrite to another child
     gives **different**, because the fingerprint includes the ID.
   - An **`error`** finish has **no lookup key and no mark**. Loom reads no
     failure metadata: in the inspected stock package sources of both
     pinned versions, no failure carries `error.metadata` (ARS-023 H15,
     which makes no claim about binary bytes), and ARS-023 never consumes an
     error-finish mark (B1 condition 2), so such a mark would keep a
     fingerprint that nothing may use (OC-003). The finish itself is still
     written. Its start keeps outcome `error` (ARS-023 A1), and the child
     keeps its independent family navigation (ADR-013 rule 1).
   - **Revisit trigger:** a newly pinned build whose stock subagent tool
     sets a string `metadata.sessionID` on a failure after the child is
     selected, proven at Loom's shipped hook by a positive S-C1e. This rule
     and ARS-023 B1 condition 2 are then amended together.

   **C1 is covered** for completed calls: the success field is the value
   visible at that finish, which BR-010 authorizes ("At dispatch finish,
   retain the reported child's private fingerprint for that call when
   supported").
2. **Guard.** r is only a lookup key, never authority. In the admitting
   snapshot, one allowlisted statement runs:

   ```sql
   SELECT slug FROM session_v2
   WHERE id = ? AND time_created = ? AND parent_id = ? AND fork_session_id IS NULL
   ```

   with r, r's native `time.created`, and X. The fork filter is explicit
   (`b1750ffb`), although a fork also has `parent_id` null (ARS-023 H11).
   Both X and r must be **independently admitted** in the same snapshot by
   the shared predicate of rule 3.1, from the caller's own native reads. A
   row is a direct `reported-child` mark with `session_id` null. Anything
   else gives no mark.

   **Retention, precisely.** This ADR adds no retention of r: the mark is
   an HMAC and `session_id` is null. The **existing** `result_digest`
   already hashes the whole result, r included, and persists that hash. It
   is pre-existing, unchanged, not a fingerprint, and never compared under
   this ADR. Whether that digest itself is acceptable is outside this
   decision; it stays as accepted before.
3. **C2 is rejected.** There is no buffer of progress-event IDs. That would
   be retention outside finish-time authority. A failure, including one
   after progress, gets no mark (rule 1), and its start stays unlinked.

**Read interface.**

```text
recipientLifetime(finishSeq, c, coherentRow(c)) -> "matched" | "different" | "unestablished"
```

It returns **matched** only if c's current fingerprint, from the snapshot
that admitted c into E(X), is comparable to and equal with the
`reported-child` mark, and c's ID has **no conflict**, **no equal-tag live
generations**, and c's admitted lifetime is the **current** generation of
any live record for it. Live evidence takes precedence over any stored
match (`b1750ffb`). The equal-tag veto prevails **regardless of the
finish's `seq`**: a delayed observation of an earlier generation can
commit after `openHw`. ARS-024 section 7.3's positional downgrade, which
replaces only section 4's author-mark condition, does **not** apply here.
c's fingerprint and generation must come from this answer's own coherent
issuance of c, never from a cached reference with the same ID, generation
or handle. In ARS-024's registry, "equal-tag live generations" means
that c's current generation has g ≥ 1 and is not separable (`sep(G)`);
then the answer is never matched, at any position (ARS-024 section 7.3,
"Scope of the downgrade"). The HMAC includes the ID, so a later after-hook rewrite that
makes the persisted part name another child (ARS-023 H6) gives
**different**.
- **Consumer.** Exactly one: the owner instance's journal read, when it
  decides a binding under ADR-013 rule 1 and ARS-023 B6. That instance
  holds the live generations. No other route calls it.
- **No receipt expansion.** It returns only the class. ARS-023's receipts
  and wire gain no field.

**Binding** (ARS-023 B6). A call binds only if all of these hold:
- B4's exact report names c;
- c is in E(X), admitted independently;
- the author marks of the start and finish are matched to X;
- `recipientLifetime` returns matched;
- the B2 revalidation passed. B2 recomputes the attribution classes of the
  start and finish and the `recipientLifetime` result, because a new direct
  mark or a new live generation can change them between batches (ARS-023 concern
  `b37e852e`; the ARS-023 owner applies this);
- a **usable control** exists: a Session handle **and** its ARS-022 title
  state (I5).

**A note yields only to a usable bound link** (ARS-023 B7; ADR-013 rule 1).
A binding never admits, creates or withholds a family member.

**ARS-023 items resolved here.**
- **I1:** ADR-013 rule 1 is corrected.
- **I2:** family notes never depend on dispatch (section 5).
- **I3:** the references above are now H6 and B6. The dispatch decision is
  ADR-015, so there is no numbering collision.
- **I4:** accepted as L2.
- **I5:** a usable control needs both the handle and the title state.

**What ARS-023 never receives:** a fingerprint, key, slug, creation time,
tag or evidence value.

### Interfaces N1–N4 for ARS-023 `6269c6e` (B9)

ARS-023's V and Y tables are approved by QA `66064575`. Its integration
still depends on these four answers.

- **N1, the author class of a row inside L_f: confirmed, with a release
  check** (`eb77a495`). `authorContext` records the handle that N_X's
  `issue` returned. The final synchronous release requires that handle to
  be current in the answer's own registry (ARS-024 I3 and section 9). Otherwise X was superseded after N_X, which is an established
  loss (ARS-024 section 9, V19). The same check applies to recipient c
  (V20).
  - **Context.** `authorContext(X, coherentRow(X), L_f)` is built once per
    L_f snapshot. It holds X's current fingerprint from N_X, X's direct
    history read in L_f's Store snapshot, and X's live generations.
  - **Call.** `authorClass(context, row)` returns only matched, different
    or unestablished, by section 4's table, with the row's own mark or its
    copied origin.
  - **Coverage and cost.** It may run over every row that B2 step 6.1
    names. The history is read once per L_f, and each row costs one
    comparison.
  - **Scope.** Bounds (section 4) belong to tokens on O2 and O3. The fresh
    journal of X classifies against X's current fingerprint without them.
- **N2, pairing over J(b): confirmed.**
  - J(b) is Fact(b) without different rows, which is exactly section 5's
    "never combined".
  - For a fixed context, a row's class changes within one answer only from
    matched to unestablished: a new live generation or a late recurrence.
    It never moves into or out of different, because a mark is written in
    its own row's savepoint and never later. So J(b) is stable.
  - ADR-007's condition 7 over J(b) is applied by ADR-007's owner at
    integration.
- **N3, handle identity: changed and confirmed.** The handle identity is
  (g, `tag_t`, ID). Within one instance it is equal and comparable
  between detected live changes. Since this amendment it no longer changes
  with slug availability, an optional miss, n or another lifetime's mark,
  all of which move to the evidence (section 6). C_bind compares handle
  identity only, never evidence.
- **N4, ADR-013 rules 5 and 6: accepted** in ADR-013 rule 5.
  - Its stored sequence hash, C_seq, omits each call control's target,
    which C_bind carries.
  - The computability rule is ARS-023's (B8).
  - Rule 4's occurrence identity keeps the target.
- **F6 hold.** No journal binding through `recipientLifetime` until F2, F3,
  F4 and F5 and ARS-023's consumer revalidation (B2) are proven
  (QA `b09ab709`).

## 8. History before fingerprints

Rows without marks are unestablished everywhere. They are shown qualified,
never backfilled, and never the basis of a link. Nothing is excluded in bulk
and no record is rewritten.

## 9. Limits (best-effort)

- **L1:** a replacement with both inputs unchanged, or a slug collision
  (899 values) in the same millisecond, matches. A handle binds the ID and
  creation time only, so a replacement created in the same millisecond
  changes no handle and is detected only through evidence and marks.
  Matched answers carry the
  qualification where readers could take them as certain; the wording is the
  designer's.
- **L2:** direct marks and tokens exist only where the reader is bound (P1
  today). Elsewhere activity, and the ties from it, are unestablished and
  shown qualified. Selection and recording work as today (section 3.3).
- **L3:** for a record with no origin, a replacement between the host event
  and the admitting read in the same handler is not detected.
- **L4:** the child may be replaced between its selection and the finish
  hook.
- **L5:** a replacement seen only by a reader, with no direct mark written,
  is held only until restart (live generations). After restart it is absent
  evidence, and matches stay qualified (X1).
- **L6:** copies of the Store file carry K.
- **L7:** unmarked items cannot be ordered against a replacement that
  writes no direct mark. Before it is observed there is no bound. After a
  live observation, items up to `retiredHw` are kept for the superseded
  generation, and items after the previous generation's `seenHw` are kept
  for the new one, so an item between can be shown under both (E2, E4).
  Either way it is shown only as unestablished and qualified, never as
  attributed. This is the residual ambiguity under the current grant, not
  a guessed order.
- **L8:** an older Loom writer's focus write removes the focus mark (rule
  3.3). The selection then applies and its tie is qualified. Whether every
  older supported version accepts the triggers is verified in F3.
- **L9:** an instance with K off (S0), a handle used without evidence, or
  unestablished mark bounds has no mark-based bounds.
  Only live observations bound O2 and O3 there. With K off, O3's unbound
  witnessed rows inside those live bounds stay shown with attribution null,
  and witness family links reach only targets freshly admitted in the same
  answer (user decision `7a815ba3`; ARS-024 sections 7.2 and 7.4).
- **L10:** a direct mark whose capture read preceded another lifetime's
  occupancy but committed after it reads, by `seq`, as contrary evidence.
  It then sets an upper bound early, and the earlier token withholds later
  items on O2 and O3. This errs toward withholding; the items stay under
  their Actions and on fresh routes.

## 10. Owner resolutions and what remains infeasible

The BR owner resolved X1–X3 (session `ses_d77b995adffeGs6zx0rkGMS02e`):

| Item | Resolution | Realized by |
| --- | --- | --- |
| X1 | Live-context mismatch invalidation only; no fifth persistent role; after restart, qualify the absent evidence | Section 4, "Live generations"; L5 |
| X2 | Change the opaque token wire if needed; no new visit cutoff; no bare-ID continuity | ARS-024: 64-hex handles per generation in an uncapped in-memory registry; section 6's sealed tokens are withdrawn |
| Selection and O2 boundary (later ruling against `d849614`) | Missing tracking preserves normal implicit selection and scoped citations. Only a genuine mismatch for that particular selection blocks inheritance, never an older mismatch; a valid reselection works. After a block, ordinary validation applies, including scoped citations; an explicit Action or reselection restores it. The O2 boundary is not proof by itself: only independently eligible historical ties are kept, and the last supported tie at the detection high-water mark is kept | Rule 3.3; section 4, "Change point"; section 5, O2 and O3 |
| X3 | No blanket loss of selection outside P1, nor of eligible historical ties. Normal selection and recording are preserved without tracking. An established conflict blocks inheritance (narrowed by the later ruling above to a genuine mismatch for that selection). Independently evidenced historical Action and Plan navigation stays, qualified, with recorded context. Missing marks alone neither revoke O2 or O3 nor establish new ties | Sections 3.3 and 5 |

**Fundamentally infeasible under current authority**, and so stated as
best-effort limits:
- **L1:** a replacement with both inputs unchanged;
- **L5:** a reader-only replacement observed before a restart.

**Compatible resolutions:**
- tokens (section 6, from existing source);
- live generations (in memory);
- selection preservation, blocked only by a genuine mismatch for that
  selection (section 3.3).

**Critic follow-up `fb647e69` (`13a45bcb`, `30fb03e9`), all folded in:**

| Finding | Correction |
| --- | --- |
| History cannot see a current mismatch; [A, B] with current A | Section 4: ledger-only direct history with a summary; the current fingerprint classified separately |
| Supplied IDs used as authorization; eligibility decided after close | Rule 3.1 and F2: the shared admission predicate runs inside the snapshot before any slug is read |
| Child guard and fixture | Section 7 and F2: `fork_session_id IS NULL`, parent and fork columns in the fixture, a positive control |
| Removing the selection before validation; explicit versus implicit basis; older writers | Rule 3.3 (order, error remedy, focus triggers, L8) and the `basis` column |
| K and tag contradictions | Section 1 ("Decided once"); tags use instance keys only |
| No token truncates the catalog | Section 6: every admitted row gets a token; an incomplete record makes the answer unavailable |
| Witness binding and a delayed finish | Rule 3.1 and O3: per-row bindings, copied from the start |
| Family note and fact identity | ADR-013 rule 4: epoch, conflict, outcome and tie added |
| Owner map exhaustion | ARS-024: no capacity cap; memory is measured by S-W (ARS-024 L1) |
| Backup verifier prints private BLOB rows | Section 1, "Backup verifiers" |
| Success field `result.metadata.sessionID`; S-C1 scope | Section 7 and Confirmation |

**Critic follow-up `1cf29c30` (`f42b854d`, `b1750ffb`), all folded in:**

| Finding | Correction |
| --- | --- |
| F1 summary loses membership; [A, B] versus [C, B] | Section 4: the summary keeps its entries and key; the F1 candidate already does |
| F2 coherence before slug; strict fork guard; both parent and child admitted | Rule 3.1, section 7 and F2: `time_created` and `fork_session_id IS NULL` in the predicate |
| Focus order with older writers; missing mark without a position; equal high-water marks | Rule 3.3: triggers on `focus`; the block uses only the current focus mark and the author fingerprint, no ledger order |
| O2 token issued before any mark; Plans and selections without `seq`; detection is not an event order | Section 4, "Bounds of a lifetime"; issued count n in the evidence; `ledger_hw` on Plan and focus marks; L7 states the residual ambiguity |
| Slug availability changing the token and the title cache | Section 6: the handle never depends on strength; slug availability changes only the evidence |
| Old verifier passing on empty tables | Section 1: explicit suppression by name; old verifiers must not be used |
| Live-mismatch precedence and the dispatch consumer | Section 7: precedence, one consumer, no receipt field |
| Outcome terms | ADR-013 rule 4 uses DS-004's terms |

**Critic follow-up `b09ab709` (`82f14f97`, `b5deb003`, `464d24ea`), all
folded in:**

| Finding | Correction |
| --- | --- |
| O2 matched at any time transfers a replacement's tie (token A at n = 0, then B, then A-like) | Section 4, "Per item under a token": an item outside the bounds is excluded even when matched; copied marks keep their origin's position (E1, E1′) |
| No lower bound for a later lifetime; an unmarked row between two lifetimes | Section 4: a lower bound from the last not-L run and from the previous generation; such a row is qualified under both, never attributed (E2) |
| Superseded token versus valid O2 and O3 history | O2 and O3 serve a superseded handle inside its bounds only; fresh routes reject it |
| The first high-water mark per superseded lifetime | `retiredHw` is set once (section 4) |
| O3 bound to tags only | O3 uses the row's occurrence binding and the same bounds |
| Optional failure treated as a latch; weaker reissue; family taken down | Section 6: the handle is independent of strength; four failure classes; an optional miss gives null evidence |
| Live A→B→A: a fresh token equal to the retired one | A live generation g in the handle (E4) |
| Plans and selections without `seq` | `ledger_hw` on Plan and focus marks; strict comparison against live bounds; items without a position follow the no-bound rule |
| Page states for the rail plus a full chain plus returns | ADR-013 rule 8 and ARS-022 8.6: every mounted state is pinned, whatever its number |
| Stale backup wording | "Technology impact" corrected |

**Ambiguity that the current grant cannot resolve.** Unmarked records
cannot be ordered against a replacement that writes no direct mark, and a
live observation bounds only what was written before it was seen. The
design does not invent an order. Such an item is shown only as
unestablished and qualified, possibly under both neighbouring lifetimes
(L7). Plans and selections are ordered by `ledger_hw` where they have a
mark; legacy ones without a position are shown only while no bound exists.

## Options considered

| Option | Disposition |
| --- | --- |
| Generation records with lifetime ends (first design) | Rejected (`b5a704d3`) |
| AES-SIV sealed handles | Rejected: absent from both runtimes (`45ed49c7`) |
| HMAC token with a bounded owner map (amendment of `02ffa95`) | Rejected by the BR owner: a capacity cutoff (X2) |
| Focus content digest with a ledger high-water mark (`d849614`) | Rejected: an older writer's change leaves no position, and equal high-water marks do not order a focus write against direct history (`b1750ffb`). Triggers remove the mark instead |
| Per-request strength in the token without a fixed class | Rejected: the token, and with it ARS-022 identity and the title cache, could change for one Session (`f42b854d`) |
| An issuance watermark inside the token (draft after the owner's resolutions) | Rejected: the token would change at every ledger write, so one Session would have many handles (ARS-022 P1). Section 4's bounds limit O2 instead |
| Omitting a row that gets no token | Rejected: a shorter list reads as complete (`30fb03e9`) |
| Strength class and issued count inside the handle (`a136c15`) | Rejected: an optional miss would mint a weaker handle, or the answer would have to fail (`464d24ea`) |
| Sealed `fp` in the evidence instead of `m` | Rejected: a persisted fingerprint would sit in browser state, even encrypted. `m` is keyed per instance and compared forward |
| Existing entry-handle AES-GCM construction for Session tokens | Chosen by the second design; **withdrawn** by ARS-024 section 1, because a stateless token cannot carry the issuance baseline. It fitted a fixed maximum, was stateless and the same for one lifetime between detected changes, and was already in the source |
| Tags derived from K | Rejected: a tag would change at the first write or after key loss (`3d046491`) |
| Recurrence from all marks | Rejected: copied marks would imitate a conflict |
| Recipient as family evidence for a known-replacement parent | Rejected: circular, and contrary to BR-012 (`043814e4`, ARS-023 I2) |
| A buffer of progress IDs (C2) | Rejected: retention outside finish-time authority |
| **Per-role direct and copied marks, native-tag tokens, epoch (chosen)** | Within OC-003 and BR-013 |

## Technology impact

- Unchanged from the second design: two tables, extra statements per
  admitting read, and a private key whose loss makes every older mark
  unestablished.
- **Changed by this amendment:**
  - no Session-handle wire change: the sealed handles and evidence this
    amendment once listed are withdrawn (ARS-024);
  - an in-memory registry of generations, one per lifetime named, with no
    cap until the owner lifetime ends (ARS-024 L1);
  - 32 bytes of binding per witnessed row, within the witness's existing
    50,000-row bound;
  - an 8-byte `ledger_hw` on Plan and focus marks.

  Selection and historical ties are preserved (X3). A backup verifier saved
  before this change must not be used on a Store with the private tables
  (section 1).

## Implementation slices

**Allowed now (QA `18e692cf`, `fb647e69`, `1cf29c30`, `b09ab709`):**
- F1 and F2, isolated;
- **F3a** for isolated preparation (below);
- no capability, activation, route or release use.

Nothing here depends on X1–X3 or on resolving handles.

**F1 Pure core.** Inputs: K, K_seal and K_mac supplied as 32-byte arrays;
synthetic `(id, slug, time_created)` tuples; synthetic mark rows. It
provides:
- input validation (section 1, including the lone-surrogate rule);
- `fingerprint` and `keyId` with the canonical encoding of section 1;
- `history(sessionId, keyId, marks)`: only direct ledger author marks of
  that ID; a malformed qualifying mark or a duplicate `seq` (checked
  before other keys are skipped) gives unestablished; other keys skipped;
  entries collapsed, each with its fingerprint, `firstSeq` and `lastSeq`; plus `epoch`, `last` and `recurrence`;
- `context(history, current)`: the current fingerprint kept separate,
  counted only under the history's key and against a non-empty history,
  with membership deciding a recurrence;
- `classify(target, mark, context, liveDowngrade)`: equal-tag generations, like a
  conflict, turns equal into unestablished;
- `issuedCount(history, lifetime)`, `ledgerChangePoint(history,
  lifetime, n)` and `ledgerLowerBound(history, lifetime, n)` for strength
  classes S2, S1 and S0 (sections 4 and 6), with the S2 lifetime given
  either as a fingerprint or as `(m, key_id)` with a supplied K_mac;
- `tagT`, `tagS`, `o2Tag`, `sealHandle`/`openHandle` and
  `sealEvidence`/`openEvidence` with the existing entry-handle
  construction and supplied keys.

**Under ARS-024:** the last item, K_seal and K_mac are withdrawn and are
not built. `issuedCount`, `ledgerChangePoint` and `ledgerLowerBound` are
superseded by ARS-024's window W(G) (see "Under ARS-024" below).

No copied, selection, focus, Plan, reference or reported-child mark is ever
history. Fixed test vectors are cross-checked by an independent HMAC
implementation. There is no I/O, clock, randomness or Store access.

**F1 candidate reconciliation** (`dedc9ccf`, `src/session-fingerprint.ts`,
static reading only). The candidate is **compatible** with this amendment
and is a correct subset of F1:
- **Encoding:** domain tags as raw bytes without a length prefix, then
  u32 big-endian length-prefixed UTF-8 fields, `time_created` as its
  decimal string, and `key_id` from the tag alone. This is now the
  normative rule of section 1.
- **Validation:** `uid` IDs; slugs of 1–256 UTF-16 units without U+0000 or
  a lone surrogate; safe non-negative `time_created`. Adopted.
- **History:** `seq` must be a safe integer of at least 1; a malformed
  qualifying mark makes the history unestablished, and that check precedes
  the key filter, so a malformed mark under another key also gives
  unestablished (errs toward qualification; accepted). Other keys are
  skipped and adjacent repeats collapse. Adopted, **except** the duplicate
  `seq` check, which runs after the key filter (`dedc9ccf:120–123`) and so
  misses a duplicate across two keys: correction 4 below.
- **Current versus history:** current is counted only under the
  history's key and against a non-empty history; [A, B] with current A is
  a recurrence and [C, B] with current A is not. Comparable and unequal is
  different whatever the history. Matches this amendment.

**Corrections the candidate needs** before it is the whole of F1:
1. `classifyAttribution` must take a **live-downgrade** input (equal-tag
   generations), which, like a conflict, turns equal into unestablished
   (section 4).
2. `DirectHistory` entries must keep **`firstSeq`** and **`lastSeq`**: the
   first gives the upper bound and n, the second the lower bound.
3. Add the missing F1 functions: `issuedCount`, `ledgerChangePoint`,
   `ledgerLowerBound`, `tagT`, `tagS`, `o2Tag`, `sealHandle`/`openHandle`,
   `sealEvidence`/`openEvidence`, with V5–V8.
4. **Duplicate `seq` before the key filter** (QA `b09ab709`, reviewer
   `4e6e548a`). `dedc9ccf:120–123` checks duplicates after skipping other
   keys. Section 4 makes any two qualifying marks with one `seq`
   unestablished, like a malformed mark, so the check must run before the
   filter.

**Ruling on `6fb52eeb`** (`issuedCount`, `ledgerChangePoint`):
- **Unestablished for an unsupported n.** An n larger than the comparable
  not-L history gives **unestablished**, not none. This is correct: the
  token's baseline is not in the evidence. Section 4, "Unestablished
  bounds", says how O2 and O3 then behave.
- **Counting.** It counts collapsed not-L entries and skips n of them, not
  n raw entries, as section 4 requires.
- **Lifetime as fingerprint plus key ID.** Correct for the pure core and
  for fresh routes, which hold the current fingerprint. O2 never holds
  `fp`: it holds `m` from the evidence. So F1 must also accept the S2
  lifetime as `(m, key_id)` with a supplied K_mac. It compares each entry
  forward through `o2Tag(K_mac, key_id, entry.fp)`, as section 6 states,
  and never inverts an HMAC.
- **Lower bound.** `ledgerLowerBound` (the `lastSeq` of the n-th not-L
  entry) is still to add.

Its header should cite this amendment once committed. Nothing else in
`dedc9ccf` or `6fb52eeb` conflicts with the pending corrections.

**Under ARS-024 (operative):**
- `issuedCount` and `ledgerChangePoint` of `6fb52eeb` are superseded by
  ARS-024's window W(G). They may be reused only if they reproduce its V1,
  V3, V11 and V14.
- The sealed handle and evidence codec draft `5995831` is **obsolete**. It
  has no production authority and must not be frozen.

**F3a: author and selection writes and private keys, isolated
preparation.** It depends on F1 and F2 only, never on handles, evidence,
classification, routes or `recipientLifetime`.
- **Contents:**
  - the key table and key creation (section 1);
  - the mark table with `basis` and `ledger_hw`;
  - the three `focus` triggers;
  - direct author marks at capture (rule 3.1);
  - copied marks for finishes, answers and references;
  - the selection copy and the inheritance block (rule 3.3);
  - Plan author marks;
  - the failure classes (rule 3.2);
  - the backup verifier and its documentation (section 1).
- **Inputs:** F1's `fingerprint` and `keyId`; F2's admitted, coherent slug
  rows; existing Store transactions; hook payloads.
- **Outputs:** rows in the two private tables only. No route reads them
  until F4.
- **Gate:** the capability `session-fingerprint-read` stays unlisted, so no
  production process writes a mark.
- **Excluded:** the reported-child mark (F3b, with F2's child variant and
  ARS-023), handles, evidence and any reader.
- **Integration holds** (QA `b09ab709`; not design blockers for
  preparation):
  1. **Schema generation.** The new tables and triggers change the
     schema generation. Open connections then revalidate semantic
     classification, and bounded callers fail closed until they have
     (`src/semantic-reader.ts:108–125`).
     - **Where installation runs.** `installSessionMarkSchema` runs only
       in the Store constructor's `BEGIN IMMEDIATE`, after the existing
       DDL and **before** `classificationGeneration(db)`
       (`src/store.ts:134–165`). So the installing connection publishes the
       generation that already includes the new objects. Nothing installs
       later in a Store's life.
     - **An intact Store changes nothing.** On an intact Store,
       installation runs no DDL, so `PRAGMA schema_version` is unchanged
       (test with a second open). The generation moves at most once per
       Store.
     - **Other open connections.** A connection open across the
       installation, of this or an older supported version, sees a new
       generation. Its bounded readers fail closed ("classified" gaps)
       until it revalidates through `assertClassification` or reopens.
       That is the existing behavior; no new mechanism is added. Its
       writes are unaffected.
     - **The semantic check is unaffected.** It inspects only
       `ledger_semantic_*` objects (`src/semantic-reader.ts:52,64–72`), so
       the new `session_*` objects never fail it.
     - **Older-writer guarantee: no new refusal.** Installing the objects
       never changes whether an earlier writer accepts the Store. It
       does not change `user_version`, and it adds no object that an
       earlier writer's open-time checks inspect. This is not downgrade
       support. The migration guide's rule stands: rollback does not
       permit an older Action writer against an upgraded Store, and
       old-runtime recovery uses a preserved snapshot. Two cases differ:
       - **Open across the change.** A writer of any earlier version that
         is already open keeps writing records with no marks. Its focus
         insert, update, re-selection and clear fire the triggers and
         remove the mark. Evidence: the frozen `3f08da9` and `c9ffcfa`
         writers in `tests/session-mark-install-native.test.ts` (the
         "already open" test, at `7411801` and `79d6c05`).
       - **Reopened after the change.** Only an earlier writer whose
         accepted version set contains the Store's version can reopen it.
         - The frozen `3f08da9` and `c9ffcfa` writers accept versions 0
           and 1 only. Since `e1c6a66` (#233), the current constructor raises a
           version 0 or 1 Store to version 2 on every open, with or without
           the opt-in (`src/store.ts:181` at `79d6c05`).
           Their refusal ("Unsupported Loom Action database version;
           existing data was not modified") is therefore the existing
           version rule. It modifies nothing and is identical with and
           without the objects (the "refuses it by version" test). It is
           not an F3a regression, and F3a does not change it. These
           writers are not the reopen evidence for this hold.
         - **The applicable earlier writer** is a build that accepts
           version 2 and has no session-mark code: main at `5d84e8b`. That
           build accepts versions 0–3 (`src/store.ts:96,104`). Its only
           schema check, the semantic check, inspects
           `ledger_semantic_*` objects and the classification table
           (`src/semantic-reader.ts:52`). The new tables and the `focus`
           triggers are outside both. That is static evidence only.
         - **Reopen proof.** It uses a frozen copy of `5d84e8b`'s Store and
           its local imports, byte-identical, with recorded provenance, in
           the manner of the existing frozen fixtures. The steps below
           state what it must show.
           - **Met** in the scope of critic QA `caca5218`: result
             `9a1cab7c` ran `bun test
             ./tests/session-mark-install-native.test.ts` at `016bc3da`
             (34 pass, 0 fail, 403 expectations). That covers the frozen
             `5d84e8b` writer, plus the published `168b104d` Store as a
             second version-compatible writer.
           - **On the composition line**, the proof's commits are
             present as patch-equivalent cherry-picks, not by ancestry:
             `d91f90f`, `dd6225a` and `5441333` match `f616505`,
             `d221803` and `016bc3da` by `git patch-id --stable`, and
             `016bc3da` is not an ancestor of `74a96be` or `782a073`. The
             test file and both fixtures are byte-identical at `016bc3da`,
             `74a96be` and `782a073` (checked statically).
           - **Not rerun on the composition.** The product code differs
             only by `Store.ownerRead` and by comments, but `9a1cab7c`
             remains a result for `016bc3da`. A composition that carries
             neither set of commits must add the tests. The run on the
             composition that is integrated is owed with that integration
             (ARS-024 Confirmation, F3a row).
           1. The current build opens a v2 Store twice: once with the
              opt-in, which installs the objects and writes a focus mark,
              and once without it, as a control.
           2. The frozen writer reopens each Store. It must open both. It
              then creates an Action, records, selects, re-selects and
              clears focus.
           3. In the opt-in case, its focus writes remove the mark. No
              error occurs, and `inspectSessionMarkSchema` still reports
              `intact`. Afterwards, the current build reopens with the
              opt-in and runs no DDL (`schema_version` unchanged).
           4. In both cases, the frozen writer's results, ledger rows and
              `user_version` are identical apart from the private tables.
         - If the control case also fails, the failure is an existing
           compatibility gap outside F3a, owned by the migration
           guidance. This hold then stays open and is not met.
       - **Before activation**, repeat the reopen proof against the
         release that activation replaces, if that release is not
         `5d84e8b`. Objects reach a user Store only when the opt-in is
         first passed, and no production source passes it today.
       - If a version-compatible earlier writer refuses the Store or
         fails a write because of the objects, the "Reconsider" trigger
         below applies.
     - **Installation failure.** A `defective` schema or a local DDL
       failure means tracking is off for the process: no key creation, no
       marks, and the Store opens and writes records as before. Nothing is
       repaired, dropped or rewritten, and the reason is a fixed code. A
       mandatory failure inside installation, while the constructor's
       transaction is still open, is rolled back to the installation
       savepoint and also gives tracking off. If SQLite ended the
       transaction, or the cleanup failed, the constructor fails as it
       does today for its own storage failures. Installation is tried
       again on each open.
  2. **Optional writes.** Tests that every optional failure keeps its
     record committed.
  3. **Verifier tests** with empty and with non-empty private tables.

**F2 Isolated P1 reader fixture.** A reader operation on synthetic
fixtures only, with no capability and no production binding. Its lookup
semantics, request shapes, failure classes and parity rule are ARS-024
section 8, which controls where this list differs (`1cf29c30`:
this list controls):
- **Inputs:** IDs with their already-local, validated native facts
  (project, directory, update time, `time.created`) and the owner's
  project ID. A supplied ID is never authorization.
- **Inside the existing `readSnapshot` transaction**, after the placement
  rows (`src/placement-reader.ts:410–436`): the whole-snapshot
  contradiction rules, then the per-row admission predicate, both moved
  into one shared pure function that `createPlacementCheck`
  (`src/dashboard-placement.ts:43–81`) also uses; then the fingerprint
  statement `SELECT slug FROM session_v2 WHERE id = ? AND time_created = ?`
  for IDs that passed, so a slug is projected only for a coherent row.
- **Guarded child variant:** the statement of section 7, with
  `time_created`, `parent_id` and `fork_session_id IS NULL` in the
  predicate, and **both** parent and child admitted by the same predicate
  in the same snapshot.
- **Declarations** are checked from the `PRAGMA` rows already read: `slug`
  TEXT, `time_created` INTEGER, `parent_id` TEXT, `fork_session_id` TEXT
  (ARS-023 H2). A missing declaration gives no fingerprint, never a
  refusal.
- **Failure classes stay separate:** fingerprint failures are optional
  only; every ADR-011 latch and closure rule stays mandatory. Results stay
  in memory, never in `evidence` or logs.

**F2 fixtures.** The current fixture's column set is the five placement
columns (`tests/helpers/placement-wal-fixture.ts:177–193`), which cannot
test the child guard. F2 adds `slug`, `time_created`, `parent_id` and
`fork_session_id` with the pinned declarations, seeds for a parent, an
eligible child (the **positive control**), a fork, a child of another
parent, an unadmitted child, an unadmitted parent and an incoherent
creation time, and keeps the five-column fixture for R5 and R7.

| Slice | Content | Status |
| --- | --- | --- |
| F1, F2 | As above | **Allowed** |
| F3a | Key creation, mark table, focus triggers, author, copy, selection and Plan marks, backup verifiers and their documentation | **Isolated preparation allowed**; integration held (three holds above). QA `24d63d34`, a static review at `7411801`/`79d6c05`, found that holds 2 and 3 have the named tests they need: coverage only, not an independent execution. Critic QA `3a57df2c` then found holds 2 and 3 met at `35a03b8`, through a static review of the logs. Hold 1 is met in the scope of critic QA `caca5218`: result `9a1cab7c` at `016bc3da`, whose tests are carried on the composition line as the patch-equivalent `d91f90f`/`dd6225a`/`5441333`, not by ancestry. The run on the integrated composition is owed. Integration itself is still held by the ARS-024 gate |
| F3b | Reported-child capture (section 7) | Held until F2's child variant and ARS-023 integrate |
| F4 | Routes: ARS-024 sections 6 and 7 | **Blocked** until ARS-024 is accepted for integration and the integration holds above are met. Its pure-model gate V1–V43 passed at `1455dc5` (run `0c56429e`, critic QA `01cf4ea4`), which approves the model only |
| F5 | ARS-024 registry, issuance and witness binding `{id, g}`; return; ADR-013 family identity; ARS-022 server issuance per generation | **Blocked** as F4; cross-Session question-link and Plan-reporter controls follow ARS-024 section 9 (BR owner ruling). The capture side (registry instance, issuance at capture, witness binding, finish binding) is specified in ARS-024 section 14. Its gate is ARS-024 Confirmation, "Integration gate for F5": met and owed evidence, and the critic's integration decision still owed. The return, family identity and server issuance ride with F4 |
| F6 | `recipientLifetime` for ARS-023 | Match rule may be built in isolation. The isolated projection `cd34e81` passed targeted static review `88bfa069` (confirmed fingerprint key, finish-role lookup, position-free `sep` veto); it still needs the owner's proof of ARS-023 D27 R7 (exact issuance) and the completed-only status and consumer integration (`f520b4c`, ARS-023 B1 condition 2). No journal binding until F2–F5 and ARS-023's B2 revalidation are proven |

## Confirmation

**F1 (pure):**
- **V1:** published vectors, and every input variant changing `fp` and
  `tag`.
- **V2:** an invalid input gives no fingerprint.
- **V3:** a different `key_id` gives incomparable.
- **V4:** history: [A] has epoch 0; [A, A, B] collapses to [A, B] with
  B's `firstSeq`, epoch 1 and a known replacement; [A, B, A] has a
  recurrence. With [A, B] and current A, an old mark A against target A is
  **unestablished**; with [C, B] and current A it is not a conflict. An
  empty history or a current fingerprint under another key adds nothing.
  A `seq` of 0, a non-integer, an unsafe integer, a malformed `fp` or a
  duplicate `seq` gives unestablished.
- **V5:** handles and evidence round-trip a 120-character ID; handle
  lengths are 67 to 226 characters and evidence lengths 67 to 110;
  tampered, non-canonical, wrong-AAD, other-key and mismatched-binding
  values are refused. The same inputs give the **same** handle; a
  different g, `tag_t` or ID gives a different one; strength class, n,
  `tag_s` and `m` change only the evidence. The O2 match tag is stable for
  one key and differs for another `key_id`.
- **V6:** equal-tag generations, like a conflict, turn equal into
  unestablished.
- **V7:** issued count and bounds:
  - a token issued at n = 0 before any mark, then a first direct entry B,
    has its upper bound at B's `firstSeq`;
  - L's own later entries change neither n nor the bounds;
  - a not-L mark equal to an earlier not-L entry, after an entry of L,
    sets the upper bound (E3);
  - the lower bound is the `lastSeq` of the n-th not-L entry;
  - under S1 every entry counts; under S0 there is none;
  - an n larger than the comparable not-L history gives unestablished;
  - the S2 lifetime given as `(m, key_id)` with K_mac gives the same
    results as when given as a fingerprint.
- **V8:** a duplicate `seq` across two keys gives unestablished.

**F2 (fixture, both profiles):**
- **R1:** placement output is byte-identical with the fingerprint statement
  on, off, and failing without a latch.
- **R2:** every latch and closure case of ADR-011 is unchanged with the
  statement present.
- **R3:** rows are returned only for IDs that the in-snapshot predicate
  admitted; a contradicting row gives no rows at all; a supplied ID that
  fails the predicate gives nothing; an incoherent `time_created` projects
  no slug.
- **R4:** the child variant returns the eligible child (positive control)
  and nothing for a non-child, a fork, another parent, an unadmitted child
  or an unadmitted parent.
- **R5:** a missing column declaration gives no fingerprint and placement is
  unaffected.
- **R6:** no slug or time in `evidence`, errors or logs.
- **R7:** the five-column legacy fixture gives no fingerprint and placement
  is unchanged.
- **R8:** on every fixture, the in-snapshot predicate and the after-close
  placement decision admit the same IDs.

**Held slices (synthetic, later):**
- BR-013 verification:
  - a move;
  - reuse with either input changed, and with both unchanged;
  - A answered by B;
  - a selection change during a call, and an A→B selection whose new mark
    fails;
  - a late finish after a replacement;
  - an older response arriving last;
  - each input removed, and tracking interrupted during explicit writes.
- O2 per basis: section 4's per-item rule, with ADR-006 eligibility first;
  a tie at exactly `retiredHw` is kept and the next one excluded; a Plan or
  selection mark whose `ledger_hw` equals `retiredHw` is excluded (strict);
  a legacy Plan without a mark shows only while there is no bound.
- A legacy record with `action_id`: navigation preserved and qualified, with
  its recorded context, in Session views and O2. Never a new tie.
- Selection: a non-P1 start with no marks applies the saved selection, a
  record citing that Action's observations validates as today, and the
  tie is qualified. Only a comparable, different focus mark and author
  fingerprint block. A live mismatch alone, a recurrence, incomparable
  marks, a missing author fingerprint or the stored history does **not**
  block. After a block, a record citing Action-scoped observations fails
  with the fixed remedy, and one without such citations is written
  unscoped; an explicit `action_id` then validates in scope. A→B
  replacement, then B reselects: B's next records inherit normally. An
  older writer's focus insert, update, identical re-selection or clear
  removes the mark through the triggers, and the selection then applies.
- Handles: one handle per Session between detected live changes, across
  all routes and pages, whatever the slug availability, an optional miss,
  n or K; previous-instance handles are refused; there is no capacity
  limit at 100,000 lifetimes; an incomplete native record makes the
  catalog page unavailable, never shorter.
- Failure classes: an optional miss between two S2 answers keeps the same
  handle, gives null evidence, and leaves the Session and its family in
  the answer. Permanent absence gives S1. Positive incoherence makes a list
  unavailable. An ADR-011 latch gives no answer.
- Bounds: E1, E1′ (a separate test from [A, B, A]), E2, E3, E4 and E5 of
  section 4, on O2 and on O3, for explicit, implicit, Plan-revision and
  current-selection ties.
- Live A→B→A: three generations; the old handle is rejected on fresh
  routes and keeps its items up to `retiredHw` on O2 and O3; the fresh
  handle is accepted; `retiredHw` is not moved by a later mismatch.
- O2 and O3 before and after restart.
- Backups: the current verifier names the private tables, compares their
  rows and prints only their counts, with empty and non-empty tables; the
  documentation forbids a pre-change verifier on such a Store.
- `recipientLifetime`: equal-tag generations, or c not in its current
  generation, give unestablished despite a stored match; only the journal
  binding calls it; ARS-023 receipts are unchanged.
- A first read before K exists, then the first write: the handle is unchanged.
- Key creation racing across two processes, and key creation while another
  Store transaction is open, which must not nest.
- A mark keyed by the `seq` of its own insert, under concurrent writers.
- Backup and restore with and without the new tables, and with and without
  K.
- A family with a known-replacement parent: notes qualified, combined
  figures own-only.
- Dispatch: a C1 completed finish with a mark; an `error` finish, before
  or after progress, with no failure-metadata read, no mark, the finish
  still written, outcome `error` and family navigation kept; a guard
  refusal for an arbitrary ID; a rewritten metadata ID; a usable control
  required.
- Privacy: OC-003's channels.
- **S-C1 (stock, both builds):** at Loom's after-hook of a **completed**
  call, the hook Session, message and call keys equal the persisted part
  key (ARS-023 H10), and `result.metadata.sessionID` is the one field read.
  It proves nothing about values after the hook (H6, H12).
- **S-C1e (stock, both builds; ARS-023 Part B stock proof at `e23a403`,
  which governs, including its static check of each binary recorded as
  found; qualification evidence only):**
  for each genuine stock failure, the proof's flag at Loom's shipped hook,
  "is `error.metadata.sessionID` a string", is false. The flag is review
  instrumentation, not a production read, and the value is never kept;
  the disposable database has one `finished` row with status `error` and
  the hook's key and 0 reported-child marks on it, and the answer shows
  the start unbound with outcome `error` and the child's family note kept.
  A true flag is a host-fact defect and the revisit trigger of section 7
  rule 1; the call still never binds.

**F3a writes (rule 3.5):**
- each permitted `ref:` role is written from its source record's author
  mark; a missing source mark gives none; no other field gets a `ref:`
  mark;
- system records get no author mark but keep their copies;
- `create` writes a direct focus mark, and a later implicit record copies
  it;
- a selection that changed between the caller's read and the transaction
  applies as today, with no block, no `selection` mark and
  `basis = implicit`;
- a block needs equal key IDs and different fingerprints; a mark under
  another key never blocks;
- stored rows are equal with and without capture, except for a block.

**Reconsider if** OpenCode adds `slug` or a lifetime ID to plugin
`Session.Info`, or writes `slug` after creation; R1 or R2 fails; an earlier
writer that accepts the Store's version refuses the Store, or fails a write,
because of the private objects or the focus triggers (F3a hold 1); or the
owner resolves X1 or X2 differently.

## References

- Requirements `ed95113b` (`d9fe4780`); operator `b5ac80ef` and `9d6784a9`;
  DS-004 `5922dc8a`; feasibility `45ed49c7` and `8c58142c`.
- QA `fb647e69`, `18e692cf`, `b5a704d3`; concerns `13a45bcb`, `30fb03e9`,
  `3d046491`, `043814e4`, `6eb794cf`,
  `0a43c444`; W8 `04b34a51`, `ffc9166e`.
- ARS-023 and ADR-015 `cfe81ad`; DS-004 `1698843d`.
- Inventory `ses_d77256b41ffesYAwrSnoc5IRGl`; researcher
  `ses_d772ba145ffe1ofNL5OzxeJqxY`.
