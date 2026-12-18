---
type: Architectural Specification
title: "ARS-025 — Family dashboard projection and wire"
description: "Exact response shapes for the family dashboard: the roots-only rail, the Timeline's merged fact and family-note sequence (dated, tied and unknown placement, usable titles, dispatch per ARS-023 B10, family mode), continuation and error outcomes, the inclusive Recorded activity answer (tools, skill loads, Team) with attribution partitions kept separate from coverage scope, owner handles and the page's return key, and the fixed limits. Maps each field to the components at f2743208 (native-family-inventory, occurrence-sequence, dispatch-recipient, dispatch-release, consolidated-statistics) and names the one component change: attribution partitions in consolidated statistics. Lets page and owner work proceed in parallel; no new route, gate or scope."
tags: [loom, dashboard, family, timeline, statistics, wire, specification]
timestamp: 2026-12-18T00:00:00Z
---

# ARS-025 — Family dashboard projection and wire

**Status:** Proposed contract for parallel page and owner work. Not
implemented, not reviewed. It adds no route, gate or scope. Integration
stays under ADR-014's slice holds (F4, F5) and ARS-024's Confirmation.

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

  The entry, actions, plan and select routes are unchanged by this
  specification.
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
    answer always has `title: null` (DS-004 O3: "never a title").
- **Closed key sets.** Every object has exactly the keys listed, in the
  order listed. The page treats any other shape as a malformed answer:
  - it makes no title observation from it (ARS-022 P3);
  - on Recorded activity it shows **Unexpected answer** (section 7).
- **Times on the wire** use the format of today's `recorded_at`.
  - A note's `created_at` is `new Date(time.created).toISOString()` of the
    native value.
  - `null` means "not comparable", never "unknown because hidden".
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
  rows: SessionIdentity[]                      // at most ROW_TARGET (20) admitted roots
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
- A handle already shown in this chain is not shown again: equal handles
  are the same lifetime, so this never merges lookalikes.
- Refresh drops the chain and posts `{}`.
- Rows are roots only. No child rows, counts or nesting appear.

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

## 4. Timeline: other outcomes

| Body | When (owner) | Page |
| --- | --- | --- |
| `TimelinePage` | Row 5 of ARS-024 section 9: the release succeeds, on a first or a later page | Render; on a later page, append |
| `{"status":"changed"}` | A completed changed read (module `changed`, row 2). Also, on any page, a request handle that is **superseded**, or superseded by T4 in this request (ARS-024 section 6) | "This view changed. Reload the current version." Clear the chain; the reader starts a fresh first page. Never splice |
| `{"status":"interrupted"}` | A later page only: module `interrupted`, a release stop (row 4), or the fail-closed mapping of a later-page `unavailable` (ARS-024 section 9) | Keep the rows shown; offer Retry, which posts the **same** continuation |
| `{"status":"unavailable"}` | Unknown or expired handle or continuation; T6 or T7; a first-page stop (row 4); a first-page fail-closed status; the journal rule when no witness rows exist | DS-004 "History unavailable"; offer Back to Sessions |
| An O3 body (`scope: "this-instance"`) | The journal rule after an established loss (row 1), on any page, when this instance witnessed rows | Replace the whole view with it as a fresh first page. Superseded content is cleared |

- An O3 body keeps today's shape (`src/session-journal.ts:201`), filtered
  by ARS-024 section 7. This specification does not change it.
- An aborted owner leaves the request to the route's existing abort
  handling (ARS-024 section 9 `[unverified]`).
- `changed` and `interrupted` are new values of the existing `status` key.
  No other body has a `status` key besides `unavailable`.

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
  "Open child Session · link n". The rail uses "Sessions · row n on this
  page". Cues are page-side only and never sent.
- **Return key.** When the reader opens a child control, the page stores:

  ```ts
  type ReturnKey = {
    parent: string                             // the parent's handle
    ordinal: number                            // 0-based position of the occurrence in the loaded chain
    control: "note" | "recipient"
    child: string                              // the child's handle
    attribution: "best-effort" | "provisional" | null
    outcome: "completed" | "error" | null      // the call's dispatch.outcome; null for a note
  }
  ```

  The ordinal is counted over the occurrences actually received. It is not
  a server index.
- **On Back**, the page reads the parent's chain from the first page and
  loads pages up to `ordinal`. Then:
  - if the occurrence at `ordinal` has the same `control`, `child`,
    `attribution` and `outcome`, it focuses that control. A rename alone
    is not a change;
  - otherwise, or if the parent's answer is `changed`, it announces "This
    view changed". Focus goes to the nearest surviving control in that
    entry, otherwise the Timeline view control;
  - if the parent's answer is unavailable, it offers **Back to Sessions**.

  A new generation of the child has a new handle, so a replacement is never
  followed. A link is never replayed from history.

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
              count: number; content_check: ContentCheck }[]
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

- `counted_sessions` and `omission` are **not sent**. The figure is always
  a subtotal (U2). DS-004 gives no wording for an established omission, so
  none is shown; this ARS sends nothing extra.
- Over-limit F, R_max, a second arrival or a known replacement give
  `selected-only` or `unavailable` with no reason (ADR-013 rule 7).
- The answer issues **no handle** other than `session`. The per-child
  `members` list of today's body is removed, so statistics never become a
  second family path (DS-004).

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
- `state` is decided over the whole counted scope. A partition with no
  facts of a counted measure therefore shows a recorded zero, never "Not
  counted". "Not counted" is never zero.

**Ordering** (owner). `by_skill`, `by_agent` and team `by_agent` are by
descending count, with ties kept in the order supplied. `by_work` is in
supplied order (ARS-020). Internal Action and task IDs are never sent.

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
| Descendants read | 500 (N_max) | ADR-013, S-W may adjust | subtotal only |
| Eligible entries | B = ARS-020 row budget | ADR-013 | subtotal only |
| Timeline page | 50 occurrences | `SESSION_TIMELINE_LIMITS.page` | `continuation` |
| Rail page | 20 rows (`ROW_TARGET`) | ADR-004 | `continuation` |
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
- **Shared fixtures:** one JSON body per row of the tables in sections 4
  and 7, and the example in "What this does and why". Both sides test
  against the same files.
- **Not unblocked here:** activation, F4 and F5 integration (ADR-014 holds;
  ARS-024 Confirmation), and the separately assigned model-gate run.

## Confirmation

**Ready for downstream work** when this specification is reviewed. Page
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
