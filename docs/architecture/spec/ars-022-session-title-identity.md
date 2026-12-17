---
type: Architectural Specification
title: "ARS-022 — Session identity with the exact native title"
description: "Exact contract for the { handle, title } Session identity on the local site: which admitted native record supplies the title, the fixed validity checks, the wire positions per route, the page's identity and persistence rules, and the conformance proof."
tags: [loom, dashboard, sessions, titles, disclosure, specification]
timestamp: 2026-12-17T00:00:00Z
---

# ARS-022 — Session identity with the exact native title

**Status:** Accepted contract for implementation (realizes ADR-010). Not
implemented. Base: local `83564f1b5ca44afad4f5a428acaecf1493b8b568`.

The owner and the page must agree on one thing: how a Session is named in
every dashboard response. Today it is `{ handle, label: "Session N" }`. After
this change it is `{ handle, title }`, where `title` is either the exact
current OpenCode title, read from the native record that admitted the Session
in that same request, or `null`. The page shows `null` as **Title
unavailable**, identifies Sessions by handle only, and never stores a title
anywhere the browser keeps.

**Example (success).** The catalog lists a native row `{ id: "ses_a", title:
"Fix cache expiry", … }` that `sessionIsLocal` admits. The response row is `{
"handle": "3f…", "title": "Fix cache expiry" }`.

**Example (withheld).** The same Session is renamed by a plugin to a string
containing a newline. The next catalog page carries `{ "handle": "3f…",
"title": null }` and the page shows **Title unavailable**. The handle is
unchanged, so an open journal for it is not "This view changed".

## Derived from

- [ADR-010](/docs/architecture/decisions/adr-010-exact-native-session-titles.md):
  the decision, its drivers and why the alternatives lost.

## Depends on

- [ADR-004](/docs/architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md):
  catalog owner, handle table, listener gate.
- [ADR-005](/docs/architecture/decisions/adr-005-live-witnessed-session-timeline.md)
  §B and [ADR-007](/docs/architecture/decisions/adr-007-retained-session-journal-and-entry-evidence.md):
  journal admission, the `this-instance` fallback, family links (B1), entry
  route.
- [ADR-006](/docs/architecture/decisions/adr-006-session-action-associations-and-plans.md):
  Plans routes.
- [ARS-020](/docs/architecture/spec/ars-020-session-skill-load-statistics.md):
  statistics route.

## Purpose and scope

In scope: every position in a dashboard response that names a Session, the
owner function that produces it, the title checks, and the page's handling of
titles. Out of scope and unchanged: which Sessions are admitted, family
eligibility, paging and row bounds, coverage values, entry and Action handles,
the listener gate, and all other response fields. This specification grants
nothing beyond title text for Sessions already admitted by those rules.

## Constraints

- No new native read, route, capture, Store write, log field or persistence.
- The owner keeps no title state between requests.
- A title is never rewritten: it is sent and shown exactly or not at all.
- Identity, equality, deduplication and consistency checks use handles only.

## Contract

### 1. The Session identity object

```
SessionIdentity = { "handle": string, "title": string | null }
```

- Exactly these two keys, in this order.
- `handle`: unchanged; 64 lowercase hex characters from the owner's handle
  table (ADR-004).
- `title`: the result of `releasedTitle` (section 2) applied to the admitting
  record (section 3), or `null`.
- The key `label` no longer exists anywhere in dashboard responses.

### 2. `releasedTitle(record)`

Input: a native Session record object that the same request admitted for
exactly this Session, or nothing. Output: `string` or `null`. Apply in order;
the first failing step gives `null`:

1. A record was supplied.
2. `typeof record.title === "string"`.
3. `1 <= record.title.length <= 512` (`TITLE_MAX_UNITS = 512`, UTF-16 code
   units, the JavaScript `length`).
4. `record.title.isWellFormed()` (no lone surrogate).
5. `/[\p{Cc}\p{Zl}\p{Zp}]/u` does not match (no C0 or C1 control, DEL, U+2028
   or U+2029; this excludes tab, CR and LF).
6. `/[^\p{White_Space}\p{Default_Ignorable_Code_Point}]/u` matches (at least
   one character that is neither white space nor default-ignorable).

