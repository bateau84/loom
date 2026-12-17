---
type: Architectural Design
title: ARD-021 — Discover Sessions on the local host
description: One installed listener, independent live owner decisions for discovery and ordinary history, and their release limits. Pairing was withdrawn.
tags: [architecture, history, disclosure, sessions]
timestamp: 2026-12-15T00:00:00Z
---

**Status:** Proposed. **Pairing is withdrawn** (`a47d738d`): the user said
isolation from local software is not a requirement, so the recipient is the
local host and no pairing step exists. [ADR-004](../decisions/adr-004-local-host-session-catalog-without-pairing.md)
records and implements the first slice, the neutral Session catalog of one
instance's own scope. That slice is built, covered by focused tests and passed
an independent installed-browser review at `bf51efc` for that scope only
(ADR-004, Confirmation item 3). Source release for ordinary history stays
conditional on competent ownership. (The file keeps its original name so links
resolve.)

# Discover Sessions on the local host

Serve the real Session page from the installed plugin to the browser on the
local host, with no pairing step. Only a live owner can supply a selectable
Session. For example, an archived child without an Action still gets a
distinct entry. If its working directory cannot be disclosed, it belongs under
**Unknown**. Selecting it changes only the browser view; it grants no read of
its work.

## Satisfies

- [BR-011: local startup](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md):
  use the exclusive bind and read-only controls below. The same-origin
  request gate stands in for the withdrawn pairing as protection against
  unrelated websites.
- [BR-010: navigation](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md):
  project and Session discovery only. [Shared history](ard-008-learning-engineering-history.md)
  owns the projection. Timeline, Plan and evidence navigation remain separate.
