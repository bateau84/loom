---
type: Architectural Decision
title: ADR-004 — Serve the neutral Session catalog to the local host without pairing
description: Next real dashboard milestone after the pairing requirement was withdrawn; owner, caller, release rules, pairing retirement and proof.
tags: [architecture, history, dashboard, sessions, disclosure]
timestamp: 2026-12-16T00:00:00Z
---

**Status:** Accepted for this milestone and implemented on branch
`catalog-no-pairing-e3d57090` (code commit `643185b`, based on `3461a97`; page
correction `9d9ae51`; head `bf51efc`). The independent installed review
**passed** on `bf51efc` (tree `b9814612`; Loom assessment `027a19b4`, which
supersedes its earlier fail `0c02f783`). The pass covers this single-owner
neutral catalog only; see Confirmation, item 3, for what it did and did not
show. Grants neutral Session identities only. Grants no history content.

**Workspace enforcement: see [ADR-011](adr-011-database-workspace-admission.md)
(proposed; its route composition is on a release-candidate branch, supports P1
only, is partly qualified in isolation (see its "Evidence to date") and is not
activated).** On stock 2.5.1 the native rows carry no
workspace, so `sessionIsLocal` enforces project and real path only (`dbf8781c`).
ADR-011 adds a read-only placement snapshot of the serving host's own database
to every admission below, and makes the catalog unavailable where that
snapshot cannot be taken. Until it is integrated and qualified on a host,
"Foreign workspace … rows are excluded" (Confirmation, item 2) is shown with
fake rows only.

**Amended by [ADR-010](adr-010-exact-native-session-titles.md) (accepted, not
implemented).** The user released exact current native titles for admitted
Sessions (Titles B, `caeaf386`). The "Session N" label is replaced by the
Session's exact current OpenCode title, or **Title unavailable**, under the
contract in [ARS-022](../spec/ars-022-session-title-identity.md). The rules
below say where. The installed pass above covers the neutral labels only.

**Several projects (proposed, not implemented).** The operator's scope
choice A (2026-12-22) takes up this decision's "several projects at once"
reconsider trigger. [ARD-022](../design/ard-022-cross-project-session-discovery.md)
keeps one listener and one owner. That owner lists eligible roots from
every project of the verified database and groups them by working
directory; the user extended D-1 for this (Loom answer `6b6d333d`). Which
instance won the port no longer decides which Sessions are listed. It still
decides whose history can be read: only Sessions this owner reads today
open with history, and every other listed Session says its history is
unavailable here.

**Correction after installed review.** The independent installed run of
`8d33a69` found two page defects (concern `5d03caba`): at 320 px, returning to
the list left the opened Session's link hidden and focus on the page body; and
**Back to Sessions** after moving between Sessions through the rail went to the
previous Session. The page now reopens the rail before focusing a list link,
and Back to Sessions uses the browser's Back only when the previous entry is
the list, otherwise it adds the list as a new destination. The earlier page
test could not see the first defect because it removed the stylesheet, so its
simulated browser never hid the collapsed rail. It could not see the second
because its only **Back to Sessions** step followed a direct selection from the
list; its later move between Sessions was checked with the browser's own Back,
not the page's control. The simulated browser now applies the page's own
`display` rules at a given viewport width, and a separate case uses **Back to
Sessions** after a rail move. Neither change touches authority, handles or the
listener.

**Implementation record.** Code: `src/session-catalog.ts` (owner),
`src/plugin.ts` (attaches `dashboardCatalog`), `server.ts` (caller),
`src/dashboard-listener.ts`, `src/dashboard-page.ts`. Where the text below
says "at most 50 rows per native page", the fixed bounds are 50 rows per native
page, 6 native pages and about 20 rows per browser request, 2000 live handles
and 64 remembered continuations. Three facts were established during
implementation and refine the text below:

- **Native list semantics (confirmed from source).** In OpenCode 2.4.2,
  2.5.0 and 2.5.1 (`packages/core/src/session/store.ts` `list`), the `archived`,
  `parentID` and `directory` conditions are added only when the argument is
  present. A project-only call therefore returns archived, child and
  unlinked Sessions together. No second scan of archived rows is needed.
