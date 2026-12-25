---
type: Architectural Design
title: ARD-023 — Incremental history retrieval
description: "How Loom indexes recorded activity across Stores, verifies evidence and resumes interrupted work."
tags: [architecture, history, dashboard, performance, sqlite]
timestamp: 2026-12-25T00:00:00Z
---

# Incremental history retrieval

**Status** — Implemented on the timeline integration branch. See the
[qualification report](../qualification/incremental-history-read-model.md)
for measured limits.

## What the dashboard reads

One rebuildable SQLite projection per writable Loom Store serves filtered
timelines, family statistics, dispatch selection and initiative browsing.
The existing registry and native Session placement checks still determine
which Store and origin a reader may use. An operator's older-record grant
continues to use the original read-only path.

The projection stores eligible stamped fact keys, filter fields, lengths,
grouped counts and the latest eligible witness per Session, origin and
Action. A filtered page selects candidate sequences before hydrating
originals. It verifies each returned record using the existing journal or
historical work checks. Unfiltered timelines retain their existing sequence
seek. A report groups up to 512 members by Store for count retrieval.
The worker packs the matching fields and evidence pins of eligible dispatch
observations in ascending sequence order. It excludes prompts, results and
command bodies. The report reads up to eight blocks at a time, looks up
requested agents in batches and checks native outcomes at report time.
When blocks are unavailable the reader uses bounded original windows.
A missing result stays unknown. The index never supplies an execution
duration on its own.

## Opening an indexed Session

For the verified dashboard path the worker checks every ledger row through
a committed sequence using the same semantic predicate as the original
reader. This includes ineligible and unstamped rows. Each batch records
whether the entire prefix is free of required semantic markers. Schema
changes and updates, deletes or backdated inserts invalidate this state.
A newer append remains outside the verified range.

A new connection still verifies ledger shape and classification definitions.
For a verified ordinary prefix and an empty classification table it scans
the remaining suffix. A required marker there makes the read unavailable.
Other cases use the full equality check, including nonempty classifications,
unexpected schema generations, nonpositive sequences and older Store grants.
Until the worker catches up, a new reader can therefore incur the original
scan cost. The first upgrade of an existing projection runs in batches
without rebuilding the existing count and timeline tables.

## Maintenance and recovery

Capture and browsing schedule work on a background Bun worker. Each listener
has one worker and a bounded queue. The worker checks the file and Store
identity, opens a separate connection without file creation, and rotates
after at most eight transactions. It adjusts batches between 64 and 512
rows with a 512 KiB source budget, allowing one larger row for progress.
Busy writers cause a retry. A transaction commits facts, aggregates and
the last scanned ledger sequence together. The next run resumes there.
An indexing failure leaves the original reader available. The browser polls
the selected Session for progress while indexing is incomplete.

Source updates, deletes and conflicting inserts invalidate the projection.
Derived table edits outside the builder also trigger invalidation. Cleanup
runs in bounded batches before rebuilding. A reader checks schema definitions
and coverage inside the admitted snapshot. Incomplete coverage or classified
material routes the request through the original reader. A pinned report
behind the current watermark uses sequence-bounded facts for its totals.
If invalidation occurs during dispatch continuation, the report fails
closed to prevent combining two different versions of its counts.

## Engineering-history reuse

The engineering view includes objective, review and work relationships
that activity totals cannot establish. Its builder reuses up to two
structural projections per reader and twelve owner results per plugin.
Transactional change tokens on contributing tables, selected scope,
owner inputs and sequence boundaries control reuse. Ordinary appends can
leave a pinned graph reusable. Rollback restores the previous token.
The caller still admits contributors and checks source identity before
disclosure. A missing or unexpected clock schema disables memoization.

The graph cache is process-local. Fresh graph construction still has the
existing input limits and cost. The persistent projection adds disk use
and competes for SQLite write access during backfill. Cold connections
still perform classification verification using the available prefix. These costs require separate
measurement from warm pagination.
