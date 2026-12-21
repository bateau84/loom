---
type: Log
title: "User documentation documentation history"
description: "Structural changes to the user-docs documentation bundle."
tags: [loom, documentation, history]
timestamp: 2026-12-21T00:00:00Z
---

## 2026-12-21

- Updated the [manual backup verifier](/docs/user-docs/manual-backup-restore.md#2-restore-and-verify-on-separate-copies) to compare `timeline_subagent_request` as a private table and print only its table name, row count and private status. Documented that current Store initialization creates it and older supported copies reopen with an empty table, without backfill. Added synthetic non-disclosure and name-mismatch coverage to the manual verifier test.
- Restored the Bun support floor, pin and CI asset checks to 1.4.2 after replacing the 1.4.4-only SQLite function with adapter-private `Statement.iterate()` hashing. The preceding same-day 1.4.4 update is historical and superseded by this correction.
- Raised the documented and CI Bun minimum from 1.4.2 to 1.4.4 for an initial off-page row-version projection using `bun:sqlite` user-defined SQL functions. That support-floor change was later withdrawn; see the newer correction above.

## 2026-12-19

- Replaced that pointer's link with a plain reference to the repository `README.md` and its section "Install or update the candidate in a separate checkout". The README is outside this OKF corpus and file fragments are unsupported, so the link failed the corpus link check. The meaning is unchanged.
- Added a pointer from [Moving the OpenCode bundle out](/docs/user-docs/migration.md) (section "Install the plugin separately") to the README's install and update steps for the unreleased candidate. The matching README corrections are recorded in the [shared log](/docs/log.md).
- Aligned [Moving the OpenCode bundle out](/docs/user-docs/migration.md) (section "State and rollback") with the README's update steps, for the reviewer's finding: upgrading an existing Action Store requires every writer stopped, SQLite connections closed and an offline preserved copy first. An earlier writer may run against an upgraded Store only if compatibility with it is established. Otherwise a separately preserved, verified compatible snapshot is restored before restart. This states the existing refusal more strictly and adds no new procedure. Final reviewer correction: the manual procedure restores and verifies on separate copies and changes no routing or deployment, so before restarting an earlier writer you must establish and verify that it will use the compatible restored Store, and otherwise the writers stay stopped. No operational procedure or authority was added.

## 2026-12-18

- Extended the [testing guide](/docs/user-docs/testing.md) entry for the qualification-only ADR-014 F3a installation: a failed probe of the transaction state during savepoint cleanup is a cleanup failure, so a partly created schema is never committed. Still default off and reachable from no installed build.
- Corrected the [testing guide](/docs/user-docs/testing.md) entries for the qualification-only ADR-014 F3a installation and owner binding: the schema is inspected before any statement that writes (defective left as found, nothing purged), a failing constructor ends in the Store's shared rollback containment, and the owner binding needs an explicit fingerprint-read qualification and binds a Store once. Still default off and reachable from no installed build, so no user guide changed.
- Added the [testing guide](/docs/user-docs/testing.md) entries for the qualification-only ADR-014 F3a opt-in Store installation of the private Session-mark objects and the owner binding that supplies event-time author marks through the shared placement reader. Both are default off, reachable from no installed build and no capability, so no user guide changed.
- Extended the [testing guide](/docs/user-docs/testing.md) entry for the isolated ADR-014 F3a capture plumbing to the collaboration writers (rule 3.5) over the Store's shared rollback containment, with the rule 3.5 system-actor exclusion, and added the two session-mark modules to the reload test's copied module list. Still default off with no production caller, so no user guide changed.
- Added the real-Store proof of the isolated ADR-014 F3a capture plumbing to the [testing guide](/docs/user-docs/testing.md). The plumbing is default off, supplies no production argument and changes no documented behavior, so no user guide changed.

- Changed the [manual backup verifier](/docs/user-docs/manual-backup-restore.md#2-restore-and-verify-on-separate-copies) to compare the private `session_fingerprint_key` and `session_lifetime_mark` tables but print only `TABLE <name> <count> private`, and to forbid an earlier saved verifier on a Store that has either table. Neither table exists in this revision. Updated the [testing guide](/docs/user-docs/testing.md) for the synthetic non-disclosure tests.

- Corrected the same verifier's failure path: private tables are now compared by SQLite storage type and exact bytes, never decoded to text, so malformed (non-UTF-8) private text can no longer surface a stored value in an error or traceback, and cannot compare equal after a lossy decode.

- Added the real-DDL backup and verifier proof to the [testing guide](/docs/user-docs/testing.md) and [manual backup guide](/docs/user-docs/manual-backup-restore.md#repeatable-isolated-proof). Recorded that the raw-row verifier refuses a Store created by the current build (it requires the historical `primary_deliveries` table) and qualified the version statement accordingly; no verifier or backup-tool change.

- Corrected the [manual backup verifier](/docs/user-docs/manual-backup-restore.md#2-restore-and-verify-on-separate-copies): `primary_deliveries` is no longer a mandatory table, so identical copies of supported sender-free version 1 and 2 Stores verify. The mandatory subset now equals the paired tool's; every schema object and row (including the sender table when present), the version 2 review tables, the semantic-material and version refusals and private-table suppression are unchanged. Replaces the earlier note that such Stores are refused.

## 2026-12-15

- Added an [expandable Session timeline](/docs/user-docs/retrospective-trace.md#read-usage-on-one-page) and examples of how to distinguish reported zero usage from missing measurements.

## 2026-12-13

- Added [scratch/work lifecycle guidance and workspace operations](/docs/user-docs/tools.md#managed-scratch-and-work), including explicit cleanup, preservation limits, native permissions, configured storage and recovery. Updated the current tool inventory to sixteen; completion/context reminders request inspection without automatic deletion or an extra completion gate.

## 2026-12-12

- Updated the [tools guide](/docs/user-docs/tools.md) for the controlled candidate's no-selection and attributed exclusion behavior, retaining its qualification limits.

- Identified the observed insufficient result in the [tools guide](/docs/user-docs/tools.md) as E03 evidence, not a new host witness.

- Distinguished current controlled-profile ambiguity from proposed result semantics in the [tools guide](/docs/user-docs/tools.md); no implementation claim.

- Clarified bounded QA-B verification and audit-loss categories in the [testing guide](/docs/user-docs/testing.md).

- Reconciled the [testing guide](/docs/user-docs/testing.md) with bounded host, variants, routing, questions, learning and browser workflow summaries and runner-local raw evidence.

- Updated the [testing guide](/docs/user-docs/testing.md) for bounded historical-evidence workflow uploads and runner-local raw outputs.
- Corrected the [testing guide](/docs/user-docs/testing.md) to disclose actual GitHub-owner reads and derived report uploads separately from synthetic evidence.

## 2026-12-11

- Updated current candidate host/SDK pins and runnable examples in [testing](/docs/user-docs/testing.md), [QA-B](/docs/user-docs/retrospective-qa-b.md), and [installed-host validation](/docs/user-docs/installed-host-validation.md); prior-version observations remain historical.
- Corrected the tools reference to fifteen registered tools and added `loom_dispatch`.

## 2026-11-28

- Added the ordinary Session evaluation and incremental-learning walkthrough, with source boundaries and production qualification limits.

## 2026-11-27

- Established the [user documentation bundle](/docs/user-docs/index.md) as part of the documentation reorganization.
- Reorganized existing documents and metadata, updated link destinations, and retained their substantive wording and evidence bytes.
