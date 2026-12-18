---
type: Scenario
title: "SC-009 — Inspect overlapping assignments and a correction"
description: "Trace a diagnosis without confusing a launch, an agent report and an observed test."
tags: [loom, engineering-history, agents, evidence]
timestamp: 2026-12-18T00:00:00Z
---

# SC-009 — Inspect overlapping assignments and a correction

**Context and goal:** A reviewer wants to know why a cached price remained
visible at expiry. Debugger investigated while Reviewer checked coverage.
An earlier run failed; a later report says three checks passed.

**Journey:** Identify each assignment and the basis for the overlap. Check
Debugger's recorded contribution and inspect the tools in the journal.
Where eligible, compare the actual dispatch prompt and return with
the exact call. Visit the child Session and return to the assignment.
Follow the failed test through the correction to the three passing boundary
checks. Inspect a supporting ordinary original and return to the same event.
Repeat the critical path with Tab, Shift+Tab, Enter, Space and browser Back.

**Edge:** Repeat with two calls involving the same child, one failed launch
that retained a child reference, an unavailable return and uncertain event
order. A separate authored summary exists. Do not substitute it for the return.
With two reliably tracked calls, an intervening tool and a page break,
open the second call's **Reported recipient**. The reviewer sees the
best-effort warning before following it. Both named return and Back reach
that second control, not the first. Repeat after restart. Change
only the second report to be ambiguous: only the first link remains.
With neither linked, find the independently browsable child once by family.
Repeat with historical calls predating tracking: both starts remain
unlinked even if the current child looks identical. The family note
survives on its own evidence. No report or receipt stands in for the link.
Neither label proves assignment text, delivery or a return.
If the invoking link disappears, focus stays in the surviving context. A finish-only
record dates no start. An unbound call beside a family link stays unbound.

**Observable outcome:** The reviewer can name the original failure, who found
the missing case, the correction and the scope of the rerun. They do not infer
that the integration suite ran, the child finished from a launch receipt, or
that a loaded skill was applied. Uncertain events remain inspectable without
invented times or links. No primary chat is exposed. A summary-only case
cannot establish the exact-text journey.

## Derived from

- [Follow an assignment (US-009)](../user-stories/us-009-follow-assignment.md)
