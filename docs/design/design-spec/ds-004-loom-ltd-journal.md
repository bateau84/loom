---
type: Design Specification
title: "DS-004 — Loom Ltd. engineering journal"
description: "Browse Sessions by working directory across eligible projects on one local site, read the Timeline, inspect evidence and compare Action Plans."
tags: [loom, engineering-history, web, accessibility, sessions]
timestamp: 2026-12-23T00:00:00Z
---

# DS-004 — Loom Ltd. engineering journal

An engineer returns to a cache problem. They expand a directory group on
the local site even though another project started first, open the Session,
see that Reviewer identified a missed boundary case while Debugger reproduced
the failure, and follow Coder's correction to three passing checks. They open
**Plan** and see the integration task still open. Back in **Timeline**, they
can inspect the check itself. If only a report survives, they know the
result was reported, not independently observed.

This is the intended **read-only** experience. The operator approved the
visual direction, not a claim that the browser can retrieve these records.
The example describes the fictional study. Real journeys depend on the
eligible information below. No editing, dispatch, scoring, Evaluator run,
semantic discovery or authority over work follows from browsing.

**Parent Timeline and recorded activity (18 December).** Open the top-level
investigation. Its subtotal includes counted work below it. Follow
the second call's **Reported recipient**, read that branch's account and
return to the second call. If only the family relationship is established,
open the child from a family note instead, without attributing it to a call.
Statistics failure alone never disables independently eligible links.

This target replaces the earlier navigation, loaded-entry team and separate
counts in the historical slices below. The approved reported-recipient
check does not release assignment text. See **Design decisions and
evidence limits** before interpreting the examples as available data.

## Reading the reference

Open `docs/design/prototypes/loom-ltd.html` locally with JavaScript enabled.
It is self-contained. Start with Atlas → Fix cache expiry. Select Debugger,
follow the first entry, expand a prompt, then inspect the two Plans. Try
Trace stale prices for unplanned work and Session 088 for a gap.

The approved reference fixes the engineering-office character, visual hierarchy,
illustrations, journal, compact overlap strip, team detail and work-order
treatment. Its hash is `10bc56111b35b6abcc547eada672be127177ee5235954b521d16fa8be34cf368`
(SHA-256). Keep the fictional-data label on the study. Do not ship its data,
assume real titles, paths, timestamps or report bodies are available, or copy
its shortcuts for access, history, focus or URL handling. The experience below
governs where the illustration is silent or less constrained. Follow
“Reading the journal” for newest-first order and paging, not the study’s
example sequence or the historical reviews below.

## Entry and access

The operator opens the local site while Loom is running. A port already
in use is not proof that the page belongs to Loom. No setup wizard, manual
per-Session share or fallback public address is part of the reading journey.

| Situation | What the operator sees and can do |
| --- | --- |
| Opening the site | Company masthead, then the Session list straight away. No sign-in, pairing or confirmation step. The site identifies what participating local scope it can read. The operator can revisit current or past Sessions in that scope without pairing or publication. A fresh read finds eligible retained history; stale reading positions do not carry authorization. Show partial coverage as such. |
| Catalog unavailable | When the OpenCode instance serving the page cannot provide Sessions, or cannot be reached, show “Catalog unavailable” with **Retry**, never an empty list. If the service is unreachable, explain how to reopen the local site. |
| Reload, new tab or restart | Start at the Session list with a fresh read. A copied address or Back from before the reload gives no replay of the earlier view: show “This view changed” and a way to start again. |

The browser tab is not an identity and holds no credential. The local site
serves only what its eligibility rules allow, to whoever can reach the local
host; other local programs, including agents, may read the same representation
(`a47d738d`). The site gives the reader no agent's permissions. The catalog and
each dependent view need their own eligibility. Use current placement
except for the issued-reference and witness cases below. Eligible ordinary
history needs no publication; a particular browse can still be incomplete.
Expansion changes reading depth, not permissions. There is no manual publish
step.

Do not send restricted material to the browser and merely hide it. A denied
contributor withholds its dependent view, not just one row. Do not leak its
existence through counts, portraits, chart gaps, labels, disabled links, page
titles or errors. An independently available parent can remain usable.
Exclude the primary chat transcript, raw native originals, protected and
enriched material. BR-010 and BR-013 bound the only additional permissions.

### When a Session moves or is replaced

Treat one lifetime from creation to deletion as one Session. Separate
detected replacements even after restart. Tracking is best effort: even
both private inputs can repeat. A match supports continuity within an
otherwise eligible read, never an event or relationship by itself.
Conflicting evidence wins. Apply this to title
updates, delayed replies, journal and entry evidence, family and reported
links, figures, Action ties, Plans and witnessed work. Never redirect an
old reference to a detected replacement. An older reply cannot reverse
known change, loss of access or conflict, even under the title rules.

In the tracking presentation, show **Session attribution: best effort** beside a supported match and
**Provisional · Session attribution not established** beside independently
readable facts without comparable evidence. Use visible text in reading
order, including on opened details and relevant Plan context, not colour
or a tooltip. One shared label can qualify an unambiguous group. Provisional
does not mean the work belongs to today's Session, or that it was replaced.
Keep the record, including older activity, without guessing a link or
reconstructing an earlier identity from today's data. Withhold the
dependent association or answer without a reason. Do not annotate hidden
rows or explain which private check failed.

Distinguish the author from the origin of a referenced record, the owner
of the work selected at the time and the child reported at finish. Show
only supported original context, never a later selection or current holder
by identifier. A qualified record is not itself authority for a new tie.

A move alone is not replacement. Until restart, a valid issued reference
can still show separately eligible Actions and Plans without a fresh
placement check or Session title (O2). Fresh reporter links still need
current admission. Neither O2 nor O3 transfers to a replacement or survives
restart as an issued right. Recheck each return under the applicable rule.

When normal Session access is lost, a valid issued reference can still show
eligible original activity witnessed by this running instance (O3). This
grants no new access, capture reads or retention. Never supply a title,
retained substitute or retained statistics on that basis. Exclude activity
bound to another lifetime. Omit unsupported links without explaining why.

- **Tracking off (default):** Show only activity inside the reference’s
  observed lifetime window. Witnessing activity does not verify which
  lifetime it belongs to (attribution stays `null`). On a known refused
  replacement, also exclude unbound activity. Link a family target only
  when independently admitted afresh in the same answer. A moved target
  stays unlinked; keep the eligible activity.
- **Tracking on:** Keep eligible witness family links without fresh
  placement admission. A missing fingerprint does not turn tracking off.
  If the reference lacks one, show only eligible in-window activity bound
  to that lifetime, never unbound activity even if it has its own mark
  (BR-013, V17b).

## Project and Session navigation

Use a browser reading experience with document-like Back and Forward. The
local root is the entry. Keep destinations in the tab's history state; do
not put working paths, evidence, raw identifiers, opaque handles or titles
in addresses. Changing Session, list page or view, or opening a separate original
creates a retraceable destination. Inline disclosures and team selection do
not. Reload or a new tab starts at the Session list, not a replay of the
previous view.

1. Start with one list, not a **Current project** gate or a project picker.
   Say “Eligible Sessions across projects in this OpenCode database.”
   Include inactive projects. Neither launch order nor the directory serving
   the page selects the inventory. Prompt “Choose a Session.” Select none.
   Apply BR-011's extended D-1 guards to placement across this scope. Do not
   combine databases or profiles or offer known isolated-workspace Sessions.
   A listing is not proof of access to retained history. Without a verified
   association to the Session's Loom history Store, show no dependent
   history. Keep independently permitted information and the way back;
   unavailable history is not an empty journal or zero activity.
2. Label the rail **Sessions** with “Top-level only. Find child Sessions
   in the parent’s Timeline.” On every page, including **Browse Sessions**,
   list only independently admitted, established roots. Include archived,
   inactive, unplanned and recordless roots and independently qualifying
   forks. Missing parent data is not root evidence. No child rows, nested
   menu or family counts. Use the Session title or **Title unavailable**.
   Archive and parent badges in the study are illustrative, not assumed
   catalog metadata.
3. Group by each admitted root's own established working directory. Neither
   the listener, project location nor ancestry supplies a missing directory.
   **Unknown working directory** collects admitted roots without usable
   directory evidence; it implies no common location. Never insert excluded
   Sessions, placeholder groups or counts of hidden work. Preserve every
   distinct admitted root, even when titles and group labels look alike.
4. In this local Sessions rail only, name each admitted directory group by
   its own established, permitted path (see “Directory disclosures”). This
   changes neither which Sessions appear nor which histories can be read.
   Never match groups by displayed text, ordinal or similar spelling.
5. Opening a root marks its link current and focuses the main heading.
   In a child, no rail row is current. Keep the named return above the
   heading, not a duplicate parent link or a list of children.
   Keep independently available project context, Session identity, date, scope limitations and
   separately supported intent above both views. Without an eligible intent,
   leave it unknown; a current objective is not the original request.
   Browsing never changes the active work in OpenCode.

### First milestone: finding a Session versus reading its history

For ARD-022 decisions 1–5 and ARS-025 §2 at `7ff3ca32`, the list spans
eligible projects; history reading does not widen. Under the rail's scope
line say “Which Sessions you can find does not depend on which project
started first. Which histories you can read here may differ.” One OpenCode
instance serves this site. Expanding a directory or choosing a Session
does not switch instances. Never predict availability from a directory
label or mark an entire group unreadable.

Opening a root is still a Session destination. Keep **Back to Sessions**
and the selected Session heading with its exact title slot. Focus that
heading on entry. For a Session readable here, keep the existing Timeline,
statistics, family, evidence, Actions, Plan and return behavior. Otherwise,
only on the specific finding that history cannot be verified here, show
this text immediately below the heading in place of history:

> **History unavailable here**
>
> The OpenCode instance serving this site can list this Session, but it
> can’t verify which Loom records belong to it. Choose another Session.

Announce “History unavailable here” once, politely, without repeating a
title or moving focus again. From the heading, Shift+Tab reaches **Back
to Sessions** for a root opened from the rail. Keep the root selected and the usual current
cue when browsing. This outcome supplies no title change. Do not display
an empty Timeline, counts, team, child links, Plan or stale details from
another read. Offer neither Retry nor automatic retries, restart advice
or a link to another instance. **Refresh Sessions** still refreshes only
the list. The operator can choose another root or return to the exact list
link as below. Browser Back retraces the actual previous destination;
Forward rechecks the selection. A late answer cannot replace a different
selection or recapture focus.

This exception to the ordinary reading and retry states below applies to
the same finding on any dependent history read. If the focused control
disappears, focus the surviving Session heading. Keep the applicable named
return when arriving from another entry or Plan. Do not infer this state
from a failed request, lost access, a changed destination or an empty
result. This milestone covers equal discovery, not BR-011's full reading
goal; it makes no decision about combining older and newer records.

### Directory disclosures

On a fresh visit, reload or new tab, start every group closed, even a
single group. Keep **Refresh Sessions**, coverage and paging outside the
groups. In the quiet left rail use one full-width heading button per group,
a right/down chevron and a slightly indented list of links beneath it.
Keep the journal's existing type and rules; no nested filesystem tree.
Independent disclosures let the reader compare two groups without exposing
every title or losing the first group when opening the second.

