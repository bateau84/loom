---
type: Architectural Decision
title: ADR-014 — Best-effort Session lifetime attribution with private keyed fingerprints per role and occurrence
description: "Realizes BR-013, BR-010 (reported recipient, amended), BR-012 (attribution) and OC-003's private fingerprint exception at ed95113b, with the BR owner's X1–X3 resolutions and critic follow-up fb647e69. Where ADR-011's reader is bound, Loom keeps a keyed private fingerprint of slug and creation time per record role, read only for Sessions admitted independently inside the same native snapshot at the event, never by a later or arbitrary lookup. Records are never dropped. Normal selection and recording are preserved; only a comparable, different focus mark and author fingerprint for that particular selection block inheriting it, decided before ordinary validation; focus triggers remove stale marks from any writer; missing tracking preserves scoped citations and a valid reselection works. Readers classify attributions as matched, different or unestablished from a ledger-only direct history with the current fingerprint kept separate. Historical Action and Plan navigation stays qualified and is never a new tie. Live mismatches invalidate associations until restart. Session tokens are stateless, the same for one lifetime between detected changes, and sealed with the existing entry-handle construction (68–270 characters, no capacity cutoff); O2 and O3 keep only independently eligible historical items, with change points per evidence basis that are necessary but never proof; no total order is invented. Token strength classes are fixed per lifetime and instance. The F1 candidate dedc9ccf is reconciled with three named corrections. Family edges never depend on dispatch. The fingerprint read is advisory and keeps ADR-011's latches."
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
Only the bounded F1 and F2 inputs in
"Implementation slices" may proceed. Everything else is held
until this amendment is reviewed. Not implemented, installed or activated.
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
can write direct marks or carry slug tags in tokens (limit L2).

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
  settles, before the first token is issued, and never changes within the
  instance. So tokens stay stable from the first read to restart.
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

**Instance keys K_seal and K_mac.** 32 random bytes each, in memory, per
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
| Focus invalidation | No column. Triggers on `focus` delete the Session's focus mark on every insert, update or delete of its focus row, by any writer (rule 3.3) |

The primary key is (`subject`, `subject_id`, `role`).

**Rules by record.** The record kinds come from the static inventory of
`168b104d` (`ses_d77256b41ffesYAwrSnoc5IRGl`).

| Record | author | origin or reference | selection |
| --- | --- | --- | --- |
| Tool start (`src/store.ts:426–451`) | direct: the host-supplied hook Session | — | copied from the **current** focus mark, in the same transaction (section 3.3) |
| Finish matched to its start (`src/store.ts:477–516`) | copied from the start | — | the start's selection, never re-read |
| Unmatched finish | **none** | — | none |
| Question | direct | — | — |
| Answer by B to A (`src/collaboration.ts:351–415`) | direct (B) | A, copied from the question's author mark | — |
| Delivery, task report or other record referencing an earlier record | direct (the actor) | copied from that earlier record | — |
| A Session ID supplied in tool input or metadata, with no earlier record | direct (the actor) | **none**: no arbitrary-ID read | — |
| Explicit selection (`focus` write) | direct (the selecting Session) | — | — |
| Plan revision (`plans.saved_by`) | direct (the saving Session) | — | — |
| System bindings and annotations | direct, only if the host supplies the actor Session; otherwise none | copied, or none | — |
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
   - **Witness binding.** The same admitted row gives the author's lifetime
     tags (section 6). They are passed to `SessionWitness.bound` for that
     write, so each witnessed row carries the lifetime of its own
     occurrence, or none (section 5, O3). A finish takes its start's
     binding from the witness, never a fresh read, so a delayed finish
     cannot acquire a replacement's tag.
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
     mark in a nested savepoint, in the same transaction. Clearing the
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
     recurrence; a live mismatch; and the stored history. Ledger order is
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

## 4. Classification

**Comparable** means both marks exist with the same `key_id`. A target T is
either:
- a Session's current fingerprint, computed in the answer's snapshot for an
  admitted Session (section 6, coherence);
