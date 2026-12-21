---
type: Obligation Contract
title: OC-003 — Protected source and derived-report access
description: Shared authorization and retention semantics across capture, review, evaluation and report distribution.
tags: [learning, privacy, authority, contracts]
timestamp: 2026-12-21T00:00:00Z
---
# OC-003 — Protected source and derived-report access

**Priority:** Must. **Status:** Both narrow exceptions below are
operator-approved; this contract does not claim runtime verification.

**Participants:** Operator authorizing collection and disclosure, source permission owner, Loom capture/evaluation, protected evidence store or source provider, and derived-report reader.

**Preconditions:** Source material may contain private content or cross-Session data, and a report may derive statements or metadata from multiple such sources.

**Guarantees:**
- Existing `ledger.capture: automatic` means its bounded metadata/digest collection with only the explicit extensions below; expanding into raw input/output or transcript retention requires separately authorized inclusion classes, purpose, readers and retention/deletion rules.
- A permitted evaluation read does not grant a blanket subsequent right to share the source or an unrestricted report derived from it.
- Derived report bodies, excerpts, citations, previews, counts and historical readers respect applicable source access and retention constraints unless a separately authorized redacted/declassified release permits a broader audience.
- Source read denial, withdrawn authorization, expiry, deletion and loss of retained material remain visible as denied or limited coverage, not false absence or success.
- Authorization and disclosure restrictions persist when evaluation state is recovered or restored; protected content is not silently copied into an unrestricted project-wide findings channel.

**Semantic input/output:** Input is source identity/content (or a declared gap) with applicable read, retention and sharing authority. Output is an allowed scoped evidence read, restricted derived report, or expressly authorized redacted release.

**Failure semantics:** If a reader's access cannot be justified, withhold restricted content and only return policy-approved non-sensitive status. If source restrictions change, do not continue serving older unrestricted derived views without renewed authorization.

**Invariant:** The authorization to analyze data never becomes an implicit authorization to expose its protected contents or derived sensitive details to another Session.

**Verification semantics:** Derive a report from two differently restricted Sessions. Allow the Evaluator to read both, deny another Session access to one, then verify that all report/readback channels obey the denial before and after access revocation and restore. Confirm legacy capture does not retain newly unauthorized raw data.

## Requested subagent name exception

For a new dispatch already eligible for capture, Loom may retain just
the bounded subagent name reliably supplied as the request for that
exact invocation. This is request metadata for the authorized Timeline,
not a recipient receipt. Capture must omit the name if missing, ambiguous,
conflicting or outside the identifier bound; preserve the otherwise
eligible call. Never truncate an unsupported value into a different name,
backfill older calls or transfer a name between attempts.

The retained name inherits the call's access, retention, expiry, deletion
and recovery rules. History readers must recheck eligibility and use it
only as a requested role, never as evidence of the caller, actual recipient,
delivery or a link. No new reader, source access, raw tool input, prompt,
result, or additional skill identifier is authorized by this exception.

**Verification:** Compare retained facts and authorized Timeline reads
for two attempts with distinct requested names, a missing or oversized
name and a pre-change call. Check after restart, access withdrawal and
deletion that no name crosses calls, survives its record or bypasses a
restriction. Confirm only the bounded name was added to capture, not
other arguments, results or new skill data.

## Private Session fingerprint exception

For best-effort Session attribution only, the native source may supply
the Session's slug and creation time (`time_created`) for narrow read-only
use. Loom may persist in its own database only the additional keyed private
fingerprint derived from both values for the author, origin or reference,
selection and, at dispatch finish, the reported child of that exact call.
The latter is the sole exception to the prior no-new-receipt rule.
This does not authorize retention of the raw inputs, a copy of the report,
prompt or result text, any other new evidence, or writes to OpenCode.

Capture and history readers may use this evidence only for the corresponding
role and occurrence. Missing or invalid input yields no supported fingerprint,
not an invented value. Preserve the otherwise authorized record. The reader
may convey qualified attribution or a permitted link, never the private
fingerprint, key or raw slug. Do not put these values in responses, logs,
URLs, browser state or derived reports. No new grant to read or share
source content follows, even on a match or after recovery.

**Verification:** Compare native reads, retained metadata and all disclosure
channels for two distinct authors, a referenced origin, changed selection
and a reported child. Repeat with unavailable input, denied access, restart
and a stale result. Check correct role use, no additional raw retention,
no sensitive output or native write, and preservation of valid records.

## Derived from
- Operator's 2026-12-21 approval to save just the requested subagent name
  on new dispatches for [BR-010's Timeline call labels](../../requirements/learning-retrospectives/br-010-layered-engineering-history.md) (Installed Session timeline increment).
- Operator adjustment `b5ac80ef-1972-43f0-b3fd-b43269626bf3` on Action
  `e3d57090-6332-4e77-9edf-b81ef452a3a5` (2026-12-18).
- [BR-005 — Expose source evidence and coverage gaps](../../requirements/learning-retrospectives/br-005-expose-source-evidence-and-gaps.md)
- [BR-008 — Persist revisable evaluation history](../../requirements/learning-retrospectives/br-008-persist-revisable-evaluation-history.md)
