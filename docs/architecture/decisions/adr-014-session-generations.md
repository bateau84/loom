---
type: Architectural Decision
title: ADR-014 — Best-effort Session lifetime attribution with private keyed fingerprints per role and occurrence
description: "Realizes BR-013, BR-010 (reported recipient, amended), BR-012 (attribution) and OC-003's private fingerprint exception at ed95113b. In a process where ADR-011's reader is bound, Loom keeps a keyed private fingerprint of slug and creation time for each record role (author, copied origin or reference, selection, reported child at dispatch finish), read in the same native snapshot that admitted that Session, never by a later or arbitrary lookup. Records are never dropped. Readers classify attributions as matched, different or unestablished from direct marks. Implicit selection applies only on matched evidence. O2 and O3 have separate, non-inherited bases. Family edges never depend on dispatch. Session handles are owner-only 64-hex tokens bound to a native lifetime tag and a persisted change epoch. The fingerprint read is advisory and keeps ADR-011's latches."
tags: [architecture, history, identity, sessions, store, dashboard, dispatch]
timestamp: 2026-12-18T00:00:00Z
---

**Status:** Proposed, second design, **amended** after critic QA `18e692cf`
(changes required) and concerns `3d046491` and `043814e4`, and reconciled
with ARS-023 at `cfe81ad` (B9 items C1, C2, I1–I5). It also takes in the
researcher's feasibility findings `45ed49c7` and `8c58142c`. Only the bounded F1 and
F2 inputs in "Implementation slices" may proceed. Everything else is held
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
can write direct marks or issue lifetime-bound handles (limit L2).

## 1. Fingerprint, keys and lifecycle

**Inputs.** Read in one snapshot:
- `id`: matches `uid` (`src/model.ts:11–14`), at most 120 characters;
- `slug`: a non-empty string of at most 256 UTF-16 code units with no U+0000;
- `time_created`: a safe non-negative integer.

Anything else gives **no fingerprint**.

**Encoding.** Each field is UTF-8, preceded by its byte length as a 32-bit
big-endian integer. `time_created` is written as a decimal string.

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
  `ledger.sqlite` schema. Adding the tables changes that hash once, so the
  manifest logic must accept a Store with or without the two tables.
  - Backups contain K and the marks, under the backups' existing
    protection (L6).
  - Restoring a backup without K leads to a new K on the next binding, and
    marks from other copies become incomparable, never different.
  - Restoring a backup with K keeps marks comparable.
- **If creation or loading fails**, the process has fingerprints off: no
  direct marks and no handle tags. Records are still written. This is an
  optional failure.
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

**Instance key K_i.** 32 random bytes in memory per process. It is used only
for handle tokens and lifetime tags (section 6). A restart invalidates them.

## 2. Marks: roles, direct and copied

**Table `session_lifetime_mark`** in the project Store. No existing table
and no `learning.*` store changes.

| Column | Meaning |
| --- | --- |
| `subject` | `ledger` or `plan`, which are immutable rows, or `focus`, which is mutable (section 3.3) |
| `subject_id` | The ledger `seq`, the Plan's Action ID and revision, or the focus Session ID |
| `role` | `author`, `ref:<field>`, `selection` or `reported-child` |
| `session_id` | The Session described. **Null** for `reported-child` |
| `fp`, `key_id` | The fingerprint and the key that made it |
| `kind` | `direct` or `copied` |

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

**Direct means admitted in the same snapshot.** A direct mark is computed
only if the Session is admitted by placement in the **same** ADR-011 snapshot
that reads its fingerprint. Host profiles and existing ownership are not
capture proof. The stock proof S-C1 (Confirmation) must show that the hook's
Session ID, message ID and call ID are the host's.

## 3. Writing rules