- a token's lifetime: its O2 match tag (section 6).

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
| Comparable and equal, no conflict and no live mismatch for the ID | matched |
| Comparable and equal, but the ID has a conflict or a live mismatch | unestablished: the evidence overrides the match |

Copied marks never enter the direct history, so a delayed copy cannot
imitate a recurrence. A direct mark that commits late can create a false
conflict. That only downgrades matches to unestablished, which errs toward
qualification.

**Live mismatch (BR owner, X1).** Mismatches seen only by readers are never
persisted, because there is no fifth persistent role. Each owner instance
keeps, **in memory only**, the Session IDs for which it has observed two
**comparable** lifetimes that differ, with those lifetimes and the ledger
high-water `seq` at detection (`detectedAtSeq`). Comparable means: the
creation-time tags differ, or both slug tags exist and differ, or the
current fingerprint differs from `last` under the same key. Sources:
- a token resolved against a different current lifetime;
- a witness binding that differs from the current lifetime;
- an answer whose current fingerprint differs from `last`.

The set grows only on detection, never per visit, and has no cutoff. Until
restart, for an ID in the set:
- every **match** is downgraded to unestablished;
- tokens and witness bindings of a superseded lifetime stop resolving;
- unestablished items after `detectedAtSeq` are withheld from O2 and O3
  (section 5);
- it never blocks a selection by itself (rule 3.3).

A stale response can therefore never restore the association. **After
restart** the set is empty, and evidence that existed only there is absent.
Answers never claim that no replacement happened: matches stay qualified as
best-effort (DS-004 `5922dc8a`).

**Change points, per evidence basis** (`f42b854d`). Each basis has its own
order. No total order is assumed across Store tables, or between the Store
and an observation held in memory.
- **Ledger basis** (ledger ties and witness rows). The ledger's `seq` is
  `AUTOINCREMENT` (`src/store.ts:141`), so it orders ledger rows exactly.
  For a token of lifetime L carrying the issued count n (section 6), the
  ledger change point is the `firstSeq` of the first entry, beyond the n
  entries already counted at issuance, that is not L. This also covers a
  token issued **before any mark**: n = 0, and the first direct entry of
  another lifetime B is the change point.
- **Live observation.** A live mismatch has no ledger position.
  `detectedAtSeq` is only the high-water mark at detection: an upper bound
  on what was written before the observation, **not** when the change
  happened. Ledger items up to and including `detectedAtSeq` are kept
  (the BR owner's ruling: the last supported tie at the high-water mark is
  not lost); later ones are excluded. Unmarked ledger items written
  between an unobserved replacement and its detection **cannot be
  separated** from L's under the current grant. They stay unestablished
  and qualified, never attributed (L7).
- **Effective ledger change point:** the smaller of the ledger change
  point and `detectedAtSeq + 1`. An item is before it when its `seq` is
  lower.
- **Plan basis.** Plan revisions have no ledger `seq`, and the Store
  records no order between `plans` and `ledger`. Until a change point
  exists for L on either basis above, unestablished Plan-revision ties are
  shown qualified. Once one exists, only matched Plan-revision ties are
  shown, because their side of the change cannot be established.
- **Selection basis** (the current focus row). It is current state, with
  no position. Once a change point exists, an unestablished current
  selection is withheld and a matched one is shown.

