---
type: Architectural Decision
title: ADR-005 — Witness host-bound Session events privately; keep timeline release closed
description: Occurrence binding and an exact committed-writer witness for a private Session timeline projection; occurrence-bound eligibility after a Session moves or changes; the conditions and missing capabilities for any positive release on the local site.
tags: [architecture, history, dashboard, sessions, disclosure]
timestamp: 2026-12-15T00:00:00Z
---

**Status:** Two parts with different standing.
**Private witness and projection: accepted; implemented, reviewed and passed
installed review of the default selector, not released** (see "Implementation status"; no HTTP route, no
browser output). **Positive release on the local site: proposed only, not
authorized**, and blocked on the vocabulary and child-relation decisions named
below. **Eligibility after a Session moves or changes: decided by the user**
(answer `8ae14312`, see "Eligibility after the Session moves or changes"); this
settles the release-fence blocker and authorizes nothing else. The installed Session
timeline milestone of Timeline Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`
stays **open**. Base: `ea5818b125b09c05024ae79683f3d2b17fcd2c1b`. Loom source
cited at `bf51efcd368b532de45c929ec9d9b7f6d39d4687` (runtime code unchanged in
`ea5818b`); OpenCode source at v2.5.1 `d98c6c183c72d0f9aa66108721b2a27c04936df2`.
Earlier versions (`32d9d50`, `d502758`) released content without a positive
basis; this version replaces them.

# Witness host-bound Session events privately; keep timeline release closed

## Decision

Build, inside the serving plugin instance, a **private** record of which ledger
rows it committed for a Session in direct response to a host event that ran in
its own Location, and a **private** projection that turns those rows into a
closed, ordered list of owner facts. Nothing reaches the browser, a tool or a
log. This is the part of the earlier design that every later release depends
on and that the pinned host supports now.

Do **not** release a timeline on the local site yet. The smallest legitimate
positive representation is fixed event kinds with recorded times. It names no
agent and links no child Session, so it cannot meet the accepted readable,
attributed milestone. The milestone stays open until the capabilities in
"What blocks the milestone" exist. Pairing stays withdrawn (`a47d738d`) and
source scope is not relaxed.

A fact this instance has already witnessed and verified stays eligible at the
Location where it was recorded for the rest of the serving instance's life, even
after the Session moves, is archived, renamed or deleted in OpenCode (user
decision `8ae14312`). Eligibility is fixed when the fact is witnessed, so a
future release no longer depends on the Session's current location. This does
not approve any field, child relation, source grant or HTTP release.

## Satisfies

- [BR-010: installed Session timeline increment](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md):
  **not satisfied.** Provides the shared private projection a future release
  would use; no reader-visible behaviour.
- [BR-011: local startup](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md):
  the ADR-004 listener and its routes are unchanged.
- [OC-003: disclosure](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new capture, retention, export or disclosure; in-memory owner facts only.

Authority on the Timeline Action: `a47d738d`, `cbbab647`, `26d7a2da`,
`5317309e`, `b806a8ba`, `5368e0c1`, `3b0c250e`, and the user's answer
`8ae14312-8009-490c-b9b4-543ee6491cf3` (choice A) to question
`b756d54f-d7e1-4d2d-a04b-d3d1e57c9078`, prepared from finding
`b81d0274-42e0-43d3-a99d-26d58db27df9`. Required by critique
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
admitted `{ id, seq, sha256 }` in `seq` order, the incarnation, `after_seq?`
and `limit?` (≤ 50). In one owner snapshot it checks the incarnation (same
`store_id`, same device and inode for both files, read synchronously), then
that **every** admitted row of the Session up to the page end still exists with
the same `seq`, `id` and SHA-256 and is not semantically classified; any failure
gives `unavailable` for the whole Session. It returns closed owner facts: record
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
- **Still open:** every remaining item under "What blocks the milestone" and
  the positive release, which stays blocked and private to the owner. The
  release-time validity of a Session's admission is now settled by the rule in
  the next section, not by a host capability. This implementation is not the
  Session timeline milestone and not a pass for it.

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
  location for the label (`src/session-catalog.ts:116–131`). So after a move or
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
| Serialize and hand the bytes to the response | Not built | Still required, in the same synchronous block | Future release step; no route exists |

The catalog's own asynchronous checks stay as they are for identity browsing;
a timeline release must not use them as its authority.

## Positive release (proposed, not authorized)

If release is later authorized, it must meet all of these:

- **Representation.** Only fixed kinds, recorded time and fields from an
  explicitly approved vocabulary. Not released without their own approval:
  agent names (`event.agent` is a configured string); tool names (the
  `execute.before` name is the model's raw call name before resolution and
  other plugins may rewrite it, `packages/core/src/tool.ts:259,716–726`); skill
  names; tool outcome; child links (the native parent relation has no approved
  basis for this audience). Never authored text, questions, answers or verdicts.
- **Coverage.** One fixed note, identical for every Session: "Shows only
  activity this OpenCode instance recorded and could verify. Earlier work, other
  instances and some later activity may be missing." No counts, times, gaps or
  placeholders.
- **Final owner-controlled release.** Complete every asynchronous step first.
  Then, in one synchronous block with no yield: check owner lifetime and
  incarnation, run the projection, serialize, and hand the bytes to the
  response. Every external dependency must remain valid through that handoff.
  The Store rows do, because they are read and handed over in the same block.
  Under the rule in "Eligibility after the Session moves or changes", the
  Session's current location, archive state, name and existence are not
  dependencies, so the release must not read them from the host. Resolve the
  handle through the owner's in-memory map and use the witness's admitted rows
  for that Session ID. The catalog's asynchronous `select` recheck is neither
  required nor a substitute for these checks. Any other dependency added later
  must be readable in the same block or the release withholds.

## What blocks the milestone

The accepted milestone needs a readable chronology that says who acted and
links child Sessions. The confirmed representation provides neither. Missing:

| Capability | Kind | Owner |
| --- | --- | --- |
| Approved vocabulary for actor identity (and, if wanted, tool and skill names), with the source that makes each name authoritative | Authority decision | User through General |
| Positive basis for releasing the native parent-to-child relation, or a host-verified binding from a dispatch call to its child | Authority decision, or host capability (none found: `5368e0c1`, `3b0c250e`) | User through General; OpenCode for the host capability |
| Validity of the Session's admission through the synchronous release handoff | Authority decision | **Settled** by the user's occurrence-bound rule (`8ae14312`); see "Eligibility after the Session moves or changes". No host capability is needed |
| Installed per-route A → B → A proof of the occurrence binding | Evidence | Reviewer: **passed** for the default selector and idle moves (`4d954227`); a custom selector and a move in flight remain unshown |

## Options considered

1. **Private witness and projection now, release closed (chosen).** Implements
   what the host supports and every later release needs, with nothing visible.
2. **Release fixed kinds and times as the milestone.** No actor, no children:
   not the accepted readable, attributed chronology. The occurrence-bound rule
   (`8ae14312`) removes the fence objection but not this one, and does not
   authorize this release.
3. **Release host strings and child links (`d502758`).** No approved basis for
   names or the relation, and liveness and locality checks were treated as a
   fence. Rejected.
4. **Stop and build nothing.** Discards a witness and projection that the
   accepted milestone will need regardless of which names are approved.

## Consequences

- **Positive:** the origin question is answered in code with an exact,
  testable witness; with the occurrence-bound rule, every release check is
  synchronous owner state, so later release is a vocabulary and child-relation
  decision, not new mechanism.
- **Negative:** no reader-visible progress; one read-back per bound write; the
  milestone stays open. Under the rule the old Location can keep showing facts
  for a Session that has moved, been archived, renamed or deleted, until the
  serving instance ends; that is the accepted price of not depending on an
  unfenced host read.
- **Neutral:** ADR-004's catalog and gate are unchanged.

**Reconsider if** installed proof shows Sessions are not bound to Locations
(then remove the witness), the host adds location to hook events, a
vocabulary or relation basis is approved, OpenCode offers a synchronous
current-location guarantee (the user could then revisit the rule), or the user
withdraws the occurrence-bound rule (then the fence blocker returns).

## Changes to other documents

Applied: ADR-004 "Ordinary history" row and "Reconsider if" point here;
ARD-021 "Ordinary history decision" notes that this decision supplies the
origin mechanism and private projection but no release, and that the release
fence is settled by the occurrence-bound rule. No change to BR-010, BR-011 or
DS-004. OC-003 is not edited here, but its owner should confirm one point: OC-003
asks that deletion stay visible as limited coverage and that older derived
views not be served after source restrictions change without renewed
authorization. The rule is the user's explicit authorization for this view to
keep witnessed facts after a native move, archive, rename or deletion. Deleting
or changing the Loom ledger rows themselves still makes the whole Session
unavailable (`sessionTimeline`), and no source restriction other than the
Session's native state is relaxed.
