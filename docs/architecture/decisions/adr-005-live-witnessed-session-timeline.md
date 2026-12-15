---
type: Architectural Decision
title: ADR-005 — Show a Session's journal from the rows this instance witnessed
description: Commit-time origin witness, eligible timeline fields, honest missingness and the shared EngineeringHistory seam for the first source-backed Session timeline on the local site.
tags: [architecture, history, dashboard, sessions, disclosure]
timestamp: 2026-12-15T00:00:00Z
---

**Status:** Accepted for the first timeline slice (the first source-backed
Session timeline milestone of Timeline Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`). Not implemented. It builds on
[ADR-004](adr-004-local-host-session-catalog-without-pairing.md) and grants no
access beyond the eligibility rules below. Source evidence is cited at catalog
commit `bf51efcd368b532de45c929ec9d9b7f6d39d4687`.

# Show a Session's journal from the rows this instance witnessed

## Decision

When the reader opens a Session on the local site, show a chronological,
attributed journal of the Loom records that **this serving plugin instance
itself committed** for that Session since it started. The instance remembers,
in memory only, which ledger rows it wrote. Nothing new is stored, nothing is
backfilled, and the memory is dropped when the instance stops. Everything else
(earlier work, work recorded by another instance or workspace, changed rows)
is reported as missing, never shown as if it were complete.

Each entry says **who** (the host-supplied agent name), **what kind** of event
(tool started or finished, skill loaded, finding, result, assessment and so
on), **when it was recorded**, and, where eligible, a short excerpt of an
agent-authored statement. Native child Sessions appear as links that open the
child's own journal. Dispatch prompts and subagent returns are not shown.

This is the smallest step that turns the catalog into real history. It needs
no pairing, no new capture, no retention change and no new permission. It
answers the origin question that blocked ADR-004 for rows written while the
instance runs. **Price:** history from before the instance started, and from
other OpenCode instances, stays invisible. Times are recording times, not
execution times. Prompts, returns and Action or Plan links are absent.

Example: the operator starts OpenCode in `~/src/atlas` at 09:00 and asks for a
cache fix. The primary agent runs tools, loads `test-driven-development`,
dispatches a `debugger` child and records a concern. At 09:40 they open the
local site and select Session 3. They see entries such as "09:02 · build ·
Loaded skill test-driven-development", "09:05 · build · Tool subagent
finished · Launch result only", "09:31 · build · Concern: cache key ignores
locale …", a **Child Sessions** group with a link to Session 4, and a note
"Loom records from before 09:00 aren't shown." Opening Session 4 shows the
debugger's own tool entries and a return link to Session 3.

## Satisfies

- [BR-010: installed Session timeline increment](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md):
  attributed chronology of recorded work with or without an Action, native
  child activity, one shared EngineeringHistory projection for the site and a
  programmatic read, explicit missingness. Satisfied **in part**: the request,
  dispatch prompt and return, Plans, evidence drill-down and pre-start history
  are not delivered here (later Plan-view and evidence milestones of the Action; no backfill).
- [BR-011: local startup](../../requirements/requirements/learning-retrospectives/br-011-local-history-startup.md):
  reuses the ADR-004 listener gate unchanged; browsing writes nothing.
- [OC-003: disclosure](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new capture, retention or export; a closed field list; changed, removed
  and ineligible rows are visible as such, not as false absence.
- [QS-006: progressive navigation](../../requirements/quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md):
  bounded paging and honest partial coverage only. Not qualified here.

Authority on the Timeline Action: local-host audience `a47d738d` (no pairing;
local programs, including agents, may read the same eligible representation;
source-origin and prompt/return evidence requirements still apply), automatic
eligible history `cbbab647`, all Sessions discoverable `26d7a2da`, origin
conclusions `5317309e` and concern `b806a8ba`, no eligible prompt/return
source `5368e0c1`, child progress before admission `3b0c250e`.

## Problem

ADR-004 left ordinary history **blocked** because the physical Store is
shared: `src/plugin.ts:388–390` puts one `ledger.sqlite` per project
(project ID plus canonical path), so every workspace, directory and OpenCode
process of that project writes to the same file, and Sessions can move
(the SDK Session API includes `move`, `@opencode/plugin` 2.4.2
`dist/promise/session.d.ts:214`). A row's `session_id` and `created_at`
(`src/store.ts:470–475`) say nothing about which instance wrote it or where
the Session was at the time. The user later withdrew pairing (`a47d738d`) but
kept the requirement that released history has an established origin and
scope. The question for this decision is how the serving instance can know a
row is its own, which fields of such a row the local host may read, and how
everything else is represented.

## Decision drivers

- Origin must come from something the serving owner controls, not from row
  contents, clocks, UUIDs, current Session location alone or caller data.
- No new capture, stored column, retention, backfill, pairing or permission
  (`a47d738d`, `cbbab647`, OC-003).
- Origin is necessary but not sufficient: release also needs current scope
  and per-field eligibility.
- One projection shared by the site and a programmatic read (BR-010).
- No silent omission: missing history must say what kind of missing it is.
- A witness failure must never break ordinary recording.

## How the instance witnesses its own rows

**Where rows are committed.** Every ledger row passes through one INSERT:
`Store.insertLedger` (`src/store.ts:470–475`), called by `append`
(`src/store.ts:462–466`) and by the authored-record path
(`src/store.ts:499–534`). Observations come from `observe`,
`startObservation` and `finishObservation` (`src/store.ts:364–460`), which the
plugin calls from the tool, context, skill-load and companion hooks
(`src/plugin.ts:2462–2468`, `2476–2532`, `2621–2634`; field set in
`src/context.ts:331–353`). Collaboration and question routing also append
(`src/collaboration.ts:243–444`, `src/question-routing.ts:110`). Each plugin
setup opens its own connection and its own `Store` object
(`src/plugin.ts:409–418`), so rows written by another workspace's setup or
another process never pass through this object. All transactions on the
connection are synchronous and never span an await
(`src/semantic-reader.ts:125–126,140–142`; `src/collaboration.ts:191–196`;
`src/store.ts:142–145`).

**Witness rules.** The owner is the core setup closure in `src/plugin.ts`, the
same owner as the ADR-004 catalog.

1. **Start.** After the Store opens, record the Store identity
   (`store.reviews.storeID`), the high-water mark `start_seq` (largest ledger
   `seq`) and the start time. Create an empty witness bound to `lifetime`.
2. **Candidate at insert.** `Store` gets one optional owner-set insert
   observer. `insertLedger` calls it synchronously after the INSERT runs with
   `{ id, session_id, kind, sha256 }`, where `sha256` is the SHA-256 of the
   exact encoded bytes it inserted. The witness keeps no body. An observer
   error is caught, marks the witness **incomplete**, and never fails or
   delays the write.
3. **Commit confirmation.** The witness confirms candidates in a microtask.
   Because no transaction spans an await, the inserting transaction has
   committed or rolled back by then. Confirmation reads
   `seq` by `id`, `session_id` and `kind`. Present means committed; keep
   `{ id, seq, sha256 }` under the Session. Absent means rolled back; drop it
   silently, because it never happened. Do not use `seq` alone: a rolled-back
   `seq` can be reused by another writer.
4. **Scope at recording.** Rows are only written for Sessions the recording
   path admitted with `owns`/`sessionIsLocal` (tool calls
   `src/plugin.ts:654`, context hook `2397`, tool hooks `2479` and `2494`,
   companion `2623`; locality rule `471–477`). This is an invariant the
   witness relies on. The three cross-Session system writes
   (`src/collaboration.ts:338`, `src/collaboration.ts:444`,
   `src/question-routing.ts:110`) must each be shown to write only for a
   Session admitted as local. If one cannot be shown, exclude rows of that
   shape from the witness rather than adding a host call.
5. **Bound and lifetime.** Keep at most 50,000 confirmed rows per instance.
   At the bound, stop adding and report **capacity reached**. Never evict.
   Clear everything when `lifetime` aborts. A restart starts empty.

**What the host does not provide.** Hook events carry no location
(`@opencode/plugin` 2.4.2 `dist/promise/tool.d.ts:36–58`), so the location at
the moment a tool ran is not available. The witness establishes: *this
instance committed the row, for a Session its recording path had just
admitted as local*. A Session moved between the host event and that check, or
moved away and back within it, is not detected. This residual is accepted
under the local-host audience: the row still belongs to the same Session, it
was never written by another instance, and the local host can read the Store
directly (`a47d738d`). A host API that supplies location on hook events would
remove the residual (see Confirmation).

## What an entry may contain

A row is shown only when all three independent conditions hold at read time:
**origin** (confirmed in this instance's witness, stored bytes still hash to
the witnessed `sha256`), **scope** (the selected Session passes
`ctx.session.get` and `sessionIsLocal` before and after assembly), and
**eligibility** (the field rules below). Origin is not authority by itself.
The owner asserts no native permission and passes no Session or agent for
the browser, as in ADR-004.

| Field | Released | Rule |
| --- | --- | --- |
| Entry handle | Yes | Random, at least 128 bits, stable for the owner generation. Never the record ID. |
| Recorded time | Yes | `created_at`, labelled **recorded**; it is the owner's clock at insert, not execution time. |
| Actor | Yes | Row `agent` (host `event.agent` or `toolContext.agent`, or `system` for Loom notes), 1–200 characters, shown as inert text. |
| Kind | Yes | Closed list: `tool-started`, `tool-finished`, `skill-loaded`, `review-lens-loaded`, `agent-context`, `observation` (other phases), `claim`, `result`, `concern`, `assessment`, `qa`, `completion-reported`, `reopened`, `question`, `answer`, `assignment`, `delivery`, `loom-note`. |
| Tool name | Yes, observations | Only if it matches `^[A-Za-z0-9_.:-]{1,120}$`; otherwise "unnamed tool". |
| Outcome and pairing | Yes, finished tools | `completed` or `error`; `paired` only when `attribution` is `captured-at-start`, otherwise `unpaired`. The `subagent` tool's finish is labelled a launch result, not the child's report (`3b0c250e`, `5368e0c1`). |
| Skill name | Yes, skill loads | Only when the row has `registry_content_sha256`, meaning exactly one registered skill matched at capture (`src/plugin.ts:2512–2526`); otherwise "skill name not verified". Companion loads: `skill_id` and lens `assessment` or `qa`. |
| Verdict | Yes | `pass`, `fail`, `inconclusive` for `assessment` and `qa`. |
| Statement excerpt | Yes, authored records only | Kinds `claim`, `result`, `concern`, `assessment`, `qa`, agent not `system`, data keys limited to the authored-record shape (`statement`, `evidence_ids`, `artifact_refs`, `verification`, optional `verdict`) with the fixed verification text (`src/store.ts:524–525`), and no `semantic_v*` member. At most 600 characters through the shared `engineeringHistoryRecordPresentation` (`src/engineering-history.ts:146–155`), with a "shortened" flag. |
| Qualification | Yes | Fixed text: authored claims are not independently verified; observations do not establish outcomes. |

**Always withheld:** record, message, call and correlation IDs, observer
epochs, all digests, `evidence_ids`, `artifact_refs` (paths and URLs),
`action_id`, `node_id`, `work_ref`, work-scope details, fingerprints (the
Session–Action projection stays internal until the Plan-view milestone, ADR-003), stored
qualification and attribution prose, the text of every kind not listed as
eligible for excerpts, semantic or enriched members, tool input and output,
native parts, the primary transcript, dispatch prompts and subagent returns.
Text for questions, answers, completions, reopenings and system notes is not
classified in this decision; those entries show their kind only.

**Order.** Entries are in commit order (`seq` ascending) of this instance's
own rows, which is its recording order. Children are not interleaved with
entries because their only time would come from a different clock.

**Withheld rows stay visible.** A witnessed row whose bytes no longer match
appears as "Changed after this instance recorded it". One that is gone appears
as "Removed after recording". One that is now classified or fails shape
validation appears as "Not shown in this version". None of them is dropped
silently. Under the local-host audience the reason itself is disclosable, so
the rest of the journal stays usable (this replaces ARD-021's whole-view
withholding for this representation).

## Child Sessions and attribution

The child relation comes from the host, not the Store. For the selected
Session S, the owner lists `ctx.session.list` with the project and
`parentID: S` (at most 50 per page, same scan bound as the catalog), keeps
rows whose `parentID` is S and that pass `sessionIsLocal`, and gives each the
same catalog handle and "Session N" label the catalog would (one handle space,
so the existing select works). A child that fails the local check is not
listed; the group says "Some child Sessions are outside this instance". The
relation shows that the host created the child under S. It does not say which
dispatch created it, what it was asked or whether it succeeded. No title,
time, path or archive flag is released.

## Missingness

Each journal response carries closed coverage facts, computed from the Store
without reading content:

| Fact | Meaning shown to the reader |
| --- | --- |
| `witnessed_since` | Start time of this instance. |
| `earlier_records` = `present` or `none` | Whether Loom rows for S exist with `seq <= start_seq`: "Loom records from before this instance started aren't shown." |
| `other_writers` = `present` or `none` | Whether rows for S after `start_seq` exist that this instance did not witness (Store count minus confirmed present rows): "Records from another OpenCode instance, workspace or tool aren't shown." |
| `witness` = `complete`, `capacity-reached` or `incomplete` | Whether the witness stopped or failed. |
| Fixed notes | The request that started the Session, dispatch prompts, subagent returns and any work Loom did not record are not shown. |

`none` is a statement about this Store's Loom rows only. It is never shown as
"no activity".

## Shared EngineeringHistory seam

- **Projection (programmatic read).** Add a synchronous, read-only
  `EngineeringHistory.sessionTimeline` in `src/engineering-history.ts` taking
  `{ session_id, witnessed: [{ id, seq, sha256 }] (seq ascending), start_seq,
  after_seq?, limit? (≤ 50) }`. Inside one owner snapshot it reads only the
  witnessed rows of the page (bounded by stored size, as
  `Store.hydrateLedger` does), checks hashes, classification and shape,
  applies the field rules and computes the coverage facts. It returns
  `loom-session-timeline/v1` with record IDs and native Session ID, entries in
  order and coverage. It reads no host data and makes no writes. It reuses the
  existing row validation, classification exclusion and presentation helper;
  it does not reuse or strip the rich `read` view
  (`src/engineering-history.ts:756–925`), which carries IDs, Action and work
  references and digests.
- **Owner composition.** The catalog provider gains
  `timeline(handle, continuation?)`. It resolves the handle, rechecks
  `get` and `sessionIsLocal`, lists children, takes a witness snapshot for the
  Session, calls the projection synchronously, maps record IDs to entry handles
  and Session IDs to catalog handles, rechecks `get` and `sessionIsLocal`, then
  returns `{ label, entries, children: { rows, continuation, outside_scope },
  coverage, continuation }` or `unavailable`. Continuation handles are random,
  bound to the owner generation, Session and last `seq`, at most 64 kept.
  The response is at most 262,144 bytes.
- **Listener.** Add `POST /catalog/timeline` with body `{ handle,
  continuation? }` behind the unchanged ADR-004 gate (peer, Host, Origin,
  JSON, 1 KiB body, `X-Loom-Catalog: 1`, no CORS, `no-store`, empty 404s,
  `live()` checked when the response is written). Forged, stale and
  disposed handles get the same `unavailable`.

A programmatic read means the projection called in process. Exposing it as a
Loom tool operation is not part of this decision.

## Options and comparison

1. **In-memory witness at the Store insert seam, closed projection (chosen).**
   One seam covers every row this instance writes, including collaboration
   and workspace rows, and future write paths. It rejects other writers by
   construction. Cost: an optional Store observer, a witness module, one
   indexed lookup per insert, and a hash per insert.
2. **Witness at each plugin call site.** Same origin quality, but it misses
   rows written inside collaboration, workspaces and question routing, whose
   records do not return to the plugin, and every future write path must
   remember to add itself.
3. **Store an origin column.** Survives restart, but it is new retention and
   a schema change, cannot cover earlier rows, and any writer can set it, so
   it is not trusted origin.
4. **Bracket each row with a second host locality check after commit.**
   Doubles host calls per tool call. It still cannot see the location at the
   moment the tool ran or a quick move away and back. Not worth it under the
   local-host audience.
5. **Filter Store rows by time since start.** Admits rows written by other
   instances and workspaces, so it fails the first falsifier below.
6. **Serve the existing rich history view and hide fields in the page.**
   Sends IDs, Action links and digests to the browser; ARD-021 rules it out.
7. **Stop and re-plan (Plan stop rule).** Not needed: the eligible fields give
   an attributed, readable chronology with child links.

## Origin falsifiers under the local-host audience

The falsifiers from `5317309e` were written for a paired viewer. With the local
host as recipient (`a47d738d`), confidentiality from local software is no
longer a goal, but correct origin and scope still are.

| Falsifier | Under this decision | Why |
| --- | --- | --- |
| Same Store, two workspaces A and B, Session S | **Applies.** B's rows for S are never entries in A's journal; A reports `other_writers: present`. | Separate Store objects; the witness only sees A's inserts. |
| S worked in B, then moved to A | **Applies.** Only rows A committed after the move are entries; B's rows count under `other_writers` or `earlier_records`. | Same. |
| S moved A → B → A | **Applies, with a stated residual.** A's rows before and after are entries; B's are not. A move inside one recording path's check window is not detected. | The host gives no location at occurrence. |
| Restored or unknown-origin rows | **Applies.** Never witnessed, so never entries; reported as earlier or other writers. | Witness is in memory and per process. |
| Stale owner | **Applies.** Disposal returns `unavailable`; restart drops the witness with no backfill. | `lifetime` and ADR-004 `live()`. |
| Stale paired viewer generation | **Retired.** | No viewer identity exists (`a47d738d`). |
| Denial after assembly, before HTTP commit | **Replaced** by a locality recheck after assembly and the existing `live()` check at write. A change after that is not fenced. | No per-viewer decision can be revoked; the local host could read the Store directly. |
| Operator bound to A's source namespace by a deployment owner | **Retired.** | The recipient is the local host (`a47d738d`). The owner's scope binding is kept. |
| Unknown rows silently dropped to salvage S | **Applies.** Coverage facts and withheld-row entries. | BR-010 and `5317309e`. |
| Controlled allow stub as proof | **Applies.** Installed proof must use genuine Sessions. | `5317309e`. |

## Consequences

- **Positive:** first real history on the site. It proves the
  origin-to-release seam and the EngineeringHistory → owner → listener →
  page path that Plan view and evidence drill-down will reuse. It is
  reversible: removing the observer and route restores ADR-004.
- **Negative:** a restart empties every journal. Work from before start and
  from other instances is never shown. Recording time only. Children are a
  separate group. Some kinds show no text.
- **Access:** any local program, including an agent that native permission
  would deny a `loom_history` read of S, can read this closed journal over
  loopback. The user accepted this for eligible representations (`a47d738d`).
  The assumption of a single-user workstation from ADR-004 still holds;
  revisit before use on a shared host.
- **Cost:** per insert, one SHA-256 and one indexed lookup; at most about
  50,000 small witness entries in memory.

## Confirmation

**Local tests (owner: implementer).** Using real Store instances on one
SQLite file and the real projection:

- Two Store objects on the same file (workspaces A and B): a row inserted
  through B for S is not an entry in A's journal, and A reports
  `other_writers: present`.
- A row committed before the witness starts gives `earlier_records: present`
  and is not an entry.
- A rolled-back insert never appears and is not counted.
- A witnessed row changed by another connection shows "Changed after this
  instance recorded it"; a deleted one shows "Removed after recording".
- A Session that moves away gives `unavailable` on the next read, including
  when the move happens between assembly and return.
- Disposal gives `unavailable`; a new owner on the same file has an empty
  witness and reports `earlier_records: present`.
- An observer that throws does not fail the Store write and yields
  `witness: incomplete`.
- The capacity bound yields `capacity-reached` without evicting entries.
- Serialized responses contain only the fields in the table: hostile
  statements, tool names and agent names are inert, and no record ID, path,
  digest, Action ID, tool input or output appears in any byte.
- Reads make no Store writes and change no selection or permission.
- The provider's entries, order, qualifications and coverage equal the
  projection's for the same Session, mapped through handles.
- Each cross-Session system write path is shown to write only for a Session
  admitted as local, or its rows are excluded.

**Installed proof (owner: reviewer, E2E-001).** In the ordinary installed
plugin with genuine Sessions: a Session with a native subagent child and one
with no Action show attributed entries that match the Store rows and the
programmatic read; a Session that worked before start and one from a second
instance show the missingness notes; after restart the journals are empty
with `earlier_records: present`; cross-site reads stay blocked.

**Reconsider if** the host supplies location on hook events or a move event
(narrow the residual), the user authorizes persistent origin or backfill
(cover restarts), the evidence milestone establishes an exact prompt or return source, the
operator needs several instances in one view, or the deployment becomes
multi-user.

## Changes to other documents

Applied with this decision:

- **ADR-004:** the "Ordinary history" row of "What source eligibility is still
  needed?" points here; "Reconsider if" names this decision.
- **ARD-021:** "Ordinary history decision" notes that, for the local-host
  timeline, this decision replaces the closed recording-fact rule, admits the
  listed authored excerpts and replaces whole-view withholding with visible
  withheld entries.

For the implementer and integrator when the slice is delivered (accepted
requirement and design meaning unchanged):

- **DS-004, "First installed slice":** describe the delivered journal:
  recorded-time entries with actor and kind, excerpts only for authored
  findings, results and assessments, a **Child Sessions** group, the
  missingness notes, paging; still no Plan, team, overlap strip, evidence
  drill-down, prompt or return.
- **BR-010, "Bounded first step":** add one sentence that a live-witnessed
  journal of the serving instance's own records since start is a further
  bounded step that does not cover earlier work, other instances, Plans or
  dispatch text.
- **ADR-004 and this decision:** status updated to implemented, with the
  installed verdict, once proven.
