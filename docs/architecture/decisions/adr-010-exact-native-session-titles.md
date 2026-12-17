---
type: Architectural Decision
title: ADR-010 — Show each eligible Session's exact current OpenCode title on the local site
description: "Replaces the neutral \"Session N\" label with the exact current native title, read from the same native record that admitted the Session in that request; uniform Title unavailable otherwise; handle-only identity; no persistence, cache or derived names."
tags: [architecture, history, dashboard, sessions, disclosure, titles]
timestamp: 2026-12-17T00:00:00Z
---

**Status:** Accepted on the user's decision (Titles B, recorded as
`caeaf386-af94-4036-bb21-aa24f9c8f7dc` on Timeline Action
`e3d57090-6332-4e77-9edf-b81ef452a3a5`). Second revision after Critic QA
`b86db0a8` (concern `75a2b3dc`). Built in the local site (owner and page) on the
title-only increment; not independently reviewed, not proven on an installed
host and not activated. The exact contract is
[ARS-022](../spec/ars-022-session-title-identity.md). Architecture base: local
`83564f1b5ca44afad4f5a428acaecf1493b8b568` (published `e8e28e9`); OpenCode
source cited at v2.5.1 `d98c6c183c72d0f9aa66108721b2a27c04936df2`.

# Show each eligible Session's exact current OpenCode title on the local site

## Decision

Wherever the local site already names a Session it is allowed to show, it now
shows that Session's **exact current OpenCode title**, not "Session N". The
title is taken from the native Session record that the **same request** used
to admit that Session. When that record has no usable title, or the request
did not admit the Session natively, the site shows the fixed text **Title
unavailable**. It never invents a numbered or derived name. The opaque handle
alone identifies a Session; the title is display text only.

This serves the reader's real problem: with neutral labels they cannot tell
Sessions apart (ADR-004, Consequences). It adds no new reader, no new route, no
capture, no persistence and no grant beyond the title text itself.

**Price.** Titles can contain conversation or dispatch text. OpenCode
generates titles from the first message and recent conversation
(`core/src/session/title.ts:37–48,132–192`), names a subagent Session after
the dispatch `description` (`core/src/tool/plugin/subagent.ts:143–151`), and
any plugin can rename a Session (`core/src/plugin/host.ts:635–637`). The user
accepted that every existing loopback reader, including local programs, can
read that text (Titles B). Titles also change, repeat and can be missing, so
the page must stop treating a Session's name as its identity.

**Example.** The operator opens the site. The rail lists "Fix cache expiry
regression", "Review TTL change (@reviewer subagent)" and **Title
unavailable** for a Session whose title is missing. They open the first one;
its child list shows two children both titled "Run tests", which remain two
separate links. They rename the first Session in OpenCode to "Cache expiry,
round 2". The next read of that Session shows the new title; nothing says "This
view changed", because the Session is the same.

## Problem

ADR-004 released only neutral identities and ADR-003 warned that native titles
can encode conversation and dispatch text. The specifier's question
`8e4decfa-8353-4b52-9ba7-7333b795cbe9` asked whether generated or
unknown-origin titles could be shown, because `Session.Info` does not record
where a title came from (`schema/src/session.ts:32–63`: `title:
Schema.String.pipe(optional)`, no origin field). The interim answer
`d827effe-4ceb-4cec-a3a5-fd208c9f1f17` kept a narrow contract until the user
decided. The user then chose Titles B: show exact current native titles for
independently eligible Sessions, even generated or unknown-origin ones, to the
existing unpaired loopback audience. Existing independent restrictions still
apply; capture, retention, identifiers, permissions and audience are not
expanded. That answer supersedes the interim narrow contract for this class.

The decision question is therefore technical only: **where does a released
title come from, when is it released, how is it bounded, and what stops it
from becoming identity, persisted state or a stale fallback?**

## Satisfies

- [BR-010: layered history](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md):
  Session discovery and family navigation become usable because Sessions can
  be told apart. Discovery scope, family eligibility and coverage rules are
  unchanged. BR-010's description of the first neutral slice ("releases no
  history, title or path") stays a historical slice account; reconciling its
  wording with this decision belongs to the requirements owner.
- [BR-011: local startup](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md):
  unchanged loopback bind, read-only behaviour and cross-site gate. Satisfied
  elsewhere (ADR-004).
