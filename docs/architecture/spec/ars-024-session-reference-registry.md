---
type: Architectural Specification
title: "ARS-024 — Session reference registry: issuance, old and new references, and bounded windows"
description: "Executable state-transition contract that replaces ADR-014 sections 4–6's stateless handle and client-carried evidence. A stateless handle cannot keep one handle per lifetime and also carry the issuance baseline that O2 and O3 need; client-carried evidence lets omission, invalid or refreshed values widen O2 and O3. So the owner keeps an in-memory registry of observed Session generations, one per lifetime it names, with set-once baseline fields and no capacity cap, and keeps today's 64-hex handle wire. Issuance transitions T1–T7 (T5 withdrawn), the continuity comparison (same, changed, unverified), route behavior for current, superseded and unknown handles, per-item O2/O3 windows, release checks for caller and recipient, the F2 production lookup interface, and test vectors V1–V43 that a pure model must pass before further prose revision."
tags: [loom, history, identity, sessions, dashboard, specification]
timestamp: 2026-12-18T00:00:00Z
---

# ARS-024 — Session reference registry

**Status:** Operative realization for implementation. It replaces ADR-014
sections 4 ("Live generations", "Bounds"), 5 (the O2 and O3 rows) and 6,
and ARS-022 amendment A1's sealed wire (sections 8.1–8.5 and 8.7–8.9),
which are withdrawn. It keeps A1's page pinning rule (8.6, "Pinning") for
title states. The pure model passed V1–V36 at `c698c11` (branch
`test/ars024-pure-model-e3d57090`: 290 tests, 37 mutants caught), and
the pure-model gate V1–V43 passed at `1455dc5` (independent run `0c56429e`; critic QA `01cf4ea4`, approved). That approves the **model only**. Acceptance of this revision
for integration, implemented conformance (see Confirmation) and ADR-014's
integration holds are still owed. Answers critic QA `d8db8b65` (concerns
`1b356114`, `eb77a495`) on ADR-014 `79c8f60`, following `82f14f97`,
`b5deb003` and `464d24ea`.

**Amendment for L6** ([ADR-017](../decisions/adr-017-partial-direct-author-mark-index.md),
proposed; implemented on qualification branches only, not integrated or
activated). The opt-in private mark schema gains one
partial index of direct ledger author marks, created only at a fresh
install, so that the intervening-mark probe walks only its own Session's
marks. No transition, window, release rule, wire, interface or statement
text changes.

**Delta for the F5 capture side** (architect result `66bf027f`, on
`7411801` and `79d6c05`). New section 14 specifies how capture issues and
binds. It covers one registry per plugin lifetime, shared by routes and
capture whatever the tracking state, and one snapshot per capture for both
the mark and the issued read. It also covers one issuance per observation,
a finish binding taken from its paired start with no author observation,
the separate completed-only reported-child lookup, tracking off and
failures. It changes no transition, window, release rule or wire. It
lifts no hold: the Confirmation's "Integration gate for F5" lists what is
met and what is still owed.

**Delta for critic QA `24d63d34`** (concern `927e6628`, at `3a61d56`).
Section 14.4 now sorts capture outcomes into four classes, and C2 tests
each class with its own oracle:
- **Optional misses** leave the Store writable. The record is written
  unbound.
- **An aborted lifetime** is the existing hook stop.
- **A latched bridge** is a retirement: no write succeeds through the
  retired adapter.
- **Defensive mappings** cover outcomes that one observation cannot
  reach: `issueAnswer`'s `unavailable` and `aborted`, and a foreign
  transaction. No conformance case may claim them as reachable.

Section 14.5 separates eligibility for the reported-child lookup, checked
before the child read, from the final pairing, which comes after it. C5
and C7 now cover the eligible-but-unpaired and ineligible cases, with
exact read counts. No access, read or retry is added. Concern `8481cbc5`
is answered in ADR-014's F3a hold 1, not here.

**Delta for critic QA `f596b8f0`** (concern `7d649ff1`, named by reference
correction `1bd0456c`, at `4416f5e`):
- **Binding by transition.** The approved model's T1 and T4 binding is
  preserved. An admitted read with lookup `absent`, or `slug` with a null
  `cur`, is issued, and a T1 or T4 from it is bound with no author mark. A
  null `cur` means no mark, not an unbound row.
- **T3 and refused reads are distinguished.** A T3 keeps the generation
  and is unbound. A refused read changes no registry state.
- **Unmatched finishes.** Whether one is written follows the existing
  recording policy. With capture disabled after the start, an unpaired
  finish writes no row (`4bf5b1a` `src/store.ts:597`).
- **Read counts are unchanged.**

Sections 14.3, 14.4, 14.5, 14.7 and C2, C5, C7 are aligned with these
rules, and so is ADR-014 rule 3.1. The gate table records reviews
`9281a028` and `a100535b` within their stated scope.

**Delta for critic QA `a4779e9c`** (concern `0c357582`, findings 1–3,
against `c51faa3` and ARS-025 `3540b0e`):
- **New section 7.4: the lifetime rule for O3 witness family links.** A
  link needs no fresh placement of either Session, so a moved parent or
  child keeps its link in both directions. It needs three things:
  - X's end: the request's own refused record of X, with `time.created`
    equal to the reference generation's `created`;
  - the target's end: the target's own capture binding, with a current
    generation, an equal `time.created` and a bound row shown under it;
  - native family evidence from today's family reads.

  It uses no creation-order test and no bare-ID lookup. A refused
  replacement of X gives no links.
- **Section 7.2** adds the refused-replacement rule for rows: with such a
  record, unbound rows are excluded under H.
- **Section 7.2** records that instances with K off are **open**, pending
  the requirements owner's decision.
- **Section 13** adds the read-only `registry.handleOf(binding)`.

Nothing changes in the registry's transitions, in V1–V43 or on the wire.

**Delta for the user decision on instances with K off** (`7a815ba3`, on
question `7b46c5bd`, settling `964e9505`: option A). This replaces the
open note above.
- **Rows** (section 7.2): unbound witnessed rows inside the reference's
  live window are shown with `attribution: null`, and the
  refused-replacement exclusion still applies.
- **Links** (section 7.4): only to targets admitted independently and
  freshly in the same answer. Moved targets stay unlinked.
- **V17b** applies only in an instance with K on.

It adds no capture read, no access, no retention and no permission, and
it keeps every protection of bindings with K on. The BR-013 wording is
the specifier's.

**Delta for critic QA `3df72cb9`** (concern `0696e570`, finding 1, at
`7bb8e39`):
- **Section 7.4, condition 5.** A contrary direct author mark after G was
  issued (`upM` set) withholds every family link, even while H is current
  and X's record has the same creation time. The target needs the same
  check on GT. Historical rows inside W(G) are still shown.
- **Pinned target lifetime.**
  - K on: each target's `HT` is pinned before the first native await and
    never selected again.
  - K off: each target is pinned by its own observation, and its
    placement snapshot covers only genuine targets.
- **K-off link oracle.** It now separates read failed, refused (a moved
  or out-of-scope target, with the snapshot available) and placement
  unavailable (the snapshot itself unavailable).
- **Section 7.2's refused-replacement input** is passed to every O3 entry.

No access, retention or permission is added.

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
| F4 and V17b: with a null fp, a row bound to G is qualified with or without its own mark, another binding is excluded, and an unbound row is excluded (K on). With K off, an unbound row inside the live window is shown qualified (user decision `7a815ba3`) | 7.2 (O3) | V17b, V31 |
| One observation pair (`startObs` with `hPre`) per native read; one observation per ID per answer | 2 (I3a, I3b), 3 | V32, V33 |
| F2 fixture: U+FFFD gives absence; a parent time mismatch is absence | 8 | V34, V35 |
| Release-check precedence against ARS-023 B8 (`2b1d7dc`, integration of `41f7a62`): caller loss first, then a known difference, then interruption; a stop on an otherwise continuing page is Interrupted on a later page and a plain unavailable answer, with no fallback, on a first page | 9 | V36a–V36g |
| A withheld control still records the target's observation (T1–T4 run); the "This view changed" body carries no handle, and G1's handle appears in later answers | 6, 9 | model trace F5 |

**Delta for the executed model `c698c11`** (handoff gaps, and critic QA
`993df373` with concerns `702f6c94` and `3eb1c94e`; no new decision or
grant; the requirements owner's rulings are unchanged; the verified release
guard of `95b6b3c`, reviewer `9e4e47f1`, is not reopened). The model red
cases at `eb6b26d` (`tests/ars024/qa-993df373-red-cases.test.ts`) confirm
each concern; section 10 says how each converts.

| Gap | Ruling | Where | Vectors |
| --- | --- | --- | --- |
| G1: restart aliasing of `(id, g)` (model-only; QA `993df373` dismisses it as a production failure) | The production guard is the owner's liveness plus issued handles: one registry per owner lifetime, never cleared and reused; an aborted answer is abandoned; no check compares `(id, g)` across an `await` | 2 (I3), 9 | V37 |
| G2 and the I3b batching gap (`702f6c94`): equal reads with different pairs, one known and one null fingerprint, a masked later conflict, a mismatch beside a slug | One coherent result per ID. Conflicts are checked across **every** pair of reads; then `mismatch` gives T7; otherwise the **newest** read with a known fingerprint, else the newest read, is the one representative, and all its fields come from that read. Known fingerprints under different key IDs conflict. Same result in every read order | 2 (I3b) | V38–V40 |
| Stale-equal A→B→A (`702f6c94`): an answer that began before G was created, finishing with a fingerprint equal to G's and to an earlier generation's, received G's handle by T2 | T6 is evaluated **before** T2. A `same` observation with `startObs < G.obs`, for `G.g ≥ 1` and G not separable, is stale: no handle, no binding. When G is separable, the read can only be G's lifetime, so T2 stands | 5 | V42 |
| V16 versus a comparable unequal mark (`3eb1c94e`) | An unestablished history stops **equal** from meaning matched; a comparable **unequal** mark stays different. Neither gives a cross-Session control; a same-Session link (rule 1) is refused for different and allowed for an eligible unestablished record | 7.3 | V16 |
| Control evidence inputs (`3eb1c94e`) | Rule 2 also needs r eligible in this answer's own read, and r's mark to be its **direct author** mark; a copied, Plan or focus mark never counts. The model's record input carries the mark's kind, and the decision is derived from the inputs | 9 | V23, V27, V43 |
| Vector input consistency (`3eb1c94e`) | One label per (id, slug, created); `mismatch` or `absent` means `cur` null; a written row or mark has `seq > hPre`; marks are immutable; synthetic robustness inputs are marked and never cited as proof | 10 | V17b, V28 |
| F2 fixture `9e56b59` still accepts U+FFFD (`3eb1c94e`) | The fixture's slug check and its test move to V34 before F2 is consumed (F2 owner) | 8 | V34 |
| Statuses the module cannot return | First-page `changed` or `interrupted` gives the plain unavailable body; later-page `unavailable` gives Interrupted; the stop is not consulted | 9 | V41 |
| Family scan covers consumed recipients | Confirmed for `95b6b3c` (reviewer `9e4e47f1`), with two integration conditions | 9 | V36d, V36e |
| Stable production interface | Registry and fingerprint capture shapes | 13 | — |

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
- Memory grows by one record per distinct lifetime named, until restart:
  measured at 678–679 bytes of heap per generation (L1).
- Each continuity check scans every Session's mark rows written since
  the generation's baseline, so a 50-Session page took about 1.2 s at
  100,000 marks. A partial index is proposed so that a check walks only
  its own Session's marks (ADR-017). A Session that wrote many marks
  itself stays as costly. There is no scan cutoff (L6).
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
- **I3. One registry per owner lifetime** (model finding G1). The owner
  lifetime is the owner's `AbortSignal`, as for today's handles
  (`src/session-catalog.ts:71–77`).
  - A registry is created with one signal and is never cleared and
    reused: there is no reset operation.
  - After the abort it issues nothing and resolves no handle, and it is
    then discarded. A new owner lifetime creates a new registry, whose `g`
    starts at 0 again.
  - Handles are unique within a registry and are never reused or deleted
    before the abort.
  - An answer keeps the one registry it took its first observation from
    until it ends. It never looks up "the current registry" later.
  - So a generation index `g` means something only inside one registry.
    Every check that crosses an `await` compares **handles** (section 9),
    never `(id, g)`.
- **I3a. One observation pair.** Every native admission read is one
  **observation**. Immediately before it, in one synchronous step with no
  `await` between, the owner takes `startObs := nextObs++` and reads
  `hPre`. So a later `startObs` never has a lower `hPre`, and T4 never
  sets `closeHw` below the closed generation's `issuedHw`. The Store read
  is synchronous, like `ledgerBoundary()` today
  (`src/session-journal.ts:297`). A native read that returns several
  Sessions, such as a family list or the Plan roster, is one observation,
  shared by every ID it returns.