Otherwise return `record.title` itself. No trimming, Unicode normalization,
case folding, truncation, escaping, entity decoding or fallback synthesis
(neither OpenCode's timestamped fallback nor `displayLabel`). Bidirectional
formatting characters (`Cf`) pass and are contained by the page (section 6).
The function never inspects title content for meaning; it has no allow or
deny list of words, agents or origins.

### 3. Owner seam

- **Handle table** (`createSessionHandles`): stores handles only. `issue(native)`
  and `entry(native)` return `{ handle } | undefined`. The label counter is
  removed. Bounds, lifetime and disposal are unchanged.
- **One identity function** in the owner, used by every route:
  `identity(native, admitted)` returns `SessionIdentity | undefined`.
  - `undefined` exactly when `issue(native)` gives no handle (owner ended or
    handle bound); the caller omits the Session as it does today.
  - `title` is `releasedTitle(admitted)` when `admitted` is the record the same
    request's admitting read returned with `admitted.id === native` and that
    read admitted it; otherwise `null`.
  - It is called only inside the route's existing synchronous release block,
    after the existing eligibility decision, so an omitted Session still takes
    no handle slot.
- The admitting record is held only for the duration of the request. It is not
  stored in the handle table, a continuation, a position map or any other
  structure that outlives the request.
- When the proposed ARS-021 hierarchy routes are integrated (branch
  `arch/adr-009-hierarchy-stats-e3d57090` at `4e78895`, not on this base),
  their `identity(native)` seam is this function with the admitting record of
  that request; no other title source is allowed.

### 4. Source per position

| Route and position | Admitting record that supplies `title` | Notes |
| --- | --- | --- |
| `POST /catalog/sessions` → `rows[]` | The native list row for that Session in this response's scan, the same object `sessionIsLocal` admitted in `nativeInventoryPage`. | Each row's title is from its own row. |
| `POST /catalog/session` → body | The `ctx.session.get` record that this `select` admitted (`id` matches, `isLocal` true). | Body becomes `{ "status": "ok", "title": string \| null }`. |
| `POST /catalog/session/timeline`, `scope: "retained"` → `session` | The record from this request's `createSessionAdmission` call with `admitted: true`. | |
| same → `parent` | The record from this request's `admit(parentID)` with `admitted: true`. | Only when the link is released under B1. |
| same → `children[]` | The native child-list row that passed this request's child checks and `isLocal`. | Only when the link is released under B1. |
| `POST /catalog/session/timeline`, `scope: "this-instance"` → `session`, `parent`, `children[]` | None. | Always `null`. |
| `POST /catalog/session/entry` → `session` | This request's own admission record. | |
| `POST /catalog/session/entry` → `entry.links[].session`, `entry.start`/`finish`/`question` `.session` | — | Unchanged: a handle string or `null`, never a title. |
| `POST /catalog/session/statistics` → `session`, and the selected member's `session` | This request's admission record. | |
| same → child members' `session` | The native child-list row that passed this request's child checks and `isLocal`. | Only for a child that is issued a handle (ARS-020). |
| `POST /catalog/session/actions` and `POST /catalog/session/plan` → `session` | None: these routes make no native read of the selected Session. | Becomes `{ "handle": string }`, no `title` key. |
| `POST /catalog/session/plan` → `last_report.entry.session` | — | Unchanged: a handle string. |

A record returned by a read that did **not** admit the Session (wrong `id`,
not local, read error, owner ended) never supplies a title, even when the
caller holds it for another purpose such as reading `parentID`.

### 5. Wire changes, exact

All other keys, orders and rules of each route are unchanged.

```
POST /catalog/sessions        { status: "ok", rows: SessionIdentity[], continuation, coverage }
POST /catalog/session         { status: "ok", title: string | null }
POST /catalog/session/timeline
  { session: SessionIdentity, scope, parent: SessionIdentity | null,
    children: SessionIdentity[], facts, continuation }
POST /catalog/session/entry   { session: SessionIdentity, entry }
POST /catalog/session/statistics
  { session: SessionIdentity, children_read, members: [ { session: SessionIdentity, relation, … } ] }
POST /catalog/session/actions { session: { handle }, actions, continuation }
POST /catalog/session/plan    { session: { handle }, action, plan }
```

The unavailable body stays `{"status":"unavailable"}` byte for byte.

### 6. Page contract

- **P1 Identity.** A Session is its handle. The page never compares, keys,
  sorts, deduplicates, validates consistency or builds element IDs, anchors or
  selectors from a title. Two identities with equal titles are two Sessions.
  The `LABEL` pattern and every `label` equality check are removed; where the
  page checked that a response belongs to the expected Session, it checks the
  handle only. A changed title is never "This view changed".
- **P2 Closed wire.** A response is accepted only if every `SessionIdentity`
  has exactly `handle` and `title`, and `title` is `null` or a string that
  passes steps 3–6 of section 2; Plans routes' `session` has exactly `handle`.
  Anything else is a malformed answer, handled as today.
- **P3 Which title is shown.** Every place that names a Session with handle H
  (rail, heading, family and statistics links, named returns such as "Back to
  …" and "… in [title]", announcements) shows the `title` from the most recent
  response in this page instance that carried H's `SessionIdentity`. `null`
  shows **Title unavailable**. When a response for H is unavailable, or later
  carries `null`, the page discards any title it held for H and every later
  rendering for H shows **Title unavailable** until an eligible response
  carries a title again. Titles are held only in page memory, keyed by handle,
  at most `HANDLE_BOUND` (2000) entries, and cleared when the page's epoch
  changes. A title from one response may be shown while a re-read of H is
  pending; the re-read's result then replaces it.
- **P4 Inert and isolated.** A title is inserted only as text
  (`textContent`, `createTextNode`, or a DOM property or `setAttribute` value
  such as an accessible name), never through `innerHTML`, `outerHTML`,
  `insertAdjacentHTML`, `document.write`, a URL, `href`, CSS or a selector.
  Each rendered title sits in its own bidirectional isolate (`<bdi>`, or an
  element with `dir="auto"`), so embedding and override characters cannot
  reorder the surrounding text.
- **P5 Whole.** A title is shown in full and may wrap
  (`overflow-wrap: anywhere`). No truncation, ellipsis or clamp hides part of
  it. Wording and styling of **Title unavailable**, and how lookalike links are
  distinguished, are DS-004's.
- **P6 Not persisted by the browser.** No title is placed in the address, the
  fragment, `history.state`, `document.title`, Web Storage, IndexedDB, cookies
  or a cache. `history.state` keeps handles and the existing non-title fields;
  `document.title` uses fixed text. Restoring a history entry renders titles
  only from page memory (P3) or the entry's re-read.

### 7. Persistence and logs (owner)

No title in: the Store or ledger, any file, `report()` messages or other logs,
handles, continuations, entry handles, Action handles, error bodies or
response headers. Responses keep `Cache-Control: no-store` and
`Referrer-Policy: no-referrer` (ADR-004).

## Coverage and failure behavior

| Case | Result |
| --- | --- |
| Admitted Session, valid title | Exact string. |
| Admitted Session, `title` absent, `undefined`, `null` or not a string | `null`. |
| Empty, over 512 units, lone surrogate, any `Cc`/`Zl`/`Zp`, only white space or default-ignorable characters | `null`; no reason anywhere. |
| Markup, quotes, `&`, emoji, combining marks, bidi controls, the literal text "Title unavailable" | Exact string; rendered as inert isolated text. |
| Stored OpenCode fallback such as `New session - 2026-12-17T09:00:00.000Z` | Exact string (it is the stored title). |
| Session renamed since an earlier response | Next response that admits it carries the new title. |
| Session moved out of scope or deleted | It is not admitted; existing rules decide unavailable or `this-instance`; never its old title. |
| `this-instance` journal, its family links | `null`. |
| Plans routes | `{ handle }` only. |
| Handle bound reached | Session omitted as today; no identity. |
| Two Sessions with one title | Two identities with different handles. |

## Compatibility

The owner and the page are served by the same process and change together; no
version negotiation exists or is added. A tab loaded before an upgrade fails
closed: the restart retires its handles (ADR-004), and its closed wire rejects
the new shape as malformed. No persisted state carries a label, so nothing
migrates. ARS-020's member shape and ADR-005/006/007 examples change only in
the `session` objects listed in section 5.

## Security

- **Trust boundary:** the title is untrusted host text that crosses from the
  native store to any reader that passes the unchanged loopback gate (peer,
  exact `Host` and `Origin`, custom header, no CORS).
- **Authority:** release follows existing admission in the same request
  (section 4). The title confers nothing; no route accepts a title as input.
- **Injection and spoofing:** sections 2 and 6 (P2, P4) plus the existing
  hash-based CSP. A title can still say anything a person could type; it is
  never an instruction to the page.
- **Size:** at most 512 code units, at most 1,538 JSON bytes per title; a
  catalog page has at most 69 rows, so title bytes stay under about 106 KB.
- **Residual, accepted (Titles B):** title text is readable by every local
  program and every OS account that can reach loopback, and by the reader's
  browser features and extensions like any page text.

## Conformance verification

Specification checks done: every Session position on the current routes is
listed in section 4 (from `src/session-catalog.ts`, `src/session-journal.ts`,
`src/retained-journal.ts`, `src/session-actions.ts` and
`src/dashboard-listener.ts` at the base).

Implementation proof owed (not run):

1. **Owner unit and composition tests (fake host).**
   - Each row of section 4: the title comes from the admitting record. Give
     the list row and a later `get` different titles and assert which one is
     sent; give a not-admitted `get` result a title and assert `null`.
   - `this-instance` journal and its links, entry links, Plans routes: no
     title key or `null` as specified.
   - Section 2 table cases, including exactly 512 and 513 code units, a
     256-character non-BMP title (512 units), a lone high and low surrogate,
     NUL, tab, LF, CR, DEL, U+0085, U+2028, U+2029, U+200B only, U+3000 only,
     U+202E and U+2066 inside text, `<script>`, `"><img src=x onerror=…>`, and
     the literal "Title unavailable".
   - Duplicate titles across two Sessions in the catalog, a journal's
     children and statistics members: distinct handles, both openable, the
     statistics page accepts them.
   - Rename between two requests: the second carries the new title; no owner
     structure contains the old one afterwards.
   - Canary guard: give every native title a unique canary, drive every
     route, and assert a canary appears only in allowed positions of
     responses for admitted Sessions, never in `report()` calls, handles,
     continuations, entry handles, Store files or the ledger.
   - Size bound: a catalog page of 69 rows of 512-unit titles serializes
     within the computed bound.
2. **Page tests (real page against real listener and owner).** P1–P6: no
   "This view changed" from a rename alone; named returns and headings follow
   P3, including discard after an unavailable answer; titles inserted as text
   in an isolate (markup creates no element, no CSP violation, an RLO title
   leaves "Back to …" in order); after browsing, Back/Forward, rename and
   reload, the canary is absent from `location.href`, `history.state`,
   `document.title`, Web Storage, IndexedDB and cookies.
3. **Installed proof (independent reviewer, genuine host; a stub cannot
   qualify).** The ordinary installed plugin on the qualified OpenCode host, in
   an isolated disposable OpenCode data directory:
   - Sessions created with a title, an untitled Session, and a subagent child
     titled by its dispatch description. Record what the host returns for the
     untitled Session (absent title or stored fallback) and that Loom shows it
     per section 2 without synthesizing anything.
   - A real native rename (host `session.update` or the server's rename route)
     shows the new title on the next read of the catalog, journal and
     statistics, with no "This view changed"; the old title is absent from
     later response bytes.
   - Hostile titles set through the real host where the host accepts them
     (over 512 units, control characters, bidi controls, markup): observed
     withheld or inert as specified; a case the host rejects is recorded as
     such, not as a pass.
   - Canary scan of the Loom state directory, logs and the browser profile's
     history and session files after browsing.
   - Existing cross-origin denial and unchanged native rows, permissions and
     Loom state around browsing.

Open dependency: the reconciliations listed in ADR-010 "Consequences" and in
the handback (DS-004 wording, BR-010 slice wording, ARS-021 composition) must
be settled by their owners before the page or the hierarchy routes depend on
them.
