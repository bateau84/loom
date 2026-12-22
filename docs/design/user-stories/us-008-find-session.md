---
type: User Story
title: "US-008 — Find ordinary work across projects by directory"
description: "Return to a Session without needing a Plan, publication step or remembered identifier."
tags: [loom, engineering-history, sessions, web]
timestamp: 2026-12-22T00:00:00Z
---

# US-008 — Find ordinary work across projects by directory

**Actor and trigger:** A maintainer returning to a project remembers the
working directory but not the Session identifier. The work may have been
archived, delegated or carried out without planning records.

**Goal:** Find that work on one local site without restarting in the right
directory, publishing it by hand or reading through unrelated Session titles.

**Observable success:** The maintainer can distinguish similar entries, reach
eligible ordinary work on a subsequent visit and tell unavailable history from
an empty result. Whichever project started first, they can browse eligible
top-level work across projects in the same verified OpenCode database,
including inactive projects and work with an unknown directory. They can
inspect two groups separately, follow delegated work through each eligible
immediate parent and return to the precise Session they opened. Distinct
groups need not reveal where the work ran.

## Derived from

- [Local history startup and extended D-1 (BR-011)](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md)

- Operator correction after `168b104d`, 18 December 2026: top-level list only.

- Operator clarifications: all Sessions, grouping by working directory and
  automatic eligible visibility, 15 December 2026.
- [Layered engineering history (BR-010)](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md)