- **I3b. One observation per ID per answer.** An answer calls `issue` at
  most once per ID. Two of its reads for one ID are:
  - **conflicting** when `created` differs, when both fingerprints are
    known and differ, or when both are known under different key IDs.
    Then the whole answer is unavailable and nothing is issued. This
    follows the existing "native-records-conflict" rule
    (`src/dashboard-placement.ts:51–53`);
  - otherwise **equal**, including one known and one null fingerprint.

  One answer gives **one coherent result per ID**, the same in every read
  order (concern `702f6c94`):
  1. **Conflict first.** Every pair of the ID's reads is compared, not
     only each read against the first. Any conflicting pair makes the whole
     answer unavailable, and nothing is issued for any ID. So [null, A, B]
     conflicts in every order.
  2. **Then T7.** If any read's `lookup` is `mismatch`, the ID's result
     is T7 and nothing is issued for it, in every order. A mismatch is
     never hidden by an `absent` or `slug` read. A `mismatch` read has
     `cur` = null (section 8 rule 3); a non-null `cur` with `mismatch` is
     invalid input and is rejected.
  3. **Otherwise one representative read:** the **newest** read (highest
     `startObs`) whose fingerprint is known, or the newest read when none
     is known. `issue` runs once, with it.

  `cur`, `keyId`, `lookup`, `startObs` and `hPre` all come from the
  representative read and are never combined across reads. The other
  reads' observation numbers stay unused. Preferring a known fingerprint
  keeps the evidence BR-013 says to preserve. Preferring the newest pair
  follows F3 ("the newer observation wins") and is the least likely to be
  stale (T6). Taking every field from one read never claims that a
  fingerprint held before the read that saw it.
- **I4.** No request field other than the handle is read by any
  transition or window. There is no evidence field.
- **I5.** Fingerprints stay in owner memory, under the same rules as K
  (ADR-014 section 1). They never reach the page, logs or errors.

**Proposed amendment: local authority per generation
([ARD-022](../design/ard-022-cross-project-session-discovery.md) decision 5;
not implemented).** Once the rail lists Sessions from other directories, an
issued handle no longer implies that the Session was ever admitted for
reading. The registry therefore records that, per generation:

```text
Gen gains  local: boolean   // set-once true; never cleared
```

