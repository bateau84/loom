---
type: Architectural Specification
title: "ARS-025 — Family dashboard projection and wire"
description: "Exact response shapes for the family dashboard: the roots-only rail, the Timeline's merged fact and family-note sequence (dated, tied and unknown placement, usable titles, dispatch per ARS-023 B10, family mode), continuation and error outcomes, the inclusive Recorded activity answer (tools, skill loads, Team) with attribution partitions kept separate from coverage scope, owner handles and the page's return key, and the fixed limits. Maps each field to the components at f2743208 (native-family-inventory, occurrence-sequence, dispatch-recipient, dispatch-release, consolidated-statistics) and names the one component change: attribution partitions in consolidated statistics. Lets page and owner work proceed in parallel; no new route, gate or scope."
tags: [loom, dashboard, family, timeline, statistics, wire, specification]
timestamp: 2026-12-18T00:00:00Z
---

# ARS-025 — Family dashboard projection and wire

**Status:** Proposed contract for parallel page and owner work, revised
for reviewer findings `5f192d30` and `df7d70e8` on `1fa4a3f`. Not
implemented. It adds no route, gate or scope. Integration stays under
ADR-014's slice holds (F4, F5) and ARS-024's Confirmation.

**Revision for `5f192d30` and `df7d70e8`.**

| Finding | Change | Where |
| --- | --- | --- |
| An ordinal could restore a different but identical recipient call after the prefix changed | The return identity is the fact's sealed `entry` plus the child handle; a note's identity is the parent, the relationship and the child handle. The ordinal is a search hint only | 6 |
| Unconditional "superseded gives changed" and the first-page mappings conflicted with ARS-024 section 6 and section 9 | One ordered precedence: the fresh-read checks of ARS-024 section 6 first, then the release table of section 9. A superseded handle gives `changed` only when the ID is admitted now; otherwise the journal rule applies | 4 |
| Today's witness facts cannot tell a shown row from a qualified one (V17) | The O3 body gains `tracking` and a per-row `attribution`; titles are always null | 4.2 |
| An O3 continuation was not distinguished from a fresh fallback | An O3 body that answers a retained request is a fresh first page; an O3 continuation pages ordinarily, and a scope switch is `changed` | 4.2 |
| A supported empty partition versus unknown; omission disclosure | A zero inside a counted state is a recorded zero; unknown is never zero; no omission is sent (BR-012 does not require one) | 7 |
| `by_work` | Taken from the finest groups, never aggregated by visible label | 7 |
| Exact observed wire | Example bodies | 10 |

## What this does and why

The family dashboard needs one wire contract that the owner and the page
can build at the same time:
- **the rail** lists only top-level Sessions;
- **the Timeline** shows one ordered sequence of the Session's facts and
  its children's family notes, with dispatch outcomes and reported
  recipients;
- **Recorded activity** shows one inclusive answer for the Session and its
  eligible descendants.

The decisions already exist: ADR-013 (family read, sequence, continuation,
walk), ARS-023 B8 and B10 (dispatch), ARS-024 (handles, release checks),
ADR-014 section 5 (attribution) and DS-004 at `5922dc8a` (what the reader
sees). This specification fixes the bytes between them. It reuses the
existing routes, request bodies and fact shape, and changes only what
those decisions require.

**One normal example.** The reader opens Session X. The page posts
`{ "handle": hX }` to `/catalog/session/timeline`. The owner reads X's
whole child list (F), admits the children, issues their handles, and
returns 50 occurrences:
- a `subagent` start, with `dispatch.outcome` `"completed"` and a
  `reported_recipient` naming child c;
- two facts at the same time, both with `tied: true`;
- a **Child Session created** note for child d, created at 10:02;
- `family: "links"`, and a `continuation`.

The page numbers the two child controls "link 1" and "link 2". The reader
opens link 2. The page stores the return key (section 6). On Back, it
reads the chain again from the first page and refocuses link 2.

**Important limits.**
- No response carries a native ID, ledger `seq`, record ID, digest, raw
  count, reason, limit signal, slug or fingerprint.
- Different-lifetime facts are never sent.
- Attribution labels appear only when the owner supports tracking.

## Satisfies

- **BR-010** (at `ed95113b`): immediate-family navigation through notes and
  reported recipients, the Family A boundary without a threshold signal,
  continuation that never splices (sections 3–5).
- **BR-012**: one inclusive tally, a subtotal, separate team and tool/load
  states, attribution kept apart from scope (section 7).
- **BR-013**: different facts excluded, unestablished facts provisional,
  one handle per lifetime (sections 3, 6).
