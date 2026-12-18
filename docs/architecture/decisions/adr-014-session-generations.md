---
type: Architectural Decision
title: ADR-014 — Keep recreated Sessions apart with Loom-minted generation records, recorded lifetime ends and origin-bound stamps
description: "Realizes BR-013 (93e7d77c) and the operator's Identity B (9d6784a9). Loom keeps its own persistent generation records for native Session IDs and stamps every new record that names a Session. A generation ends only on positive end evidence that a Loom writer records: an observed deletion event, a native read that finds the ID absent, or different creation fields. Coincident IDs, times or parents never prove continuity. A record that continues an earlier record takes that record's generation, so delayed results never move to a replacement. O2 and O3 are bound to the issuing generation and end at restart. Records from before tracking began stay on their supported basis, qualified, and are withheld wherever reuse is known. Reads never write; there is no native write. One unavoidable gap remains: a replacement that no Loom process observed, with identical creation fields, is not detectable. That residual goes to the owner. Stamping can be built now, independent of any release."
tags: [architecture, history, identity, sessions, store, dashboard]
timestamp: 2026-12-18T00:00:00Z
---

**Status:** **Held; not to be implemented.** Critic QA `b5a704d3` (fail,
rethink) with concerns `cd679ffe` and `6eb794cf`, and W8 evidence `04b34a51`
and concern `ffc9166e`, show that the rules below are unsafe:
- A deletion event carries only the Session ID and can arrive after the
  replacement exists, so it cannot end a particular generation (E1).
- A native read can be stale by the time its result is applied (E2, E3),
  and a unique index does not establish order.
- Equal creation fields with no recorded end is not evidence of continuity.
- Copying an origin's stamp conflates the author, the referenced Session and
  the continuation origin (`src/collaboration.ts:351–398`;
  `src/store.ts:418–430,477–516`).
- Opening a generation on a child's first fact misses an empty child and an
  ordinary first dispatch.
- Failing closed would drop explicit records.