1. **At the event, in the admitting snapshot, for admitted IDs only.** The
   capture handler makes one reader call for every Session it will mark
   directly. The call admits those Sessions and returns their inputs in the
   same transaction. Sessions not admitted, rows not returned, and invalid
   inputs get no mark. A record that continues an earlier record copies that
   record's mark. A missing mark copies as missing.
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
3. **Selection is mutable and precise.**
   - **Explicit selection.** A focus write **deletes** the previous focus
     mark for that Session in the same mandatory statement group as the
     focus row, then inserts the new direct mark in a nested savepoint.
     Clearing the selection deletes the mark. A stale mark A therefore
     never stands for a later selection B.
   - **Implicit selection** (a saved selection applied to a start or a
     collaboration record, `src/plugin.ts:632–636,2135–2139`). It is
     applied **only** when the focus mark and the record's direct author
     mark are comparable and **matched**. Otherwise the record is written
     as it is today with no saved selection: no implicit Action, and
     `work_scope` unscoped. The base record is unchanged in every other
     way.
   - **Explicit selection in the input** (`action_id` in the call) is the
     author's own act. It is unaffected.
   - The work-context reminders and other runtime uses of the saved
     selection are not history attribution. They are unchanged.
4. **No fresh read for references.** A referenced Session gets only a copied
   mark.

## 4. Classification

**Comparable** means both marks exist with the same `key_id`. A target T is
either:
- a Session's current fingerprint, computed in the answer's snapshot for an
  admitted Session (section 6, coherence);
- a handle's lifetime (section 5).

| Condition | Class |
| --- | --- |
| Missing, incomparable, or T has no fingerprint | unestablished |
| Comparable and unequal | **different** |
| Comparable and equal, no conflict for the ID | matched |
| Comparable and equal, but the ID has a conflict | unestablished: the conflict overrides the match |

**Direct history of an ID.** The ordered list, by `seq`, of the distinct
consecutive fingerprints among **direct author** marks for that ID, under
the current `key_id`.
- **Change epoch:** the number of changes in that list. It is persisted by
  construction, because marks are stored.
- **Known replacement:** an epoch of at least 1, or a current fingerprint
  that differs from the last entry. The second case holds only for the
  answer that sees it.
- **Conflict:** a fingerprint that recurs after a different one, such as
  fp1, fp2, fp1.

Copied marks never enter the direct history. So a delayed copy of A cannot
imitate fp1, fp2, fp1. A direct mark that commits late can create a false
conflict. That only downgrades matches to unestablished, which errs toward
qualification.

**Persisting mismatches seen only by a reader.** A replacement seen only by
an answer, with no direct mark written for it, is not persisted. OC-003
allows no observer role (section 10, conflict X1). Within one answer it
always separates.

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
| **Action ties: three separate bases** | Current fingerprint, or the handle's lifetime | **Explicit**: the record's author mark. **Implicit**: the record's selection mark **and** author mark both matched. **Plan revision**: the saving author mark. Each basis is classified separately. Only a **matched** basis makes a **Session–Action tie**. An unestablished basis is **withheld as a tie**: every tie of a legacy record, whose explicit and implicit origins are indistinguishable, and every new tie without matched marks. The record's own `action_id` is record content: the record stays listed under its Action, labelled provisional, with no Session title or link (DS-004 `5922dc8a`: "A qualified record is not itself authority for a new tie"; "Withhold the dependent association"). Different ties are excluded |
| **O2** (valid issued handle, until restart) | The handle's lifetime: its `fp_K` and its issuance watermark (section 6) | No fresh placement and no native read. Shown: only ties whose basis is **matched** to `fp_K`. Unmatched or unestablished ties are never shown through O2, so a reused ID gains nothing. If `fp_K` is missing, O2 shows no ties. The watermark is kept only to tell a record written after issuance from one written before. A fresh reporter link needs current admission and a matched reference |
| **O3** (witness fallback) | The witness's own admission tag | When the witness admits a Session, it records that Session's **lifetime tag** from the advisory read in the same snapshot, in memory, before `SessionWitness.bound` (which is synchronous). A handle can serve O3 rows only if its tag equals the witness's tag. Nothing is inherited from marks or other handles. With no tag, O3 is unavailable for that Session. No title and no retained substitute |
| Family membership (ADR-013) | — | **Native evidence only, decided once per answer**: the child row names X, is not a fork, and is admitted. Dispatch and reported-child marks are never family evidence |
| Family notes | — | Every member of E(X) without a **usable** bound call gets a note, as ADR-013 rule 1 says. If X has a **known replacement**, notes stay, on their own native evidence, with the attribution qualification. They are never withheld because of dispatch |
| Statistics (BR-012) | Each member's current fingerprint | Two partitions: **attributed** and **attribution not established**, kept separate from the U2 subtotal qualification. Different rows are excluded. If X, or a node reached in the walk, has a known replacement, the descendant join through that node is unsupported. The combined figures that depend on it become own-only with descendant coverage unknown, as for a Family A overflow, and no tally is claimed for it |

