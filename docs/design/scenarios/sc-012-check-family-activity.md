---
type: Scenario
title: "SC-012 — Check totals after repeated dispatch"
description: "Compare a whole family and a reused branch, then recover from an incomplete read."
tags: [loom, engineering-history, sessions, statistics]
timestamp: 2026-12-18T00:00:00Z
---

# SC-012 — Check totals after repeated dispatch

**Context and goal:** A reviewer checks skill loads and team participation
before reading a long journal. In this example the root has three recorded
loads, a child used twice has two, and its child has two more.

**Journey and outcome:** With complete unchanged evidence the reviewer sees
seven before paging, still seven after switching Plans, and four when they
follow the second call into the child. Each skill, agent and work breakdown
accounts for its own scope's loads, keeping two same-title Actions distinct.
Two root entries and three below by Reviewer give five at the root; an agent
seen only below is present too. Return restores the second call.

**Edge:** Repeat with the grandchild outside the counting budget but still
browsable. If only the first two Sessions contribute and disclosure permits,
five is a subtotal, not a total. A later interrupted read with no supported
tally leaves no five behind. The reviewer can still visit eligible journals,
distinguish finished tools with no loads from no counted facts, and return
without a delayed response changing the new view.

## Derived from

- [Understand recorded work across a Session family (US-011)](../user-stories/us-011-understand-family-activity.md)