- **OC-003**: nothing private on the wire (all sections, "Important
  limits").
- **DS-004** at `5922dc8a`: "Project and Session navigation", "Session
  titles and lookalikes", "Dispatch and family navigation", "Recorded
  activity across the family", "Recovery and continuity".
- **ADR-013** rules 1–9; **ARS-023** B7, B8 and B10 at `2b1d7dc`;
  **ARS-024** sections 6, 9 and 13; **ARS-022** sections 1–6 and 8.6.

## 1. Common rules

- **Routes and requests are unchanged** (`src/dashboard-listener.ts:18`):
  `POST` with the existing origin, header, `application/json` and
  1,024-byte body rules. A malformed body is 400, and everything else that
  fails the listener's checks is 404, as today.

  | Route | Request |
  | --- | --- |
  | `/catalog/sessions` | `{ "continuation"?: string }` |
  | `/catalog/session/timeline` | `{ "handle": string, "continuation"?: string }` |
  | `/catalog/session/statistics` | `{ "handle": string }` |
  | `/catalog/session` (select) | `{ "handle": string }` |

  The entry, actions and plan routes are unchanged by this specification.
  Select keeps its request and its success and unavailable bodies, and
  gains the `changed` body that ARS-024 section 6 already requires
  (section 2.1).
- **The one unavailable body** is `{"status":"unavailable"}`, byte for byte,
  for every kind of unavailability on every route (`src/session-journal.ts:38`).
- **Session identity** is ARS-022's `{ "handle": string, "title": string |
  null }`, exactly these two keys, in this order.
  - `handle`: 64 lowercase hexadecimal characters, issued per generation by
    this answer's own `issueAnswer` (ARS-024 section 13). No answer names
    a Session it did not admit in that same request.
  - `title`: `releasedTitle` of the native record that admitted that
    Session **in this request** (ARS-022 sections 2–4):

    | Position | Admitting record |
    | --- | --- |
    | rail row | that root's row in the native list page |
    | viewed Session (`session`) | its own admission read |
    | family note child, reported recipient | that child's row in F |

    `null` is shown as **Title unavailable**. An O3 (`this-instance`)
    answer always has `title: null` for every identity in it (DS-004 O3:
    "never a title").
  - **Title observations** (ARS-022 P3, unchanged; DS-004 at `5922dc8a`,
    "Session titles and lookalikes"):
    - a retained Timeline, a rail page, a select `ok` answer and a Recorded
      activity answer observe every identity they carry;
    - an O3 body is an accepted **missing-title** observation (`null`) for
      its Session and its included links ("The instance-only journal
      explicitly supplies missing titles");
    - the **subject-unavailable** reply, HTTP 200 with the exact body
      `{"status":"unavailable"}`, is **not neutral** on the routes that
      admit their subject natively: select (`/catalog/session`), Timeline,
      entry and statistics. It is a `null` observation for the request's
      own `handle` and clears that Session's name everywhere when it wins
      under P3, on a first or a later page;
    - **title-neutral** (no observation): an unavailable **rail** page; a
      Session's absence from a rail page or a family read; the actions and
      Plan routes, including their unavailable body; `changed` and
      `interrupted`, which carry no identity; a network failure, a non-200
      status, and a malformed answer.
- **Continuations.** Every non-null `continuation` on the rail, retained
  Timeline and O3 bodies is an opaque owner-table key of **exactly 64
  lowercase hexadecimal characters**, as the issuers produce it:
  `randomBytes(32).toString("hex")` in `src/session-catalog.ts:69` and
  `src/session-journal.ts:87–89` at `168b104`, and
  `src/session-roots-catalog.ts:100–102` at `ab2ff62`; the retained
  projection at `19b344a` uses its owner's `remember`. This is the format
  ADR-005 ("Continuation") and ADR-006 already state.
  - The page accepts exactly `^[0-9a-f]{64}$` for these three bodies. Any
    other value makes the answer malformed. The broader pattern at
    `4ac451f` (`CONT`, `src/dashboard-page.ts:271`) must be narrowed to
    this.
  - The page posts the token back unchanged and never parses it.
- **Closed key sets.** Every object has exactly the keys listed, in the
  order listed. The page treats any other shape as a malformed answer:
  - it makes no title observation from it (ARS-022 P3);
  - on Recorded activity it shows **Unexpected answer** (section 7).
- **Times on the wire** use the format of today's `recorded_at`.
  - A note's `created_at` is `new Date(time.created).toISOString()` of the
    native value.
  - `null` means "not comparable", never "unknown because hidden".
- **Store reads (owner side).** Each owner answer takes every outermost Loom
  Store read through the owned read of
  [ADR-016](../decisions/adr-016-owner-read-transaction-containment.md):
  `Store.ownerRead`, or the roots bridge's `decide` for registry decisions
  and the entry answer of section 4.4.
  - The owned read refuses, with no statement, a connection that is already
    in a transaction or cannot say.
  - It releases a value only after its own exactly named savepoint was
    released and the connection reports no transaction.
  - It hands an unconfirmed end to the Store's containment.
  - A refusal or a failed end is the owner's failed Store read: on the
    Timeline the failed L_f of section 4.1, on the entry route and
    statistics the unavailable answer of sections 4.4 and 7.
  - A dropped answer writes no continuation.
  - A Timeline answer for a viewed Session that is not admitted reads
    nothing from the Store.
  - No wire body changes.
- **Tracking presentation** (`tracking`). The owner decides it once per
  instance, when the reader binding settles (ADR-014 section 1, "Decided
  once"). It never varies by Session, call, error or link count (DS-004
  "Fixed coverage wording").
  - `true`: attribution labels and partitions are sent.
  - `false`: the `attribution` keys are `null` and figures are sent
    unsplit (section 7).

## 2. Rail: roots pages (`/catalog/sessions`)

```ts
type RootsPage = {
  status: "ok"
  rows: SessionIdentity[]                      // whole native pages; at most ROW_TARGET − 1 + NATIVE_PAGE_LIMIT = 69 admitted roots
  continuation: string | null                  // owner-sealed; never the native cursor
  coverage: "end-reached" | "more-available" | "scan-incomplete"
  empty: boolean
}
```

**Owner.** `NativeFamilyInventory.roots(continuation?)`
(`src/native-family-inventory.ts:53–58` at `f2743208`) gives
`{ rows, next, empty }`. Then:
- placement and admission run as today (ADR-004, ADR-011);
- each native page read is one observation (ARS-024 I3a), and each
  admitted row is issued through `issueAnswer`;
- `next` is kept only in the owner's continuation table
  (`CONTINUATION_BOUND` 64). The page sees an opaque string.
- `coverage` keeps its existing meaning. Under ARS-024 there is no handle
  cap, so `scan-incomplete` comes only from the scan bound (`src/session-catalog.ts:290`)
  or an aborted owner.

**Page size.** A response is made of **whole native pages**, as today
(`src/session-catalog.ts:16–20` and `:286–290` at `168b104`). `ROW_TARGET`
(20) is a stopping threshold, not a cap. After each native page the owner
stops at the first of:
- the native list has ended: `end-reached`;
- the rows shown in this response number at least 20: `more-available`;
- this response has read `SCAN_PAGE_BOUND` (6) native pages:
  `scan-incomplete`.

So a response holds at most 19 rows from earlier native pages plus at most
`NATIVE_PAGE_LIMIT` (50) from the last: **at most 69 rows**. It may hold
fewer than 20, including none, when it ends or hits the scan bound.

A native page is never cut. The native cursor resumes only at a native
page boundary, so rows dropped from a cut page could not be reached by any
continuation, and the owner keeps no offset within a native page. The
existing title tests rely on a 69-row response
(`tests/session-titles-native.test.ts:209–222` at `168b104`).

**`empty`** is `true` only when all of these hold:
- the request has no `continuation`;
- its first native read returned no row at all (`RootPage.empty`);
- `continuation` is `null`.

Otherwise it is `false`. A page whose rows were all refused is never
empty. The page shows "No top-level Sessions to show" only for
`empty: true`.

**Page.**
- Every page carries the rail copy "This list may be incomplete. Refresh
  to check for changes."
- Rows render in wire order; the page never sorts.
- The page accepts any `rows` length up to its existing bound `MAX_ROWS`
  (200, `src/dashboard-page.ts:240` and `:598` at `168b104`) and never
  assumes 20. A longer array is an unexpected answer, as today. Row cues
  ("Sessions · row n on this page") count the rows of the response, up to
  69.
- A handle already shown in this chain is not shown again: equal handles
  are the same lifetime, so this never merges lookalikes.
- Refresh drops the chain and posts `{}`.
- Rows are roots only. No child rows, counts or nesting appear.

### 2.1 Select (`/catalog/session`)

Select is a handle-only fresh read (ARS-024 section 6). Its bodies:

| Body | When |
| --- | --- |
| `{"status":"ok","title":string\|null}` | X is admitted by this read, and `issue` gives T2 or T3 with the request's own handle |
| `{"status":"changed"}` | X is admitted by this read, and the handle is superseded, or this read superseded it (T4). No title and no handle |
| `{"status":"unavailable"}` | Everything else: an unknown handle, T6, T7, X not admitted, a failed read, an ended owner |

- `changed` is byte-identical to the Timeline's `changed` body. The
  listener sends it as is, never spreading it into an `ok` body.
- `title` is `releasedTitle` of the record this read admitted.
- **Frontend.** The page at `168b104` does not call select; it opens a
  Session through the Timeline. A page that calls it shows "This view
  changed" for `changed`, and offers the named return or **Back to
  Sessions**. `ok` observes the title. The unavailable body is the
  subject-unavailable reply, a `null` observation for the request's
  handle (section 1). `changed` is title-neutral.

## 3. Timeline: retained answer (`/catalog/session/timeline`)

```ts
type TimelinePage = {                          // no "status" key, as today
  session: SessionIdentity
  scope: "retained"
  tracking: boolean                            // section 1
  family: "links" | "unavailable"              // fixed for the whole chain (ADR-013 rule 6)
  occurrences: Occurrence[]                    // at most 50, in merged order (ADR-013 rule 4)
  continuation: string | null
}

type Occurrence = FactOccurrence | NoteOccurrence

type FactOccurrence = {
  occurrence: "fact"
  dated: boolean                               // false: the final "Time unknown" group
  tied: boolean                                // shares (time class, time) with another occurrence
  attribution: "best-effort" | "provisional" | null
  fact: RetainedFact                           // today's released fact, unchanged
}

