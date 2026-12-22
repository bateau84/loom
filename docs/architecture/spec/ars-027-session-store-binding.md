---
type: Architectural Specification
title: "ARS-027 — Session Store binding: which Loom Store holds a Session's records for a verified host database"
description: "Exact contract for the prospective Session Store binding of ARD-022 decision 4. Every Loom instance with a bound placement reader records, before its first ledger row for a Session in a lifetime, that its Store holds that Session's records for the proven host database file. The dashboard resolves an eligible Session only through those records: one binding reads that Store after path, owner and store_id checks; none is not-linked; two are ambiguous; unreadable is transient. No Store is searched, nothing is backfilled, browsing writes nothing."
tags: [loom, history, dashboard, sessions, stores, specification]
timestamp: 2026-12-22T00:00:00Z
---

# ARS-027 — Session Store binding

**Status:** Proposed. Not implemented. Realizes
[cross-project Session discovery (ARD-022)](../design/ard-022-cross-project-session-discovery.md) decision 4.
The writer (W1–W7) and the resolver (R1–R7) ship together in ARD-022's
first slice; neither is useful or allowed alone.

## What this does and why

Loom keeps one Store per project clone. A dashboard that lists Sessions
from every project must know which Store holds a given Session's records,
and must not guess. This contract has the Loom instance that writes a
Session's records say so at the moment it writes them, keyed by the host
database it has proven. The dashboard only follows such statements.

**Example.** Beacon's Loom has bound its placement reader to
`/home/u/.local/share/opencode/opencode.db` (device 64513, inode 2203).
Before it writes the first ledger row for Session `ses_B1` in this
lifetime, it inserts
`(…/opencode.db, 64513, 2203, ses_B1, <Beacon scope>, <Beacon store_id>)`.
Atlas's dashboard, bound to the same file and inode, looks up `ses_B1`,
finds that one row, opens Beacon's Store read-only, checks that its
`store_id` matches, and reads B1's Timeline from it.

## 1. Registry file

- Path: `<stateHome>/loom/session-store-bindings-v1.sqlite`, where
  `stateHome` is computed exactly as `src/plugin.ts` computes it for Stores
  (`XDG_STATE_HOME` when absolute, else `~/.local/state`). The directory
  `<stateHome>/loom` is created as Loom's Store directories are (mode
  `0700`).
- Created only by the writer, with mode `0600`, `journal_mode=WAL`,
  `PRAGMA user_version = 1`.
- Owned by Loom. No other component writes it. It holds paths, so it never
  leaves Loom's private state.

## 2. Schema (user_version 1)

```sql
CREATE TABLE IF NOT EXISTS session_store_binding (
  database_path TEXT NOT NULL,
  database_dev  TEXT NOT NULL,
  database_ino  TEXT NOT NULL,
  session_id    TEXT NOT NULL,
  store_scope   TEXT NOT NULL CHECK (length(store_scope) = 64 AND store_scope NOT GLOB '*[^0-9a-f]*'),
  store_id      TEXT NOT NULL,
  bound_at      INTEGER NOT NULL,
  PRIMARY KEY (database_path, database_dev, database_ino, session_id, store_scope, store_id)
) WITHOUT ROWID;
```

- `database_path`: the canonical path of the host database file R that the
  placement source proved at binding (ADR-011 section 3).
- `database_dev`, `database_ino`: R's device and inode from the same proof,
  as unsigned decimal text (they are 64-bit).
- `session_id`: exactly the ledger row's `session_id`.
- `store_scope`: the writer's `projectScope`, the 64-hex directory name of
  its Store (`src/plugin.ts:429`).
- `store_id`: the writer's Store identity,
  `review_store_identity.store_id` (`src/review-requests.ts:214–223`).
- `bound_at`: Unix milliseconds of the first insert. Display and diagnosis
  only; never decides anything.

The primary key makes the lookup in R2 a key-prefix search.

## 3. Writer

- **W1. Who.** Every Loom instance composes one writer. It is enabled only
  while the placement source has a bound, unlatched reader; the database
  identity is that reader's proven identity. While unbound or latched, it
  writes nothing.
- **W2. Where.** The Store's single ledger insert point
  (`Store.insertLedger`, `src/store.ts:675–681`) calls
  `binder.ensure(session_id)` before the `INSERT`. `ensure` returns at once
  when that Session is already in the writer's per-lifetime set. Otherwise
  it runs one `INSERT OR IGNORE` of the row above in its own transaction on
  the registry connection, with `busy_timeout = 100`, and on success adds
  the Session to the set.
- **W3. Failure.** No error from the registry reaches the ledger write. The
  first failure in a lifetime writes one fixed warning line, "Loom: the
  Session Store binding could not be recorded; affected Sessions show
  their records as not linked." The Session is not added to the set, so its
  next ledger write tries again.
- **W4. Format.** On first use the writer opens or creates the file. If it
  exists with a `user_version` other than `0` (new) or `1`, or the table
  differs from section 2, the writer is disabled for the lifetime, with the
  same warning. It never migrates, rewrites or deletes.
