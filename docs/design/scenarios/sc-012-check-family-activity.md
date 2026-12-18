---
type: Scenario
title: "SC-012 — Check recorded subtotals after repeated dispatch"
description: "Compare a whole family and a reused branch, then recover from an incomplete read."
tags: [loom, engineering-history, sessions, statistics]
timestamp: 2026-12-18T00:00:00Z
---

# SC-012 — Check recorded subtotals after repeated dispatch

**Context and goal:** A reviewer checks skill loads and team participation
before reading a long journal. In this example the root has three recorded
loads, a child used twice has two, and its child has two more.

**Journey and outcome:** With unchanged evidence read one parent at a time,
the reviewer sees a subtotal of seven before paging, still seven after
switching Plans, and four when they follow the second call into the child.
Even without a known omission these remain subtotals. Each skill, agent and work breakdown
accounts for its own scope's loads, keeping two same-title Actions distinct.
Two root entries and three below by Reviewer give five at the root; an agent
seen only below is present too. Return restores the second call.

**Edge:** Repeat with the grandchild outside the counting budget but still
browsable. If only the first two Sessions contribute and disclosure permits,
five is a subtotal, not a total. A later interrupted read with no supported
tally leaves no five behind. The reviewer can still visit eligible journals,
distinguish finished tools with no loads from no counted facts, and return
without a delayed response changing the new view.

**Attribution:** In a separate read, two loads have supported matches and
one historical load is independently readable but cannot be attributed.
The reviewer sees two best-effort matches and one provisional load, not
three attributed loads. Both carry the counted-scope qualification. Check
the same split in breakdowns and team entries using their respective facts.
Tracking adds no entries or loads. If the branch itself cannot be established,
no dependent figure survives, even if an old answer arrives later.

**Family limits:** Compare a reachable nested parent with 2,000 then
2,001 raw children. Only in the latter case does this limit remove every
child control there, including reported links. Parent events remain;
the combined answers there and above it are unavailable. Compare 20,000
then 20,001 raw rows across a traversal with smaller individual families.
Only the latter combined read is lost; navigation still works. Repeat with
a hidden row crossing each limit. Neither case presents a prefix subtotal,
explains the cause or hints at hidden work. Independently available own
figures are clearly distinguished from the missing combined answer.

## Derived from

- [Understand recorded work across a Session family (US-011)](../user-stories/us-011-understand-family-activity.md)
