---
type: Behavioral Requirement
title: BR-011 — Start one local history website on the configured port
description: Installed startup, OpenCode compatibility independent of release and installation with safe, explained refusal, local read-only access and occupied-port behavior. User decision D-1 presumes workspace placement on unchecked releases behind fail-closed guards.
tags: [history, dashboard, requirements, compatibility, opencode]
timestamp: 2026-12-22T00:00:00Z
---

# BR-011 — Start one local history website on the configured port

**Priority:** Must. **Status:** Accepted direction, not verified delivery.
The OpenCode compatibility section was revised on 2026-12-19 for the
user's release-independence requirement, including the user's
[decision D-1](#decision-d-1-presumed-workspace-placement-on-an-unchecked-release).

**Statement:** Ordinary installed Loom plugin startup shall make the
[Session timeline](br-010-layered-engineering-history.md) available locally
on the configured port without a separate launch when that port is available.

**Acceptance criteria:**

- Across Sessions and OpenCode processes starting together on a free port,
  exactly one serves the site. If already occupied, skip startup of the site
  without taking over, starting on another port or impairing OpenCode use.
  Occupancy alone does not identify Loom or establish website readiness.
- With the same verified database, evidence, permissions and established
  placement, changing which compatible standalone instance starts first
  or serves the port must not change which Sessions
  (see "Installed Session timeline increment" in
  [BR-010](br-010-layered-engineering-history.md))
  can be found and read. Listener ownership grants no evidence access.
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
Start in directories A then B, B then A, and concurrently. Include a
third project with retained Sessions but no running instance. Compare
complete eligible root sets across pages and open roots from all three
projects on the one site. Check that separate profiles and placed Sessions
add no entries. Run these checks both with recorded placement evidence
and on an unchecked release satisfying D-1.

## OpenCode compatibility

**In short:** a new OpenCode release must not switch the site off by
itself. When OpenCode updates and still provides the data the site reads,
with the same meaning, the site keeps working with no Loom update. When a
release really changes that data, the site refuses safely and the page
says why, for example: "OpenCode 2.7.0 stores Sessions differently from
what the dashboard reads (session_v2.directory is missing)."

**Loom's OpenCode support policy (Must).** Loom specifies only a minimum
OpenCode version, never an exact release or a maximum. Set or raise that
minimum only when required Loom functionality depends on a capability
missing from older releases. Tested versions are evidence, not limits.
This decision sets no numeric minimum, drops no existing support and
introduces no version check. Meeting a minimum does not establish that
the host data is compatible.

The site rules below apply to the existing standalone configuration: one
serving OpenCode instance outside a workspace, started in standalone mode, using
OpenCode's default database location. It does not extend database path
support or add launch modes.

**Release independence (Must).** Whether the site serves Sessions shall
depend only on whether the OpenCode process actually serving it meets the
compatibility conditions below, checked against that running process. It
shall not depend on which OpenCode version or build that process reports,
or on an executable hash. Recorded release evidence may only add a
refusal for a release found to break the meaning Loom relies on, or lift a
D-1 guard refusal; it is never required for an otherwise compatible
release. As a consequence,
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
  failed condition, or present the remaining inventory as complete;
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
The only exception is the user-accepted presumption of
[decision D-1](#decision-d-1-presumed-workspace-placement-on-an-unchecked-release)
below, which applies to workspace placement alone. This leaves the
[existing exceptions for issued handles and original witnessed facts](../../../architecture/decisions/adr-011-database-workspace-admission.md)
unchanged.

Placement meaning is established for a release in one of three ways:

- **Runtime agreement.** For data that OpenCode itself also returns about
  a Session, the site's data must agree with what OpenCode returns for
  that Session. A Session whose data disagrees is not admitted. No
  presumption applies to this data.
- **Recorded release evidence.** For data with no such runtime witness
  (today: whether a Session belongs to a workspace), recorded evidence
  that this release keeps the meaning Loom relies on. When the evidence
  shows that a release changed the meaning, Loom shall refuse that
  release on the affected data, with the explained refusal above.
- **Presumption (D-1).** For workspace placement on a release with no
  recorded evidence, under the conditions of decision D-1.

### Decision D-1: presumed workspace placement on an unchecked release

**Scope extended by the user on 2026-12-22.** Apply D-1 to otherwise
eligible Sessions in every project and working directory in the same
verified OpenCode database, including inactive projects. The presumption
concerns only the meaning of absent workspace placement. It never admits
a Session recorded as placed in an isolated workspace, combines separate
databases or profiles, or grants path disclosure. It does not establish
which Loom history Store belongs to a Session. Do not guess that association
or disclose dependent history without verifying it.

**Decided by the user on 2026-12-19 (option A).** On an OpenCode release
for which no placement evidence has been recorded yet, the site may treat
"this Session has no workspace" as meaning the Session is outside every
workspace, while all of these hold:

1. the Session data element that records a Session's workspace is present
   in the form the site reads it (compatibility condition 4);
2. **guard:** the host data still contains the workspace records that this
   placement element refers to; and
3. **guard:** the Session data has gained no other element that could
   record a Session's workspace placement.

**The guards fail closed.** If guard 2 or 3 fails, or Loom cannot check
it safely, placement meaning is not established for that release. Loom
then refuses with the [safe](#opencode-compatibility) and explained
refusal above, naming the missing or new element. Recorded evidence for
that release that confirms the meaning lifts the refusal. Architecture
decides which elements count as able to record placement. It must not
narrow guard 3 to exactly the names seen in checked releases.

**Follow-up obligation.** Loom shall check each new OpenCode release for
whether workspace placement keeps its meaning, record the result as
release evidence, and refuse a release found to change it. This
requirement sets no deadline for the check; how it is done is an
architecture choice.

**Accepted residual risk.** The user accepts this case: a future release
keeps the placement element with the expected form, keeps the workspace
records and adds no other placement element, but stops writing placement
into that element. A Session that a second OpenCode instance with a
workspace provider placed in a workspace then looks unplaced. This risk
now extends beyond the serving instance's project and directory to any
project and directory in the same verified database. An otherwise excluded
Session can therefore be shown on this
instance's loopback site (its title and Loom's records about it) until
Loom ships a refusal of that release. This needs two OpenCode instances on
the same database, one with workspaces. It had not been observed by
2026-12-19, when the user's database had no workspaces
([ADR-018 section 5](../../../architecture/decisions/adr-018-opencode-host-data-contract-compatibility.md)).

**Alternatives not chosen.** B: refuse an unchecked release when the
database has any workspace. C: refuse every release until it has been
checked.

### Verification

- **Support minimum.** For any proposed minimum or increase, identify the
  required functionality older releases cannot provide. A newer release
  or a change in the versions tested is not sufficient justification.
- **Version independence.** With the same compatible host data, vary only
  the version the host reports: absent, empty, a known label (2.5.1,
  2.6.1, 2.6.4) and a label no Loom build has seen (for example 9.9.9).
  Require the same result for every label, including labels with no
  recorded placement evidence. Confirm that no executable hash or version
  comparison decides access, other than a refusal of a release that
  recorded evidence shows to be breaking.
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
- **Placement.** Contrast a Session in another workspace and a Session
  whose data disagrees with what OpenCode returns: neither permits new
  admission. On an unchecked release satisfying D-1, admit otherwise
  eligible unplaced roots in the serving directory, another directory of
  that project and another project. Repeat the exclusion checks in each.
  Where the history Store association is unverified, confirm that no
  dependent history appears even when placement qualifies.
- **D-1 guards.** Remove the workspace records from the host data, and
  separately add another Session data element that could record
  placement. Each refuses, fails closed, and the page and diagnostics
  name the element.
- **Placement meaning per release.** For each checked release, the
  recorded evidence shows that a Session placed in a workspace by a
  second instance in the same project and directory is refused while an
  unplaced one is admitted.
- **Integrity.** Check that browsing and refusal neither modify OpenCode
  records nor compromise concurrent writes or database integrity.

**Outside this requirement.** Other Loom features that read OpenCode data,
such as native semantic reads (`semantic-native-read`), Session fingerprint reads and the
dashboard's dispatch recipient, are still tied to specific releases. The
user's 2026-12-19 requirement may apply to them too. That is an open
question for the user, not decided here. The experimental `request-local-routing`
entry is not part of that question: [Loom omits managed model routing](../../../architecture/design/ard-001-implementation-boundaries.md) (see “Product and ownership”).

## Derived from

- User's 2026-12-22 reply “D-1, as recommended” selected **Extend D-1**
  over retaining its original scope, including the wider residual risk
  above (Loom answer `6b6d333d-d27b-4ae1-b35c-57fecd65f2d7` on question
  `ffd7ce05-f539-4c68-a599-eb48307cd003`).
- Operator's 2026-12-22 launch-order clarification and scope A, reported
  in Loom answer `17515586-f513-4155-b7f9-fc8cbeb8cff3`.

- User's 2026-12-20 support decision: “So loom will operate with a Minimum version requirement instead, and no maximum or absolute version number. We can increase that number later when functionality in loom requires a newer version when that scenario presents it self.”
- User's 2026-12-19 requirement after upgrading to OpenCode 2.6.4, on
  Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`: “i just upgraded to 2.6.4.
  it cant be dependent on version like this, i think. new updates come all
  the time for opencode”. Accepted meaning: the site keeps working across
  ordinary OpenCode releases without a Loom code change, provided the host
  data Loom reads is present with the same meaning; on a real
  incompatibility it fails safe, stays read-only and shows the actual
  reason (running version, missing element) on the page. This replaces the
  earlier “does not … guarantee support for later releases” and the
  2.6.1/2.5.1-only target. The fixed-version parts of the
  2026-12-18 wording below are superseded; its installation independence
  stands.
- User's 2026-12-19 decision D-1, option A, on the same Action: presume
  workspace placement on unchecked releases while the structural checks
  pass, with the guard that refuses if the workspace records disappear or
  the Session data gains a placement-like element. The user accepted the
  residual risk stated in D-1. This is the sole user-accepted exception
  to "Matching database structure alone does not establish placement
  meaning"; it replaces the interim rule that refused unchecked releases.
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