**Recognize the directory.** Show the full path if it fits on one line in
the heading's text space. Otherwise show the last folder, ignoring trailing
separators only when finding that name. Keep a filesystem root intact.
When the same last folder occurs more than once on this page, extend short
names with just enough parent context to tell them apart in sight and
speech, for example `client/main` and `server/main`. Wrap rather than cut
off the difference. Keep distinct groups separate even if the full paths
look alike. A literal folder named “Unknown working directory” keeps its
path context. The actual **Unknown working directory** group has no path,
preview or path description.

**Check the full path.** For an abbreviated closed heading, pointer hover
or keyboard focus shows the complete path beside the button without
moving focus, opening the group or selecting a Session. The reader can
move the pointer onto the preview. It stays until both hover and focus
leave, or Escape dismisses it. After Escape, wait for both to leave before
showing it again. The preview has no controls, timeout or Tab stop.
On expansion by any input, including a single tap, show that path once
below the button before the links, instead of the preview. Collapse hides
the inline text. Keep the full path available as the button's accessible
description when abbreviated, separate from its visible name, expanded
state and current Session cue. Do not repeat an already complete heading.

Treat names and paths as literal text, never markup or links. Preserve
spaces, case, separators and Unicode; isolate text direction from nearby
cues and show control characters, including directional overrides, as
visible escapes. Keep paths out of addresses, history, saved preferences
and reports. Discard obsolete previews on page replacement. A different
abbreviation after paging, refresh or resizing does not reset group
choices, reorder rows or move focus.

Check WCAG 2.2 AA (1.4.10, 1.4.13, 2.1.1, 2.4.7, 2.4.11, 2.5.8, 4.1.2):
at 320 CSS px with doubled text, wrap even unbroken names and full paths
within the rail without clipping, sideways scrolling or covering focus.
Keep the heading target at least 24 by 24 CSS px and its focus ring visible.

Click, tap, Enter or Space toggles just that group. Keep focus on its button.
Expose the visible name and expanded state; the chevron adds no spoken
label. Tab enters the first revealed link or skips a closed list entirely;
Shift+Tab reverses the order. Move focus out to the controlling button
before hiding a focused descendant. No selection on focus. Enter on a
root opens its own Timeline and recorded statistics when readable here,
otherwise the first-milestone state above, never a group summary.
Plan availability, family navigation and named returns do not change.

Only a visible selected root link carries **Current**. Closing its group
leaves the reader in the same Session, view and position. While closed,
include **Contains current Session** in that button's visible and spoken
description, not as another current link. Remove that cue on expansion,
when the root is absent from this page or when reading a child. Never
substitute the parent for the child. Keep manual choices through view
changes, paging and refresh within this visit where group continuity is
established. Otherwise start closed. Do not store disclosure choices in
addresses or navigation history. An exact list return below takes priority.

### Root order and refresh

Use the supplied recent-update sequence to compose each bounded page.
Show one section per group in first-occurrence order, keeping supplied order
within each: A1, B1, A2 becomes A [A1, A2], B [B1]. Number the secondary
row cues in that page's grouped reading order, including rows in closed
groups, so toggling never renumbers them. Do not merge pages, sort by
label, switch order at a bound or imply a global ranking.

Keep **Previous Sessions** and **More Sessions** when available. Repeat a
heading on another page; add “continued” only for a known continuation.
A page turn navigates to the list, not to a root. Focus the first directory
button, or the Sessions heading if there are none. Say “No top-level
Sessions on this page” for a sparse result and retain available navigation
and partial coverage. Do not imply the directory or catalog is exhausted.
Renames can move a root past the reader (W5, `955b4a80`). Keep the rail
copy “This list may be incomplete. Refresh to check for changes.” No
threshold signal or promise that the last page found every root. Reserve the empty
message for a confirmed empty source read, not filtered or sparse results.

**Refresh Sessions** starts at the first page across eligible projects, not a
browser reload. Keep focus on the button; announce reading then completion
or failure politely without titles. Replace the rail pages together,
never splice reads or silently reorder while reading. On failure offer
retry with **Refresh Sessions** and retain the prior page only while still
permitted. Prevent duplicate requests while reading. Preserve the
independently eligible reading pane, position and return context.
Mark current only if that root is visible.
On **Back to Sessions** or browser traversal back to that list, recheck
the originating page. Reopen the rail, expand the group containing the
exact invoking root and bring its focused link into view. If that link
is gone, announce “This view changed” and focus **Refresh Sessions**, not
another row. A rename alone is not a lost destination. A subsequent
deliberate focus move, scroll or navigation cancels delayed restoration.

### Session titles and lookalikes

**Reader goal (Titles B, operator decision `caeaf386`, 17 December 2026).**
Returning to work they know by its OpenCode title, an engineer wants to
recognize the Session and verify the choice without losing their place.
This design replaces numbered Session names in all the slices below. Their
earlier review results describe the old names, not proof of title handling.

**Example.** Two child links say “Run tests”. The reader opens the second by
keyboard, checks its journal and finds the wrong run. The return link naming
the parent **Fix cache expiry** returns to that link in the Timeline,
even if it moved or was renamed. They can now try the other run. If neither
journal offers distinguishing evidence, the reader can tell which link they
used, not which run did the work.

**Name and limits.** For an independently eligible Session show **OpenCode
title:** followed by the exact released native title, including a stored
default, generated or unknown-origin title. Otherwise show **Title unavailable**
alone in the title slot, without a reason. The prefix is separate interface
text, so even a literal title “Title unavailable” differs in sight and speech.
Use this convention wherever a Session is named, including the rail, heading,
family notes, calls and returns. No placeholder for an omitted Session.
Do not invent names or fetch context to fill gaps. A title can itself contain
chat, dispatch, path or identifier text readable by other local programs;
this grants no separate access to those fields, and overrides no independent
restriction. It is not proof of intent, authorship or assignment.

**Choosing between links.** Keep the grouped page order above in the rail
and the supplied order elsewhere. In each Session list,
give every link a secondary visible cue outside the title, also part of its
accessible name: for example “Sessions · row 2 on this page”. In the Timeline
use “Open child Session · link 2” with the title slot. Number only displayed
child controls from one in reading order across loaded pages. Associate
each with its visible call or family context.
These cues describe where to act, never name a Session, travel with it or
stand for a native rank. Using them consistently also covers visually similar
but unequal strings without comparing titles. Mark only the selected rail
link **Current** in text and programmatically. Do not expose handles, add
dates or imply a stable distinction between identical records.

**Current means at the last applicable read, not live.**

For each handle within its established Session lifetime, consider only completed requests that
gave an accepted title observation for it. Of those, use the request
**sent last**, not the answer that arrived last (ARS-022 §6 P3).
This applies across routes even after the reader leaves a view. A pending
request is not an observation. An earlier request cannot undo a later
observation, even after the page drops the name from memory. Without a
current observation, use **Title unavailable** for a permitted name.

| Situation | What the reader sees |
| --- | --- |
| Opening or re-reading | An already displayed title may remain for that same Session in this page while the request is pending. Announce “Opening Session…” or “Opening linked entry…” without repeating a title. Never prefill a different destination with it or replay a view before its access check. |
| Catalog, selection, retained journal, entry or statistics supplies a newer name | Update every copy for that Session together, including already rendered links, return text, hidden panes and accessible names. Apply each parent or child’s own result separately. A rename alone neither moves focus nor means “This view changed”. |
| Accepted missing title, or an accepted “unavailable” answer for the subject of a selection, journal, entry or statistics read | When this observation wins, discard that Session’s previous name everywhere immediately. Show **Title unavailable** wherever an independently permitted reference remains. The instance-only journal explicitly supplies missing titles for itself and its included family links. Keep existing view, error and retry rules; a missing title alone neither disables a link nor hides history. |
| Actions or Plans identify a Session without reading its title; an entry or report links by reference only | These references supply no title update. Use only an independently eligible current name. On a title-neutral fallback show **Title unavailable** where a Session name is needed; never revive a cached title. Keep existing entry and report link text. No extra lookup. |
| Changed or interrupted read, unavailable catalog page, Session absent from a catalog or family list, aborted request, network failure, non-200 status or malformed answer | No title observation. Leave names unchanged. Keep error notices title-free. These cases differ from an accepted unavailable answer about the requested Session above (ARS-022 §6 P3). |
| The reader leaves before a request completes | Still apply any winning title observation to all mounted names, including named returns. Do not reopen the abandoned view, move focus, alter history or change where a return leads. |

**Check after leaving.** The rail shows “Old” for Session H. The reader
opens an entry in H, then moves to Session J. J’s reads say nothing about H.
The entry read completes with an accepted “unavailable” answer newer than
H’s last title observation. H’s visible rail link now says **Title unavailable**.
J stays selected with focus and return destination unchanged. An earlier
request finishing afterwards with “Old” cannot bring it back. If the entry
read had instead been aborted, it would not have changed the rail name.

**Return and persistence.** Keep the browser tab **Sessions · Loom Ltd.**
throughout. The focused heading and page status identify the destination.
Loom keeps titles only in the current page’s working memory and rendered
text, never in addresses, fragments, history state (including nested return
information), browser storage, cookies, caches or logs. Clear them on a fresh
page or restart. This does not control browser features or extensions that
can read page text.

Use **Back to Session** followed by the title slot on its own line, or
**Back to the Answer entry in Session** and the slot for a cross-Session
answer. Keep **Back to the Plan**, same-Session entry returns and
**Back to Sessions** distinct. Use concise, title-free live status for
loading and arrival; the heading supplies the name. Do not announce a
list of renamed links or move focus on a title update.
Resolve selection, history and return by handle and originating control,
never text or position. On return recheck the destination, reopen the narrow
rail when returning to it and reveal the exact invoking link. If gone, use
the Timeline recovery below for a child or the rail recovery above for a
root, never a namesake. Ordinary Forward follows the reading-position rules.

**Checks (WCAG 2.2 AA, 1.3.1, 1.4.4, 1.4.10, 2.4.2–4, 2.4.11, 2.5.3,
4.1.2–3).** Repeat the example with missing names and with the same child
at two calls. Check visible and spoken link names, current state and focus
after Back and Forward. Show native text inert, selectable, isolated in
direction from surrounding labels, with spacing and case intact. Test markup,
mixed directions and an unbroken maximum-length title at 320 CSS px with
doubled text. Wrap the whole title and cues, including in the return control,
without clipping, ellipsis, hover dependence or horizontal scrolling. A late
change preserves the reader’s visible focus and reading place, including
while waiting above the first entry or task for **Recorded activity**.

## Timeline · what happened

Default to **Timeline**. One ordered journal covers the Session across all
Actions, including work without any Action. Keep each child's events in its
own journal. Parent statistics include eligible descendants; the parent's
sequence does not absorb their entries.

### Dispatch and family navigation

#### Compact retained calls

An operator scanning repeated `execute` calls wants to spot which failed,
what skill or subagent was requested and who made the call, then inspect
either observation without losing their place. Show one call, not two
full rows, without turning a nearby child into the answer.

This intended retained Timeline treatment supersedes the separate-row
presentation in Part A below and the earlier delivery slices. It follows
[BR-010, Compact tool calls and Call labels](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md) (Installed Session timeline increment)
and [ARS-025 §3.1](../../architecture/spec/ars-025-family-dashboard-projection-and-wire.md) (compact retained calls — proposed amendment).
Witness-only rows, tracking, recipient availability and fixed coverage
wording do not change.

