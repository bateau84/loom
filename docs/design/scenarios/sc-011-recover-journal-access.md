---
type: Scenario
title: "SC-011 — Recover access without exposing history"
description: "Distinguish inventory from history access through a restart, refresh and changed eligibility."
tags: [loom, engineering-history, accessibility, disclosure]
timestamp: 2026-12-18T00:00:00Z
---

# SC-011 — Recover access without exposing history

**Context and goal:** The local operator returns after a break. They want
newly eligible work without manually sharing each Session. There is no
pairing step: opening the local site goes straight to the Session list.

**Journey:** Open the site and choose a Session. After new ordinary work
becomes eligible, revisit the Session and inspect it without publication.
Restart OpenCode, then use Back or reload the page.

**Edge:** Separately exercise a catalog that is unavailable because the
OpenCode instance that served it has ended, a visible Session without
content access, a Session that left the project while its page was open and
loss of one contributor's eligibility during inspection. Try a copied
address in a new tab and a reload.

**Move versus replacement:** After a move, revisit a still-valid Plan and
the serving instance's eligible witnessed entries without importing a
Session title. Separately replace the Session with a namesake using the
same identifier and parent but a changed creation time or slug. Return
from a child while an old answer is pending. Once the change is detected,
neither Back nor the late answer opens, renames or
counts the replacement as the original. Find the new work independently,
including after restart. If both inputs repeat, a match remains explicitly
best effort; contrary evidence still wins. When an older answer by B to A
survives but the reference to A cannot be established, read the qualified
answer without a guessed link. Changing the selected work during a call
does not transfer the earlier work to the new selection.

**Instance-only activity:** With tracking off, revisit the moved Session
before restart. Compare work witnessed by this instance inside and outside
the reference’s observed lifetime window with work seen only by another
instance. Only eligible local work inside the window appears, without
verified attribution. A known refused replacement also rules out unbound
work. Of three family targets, only the one independently admitted afresh
in this answer has a link. Neither a previous admission nor a moved target
produces a link or an explanation. The eligible activity remains readable.
Repeat with tracking on: an eligible moved family link still works. If the
reference lacks a fingerprint, only eligible in-window work bound to its
lifetime appears, not unbound work even if separately marked.

**Instance-only return:** With two eligible untitled witness children, follow the
second link in Timeline. Return by name and repeat with Back. Focus reveals
the same eligible link even if its list position changed. Follow an independently available parent
link and retrace that visit too. If a link disappears or only a retained
namesake remains, the reader hears the change without landing on a different
child. Tab during the reread prevents a late focus jump. An accepted
unavailable answer clears its subject’s earlier title; interruption alone
does not. Retry an interrupted retained return from the same stopping point.

**Observable outcome:** The reader can tell whether Sessions are available
and whether history is. A Session list alone displays no history. A reload or
a new tab starts at the Session list, and a stale view says "This view
changed" rather than replaying old data. No denied view survives as a
misleading partial account or reappears via Back. A fresh successful read
shows newly eligible work without manual sharing. The operator can safely
retry or leave without changing engineering work.

## Derived from

- [Separate Session generations (BR-013)](../../requirements/requirements/learning-retrospectives/br-013-separate-session-generations.md)

- [Find ordinary work (US-008)](../user-stories/us-008-find-session.md)
- [Follow an assignment (US-009)](../user-stories/us-009-follow-assignment.md)
- [Protected source and derived report access (OC-003)](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md)
