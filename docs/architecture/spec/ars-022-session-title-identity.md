---
type: Architectural Specification
title: "ARS-022 — Session identity with the exact native title"
description: "Exact contract for the { handle, title } Session identity on the local site: which admitted native record supplies the title, the fixed validity checks, the wire positions per route, the page's identity and persistence rules, and the conformance proof. Amendment A1 (proposed, held with ADR-014 F5) replaces the 64-hex Session handle with a stateless sealed identity handle (67–226 base64url characters, one per lifetime between detected live changes) and optional sealed evidence (67–110), within the unchanged 1,024-byte request limit."
tags: [loom, dashboard, sessions, titles, disclosure, specification]
timestamp: 2026-12-17T00:00:00Z
---

# ARS-022 — Session identity with the exact native title

**Status:** Accepted contract for implementation (realizes ADR-010), second
revision after Critic QA `b86db0a8` (concern `75a2b3dc`). Built in the local
site (owner and page) on the title-only increment; the fake-host and fixture
proofs below ran, the installed proof and independent review are owed, and it is
not activated. Base: local `83564f1b5ca44afad4f5a428acaecf1493b8b568`.

**Amendment A1 (section 8): sealed wire withdrawn.**
[ARS-024](ars-024-session-reference-registry.md) is the operative
realization. The Session handle stays 64 lowercase hexadecimal characters,
with no evidence value. Issuance moves from per native ID to per
generation, and the server-side `HANDLE_BOUND` cap is removed. Only A1's
pinning rule (8.6) remains, for title states. Sections 1–7 describe the
built behavior; the owner's issuance behind section 3's seam changes with
ADR-014 slice F5 under ARS-024.

The owner and the page must agree on one thing: how a Session is named in
every dashboard response. Today it is `{ handle, label: "Session N" }`. After
this change it is `{ handle, title }`, where `title` is either the exact
current OpenCode title, read from the native record that admitted the Session
in that same request, or `null`. The page shows `null` as **Title
unavailable**, identifies Sessions by handle only, orders title information
per handle by when each request was sent, and never writes a title to an
application-controlled destination such as the address or `history.state`.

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
- Amendment A1 only: [ADR-014](/docs/architecture/decisions/adr-014-session-generations.md)
  sections 4 and 6 (Session handles, evidence and bounds) and
  [ADR-013](/docs/architecture/decisions/adr-013-whole-family-reads-for-timeline-links-and-consolidated-statistics.md)
  rule 8 (page bound).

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
  table (ADR-004). Under ARS-024 the format is unchanged and issuance is per
  generation; A1's sealed handle and `evidence` key are withdrawn.
- `title`: the result of `releasedTitle` (section 2) applied to the admitting
  record (section 3), or `null`.
- No Session identity carries a `label` key: the Session label and its
  counter are retired. This concerns Session names only. Other `label`
  keys, such as a question's choices `{ id, label }` in entry details
  (ADR-007), are unchanged.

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

### Title text versus independently withheld fields

ADR-003, ADR-004, ARD-021 and DS-004 (addresses) keep native Session IDs,
Location and working-directory paths and other native identifiers out of the
site. Those are **field-provenance** rules, and they stay in force unchanged:
no response key or value, other than a `title` value, is sourced from such a
native field, and nothing on the site uses title text as an identifier,
address, group, key or handle.

A title is released as text under the user's grant `caeaf386`, which covers
generated and unknown-origin titles that may contain conversation or dispatch
excerpts. If that text itself contains something that looks like a Session
ID, a path or a secret, it is part of the exact title and is sent as such.
Loom neither detects nor redacts it and gives **no guarantee** that a title is
free of identifiers, paths or secrets. This grants nothing new: the only field
affected is `title`, and its content is exactly what the grant released.

So a "no native ID or path" check is a provenance check. Test fixtures give
native IDs and paths unique canaries that do not occur in titles; a separate
case gives a Session a title that contains its own ID canary and the directory
canary, and both may then appear only inside that `title` value.

