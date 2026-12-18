---
type: Architectural Specification
title: "ARS-024 — Session reference registry: issuance, old and new references, and bounded windows"
description: "Executable state-transition contract that replaces ADR-014 sections 4–6's stateless handle and client-carried evidence. A stateless handle cannot keep one handle per lifetime and also carry the issuance baseline that O2 and O3 need; client-carried evidence lets omission, invalid or refreshed values widen O2 and O3. So the owner keeps an in-memory registry of observed Session generations, one per lifetime it names, with set-once baseline fields and no capacity cap, and keeps today's 64-hex handle wire. Issuance transitions T1–T7 (T5 withdrawn), the continuity comparison (same, changed, unverified), route behavior for current, superseded and unknown handles, per-item O2/O3 windows, release checks for caller and recipient, the F2 production lookup interface, and test vectors V1–V36 that a pure model must pass before further prose revision."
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

**Delta for critic QA `e3bcc96b` and `235c2e8b`** (concerns `0e731254`,
`1e95c2f4`, `046d8226`, `69ea74f1`; Q1 and T5 are excluded as
superseded). It changes only these rules, and their vectors decide them.

| Ruling | Where | Vectors |
| --- | --- | --- |
| Continuity is compared with a separate baseline. An intervening contrary mark after the baseline is `changed`. W(G) never reads the baseline, so O2 is never strengthened retroactively | 2, 3, 4 | V3, V3b, V11 |
| A stale observation: an unconfirmed result from an answer that began before the current generation was created, or a change older than the newest confirmation, is T6 | 5 | V21, V21b, V21c |
| Fresh versus O2: fresh never attributes through stale continuity; superseded handles answer their own window | 6 | V3, V25 |
| A new generation keeps its own matched tie when marks separate the generations. "No bound" is never 0. The V15 inputs are reachable | 7.1 | V13, V15, V15b |
| V7: the positional downgrade replaces ADR-014's equal-tag condition. A malformed history is never matched on fresh routes | 7.3 | V7, V16 |
| A witness row is bound only on T1, T2 or T4 | 5, 7.2 | V17b |
| F2: a private `mismatch` result, which is neither a placement rejection nor an ordinary absence (T7). The child shape binds the parent's time | 8 | V28 |
| No stale recipient fallback: a superseded recipient or noted child stops the release | 9 | V20 |
| Controls need T1, T2 or T4 and a final supersession guard; the same-Session link must be same-lifetime; no inherited control, but fresh reporters are evaluated on their own | 9 | V23, V26, V27, V27b |

Isolated slice F3a is unaffected. No stronger collision guarantee is made
(L3).

**Delta for model `5242b5d` and the requirements owner's ruling**
(`ses_d77b995adffeGs6zx0rkGMS02e`, on `5242b5d`; no new decision or
grant).

| Ruling | Where | Vectors |
| --- | --- | --- |
| F1: a missing fp, or a mark under another key, is never contrary; eligible items are qualified | 7.1, 7.2 | V11, V15, V30 |
| F2: below a non-separable `lo`, an explicit tie whose mark equals G's fp is qualified; other items may be excluded | 7.2 step 2 | V3, V7, V13, V25 |
| F3: T3 raises `lastObs`, and sets the baseline only as the newest observation, so the newer observation wins in both orders; no retroactive attribution | 2, 5 | V29 |
| F4 and V17b: with a null fp, a row bound to G is qualified with or without its own mark, another binding is excluded, and an unbound row is excluded | 7.2 (O3) | V17b, V31 |
| One observation pair (`startObs` with `hPre`) per native read; one observation per ID per answer | 2 (I3a, I3b), 3 | V32, V33 |
| F2 fixture: U+FFFD gives absence; a parent time mismatch is absence | 8 | V34, V35 |
| Release-check precedence against ARS-023 B8 (`2b1d7dc`, integration of `41f7a62`): caller loss first, then a known difference, then interruption; a stop on an otherwise continuing page is Interrupted on a later page and a plain unavailable answer, with no fallback, on a first page | 9 | V36a–V36g |
| A withheld control still records the target's observation (T1–T4 run); the "This view changed" body carries no handle, and G1's handle appears in later answers | 6, 9 | model trace F5 |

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
               issuedHw: SafeInt,                // set at creation; W(G) only
               obs: uint,                        // startObs of the creating answer
               lastObs: uint,                    // max startObs of the creating answer and every T2
               cmpFp: Bytes32 | null, cmpKeyId: KeyId | null,
               cmpHw: SafeInt | null,            // continuity baseline; never read by W(G)
               openHw: SafeInt | null,           // set at creation when g ≥ 1
               closeHw: SafeInt | null }         // set once, on supersession
