---
type: Architectural Specification
title: "ARS-024 — Session reference registry: issuance, old and new references, and bounded windows"
description: "Executable state-transition contract that replaces ADR-014 sections 4–6's stateless handle and client-carried evidence. A stateless handle cannot keep one handle per lifetime and also carry the issuance baseline that O2 and O3 need; client-carried evidence lets omission, invalid or refreshed values widen O2 and O3. So the owner keeps an in-memory registry of observed Session generations, one per lifetime it names, with set-once baseline fields and no capacity cap, and keeps today's 64-hex handle wire. Issuance transitions T1–T6, the continuity comparison (same, changed, unverified), route behavior for current, superseded and unknown handles, per-item O2/O3 windows, release checks for caller and recipient, the F2 production lookup interface, and test vectors V1–V27 that a pure model must pass before further prose revision."
tags: [loom, history, identity, sessions, dashboard, specification]
timestamp: 2026-12-18T00:00:00Z
---

# ARS-024 — Session reference registry

**Status:** Proposed. Not implemented, not reviewed. If accepted, it replaces
ADR-014 sections 4 ("Live generations", "Bounds"), 5 (the O2 and O3 rows)
and 6, and ARS-022 amendment A1's wire (sections 8.1–8.5 and 8.7–8.9). It
keeps A1's page pinning rule (8.6, "Pinning"). Until accepted, ADR-014
slices F4 and F5 stay blocked. Answers critic QA `d8db8b65` (concerns
`1b356114`, `eb77a495`) on ADR-014 `79c8f60`, following `82f14f97`,
`b5deb003` and `464d24ea`.

## What this does and why

**What the owner does.** For every Session lifetime it names, the owner
keeps one in-memory **generation** record. The record holds the facts that
were true when that lifetime was **first** named, and they are never
changed afterwards. The page receives the same 64-hex handle as today.
Every later answer compares what it reads now with the record:
- Equal: the handle stays.
- Different: a new generation and a new handle. The old handle is then
  superseded.
- Not comparable: the handle stays, the result is recorded as
  **unverified**, and nothing is attributed on the strength of continuity.

**Why it changed.** Four critic rounds found O2 transfers in the stateless
design. The cause is structural, not wording (section 1): the information
that decides an O2 window exists only at issuance, and a stateless,
stable handle cannot carry it. Optional evidence carried by the client
cannot carry it safely either.

**One normal example.**
1. The catalog lists Session `ses_a`, created at 100 with slug `brave-fox`.
   The owner records generation 0: fingerprint A, `issuedHw` 41, handle
   `H0`.
2. Later the catalog lists it again. The fingerprint is still A, so the
   page gets `H0` again.
3. Then OpenCode replaces the record: the creation time is 100, but the
   slug is `calm-owl`. The next answer that reads it sees fingerprint B and
   records generation 1 with handle `H1`. `H0` is superseded.
4. A page that still holds `H0` gets "This view changed" on fresh routes.
   On O2 and O3 it sees only generation 0's items from before the change.
   Nothing the request carries can change that.

**Important limits.**
- Memory grows by one record per distinct lifetime named, until restart.
- A lifetime whose first issuance had an optional miss stays unverified
  for the life of the instance (L2).
- A cross-Session control (a question link or a Plan task reporter) needs
  the target's current independent admission **and** the linked record's
  own matching mark (section 9). Without tracking, such controls are
  withheld; the content stays.

## 1. Can the contract be stateless? No.

**The requirements in conflict.**
- **P1 (ARS-022):** one handle per lifetime between detected live changes.
- **Monotone O2/O3:** an O2 or O3 answer never grows because an input was
  omitted, altered or refreshed (`1b356114`).
- **Never transfer:** an item from after another lifetime's occupancy is
  never shown under an earlier reference (BR-012, OC-003; E1′).
- **Preserved access:** independently eligible ties stay available
  (BR owner X3 and the O2 ruling).

**Two runs with the same final state.**
- **Run 1.** At ledger high-water 0, a handle is issued for lifetime A (ID
  i, created 100, fingerprint A). Then B@1 and an A-equal explicit tie @2
  are written, and no live change is observed. Never transfer requires that
  O2 excludes @2.