**Interpretation for General to confirm.** The grant also says "no raw
identifiers". This specification reads it as "no identifier released as an
identifier field", which the provenance rule enforces. If General or the user
reads it as also covering text inside a title, the smallest precise decision
is: *"When a Session's exact title contains, as text, that Session's own
native ID or the serving instance's directory path, should the site show the
exact title or Title unavailable?"* Only those exact values can be recognized
deterministically; anything broader needs content heuristics, which this
design excludes, so neither answer yields a general redaction guarantee.
Either answer changes only `releasedTitle` (one added exact-substring step).
Implementation may proceed on the reading above; activation of the title
release waits for this confirmation.

### 3. Owner seam

- **Handle table** (`createSessionHandles`): stores handles only. `issue(native)`
  and `entry(native)` return `{ handle } | undefined`. The Session-label counter is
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
| `POST /catalog/sessions` → `rows[]` | The native list row for that Session on the native page whose placement snapshot (ADR-011 section 6) admitted it, the same object `sessionIsLocal` admitted in `nativeInventoryPage`. | Each row's title is from its own row. A record of an earlier page that refused the Session never names it, even for the same ID; a later page that repeats an already admitted Session does not change its title. |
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
  The Session-label pattern (`LABEL`) and every Session-label equality check
  are removed; where the page checked that a response belongs to the
  expected Session, it checks the handle only. A changed title is never
  "This view changed". Question choice labels are not Session labels and
  are unchanged. A visible list position is context only: it is not a name,
  not an identity and not a substitute for a missing title, and Sessions
  with identical titles cannot be told apart by meaning.
- **P2 Closed wire.** A response is accepted only if every `SessionIdentity`
  has exactly `handle` and `title`, and `title` is `null` or a string that
  passes steps 3–6 of section 2; Plans routes' `session` has exactly `handle`.
  Anything else is a malformed answer, handled as today.