- Every issuing read carries `scope`: `readable-here` (eligible and
  `sessionIsLocal`, which is today's admission) or `eligible-elsewhere`
  (ARD-022 decision 1). Capture issuance (section 14) is `readable-here`.
- After an answer's transition for an ID (T1–T5), if **any** of that ID's
  reads in the answer is `readable-here`, the resulting current generation
  gets `local = true`. A generation created by `eligible-elsewhere` reads
  only starts with `local = false`. T6, T7 and a conflicting answer change
  nothing. `scope` is not compared by I3 and never decides a transition.
- `resolve(handle)` and the release block's view of the request's
  generation expose `local`.
- I6 (new): `local` is monotone per generation, and no transition copies it
  from one generation to another.
- Vectors to add:
  - V44: an `eligible-elsewhere` read creates G0 with `local = false`, and a
    later `readable-here` read with the same fingerprint (T2) sets it to
    true.
  - V45: on a `local` G0, an `eligible-elsewhere` read of a replacement
    (T4) creates G1 with `local = false`; G0 stays true.
  - V46: T6, T7 and a conflict leave `local` unchanged.
  - V47 (parity, unchanged generation only): X has a `local` G0, leaves
    the serving directory and returns, with no replacement observed. Every
    outcome for G0's handle equals what the same sequence gives when the
    away reads are refused. Parity is not claimed beyond this: with a
    replacement, the away read may now be the one that gives T4.
  - V48 (replacement precedence, A→B→A, V42's shape): G0 = (100, A) is
    `local`. An `eligible-elsewhere` read of (200, B) gives T4 and G1 with
    `local = false`. A later read of (100, A) gives T4 and G2, whose `local`
    is set only if that read is `readable-here`. It is never copied from
    G0, although the fingerprints are equal. Requests then answer:
    - G0's handle: `changed` when X is `readable-here`, today's journal
      rule when X is `eligible-elsewhere`;
    - G1's handle: `changed` (ARS-025 step 4c), never
      `history-unavailable`, in either scope.
  - V49 (concurrent capture): a capture issuance (section 14) for X
    completes between a request's `issueAnswer` and its final release, once
    setting `local` on the request's generation and once superseding it by
    T4. The final release observes each completed change. A capture that
    completes after that turn changes only later requests.
- **Read point.** `local` and supersession of the request's generation are
  read in the answer's final synchronous release turn (the generation
  guard's own turn, ARS-025 section 12), never from a value taken earlier
  in the request.
- **Interface (additions to section 13).**

  ```ts
  type ReadScope = "readable-here" | "eligible-elsewhere"
  type ScopedRead = AdmittedRead & Readonly<{ scope: ReadScope }>

  interface SessionRegistry {
    /** issueAnswer, with each read's scope. Same I3b, T1–T7 and AnswerOutcome; additionally sets `local` as above. */
    issueScopedAnswer(input: Readonly<{
      reads: readonly ScopedRead[]
      hPost: number
      marksSince: (id: string, baseline: Readonly<{ fp: Uint8Array; keyId: Uint8Array; hw: number }>, hPre: number) => MarksProbe
    }>): AnswerOutcome
  }
  // Generation (section 2) gains `local: boolean`, so Reference.generations[g].local is readable through resolve(handle).
  ```

  - `issueAnswer(input)` is `issueScopedAnswer` with every read
    `readable-here`. It stays for callers whose reads are readable here by
    construction (capture, section 14).
  - **Who passes which scope.** The rail and select owners pass
    `readable-here` only when `sessionIsLocal(record)` returned true for the
    record they read, before the placement snapshot, and that snapshot
    admitted the row. Otherwise they pass `eligible-elsewhere`.
    `sessionIsLocal` compares project and workspace before it resolves any
    path (`src/plugin.ts:518–522`), so a row of another project causes no
    file-system read. The scope never changes which rows are listed, their
    order or their group. The Timeline, entry and statistics owners pass
    their three-way verdict (ARD-022 decision 1). No caller derives a
    scope from anything else, and no caller passes `readable-here` for a
    record it did not just check.
  - **Nothing outside the owner carries scope.** `Handle64` stays 32
    random bytes minted as today. `scope` and `local` never enter a handle,
    a continuation, an Action handle, a wire body, a log line or an error.
    A handle therefore grants nothing by itself: reading needs the owner's
    `local` for that generation, or a fresh `readable-here` verdict.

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
    baseline is null. On a five-object Store the probe is indexed by
    ledger position only; on a six-object Store it is indexed by Session
    (L6, ADR-017). The result is the same either way;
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

Rows are evaluated in order: T7, T1, T6, T2, T4, T3. `lookup = mismatch`
for the ID (section 8) is handled first. T6 comes **before** T2 (concern
`702f6c94`): otherwise an answer that began before G was observed could
receive G's handle for a read of an earlier, equal-fingerprint lifetime,
and a capture could bind its row to G.
- Clause (c) applies only to a non-separable G. When G is separable, every
  earlier generation has a known, comparable and different fingerprint, so
  a read equal to G can only be G's lifetime, and T2 stands.
- Clause (c) does not apply to G0: there is no earlier generation.
- Cost: an answer that overlaps a real detected change of a non-separable
  Session is unavailable once, and its retry takes a new `startObs`.
- An observation that passes T6 either has `startObs ≥ G.obs`, or read a
  fingerprint that only G has (G separable). Either way its
  intervening-mark probe concerns the generation it is issued for. When
  its `hPre` is not above `G.cmpHw`, the probe's range is empty and gives
  `clear`.

| # | Condition | Effect | Handle returned |
| --- | --- | --- | --- |
| T7 | `lookup = mismatch`: the stored creation time is non-null and differs from the native one | none: the native record is stale against the snapshot | as T6 |
| T1 | `gens[id]` absent | append G0 = {created, fp: cur, keyId, issuedHw: hPre, obs: startObs, lastObs: startObs, baseline: (cur, keyId, hPre) when `cur` is known, openHw: null} | new |
| T6 | Any of: (a) `rel ≠ same` and `startObs < G.obs` (the answer began before G was created; `0e731254`); (b) `rel = changed` and `startObs < G.lastObs` (a newer answer confirmed G; V21b); (c) `rel = same`, `G.g ≥ 1`, `startObs < G.obs` and G is **not separable** (section 7.1): the read began before the change that created G was observed, and its fingerprint cannot tell G from an earlier generation (`702f6c94`, V42) | none: this answer's observation is stale | none. For the answer's own Session or a list row, the **whole answer is unavailable**, as for ADR-011's "older than native" rule, and a retry takes a new `startObs`. For a cross-Session control target (section 9), only that control is withheld |
| T2 | `rel = same` | `G.lastObs := max(G.lastObs, startObs)` | `G.handle` |
| T4 | `rel = changed` | `G.closeHw := hPre`; append G′ = {g+1, created, fp: cur, keyId, issuedHw: hPre, obs: startObs, lastObs: startObs, baseline: (cur, keyId, hPre) when `cur` is known, openHw: hPost} | new |
| T3 | `rel = unverified` | `G.lastObs := max(G.lastObs, startObs)`. If G's baseline is null, `cur` is known and `startObs > G.lastObs` (before the update), the baseline is set once to (cur, keyId, hPre). `fp` and `issuedHw` never change, so a T3 never attributes retroactively (I2) | `G.handle` |
| T5 | — | **Withdrawn** (BR owner, Q1: no bare-ID provisional control). The number is kept so the other numbers stay stable | — |

Capture (ADR-014 rule 3.1) calls `issue` for the author, using the same
admitted row and fingerprint. The witness binding of that write is
`{ id, g }` of the returned generation **only on T1, T2 or T4**. On T3,
T6 or T7 the row is **unbound**, so O3 shows it at most qualified and
never inherits G by ID (`1e95c2f4`). It replaces ADR-014's per-row tags.
Section 14 gives the exact capture sequence. It covers the shared
registry instance, which writes issue, the order of the steps, the finish
binding taken from its start, tracking off and failures.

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

**Refused replacement (O3).** O3 serves a reference only when X is not
admitted now. Suppose the request's own completed admission read of X
returned a record with `id = X` but a `time.created` different from
`G.created`. That record is a detected replacement of X that the registry
never sees, because issuance takes only admitted reads; so no T4 closes G
and H stays current. Under H, every **unbound** row is then **excluded**,
because nothing particular to G's lifetime places it there, and a bound row
keeps the rule above. This is BR-013's separation on a detected change of
an input ("never redirect, never combine"). It uses only the record the
route already read. It needs no fingerprint, so it applies whatever the
tracking state.
- When that record has the same `time.created`, or there is no record (a
  positive absence, a transient failure or an incomplete read), the rule
  above is unchanged.
- A replacement with both inputs unchanged stays undetectable (ADR-014 L1).
- This applies to **every** O3 entry: the first page, a continuation and a
  retained fallback. The route therefore passes the creation time of X's
  refused record, or the fact that there is none, to every O3 page,
  separately from the first page's family input.

**Instances with K off** (user decision `7a815ba3` on question
`7b46c5bd`, for `964e9505`: option A). ADR-014 section 1 decides K once
per instance, when the reader binding settles. The tracking presentation
that O3 reads is that same decision (ARS-025 section 12.3).

In an instance with K off:
- capture makes no registry call (section 14.6), so no witness row is
  bound;
- every `cur` is null, so no generation has a fingerprint, and no mark is
  contrary (F1);
- W(G) therefore has only its live bounds, `lo = openHw` for g ≥ 1 and
  `up = closeHw`, as in ADR-014 L9.

The O3 rule for rows is then:
- **An unbound witnessed row inside W(G) is shown qualified**, with
  `attribution: null` (`tracking: false`). It is never attributed and
  never authority for a new tie.
- **A row outside W(G) is excluded.**
- **The refused-replacement rule above still applies.** When the
  request's own refused record of X has a different `time.created`, every
  unbound row is excluded. In an instance with K off that leaves no row,
  so the answer is unavailable.
- **The V17b exclusion** (an unbound row under a null `fp`) **applies only
  in an instance with K on.** It is unchanged there, including for a row
  captured before the reader binding settled.

Showing these rows takes no capture read, no new access and no new
retention. The witness already holds them. The registry does not change.
Family links in an instance with K off follow section 7.4, "Instances
with K off".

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

**Scope of the downgrade: author marks only** (question `0ac746f9`;
critic ruling in session `ses_d772a4144ffe4sbhpKSTjQ9VC1`).
- The downgrade replaces only ADR-014 section 4's condition. That table
  classifies **author** marks: an item's own direct or copied author mark
  against the Session it is attributed to (ARS-023 B9 U1, and this
  specification's section 9 rule 2).
- It does **not** replace ADR-014 section 7's condition on
  `recipientLifetime` (ARS-023 B9 U3), which classifies a
  **reported-child** mark. ADR-014 section 7's equal-tag veto is explicit
  and prevails **regardless of the finish's `seq`**. The capture read is
  asynchronous and the write follows it (ADR-014 rule 3.2, "Timing"), so a
  delayed observation of an earlier generation can commit after `openHw`:
  a finish `seq` after `openHw` does not prove that the finish read c's
  current generation. This adds no permission and widens nothing:
  matched still needs every other section 7 condition. Author-mark
  evidence is not reported-child evidence.
- In registry terms, section 7's "equal-tag live generations" means that
  the child's current generation G has g ≥ 1 and `sep(G)` does not hold:
  some earlier generation's tag is equal to G's or cannot be shown to
  differ, so a delayed observation of it could have written a mark equal
  to G's.
  Then `recipientLifetime` is **never matched, at any position**: a
  comparable equal mark is unestablished, before and after `openHw`, and
  a comparable unequal mark is different. When g = 0 or `sep(G)` holds,
  ADR-014 section 7's other conditions decide as written.
- **Coherent issuance** (ARS-023 D27 R7). c's `cur` and generation come
  from the issuance in **this answer** that admitted c into E(X) and gave
  its `FamilyMember` handle. A cached reference, or another read with the
  same ID, generation or handle, never stands in for it and never gives
  matched.
- `recipientLifetime` has one consumer: the owner instance's fresh
  retained Timeline read (ADR-014 section 7, "Consumer"). O2 windows and
  O3 never classify a reported-child mark and never yield a recipient.
- The positional downgrade for **author** marks is unchanged: it stays
  the rule of ADR-014 section 4's two "Comparable and equal" rows, as
  above.

An unestablished history (ADR-014 section 4) stops **equal** from meaning
matched on fresh routes too: an item whose own mark is comparable and
equal is unestablished, never matched (V16). A comparable **unequal** mark
stays **different** whatever the history (concern `3eb1c94e`). A mismatch
does not depend on the history: the history only decides whether equal
can mean matched. This is ADR-014's "Comparable and unequal is different
whatever the history" and `classifyAttribution` in
`src/session-fingerprint.ts` (`46e055e`). Neither class gives a
cross-Session control: a control needs matched (section 9, rule 2). A
same-Session link (rule 1) is refused for **different** and allowed for an
eligible **unestablished** record, equal or unmarked (V26; concern
`017336b1`).

A recurrence in history [A, B, A] with current A gives unestablished, as
today. A delayed finish matched exactly to its start takes the start's
class, so it is qualified in that case (V5). The record itself is always
kept under its Action.

### 7.4 O3 witness family links: the lifetime rule

This section is the authority for which witness family links (ADR-005
section B; ARS-025 section 4.2) an O3 first page may send under a
reference H → (X, g). The rules below apply in an instance with K on. An
instance with K off uses only "Instances with K off" at the end of this
section.

The rule follows the settled O3 exception: a link needs no fresh
placement admission of either Session (BR-013; DS-004 "A move alone is
not replacement"; ADR-011's route table, witness row), so a moved parent
and a moved child, or both, keep their links. In place of admission, each
end of the link needs evidence particular to its own lifetime:
- X's end comes from the request's own admission read;
- the target's end comes from the target's own capture binding.

A Session ID alone, a title, a retained substitute or the order of
creation times is never that evidence.

**When links are considered.** All of these must hold, otherwise there are
no links in either direction:
1. The request is an ordinary first O3 page (ARS-025 section 4.2).
2. H is current (`registry.current(H)`). A superseded reference gets no
   links.
3. The request's own completed admission read of X, the one that refused
   X, returned a record with `id = X` and `time.created = G.created`. That
   shows X's ID still names G's lifetime, up to ADR-014 L1. With a
   positive absence, a transient failure or an incomplete read there is
   no such record, so there are no links. A record with another creation
   time is a refused replacement, and its parent or children are never
   G's.
4. X has at least one row shown under H (section 7.2).
5. **No contrary evidence after G was issued.** W(G) has no upper bound
   from a contrary mark: `upM` is none (section 7.1). Such a mark is a
   direct author mark of X under `G.keyId` with `fp ≠ G.fp` and
   `seq > G.issuedHw`, for example one written by a peer instance that
   admitted a same-time replacement of X. It independently establishes
   that X's ID was occupied by another lifetime after G was issued, even
   though H stays current here and X's record has the same creation time.
   - Historical rows inside W(G), the ones before that mark, are still
     shown under H by section 7.2. Only the family links are withheld.
   - The marks are the ones the owner already reads for W(G) in the same
     snapshot, so this adds no access.
   - With `G.fp` null no mark is contrary (F1), so this condition cannot
     detect anything there. That is ADR-014 L1.

"H is current" plus "some row is shown" is never by itself evidence of
continuity: conditions 3 and 5 are the conflict checks for X's end, and the
target needs the same checks for its own end (below).

**A link to target T** (the parent named by that record's `parentID`, or a
child) needs all of these:
- **Native family evidence**, read in this request within the existing
  `FAMILY_READ_BOUND`, as today's witness family reads: T's own native
  record with `id = T`, not a fork, and either:
  - for the parent: T is the `parentID` of X's record from condition 3,
    and X's record is not a fork;
  - for a child: T's record names X as its `parentID`.
- **T's lifetime evidence, pinned before any await.** In the synchronous
  step before the first native family read of the request, the owner
  takes each candidate T's witness bindings. For the generation `gT` that
  is current at that moment, it pins `HT = registry.handleOf({ id: T, g:
  gT })` (section 13). A candidate with no current bound generation then
  has no pin and gets no link.
  - After the reads, only the pinned `HT` can be linked. The owner never
    selects again, so a generation that became current during the awaits
    is never taken, even with the same creation time.
  - All of these must hold for the pinned `HT`:
    - `HT` is still current;
    - its generation's `created` equals T's record's `time.created` from
      this request;
    - at least one row bound to `{ T, gT }` is shown under `HT` (section
      7.2);
    - **no contrary evidence after it was issued:** W(GT) has no `upM`,
      as condition 5 requires for X's end. Otherwise there is no link to
      T, and T's own historical rows are unaffected.

  If T has rows bound to more than one generation, only the one pinned
  as current can qualify.
- **The link sent is `{ handle: HT, title: null }`.**
  - No admission read, no `isLocal`, no placement snapshot, no
    `observe()` and no issuance is made for T.
  - A target with no bound row gets no link, for example one seen only
    on T3 or before the reader binding settled.
- **At the release**, both H and the pinned `HT` must still be current,
  in the same synchronous block that builds the body (ARS-025 section
  12.9). A link whose generation was superseded meanwhile is dropped,
  never replaced by the new generation.

**What this does not use.**
- **Creation order.** No inequality between creation times; the tests are
  equality only, as in the registry's own T4 rule (section 5) and as V35
  binds a child shape to its parent's time.
- **Bare-ID lookup.** No lookup of a generation by ID. `handleOf` takes a
  binding that the target's own admitted capture recorded.
- **New access or retention.** No new access: the only native reads are
  the family reads that exist today. Nothing new is retained: bindings
  are already witness memory (I5).

**Limits** (best effort, never a guessed join):
- **L1** for X or T: a replacement with both inputs unchanged.
- A parent whose ID was taken by another lifetime with a consistent
  record before this instance witnessed it is linked to that lifetime.
  That is the same native-naming limit as ADR-014's family membership row
  for the retained family, and it is not widened here.

**Instances with K off** (user decision `7a815ba3`, option A). No target
has a capture binding, so the target's lifetime evidence above does not
exist. A link is sent only to a target that is **independently and freshly
admitted in the same answer**:
- **Conditions 1–5 above still hold**, including X's record with an equal
  `time.created`. A refused replacement, an absence or a superseded H
  therefore gives no links. Condition 5 is checked, but with every `fp`
  null it can find no contrary mark (F1), so a same-time replacement stays
  ADR-014 L1.
- **The native family evidence above still holds**: the target's record
  has `id = T` and is not a fork, and it is the parent named by X's
  record, or a child naming X.
- **The target is admitted** by the route's existing admission path for
  the family in this answer.
  - **Pinned before its await.** `observe()` is taken immediately before
    each target's `get` (I3a), so the read's lifetime is pinned by its own
    observation, and T6 refuses a stale one.
  - **The placement snapshot covers only genuine targets**: candidates
    whose record passed the native family evidence above. Witness Sessions
    that are neither the named parent nor a child naming X are not placed.
    The reads stay within `FAMILY_READ_BOUND`.
  - The target's `AdmittedRead` is issued in the answer's one
    `issueAnswer`, and the outcome must be `issued` T1–T4.
- **No link** in each of these cases, and in none of them does the route
  make a binding lookup, a lookup by ID or a retry:
  - **Read failed:** the target's own `get` failed, or returned another
    ID or a fork. No link to it.
  - **Refused:** the snapshot was available, but it did not admit the
    target. This covers a moved target and one outside scope. No link to
    it, and other targets are unaffected.
  - **Placement unavailable:** the snapshot itself was unavailable
    (reader unbound, latched, or its read refused). No link to any target
    of that snapshot. This is not ADR-011's "unplaced" owner (one with no
    workspace), and the admission rule is unchanged.
    That is an optional failure of the links only: X's rows and the O3
    page are unaffected.
  - **Stale:** the outcome is T6 or T7.
  - So a **moved target stays unlinked**.
- **The target has at least one row shown** under its issued reference,
  by section 7.2.
- **The release guard above** applies: H and the target's handle must be
  current in the release block.

This is the route's existing read authority under ADR-011, within the
existing family read bound. It needs no capture read, no new permission
and no retention, and its handles live only for this lifetime, as every
issued handle does.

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
- **Owner lifetime first** (G1). The block starts with the answer's
  registry signal check (`signal.throwIfAborted()`, as
  `src/session-catalog.ts:152–157` does after each `await`). An aborted
  answer is **abandoned**: it releases and stores nothing. It is not a
  loss, a changed read, an interruption or an unavailable answer. The
  route's existing abort handling applies; its exact reply is not
  restated here [unverified].
- **Caller X.** `authorContext` (N1) records the handle `hX` that N_X's
  `issue` returned (generation `gX`). Release requires `current(hX)`: `hX`
  is known in the answer's registry and its generation is still X's last.
  Otherwise X was superseded after N_X and before L_f or the release.
  That is an **established loss** (ARS-023 B8 precedence 1): the journal
  rule applies and the chain ends.
- **Recipient c: no stale fallback** (`046d8226`). The binding records
  c's handle (generation `gc`). Release requires `current` for that handle
  and for the handle of every family note in the answer.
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

*Coverage confirmed for `95b6b3c`* (reviewer `9e4e47f1`).
`releaseDispatchPage` (`src/dispatch-release.ts:34–49` at `95b6b3c`)
checks every non-null handle on this page's items, and every non-null
handle of the family read on a `family-links` chain. That covers the
recipients of consumed starts without the stored digests:
- a binding is made only from a family member with a non-null handle
  (`src/dispatch-recipient.ts:247–253` at `95b6b3c`), so every recipient
  bound in this answer, for a consumed or a new start, is a member of F;
- F is the whole family, one unpaged read within the Family A limit
  (ADR-013 rule 6). Over the limit the chain is `no-family-links`, with no
  binding or note to check;
- a consumed recipient that is no longer in F, or whose member handle
  differs from the stored one, changes C_bind, so the module returns
  `changed` (row 2) before the stop is consulted.

Two conditions on the integration:
- `callerCurrent` and `handleCurrent` are `current(hX)` and `current(h)` on
  the answer's own registry (I3);
- each `FamilyMember.handle` is the handle this answer's own `issue`
  returned for that child, never a cached one.

*Order.* The owner runs the checks in the **same synchronous release
block**, directly after `readDispatchPage` returns and before anything is
sent or stored. It maps the module's status to exactly one treatment,
first match wins:

| # | Condition | Later page | First page |
| --- | --- | --- | --- |
| 1 | The module returns `lost`, **or** X's generation `gX` is superseded at the release (any module status) | Established loss: the journal rule, the chain ends, and superseded content is cleared (B8 precedence 1). For X admitted in this request with a superseded handle, section 6 decides: "This view changed" (ARS-025 section 4.1, step 6) | The journal rule (B8 "First page") |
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

**Statuses the module cannot return.** `readDispatchPage` returns
`changed` only when it compares a stored position, and on a failed read
returns `interrupted` with a stored position and `unavailable` without one
(`src/dispatch-recipient.ts:303–310` at `41f7a62`). So a first page never
gets `changed` or `interrupted`, and a later page never gets
`unavailable`. If one arrives anyway, it is a contract violation. The
release then fails closed, after row 1 and without consulting the stop:

| Status | Page | Treatment |
| --- | --- | --- |
| `changed` or `interrupted` | First | The plain unavailable body (row 4's first-page treatment), nothing stored |
| `unavailable` | Later | Interrupted (row 3), nothing stored |

Tests check both that the module cannot produce these and that the
release maps them as above. `95b6b3c` passes them through unchanged
(`if (answer.status !== "page") return answer`), so the integration adds
this mapping.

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
   - r is independently eligible in this answer's own journal read;
   - `cur(t)` is known, and r's **own direct author mark** (the question
     record's author, or the task report's actor) is comparable and equal
     to `cur(t)`. A copied mark never counts (concern `3eb1c94e`);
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
- r's `seq`, r's eligibility in this answer's own read, and r's author
  mark with its kind (`direct`, `copied`, `plan`, `focus` or none) and
  its `fp` and `keyId`. Only `direct` can release a control;
- t's history M(t) and the registry state for t.

## 10. Executable test vectors

**Input consistency** (concern `3eb1c94e`). Every vector that is cited as
proof uses consistent inputs:
- a fingerprint label names one `(id, slug, created)` tuple, so one label
  never appears with two different `created` values;
- `lookup = mismatch` or `absent` means `cur` = null;
- a row or mark written by an answer has `seq > hPre` of that answer's
  observation;
- marks and records are immutable. A changed mark is a new mark with a new
  `seq`, and a check reads the same M(t) that holds it;
- a control's r is a record of this answer's own read, with its
  eligibility and mark kind given.

An input that breaks one of these on purpose is a **synthetic robustness**
case. It is marked as such in the model and is never cited as proof of a
requirement. V12 and V25 variant (ii) are of that kind.

A pure model, with no I/O (`issue`, `resolve`, `window`, `classify`,
`releaseCheck`), must pass V1–V43 before any further prose revision of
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
| V16 unestablished history | Duplicate `seq` across two keys. Items: one whose own mark is comparable and equal to `cur`, one whose mark is comparable and unequal | W empty: O2 and O3 show nothing for that reference. Fresh routes are served: the equal item is **unestablished**, never matched; the unequal item is **different**. Neither gives a cross-Session control. A same-Session link is allowed for the equal item if it is eligible, and refused for the unequal one |
| V17 O3 | Witness rows bound to {i,0} @3, {i,1} @4, and an unbound row @5. O3(H0) with W = (0, 6) | @3 shown, @4 excluded, @5 qualified |
| V17b unbound on T3 | G0 `fp` null. A capture whose `issue` is T3, with `hPre` 8, writes witness row w@9 with its own direct mark X | w is unbound, and G0's `fp` is null, so w is **excluded** under O3(H0): it cannot inherit G0 by ID. X is not contrary (F1) |
| V18 restart | Any handle after the abort signal | Unknown on every route |
| V19 caller X superseded before release | N_X gives `gX` = 0. Another answer runs `iss` for X → T4. Then the release | Established loss: journal rule, chain ends |
| V20 recipient superseded before release: no stale fallback | `gc` = 0 bound, then c gets T4 before the release | The answer is not released. There is no link and no family note naming generation 0. First page: unavailable and retried. Later page: Interrupted (ADR-013 rule 6). The retry issues generation 1 |
| V21 out-of-order answers | G0 (created 100). Answer P takes startObs 7 and reads 100; answer Q takes startObs 8 and reads 200. Q completes first (T4 → G1, obs 8), then P, with `hPre` equal for both | P gives T6: P unavailable and no G2. A new answer that reads 100 again (startObs 9) gives T4 → G2 (the real A→B→A) |
| V21b a newer confirmation wins | G0 (100, A, `obs` 1). P takes startObs 7 and reads (200, B). Q takes startObs 8, reads (100, A) and completes: T2, `lastObs` 8. Then P completes | `changed`, but 7 < `lastObs` 8, so T6: P unavailable and G0 still current (`0e731254`) |
| V21c stale unverified after T4 | G0 (100, A). Q takes startObs 8 and reads (100, B): T4 → G1, `obs` 8. P takes startObs 7, reads (100, null) and completes | `unverified`, but 7 < G1.obs 8, so T6: P unavailable. G1's handle is never served with P's stale record |
| V22 question link, first sight | t never issued before. t admitted with created 300, `cur` = Q. r has direct mark Q @12. History [Q@12] | T1 creates G0 for t. Control released with G0's handle |
| V23 question link without support | As V22, but each of: r unmarked; r's only mark copied; r not eligible in this answer's own read; K off; `cur` = null | The model's decision is **withheld** in every case, computed from these inputs, not asserted as a constant. The rendering (the link object omitted, `question` = `null`, the copied choice label withheld with it, the answer's own text and reason unchanged) is a route obligation, proved by the route tests of Confirmation, not by the pure model |
| V24 question link with a conflict | t history [Q@3, P@8], `cur` = Q, r = Q@3 | Conflict, so withheld. And r = P@8 with `cur` = Q gives different: withheld |
| V25 reporter after a real replacement, fresh versus O2 | G0 = `iss(300,P,10)`, with P@10. The Plan answer admits t: `iss(400,R,20,22)` → T4: G0 `closeHw` 20; G1 `openHw` 22, separable. Report r = R@18 | **Fresh** (the control): no downgrade, r matched, control = G1's handle. **O2(H1):** `loM` 10, `lo` none, r inside and attributed. Variant (i): G0 = `iss(300,null,10)`, so not separable. Fresh: r is unestablished and the control withheld. O2(H1): `lo` 22 is the only failed bound, so r is qualified if its `basis` is explicit, and otherwise excluded. Variant (ii), synthetic model input only: an earlier generation with fp R (generations R, X, R with created 400, 500, 400) gives the same as (i). This is not a claim that the host can produce that sequence |
| V26 same-Session link | r is an eligible record in the viewed Session's own journal read, and its class against the viewed `cur` is not different | `session: null` with the sealed entry. With the same ID but r **different** (an earlier lifetime's record): no same-Session link |
| V27 no inherited control | The viewer's Plan body is served without fresh admission. Reporter t is admitted fresh in the same answer. r at seq 12 carries Q, the same mark that M(t) holds at seq 12, in both answers | Each answer decides t's control by section 9, rule 2, on its own admission: the second answer, with t admitted again, is released again on its own decision; with t not admitted in the second answer, it is withheld although the first released. An earlier answer's control is never reused. The viewer's W(G) is unaffected. An r whose mark differs from M(t)'s mark at the same `seq` is invalid input |
| V27b final supersession guard | As V22, but another answer gives t T4 between this answer's `issue` and its release | Control withheld |
| V28 F2 private positive mismatch | Native created 100. The snapshot row has the same ID, project and directory, an update time at least the native one, and `time_created` 200. Placement admits it. `cur` is null: a mismatch projects no slug | `lookup = mismatch`, with no slug projected. Placement and R8 are byte-identical. T7: no registry change; the answer's own Session or list is unavailable; capture gives no mark and an unbound witness row. Stored time NULL: absence (`cur` = null). Child shape: parent time differs gives absence (no mark); the child's own non-null different time gives `mismatch` (no mark) |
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
| V37 owner lifetime (G1) | Registry R1 issues H0 for X (created 100, A); an answer records `hX` = H0. R1's signal aborts. A new registry R2 issues X (created 555, Z): g 0, a new handle. The in-flight answer reaches its release | **Abandoned**: nothing released or stored. Never `ok`, and not an established loss. `current(H0)` is false in R1 and unknown in R2. No check compares `(id, g)` across registries |
| V38 equal reads, representative | One answer reads X twice: a = (100, A, `hPre` 5), then b = (100, A, `hPre` 6) | One `issue`, from the newest, b: G0 `obs` = b's `startObs`, `issuedHw` 6. The same when b's read finishes first |
| V39 one known and one null fingerprint | a = (100, null, `hPre` 5), then b = (100, A, `hPre` 6) | One `issue`, from b: `fp` A, `issuedHw` 6, `obs` = b's `startObs`, baseline (A, 6). Reverse (a = A at 5, b = null at 6): from a, the newest known. Both null: from b, the newest. A `mismatch` read beside a `slug` read, in either order: T7 for the ID |
| V40 conflicts across every pair | (i) a = (100, A under k1), b = (100, A under k2). (ii) Three reads [null, A, B] of one ID at created 100, in all six orders. (iii) A `mismatch` read at created 100 beside a read at created 200 | Each is a conflict: the answer is unavailable and nothing is issued for any ID. Conflict outranks T7 |
| V41 statuses the module cannot return | A first page with `changed`; a first page with `interrupted`; a later page with `unavailable`; each also with a stop holding | The plain unavailable body, the plain unavailable body, Interrupted. The stop is not consulted and nothing is stored. With the caller also superseded: row 1 |
| V42 stale-equal A→B→A (`702f6c94`) | G0 = (100, A). P takes `startObs` 7 and reads (100, A). Q takes 8 and reads (200, B): T4, G1. R takes 9 and reads (100, A): T4, G2. P finishes last, `marksSince` clear. Run with `hPre` P = 5, Q and R = 5, and with P = 4, Q and R = 6 | P is **T6** by clause (c): G2 has g 2, 7 < G2's `obs` 9, and G2 is not separable (G0's fingerprint equals it). P receives no handle, its witness binding is null (an unbound row), and P's answer is unavailable. As a control target (Q→R→Q for t, r = Q@7), P's stale admission withholds the control. Separable variant: Q reads (100, B), and P, also started at 7, reads (100, B) and finishes after Q: T2, G1's handle. Check the handle and binding returned to each observation, not only the final generation |
| V43 control evidence from inputs (`3eb1c94e`) | As V22, with r ineligible in this answer's read; or r's mark copied from the record that introduced t; or r a Plan-position item carrying Q@12; or a later mark for t written as a **new** mark Q′@14 | Withheld, withheld, withheld. For Q′@14: r = Q@12 is still decided by its own unchanged mark against `cur(t)` and M(t) = [Q@12, Q′@14], and M(t) is the same list the classification reads |

