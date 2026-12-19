---
type: Behavioral Requirement
title: BR-011 — Start one local history website on the configured port
description: Installed startup, OpenCode compatibility independent of release and installation with safe, explained refusal, local read-only access and occupied-port behavior. Open decision D-1 governs workspace placement on releases without recorded evidence.
tags: [history, dashboard, requirements, compatibility, opencode]
timestamp: 2026-12-19T00:00:00Z
---

# BR-011 — Start one local history website on the configured port

**Priority:** Must. **Status:** Accepted direction, not verified delivery.
The OpenCode compatibility section was revised on 2026-12-19 for the
user's release-independence requirement. One part of it, decision
[D-1](#open-decision-d-1-workspace-placement-on-an-unchecked-release), is
open.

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

**In short:** a new OpenCode release must not switch the site off by
itself. When OpenCode updates and still provides the data the site reads,
with the same meaning, the site keeps working with no Loom update. When a
release really changes that data, the site refuses safely and the page
says why, for example: "OpenCode 2.7.0 stores Sessions differently from
what the dashboard reads (session_v2.directory is missing)."

This section applies to the existing standalone configuration: one
OpenCode instance outside a workspace, started in standalone mode, using
OpenCode's default database location. It does not extend database path
support or add launch modes.

**Release independence (Must).** Whether the site serves Sessions shall
depend only on whether the OpenCode process actually serving it meets the
compatibility conditions below, checked against that running process. It
shall not depend on which OpenCode version or build that process reports,
or on an executable hash. The only exception is the
[open decision D-1](#open-decision-d-1-workspace-placement-on-an-unchecked-release),
if its outcome makes the result depend on the release. As a consequence,
an OpenCode release that meets the conditions shall work with the
installed Loom without a Loom code change, configuration change or Loom
release. Executable path, filename, launcher, package manager and `PATH`
priority shall not affect the result either.

**Compatibility conditions.** The serving OpenCode process is compatible
when all of these hold:

1. it runs in the supported configuration above;
2. Loom can positively establish that the database it reads is the one
   this OpenCode process is using, not merely a file at the expected
   location;
3. Loom can read that database without the possibility of writing to it,
   deleting it or compromising its concurrent writes;
4. every piece of host data the site reads is present in the form the
   site reads it; and
5. the meaning of that data, including how the host records which
   workspace a Session belongs to, is established as described under
   [workspace placement](#workspace-placement-and-integrity).

Data that Loom does not read does not affect compatibility. A release that
adds, removes or changes other host data, or reaches the same data through
a different upgrade history, stays compatible.

**Refusal is safe.** When a condition fails, or Loom cannot check it
safely, Loom shall:

- not show any Session, title or Loom record whose access depends on the
  failed condition;
- keep the site read-only, and change no OpenCode record, Session, work,
  selection or permission;
- leave OpenCode itself, and Loom features that do not depend on the
  failed condition, working as before; and
- decide again on a later read when the failed condition can change while
  OpenCode runs (for example, a newer OpenCode instance changes the shared
  database). It shall not report a still-failing condition as resolved.

**Refusal is explained.** Wherever the site would otherwise show data that
the refusal withholds, the page shall show the reason in plain words. The
reason shall include:

- the OpenCode version the serving process reports, or say that it
  reported none;
- the failed condition, naming the missing or changed host data element
  when the failure is about data (for example, which data element is
  missing or has another type); and
- whether the user can do anything about it: retry, restart OpenCode,
  start OpenCode in the supported way, or wait for a Loom release that
  supports the change.

The page shall not suggest an action that cannot help. For example, it
shall not say "reopen after Loom has restarted" when a restart leaves the
same failure. The same reason shall also be available through Loom's
diagnostics. The reason shall not reveal file paths, Session identifiers,
titles or database values beyond the named element, its found form, and
the reported version and channel labels.

### Workspace placement and integrity

Preserve workspace isolation and database integrity on success and refusal.
If Loom cannot establish how the host records workspace placement or cannot
check it safely, it must not grant access that depends on that check.
Matching database structure alone does not establish placement meaning.
This leaves the [existing exceptions for issued handles and original witnessed facts](../../../architecture/decisions/adr-011-database-workspace-admission.md)
unchanged.

Placement meaning is established for a release in one of two ways:

- **Runtime agreement.** For data that OpenCode itself also returns about
  a Session, the site's data must agree with what OpenCode returns for
  that Session. A Session whose data disagrees is not admitted.
- **Recorded release evidence.** For data with no such runtime witness
  (today: whether a Session belongs to a workspace), recorded evidence
  that this release keeps the meaning Loom relies on. When the evidence
  shows that a release changed the meaning, Loom shall refuse that
  release on the affected data, with the explained refusal above.

Whether the site may serve Sessions on a release that has no recorded
evidence for workspace placement is decision D-1 below. That is the only
place this requirement decides it.

### Open decision D-1: workspace placement on an unchecked release

**Status: open. Owner: the user (requirements owner). Blocks: the
placement-meaning clause above for releases without recorded evidence,
and therefore release independence for those releases. It does not block
anything else in this requirement.**

**Question.** On an OpenCode release for which no evidence has yet been
recorded that the workspace placement data keeps its meaning, may the
site treat "this Session has no workspace" as meaning the Session is
outside every workspace, as long as the data is present in the expected
form?

**Why it matters.** If a future release still stores the placement field
but stops recording placement in it, a Session that another OpenCode
instance placed in a workspace, in the same project and directory, would
look unplaced. It would then be shown on this instance's local site until
the release is checked and refused. This needs a second OpenCode instance
with workspaces on the same database. It has not been observed, and the
user's database had no workspaces on 2026-12-19
([ADR-018 section 5](../../../architecture/decisions/adr-018-opencode-host-data-contract-compatibility.md)).

| Option | Behavior on a release with no recorded placement evidence | Effect on the sentence "Matching database structure alone does not establish placement meaning" |
| --- | --- | --- |
| **A** (architect's recommendation) | Presume the meaning while the placement data is present in the expected form. Release independence holds for every user. | Qualified: for releases without evidence, structure is accepted as provisional evidence until recorded evidence confirms or refutes it. Loom shall check each new release for placement meaning and refuse a release found to change it. |
| **B** | As A while the database has no workspaces. If the database has any workspace, refuse until evidence for that release is recorded, with an explained refusal. | Kept for users with workspaces. Qualified as in A when no workspace exists. |
| **C** | Refuse every release until evidence for it is recorded. | Kept unchanged. Rejects release independence. |

**Until D-1 is decided**, the placement sentence stays in force unchanged:
the site shall not admit Sessions on a release without recorded placement
evidence. Releases with recorded evidence are not affected by D-1. For
2.5.1, 2.6.1 and 2.6.4, ADR-018 records source evidence of how the host
writes and reads workspace placement; architecture review judges whether
a release's evidence is sufficient. When the
user decides, replace this subsection with the chosen rule, amend the
placement sentence in the [section above](#workspace-placement-and-integrity)
to match, and record the decision in Derived from.

### Verification

- **Version independence.** With the same compatible host data, vary only
  the version the host reports: absent, empty, a known label (2.5.1,
  2.6.1, 2.6.4) and a label no Loom build has seen (for example 9.9.9).
  Require the same result for every label, except where the D-1 outcome
  (or, while D-1 is open, the interim rule) makes access depend on
  recorded release evidence; there, the result may differ only in that
  way and with the explained refusal. Confirm that no executable hash
  decides access, and that no version comparison decides it outside that
  D-1 exception.
- **Real releases.** On each of 2.5.1, 2.6.1 and the user's 2.6.4, with a
  free port, confirm that an eligible Session is readable, not merely that
  the site starts.
- **Installation independence.** Vary the installation factors above,
  including a renamed executable outside `PATH` with another installation
  first on `PATH`. Require the same result.
- **Unread data.** Add host data Loom does not read, and use a database
  with a different upgrade history but the same read data. Both remain
  compatible.
- **Each refusal.** For each compatibility condition, force one failure.
  Examples: a required data element missing; a required element with
  another type; a database the process is not using; an unsupported
  launch; an instance inside a workspace. Require that no dependent
  Session is shown, the page names the reported version and the failed
  condition or element, the suggested action fits the failure, and
  diagnostics report the same reason.
- **Placement.** Contrast a Session in another workspace, a Session whose
  data disagrees with what OpenCode returns, and a host with matching
  structure but placement meaning not established (with the outcome D-1
  prescribes). None of them permits new admission, except as the D-1
  outcome allows.
- **Integrity.** Check that browsing and refusal neither modify OpenCode
  records nor compromise concurrent writes or database integrity.

**Outside this requirement.** Other Loom features that read OpenCode data,
such as native semantic reads (`semantic-native-read`), request-local
routing (`request-local-routing`), Session fingerprint reads and the
dashboard's dispatch recipient, are still tied to specific releases. The
user's 2026-12-19 requirement may apply to them too. That is an open
question for the user, not decided here.

## Derived from

- User's 2026-12-19 requirement after upgrading to OpenCode 2.6.4, on
  Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`: “i just upgraded to 2.6.4.
  it cant be dependent on version like this, i think. new updates come all
  the time for opencode”. Accepted meaning: the site keeps working across
  ordinary OpenCode releases without a Loom code change, provided the host
  data Loom reads is present with the same meaning; on a real
  incompatibility it fails safe, stays read-only and shows the actual
  reason (running version, missing element) on the page. This replaces the
  earlier “does not … guarantee support for later releases” and the
  2.6.1/2.5.1-only target. It does not waive the placement sentence; its
  qualification is open decision D-1. The fixed-version parts of the
  2026-12-18 wording below are superseded; its installation independence
  stands.
- Operator's 2026-12-18 upgrade approval and installation clarification on
  Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`: “Thre should not be a required path. since there are so many ways of installing opencode.”
  Existing workspace scope: operator decisions `47e370ca` and `1b97b43a`.
- Operator's installed local timeline objective, Action
  `e3d57090-6332-4e77-9edf-b81ef452a3a5`, and 2026-12-15 port clarification
  recorded in `f7b1568d-9c77-41a5-ad7b-5380a5ffb338`, and loopback
  clarification `f6e556dd-40bf-42a9-abb6-795e7c1679bd`. A separately
  operated proxy or tunnel is not prevented by loopback binding.
- [OC-003 — Protected source and derived-report access](../../obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md).

Downstream: [ADR-018 — OpenCode host data contract compatibility](../../../architecture/decisions/adr-018-opencode-host-data-contract-compatibility.md)
(Proposed) proposes a realization. Its option analysis informed the
wording of D-1; it is not a source of this requirement.