Handle64   = 64 lowercase hexadecimal characters, 32 random bytes (today's token())
```

**Invariants.** Tests check these after every transition.
- **I1.** `g` equals the index of the generation in `gens[id]`. Only the
  last generation of an ID has `closeHw = null`.
- **I2.** `created`, `fp`, `keyId`, `issuedHw`, `obs` and `openHw` are
  written once, when the generation is created. `closeHw` is written once.
  The continuity baseline (`cmpFp`, `cmpKeyId`, `cmpHw`) is written once:
  at creation when `cur` is known, otherwise at the first later T3 whose
  `cur` is known (`0e731254`). W(G) never reads it, so a later baseline
  never strengthens O2 retroactively. A T3 sets the baseline only when its
  `startObs` is above `G.lastObs`. `lastObs` only increases, and is raised
  by T2 and by T3 (owner ruling F3).
  No generation exists without a native creation time: there is no bare-ID
  or provisional generation (BR owner, Q1).
- **I3.** Handles are unique and are never reused or deleted before
  restart. A restart (the owner's abort signal) clears everything.
- **I3a. One observation pair.** Every native admission read is one
  **observation**. Immediately before it, in one synchronous step with no
  `await` between, the owner takes `startObs := nextObs++` and reads
  `hPre`. So a later `startObs` never has a lower `hPre`, and T4 never
  sets `closeHw` below the closed generation's `issuedHw`. The Store read
  is synchronous, like `ledgerBoundary()` today
  (`src/session-journal.ts:297`).
- **I3b. One observation per ID per answer.** An answer calls `issue` at
  most once per ID. If two of its native reads return different records
  for one ID (a different `created`, or both fingerprints known and
  different), the whole answer is unavailable and nothing is issued. This
  follows the existing "native-records-conflict" rule
  (`src/dashboard-placement.ts:51–53`). Equal records are issued once.
- **I4.** No request field other than the handle is read by any
  transition or window. There is no evidence field.
- **I5.** Fingerprints stay in owner memory, under the same rules as K
  (ADR-014 section 1). They never reach the page, logs or errors.

## 3. Inputs to every issuing answer

- **`hPre`:** the Store's ledger high-water mark, read **before** the
  native admission read, as part of the observation pair (I3a): `SELECT seq FROM sqlite_sequence WHERE
  name = 'ledger'`, or 0 when there is no row. It is monotone because
  `seq` is `AUTOINCREMENT` (`src/store.ts:141`).
- **`hPost`:** the same value, read **after** the answer's reader snapshot
  closed. It is needed only when a transition creates generation g ≥ 1.
- **`startObs`:** the observation number, taken together with `hPre`
  before each native read (I3a). It orders observations even when no
  ledger row was written between them, which `hPre` cannot. An answer that
  admits several Sessions, such as the entry route's own and question
  Sessions or the Plan roster, makes one observation per read.
- **Per admitted Session:**
  - `id` and `created` (native `time.created`, a safe non-negative
    integer);
  - `cur`, the current fingerprint, from F2's ordinary lookup in the same
    snapshot (section 8) and K. `cur` is `null` on any optional outcome
    and when K is off;
  - `keyId`;
  - `marksSince`, the **intervening-mark check** (`0e731254`): whether a
    valid direct ledger author mark of `id` exists under `G.cmpKeyId`
    with `fp ≠ G.cmpFp` and `G.cmpHw < seq ≤ hPre`. It is read from the
    answer's Store snapshot, one indexed probe per Session, and gives
    `contrary`, `clear` or `unknown`. `unknown` covers a read failure, or
    a malformed qualifying mark in the range. It is not read when the
    baseline is null;
  - `lookup`, F2's private result for the ID: `slug`, `absent` or
    `mismatch` (section 8).

Reading `hPre` before the native read means that any mark committed after
the read began has `seq > hPre`, so it is treated as later (stricter).
Reading `hPost` afterwards means that a new generation's lower bound
excludes everything that may have been written before the change was
observed (stricter).

## 4. Continuity comparison

`rel(G, created, cur, keyId, marksSince)` for the last generation G of the
ID compares with G's **continuity baseline**, never with W(G)'s fields:

| Condition, in order | Result |
| --- | --- |
| `created ≠ G.created` | `changed` |
| baseline known, `cur` known, `keyId = G.cmpKeyId`, `cur ≠ G.cmpFp` | `changed` |
| baseline known and `marksSince = contrary` (another lifetime wrote after the baseline; V3) | `changed` |
| baseline known, `cur` known, `keyId = G.cmpKeyId`, `cur = G.cmpFp` (constant-time), `marksSince = clear` | `same` |
| otherwise: baseline or `cur` null, the keys differ, or `marksSince = unknown` | `unverified` |

**`unverified` is absent evidence, not the absence of a mismatch.** It
never counts as `same` for attribution (sections 6 and 7). It also never
counts as `changed`, so it never produces a new handle.

**A late contrary mark.** A contrary mark that was committed late (ADR-014
L10) also reads as `changed`. That errs toward a new handle, never toward
attribution.

## 5. Issuance transitions

`issue(id, created, cur, keyId, hPre, hPost, startObs)` runs synchronously inside the
answer, after admission, for every Session the answer names from its own
native read. It is the only writer of the registry.

Rows are evaluated in order. `lookup = mismatch` for the ID (section 8)
is handled first.

| # | Condition | Effect | Handle returned |
| --- | --- | --- | --- |
| T7 | `lookup = mismatch`: the stored creation time is non-null and differs from the native one | none: the native record is stale against the snapshot | as T6 |
| T1 | `gens[id]` absent | append G0 = {created, fp: cur, keyId, issuedHw: hPre, obs: startObs, lastObs: startObs, baseline: (cur, keyId, hPre) when `cur` is known, openHw: null} | new |
| T2 | `rel = same` | `G.lastObs := max(G.lastObs, startObs)` | `G.handle` |
| T6 | `rel ≠ same` and `startObs < G.obs` (the answer began before G was created; `0e731254`), **or** `rel = changed` and `startObs < G.lastObs` (a newer answer confirmed G; V21b) | none: this answer's observation is stale | none. For the answer's own Session or a list row, the **whole answer is unavailable**, as for ADR-011's "older than native" rule, and a retry takes a new `startObs`. For a cross-Session control target (section 9), only that control is withheld |
| T4 | `rel = changed` | `G.closeHw := hPre`; append G′ = {g+1, created, fp: cur, keyId, issuedHw: hPre, obs: startObs, lastObs: startObs, baseline: (cur, keyId, hPre) when `cur` is known, openHw: hPost} | new |
| T3 | `rel = unverified` | `G.lastObs := max(G.lastObs, startObs)`. If G's baseline is null, `cur` is known and `startObs > G.lastObs` (before the update), the baseline is set once to (cur, keyId, hPre). `fp` and `issuedHw` never change, so a T3 never attributes retroactively (I2) | `G.handle` |
| T5 | — | **Withdrawn** (BR owner, Q1: no bare-ID provisional control). The number is kept so the other numbers stay stable | — |

Capture (ADR-014 rule 3.1) calls `issue` for the author, using the same
admitted row and fingerprint. The witness binding of that write is
`{ id, g }` of the returned generation **only on T1, T2 or T4**. On T3,
T6 or T7 the row is **unbound**, so O3 shows it at most qualified and
never inherits G by ID (`1e95c2f4`). It replaces ADR-014's per-row tags.

## 6. Old versus new references, by route

"Fresh" means the route admits the ID natively in this request and then
calls `issue` (section 5). Let `H → (id, g)` be the request's handle.

| Handle state | Fresh: admitted | Fresh: not admitted or unavailable | O2 (no fresh read) | O3 (witness) |
| --- | --- | --- | --- | --- |
| Unknown: not in `byHandle`, other instance, malformed | Unavailable body, byte for byte (ARS-022 section 4) | Same | None | None |
| Superseded: `closeHw` set | "This view changed": never the current lifetime's content | Existing journal rule | Window W(G) (section 7) | Rows bound to `{id, g}` inside W(G) |
| Current, and `issue` gives T4 now | As superseded (the handle was superseded in this request). The body carries no handle; the new generation's handle appears in later answers | — | — | — |
| Current, T2 (`same`) | Serve the current lifetime | Existing journal rule (O3 or unavailable) | W(G) | As above |
| Current, T3 (`unverified`) | Serve the current lifetime. Native admission is independent proof of access. Attribution only under fresh classification (section 7.3) | Same | W(G) with continuity unverified (7.2) | As above |
| Any, and `issue` gives T6 or T7 | Unavailable body; the page retries | — | — | — |

- **Handle-only routes** follow this table, with nothing extra from the
  request: select, statistics, links, and ARS-023's `{ handle, title }`
  (B10). A same-time slug change is therefore detected on any fresh read
  whose `cur` is known (V9).
- **Newest-response rule.** ARS-022 P3, the page's newest-response rule, is
  unchanged.
- **Fresh versus O2** (`0e731254`, `235c2e8b`).
  - A fresh answer classifies by section 7.3 against `cur`, after `issue`
    has run.
  - O2 classifies by W(G) for the request's handle.
  - Fresh never attributes an item that O2 excludes for the **current**
    generation through stale continuity, because the intervening-mark
    check turns such a history into T4 (V3).
  - Fresh may attribute an item that O2 under a **superseded** handle
    excludes: the two answer different references.

## 7. Windows and classification

### 7.1 The window W(G)

`M(id)` is the ID's direct ledger author marks, under ADR-014 section 4's
validity rules (a duplicate `seq` is checked before the key filter). If the
history is **unestablished**, W(G) is empty and O2/O3 show nothing for this
reference.

**Contrary mark** (owner ruling F1). A mark m is contrary to G only when
`G.fp` is known, m is under `G.keyId`, and `m.fp ≠ G.fp`.
- When `G.fp` is null, no mark is contrary.
- A mark under another key is never contrary.

Neither can attribute either. BR-013: "if fingerprints cannot be compared
reliably, neither continuity nor replacement follows".

**Separable generations.** `sep(G)` holds when `G.fp` is known and every
earlier generation of the ID has a known `fp`, under `G.keyId`, different
from `G.fp`. Marks then tell G's items from earlier ones, so no live lower
bound is needed (`1e95c2f4`, V13).

**Bounds.** Each bound is a number or **none**. None means "no bound", and
it is never the number 0 (`1e95c2f4`).
- `loM`: the largest `seq` among contrary marks with `seq ≤ G.issuedHw`,
  else none.
- `upM`: the smallest `seq` among contrary marks with `seq > G.issuedHw`,
  else none.
- `lo`: `G.openHw` when g ≥ 1 and not `sep(G)`, else none.
- `up`: `G.closeHw`, else none.

**Position of an item:**
- a ledger item: its own `seq`. **Exception:** a finish matched exactly to
  its start (`src/store.ts:477–516`, author mark copied from the start)
  takes the start's `seq` and the start's class. Equal fingerprints alone
  never join two records;
- a Plan revision or focus selection with a mark: its `ledger_hw`;
- a legacy Plan or selection without a mark: no position.

**Inside:**

A comparison with a bound that is none is true.

| Position kind | Inside when |
| --- | --- |
| Ledger `seq` p | `p > loM` and `p > lo` and `p < upM` and `p ≤ up` |
| `ledger_hw` h | `h ≥ loM` and `h > lo` and `h < upM` and `h < up` |
| none | all four bounds are none |

The `ledger_hw` comparisons are strict where a save can share a
high-water mark with the observing read. `p ≤ closeHw` keeps the tie at
the detection high-water mark, as the BR owner ruled.

### 7.2 Per item under a reference, in this order

1. **Not independently eligible** (ADR-006, ADR-005 section B): excluded.
2. **Outside W(G):** excluded, whatever its mark, with one exception.
   When the **only** failed condition is the live lower bound (`p ≤ lo`,
   for a non-separable G), the item is shown **qualified** if it is a
   ledger tie with `basis = explicit` and its own direct mark is
   comparable and equal to `G.fp`. That is historical context with an
   independent explicit basis (owner ruling F2, V13). Every other item
   below `lo` stays excluded.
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
the mark:
- bound to another generation: excluded;
- bound to `{id, g}`: equal when `G.fp` is known. When `G.fp` is null,
  the row is shown **qualified**, with or without its own direct mark, and
  never attributed (owner ruling F4);
- unbound: unmarked when `G.fp` is known. When `G.fp` is null, the row
  is **excluded**: an unbound capture cannot inherit G by ID (owner
  ruling on V17b).

The row's own direct mark still decides its window position. A binding
never moves a row inside W(G).

**Monotone by construction.**
- Only server state enters W(G).
- A null `fp` or another key makes no mark contrary, so nothing is
  attributed and eligible items are at most qualified (owner ruling F1).
- Repeated issuance (T2, T3) changes no field that W(G) reads.
- O2 and O3 never **inherit** a cross-Session control, and never take
  authority from another Session's control or admission. A target
  admitted fresh in the same answer is evaluated on its own (section 9,
  rule 5).

### 7.3 Fresh classification (no reference)

This is ADR-014 section 4's table against the current fingerprint c, plus
one **live downgrade**. It applies when the ID's current generation has
g ≥ 1 and some earlier generation of the ID has a fingerprint equal to c,
or null, or under another key, so that marks cannot tell the two
generations apart. An item matched only by fingerprint, with position ≤
`openHw`, is then **unestablished**. That covers the A→B→A case (V7).
When every earlier generation has a known, comparable and different
fingerprint, marks already separate them and there is no downgrade (V25).

**Ruling on V7 versus ADR-014's classification table** (`1e95c2f4`,
`69ea74f1`). The positional downgrade above **replaces** the condition
"equal-tag live generations" in the two "Comparable and equal" rows of
ADR-014 section 4's table, which had no position. An item after `openHw`
of the current generation is matched when nothing else downgrades it
(V7, p = 35). ADR-014's table now points here.

An unestablished history (ADR-014 section 4) classifies every item as
unestablished on fresh routes too. It is never matched (V16).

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
LookupResult  = Map<id, { state: "slug", slug } | { state: "mismatch" }>   // absent IDs have no entry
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
   - **ordinary**, with (id, native.created) for each admitted ID:

     ```sql
     SELECT CASE WHEN time_created = ?2 THEN slug END,
            time_created IS NOT NULL AND time_created <> ?2
     FROM session_v2 WHERE id = ?1
     ```

   - **reported-child**, with (child.id, child.native.created, parent.id,
     parent.native.created). It is the only statement in that read:

     ```sql
     SELECT CASE WHEN c.time_created = ?2 THEN c.slug END,
            c.time_created IS NOT NULL AND c.time_created <> ?2
     FROM session_v2 c
     WHERE c.id = ?1 AND c.parent_id = ?3 AND c.fork_session_id IS NULL
       AND EXISTS (SELECT 1 FROM session_v2 p WHERE p.id = ?3 AND p.time_created = ?4)
     ```

     It runs only when **both** parent and child pass the predicate in the
     same snapshot. The parent's creation time is bound as well
     (`046d8226`), and the parent's slug is never projected. The ordinary
     statement is **not run for any ID** in a reported-child read
     (`ad0f76b`).

   No statement projects a slug for a row whose `time_created` differs
   from the native value: the `CASE` yields NULL there.
2. **Missing or invalid input gives absence, never a refusal:**
   - an ID outside `uid`;
   - a native `created` that is not a safe non-negative integer;
   - a column declaration missing from the `PRAGMA` rows already read:
     `slug` TEXT and `time_created` INTEGER, plus `parent_id` and
     `fork_session_id` TEXT for the child shape.

   Each skips the statement for that ID, or for the child request.
3. **A positive time mismatch is private, and is neither a placement
   rejection nor an ordinary absence** (QA `e3bcc96b`, `046d8226`). This
   supersedes rule 3 of `e6a6cf9`.
   - **`mismatch`:** a row whose stored `time_created` is non-null and
     differs from the native value. No slug is returned.
   - **Absence:** a NULL stored time, no row, or (for the child shape) a
     row that is not the parent's non-fork child, or a parent whose time
     differs.
   - **A parent time mismatch is absence, not `mismatch`.** In a
     reported-child read the parent's own record has no consumer: the
     finish copies X's author mark from its start, and the read issues
     nothing for X. So a stale parent time only withholds the child mark.
     X's own staleness is decided by X's ordinary lookups (T7) and by the
     release checks (section 9). This matches fixture `9e56b59`.
   - **Placement and R8 are unchanged.** `mismatch` never leaves the
     owner: no page field, log, error or `evidence`.
   - **Consumers:**
     - `issue` applies T7: no registry change. The answer's own Session or
       list row is unavailable, a control is withheld, and an old title is
       never served under any generation;
     - capture writes the record without a mark, and its witness row is
       unbound;
     - the reported child gets no mark.
4. **Slug validity.** Each of these gives absence:
   - a slug outside 1–256 UTF-16 units;
   - a slug containing U+0000 or a lone surrogate;
   - a slug containing **U+FFFD** (fixture `9e56b59`).

   SQLite returns ill-formed stored bytes decoded to U+FFFD, so different
   stored bytes can arrive as the same text. A fingerprint over that text
   would be a lossy input. Generated slugs are ASCII words
   (ADR-014 L1), so nothing real is lost. A slug that genuinely contains
   U+FFFD also gives absence, which is safe. Reading bytes with `CAST(slug
   AS BLOB)` and strict decoding was rejected: it depends on the
   database's text encoding and adds a decode path for no real slug.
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
   them: every consumer treats both as `cur = null`. Only `mismatch` is
   distinguished. The fixture probe may
   assert raw rows and bound calls (as `ad0f76b` does), and that remains
   test-only.

## 9. Release checks and cross-Session controls

**Release checks** for ARS-023's final synchronous release. There is no
`await` between the check and the release.
- **Caller X.** `authorContext` (N1) records X's generation `gX` from
  N_X's `issue`. Release requires that `gX` is still the last generation of
  X. Otherwise X was superseded after N_X and before L_f or the release.
  That is an **established loss** (ARS-023 B8 precedence 1): the journal
  rule applies and the chain ends.
- **Recipient c: no stale fallback** (`046d8226`). The binding records
  c's generation `gc`. Release requires that `gc` is still c's last
  generation, and that every family note in the answer still names its
  child's last generation.
  - Otherwise the answer is **not released**: there is no reported link,
    and there is **no family note for the superseded generation** in its
    place (ARS-023 B7 would otherwise bring one back).
  - On a first page the route gives the unavailable answer and the page
    retries.
  - On a later page it is ADR-013 rule 6's Interrupted (rows kept, Retry).
  - A retry issues c's current generation from fresh reads.

**Precedence of the release checks against ARS-023 B8** (`2b1d7dc`;
integration of `41f7a62`).

*What the stop covers.* The **release stop** is "some generation that this
answer's evaluation used is no longer its ID's last generation". It covers:
- every bound recipient handle the answer computed, for consumed starts
  (C_bind) and for this page's starts;
- every family member's handle that the answer used.

The caller X is checked separately.

*Order.* The owner runs the checks in the **same synchronous release
block**, directly after `readDispatchPage` returns and before anything is
sent or stored. It maps the module's status to exactly one treatment,
first match wins:

| # | Condition | Later page | First page |
| --- | --- | --- | --- |
| 1 | The module returns `lost`, **or** X's generation `gX` is superseded at the release (any module status) | Established loss: the journal rule, the chain ends, and superseded content is cleared (B8 precedence 1) | The journal rule (B8 "First page") |
| 2 | The module returns `changed`: a computable component differs, a known difference | Completed changed read: "This view changed", start fresh. The release stop is **not** consulted: this answer releases no page content, so nothing stale can be shown | — (no stored prefix, so the module never returns `changed` on a first page) |
| 3 | The module returns `interrupted` (a component was not computable and every computable one is equal) or `unavailable` | Unchanged: Interrupted (rows kept, Retry in the same modes) | `unavailable` keeps its existing meaning (the journal rule) |
| 4 | The module returns `page` **and** the release stop holds | **Interrupted**: no page served, rows kept, Retry in the same modes, nothing stored | **Unavailable, without fallback**: the plain unavailable body; no O3 fallback, no notes, no links; no continuation and no modes stored. A retry is a new first page, which decides the modes again |
| 5 | The module returns `page` and no stop holds | Release the page | Release the page |

**Why a stop never counts as a changed read by itself.**
- The stored digests cannot show whether the superseded generation was in
  the consumed prefix.
- Calling the stop "changed" could therefore report a change that did not
  happen. That is B8's "No false difference" rule.
- The retry decides instead. With fresh reads, `issue` now gives the
  current generation:
  - if the old generation was in the consumed prefix, the recomputed
    C_bind or C_seq differs, so the answer is a changed read (row 2);
  - if it was not, the page continues with the current generation (row 5);
  - if a read fails, the answer is Interrupted (row 3).
- This cannot loop: each retry reads afresh, and a stop repeats only if
  another live change happens inside that retry's own window.

**An uncomputed component versus a known difference.**
- A known difference (row 2) outranks the stop.
- An uncomputed component (row 3) and the stop (row 4) give the same later
  page result: Interrupted.
- Neither ever reaches Continue.
- Caller loss (row 1) outranks everything, including a module `changed`.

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
1. **Same-Session exact record links:** `session: null` with the sealed
   entry (`src/session-journal.ts:208`). The link is released only when r
   is independently eligible in this answer's own journal read of the
   viewed Session, and r's fresh class against the viewed Session's `cur`
   is not **different**. Equal IDs alone never suffice (`69ea74f1`, V26).
2. **A cross-Session control** for target t and linked record r is
   released only when all of these hold in **this** answer:
   - t is independently admitted by this answer's own native read, and
     `issue` for t gives T1, T2 or T4. No previously issued handle is
     required: T1 creates the generation. T3, T6 and T7 withhold the
     control (`69ea74f1`);
   - `cur(t)` is known, and r's **own direct author mark** (the question
     record's author, or the task report's actor) is comparable and equal
     to `cur(t)`;
   - t's direct history is established, and section 7.3 classifies r as
     **matched**: no conflict, no recurrence, and no live downgrade.

   The control is then t's returned generation handle, **if** that
   generation is still t's last one at the synchronous release. Otherwise
   the control is withheld (the final supersession guard, V27b).
3. **Otherwise the control is withheld** through the existing no-handle
   path.
   - **Journal:** the cross-Session link object is omitted
     (`src/session-journal.ts:209–210`). A question slot becomes `null`,
     and the copied choice label is withheld with it
     (`src/retained-journal.ts:552–564`, `:668–677`). The answer's own text
     and reason stay.
   - **Plan:** the position "stays exactly as read"
     (`src/session-actions.ts:162–166`).
   - Withholding a control does not undo the target's observation:
     `issue` has already run (T1–T4) for the admitted target. Unmarked and legacy records, K off and an
   optional miss all withhold the control. That is a consequence of the
   ruling, not a new failure.
4. **No bare-ID provisional control.** T5 is withdrawn, and a generation
   always has a native creation time (I2).
5. **No borrowed authority, and no inherited control** (`69ea74f1`).
   - A control exists only from its target's own fresh admission in the
     answer that releases it (rule 2). An earlier answer's control is
     never reused, on O2 or anywhere else.
   - Serving the viewer's own reference without fresh admission does not
     forbid this. The Plan body of an issued handle is released without
     fresh admission, while each reporter is admitted fresh in the same
     answer (`src/session-actions.ts:28–32`, `:145–166`; BR-013 at
     `ed95113b`). That reporter is evaluated by rule 2 on its own.
   - A control's admission or handle never widens the viewing Session's
     window or classification.
   - A reporter's handle, once used, follows its own generation's rules
     only (sections 6 and 7).

**Model input facts per control** (for V22–V27):
- t's admission in this answer: admitted or not, `created`, `cur`, `keyId`,
  `hPre`, `hPost`, `startObs`, `marksSince`, `lookup`;
- whether t's generation is still last at the release;
- r's `seq` and r's direct author mark (`fp`, `keyId`) or none;
- t's history M(t) and the registry state for t.

## 10. Executable test vectors

A pure model, with no I/O (`issue`, `resolve`, `window`, `classify`,
`releaseCheck`), must pass V1–V36 before any further prose revision of
ADR-014 sections 4–6. Notation:
- `X@s` is a direct author mark with fingerprint X at `seq` s for ID i;
- `iss(created, cur, hPre[, hPost])` is a call to `issue` for i. Each call
  takes the next `startObs` unless stated. `marksSince` and `lookup` follow
  from the listed marks and rows (`lookup = slug` unless stated);
- all items are independently eligible unless stated.

| # | Steps | Expected |
| --- | --- | --- |
| V1 E1′ | `iss(100,A,0)` → H0. Then B@1, explicit tie A@2 | O2(H0): W = (0, 1). @2 excluded |
| V2 omitted or altered input | V1, then O2(H0) with any extra request key, or a 64-hex string that is not issued | No transition or window reads an extra key (I4), so the answer is V1's, or the route's existing body validation rejects the request. An unknown handle gives the unavailable body |
| V3 refresh after peer history (fresh as well as O2) | V1, then `iss(100,A,2,2)` | The intervening-mark check finds B@1 in (0, 2], so T4 gives H1 (`0e731254`). O2(H0): @2 excluded, and `issuedHw` is still 0. O2(H1): not separable, `lo` = 2, and only `lo` fails, so the explicit tie @2, whose mark equals G1's fp, is **qualified** (F2). Fresh with c = A: @2 is unestablished (live downgrade). Nothing attributes @2 |
| V3b refresh, no intervening mark | A@1. `iss(100,A,0)` → H0, then `iss(100,A,2)` | T2: H0, `lastObs` raised, every other field unchanged |
| V4 E1, delayed finish, recurrence | A@5 (start S). `iss(100,A,5)` → H0. Then B@6, A@7 (explicit tie), and finish F@8 matched exactly to S | O2(H0): W = (0, 6). S attributed. @7 excluded. F at position 5 attributed |
| V5 recurrence on a fresh route | V4 history, fresh classification with c = A | S, @7 and F are unestablished: shown qualified, never attributed |
| V6 unmatched finish | V4, but F@8 is unmatched (author none) | O2(H0): F at position 8 is outside, so excluded. Still listed under its Action |
| V7 live A→B→A | `iss(100,A,10)` → H0. `iss(200,B,20,21)` → T4, H1. `iss(100,A,30,31)` → T4, H2 | H0 fresh: "This view changed". O2(H0): p ≤ 20. O2(H2): G0 has an equal fp, so not separable. Items with p > 31 are inside. An explicit A-tie with p ≤ 31 that fails only `lo` is qualified; other items with p ≤ 31 are excluded. Fresh classification for c = A at p = 15: unestablished (live downgrade). At p = 35: **matched**. Section 7.3's ruling replaces ADR-014's "equal-tag" condition |
| V8 tie at detection mark | V7, explicit A-tie at exactly p = 20, and another at 21 | O2(H0): 20 kept, 21 excluded |
| V9 same-time slug change on a handle-only route | `iss(100,A,10)` → H0. A select or statistics request with H0 reads created 100, `cur = B` | T4: H0 superseded and answered "This view changed". The new handle is issued in later answers |
| V10 change hidden by an optional miss | `iss(100,A,10)`. Then `iss(100,null,12)` | T3: H0 kept, result unverified. Fresh route served. Nothing attributed from continuity |
| V11 optional miss at first issuance | `iss(100,null,5)` → H0. `iss(100,A,9)`. Then `iss(100,B,12)` | The second call is T3 and sets the baseline to (A, 9); `fp` stays null. The third is `changed` against the baseline, so T4 gives H1 (`0e731254`). W(G0), with marks A@3, A@7, B@9: no mark is contrary (`fp` null, F1), `up` = 12. Eligible items at or before 12 are **qualified**, and none is attributed |
| V12 key change | `iss(100,A[k1],5)`, then `iss(100,A[k2],9)` | `unverified`: T3 |
| V13 E2 unmarked row | A@1. `iss(100,A,1)` → HA. u@2 unmarked. B@3, B's own explicit tie. `iss(200,B,3,3)` → T4, HB, separable | O2(HA): u qualified, B@3 excluded (`upM` 3). O2(HB): `loM` 1, `lo` none, so u is qualified and B@3 **attributed** (`1e95c2f4`). Variant with G0 = `iss(100,null,1)`: not separable, `lo` = 3. u@2 is excluded (no independent basis), and B@3 is **qualified** (explicit basis, mark equal to B; owner ruling F2) |
| V14 E3 equal not-L entry | B@1. `iss(100,A,1)` → H. A@2, B@4 | O2(H): `loM` = 1, `upM` = 4 |
| V15 Plan and focus `ledger_hw` | G0 = `iss(100,null,10)`. `iss(200,A,20,21)` → T4: G0 `closeHw` 20; G1 `issuedHw` 20, `openHw` 21, not separable. Marks X@5 and X@40 under the same key | Under G0 (`fp` null, so no mark is contrary): only `up` = 20, so h = 19 is inside (qualified) and h = 20 excluded. Under G1: `loM` 5, `upM` 40, `lo` 21, so h = 21 is excluded (a Plan, not an explicit ledger tie), h = 22 inside and h = 40 excluded. A legacy Plan without a mark is excluded under both |
| V15b no bound is not 0 | G0 = `iss(100,A,0)`, no marks. A Plan with h = 0, and a legacy Plan without a mark | Both inside: every bound is none (`1e95c2f4`) |
| V16 unestablished history | Duplicate `seq` across two keys | W empty: O2 and O3 show nothing for that reference. Fresh routes are served, and every item is unestablished, never matched |
| V17 O3 | Witness rows bound to {i,0} @3, {i,1} @4, and an unbound row @5. O3(H0) with W = (0, 6) | @3 shown, @4 excluded, @5 qualified |
| V17b unbound on T3 | G0 `fp` null. A capture whose `issue` is T3 writes witness row w@8 with its own direct mark X | w is unbound, and G0's `fp` is null, so w is **excluded** under O3(H0): it cannot inherit G0 by ID. X is not contrary (F1) |
| V18 restart | Any handle after the abort signal | Unknown on every route |
| V19 caller X superseded before release | N_X gives `gX` = 0. Another answer runs `iss` for X → T4. Then the release | Established loss: journal rule, chain ends |
| V20 recipient superseded before release: no stale fallback | `gc` = 0 bound, then c gets T4 before the release | The answer is not released. There is no link and no family note naming generation 0. First page: unavailable and retried. Later page: Interrupted (ADR-013 rule 6). The retry issues generation 1 |
| V21 out-of-order answers | G0 (created 100). Answer P takes startObs 7 and reads 100; answer Q takes startObs 8 and reads 200. Q completes first (T4 → G1, obs 8), then P, with `hPre` equal for both | P gives T6: P unavailable and no G2. A new answer that reads 100 again (startObs 9) gives T4 → G2 (the real A→B→A) |
| V21b a newer confirmation wins | G0 (100, A, `obs` 1). P takes startObs 7 and reads (200, B). Q takes startObs 8, reads (100, A) and completes: T2, `lastObs` 8. Then P completes | `changed`, but 7 < `lastObs` 8, so T6: P unavailable and G0 still current (`0e731254`) |
| V21c stale unverified after T4 | G0 (100, A). Q takes startObs 8 and reads (100, B): T4 → G1, `obs` 8. P takes startObs 7, reads (100, null) and completes | `unverified`, but 7 < G1.obs 8, so T6: P unavailable. G1's handle is never served with P's stale record |
| V22 question link, first sight | t never issued before. t admitted with created 300, `cur` = Q. r has direct mark Q @12. History [Q@12] | T1 creates G0 for t. Control released with G0's handle |
| V23 question link without support | As V22, but r unmarked, or K off, or `cur` = null | Control withheld: the link object is omitted, `question` is `null`, and the copied choice label is withheld with it. The answer's own text and reason are released unchanged |
| V24 question link with a conflict | t history [Q@3, P@8], `cur` = Q, r = Q@3 | Conflict, so withheld. And r = P@8 with `cur` = Q gives different: withheld |
| V25 reporter after a real replacement, fresh versus O2 | G0 = `iss(300,P,10)`, with P@10. The Plan answer admits t: `iss(400,R,20,22)` → T4: G0 `closeHw` 20; G1 `openHw` 22, separable. Report r = R@18 | **Fresh** (the control): no downgrade, r matched, control = G1's handle. **O2(H1):** `loM` 10, `lo` none, r inside and attributed. Variant (i): G0 = `iss(300,null,10)`, so not separable. Fresh: r is unestablished and the control withheld. O2(H1): `lo` 22 is the only failed bound, so r is qualified if its `basis` is explicit, and otherwise excluded. Variant (ii), synthetic model input only: an earlier generation with fp R (generations R, X, R with created 400, 500, 400) gives the same as (i). This is not a claim that the host can produce that sequence |
| V26 same-Session link | r is an eligible record in the viewed Session's own journal read, and its class against the viewed `cur` is not different | `session: null` with the sealed entry. With the same ID but r **different** (an earlier lifetime's record): no same-Session link |
| V27 no inherited control | The viewer's Plan body is served without fresh admission. Reporter t is admitted fresh in the same answer | t's control is decided by section 9, rule 2, on its own admission. An earlier answer's control for t is never reused. The viewer's W(G) is unaffected |
| V27b final supersession guard | As V22, but another answer gives t T4 between this answer's `issue` and its release | Control withheld |
| V28 F2 private positive mismatch | Native created 100. The snapshot row has the same ID, project and directory, an update time at least the native one, and `time_created` 200. Placement admits it | `lookup = mismatch`, with no slug projected. Placement and R8 are byte-identical. T7: no registry change; the answer's own Session or list is unavailable; capture gives no mark and an unbound witness row. Stored time NULL: absence (`cur` = null). Child shape: parent time differs gives absence (no mark); the child's own non-null different time gives `mismatch` (no mark) |
| V29 F3: the newer observation wins in both orders | G0 = `iss(100,null,1)`. P takes (startObs 7) and reads (200, B); Q takes (startObs 8) and reads (100, A), with `hPre` 5 and `hPost` 6 for both | **Q then P:** Q is T3 (baseline A, `lastObs` 8); P is `changed` with 7 < 8, so T6. Current: G0 (created 100, baseline A). **P then Q:** P is T4 (G1 = 200, B); Q is `changed` against G1 with 8 > 7, so T4 (G2 = 100, A). Current: created 100. Equal-creation variant, P reading (100, B): Q then P gives T3, T6, current baseline A; P then Q gives T3 (baseline B), T4 (G1 fp A), current A. Internal numbers may differ between orders. No T3 attributes retroactively: G0's `fp` stays null |
| V30 F1: missing fp or another key | Single lifetime A, marks A@1 … A@50. `iss(100,null,25)` → H. Items m5, m10, m40 (ledger, marked A), plan@12 and plan@33. Repeat with `iss(100,A[k2],25)` and every mark under k1 | Both runs: no mark is contrary, `loM` and `upM` are none, and all five items are **qualified**. None is excluded and none attributed. Control with `iss(100,A,25)`: nothing excluded |
| V31 F4: bound row with a null fp | `iss(100,null,5)` → H0, then `iss(100,X,7)` (T3, baseline X). Witness row w9 bound {i,0}, once without and once with its own mark X@9 | O3(H0): w9 is **qualified** in both runs, never attributed. Bound {i,1} instead: excluded |
| V32 one observation pair | Two observations: x takes startObs first, y second | y's `hPre` is at least x's (I3a). The model's input of x at `hPre` 10 and y at 6 is invalid and must be rejected; closeHw < issuedHw cannot occur |
| V33 one ID twice in one answer | One answer's two native reads return created 100 and created 200 for one ID | The answer is unavailable, and no `issue` runs for any of its observations (I3b). Two equal records: one `issue` |
| V34 slug U+FFFD | Stored slug bytes ill-formed, so the driver returns `\ufffd\ufffd\ufffd`; also a well-formed slug containing U+FFFD | Absence (`cur` = null) for both. Placement unchanged |
| V35 parent time mismatch in the child shape | Child coherent; the parent's stored time differs from its native time | Absence: no child mark, no `mismatch`, no parent slug projected (as `9e56b59`) |
| V36a caller loss at release outranks a changed read | Later page: the module returns `changed`; X gets T4 from another answer before the release | Row 1: established loss, the chain ends |
| V36b known difference outranks the stop | Later page: the module returns `changed` (C_out differs); a bound recipient's generation is also superseded | Row 2: "This view changed", start fresh |
| V36c uncomputed component with the stop | Later page: the module returns `interrupted` (a batch failed); a noted child's generation is superseded | Row 3: Interrupted, Retry in the same modes |
| V36d stop on an otherwise continuing later page | Later page: the module returns `page`; the recipient c bound for a consumed start has `gc` superseded | Row 4: Interrupted. Retry: `issue` gives c's new generation, C_bind differs, so a changed read |
| V36e stop for a generation outside the consumed prefix | As V36d, but c is bound only on this page's new start | Row 4: Interrupted. Retry: C_bind over the consumed starts is equal, so the page is released with c's current generation (row 5) |
| V36f stop on a first page | First page: the module returns `page` in `family-links` + `recipients`; a family member's generation is superseded | Row 4: the plain unavailable body, no O3 fallback, nothing stored. The retry is a new first page, and its modes are decided again |
| V36g first-page caller loss with the stop | First page: `gX` superseded and a recipient's generation superseded | Row 1: the journal rule |

**F2 conformance** (fixture, both profiles):
- the eight rules of section 8;
- R1–R8 of ADR-014 unchanged;
- a reported-child read issues no ordinary statement;
- NULL and missing `time_created` give absence, and a non-null different
  value gives the private `mismatch`, each with placement byte-identical;
- the child shape binds the parent's creation time and never projects
  the parent's slug;
- slug validation rejects a lone surrogate, and an invalid parent
  `created` skips the child statement. These are fixture corrections to
  `ad0f76b`'s helper (`046d8226`: `validSlug` at helper lines 138–144;
  parent `created` at 437–447);
- an injected lookup exception gives absence for the whole read with
  placement unchanged;
- an injected finalize failure latches as today;
- V34 and V35.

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
- Critic QA `e3bcc96b` and `235c2e8b`: the delta table above.
- Requirements owner ruling on model `5242b5d` (F1–F4): the second delta
  table.
- Critic QA `d8db8b65`: concerns `1b356114` (V1–V6) and `eb77a495` (V9,
  V19; the length finding is moot because there is no sealed wire).

## Confirmation

**Ready for downstream work** when this spec is accepted by critic review
and the pure model passes V1–V36. F2 may build section 8 now, in its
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