**Read the call.** Keep the journal thread, one portrait and the acting
agent's name. For an exact pair show **Tool call · execute** or **Tool
call · Dispatch** with **Tool: subagent**. Use the start's position and
time gutter. Label the two recording times **Started** and **Finished**
under the journal's recording-time qualification, repeating the date
across midnight. Show **Host outcome: completed** or **Host outcome:
error** once, with the existing concern treatment for error. This is the
tool's outcome, not the assignment's. No duration or success tint.

Keep each phase's attribution and time qualifications visible beside its
time, including **Time unknown** and **Relative order unknown**. Keep
those qualifications on its original peers too. Beside the Timeline's
reading note say “Paired calls appear at their start. A call may finish after
entries shown above it.” Never sort the times within a call to make a
range. Leave other calls, receipts, reports and family notes in their
own order and date or unknown-time groups.

**Read the subject.** On a `skill` call show **Skill requested:
web-ui-design** in place of the generic tool headline only for the exact
existing receipt-backed name supplied under §3.1, even on a lone phase.
Otherwise show **Tool: skill · Skill name unavailable**. Keep the separate
load receipt in place; neither a request nor a load proves application.
Display identifiers literally as selectable, wrapping text, not links.

Keep the recorded caller **General** (for example) beside **Requested
subagent: Reviewer**. If the caller is unknown, keep **Agent** generic.
Show the permitted name once per grouped call or on either lone phase,
including errors, only from that new call's own start or its exact
eligible start when viewing a finish. Otherwise show **Requested subagent
unavailable** without a reason, including on older calls. This does not
mean nobody was requested. A lone finish remains a tool finish, not a
reconstructed dispatch.
Never substitute a child, report or configured role. The name supplies
no portrait, team membership, recipient, link or evidence of delivery.
Keep **Family relationship only** on the separate note.

The operator's 21 December 2026 decision covers the requested name alone
for new calls, not backfill, actual recipients or payloads. Implementing
the positive label depends on the separate BR-010 and OC-003 requested-name
exception at `05bdcade` and its authorized release to the Timeline;
§3.1 at `ac2a723a` supplies no such name. Until supported use the
unavailable wording. Recheck eligibility after restart. Never shorten
an unsupported value into a name or carry a name between attempts.

**Load and inspect.** Group only when both exact phases are loaded and
selected in this Session's validated read. Suppress only the standalone
finish. With one phase, ambiguity, conflicting evidence or a pairing gap,
keep each visible phase in its own position with its own kind and evidence.
Keep A1's independent outcome on a lone dispatch start. Never infer
“running” or match by proximity. When a start arrives after its finish,
move the finish into the new call at the start’s date and position.
Remove any date heading left empty. When the start was already visible
(a split tie or clock change), add the finish there without a new row.
Preserve entry and acting-agent counts for both
observations, one finished call, and loads from receipts only. Notes and
labels add no entries.

Use independent **Start details** and **Finish details** disclosures on
one compact line, wrapping in order. A lone phase offers just its own
disclosure. Each opens only its own existing
entry evidence. Include the subject and phase time in the accessible
name after the visible label. Preserve native keyboard behavior below.
Following a phase link opens and focuses that exact phase, even if it
was previously standalone. Across regrouping preserve each open state,
the focused control and the reading anchor by Session and original entry,
including when a finish appeared first. For focus after loading a page,
use “Reading the journal” below. Back and Forward recheck both the journal and
requested evidence before restoration. An older link to either observation
still targets that observation, not the combined row. A lost target uses changed-view
recovery, never its partner. Retry an interrupted continuation in place;
a changed association requires a fresh read, not a splice.

**Scenario checks** (apply the WCAG 2.2 AA checks below):

- Start A then B, finish B, record a child creation note, then fail A.
  First read A’s error, the note and B’s finish, in that order. Load
  the starts. Now read the note, call B and call A. A’s error is visible
  when closed. The note keeps its own time between the finishes and
  neither call links to the child.
- Open a finish first by keyboard. Load its start across a page cut,
  then follow a citation to that finish and return. Recover its open
  evidence and exact invoking link. Repeat with a split 51-way tie,
  unknown time, a finish-only selection and a page of finishes only.
  No peer loses its uncertainty or becomes a substitute target.
- Compare a uniquely named skill with duplicate receipts: the second
  exact pair stays grouped but unnamed. An ambiguous pair stays separate.
  A newly conflicting receipt on continuation asks for reload; simply
  loading an already established mate does not.
- After restart compare an older dispatch, an oversized request name and
  a new eligible named request ending in error. Only the last names the
  requested role, even when viewing just its finish. Withdraw access and
  check that returning cannot restore the protected name.
  At 320 CSS px and doubled text, read caller, subject, outcome and both
  times and operate both disclosures without clipping or horizontal scroll.

#### Isolated Part A · calls without recipients

For the occurrence-only slice (ADR-015, ARS-023 at `cfe81ad`), the
reader can distinguish attempts, not which child received them. Apply
the dispatch treatment only to the retained
Timeline. Leave entry details, other tools and witness-only rows unchanged.

- **A0 · Start only:** Use **Tool call · Dispatch started** in place of
  **Tool started** only on eligible retained starts with the exact,
  case-sensitive tool name `subagent`. Keep **Tool: subagent**, attribution
  and the start's recorded time, even for provisional history. Keep existing
  detail links. No outcome line on the start, not even “unknown”.
- **A1 · Optional paired outcome:** Add one visible line in that same row:
  **Host outcome: completed**, **Host outcome: error** or **Host outcome:
  unknown**. Use the paired finish's status only when established in this
  read; unknown covers absent, unpaired and ambiguous evidence. Never infer
  “running”, refusal or assignment success. Keep repeated starts distinct.
- **Finish:** Keep **Tool finished** with **Tool: subagent · Host status:
  completed** or **Tool: subagent · Host status: error** at its own recorded
  time. A finish is not a second dispatch. With no eligible start show only
  the finish, never a reconstructed start or a guessed pairing.
- **Association:** No recipient label, link, placeholder, reason or hidden
  announcement on any call. Do not associate a nearby family link with it.
  Keep the existing typography and reading order. Wrap the outcome at
  doubled text and 320 CSS px; it adds no tab stop. If a previously shown
  outcome changes while paging, use “This view changed. Reload the current
  version.” Start fresh rather than appending or replaying a stale control.
- **Coverage and limitations:** Use the fixed text below, not a per-call
  notice. Neither A0 nor A1 implies that tracking or Part B is available.

Keep existing Session list, family and skill-record navigation and exact
returns until the replacement Timeline family path is usable. Do not
remove access early or add a second set of destinations. Introduce the
child-free rail, removal of the header grid and duplicate skill links,
and usable immediate-parent Timeline navigation as one outcome. A family
note needs no dispatch, tracking or Part B. Part A alone neither implements those notes nor
satisfies the reported-recipient journey.

#### Fixed coverage wording

Keep the existing general introduction. With tracking, replace its opening
“Shows what Loom recorded for this Session in this project:” with “Shows
available Loom records in this project:” so it does not claim
provisional activity as the current Session’s. Append the following in order in
**Coverage and limitations**. Choose once for the supported presentation,
not by Session, launch of a particular call, evidence, error or link count.
Use the same passage in empty and witness views. Keep the separate witness
scope notice. These sentences add no interactive controls.

1. Always: “Dispatch prompt unavailable. Return unavailable.”
2. With tracking support: “Loom tracks Session identity only in supported
   standalone runs. Matches are best effort: a replacement Session can
   have the same identifying details.
   Provisional records may belong to an earlier Session.”
3. Without Part B: “Dispatch calls aren't linked to child Sessions.”
   With Part B instead: “Only calls finished in supported standalone runs
   can show a reported recipient. The match is best effort. Plugins can
   change the report. It does not prove delivery, execution or completion.”
4. Always: “Host outcomes describe tool calls, not whether the assigned
   work succeeded.”

Join sentences with one space. Do not introduce tracking copy in an
occurrence-only build without tracking, or vary the recipient-capable
passage when an optional lookup cannot be used.

#### Family path and reported recipients

The call presentation above continues. Only Part B can add **Reported
recipient**, on the start with an established match and usable control.
Require the unique eligible paired call, both author matches, the exact
persisted native report, compatible reported-child evidence from that
finish and independent current admission of the immediate non-fork child.
An error can qualify only with the same support; refusal before progress
cannot. A receipt, report or present identifier alone never suffices.
Calls predating tracking and provisional starts stay visible and unlinked.
Never backfill a finish observation. No receipt display or substitute link.

Beside **every** recipient control, visibly and as its accessible
description: “Best-effort match to the child reported at finish. Not proof
of delivery or completion.” Keep this outside the title. A replacement can
occur before finish or go undetected. A link establishes neither a new run
nor who actually received instructions.

Use the existing journal thread, time gutter, attribution and tool typography.
No grid before the journal, child directory inside it, or duplicate destinations
in statistics, Team, Plan or the rail. Independently admitted entry and task
reads remain separate; they are not a new family browsing path.

| Evidence permitted for this read | What appears in the immediate parent’s Timeline |
| --- | --- |
| Dispatch established | Keep the start and finish treatment above, including failed attempts and reuse. Preserve separately eligible later reports at their own places, not as additional calls. Use the order rules below for ties and missing times. |
| Part B match as above | Put **Reported recipient** directly before the child control under the call, outside disclosures. Include that label in its accessible name along with the title and link cue. Each match stands alone, even on reuse. Missing, ambiguous, conflicting or ineligible evidence leaves the call unlinked without a recipient hint or reason. |
| Eligible immediate child with no linked call anywhere in this read | One quiet **Child Session created** note with the control at proven creation time, labelled “Family relationship only.” Without a comparable creation time use **Child Session · placement unknown** under **Time unknown** outside the dated sequence. No tool styling, sender, portrait or artificial timestamp. Family notes do not count as entries. |

Apply the same rule live and after restart. A recipient never establishes
family membership. Suppress a redundant note only for an actually usable
link to that same child in this read. Even after a detected replacement,
judge the relationship independently: preserve supported historical
navigation, never bridge an unsupported relationship. Require the established native
creation relationship and independent eligibility of both journals (B1) at
each step. Never infer from fork, Action, title, agent, proximity, first
activity or update time. Never skip an inaccessible step or reveal a gap.
An eligible empty journal can still have family notes and a return.
The journal ceiling still applies; the statistics budget does not gate links.

**Immediate family boundary (not interface copy).** Up to 2,000 raw
immediate child rows in the project before filtering, a successful family
read offers all eligible children across pages. Above that, remove all
child controls and family notes for that parent, including reported links.
Keep independently readable calls and other events. An entire branch can
be unreachable; no alternate route. Use the same generic unavailability
treatment as other unavailable family reads. Do not identify the limit
in text, announcements, continuation state or recovery choices.

Use the existing Timeline continuation for both kinds of row, including
undated rows. Keep any permitted continuation reachable even with no events.
Decide family-only placement across pages, not from calls loaded so far.
Don't insert a speculative link and retract it on page two. Use **Child
Session navigation unavailable** beside Timeline for unavailable family
reads, regardless of cause, or the common coverage qualification if needed
for disclosure. No inference of absence, omitted count, protected
continuation hint or claim of exhaustion at 50. An interrupted continuation
keeps still-admitted rows and offers Retry there; a completed read that
changes prior outcomes, targets, attribution or access clears superseded
material and starts fresh. Never append a different account to an old one.

#### Instance-only family navigation (O3)