type NoteOccurrence = {
  occurrence: "note"
  dated: boolean
  tied: boolean
  attribution: "provisional" | null
  created_at: string | null                    // null exactly when dated is false
  child: SessionIdentity
}
```

**`RetainedFact`** is exactly today's `releasedRetainedFact`
(`src/retained-journal.ts:715–717` at `f2743208`): `kind`, `recorded_at`,
`agent`, `entry`, the per-kind keys, and on tool-call facts `dispatch`.
`dispatch` follows ARS-023 B10 unchanged:

```ts
dispatch: null | { outcome: "completed" | "error" | null,
                   reported_recipient: null | SessionIdentity }
```

- A non-null `reported_recipient` appears only on a `subagent` start that
  B6 bound with a usable control. The bound child must be a member of F in
  this answer, and its identity is that member's.
- With `family: "unavailable"`, every `reported_recipient` is `null` and
  there is no note.
- **Recipient class.** The class is `recipientLifetime` (ADR-014 section
  7). It is computed only on this fresh read, against the child's **last**
  generation, and **without** ARS-024 section 7.3's positional downgrade
  (ARS-024 section 7.3, "Scope of the downgrade"):

  | Child c's current generation G | Reported-child mark on the finish | Class | `reported_recipient` |
  | --- | --- | --- | --- |
  | g = 0, or `sep(G)` holds | comparable and equal to c's `cur` | matched, if B6's other conditions hold | c's identity |
  | g ≥ 1 and not `sep(G)` | comparable and equal, finish `seq` ≤ `openHw` | unestablished | `null` |
  | g ≥ 1 and not `sep(G)` | comparable and equal, finish `seq` > `openHw` | unestablished | `null` |
  | any | comparable and unequal | different | `null` |
  | any | an `error` finish: no lookup and no mark (ADR-014 section 7 rule 1; ARS-023 B1 condition 2, H15) | never a candidate | `null`; `dispatch.outcome` stays `"error"` |
  | any | none; c's `cur` unknown; c admitted under a generation that is not its last; or c's `cur` and generation not from this answer's own issuance of c (a cached reference with the same ID, generation or handle) | unestablished | `null` |

  An unbound call keeps its `dispatch.outcome`, its start and finish facts
  keep their own attribution, and c's family note is unaffected when c is
  in F. The third row is the case of question `0ac746f9`, ruled by the
  critic (session `ses_d772a4144ffe4sbhpKSTjQ9VC1`): the equal-tag veto
  holds regardless of the finish's `seq`, because a delayed observation of
  an earlier generation can commit after `openHw`. The isolated projection
  at `19b344a` (`src/retained-timeline.ts:187`) classified it through
  `classifyFresh`, which applies the downgrade. Its successor `cd34e81`
  uses the position-free `sep` veto and a confirmed fingerprint key
  (targeted static review `88bfa069`); the owner's R7 proof and the
  completed-only status and consumer integration (`f520b4c`) are still
  owed. The ARS-023 U3 and D27 consumer cases are in ARS-023 amendments 4
  and 5 (R1–R11).

The `parent` and `children` keys of today's body are **removed**. The
header grid of family links goes. Family navigation is the notes and
recipients, and the return comes from the page's own history (DS-004:
"usable immediate-parent Timeline navigation as one outcome").

**Attribution** (ADR-013 "Identity"; ADR-014 section 5).
- A matched fact is `"best-effort"`. DS-004's label is "Session
  attribution: best effort".
- An unestablished fact is `"provisional"`: "Provisional · Session
  attribution not established".
- A different fact is **never sent**. `readDispatchPage` already drops it
  from J(b) (`src/dispatch-recipient.ts` at `f2743208`, `joined`).
- A note is `"provisional"` only when ADR-014 section 4 establishes a known
  replacement of X; otherwise it is `null`. The note is family
  relationship only ("Family relationship only"), not an attributed fact.
- With `tracking: false`, every `attribution` is `null`.

**Order and groups** come from `readOccurrencePage`
(`src/occurrence-sequence.ts:144` at `f2743208`). `dated` and `tied` are
its `PlacedOccurrence` fields, unchanged.
- A page holds at most 50 occurrences (`SESSION_TIMELINE_LIMITS.page`) and
  never ends inside a tie group, unless the group alone is longer.
- The page renders:
  - a group of `tied` occurrences with "Relative order unknown";
  - undated occurrences under **Time unknown**. An undated note reads
    **Child Session · placement unknown**;
  - a dated note as **Child Session created**, "Family relationship only".
- The page never moves an occurrence between groups, and never interleaves
  pages.

**Family mode.**
- `family` is decided on the first page and repeated unchanged on every
  later page (ADR-013 rule 6; `Modes.family` of the stored position).
- `"unavailable"` covers an over-limit F, an unavailable read and a failed
  placement alike. The page shows **Child Session navigation unavailable**
  beside Timeline. Nothing on the wire tells the causes apart.
- The dispatch mode (`recipients` or `outcomes-only`) is **not** sent. An
  outcomes-only chain simply has null recipients.

**Owner projection** (components at `f2743208`).
1. `NativeFamilyInventory.family(X)`. `over-limit`, or a failure, gives
   `FamilyRead { status: "over-limit" | "failed" }`. The family's `raw`
   count never leaves the owner.
2. Placement and B1 for every child. F is one observation, and every
   admitted child is issued through `issueAnswer`. That gives
   `FamilyMember { child, lifetime: handle, created, handle }`: under
   ARS-024 the lifetime tag is the generation handle.
3. `readDispatchPage`, then `releaseDispatchPage` with the
   `GenerationGuard` bound to `registry.current` (ARS-024 section 13), and
   the release mapping of ARS-024 section 9.
4. Map each `DispatchItem`:
   - a fact gives a `FactOccurrence`, whose `fact` is
     `releasedRetainedFact`;
   - `item.dispatch.handle` becomes the recipient's `SessionIdentity`
     (from the member's F row);
   - a note gives a `NoteOccurrence`, whose `child` is the member's
     identity.
5. The `DispatchPosition` goes into the owner's continuation table
   (`JOURNAL_CONTINUATION_BOUND` 64). The page gets an opaque string.

## 4. Timeline: outcomes and their precedence

### 4.1 One ordered decision per request

The owner decides the body in this order. The first match wins. Steps 1–5b
are ARS-024 section 6 (fresh read), with ARS-023 B8's split between an
established loss and a transient failure; steps 6–10 are ARS-024 section 9
(the release table), applied only when steps 1–5b did not decide.

| # | Condition | Body |
| --- | --- | --- |
| 1 | The handle is unknown (malformed, never issued, another owner instance, or the owner has already ended), or the continuation is unknown or evicted | unavailable |
| 2 | X's `issue` in this request gives T6 or T7 | unavailable (the page retries) |
| 3 | The continuation is an O3 continuation and X is admitted now (a scope switch) | `changed` |
| 4 | X is admitted now, and the handle is **superseded**, or superseded by T4 in this request | `changed`. The body carries no handle; the new generation's handle appears only in later answers that name X |
| 5a | **Established loss by refusal:** X's admission read in this request completed and refused X (current or superseded handle; the module's `owner.status` `lost`). That includes a **positive absence**, the host's own not-found rejection for X's ID (4.3), and a record that was read but not admitted, such as X moved out of scope | the **journal rule**. On a later retained page the chain ends and its rows are cleared (ARS-023 B8 precedence 1) |
| 5b | **Transient admission failure:** X's admission read, or the request's ledger boundary read, failed without completing (`owner.status` `failed`): any rejection that is not a positive absence (4.3) | later **retained** page: `interrupted` **only if** the request handle's generation is still current at the final release (`GenerationGuard.callerCurrent()`); the rows shown stay and Retry posts the same continuation (ARS-023 B8 precedence 3, V1; `src/dispatch-recipient.ts:264–269` at `3f219600`). If it is no longer current, 5b does not apply and step 6 decides. First page: the journal rule, as today. O3 continuation: served as O3 (4.2) |
| 6 | Release row 1: the module returns `lost`, or X's generation is superseded at the final release under **any** module status, including after a failed admission read (ARS-024 section 9 row 1; `src/dispatch-release.ts:34–39` at `3f219600`) | The journal rule as ARS-024 section 6 reads it for a superseded handle: X admitted in this request gives `changed`, as step 4; otherwise the journal rule (O3 or unavailable). The chain ends and superseded content is cleared either way |
| 7 | Release row 2: the module returns `changed` (later page only) | `changed` |
| 8 | Release row 3: `interrupted` on a later page; `unavailable` on a first page | later page: `interrupted`. First page: unavailable (X was admitted, so the journal rule gives no O3) |
| 9 | Release row 4: a release stop, or a status the module cannot return (ARS-024 section 9) | later page: `interrupted`. First page: unavailable, **with no O3 fallback** |
| 10 | Release row 5 | `TimelinePage` |

**The journal rule** (today's `release` in `src/session-journal.ts`, with
ARS-024's filters):
- X is not admitted, or a completed admission refused it: an O3 body (4.2)
  when this instance witnessed rows that the request's reference may show
  under ARS-024 section 7.2; otherwise the unavailable body;
- X is admitted: never O3. A retained continuation whose admission read
  completed and refused X goes to this rule (step 5a), so it becomes a
  fresh fallback, not a scope-switch `changed`. A retained continuation
  whose admission read failed reaches this rule only when the request
  handle's generation is no longer current at the final release (step 6);
  while it is still current, the answer is `interrupted` (step 5b).

**Page handling.**

| Body | On a first page | On a later page |
| --- | --- | --- |
| `TimelinePage` | Render | Append |
| `changed` | The handle names a superseded lifetime. Show "This view changed". Offer the named return or **Back to Sessions**; do not reload this handle | "This view changed. Reload the current version." Clear the chain; the reload posts a fresh first page with the same handle, and its answer is handled by this table's first-page column. Never splice |
| `interrupted` | — (never sent) | Keep the rows shown; Retry posts the **same** continuation |
| unavailable | "History unavailable"; offer **Back to Sessions** | Same, and clear the chain |
| O3 body | Render as an O3 chain | After a **retained** continuation: a **fresh fallback**; discard the retained chain and render this as a new first page of an O3 chain. After an **O3** continuation: append it to the O3 chain (4.2) |

An aborted owner leaves the request to the route's existing abort handling
(ARS-024 section 9 `[unverified]`).

### 4.2 O3 body (`scope: "this-instance"`)

```ts
type WitnessPage = {                           // no "status" key
  session: SessionIdentity                     // title always null
  scope: "this-instance"
  tracking: boolean
  parent: SessionIdentity | null               // today's witness family link; title null
  children: SessionIdentity[]                  // today's witness family links; titles null
  facts: WitnessFact[]
  continuation: string | null
}
type WitnessFact = {
  kind: string                                 // today's released witness fact
  recorded_at: string
  agent: string
  attribution: "best-effort" | "provisional" | null
}
```

- **Rows shown** follow ARS-024 section 7.2 for the request's reference:
  - a row bound to `{id, g}` whose effective mark is matched inside W(G)
    is `"best-effort"` ("shown" in V17);
  - a qualified row, such as an unbound row or a row bound to G with a
    null fingerprint (V17, V17b, V31), is `"provisional"`;
  - an excluded row, such as one bound to another generation, is **not
    sent**.
- With `tracking: false`, `attribution` is `null`. Exclusion by binding
  still applies, because it needs no fingerprint.
- `parent` and `children` are today's witness family links (ADR-005 §B),
  filtered by the same section 7.2 rules. As today, they are read only for
  a request **without** a continuation (`src/session-journal.ts:275–277`
  at `f2743208`). Every later O3 page, and every fresh fallback answering
  a retained continuation, has `parent: null` and `children: []`. They are
  not retained-family notes, and an O3 body has no notes, recipients or
  `family` key.
- **These are witness-only eligible links, not a header-grid exception.**
  Section 3 removes the header grid of family links from the retained
  Timeline. ARS-025 fixes only these O3 keys and their filtering. Their
  presentation is DS-004's "Instance-only family navigation (O3)" at
  `5b89006`: one **Family links · time unknown** list inside Timeline,
  after the loaded entries, with **Open parent Session** first and **Open
  child Session · link n** in supplied order. Empty `parent` and
  `children` on a later O3 page neither retract nor repeat the first
  page's links. Their return keys are in section 6.
- **O3 continuation.** An O3 body's `continuation` continues the O3 chain
  ordinarily (ADR-005 §B paging), and the page **appends** each later O3
  page. Each later O3 page runs steps 1–5b again:
  - while X is not admitted, whether its admission read refused it or
    failed, it is served as O3;
  - once X is admitted again, the continuation belongs to the other scope,
    so step 3 gives `changed`, and a fresh first page gives the retained
    Timeline;
  - a witness range that was revised under the continuation is `changed`;
    any other witness failure is unavailable, as today.
- **Fresh fallback versus continuation.** An O3 body sent in answer to a
  retained request (steps 5a or 6) is always a first page of a new O3
  chain. It never continues the retained chain, and its continuation is an
  O3 continuation.

### 4.3 Positive absence versus transient failure (X's admission read)

Only a rejection that the reviewed host build itself uses for "this
Session does not exist" counts as a completed refusal. A guess from a
generic rejection does not (stock observation `04b34a51`; ADR-012
profiles).

| X's `get(id)` | Class | Step |
| --- | --- | --- |
| Returns a record with `id` equal to X's ID, and placement admits it | admitted | — |
| Returns a record that is not admitted: another ID, outside this project, workspace or directory (X moved), or placement refuses it | completed refusal | 5a |
| Rejects with the **positive-absence shape of this instance's ADR-012 profile**: an object whose `_tag` is exactly the string below, whose `name`, if present, is the same string, and whose `sessionID` is a string equal to X's ID | completed refusal: positive absence | 5a |
| Any other rejection: another build's tag, another or missing `sessionID`, a `SchemaError`, an abort, a timeout, a storage or transport error, a non-object | transient failure | 5b |
| Returns a record without a valid creation time, or placement is unavailable | transient failure | 5b |

| ADR-012 profile | Positive-absence `_tag` | Source |
| --- | --- | --- |
| 2.5.1 | `"Session.NotFoundError"` (internal error, not normalized by the adapter) | `04b34a51`: never-created ID, and after a removal before recreation |
| 2.6.1 | `"SessionNotFoundError"` (the promise adapter's protocol error) | `04b34a51`; `packages/plugin/src/promise/adapter.ts:226,325` at `v2.6.1`; the 2.6.1 record, A10 |

- Each instance matches only its own profile's tag. A tag from the other
  build is a transient failure.
- Admission is unchanged: any rejection still means "not admitted"
  (ADR-012; `src/session-catalog.ts:150–162`). This table only decides
  which step of 4.1 applies on the Timeline.

**Precedence that follows.**
- **Retained continuation, positive absence:** step 5a. The journal rule
  gives a fresh O3 first page when witness rows can be shown, otherwise
  the unavailable body. The chain ends and is cleared; it is **never**
  `interrupted`, so a Session that no longer exists never leaves the
  reader with a Retry that cannot succeed.
- **Retained continuation, transient failure:** step 5b (`interrupted`
  while the caller's generation is current at release), otherwise step 6.
- **First page:** the journal rule in both cases, as before.
- **O3 continuation:** served as O3 in both cases (4.2). A fresh O3 first
  page, requested without a continuation, also follows the journal rule.
- A transient failure that repeats is `interrupted` each time. The reader
  keeps **Back to Sessions** (DS-004), and no retry count is kept.

### 4.4 Entry detail (`/catalog/session/entry`)

The request stays `{ "handle": string, "entry": string }`. The body stays
`{ session, entry: { kind, recorded_at, agent, work, attribution, ...per-kind keys } }`
(`src/session-journal.ts:321`, `releasedEntry` at `1eb9001`), with one
added key, `attribution`, after `work`. The owner method for the question
link is `src/entry-question-link.ts` at `c1c64e0`. This section adds no
permission: each rule below is ADR-014 section 5 ("Journal and entries")
or ARS-024 sections 6 and 9.

**Answer for X (ARS-024 section 6, fresh read).** First match wins:
1. Unknown handle, or an entry handle that does not open for X:
   unavailable.
2. X's `issue` gives T6 or T7: unavailable.
3. X is admitted, and the request's handle is superseded or this read
   superseded it (T4): `{"status":"changed"}`, byte-identical to the
   Timeline's. No entry content, link or title is released.
4. X is not admitted, or its read failed: unavailable, as today. The entry
   route has no O3 fallback.
5. Otherwise the requested entry is classified (below).

**Requested entry.** Its class is section 7.3 of ARS-024 against X's
`cur`, on the entry's own effective mark and position (a finish matched
exactly to its start takes the start's, ARS-024 section 7.1):
- **matched:** released, `attribution: "best-effort"`;
- **unestablished:** released, `attribution: "provisional"`, shown
  "Provisional · Session attribution not established";
- **different:** not released. "Entry handles open only for rows that are
  shown" (ADR-014 section 5), so the answer is unavailable, exactly as for
  an entry that is not eligible;
- tracking off (section 1): released with `attribution: null`.

**Links in the entry.**

| Slot | Rule |
| --- | --- |
| `start`, `finish`, and each `links` citation naming X's own record r | ARS-024 rule 1: `{ session: null, entry, kind, recorded_at }` only if r is eligible in this answer's own journal read **and** r's fresh class against X's `cur` is not **different**. An unestablished r keeps the link. Otherwise the slot is `null` and a citation is left out of `links`, as today's no-handle path |
| A `start`, `finish` or citation naming another Session | No link, as today: cross-Session citations are not linked (ADR-007) |
| `question`, same Session | Rule 1, as above |
| `question`, another Session t | ARS-024 rule 2: t's generation handle only with t's own fresh admission in this answer (T1, T2 or T4), a known `cur(t)`, the question's own **direct** author mark comparable and equal to it, an established history and section 7.3 matched, and t's generation still last at the release. Otherwise `question: null`, and the copied choice label is withheld with it; the answer's own text and reason stay (rule 3) |

`c1c64e0` applies rule 1 to the question slot only, and keeps `start`,
`finish` and citations "as today". Those slots must also pass rule 1's
not-different check.

**Page.**
- `changed`: "This view changed". Offer the named return or **Back to
  Sessions**, as for a first-page Timeline `changed` (4.1). Do not post
  this handle again. It is title-neutral (section 1).
- The unavailable body is the subject-unavailable reply: a `null` title
  observation for X (section 1). The page keeps its existing handling of
  an unavailable entry (DS-004 "Read fails or target disappears").
- `attribution` is shown as on the Timeline. The page validates it as one
  of the three values, and treats any other value as a malformed answer.
- A withheld link shows the entry's activity without a control, and no
  reason.

## 5. Continuation rules (owner)

- The continuation string is an owner table key, never state. Its value is
  the `DispatchPosition`: `sequence` (count, boundary key, C_seq prefix and
  group hash), `out` (C_out), `bind` (C_bind), `lifetime` (X's generation
  handle) and `modes`.
- A later page recomputes the whole sequence in its own snapshot. The
  module decides `page`, `changed` or `interrupted` (ARS-023 B8). The
  release mapping decides the body (section 4).
- `lifetime` differing from X's current generation is an established loss
  (`readDispatchPage`: `owner.lifetime !== after.lifetime`).
- An evicted or unknown continuation gives the unavailable body, as today.

## 6. Handles, titles and return (page)

- **History state** holds handles, the view and return keys only. It never
  holds a title, entry text or count (DS-004; ARS-022 P6). Addresses carry
  none of these either.
- **Title states.** ARS-022 P3 applies per handle: the request **sent last**
  wins. Every mounted name is pinned (ARS-022 8.6; ADR-013 rule 8):
  - the rail;
  - the heading;
  - every note and recipient control, across all loaded pages (up to 2,000
    notes);
  - named returns.
- **Link cues.** The page numbers the displayed child controls (notes and
  reported recipients) from 1, in reading order across loaded pages:
  "Open child Session · link n". O3 witness child links are numbered
  separately, from 1, in `children` order (DS-004 at `5b89006`). The rail
  uses "Sessions · row n on this page". Cues are page-side only and never
  sent.
- **Return key.** When the reader opens a child control, the page stores
  one of:

  ```ts
  type ReturnKey =
    | { parent: string                         // the parent's handle
        control: "recipient"
        entry: string                          // the call's fact.entry, the sealed entry handle
        child: string                          // the recipient's handle
        outcome: "completed" | "error" | null  // the call's dispatch.outcome
        attribution: "best-effort" | "provisional" | null
        hint: number }                         // 0-based position in the loaded chain; a hint only
    | { parent: string
        control: "note"
        child: string                          // the child's handle: one note per child lifetime per chain
        attribution: "provisional" | null
        hint: number }
    | { origin: string                         // the handle of the O3 Session whose list held the control
        control: "witness"
        direction: "parent" | "child"          // O3 `parent` or an entry of O3 `children`
        target: string                         // the destination's handle
        hint: number }                         // 0-based index in `children`; 0 for the parent; a hint only
  ```

  `parent` in the first two shapes is the originating Session, which for
  those controls is always the parent. A witness control can lead up as
  well as down, so its originating Session is named `origin`: following
  **Open parent Session** stores the child as `origin`, and the return
  retraces that visit (DS-004 "Open and return").

- **Why these identities are stable.**
  - An entry handle is sealed deterministically: the same row, with the
    same stored bytes, has the same handle for the owner's lifetime
    (`src/session-catalog.ts:101–110`, `:180–187` at `f2743208`). A changed
    row has a new handle.
  - A child handle names one generation (ARS-024). A replaced child has a
    new handle.
  - The ordinal alone could land on another call with identical text after
    earlier occurrences changed (DS-004 "Distinguish repeated calls ... by
    occurrence, relationship and destination"), so it never identifies.
- **On Back**, the page posts a fresh first page for the originating
  Session (`parent` or `origin`) and searches:
  - **recipient:** in a **retained** chain, loading pages in order until
    the chain ends: a fact with `fact.entry === entry` whose
    `dispatch.reported_recipient.handle === child`, with equal `outcome`
    and `attribution`;
  - **note:** in a **retained** chain, likewise: a note with
    `child.handle === child` and equal `attribution`;
  - **witness:** in the **O3** first page only, because witness links come
    only on a first page: for `direction: "parent"`, `parent.handle ===
    target`; for `"child"`, an entry of `children` with `handle ===
    target`. No later page is read for it.

  Each kind matches only its own source. A retained note or recipient never
  stands in for a witness control, or the reverse, even with an equal
  handle (DS-004: "Retained notes, reported links and witness controls
  never substitute for one another").

  `hint` only decides which loaded page to reveal first while searching.
  It never accepts an occurrence that does not match. A rename alone is not
  a change. The reader can interrupt the search; delayed focus and scroll
  are then cancelled (DS-004).
- **During the search** (cursors and titles):
  - each page is an ordinary request under section 4, with its 64-hex
    continuation; title observations follow section 1 (P3);
  - `interrupted` keeps the progress made, offers **Retry** with the same
    continuation and resumes the search, not a restart or a catalog outage;
  - `changed`, or a fresh fallback that switches scope, ends the search as
    "no match".
- **No match**, or an origin answer in the other scope (a retained origin
  that now answers O3, or an O3 origin that now answers retained): announce
  "This view changed". Focus goes to the nearest surviving control in that
  entry, otherwise the Timeline view control. A lost witness control has no
  entry, so focus goes to the Timeline view control, never to a
  neighbouring child. Only an **unavailable** origin offers **Back to
  Sessions**; a usable O3 answer is not an unavailable origin. A
  replacement is never followed, and a link is never replayed from
  history.

## 7. Recorded activity (`/catalog/session/statistics`)

```ts
type RecordedActivity = {
  session: SessionIdentity
  scope: "inclusive" | "own"
  tracking: boolean
  tools: { state: "not-counted" } | ({ state: "counted" } & Split<ToolCounts>)
  team: { state: "not-counted" } | ({ state: "counted" } & Split<TeamCounts>)
}

