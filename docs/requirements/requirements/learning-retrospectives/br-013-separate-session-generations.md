---
type: Behavioral Requirement
title: BR-013 — Keep recreated Sessions separate
description: Preserve original attribution across Session identifier reuse without inventing historical identity.
tags: [history, dashboard, sessions, requirements]
timestamp: 2026-12-18T00:00:00Z
---

# Keep recreated Sessions separate (BR-013)

**Priority:** Must. **Status:** Accepted forward guarantee, not evidence
that the host can distinguish every replacement.

**Statement:** A Session from creation to deletion is one generation.
Going forward, the local history reader must keep a replacement separate
even if OpenCode reuses the identifier. Additional persistent metadata is
authorized only to establish and preserve that separation. This grants no
native writes, new content retention, receipt capture or broader admission.

## Acceptance criteria

- Bind new evidence and references to the generation they concern, including
  across restart. Neither an identifier alone nor coincident titles, parents
  or creation times prove continuity. Never redirect an old reference to a
  replacement or combine their names, journals, entry details, family links,
  recipients, statistics, Action ties, Plan evidence or witnessed facts.
- Keep independently eligible historical reads available on their supported
  basis. Do not require that all past work be newly witnessed or claim that
  new metadata proves past identity. Where attribution cannot be established,
  withhold the affected association or answer with nonrevealing coverage;
  preserve unrelated supported history. This is not permission to leave new
  work routinely unattributable.
- A move alone is not a replacement. For a valid issued reference, preserve
  independently eligible, title-neutral Actions and Plans without fresh
  placement admission until restart (O2); fresh reporter links still require
  current admission. Preserve the serving instance's original-occurrence
  witness fallback and eligible witness family links without fresh placement
  admission (O3), never a title or retained substitute. Neither exception
  grants access by reused identifier or survives restart as an issued right.

## Verification semantics

Compare a move with deletion and recreation under the same identifier,
including indistinguishable timestamps and parent. Exercise old and new
references, delayed results, fresh reads after restart and an ambiguous
historical association alongside supported older work. Check each surface
above in the browser and equivalent permitted reads. Require positive
separate attribution for new work as well as no mixing. A delayed recreation
with visibly different timestamps alone cannot prove separation.

## Derived from

- Operator's Identity B decision, 2026-12-18, Action
  `e3d57090-6332-4e77-9edf-b81ef452a3a5`, recorded by General in
  `9d6784a9-cf6b-4d1f-9d34-fb2ee24e82a8`.
- [Historical access and attribution (BR-010)](br-010-layered-engineering-history.md)
  and [settled O2 and O3 exceptions (ADR-011)](../../../architecture/decisions/adr-011-database-workspace-admission.md)
  (`1b97b43a`, `8ae14312`).