- **A final page still carries a next cursor** (`packages/core/src/session.ts`
  `list`: `next` is set whenever the page is non-empty). The end of the list is
  an empty page, not a missing cursor. The catalog therefore treats only an
  empty page or a missing cursor as the end, and a list that fills its row
  target may lead to a trailing page that is empty. The page then says “No
  more Sessions”; it never calls that “no Sessions”.
- **A core that failed startup has no catalog** and `server.ts` does not start
  the listener for it, so a failed instance cannot take the port from a
  healthy one (it previously would have, serving only “unavailable”).

# Serve the neutral Session catalog to the local host without pairing

## Decision

Opening `http://127.0.0.1:<port>/` shows the Session catalog straight away,
with no pairing step. The catalog comes from the plugin instance that won the
listener bind. The browser gets a project entry, one **Unknown working
directory** group and the Sessions admitted in that instance's own live scope.
Each Session appears only as an opaque handle, named since ADR-010 by its
exact current OpenCode title from the admitted row, or **Title unavailable**
(first shipped with a neutral label such as "Session 7"). Selecting a Session shows its header and says that history is not
available in this version. Remove the dormant pairing routes and the pairing
page. Git history (`b0dafc7`, `3461a97`) keeps them.

This is the smallest real step towards the timeline. It runs against the real
native inventory, it proves the listener-to-owner seam that every later view
will use, and it needs no new source authority. **Price (as first shipped):** the labels did
not tell a person which Session is which; ADR-010 replaces them with titles. Only one OpenCode instance contributes.
Working-directory grouping and all history content remain unavailable.

Example: the operator starts OpenCode in `~/src/atlas`, opens the local site
and sees "Current project → Unknown working directory → Session 1 … Session
23 · More Sessions". The list includes an archived child that has no Loom
records. They select Session 4. The header reads "Session 4" with a scope note
and "History isn't available for this Session yet". Back returns to the list
at the same page with focus on the Session 4 link. Nothing changes in
OpenCode or Loom.

## Satisfies

- [BR-011: local startup](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md):
  keeps the exclusive loopback bind, occupancy skip, read-only behaviour and
  protection against unrelated websites. Satisfied here for the catalog only.
  The Session timeline itself is not yet delivered.
- [BR-010: navigation](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md):
  project and Session discovery for one instance, with partial coverage
  stated. Timeline, Plan and evidence remain open.