- **Run 2.** The ledger is the same ([B@1, A@2]). A handle for i is issued
  for the first time at high-water 2, with A current. Preserved access
  requires that O2 shows @2.

**The contradiction.**
- Both runs end with the same Store, the same native record and, by P1, the
  same handle bytes for (i, 100, generation 0).
- A stateless decision is a function of the handle bytes and the current
  state, so it must give both runs the same answer. It cannot.
- Putting the issuance high-water mark into the handle breaks P1: two
  issuances of one lifetime would differ.
- Carrying it in optional evidence breaks monotonicity: omitting the
  evidence would give run 2's answer to run 1's reference.
- Hence a correct O2 needs **issuance memory in the owner**.

**Alternatives.**

| Option | Result |
| --- | --- |
| Stateless sealed handle plus optional evidence (ADR-014 `79c8f60`) | Rejected: omitting, invalidating or refreshing the evidence widens O2 and O3 (`1b356114`). A same-time slug change is missed on handle-only routes (`eb77a495`) |
| Issuance baseline inside the handle | Rejected: breaks P1 |
| Persisted registry in the Store | Rejected: a fifth persistent role (X1), and restart semantics would change |
| In-memory registry with sealed handles | Works, but keeps the A1 wire change, AES-GCM, new patterns and the request-size analysis, for no benefit over the next option |
| **In-memory registry with today's 64-hex handles (chosen)** | One map per instance. Today's handle wire and page patterns stay. It extends the existing table (`src/session-catalog.ts:51–98`), which keys by native ID and is capped at `HANDLE_BOUND` 2,000. Here it keys by generation and has no cap (X2) |

**Compatibility with the BR owner's rulings.**
- **X1:** in memory only; invalidation comes only from live observations;
  after a restart every handle is unknown.
- **X2:** no visit cutoff and no capacity cutoff. The store grows only per
  distinct lifetime, never per visit. The wire does not change.
- **X3 and the O2 ruling:** eligible ties are kept and qualified, and the
  tie at the detection high-water mark is kept (`closeHw`, inclusive).

## 2. State

```text
Registry   = { gens: Map<SessionID, Gen[]>, byHandle: Map<Handle64, { id, g }>, nextObs: uint }
Gen        = { g: uint, handle: Handle64,
               created: SafeInt,                 // native time.created
               fp: Bytes32 | null, keyId: KeyId | null,
               issuedHw: SafeInt,                // set at creation
               obs: uint,                        // startObs of the creating answer
               openHw: SafeInt | null,           // set at creation when g ≥ 1
               closeHw: SafeInt | null }         // set once, on supersession
Handle64   = 64 lowercase hexadecimal characters, 32 random bytes (today's token())
```

**Invariants.** Tests check these after every transition.
- **I1.** `g` equals the index of the generation in `gens[id]`. Only the
  last generation of an ID has `closeHw = null`.
- **I2.** `created`, `fp`, `keyId`, `issuedHw`, `obs` and `openHw` are
  written once, when the generation is created. `closeHw` is written once.
  No generation exists without a native creation time: there is no bare-ID
  or provisional generation (BR owner, Q1).
