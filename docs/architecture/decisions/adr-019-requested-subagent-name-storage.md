---
type: Architectural Decision
title: ADR-019 — Keep the requested subagent name private to its start
description: "Store the one authorized identifier beside a newly captured start without exposing it through general ledger readers or requiring tracking."
tags: [architecture, history, dashboard, sqlite]
timestamp: 2026-12-21T00:00:00Z
---

**Status:** Proposed technical decision. Authority for the name is
`05bdcade`; this is not approval of the mechanism.

# ADR-019 — Keep the requested subagent name private to its start

## Decision

Store one optional name against the exact new start in a private table
in the **same Loom Store and transaction**. For example, General requesting
Reviewer and receiving an error leaves one request on the start, not a
second copy on the error or a receipt about a child. Only the retained
Timeline projects the name. This costs a schema addition, lifecycle
checks and private backup handling, but keeps both the ledger bytes and
all other readers unchanged.

## Satisfies

- [BR-010 — Call labels](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md) (Installed Session timeline increment):
  reliable new requests survive restart; no historical inference.
- [OC-003 — Requested subagent name exception](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md) (requested subagent name exception):
  only that name, with its source's access, deletion and recovery.

## Why not put it directly in the observation?

At `2d3aa77`, adding an optional JSON field would be the smallest write,
but `src/learning-sources.ts:314–326` returns the whole decoded ledger
record and hashes it as an original. Redacting a field there would change
originals and would not protect older readers. A nullable ledger column
would inherit row deletion naturally, but the exact six-column checks in
`src/semantic-reader.ts:55–61` and `tools/learning-state-backup.py:69–74`
would refuse the Store. Do not loosen either check. Session marks are
optional attribution data, not a place to store request text. No separate
database, capture mode, async write or independent retention policy.

## Store invariants

- Use `timeline_subagent_request` in Loom's `ledger.sqlite`. One row:
  `start_seq` positive integer primary key, `start_id` non-null unique
  text, `requested_subagent` non-null text. The first two are the existing
  ledger keys, not native identifiers. The only new observation value is
  the name. Enforce the [ARS-025 §3.2](../spec/ars-025-family-dashboard-projection-and-wire.md) (requested subagent name)
  bound at the writer and reader and constrain stored text and byte length
  in SQLite. No name index. Absence is no row.
- Install the table and its invalidation triggers together in the existing
  Store initialization transaction before final classification-generation
  admission (`src/store.ts:150–189`). Keep `user_version`, ledger schema
  and classification rules unchanged. An intact set is reused; an absent
  set starts empty. Verify exact definitions on schema change; never adopt
  or repair a conflicting set as trusted evidence. Do not install through
  a read, backup, native database or Session-mark capability.
- Only the start writer can add the row. Take both keys from its own
  successful ledger insert; check the same row, Session, observation kind,
  started phase and exact tool in that transaction. Bind the validated
  value as data. Never accept keys from a tool argument, attach to an
  existing start, replace a name, enqueue a retry or notify the witness
  of a second event. Invalid input omits only the name. A storage fault
  follows existing transaction failure and rollback containment, not a
  success with an orphan name. No change to native execution.
- Ledger deletion removes the private row in that transaction. Invalidate
  on ledger update and insertion too: after delete remove matches to
  either old key; after insert remove matches to either new key before
  the start writer attaches its value; after update cover both sets.
  This protects against replacement by either key, including writers
  unaware of the table. No lookup by call ID, message, timing or child.
  Expiry, purge and recovery must include this dependent data under the
  same rules as the start. An old writer adds no names. No backfill,
  including on restore. Never combine tables from different snapshots.
- Treat this table as private in every verifier, including the embedded
  [manual verifier](../../user-docs/manual-backup-restore.md). Compare
  schema and rows without printing values; report only table name, count
  and private status. As for ADR-014, earlier row-printing verifiers
  must not be used on extended Stores. Updated verifier and instructions
  are required with installation. Preserve manifest checks and supported
  pre-extension restores; verify copies before normal writable reopening.

## Confirmation

On disposable file-backed Stores with the supported adapters, check fresh
and upgraded initialization, two openers, baseline readers and writers,
classification admission, rollback between inserts, invalidation by each
key, deletion and reuse, and backup/restore with and without the table.
Compare unchanged ledger bytes for equivalent inputs with fixed IDs and
times. Inspect original readers, verifier output and logs for the planted
name. Reject any design that broadens readers, leaves a detached value,
or invalidates an otherwise supported Store. Reconsider inline storage
only if original-reader isolation and compatibility can both be shown.