- [OC-003: protected sources](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new capture, retention or export; the title is read live from the native
  store and never written. The disclosure of title text itself is the user's
  explicit release (Titles B). See "Independent restrictions" for why no
  separately protected title class exists today.
- [DS-004](../../design/design-spec/ds-004-loom-ltd-journal.md): the title-only
  amendment "Session titles and lookalikes" (commits `5b71c61` and `2dfbb6f` of
  branch `design/titles-b-e3d57090`, composed on this base): exact title as
  inert text, **Title unavailable** otherwise, the same rule for headings,
  links and named returns, no numbered names, a title is not identity, long
  titles wrap, and accepted title observations apply even after the reader
  leaves a view without reviving it. This decision supplies its source rules.
  The family and descendant amendment `3fec1958` (branch
  `design/ds004-family-8183`) is not part of this release and is not a
  dependency.

## Depends on

- [ADR-004](adr-004-local-host-session-catalog-without-pairing.md): catalog
  owner, handle table, listener gate and audience.
- [ADR-005](adr-005-live-witnessed-session-timeline.md) §B and
  [ADR-007](adr-007-retained-session-journal-and-entry-evidence.md): journal
  admission on every read, the `this-instance` fallback and family links (B1).
- [ARS-020](../spec/ars-020-session-skill-load-statistics.md): statistics
  members.
- [ARS-022](../spec/ars-022-session-title-identity.md): the exact contract.

## Decision drivers

1. **Same admission, same record.** A title must never reach a reader for a
   Session that the request did not admit. Taking it from the very record that
   decided admission makes this structural rather than a second check.
2. **No stale or derived names.** No cache, no carry-over from an earlier
   request, no reconstruction from prompts, paths or ordinals.
3. **Exact or nothing.** A shown title is the native string, code unit for code
   unit. Bounds and hostile-input rules may withhold a title, never rewrite it.
4. **Identity is the handle.** Titles repeat, change and can be absent.
5. **No new persistence.** Titles must not reach Loom's disk, logs, handles or
   continuations, nor any application-controlled browser destination that
   the browser may persist or sync (address, `history.state` payloads,
   `document.title`, storage). What the browser itself retains from page
   content is outside the site's control and is not claimed.
6. **Bounded responses.** A title is arbitrary host text; one plugin rename
   must not make a page response or the DOM unbounded.
7. **No revival.** Requests about one Session run concurrently on several
   routes. An older answer must never bring back a title that a newer
   `null`, unavailable answer or rename replaced, on any mounted name or
   named return.
8. **Release fields, not text policing.** Existing rules that keep native
   IDs and paths out of the site govern where a field comes from. They do
   not turn into a content filter on titles, and the site gives no
   redaction guarantee.

## Options and comparison

**Where the title comes from.**

| Option | Mechanism | Outcome |
| --- | --- | --- |
| **S1. The admitting record (chosen)** | Each route already reads a native record to admit a Session (list row through `sessionIsLocal`, `ctx.session.get` through `createSessionAdmission`, child-list row through the child checks). The title is read from that object, in that request. | No extra native reads. Admission and title cannot disagree. Rename appears on the next read. A route that admits nothing natively has no title (see "Routes without native admission"). |
| S2. Owner-side title cache keyed by native ID | Remember the last title seen, refresh on reads, serve it on any route. | Serves titles on routes that never admitted the Session and after it left scope: a stale, ineligible fallback. Adds lifecycle, bounds and invalidation. Rejected. |
| S3. Subscribe to native `Session.Renamed` events | Keep titles current from the bus. | New capture path and in-memory store of conversation-derived text; still needs admission per read. Rejected. |

**What the wire carries.**

| Option | Outcome |
| --- | --- |
| **W1. `{ handle, title: string \| null }` (chosen)** | `null` means "no usable title"; the page renders **Title unavailable** in its own style. A Session literally titled "Title unavailable" stays distinguishable in markup. |
| W2. Keep `label` ("Session N") and add `title` | Keeps a numbered substitute that the user excluded and that readers would read as identity. Rejected. |
| W3. Server sends the display string, including "Title unavailable" | Conflates fixed UI text with native text and moves wording into the owner. Rejected. |

**How hostile or oversized titles are handled.**

| Option | Outcome |
| --- | --- |
| **H1. Withhold (send `null`) unless the title passes fixed checks; otherwise send it unchanged (chosen)** | Exactness holds for every title shown. A withheld title looks like any other unavailable title: no reason is disclosed. |
| H2. Truncate, trim, normalize or replace controls | Rewrites the title; a shown string would no longer be the exact title. Truncation can split surrogate pairs. Rejected. |
| H3. No bound | A plugin rename of megabytes would inflate every page that lists the Session. Rejected. |

**How the page orders title information for one Session.**

| Option | Outcome |
| --- | --- |
| **O1. One title state per handle, replaced only by an observation from a later-sent request (chosen)** | Page-only; no wire or owner change. Completion order cannot revive an older value. An unavailable answer about the Session counts as `null`. Overlapping requests settle on the higher number until the next read, which is ADR-005/007's existing no-fence rule. |
| O2. Owner stamps each identity with an observation sequence | Cannot be carried by the unavailable body, which must stay byte-identical; adds owner state; exposes a request counter; still only orders reads partially when they overlap. Rejected. |
| O3. Last arrival wins, or one state per route | Revives stale titles after `null`, unavailable or rename (Critic concern `75a2b3dc`). Rejected. |
| O4. Serialize all requests about one Session | Delays independent reads (the page reads up to four entries at once) without improving on O1. Rejected. |

The checks are fixed in ARS-022: a string of 1–512 UTF-16 code units, well
formed (no lone surrogates), with no control characters (`Cc`) or line and
paragraph separators (`Zl`, `Zp`), and at least one character that is neither
white space nor default-ignorable. OpenCode's own generated titles are at most
100 code units (`title.ts:21,34–35,190`); 512 leaves room for dispatch descriptions
and manual renames while bounding a catalog page's title bytes to about 106 KB
(69 rows × 1,538 bytes). Bidirectional formatting characters are allowed and
contained by rendering each title in its own bidirectional isolate.

**Untitled Sessions.** OpenCode stores an untitled Session with no title and
supplies a timestamped fallback such as `New session - 2026-12-17T09:00:00.000Z`
only on some compatibility surfaces (`util/src/session-title-fallback.ts`).
Loom passes through exactly what the admitting record contains. A missing
title is `null`; a stored fallback string is shown as it is (it then carries
the creation time as part of the title). Loom never synthesizes the fallback
or OpenCode's `displayLabel`. Which of the two the plugin host returns is
`[unverified]` and is part of the installed proof.

## Routes without native admission

The Plans routes of [ADR-006](adr-006-session-action-associations-and-plans.md)
read only Loom's Store for the selected Session and make no native read of it
(`src/session-actions.ts:94–119,130–160` at the base). They therefore carry
`session: { handle }` with no `title` key. The page names the Session from the
journal response of the same reading view. Adding a native read to those
routes just to fetch a title was rejected: it adds a read per Plan request to
serve text the page already has from an admitted read.

The `this-instance` journal of ADR-005 §B answers only when the Session is
**not** currently admitted. Its `session`, `parent` and `children` titles are
always `null`: the Session's current native state belongs to a scope this site
cannot vouch for, and that view must name no reason. Entry links into other
Sessions keep carrying only a handle (ADR-007).

## Title text and withheld fields

The rules that keep native Session IDs, Location and working-directory
paths and other native identifiers off the site (ADR-003, ADR-004,
ARD-021, DS-004 addresses) stay in force as **field-provenance** rules: no
response value other than a `title` is sourced from such a field, and
title text is never used as an identifier, address, group or key. Text
inside an exact title is released as part of it under `caeaf386`, which
covers excerpts of conversation and dispatch text. Loom neither detects
nor redacts such text and gives no guarantee that a title is free of
identifiers, paths or secrets. No new permission follows: the only field
affected is the one the grant released. The grant's phrase "no raw
identifiers" is read as "no identifier released as an identifier field";
General confirms this reading or puts the precise question in ARS-022
("Title text versus independently withheld fields") to the user before
activation.

## Independent restrictions

The user's release covers titles of individually eligible Sessions; it does
not lift restrictions that apply independently. The owner has no
source-recognizable restriction to check today:

- OpenCode `Session.Info` has no origin, sensitivity or restriction field
  (`schema/src/session.ts:32–63`).
- Loom does not create restricted Sessions in production: the restricted
  Evaluator execution adapter is absent
  ([ARD-012](../design/ard-012-learning-restricted-execution.md), Decision).
- OC-003 restricts Loom-captured sources and reports derived from them. A
  native title is not captured or derived by Loom, and the same account can
  already read it in the native store; Loom's own native tools already return
  titles to native callers (`src/plugin.ts:1682,2066`).

**Disposition:** Titles B applies to every Session that passes the existing
admission rules. No heuristic stands in for a missing marker: the owner never
withholds or releases a title because of its text, agent, parentage or
apparent origin. **Reconsider if** a Session class gains an accepted
disclosure restriction (for example a production restricted Evaluator, or a
host-side sensitivity flag). That class then needs a source-recognizable
marker that the owner's identity function checks before release; until such a
marker exists, such Sessions must not be created on a host that serves this
site.

## Consequences

- **Positive:** Sessions become distinguishable. Rename shows up on the next
  read without a "changed" interruption. The owner loses its Session-label
  counter and the page loses Session-label consistency checks, which were
  proxies for handle identity.
- **Negative:** chat and dispatch excerpts, including anything sensitive a user
  typed into a first message, are readable by any local program and any other
  OS account that can reach loopback (ADR-004 already assumes a single-user
  workstation). Many Sessions may share a title or show **Title unavailable**,
  so link text alone does not distinguish them. The browser tab title becomes
  fixed text. Titles appear in the page DOM, so the reader's own browser
  features and extensions (translation, page capture) see them like any other
  page text.
- **Meaning changes:** the Session label (neutral, stable for the owner generation,
  unique) is retired. "Title" is native, mutable, non-unique display text.
  Identity is the handle alone; a title change is never "This view changed".
- **Power and other uses:** no reader gains write or control. A local program
  could poll the catalog to watch titles change, which is a feed of
  conversation summaries; this is within the accepted same-account audience.
  An agent can rename a Session to misleading text; the page renders it as
  inert, isolated text and offers no action based on it.
- **Reversible:** the change is confined to one identity function and the
  page; reverting restores neutral labels.

**Reconciliations needed before dependent work.** These belong to other
owners; this decision does not make them.

| Item | Owner | Why |
| --- | --- | --- |
| DS-004: the title-only amendment is integrated on this line (`5b71c61`, `2dfbb6f`, branch `design/titles-b-e3d57090`, authorized by General's answer `4462fe74`). It states the fixed browser tab title, that a newer accepted `null`, unavailable answer or rename updates mounted names and named returns while older replies never restore stale text (ordering mechanics are ARS-022 P3), that abandoned navigation cannot change the view, focus or return but does not discard an accepted title observation, that visible list positions are context only, and that identical titles cannot be told apart by meaning. It does not depend on `3fec1958`; family and descendant work is separate. The architecture supplies no extra context: no times, paths or numbers. | Designer (done) | Dependency retired for Titles B; remaining DS-004 wording stays with its owner. |
| "No raw identifiers" in the grant `caeaf386`: confirm the field-provenance reading, or put ARS-022's precise question to the user. | General | Blocks activation of the title release, not implementation. |
| BR-010: its account of the first slice ("releases no history, title or path") stays true as history; confirm no requirement now reads it as a standing prohibition. | Requirements owner | Avoids an apparent conflict with this release. |
| ARS-021 (proposed hierarchy routes, branch `arch/adr-009-hierarchy-stats-e3d57090`): its `identity(native)` seam must use ARS-022's identity function with the admitting record. | Architect at integration | One title source for every route. |

**Security assessment (design adequacy only; no implementation inspected).**

| Claim | Basis in this design | Remaining proof |
| --- | --- | --- |
| A title is released only for a Session the same request admitted. | The identity function takes the admitting record or nothing (ARS-022 "Source per position"). | Fake-host tests with differing records per read; installed canary scan. |
| A hostile title cannot run script, change structure or reorder surrounding text. | Text-only insertion, closed wire validation, existing hash-based CSP, one bidirectional isolate per title. | Page tests with markup, RLO and isolate cases; installed browser run. |
| No title is persisted by Loom or written to an application-controlled browser destination. | ARS-022 section 7 and P6. | Canary scans of Store files and logs; checks of the address, `history.state` payloads, `document.title`, storage, cookies and Cache API. Browser-owned retention is not claimed. |
| An older answer cannot revive a superseded title. | ARS-022 P3: per-handle state replaced only by a later-sent request's observation, with a floor for dropped states. | Reversed-completion page tests across routes (ARS-022 Conformance item 2). |
| No field other than `title` carries a native ID or path. | Field-provenance rule ("Title text and withheld fields"). | Provenance canary tests, including a title that contains its own ID. |
| Responses stay bounded. | 512-unit cap and fixed row bounds. | Size test at the bound. |
| Cross-site reading is still impossible. | Listener gate unchanged (ADR-004). | Regression of the existing cross-origin tests. |

## Confirmation

This decision is falsified if any of the following is observed:

1. A title appears in a response for a Session that the same request did not
   admit (not-admitted parent or child, `this-instance` scope, entry links,
   Plans routes, a Session moved out of scope).
2. A shown title differs from the native string by any code unit, or a title
   failing the ARS-022 checks is sent.
3. A title appears in Loom's Store, ledger, logs, handles, continuations or
   entry handles, or the page writes one to the address, a `history.state`
   payload, `document.title`, Web Storage, IndexedDB, cookies or the Cache
   API.
4. A rename alone produces "This view changed", or two Sessions with one title
   are merged, rejected or confused.
5. After a rename, a read of an admitted Session returns the old title.
6. A mounted name or named return shows a value from a lower-numbered
   request after a higher-numbered observation for that Session was
   applied.
7. A response field other than `title` carries a native ID or path.

The proof obligations, including a real native rename in an isolated OpenCode
data directory and hostile-title coverage guards, are listed in
[ARS-022](../spec/ars-022-session-title-identity.md) "Conformance
verification". The independent installed review owns them; this decision does
not claim them.

**Reconsider if** the deployment becomes multi-user (audience), a restricted
Session class appears (see "Independent restrictions"), the host adds title
provenance or a length bound (the checks may then be relaxed or tightened), or
readers still cannot distinguish lookalike Sessions in practice (a design
question about permitted context, not a reason to derive names).