- **P3 One title state per handle, ordered by when requests were sent.**
  Several requests about the same Session can be in flight at once, on
  different routes (for example up to four entry reads, a journal read and a
  statistics read) and they can complete in any order. The page therefore
  orders title information by **request number**, never by arrival:
  - **Request numbers.** One page-wide counter gives every request to a route
    of section 4 the next integer when the page sends it. Numbers strictly
    increase within a page instance and are never reused.
  - **Title state.** For each handle H the page keeps one state `{ n, title }`:
    the request number of the observation that set it and its value (a string
    or `null`).
  - **Observations.** A completed request with number n *observes* H when:
    1. it is accepted under P2 and carries H's `SessionIdentity`: the value is
       that `title`. A catalog page observes every handle it lists; a journal
       its `session`, `parent` and `children`; an entry answer its `session`;
       statistics its `session` and every member; `select` its subject.
    2. it returns the unavailable body and H is its subject handle (the
       request's `handle`) on a route that admits H natively:
       `/catalog/session`, `/catalog/session/timeline`,
       `/catalog/session/entry` or `/catalog/session/statistics`. The value is
       `null`, because that body cannot be told apart from "not admitted".
  - **Title-neutral** (no observation, state unchanged): an unavailable
    catalog page; H's absence from a catalog page or a family list; the Plans
    routes; handle-only links (entry links, `last_report`); a network failure;
    a non-200 status; a malformed answer.
  - **Apply rule.** An observation with number n replaces H's state only if n
    is greater than H's current n; otherwise it is ignored for titles, and the
    rest of the response is handled by the existing rules. It applies whether
    or not the navigation that sent the request is still current.
  - **Bound.** States are held only in page memory and cleared with the page
    epoch. At most `HANDLE_BOUND` (2000) handles have a state. To admit a new
    handle when full, the page drops the state with the lowest n and raises a
    page-wide `floor` to that n. An observation for a handle without a state
    applies only if its n is greater than `floor`. A handle without a state
    shows **Title unavailable**.
  - **What this guarantees.** After an observation from request m is applied
    (a title, `null` or a rename), no answer to a request numbered below m can
    bring back an earlier value, whatever the order of completion. A request
    sent after request m completed reads host state at least as new as m's
    read, assuming the host serves its own committed Session state to later
    reads (`[unverified]` beyond the local store design; covered by the
    installed rename proof). Two requests in flight at the same time may each
    reflect either state, and the higher number wins until the next read. That
    is the existing no-fence rule of ADR-005 and ADR-007: no answer claims to
    be current when sent.
  - **Mounted names.** Every rendered name of H (rail row, heading, family and
    statistics links, named returns such as "Back to …" and "… in [title]",
    and any other mounted occurrence) shows H's current state and is updated
    in place when that state changes, whichever route or view caused the
    change. `null` shows **Title unavailable**. An announcement uses the state
    when it is made; spoken text is not retracted.
  - **Named returns** keep the return target's handle (in `history.state`),
    never its title; their text is that handle's current state.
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
- **P6 Application-controlled destinations only.** The page never writes a
  title to: the address or its fragment; the `history.pushState` and
  `history.replaceState` payloads (`history.state`); `document.title`; Web
  Storage; IndexedDB; cookies; the Cache API; or any request it sends.
  `history.state` keeps handles and the existing non-title fields;
  `document.title` is fixed text. Restoring a history entry renders names only
  from the title states of P3 or from that entry's re-read. This is the whole
  guarantee. What the browser itself keeps or exposes from page content (the
  back-forward cache, restoring a live document, tab previews, crash reports,
  accessibility services, extensions, translation) is outside the page's
  control and is not claimed. `Cache-Control: no-store` governs only the HTTP
  cache.

### 7. Persistence and logs (owner)

No title in: the Store or ledger, any file, `report()` messages or other logs,
handles, continuations, entry handles, Action handles, error bodies or
response headers. Responses keep `Cache-Control: no-store` and
`Referrer-Policy: no-referrer` (ADR-004).

### 8. Amendment A1: Session handles and evidence (proposed)

**Withdrawn except 8.6.**
[ARS-024](ars-024-session-reference-registry.md) is operative. A1's sealed
wire (8.1–8.5 and 8.7–8.9) is withdrawn and has no implementation
authority; the 64-hex Session handle stays. Issuance becomes per generation, and the server-side
`HANDLE_BOUND` cap is removed. **8.6 "Pinning" stays required**, for
title states; there are no evidence states. The length minimum below was corrected to 67 (`eb77a495`).

**Status:** Withdrawn by ARS-024, except 8.6. The rest is kept as the
record of the rejected design.

**What changes.** Only the format and issuing of Session handles, and the
page checks that validate them. Titles, admission, sources per position,
the title-state rules and every other field are unchanged.

#### 8.1 Two values: identity handle and optional evidence

```
SessionHandle   = string matching ^[A-Za-z0-9_-]{67,226}$
SessionEvidence = string matching ^[A-Za-z0-9_-]{67,110}$
```

- Both are canonical unpadded base64url: decoding and re-encoding
  reproduces the string exactly.
- Both are opaque to the page and sealed with AES-256-GCM under
  per-instance keys (the entry-handle construction,
  `src/session-catalog.ts:166–198`), with distinct AAD and version bytes
  (ADR-014 section 6).
- **Handle:** the live generation, the creation-time tag and the native ID
  (plaintext 22–141 bytes). It is the Session's **identity**.
- **Evidence:** the strength class, issued count, slug tag and O2 match tag,
  bound to one handle (plaintext 22–54 bytes). It is never identity, and
  the page never compares it.

#### 8.2 Positions

The handle replaces the 64-hex Session handle in:
- every `SessionIdentity.handle` and `{ handle }` of section 5;
- the handle-only Session strings: `entry.links[].session`,
  `entry.start`/`finish`/`question` `.session` and
  `last_report.entry.session`;
- the request field `handle` of `/catalog/session`,
  `/catalog/session/timeline`, `/catalog/session/entry`,
  `/catalog/session/statistics`, `/catalog/session/actions` and
  `/catalog/session/plan`.

Evidence appears in:
- `SessionIdentity`, which becomes `{ "handle", "title", "evidence" }`, in
  this order, with `evidence: SessionEvidence | null`. It is `null` on
  `this-instance` positions and whenever the issuing answer had an
  optional miss (ADR-014 section 6);
- the `/catalog/session` body, which becomes `{ "status": "ok", "title",
  "evidence" }`;
- the optional request field `evidence` of `/catalog/session/timeline`,
  `/catalog/session/entry`, `/catalog/session/actions` and
  `/catalog/session/plan`. The page sends it when it holds evidence for
  that handle.

Unchanged: Plans routes' `session` is `{ handle }`; catalog, journal and
Actions continuations (64 hexadecimal characters); entry handles (40–256
base64url characters); and Action handles (64 hexadecimal characters).

#### 8.3 Owner

- **Issue.** `issue(nativeRecord, generation)` seals a handle. It returns
  nothing only when the owner has ended, which already makes the answer
  unavailable. Evidence is sealed only when the strength class was
  determined in this answer. There is no Session handle table and no
  Session handle bound.
- **No truncation.** A native record whose ID is outside `uid`, whose
  `time.created` is not a safe non-negative integer, or whose creation time
  positively disagrees with the admitting snapshot is an incomplete record.
  On a list answer (a catalog page, a family read) the whole answer is
  unavailable, as for an incomparable update time today (ADR-011 section
  6). On a single-Session route that Session is unavailable. An optional
  miss never removes a Session; it only makes its evidence `null`.
- **Open.** A handle that fails the pattern, canonical form,
  authentication, version or this instance's keys opens to nothing, and
  the route answers the unavailable body byte for byte, as for a stale or
  forged handle today. Evidence that fails, or whose binding names another
  handle, is ignored as if absent. A request whose `handle` is not a string
  stays `400`, and so does a present `evidence` that is not a string.
- **Resolve.** Fresh-admission routes apply ADR-014 section 6. O2 and O3
  apply ADR-014 sections 4 and 5 with the evidence when supplied.

#### 8.4 Stability

Within one owner instance, a Session lifetime has exactly **one handle** on
every route and page between **detected live changes**. The handle holds
only the generation, the creation-time tag and the ID, and its nonce is
derived from them. Slug availability, an optional miss, the issued count
and K change only the evidence.

The handle changes only when:
- the instance restarts;
- the owner observes a new live generation of the ID (ADR-014 section 4).

A changed handle is another Session for the page (P1). The existing "This
view changed" rule then applies.

#### 8.5 Request size

The request body limit stays **1,024 bytes**
(`src/dashboard-listener.ts:16`). The page serializes requests with
`JSON.stringify` and no whitespace, as today, and base64url needs no JSON
escaping. Worst cases:

| Request | Bytes at most |
| --- | --- |
| `/catalog/session/entry` (handle 226, evidence 110, entry handle 256) | 630 |
| `/catalog/session/timeline` or `/actions` (handle, evidence, continuation 64) | 445 |
| `/catalog/session/plan` (handle, evidence, Action handle 64) | 439 |
| `/catalog/session`, `/statistics` (handle) | 239 |

Each identity in a response grows by at most 162 bytes for the handle,
plus up to 126 bytes for `"evidence":"…"`. A full catalog page of 69 rows
grows by at most about 20 KB. ADR-013's S-W measures page memory with full
family chains.

#### 8.6 Page

- **Patterns.** Separate `SESSION_HANDLE` and `SESSION_EVIDENCE` patterns
  validate every position of 8.2. The 64-hex pattern stays for
  continuations and Action handles only; today one pattern serves both
  (`src/dashboard-page.ts:230,600,659`).
- **P2.** P2 requires exactly `handle`, `title` and `evidence` in each
  `SessionIdentity`. It rejects a 64-hex string in a Session position, and
  a Session handle in a continuation position.
- **Evidence state.** The page keeps one evidence state per handle, ordered
  by request number like P3's title state. `null` is neutral: it never
  clears or replaces held evidence. The page stores it in `history.state`
  beside the handle; P6 is unchanged, because it is no title. The page
  sends it on the routes of 8.2, and never decodes it.
- **Pinning.** Title and evidence states of every **mounted** name are
  pinned, however many are mounted: the rail, a full 2,000-note chain,
  statistics members and named returns together. `HANDLE_BOUND` (2,000)
  and the P3 `floor` apply to unmounted states only (ADR-013 rule 8).
  Stale protection is unchanged: a pinned state keeps its request number,
  so no older answer can bring back an earlier value.

#### 8.7 Privacy and security

- The native ID inside a handle is encrypted and authenticated, so it is
  never released as a field, and the provenance rule above holds.
- Evidence carries no fingerprint: `m` is keyed per instance and compared
  forward by the owner (ADR-014 section 6).
- Equal handles reveal only "the same Session lifetime between detected
  live changes in this instance", which a handle revealed before.
- Neither value contains a title. Keys exist only in owner memory and are
  zeroed on shutdown. Headers are unchanged.

#### 8.8 Compatibility

The owner and the page ship together. A tab from before the change sends
64-hex handles, which open to nothing (unavailable), and its closed wire
rejects the new shape. A `history.state` entry holding a 64-hex Session
handle belongs to an earlier page epoch and is rejected as today.

#### 8.9 Conformance owed

- Patterns, canonical form, and the length extremes (67 and 226; 67 and
  110).
- Every position of 8.2 carries a handle, and evidence where 8.2 says;
  continuations, entry handles and Action handles are unchanged.
- The 630-byte entry request is accepted under the 1,024-byte limit.
- One handle per Session between detected live changes across catalog,
  journal, entry, statistics, Actions and Plan responses: for a Session
  with a valid slug, one without, and across an optional miss. A restart
  changes every handle.
- `null` evidence never clears held evidence. Older evidence never
  replaces newer evidence. Evidence bound to another handle is ignored.
- Tampered, truncated, other-instance and non-canonical handles give the
  unavailable body byte for byte.
- The page rejects a 64-hex Session handle and still accepts 64-hex
  continuations.
- An incomplete native record makes the catalog page unavailable, never
  shorter.
- Every mounted state stays pinned with the rail and a 2,000-note chain
  mounted together.
- No handle, evidence, ID or tag in logs, errors or `report()` messages.

## Coverage and failure behavior

| Case | Result |
| --- | --- |
| Admitted Session, valid title | Exact string. |
| Admitted Session, `title` absent, `undefined`, `null` or not a string | `null`. |
| Empty, over 512 units, lone surrogate, any `Cc`/`Zl`/`Zp`, only white space or default-ignorable characters | `null`; no reason anywhere. |
| Markup, quotes, `&`, emoji, combining marks, bidi controls, the literal text "Title unavailable" | Exact string; rendered as inert isolated text. |
| Stored OpenCode fallback such as `New session - 2026-12-17T09:00:00.000Z` | Exact string (it is the stored title). |
| Session renamed since an earlier response | Next response that admits it carries the new title; the page applies it per P3. |
| Older answer for H completes after a newer `null`, unavailable answer or rename was applied | Ignored for titles (P3); mounted names keep the newer value. |
| Title text contains something that looks like an ID, path or secret | Sent as part of the exact title; not detected or redacted ("Title text versus independently withheld fields"). |
| Session moved out of scope or deleted | It is not admitted; existing rules decide unavailable or `this-instance`; never its old title. |
| `this-instance` journal, its family links | `null`. |
| Plans routes | `{ handle }` only. |
| Handle bound reached | Session omitted as today; no identity. After A1 there is no Session handle bound; an incomplete native record makes the answer unavailable instead (section 8.3). |
| Two Sessions with one title | Two identities with different handles. |

## Compatibility

The owner and the page are served by the same process and change together; no
version negotiation exists or is added. A tab loaded before an upgrade fails
closed: the restart retires its handles (ADR-004), and its closed wire rejects
the new shape as malformed. A `history.state` entry from before the upgrade
that still carries a Session label belongs to an earlier page epoch and is
rejected as today, so nothing migrates. ARS-020's member shape and ADR-005/006/007 examples change only in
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
  browser features and extensions like any page text. Whatever the title
  text contains is released with it (no redaction). What the browser itself
  retains from page content is not controlled by the site (P6).

## Conformance verification

Specification checks done: every Session position on the current routes is
listed in section 4 (from `src/session-catalog.ts`, `src/session-journal.ts`,
`src/retained-journal.ts`, `src/session-actions.ts` and
`src/dashboard-listener.ts` at the base).

Implementation proof as run on the local build, revised after the independent
review `256f2445`. Items 1 and 2 ran against a fake host with the real owner,
Store, listener and page (`tests/session-titles-native.test.ts`,
`tests/session-titles-page-native.test.ts` and the migrated owner and page
suites). An opt-in script over synthetic fixtures in a real Chrome
(`tests/session-titles-browser/qualify.ts`) measures what the fake browser
cannot: wrapping at 320 px and a 160 px layout, exact spacing, keyboard focus,
and where a focused control and the reading place sit after a late title. Item 3
is **not run** and stays owed to the independent installed review.

Proved on the local build:

- **Ordering.** Reversed completion after a null title, after an unavailable
  answer about the Session and after a rename, each with its in-order control;
  the request sent last deciding across the journal, entry, records and
  catalog routes, and for a child, a parent and a records member.
- **Abandoned navigation (the H to J case).** After the reader leaves H for J,
  an accepted unavailable entry reply for H clears H's name on the rail while J's focus, heading, selection and history
  payload stay as they were; an older journal reply cannot bring H's name back;
  a network failure in the same place is neutral. The records route can also be
  the newer request, on a return to a Session (a later visit's records answer
  supersedes an older outstanding journal page); it cannot be asked while the
  Session is open, so within one visit it is only the older request of a pair.
- **Request correlation.** A reply is observed only if it is the answer to its
  request: it names the Session asked about, is of the scope the earlier pages
  were, and for an entry is the entry the list showed (kind, agent, recorded
  time). Four synthetic replies shaped like the wire but not that answer (another
  entry, another Session in an entry reply, another Session in a journal page,
  the other scope) are not observed even after the reader left, and do not
  supersede a valid older reply. The unavailable body about the request's own
  subject is unchanged.
- **Late reflow.** Measured in a real Chrome over synthetic fixtures, after the
  whole reply (title and records) has been applied, against a control run with
  no rename (`tests/session-titles-browser/qualify.ts`), and modelled in the
  fake browser:
  - A 512-unit title arriving with the records: the focused records summary above
    the first entry, and a focused entry disclosure deep in a journal, at 1280
    and 320 px. Same element, in the window, no further from where the reply
    alone leaves it; deep, the first visible entry and its offset are unchanged.
  - A six-character title arriving with the records at 320 px (the title alone
    leaves the control partly visible, the records then push it out): the
    control ends exactly where the reply without a rename leaves it.
  - A 512-unit title in a rail link above the focused row, in a real Chrome
    with the rail's own scrollport and the window both in play: the rail
    scrolls, the page does not (a page at its top keeps its scroll position;
    a scrolled Timeline keeps its first visible entry and offset), and the
    focused row, its row cue and its painted focus ring end fully inside the
    intersection of the rail and the window (control with no rename, then the
    rename, held genuine statistics, after the records are painted). Measured:
    - two rows, first selected and renamed, and second selected with the first
      seen as its child; five rows; a scrolled Timeline, at 1280x850, 1280x700,
      1280x1000 and 900x850;
    - a masthead 120 px taller than the default (158 px), set before the page is
      read and while the row has focus, at 761x1600, 1280x850 and 1280x700,
      with two rows, with five rows and with a scrolled Timeline;
    - at 761x1600, every font size doubled, line height 1.5, letter spacing
      .12em and word spacing .16em, and the masthead's padding and gaps doubled,
      which made the masthead 209 px (the reviewer's setting made it 169 px; this
      is an analogue of it, not the same setting).
    These text-size and spacing settings are synthetic overrides, not browser
    zoom, assistive technology or an installed host. The row is not back at
    its original place: the rail's box grows with its content, so less can be
    scrolled than the title added. The Timeline's first entry moves down with
    the heading's growth because the page is at its top and nothing above the
    first entry is held.
  - **How the rail is fitted.** The sticky rail starts below the masthead at the
    top of the page, and the masthead's height varies. The page therefore gives
    the rail the room the window actually has for it (the window's height less the
    part of the masthead still on screen, so the whole window once the page has
    scrolled past it) and keeps it current when the window, the masthead (observed
    by its whole box) or the scroll position changes; a window narrower than the
    rail's breakpoint has no limit. A fixed offset equal to the default masthead
    (66 px) was tried first; it failed whenever the masthead was taller. The
    fake-browser test models where the shell starts and checks the room follows
    the masthead, the window size and the scroll; the layout itself is measured
    in Chrome only.
  - Exact spacing, as above.
- **Neutral replies, and the one that is not.** A reply with HTTP status 500, a
  transport failure and a malformed records body (an extra key, counts that do
  not add up, an invalid title) are title-neutral on the records route. The
  exact subject-unavailable reply (status 200, body `{"status":"unavailable"}`)
  is not neutral: it is a null observation and clears the Session's name
  (the reversed-completion cases above).

Not proved, kept apart from the above:

- A malformed or context-rejected journal or entry reply that replaces the view
  with a failure state, an unavailable catalog page, and a Session's absence from
  a list leave no name on screen to observe; they rest on the closed-wire rule
  and on the correlation check above, not on a visible assertion.
- Spoken output of assistive technology; production-host behavior; the installed
  rename and capture-to-render proof.
- At 320 px the records arriving above a focused summary move it by their own
  height (the existing own-statistics behavior, unchanged): the summary ends
  about 9 px below the window edge, 35 of its 44 px visible, with or without a
  rename. Only what the title adds is asserted; this clipping is not repaired.
- Layouts other than the ones listed under late reflow (for example a focused
  control in the Plan view, or a rail focused at widths and heights other than those measured above).
- The floor of P3 gives the same result as comparing with the lowest held request
  number once the table is full, so it is not separately observable; it is kept
  as the contract states it.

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
   - Provenance guard: native IDs and paths carry their own canaries that
     no fixture title contains, and appear in no response byte. A separate
     Session titled with its own ID canary and the directory canary shows
     both only inside its `title` value.
   - Question choice `{ id, label }` in entry details is unchanged.
   - Size bound: a catalog page of 69 rows of 512-unit titles serializes
     within the computed bound.
2. **Page tests (real page against real listener and owner, with a fetch
   whose completions the test releases in a chosen order).** Each ordering
   case is chosen so that an implementation using arrival order, first answer
   wins, or one title state per route fails it:
   - **Reversed completion after `null`:** send r1 (journal for H), then r2
     (statistics for H). r2 answers `title: null` and completes first; r1
     answers "Old" and completes second. Every mounted name of H shows
     **Title unavailable**.
   - **Reversed completion after unavailable:** as above with r2 an
     unavailable answer on `/catalog/session/entry` for H. **Title
     unavailable** stays.
   - **Reversed completion after rename:** r1 answers "Old", r2 answers "New",
     r2 completes first. "New" stays.
   - **In-order control:** the same pairs completing r1 then r2 show r2's
     value.
   - **Across routes:** the pairs above over catalog page, journal (`session`,
     `parent`, `children` positions), entry and statistics (`session` and a
     member), in both roles.
   - **Mounted update:** with H shown at once in the rail, the heading, a
     statistics member and a named return, an observation from another route
     updates all of them in place without navigation.
   - **Neutral answers:** Plans answers, a network failure, a 500, a malformed
     answer, an unavailable catalog page and H's absence from a later catalog
     page leave H's name unchanged.
   - **Abandoned navigation:** a higher-numbered answer from an abandoned
     navigation still applies; a lower-numbered one still does not.
   - **Bound and floor:** with a reduced test bound, after H's state is
     dropped, a late lower-numbered answer for H does not apply.
   - **Returns and history:** after Back/Forward, a named return's text comes
     from the current state; no `history.pushState`/`replaceState` payload
     holds a title.
   - P1, P2, P4, P5: no "This view changed" from a rename alone; duplicate
     titles accepted as two Sessions; a Session-label pattern no longer
     exists while question choice labels still render; markup creates no
     element and no CSP violation; an RLO title leaves "Back to …" in order.
   - P6: after browsing, rename, Back/Forward and reload, a title canary is
     absent from `location.href`, every `history.state` payload,
     `document.title`, Web Storage, IndexedDB, cookies and the Cache API, and
     from every request body the page sent.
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
   - Canary scan of the Loom state directory and logs after browsing.
   - In a real browser, the P6 destinations (address, `history.state`
     payloads, `document.title`, Web Storage, IndexedDB, cookies, Cache
     API) hold no title canary after browsing, rename, Back/Forward and
     reload. Browser-owned retention is not a pass criterion and is not
     claimed.
   - Existing cross-origin denial and unchanged native rows, permissions and
     Loom state around browsing.

Open dependencies: the reconciliations listed in ADR-010 "Reconciliations
needed before dependent work" (DS-004 alignment, BR-010 slice wording,
ARS-021 composition, and General's confirmation of the "no raw identifiers"
reading) must be settled by their owners before the page, the hierarchy
routes or activation depend on them.