Being before a change point is a **necessary condition only**: it never
makes an item eligible and never attributes it to L. Change points are
computed at each request from the Store and the in-memory set, never
carried in the token.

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
| **O2** (valid issued token, until restart) | The token's lifetime L: its O2 match tag and issued count (section 6) | No fresh placement and no native read. **Every tie shown must be independently eligible** under ADR-006's unchanged release rules ("Release block", "Independent exclusions"). Shown: eligible ties **matched** to L, on every basis and at any time; and eligible **unestablished** historical ties, qualified with their recorded context and never asserted to be L's, only where their basis allows (section 4, "Change points"): ledger ties before the effective ledger change point; Plan-revision ties and an unestablished current selection only while no change point exists. **Never** a different tie. **Missing marks alone never revoke O2**. The change point is a necessary condition, never proof. Unseparable unmarked items around an unobserved replacement are L7. A fresh reporter link needs current admission and a matched reference |
| **O3** (witness fallback) | Each witnessed row's own binding (section 3.1) | The serving instance's witnessed rows only, without fresh admission. A row whose binding equals L is shown. A row bound to another lifetime is excluded. A row with **no binding** is shown with the qualification only if it is independently eligible under the unchanged witness rules (ADR-005 section B) **and** is before the effective ledger change point, and is never the basis of a link. **Missing marks alone never revoke O3**. There is no bare-ID continuity: only a token, which always binds a lifetime, reaches O3. No title and no retained substitute |
| Family membership (ADR-013) | — | **Native evidence only, decided once per answer**: the child row names X, is not a fork, and is admitted. Dispatch and reported-child marks are never family evidence |
| Family notes | — | Every member of E(X) without a **usable** bound call gets a note, as ADR-013 rule 1 says. If X has a **known replacement**, notes stay, on their own native evidence, with the attribution qualification. They are never withheld because of dispatch |
| Statistics (BR-012) | Each member's current fingerprint | Two partitions: **attributed** and **attribution not established**, kept separate from the U2 subtotal qualification. Different rows are excluded. If X, or a node reached in the walk, has a known replacement, the descendant join through that node is unsupported. The combined figures that depend on it become own-only with descendant coverage unknown, as for a Family A overflow, and no tally is claimed for it |

A **move** changes neither input: source at both pins writes `slug` only at
creation (`core/src/session/projector.ts:192,997` at `d98c6c18`;
`:193,1025` at `a16cfc23`).

## 6. Session tokens (stateless and sealed; BR owner, X2)

The exact wire contract is ARS-022 section 8 (amendment A1).

**Identity versus optional strength** (`f42b854d`). A token's identity is
the Session ID and its creation-time tag. Two optional strengths ride with
it: the slug tag and the O2 match tag. The design keeps the token stable by
proving that, within one instance, **which strengths a lifetime has never
changes**, rather than by hoping they do not.

- **Lifetime tags**, from the admitted native row of the issuing request,
  with the canonical encoding of section 1:
  - `tag_t = HMAC(K_mac, "loom.tag.t.v1" ‖ id ‖ time_created)[0..16]`,
    from the native record's `time.created`, which every native list and
    get row carries. It needs neither the reader, the advisory read nor K.
  - `tag_s = HMAC(K_mac, "loom.tag.s.v1" ‖ id ‖ slug ‖ time_created)[0..16]`,
    only when the coherent advisory read returned a valid slug.
- **O2 match tag.** When the instance has K and the lifetime has a
  fingerprint, `m = HMAC(K_mac, "loom.o2.v1" ‖ key_id ‖ fp)[0..16]`. O2
  computes the same value from a stored mark to compare.
- **Strength class**, fixed per lifetime and instance:
  - **S2**: `tag_s` and `m`;
  - **S1**: no valid slug, so no fingerprint anywhere for this lifetime:
    `tag_t` only;
  - **S0**: K is off for this instance (section 1): `tag_t`, and `tag_s`
    when the slug is valid, but no `m`.
- **Why the class cannot flicker.**
  - K is decided once per instance (section 1).
  - A valid slug depends only on the column declarations and the row's
    `slug`. The declarations are fixed while ADR-011's migration inventory
    holds, and any change latches the reader. The host writes `slug` only
    at creation at both pins (`projector.ts:192,997` at `d98c6c18`;
    `:193,1025` at `a16cfc23`).
  - A transient SQLite error in the snapshot is ADR-011 latch class, so the
    whole answer is unavailable and no weaker token is ever issued.
  - If a slug does change on some future build, the fingerprint changes.
    That is treated as a different lifetime, which BR-013 requires for a
    mismatch, and is a reconsider trigger.
