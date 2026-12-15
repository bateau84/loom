---
type: Behavioral Requirement
title: BR-011 — Start one local history website on the configured port
description: Ordinary installed startup, local read-only access and occupied-port behavior.
tags: [history, dashboard, requirements]
timestamp: 2026-12-15T00:00:00Z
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

## Derived from

- Operator's installed local timeline objective, Action
  `e3d57090-6332-4e77-9edf-b81ef452a3a5`, and 2026-12-15 port clarification
  recorded in `f7b1568d-9c77-41a5-ad7b-5380a5ffb338`, and loopback
  clarification `f6e556dd-40bf-42a9-abb6-795e7c1679bd`. A separately
  operated proxy or tunnel is not prevented by loopback binding.
- [OC-003 — Protected source and derived-report access](../../obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md).
