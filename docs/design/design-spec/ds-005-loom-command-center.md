---
type: Design Specification
title: "DS-005 — Loom Command Center"
description: "Find OpenCode sessions across projects, inspect dispatches and calls, and follow evidence across a historical work ledger."
tags: [loom, design, dashboard, sessions, evidence]
timestamp: 2026-12-23T00:00:00Z
---

# DS-005 — Loom Command Center

[All sessions](../../../README.md#all-sessions) implements cross-project discovery, single-session history and the three investigation views below. The [project journal](ds-004-loom-ltd-journal.md) remains at `/journal`. The [interactive study](../prototypes/loom-command-center.html) uses fictional data. Its zoom controls, exports and evidence graph are design proposals.

## Investigation views in Loom

1. Select the session where the investigation starts. **Timeline** lists its records. **Family** shows the selected session and descendants with retained activity. It separates skill and lens loads from assessment and QA verdicts. The coverage line names how many sessions contributed.
2. Select an agent in **Family** or open **Dispatches**. Compare attempt count, confirmed deliveries, resumes and outcomes. Each page places its intervals on one UTC axis. Times are also available as text. Filter by date to jump back weeks. Open the caller's evidence or the linked child. **Back to report** restores the selection.
3. In **Initiatives**, select the Action and, optionally, a historical plan revision and node. The ledger can include contributors from outside this session family. Wave selection includes its Tasks in that revision. The operator can inspect an unversioned record without guessing a revision.
4. Use **Refresh report** to pick up later work. The three views share one report. The [read contract](../../architecture/spec/ars-025-family-dashboard-projection-and-wire.md#cross-project-history) describes coverage, timing and missing evidence.

An operator should be able to answer “Which test failed, what changed, and did the same child retry?” without reading an entire conversation. They should also find work by session, project or Task without knowing which OpenCode process recorded it.

## Try the investigation in the fictional study

1. In **Cross-project messaging**, select the failed Tester bar. It ran for seven minutes. Open **Cross-project test failed**. Follow its cited tool error or the later correction and passing QA retest. The original failure stays visible.
2. Open **All sessions**, search for Tester and select the child. Both dispatches belong to it. Open its ledger and switch between that child, the root alone and the whole family.
3. Choose **Work ledger → Session communication → Plan v3 → W2**. The Wave contains 332 records across two Tasks. Selecting T03 narrows it to 214. Ten records in the initiative have no established revision. Inspect them separately.
4. In **Evidence**, choose QA. Two verdicts appear. The three QA checklist loads belong under **Load receipts**. In **Review capture gaps**, missing finishes have no invented duration.

## One place to find sessions

Make **All sessions** a first-class index. Recent timelines are shortcuts. A new installation opens the index. A returning operator can reopen the last readable view. The study opens a populated example to exercise the investigation immediately.

The [current catalog](../../../src/session-roots-catalog.ts) lists eligible roots across projects. Child discovery depends on navigating through the parent. The [foreign history decision](../../../src/foreign-history.ts) can withhold records for a listed session when its project did not win the listener. Broadening the list alone cannot solve the second problem.

**Separate discovery from reading.** Use two independent inventories and show their union. The process holding the loopback port serves the UI. Its current directory does not choose the inventory or dictate the project reader.

| Operator sees | Source evidence | What opens |
| --- | --- | --- |
| Linked | A verified native lifetime and an associated, authorized Loom source | Session metadata, family links, eligible timeline and work records |
| OpenCode only | Native session found, no verified Loom match after checking the available sources | Native summary and any permitted native trace. Leave Loom totals unknown. |
| Loom only | A readable local store has retained history with no verified native match | Store-scoped records, including work after native deletion where retention policy permits it. No invented native identity. |
| Unavailable | A known session or store could not be checked | Keep the discoverable row, reason and next available action. Suppress dependent figures. |
| Partial | Some pages, sources or pairings are missing | Name what was read, show qualified subtotals where supported and offer continuation. Never label a partial ledger complete. |

### OpenCode inventory

Start with the [native session list](https://opencode.ai/docs/build/api#session) for the connected profile. Omit project, directory, subpath, archive and parent filters. Passing `parentID: null` asks specifically for roots. Follow the provider’s opaque cursor to exhaustion, including through pages with no visible matches. Reset pagination when filters change. Use bounded pages, allow cancellation, and state when enumeration stopped early. The [branch investigation](../../architecture/design/ard-022-cross-project-session-discovery.md#2-root-catalog-opencodes-global-list) identifies the in-process equivalent.

Give children searchable rows with a parent link, even if the parent sits on a different page. Keep an unknown parent distinct from a root. Never group by title. Equal names, moved sessions, reused IDs and distinct OpenCode profiles must stay distinguishable. Archive state is independent of execution outcome. Scope “all” to the connected profile and explicitly available Loom stores. Display the scope and source failures. A missing placement capability must not erase independently authorized Loom history.

### Loom inventory and ownership

**Proposed change to the ownership model.** Retain the local endpoint. Let each project’s existing reader supply its own bounded results. A plugin instance registers its store and reader automatically with the local catalog, regardless of who owns the port. If an instance exits, a read-only adapter may reopen the known store only when it can reproduce the same checks. Verify store identity on open. Use a source generation for restart, relocation and replacement. Keep copied or ambiguous stores separate.

The catalog needs source locators and paging information, not another copy of the ledger. Existing installations can offer an explicit local inventory of recognized stores under Loom’s state root. Validate each independently. Skip inaccessible or unrecognized files with a coverage notice. Never search files for a coincident session ID and attach the matches to a native session. Store inventory for an operator is a new, separately authorized read surface. It must not silently broaden what an agent, a different local client or the current unpaired listener can read.

[ARD-022 decision 6](../../architecture/design/ard-022-cross-project-session-discovery.md#6-reading-beyond-milestone-1-what-provenance-exists-and-the-options) explains why older rows cannot prove their host database. Reuse its proposed atomic origin stamps for future rows and additionally qualify the native lifetime. A store registration locates data. The evidence on a row decides whether it can be joined. Keep unverified legacy material accessible through its own authorized store reader, without claiming a native match. If a match is ambiguous, offer the separate sources and withhold joined totals. This keeps the exact-ledger guarantee without making legacy work disappear. No retroactive stamping.

**First feasibility test.** Run projects A and B in independent processes, with B in another directory. Reverse launch order, stop B, then restart each. The catalog should keep identical eligible membership and every supported history should return the same source identities. Exercise an inactive store, a moved session, duplicate titles, a missing parent, a restored store and a child beyond page one. Report unsupported reads individually. Test against the installed OpenCode version before treating the experimental API as stable.

## The operator workspace

Use a compact, high-contrast desktop layout. Keep a collapsible session rail and give the shared time axis the available width. Move supporting material into an inspector opened from any row. Preserve filters, position and selection on return. Keep the table as the keyboard-accessible equivalent of the chart. At narrow widths, collapse the rail, keep agent names visible and allow horizontal timeline scrolling. Status always has text.

| View | Main operation |
| --- | --- |
| Timeline | Compare concurrent dispatches on one clock. Zoom, switch to wall time, isolate issues or expand one invocation into calls and records. The chronological event log is independently filterable. |
| Agents | List each dispatch with its target, new or resumed mode, status and duration. Link previous and next attempts for the same child. |
| Tool calls | Sort by observed duration and isolate failed calls. Inspect the paired start and finish, timing basis and records citing them. |
| Loads | List successful skill, Assessment and QA receipts with the producer, skill and event time. Show repeated loads and distinct skill IDs separately. |
| Records | Find authored claims, concerns, questions, replies, results and review verdicts. Follow citations in either direction. |
| Work ledger | Read one initiative, Plan revision, Wave, Task or session. Search within the selected scope. Preserve sequence and page through original records. |
| Evidence | Search permitted records across stores before paging. Filter by project, author, kind or failures. Return to the source timeline or work scope. |

Use the existing [retained journal](../../../src/retained-journal.ts), [paired call projection](../../../src/retained-timeline.ts), [family statistics](../../../src/consolidated-statistics.ts) and [dashboard routes](../../../src/dashboard-routes.ts). Compute totals from eligible facts, independent of loaded pages. A family overlay keeps each contributing session identifiable. When family coverage fails, retain a clearly labelled session-only answer. Distinguish zero, unknown and unavailable.

### What the numbers mean

- Count confirmed dispatch inputs once per invocation. A resume is a subset. Count distinct child lifetimes once each. Show unconfirmed attempts separately. A requested agent name, nearby timestamp or family relationship cannot identify the recipient.
- Extend [owned dispatch bindings](../../../src/engineering-dispatch.ts) where the [plugin](../../../src/plugin.ts) already knows reuse and validates the terminal input. Retain confirmed reuse, start, end, outcome and reason against that invocation. Keep failed, interrupted, explicitly aborted and unconfirmed separate. A cancelled caller alone cannot prove the child stopped. Settlement does not establish task success.
- Use elapsed wall time for the session and each dispatch. Keep parent wait and verified child busy time separate. Parallel durations overlap. Do not add them to get session length.
- Label observed tool starts and finished calls separately. The study counts starts. The branch’s existing summary counts finishes. Pair using the explicit start reference. Prefer measured duration. Otherwise label the difference between trustworthy recording times as an estimate. A missing, ambiguous or reversed pair has no duration. Ordinary hooks omit Loom tools. Keep native and Loom-specific coverage visible and deduplicate only proven matches.
- Count review companion loads by lens, separately from authored verdicts. A returned skill is evidence of a load only. Preserve who reported an outcome, its scope and contrary evidence.

### Ledger completeness

In this study an **initiative** is one Loom Action. An Objective remains a separate authored grouping. A session may touch multiple Actions or none. Use the recorded work reference and the [historical tree](../../../src/engineering-history.ts), including optional Phases and Subtasks. Collect direct activity and descendants once per store and record. A direct node filter alone misses child Tasks. Never reassign records to the current Plan. Keep ambiguous, unversioned and unassigned work discoverable.

Use the [complete thread semantics](../../user-docs/tools.md#query-views-and-complete-history) for direct relations and split records. Pin each store’s read boundary and relationship version for paged lists. Continue all parts and cursors. A changed boundary requires a fresh read. Across stores, preserve local sequences and label time ordering as approximate. Keep unavailable referenced evidence explicit.

The sample exposes fictional IDs and exports JSON. Production should return only approved fields and opaque references under the [site contract](../../architecture/spec/ars-025-family-dashboard-projection-and-wire.md). Update the owner, wire format, strict page decoder and fixtures together. Recheck access for originals and exports. Keep raw prompts, tool bodies and private review content outside this view. An unavailable source must never be replaced with a speculative explanation.