**Converting the `eb6b26d` red cases.** Each `[critic]` case becomes a
required test without `test.failing` once the model follows this revision.
Each `[trace]` case is re-pinned to the result below.

| Red case | Result under this revision | Rule |
| --- | --- | --- |
| 702f6c94 (a): the stale read P after A→B→A, both `hPre` variants | T6: no handle, binding null. The P-stale control target: withheld. `lastObs` of G0–G2 unchanged | T6 (c), V42 |
| 702f6c94 (a): the probe trace | Unchanged (the probe range is empty, `clear`); T6 now decides before the probe matters | 5 |
| 702f6c94 (b): every pair and triple of missing, A and B | Every list holding both A and B: unavailable (12 of 12 triples). Missing with A only: T1 with `fp` A; with B only: T1 with `fp` B; all missing: T1 with `fp` null. `unspecified` never occurs | I3b, V39, V40 |
| 702f6c94 (c): absent, slug A and mismatch, every ordered pair | Any pair with a mismatch: T7, no generation, in both orders. Absent with slug A: T1 with `fp` A. A mismatch with non-null `cur`: rejected as invalid input | I3b, V39 |
| 3eb1c94e (a): V16 with an unequal mark | Unchanged: equal is unestablished, unequal is **different**, unmarked is unestablished. The same-Session link is withheld for the unequal record only | 7.3, V16 |
| 3eb1c94e (b): ineligible r; Plan-position mark | Control withheld for both. The model's record input gains the mark's kind | 9 rule 2, V43 |
| 3eb1c94e (c): V23, V27, V17b, V28 inputs | V23: the decision computed from the inputs; rendering is a route test. V27: consistent r, decided per answer. V17b: w@9, still excluded. V28: `cur` null, still T7 | 10, input consistency |
| 3eb1c94e (d): world oracle | The proof run uses creation-consistent fingerprints (S1 and S2 hold there). The label-only generator is kept only as a synthetic robustness case | 10, input consistency |
| 3eb1c94e (e): fixture `9e56b59` accepts U+FFFD | Owned by F2: the fixture's slug check and its expectation at `tests/placement-lookup-fixture-native.test.ts:877` move to V34 (absence) | 8 rule 4, V34 |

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
- Rule 3.1's witness binding becomes `{id, g}`, realized by section 14.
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
- A1's sealed wire (8.1–8.5, 8.7–8.9) is withdrawn.

**ADR-013.**
- Note identity and X's loss rule use the generation's handle, not
  optional tags.
- Rule K4: established loss first (corrected there).
- Rule 8's server part is this registry; the Session-handle wire is
  unchanged.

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
  restart. There is no cap.
  - **Measured: 678–679 bytes of JavaScript heap per generation**
    (reviewer assessment `7a9c33bb`, at `31ab45d`). Four double-GC heap
    deltas from runs of 100,000 unique T1 issuances were 67,822,023 to
    67,872,979 bytes. The runs used a separate real registry warmed with
    5,000 issuances, 30-character IDs, 32- and 8-byte evidence, a
    synthetic zero high-water mark and the random mint.
  - So 100,000 lifetimes hold about 68 MB, and 2,000 lifetimes (the
    former `HANDLE_BOUND`) about 1.4 MB.
  - The earlier figure of about 0.5 KB was an estimate. The measurement is
    about a third higher and still grows per lifetime, never per visit.
    It is a sizing correction, not a failed limit (concern `6ae3ee91`),
    and it does not meet the Reconsider condition for memory. No cap
    follows from it.
  - Only T1 was measured. A T4 generation adds no ID entry and is
    expected to cost no more; that is not measured.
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
- **L6. Continuity-check cost grows with ledger activity since the
  baseline.**
  - **What runs.** A continuity check calls `marksSince` (section 3) when
    the creation time is equal, the baseline is known and the current
    fingerprint is not different. That is every ordinary T2. The probe
    reads `session_lifetime_mark` over `(cmpHw, hPre]`
    (`src/roots-source-bridge.ts:123–124`, `:167`). `cmpHw` is set once
    per generation (`src/session-registry.ts:176–181`), so the range only
    grows while that generation lasts.
  - **What it scans today.** The table's only index is its primary key
    `(subject, subject_id, role)`. The probe therefore walks every
    ledger-subject mark in the range, of every Session and every role,
    and filters Session, role and kind row by row. `EXPLAIN QUERY PLAN`
    on the product's SQLite 3.53.4 (assessment `5545a993`) reports
    `SEARCH session_lifetime_mark USING INDEX
    sqlite_autoindex_session_lifetime_mark_1 (subject=? AND subject_id>?
    AND subject_id<?)`.
  - **Who pays.**
    - Capture issues only for an observation that issues (sections 14.2
      and 14.5). A finish takes its binding from its start and issues
      nothing, so `7a9c33bb` had 1,020 issuances for 2,040 bound rows.
    - Every answer issues for each Session it names (section 6). A warm
      family Timeline can name 2,001 (concern `26e5ac6d`).
  - **How it grows.** One probe costs time linear in the mark rows of its
    window. The baseline is fixed per generation and starts again at a
    replacement (T4). The cumulative cost grows quadratically only for
    repeated probing of one stable generation while marks keep being
    written, for example one long-lived author captured again and again.
  - **Measured, short history** (`7a9c33bb`, concern `6ae3ee91`). With
    one author issued 1,020 times in serial paired hooks, the median
    `issueAnswer` rose from 0.354 ms (pairs 21–120) to 1.388 ms (pairs
    521–1020) on one host build, and from 0.265 ms to 1.332 ms on the
    other. These are `issueAnswer` medians, not probe latencies.
  - **Measured, product path** (assessment `5545a993`, concern
    `99416605`, at `31ab45d`, stock 2.6.1 `25c545e4`). Isolated host, real
    gated core, a native-created roots page, synthetic ledgers with the
    capture path's role mix. Nearest-rank p50 over 110 samples, in ms:

    | Marks, writers | Probe alone | Capture start components | Roots page, 50 Sessions |
    | --- | --- | --- | --- |
    | 10,000, one | 5.652 | 6.359 | 110.710 |
    | 10,000, 21 | 2.125 | 3.763 | 112.676 |
    | 100,000, one | 50.708 | 65.379 | 1,244.418 |
    | 100,000, 21 | 25.489 | 31.252 | 1,209.648 |

    At 100,000 marks the synchronous `issueAnswer` took 1,236 and
    1,201 ms of the page. The p95, p99 and maximum are in `5545a993`.
  - **Measured, remedy feasibility** (evaluator `4eb11f2c`, at
    `94aade3`). Ordered probe, `directHistory` and fingerprint
    evaluation on the actual adapter and owned read, descriptive
    medians:
    - 50 requests at 100,000 marks: 347.6–433.3 ms on the primary key;
      26.8–27.4 ms with the partial index of ADR-017.
    - A warm 2,001-request family at 100,000 marks: an estimated
      14–17 s on the primary key; 54.4–66.1 ms with the index.

    A tested batched statement still took 6.4–6.7 s for 2,001 requests
    and is rejected (ADR-017).
  - **Remedy (proposed; on qualification branches only, not integrated): [ADR-017](../decisions/adr-017-partial-direct-author-mark-index.md).**
    On a six-object Store the probe walks only its own Session's direct
    author marks, with the same rows, order and verdicts. A five-object
    Store keeps today's path and cost.
  - **Remaining limit: a hot author.** A probe still costs time linear in
    its **own** Session's direct author marks since the baseline. For a
    Session that wrote all marks itself, one full-range probe at 100,000
    marks took 54.800 ms without the index and 58.403 ms with it
    (`4eb11f2c`; the ranges overlap). The index does not improve this.
    Reviewer assessment `9df585b1` (synthetic owners, `94aade3` against
    `5dce886`) confirmed it: the hot author's full-range probe was
    73.8 ms p50 before and 63.5 ms after, with a higher p99 (concern
    `7e3fa142`). The hot author's capture start (76.8 → 70.5 ms p50) and
    the one-writer one (28.8 → 30.9 ms p50) did not fall. Some hot-author
    statistics and entry tails, and the one-writer capture start tail,
    were worse. Whether this is acceptable for activation is the
    requirements owner's decision.
  - **Measured with the index on synthetic owners** (`9df585b1`, metrics
    `2c57a4ce`). At 100,000 marks the 50-Session roots page fell from
    528.8–698.3 to 28.9–64.9 ms p50, and the warm 2,001-Session Timeline
    from 20.6–22.9 s to 148–262 ms p50. The capture write stayed under
    1 ms p50, and the index took 465–471 pages. The conditions and
    limits are in ADR-017, Confirmation, "Recorded results".
  - **Not measured.** Histories beyond 100,000 marks, contention, real
    host dispatch, HTTP routes and a real host's native database.
  - **No scan cutoff.** A bound that answered `unknown` or `clear` past
    some size would withhold or wrongly confirm by history size alone. X2
    rules that out, and section 3 gives `unknown` only for a read failure
    or a malformed qualifying mark.

