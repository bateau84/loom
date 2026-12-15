---
type: Architectural Decision
title: ADR-005 — Show a Session's journal from host-bound events this instance recorded
description: Occurrence binding, exact committed-writer witness and release eligibility for the first source-backed Session timeline on the local site; closed metadata representation and neutral coverage.
tags: [architecture, history, dashboard, sessions, disclosure]
timestamp: 2026-12-15T00:00:00Z
---

**Status:** Accepted for the first source-backed Session timeline milestone of
Timeline Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`. Not implemented. It
builds on [ADR-004](adr-004-local-host-session-catalog-without-pairing.md) at
integration base `ea5818b125b09c05024ae79683f3d2b17fcd2c1b`. Loom source is
cited at `bf51efcd368b532de45c929ec9d9b7f6d39d4687` (runtime code unchanged in
`ea5818b`); OpenCode source at release v2.5.1,
`d98c6c183c72d0f9aa66108721b2a27c04936df2`. The first version of this decision
(commit `32d9d50`) treated the end of pairing as relaxing source rules; that
reading was wrong and this version replaces it.

# Show a Session's journal from host-bound events this instance recorded

## Decision

The local site shows, for a selected Session, a chronological, attributed list
of **tool activity, skill and review-lens loads and Loom record kinds** that
this serving plugin instance recorded for that Session since it started, plus
links to its native child Sessions. Each entry says which agent acted, what
kind of event it was, the tool, skill or lens name where the host supplied it,
the outcome of a finished tool, and when the instance recorded it. No record
text, verdict, prompt, return, Action, Plan or identifier is shown.

A row is released only when three **separate** facts hold:

| Fact | What establishes it | What it does not establish |
| --- | --- | --- |
| **Occurrence binding:** the event happened in this instance's Location | OpenCode delivered the hook or ran the tool through the per-Location service graph that this plugin instance belongs to (see "Occurrence binding"). | Who may read the row now. |
| **Committed writer witness:** this instance committed exactly this row | The instance's own Store connection inserted these bytes, outside any open transaction, and read them back unchanged with their sequence number (see "Committed writer witness"). | Where the event happened. |
| **Release eligibility:** the row may be shown now | The Session is still admitted by the catalog rule, the Store and owner are the same, every dependent row still matches, and each field is on the closed list (see "Release"). | Origin. |

Neither the current Session location nor the writer's identity is used as
proof of origin. The user's withdrawal of pairing (`a47d738d`) changed the
recipient to the local host; it did not relax source scope, origin or
eligibility, and this decision relies on it for nothing else.

**Price:** the journal shows *that* agents worked, with which tools and skills,
in what order, and how Sessions relate. It does not show *what* they found or
decided, because no positive eligibility basis exists for authored Loom text or
verdicts (see "What the reader cannot learn yet"). Work from before the
instance started, from other instances and from paths without a host binding is
not shown.

Example: at 09:40 the operator opens Session 3. They read "09:02 · build ·
started tool `read`", "09:02 · build · finished tool `read` · completed",
"09:05 · build · loaded skill `test-driven-development`", "09:06 · build ·
started tool `subagent`", "09:31 · build · recorded a concern", a **Child
Sessions** group linking Session 4, and the note "Shows only activity this
OpenCode instance recorded for this Session since 09:00." Session 4 shows the
debugger's own tool entries and a named return to Session 3.

## Satisfies

- [BR-010: installed Session timeline increment](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md):
  a readable, attributed chronology of recorded tool and record activity with
  or without an Action, native child links, one shared EngineeringHistory
  projection for the site and a programmatic read. **In part:** findings,
  decisions, verification text, the request, dispatch prompt and return,
  Plans, evidence drill-down and pre-start history are not delivered.
- [BR-011: local startup](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md):
  the ADR-004 listener gate is unchanged; browsing writes nothing.
- [OC-003: disclosure](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new capture, retention or export; no derived text; a view whose
  dependencies cannot all be established is withheld as a whole.
- [QS-006: progressive navigation](../../requirements/quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md):
  bounded paging only. Not qualified here.

Authority on the Timeline Action: local-host audience `a47d738d`, automatic
eligible history `cbbab647`, all Sessions discoverable `26d7a2da`, origin
conclusions `5317309e`, origin concern `b806a8ba`, no eligible prompt or
return source `5368e0c1`, child progress before admission `3b0c250e`. Critique
`f6afbe28` and concern `ba9715ff` required this version.

## Occurrence binding

**Why the Loom side cannot supply it.** One `ledger.sqlite` serves a whole
project (`src/plugin.ts:388–390`), Sessions can move (SDK Session API
`move`, `@opencode/plugin` 2.4.2 `dist/promise/session.d.ts:214`), hook events
carry no location (`dist/promise/tool.d.ts:36–58`), and the plugin awaits
configuration after its current-location check (`src/plugin.ts:2479–2482`;
concern `b806a8ba`). A current-location check, a row's `session_id` or the
writer's identity therefore cannot say where an event happened.

**What the pinned host does.** In OpenCode v2.5.1:

- Each Location gets its own service graph, bound to that Location, containing
  the plugin, plugin-hook registry and tool services
  (`packages/core/src/instance.ts:87–88,106,178–186`).
- The hook registry and the tool service are Location nodes
  (`packages/core/src/plugin/hooks.ts:120`, `packages/core/src/tool.ts:982`).
- A plugin's `ctx.tool.hook` registers into its own graph's registry, and its
  `ctx.location` comes from the same graph
  (`packages/core/src/plugin/host.ts:73,83,159,547`).
- The tool service triggers `execute.before` and `execute.after` only on its
  own registry (`packages/core/src/tool.ts:194,259,274,297`), and runs the
  tools a plugin registers with `ctx.tool.transform` in the same graph.
- Every Session drain re-reads the Session and runs under the services of the
  Session's Location at that moment; a move ends the drain and the next drain
  runs at the new Location (`packages/core/src/session/execution.ts:127,139,148`;
  default selector `packages/core/src/location-services.ts:40–44`). A move of
  an active Session waits for a step boundary
  (`packages/core/src/session/move.ts:127`, `inbox.ts:526`).

So when this plugin instance receives a tool hook, or one of its own tools
runs, the host executed that call under this instance's Location. That is the
occurrence binding. It does not depend on any later lookup.

**Bound write paths.** A row has an occurrence binding only when it is written
for the **same Session** as the host event that triggered the write:

| Path | Host event | Rows bound |
| --- | --- | --- |
| Tool hooks (`src/plugin.ts:2476–2532`) | `execute.before` / `execute.after` for `event.sessionID` | tool started, tool finished, skill loaded (`2519–2527`) |
| Loom tools (`src/plugin.ts:654` onward) | Execution of a Loom tool for `toolContext.sessionID` | records the caller writes for its own Session (`store.record`, `2323`; collaboration writes whose row Session is the caller) |
| Review companions (`src/review-companions.ts:108,166`; `src/plugin.ts:2621–2634`) | Companion tool execution for `tool.sessionID` | review-lens loaded |

**Excluded:** rows written for a different Session than the triggering event
(`src/collaboration.ts:338,444`, `src/question-routing.ts:110` and any other
`system` row), rows from the `context` session hook (`src/plugin.ts:2462`; its
trigger site was not checked), rows written outside these paths (for example
learning catch-up or dormant semantic writes), and every row of another
instance or process.

**Not verified:** that the installed `opencode serve` uses the default Location
selector; a host may supply its own, though private instances are still keyed
within one Location (`packages/core/src/location-services.ts:34–37,262–266`).
The installed proof must confirm the binding (see Confirmation).

## Committed writer witness

The owner is the core setup closure in `src/plugin.ts`, the same owner as the
ADR-004 catalog.

1. **Start.** After the Store opens and before any hook or tool is registered,
   record the Store incarnation: the `Store` object and its connection,
   `review_store_identity.store_id` (`src/store.ts:227–228`), the canonical
   file from `captureScope()` (`src/store.ts:137–141`), and `start_seq`, the
   largest ledger `seq`. Record the start time.
2. **Binding scope.** At each bound path, the call site runs the Store write
   inside `witness.bound(sessionID, () => store.…)`. Every bound Store write is
   synchronous (`src/store.ts:142–145,364–534`; `src/collaboration.ts:191–196`),
   so the binding covers exactly the rows inserted during that call.
3. **Insert observer.** `Store.insertLedger` (`src/store.ts:470–475`) is the
   only ledger INSERT. It calls an optional owner-set observer with
   `{ id, session_id, kind, agent, sha256 }`, where `sha256` is the SHA-256 of
   the exact encoded string passed to the INSERT. The observer keeps a
   candidate only while a binding is active **and** `session_id` equals the
   bound Session. It keeps no body.
4. **Outermost commit.** After the bound call returns, admit candidates only if
   the connection is not inside a transaction (bun:sqlite
   `Database.inTransaction`, Bun 1.4.2 `bun-types/sqlite.d.ts:269`, exposed by
   `src/sqlite-connection.ts`) and a read-back by `id` on the same connection
   finds the same `session_id`, `kind` and `agent`, a `seq` greater than
   `start_seq`, and stored bytes with the same SHA-256. Then the row is
   committed and is exactly the one written. A `seq` alone is never used: a
   rolled-back `seq` can be reused by another writer. If the call throws,
   discard its candidates; if any of them is nevertheless present after the
   throw, mark the witness **incomplete**.
5. **Bound and lifetime.** At most 50,000 admitted rows per instance; at the
   bound, stop admitting and record the time. Never evict. On `lifetime`
   abort, which happens before the databases close (`src/plugin.ts:2653–2660`),
   clear everything and refuse further admission. A restart starts empty.
6. **Failure isolation.** The observer and admission never throw into the
   Store write and do no I/O inside the transaction; any failure marks the
   witness **incomplete**. Ledger bytes and recording behaviour are identical
   with or without the witness.

## Release

For a timeline request the owner, in order:

1. Resolves the catalog handle and rechecks `ctx.session.get` and
   `sessionIsLocal` (ADR-004 catalog rule; this is release scope, not origin).
2. Lists native children (see below).
3. Synchronously, in one owner snapshot: checks the Store incarnation is the
   same as at start, the witness is not **incomplete**, and every admitted row
   of the Session up to the requested page end still has the same `seq`,
   identity and SHA-256 and is not classified by the semantic classification
   table. Then builds the page.
4. Rechecks `get` and `sessionIsLocal` for the Session and each listed child.
5. Returns; the listener checks `live()` when it writes the response.

If any check in step 3 fails, the whole Session view is **History
unavailable**, with no reason, count or placeholder. If step 1 or 4 fails, the
answer is the catalog's `unavailable`.

## Representation

| Field | Released | Rule |
| --- | --- | --- |
| Entry handle | Yes | Random, at least 128 bits, stable for the owner generation. |
| Recorded time | Yes | The row's `created_at`, labelled **recorded**: the owner's clock at insert, not execution time. |
| Actor | Yes | The row's `agent`, which the host supplied as `event.agent` or `toolContext.agent`; 1–200 characters, inert text. |
| Kind | Yes | Closed list: `tool-started`, `tool-finished`, `skill-loaded`, `review-lens-loaded`, `claim`, `result`, `concern`, `assessment`, `qa`, `completion-reported`, `reopened`, `question`, `answer`. Rows of other kinds or phases are not entries. |
| Tool name | Yes | The host's `event.tool`, only if it matches `^[A-Za-z0-9_.:-]{1,120}$`; otherwise "tool". |
| Tool outcome | Yes | The host's `event.status`, `completed` or `error`, on finished tools. |
| Skill name | Only when host-registered | Skill loads: only when exactly one registered skill matched at capture (`registry_content_sha256` present, `src/plugin.ts:2512–2526`); otherwise "a skill". Review lenses: the installed skill the companion resolved and the lens `assessment` or `qa`. |

**Withheld:** every statement, question and answer text and every verdict (no
positive eligibility basis; such text may derive from excluded material,
`src/store.ts:499–526`, `src/engineering-history.ts:146–155`); pairing and
attribution (they can depend on rows this instance did not witness); all IDs
and digests; `evidence_ids`, `artifact_refs`, `action_id`, `node_id`,
`work_ref`, work scope and fingerprints (the Session–Action projection stays
internal, ADR-003); tool input and output; native parts; the transcript;
dispatch prompts and subagent returns. The `subagent` tool's finish is shown
only as a finished tool, never as the child's report (`3b0c250e`, `5368e0c1`).

**Order.** Commit order (`seq` ascending) of the admitted rows. Children are not
interleaved.

## Child Sessions

For Session S the owner lists `ctx.session.list` with the project and
`parentID: S` (at most 50 per page, catalog scan bound) and lists a child only
if its `parentID` is S and both S and the child pass `sessionIsLocal` at
release. Each gets the catalog's handle and "Session N" label. A child that
fails is omitted without any signal. The relation is current host state read
live from the authoritative inventory, between two Sessions the catalog rule
admits, so it raises no historical origin question. The link says the host created the child
under S; it does not say which dispatch created it, what it was asked or
whether it succeeded.

## Coverage

One neutral note, the same for every Session: "Shows only activity this
OpenCode instance recorded for this Session since <start time>. Earlier work,
other instances, record text, verdicts, prompts and returns are not shown."
When the witness reached its bound, add "Activity after <time> is not
included." Nothing is said about whether other rows exist.

## Shared EngineeringHistory seam

- **Projection (programmatic read):** `EngineeringHistory.sessionTimeline` in
  `src/engineering-history.ts`, synchronous and read-only, takes
  `{ session_id, admitted: [{ id, seq, sha256 }] (seq ascending),
  incarnation, after_seq?, limit? (≤ 50) }`, performs release step 3 and returns
  `loom-session-timeline/v1` with record IDs. It reads no host data. It reuses
  the Store's bounded row reads and classification exclusion, not the rich
  `read` view (`src/engineering-history.ts:756–925`).
- **Owner:** the catalog provider gains `timeline(handle, continuation?)`
  performing release steps 1–5, mapping record IDs to entry handles and
  Session IDs to catalog handles. Continuations are random, bound to the owner
  generation, Session and last `seq`, at most 64 kept. Responses are at most
  262,144 bytes.
- **Listener:** `POST /catalog/timeline` with body `{ handle, continuation? }`
  behind the unchanged ADR-004 gate.

## What the reader cannot learn yet

M1 shows activity, not meaning. To show findings, decisions or verification,
the system needs a **positive eligibility basis for agent-authored Loom text
and verdicts** under the local-host audience: either a requirement decision
that such ordinary records are eligible despite possibly quoting excluded
material, or a capture-time classification that proves a statement derives
only from eligible sources. That is a requirement or source-policy decision for
the user through General, not an architecture choice, and it is not made here.
The witness and projection above are the seam it would extend.

## Options and comparison

1. **Host Location-bound events, committed-writer witness, closed metadata
   (chosen).** The only origin found in the pinned host that does not rely on a
   later lookup. Cost: a binding scope at three call sites, an optional Store
   observer, one read-back per bound write.
2. **Previous version (`32d9d50`).** Used the writer witness plus a current
   location check as origin and released authored excerpts, placeholders and
   presence signals. Rejected: current location and writer identity are not
   origin, and text and signals had no positive basis.
3. **Witness every row the Store object inserts.** Admits rows written for
   other Sessions (system targets) with no binding.
4. **Store an origin column.** New retention and schema; any writer can set it.
5. **Stop (Plan stop rule).** Not needed: the bound metadata gives an attributed
   chronology (who, kind, when) with child links, if a thinner one than planned.

## Origin falsifiers

| Falsifier (`5317309e`) | Result |
| --- | --- |
| Same Store, workspaces A and B, Session S | B's hooks fire in B's graph and B's Store object; none of B's rows enter A's witness. |
| S worked in B, then moved to A | A's journal starts with A's first bound row after the move. |
| S moved A → B → A | Rows from both A periods appear; B's never do. A step that was running in A when the move was requested belongs to A, where it ran. |
| Restored or unknown-origin rows | Never admitted. |
| Row changed or removed after commit | The whole Session view is **History unavailable**. |
| Stale owner | `unavailable` after disposal; restart starts empty. |
| Row written by this instance for another Session | Not admitted (no matching binding). |
| Child outside scope | Omitted without signal. |
| Unknown rows used to salvage S | No counts, gaps or placeholders exist to leak them. |
| Controlled allow stub as proof | Not accepted; installed proof uses genuine Sessions. |
| Paired viewer generation, operator binding | Retired with pairing (`a47d738d`); source rules unchanged. |

## Consequences

- **Positive:** a real, source-backed journal; the origin and release seam that
  later views reuse; reversible by removing the observer, bindings and route.
- **Negative:** no text or verdicts; restart empties journals; earlier work and
  other instances never appear; one read-back per bound write.
- **Reader access:** local programs, including agents, can read this closed
  journal over loopback, as `a47d738d` allows for eligible representations.
  ADR-004's single-user workstation assumption still applies.

## Confirmation

**Local tests (owner: implementer)**, with real Store instances on one SQLite
file and the real projection:

- A row inserted through a second Store object (workspace B) for S never
  appears in A's journal.
- A row the bound call writes for another Session is not admitted.
- A rolled-back insert, and an insert made while an outer transaction is open,
  is not admitted; a row committed despite a thrown call marks the witness
  incomplete and the journal unavailable.
- A witnessed row changed or deleted by another connection, or later
  classified, makes the whole Session view unavailable, with no count or reason.
- Changing `store_id` or the Store file makes every journal unavailable.
- A Session moved away gives `unavailable`, also between assembly and return.
- Disposal gives `unavailable`; a new owner on the same file starts empty.
- An observer that throws does not change the Store write.
- Serialized responses contain only the representation fields: no text,
  verdict, ID, path, digest, Action, tool input or output in any byte; hostile
  agent and tool names are inert.
- Reads make no Store writes and change no selection or permission.
- The provider and projection give the same entries, order and coverage.

**Installed proof (owner: reviewer, E2E-001):** with the ordinary installed
plugin under OpenCode 2.5.1 and genuine Sessions, confirm that hooks of the
serving instance fire only for Sessions executing at its Location (two
Locations of one project, one Session moved between them), that the journal of
a Session with a native child and of one without an Action match the Store rows
and the programmatic read, that restart empties journals with the neutral note,
and that cross-site reads stay blocked.

**Reconsider if** the installed host uses a selector that does not bind Sessions
to Locations (then stop), the host adds location to hook events, the user or
requirement owner establishes eligibility for authored text, or the deployment
becomes multi-user.

## Changes to other documents

Applied with this decision: ADR-004 "Ordinary history" row and "Reconsider
if" point here; ARD-021 "Ordinary history decision" notes that this decision
supplies the first release under its rule, narrowed to metadata.

For the implementer and integrator when the slice is delivered, accepted
meaning unchanged: DS-004 "First installed slice" describes the metadata
journal, the child group and the neutral note; BR-010 "Bounded first step"
gains one sentence that this journal is a further bounded step without record
text, earlier work, other instances, Plans or dispatch text.