- **Issued count n.** The number of direct-history entries that are not L
  at issuance. Under S2 an entry is L when its fingerprint maps to `m`.
  Under S1, L has no fingerprint, so every entry counts. Under S0 entries
  cannot be compared, so n is 0 and there is no mark-based change point
  (L9). n changes only when another lifetime writes a direct mark, which is
  a detected change. L's own new marks never change it.
- **Coherence.** When both exist, the native `time.created` must equal the
  snapshot's `time_created`. An incoherent row on a list route (catalog
  page, family read) makes the whole answer unavailable, as ADR-011's
  contradiction rule does. On a single-Session route that Session is
  unavailable. ARS-022 title states come only from coherent rows.
- **Token.** The **existing sealed-handle construction** of the entry handles
  (`src/session-catalog.ts:166–198`): AES-256-GCM under a per-instance seal
  key, a 12-byte nonce of `HMAC-SHA256(K_mac, "loom.token-nonce.v1" ‖
  plaintext)`, its own AAD and version byte, and canonical unpadded
  base64url. The keys are random per instance and zeroed on shutdown,
  exactly as there. No new construction, no dependency, no AES-SIV
  (`45ed49c7`).
  - **Plaintext:** version (1 byte), strength flags (1), issued count n (4,
    unsigned big-endian), `tag_t` (16), `tag_s` (16, if flagged), `m` (16,
    if flagged), and the ID (1–120 bytes; the `uid` alphabet,
    `src/model.ts:11–14`, is ASCII). That is 23 to 174 bytes.
  - **Size:** 12 + plaintext + 16 = 51 to 202 bytes, which is **68 to 270
    base64url characters**.
- **Stable navigation identity.** The plaintext holds only the ID, the
  tags of a fixed class, and n, all fixed for one lifetime between detected
  changes. The nonce is derived from the plaintext. So the same Session
  gets the same token on every route and page until restart or a detected
  change. **No issuance watermark is carried**; it would change the token
  at every ledger write.
- **No table, no capacity cutoff.** Resolution decrypts the token. Nothing
  is stored per Session or per visit. A restart invalidates every token.
- **No bare-ID continuity, and no truncation.** Every admitted row carries
  an ID and a `time.created`, so it always gets a token while the owner is
  live. A row whose ID is outside `uid` or whose `time.created` is not a
  safe non-negative integer is an **incomplete native record**: as for an
  incomparable update time today (`src/dashboard-placement.ts:48–56`), the
  whole answer is unavailable, never a shorter list. The catalog's
  "no handle" path that ends a scan as `scan-incomplete`
  (`src/session-catalog.ts:278–284`) can then occur only when the owner has
  ended, which is already "unavailable".
- **Resolution on fresh-admission routes.** Admit the ID natively, then
  require `tag_t` equal, the same strength class, `tag_s` equal when
  present, n equal to the current count, and no live mismatch superseding
  L. Otherwise the answer is unavailable, or DS-004's "This view changed".
- **Older responses.** A superseded token never resolves. Title states are
  keyed by token, so they never cross lifetimes. The page applies only the
  newest response for each view and drops an older one that arrives last
  (ARS-022 P3).
- **Exact return.** The occurrence identity is (relationship, occurrence,
  destination token). Return rechecks both tokens.

## 7. Dispatch finish (interface with ADR-015 / ARS-023 `cfe81ad`)