## 13. Production interface (stable)

Implementation builds against this interface. Integration stays held
(Confirmation). Its names follow the
executed model (`tests/ars024/model.ts` at `c698c11`), so the vectors port
directly. It fixes the shapes and duties at the boundary; private helpers
are free.

**Ownership.**
- One new owner module, `src/session-registry.ts`, replaces
  `createSessionHandles` (`src/session-catalog.ts:71–96`) for Session
  handles. Entry handles and Action handles are unchanged.
- The registry is the only writer of generations. Routes, the dispatch
  release and O2/O3 read it only through the operations below.
- Fingerprints are computed only by `computeSessionFingerprint`
  (`src/session-fingerprint.ts`, `46e055e`), through `captureFingerprint`.

**Registry.**

```ts
type Handle64 = string            // 64 lowercase hex characters, 32 random bytes
type Evidence = Readonly<{ fp: Uint8Array /* 32 bytes */; keyId: Uint8Array /* 8 bytes */ }> | null
type Observation = Readonly<{ startObs: number; hPre: number }>  // only from observe()
type LookupState = "slug" | "absent" | "mismatch"                // section 8
type MarksProbe = "contrary" | "clear" | "unknown"               // section 3

type AdmittedRead = Readonly<{
  id: string
  created: number               // native time.created, a safe non-negative integer
  cur: Evidence                 // captureFingerprint for this read
  lookup: LookupState
  observation: Observation      // the pair taken immediately before this read (I3a)
}>

type IssueOutcome =
  | Readonly<{ kind: "issued"; transition: "T1" | "T2" | "T3" | "T4"; handle: Handle64; g: number;
               superseded?: Readonly<{ handle: Handle64; g: number }> }>
  | Readonly<{ kind: "stale"; transition: "T6" | "T7" }>

type AnswerOutcome =
  | Readonly<{ kind: "issued"; byId: ReadonlyMap<string, IssueOutcome> }>
  | Readonly<{ kind: "unavailable"; reason: "native-records-conflict" }>   // I3b
  | Readonly<{ kind: "aborted" }>                                          // I3

/** A read-only copy. `Generation` is the section 2 record. */
type Reference = Readonly<{ id: string; g: number; state: "current" | "superseded";
                            generations: readonly Generation[] }>

interface SessionRegistry {
  /** The owner lifetime (I3). */
  readonly signal: AbortSignal
  live(): boolean
  /** Synchronous: startObs := nextObs++ and hPre := ledgerBoundary(), with no await between (I3a). Throws when aborted. */
  observe(): Observation
  /**
   * One call per answer, after hPost is read (section 3). Applies I3b, then T1–T7 per ID (section 5).
   * marksSince is a synchronous read in the answer's Store snapshot; it is called only when the baseline is known.
   */
  issueAnswer(input: Readonly<{
    reads: readonly AdmittedRead[]
    hPost: number
    marksSince: (id: string, baseline: Readonly<{ fp: Uint8Array; keyId: Uint8Array; hw: number }>, hPre: number) => MarksProbe
  }>): AnswerOutcome
  /**
   * Section 7.4 only. The handle of exactly generation g of id, as a witness binding names it; undefined when that
   * generation was never issued in this lifetime, and after the abort. Synchronous, read-only, no statement.
   * It never selects a generation by ID alone: its only caller passes a binding recorded at the target's own capture.
   */
  handleOf(binding: Readonly<{ id: string; g: number }>): Handle64 | undefined
  /** Undefined for a malformed, never-issued or other-lifetime handle, and after the abort. */
  resolve(handle: unknown): Reference | undefined
  /** True only if the handle is known in this registry and its generation is still the last of its ID. False after the abort. */
  current(handle: Handle64): boolean
}

function createSessionRegistry(deps: Readonly<{
  signal: AbortSignal
  ledgerBoundary: () => number            // SELECT seq FROM sqlite_sequence WHERE name = 'ledger', or 0
  mint?: () => Handle64                   // tests only; default 32 random bytes as hex
}>): SessionRegistry
```

- Windows and classification are pure functions over a `Reference` and
  the marks, with the model's names: `windowOf`, `classifyUnderReference`
  and `classifyFresh` (section 7). They never change the registry.
- The `95b6b3c` `GenerationGuard` is bound as `{ callerCurrent: () =>
  registry.current(hX), handleCurrent: h => registry.current(h) }`, on
  the answer's own registry.
- The release mapping of section 9, including the statuses the module
  cannot return, is one pure step after `releaseDispatchPage`.

**Fingerprint capture**, once per admitted read, in the same snapshot as
the read:

```ts
function captureFingerprint(
  key: Uint8Array | null,          // K; null when K is off
  lookup: LookupState,
  row: Readonly<{ id: string; slug: string; timeCreated: number }> | null,
): Evidence
```

- It gives `null` when K is off, when `lookup` is not `slug`, or when
  `computeSessionFingerprint` returns `none`. Otherwise it gives that
  function's `{ fp, keyId }`.
- The slug rule has **one owner**: `computeSessionFingerprint`'s slug
  check. It must also reject U+FFFD (section 8 rule 4). Today
  `usableSlug` rejects U+0000 and lone surrogates but not U+FFFD
  (`src/session-fingerprint.ts` at `c698c11`), so this is a required
  change. The F2 lookup's own slug check gives absence on exactly the
  same inputs.
- F3a's direct-mark writes use the same `captureFingerprint`, so a mark
  and a generation are computed by one rule.
- `Evidence` never leaves the owner (I5): it is not in responses, logs,
  errors or handles.

**Stability.** These shapes change only by amending this section. Adding
fields to `IssueOutcome` or `Reference` that no route exposes is not a
contract change.

## 14. Capture issuance and witness binding (ADR-014 slice F5, capture side)

**What the two sides agree on.** When Loom records a ledger row written by
a Session's own act (a tool start, or a Loom tool's record, question or
answer), the private witness (ADR-005 section A) remembers that the row was
written. Section 5 says that the capture which writes that row also issues
a generation for the author. The row then carries `{id, g}` of that
generation, so O3 can later tell which lifetime of the ID wrote it. This
section fixes who owns the registry, which writes issue, the exact order of
the steps, and what every failure leaves behind. It is the capture side of
slice F5 only. The route side of F5 (the return, ADR-013 family identity,
ARS-022 server issuance per generation) travels with F4 and is not
specified here.

**Example.** Session X starts a `bash` call. Just before Loom reads X's
native record for that hook, it takes an observation (`startObs` 7,
`hPre` 40). The record is local, so in one synchronous step Loom takes one
placement snapshot of X. The snapshot admits X, and its lookup gives a slug
and fingerprint A. Loom then issues inside one Store snapshot (`hPost` 40),
which gives T2 for X's current generation G0 (`g` 0). Finally it writes the
start inside `witness.bound(X, write, {id: X, g: 0})`. The start row (`seq` 41)
carries the direct author mark A and the binding `{X, 0}`. When the call
finishes, the finish row takes `{X, 0}` from that start row and makes no
read or issuance of its own. If the lookup had given a different creation
time (`mismatch`), the result would be T7: the start would be written with
no mark and no binding.

### 14.1 One registry per plugin lifetime, shared by the routes and capture

- **One instance (I3).** The composition that creates the Store and the
  witness (`createLoomCore`) creates exactly one roots-source bridge and
  one registry for the plugin lifetime:
  - `createSessionRegistry({ signal: lifetime.signal, ledgerBoundary: bridge.ledgerBoundary })`;
  - `createRootsSourceBridge({ reader, projectID, store, contain, key })`, with:
    - `reader`: the placement source's one shared reader (ADR-014 F3a,
      "one reader only"), or `undefined` while it is unbound or disposed;
    - `projectID`: the owner's project ID;
    - `store`: the Store's own connection, the one the witness observes;
    - `contain`: `() => store.containUnclosedTransaction()`;
    - `key`: as in "Tracking state" below.
  - Every consumer receives this same instance: the F4 routes (catalog,
    Timeline, entry, statistics, O3 witness access) and F5 capture. No
    consumer creates, replaces, resets or caches a second registry, and no
    consumer looks up "the current registry" later.
  - Tests reach the instance through the composition's existing internal
    seam beside `sessionWitness`.
- **Tracking state never decides whether the registry exists.** It is
  owned by the plugin lifetime, not by mark capture. Creating it runs no
  statement: the first statement is the first `observe()`. With tracking off:
  - the routes still use it, and their `cur` is null (L2);
  - capture makes no call to the registry or the bridge (section 14.6).

  So a route handle can change only through a route's own observation
  while tracking is off, and also through a capture's observation while it
  is on. Supplying `reader` when the mark gate is off is F4's wiring, under
  the same "one reader only" rule. F5 needs `reader` only when tracking is
  on, and then it is the reader given to `bindSessionMarkOwner`.
- **Key.** The bridge's `key()` returns the mark owner's loaded K while
  the owner is on, and null otherwise (unbound, off for any reason,
  closed, or after the lifetime aborted). The mark owner stays the only
  holder of K. The bridge reads it per snapshot and never copies or keeps
  it (section 13; I5). This narrows the mark owner's "K is held only
  here" to "K is owned only here and lent per snapshot". It adds no key
  source, no rotation and no persistence.

### 14.2 Which writes issue

| Write | Issues? | Binding of its witness rows |
| --- | --- | --- |
| Tool start at `tool.execute.before` (`observer.before`, `Store.startObservation`) for the hook Session | Yes, for the hook Session | Section 14.4 |
| Loom tool write by the actor, inside `witness.bound`: `record`, `ask`, `answer`, and the Collaboration's `execute` for a non-query operation | Yes, for the actor; at most once per tool invocation (14.3, rule 5) | Section 14.4 |
| A second witness-bound ledger write in the same tool invocation | No: the invocation's observation is already used | Unbound |
| A direct mark with no ledger row (`create`, `select`, `savePlan`, focus and Plan marks) | No. There is no witness row to bind. Its author still comes from the capture snapshot of 14.3 step 3 | — |
| Finish at `tool.execute.after` (`Store.finishObservation`) | No: no author observation, snapshot or issuance (14.5) | The paired start's binding (14.5) |
| Records with no actor (`bindRespondent`, answer-resume annotations) and origin copies | No | Unbound, or not witnessed |
| Other witness-bound rows written without a direct author capture (skill-load result, companion-load result) | No | Unbound |

A capture issues only for the Session it writes a direct author mark for.
A Session named in data, a reference or a copied mark never issues
(ADR-014 rule 3.4).

### 14.3 Order of one capture (normative)

1. **Observation.** Call `registry.observe()` synchronously, in the same
   step that starts the event's existing single native read of the author,
   with no `await` between them (I3a):
   - at `tool.execute.before`, immediately before `ctx.session.get` inside
     the ownership read;
   - for a Loom tool, immediately before the entry read of the caller's
     native record.

   If `observe()` throws, the event has no observation and capture issues
   nothing. Section 14.4 says what happens to the write in each case:
   some leave the Store writable, some are existing stops, and some are
   retirements. No other native read takes an observation for capture.
