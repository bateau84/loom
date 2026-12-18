---
type: User Story
title: "US-008 — Find ordinary work by project and directory"
description: "Return to a Session without needing a Plan, publication step or remembered identifier."
tags: [loom, engineering-history, sessions, web]
timestamp: 2026-12-18T00:00:00Z
---

# US-008 — Find ordinary work by project and directory

**Actor and trigger:** A maintainer returning to a project remembers the
working directory but not the Session identifier. The work may have been
archived, delegated or carried out without planning records.

**Goal:** Find the right Session among the project's participating locations
and understand how much of it is available without publishing it by hand.

**Observable success:** The maintainer can distinguish similar entries, reach
eligible ordinary work on a subsequent visit and tell unavailable history from
an empty result. They find top-level work by project, even with an unknown
directory, and follow delegated work through each eligible immediate parent.

## Derived from

- Operator correction after `168b104d`, 18 December 2026: top-level list only.

- Operator clarifications: all Sessions, grouping by working directory and
  automatic eligible visibility, 15 December 2026.
- [Layered engineering history (BR-010)](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md)
