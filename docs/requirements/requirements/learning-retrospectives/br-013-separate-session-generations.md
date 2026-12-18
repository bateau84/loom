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
  current admission. Neither O2 nor O3 grants access by reused identifier
  or survives restart as an issued right.
- **Witness fallback (O3).** When normal Session admission is lost, preserve
  eligible original occurrences witnessed by the serving instance for the
  valid issued reference, never a title or retained substitute. This adds
  no access, capture reads or retention and bypasses no other restrictions.
  - **Tracking off (default).** Show only those occurrences inside the
    reference's observed lifetime window. Leave verified attribution absent
    (`null`): a witness proves activity, not membership in that generation.
    Exclude rows bound elsewhere and, on a known refused replacement,
    exclude unbound rows even inside the window. Link a family target only
    if independently admitted afresh in the same answer. A moved target
    stays unlinked; preserve the eligible activity.
  - **Tracking on.** Preserve eligible witness family links without fresh
    placement admission. A missing fingerprint is not tracking off. Within
    the window, when the reference has no fingerprint, qualify rows bound
    to that generation and exclude unbound rows even if they carry their
    own mark (V17b). Never include rows bound to another generation.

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

With tracking off, compare otherwise eligible local witnesses inside and
outside the window with another instance's activity. Only the local
in-window activity appears, without verified attribution. Repeat with a
known refused replacement to check unbound exclusion. Compare a freshly
admitted family target with one admitted only in a prior answer and a
moved target: only the first can link. Check unchanged capture reads,
access and retention. With tracking on, repeat the missing-fingerprint
case with bound and unbound rows (V17b) and verify eligible moved links.

## Depends on

- [Private fingerprint authority (OC-003)](../../obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md).
- [Occurrence and dispatch provenance (OC-001)](../../obligation-contracts/learning-retrospectives/oc-001-host-observation-and-dispatch-provenance.md).

## Derived from

- Operator choice A, 2026-12-18, thread `7b46c5bd-069d-4224-81e4-40050503f66a`,
  answer `7a815ba3-01b4-4c6b-82f0-5677b0702467`, qualifies O3 only with
  tracking off. [ARS-024 §7.2 and V17b](../../../architecture/spec/ars-024-session-reference-registry.md)
  remain applicable with tracking on.

- Operator's 2026-12-18 adjustment `b5ac80ef-1972-43f0-b3fd-b43269626bf3`
  replaces absolute separation with best-effort tracking and permits only
  the specified additional private metadata. Earlier Identity B decision, Action
  `e3d57090-6332-4e77-9edf-b81ef452a3a5`, recorded by General in
  `9d6784a9-cf6b-4d1f-9d34-fb2ee24e82a8`.
- [Historical access and attribution (BR-010)](br-010-layered-engineering-history.md)
  and [settled O2 and O3 exceptions (ADR-011)](../../../architecture/decisions/adr-011-database-workspace-admission.md)
  (`1b97b43a`, `8ae14312`).