**Capture authority (this ADR).** At Loom's `tool.execute.after` for a
`subagent` call of X with key (`message_id`, `call_id`):
1. **Lookup key r.**
   - a **success** finish: the after-hook event's `result.metadata.sessionID`
     (ARS-023 H6: `tool.ts:288–303` at `d98c6c18`, `:289–304` at
     `a16cfc23`). It is not `output.metadata`, and not the evaluator
     observer's `event.result.output.sessionID`, which is another field
     (`30fb03e9`);
   - an `error` finish: `error.metadata.sessionID` (ARS-023 H8);
   - in both cases only if it is a string, as Loom's hook sees it. Hooks
     that run later may rewrite the persisted value (H6), and content may be
     rewritten afterwards (H12). Nothing proves equality beyond the hook:
     a later rewrite to another child gives **different**, because the
     fingerprint includes the ID.

   **C1 is covered.** Both are the value visible at that finish, which
   BR-010 authorizes ("At dispatch finish, retain the reported child's
   private fingerprint").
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
   be retention outside finish-time authority. A failure after progress whose
   `error.metadata.sessionID` is not a string gets no mark, and its start
   stays unlinked.

**Read interface.**

```text
recipientLifetime(finishSeq, c, coherentRow(c)) -> "matched" | "different" | "unestablished"
```

It returns **matched** only if c's current fingerprint, from the snapshot
that admitted c into E(X), is comparable to and equal with the
`reported-child` mark, and c's ID has **neither a conflict nor a live
mismatch**. A live mismatch takes precedence over any stored match
(`b1750ffb`). The HMAC includes the ID, so a later after-hook rewrite that
makes the persisted part name another child (ARS-023 H6) gives
**different**.
- **Consumer.** Exactly one: the owner instance's journal read, when it
  decides a binding under ADR-013 rule 1 and ARS-023 B6. That instance
  holds the live mismatch set. No other route calls it.
- **No receipt expansion.** It returns only the class. ARS-023's receipts
  and wire gain no field.

**Binding** (ARS-023 B6). A call binds only if all of these hold:
- B4's exact report names c;
- c is in E(X), admitted independently;
- the author marks of the start and finish are matched to X;
- `recipientLifetime` returns matched;
- the B2 revalidation passed. B2 recomputes the attribution classes of the
  start and finish and the `recipientLifetime` result, because a new direct
  mark or a live mismatch can change them between batches (ARS-023 concern
  `b37e852e`; the ARS-023 owner applies this);
- a **usable control** exists: a Session token **and** its ARS-022 title
  state (I5).

**A note yields only to a usable bound link** (ARS-023 B7; ADR-013 rule 1).
A binding never admits, creates or withholds a family member.

**ARS-023 items resolved here.**
- **I1:** ADR-013 rule 1 is corrected.
- **I2:** family notes never depend on dispatch (section 5).
- **I3:** the references above are now H6 and B6. The dispatch decision is
  ADR-015, so there is no numbering collision.
- **I4:** accepted as L2.
- **I5:** a usable control needs both the token and the title state.

**What ARS-023 never receives:** a fingerprint, key, slug, creation time or
tag.

## 8. History before fingerprints

Rows without marks are unestablished everywhere. They are shown qualified,
never backfilled, and never the basis of a link. Nothing is excluded in bulk
and no record is rewritten.

## 9. Limits (best-effort)

- **L1:** a replacement with both inputs unchanged, or a slug collision
  (899 values) in the same millisecond, matches. Where no slug tag exists,
  a token binds the ID and creation time only, so a replacement created in
  the same millisecond is detected only through marks. Matched answers carry the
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
  is held only until restart (live mismatch). After restart it is absent
  evidence, and matches stay qualified (X1).
- **L6:** copies of the Store file carry K.
- **L7:** unmarked items cannot be ordered against a replacement that
  writes no direct mark. Before it is observed there is no change point;
  after a live observation, items up to `detectedAtSeq` are kept. Either
  way they are shown only as unestablished and qualified, never as L's.
  This is the residual ambiguity under the current grant, not a guessed
  order.
- **L8:** an older Loom writer's focus write removes the focus mark (rule
  3.3). The selection then applies and its tie is qualified. Whether every
  older supported version accepts the triggers is verified in F3.
- **L9:** an instance with K off (S0) has no mark-based change points.
  Only live observations bound O2 and O3 there.

## 10. Owner resolutions and what remains infeasible

The BR owner resolved X1–X3 (session `ses_d77b995adffeGs6zx0rkGMS02e`):