// tracking true: both partitions; tracking false: one unsplit partition
type Split<T> = { attributed: T; provisional: T } | { recorded: T }

type ToolCounts = {
  tool_calls_recorded: number                  // finished tool calls, all tools
  skill_tool_calls: { completed: number; error: number }
  skill_loads: number                          // 0 is a recorded zero
  by_skill: { skill: string; count: number; content_check: ContentCheck }[]
  by_agent: { agent: string; count: number; content_check: ContentCheck }[]
  by_work:  { skill: string; agent: string; work: { action: string; task: string | null } | null;
              count: number; content_check: ContentCheck }[]   // one row per finest group; task: the recorded task node ID
}
type ContentCheck = { included: number; not_included: number; not_checked: number }
type TeamCounts = { entries: number; by_agent: { agent: string; entries: number }[] }
```

**Scope** (from `consolidateStatistics`, `src/consolidated-statistics.ts:81–85`
at `f2743208`):

| Component status | Wire | Page |
| --- | --- | --- |
| `subtotal` | `scope: "inclusive"` | "This Session and eligible descendants", and **Subtotal · counted Sessions only** beside every figure and breakdown |
| `selected-only` | `scope: "own"` | **Combined figures unavailable**, then **This Session only · descendant coverage unknown** in place of the inclusive scope |
| `unavailable` | the unavailable body | **Recorded activity unavailable**, and **Team counts unavailable** |
| — (X is admitted, and the request's handle is superseded or this request superseded it, T4; ARS-024 section 6) | `{"status":"changed"}` | See "Changed" below |

**Changed.** Statistics is a handle-only route of ARS-024 section 6, so a
superseded handle never shows figures of X's current lifetime. The owner
decides this from its one issuance, before any figure is read
(`src/session-statistics-owner.ts` at `ba59f57`). The body is
byte-identical to the Timeline's `changed`. The page:
- shows "This view changed" in the Recorded activity panel, with no
  figure, breakdown, Team count or Retry, and offers the named return or
  **Back to Sessions**, as for a first-page `changed` on the Timeline
  (4.1). It does not post this handle again, because that answer would be
  `changed` again;
- treats it as title-neutral (section 1);
- does not clear any other panel of the view because of it: each answer
  decides only its own panel.

DS-004 has no Recorded-activity-specific wording for this state, so the
page uses its general "This view changed" copy. The designer may refine
the wording; the behavior above is the contract.

- `counted_sessions` and `omission` are **not sent**. The figure is always
  a subtotal (U2). DS-004 gives no wording for an established omission, so
  none is shown; this ARS sends nothing extra.
- **Which limit gives which scope** (ADR-013 rule 7, unchanged):
  - over-limit F at any node, more than R_max raw rows, a second arrival,
    or a known replacement: `selected-only` (`scope: "own"`), or
    unavailable when X itself cannot be counted;
  - reaching N_max = 500 descendants read, or the budget B: still
    **inclusive**, a subtotal. An omission there is only an internal fact
    (`more_eligible_unread`, `omission`) and is never sent;
  - the one N_max or B case that becomes `own`: a member that was read
    and used one of the bounded places is ineligible in the final
    snapshot. A hidden member must not decide which visible ones count
    (`src/family-settlement.ts` at `ba59f57`);
  - exactly 500 members, or exactly B entries, with nothing left, is not
    an omission.
- **Handles.** The answer **sends** no handle other than `session`. The
  per-child `members` list of today's body is removed, so statistics
  never become a second family path (DS-004). To qualify counted
  lifetimes, the owner still runs one registry issuance per answer over X
  and the descendants the walk read (ARS-024 L1). That records at most one
  generation, with its private registry handle, per lifetime. It is never
  sent. A repeated visit finds the same generations (T2) and allocates
  nothing, so registry memory grows with distinct lifetimes read, not with
  visits.

**Attribution is separate from scope** (BR-012; DS-004 "Scope and
attribution answer different questions").
- With `tracking: true`, every counted block has `attributed` (matched
  facts) and `provisional` (unestablished facts). Each partition reconciles
  on its own. Different facts are never counted.
- The page shows "Attributed · best effort: n" and "Provisional · Session
  attribution not established: m" for each measure, team count and
  breakdown, and keeps both labels in closed summaries and speech. It never
  shows a sum as the Session's own figure.
- With `tracking: false`, `recorded` is the single block, without labels.
- **A supported zero versus not counted or unknown.** `state` is the
  component's, decided over both partitions together:
  - `tools` is `not-counted` when no finished tool call and no load was
    counted, and `team` when no entry was counted (`figuresOf`). The page
    shows **Not counted**, never 0 (ARS-020: "not counted is never zero");
  - inside `state: "counted"`, a partition with no facts of a measure
    shows a recorded **zero**: a supported answer about counted Sessions;
  - descendant figures under `scope: "own"`, and everything under the
    unavailable body, are **unknown**. The page never shows them as zero
    and never fills a split with zeros.
- **No omission is disclosed.** BR-012 does not require one. The subtotal
  qualification stands for every inclusive answer.

**Ordering and grouping** (owner).
- `by_skill`, `by_agent` and team `by_agent` are the component's
  `by_skill`, `by_agent` and `team.by_agent`, in the component's order: by
  skill name and by agent label (`src/consolidated-statistics.ts:192–217`
  at `f2743208`). The owner does not re-sort.
- `by_work` is the component's **`groups`**: ARS-020's finest groups,
  keyed by the skill, the shown agent and the **recorded** Action and task
  IDs (`figuresOf`, line 183). Each row is `{skill, agent, work, count,
  content_check}` of one group, in the component's order (skill, agent,
  then ARS-020's work order). This is the same row shape as today's
  `groups` (`releasedSkillStatistics`).
  - Two groups with the same visible `work` text stay two rows. Rows are
    never merged by label (DS-004 "Preserve distinct lookalike groups").
  - The component's own `by_work` rollup (`WorkRollup`) is **not** sent.
- **IDs in `work`.** The recorded **Action ID** is never sent. The
  recorded **task node ID** is sent, verbatim, as `work.task`, exactly as
  today's statistics and entry routes send it. This is not a new release:
  ADR-007's class table shows "Work (Action and task)" as "Action title
  (current, as in Plan view) and task node ID" from the row's `node_id`,
  and ARS-020 ("Seam", "Wire") uses that derivation (`src/retained-journal.ts:345`
  and `:662`; the page shows it as "· task" in `src/dashboard-page.ts:1568–1569`,
  both at `168b104`). Precisely:
  - `work` is non-null only when the recorded Action's title may be shown.
    Then `work.task` is the receipt's recorded `node_id` string, or `null`
    when the receipt recorded no task ("no task selected");
  - when `work` is `null` ("No work shown"), neither ID is sent, even when
    one was recorded;
  - no task title, Plan revision or other node field is sent in
    statistics.
- **Grouping is by the recorded IDs, never by the wire values.** Two groups
  with equal `work`, for example `{"action":"Cache","task":"t1"}` under two
  different recorded Actions with one title, stay two rows, as do groups
  with `work: null` for different reasons. The page never merges or
  compares rows by `work` (BR-012; DS-004 "Preserve distinct lookalike
  groups"). Shared fixtures include such a pair.

**Page validation.** Within each partition:
- each `by_skill`, `by_agent` and `by_work` sums to `skill_loads`;
- each row's `content_check` sums to its `count`;
- team `by_agent` sums to `entries`.

A violation, or any other shape, shows **Unexpected answer** with no
numbers. A network failure or non-200 shows **Couldn't read recorded
activity** with Retry. The page shows its own receipt time as the read
time.

**Required component change (owner).** `consolidateStatistics` must count
partitions inside one budget:
- `EligibleFact` gains `attribution: "attributed" | "provisional"`;
- which Sessions are counted is decided once, over all facts (the existing
  budget rule);
- each figure is then tallied per partition, giving `Split`.

Two separate calls are not equivalent: a Session could fit one
partition's budget and not the combined one. Without tracking the owner
labels every fact `provisional` and serializes that block as `recorded`.
That is the one interface change this specification requires.

## 8. Limits

| Limit | Value | Source | Wire effect |
| --- | --- | --- | --- |
| Family A, raw immediate rows | 2,000 (`FAMILY_CHILD_LIMIT`) | BR-010, BR-012 | over it: `family: "unavailable"`; statistics own-only |
| Raw rows per walk | 20,000 (R_max) | BR-012 | statistics own-only; links unchanged |
| Descendants read | 500 (N_max) | ADR-013, S-W may adjust | inclusive subtotal; own-only only if a read member is lost in the final snapshot (section 7) |
| Eligible entries | B = ARS-020 row budget | ADR-013 | inclusive subtotal; own-only only if a read member is lost in the final snapshot (section 7) |
| Timeline page | 50 occurrences | `SESSION_TIMELINE_LIMITS.page` | `continuation` |
| Rail page | Whole native pages: stop after the native page that reaches 20 rows (`ROW_TARGET`); at most 69 rows (19 + `NATIVE_PAGE_LIMIT` 50); at most 6 native pages (`SCAN_PAGE_BOUND`) | ADR-004; `src/session-catalog.ts:16–20` | `continuation`; `scan-incomplete` at the scan bound |
| Continuations kept | 64 per table | today | an evicted one is unavailable |
| Title | 512 UTF-16 units | ARS-022 | longer is `null` |
| Request body | 1,024 bytes | listener | 404 |

No response states a limit, a raw count or which limit applied.

## 9. Parallel work

- **Owner:**
  - the projection of sections 2, 3, 4 and 7 over the named components;
  - the continuation tables;
  - the `consolidateStatistics` partition change;
  - route tests on the fake host with the closed key sets.
- **Page:**
  - rendering, groups, cues, title states, pinning, return keys and
    validation (sections 2, 3, 4, 6 and 7);
  - all of it against fixture bodies built from these shapes, including
    `family: "unavailable"`, `tracking: false`, `changed`, `interrupted`,
    an O3 body on a later page, `scope: "own"` and a sum violation.
- **Shared fixtures:** the bodies of section 10, plus one JSON body per row
  of the tables in sections 4 and 7. Both sides test
  against the same files.
- **Not unblocked here:** activation, F4 and F5 integration (ADR-014 holds;
  ARS-024 Confirmation). ARS-024's pure-model gate passed (run `0c56429e`,
  critic QA `01cf4ea4`); it approves the model only.

## 10. Example bodies (exact observed wire)

Each example is the complete response body as the listener sends it,
shown pretty-printed; the wire has no whitespace. Handles are shortened
here as `"h_X…"`, and continuations as `"c_1…"`; on the wire each is 64
lowercase hexadecimal characters. Entry handles are shortened as
`"e_…"`.

**Rail, first page.**

```json
{"status":"ok","rows":[{"handle":"h_X…","title":"Fix cache expiry"},{"handle":"h_Y…","title":null}],
 "continuation":"c_1…","coverage":"more-available","empty":false}