Keep “Showing only what this OpenCode instance itself recorded for this
Session.” Apply the [witness eligibility rules for the current tracking
mode](#when-a-session-moves-or-is-replaced). Within **Timeline**, after the loaded entries and their paging
control, show **Family links · time unknown** only for supplied witness
links. Use one compact vertical list in reading order, not a header grid,
rail, Plan panel or another copy of the retained notes. Say “Family
relationship only. These links don’t identify a dispatch.” No event
time, creation claim, sender, portrait, recipient, attribution inferred
from nearby facts or contribution to counts. Keep the list reachable
without loading another page, even with no displayed events.

Show an independently supplied **Open parent Session** first unless the
named return already goes to that same parent. Then show **Open child
Session · link n** in supplied order, starting at one. Use **Title
unavailable** for each witness title slot, including the witnessed subject.
Apply the missing-title observation separately to every supplied identity
under P3. Keep each cue and title slot in the accessible name. Wrap at
320 CSS px with doubled text; keep controls at least 44 CSS px high.

Append older witness facts before this group; empty family slots
on a continuation do not retract or repeat the first page’s links. On
a switch from retained history to a fresh witness answer, clear the old
chain and links. If that answer to a continuation supplies no links,
offer **Reload Timeline** for a fresh first read, not “No children”.
Keep focus there while reading, then on the Timeline heading unless the
reader moved on. On failure use the ordinary Timeline recovery.
Never carry links across scopes. No retained note, dispatch or retained
statistics is needed to use an eligible witness link.

#### Open and return

Enter or tap opens the destination Timeline at its heading. Keep one
**Back to Session** with the originating Session’s title slot immediately
above the main heading through view switches, not after the journal.
When following a witness parent link upward, the return names the
originating child, not another parent; it retraces the visit, not a new
family discovery route.
Named return retraces to the originating Timeline without creating a bounce
back to the child. Browser Back across that same step does likewise. Recheck
applicable access and available evidence for both lifetimes, restore eligible pages, disclosures
and reading position, then focus the exact invoking control in view,
one level at a time. Recheck the exact call or note, destination, outcome
where applicable and attribution. For an originating witness control,
match the same witness source, direction and destination on a fresh first
read. Retained notes, reported links and witness controls never substitute
for one another. Position, ordinal and name do not establish identity.
Keep counts and titles out of browser history. Do not wait for statistics.

- From the start of the return, keep visible focus on a surviving control
  or heading. Tab, other deliberate focus movement, scroll, pointer or
  touch input, or leaving cancels delayed focus and scroll, including
  while the first read is pending. Never pull the reader back on completion.
- An interrupted continuation during restoration keeps eligible progress.
  Offer **Retry** there for the same continuation and resume the search,
  not a catalog outage or a restart. Keep **Back to Sessions** available.
- If the control vanished or changed scope, announce “This view changed”.
  Focus a surviving control in that same entry, otherwise **Timeline**
  (its heading if there is no view switch). A lost standalone family
  control has no surviving entry: never focus a neighbouring child.
  If the origin itself is unavailable, focus **Back to Sessions**.
  A usable O3 origin is not an unavailable origin. For a missing root,
  use the rail recovery above. Never replay stale controls.

### Reading the journal

- **Order.** Open the retained or instance-only Timeline at the newest
  eligible activity. Read down through progressively older dates and times
  across the whole selection, not a reversal within each page. Show the
  local date once per group and the time zone in the reading note. Use
  recording time, not execution time, for entries and creation time for
  dated Child Session notes. Keep ties together in stable order, marked
  **Relative order unknown** even across a page break. Keep incomparable
  or undated material reachable last under **Time unknown**. Reading,
  screen-reader and keyboard order follow the rows as displayed, including
  after regrouping. Ledger order alone does not establish cross-Session
  sequence or cause. This changes neither Plan order nor statistics.
- **Show older activity** sits after the loaded rows while another page
  is available. Continue without skips or repeats, including through ties
  and pages of notes. Announce “Loading older activity…” then, for example,
  “2 older entries and 1 Child Session note added.” Count observations,
  not visible rows. Add “More activity is available.” only when true.
  If the request fails, keep the button focused with “Couldn't load older
  activity.” and the existing explanation. On an interrupted read keep
  still-eligible progress and offer **Retry** for that same page.
- **Browsing versus starting again.** Continuing from the first page
  keeps the same upper time limit. Unrelated activity known to have been
  added later and strictly newer than that limit waits for a fresh read.
  Each page still rechecks access. A change affecting
  what was read, such as a newly recorded finish for a shown start, is
  not a continuation. Clear superseded material and use the existing
  changed-view or access recovery. A fresh Timeline read starts again
  with the latest eligible activity after rechecking access; a return then seeks the saved place
  in that fresh reading, not the old row number. **Refresh Sessions**
  refreshes the list only. No automatic Timeline refresh.

**Focus after loading older activity.** Apply the first matching case:

1. During an exact return or linked-entry search, continue that search.
   Reach the original control or phase, or use its existing recovery.
2. If the focused standalone finish moved into a call, focus its
   **Finish details** control there, keeping its open state.
3. If **Show older activity** held focus and remains available, keep it there.
4. Otherwise focus the first new visible row in reading order. A newly
   loaded start counts even when its finish was already visible.
5. If no new row appeared, focus **Show older activity** when available.
   On the last page focus the call that received this page’s first finish,
   or the Session heading if there is no such call.

Check with the keyboard on both a continuing and a final page of finishes
that all join visible starts. The announcement still counts the finishes,
and focus stays visible rather than dropping to the document.

**Journal layout**

- **Parallel assignments.** When overlapping intervals are established, show
  a compact collapsible overview above the journal with shared scale, agent
  names and text start/end times. Omit unsupported bars. Do not infer a
  duration from adjacent events, fill idle gaps or imply continuous work.
  The journal remains usable with the overview closed.
- **Entries.** Time and portrait flank an attributed headline, event kind,
  concise account and visible qualification. Keep findings, decisions,
  failures, corrections and verification prominent. Preserve the failed
  attempt when showing a later correction. Connect them only when supported.
  Name what was checked, on what subject and what was not covered. Distinguish
  authored reports from directly observed results.
- **Assignments.** Show sender, recipient and child link only to the degree
  established. Use separate collapsed **Dispatch prompt** and **Subagent
  return** disclosures for actual, individually eligible values tied to that
  exact call. Link to a later return without moving it earlier. Label an
  immediate launch receipt as such, not a child's report. A stored prompt is
  not proof of the effective instructions received. A child ID, agent name,
  nearby time or matching text alone cannot attach an output to an assignment.
  Keep repeated assignments distinct even when they reuse one child. On the
  local site these disclosures are not offered. Use the fixed coverage
  wording above. Reuse never changes creation parentage.
- **Evidence.** A named disclosure opens the selected record, observation,
  skill load, tool execution or permitted ordinary original. Include actor,
  source kind, scope, time and revision when known. Render source text as
  inert, selectable text. Label summaries, excerpts, truncation and digests
  explicitly. Never promote them to originals. Where permitted, say “Return
  unavailable” rather than inventing text. A copied tool request is not
  browser inspection.
- **Team.** Use the recorded entry counts below. The study's agent selection
  and first-entry shortcuts are not part of this amendment. Group
  consecutive routine calls only where their context is clear. Let the reader
  inspect individual activity without burying a failure or intervening agent.
  A load is not proof of applying a skill; a successful tool call is not a
  successful assignment.

## Recorded activity across the family

**At the top, in Timeline and Plan.** Keep the compact **Recorded activity**
under the heading and scope. Lead with **This Session and eligible descendants**
and the read time, then **Skill loads recorded**, **Finished tool calls**
(all tools), **Skill calls completed**, **Skill calls ended in error**.
Use the existing paper, dark type and aligned figures, not extra cards.
Show one combined answer, not adjacent figures the reader has to add.
Each child visit starts a new read rooted there, excluding ancestors and
siblings. A different Plan or more journal pages never redefine the scope.

**Supporting column.** Keep Session team, Related Actions and Skill-load
records in that order. Repeat the counting scope and any qualification at
each affected group, including closed summaries. Related Actions remain
the selected Session’s associations, not a family statistic.

- **Session team · Recorded entries by agent.** Use permitted acting-agent
  labels and the existing decorative portraits or neutral monograms. Count
  eligible entries across all pages and depths, including descendant-only
  agents. Say “Entries, not people.” Unattributed entries do not identify
  one agent. Never substitute targets, tools, loads or configured staff.
- **Skill-load records.** The summary repeats the combined load figure or
  its state. Show loads **by skill**, **by acting agent** and **by recorded
  work**. Order skill, agent and team rows by descending count, retaining
  supplied order for ties. Keep work groups in supplied order with recorded
  Action/task context at call start, skill, agent, loads and the skill-content
  check: **Included**, **Not included**, **Not checked**. Explain “No work
  shown” does not mean no work selected. Preserve distinct lookalike groups.
  Each breakdown reconciles to recorded successful native load receipts;
  each content split reconciles to its group. A finished skill call need
  not yield a load; a load doesn't prove use.

**Counting boundary.** Use one consistent permitted account of eligible
retained facts through eligible family links at any depth. Count each
Session once and each fact once per applicable measure, not nested totals
or separate visits. Two finished dispatch calls count twice as tools but
their shared child's work counts once. Merge only established group
identities. No dispatch totals, run counts, duration or file inference.

**Scope and attribution answer different questions.** Keep **Subtotal ·
counted Sessions only** beside combined results. Within that scope show
**Attributed · best effort** and **Provisional · Session attribution not
established** separately for each supported measure, team count and
skill, agent, work and content breakdown. For example, “Skill loads
recorded — Attributed · best effort: 2; Provisional · Session attribution
not established: 1”, never “3 loads by this Session”. Keep both labels
with their figures in closed summaries, speech and narrow layouts. Reconcile
each breakdown within its own partition. Apply the same distinction to
own-only results. Use the supported zero, not-counted and unavailable
rules below, never fill an unknown split with zero.

Do not transfer known mismatches, include a branch through an unsupported
relationship or let a stale answer restore it. If a necessary association
cannot be established, withhold the dependent tally. Tracking and recipient
links contribute no entries, membership or loads.

| Read state, separately for team and tool/load coverage | Visible answer |
| --- | --- |
| Combined tally supported across successive parent reads | **Subtotal · counted Sessions only** next to every affected figure and breakdown, even when no limit is reached. A consistent tally does not establish simultaneous membership. Never present this as a family total or assert an omission from that qualification. |
| Combined answer unavailable but own answer independently supported and safe | State **Combined figures unavailable**. Follow with **This Session only · descendant coverage unknown** in place of the inclusive scope on own figures, team and details. Do not show any descendant prefix or imply that an own figure answers the combined question. |
| Supported read counts neither finished tools nor load receipts | **Not counted** instead of tool/load figures. With finished calls and no successful receipt show **0 recorded loads** in the counted scope. Judge team by eligible entries independently; no counted entries gives **Not counted**, not zero people. |
| No supported tally, including witness-only history | **Recorded activity unavailable** or **Team counts unavailable** as applicable. Never substitute loaded entries. No counted descendant establishes neither zero work nor absence. |

**Family A (not interface copy).** Above 2,000 raw immediate rows at any
parent reached, the combined answer there and for every traversal reaching
it is unavailable. Above 20,000 raw child rows across one traversal, only
that combined answer is unavailable; this second limit changes no links.
Both count before filtering. At equality neither limit fires. Hidden rows
may affect availability at those boundaries; never disclose why or how many.
Use ordinary unavailable wording and recovery for both, never a partial sum.
By contrast, a separate eligible-fact budget can support a subtotal over
counted contributors; exact use of the budget alone proves no omission.

Finishing a list proves neither membership nor completeness. A limit alone
does not establish an omission. State an omission only if established and
safe. When details could expose protected membership use a common neutral
unavailable state; withhold revealing numbers, differences, labels, reasons
and navigation clues. Never salvage a denied combined read by subtraction.

**Changes in place.** On entry or reread clear old numbers and say
**Reading recorded activity…**. Show the time read, not a live promise.
On interruption show **Couldn't read recorded activity**; reject inconsistent
answers without numbers (**Unexpected answer**). Retry a failed read in place
with focus on its control, then on the summary if that control disappears.
Keep independently eligible Timeline, Plan and navigation usable throughout.
One polite, title-free status outside disclosures reports reading and outcome,
including limited coverage. Clear it and affected data on exit or lost
access; late replies cannot restore them. Title observation rules still apply.
Preserve a visible entry, family note or Plan task in place as content above
changes, without scrolling someone still reading the summary past it.

**Small screens and keyboard.** Keep the existing wide supporting column.
When it moves before the journal, collapse Team and Skill-load records to
native disclosures by default; keep coverage visible in their summaries.
Preserve expansion per history entry. At 320 CSS px with doubled text, stack
label, figure and qualification together; wrap long work groups and title
slots fully. Keep single-column call controls at least 44 CSS px high.
Apply the WCAG checks below to the second-call and family-only returns,
including visible focus with late counts, readable scope in spoken order
and no horizontal scroll.

## Plan · what was intended

Keep the Session header and team in place. Show every readable, evidenced
Action association in **Related Actions**, including Actions without a visible
Plan. Never imply a missing Plan from incomplete access. Only offer **Plan**
when at least one associated Plan is readable. Otherwise show Timeline alone,
without a disabled control, empty tab or creation prompt.

For one readable Plan, open its structure directly. For several, show **Plans
by Action** as separate paper panels, initially collapsed. Each names the
Action and Plan revision. Expand either or both independently. Following a
specific Action link may open that Action's Plan. Do not choose arbitrarily
or merge Plans. Distinguish an empty saved Plan (“No tasks in this revision”)
from no visible Plan. Keep Actions without Plans independently readable.

**Related Actions** shows each Action's title and goal as written, its state
and which of the three direct ties apply (recorded activity, saved the Plan,
current selection), then either a link to its Plan with the saved revision,
“No saved Plan” or “Plan unavailable”. An Action's title names its Plan, and a
saved Plan has no description of its own: the details a task offers on
expansion are the task's own saved outcome, context, acceptance criteria and
planned agent, roles and skills, shown only where saved.

Show the intended hierarchy, task names and dependencies in reading order.
Use **Open**, **Reported complete**, **Needs reconfirmation** and **Validity
unknown** with the permitted reason or report. The last report names its kind
(completion or reopening), the agent, the recorded time and the Plan revision
it was made against, beside the current revision. Where progress cannot be
derived, say “Progress isn’t available for this Plan” once and still show the
saved Plan. Never turn reported completion into verified success. A task link opens the exact related journal entry when
established; keep the event's historical revision even if the current Plan
differs. Show the recorded revision beside that relationship. A changed Plan
does not rewrite history. Switching back restores the whole Session rather
than limiting it to the selected Action.

## Recovery and continuity

| Condition | Response and way back |
| --- | --- |
| Loading or switching scope | Acknowledge the request immediately, announce the pending destination, prevent duplicates and allow leaving. Do not show the old team's data under a new heading. Abandoned requests cannot change the view, focus or return state. Apply title observations independently as in “Session titles and lookalikes”. |
| Confirmed empty | “No top-level Sessions to show” or “No recorded entries in this range.” Offer Refresh Sessions, another Session or an available range as applicable. Use only when coverage supports absence. |
| Partial / uncertain | Name the visible range and permitted gaps next to the relevant material. Offer continuation where available. Keep unknown distinct from failed, withheld and not yet expanded. |
| Read fails or target disappears | “Couldn’t open this entry.” Offer Retry and Back to the last permitted context. A missing original leaves an independently eligible excerpt labelled as such. Never imply an unavailable result failed. |
| Access changes | Withhold the affected view and safely return to eligible context. “History unavailable” is sufficient if no reason may be disclosed. Do not reveal hidden contributors, even indirectly. |
| Page or revision changes | “This view changed. Reload the current version.” Start a fresh read rather than splicing pages from different revisions. Do not jump the reader to newly arriving entries. |

On Back, restore the prior eligible selection, page, expanded groups, scroll
position and initiating control. Unless a more specific return rule applies,
on a changed destination focus the nearest
remaining heading and announce the change. A return link goes to the originating
item, not merely the top of the list. If opened without that context, offer a
safe route to Sessions. Recheck eligibility before redisplaying material.

## Input, accessibility and responsive checks

Target **WCAG 2.2 AA**. Check the rendered product, not just the study:

- **Structure (1.1.1, 1.3.1–2, 2.4.1, 2.4.6):** Skip to journal first;
  named Session navigation, main heading, view links, ordered events, team
  and related Actions. Use text beside decorative portraits. With styles
  removed, preserve event order, role attribution and task hierarchy.
- **Input (2.1.1–2, 2.4.3–4, 2.4.7, 2.4.11, 2.5.8):** Tab and Shift+Tab
  follow visible reading order. Enter follows links; Enter or Space operates
  native disclosures and buttons. Keep focus on an inline trigger, move it
  to the destination heading or linked event on navigation. No traps, hover-only
  actions or obscured outlines. Test at least 24 × 24 CSS px targets or a
  valid exception, with pointer and keyboard.
- **Meaning (1.4.1, 1.4.3, 1.4.11, 4.1.2–3):** Expose current view, selected
  team member and disclosure states by name and state. Announce asynchronous
  status without stealing focus. Test text and control contrast against the
  visual guide. Confirm failures, overlap and selection remain understandable
  without colour.
- **Reflow (1.4.4, 1.4.10, 1.4.12):** At roughly 1100 px move the team into
  a compact disclosure above the journal with matching reading order. At roughly
  760 px put the Session rail behind **Browse Sessions**, above the title.
  Open it on list entry; close it when opening a Session. Closing it
  after browsing without selection restores the prior reading anchor and
  focus when still available. Preserve inner choices across resizing. If
  focus is inside the rail when narrowing, keep it open; when widening
  removes a focused **Browse Sessions**, focus **Refresh Sessions**.
  At 320 CSS px, 200% text size and adjusted spacing, retain full names,
  working links and usable evidence. Wrap paths and reduce axis labels before
  sacrificing text. Stack directory cues, row cues and pager buttons,
  reduce indentation and grow rows vertically before clipping any text.
  No page-wide horizontal scrolling. Test long returns.

## Design decisions and evidence limits

A continuous journal preserves the sequence through concurrent investigations.
A lane-only control room made long findings hard to read; the optional strip
keeps its useful comparison. A literal office floor would add travel between
desks. Portraits and the roster preserve that personality without displacing
the evidence. A read-only Plan document, rather than a movable board, keeps
intention separate from observation. The existing history dashboard's native
disclosures inform expansion; its static output alone cannot demonstrate
browser navigation.

The website presents the shared EngineeringHistory account, not a separate
interpretation. Positive source eligibility, reliable attribution and exact
eligible dispatch values are capability dependencies, not assumptions about
native permissions. The neutral Session catalog
([ADR-004](../../architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md))
is the first implemented slice. It cannot by itself satisfy this experience:
it shows Session names only and says history is unavailable. If only metadata is readable, present
that limited scope honestly. For genuine installed checks, compare the visible
account with the corresponding permitted structured history and originals.
Neither a fictional example nor an entirely withheld history proves success.

The target depends on safe root classification, best-effort attribution,
family placement and return across pages, evidenced call timing and
consistent family tallies. ADR-007’s bounded read cannot establish full
discovery; summing ARS-020’s direct-child answers cannot meet BR-012.
Dispatch A permits only the read-only in-engine check of a persisted
`session_part` report and parent/fork evidence for the exact match. No
prompt or result text passes to Loom through it. OC-003 permits private
keyed fingerprints from slug and creation time for the stated roles only.
The exact call's reported-child fingerprint at finish is the sole receipt
exception. Never expose raw tracking inputs, key or fingerprint in the
interface, responses, browser state, logs or reports. No new raw retention,
native writes, report copy, prompt or result retention or wider admission.
Approval is not proof that the host can support these distinctions.

**Historical slices follow.** These describe earlier delivery boundaries,
not alternate targets. In particular the duplicate links, loaded-only team,
own-only summary and separate child records below are superseded as design.
Order, paging copy and focus below reflect “Reading the journal” for current
use; earlier reviews did not verify the newest-first amendment.

## Second slice: Session journal (M1; installed review passed; integrated locally, not activated)

[ADR-005](../../architecture/decisions/adr-005-live-witnessed-session-timeline.md)
§B releases a closed journal per Session and the page now shows it. It passed the
independent installed review E2E-001 (assessment `46c372b5`, candidate `4dd1c93`)
at 1280 px and at 320 px with doubled text, on real OpenCode 2.5.1 and Chromium
149, within the limits in the ADR's "Implementation status (§B)"; it is in the
local integration line and **not activated**. Its coverage and empty-journal
wording and its "this OpenCode instance" scope describe the journal as it was
installed; since the fourth slice the journal reads a Session's retained records
and keeps this wording only as the fallback (see "Fourth slice"). It replaces the first slice's
"History isn't available for this Session yet" panel for a Session that has a
journal. The first slice's list, paging, Back and Forward and narrow-width
behavior are otherwise unchanged.

- **Opening a Session** takes one request for that Session's journal. The page
  no longer asks the catalog to re-select it, so a Session that moved, was
  archived, renamed or deleted in OpenCode still shows what this instance
  recorded for it, as the user's occurrence rule requires.
- **The journal** lists entries by recorded time, newest first, under one heading
  per local date (a clock set-back shows by time and never splits a date).
  Entries that share one recorded time are kept together and marked **Relative
  order unknown**, also across a page. Each entry has
  the time Loom recorded it (never presented as when the work ran), the
  fixed kind (for example Tool started, Review lens loaded, Assessment) and the
  configured agent that did it, as plain text. Tool, skill and lens entries say
  "Observed by Loom"; claims, results, concerns, assessments, QA, completion
  reports, reopenings, questions and answers say "Reported by the agent, not
  independently checked", so a reported completion is never read as verified. The
  reader's time zone is named. A fixed note says the journal shows only activity
  this OpenCode instance recorded and could verify, and that earlier work, other
  instances and some later activity may be missing.
- **Family.** A Session shows its Parent Session and its Child Sessions as links
  named as under “Session titles and lookalikes”. Opening one is a new
  destination with its own journal and a named return. Returning puts focus
  on the link that opened it. A link states family only, never which assignment,
  prompt or result produced the child. Links appear only between Sessions this
  instance recorded, on the first page, only on the qualified OpenCode host, and
  only while the linked Session's own journal verifies (a link to a Session whose
  recorded rows changed is left out without a trace).
  A link may open a Session the list does not show; Back to Sessions still lands
  on the list.