| Item | Resolution | Realized by |
| --- | --- | --- |
| X1 | Live-context mismatch invalidation only; no fifth persistent role; after restart, qualify the absent evidence | Section 4, "Live mismatch"; L5 |
| X2 | Change the opaque token wire if needed; no new visit cutoff; no bare-ID continuity | Section 6: stateless sealed tokens with the existing construction |
| Selection and O2 boundary (later ruling against `d849614`) | Missing tracking preserves normal implicit selection and scoped citations. Only a genuine mismatch for that particular selection blocks inheritance, never an older mismatch; a valid reselection works. After a block, ordinary validation applies, including scoped citations; an explicit Action or reselection restores it. The O2 boundary is not proof by itself: only independently eligible historical ties are kept, and the last supported tie at the detection high-water mark is kept | Rule 3.3; section 4, "Change point"; section 5, O2 and O3 |
| X3 | No blanket loss of selection outside P1, nor of eligible historical ties. Normal selection and recording are preserved without tracking. An established conflict blocks inheritance (narrowed by the later ruling above to a genuine mismatch for that selection). Independently evidenced historical Action and Plan navigation stays, qualified, with recorded context. Missing marks alone neither revoke O2 or O3 nor establish new ties | Sections 3.3 and 5 |

**Fundamentally infeasible under current authority**, and so stated as
best-effort limits:
- **L1:** a replacement with both inputs unchanged;
- **L5:** a reader-only replacement observed before a restart.

**Compatible resolutions:**
- tokens (section 6, from existing source);
- live mismatch (in memory);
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
| Owner map exhaustion | Section 6: stateless tokens, no table |
| Backup verifier prints private BLOB rows | Section 1, "Backup verifiers" |
| Success field `result.metadata.sessionID`; S-C1 scope | Section 7 and Confirmation |

**Critic follow-up `1cf29c30` (`f42b854d`, `b1750ffb`), all folded in:**

| Finding | Correction |
| --- | --- |
| F1 summary loses membership; [A, B] versus [C, B] | Section 4: the summary keeps its entries and key; the F1 candidate already does |
| F2 coherence before slug; strict fork guard; both parent and child admitted | Rule 3.1, section 7 and F2: `time_created` and `fork_session_id IS NULL` in the predicate |
| Focus order with older writers; missing mark without a position; equal high-water marks | Rule 3.3: triggers on `focus`; the block uses only the current focus mark and the author fingerprint, no ledger order |
| O2 token issued before any mark; Plans and selections without `seq`; detection is not an event order | Section 4, "Change points, per evidence basis"; issued count n in the token; L7 states the residual ambiguity |
| Slug availability changing the token and the title cache | Section 6: strength class fixed per lifetime and instance, with the reasons |
| Old verifier passing on empty tables | Section 1: explicit suppression by name; old verifiers must not be used |
| Live-mismatch precedence and the dispatch consumer | Section 7: precedence, one consumer, no receipt field |
| Outcome terms | ADR-013 rule 4 uses DS-004's terms |

**Ambiguity that the current grant cannot resolve.** Unmarked records
cannot be ordered against a replacement that writes no direct mark, and
Plan revisions cannot be ordered against ledger records. The design does not
invent an order: such items stay unestablished and qualified (L7), and
unestablished Plan-revision and selection ties are withheld once any change
is established.

## Options considered

