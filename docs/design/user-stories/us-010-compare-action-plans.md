---
type: User Story
title: "US-010 — Compare intended work with a Session’s history"
description: "Distinguish Plans across Actions and compare recorded work with current intent."
tags: [loom, engineering-history, actions, plans]
timestamp: 2026-12-15T00:00:00Z
---

# US-010 — Compare intended work with a Session’s history

**Actor and trigger:** A project owner preparing a handoff discovers that
one Session contributed to several Actions and that a Plan changed midstream.

**Goal:** Compare each Action's intended tasks with the work actually recorded
without losing the rest of the Session.

**Observable success:** The owner can identify each readable Plan and revision,
explain which work was reported complete and which remains open or uncertain,
and return to the supporting event without attributing earlier work to a later
revision. Unplanned work remains part of the account.

## Derived from

- Operator clarification that one Session may span several Actions with
  distinct Plans, 15 December 2026.
- [Layered engineering history (BR-010)](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md)
- [Historical work scopes (BR-002)](../../requirements/requirements/learning-retrospectives/br-002-preserve-historical-work-scopes.md)