2. **Unchanged awaits.** The native read, the path check, configuration,
   permission checks and every other existing `await` run as they do
   today.
3. **One synchronous step, ending in the write.** With no `await` from
   here until the write returns:
   1. `snapshot = bridge.source.snapshot([native])`, one placement snapshot
      with the F2 ordinary lookup inside it (section 8);
   2. if `snapshot.placement.available` and X is in `admitted`: the read is
      `{ id: X, created: native.time.created, lookup, cur, observation }`
      from `snapshot.lookups.get(X)`. The author evidence for the mark is
      `cur` when `lookup` is `slug` and `cur` is non-null; otherwise there
      is no author. An admitted X whose lookup is `absent`, or `slug` with
      a null `cur`, still gives a read, and that read is issued like any
      other (section 14.4). A null `cur` decides only that there is no
      mark, never the binding;
   3. if there is an observation and an admitted read:
      `answer = bridge.source.decide(({ hPost, marksSince }) => registry.issueAnswer({ reads: [read], hPost, marksSince }))`;
   4. `binding = { id: X, g }` only when
      `answer.byId.get(X)` is `issued` with transition `T1`, `T2` or `T4`.
      Otherwise the binding is null;
   5. `witness.bound(X, () => write(capture(author)), binding)`.
4. **One snapshot, one rule.** The mark's author evidence and the issued
   read come from the same snapshot and the same `captureFingerprint`
   (section 13). Capture never runs a second snapshot or a second
   fingerprint computation for the same write. This is the assembled-path
   form of "F3a's direct-mark writes use the same `captureFingerprint`".
5. **One issuance per observation.** An observation is passed to
   `issueAnswer` at most once. The first witness-bound ledger write of the
   event uses it. A later write in the same tool invocation skips step
   3.3. It is written unbound, with the author from its own step 3.1. The
   capture never calls `issueAnswer` twice with one observation; the
   registry refuses that with a `TypeError`, and such a refusal must never
   become the write's failure.
6. **Transactions.** `decide` begins and confirms the end of its own read
   transaction before it returns (ADR-016 second revision `5bfd353`: the
   owned-read core with an exact-name savepoint). So no Loom Store
   transaction is open when `witness.bound` starts the write. Capture
   never runs `decide` inside a Store or Collaboration transaction.

### 14.4 Binding by outcome

Capture outcomes fall into four classes. They differ in what happens to
the write, so each class has its own test oracle (section 14.8). Capture
adds no write, no stop and no retry to any of them.

**Bound or optional misses: the Store stays writable, and the record is
written as it would be without F5.**

The binding depends only on the transition. The author mark depends only
on `cur`: there is a mark exactly when `lookup` is `slug` and `cur` is
non-null. These are independent, so a bound row can have no mark. The
model function `witnessBinding` decides the binding in the same way
(`1455dc5` `tests/ars024/model.ts:299–301`).

| Outcome for X | Registry effect | Witness rows of the write | Author mark |
| --- | --- | --- | --- |
| `issued` T1 or T4, `lookup` `slug` with non-null `cur` | New generation | `{ id: X, g }` of the returned generation | `cur` |
| `issued` T1 or T4, `lookup` `absent`, or `slug` with null `cur` (for example, F2 refused the slug, V34). Example: the first admitted capture of X with a valid creation time and no slug row gives T1; a changed creation time can give T4 (section 5, T1 and T4) | New generation with `fp` null | `{ id: X, g }` of the returned generation | None |
| `issued` T2 (needs a known `cur`, so `lookup` is `slug`) | `lastObs` updated | `{ id: X, g }` | `cur` |
| `issued` T3 (`rel = unverified`, including a `marksSince` of `unknown`, or a null `cur` against an existing generation) | `lastObs` updated; a null baseline may be set once (section 5, T3). The handle is kept | Unbound | `cur` if non-null, else none |
| `stale` T6 (clauses a, b and c) | None | Unbound | `cur` if non-null, else none |
| `stale` T7 (`lookup = mismatch`) | None | Unbound | None (`cur` is null) |
| **Refused read:** `issueAnswer` threw its `TypeError` for an invalid read. A capture can reach this through the native record's `time.created` when it is not a safe non-negative integer: placement admission does not check it (`4bf5b1a` `src/placement-admission.ts:23–34`). A reused observation is excluded by 14.3 rule 5 and is not a reachable case | None: the registry checks every read before it changes anything (`4bf5b1a` `src/session-registry.ts:225–243`) | Unbound | `cur` if non-null, else none |
| X not admitted by the snapshot: no read exists, and `issueAnswer` is not called | None | Unbound | None |
| Placement unavailable from the shared reader: unbound, latched under ADR-011, or its read refused. This is the placement reader, not the bridge's latch | None | Unbound | None |
| `observe()` threw for a statement-local failure of the ledger-boundary read, with the connection still free and the bridge not latched | None | Unbound | `cur` if non-null, else none |
| `decide` refused after its owned read ended and was confirmed (ADR-016 core: rollback confirmed, bridge not latched). Example: the `hPost` read failed inside the read | None | Unbound | `cur` if non-null, else none |

T3 and a refused read are both unbound, but they differ. A T3 is an
issued outcome: it keeps X's generation and handle and updates
`lastObs`. A refused read changes no registry state.

An unbound row loses O3 qualification for a generation whose `fp` is
null: such a row is excluded (`1455dc5` `tests/ars024/model.ts:484–486`).
That is why an issued T1 or T4 with a null `cur` must stay bound.

**Existing stop: the lifetime was aborted.** The abort listeners run
synchronously and do three things:
- they close the mark owner, so tracking is off;
- they dispose the witness, which then admits nothing;
- they drop the registry's tables.

The hooks' existing guards return before the write: `tool.execute.before`
at `src/plugin.ts:2559`, and `tool.execute.after` at `:2575` and, after
the child read, `:2593`, all at `7411801`. A Loom tool write that still
proceeds after an abort runs as with tracking off (section 14.6) and is
not witnessed. F5 does not decide whether a write happens after an abort.

**Retirement: the Store is not writable.** The bridge latches only after a
containment whose end could not be confirmed. That containment retires the
shared adapter and invalidates the witness (`src/roots-source-bridge.ts:198–202`
at `48a9169`; ADR-016). This includes a `decide` whose end could not be
confirmed, and every later `observe()`, `snapshot` or `decide` on the
latched bridge. The write then fails as a mandatory storage failure of the
retired adapter, as it does today. There is no binding, no retry and no
reopen.

**Not reachable from a capture (defensive mapping only).** These map to
unbound, but no conformance case may claim them as reachable capture
outcomes:
- `issueAnswer` returning `unavailable`. It needs two conflicting reads of
  one ID (I3b; `src/session-registry.ts:244–245,349–357` at `79d6c05`), and
  capture passes exactly one read;
- `issueAnswer` returning `aborted` inside step 3. That step contains no
  `await`, and nothing in it aborts the lifetime; an abort before it is
  the stop above;
- `observe()` or `decide` refused because the connection is in another
  transaction or cannot say. Between Loom's synchronous writes the
  connection holds no transaction. A leaked transaction is an existing
  fault: the witness settles it as `open-transaction`, and the Store's
  behavior is unchanged.

`SessionWitness.bound` already refuses a binding that names another Session
or has a malformed `g`, and writes such rows unbound
(`src/session-witness.ts:51–55` at `79d6c05`). Every row the one write
admits carries the same binding.

### 14.5 Finishes and the reported-child lookup

- **No author observation.** A finish takes no observation, no author
  snapshot and no issuance. The after-hook's ownership read is unchanged
  and is not an observation.
- **Binding taken from the paired start.** `SessionWitness.bound` gains one
  mode, `"from-paired-start"`. In that mode, when the write returns a
  ledger record whose `data.start_id` names a row this witness admitted
  for the same Session, the finish row with that record's `id` takes that
  start row's binding. The binding is resolved at settle, after the
  outermost transaction ends, from the witness's own admitted rows. In
  every other case the binding is null:
  - an unmatched finish (no `start_id`);
  - a start this witness never admitted, for example because the witness
    restarted, was invalidated or reached its bound;
  - a start that was itself unbound;
  - any other row of the same write.

  A delayed finish therefore never acquires a replacement's generation
  (ADR-014 rule 3.1). The Store's pairing (`src/store.ts:577–619` at
  `7411801`) is unchanged.
- **The reported-child lookup is separate and still required.** Its reads
  follow eligibility before the write; the final pairing comes after them.
  The ADR-014 section 7 capture keeps exactly the reads and guards of
  `7411801` (`src/plugin.ts:2587–2595`, `src/store.ts:563–569,577–619`):
  1. **Eligibility before any child read.** All of these must hold:
     - the mark owner is on, so a key is loaded and usable;
     - the tool is `subagent`;
     - `observer.has(event)` is true. That means exactly one unfinished
       start with this call's correlation key exists for this actor. It
       establishes eligibility only, not the pairing;
     - `reportedChildLookupKey(event)` returns a string. That requires
       status `completed` and a usable ID in `result.metadata.sessionID`.

     If any of these fails, there is no child read and no lookup. That
     includes an `error` finish, missing or invalid metadata, an owner
     that is off, and no unfinished start.
  2. **At most one native `get` of the child.** If it fails, or the record
     is not that ID, not X's child or not local, no lookup follows. The
     finish goes on to step 4 without the reported-child mark.
  3. **At most one guarded `reported-child` lookup**, through the mark
     owner, while the finish capture argument is built before the Store
     write.
  4. **The final pairing comes after these reads**, inside
     `finishObservation`'s transaction. It can still fail, for example
     after a changed input digest, a capture gap, an observer restart,
     another finish, or an actor mismatch. What happens next is the
     existing recording policy, unchanged by F5. It depends on
     `ledger.capture` as read at the finish (`4bf5b1a`
     `src/plugin.ts:2574–2576,2595`, `src/context.ts:376–387`,
     `src/store.ts:577–597`):
     - **Capture `automatic`:** the finish is written unmatched, with no
       copied marks, no reported-child mark and an unbound witness row.
     - **Capture disabled after the start was captured:** an unmatched
       finish writes **no row**. `finishObservation` returns nothing when
       `recordUnpaired` is false and no start matched, so there is no new
       unmatched record and no witness row. Example: capture is turned off
       after the start, and the finish arrives with a changed input
       digest. The hook still ran because `observer.has(event)` was true.

     In both cases the reads already made are not repeated, retried or
     compensated. The child `get` and the lookup happen, or don't, by step
     1 alone, whatever the pairing or the recording policy then does.

  This lookup is not a registry observation, and it issues nothing for X
  or for the child. The child's generation is issued only by the answer
  that later reads it (`recipientLifetime`, section 9 and ARS-023 D27 R7).
  The finish row's binding still comes only from its start.

### 14.6 Tracking off and failures

- **Tracking off.** When the mark gate is off, the mark owner is unbound or
  off (unqualified, reader unavailable, schema unavailable, key
  unavailable, closed), capture:
  - calls no `observe()`, `snapshot` or `decide`;
  - calls `witness.bound` without a binding.

  Stored rows and the statements run on the Store are byte-identical to
  `7411801` for the same inputs. The registry still exists and the routes
  still use it (14.1). Every row written then is unbound. In an instance
  with K off, O3 shows those rows qualified inside the reference's live
  window (section 7.2, "Instances with K off"). Capture adds no read for
  them.
- **Optional misses never stop a record.** Every optional miss in section
  14.4 leaves the Store writable. The row is unbound, carries the author
  mark when one is available, and is still written (ADR-014 rule 3.2). An
  aborted lifetime is the existing stop, and a latched bridge is a
  retirement. Section 14.4 states both, and neither is an optional miss.
- **Issuance is not compensated.** A generation that capture created or
  confirmed stays when the write later fails, throws or rolls back. A
  generation records an observed lifetime, not a write.
- **Witness settlement is unchanged.** A binding exists only on rows that
  the witness confirms after the outermost transaction ended. A
  rolled-back row is discarded. A throw after an insert, an open
  transaction or a mismatched read-back invalidates the witness whole
  (`src/session-witness.ts:176–213` at `79d6c05`).
- **Containment is unchanged.** If `decide` cannot confirm the end of its
  own transaction, the Store's containment retires the shared adapter and
  invalidates the witness (ADR-016). The capture then writes nothing more
  through that adapter. Nothing retries or reopens.

### 14.7 Authority and access limits

- **No added native access.** The host reads of an event are exactly those
  at `7411801`:
  - one `ctx.session.get` of the author per hook or tool entry;
  - at most one `ctx.session.get` of the reported child, and only for a
    finish that meets the eligibility of section 14.5 step 1 before its
    write. A finish whose final pairing then fails has made that read and
    no other, whether the recording policy then writes an unmatched row or
    no row (section 14.5 step 4).

  For each witness-bound write, at most one ordinary F2 lookup snapshot is
  read through the existing shared reader, under ADR-011's read authority,
  as F3a uses it.
- **New statements run only on Loom's Store.** They are the ledger-boundary
  `SELECT` and `decide`'s owned read: savepoint, `hPost`, one marks probe,
  and release.
- **Nothing else changes.** No new capability, permission, grant, route,
  listener, timer, file or configuration key is added. ADR-012's
  `session-fingerprint-read` stays listed by no profile. This section
  approves no activation or release.
- **I5.** No observation number, generation index, fingerprint, key or
  binding appears in a response, log, error or ledger row. The binding is
  witness memory only.

### 14.8 Conformance evidence

Each of these is an implementation test still owed; none has been
observed for this section.

- **C1, one instance.** The registry used by capture and the one exposed to
  the routes are the same object. A handle issued at capture resolves
  through `registry.resolve`, and `current` agrees.
