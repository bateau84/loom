---
type: Architectural Decision
title: ADR-005 — Witness host-bound Session events; release a closed, attributed Session timeline
description: Occurrence binding and an exact committed-writer witness for a private Session timeline projection; occurrence-bound eligibility after a Session moves or changes; the accepted release contract with configured agent IDs and native Parent/Child Session links.
tags: [architecture, history, dashboard, sessions, disclosure]
timestamp: 2026-12-23T00:00:00Z
---

**Status:** Two parts with different standing.
**Private witness and projection: accepted; implemented, reviewed and passed
installed review of the default selector, not released** (see "Implementation status"; no HTTP route, no
browser output). **Eligibility after a Session moves or changes: decided by the
user** (answer `8ae14312`, see "Eligibility after the Session moves or
changes"). **Release contract on the local site (§B): accepted; implemented;
passed the independent installed review E2E-001 (`46c372b5`) at runtime
`f99d6ab`; integrated into the local integration line only (not pushed, not
activated).** The user approved the actor label (answer `d5148b03`, choice A1) and
Parent/Child Session links (answer `6f9cb905`, choice B1); see "Release contract
(§B)" and "Implementation status (§B)". No installed Loom serves the route until
General activates it. M1 of Timeline Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5` delivers this first journal only; the
Action's other outcomes (Plan view, evidence drill-down, acceptance on genuine
work) stay **open**. Base: `ea5818b125b09c05024ae79683f3d2b17fcd2c1b`. Loom source
cited at `bf51efcd368b532de45c929ec9d9b7f6d39d4687` (runtime code unchanged in
`ea5818b`); OpenCode source at v2.5.1 `d98c6c183c72d0f9aa66108721b2a27c04936df2`.
Earlier versions (`32d9d50`, `d502758`) released content without a positive
basis; this version replaces them.

**Retained rows ([ADR-007](adr-007-retained-session-journal-and-entry-evidence.md)).**
For a Session the catalog admits on a read, the journal now reads the
Session's own retained Loom rows, so it reaches back past this instance. The
witness, the §B journal and the user's rule `8ae14312` described here are kept
unchanged as the `this-instance` fallback (a Session that left this site's
scope shows only the facts this instance witnessed). A1 and B1 are kept for
every journal. ADR-007 is implemented, passed the controlled installed review
E2E-003 (assessment `8b81450e`) and is integrated into the local line, not
activated; the installed E2E-001 result below describes the §B journal only.

# Witness host-bound Session events; release a closed, attributed Session timeline

## Decision

Build, inside the serving plugin instance, a **private** record of which ledger
rows it committed for a Session in direct response to a host event that ran in
its own Location, and a **private** projection that turns those rows into a
closed, ordered list of owner facts. Nothing reaches the browser, a tool or a
log. This is the part of the earlier design that every later release depends
on and that the pinned host supports now.

Release on the local site a closed timeline per Session: fixed event kinds,
recorded times, the configured OpenCode agent ID recorded with each fact, and
neutral Parent/Child Session links taken from OpenCode's creation-time parent
field, between journals that are each independently eligible. Every
dependency is either immutable or checked synchronously in the block that hands
the bytes to the response. The exact contract is "Release contract (§B)"; it is
accepted and implemented (corrected after three independent reviews) and
passed installed confirmation E2E-001 within the limits recorded in
"Implementation status (§B)"; it is integrated locally and not activated.
Pairing stays withdrawn (`a47d738d`) and
source scope is not relaxed.

A fact this instance has already witnessed and verified stays eligible at the
Location where it was recorded for the rest of the serving instance's life, even
after the Session moves, is archived, renamed or deleted in OpenCode (user
decision `8ae14312`). Eligibility is fixed when the fact is witnessed, so a
future release no longer depends on the Session's current location. This does
not approve any field, child relation, source grant or HTTP release.

## Satisfies

- [BR-010: installed Session timeline increment](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md):
  **the first journal of the increment is delivered and installed-reviewed, the
  increment as a whole is not satisfied.** "Release contract (§B)" defines the
  attributed chronology with child navigation; it passed E2E-001 (`46c372b5`).
  Plan view, evidence drill-down and genuine-work acceptance (M2 to M4 of the
  Timeline Action) remain.
- [BR-011: local startup](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md):
  the ADR-004 listener is unchanged; §B adds one route behind the same gate.
- [OC-003: disclosure](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new capture, retention or export. §B discloses only the user-approved
  classes (A1, B1) to the local host; unknown or denied dependencies are omitted
  neutrally; continuation after native changes follows `8ae14312` as scoped by
  `3910cd8b`.

Authority on the Timeline Action: `a47d738d`, `cbbab647`, `26d7a2da`,
`5317309e`, `b806a8ba`, `5368e0c1`, `3b0c250e`, and the user's answer
`8ae14312-8009-490c-b9b4-543ee6491cf3` (choice A) to question
`b756d54f-d7e1-4d2d-a04b-d3d1e57c9078`, prepared from finding
`b81d0274-42e0-43d3-a99d-26d58db27df9`; its scope under OC-003 as reconciled by
the specifier (`3910cd8b-6fc8-4a00-aa0a-211f9386befd`); and the user's answers
`d5148b03-e586-4583-a505-74b8b82aa05d` (A1, to question
`b64595d9-95f4-43d2-b001-023053b81a82`) and
`6f9cb905-1ac4-4529-8bc1-7b56a01acc9a` (B1, to question
`f46368ee-eac8-4bdd-a323-2d18e52af769`), both prepared from proposal
`6925ce65-37b5-4a23-a8d9-431a5e84e158`. Required by critique
`f6afbe28`, concern `ba9715ff`, targeted QA `e4ada719` and concern `67ed1bbb`.

## Occurrence binding

A Loom row's `session_id`, the writer's identity and the Session's current
location do not show where an event happened (`b806a8ba`; one `ledger.sqlite`
per project, `src/plugin.ts:388–390`; hook events carry no location,
`@opencode/plugin` 2.4.2 `dist/promise/tool.d.ts:36–58`; Sessions can move,
`dist/promise/session.d.ts:214`).

In OpenCode v2.5.1 each Location has its own service graph with its own plugin,
hook registry and tool service (`packages/core/src/instance.ts:87–88,106,178–186`;
`plugin/hooks.ts:120`; `tool.ts:982`). A plugin's `ctx.tool.hook` registers in
that graph (`plugin/host.ts:73,83,159,547`); the tool service triggers hooks
only from its own registry (`tool.ts:194,259,274,297`); each Session drain runs
under the services of the Session's Location at that time, and a move starts a
new drain (`session/execution.ts:127,139,148`; `location-services.ts:40–44`).
So a hook this plugin instance receives, or a tool of its own that runs, was
executed in this instance's Location.

**Bound routes.** A row is bound only if written, for the **same Session**, by:

| Route | Host event | Rows |
| --- | --- | --- |
| Tool hooks (`src/plugin.ts:2476–2532`) | `execute.before` / `execute.after` for `event.sessionID` | tool started, tool finished, skill loaded |
| Loom tools (`src/plugin.ts:654` onward) | Loom tool run for `toolContext.sessionID` | records the caller writes for its own Session |
| Review companions (`src/review-companions.ts:108,166`; `src/plugin.ts:2621–2634`) | Companion tool run for `tool.sessionID` | review lens loaded |

Rows for any other Session (`src/collaboration.ts:338,444`,
`src/question-routing.ts:110`), context-hook rows (`src/plugin.ts:2462`),
unbound or dormant writes and every other instance's rows are excluded.

**Still to prove (installed, per route):** that the installed `opencode serve`
uses a selector that binds each Session to its Location (a custom selector is
possible; `location-services.ts:34–38,260–266`), shown by moving one Session
A → B → A and observing each route's hooks only at the Location where the call
ran. Until then the binding is source-derived.

*Update:* the installed review shows this for the default selector on OpenCode
2.5.1 with idle moves: each route's hooks, and the rows and private facts they
produce, appear only at the executing Location's owner (see "Implementation
status"). A custom selector and a move in flight are not shown.

## Private committed-writer witness (implement)

Owner: the core setup closure in `src/plugin.ts`.

1. **Incarnation at start.** After the Store opens and before any hook or tool
   is registered, record: the `Store` object and its connection;
   `review_store_identity.store_id` (`src/store.ts:227–228`); `start_seq`, the
   largest ledger `seq`; and the device and inode of the main database file and
   its `-wal` file, read synchronously immediately after the Store is
   initialised (the canonical path from `captureScope()`,
   `src/store.ts:137–141`, is a name, not an identity).
2. **Binding scope.** At each bound route the call site runs the synchronous
   Store write inside `witness.bound(sessionID, () => store.…)` (bound writes
   are synchronous: `src/store.ts:142–145,364–534`,
   `src/collaboration.ts:191–196`).
3. **Insert observer.** `Store.insertLedger` (`src/store.ts:470–475`), the only
   ledger INSERT, reports to an optional owner-set observer `{ id, session_id,
   kind, seq, sha256 }`: `seq` is the `lastInsertRowid` returned by that INSERT
   on this connection (exposed through `src/sqlite-connection.ts`), and
   `sha256` hashes the exact encoded string inserted. The observer keeps a
   candidate only while a binding is active and `session_id` equals the bound
   Session. No body is kept.
4. **Outermost commit or rollback.** Immediately after the bound call returns
   or throws, with no yield in between, check the connection's
   `inTransaction` (bun:sqlite; `bun-types` 1.4.2 `sqlite.d.ts:269`).
   - Returned and not in a transaction: the transaction that contained the
     INSERT has ended. Read back by `seq` and `id`; admit only if `session_id`,
     `kind` and the SHA-256 of the stored bytes match. Absent means rolled back:
     discard.
   - Returned while still in a transaction (a caller the owner does not
     control holds one), or threw while any candidate is still present:
     **invalidate** the witness.
   - Threw and no candidate is present: discard.
5. **Bound and lifetime.** At most 50,000 admitted rows. At the bound, stop
   admitting; nothing is evicted and no time is recorded. On `lifetime` abort,
   which precedes database close (`src/plugin.ts:2653–2660`), clear everything
   and refuse admission. A restart starts empty; nothing is backfilled.
6. **Failure isolation.** Observer and admission never throw into, delay or
   change the Store write and do no I/O inside the transaction; any failure
   invalidates the witness. Ledger bytes are identical with and without it.

**Invalidated** means every private read returns `unavailable` until restart.

## Private projection (implement)

`EngineeringHistory.sessionTimeline` in `src/engineering-history.ts`: called by
the owner only, synchronous and read-only. Inputs: Session ID, that Session's
admitted `{ id, seq, sha256 }` in `seq` order, the incarnation, `after?` (a
`{ recorded_at, seq, consumed }` position in recorded order, where `consumed`
identifies everything read from the first fact through the position, tie
qualifications included, and a continuation over a changed range is `unavailable`
("revised"); the first revision took `after_seq`, see "Implementation status
(§B)") and `limit?` (≤ 50). In one owner
snapshot it checks the incarnation (same
`store_id`, same device and inode for both files, read synchronously), then
that **every** admitted row of the Session, for whatever page is asked (the
first revision stopped at the page end), still exists with
the same `seq`, `id` and SHA-256 and is not semantically classified; any failure
gives `unavailable` for the whole Session. It returns closed owner facts in
recorded-time order, **newest first** since the BR-010 amendment at
`450a3c77` (ARS-025 section 4.2, "Order, newest first"; previously oldest
first). Equal times keep ascending `seq` and stay together, and a
continuation resumes at the first older fact. A chain also stays below the
fixed upper edge of its first page (ARS-025 sections 3.3 and 4.2): a later
page leaves out admitted rows with `seq` above the first page's largest
admitted `seq` and a time newer than its first fact, after verifying them.
`consumed` and "revised" keep their meaning over the remaining rows. The
position also binds its boundary's tie group as the retained chain does,
because O3 splits a group of 51 or more: inside a split group the whole
group's digest must match, and after a whole group no kept row may share
its time. A new equal-time row is therefore "revised". The
facts are: record
ID, `seq`, a fixed kind (`tool-started`, `tool-finished`, `skill-loaded`,
`review-lens-loaded`, `claim`, `result`, `concern`, `assessment`, `qa`,
`completion-reported`, `reopened`, `question`, `answer`), the recorded time
(`created_at`, the owner's clock at insert) and, for finished tools, the host
status `completed` or `error`. Rows of other kinds or phases are left out of the
list. It reads no host data and reuses the Store's bounded reads, not the rich
`read` view.

**Increment done when** local tests with real Store instances on one SQLite
file show: a second Store object's rows never admitted; rows for another
Session never admitted; rollback discarded; a write inside an outer
transaction, and a row committed despite a throw, invalidate; a changed,
deleted or classified row, a changed `store_id`, or a replaced main or `-wal`
file makes reads unavailable; the original `seq` is the one returned; disposal
clears; a throwing observer leaves the write unchanged; ledger bytes are the
same with the witness off; no output path exists. That boundary is not a
timeline release or milestone completion.

## Implementation status (private witness and projection)

Implemented in three local runtime commits over this ADR's revision `a131e48`:
`8409a1f` (witness, Store observer, projection, route wiring), `9bb4c4b` (three
review corrections) and `91224f7` (native skill content shape); branch
`t1-2-session-witness-secA-e3d57090`. The exact runtime is `91224f7`, tree
`a871d43c66b6436ac02d94d0a864227895ae9ff1`; the commits after it only change
documents. Independent reviews:

- `96440568-26a3-47e2-8587-136fe79bd276` passed `9bb4c4b` (superseding the failed
  `e66be130-016d-4216-af59-1b845c3c6330` and its concern
  `499f22f7-36cd-4f2d-918a-09daa50fa3e5`).
- The installed review failed `4ce4ffc` on one route
  (`6bd0ecc8-8093-447f-9743-73d32f8c9f87`, concern
  `550d7d9c-e09f-4f11-b447-5d3c3c4dc600`): OpenCode 2.5.1 completes the native
  skill tool with an array-valued `result.content`, and no skill receipt was
  committed. `91224f7` fixes that route and the installed review passed it
  (`4d954227-8047-4efa-ba6f-df0bd7586a31`). That review also carried the earlier
  installed passes for the other routes (Loom writes, companion receipts, and the
  context, dispatch, binding and other-Session exclusions), whose call sites,
  binding, observer, Store and projection did not change.

Nothing is pushed or activated beyond a local integration line.

- **Where:** `src/session-witness.ts` (witness, incarnation), the owner-attached
  ledger observer in `src/store.ts`, `EngineeringHistory.sessionTimeline` in
  `src/engineering-history.ts`, `classificationAdmitted` in
  `src/semantic-reader.ts`, and `witness.bound` at the routes in the table above
  (tool hooks, skill load, companion receipt, Loom `record` add, ask, answer,
  complete, reopen). The core setup result carries a `sessionWitness` handle that
  `server.ts` does not read; no tool, route or log can reach it.
- **How the ADR was read:** a throw after a bound write reported an INSERT
  invalidates the witness whatever a later read-back shows, and the original
  exception is rethrown; a throw before any INSERT, and a normal return whose row
  is absent (rolled back), change nothing. The projection never revalidates
  classification: unless the connection's classification is already admitted for
  the current schema generation it returns unavailable, because revalidation
  compares the whole shared ledger before any budget applies. Each admitted row
  keeps the kind its INSERT reported, and the stored kind column is compared across
  the whole verified prefix, not only the returned page. The projection does its
  own bounded reads (50 rows per chunk, at most 64 MiB stored bytes) because it
  must hash the exact stored bytes; it does not use the Store's `hydrateLedger`.
  The native skill receipt accepts the pinned host's `Tool.Result.content`: a
  string, or a non-empty array of at most 32 text parts within 128 KiB, joined
  without a separator; a file part or any other shape records no receipt. The
  receipt stays hash-only.
- **Evidence:** typecheck and the witness suites pass (27 tests, including
  regressions that fail on the previous commits); the repository gate at the
  exact runtime `91224f7` under real Node 24.15.0 passed: typecheck, 438 core
  tests, bundle build and all 144 `test:native` files in four isolated shards
  (1,546 tests, 0 failures). The installed review (`4d954227`) exercised the
  default selector with idle Session moves A → B → A on OpenCode 2.5.1: the
  skill receipt and its private fact were attributed only to the executing
  Location's owner, and the rows of the earlier passed routes held.
- **Scope and limits:** installed evidence covers the default selector and idle
  moves with fixture content only. It does not cover a move in flight, a custom
  selector, other providers or content shapes beyond one text part, and it is not
  a fence for any release. It does not show that an unexercised internal write
  site is excluded.
- **Still open at the time of these commits:** the independent review and installed
  confirmation of "Release contract (§B)", since done (see "Implementation status
  (§B)"). Everything in this section's commits stays private to the owner.
  The release-time validity of a Session's admission is settled by the rule in the
  next section, not by a host capability. This implementation is not the Session
  timeline milestone and not a pass for it.

## Eligibility after the Session moves or changes

**Rule (user decision `8ae14312`, choice A of `b756d54f`).** A recording fact
that this serving instance has witnessed and verified for a Session stays
eligible at the Location where it was recorded for the rest of that instance's
life. A later move, archive, rename or deletion of the Session in OpenCode does
not withdraw it. Nothing recorded after the move is added to the old Location,
nothing is backfilled, and nothing survives a restart. The rule replaces a
current-location check for this view only; it grants no field, child relation,
source or HTTP release.

**Why a rule and not a host check.** OpenCode v2.5.1 commits a move as
`SessionEvent.Moved` inside its database transaction
(`packages/core/src/session/move.ts`) and delivers it to live subscribers only
after the commit (`packages/core/src/bus.ts:148–153,512–516`). Plugins receive
events through an `AsyncIterable` (`packages/plugin/src/promise/event.ts`) and
read Sessions only through the asynchronous `ctx.session.get`. A plugin can
therefore never know, at the moment it hands bytes to a response, that a
Session has not moved in the meantime (finding `b81d0274`). The alternative was
to withhold until OpenCode offers such a guarantee; none exists or is known to
be planned, so the user chose the occurrence-bound rule.

**What the rule means in practice.**

- "Recorded at a Location" is the occurrence binding above: the host ran the
  event in this instance's Location. While a Session is busy, OpenCode applies a
  move at the runner's next step boundary (`move.ts`), so rows the old instance
  witnesses before that handoff ran there and count as recorded there. Installed
  evidence covers idle moves only (`4d954227`).
- "The serving instance's life" ends at its `lifetime` abort, which disposes the
  witness (`src/plugin.ts:445`). OpenCode can dispose a Location's instance
  before the process exits (Location invalidation or reload,
  `packages/core/src/location-services.ts`); the facts end with it. The rule
  never extends retention beyond the in-memory witness.
- The witness already behaves this way: it keeps admitted rows per Session ID
  until disposal or invalidation, reads no host data, and removes nothing when a
  Session changes (`src/session-witness.ts:47–132`; the only call sites are
  `witness.bound` and `witness.dispose` in `src/plugin.ts`). No runtime change
  is needed to follow the rule.
- The catalog is unchanged (ADR-004). A fresh catalog page lists only Sessions
  currently in this instance's scope, and `select` still rechecks the current
  location for the label, now the title under ADR-010 (`src/session-catalog.ts:116–131`). So after a move or
  deletion the Session is reachable only through a handle the browser already
  holds from this owner generation. Whether a moved or deleted Session should
  stay discoverable in a fresh catalog is a separate, open product question; the
  rule does not answer it.

**Release checks that become synchronous.** Checked at local integration
`19268df` (runtime `91224f7`). Each item a future release step needs is now
owner state that can be read with no yield:

| Check | Before the rule | Now | Source |
| --- | --- | --- | --- |
| Owner lifetime | Synchronous | Unchanged: catalog `live()` and witness state | `src/session-catalog.ts:31,117`; `src/session-witness.ts:104,113` |
| Store incarnation (Store object, `store_id`, main and `-wal` device and inode) | Synchronous | Unchanged | `src/session-witness.ts:38–40` (`statSync`); `src/engineering-history.ts` `sessionTimeline` |
| Every admitted row unchanged and not classified | Synchronous | Unchanged | `src/engineering-history.ts` `sessionTimeline` (no `async` or `await`) |
| Browser handle to native Session ID | Synchronous | Unchanged: in-memory map kept until disposal | `src/session-catalog.ts:45–61,118` |
| The Session is still in this instance's scope | **Asynchronous** `ctx.session.get` plus `sessionIsLocal`; no fence | **No longer a release dependency.** Replaced by "this witness admitted the rows for this Session ID", a synchronous map lookup | `src/session-catalog.ts:121–123` (old); `src/session-witness.ts:105` (new) |
| Session not archived, renamed or deleted | Would also have needed an asynchronous host read | **Not a dependency** under the rule | — |
| Serialize and hand the bytes to the response | Not built | Still required, in the same synchronous block | "Release contract (§B)", "Hold through send" |

The catalog's own asynchronous checks stay as they are for identity browsing;
a timeline release must not use them as its authority.

## Release contract (§B)

**Standing.** Accepted (user answers `d5148b03`, A1, and `6f9cb905`, B1, over
proposal `6925ce65`); implemented and installed-reviewed (E2E-001 `46c372b5`), see
"Implementation status (§B)". It adds disclosure classes for this view only. It
adds no capture, no persistence, no Store schema change and no change to witness
admission. No installed Loom serves it until General activates it.

**What a reader sees.** For one Session reached by a catalog handle: its
name (in this scope always **Title unavailable**, ADR-010; first shipped as a
neutral label), an ordered list of facts (fixed kind, recorded time and agent),
at most one Parent Session link, and Child Session links. One fixed coverage
note, identical for every Session, is part of the page, not the response:
"Shows only activity this OpenCode instance recorded and could verify. Earlier
work, other instances and some later activity may be missing." Example: a
reviewer's journal shows "Session 4 · Parent: Session 2" (neutral labels as
first shipped; under ADR-010 both read **Title unavailable** in this scope), then
"tool started · 12:01 · reviewer", "review lens loaded · 12:02 · reviewer",
"assessment · 12:07 · reviewer".

### Fields

*For a Session admitted on the read, ADR-007 extends these fields: every fact also
carries `entry`, and per kind the keys in ADR-007 "Journal route (extended)", with
`scope: retained`. ADR-007's class table replaces the "Never in the response" list
below for that case (native IDs, record IDs and ledger positions are still never
sent). This section describes `scope: this-instance`, the fallback.*

| Field | Source | Rule |
| --- | --- | --- |
| Session handle and title | The catalog's existing handle map (ADR-004); title per [ARS-022](../spec/ars-022-session-title-identity.md) | Same random handle. The title is always `null` in this scope (ADR-010); first shipped as the "Session N" label. |
| Fact kind | Witness admitted row, kind reported at INSERT and compared across the verified prefix | The closed list in "Private projection". Rows of other kinds or phases are left out. |
| Recorded time | `created_at` of the verified row | ISO-8601 as stored. No other time. |
| Agent (A1) | The top-level `agent` string in the same stored row bytes that `sessionTimeline` hashed and parsed (`src/engineering-history.ts:422` at `19268df`). The bound routes write it from host input at occurrence: tool hooks `event.agent` (`packages/core/src/tool.ts:247–256`), Loom tools `toolContext.agent` (`src/plugin.ts:683`), companions `tool.agent` (`src/review-companions.ts:166`), skill receipts the paired start's agent. | Show the exact string when it matches `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`, otherwise the fixed label `Agent`. No trimming, case folding or normalization. It is the configured agent definition that executed the call, not a person or model, and not the Session's current agent. |
| Parent / Child link (B1) | OpenCode Session `parentID` and `fork` (`schema/src/session.ts:32–38`) | See "Family links". Labels are only "Parent Session" / "Child Session" plus the target's name, which in this scope is always **Title unavailable** (ARS-022; first shipped as "Session N"). |

**Never in the response:** record IDs, ledger sequence numbers, Store IDs,
native Session IDs, tool names, skill names, lens names, tool outcome, titles
(the identity `title` of ARS-022 is always `null` here),
paths, authored text, questions, answers, verdicts, counts, gaps, per-row
placeholders, assignment, dispatch, completion or return claims. Paging uses an
opaque continuation like the catalog's, bound to the owner generation, the
Session and the last returned position; at most 50 facts per page.

### Family links (B1)

A link from child C to parent P exists only when all of these hold:

1. A native read of C (`ctx.session.get`, or a `ctx.session.list` row filtered
   by `parentID`) returns `id === C`, `parentID === P` and no `fork`.
2. Both C and P have admitted rows in this serving instance's active witness,
   so each journal is independently eligible here.
3. Both have a handle in the catalog's handle map. The owner may issue a handle
   for a Session with admitted rows through the catalog's own map (same handle
   rules, same bound; no title in this scope, ARS-022); this does not add it to catalog pages. If the
   bound is reached, omit the link.

The child's view shows its Parent link; the parent's view lists Child links for
the Sessions with admitted rows that satisfy the rule, at most 50 native reads
per request, in order of first admission. No completeness is claimed.

**Why the relation can be read before the synchronous block.** At the pinned
host (`d98c6c18`, v2.5.1) `parentID` is written only when a Session is created:
the projector sets `parent_id` on `SessionEvent.Created`
(`packages/core/src/session/projector.ts:988–996`) and nowhere else, a fork is
stored with `parent_id: null` and `fork_session_id`
(`projector.ts:187–188`), and `session.update` has no parent field
(`packages/server/src/handlers/session.ts:269–295`). So a value read
successfully stays true. The read is used only for that immutable value; it is
not a fence for anything mutable. (This corrects proposal `6925ce65`, which said
a fork sets `parentID`; forks are excluded either way.)

**Deletion and other native changes.** Existence, archive state, title,
location and current agent are not dependencies of a link. Deleting C or P does
not make "C was created as a child of P" false, and under the occurrence-bound
rule both journals stay eligible. If a read fails for any reason (deleted,
unreachable, denied, malformed), the link is omitted as unknown, without a
placeholder or count, and the facts are unaffected. If a Session is deleted
after a successful read, the link may still be sent; that is consistent with the
rule, not a fence failure.

**What a link does not mean.** Family only. A child can be created by any
client with a `parentID` (`handlers/session.ts:138–140`), and the subagent tool
reuses an existing child across dispatches
(`packages/core/src/tool/plugin/subagent.ts:122,146–147`). A link never states
which dispatch, prompt, completion or result produced or used the child
(`5368e0c1`, `3b0c250e`).

**Host version.** *Amended by [ADR-018](adr-018-opencode-host-data-contract-compatibility.md)
(proposed, not implemented): the family gate no longer reads a version
profile. Family links are read and released exactly when the placement
reader has bound under ARS-026's data contract. The `parent_id`
immutability below is re-checked for each new release by ADR-018's
release watch (watched files W15 and W16), whose failure leads to a
refusal, not a precondition for support. The paragraph below describes
the profile gate it replaces.*

The immutability was source-qualified for OpenCode 2.5.1 only.
The implementation does not rely on the qualification alone: the owner reads and
releases family links only when the host profile for the exact reported
`ctx.app.version` lists the `dashboard-family` capability (`hostCapability`,
`src/host-version.ts`; consumed as `familyQualified` in `src/plugin.ts`). Any
other reported version, or none, reads nothing and releases no link, without a
placeholder. (The accepted text said Loom had no runtime check; the gate
supplies one, and withholding on an unqualified identity is the stricter
reading of "withhold family links (B1)".) Adopting a new host still needs the
requalification of the three source points above and a reviewed addition to
the profile table. The agent label and the timeline do not depend on this.
The three source points are re-read at `v2.6.1` (unchanged; see the OpenCode
2.6.1 compatibility profile, A9). Profiles exist in code for 2.5.1 and 2.6.1,
both listing `dashboard-family`; the 2.6.1 entry is a candidate: its
results are recorded for stated scopes only (see the 2.6.1 record, "Known
results and what remains"), including one browser smoke check, not every route.

*History of this gate.* Until the profile mechanism of
[ADR-012](adr-012-opencode-host-compatibility-profiles.md) (runtime commit
`f37733f`), the gate compared `ctx.app.version` with the single constant
`QUALIFIED_OPENCODE_HOST` (`2.5.1`, `src/host-version.ts`). The constant no
longer exists. The installed reviews cited in this ADR ran under it on 2.5.1;
the 2.5.1 profile lists the same capability, so family links on 2.5.1 behave as
those reviews observed, but those reviews did not run the profile mechanism.

### Hold through send

Every asynchronous step runs first: the native family reads. Then, in one
synchronous block with no `await`, callback or timer:

1. Owner `live()` and witness state `active`; otherwise answer `unavailable`.
2. Resolve the handle (and continuation) through the owner's maps; otherwise
   `unavailable`.
3. `witness.timeline(sessionID, page)`: incarnation, every admitted row up to
   the page end, kinds and classification. Any failure makes the whole Session
   `unavailable`. The projection returns the agent label derived from the bytes
   it just verified; no second read.
4. For each family link from the earlier reads, recheck conditions 2 and 3 above;
   omit the link if either fails.
5. Serialize and hand the bytes to the response write.

Any exception in the block gives `unavailable`. Forged, stale and unavailable
requests get the same answer, as in the catalog. The block reads nothing from
the host and does not use the catalog's `select`.

### Route

`POST /catalog/session/timeline` with JSON `{ "handle": string,
"continuation"?: string }`, behind the same loopback listener, same-origin gate
and request limits as the ADR-004 catalog routes. The body below is the
`this-instance` answer. For an admitted Session ADR-007 adds `scope` and the
per-kind fact keys to it, and a new entry route; the request is unchanged.
Response:

```json
{
  "session": { "handle": "…", "title": null },
  "parent": { "handle": "…", "title": null },
  "children": [{ "handle": "…", "title": null }],
  "facts": [{ "kind": "tool-started", "recorded_at": "2026-12-15T12:01:00.000Z", "agent": "reviewer" }],
  "continuation": null
}
```

`parent` is `null` when there is none or it is unknown; `children` is empty in
the same cases and is sent only on the first page. Otherwise the single
`unavailable` answer the catalog uses.

### Confirmation of §B

Local, with real Store instances: the agent equals the stored `agent`; empty,
space-containing, 65-character, non-ASCII and leading-dot values give `Agent`;
changed row bytes, a classified row or a replaced database give `unavailable`;
the response key set is exactly the one above; a fork gives no link; a failed
native read omits only the link; a Session without admitted rows is neither
linked nor counted; a full handle map omits the link; the write happens in the
same synchronous turn as the checks.

Installed, on OpenCode 2.5.1 with the default selector: a real subagent child
shows Parent and Child links both ways; a fork shows none; two agents in one
Session (agent switch) show the matching configured IDs per fact; after a move
the old site keeps the facts and links; deleting the child omits its link while
its journal stays reachable by handle; the new route obeys the same-origin gate;
the full response bytes contain no tool or skill names, text, IDs or verdicts.

## Implementation status (§B)

Implemented in one local runtime commit, `596dbcf3bd010519b1a519857b9efb5e2a58c806`
(tree `2c75ac7a06a6c1d23971365438b127d0608c86b9`), on branch
`t1-3-session-journal-secB-e3d57090` over this ADR's docs-only revision
`78f6b36`. Corrected afterwards by the later commits named below; the reviewed
and integrated candidate is `4dd1c93b8a0f2c8574c488a04b99fae0330b849b` (tree
`18886632d6ec494956f495360b81dc28d2757ea8`, runtime `f99d6ab`), which passed the
independent installed review E2E-001 (assessment `46c372b5`). It is in the local
integration line only: not pushed, not activated. M1 is the first journal, not the
whole Session timeline of the Action.

**What E2E-001 established, and its limits (assessment `46c372b5`).** On the
ordinary file-installed package with real OpenCode 2.5.1 (binary SHA-256
`68a16c6e…e025b`, embedded Bun 1.4.4), real Chromium 149 on Node 24.15.0, an isolated
HOME and XDG, private PID and network namespaces, the model provider alone
substituted and no inserted rows or fabricated host events: a native parent and a
real subagent child with an actual skill load and 105 genuine session-only claims
(109 parent facts in pages 50, 50, 9; 3 child facts; no Action) matched, in kind,
time, actor, order and wire, a read-only ledger oracle and the programmatic
projection; both Parent and Child links matched native `parentID`; at 1280 and 320
CSS px with doubled computed text (body 32 px, event time 26 px) the keyboard
journey, ordinary Back and Forward at a deep entry, the named return with the
invoking link focused and in view, a second deep entry, and a Forward into the
child all behaved as DS-004 requires; the same-origin gate, no-store, no CORS and
the single unavailable answer held; ledger, focus, Action, Plan and native
metadata and permissions were unchanged. Earlier passes carried forward for
unchanged code: attribution, host gate, fork, move, deletion, restart, missingness
and target eligibility. **Not shown:** assistive-technology or WCAG certification,
larger capacity or latency, other hosts or providers, a custom selector or a move
in flight, a second serving instance's journal, anything after activation, and the
Action's other milestones.

- **Where:** `EngineeringHistory.sessionTimeline` (`src/engineering-history.ts`)
  returns each event's agent label read from the bytes it just verified, and
  `releasedFact` is the one projection the owner and the browser share;
  `src/session-journal.ts` owns the ordering rule (native family reads, then one
  synchronous block); `src/session-catalog.ts` (`createSessionHandles`) is the
  one handle table the catalog and journal share; `src/dashboard-listener.ts`
  serves `POST /catalog/session/timeline` behind the ADR-004 gate and limits;
  `src/dashboard-page.ts` shows the journal; `src/plugin.ts` and `server.ts` wire
  it. The witness gains two read accessors only (`sessions()`, `hasRows()`).
  Capture, Store schema, witness admission, catalog pages and `select` are
  unchanged.
- **How the text was read where it left a choice:**
  1. *Wire.* The success body has exactly the five keys of "Route" and no
     `status`; every unavailability is the catalog's `{"status":"unavailable"}`,
     so a client tells them apart by that one key. Fact keys are `kind`,
     `recorded_at`, `agent`, in that order.
  2. *Family on the first page.* Parent and Child links are read and sent on the
     first page only; later pages carry `parent: null` and `children: []`. The
     request's budget of 50 native reads includes the requested Session's own
     read, so at most 49 other witnessed Sessions, in first-admission order, are
     examined as possible children. No completeness is claimed.
  3. *Host gate.* See "Host version": the association is withheld unless the
     profile for the exact `ctx.app.version` lists `dashboard-family`; nothing
     is read otherwise.
  4. *Continuation.* An opaque 64-hex token bound to this owner, the Session and
     the last returned position; the 64 newest are kept and a token works only
     with its own Session's handle.
  5. *Handles for links* are issued from the shared table inside the synchronous
     block, after both endpoints are rechecked; a full table omits the link.
  6. *The page opens a Session with the timeline request alone*, never the
     catalog's `select`, so a Session that moved, was archived, renamed or deleted
     in OpenCode keeps its facts (`8ae14312`). The answer cannot tell a stale
     handle from a failed verification, so both show "History isn't available for
     this Session right now" with the way back; a destination that fails when
     re-read on Back or Forward is the "This view changed" state.
  7. *Observed and reported.* The page labels tool, skill and lens entries
     "Observed by Loom" and all authored kinds "Reported by the agent, not
     independently checked", derived from the fixed kind alone.
- **Local confirmation of §B** (all with real Store instances, the real witness,
  projection, handle table, listener and page script): the agent equals the stored
  `agent`, and empty, space-containing, 65-character, non-ASCII, leading-dot,
  trailing-newline and non-string values give `Agent`; rewritten, deleted or
  classified rows, an invalidated or disposed witness and unknown, forged or stale
  handles and continuations give the one unavailable answer, byte for byte; the
  success key set is exactly the contract's; a fork, a failed read, an unsupported
  native shape, an unwitnessed Session and a full handle table each omit only their
  own link; at most 50 native reads serve a request and later pages read none; the
  facts, rows changed, an owner ended or a witness invalidated while a lookup is in
  flight decide the answer after it; a probe shows nothing yields between the
  projection and the hand-over; a moved, archived, renamed or deleted Session keeps
  its facts and links while the catalog's own `select` refuses it; an unqualified
  host reads nothing and links nothing; the browser's facts equal the owner's own
  projection field for field; no tool, skill or lens name, outcome, text, record
  ID, ledger position or native ID is in any response byte; the listener applies the
  same same-origin gate and limits and answers malformed bodies with 400.
- **Correction after the first independent review** (E2E-001 FAIL `ed145212`,
  concerns `668d55d3` and `a17514ac`; commit `873b188`, over `d42bced`). The
  review confirmed the installed healthy and recovery paths and refuted two
  source-level points; both are corrected without changing the wire or any
  accepted authority:
  1. *Link eligibility.* A link used only cached admission for its target. The
     synchronous release block now runs, for each linked Session, the same
     verification `sessionTimeline` applies to every admitted row and to the
     incarnation (`SessionWitness.eligible`), before a handle is issued. A target
     whose rows were changed, removed or newly classified, on any of its pages, is
     left out without a placeholder or count, in both directions; the requested
     Session's own facts are kept. Choice A (`8ae14312`) still covers native
     lifecycle only, not a changed, removed or classified Loom row.
  2. *Order.* (Historical record of commit `873b188`, kept as written: it says
     "oldest first" because that was the order then. The governing direction is
     newest first since the BR-010 amendment at `450a3c77`; see "Private
     projection" above and ARS-025 section 4.2. The tie rule below is unchanged.)
     The projection paged by `seq`. It now verifies the whole Session for
     every page, orders facts by recorded time oldest first (then `seq`, a stable
     place inside a tie and not a claim about order), marks facts whose recorded
     time equals another fact's as tied over the whole Session, and pages by a
     `{ recorded_at, seq }` position (the opaque continuation is unchanged on the
     wire). A page never ends inside a tie group unless that group alone is longer
     than a page, so every tied entry has an equal neighbour on its own side. A
     later wall-clock set-back therefore shows by time and never splits a date. The
     wire still carries only `kind`, `recorded_at` and `agent`; the page derives
     "Relative order unknown" from equal recorded times of neighbouring entries,
     rejects an answer that is not oldest first, and no longer describes entries as
     "in the order recorded". If the architect wants the tie qualification as an
     explicit wire field instead, that is a contract change for the architect and
     General; none was made.
  3. *Cost.* Every page now verifies the whole Session, bounded by the existing
     50,000 admitted rows and the stored-byte limit; a Session over the byte limit
     is unavailable on every page (before, only its later pages were).
  4. *Left as advisory.* The family lookups still have no deadline of their own;
     no stall was observed on 2.5.1 and none was added without such evidence.
- **Second correction after the installed follow-up review** (assessment
  `e80b8fa8`, concerns `1842a0c1` and `42857e85`), which confirmed the first
  correction's family eligibility, order and tie labelling for unchanged
  journals. Two defects remained in the *live* behaviour; both are corrected
  without any new wire field, capture or permission:
  1. *Continuation over a changed range.* The position held only a time and a
     `seq`, so work committed into the range already read (after the owner's
     clock was set back) was skipped by a normal-looking last page, and an entry
     already shown could stay unmarked after that work tied with it. The
     position now also carries `consumed`, an identity of the whole range read
     (every entry from the first through the position, with each tie
     qualification), kept only inside the owner's opaque continuation. The
     continuation is honoured only while that range is unchanged; otherwise the
     owner answers with the one unavailable answer and the page shows "This view
     changed" and offers a fresh read, which then contains the new work with its
     ties marked. Work committed after the position, and other Sessions' work,
     does not change the range and simply continues. The check runs inside the
     same synchronous block as every other release check.
  2. *Named return and Back.* The page kept the opener's focus but not how far
     the reader had read. The history entry now records one plain value, the
     recorded time of the last entry shown (never an identifier), and Back or a
     named return re-reads pages until that time is covered again, then restores
     the invoking control's focus. It is a fresh read: work committed meanwhile,
     including inside the range after a clock set-back, appears in place with its
     ties marked; every continuation of that read is checked as above, so nothing
     is skipped or spliced. A journal that no longer verifies, or that ends before
     the time reached, is "This view changed". Cost: at least one request per page
     read before leaving, more if work was added meanwhile, never more than 1,000
     pages (a cap that is not derived from the row bound, because pages shorten at
     tie groups); past it the view is "This view changed", not a shorter journal.
     The reading boundary was refined by the third correction below.
     *Superseded by ADR-007 on the local integration line:* the 1,000-page cap is
     replaced by a read that continues while the journal holds fewer than its bound
     of 100,000 facts, however short the pages (DS-004 "Fourth slice").
- **Third correction after the second installed review** (assessment `5d937354`,
  concerns `4c557092` and `197c611e`), which confirmed the stale-continuation
  detection and the changed-view cases and found two gaps in the return and Back
  contract. Both are page-only; the owner's wire, projection and eligibility are
  unchanged and nothing new is disclosed:
  1. *Reading boundary.* A recorded time alone cannot say how much of an
     equal-time group was read: a group can be split across pages, so a return
     that stopped at the time could return 50 of 51. The history entry now also
     records how many shown entries carry that last time (a count, never an
     identifier), and a return re-reads until the time is passed, or reached with
     at least that many entries of it. Entries committed later sort after the
     ones already read in the same group, so the first entries of the group are
     the ones restored.
  2. *Reading position.* DS-004 requires the scroll position, separately from the
     initiating control, to come back. The page now saves, when a history entry is
     left (its own navigation or a browser Back or Forward, which still shows the
     departing entry), the journal entry at the top of the viewport (its place, its
     recorded time and its offset) in memory for the page's life, keyed by an id
     each history entry gets. After the data is back and verified it scrolls that
     entry to the same offset, so a changed layout or width still lands on the same
     entry; if that entry is gone, the nearest later one. The page sets
     `history.scrollRestoration = "manual"` so the browser's own guess is not
     applied. Focus is separate: on an ordinary arrival it goes to the heading
     without moving the restored position; on a named return it goes to the
     invoking link, which is brought into view, so the link is never hidden. Not
     restored: the list's own scroll (focus on the link reveals it, as in the first
     slice) and anything after a reload (a restored entry from an earlier page life
     is the changed view).
- **Fourth correction after the third installed review** (assessment `03b0dfee`,
  concern `38562c5d`), which confirmed the split-tie restoration and the ordinary
  viewport case and found one cross-navigation defect: after a named return the
  opener's focus key stayed on the parent's history entry and was applied on every
  later restore, so a later ordinary Back and Forward took the reader to the old
  link instead of their place. Navigation intent is now decided by the traversal,
  not left on an entry: a child's entry records the entry that opened it
  (`openedFrom`), and the invoking link is focused only when the entry being left is
  the one the destination opened, that is, a genuine return from the child (the
  named return or the browser's Back). Arriving from the Sessions list or by a
  Forward is ordinary: the reading position decides and focus goes to the heading.
  Page-only; the owner's wire, projection and eligibility are unchanged.
- **Repository gate at the reviewed candidate `4dd1c93` (t1-5).** Run on a genuine
  detached checkout of that exact commit (tree `18886632…`, clean) with the locked
  dependencies (identical `bun.lock`, `@opencode/plugin` 2.4.2, TypeScript 7.0.2),
  real Node 24.15.0 and Bun 1.4.5, private PID and network namespaces, a read-only
  root, an isolated HOME and XDG and a private 512 MiB tmpfs `TMPDIR`: `bun run
  typecheck` exit 0; `bun run test:core` 438 pass, 0 fail; `bun build server.ts
  --target=bun --external @opencode/plugin` bundled 84 modules; `bun run
  test:native --timeout 60000 --shard=N/4` for N = 1 to 4, each exit 0 with 528,
  354, 386 and 343 passing and 0 failing tests (1,611) over 37, 37, 36 and 36
  files. File coverage: the `test:native` globs expand to 146 files and Bun's
  shard inventory (a no-match probe on each shard) reports 37, 37, 36 and 36 files
  running, 146 in all, so no declared file is omitted. Lanes ran two at a time and
  none was retried; the one nested `bun test` that `learning-shutdown-native`
  starts for itself is not a fifth lane. The docs commit that follows changes only
  documents, so this gate is reused for the integrated tree. Not run: the pinned CI
  toolchain (Bun 1.4.2, Node 22). OKF `-validate-docs -require-profile` passes with
  0 findings over 199 files; the graph-inclusive run reports only the five
  dangling targets of the baseline (three in ARD-020, two in the native-review
  qualification).
- **Evidence (local, at the exact runtime `596dbcf`; superseded for the corrected
  surfaces by the focused evidence of `873b188` recorded in the Timeline Action):** the repository gate ran in
  a genuine detached checkout with the locked dependencies (identical `bun.lock`,
  `@opencode/plugin` 2.4.2, TypeScript 7.0.2), real Node 24.15.0 and Bun 1.4.5,
  private PID and network namespaces, a read-only root, an isolated HOME and XDG
  and a private 512 MiB tmpfs `TMPDIR`: `bun run typecheck` exit 0; `bun run
  test:core` 438 pass, 0 fail; `bun build server.ts --target=bun --external
  @opencode/plugin` bundled 84 modules; and `bun run test:native --timeout 60000
  --shard=N/4` for N = 1 to 4, each exit 0 with 521, 346, 386 and 329 passing and
  0 failing tests over 37, 37, 36 and 36 files (146 files, the number the
  `test:native` globs expand to; 1,582 tests). Lanes ran two at a time and none was
  retried. Commit `466d994` then added one test-only case (the synchronous block's
  exception path); it was checked by `tsc --noEmit` and its own file (17 pass), not
  by a second full gate. Deliberate defects in the host gate, the synchronous
  hand-over, the agent fallback, the both-ends admission check and the page's wire
  checks each failed a named test and were restored. A smoke check of the page
  against a throwaway server in a real Chrome (not independent, not the installed
  host) showed entries and links, the keyboard order Tab and Enter follow, focus
  returning to the originating link, and no horizontal scroll at 320 px. The pinned
  CI toolchain (Bun 1.4.2, Node 22) was not run.
- **Limits.** Nothing here is installed evidence: the automated page tests run the
  page's own script in a simulated DOM that applies the stylesheet's display rules
  only (the real-browser smoke check above is the implementer's own, against a
  fixture server), and there is no assistive-technology or WCAG certification.
  The default selector and idle moves remain the only installed binding evidence
  (`4d954227`); a custom selector and a move in flight are still not shown. Native
  family reads have no timeout of their own. A family link is source-qualified for
  OpenCode 2.5.1 only. Returning to a Session re-reads the range read before
  (see the second correction), so it costs one request per page read.

## What blocks the milestone

The accepted milestone needs a readable chronology that says who acted and
links child Sessions. Every decision it needs is now taken; what remains is
implementation and proof:

| Capability | Kind | Owner |
| --- | --- | --- |
| Approved vocabulary for actor identity, with its authoritative source | Authority decision | **Settled**: configured agent ID from the witnessed row (A1, `d5148b03`). Tool and skill names stay unapproved and excluded |
| Positive basis for releasing the native parent-to-child relation | Authority decision | **Settled** for family links only (B1, `6f9cb905`). A host-verified binding from a dispatch call to its child still does not exist (`5368e0c1`, `3b0c250e`) and is not claimed |
| Implementation of §B and its local confirmation | Implementation | Coder (**done**, see "Implementation status (§B)"); reviewed independently |
| Installed confirmation of §B | Evidence | Reviewer, on OpenCode 2.5.1: **passed** (E2E-001 `46c372b5`, candidate `4dd1c93`), within the limits stated in "Implementation status (§B)" |
| Validity of the Session's admission through the synchronous release handoff | Authority decision | **Settled** by the user's occurrence-bound rule (`8ae14312`); see "Eligibility after the Session moves or changes". No host capability is needed |
| Installed per-route A → B → A proof of the occurrence binding | Evidence | Reviewer: **passed** for the default selector and idle moves (`4d954227`); a custom selector and a move in flight remain unshown |

## Options considered

1. **Private witness and projection first, then the §B contract (chosen).**
   The witness was built and proven first, with nothing visible; §B adds only
   the user-approved fields and links on top of it.
2. **Release fixed kinds and times only.** No actor, no children: not the
   accepted readable, attributed chronology. Superseded by §B.
3. **Numbered agents instead of configured IDs (A2).** Reveals only equality
   within a Session, which is nearly always one agent. The user chose A1.
4. **No family links (B2).** Loses the accepted child navigation. The user
   chose B1.
5. **Release host strings and child links (`d502758`).** No approved basis for
   names or the relation, and liveness and locality checks were treated as a
   fence. Rejected.
6. **Stop and build nothing.** Discards a witness and projection that the
   accepted milestone will need regardless of which names are approved.

## Consequences

- **Positive:** the origin question is answered in code with an exact,
  testable witness; every release check is synchronous owner state or an
  immutable host fact, so §B needs no new capture or host capability.
- **Negative:** one read-back per bound write; up to 50 native reads per
  timeline request for family links; configured agent IDs become visible to
  local software (the accepted audience, `a47d738d`); family links rely on a
  source-qualified, not documented, host property. Under the rule the old Location can keep showing facts
  for a Session that has moved, been archived, renamed or deleted, until the
  serving instance ends; that is the accepted price of not depending on an
  unfenced host read.
- **Neutral:** ADR-004's catalog and gate are unchanged.

**Reconsider if** installed proof shows Sessions are not bound to Locations
(then remove the witness), the host adds location to hook events, an OpenCode
upgrade makes `parentID` mutable or stores forks with a parent (then withhold
family links), OpenCode adds a verified dispatch-to-child binding, OpenCode offers a synchronous
current-location guarantee (the user could then revisit the rule), or the user
withdraws the occurrence-bound rule (then the fence blocker returns).

## Changes to other documents

Applied: ADR-004 "Ordinary history" row and "Reconsider if" point here;
ARD-021 "Ordinary history decision" notes that this decision supplies the
origin mechanism and private projection, and that release follows the §B
contract here. No change to BR-010, BR-011, OC-003 or DS-004. The specifier
confirmed (`3910cd8b`) that `8ae14312` is the renewed authorization OC-003
contemplates for this view after a native move, archive, rename or deletion,
limited to facts already independently eligible; deleting or changing the Loom
ledger rows themselves still makes the whole Session unavailable
(`sessionTimeline`). DS-004 remains the presentation authority for the page.