- **Older activity.** **Show older activity** continues below the loaded
  entries. See “Reading the journal” for focus and recovery. If work was
  recorded into what has already been read (an owner's clock set back), the next
  page is not a shorter page: the view is "This view changed" and a fresh read
  shows the new work with its ties marked. Back, Forward and a named return bring
  back the whole range that was read, re-read and rechecked, with the invoking
  link focused; if the journal no longer verifies or no longer reaches that far
  (including all of an equal-time group that was split across pages), the view is
  "This view changed". The reading position comes back too, separately from focus:
  the entry that was at the top of the viewport returns to the same place, also at
  another width, and on an ordinary Back or Forward focus goes to the heading
  without moving it while the heading is on screen (when the restored place has
  scrolled it out of view, focus goes to an entry the reader can see instead; see
  "Visual fidelity correction"). On a named return focus goes to the invoking link, which is
  brought into view, and only on that genuine return: arriving from the list or by
  Forward, even after an earlier named return, is ordinary traversal.
- **States.** A Session with nothing verified says so and does not claim that
  nothing happened. When the journal cannot be shown the panel says "History isn't
  available for this Session right now" with the way back and no reason. A
  destination that cannot be read again on Back or Forward is "This view changed".
- **Keyboard and narrow widths.** Every control is a native link or button in
  reading order, with no positive tab stops; entries take programmatic focus only.
  Family links are at least 44 px tall. At 760 px and below entries stack in one
  column, long configured IDs wrap rather than truncate, and the Session rail
  stays behind Browse Sessions.
- **Still not built** when this slice was reviewed: Plan and Related Actions
  (built since; see "Third slice"), evidence disclosures, Dispatch
  prompt and Subagent return, assignments, the team panel and portraits, the
  overlap strip, working-directory grouping, child contributions shown inside the
  parent's journal, a return to an originating assignment, and several projects.
  The Session list's own scroll position is not restored (focus on its link
  reveals it). This slice has had no assistive-technology review or WCAG
  certification.