```

**Select.**

```json
{"status":"ok","title":"Fix cache expiry"}
{"status":"changed"}
{"status":"unavailable"}
```

**Rail, confirmed empty.**

```json
{"status":"ok","rows":[],"continuation":null,"coverage":"end-reached","empty":true}
```

**Timeline, retained first page with tracking.** The `subagent` start is
bound to child c. Two claims are tied. Child d has a dated note, and
child e an undated one.

```json
{"session":{"handle":"h_X…","title":"Fix cache expiry"},
 "scope":"retained","tracking":true,"family":"links",
 "occurrences":[
  {"occurrence":"fact","dated":true,"tied":false,"attribution":"best-effort",
   "fact":{"kind":"tool-started","recorded_at":"2026-12-18T10:00:00.000Z","agent":"coder","entry":"e_1…","tool":"subagent",
           "dispatch":{"outcome":"completed","reported_recipient":{"handle":"h_c…","title":"Run tests"}}}},
  {"occurrence":"fact","dated":true,"tied":true,"attribution":"best-effort",
   "fact":{"kind":"claim","recorded_at":"2026-12-18T10:01:00.000Z","agent":"coder","entry":"e_2…","excerpt":"Cache fixed","truncated":false}},
  {"occurrence":"fact","dated":true,"tied":true,"attribution":"provisional",
   "fact":{"kind":"claim","recorded_at":"2026-12-18T10:01:00.000Z","agent":"coder","entry":"e_3…","excerpt":"Tests pass","truncated":false}},
  {"occurrence":"note","dated":true,"tied":false,"attribution":null,
   "created_at":"2026-12-18T10:02:00.000Z","child":{"handle":"h_d…","title":"Run tests"}},
  {"occurrence":"fact","dated":true,"tied":false,"attribution":"best-effort",
   "fact":{"kind":"tool-finished","recorded_at":"2026-12-18T10:05:00.000Z","agent":"coder","entry":"e_4…","tool":"subagent","status":"completed","dispatch":null}},
  {"occurrence":"note","dated":false,"tied":false,"attribution":null,
   "created_at":null,"child":{"handle":"h_e…","title":null}}],
 "continuation":null}