A **move** changes neither input: source at both pins writes `slug` only at
creation (`core/src/session/projector.ts:192,997` at `d98c6c18`;
`:193,1025` at `a16cfc23`).

## 6. Session handles (owner-only, within the ARS-022 wire)

- **Lifetime tag.** `tag = HMAC(K_i, "loom.tag.v1" ‖ id ‖ slug ‖
  time_created)`. It is computed from the native row in the admitting
  snapshot. It does **not** depend on K, so it is stable from the first read,
  before or after K exists, and before or after the first write.
- **Coherence.** A route that also uses a native list or get row, such as F
  or a title, must have that row's `time.created` equal to the snapshot's
  `time_created`. Otherwise that Session is unavailable in this answer,
  because the two rows may be different lifetimes. ARS-022 title states are
  taken only from coherent rows.
- **Token.** `HMAC-SHA256(K_i, "loom.handle.v1" ‖ kind ‖ id ‖ tag ‖ epoch)`,
  as 64 lowercase hexadecimal characters, so **the ARS-022 wire is
  unchanged**. It is opaque and owner-bound, and it follows the existing
  bounded owner map pattern (`HANDLE_BOUND`, `src/session-catalog.ts`).
  Lookups compare with `timingSafeEqual`. The existing entry-handle codec
  (`src/session-catalog.ts:166–198`) is unchanged.
  - `kind` separates token domains: `session` here, and entry and Action
    handles each have their own.
  - The epoch is the change epoch of section 4 at issuance.
  - Tokens are deterministic, so the same lifetime reissues the same token.
- **No token without a tag.** If the fingerprint read fails for a Session,
  no Session handle is issued for it in that answer. Its control is
  unusable, which ARS-022 already handles. An untagged handle could follow a
  replacement.
- **Owner map.** token → (kind, id, tag, epoch, `fp_K` or missing, the
  Store watermark at first issuance). It is in memory only, with **no
  eviction**, and holds at most H = 50,000 distinct lifetimes, proposed and
  measured in S-W. Reissuing never consumes capacity.
  - Past H, a new lifetime gets no handle, and ARS-022's existing unusable
    treatment applies. That depends only on lifetimes already issued, never
    on hidden rows (conflict X2).
  - A restart clears the map.
- **Resolution on fresh-admission routes.** Admit the ID natively, then
  require the current tag **and** the current epoch to equal the token's.
  Otherwise the answer is unavailable, or DS-004's "This view changed". A
  conflict on the ID makes matches unestablished but does not change the
  token.
- **Older responses.** A superseded token never resolves. Title states are
  keyed by token, so they cannot cross lifetimes. The page applies only the
  newest response for each view, and drops a response for an older request
  when it arrives last. That needs no wire change.
- **Exact return.** The occurrence identity is (relationship, occurrence,
  destination token). Return rechecks both the parent's token and the
  child's.

## 7. Dispatch finish (interface with ADR-015 / ARS-023 `cfe81ad`)