**What a reader can do now (once activated).** Open the local site, choose a
Session of the serving OpenCode instance, and read a dated, newest-first journal of
the activity that instance recorded and could verify for it: what kind of step it
was, when Loom recorded it, which configured agent did it, and whether Loom
observed it or the agent reported it, with equal recorded times marked as relative
order unknown. Follow a Parent or Child Session link and return by name; read on
50 entries at a time; leave and come back to the same place; and see plainly when
earlier work, other instances or some later activity may be missing or when a view
changed. The journal works for work with no Action.

**Next, and what triggers it.** Plan view (M2) is built locally on the Session to
Action associations and saved Plans that [ADR-006](../../architecture/decisions/adr-006-session-action-associations-and-plans.md)
releases (see "Third slice").
Evidence and assignment drill-down (M3): the source decision for the dispatch
prompt and subagent return is made. [The assignment evidence decision (ADR-008)](../../architecture/decisions/adr-008-assignment-prompt-launch-and-return-sources.md)
accepts "unavailable" until an eligible exact source exists (see "Assignment
evidence on the local site (ADR-008)" below). Both are detailed only from the M1
handback; neither is built, and acceptance on genuine planned and unplanned work
(M4) needs the user's authorization for live activation first.

## Third slice: Related Actions and Plan view (M2; installed review passed; not activated)

[ADR-006](../../architecture/decisions/adr-006-session-action-associations-and-plans.md)
releases, for a Session the catalog admitted, the Actions that Session is directly
tied to in Loom's own project Store and each Action's saved Plan, and the page
now shows them. The routes and projection passed their independent review at
`45907cd`. The page below is checked locally against the real listener, owner
module, projection and Store and in a real desktop Chrome. It passed the
independent controlled installed review E2E-002 (assessment `f0eddd16`, candidate
`8a19251`) on ordinary OpenCode 2.5.1 and Chromium 149 at 1280 px and at 320 px
with doubled text, with a scripted model provider and no live data, within the
limits in the ADR's "Implementation status". It is not activated.

- **Timeline is still the default.** Opening a Session shows the journal exactly
  as in the second slice. Nothing in it changes, and a Session whose Related
  Actions cannot be read still shows its journal.
- **Plan appears only when a Plan is readable.** The views **Timeline** and
  **Plan** are links under the Session header. When no associated Plan is
  readable, the Session shows Timeline alone: no disabled control, no empty tab.
  A Session without any Action shows no Related Actions either. When the read of
  Related Actions fails or is unavailable, a note says so and that this is not a
  statement that the Session has none; it never claims there are no Plans.
- **Related Actions** is one disclosure above both views, closed until opened.
  Its summary counts the Actions (and says when more are available, with **Show
  more Actions**). Each Action shows its title and goal as written, its state,
  the ties that apply and its Plan state, as described in "Plan · what was
  intended". The list is the Session's, not a filter: choosing a view never
  narrows the Timeline or the list.
- **Switching views is a destination.** Choosing Plan or Timeline adds a history
  entry for the same Session; Back and Forward move between them and re-read
  everything, so eligibility is checked again. The Timeline is not re-read when
  switching to it with the link, and returns to the entry that was at the top of
  the viewport. Back to a view puts focus on the link that left it; choosing a view by its
  link puts focus on that view's heading; arriving by Forward or from the list
  puts focus on the Session heading (Timeline) or the Plans heading (Plan).
  The task details the reader had expanded in each open Plan come back with the
  panels, for the same revision only: the Plan is read again, and a Plan that
  moved or cannot be read is the changed view with none of it shown. A child Session's
  views are the child's own, and its named Session return leaves
  all of them at once. Expanding a Plan or a task is not a destination.
- **Plans by Action.** One readable Plan opens directly under the heading “Plan”.
  Several are separate panels under “Plans by Action”, all closed, each naming
  its Action and the saved revision; the reader opens each independently and
  nothing is chosen, defaulted or merged. A Plan is read when its panel opens.
  Task names, planning details and text are shown as written and as inert text.
  An empty saved Plan says “No tasks in this revision”.
- **Reported, never verified.** Each task shows one of Open, Reported complete,
  Needs reconfirmation or Validity unknown, and under it the last report: who
  reported, when Loom recorded it (a report retained from an earlier process is
  not labelled as recorded by this instance; the Timeline keeps its own wording
  about this instance), and the Plan revision it was made against, with
  “Reported by the agent, not independently checked”. A Plan whose progress
  cannot be derived says so once and still shows its tasks.
- **A moved Plan is the changed view.** If a Plan's saved revision or its Action's
  title differs from what the list said, or a Plan entry's remembered revision
  differs on Back, the page shows “This view changed” and a fresh start instead
  of mixing revisions. A Plan that cannot be disclosed now is named in its own
  panel without saying it has no tasks, and the rest of the Session stays usable.
- **Keyboard and narrow widths.** Every control is a native link, button or
  disclosure in reading order with no positive tab stop. At 320 px with doubled
  text there is no horizontal scroll, the view links, disclosures and Plan buttons
  stay at least 44 px high and nested tasks keep a readable width. Forced colours keep the current view marked
  without colour alone.
- **Still not built when this slice was reviewed:** a link from a task to a journal
  entry (built since, see "Fourth slice"), report text, evidence disclosures
  (built since), Dispatch prompt and Subagent return, the team panel and
  portraits, the overlap strip, grouping by working directory, and several
  projects. The view links are not sticky: a reader deep in a long journal reaches
  them by scrolling or Shift+Tab. This slice has had no assistive-technology review
  or WCAG certification.

**What a reader can do now (once activated).** Open a Session, see the Actions
Loom's records tie to it with their goals and states, switch to Plan, open one or
several saved Plans as written with each task's reported status and last report,
go back to the Timeline with the whole journal and place intact, and see plainly
when something changed or cannot be read.

## Fourth slice: retained journal, entry evidence and task links (M3; installed review E2E-003 passed as a controlled run; integrated locally, not activated)

> **Team panel, skill counts.** The Team panel stays
> unbuilt. A backend exists for one part of it: [ARS-020](../../architecture/spec/ars-020-session-skill-load-statistics.md)
> returns, for the selected Session and each eligible direct child, how many tool calls
> and how many successful native skill loads Loom recorded, by skill, agent and the Action
> and task recorded on the receipt. The page must show ARS-020's fixed wording unchanged:
> a count is a record of a completed skill tool call, not proof the skill was applied;
> a child is the host's creation-time child, not proof which call started it; "Not
> counted" is never shown as 0; and children beyond what this site can read are not
> counted and their number is not shown. Dispatch counts, unique versus resumed
> dispatches, target agents, time per dispatch and most-edited files have no source
> (ADR-008) and stay out of the Team panel until a source is accepted. The page now shows the
> counts, as described under "Skill-load records in the supporting column" below; the Team panel
> itself (selecting an agent, portraits of a team) is still not built.

[ADR-007](../../architecture/decisions/adr-007-retained-session-journal-and-entry-evidence.md)
reads, for a Session the catalog admitted, the Session's own retained records in
Loom's project Store, and the page now shows them. This slice changes what the
second and third slices said about the journal; everything else in them stands.
It has had local page tests over the real listener, owner and Store, and a smoke in
a real Chrome at 1280 px, at 320 CSS px, and at 320 CSS px with every font size of
the page's stylesheet doubled (text size only, layout width unchanged). It has not
had a genuine-work acceptance (M4), an assistive-technology review or WCAG
certification. The independent controlled installed review E2E-003 (assessment
`8b81450e`, candidate `92e702e`) passed at 1280 px and at 320 CSS px with doubled
text, on real OpenCode 2.5.1 and Chromium 149, with the model provider alone
substituted and no live data; the work was produced in one server process and read
after restart in another. The slice is integrated into the local line and **not
activated**.

- **The list.** A Session's journal now reaches back past this OpenCode process.
  Each entry still says when Loom recorded it, which configured agent acted, and
  whether Loom observed the step or the agent reported it. A tool call adds the
  tool and "Host status: completed" or "Host status: error"; a skill load or
  review lens adds which one; an agent's record adds its verdict (as the agent's
  own) and the first 200 characters of its text, marked as an excerpt when cut.
  An answer to a multi-choice question never shows an excerpt.
- **Entry details.** Every entry has one **Entry details** button, a native
  disclosure: it keeps focus, adds no history entry and shows Loom's own record in
  place, labelled "Loom's record of this step (some stored fields are not shown)".
  Authored text is shown whole, exactly as recorded, and is never an original.
  Tool inputs, results and error text, skill text and every fingerprint are not
  shown; the detail says that Loom kept only a fingerprint and not the content. A
  reported completion is called the agent's own report, never verification, and a
  call's host status is called the host's status for the call, never the task's
  success.