```

The two child controls are "link 1" (the recipient c) and "link 2" (the
note for d), then "link 3" (e). Opening link 1 stores
`{"parent":"h_X…","control":"recipient","entry":"e_1…","child":"h_c…","outcome":"completed","attribution":"best-effort","hint":0}`.

**Timeline, family unavailable and no tracking.** No note, no recipient
and no attribution; the dispatch outcome is still sent.

```json
{"session":{"handle":"h_X…","title":"Fix cache expiry"},
 "scope":"retained","tracking":false,"family":"unavailable",
 "occurrences":[
  {"occurrence":"fact","dated":true,"tied":false,"attribution":null,
   "fact":{"kind":"tool-started","recorded_at":"2026-12-18T10:00:00.000Z","agent":"coder","entry":"e_1…","tool":"subagent",
           "dispatch":{"outcome":"completed","reported_recipient":null}}}],
 "continuation":"c_2…"}
```

**Timeline, other outcomes.**

```json
{"status":"changed"}
{"status":"interrupted"}
{"status":"unavailable"}
```

**Outcome cases** (one shared fixture each; X's handle is current unless
stated):

| Request | X's admission read | Witness rows showable | Body | Page result |
| --- | --- | --- | --- | --- |
| Retained continuation | failed; X's generation still current at the final release | any | `{"status":"interrupted"}` (5b) | Rows kept; Retry posts the same continuation |
| Retained continuation | failed; another answer superseded X's generation (for example by T4) before the final release | yes / no | O3 first page / unavailable (6, journal rule; X was not admitted in this request) | Retained rows cleared; the chain ends. Never `interrupted` |
| Retained continuation | refused | yes | O3 first page (5a) | Retained rows cleared; O3 chain starts |
| Retained continuation | rejected with this profile's positive-absence shape for X's ID (4.3) | yes / no | O3 first page / unavailable (5a) | Chain cleared; never `interrupted` |
| Retained continuation | rejected with another build's tag, or a mismatched or missing `sessionID` (4.3) | any | `{"status":"interrupted"}` (5b, X's generation current) | Rows kept; Retry |
| Retained continuation | refused | no | unavailable (5a) | "History unavailable"; chain cleared |
| Retained continuation | admitted, chain lifetime differs | any | `{"status":"changed"}` (4 or 6) | Chain cleared; reload |
| First page | failed | yes | O3 first page (5b, journal rule) | O3 chain starts |
| First page | failed | no | unavailable (5b, journal rule) | "History unavailable" |
| O3 continuation | refused or failed | yes | O3 page | Appended to the O3 chain |
| O3 continuation | admitted | any | `{"status":"changed"}` (3) | Chain cleared; reload gives the retained Timeline |

Traces for the two failed-admission retained cases, with handle `h0` for
generation g0 and a stored retained continuation:
- **Current:** steps 1–4 do not match (`h0` is known, no `issue` runs
  because X was not admitted, there is no O3 continuation, and X is not
  admitted). 5a does not match (the read did not complete). 5b: the read
  failed, it is a retained continuation, and `callerCurrent()` is true at
  the final release, so the body is `interrupted`.
- **Superseded:** the same up to 5b, but `callerCurrent()` is false at the
  final release, so 5b does not apply. Step 6 matches (g0 superseded under
  any module status). X was not admitted in this request, so the journal
  rule gives the O3 first page or the unavailable body, and the chain ends.

**O3 fresh fallback** (step 5a: X's admission read completed and refused
X when a later retained page was requested). Titles are null, the unbound row is provisional, and
a fallback carries no family links.

```json
{"session":{"handle":"h_X…","title":null},"scope":"this-instance","tracking":true,
 "parent":null,"children":[],
 "facts":[{"kind":"tool-started","recorded_at":"2026-12-18T10:00:00.000Z","agent":"coder","attribution":"best-effort"},
          {"kind":"claim","recorded_at":"2026-12-18T10:01:00.000Z","agent":"coder","attribution":"provisional"}],
 "continuation":"c_3…"}