- **I3.** Handles are unique and are never reused or deleted before
  restart. A restart (the owner's abort signal) clears everything.
- **I3a.** `nextObs` only increases. Each answer takes `startObs :=
  nextObs++` before its native read.
- **I4.** No request field other than the handle is read by any
  transition or window. There is no evidence field.
- **I5.** Fingerprints stay in owner memory, under the same rules as K
  (ADR-014 section 1). They never reach the page, logs or errors.

## 3. Inputs to every issuing answer

- **`hPre`:** the Store's ledger high-water mark, read **before** the
  answer's native admission read: `SELECT seq FROM sqlite_sequence WHERE
  name = 'ledger'`, or 0 when there is no row. It is monotone because
  `seq` is `AUTOINCREMENT` (`src/store.ts:141`). One read serves every
  Session in the answer.
- **`hPost`:** the same value, read **after** the answer's reader snapshot
  closed. It is needed only when a transition creates generation g ≥ 1.
- **`startObs`:** the answer's observation number, taken before its native
  read (I3a). It orders observations even when no ledger row was written
  between them, which `hPre` cannot.
- **Per admitted Session:**
  - `id` and `created` (native `time.created`, a safe non-negative
    integer);
  - `cur`, the current fingerprint, from F2's ordinary lookup in the same
    snapshot (section 8) and K. `cur` is `null` on any optional outcome
    and when K is off;
  - `keyId`.

Reading `hPre` before the native read means that any mark committed after
the read began has `seq > hPre`, so it is treated as later (stricter).
Reading `hPost` afterwards means that a new generation's lower bound
excludes everything that may have been written before the change was
observed (stricter).

## 4. Continuity comparison

`cmp(G, created, cur, keyId)` for the last generation G of the ID:

| Condition, in order | Result |
| --- | --- |
| `created ≠ G.created` | `changed` |
| `G.fp`, `cur` both non-null, `G.keyId = keyId`, `cur ≠ G.fp` | `changed` |
| `G.fp`, `cur` both non-null, `G.keyId = keyId`, `cur = G.fp` (constant-time) | `same` |
| otherwise (either fingerprint null, or the keys differ) | `unverified` |

**`unverified` is absent evidence, not the absence of a mismatch.** It
never counts as `same` for attribution (sections 6 and 7). It also never
counts as `changed`, so it never produces a new handle.

## 5. Issuance transitions

`issue(id, created, cur, keyId, hPre, hPost, startObs)` runs synchronously inside the
answer, after admission, for every Session the answer names from its own
native read. It is the only writer of the registry.

| # | State of `gens[id]` | `cmp` | Effect | Handle returned |
| --- | --- | --- | --- | --- |
| T1 | absent | — | append G0 = {created, fp: cur, keyId, issuedHw: hPre, obs: startObs, openHw: null} | new |
| T2 | last G | `same` | none | `G.handle` |
| T3 | last G | `unverified` | none. `fp` is **never filled in later** (I2) | `G.handle` |
| T4 | last G, `startObs > G.obs` | `changed` | `G.closeHw := hPre`; append G′ = {g+1, created, fp: cur, keyId, issuedHw: hPre, obs: startObs, openHw: hPost} | new |
| T6 | last G, `startObs < G.obs` | `changed` | none: this answer's native read began before the observation that created G, so it is stale | none. For the answer's own Session or a list row, the **whole answer is unavailable**, as for ADR-011's "older than native" rule, and a retry takes a new `startObs`. For a cross-Session control target (section 9), only that control is withheld |
| T5 | — | — | **Withdrawn** (BR owner, Q1: no bare-ID provisional control). The number is kept so the other numbers stay stable | — |

Capture (ADR-014 rule 3.1) calls `issue` for the author, using the same
admitted row and fingerprint. The witness binding of that write is
`{ id, g }` of the returned generation. It replaces ADR-014's per-row tags.

## 6. Old versus new references, by route

"Fresh" means the route admits the ID natively in this request and then
calls `issue` (section 5). Let `H → (id, g)` be the request's handle.

| Handle state | Fresh: admitted | Fresh: not admitted or unavailable | O2 (no fresh read) | O3 (witness) |
| --- | --- | --- | --- | --- |
| Unknown: not in `byHandle`, other instance, malformed | Unavailable body, byte for byte (ARS-022 section 4) | Same | None | None |
| Superseded: `closeHw` set | "This view changed": never the current lifetime's content | Existing journal rule | Window W(G) (section 7) | Rows bound to `{id, g}` inside W(G) |
| Current, and `issue` gives T4 now | As superseded (the handle was superseded in this request) | — | — | — |
| Current, T2 (`same`) | Serve the current lifetime | Existing journal rule (O3 or unavailable) | W(G) | As above |
| Current, T3 (`unverified`) | Serve the current lifetime. Native admission is independent proof of access. Attribution only under fresh classification (section 7.3) | Same | W(G) with continuity unverified (7.2) | As above |
| Any, and `issue` gives T6 | Unavailable body; the page retries | — | — | — |

- **Handle-only routes** follow this table, with nothing extra from the
  request: select, statistics, links, and ARS-023's `{ handle, title }`
  (B10). A same-time slug change is therefore detected on any fresh read
  whose `cur` is known (V9).
- **Newest-response rule.** ARS-022 P3, the page's newest-response rule, is
  unchanged.

## 7. Windows and classification

### 7.1 The window W(G)

`M(id)` is the ID's direct ledger author marks, under ADR-014 section 4's
validity rules (a duplicate `seq` is checked before the key filter). If the
history is **unestablished**, W(G) is empty and O2/O3 show nothing for this
reference.

**Contrary mark.** A mark m is contrary to G when either:
- `G.fp` is known, and m is not comparable and equal to `G.fp` (a mark
  under another key counts as contrary);
- `G.fp` is null: then **every** mark is contrary.

**Bounds:**
- `loM` = the largest `seq` among contrary marks with `seq ≤ G.issuedHw`,
  or 0 if there is none;
- `upM` = the smallest `seq` among contrary marks with `seq > G.issuedHw`,
  or +∞;
- `openHw` = `G.openHw`, or 0 when null;
- `closeHw` = `G.closeHw`, or +∞ when null.

**Position of an item:**
- a ledger item: its own `seq`. **Exception:** a finish matched exactly to
  its start (`src/store.ts:477–516`, author mark copied from the start)
  takes the start's `seq` and the start's class. Equal fingerprints alone
  never join two records;
- a Plan revision or focus selection with a mark: its `ledger_hw`;
- a legacy Plan or selection without a mark: no position.

**Inside:**

| Position kind | Inside when |
| --- | --- |
| Ledger `seq` p | `p > loM` and `p > openHw` and `p < upM` and `p ≤ closeHw` |
| `ledger_hw` h | `h ≥ loM` and `h > openHw` and `h < upM` and `h < closeHw` |
| none | `loM = 0`, `openHw = 0`, `upM = +∞` and `closeHw = +∞` |

The `ledger_hw` comparisons are strict where a save can share a
high-water mark with the observing read. `p ≤ closeHw` keeps the tie at
the detection high-water mark, as the BR owner ruled.

### 7.2 Per item under a reference, in this order

1. **Not independently eligible** (ADR-006, ADR-005 section B): excluded.
2. **Outside W(G):** excluded, whatever its mark.
3. **Inside, with a mark that is comparable and different from `G.fp`**
   (only Plan, focus or copied marks can be inside and different):
   excluded.
4. **Inside, with a mark comparable and equal to `G.fp`, history
   established:** **attributed**. This holds even if the whole history
   shows a recurrence: W(G) contains no contrary mark, and any recurrence
   lies outside it (V4).
5. **Inside otherwise** (unmarked, `G.fp` null, or the finish's start is
   only qualified): shown **qualified**, never attributed.

O3 applies the same rules, with the witness row's binding standing in for
the mark: bound to `{id, g}` is equal, bound to another generation is
different, and unbound is unmarked.

**Monotone by construction.**
- Only server state enters W(G).
- A null `fp` makes every mark contrary, so the window can only shrink and
  nothing is attributed.
- Repeated issuance (T2, T3) changes no field.
- O2 and O3 never issue a cross-Session control, and never take
  authority from another Session's control or admission (section 9).

### 7.3 Fresh classification (no reference)

This is ADR-014 section 4's table against the current fingerprint c, plus
one **live downgrade**. It applies when the ID's current generation has
g ≥ 1 and some earlier generation of the ID has a fingerprint equal to c,
or null, or under another key, so that marks cannot tell the two
generations apart. An item matched only by fingerprint, with position ≤
`openHw`, is then **unestablished**. That covers the A→B→A case (V7).
When every earlier generation has a known, comparable and different
fingerprint, marks already separate them and there is no downgrade (V25).

A recurrence in history [A, B, A] with current A gives unestablished, as
today. A delayed finish matched exactly to its start takes the start's
class, so it is qualified in that case (V5). The record itself is always
kept under its Action.

## 8. F2 production lookup interface (decision)

This settles the disagreement between ADR-014 rule 3.1 and section 6 at
`79c8f60`, and the follow-up to `ad0f76b`.

**One optional lookup, two request shapes**, run inside the existing
`readSnapshot` transaction after the placement rows
(`src/placement-reader.ts:410–436`):

```text
LookupRequest =
  | { kind: "ordinary", sessions: AdmittedInput[] }               // 1..MAX_IDS
  | { kind: "reported-child", parent: AdmittedInput, child: AdmittedInput }
AdmittedInput = { id, native: { projectID, directory, updated, created } }
LookupResult  = Map<id, { slug }>   // present entries only; absence carries no reason
```

**Rules:**

1. **No slug before time and admission.** The lookup statement runs only
   after:
   - the whole-snapshot contradiction rules (an unexpected row, or a row
     older than its native record, gives no lookup for any ID);
   - the per-row admission predicate (the shared pure function that
     `createPlacementCheck` also uses, `src/dashboard-placement.ts:43–81`).

   It runs only for IDs that pass. It **binds the native creation time in
   its predicate**:
   - **ordinary:** `SELECT slug FROM session_v2 WHERE id = ?1 AND
     time_created = ?2`, with (id, native.created) for each admitted ID;
   - **reported-child:** only `SELECT slug FROM session_v2 WHERE id = ?1
     AND time_created = ?2 AND parent_id = ?3 AND fork_session_id IS NULL`,
     with (child.id, child.native.created, parent.id). It runs only when
     **both** parent and child pass the predicate in the same snapshot. The
     ordinary statement is **not run for any ID** in a reported-child read
     (`ad0f76b`).
2. **Missing or invalid input gives absence, never a refusal:**
   - an ID outside `uid`;
   - a native `created` that is not a safe non-negative integer;
   - a column declaration missing from the `PRAGMA` rows already read:
     `slug` TEXT and `time_created` INTEGER, plus `parent_id` and
     `fork_session_id` TEXT for the child shape.

   Each skips the statement for that ID, or for the child request.
3. **A positive time mismatch is an ordinary absence.** The cases are:
   - a stored `time_created` that is NULL;
   - one that differs from the native value;
   - no row at all.

   Each gives no row, so absence. There is **no extra contradiction gate**,
   no extra statement and no unavailability. ADR-014 section 6's `CASE`
   statement and its "positive incoherence" row are withdrawn. A real
   replacement shows up as `changed` at the next read whose native
   `created` differs (T4).
4. **Slug validity.** A slug outside 1–256 UTF-16 units, or containing
   U+0000 or a lone surrogate, gives absence.
5. **Failures.**
   - An exception from preparing or stepping the lookup statement (busy,
     schema change, other SQLite or internal error) is caught inside the
     snapshot. Every lookup result of **that read** is then absent, and
     the placement rows and result are unchanged (R1).
   - ADR-011's latches are evaluated exactly as today and take precedence:
     closure faults (`close-failed`, `lifecycle-failure`), post-close
     residue, locks or identity, and engine-contract failures
     (`src/placement-reader.ts:491`, `:518–527`). The lookup adds **no**
     refusal or latch reason. A failure that also breaks finalize or
     rollback is a closure fault, so it latches as today.
6. **R8 parity, not a gate.**
   - After close, placement decides exactly as today.
   - Lookup results are kept only for IDs that both decisions admitted.
   - If the admitted sets differ at all, every lookup result of that read
     is discarded.
   - Placement never changes because of the lookup.
7. **Effect scope.**
   - Per ID, for absence.
   - The whole read, for a statement exception or a parity disagreement.
   - Never another read.
8. **Requested but absent, or unread.** Production does not distinguish
   them: every consumer treats both as `cur = null`. The fixture probe may
   assert raw rows and bound calls (as `ad0f76b` does), and that remains
   test-only.

## 9. Release checks, and the open owner question

**Release checks** for ARS-023's final synchronous release. There is no
`await` between the check and the release.
- **Caller X.** `authorContext` (N1) records X's generation `gX` from
  N_X's `issue`. Release requires that `gX` is still the last generation of
  X. Otherwise X was superseded after N_X and before L_f or the release.
  That is an **established loss** (ARS-023 B8 precedence 1): the journal
  rule applies and the chain ends.
- **Recipient c.** The binding records c's generation `gc`. Release
  requires that `gc` is still c's last generation. Otherwise
  `recipientLifetime` is **unestablished** and there is no link.

**Cross-Session controls** (BR owner ruling on Q1,
`ses_d77b995adffeGs6zx0rkGMS02e`, against `e6a6cf9`). The assumption of
`e6a6cf9` was wrong: these positions **are** admitted in the same answer.
- **Question links.** The entry route admits the question's Session with
  its own native read (`src/session-journal.ts:294–304`). The question is
  released only for an admitted, eligible Session
  (`src/retained-journal.ts:567–577`), and `wireLink` names it
  (`src/session-journal.ts:205–210`, `:318–321`).
- **Plan task reporters.** The Plan route admits each roster Session
  (`src/session-actions.ts:145–150`) through `createSessionAdmission`
  (`src/session-catalog.ts:143–158`), and `taskTargets` links only admitted,
  eligible reporters (`src/retained-journal.ts:619–635`).

**Rules.**
1. **Same-Session exact record links are unchanged:** `session: null` with
   the sealed entry (`src/session-journal.ts:208`). No registry
   involvement.
2. **A cross-Session control** for target t and linked record r is
   released only when all of these hold in **this** answer:
   - t is independently admitted by this answer's own native read, and
     `issue` for t gives T1, T2, T3 or T4. No previously issued handle is
     required: T1 creates the generation. T6 withholds the control;
   - `cur(t)` is known, and r's **own direct author mark** (the question
     record's author, or the task report's actor) is comparable and equal
     to `cur(t)`;
   - t's direct history is established, and section 7.3 classifies r as
     **matched**: no conflict, no recurrence, and no live downgrade.

   The control is then t's returned generation handle.
3. **Otherwise the control is withheld** through the existing no-handle
   path. Only the cross-Session link object is omitted
   (`src/session-journal.ts:209–210`); the Plan position "stays exactly as
   read" (`src/session-actions.ts:162–166`). The answer's own content and
   history stay readable. Unmarked and legacy records, K off and an
   optional miss all withhold the control. That is a consequence of the
   ruling, not a new failure.
4. **No bare-ID provisional control.** T5 is withdrawn, and a generation
   always has a native creation time (I2).
5. **No borrowed authority.**
   - O2 and O3 (no fresh admission) never issue a cross-Session control.
   - A control's admission or handle never widens the viewing Session's
     window or classification.
   - A reporter's handle, once used, follows its own generation's rules
     only (sections 6 and 7).

**Model input facts per control** (for V22–V27):
- t's admission in this answer: admitted or not, `created`, `cur`, `keyId`,
  `hPre`, `hPost`, `startObs`;
- r's `seq` and r's direct author mark (`fp`, `keyId`) or none;
- t's history M(t) and the registry state for t.

## 10. Executable test vectors

A pure model, with no I/O (`issue`, `resolve`, `window`, `classify`,
`releaseCheck`), must pass V1–V27 before any further prose revision of
ADR-014 sections 4–6. Notation:
- `X@s` is a direct author mark with fingerprint X at `seq` s for ID i;
- `iss(created, cur, hPre[, hPost])` is a call to `issue` for i;
- all items are independently eligible unless stated.

| # | Steps | Expected |
| --- | --- | --- |
| V1 E1′ | `iss(100,A,0)` → H0. Then B@1, explicit tie A@2 | O2(H0): W = (0, 1). @2 excluded |
| V2 omitted or altered input | V1, then O2(H0) with any extra request key, or a 64-hex string that is not issued | No transition or window reads an extra key (I4), so the answer is V1's, or the route's existing body validation rejects the request. An unknown handle gives the unavailable body |
| V3 refresh after peer history | V1, then `iss(100,A,2)` | T2, so H0 again with `issuedHw` still 0. O2(H0) still excludes @2 |
| V4 E1, delayed finish, recurrence | A@5 (start S). `iss(100,A,5)` → H0. Then B@6, A@7 (explicit tie), and finish F@8 matched exactly to S | O2(H0): W = (0, 6). S attributed. @7 excluded. F at position 5 attributed |
| V5 recurrence on a fresh route | V4 history, fresh classification with c = A | S, @7 and F are unestablished: shown qualified, never attributed |
| V6 unmatched finish | V4, but F@8 is unmatched (author none) | O2(H0): F at position 8 is outside, so excluded. Still listed under its Action |
| V7 live A→B→A | `iss(100,A,10)` → H0. `iss(200,B,20,21)` → T4, H1. `iss(100,A,30,31)` → T4, H2 | H0 fresh: "This view changed". O2(H0): p ≤ 20. O2(H2): p > 31. Fresh classification for c = A at p = 15: unestablished (live downgrade). At p = 35: matched |
| V8 tie at detection mark | V7, explicit A-tie at exactly p = 20, and another at 21 | O2(H0): 20 kept, 21 excluded |
| V9 same-time slug change on a handle-only route | `iss(100,A,10)` → H0. A select or statistics request with H0 reads created 100, `cur = B` | T4: H0 superseded and answered "This view changed". The new handle is issued in later answers |
| V10 change hidden by an optional miss | `iss(100,A,10)`. Then `iss(100,null,12)` | T3: H0 kept, result unverified. Fresh route served. Nothing attributed from continuity |
| V11 optional miss at first issuance | `iss(100,null,5)` → H0. Later `iss(100,A,9)` | T3, `fp` stays null. Marks A@3, A@7, B@9: W = (3, 7), items qualified only. Compare `fp` = A: W = (0, 9) ⊇ (3, 7) |
| V12 key change | `iss(100,A[k1],5)`, then `iss(100,A[k2],9)` | `unverified`: T3 |
| V13 E2 unmarked row | A@1. `iss(100,A,1)` → HA. u@2 unmarked. B@3. `iss(200,B,3,3)` → T4, HB | O2(HA): u qualified. O2(HB): u excluded (p ≤ openHw 3). Variant with no HA issued, B first seen (T1, issuedHw 3): `loM` = 1, u qualified under HB |
| V14 E3 equal not-L entry | B@1. `iss(100,A,1)` → H. A@2, B@4 | O2(H): `loM` = 1, `upM` = 4 |
| V15 Plan and focus `ledger_hw` | Generation 0 with `issuedHw` 10 and `closeHw` 20; generation 1 with `issuedHw` 30 and `openHw` 31; marks contrary to both at @5 and @40 | Under the superseded generation, h = 19 inside and h = 20 excluded. Under the next: h = 31 excluded, h = 32 inside, h = 40 excluded. A legacy Plan without a mark is excluded wherever any bound exists |
| V16 unestablished history | Duplicate `seq` across two keys | W empty: O2 and O3 show nothing for that reference. Fresh routes unaffected |
| V17 O3 | Witness rows bound to {i,0} @3, {i,1} @4, and an unbound row @5. O3(H0) with W = (0, 6) | @3 shown, @4 excluded, @5 qualified |
| V18 restart | Any handle after the abort signal | Unknown on every route |
| V19 caller X superseded before release | N_X gives `gX` = 0. Another answer runs `iss` for X → T4. Then the release | Established loss: journal rule, chain ends |
| V20 recipient superseded before release | `gc` = 0 bound, then c gets T4 before the release | `recipientLifetime` unestablished, no link |
| V21 out-of-order answers | G0 (created 100). Answer P takes startObs 7 and reads 100; answer Q takes startObs 8 and reads 200. Q completes first (T4 → G1, obs 8), then P, with `hPre` equal for both | P gives T6: P unavailable and no G2. A new answer that reads 100 again (startObs 9) gives T4 → G2 (the real A→B→A) |
| V22 question link, first sight | t never issued before. t admitted with created 300, `cur` = Q. r has direct mark Q @12. History [Q@12] | T1 creates G0 for t. Control released with G0's handle |
| V23 question link without support | As V22, but r unmarked, or K off, or `cur` = null | Control withheld: link object omitted. The answer's own entry released unchanged |
| V24 question link with a conflict | t history [Q@3, P@8], `cur` = Q, r = Q@3 | Conflict, so withheld. And r = P@8 with `cur` = Q gives different: withheld |
| V25 reporter after a real replacement | t has current G0 with fp P. The answer admits t with created 400, `cur` = R, `hPre` 20, `hPost` 22 (T4: G0 `closeHw` 20; G1 `openHw` 22). Report r = R@18 | No live downgrade (G0's fp is known and different), so r is matched and the control is G1's handle. Variant: G0 fp = R or null → r is unestablished → withheld |
| V26 same-Session link | r belongs to the viewed Session | `session: null` with the sealed entry, as today |
| V27 no borrowed authority | The viewer's handle on O2, with a Plan whose reporter was controlled in an earlier fresh answer | O2 releases no reporter control. The viewer's W(G) is unchanged by the reporter. The reporter's own handle on O2 uses only its own W(G) |

**F2 conformance** (fixture, both profiles):
- the eight rules of section 8;
- R1–R8 of ADR-014 unchanged;
- a reported-child read issues no ordinary statement;
- NULL, different and missing `time_created` each give absence with
  placement byte-identical;
- an injected lookup exception gives absence for the whole read with
  placement unchanged;
- an injected finalize failure latches as today.

## 11. Effects on other artifacts

**ADR-014.**
- Sections 4 ("Live generations", "Bounds", "Unestablished bounds",
  E1–E5), 5 (the O2 and O3 rows) and 6 are replaced by sections 2–7 here.
- Instance keys K_seal and K_mac, `tag_t`, `tag_s`, `m`, the issued count
  n and evidence are no longer needed.
- Rule 3.1's witness binding becomes `{id, g}`.
- N1 and N3 (section 7) take section 9's release checks and the 64-hex
  handle as handle identity.
- Limits L7 and L10 still hold, stated over W(G).

**ARS-022.**
- The wire is unchanged: 64-hex Session handles, ARS-022's request sizes,
  and patterns P1 and P2 as accepted.
- Server issuance moves from per native ID to per generation, and the
  server-side cap `HANDLE_BOUND` (`src/session-catalog.ts:21–22,81`) is
  removed (X2).
- A1's page pinning rule (8.6, "Pinning") and ADR-013 rule 8 stay
  required.
- A1's sealed wire (8.1–8.5, 8.7–8.9) is withdrawn if this spec is
  accepted.

**ADR-013.**
- Note identity and X's loss rule use the generation's handle, not
  optional tags.
- Rule K4: established loss first (corrected there).

**ARS-023.**
- B10's handle-only `{ handle, title }` is sufficient: no evidence is
  needed.
- C_bind digests the 64-hex handle.

**F1 drafts.**
- `46e055e` and `dedc9ccf`: history parsing stays, with the duplicate
  check before the key filter.
- `6fb52eeb`: `issuedCount` and `ledgerChangePoint` are superseded by
  W(G), which uses `issuedHw` and raw contrary marks. It may be reused only
  if it reproduces V1, V3, V11 and V14.
- `5995831` (sealed handle and evidence codec, forward O2 comparison): **obsolete**. It has no production authority and must not be
  frozen.

## 12. Limits

- **L1.** Memory grows by one generation per distinct lifetime named, until
  restart. There is no cap. The figure of about 0.5 KB per generation is
  an unverified estimate; S-W measures it with 100,000 lifetimes before
  release.
- **L2.** A generation whose first issuance had `cur = null` stays
  unverified for the instance (V11). A same-time slug change during an
  unverified period is not detected (V10). Both err toward withholding on
  O2 and O3, and toward serving on fresh routes, which native admission
  proves.
- **L3.** A replacement with an identical ID, creation time and slug is
  `same` (ADR-014 L1).
- **L4.** A direct mark committed late reads as contrary by `seq`, and
  withholds (ADR-014 L10).
- **L5.** Unmarked items near a change are qualified, or excluded by
  `openHw`. They are never ordered by guesswork (ADR-014 L7).

## Satisfies

- **BR-013** (at `ed95113b`): attribution at the event, mismatch or stale
  evidence, missing or incomparable evidence, and O2/O3 (sections 4–7).
- **BR-012** and **OC-003**: never transfer (7.1, 7.2, V1–V4), and the
  private fingerprint stays in the owner (I5).
- **BR-010**, amended: reported recipient release check (section 9, V20).
- **ARS-022 P1:** one handle per lifetime between detected live changes
  (T2, T3, V3).
- **BR owner X1–X3 and the O2 ruling:** section 1.
- BR owner ruling on Q1 (`ses_d77b995adffeGs6zx0rkGMS02e`): section 9,
  V22–V27.
- Critic QA `d8db8b65`: concerns `1b356114` (V1–V6) and `eb77a495` (V9,
  V19; the length finding is moot because there is no sealed wire).

## Confirmation

**Ready for downstream work** when this spec is accepted by critic review
and the pure model passes V1–V27. F2 may build section 8 now, in its
isolated fixture.

**Implemented conformance** additionally needs:
- the F2 conformance above;
- the S-W memory measurement;
- route tests of section 6 on both profiles.

**Reconsider** if:
- the BR owner grants a persistent role;
- P1 is relaxed;
- measurement shows registry memory unacceptable. In that case, take the
  cap question back to the owner, never as a silent cutoff.