- [OC-003: disclosure](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no content, no new capture, retention or export. The recipient is now the
  local host (see below). Source scope is still enforced by the owner.
- [QS-006](../../requirements/quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md):
  bounded sparse paging and honest partial coverage only. Not qualified here.

Authority, Timeline Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`:
`a47d738d` (pairing, human approval and isolation from local software are not
requirements; local programs may read the eligible representation) supersedes
the paired-recipient part of `af0d3742` and the pairing prerequisite of
[ARD-021](../design/ard-021-paired-local-session-discovery.md). Automatic
eligible visibility `cbbab647`, all Sessions discoverable `26d7a2da`, grouping
`564aa279`, port behaviour `f7b1568d` and the source-origin conclusions of
`5317309e` still stand. Visual reference: `DESIGN.md` and
`docs/design/prototypes/loom-ltd.html`. No new design round.

## What source eligibility is still needed?

| Representation | Status under the local-host audience | Why |
| --- | --- | --- |
| Session identities (handle, title per ADR-010 (first shipped as a neutral label), Unknown group, continuation) | **Eligible now.** | Earlier, the blocker was binding a *paired human operator* to authority over the native inventory (ARD-021 "Which owner can say yes?"). `a47d738d` makes the recipient class the local host, and the product rule (`cbbab647`, `26d7a2da`) admits every current Session of a participating scope for identity-only browsing. The owner is the live plugin setup closure. Its scope comes from host-supplied `ctx.location` (project, workspace, directory) and it admits rows with the existing `sessionIsLocal` (`src/plugin.ts:470–474` at `3461a97`). It releases no path, time, parent, archive flag, activity, Action, selection or count. **Title:** since ADR-010, the exact current native title of the admitted row, or `null` (ARS-022); first shipped without it. Software on the same account can already read the native store directly, so this adds no new reader. |
| Working-directory groups | **Not supported.** All rows go under **Unknown working directory**. | Native Location is not execution cwd (ADR-003; OpenCode `schema/src/session.ts:32–62`, `core/src/session/cwd.ts:33–50`). Every admitted row already shares the owner's Location, so grouping by it would add nothing and would mislabel it. Missing capability: a host-supplied per-Session execution working directory that plugins can read `[unverified that any plugin API exposes it]`. |
| Ordinary history, including the closed recording-fact view | **Release contract accepted; implemented, installed-reviewed (E2E-001 `46c372b5`), integrated locally and not activated.** [ADR-005](adr-005-live-witnessed-session-timeline.md) supplies the origin mechanism (host Location-bound events and an exact committed-writer witness), a private projection and the accepted release contract (§B: configured agent IDs and native Parent/Child Session links). Its route (`POST /catalog/session/timeline`) sits behind this catalog's gate and shares its handle table; the owner may issue a handle for a Session with witnessed facts without listing it in catalog pages. This catalog's listing and `select` rules are otherwise unchanged, but the page no longer calls `select` to open a Session: the journal is read for the handle alone. **Retained history:** [ADR-007](adr-007-retained-session-journal-and-entry-evidence.md) extends the same route for an admitted Session so that it reads the Session's own retained Loom rows (`scope: retained`), with this witnessed journal kept as the fallback; implemented, passed the controlled installed review E2E-003 (assessment `8b81450e`), integrated into the local line, not activated. | The audience change removes the operator binding, not the origin requirement (`a47d738d` keeps it). The physical Store is shared across locations, and Sessions can move. So a row can be released for scope A only if its location at the time it was recorded, and the continuity of that row, are established at commit. The current recording facts do not establish this (`5317309e`; `src/store.ts:364–365,462–474`). Missing capability: **commit-time origin witness** for ordinary observations. The next independently useful slice is the one `5317309e` named: the live writer keeps an in-memory, post-commit witness of rows it committed for its own scope during this process lifetime, with no backfill and disposal on teardown. That slice gets its own decision. It is not part of this milestone. |
| Plans and the Actions a Session is tied to | **Released by [ADR-006](adr-006-session-action-associations-and-plans.md); built; passed the controlled installed review (E2E-002); not activated.** | Replaces the earlier "Not released"; the project's own Loom Store is the source, not the native inventory. |
| Dispatch prompt / subagent return, protected, enriched, raw native originals, primary transcript | **Not released.** | Unchanged (ADR-003, DS-004, `cbbab647`); the prompt and return disposition is [ADR-008](adr-008-assignment-prompt-launch-and-return-sources.md). |

## Caller, owner and seam

- **Owner:** the core setup closure in `src/plugin.ts`. It holds `ctx`, the
  canonical `directory`, `sessionIsLocal` and `lifetime`. It attaches a
  `dashboardCatalog` provider to its returned cleanup with `Object.assign`,
  the same way it attaches `captureCompanion` (`src/plugin.ts:2620–2643`).
  It is not a tool, not a public API and not a native permission subject.
- **Caller:** `server.ts` reads the provider from the core cleanup after
  `core.setup` and passes it to `startDashboardListener(port, { catalog })`.
  A setup that loses the bind contributes nothing. Neither do other
  processes.
- **Provider contract (in process):**
  - `page(continuation?)` returns `{ rows: [{ handle, title }], continuation | null, coverage }` (ARS-022; first shipped with `label`).
  - `coverage` is one of `end-reached`, `more-available` or `scan-incomplete`.
  - `select(handle)` returns `{ title } | unavailable` (ARS-022; first shipped with `label`).
  - `live()` is true until `lifetime` is aborted. The listener checks it again
    when it writes a response.
  - `page` and `select` return `unavailable` once `lifetime` is aborted, and
    for a forged, stale or unreadable handle or continuation, one answer for
    all of them. Core is disposed before the listener closes (`server.ts`),
    so this ordering must be safe.
- **Owner rules:**
  - Call `ctx.session.list` with the project filter only and at most 50 rows
    per native page. Admit rows with `sessionIsLocal`, which compares real
    paths and so catches aliases. Apply no archive, parent, Action, activity
    or share filter.
  - Scan at most a fixed number of native pages per browser request.
    Continue past sparse pages.
  - Keep native cursors private, inside a random continuation handle bound to
    the owner generation and position. Never accept a native cursor or ID
    from the browser.
  - Session handles are random and at least 128 bits. Map them to the native
    ID inside the owner and remove duplicate native IDs.
  - Name each row through ARS-022's `identity` function, with the title read
    from the same admitted list row. No Session-label counter and no stored title
    (ADR-010; first shipped as "Session N", stable for the owner generation).
  - Cap the map. Report `scan-incomplete` rather than evicting live handles.
    Clear the map on dispose.
  - `select` rechecks `ctx.session.get` and `sessionIsLocal` before answering.
  - The owner never calls `permission.assert` and never passes a `sessionID`
    or agent for the browser. This is how "no native impersonation" holds.
    It makes no Store writes and changes no selection. It does not log
    handles, IDs or paths.
- **Listener:** `GET /` keeps serving an inert page with a hash-based CSP.
  Data comes only from `POST /catalog/sessions` and `POST /catalog/session`.
  Both go through the existing gate: peer `127.0.0.1`, exactly one `Host` equal
  to `127.0.0.1:<port>` (this also rejects DNS rebinding), exactly one exact
  `Origin`, `Content-Type: application/json`, JSON body of at most 1 KiB, and
  exactly one `X-Loom-Catalog: 1` header. There is no CORS, no redirects,
  `no-store` and `no-referrer`. Every other request, including an oversize
  body and a preflight, gets an empty 404. A malformed body from a request
  that passed the gate gets an empty 400. An unavailable owner is answered
  `200 {"status":"unavailable"}`, a success `200 {"status":"ok", …}`. Check
  that `closed` is false and the provider is live at the time the response is
  written.
- **Page:** keep the DESIGN.md masthead and the DS-004 rail and reading-pane
  structure. Navigation keeps opaque handles in `history.state`. The URL stays
  `/` and carries no handle. On reload, or when a stale handle is used, start
  a fresh read at the root ("This view changed"). Show the scope note "Sessions
  from the OpenCode instance serving this page; other open instances aren't
  included." (ARD-022 milestone 1 supersedes these words: the page's scope line is now DS-004's "First milestone" text.) Show titles as inert, isolated text and keep them out of the
  address, `history.state` and `document.title` (ARS-022 section 6).

## Options considered

1. **Remove pairing; unauthenticated catalog behind the same-origin gate (chosen).**
   This is the least code that stays true. The page has to change anyway,
   because the whole of `src/dashboard-page.ts` is a pairing state machine.
   The `/pair/*` routes, token map and `Confirmation` hook have no production
   caller, because `server.ts` supplies no confirmer and challenge requests
   return 503. Deleting them removes a second access model, and tests that
   assert dead behaviour, from the listener.
2. **Keep pairing dormant or optional next to an unauthenticated catalog.**
   This saves deleting about 100 listener lines and their tests. It loses
   because the installed page would keep offering a **Pair** button that can
   never succeed. It would also leave a credential path that a later change
   could switch on with a weak confirmer, and give ARD-021 two conflicting
   recipient models.
3. **Keep pairing mandatory.** Rejected by the user (`a47d738d`). It is
   blocked in this deployment anyway (`fb349984`).

For contributing scope, the choice is between the **winner's own scope only
(chosen)**, a same-process registry of setups, and the authenticated
cross-process rendezvous in ARD-021. Both wider options add lifecycle and
integrity machinery before the single-owner seam is proven. Defer them until
the operator needs several projects in one view.

## Consequences

- **Positive:** this is the first installed view of genuine native data. It
  exercises the owner/listener seam, lifetime fencing, sparse paging and the
  cross-site gate that later history views will reuse. It is reversible.
- **Negative:** the labels are not memorable and the reader cannot tell
  Sessions apart. Which project appears depends on which instance started
  first. "History isn't available" is the only Session body.
- **Assumed:** a single-user workstation. Other OS accounts on the same host
  can also reach loopback. This milestone exposes only neutral identities.
  Revisit before content release on a shared host.

## Changes to authoritative documents (applied with the code)

- **ARD-021:** retitled “Discover Sessions on the local host”. Status
  updated; items 2–3 of “What can ship without a source grant?”, the trust
  paragraph and the conformance checks no longer describe pairing. “Which owner
  can say yes?” names the local host as the recipient for neutral identities
  and keeps the scope binding, catalog rules and content rules. Later-instance
  participation is marked deferred.
- **DS-004:** the five pairing rows of “Entry and access” are replaced by
  opening the site, catalog unavailable and reload or restart. “Pairing (2.2.1,
  3.3.8)” is removed from the accessibility checks. A short “First installed
  slice” section lists what the site delivers and does not.
- **SC-008, SC-011:** the pairing and cancellation journey is dropped. Access
  changes and restart stay.
- **ADR-003:** Scope names the local host (`a47d738d`); “paired” wording removed.
- **BR-010:** the installed-timeline increment records that neutral Session
  discovery for one instance's own scope is a bounded step that needs no
  pairing and is not the timeline.
- **BR-011:** no change. Its read-only and cross-site criteria now carry the
  whole access boundary.

## Confirmation

1. **Listener (controlled provider allowed):**
   - Wrong `Host`, missing or foreign `Origin`, GET to data routes, missing
     header, an oversize body and cross-origin `fetch` from a second local
     origin all get an empty 404, or fail the preflight.
   - No `Access-Control-*` headers appear.
   - After provider dispose, every request returns unavailable.
   - Forged and stale handles get the same response as each other.
   - `/pair/*` returns 404.
2. **Owner (fake `ctx.session.list` in the native shards):**
   - Archived rows, child rows, rows without an Action and rows without
     records are all admitted.
   - Alias directories are admitted. Foreign workspace or location rows are
     excluded.
   - Sparse and empty pages are followed. The scan bound yields
     `scan-incomplete`.
   - Duplicate IDs get one handle.
   - No response field other than a `title` value is sourced from a native
     path or ID (canary provenance check). Titles follow ARS-022: exact
     when they pass its checks, otherwise `null`; text inside a title is
     not redacted (first shipped: no titles).
   - Selection after a Session moves away returns unavailable.
   - Handles stay stable across pages (first shipped: labels).
3. **Installed (genuine; owner: reviewer; a stub cannot qualify):**
   - Run the ordinary installed plugin in a disposable OpenCode data
     directory with created, archived, child and unlinked Sessions.
   - Record the actual socket owner across concurrent and sequential starts,
     and with an unrelated occupant.
   - Open the site in a real browser with no pairing. The number of
     handles matches the native inventory for that scope.
   - Use keyboard selection, Back/Forward restoration, and test at 320 px and
     200% text.
   - Ledger, selections and permissions are unchanged before and after
     browsing.
   - A cross-site page cannot read the catalog.

   Resolved: the native list without an `archived` argument
   includes archived Sessions (source: see Implementation record), so no second
    scan is needed. The installed run should still show an archived Session in
    the real list.

Status of items 1 and 2 at `643185b`: **done** in
`tests/dashboard-listener-native.test.ts`, `tests/session-catalog-native.test.ts`,
`tests/dashboard-page-native.test.ts` and `tests/server-startup-native.test.ts`
(the page tests drive the real page script against the real listener and
catalog in a simulated DOM). A one-off headless Chrome and real-browser run
against a fake native inventory also showed the list, keyboard selection, Back
and Forward with focus return, an unchanged address, and blocked cross-origin
reads from a second local origin. That is a developer smoke, not the
independent installed review in item 3.

Status of item 3 at `bf51efc`: **passed for this slice, with limits**
(reviewer assessment `027a19b4`, agent-reported). The reviewer ran the exact
ordinary file-package plugin under OpenCode 2.5.1 in a disposable data
directory with created, archived child, parent and unlinked Sessions, in
Chromium 149. Observed: keyboard selection, **Back to Sessions** and browser
Back and Forward with focus on the opened Session at 1280 px and at 320 px
with 200% text; an unchanged address; catalog outage, Retry and recovery after
a restart (old handles gone, a stale tab told “This view changed”); neutral
response bodies with no raw identifiers, titles or paths; and unchanged native
rows, permissions and Loom state files around browsing. Multi-process port
occupancy, an unrelated occupant and cross-site denial were **carried** from
the earlier run `dbb37948` and apply only because the owner, listener and
security gate are unchanged. The implementer's repository gate on genuine
clones of `bf51efc` (typecheck, core tests, build, four native shards) is
recorded in `fb88ec07`.

Not established by this proof: a failed-core installed case, assistive-technology
or WCAG certification, Timeline, working-directory grouping, other instances
or projects, and any release.

**Reconsider if** a host API supplies execution cwd (enable grouping), the
first content view is installed ([ADR-005](adr-005-live-witnessed-session-timeline.md)
§B defines it and its route behind this gate; installed-reviewed and integrated
locally, not activated), the operator needs
several projects at once (participation), or the deployment becomes
multi-user (audience).