Slice I-1 (`T0`, stamps, capture gating, lookup columns) is **held
entirely**. The rest of this document is kept as the record of the rejected
approach. The open question is a decision boundary: either a durable native
lifetime discriminator under an explicit new read grant, or an explicit
scoped revision of BR-013 by its owner. Independent native-signal research is
underway. Realizes nothing yet of [BR-013](../../requirements/requirements/learning-retrospectives/br-013-separate-session-generations.md)
at `93e7d77c` or Identity B (`9d6784a9`, Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5`). Note: the dispatch branch
(`6399a1c`) also uses the number ADR-014; integration renumbers one of them.

# Keep recreated Sessions apart with generation records

## Decision

1. **One lifetime is one generation (BR-013).** Loom mints a random 128-bit
   generation ID the first time a writer names a native Session ID after
   tracking starts, or after the previous generation's recorded end. The
   generation stores an **anchor**: the native `time.created`, `parentID` and
   fork flag observed at minting. Its open and end points are ledger sequence
   numbers, never times.
2. **Continuity rests on recorded lifetime ends, not on coincidence.** Records
   join an open generation because **no end has been recorded** for it.
   Equality of ID, creation time or parent is never the basis. A generation
   **ends** only on positive evidence that a Loom writer records:
   - **E1:** an in-process native deletion event for the ID, observed by any
     Loom instance;
   - **E2:** a native `get` by a writer that finds the ID absent;
   - **E3:** a writer's native `get` that observes different creation fields
     than the anchor (a live Session never changes them:
     `core/src/session/projector.ts:991–1008`, Q-W W4).

   Once a generation has ended, no record ever joins it again, except a
   record continuing one of its own records (rule 3).
3. **Origin-bound stamping.** A record that continues an earlier Loom record
   takes **that record's** generation, even if the native ID now names a
   replacement. Examples: a tool finish continuing its start (`call_id`,
   `correlation_key`), an answer continuing its question, a result continuing
   its dispatch, a task report continuing its task, any fact sharing a native
   message ID with an earlier fact. Only a record with no origin resolves its
   generation from a native `get`. So an old reference is never redirected to
   a replacement, delayed results included.
4. **Reads never write; no native write.** Every route shows only the records
   of the generation it admitted or issued (section 3).
5. **History before tracking** stays available on its supported basis,
   qualified, and is withheld wherever reuse is known (section 5).

## Satisfies

- **BR-013** at `93e7d77c`:
  - "A Session from creation to deletion is one generation."
  - "Bind new evidence and references to the generation they concern,
    including across restart. Neither an identifier alone nor coincident
    titles, parents or creation times prove continuity. Never redirect an old
    reference to a replacement or combine their names, journals, entry
    details, family links, recipients, statistics, Action ties, Plan evidence
    or witnessed facts."
  - "Keep independently eligible historical reads available on their
    supported basis … Where attribution cannot be established, withhold the
    affected association or answer with nonrevealing coverage; preserve
    unrelated supported history. This is not permission to leave new work
    routinely unattributable."
  - "A move alone is not a replacement," and the O2 and O3 clauses, which
    section 3 realizes exactly.

  The verification "including indistinguishable timestamps and parent" is met
  for every replacement a Loom process observes (E1, E2). A replacement that
  no Loom process observed is residual R (section 4).
- [BR-010](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md)
  and [BR-012](../../requirements/requirements/learning-retrospectives/br-012-session-statistics-by-scope.md)
  at `93e7d77c`: each eligible Session, meaning each generation, is counted
  once.
- [OC-003](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  the new metadata is IDs, observed creation fields and sequence numbers only.

## Depends on

- [ADR-004](adr-004-local-host-session-catalog-without-pairing.md),
  [ADR-005](adr-005-live-witnessed-session-timeline.md) §B,
  [ADR-006](adr-006-session-action-associations-and-plans.md),
  [ADR-007](adr-007-retained-session-journal-and-entry-evidence.md),
  [ADR-011](adr-011-database-workspace-admission.md): the routes, and the O2
  and O3 rules that section 3 keeps.

## Problem

Every Loom record names a Session by its native ID alone
(`src/store.ts:141`, `src/session-witness.ts:103–119`,
`src/session-actions.ts:67–82`, `src/engineering-history.ts:646–669`).
OpenCode can recreate a deleted ID (Q-W W4, `5e23af2e`), and deletion leaves
no tombstone (Q-D1 (c)). So a replacement inherits its predecessor's
journal, entries, B1 count, figures, ties and witnessed facts.

## Is a stronger, supported, immutable signal available?

No, at OpenCode `d98c6c18`.

| Candidate | Finding |
| --- | --- |
| Durable session event log and its sequence numbers | Core has one (`core/src/session.ts:195–206`), but the plugin session API exposes only `list`, `create`, `get`, `remove`, `switchAgent`, `switchModel`, `prompt`, `generate`, `command`, `compact`, `synthetic`, `interrupt`, `update`, `move`, `wait`, `context` and forms (`plugin/src/promise/adapter.ts:705–738`) |
| Creation or deletion event IDs | In-process only (Q-D1 (h)). Used as end evidence E1 where observed; they cannot cover Sessions handled by processes without Loom |
| `slug`, `version` | Not in `Session.Info`; outside ADR-011's columns; not shown to be unique |
| Native message IDs | Partial: not on every record; revert can remove messages; import behavior unverified. Used only for origin binding (rule 3) |
| `time.created`, `parentID` | Immutable for a live Session. They give end evidence E3 when they differ, and never prove continuity |

**Revisit** if OpenCode exposes a generation or creation-event identifier, or
its durable log, to plugins.

## Persistent metadata (the minimum)

All of it lives in Loom's own project Store. The `ledger` schema is
unchanged (`src/semantic-reader.ts:26`).

| Table | Columns | Purpose |
| --- | --- | --- |
| `session_generation` | `generation_id` (primary key), `session_id`, `anchor_created_ms`, `anchor_parent_id` (nullable), `anchor_fork`, `parent_generation_id` (nullable), `adopts_legacy`, `opened_seq`, `ended_seq` (nullable), `end_evidence` (`E1`, `E2` or `E3`, nullable) | One row per generation. Partial unique index `(session_id) WHERE ended_seq IS NULL`: at most one open generation per ID |
| `session_generation_stamp` | `seq`, `role` (`self` or the reference field), `generation_id`, `basis` (`origin` or `native`) | One stamp per Session a ledger row names, in the ledger row's transaction |
| `session_generation_meta` | `tracking_since_seq` (`T0`) | Written once |

Other route-read tables that name a Session get a `generation_id` column,
required from `T0`. That includes the persisted-lookup owner's
`learning_dispatch_bindings`. Generation rows live as long as the rows that
cite them. Nothing else is kept.

## Rules

### 1. Writers

1. **Origin first.** A record with an origin (rule 3 of the Decision) copies
   the origin's stamp. If the origin is a record before `T0`, the record is
   stamped with the legacy marker and is treated as legacy.
2. **Otherwise, a native `get`.** Reuse the path's existing `get`
   (`checkedSession`, `owns`), or read once per (ID, native message ID). Then,
   in one Store transaction:
   - **ID absent:** record E2 on the open generation, if one exists, and
     write no Session-naming record.
   - **No open generation:** open one with the observed anchor. The first
     generation ever opened for an ID sets `adopts_legacy` when rows for that
     ID exist before `T0`.
   - **Open generation, anchor equal:** join it. The basis is "no end
     recorded", never the equality itself.
   - **Open generation, anchor different:** record E3 and open a new
     generation.
3. **Deletion events.** Every Loom instance records E1 for its in-process
   deletion events. Whether OpenCode delivers that event to plugins is to be
   confirmed by W8.
4. **Parent generation.** `parent_generation_id` is set to the parent's open
   generation when the child's generation is opened in a writer step that
   also resolved the parent through origin or `get`. Otherwise it is
   **unknown**.
5. **Failure.** If the generation step fails, the Session-naming record is
   not written (it fails closed), and the existing capture-failure reporting
   applies. New work is never stored unattributed.
6. **Several processes and restart.** All state is in the shared Store;
   unique indexes and transactions make concurrent writers converge. Caches
   are per process and per (ID, message ID).

### 2. Admission and handles

1. **The admitted generation of a request** is the ID's open generation, when
   its anchor equals the anchor of the native record that admitted the
   Session. Other states:
   - **None open, and the ID has never had a generation:** **legacy**
     (section 5).
   - **None open, but one has ended:** an **unrecorded** newer generation;
     Loom holds no records of it.
   - **Open, but the anchor differs:** also an **unrecorded** newer
     generation.

   An unrecorded generation is an eligible empty journal, with nothing from
   any earlier generation.
2. **Handles** (in memory) bind (native ID, generation, or the unrecorded or
   legacy state, plus the anchor) at issuance. A fresh-admission route
   requires the same binding. A different binding makes the handle
   **unavailable** there, never a substitute. A restart forgets every handle
   (ADR-004).

### 3. Per route (BR-013, O2 and O3)

| Route | Generation | Shown |
| --- | --- | --- |
| Catalog and select | Admitted | Unchanged |
| Journal and entry | Admitted | Rows stamped with it; legacy rows by section 5. Entry handles open only within that generation |
| B1 and family links | Admitted, for each Session | The ceiling counts that generation's facts (plus legacy rows where shown). A link needs both journals eligible and a family membership under section 6 |
| Statistics | Admitted, for each member | Facts of each member's generation, each generation counted once |
| **O2:** Actions list and Plan body for a valid issued handle | The handle's **issuing generation**, with no fresh placement admission, until restart | Title-neutral ties from rows stamped with the issuing generation (plus legacy rows under section 5). Never another generation's ties: no access by a reused ID. Fresh reporter links still need current admission of the reporter's stamped generation |
| **O3:** witness fallback and witness family links | The generation the instance resolved when it **admitted** each witnessed Session (in memory, for the instance's life) | Only that generation's original-occurrence facts, with no title and no retained substitute. Not an issued right after restart |
| References (question, answer, delivery, task report, reported recipient) | The reference's stamp | Linked only if the target's admitted generation equals the stamp; otherwise unlinked, with no reason given |

A **move** changes no anchor field, so it never ends a generation.

### 4. The unavoidable gap: residual R

**R.** A deletion and recreation of an ID that **no Loom process observed**
cannot be detected when the replacement has the same `time.created`, parent
and fork flag. "Not observed" means no E1 event and no E2 absence read between
them, for example while no Loom instance was running, or done by a process
without Loom. In that case later records join the predecessor's generation.

No supported source closes R (see the signal table above). The deletion
leaves no tombstone, and reading the native database for it is outside
ADR-011's grant.

**Decision R (requirements owner and operator).** BR-013 verifies separation
"including indistinguishable timestamps and parent".
- **(a) Accept R as the stated limit (recommended).** Separation is guaranteed
  when the deletion or absence was observed by a Loom process, or when the
  creation fields differ. An unobserved replacement with identical fields is
  a documented limit.
- **(b) Treat continuity as unknown after any period with no Loom
  observation**, for example across every restart. Each such period starts a
  new generation, and associations across it are withheld. This breaks
  ordinary history at every restart and makes new work routinely split,
  against BR-013's "not … routinely unattributable".

Neither choice needs a new grant.

### 5. History before `T0`

Rows before `T0` have no stamp. They stay available **on their supported
basis**, the ID, with the fixed qualification "Includes records from before
Loom tracked Session lifetimes".
- They appear only with the **first** generation of their ID
  (`adopts_legacy`), or in the legacy state if none has been opened.
- They are **withheld** from every later generation of that ID, and from the
  first one too once an end has been recorded for it while a replacement
  exists. Reuse is then known, so their attribution cannot be established.
  The withheld answer uses the existing nonrevealing coverage. Unrelated
  supported history is unaffected.
- New metadata never claims that legacy rows belong to a lifetime.

### 6. Family membership (for ADR-013)

A child c belongs to parent p's admitted generation Gp only if all of these
hold:
- c's native row names p and is not a fork;
- c passes ADR-013's admission;
- c's `parent_generation_id` is Gp, **or** is unknown while p's ID has never
  had an end recorded.

A child of p's predecessor is not Gp's child. Unknown membership while p's ID
has a recorded end is **withheld**: no note and no link, without a reason, in
line with BR-013 "withhold the affected association".

### 7. Handoff to the dispatch owner (Dispatch A)

The persisted reported-recipient lookup is owned by a separate agent. It
supplies, per retained call, the recipient's native ID read from a
`session_part` of the parent's **current** native Session, and its evidence
class. A call occurrence R binds to child c only if **all** of these hold, in
the answer's snapshot:
1. R's stamp equals Gp, or R is legacy and Gp is the adopting generation with
   no end recorded for it.
2. c is in E(p) and is a member of Gp under section 6, under the Family A
   limit.
3. c's admitted generation is a recorded generation, not unrecorded.
4. Native parts are deleted with their Session, so the part belongs to the
   current native generation, and Gp must **be** that generation (its anchor
   equals the admitting record).
5. One exact match binds exactly one call.
6. Anything missing, ambiguous, conflicting or ineligible leaves R unbound,
   with no reason given, and c falls back to its family-only note.

The lookup's persisted rows carry generation IDs for the call's parent and
for the recipient, stamped under section 1 and required from `T0`.
Generation IDs never leave the owner.

## Options and comparison

| Option | Meets BR-013 forward | Native writes | Disposition |
| --- | --- | --- | --- |
| **Recorded lifetime ends, origin-bound stamps, side tables (chosen)** | Yes, except residual R | None | Least that meets BR-013 |
| Equal-anchor continuity (the first draft of this decision) | No: "coincident … creation times" | None | Rejected by BR-013 |
| Continuity unknown after every unobserved period (R (b)) | Yes | None | Fragments history; owner choice |
| Marker in native metadata | Stronger | **Native write** | Excluded |
| Ledger column | Same | None | Changes the classified schema; rejected |
| Read-time detection only | No: cannot attribute records | None | Rejected |

## Technology impact

- **Problem and beneficiary.** The operator, whose history for a recreated ID
  would otherwise silently include another Session's work.
- **New burdens.**
  - For maintainers: three tables, a migration, a stamping step and origin
    lookups on every Session-naming write path, and their tests.
  - For the host: a native `get` per (ID, message) when a record has no
    origin.
  - Capture availability: a failed generation step drops that record (fail
    closed), so capture now depends on a native read.
- **Changed meaning.** From `T0`, "Session" means one generation. Its
  continuity rests on "no recorded end", which is stated, not on coincidence.
  Legacy history is qualified or withheld.
- **Control.** Unchanged: no permission, audience or native write.
- **Other uses.** The generation table records which IDs were deleted and
  recreated. It stays private to the owner and never goes on the wire, into
  `loom_history` or into exports without its own decision.

## Implementable slices

| Slice | Content | Depends on | Release |
| --- | --- | --- | --- |
| **I-1 (groundwork, now)** | Tables, `T0`, writer stamping with origin binding, end evidence E1–E3, failure rule, dispatch-lookup columns | — | **Independent of any release**: changes no read or wire; it only starts forward attribution. The earlier it starts, the less legacy history there is |
| I-2 | Read rules of sections 2, 3 and 5 on every route, including O2 and O3 | I-1 | Changes visible answers; implementable now; its BR-013 verification claim depends on Decision R |
| I-3 | Family membership (section 6) for ADR-013 | I-2 | With ADR-013 |
| Dispatch | Section 7 binding by the dispatch owner | I-2, I-3, the lookup | With Dispatch A |

## Confirmation

Implementer tests, then independent review, through the real Store, ledger and
routes, with an isolated synthetic host:

- **G-1 Observed replacement, identical fields.** Through a Loom process,
  delete X and recreate it with the same `time.created` (controlled clock)
  and the same parent. E1 or E2 is recorded and every route (journal, entry,
  B1, statistics, ties, Plan reporters, witness, family, recipients) separates
  the two lifetimes. An old handle is unavailable on fresh-admission routes.
  O2 shows only the issuing generation's ties until restart.
- **G-2 Different fields, unobserved deletion:** separated by E3.
- **G-3 Move:** no new generation and no separation.
- **G-4 Delayed result:** a result arriving after recreation, continuing a
  predecessor's dispatch, is stamped to the predecessor and never appears
  under the replacement.
- **G-5 Restart:** after a restart, a new record for a living X joins its
  open generation. Handles and witness rights are gone; O2 and O3 do not
  survive.
- **G-6 Unrecorded replacement:** an eligible empty journal with none of the
  predecessor's records. No read writes anything.
- **G-7 Legacy:** shown qualified with the first generation. Withheld from a
  later generation, and from the first once reuse is known. Unrelated history
  is unaffected. Nothing is bulk-excluded otherwise.
- **G-8 Concurrency:** two processes converge to one open generation.
- **G-9 Defect:** a row after `T0` without its stamp makes the read fail
  closed. A failed generation step writes no record.
- **G-10 Residual R:** an unobserved replacement with identical fields is
  asserted as the documented limit, if Decision R is (a).
- **G-11 Dispatch handoff:** violating any condition of section 7 leaves the
  call unbound, with no reason given.
- **G-12 Privacy:** no generation ID or end evidence on the wire, in
  `loom_history` or in exports.
- **W7:** does any stock flow reuse a deleted ID? **W8:** are native deletion
  events delivered to plugins in-process?

**Reconsider if** OpenCode exposes a generation identifier or its durable log
to plugins; W8 shows deletion events are not delivered (then E1 rests on E2
alone); or the owner chooses R (b).

## References

- Operator `9d6784a9`; requirements `93e7d77c` (record `a60fe245`); critic QA
  `6abec105`; concerns `2142d30f`, `5e23af2e`; Q-W `955b4a80`; Q-D1
  `c0479b65`.