- **W5. Nothing else writes.** No backfill from existing Store rows, no
  binding at setup, no binding from any read path, no deletion or update.
- **W6. Order.** The binding is committed before the ledger transaction
  that writes the row commits. A ledger transaction that then rolls back
  leaves a binding to a Store without S's rows, which reads as an empty
  history from that Store; that is true.
- **W7. Coverage.** Every write that stores records the dashboard reads for
  a Session must pass through `insertLedger`. If another session-keyed write
  exists, it calls `ensure` too. (Whether one exists is `[unverified]`;
  Confirmation 3 checks it.)

## 4. Resolver

For a Session S that ARD-022 decision 1 has just judged eligible, on one
request:

- **R1. Identity.** The database identity of the serving owner's bound
  reader, proven at setup and before and after every read (ADR-011). No
  reader, no lookup: the route is already unavailable.
- **R2. Lookup.** Open the registry read-only (`mode=ro`; never create),
  `PRAGMA query_only = 1`, `busy_timeout = 0`, and run
  `SELECT DISTINCT store_scope, store_id FROM session_store_binding WHERE database_path = ? AND database_dev = ? AND database_ino = ? AND session_id = ? LIMIT 2`.
  Close it before step R4. A missing file means zero rows.
- **R3. Count.** Zero rows: `not-linked`. Two rows: `ambiguous`. One row:
  continue.
- **R4. Path.** Store path `<stateHome>/loom/actions-v1/<store_scope>/ledger.sqlite`,
  with the same `stateHome` as section 1. `lstat` must show a regular file,
  not a symbolic link, owned by the process user, with no group or other
  write bit; the directory likewise. Otherwise `unreadable`.
- **R5. Connection.** If `store_scope` equals the owner's own
  `projectScope`, use the owner's existing Store connection. Otherwise open
  a foreign reader: read-only, never create, no DDL or migration,
  `query_only`, `busy_timeout = 0`, owner's thread. WAL sidecars may be
  created in that Store's directory. `PRAGMA user_version` must be 2 or 3,
  and the tables and indexes the read statements use must exist; otherwise
  `unreadable`.
- **R6. Identity check.** In the same read transaction as the route's
  reads, `SELECT store_id FROM review_store_identity WHERE singleton = 1`
  must equal the bound `store_id`. Otherwise `not-linked`: the file at that
  path is no longer the Store that was bound.
- **R7. Release.** A foreign connection is closed before the answer is
  released. Nothing is cached between requests.

Any error in R2, or in R4–R6 other than the stated outcomes, is
`unreadable`.

## 5. Outcomes

| Outcome | Meaning | Route body (ARS-025) | Retry |
| --- | --- | --- | --- |
| bound | S's records are read from the named Store | existing answer | — |
| `not-linked` | No Loom instance has recorded where S's records are for this database, or the bound Store was replaced. Older Sessions and Sessions with no Loom records are here. | `records-unavailable` | no |
| `ambiguous` | Two Stores hold records for S (for example after a move between projects); never merged | `records-unavailable` | no |
| `unreadable` | The registry or the named Store could not be read or has an unsupported format | `records-unavailable` | yes |

## 6. Lifecycle and bounds

- Rows grow by one per Session, Store and database file, the same order as
  the Stores' own rows. No row bound is imposed; the writer's per-lifetime
  set holds at most 65,536 Sessions and, when full, stops caching (it keeps
  writing `INSERT OR IGNORE`, which stays correct).
- Never deleted automatically. It stays with Loom's other state when Loom is
  removed, like the Stores.
- A replaced host database file (new inode) leaves its old rows unused;
  Sessions show `not-linked` until a writer records them again.

## Satisfies

- [Local history startup (BR-011)](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md):
  launch-order independence of readable records (no serving-instance input);
  one database, one profile (identity key).
- [Session statistics by scope (BR-012)](../../requirements/requirements/learning-retrospectives/br-012-session-statistics-by-scope.md):
  missing records are unavailable, not zero.
- [Protected source and derived-report access (OC-003)](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  paths stay in Loom's private state.

## Confirmation

1. Registry created with mode `0600` and `user_version = 1`; another
   `user_version` disables the writer and leaves the file unchanged.
2. A binding is written before the first ledger `INSERT` for S per lifetime
   and only once; none while the reader is unbound or latched; a locked or
   unwritable registry leaves every ledger write intact and is retried.
3. Every session-keyed Store write passes `ensure` (enumerating test over
   the Store's write statements).
4. Each row of section 5 on fixtures, including another database identity,
   a replaced database file, a replaced Store (other `store_id`), a non-hex
   scope, a symlinked or group-writable Store, `user_version` 1 and 4, and a
   missing registry.
5. An open spy shows the resolver opens only the registry and the one bound
   Store.
6. Registry and Store contents are unchanged by any number of dashboard
   reads.

## Depends on

- [ARD-022 — Find and open Sessions from every project](../design/ard-022-cross-project-session-discovery.md)
- [ADR-011 — Database workspace admission](../decisions/adr-011-database-workspace-admission.md)
- [ADR-007 — Retained Session journal](../decisions/adr-007-retained-session-journal-and-entry-evidence.md)