| Option | Disposition |
| --- | --- |
| Generation records with lifetime ends (first design) | Rejected (`b5a704d3`) |
| AES-SIV sealed handles | Rejected: absent from both runtimes (`45ed49c7`) |
| HMAC token with a bounded owner map (amendment of `02ffa95`) | Rejected by the BR owner: a capacity cutoff (X2) |
| Focus content digest with a ledger high-water mark (`d849614`) | Rejected: an older writer's change leaves no position, and equal high-water marks do not order a focus write against direct history (`b1750ffb`). Triggers remove the mark instead |
| Per-request strength in the token without a fixed class | Rejected: the token, and with it ARS-022 identity and the title cache, could change for one Session (`f42b854d`) |
| An issuance watermark inside the token (draft after the owner's resolutions) | Rejected: the token would change at every ledger write, so one Session would have many handles (ARS-022 P1). The change point bounds O2 instead |
| Omitting a row that gets no token | Rejected: a shorter list reads as complete (`30fb03e9`) |
| **Existing entry-handle AES-GCM construction for Session tokens (chosen)** | Fits a fixed maximum, stateless, the same for one lifetime between detected changes, and already in the source |
| Tags derived from K | Rejected: a tag would change at the first write or after key loss (`3d046491`) |
| Recurrence from all marks | Rejected: copied marks would imitate a conflict |
| Recipient as family evidence for a known-replacement parent | Rejected: circular, and contrary to BR-012 (`043814e4`, ARS-023 I2) |
| A buffer of progress IDs (C2) | Rejected: retention outside finish-time authority |
| **Per-role direct and copied marks, native-tag tokens, epoch (chosen)** | Within OC-003 and BR-013 |

## Technology impact

- Unchanged from the second design: two tables, extra statements per
  admitting read, and a private key whose loss makes every older mark
  unestablished.
- **Changed by this amendment:** a one-time ARS-022 wire change to sealed
  tokens of up to 270 characters; in-memory live mismatch sets that grow
  only on detection; 32 bytes of binding per witnessed row, within the
  witness's existing 50,000-row bound. Selection and historical ties are
  preserved (X3). Saved backup verifiers fail closed until replaced.

## Implementation slices

**Allowed now (QA `18e692cf`, `fb647e69`, `1cf29c30`): F1 and F2 only,
isolated, with no Store tables, capture, routes, capability or activation,
and no dependence on X1–X3.**

**F1 Pure core.** Inputs: K, K_seal and K_mac supplied as 32-byte arrays;
synthetic `(id, slug, time_created)` tuples; synthetic mark rows. It
provides:
- input validation (section 1, including the lone-surrogate rule);
- `fingerprint` and `keyId` with the canonical encoding of section 1;
- `history(sessionId, keyId, marks)`: only direct ledger author marks of
  that ID; a malformed qualifying mark or a duplicate `seq` gives
  unestablished; other keys skipped; entries collapsed, each with its
  fingerprint and `firstSeq`; plus `epoch`, `last` and `recurrence`;
- `context(history, current)`: the current fingerprint kept separate,
  counted only under the history's key and against a non-empty history,
  with membership deciding a recurrence;
- `classify(target, mark, context, liveMismatch)`: a live mismatch, like a
  conflict, turns equal into unestablished;
- `issuedCount(history, lifetime)` and `ledgerChangePoint(history,
  lifetime, n)` for strength classes S2, S1 and S0 (section 6);
- `tagT`, `tagS`, `o2Tag`, and `sealToken` and `openToken` with the
  existing entry-handle construction and supplied keys.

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
  qualifying mark or a duplicate `seq` makes the history unestablished;
  other keys are skipped; adjacent repeats collapse. Adopted. A malformed
  qualifying mark under another key also gives unestablished, because the
  check precedes the key filter; that errs toward qualification and is
  accepted.
- **Current versus history:** current is counted only under the
  history's key and against a non-empty history; [A, B] with current A is
  a recurrence and [C, B] with current A is not. Comparable and unequal is
  different whatever the history. Matches this amendment.

**Corrections the candidate needs** before it is the whole of F1:
1. `classifyAttribution` must take a **live-mismatch** input that, like a
   conflict, turns equal into unestablished (section 4).
2. `DirectHistory` entries must keep **`firstSeq`**; without it the ledger
   change point and the issued count n cannot be computed.
3. Add the missing F1 functions: `issuedCount`, `ledgerChangePoint`,
   `tagT`, `tagS`, `o2Tag`, `sealToken` and `openToken`, with V5–V7.

Its header cites revision `02ffa95`; it should cite this amendment once
committed. Nothing else in it conflicts with the pending corrections.

**F2 Isolated P1 reader fixture.** A reader operation on synthetic
fixtures only, with no capability and no production binding (`1cf29c30`:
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
| F3 | Key creation, mark table, focus triggers, capture (sections 2, 3 and 7), backup verifiers and their documentation | Held for review |
| F4 | Routes (section 5) | Held |
| F5 | Sealed tokens, coherence, live mismatch, witness bindings, return; ARS-022 amendment A1; ADR-013 family identity | Held |
| F6 | `recipientLifetime` for ARS-023 | Held |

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
- **V5:** sealed tokens round-trip a 120-character ID; lengths are 68 to 270
  characters; tampered, non-canonical, wrong-AAD and other-key tokens are
  refused. The same inputs give the **same** token; a different n,
  `tag_t`, strength class or `tag_s` gives a different one. The O2 match
  tag is stable for one key and differs for another `key_id`.
- **V6:** a live mismatch, like a conflict, turns equal into unestablished.
- **V7:** issued count and change point: a token issued at n = 0 before any
  mark, then a first direct entry B, has its change point at B's
  `firstSeq`; L's own later entries change neither n nor the change point;
  under S1 every entry counts; under S0 there is none.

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
- O2 per basis: eligible qualified ledger ties before the effective ledger
  change point, never at or after it; a tie at exactly `detectedAtSeq` is
  kept; the first other-lifetime entry and later are excluded; a token
  issued before any mark is cut at the first other entry. Unestablished
  Plan-revision ties and an unestablished current selection are shown only
  while no change point exists. A tie that ADR-006 excludes stays withheld
  whatever its position. An established replacement gains nothing.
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
- Live mismatch: A, then B seen by a reader, then A again. A's matches are
  downgraded until restart, and after restart are qualified.
- Tokens: one token per Session between detected changes across all
  routes and pages, for each strength class; a
  120-character ID round-trips; previous-instance tokens are refused; there
  is no capacity limit at 100,000 lifetimes; an incomplete native record
  makes the catalog page unavailable, never shorter.
- O3: rows bound to the lifetime shown; rows bound to another excluded;
  unbound eligible rows only before the effective ledger change point; a
  delayed finish after a replacement keeps its start's binding.
- O2 and O3 before and after restart.
- Backups: the current verifier names the private tables, compares their
  rows and prints only their counts, with empty and non-empty tables; the
  documentation forbids a pre-change verifier on such a Store.
- `recipientLifetime`: a live mismatch for c gives unestablished despite a
  stored match; only the journal binding calls it; ARS-023 receipts are
  unchanged.
- A first read before K exists, then the first write: the token is unchanged.
- Key creation racing across two processes, and key creation while another
  Store transaction is open, which must not nest.
- A mark keyed by the `seq` of its own insert, under concurrent writers.
- Backup and restore with and without the new tables, and with and without
  K.
- A family with a known-replacement parent: notes qualified, combined
  figures own-only.
- Dispatch: C1 success and error finishes; a failure after progress with no
  mark; a guard refusal for an arbitrary ID; a rewritten metadata ID; a
  usable control required.
- Privacy: OC-003's channels.
- **S-C1 (stock, both builds):** at Loom's after-hook, the hook Session,
  message and call keys equal the persisted part key (ARS-023 H10), and
  `result.metadata.sessionID` and `error.metadata.sessionID` are the fields
  read. It proves nothing about values after the hook (H6, H12).

**Reconsider if** OpenCode adds `slug` or a lifetime ID to plugin
`Session.Info`, or writes `slug` after creation; R1 or R2 fails; an older
supported version refuses the focus triggers; or the owner resolves X1 or
X2 differently.

## References

- Requirements `ed95113b` (`d9fe4780`); operator `b5ac80ef` and `9d6784a9`;
  DS-004 `5922dc8a`; feasibility `45ed49c7` and `8c58142c`.
- QA `fb647e69`, `18e692cf`, `b5a704d3`; concerns `13a45bcb`, `30fb03e9`,
  `3d046491`, `043814e4`, `6eb794cf`,
  `0a43c444`; W8 `04b34a51`, `ffc9166e`.
- ARS-023 and ADR-015 `cfe81ad`; DS-004 `1698843d`.
- Inventory `ses_d77256b41ffesYAwrSnoc5IRGl`; researcher
  `ses_d772ba145ffe1ofNL5OzxeJqxY`.