```

**Recorded activity, inclusive with tracking.** Two `by_work` rows have
the same visible work text, because they are distinct groups.

```json
{"session":{"handle":"h_X…","title":"Fix cache expiry"},"scope":"inclusive","tracking":true,
 "tools":{"state":"counted",
  "attributed":{"tool_calls_recorded":4,"skill_tool_calls":{"completed":2,"error":0},"skill_loads":2,
   "by_skill":[{"skill":"sql","count":2,"content_check":{"included":2,"not_included":0,"not_checked":0}}],
   "by_agent":[{"agent":"coder","count":2,"content_check":{"included":2,"not_included":0,"not_checked":0}}],
   "by_work":[{"skill":"sql","agent":"coder","work":{"action":"Cache","task":null},"count":1,"content_check":{"included":1,"not_included":0,"not_checked":0}},
              {"skill":"sql","agent":"coder","work":{"action":"Cache","task":null},"count":1,"content_check":{"included":1,"not_included":0,"not_checked":0}}]},
  "provisional":{"tool_calls_recorded":1,"skill_tool_calls":{"completed":0,"error":0},"skill_loads":0,
   "by_skill":[],"by_agent":[],"by_work":[]}},
 "team":{"state":"counted",
  "attributed":{"entries":6,"by_agent":[{"agent":"coder","entries":6}]},
  "provisional":{"entries":2,"by_agent":[{"agent":"coder","entries":2}]}}}