- **C2, binding by outcome.** Each reachable class of section 14.4 is
  exercised with the real registry, bridge, Store and witness on a
  file-backed WAL fixture.
  - **Bound:** T1 binds `g` 0; T2 keeps `g`; T4 binds `g + 1`. Each runs
    with a `slug` lookup and non-null `cur`, and the row carries the
    author mark.
  - **Bound without a mark:** an admitted X with lookup `absent`, or `slug`
    with null `cur` (F2 refused the slug, V34):
    - with no generation, T1 binds `g` 0;
    - with an existing generation and a changed creation time, T4 binds
      `g + 1`.

    Both rows carry no author mark. A route test then shows the row
    qualified in O3 for that generation, not excluded (the model's
    "bound, `G.fp` null" verdict).
  - **Optional misses, Store still writable:** each of these is written,
    unbound, with the author mark exactly as in section 14.4. The Store and
    the bridge stay usable for the next capture:
    - T3, including a `marksSince` of `unknown` and a null `cur` against
      an existing generation with the same creation time. The test also
      shows that the handle is kept and `lastObs` is updated;
    - a refused read (a native `time.created` that is not a safe
      non-negative integer). The test also shows that no registry state
      changed;
    - T6 clauses a, b and c (V21, V21b, V42) and T7 (V17b);
    - X not admitted (no `issueAnswer` call);
    - placement unavailable from the shared reader;
    - a statement-local failure of the boundary read, injected only into
      that `SELECT`;
    - a `decide` refusal whose owned read ended and was confirmed
      (injected failure of the `hPost` read; the bridge is not latched
      afterwards).
  - **Existing stop:** with the lifetime aborted before the write, the
    hooks write nothing (`7411801` guards at `src/plugin.ts:2559,2575,2593`).
    A Loom tool write after the abort runs with tracking off and is not
    witnessed. No capture call runs after the abort.
  - **Retirement:** C8.
  - **Not tested as reachable:** `unavailable`, `aborted` from
    `issueAnswer`, and a foreign transaction at `observe()` or `decide`
    (section 14.4). A pure mapping test may show that they map to unbound,
    but its inputs must be marked synthetic (section 10) and not cited as
    capture behavior.
- **C3, one snapshot.** For every captured write, the direct mark's `fp`
  and `key_id` equal the issued read's `cur`. Exactly one `readLookup` runs
  per witness-bound write. On the F3a capture tests, the stored marks are
  byte-identical to `7411801`.
- **C4, one issuance.** A tool invocation with two witness-bound ledger
  writes calls `issueAnswer` once, and the second row is unbound. No
  `TypeError` escapes.
- **C5, finish.**
  - A paired finish carries its start's binding.
  - An unmatched finish, a finish whose start was unbound, and a finish
    after a witness restart or invalidation are unbound.
  - A finish calls no `observe()`, `snapshot` or `decide`.
  - **Eligible and paired:** a completed `subagent` finish, with an owner
    that is on, an unfinished start and a usable `result.metadata.sessionID`,
    makes one child `get` and one `reported-child` lookup. It is paired and
    written with the reported-child mark and its start's binding.
  - **Eligible but not paired, capture `automatic`:** the same finish, with
    the input digest changed after the start. It makes the same one `get`
    and one lookup, then the final pairing fails. It is written unmatched,
    unbound, with no copied or reported-child mark and no further read.
  - **Eligible but not paired, capture disabled after the start:** the same
    inputs, with `ledger.capture` turned off between the start and the
    finish. It makes the same one `get` and one lookup. Then **no row** is
    written and there is no witness row, as at `4bf5b1a`
    (`src/store.ts:597`). The ledger bytes and Store statements after the
    reads equal those at `4bf5b1a` for the same inputs.
  - **Paired, capture disabled after the start:** a paired finish is still
    written, as the existing policy allows an unambiguous finish of
    captured work. It carries its start's binding when that start was
    bound.
  - **Not eligible:** each of these makes zero child reads and zero
    lookups. Whether a finish row is then written follows the existing
    recording policy above:
    - an `error` finish;
    - a completed finish with missing or invalid metadata;
    - an owner that is off;
    - no unfinished start.
  - **Eligible, child refused:** a child `get` that fails, or returns a
    record that is not X's local child, makes no lookup.
- **C6, tracking off.** In each off state of section 14.6, there are zero
  calls to `observe()`, `snapshot` or `decide`. For the same inputs, the
  following are byte-identical to `7411801`:
  - the ledger database as the comparison prints it: every table, row and
    column, and the schema text;
  - the **instrumented steps' trace**: the statements on the ledger
    connection with their bound parameters, the host Session reads, the
    tool and hook returns, and the errors, recorded per step.

  The trace covers the instrumented steps only, not fixture setup. A hook
  that returns `undefined` is recorded as `null`, the same way in both
  trees. That is the representation of the comparison (review
  `5a0da402`), not a claim about what the host receives.
- **C7, access count.** For every C5 case and for every hook and tool
  entry, the host-read count equals the count at `7411801` for the same
  inputs:
  - one author `get` per hook or tool entry;
  - one child `get` only in the eligible cases, including both "eligible
    but not paired" cases: the one with capture `automatic` and the one
    with capture disabled after the start, which writes no row;
  - zero child reads otherwise.

  Count with the S-C1e method, at Loom's own hooks. F5 adds no host read,
  no reader lookup beyond section 14.3 step 3.1, and no retry.
- **C8, failure and retirement.**
  - A write that throws after its insert invalidates the witness, and the
    registry keeps the generation.
  - A rolled-back write leaves no admitted row.
  - A `decide` whose end is unconfirmed retires the adapter once,
    invalidates the witness and latches the bridge. That capture's write
    then fails as a mandatory storage failure.
  - Every later `observe()`, `snapshot` or `decide` refuses and runs no
    statement, and no capture write succeeds through the retired adapter.
  - Nothing retries or reopens.
- **C9, privacy.** No binding, `g`, `startObs`, fingerprint or key appears
  in errors, logs, responses or ledger bytes (I5, OC-003).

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

**Ready for downstream work.** The pure model passed V1–V36 at `c698c11`,
and the pure-model gate V1–V43 passed at `1455dc5` (independent run `0c56429e`; critic QA `01cf4ea4`, approved). The approval covers the model only. Per critic QA
`993df373` and `01cf4ea4`, these may proceed now: the F1 primitives, F3a's
isolated preparation, F2's V34 fixture correction, the isolated `95b6b3c`
guard, an isolated build of section 13 with no route, control or release
use, and the F6 match rule in isolation. Registry, control and route
**integration** stay held: by ADR-014's integration holds and slice table,
and until this revision is accepted for integration. Nothing here approves
activation or release.

**Integration gate for F5 (capture side, section 14).** The capture
binding may be wired into a composition only after an independent critic
integration decision. The table separates evidence that exists from
requirements still owed. "Met" means the cited record says so; it does not
mean this document re-verified the run.