**Capture authority (this ADR).** At Loom's `tool.execute.after` for a
`subagent` call of X with key (`message_id`, `call_id`):
1. **Lookup key r.**
   - a **success** finish: `output.metadata.sessionID`;
   - an `error` finish: `error.metadata.sessionID`;
   - in both cases only if it is a string. The success field is the one the
     existing evaluator observer reads, `event.result.output.sessionID`
     (`tools/evaluator-observer/server.ts:32`). S-C1 proves both fields equal
     the persisted part's `metadata.sessionID`.

   **C1 is covered.** Both are the value visible at that finish, which
   BR-010 authorizes ("At dispatch finish, retain the reported child's
   private fingerprint").
2. **Guard.** r is only a lookup key, never authority. In the admitting
   snapshot, one allowlisted statement runs:

   ```sql
   SELECT slug, time_created FROM session_v2 WHERE id = ? AND parent_id = ?
   ```

   with `(r, X)`. A fork has `parent_id` null (ARS-023 H8), so forks are
   excluded. r must also pass placement in the same snapshot. A row is a
   direct `reported-child` mark with `session_id` null. Anything else gives
   no mark.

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
`reported-child` mark, and c's ID has no conflict. The HMAC includes the ID,
so a later after-hook rewrite that makes the persisted part name another
child (ARS-023 H6) gives **different**.

**Binding** (ARS-023 B6). A call binds only if all of these hold:
- B4's exact report names c;
- c is in E(X), admitted independently;
- the author marks of the start and finish are matched to X;
- `recipientLifetime` returns matched;
- the B2 revalidation passed;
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
  (899 values) in the same millisecond, matches. Matched answers carry the
  qualification where readers could take them as certain; the wording is the
  designer's.
- **L2:** direct marks and handles exist only where the reader is bound (P1
  today). Elsewhere activity is unestablished, and **implicit selections are
  not applied to new records' attribution** (section 3.3).
- **L3:** for a record with no origin, a replacement between the host event
  and the admitting read in the same handler is not detected.
- **L4:** the child may be replaced between its selection and the finish
  hook.
- **L5:** a replacement seen only by a reader, with no direct mark written,
  is not persisted (X1).
- **L6:** copies of the Store file carry K.

## 10. Genuine scope conflicts (for the requirement owner; not assumed)

- **X1 Reader-only replacements.** BR-013 says that once a mismatch is
  established it cannot be restored. Persisting a mismatch seen only by a
  reader needs a fifth fingerprint role, an observed occupant, which OC-003
  does not list. Until the owner decides, L5 applies.
- **X2 Handle capacity.** Owner-only handles within the 64-hex wire need
  owner memory. Past H distinct lifetimes in one instance, a new Session gets
  no usable control until restart. DS-004 (`1698843d`) has no wording for
  this. The owner or designer accepts the bound, or authorizes a longer
  token wire.
- **X3 (settled, a consequence and not a conflict).** DS-004 at `5922dc8a`
  ("Show only supported original context, never a later selection or
  current holder by identifier. A qualified record is not itself authority
  for a new tie") confirms sections 3.3 and 5. Consequences:
  - where ordinary work runs without a bound reader, saved selections no
    longer attribute new records to an Action; explicit `action_id` input
    is unaffected;
  - legacy Session–Action ties are withheld from Session views and O2,
    while the records stay listed under their Actions, provisional.

## Options considered

| Option | Disposition |
| --- | --- |
| Generation records with lifetime ends (first design) | Rejected (`b5a704d3`) |
| Sealed handles carrying the ID | Rejected: a 120-character ID does not fit 128 base64url characters (`043814e4`), and AES-SIV is absent from both runtimes (`45ed49c7`) |
| Reuse the entry-handle AES-GCM codec for Session handles | Not needed: an HMAC token with the owner map keeps the 64-hex wire, needs no ID on the wire, and adds no new construction |
| Tags derived from K | Rejected: a tag would change at the first write or after key loss (`3d046491`) |
| Recurrence from all marks | Rejected: copied marks would imitate a conflict |
| Recipient as family evidence for a known-replacement parent | Rejected: circular, and contrary to BR-012 (`043814e4`, ARS-023 I2) |
| A buffer of progress IDs (C2) | Rejected: retention outside finish-time authority |
| **Per-role direct and copied marks, native-tag handles, epoch (chosen)** | Within OC-003 and BR-013 |

## Technology impact

- Unchanged from the second design: two tables, extra statements per
  admitting read, and a private key whose loss makes every older mark
  unestablished.
- **Changed by this amendment:** implicit selections outside P1 stop
  attributing new records, and legacy Session–Action ties are withheld (X3,
  settled). Handles need owner memory up to H (X2).

## Implementation slices

**Allowed now (QA `18e692cf`): F1 and F2 only, isolated, with no Store
tables, capture, routes or activation.**

**F1 Pure core.** Inputs: K and K_i supplied as 32-byte arrays; synthetic
`(id, slug, time_created)` tuples; synthetic ordered lists of direct author
marks. It provides:
- input validation;
- `fingerprint`, `keyId`, `tag` and `token(kind, …)`, the token as 64
  lowercase hexadecimal characters;
- `compare`;
- `classify(target, mark, conflict)`;
- `history(directMarks)`, returning the change epoch, known-replacement flag
  and conflict flag.

Fixed test vectors are cross-checked by an independent HMAC implementation.
There is no I/O, clock, randomness or Store access.

**F2 Isolated P1 reader fixture.** A reader operation that, inside the
existing `readSnapshot` transaction **after** the placement rows
(`src/placement-reader.ts:410–436`), returns `(id, slug, time_created)` for
**supplied IDs admitted in that snapshot**. It also has the guarded child
variant of section 7 for one ID and parent. It:
- puts the new statements on the allowlist;
- checks the `slug` TEXT and `time_created` INTEGER declarations from the
  `PRAGMA` rows already read, and treats a missing declaration as no
  fingerprint, never a refusal;
- keeps every ADR-011 latch and closure rule;
- holds results in memory only, never in `evidence` or logs.

Fixtures use both pinned DDL inventories. The current fixtures create
`session_v2` with only the five placement columns (`8c58142c`), so F2 adds
`slug` and `time_created` exactly as the pinned migrations declare them. It
also keeps a five-column fixture to prove R5.

| Slice | Content | Status |
| --- | --- | --- |
| F1, F2 | As above | **Allowed** |
| F3 | Key creation, mark table, capture (sections 2, 3 and 7) | Held for review |
| F4 | Routes (section 5) | Held |
| F5 | Owner map, tokens, coherence, return; ADR-013 family identity | Held |
| F6 | `recipientLifetime` for ARS-023 | Held |

## Confirmation

**F1 (pure):**
- **V1:** published vectors, and every input variant changing `fp` and
  `tag`.
- **V2:** an invalid input gives no fingerprint.
- **V3:** a different `key_id` gives incomparable.
- **V4:** history: [fp1] has epoch 0; [fp1, fp2] has epoch 1 and a known
  replacement; [fp1, fp2, fp1] has a conflict, and its match is
  unestablished.
- **V5:** tokens differ by kind, tag and epoch, and are 64 lowercase
  hexadecimal characters.

**F2 (fixture, both profiles):**
- **R1:** placement output is byte-identical with the fingerprint statement
  on, off, and failing without a latch.
- **R2:** every latch and closure case of ADR-011 is unchanged with the
  statement present.
- **R3:** rows are returned only for admitted supplied IDs.
- **R4:** the child variant returns nothing for a non-child, a fork, another
  parent or an unadmitted ID.
- **R5:** a missing column declaration gives no fingerprint and placement is
  unaffected.
- **R6:** no slug or time in `evidence`, errors or logs.
- **R7:** the five-column legacy fixture gives no fingerprint and placement
  is unchanged.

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
- O2 with a missing `fp_K` (no ties), and a replacement writing after
  issuance (nothing gained).
- A legacy record with `action_id`: listed under its Action as provisional;
  no Session–Action tie in Session views or O2.
- O3 tags, and O2 and O3 before and after restart.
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
- **S-C1 (stock, both builds):** the hook Session, message and call keys
  equal the persisted ones.

**Reconsider if** OpenCode adds `slug` or a lifetime ID to plugin
`Session.Info`; R1 or R2 fails; or the owner resolves X1 or X2 differently.

## References

- Requirements `ed95113b` (`d9fe4780`); operator `b5ac80ef` and `9d6784a9`;
  DS-004 `5922dc8a`; feasibility `45ed49c7` and `8c58142c`.
- QA `18e692cf`, `b5a704d3`; concerns `3d046491`, `043814e4`, `6eb794cf`,
  `0a43c444`; W8 `04b34a51`, `ffc9166e`.
- ARS-023 and ADR-015 `cfe81ad`; DS-004 `1698843d`.
- Inventory `ses_d77256b41ffesYAwrSnoc5IRGl`; researcher
  `ses_d772ba145ffe1ofNL5OzxeJqxY`.
