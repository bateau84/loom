---
type: Architectural Decision
title: ADR-003 — Separate Session discovery from history disclosure
description: Which native inventory and evidence paths can serve the local timeline reader.
tags: [architecture, history, sessions, disclosure]
timestamp: 2026-12-15T00:00:00Z
---

**Status:** Proposed. This decision grants no access.

# Separate Session discovery from history disclosure

## Decision

Use the live participating owners' native Session inventory for the picker,
not a list of shared timelines. An archived child with no Loom records must
still be selectable. Selection alone cannot show its history, linked Plan,
dispatch prompt or return. A manual content share, if authorized, would
govern **contents only**. No existing native tool invocation admits the browser.

## Satisfies

- [BR-011: local startup](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md):
  automatic loopback-only hosting and configured-port contention, clarified
  by `f6e556dd` and `f7b1568d` on the Timeline Action below.
- [BR-010: layered history](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md):
  separates discovery from selective reads. Actual browser dispatch text and
  Plan release lack an eligible source or caller respectively.
- [OC-003: source restrictions](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new capture, transfer, retention or implied rights from references.
- [QS-006: progressive navigation](../../requirements/quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md):
  addresses bounded discovery and honest gaps only. Large planned/unplanned
  navigation, call/byte/latency comparisons and human usability remain with
  the parent history qualification.

Scope: Timeline Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`, local-host
audience `a47d738d` (it replaced the paired audience `af0d3742`), catalog
`26d7a2da`, grouping `564aa279`, detail `cfd42b2a`. [ADR-004](adr-004-local-host-session-catalog-without-pairing.md)
applies the catalog half of this decision.
Source references below use Loom `d85d320` and
[OpenCode 2.5.1](https://github.com/anomalyco/opencode/tree/d98c6c1/packages).

## Where can the site listen?

Ordinary installed plugin startup automatically attempts one exclusive HTTP
listener at literal `127.0.0.1` on the configured port. Use the same address
across Sessions and processes; no configurable host, wildcard, external bind,
second address, port sharing or fallback port. Let the exclusive bind decide
concurrent starts, not an earlier availability check. On occupancy skip site
startup without takeover or disruption to OpenCode. Never assume an occupant
is Loom or send it evidence based on occupancy. Loopback restricts the socket,
not separately operated proxies or tunnels. It grants no reader or source rights.

## Why not reuse the tool response?

`src/plugin.ts:469–479,2007–2037` queries one project **and** directory,
checks workspace and real path, and adds title, parent and selection. One
owner misses other participating directories. Returning the envelope would
disclose unnecessary content. Action membership or shares would omit Sessions.

Use `ctx.session.list` for each participating owner with its project and
directory, without Action, parent, archive, activity or share filters. Check
each row against the live project, workspace and location. Exact directory
matching can miss aliases: where needed use the native project filter alone
inside the owner and verify membership against participating locations before
any release. Project identity alone never admits an unrelated location.
Deduplicate overlapping owners by authoritative source and Session identity.
Never silently declare complete coverage when membership cannot be established.
The workspace part of this check cannot be made from native plugin reads at
the 2.5.1 pin; for the local site it is made by the placement snapshot of
[ADR-011](adr-011-database-workspace-admission.md) (proposed; its route
composition is on a release-candidate branch, supports P1 only, is partly
qualified in isolation (see its "Evidence to date") and is not activated).

`core/src/plugin/host.ts:608–610`, `core/src/session/store.ts:160–201` and
`core/src/session.ts:440–461` show optional filters and live updated-time/ID
paging, not a snapshot. A cursor **replaces** request filters. Keep native
cursors private, bound to owner and filters; follow through
empty filtered pages until no continuation. Recheck scope at release and on
selection. Never expose foreign counts or accept a browser's native cursor.

Require an enforceable live owner decision for the local catalog page.
Return only scoped selectable identities, permitted directory grouping and
scoped continuation. An identity is an opaque handle named by the Session's
exact current native title, or **Title unavailable**, taken from the record
that admitted it ([ADR-010](adr-010-exact-native-session-titles.md); first
shipped with distinct neutral labels). No path, parent, selection, Plan hints
or activity by default. Titles can encode conversation or dispatch text
(`core/src/session/title.ts:40–47,150–190`, `tool/plugin/subagent.ts:148`);
the user released them to the local-host audience knowing this (Titles B,
`caeaf386`).
`schema/src/session.ts:32–62` supplies Location, not separate execution cwd
(`core/src/session/cwd.ts:33–50`). Group by authorized working directory only;
label Location as such if presented. Use **Unknown** for unavailable working
directory on an otherwise admitted row, never to bypass membership.

## What can a selected Session reveal?

No eligible exact ordinary prompt/return pair was found. `src/context.ts:335–348`
stores digests; `src/engineering-dispatch.ts:123–132` stores a prompt hash.
`src/session-trace.ts:230–240` offers a masked excerpt, not an original.
`src/native-evidence.ts:133–149` maps dispatch to child identity, input to
arguments and output to tool content. Raw fields remain native caller-only
(`src/plugin.ts:1508–1521`). Keep exact observation → parts → separately
authorized source navigation native, with the closed envelope tested at
`tests/historical-evidence-native.test.ts:217–240`.

OpenCode `core/src/tool/plugin/subagent.ts:163–194` returns a launch
acknowledgement; `core/src/session/execution/subagent-report.ts:196–216`
reports later work separately. Neither a shared child ID nor its last message
binds a report to a call. Do not substitute either for a return. Show eligible
structured intent and decisions, no primary transcript; mark unavailable
values only where disclosable. Actual text needs a separately approved source
and exact attribution for each field, not just permission to share ordinary
records.

[The assignment evidence decision (ADR-008)](adr-008-assignment-prompt-launch-and-return-sources.md) settles this
for the dispatch prompt, the launch receipt and the return: all three are
unavailable on the local site, no assignment binding is claimed, and the only
coverage change is one fixed passage proposed for the page's next change (not
yet shown). It makes no change to what this decision admits.

Keep the Session–Action projection internal. `src/plugin.ts:754–766,860–930,
1354–1363,2042–2045,2366–2382` binds native history to one root and actual
tool caller; Plan read is Action-only. Neither admits a composed view.
The intended consumer is the participating owner's shared EngineeringHistory
read for an explicitly selected, independently authorized Session–Action pair.
Before release verify the association, revision, all contributors, current
scope and exact serialized response for that recipient. No borrowed Session,
test callback, public operation or hydration of a Session-only read. Withhold
a failed pair as a unit; keep independently permitted Timeline reads separate.

## Confirmation

On ordinary installed startup record the actual listening socket's local
address, port and owning process, not just a successful localhost request.
With sequential and concurrent instances verify exactly one loopback listener,
no other dashboard sockets and continued OpenCode use. Repeat with an unrelated
occupant: it remains unchanged and Loom opens no listener. Check configuration
cannot select a non-loopback address.

Compare the installed picker with a stable native inventory across multiple
participating directories, including archived, inactive, child and unlinked
rows without shares. Exercise aliases, filtered pages, changed ownership,
foreign cursors and hostile titles (ARS-022). Verify no content from listing alone.
Test a reused child and delayed report without false call attribution. Require
independent installed proof of the real recipient and final release, including
revocation, changed Plan and newly denied contributor, before claiming access.