```

The provisional `skill_loads` of 0 is a recorded zero inside a counted
scope.

**Recorded activity, superseded handle.**

```json
{"status":"changed"}
```

**Recorded activity, own figures without tracking.**

```json
{"session":{"handle":"h_X…","title":"Fix cache expiry"},"scope":"own","tracking":false,
 "tools":{"state":"not-counted"},
 "team":{"state":"counted","recorded":{"entries":3,"by_agent":[{"agent":"coder","entries":3}]}}}
```

The page shows **Combined figures unavailable**, **This Session only ·
descendant coverage unknown**, **Not counted** for tools, and the team
figure without attribution labels.

The shared fixtures of section 9 start from these bodies, with the
shortened handles and continuations expanded to valid 64-character
lowercase hexadecimal values.

## Confirmation

**Ready for downstream work** when this revision is reviewed. Page
and owner can then build in isolation against sections 1–8.

**Implemented conformance** needs:
- owner route tests, for each body above, that the bytes have exactly the
  closed key sets and carry no forbidden value;
- page tests against the shared fixtures;
- the `consolidateStatistics` partition tests: a Session that fits the
  combined budget is counted in both partitions, and the partitions add
  up to the unsplit figures;
- DS-004's accessibility and responsive checks on the assembled page.

**Reconsider** if:
- ARS-023 B10 changes;
- DS-004 adds wording for an established omission or for a per-instance
  tracking choice;
- ARS-024 section 9's release mapping changes.

## References

- [ADR-013](../decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md),
  [ADR-014](../decisions/adr-014-session-generations.md) at `1851ccd`,
  [ARS-022](ars-022-session-title-identity.md),
  [ARS-024](ars-024-session-reference-registry.md); ARS-023 at `2b1d7dc`;
  DS-004 at `5922dc8a`; requirements at `ed95113b`.
- Components at `f2743208`: `src/native-family-inventory.ts`,
  `src/occurrence-sequence.ts`, `src/dispatch-recipient.ts`,
  `src/dispatch-release.ts`, `src/consolidated-statistics.ts`; today's
  wire in `src/session-catalog.ts`, `src/session-journal.ts`,
  `src/retained-journal.ts`, `src/dashboard-listener.ts`.
- Model QA `01cf4ea4` (approved); concern `017336b1` (ARS-024 V16
  shorthand, corrected with this specification).
