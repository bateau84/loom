---
type: Behavioral Requirement
title: BR-011 — Start one local history website on the configured port
description: Installed startup, OpenCode compatibility independent of installation, local read-only access and occupied-port behavior.
tags: [history, dashboard, requirements]
timestamp: 2026-12-18T00:00:00Z
---

# BR-011 — Start one local history website on the configured port

**Priority:** Must. **Status:** Accepted direction, not verified delivery.

**Statement:** Ordinary installed Loom plugin startup shall make the
[Session timeline](br-010-layered-engineering-history.md) available locally
on the configured port without a separate launch when that port is available.

**Acceptance criteria:**

- Across Sessions and OpenCode processes starting together on a free port,
  exactly one serves the site. If already occupied, skip startup of the site
  without taking over, starting on another port or impairing OpenCode use.
  Occupancy alone does not identify Loom or establish website readiness.
- Bind the listener only to loopback, with no wildcard, non-loopback or
  externally bindable option. Keep access local and read-only. Neither local reachability nor a request
  from an unrelated web page grants evidence access. Browsing must not change
  work, Session selections in Loom, permissions or evidence, dispatch work,
  or execute displayed source text.

**Verification semantics:** Start ordinary installed instances concurrently
and sequentially. Check listener ownership, absence of fallback listeners,
continued operation of each instance and the existing listener, repeating
with an unrelated occupant. On the Loom site verify authorized reads, reject
remote access and unauthorized cross-site reads, exercise hostile evidence
text and compare work and selection state before and after navigation.

## OpenCode compatibility

For the existing standalone configuration, the installed site must support
OpenCode 2.6.1 alongside 2.5.1. Judge the host actually serving the site by
compatibility checks that can accommodate later upgrades, not by requiring
one hardcoded executable hash. For an otherwise compatible host, executable
path, filename, launcher, package manager and `PATH` priority must not affect
access. This does not extend database path support, add launch modes or
guarantee support for later releases.

Preserve workspace isolation and database integrity on success and refusal.
If Loom cannot establish how the host records workspace placement or cannot
check it safely, it must not grant access that depends on that check. Matching
database structure alone does not establish placement meaning. This leaves
the [existing exceptions for issued handles and original witnessed facts](../../../architecture/decisions/adr-011-database-workspace-admission.md)
unchanged.

**Verification:** On each version with a free port, confirm that an eligible
Session is readable, not merely that the site starts. Vary the installation
factors above, including a renamed executable outside `PATH` with another
installation first on `PATH`. Require the same result. Contrast a Session
in another workspace and a host with matching database structure but unknown
placement meaning: neither permits new admission. Check that browsing and
refusal neither modify OpenCode records nor compromise concurrent writes or
database integrity.

## Derived from

- Operator's 2026-12-18 upgrade approval and installation clarification on
  Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`: “Thre should not be a required path. since there are so many ways of installing opencode.”
  Existing workspace scope: operator decisions `47e370ca` and `1b97b43a`.
- Operator's installed local timeline objective, Action
  `e3d57090-6332-4e77-9edf-b81ef452a3a5`, and 2026-12-15 port clarification
  recorded in `f7b1568d-9c77-41a5-ad7b-5380a5ffb338`, and loopback
  clarification `f6e556dd-40bf-42a9-abb6-795e7c1679bd`. A separately
  operated proxy or tunnel is not prevented by loopback binding.
- [OC-003 — Protected source and derived-report access](../../obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md).