- [OC-003: disclosure](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  enforce recipient and source checks independently; no new capture, export,
  persisted view or change to evaluation or report rights.
- [QS-006: progressive navigation](../../requirements/quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md):
  verify selective entry, focus, denial and read-only behavior below. For an
  unfamiliar investigator starting with a known Session or Action in large
  planned and equivalent unplanned histories with unavailable originals, the
  bounded overview, coherent branch expansion, failure/rerun/correction and
  revision distinctions, cross-format agreement, comparative calls, UTF-8
  bytes, latency, fixture limits and need for enumeration or known child IDs
  remain parent history qualification. Catalog performance cannot prove them.

Authority: Timeline Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`, all
Sessions `26d7a2da`, grouping `564aa279`, automatic eligible history `cbbab647`
(supersedes the manual-share question, `585b0f0c`). `a47d738d` supersedes the
paired-recipient part of `af0d3742` and the pairing prerequisite this document
first stated; local programs, including agents, may read the same eligible
representation. It does not authorize broader source disclosure, inherited
native permissions or external publication.
Use [ADR-003](../decisions/adr-003-session-catalog-and-content-authority.md)
for the inventory/content distinction. No per-Session sharing is required.

## What can ship without a source grant?

At `7c3009f`, `server.ts` starts `src/dashboard-listener.ts` after core setup;
the listener returns empty 404s. Replace only the root with a bundled, inert
until activated, keyboard-operable page. Keep the literal `127.0.0.1` and
configured port (default 4319). No external address, fallback, second
listener or takeover. Optional failure must not unwind core, block startup on
human input or disable later instances.

1. Serve only the exact numeric authority and local peer. Require exact
   same-origin POST with JSON and a custom header for data requests. Reject
   ambiguous Host, missing or foreign Origin on POST, cross-site initiation,
   upgrades outside the private owner channel, CORS and redirects. Use
   no-store, no-referrer, no framing and a restrictive self-contained content
   security policy. No credentials or native identifiers in URLs, cookies, durable
   browser storage, logs, tool output or evidence. No Session label or title
   from the site in URLs, cookies, browser storage, `history.state`
   payloads, `document.title`, logs or evidence (titles: ARS-022 P6).
2. *(Withdrawn.)* The pairing exchange and desktop confirmation are removed
   (`a47d738d`). Git history (`b0dafc7`, `3461a97`) keeps them.
3. Show **Catalog unavailable** when the owner cannot provide Sessions, not an
   empty list. This boundary needs only the owner's catalog, no ledger or
   history call.

A local program on the same account can already read the native store and may
read what this site serves. The target assumes a single-user workstation: on a
shared host other accounts can also reach loopback. Release of neutral
identities does not depend on that; release of any content must revisit it.

## Which owner can say yes?

The user settled the audience and purpose of minimal discovery. No further
choice about manual publication is needed. **The plugin must actually control
the source for this purpose.** Bind the decision inside the installed setup
closure to its host-supplied source namespace, project, workspace, canonical
location, live generation and exact requested view. For neutral Session
identities the owner is that closure: it holds the native context and the real
membership check, and `a47d738d` makes the recipient the local host, so no
separate operator-to-source binding is required. For anything read from the
Loom Store, the source owner must still establish origin, provenance and
current release restrictions; the listener cannot self-appoint. Do not infer
them from process UID, file readability, port ownership, a project setting,
`isLocal`, an agent's grant or a browser assertion. No new native principal or
global permission rule.

**Catalog decision.** The fixed product rule admits every current native
member of the owner's own participating scope to the local host for
identity-only browsing, subject to source restrictions. Use owner-private
project-filtered `ctx.session.list` pages (at most 50) and the real
`sessionIsLocal` check, including canonical aliases. No archive, parent,
Action, activity, share or history-eligibility filter. Never accept native
cursors from the browser. Bind random continuation handles to owner
generation, source, project, filter and position. Traverse sparse pages
without exposing foreign page boundaries; bound work per request and report
only neutral incomplete coverage if the scan cannot finish. Live order is
not a snapshot. Recheck exact Session identity and location on selection.

Return only opaque handles for admitted projects and Sessions, a Session
named by its exact current native title or **Title unavailable** under
[ADR-010](../decisions/adr-010-exact-native-session-titles.md) (first shipped
as distinct neutral labels), **Unknown** and scoped navigation. No raw
IDs, parentage, archive flags, paths, timestamps, totals, activity
or Plan hints. Group by a neutral directory handle only if the owner can
authorize both actual working-directory identity and its equality relation;
native Location alone is not execution cwd. Unknown cannot repair missing
membership. Deduplicate by authoritative source namespace, project and
Session identity, never by title, label or directory. Incomplete owner coverage is
not a complete project inventory.

**Ordinary history decision, not a catalog operation.** [ADR-005](../decisions/adr-005-live-witnessed-session-timeline.md)
supplies the origin mechanism for the rule below (the host delivering the
event through this instance's Location, plus an exact committed-writer
witness), a private projection and the accepted release contract (§B):
fixed kinds, recorded times, the configured agent ID from each witnessed row,
and native Parent/Child Session links between independently eligible journals.
Witnessed facts stay eligible where they were recorded for the serving
instance's life, whatever later happens to the Session. §B is implemented
and installed-reviewed (a gated `POST /catalog/session/timeline`; E2E-001 `46c372b5`);
it is integrated locally and no installed Loom serves it until General activates it.
The smallest positive
rule for a competent Loom owner is a closed representation of its own
Session-local recording facts: ordered opaque event identities, validated
record-kind enum and owner-generated recording time, with explicit coverage.
Use the shared EngineeringHistory source identity and ordering, not a
parallel timeline or the existing rich response stripped in the browser.
Require positive first-party provenance for those fields, an ordinary
source classification, a current authorized root and the full dependency
set for that representation. Check each contributor against the same
local-host audience and its own current release restrictions, including references
that influence membership, order or gaps. No stored prose, tool arguments,
external originals, semantic/enriched data, transcript or protected source.
`src/engineering-history.ts:724–747` mixes rich fields with metadata;
`src/semantic-reader.ts:182–192` only excludes affected rows. Neither proves
positive provenance or grants transfer. Withhold the whole dependent view
on uncertainty, not just offending rows. Automatically include newly eligible
work on fresh reads. This narrow rule cannot substitute for all eligible
ordinary views; each additional representation needs its own demonstrated
source basis, not another human share.

## How do later instances participate?

*Deferred.* ADR-004 serves only the instance that won the bind. A same-process
registry or the design below is needed only when the operator wants several
projects in one view. It is not built.

The winning listener is the only browser endpoint. Use direct private calls
for local owners. A process-local list alone loses other processes; scanning
their Stores loses live authority. For later processes use outbound persistent
connections to that same listener, not another server. Authenticate both
ends before any owner facts: winner-only ephemeral rendezvous key in a
trusted operator-private runtime directory, scoped by port and generation,
fresh mutual challenge proofs with distinct roles and authenticated ordered
frames bound to the connection. No key over HTTP, browser registration or
owner data sent on occupancy alone. Require protected key custody and
matching deployment namespace; this proves channel membership, not source
competence. No compatible authenticated winner means no participation and
no change to ordinary OpenCode use. Verify the concurrent bind/publication
race; a loser must not permanently miss a winner still publishing its key.

Serve one owner-authorized page at a time. The owner validates its
membership, dependencies and exact final representation against
current authority before handing off an immutable response for just that
request. The listener checks request, active owner connection and
generation synchronously at response commit, without an intervening await
or later enrichment. Invalidate mappings on disconnect, replacement or
disposal; never replay an old page. A disconnected peer, unverifiable
source change or stale continuation yields only non-sensitive unavailable
status. A remote preflight cannot fence independent revocation. Where
authority can change between handoff and commit, require a source-backed
validity guarantee through commit or withhold; socket liveness is not one.
Do not build a distributed grant system in anticipation of such support.

## What would demonstrate conformance?

Independently exercise the ordinary installed plugin, not a test page.
Observe the actual socket and process across concurrent and later starts
and an unrelated occupant. Open the site with no pairing step and verify
keyboard focus, selection, Back and Forward, and a fresh restart. Reject
cross-origin requests, wrong Host and any request after disposal. Inspect
complete responses, logs and state: no field sourced from a native
identifier or path, and titles only as ARS-022 allows (title text is not
redacted),
no changed work, permissions, dispatch or Loom selection. The checks listed in
[ADR-004](../decisions/adr-004-local-host-session-catalog-without-pairing.md)
"Confirmation" are the current release criteria for the catalog slice.

For release, require a real bound owner as a positive control. Compare the
native inventory of that scope with the browser: aliases, archived children,
unplanned work and sparse pages. Verify genuine keyboard selection, Unknown
grouping and no content. Challenge a foreign location, forged handle, stale
page, owner exit and hostile title (withheld or inert per ARS-022). Inspect headers, bytes, errors and
continuations for leaks. For history separately compare the authorized shared
projection and deny a changed contributor, missing provenance or enriched
input. A universal denial cannot pass either positive control. Revisit the
audience if the deployment becomes multi-user.