| Requirement (source) | Evidence that exists | State |
| --- | --- | --- |
| Pure model V1–V43 (this Confirmation; ADR-014 F4 row) | `1455dc5`; critic QA `01cf4ea4` approved the model only | Met, model only |
| "Confirm exact run" of the model gate before F4 and F5 integration (QA `01cf4ea4`) | Independent run `0c56429e`: `bun test tests/ars024/ tests/session-fingerprint-native.test.ts`, 351 pass and 0 fail at `1455dc5` | Met |
| This revision, including section 14, accepted for integration (Status; ADR-014 "Allowed now") | QA `24d63d34` at `3a61d56`: changes required (concern `927e6628`); isolated qualification implementation only, no wiring. QA `f596b8f0` at `4416f5e`, with reference correction `1bd0456c`: `927e6628` repaired, and changes required for concern `7d649ff1`. This revision answers `7d649ff1` in sections 14.3 step 3.2, 14.4, 14.5 step 4, 14.7 and C2, C5, C7 | **Owed: targeted critic review of this revision, then the integration decision** |
| ADR-014 F3a integration holds 1–3: schema generation and older writers, optional writes keep their record, verifier tests (ADR-014 "Implementation slices") | QA `24d63d34`, static, at `7411801`/`79d6c05`. Hold 2: named tests `session-lifetime-marks-native:757`, `session-mark-capture-native:354,802` and `session-mark-owner-native:169,374,386,442`; installation cleanup `a9a03f28`/`3be77892`. Hold 3: `session-lifetime-marks-backup-native:299,372,423,468` and `manual-backup-restore:362,378,422`. Both are coverage, not execution. Hold 1 (concern `8481cbc5`): QA `f596b8f0` accepts the ADR-014 boundary of no new refusal and no downgrade support (`migration.md:146`; `5d84e8b` `src/store.ts:96,104`, `src/semantic-reader.ts:52`). **The v2 reopen proof exists:**
- **The proof.** Result `9a1cab7c` ran `bun test ./tests/session-mark-install-native.test.ts` at `016bc3da` (34 pass, 0 fail, 403 expectations). Critic QA `caca5218` accepts it as meeting hold 1. The proof's three commits are `f616505`, `d221803` and `016bc3da`, on `qual/adr014-f3a-compat-identity-mapping-e3d57090`.
- **Where its tests are now.** They reached this line as cherry-picks: `d91f90f`, `dd6225a` and `5441333` have the same `git patch-id --stable` as `f616505`, `d221803` and `016bc3da`, one for one, and all three are ancestors of `74a96be` and `782a073`. `016bc3da` itself is **not** an ancestor of either. Checked statically: `tests/session-mark-install-native.test.ts`, `tests/fixtures/main-5d84e8b/` and `tests/fixtures/published-168b104d/` (the 38 files the proof adds) are byte-identical between `016bc3da` and both `74a96be` and `782a073`. They contain the frozen `5d84e8b` and published `168b104d` writers and the case "the version-compatible … writer reopens an opt-in Store and an unmarked control".
- **What is not rerun.** The product code differs between `016bc3da` and `74a96be` in `src/store.ts` (the added `Store.ownerRead`) and `src/session-lifetime-marks.ts` (comments only). `9a1cab7c` is therefore a result for `016bc3da`'s code. The C1–C9 row's statement that the `5441333` tests "ran in the same run" is the qualification owner's report, not a recorded review | **Hold 1 met** in the scope of critic QA `caca5218`: result `9a1cab7c` at `016bc3da` (`bun test ./tests/session-mark-install-native.test.ts`, 34 pass and 0 fail, 403 expectations; branch `qual/adr014-f3a-compat-identity-mapping-e3d57090`, **not an ancestor of `fd1d394c`**). **Holds 2 and 3 met** at `35a03b8` in the scope of critic QA `3a57df2c`: a static review of the Bun 1.4.4 logs (capture, owner and lifetime 38/23/37 pass; backup and manual restore 45/26 pass; zero failures; no rerun), restated by `caca5218`. This line carries the proof's tests through the patch-equivalent cherry-picks `d91f90f`/`dd6225a`/`5441333`, not through `016bc3da`'s ancestry. A composition that carries neither must add them. The run on the composition that is integrated is owed with that integration |
| Shared F1 predicate in the assembled path (QA `01cf4ea4`) | Section 14.3 rule 4 | Specified; **test C3 owed** |
| F2 lookup refuses U+FFFD (V34; QA `01cf4ea4`) | `5669489f`, `src/placement-lookup.ts:75–76`, cited as corrected in QA `01cf4ea4` | Met for the fixture; assembled path covered by C3 |
| Owned-read core under `decide` (ADR-016 second revision `5bfd353`) | QA `04b5f00f`, as reported by the dispatcher: approved for wiring. Not found in the Action ledger when this was written. `Store.ownerRead` at `fddb044`: static pass `35cbba94`; `832b481a` asks for a fresh independent-mode session. For `48a9169`, reviewer concern `18a7a6a4` and assessment `2dbc40a4` (fail) found proof defects, in particular ADR-016 Confirmation 6. Reviewer assessment `9281a028` is a scoped static recheck that passed `2afa6a2` (tests only, over `48a9169`). It addresses those test defects, and the earlier implementation inspection stands. Runtime is unproven: there was no execution, no owner wiring and no OKF reassessment. **Owner wiring:** `f208310`, with the follow-up proofs `a383cab`, `c7c4641`, `977d3ce` and `c8e8f6c` composed at `16cbfa8` and preserved at `25dccd76`, all in `fd1d394c`. Reviewer handoff `20360b83` supersedes assessment `f754563d` (fail, concern `98b13311`). It passes `c8e8f6c` for static owner wiring against ADR-016 Confirmation 2, 3, 9 and 10. It passes `16cbfa8` as a composition, from producer logs with owners 382 pass and 0 fail, placement 582 pass and 0 fail, a clean typecheck, and `ownerRead`-removal mutants killed in the statistics, witness and Timeline tests. It passes `25dccd76` as a narrow preservation: test deadlines only, entry 93 pass and 0 fail. That is static and retained-log review only: no reviewer rerun, no live data, no route activation, no broad suite, no performance guarantee and no release acceptance. Critic QA `caca5218` says the scoped ADR-016 evidence stands, and that the `16cbfa8`/`427f2faf` pin correction is not a green combined run. Reviewer assessment `ad5ca12c` (pass) **executed** ADR-016 Confirmation 1–11 at `fd1d394c` for the isolated owners and the bridge, including F5 capture's `decide`. It ran on local synthetic WAL databases, with 697 pass, 0 fail and 7,572 assertions; the entry counterexample is red against `79d6c05`, and all ten named mutants are killed. It makes no broad-run, activation, live-data, performance or release claim | **Met at `fd1d394c`:** Confirmation 1–11 for the isolated owners and the roots bridge, F5 capture's `decide` included, executed by `ad5ca12c`. Static reviews `9281a028` and `20360b83` stand. This is not approval of the listener or release. **Still owed: a green combined run, then listener wiring, activation and release** (ADR-016 implementation status) |
| One composition base for `7411801` and `79d6c05` | `44cdbfb` composes `7411801` over `79d6c05`, resolving the three conflict paths (`src/session-lifetime-marks.ts`, `tests/reported-child-mark-native.test.ts`, `tests/session-mark-capture-native.test.ts`). `4bf5b1a` adds the reload fixture's runtime closure. Reviewer assessment `a100535b` passed `4bf5b1a` **for the mechanical merge only**: according to that assessment, changes from `752dbd9` (not present in this checkout) to `44cdbfb` are limited to the three conflict paths, the combined pin sets are preserved, and release stays off by default. That evidence is static and from logs; the Bun result of 1168 pass and 2 fail is inherited; it is not release approval. Reviewer concern `51655687`, on inherited placement guards, is separate | **Met in the scope of critic QA `3a57df2c`:** `35a03b8` has both `4bf5b1a` and `2afa6a2` as ancestors (scoped review `274bbbb2`, retained workspace `16c960a6`, evidence checksums 32 of 32), and the bridge and holds 2 and 3 logs pass there (row above). Static and from logs; no test was rerun, and it is not release approval |
| Section 14 conformance C1–C9 | Isolated qualification implementation at `51872eb` and `69eb89f` (over the reviewed base `35a03b8`, with the docs `c5f004a` and the F3a hold 1 tests `5441333`): `src/session-capture.ts`, the `"from-paired-start"` mode of `SessionWitness.bound`, the mark owner's `authored`, `recorded` and `key`, and the one registry and one bridge in `createLoomCore`. It is default off behind `sessionMarksGate`, and the F4 routes, the listener and every production capability stay off. Runs offline in a private sandbox (Bun 1.4.4, SQLite 3.53.4, SDK 2.4.2) over exact exports: at `69eb89f`, typecheck clean and 24 files with 1000 pass and 2 fail; at `5a69f83` (the tests that close review `e5af6b56` and `efb14877`), typecheck clean and the same 24 files with 1030 pass and the same 2 fail; at `63ea04d` (the C9 scanner that closes review `379a0bf5`), typecheck clean and the same 24 files with 1035 pass and the same 2 fail. The product code is that of `69eb89f` throughout. The 2 failures are in `placement-reader-native.test.ts` and `placement-reader-operations-native.test.ts` (an importer pin that does not list `src/session-timeline-owner.ts`) and fail identically on `35a03b8`; they are left to the integration that owns that pin. C2 (including T3 with an unknown probe and with a null current, T6 clauses b and c, and the separable variant), C3, C4, C5's witness cases, C8 and C9 are in `tests/session-capture-native.test.ts` over the real Store, witness, registry, bridge, mark owner and `Observer` on a file-backed ledger, with only the host's placement database scripted and every fault injected at the Store adapter. C1, C5 through the hooks with the shared reader's lookups counted by kind, C6 with the SQL SQLite ran traced, C7 and C9 over the serialized tool returns are in `tests/session-marks-plugin-native.test.ts` through the real core. Production mutants of each of these were killed by the intended test. **First comparison with `7411801`: normalized, 23 steps.** One driver file, byte-identical, ran in matched writable clones at `7411801` and `da80d05` through the real core over the synthetic placement fixture: seven variants (tracking off by gate, by a reader that never binds and by an unqualified host, each with recording on, and with recording disabled from the start for the first two; tracking on with recording on and with it disabled from the start) and **23** steps (create, Plan save, selection, three records, ask, answer, query, a hook start and finish, subagent starts and finishes that are paired, eligible but not paired, errored, and paired or unpaired after recording was disabled, a configuration change, and a start and an orphan finish while disabled). This run compared projections, not bytes: random UUIDs, timestamps and the hashes derived from them became first-seen labels, fingerprints became Session labels, the ledger was read as the columns `seq`, `kind`, `session_id` and `data` only (not `id` or `action_id`) and no other table, statement text had its whitespace collapsed and carried no bound parameters, host reads were counted per Session, and the witness was compared only through its state, eligibility and timeline sizes (`7411801` has no `admittedRows`). Its result (75 of 75 compared parts for each tracking-off variant; equal row, mark and read counts for tracking on) holds for those projections only. For tracking off it is superseded by the literal comparison below. **Literal comparison, tracking off.** One driver file, byte-identical, ran in matched writable clones at `7411801` and `19638ed` (product code identical to `da80d05`). It prints, unnormalized: every table of the ledger database with every column of every row (blobs as hex) and the schema text; the SQL text and the bound parameters of every statement on the ledger connection, in order; the order of the host Session reads; the raw return of every tool and hook; and every error message. The statement trace, reads, returns and errors are recorded per instrumented step and exclude fixture setup, and a hook's `undefined` return is serialized as `null` in both trees (review `5a0da402`). Seven tracking-off variants ran: the composition's gate off, a reader that never binds and an unqualified host, each with recording on; gate off and a reader that never binds with recording disabled from the start; a reader bound but not ready; and hooks and tools attempted after the lifetime aborted (7 steps). The others ran the 23 steps above. Four substitutions apply equally to both trees, because no two runs can otherwise match: `randomUUID` and `randomBytes` are counters that restart at each variant, the clock is frozen at a fixed instant and moved by a fixed step before each step, and the working directory is a fixed path. Nothing else is replaced, normalized, sorted, filtered or hashed. Each tree's two runs produced identical output bytes, and for every tracking-off variant the output of `7411801` and of the candidate is byte-identical. Two tracking-on variants in the same driver are controls and differ as they must: their database bytes, host-read order and returns are identical, and the base statement trace is an ordered subsequence of the candidate's, which adds the capture statements and the draws of the handle mint. The driver and its logs are kept by the qualification owner and are not part of this repository. The result holds for these inputs, not for every input. **Not shown:** the S-W cost and memory measurements; the F4 route tests and the route-only proof; any statement trace on a live host. The F3a hold 1 older-writer tests of `5441333` ran in the same run. **Bounded review:** critic QA `caca5218` (pass, static review only, no commands run against the candidate), following QA `3a57df2c`, found F5 capture at `74a96be` **eligible for a local, default-off qualification composition only**. The bounded C1–C9 review is `5a0da402`, closing `efb14877` and `379a0bf5`. Not covered by it: F4, route-side F5, the changed shared reader and release composition, a green combined run (the `16cbfa8`/`427f2faf` pin correction is separate), stock qualification, S-W, activation and release | Capture side: **local, default-off qualification composition only** (`caca5218`). **Owed: the critic's integration decision**, then integration, activation and release |
| O3 rows and witness family links keep the settled O3 exception (critic QA `a4779e9c`, concern `0c357582`, findings 1–3) | With K on: section 7.4's lifetime rule, which needs no fresh placement, uses equality only and has no bare-ID lookup, plus section 7.2's refused-replacement rule. ARS-025 section 12.5 at `3540b0e` (unchanged at `8fd96b7`) required fresh admission of targets and creation-time inequalities; `fc2f56d` through `f2863f3` replaced them with section 7.4. With K off: user decision `7a815ba3` (option A) is realized in sections 7.2 and 7.4, "Instances with K off". The BR-013 wording is the specifier's. QA `3df72cb9` finding 1 (concern `0696e570`) is answered by section 7.4 condition 5, applied at both ends, and by the pinned target lifetime and the separated K-off link oracle. ARS-025 `f2863f3` adopts this by reference (route architect) | ARS-025 sections 4.2 and 12.5 are aligned for both K states (`f2863f3`, composed with this revision). Critic QA `dde20735` (pass, static): **approved for an isolated, dormant O3 owner implementation** against this section 7.4 (`66a0eb2`) and ARS-025's route order **together**, not ARS-025 alone, with W(G) refreshed for the pinned H in the final read and no current handle ever substituted. No runtime, assembly or activation claim. **Dormant implementation: present.** The isolated O3 owner `createWitnessAccess` (`src/session-witness-access.ts`, from `b96b2ed`, `47fa425` and `b8a0017`) and the Timeline owner's refusal handoff with its separate recipient capability (`b34ccf5`, `48f5726`, `d91a6e5`) are on `local/f4-integration-candidate-e3d57090-20261218` at `d91a6e59`. No route, listener or plugin entry imports the O3 owner. Reviewer assessment `91db4f59` (static, against `fd1d394c`) supports Option A, the refusal guards and the recipient gating there, and makes no runtime claim. **Qualification: owed.** No recorded run or review shows the O3 tests below on that implementation |

What this gate does not decide: F4 routes, the release guard `95b6b3c`
(review `9e4e47f1`, carried by F4), S-C1, S-C1e, the S-W measurements,
activation and release. ADR-014's F5 row stays **Blocked** until the
critic's decision on the rows marked owed.

**Implemented conformance** additionally needs:
- the F2 conformance above;
- section 14's C1–C9;
- O3 tests for sections 7.2 and 7.4, in an instance with K on:
  - X moved, with its parent moved, its child moved, both moved, and
    neither moved: every link is kept with no placement snapshot, no
    `isLocal`, no `observe()` and no issuance for the target;
  - a refused replacement of X with a different `time.created`: no links
    in either direction, unbound rows excluded and bound rows kept. That
    includes a new child of the replacement naming X while H stays
    current;
  - a positive absence and a transient failure of X's read: no links;
  - a superseded H: no links;
  - a target with no bound row, with its bound generation superseded, or
    with a record whose `time.created` differs: no link;
  - a target superseded between the read and the release: link dropped;
  - **same-time contrary evidence (concern `0696e570`).** X's
    generation G has a shown bound row A with mark fp A. A later direct
    author mark B of X under the same key, from a peer that admitted a
    same-time replacement, sets `upM` while H stays current, and X's
    refused record has the same `time.created`. The replacement's new child
    names X. Then:
    - no parent link and no child link is sent;
    - row A is still shown;
    - the rows at or after B are excluded by W(G).

    The same case at the target's end (`upM` set on GT) withholds only
    the link to that target;
  - **pin across awaits:** T's bound generation is superseded during the
    native reads by a T4 to a generation with the same creation time and a
    new bound row. The pinned `HT` is not current at the release, so there
    is no link, and the new generation is never selected;
  - native family reads stay within `FAMILY_READ_BOUND`, and there is no
    other host read;
  - `handleOf` returns undefined for a binding never issued in this
    lifetime and after the abort;
- O3 tests for sections 7.2 and 7.4 in an instance with K off:
  - unbound rows inside W(G) are shown with `attribution: null`, and rows
    outside W(G), after a T4 (`up`) or below `lo`, are excluded;
  - the same rows under a refused replacement with a different
    `time.created` are all excluded, so the answer is unavailable;
  - V17b is unchanged with K on: an unbound row under a null `fp` is
    excluded, including one captured before the reader binding settled;
  - links:
    - a parent or child admitted freshly in the same answer, issued T1–T4
      and with a shown row, is linked;
    - the placement snapshot names only genuine targets, so a witness
      Session that is neither X's named parent nor a child naming X is
      not placed;
    - **refused:** a moved or out-of-scope target, with the snapshot
      available, is not linked, and another admitted target in the same
      snapshot is still linked;
    - **placement unavailable:** with the snapshot unavailable, no target
      is linked,
      and X's rows and the page are still served;
    - **read failed**, **stale** (T6 or T7), or **no shown row**: no link;
    - conditions 1–5 still apply, including X's record check;
  - capture with K off makes zero registry calls, zero bridge calls and
    zero added reads (C6), and the route makes no lookup by binding or by
    ID;
- S-W reader cost per captured record (ADR-014 rule 3.2), measured with
  section 14's per-write snapshot and `decide`. Assessment `7a9c33bb`
  measured it at `31ab45d` for 1,020 serial paired hooks per host build
  (capture measurement only: no model, no host dispatch, no routes), and
  `5545a993` measured the capture start components at 10,000 and
  100,000 marks (L6);
- the S-W memory measurement: **met** by `7a9c33bb` for T1 (L1);
- the S-W larger-history check (L6): **measured** by `5545a993` at
  `31ab45d` with the method this section set (the product SQLite plan,
  10,000 and 100,000 marks with one writer and with 21, the capture role
  mix, a 50-Session page, reference full-scan comparison). It found a
  material synchronous page cost (concern `99416605`). Critic QA
  `7778b24d` approved the scoped L6 disposition. No accepted requirement
  sets a latency budget for capture or routes, and none is set here;
- the **ADR-017 evidence** (its Confirmation I1–I9): schema inspection
  and install, hold 1, statement semantics, write cost and footprint,
  real-owner timings, the unchanged hot author, backup paths, results and
  privacy, and the native database untouched. ADR-017's "Recorded
  results" lists what has run: I4, I5, I6 and I9 on synthetic owners;
  I1, I2, I7 and I8's `index_xinfo` check at `b4d3a70`, from static review
  and producer logs; I3 and the rest of I8 pending. After that, the
  requirements owner decides whether the remaining cost is acceptable
  for activation. Every revision keeps each transition and probe result
  unchanged (V1–V43 and C1–C9 still pass) and adds no capacity cap and no
  scan cutoff;
- route tests of section 6 on both profiles.

**Reconsider** if:
- the BR owner grants a persistent role;
- P1 is relaxed;
- measurement shows registry memory unacceptable. In that case, take the
  cap question back to the owner, never as a silent cutoff;
- the requirements owner does not accept the continuity-check cost that
  remains after ADR-017, in particular a hot author's own history. Revise
  the probe's realization under the constraints above; a scan cutoff is
  never the remedy.
