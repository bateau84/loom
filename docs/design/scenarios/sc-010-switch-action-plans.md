---
type: Scenario
title: "SC-010 — Compare two Plans in one Session"
description: "Follow tasks to recorded events while preserving the full Session and historical revision."
tags: [loom, engineering-history, actions, plans]
timestamp: 2026-12-15T00:00:00Z
---

# SC-010 — Compare two Plans in one Session

**Context and goal:** One Session covers a cache correction, regression
coverage, a third Action without a Plan and an unrelated unplanned finding.
The maintainer needs to explain what remains unverified.

**Journey:** From the finding, switch to Plan. Identify the two Plans by
Action and revision. Inspect each independently. Follow a linked check from
the regression Plan to its event, inspect its scope, and go Back. Return to
Timeline and find the original unplanned finding and the third Action.

**Edge:** The correction Plan has been revised since a completion report.
In separate cases inspect an empty saved Plan, a Session with just one Plan
and a previously available Plan that can no longer be disclosed.

**Observable outcome:** The Session stays fixed. No Plan was silently chosen
among several, merged or used as a filter. The old report retains its original
revision; current work needing reconfirmation is distinguishable from open
work. A saved empty Plan is distinguishable from no visible Plan. An expired
destination reveals no restricted labels or counts; independently available
history remains reachable.

## Derived from

- [Compare intended and recorded work (US-010)](../user-stories/us-010-compare-action-plans.md)