- **Links.** A detail links only along relations Loom validated when it wrote the
  record: a record to the observations it cites in the same Session ("Only cited
  records from this Session are linked here."), an answer to its question, a
  tool finish to its start and back. Following one is a destination with a named
  return ("Back to the QA entry", or the cross-Session answer return above).
  The target opens focused and expanded, reached by reading
  the journal from its first page for as long as it holds fewer than its bound of
  100,000 facts, however short the pages. The return, Back and Forward read
  everything again and bring back the reading position, the focus on the invoking
  link and every entry that was open, however many; Forward to a destination a
  link led to keeps the reader's place and puts focus on the target when the place
  shows it, otherwise on an entry that is on screen, never on a heading that has
  scrolled away. A target that is no longer there is "This view changed".
- **Redisplay is a fresh read.** Choosing Timeline from Plan, like Back and Forward,
  reads the journal again as far as the reader had read it, and the entries they had
  opened, before showing the view; entries beyond the first few are read just
  after it is shown (see "Entry details"). An answer whose question has become
  restricted since is withheld on redisplay, and a row that is gone is "This view
  changed". A failed read names itself and leaves the reader on the Plan.
- **The Timeline keeps its own place.** Where the reader was reading the Timeline
  stays with that Timeline when they go to the Plan, follow a task's report and come
  back with the browser's Back; choosing Timeline again returns to the same entry,
  however deep, read again. Focus then goes to an entry that is on screen, not to the
  Timeline heading when the reading place has left it behind, and the place is not
  moved. The heading is focused when it is on screen.
- **Plan.** A task's last report is a link to the exact entry that decided the
  task's status, in the reporting Session's journal, with the report's own agent,
  time and Plan revision as its text, and the named return "Back to the Plan".
  There is no link where the owner could not establish one, and no placeholder.
- **A Session that has left this site's scope** (moved or deleted) shows only what
  this OpenCode instance itself recorded for it: kind, time and agent, no entry
  details, and the fixed line "Showing only what this OpenCode instance itself
  recorded for this Session." It never says why. Whether a Session is still in
  scope is decided again on every read, so a Session that moved after the page
  first showed it takes this form on the next read; if this instance witnessed
  nothing for it, there is no fallback and the page says "History isn't available
  for this Session right now". A page read from the other scope is "This view
  changed".
- **Notes.** The coverage note is the one fixed text of ADR-007 section 5, with
  ADR-008's passage ("Dispatch prompt unavailable. Return unavailable. This site
  does not show which call sent work to a child Session.") verbatim, identical for
  every Session. A Session with no record Loom can show says "Loom has no records
  it can show for this Session" and never that nothing happened.
- **Text and widths.** Every recorded or authored value is set as text only, in an
  isolated block that wraps at any character, so markup, `javascript:` text and
  direction controls stay text and the page does not scroll sideways at 320 px.
  Controls are native buttons and links in reading order, with no positive tab
  stops. Up to 2,000 entries can stay open at once, because each is remembered by
  its handle in the history entry; the 2,001st is not opened and the page says
  why. Coming back reads the opened entries again a few at a time: the one that
  holds the invoking link and the ones nearest the reading place (at most 24) are
  read before the view is shown, and the rest are shown opened, saying "Loading
  entry…", and fill in afterwards, four at a time. So some details can appear after
  the view is shown, and the reading place is kept by the browser's own scroll
  anchoring while they do. This is local test and smoke behavior, not installed proof.
- **Still not built:** a link along a citation to another Session's record
  (ADR-007 "Cross-Session citations"), a tool's input or result, the dispatch
  prompt and subagent return (ADR-008), the team panel and portraits (a list of
  the agents in the loaded entries, with portraits, is built since; see "Visual
  fidelity correction"), the overlap strip, grouping by working directory, and
  several projects.

## Visual fidelity correction: journal, supporting column and coverage (built locally; not activated)

The fourth slice's page read as a coverage paragraph followed by a column of
bordered buttons. The approved study (`DESIGN.md`, `docs/design/prototypes/loom-ltd.html`)
is an editorial journal with portraits and a thread, and a separate supporting
column. This correction restores that composition on the same data. It changes
no route, wire shape, eligibility rule, order, source or permission; the
behavior above (stale rereads, the fixed ADR-007 section 5 note with ADR-008's
passage, Plan switching, reading position, focus, history) is as described there.
The one state it adds, whether **Coverage and limitations** is open, follows the
rule given under "Coverage" below, not a blanket rule.

- **Layout.** Under the Session heading and its visible scope line (the same
  words as the rail's, "First milestone: finding a Session versus reading its
  history" above: "Which Sessions you can find does not depend on which project
  started first. Which histories you can read here may differ.")
  the reading column holds the journal and a 254 px supporting column sits at its
  right from about 1100 px. Below that width the supporting column becomes a compact
  row above the journal, first in reading order, as the "Reflow" checks require.
  Before the skill-load records below, a Session with nothing to put in it had no
  supporting column and the journal took the width; now an opened Session always has
  the records disclosure, which says what it could not count. The view links keep their thick underline for the current view
  and still appear only when a Plan is readable.
- **Entries.** Time, portrait and text share one row, with the fine vertical
  thread as a reading guide only, newest at the top. Each entry reads
  actor, then kind, then a
  headline where Loom knows a subject (tool, skill, review lens, or a verdict, always
  "as reported by the agent"), then the agent's own excerpt, then the fixed
  qualification ("Observed by Loom" or "Reported by the agent, not independently
  checked") and "Relative order unknown" where it applies. An agent's own text is
  never promoted to a headline, and no headline is written for an entry that has no
  such subject. For retained calls use the separate phase disclosures in
  “Compact retained calls”. Otherwise **Entry details** is one compact text disclosure per entry with the
  same native button behavior as before (it keeps focus, adds no history entry).
  A concern the agent reported, a verdict of fail it reported and a call the host
  says ended in error are set apart with the concern treatment and say so in text;
  nothing is tinted as a success.
- **Agents in loaded entries.** The supporting column lists only the agents the
  loaded entries name, in order of first appearance, with how many loaded entries
  name each; it grows when older activity is loaded. A portrait is drawn only for a
  configured name that is exactly General, Coder, Reviewer, Debugger or Researcher
  (the study's five). Anyone else, and the fixed label "Agent", gets a neutral
  monogram. Both are decorative: the name is always written beside them, and the
  column says a portrait is not proof of a role or authority. It shows no title,
  working directory, goal, role, overlap, assignment or success, because the page
  has none of them.
- **Related Actions.** The disclosure moved into the supporting column unchanged:
  closed until opened, with the same counts, ties, Plan links and notes.
- **Coverage.** A concise visible line ("Loom's own records, newest first. Times are
  when Loom recorded each entry, not when the work ran. The records can be
  incomplete.") is followed directly by a native **Coverage and limitations**
  disclosure, closed until opened. It holds the one fixed ADR-007 section 5 note,
  ADR-008's passage included and unchanged, and the reading note about the time
  zone, tied entries and observed versus reported entries. It belongs to its
  history entry, as Related Actions does: a Session opened fresh (from the list, a
  family link, an entry or task link) starts closed, and browser Back, Forward and a
  view switch by link bring back whether that entry had it open, before the reading
  position is restored, because an open note moves the journal below it. The instance-only
  warning and, for a Session out of scope, its fixed qualification stay visible
  outside the disclosure.
- **Focus after an ordinary Back or Forward.** The saved reading place is restored
  and focus never moves it. Focus goes to the Session heading (the Plans heading in
  the Plan view) when that heading is on screen, which is always so at the top.
  When the restored place is deep and the heading is entirely above the viewport,
  focus goes to the journal entry at that place that is on screen (in the Plan view,
  the first Plan button or "Task details" control that is, else the first task:
  each task takes programmatic focus, so its ring paints on screen even when no task
  has details), then to a heading that is on screen, and only last to the main
  region. A Plan place is kept as the task at the top of the viewport, not as a
  pixel count, so a change above it (the narrow Sessions list collapsing when the
  Plan is shown again) does not move the reader to another task. A named return, a link to an entry and the browser's Back
  from a child Session are unchanged: they focus the invoking link or the target.
- **Evidence for this correction.** Page tests over the real listener, owner and
  Store, and a comparison in Chromium 149 against the published page and the
  approved study, at 960 px and 720 px (about half of a 1920 px and a 1440 px screen), at 1280 px and
  at 320 CSS px with every font size of the stylesheet doubled, all on fixture
  content only. The comparison also covered keyboard operation of both disclosures,
  the reading position after Back and Forward, horizontal overflow, computed text
  contrast and target size. It is not an installed review, an assistive-technology
  review or WCAG certification.
- **Still not built.** Selecting an agent to see its Skills loaded, Tools used and a
  first entry; the overlap strip; working-directory grouping; Session date and
  intent; the "Jump to return" and child-assignment links of the study. Building any
  of them needs data the page does not have.

## Skill-load records in the supporting column (built locally; not activated)

The operator's priority is usefulness: the main Session is the hub, and the reader
should see how many skill loads Loom recorded for it and for the Sessions it
created. This increment shows the answer of [ARS-020](../../architecture/spec/ars-020-session-skill-load-statistics.md)
in the supporting column. It adds no route beyond ARS-020's, no capture, no schema,
no configuration and no new design language: the disclosure, list and "not counted"
treatments are the supporting column's existing ones.

- **Where.** A native **Skill-load records** disclosure after Related Actions. Beside
  the journal it is open on arrival. Above the journal (below about 1100 px) it is
  closed on arrival, so the journal stays first, and its summary always says what is
  in it: the headline ("9 loads in this Session · 4 child Sessions", "not counted"),
  "reading", or why nothing is shown ("not available", "couldn't be read", "unexpected
  answer"). One polite live status, always rendered and outside the disclosure, says
  the same when a read starts and when it ends, so a read that finishes while the
  disclosure is closed is still announced; the status line inside the disclosure is
  not live, so nothing is announced twice. Whether it is open belongs to its history entry, as Coverage and
  limitations and Related Actions do: a fresh arrival takes the default above, and
  Back, Forward and a view switch bring back what that entry had.
- **Hierarchy.** The selected Session, with its eligible direct child Sessions
  nested beneath it in the host's order. A child's name links to its own journal and
  has an identity of its own, apart from the Child Sessions link for the same child.
  Coming back (the named return or the browser's Back) puts focus on the control that
  was used, once the records are read again. Until then focus rests on a control the
  reader can see: the Session heading, or an entry when the restored reading place has
  scrolled the heading out of view, and the place does not move for it. The wait ends,
  and focus stays where it is, if the reader moves focus, scrolls (wheel, touch, a key
  or a pointer or scrollbar press) or navigates meanwhile; the page's own scrolling is
  not the reader's. If that link is no longer in the answer, or the reader had closed the
  disclosure, focus goes to the disclosure's summary, the panel they came from. That
  is the host's creation-time family. It is not a statement of which call started the
  child, and the page shows no dispatch, target agent, duration or file edit.
- **What each Session shows.** Skill loads recorded; tool calls recorded (any tool);
  skill tool calls completed and ended in error. Then three separate breakdowns:
  loads **by skill** and **by agent**, each a sum of the groups below it and ordered
  by count, and loads **by work**, one row per recorded group with its work, skill,
  agent, count and what Loom's check of the installed skill text found. Rows are never
  merged. Identical shown work can be different Actions or tasks, and "No work shown"
  does not mean no work was selected; the page says so beside the work sentence.
- **Zero, not counted, uncounted.** "Skill loads recorded: 0" means Loom recorded tool
  calls and no load. "Not counted: Loom recorded no tool calls for this Session" means
  nothing was recorded, and shows no number. A child the answer marks as not counted
  shows "Not counted" with the reason (the answer reached the most records Loom adds
  up at once) and no number. An unqualified host says it cannot read child Sessions
  and that this is not a statement that there are none.
- **No total.** The page adds no number across Sessions. Children this site cannot
  read, beyond 50 or over the answer's budget are missing, and a child's own children
  are never in it, so a sum would read as a total it is not.
- **Fixed words.** ARS-020's sentences are visible and unchanged: a count is Loom's
  record of completed native skill tool calls that returned skill text and is not
  proof the skill was applied; work is the Action and task selected when the call
  started; a child is the host's creation-time child and not proof which call started
  it; children that cannot be read, beyond 50, and a child's own children are not
  included and their number is not shown.
- **Freshness.** The records are read when a Session is entered and read again on every
  Back, Forward, view switch back to Timeline or named return. The panel says when
  this page read them and that they do not update while the page is open. While a read
  is outstanding the panel says it is reading and shows no earlier numbers. Leaving the
  Session view for the Sessions list ends the records' work: the panel and its live
  status are emptied at once. After leaving by any route, a late answer cannot
  populate the records, summary or live status, or restore focus. Its accepted
  title observations still follow “Session titles and lookalikes”.
  An answer the page does not accept
  (any field outside the closed set, a sum that does not add up, a null where a count
  was recorded, a counted child after an uncounted one) is one plain status with no
  numbers; it is not the changed view and the journal stays usable. Unavailable and
  unreachable are the same, each with its own words.
- **Focus and reading place.** Reading, success and failure never move focus; the only
  focus the records give is the return to a child's link described under "Hierarchy".
  The records arrive after the Session is shown. When the reader has scrolled, the entry at the top of the
  window stays where it was when the records change the height above it. Only an entry
  or task the reader can see is held. A reader still above every entry and task, waiting
  at the summary, is not moved, so the first figures stay in view. Since the
  own-figures summary below, that hold covers the Plan task as well as the Timeline
  entry, with or without the engine's own scroll anchoring; at e8e28e9 it covered the
  Timeline only.
- **Own-figures summary (staged; built locally, not activated).** Below the Session
  heading and scope, above the family links, the views, the journal and the supporting
  column, in both views, a compact **Recorded activity** shows only the selected
  Session's own four measures from the same answer as the records below: skill loads
  recorded, tool calls recorded (any tool), and skill tool calls completed and ended in
  error, with the time read. It has no descendant figure, subtotal or total, and says that
  Sessions below it are not included; the records still list the direct child Sessions.
  States: reading; the figures; **0** skill loads (finished tool calls were recorded and no
  successful skill load; skill tool calls may still have run); **Not counted** with no
  number (Loom recorded no finished tool call for the Session); **Recorded activity
  unavailable**, **Couldn't read recorded activity** and **Unexpected answer**, each with
  no number. The selected Session is never "not counted" for the counting limit: that
  answer is child-only, and a Session Loom cannot read as eligible or within its reading
  limit is unavailable. The summary is plain text; the records' one polite status is the
  only announcement. The separate descendant column, subtotal and coverage wording of the
  family amendment are not built here.
- **Evidence.** Page tests over the real listener, owner, statistics projection and
  Store, with targeted breakages each caught; and runs of the real page in Chromium on
  fixture content only, at 1280 px, at 320 CSS px and at 320 CSS px with every font
  size of the stylesheet doubled, covering the states above, keyboard operation (Tab to
  a child link, Enter, the named return and the browser's Back, with the focus
  outline), a deep return with the records held (focus on a visible entry, the place
  unmoved, the exact link after an unchanged read, and no pull back after a wheel, a
  PageDown, a scrollbar drag, a press, a Tab or a navigation), target size, computed
  text contrast, horizontal overflow, late and stale answers, the reading place of a
  Timeline with a late answer (with and without Chromium's own scroll anchoring), a
  60-task Plan read with a late answer (at e8e28e9: held by the engine's anchoring only;
  without it the task moved; historical, not the current behavior), and the accessibility tree of the closed panel at 320 CSS px with doubled
  text (the live status is a polite status outside the disclosure, not ignored, and its
  text follows the pending, success and failure states while focus stays put). It is
  fixture evidence: not an installed-host proof, a test with a screen reader or other
  assistive technology, or WCAG certification. The own-figures summary was checked the
  same way in Chromium on fixture content at 1280 px and at 320x800 CSS px with doubled
  text, with scroll anchoring off and on: late answers keep a visible Timeline entry or
  Plan task in place, and a reader still above every entry and task, with the summary
  pending, is not moved. A correction followed an independent finding of exactly that
  shallow case; it is the same fixture evidence, not an installed-host proof.
- **Still not built.** Dispatch counts, unique versus resumed dispatches, dispatches by
  agent, time per dispatch, file edits and most-edited files (no source, ADR-008, or no
  accepted capture), and selecting an agent in the supporting column.

## Assignment evidence on the local site (ADR-008)

[The assignment evidence decision (ADR-008)](../../architecture/decisions/adr-008-assignment-prompt-launch-and-return-sources.md)
accepts one static disposition for the **Assignments** passage above: on the
local site, no Session shows a **Dispatch prompt**, a **Subagent return** or an
immediate launch receipt, and no entry claims which call sent work to a child.
The reason is source eligibility, not design preference. The exact values exist
only in native originals that the site may not read, a stored prompt is not the
instructions the child worked from, and the hook value Loom sees is not
established as the receipt OpenCode recorded for the transcript's call. Family
links (the Parent and Child Session links above) stay the only child navigation
and state family only.

What this changes in the design above:

- The separate **Dispatch prompt** and **Subagent return** disclosures, the
  "Link to a later return" and the launch-receipt label stay the intended
  design. They are not built, and the local site is not to show them until a
  future decision supplies an eligible exact source and the user approves what
  that display reveals.
- No entry gets an assignment label, control or placeholder. A label would
  reveal which entries are dispatches.
- The coverage note carries one fixed passage, identical for every Session:
  "Dispatch prompt unavailable. Return unavailable. This site does not show
  which call sent work to a child Session."

**State of that passage.** The page (see the fourth slice) carries it verbatim,
identical for every Session; local page tests show that, and the controlled
installed review E2E-003 saw it in every Session it exercised. It is integrated
into the local line and not activated.

**Still unmet.** BR-010's "follow a native assignment into child evidence" and
"inspect an original and return", and the assignment-to-child drill-down in M4
as written, remain unmet. Whether M4's acceptance meaning changes is for the
requirement owner and the user; this decision does not waive it.

## First installed slice (implemented; installed browser review passed for this slice)

The local site as that review saw it delivered only the neutral Session list of the
OpenCode instance that serves it ([ADR-004](../../architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md)),
in this reference's masthead, rail and reading-pane structure. An independent
installed-browser review passed this slice at `bf51efc`: keyboard list and
Session navigation, Back and Forward with focus return, 1280 px and 320 px with
200% text, and catalog outage and restart recovery. That is not assistive-technology
or WCAG certification, and it does not cover the Timeline, Plan or evidence
views, other instances or directory grouping, none of which is built. That
review is carried by the list, paging and navigation behavior only: the second
slice above changes what opening a Session shows. The first slice delivered:

- One **Current project** entry and one **Unknown working directory** group,
  with the scope note “Sessions from the OpenCode instance serving this page;
  other open instances aren’t included.” The page serves only that one
  instance's Sessions. Sessions are “Session N”, numbered in the order the page
  first saw them.
  Nothing says which Session is which; no title, date, path, archive or
  parent marker is shown.
- Selecting a Session shows its header, the scope note and “History isn’t
  available for this Session yet”. There is no Timeline, Plan, team or evidence.
- **More Sessions** and **Previous Sessions** page through the list with a
  partial-coverage note. A page can follow sparse native pages to a fixed
  bound and then says it stopped, rather than calling the project empty.
- Back, **Back to Sessions** and browser Back or Forward restore the list with
  focus on the Session that was opened, by reading the page again. At narrow
  widths the list is reopened first, so that link is visible. **Back to
  Sessions** always lands on the list: if the reader moved between Sessions
  through the rail, it adds the list as a new destination and the browser's
  Back and Forward keep their ordinary order. Scroll position is not restored
  by the page.
- Not built: project choice among several instances, directory grouping,
  Timeline, Plan, evidence, team, the overlap strip and every portrait.

## Derived from

- [Session lifetimes and historical uncertainty (BR-013)](../../requirements/requirements/learning-retrospectives/br-013-separate-session-generations.md).
  Operator adjustment `b5ac80ef-1972-43f0-b3fd-b43269626bf3` supersedes
  absolute Identity B and narrowly amends Dispatch A under the
  [private fingerprint exception](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md) (section "Private Session fingerprint exception").
  Family A remains as accepted in `9d6784a9`. The earlier order preference
  (`2e97ff52`) yields to the disclosure limit (ADR-013 §9 at `4a51f9e`).

- [Consolidated Session statistics (BR-012)](../../requirements/requirements/learning-retrospectives/br-012-session-statistics-by-scope.md) and the 18 December 2026 operator correction after `168b104d` to BR-010.

- [Layered engineering history (BR-010)](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md) and [local website startup (BR-011)](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md)
- [Dispatch provenance (OC-001)](../../requirements/obligation-contracts/learning-retrospectives/oc-001-host-observation-and-dispatch-provenance.md) and [source access (OC-003)](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md)
- Operator direction, 15 December 2026: all participating Sessions grouped by
  working directory; automatic eligible history in the local browser rather
  than manual sharing; no primary chat. The later audience and presentation
  decisions narrow the broad reference to conversations in BR-010. They do
  not change native access or authorize a new source. The operator then
  withdrew pairing as a requirement (`a47d738d`).

## References

- [Understand family activity (US-011)](../user-stories/us-011-understand-family-activity.md) · [Check subtotals after repeated dispatch (SC-012)](../scenarios/sc-012-check-family-activity.md)

- Approved visual language: `DESIGN.md` at the repository root (outside the indexed documentation)
- [Find a Session (US-008)](../user-stories/us-008-find-session.md) · [Unplanned work and sparse pages (SC-008)](../scenarios/sc-008-find-unplanned-session.md)
- [Follow an assignment (US-009)](../user-stories/us-009-follow-assignment.md) · [Concurrent work and evidence (SC-009)](../scenarios/sc-009-inspect-parallel-assignments.md)
- [Compare Plans (US-010)](../user-stories/us-010-compare-action-plans.md) · [Switch Actions (SC-010)](../scenarios/sc-010-switch-action-plans.md)
- [Access changes and restart (SC-011)](../scenarios/sc-011-recover-journal-access.md)
- [Local Session discovery boundaries (ARD-021)](../../architecture/design/ard-021-paired-local-session-discovery.md) and [ADR-004](../../architecture/decisions/adr-004-local-host-session-catalog-without-pairing.md) — proposed boundaries and the neutral catalog slice, not a permission grant.
- [Assignment prompt, launch receipt and return unavailable on the local site (ADR-008)](../../architecture/decisions/adr-008-assignment-prompt-launch-and-return-sources.md) — static disposition; the fixed coverage passage is on the page from the fourth slice.
- [Retained Session journal and entry evidence (ADR-007)](../../architecture/decisions/adr-007-retained-session-journal-and-entry-evidence.md) — what the fourth slice shows and why.
- [Witnessed Session timeline and its §B release contract (ADR-005)](../../architecture/decisions/adr-005-live-witnessed-session-timeline.md) — what the journal may show and why.
- [Session–Action associations and Plans by Action (ADR-006)](../../architecture/decisions/adr-006-session-action-associations-and-plans.md) — what Related Actions and the Plan view may show and why.
- [Progressive navigation (QS-006)](../../requirements/quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md) — separate qualification, not established by the design.
