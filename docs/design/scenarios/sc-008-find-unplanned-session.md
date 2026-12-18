---
type: Scenario
title: "SC-008 — Return to an unplanned Session"
description: "Navigate directory groups, a sparse catalog and an archived child without losing the selected project."
tags: [loom, engineering-history, sessions, web]
timestamp: 2026-12-18T00:00:00Z
---

# SC-008 — Return to an unplanned Session

**Context and goal:** A maintainer using a keyboard wants to find yesterday's
investigation in one of two worktrees ending in `main`. Neither the Session
nor its child has an Action. The project spans multiple inventory pages.

**Journey:** Open the local site, choose the project and browse the directory
groups. Where permitted, distinguish the two directories by their available
labels. Continue past a page with no local matches. Open the unplanned
top-level Session, identify its intent from a readable record and follow
its archived child through the Timeline after restart. Only family is
known; creation time is unknown. Follow an empty eligible child of that
child. Return one step at a time. Back in the list, find an archived root
and an independent top-level fork whose working directory is unknown.

**Edge:** Rename an older investigation while paging. Its position can
change and a page can miss it. Refresh the list while reading a later Timeline entry. The entry
stays in place; a new first page does not select a different Session.
Revisit a partial list without treating its last page as proof of absence.
A listed Session has no readable history. Another has no recorded
events in a fully covered range. A location then becomes unavailable. Compare
the results with a known inventory at the same scope, accounting for live changes.

**Observable outcome:** Both children are reachable only through their
respective parents without a Plan or implied assignment. Neither a missing
parent nor an ineligible branch produces extra roots or shortcuts.
The reader can tell unavailable, empty and incomplete apart
without learning restricted details. Returning restores the page, directory
and focused entry where still available. No Plan control appears for the
unplanned Session. An undisclosable path is never guessed.

## Derived from

- [Find ordinary work (US-008)](../user-stories/us-008-find-session.md)
