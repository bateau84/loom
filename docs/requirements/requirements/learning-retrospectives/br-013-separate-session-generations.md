---
type: Behavioral Requirement
title: BR-013 — Separate detected Session replacements
description: Use best-effort private fingerprints to distinguish detected replacements and qualify uncertain history.
tags: [history, dashboard, sessions, requirements]
timestamp: 2026-12-18T00:00:00Z
---

# Separate detected Session replacements (BR-013)

**Priority:** Must. **Status:** Accepted best-effort tracking, not a
guarantee that every replacement is detectable.

**Statement:** A Session from creation to deletion is one generation.
Loom must distinguish detected replacements under a reused identifier,
preserve independently eligible historical activity and make uncertain
attribution clear. Use the private Session fingerprint authorized by OC-003.

## Acceptance criteria

- **Attribution at the event.** Track the author separately from each
  origin or reference and from the Session owning a work selection. For
  example, if B answers A, B authored the answer; A is the referenced
  question's origin. For a delayed result preserve the supported original
  occurrence and selection, not whatever is current at finish. Do not
  inherit a predecessor's selection by identifier alone. The child reported
  at dispatch finish is a separate role, not the author or proof of execution.
- **Evidence strength.** Within the otherwise established Session and scope,
  comparable matching fingerprints support best-effort continuity across
  reads and restart. Slug and creation time can both repeat. Make that
  limitation clear wherever readers could mistake a match for certainty.
  A matching fingerprint alone never establishes an event, edge or call.
  A known replacement or conflicting evidence overrides a match.
- **Mismatch or stale evidence.** Separate incompatible generations. Do
  not redirect old references or combine their titles, journal or entry
  evidence, family links, recipients, counts, Actions, Plans or witnesses.
  Once a mismatch, loss of authority or change is established, an older
  response cannot restore a superseded association or make it actionable.
  A delayed lookup of the current occupant cannot identify a past actor,
  target or selection. Preserve supported original context; otherwise
  withhold the affected link or attribution, not the underlying eligible work.
- **Missing or incomparable evidence.** If either input is missing, the
  source is unavailable, or fingerprints cannot be compared reliably,
  neither continuity nor replacement follows. Keep otherwise valid writes,
  including explicit records and observed activity; tracking failure alone
  must not drop or reject them. Preserve independently admitted historical
  activity and navigation, including family links on their own evidence.
  Clearly qualify uncertain activity as such, without asserting it belongs
  to today's occupant. Do not backfill past identity from current metadata,
  infer a join from an identifier alone or expose a protected reason.
  Uncertainty never relaxes admission. Where a safe read depends on an
  unsupported association, that part is unavailable.
- A move alone is not a replacement. For a valid issued reference, preserve
  independently eligible, title-neutral Actions and Plans without fresh
  placement admission until restart (O2); fresh reporter links still require
  current admission. Preserve the serving instance's original-occurrence
  witness fallback and eligible witness family links without fresh placement
  admission (O3), never a title or retained substitute. Neither exception
  grants access by reused identifier or survives restart as an issued right.

## Verification semantics

Compare a move, reuse with either fingerprint input changed, and reuse with
both unchanged. Check separation on detected mismatch, qualification rather
than certainty on a match, and precedence of independent contradictory
evidence. Test A's question answered by B, a selection change mid-call,
a late finish after replacement and an older response arriving last. Remove
each input and interrupt tracking during explicit writes and observations:
verify preserved records, no guessed joins and usable qualified history.
Exercise all surfaces above in browser and equivalent permitted reads,
including O2/O3 before restart and fresh historical reads after restart.

## Depends on

- [Private fingerprint authority (OC-003)](../../obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md).
- [Occurrence and dispatch provenance (OC-001)](../../obligation-contracts/learning-retrospectives/oc-001-host-observation-and-dispatch-provenance.md).

## Derived from

- Operator's 2026-12-18 adjustment `b5ac80ef-1972-43f0-b3fd-b43269626bf3`
  replaces absolute separation with best-effort tracking and permits only
  the specified additional private metadata. Earlier Identity B decision, Action
  `e3d57090-6332-4e77-9edf-b81ef452a3a5`, recorded by General in
  `9d6784a9-cf6b-4d1f-9d34-fb2ee24e82a8`.
- [Historical access and attribution (BR-010)](br-010-layered-engineering-history.md)
  and [settled O2 and O3 exceptions (ADR-011)](../../../architecture/decisions/adr-011-database-workspace-admission.md)
  (`1b97b43a`, `8ae14312`).
