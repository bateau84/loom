---
type: Architectural Specification
title: "ARS-027 — Session Store binding (withdrawn)"
description: "Withdrawn before implementation. It proposed a registry that names, per Session and verified host database, the Loom Store to read. A binding written today would have claimed every older row for that Session in the Store, although no committed row records which host database it was written against, and reading only through bindings would have retired history the dashboard shows today. ARD-022 now keeps today's local reading and assesses per-row provenance instead."
tags: [loom, history, dashboard, sessions, stores, specification, withdrawn]
timestamp: 2026-12-22T00:00:00Z
---

# ARS-027 — Session Store binding (withdrawn)

**Status:** Withdrawn on 2026-12-22, before implementation, after critic
session `ses_d6247ec07ffe4ChpH5nE9C3CP6`. The proposed text is at commit
`1f9aec31`.

## Why it was withdrawn

- **It claimed old records.** A binding recorded at a Session's next write
  made every row for that Session in the Store readable remotely, including
  rows written before the binding. No committed Store row records the host
  database or profile it was written against
  ([ARD-022 decision 6](../design/ard-022-cross-project-session-discovery.md#6-reading-beyond-milestone-1-what-provenance-exists-and-the-options)),
  so those rows were never verified.
- **It retired existing history.** Reading every Session only through a
  binding made Sessions that the dashboard reads today unavailable until
  they were written again.

## What replaces it

[ARD-022, cross-project Session discovery,](../design/ard-022-cross-project-session-discovery.md) milestone 1
keeps today's reading through the serving instance's own Store, and answers
a closed `history-unavailable` body for other listed Sessions. A later
reading increment would rest on per-row host-database provenance written in
the same transaction as each row (ARD-022 option P1), after the requirements
owner answers ARD-022's question about older records.
