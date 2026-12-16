---
type: Architectural Decision
title: ADR-007 — Build the Session journal from Loom's retained records and open the evidence behind each entry
description: "M3 work trail: the journal reads the selected Session's own retained ledger rows (current and past, across restarts) instead of the live witness; each entry shows who acted, the tool, skill or lens used, the host status and the agent's records, opens its full record and cited evidence, and returns to the same place; task reports link to their exact entry; ADR-008's fixed passage is shown."
tags: [architecture, history, dashboard, sessions, evidence, journal]
timestamp: 2026-12-16T00:00:00Z
---

**Status:** Proposed. An independent critic review is still to come before
acceptance and implementation. This decision raises no user question: every
class below is eligible under existing authority or withheld at a named real
boundary.

Static decision: no code, capture, persistence, configuration or runtime
change. Sources: Loom at `4c70450648faae8e7ba759ff685a322e143c765d`, whose
`src/` tree equals the gate-passing `229fd72`. The OpenCode facts come from
ADR-008 and the t3-2 research (`5939a3f6`). The plugin SDK fact was read from
the installed `@opencode/client` package that `@opencode/plugin` 2.4.2 uses.
Nothing was observed on an installed host.

This decision replaces the two unintegrated ADR-007 proposals (`881eab3`,
`b34a4d7`, branch `t3-1-evidence-disposition-e3d57090`). Their source facts are
reused after a recheck at `4c70450`. Their withholding reasons are re-justified
or retired in "Evidence classes", and their label choice O-1/O-2 is gone
(`efd9860d`).

# Build the Session journal from Loom's retained records and open the evidence behind each entry

## Decision

The Session journal on the local site is read from **the selected Session's
own rows in the project's Loom Store**, the same retained source Plan view
already uses (ADR-006). The live witness of ADR-005 no longer decides what the
journal shows. So a Session that worked in an earlier OpenCode process is
readable after a restart, with every step Loom recorded for it.

Each entry says who acted, when Loom recorded it and what kind of step it was.
For a tool call it adds the tool and the host's status. For a skill or review
lens it adds which one. For an agent's record it adds the start of its text and
any verdict. Opening an entry, in place, shows the complete record, its
artifact references, the evidence it cites (as links to those entries), its
Action and task, and for a tool call whether Loom matched its finish to its
start. Following a link and coming back returns the reader to the same entry.
In Plan view, a task's last report links to its exact journal entry.

The journal's coverage note states what is and is not shown, including
ADR-008's fixed passage. The site never shows tool inputs, outputs or error
text, skill text, fingerprints, native identifiers, the dispatch prompt, the
subagent return or which call started a child, because none of them is in an
eligible source.

**Example: a past Session after a restart.** Yesterday Session 12 fixed a
cache bug in an OpenCode process that has since stopped. Today the reader opens
the local site and chooses Session 12. The journal, oldest first, shows:

- "12:01 · coder · Tool started · bash"
- "12:01 · coder · Tool finished · bash · Host status: error"
- "12:03 · coder · Skill loaded · systematic-debugging"
- "12:09 · coder · Result · Expiry is computed before the clock skew…"
- "12:15 · reviewer · Review lens loaded · QA · software-engineering"
- "12:20 · reviewer · QA · fail · Boundary case at ttl=0…"

Opening the QA entry shows the reviewer's complete text, "Verdict: fail", work
"Fix cache expiry › repro (revision 3)", and two cited observations: the bash
call at 12:01 and one in another Session, which is "not available here". The
reader follows the first link. The bash entry says it finished with the host
status "error", that Loom matched it to its start at 12:01, and that Loom kept
only fingerprints of its input and result, not their content. "Back to the QA
entry" returns to the QA entry with its details still open. In Plan view, task
"repro" shows "Reopened by reviewer at 12:20 (revision 3)" as a link to that
entry.

## Satisfies

- [BR-010: Installed Session timeline increment](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md):
  "eligible retained history as well as eligible current work"; "a Session
  need not have run in the serving process"; "who acted, the tools, calls and
  methods they used, decisions, failed attempts, corrections and
  verification"; "selective drill-down to the relevant records … and return to
  the same Session and context"; "one programmatically readable
  EngineeringHistory"; "distinguish excerpts from originals and unavailable
  evidence from negative findings"; and "do not imply that unrecorded or
  unavailable work did not occur".
  **Not satisfied here:** "inspect … permitted originals" for native call
  content, and "follow a native assignment into child evidence" (see
  "Implementable slice and what stays unmet").
- [BR-005: Source evidence and gaps](../../requirements/requirements/learning-retrospectives/br-005-expose-source-evidence-and-gaps.md):
  a fingerprint is described, never presented as content. A complete record is
  labelled as the complete record, and an excerpt as an excerpt.
- [OC-003: Protected source and derived-report access](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new capture, retention or export. Classified rows, protected stores and
  native originals are never read into an answer.
- [DS-004: Timeline · Entries, Evidence, Recovery and continuity](../../design/design-spec/ds-004-loom-ltd-journal.md),
  SC-008 to SC-011, US-008 to US-010 and the prototype
  `docs/design/prototypes/loom-ltd.html`: presentation authority.

Authority on Timeline Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`:

- Operator purpose `79c64835-b98c-4c1f-b826-f0c63d57f39e`: the site is for the
  operator to understand their own current and past work, including tools,
  calls and methods. No product intent hides that work from the operator.
- Specifier reconciliation `f2f8bc8e-3772-4db9-997e-4c10e4e11cd9`: retained
  history must be proven separately, without reconstituting the witness,
  replaying stale handles or claiming origin from the shared Store. Host status
  belongs in call detail, labelled as host status.
- Retirement of the per-field label gate: `efd9860d`.
- Restricted copies `fbf8137b`.
- Local-host audience, no pairing, no borrowed permissions, no raw native
  originals, primary transcript, protected or enriched material, and no new
  capture: `a47d738d`, `cbbab647`.
- Configured agent IDs A1 `d5148b03` and family links B1 `6f9cb905`, both kept.
- Assignment evidence: ADR-008 (accepted, QA `0a892887`).
- M2 acceptance `6dd7a7c1` and handback `67275b27`.

## Depends on

- [ADR-004 — neutral Session catalog without pairing](adr-004-local-host-session-catalog-without-pairing.md):
  gate, limits, Session handle table, admission predicate and single
  unavailable answer.
- [ADR-005 — witnessed Session timeline](adr-005-live-witnessed-session-timeline.md):
  this decision replaces its journal source, extends its §B wire and keeps its
  A1 agent rule and B1 family links (see "Relation to ADR-005").
- [ADR-006 — Session–Action associations and Plans](adr-006-session-action-associations-and-plans.md):
  same retained-source precedent and exclusions. Its Part B task links are
  realized here.
- [ADR-008 — assignment evidence](adr-008-assignment-prompt-launch-and-return-sources.md):
  its unavailable disposition and fixed passage are unchanged and now shown.

## 1. The retained journal source

### Whose rows

A row belongs in Session S's journal when **all** of these hold, in one read
snapshot of the project Store:

| Rule | Why | Source at `4c70450` |
| --- | --- | --- |
| `session_id = S`, for a handle the owner issued (catalog page or family link) | Loom writes `session_id` from the host's tool context or hook event of the Session that ran the call or the Loom write | `src/store.ts:520–534`; `src/context.ts:333,345`; `src/plugin.ts:2549,2656`; index `ledger_session`, `src/store.ts:143` |
| `agent` is not `system` | Loom writes `system` rows for S while serving **another** Session's operation: a respondent binding, an answer hand-off and a question-dispatch annotation. They are not S's work. | `src/collaboration.ts:342,448`; `src/question-routing.ts:110` |
| Not semantically classified | A classified row is protected (enriched) material. It is filtered in SQL so its body never crosses the driver, as ADR-006 does for ties. | `src/semantic-reader.ts:24–31,126`; `src/engineering-history.ts:478–481` |
| Its kind is one of the journal kinds | The journal kinds are tool started, tool finished (`completed` or `error`), skill loaded, review lens loaded, claim, result, concern, assessment, QA, completion reported, reopened, question and answer. Other observation phases (agent context snapshots, workspace lifecycle) and the legacy assignment and delivery kinds are not journal entries. | `src/engineering-history.ts:406–421`; `src/model.ts:9`; `src/workspaces.ts:234`; `src/plugin.ts:2492` |

**Admission** of S is the catalog's existing rule. The owner holds a handle
for S only after the catalog listed it, or a family link admitted it with the
same predicate (`sessionIsLocal`: same project, same workspace, the Session's
current directory is this owner's directory, `src/plugin.ts:501–505`). A
Session whose current location is another worktree is never reachable here.
That is the existing inventory limit (ADR-006 "Access").

**No origin claim.** The Store is shared by every worktree and Location of the
project: its path is derived from the project identity alone
(`src/plugin.ts:414–416`). Rows record no Location. S's own rows recorded while
S was in another worktree of the same project are S's own work, and they are
shown. The journal never says where a step ran, and the coverage note says so.
Rows of any other Session are never in S's journal.

**Past and current alike.** Rows recorded before this OpenCode process started,
by an earlier process or another Loom version, are included. Nothing is
backfilled or written: the journal reads what Loom already retained.

### Rows that cannot be read

A row that passes the rules above but cannot be read is left out of the list,
and the answer sets one flag, `coverage.unreadable: true`. Examples are a row
larger than the Store's own bound (`PROCESSING_LIMITS.recordChars × 3` bytes,
`src/model.ts:17`), invalid JSON, a stored record whose `id`, `session_id` or
`kind` differs from its columns, or a non-canonical `created_at`. The page then
says once: "Some recorded entries couldn't be read." The flag gives no count,
position or kind. Such a row is the Session's own ordinary row, not protected
material, so naming the gap is honest and reveals nothing restricted.

### Classification state

If the classification is not admitted for the current schema generation
(`classificationAdmitted` false), a clean row cannot be told from a restricted
one. The journal and the entry route then answer unavailable for every Session,
as ADR-006's actions route does. The page says "History isn't available for
this Session right now". No whole-ledger revalidation runs inside a request.

### Order, paging and bounds

- Facts are ordered by recorded time (`created_at`, the Store's clock at insert,
  oldest first), then by `seq` (a stable place inside a tie, not an order
  claim). Equal times are tied over the whole Session. A page of 50 never ends
  inside a tie group unless the group alone is longer than a page. This is
  ADR-005's existing rule, unchanged.
- Times from earlier processes and other worktrees are wall-clock times of
  different processes. The journal says "recorded by Loom" and never presents
  them as execution times or as cross-process causation.
- A continuation keeps ADR-005's `consumed` check: an identity of the whole
  range already read, now computed over `(seq, recorded_at, tied, id, kind,
  agent, stored byte length)`. If work was committed into that range, or a row
  in it changed size, the continuation is refused and the page shows "This view
  changed".
- The read takes sort keys and list fields in SQL (`json_extract`,
  `substr`). It parses no full body except for the 50 returned facts, which it
  hashes for their entry handles. Bound: 100,000 journal rows per Session
  (`ENGINEERING_HISTORY_LIMITS.records`, `src/engineering-history.ts:100`).
  Beyond that the Session is unavailable, with the same answer as any other
  unavailability.

### Relation to ADR-005 (witness and §B)

| Part of ADR-005 | Disposition |
| --- | --- |
| Private witness, Store insert observer, `witness.bound` wrappers | **Retired.** The journal no longer reads them. Their only consumer is `src/session-journal.ts`, plus the projection helper `sessionTimeline` and `sameIncarnationFiles`. The implementation removes the witness and the observer hook. Ledger bytes are identical with and without the witness (ADR-005 "Failure isolation"), so writes do not change. |
| Occurrence-bound rule `8ae14312` | **Retires with the witness.** It governed only that volatile witness (`f2f8bc8e`). The retained journal makes no Location claim, so it neither needs nor reconstitutes it. |
| §B wire | **Extended:** new fact keys and one `coverage` key (see "3. Routes and wire"). The route and the unavailable answer stay the same. |
| A1 agent rule | **Kept** for every agent label. |
| B1 family links | **Kept, with re-sourced conditions:** see "Family links". |
| "Never in the response" list | **Replaced** by the class table below. Native IDs, record IDs and ledger positions remain never sent. |
| Coverage wording "this OpenCode instance recorded and could verify" | **Replaced** by the note in "5. Coverage note". |

### Family links (B1, re-sourced)

The family read moves from the witness to the native inventory. It still runs
only on the exact qualified host (`QUALIFIED_OPENCODE_HOST`), before the
synchronous block:

- **Parent:** `ctx.session.get(S)` gives `parentID` with no `fork`. Then
  `ctx.session.get(parent)` must pass `sessionIsLocal`.
- **Children:** `ctx.session.list({ project, directory, parentID: S, limit: 50
  })`, the same call `src/plugin.ts:530` already makes. A row counts only when
  its `parentID` is S, it has no `fork`, and it passes `sessionIsLocal`. The
  `parentID` filter is in the SDK's `SessionListInput`; its behaviour on the
  2.5.1 host is already used by `src/plugin.ts:530`, but its completeness there
  is **[unverified]**. No completeness is claimed.
- **In the block:** handles are issued through the shared table only for
  Sessions admitted this way. A child with no recorded entries is linked; its
  journal says "No recorded activity". The link states family only (B1). It
  never states which call, prompt or result produced the child (ADR-008).

## 2. Evidence classes

"Shown" means sent on the wire and rendered as inert text. Each row cites its
source at `4c70450`. The last column rechecks the reason from proposal
`b34a4d7`.

| Class | Field | Disposition | Source | Earlier reason, rechecked |
| --- | --- | --- | --- | --- |
| **Attribution** | Configured agent ID | Shown, A1 rule | row `agent` | Unchanged |
| | Recorded time | Shown, labelled "recorded by Loom" | row `created_at` | Unchanged |
| **Authored records** (claim, result, concern, assessment, QA, completion, reopening) | Statement, complete | Shown in the entry detail. The first 200 code points are in the list, marked as an excerpt when cut. | `src/store.ts:577,600`; `src/collaboration.ts:248,257` | "Prose may restate excluded material" is **retired as a withholding reason**. ADR-006 "Independent exclusions" and `fbf8137b` set the rule: ordinary text with no independently identified restriction is shown as written; arbitrary pastes are not detected or certified. Classified rows, the known restriction, are excluded. |
| | Verdict (`pass`, `fail`, `inconclusive`) | Shown, labelled as the agent's verdict | `src/store.ts:580,600` | Retired: it is the agent's own reported field, never shown as verified |
| | Artifact references | Shown as inert text, labelled "unverified reference"; never a link, fetched or opened | `src/store.ts:581–582,600` | Retired: authored text like the statement |
| | Cited observations (`evidence_ids`) | Shown as links to entries that can be opened (see "References") | `src/store.ts:555–571,594–598` | The edge rule is kept: an edge needs both ends openable here |
| | Work (Action and task) | Shown: Action title (current, as in Plan view), task node ID, and the task title and revision only where the row records a revision | row `action_id`, `node_id`; completion `work_ref`; reopen `plan_revision`; started `work_scope` (`src/collaboration.ts:248,257`; `src/store.ts:430–450`) | The Session is tied to that Action by this very row (ADR-006 `activity` tie) |
| | Completion `work_goal` snapshot, `previous_report_id`, the stored `verification` text | Not sent: superseded by the current title, internal, and replaced by the page's own label | `src/collaboration.ts:249,257`; `src/store.ts:600` | — |
| **Questions and answers** | Question text, context, choice labels, blocking | Shown | `src/collaboration.ts:307–309,66–84` | Retired, as for statements |
| | Recipient | Kind and, for an agent, role or manual recipient, the configured ID (A1 rule). A Session recipient is shown as "a Session", never its native ID. | `src/collaboration.ts:307–308` | — |
| | Answer text, reason, cannot-select | Shown | `src/collaboration.ts:86–103,388–390` | Retired |
| | Answer → its question; `context_attachments` | Links under "References" | `src/collaboration.ts:388–390` | Edge rule |
| **Tool calls** | Tool ID | Shown verbatim as inert text | host `event.tool`, `src/context.ts:334,346` | "No source-specific name authority" is **retired**: it is the host's tool name recorded at occurrence, and the operator's purpose is to see the tools used (`79c64835`, `f2f8bc8e`) |
| | Host status (`completed`, `error`) | Shown as "Host status: completed" or "Host status: error", never as task or assignment success | `src/context.ts:349` | O-1/O-2 retired (`efd9860d`) |
| | Start match | Shown: a link from the finish to its start, and from the start to its finish, when the stored attribution is `captured-at-start` and both rows are in this journal. Otherwise the stored reason as fixed words ("Loom couldn't match this to its start: …"). | `src/store.ts:481–517` | "May reveal an unadmitted start" is **retired**: matching is within the same Session (`src/store.ts:485–486`), so the start is the same Session's own row |
| | Capture gap at start | Shown as a qualification: "Loom's capture had a gap before this call" | `src/context.ts:336` | — |
| | Input, result and error text | **Withheld: not retained.** Loom keeps digests only, and the error message is digested (`src/context.ts:335,348`; `src/plugin.ts:2531–2533`). The text exists only in native tool parts, which are excluded as raw native originals. | — | Real source gap, plus an accepted exclusion |
| | Fingerprint values | **Withheld** | `src/context.ts:335,348` | Real boundary: a digest of a raw native input is a guessing oracle for content the site may not show (`cbbab647`), and it means nothing to a reader without that content (BR-005). The page says in words what was kept (see "Labels"). |
| | `learning_purpose`, message, call and correlation IDs, observer epoch | Not sent | `src/context.ts:334–336,346–350` | Internal or native identifiers with no reading purpose; handles stand in |
| **Skill-load receipts** | Skill ID | Shown, labelled "Skill requested" | `src/plugin.ts:2541–2551` | "Model-supplied call input" is **retired as a withholding reason**. Loom stored this identifier as its own observation field, only for a completed `skill` call that returned content. It is not the raw input part. It is shown as the identifier the call named. |
| | Content check | Shown: "The returned content included the installed skill text when Loom checked", "… did not include …" or "Not checked" | `registered_content_present`, `src/plugin.ts:2543–2555` | "Second source" is **retired**: Loom recorded the comparison result at occurrence in the same row. The row says the registry was sampled afterwards, and the page says "when Loom checked". |
| | Load meaning | Fixed wording: "A load is not proof the skill was applied" | — | — |
| **Review-lens receipts** | Lens (`assessment` or `qa`) and skill ID | Shown | `src/plugin.ts:2657` | Retired, as for skill IDs |
| **Native child evidence** beyond family links (dispatch metadata, child status, child report) | — | **Withheld: native-only** | ADR-008; `5939a3f6` | Unchanged |
| **Dispatch prompt, subagent return, launch receipt, dispatch-to-child binding** | — | **Withheld** (ADR-008) | ADR-008 | Unchanged |
| **Native originals and primary transcript** | — | **Withheld** (`cbbab647`, `a47d738d`) | `src/plugin.ts:1545–1557` | Unchanged |
| **Protected or enriched material** | Classified rows, learning and evaluation stores | **Never read** | `src/semantic-reader.ts:24–31` | Unchanged |

**Restricted copies (`fbf8137b`).** A field or value independently identified
as restricted stays restricted wherever it is reused. At `4c70450` the only
such identification in the ledger is classification, which this decision
enforces. Ledger writers are limited to `src/store.ts`, `src/collaboration.ts`,
`src/question-routing.ts`, `src/workspaces.ts`, `src/semantic-domain.ts` and
`src/plugin.ts`, and the learning and evaluation modules do not write the
ledger. If a source decision later identifies another restricted field, value
or lineage, the owner must withhold it on first read and on redisplay, or that
disclosure does not ship. Not following references is not offered as such
proof.

### References

A reference is an `evidence_ids` entry, a `context_attachments` entry, or an
answer's `question_id`. It becomes a link only when its target is a journal
fact (all rules in "Whose rows") in:

- **the same Session:** checked in the same snapshot; or
- **another Session admitted here:** the owner reads that Session natively
  before the block, applies `sessionIsLocal`, and checks the row in the same
  snapshot. At most 8 other Sessions are checked per request; others count as
  not available.

Every other reference is not linked. If any reference of the record is not
linked, the detail carries `references_unavailable: true`, and the page says
once: "Some referenced records aren't available here." There is no count and no
reason. The reasons share that one wording:

- the target belongs to a Session that is not admitted here;
- the target is not a journal entry;
- the target was removed;
- the target is restricted. Classification marks `semantic_v*` record bodies
  and rows whose stored JSON repeats its `data` member,
  `src/semantic-reader.ts:29`; `src/store.ts:603`.

The note comes from the citing record's own unclassified content. It reveals no
target's content, kind or restriction. It qualifies coverage without asserting
that nothing was cited.

## 3. Seam, routes and wire

### Owner and projection

- **Owner:** `src/session-journal.ts` (`createSessionJournal`) keeps the
  ordering rule: asynchronous host reads first, then one synchronous block. It
  receives the shared Session handle table, a new shared **entry handle table**
  (below), the Store's `EngineeringHistory`, the native `get` and `list` reads,
  `sessionIsLocal`, the host-version flag and the lifetime signal. It no longer
  receives the witness.
- **Projection:** new owner-only, synchronous, read-only `EngineeringHistory`
  methods, each inside one `withOwnerSnapshots` read:
  - `sessionJournal({ session_id, after?, limit? })`: the ordered page with
    list fields, the `consumed` position, the `unreadable` flag, and each
    returned fact's `record_id`, `seq` and SHA-256 of its stored bytes.
  - `sessionEntry({ session_id, record_id, seq, sha256, admitted_sessions })`:
    one fact's detail from the same row, after checking that it is still a
    journal fact of S with the same `seq`, `id` and SHA-256. It also resolves
    references against the same snapshot.
- **Released shapes:** `releasedFact(event)` and `releasedEntry(detail)` are the
  only functions that turn projection results into wire objects. Both routes
  use them. The programmatic read is these same loopback routes (ADR-006
  precedent, `a47d738d`); no Loom tool is added.
- `sessionTimeline`, the witness types and `sameIncarnationFiles` are removed
  with the witness.

### Entry handles

- A random 64-hex handle per (owner generation, Session, record), stable for
  the owner's life: re-reading the same record returns the same handle.
- The table holds `{ session, record_id, seq, sha256 }`, keyed both ways. It is
  bounded at 20,000 entries, with the oldest-issued evicted first, and cleared
  when the lifetime ends.
- An entry handle is accepted only together with the handle of its own
  Session. A restart, eviction, forgery, foreign pairing or changed row gives
  the single unavailable answer. A handle never encodes a sequence, record ID or
  count.
- The table is shared by the journal (issues handles for facts and links) and
  Plan view (issues handles for task links). One module, next to
  `createSessionHandles` in `src/session-catalog.ts`.

### Journal route (extended)

`POST /catalog/session/timeline`, body `{ "handle": string, "continuation"?:
string }`, unchanged.

```json
{
  "session": { "handle": "…", "label": "Session 12" },
  "parent": null,
  "children": [],
  "coverage": { "unreadable": false },
  "facts": [
    { "kind": "tool-finished", "recorded_at": "2026-12-15T12:01:07.000Z", "agent": "coder",
      "entry": "…", "tool": "bash", "status": "error" },
    { "kind": "qa", "recorded_at": "2026-12-15T12:20:00.000Z", "agent": "reviewer",
      "entry": "…", "verdict": "fail", "excerpt": "Boundary case at ttl=0 …", "truncated": true }
  ],
  "continuation": null
}
```

Fact keys, exactly. Every fact has `kind`, `recorded_at`, `agent` and `entry`.
Per kind it adds:

| Kind | Added keys |
| --- | --- |
| `tool-started` | `tool` |
| `tool-finished` | `tool`, `status` (`completed` or `error`) |
| `skill-loaded` | `skill` |
| `review-lens-loaded` | `lens` (`assessment` or `qa`), `skill` |
| `claim`, `result`, `concern`, `completion-reported`, `reopened` | `excerpt`, `truncated` |
| `assessment`, `qa` | `verdict`, `excerpt`, `truncated` |
| `question`, `answer` | `excerpt`, `truncated` |

`excerpt` is the first 200 Unicode code points of the statement, question or
answer text. `truncated` is `true` when the text is longer. A stored value of
the wrong type, or a missing one, makes the row unreadable (see "Rows that
cannot be read"). `coverage` is present on every page. `parent` and `children`
behave as in ADR-005 §B (first page only).

### Entry route (new)

`POST /catalog/session/entry`, body `{ "handle": string, "entry": string }`
(at most 1 KiB), behind the same gate and limits.

```json
{
  "session": { "handle": "…", "label": "Session 12" },
  "entry": {
    "kind": "qa", "recorded_at": "2026-12-15T12:20:00.000Z", "agent": "reviewer",
    "work": { "action": "Fix cache expiry", "task": "repro", "task_title": null, "revision": null },
    "text": "Boundary case at ttl=0 is not handled …",
    "verdict": "fail",
    "references": ["tests/cache.test.ts"],
    "links": [ { "session": null, "entry": "…", "kind": "tool-finished", "recorded_at": "…" } ],
    "references_unavailable": true
  }
}
```

Every detail has `kind`, `recorded_at`, `agent` and `work` (`null`, or an
object with `action` and `task`, plus `task_title` and `revision` where the row
records a revision; each key is `null` when absent). Per kind:

| Kind | Added keys |
| --- | --- |
| `claim`, `result`, `concern` | `text`, `references`, `links`, `references_unavailable` |
| `assessment`, `qa` | the same, plus `verdict` |
| `completion-reported` | `text`, `references` |
| `reopened` | `text` |
| `question` | `text`, `context` (string, may be empty), `choices` (labels; `[]` for a text question), `blocking`, `recipient` (`{ "kind": "agent" \| "role" \| "dispatcher" \| "user" \| "session" \| "manual", "agent": string \| null }`), `links`, `references_unavailable` |
| `answer` | `text`, `reason` (string or `null`), `links` (the question first, then attachments), `references_unavailable` |
| `tool-started` | `tool`, `capture_gap` (boolean), `finish` (link or `null`) |
| `tool-finished` | `tool`, `status`, `start` (link or `null`), `unmatched` (`null`, or one of `capture-gap`, `ambiguous-host-call`, `missing-start`, `already-finished-host-call`, `observer-restarted`, `actor-mismatch`, `input-mismatch`, `other`) |
| `skill-loaded` | `skill`, `content_check` (`included`, `not-included` or `not-checked`) |
| `review-lens-loaded` | `lens`, `skill` |

- A **link** is `{ "session": <Session handle> | null, "entry": <entry handle>,
  "kind": …, "recorded_at": … }`. `session` is `null` for the same Session.
- `text`, `context`, `reason`, `choices` and `references` are the stored
  strings exactly: complete, never cut, never normalized. They are bounded by
  the Store's record budget (`src/model.ts:17`; `src/store.ts:575`).
- `unmatched` takes the code before the first `;` of the stored attribution;
  an unknown code is `other`.

Never in any answer: record IDs, `seq`, Store IDs, native Session, message or
call IDs, correlation keys, digests, `learning_purpose`, `work_goal`, the stored
`verification` text, error text, or any native content.

### Release blocks and hold-through-send

**Journal:** family reads first (qualified host only), then one synchronous
block, with no `await`, callback or timer:

1. Owner live.
2. Handle and continuation resolve.
3. `sessionJournal` runs in one snapshot.
4. Entry handles and family handles are issued.
5. The answer is serialized and handed to the response.

**Entry:** first, a synchronous pre-read (no release) finds the Session IDs of
cross-Session references. Then up to 8 native reads apply `sessionIsLocal`.
Then one synchronous block:

1. Owner live.
2. Both handles resolve and match.
3. `sessionEntry` runs in one snapshot, checking the row's `seq`, `id`,
   SHA-256 and journal rules, and resolving references against the admitted
   set.
4. Link handles are issued.
5. The answer is serialized and handed to the response.

Any failure or exception gives the single unavailable answer. A malformed body
gives an empty 400, as on the other routes.

Neither route claims to be current at the moment of sending (ADR-006
"Snapshot"). A row deleted, rewritten or newly classified after a list makes
its entry unavailable on open. The page then shows "This view changed" and a
fresh read.

### Page: rendering, labels and navigation

- **Inert text.** Every string is inserted as a text node only: never as HTML,
  never as a link target, and with no automatic linking. Each field sits in its
  own element with bidirectional isolation and wraps at any character. Long
  text never causes page-wide horizontal scrolling at 320 CSS px with doubled
  text.
- **Labels from the kind alone:**
  - Tool, skill and lens entries say "Observed by Loom". Authored kinds say
    "Reported by the agent, not independently checked".
  - "Reported complete" is never verified. "Host status: error" is the host's
    status for that call, not a failed task.
  - Fingerprint wording per kind:
    - started: "Loom kept a fingerprint of the input, not the input";
    - finished: "… of the input and of the result (or error), not their
      content";
    - skill: "… of the returned content";
    - lens: "… of the lens content".
  - The list's text is marked as an excerpt when `truncated`. The detail's
    text is labelled "Full record".
- **Opening an entry** is an inline disclosure: a native button with its
  expanded state. Focus stays on the button, and no history entry is created
  (DS-004 navigation).
- **Following a link** (reference, start or finish, a task link from Plan view,
  a family link) is a destination. The new history entry records `openedFrom`,
  and the page reads pages until the target entry is covered (at most 1,000
  pages, as for a named return), then focuses it. A named return ("Back to the
  QA entry"), browser Back and Forward reuse ADR-005's reading boundary,
  reading position and `openedFrom` focus rules. Back restores which entries
  were expanded (by entry handle, in history state, never in the address). A
  target no longer found, or a handle refused, gives "This view changed".
- **Redisplay** never reuses a stored answer: every return re-reads through the
  routes.

## 4. Task report to journal entry (ADR-006 Part B)

The Plan route's `progress.last_report` gains `entry: { "session": <Session
handle>, "entry": <entry handle> }` exactly when the deciding report row is a
journal fact of its reporting Session R, judged by **record identity**:

- The Plan route's snapshot identifies the row.
- R is S, or R passes `sessionIsLocal` in a native read before the block (at
  most 50 distinct reporting Sessions per Plan answer).
- In the block the row satisfies every rule in "Whose rows".
- The handles are issued from the shared tables.

Matching by time, agent, kind or text never produces a link. Otherwise the key
is absent, with no placeholder. This lifts ADR-006's limit for reports outside
the live witness: a past report links whenever its Session is admitted here.
The Plan route keeps its other behaviour and adds only this pre-read. Its page
parser gains the optional `entry` key and rejects anything else.

## 5. Coverage note and ADR-008's passage

The journal's fixed coverage note replaces M1's wording. It is identical for
every Session and is part of the page, not the answer:

"Shows what Loom recorded for this Session in this project: tool calls, skill
and review-lens loads, and the agents' own records, oldest first, at the times
Loom recorded them. It does not say where each step ran. Work Loom did not
record, and some kinds of Loom records, are not shown; tool inputs, results and
skill text are not kept. Dispatch prompt unavailable. Return unavailable. This
site does not show which call sent work to a child Session."

The last three sentences are ADR-008's accepted passage, verbatim. When the
answer's `coverage.unreadable` is `true`, the page adds "Some recorded entries
couldn't be read."

## Implementable slice and what stays unmet

The whole decision is one implementable slice on existing sources. It needs no
host capability, capture or user decision:

- **t3-4:** retained journal, entry route, entry handles, references, family
  re-source, Part B in the Plan answer, witness removal.
- **t3-5:** page.

What it cannot deliver, and why:

| Promise | State | Reason | Owner |
| --- | --- | --- | --- |
| Inspect a tool call's input, result or error | **Unmet** | Not retained by Loom; native-only; raw native originals excluded | A capture or host-read change is a user trade-off, raised only if a concrete path needs it (`f2f8bc8e`) |
| BR-010 "inspect an original and return" | **Partly open** | The entry detail is the complete stored Loom record. Whether that counts as the "eligible original" M4 must show is the requirement owner's call; this decision claims no such credit. | Requirement owner (specifier, with the user through General) |
| BR-010 "follow a native assignment into child evidence"; dispatch prompt and subagent return | **Unmet** | ADR-008 | General reports it to the user |
| DS-004 Team panel ("Tools used", "Skills loaded"), overlap strip | **Not in this slice** | Needs a whole-Session aggregate; the entries now carry the facts it needs | A later page increment |
| Legacy assignment and delivery records | **Not shown** | Not journal kinds; covered by the note | — |

## Options considered

1. **Retained rows of the selected Session, no Location claim (chosen).** It
   uses the same authority as Plan view, covers current and past work, and
   needs no capture. Cost: no claim about where a step ran.
2. **Keep the witness for current work and add retained history beside it.**
   Rejected: two sources for one list, with different eligibility,
   qualification and paging. The reader gains only "verified at this Location"
   for current-process rows, which the operator did not ask for.
3. **Retained rows only from Sessions that never moved.** Rejected: there is
   no source for past Locations, so it cannot be decided without guessing.
4. **Persist witness admissions.** Rejected: new retention, and still nothing
   for history recorded before it.
5. **Whole Session unavailable on one classified row (ADR-005 rule).**
   Rejected: one protected record would hide all past work. ADR-006 already
   filters per row with no hint.
6. **Inline full text in every journal page.** Rejected: up to 50 full records
   per page, re-sent on every return.
7. **Cross-Session references unresolved.** Rejected: under an Action,
   reviewers cite other Sessions' observations (`src/store.ts:558–562`). A
   bounded admission read keeps them useful.

## Consequences

- **Positive:**
  - The operator reads current and past work, with tools, skills, lenses,
    host status and the agents' own records.
  - Task reports link to their entries.
  - The witness and its write-path observer are removed.
  - No capture.
- **Negative:**
  - Steps are not attributed to a Location.
  - Each journal page reads the Session's sort keys, up to 100,000 rows.
  - An evicted or restarted entry handle gives "This view changed".
  - Agent-written text is shown as written; arbitrary pastes are not filtered.
- **Neutral:** the catalog, gate, A1 and B1 semantics, and ADR-008 are
  unchanged.

**Reconsider if:**

- a source decision identifies another restricted field, value or lineage;
- Loom starts recording a Location per row (then attribute it);
- Loom retains call content under a new capture decision;
- OpenCode offers an exact reader-scoped native read (ADR-008 triggers);
- or genuine use shows the 100,000-row or 20,000-handle bounds are too small.

## Confirmation

Local, with real Store instances, the real owner, listener and page. The coder
builds these; an independent review follows. Each case pairs a failing input
with a nearby permitted case.

1. **Past work:** a Store written by an earlier owner (a separate process or
   Store object) and read after a restart shows the same facts in the same
   order, with fresh handles. An entry handle from before the restart gives the
   unavailable bytes.
2. **Another worktree:** Session T's rows are in the shared Store, but T is
   local to another worktree. T is not listed and cannot be reached by
   handle. A citation of T's observation is not a link and sets
   `references_unavailable`. A family link to T is not issued. Session S's own
   rows recorded before it moved here are shown, with no Location wording.
3. **Rows before start** are included. No row is written by reading.
4. **Classified row:** it is absent from the list, with no flag or count, and
   the list is byte-identical to the same Store without it. Its entry handle,
   if issued before classification, gives unavailable. With classification not
   admitted, both routes answer unavailable.
5. **Restricted copy:** only classification identifies one at `4c70450`, so
   case 4 covers it. If another identification exists when this is
   implemented, add the case: withheld on first read and on redisplay.
6. **`system` rows** for S (a respondent binding, an answer hand-off, a
   question-dispatch annotation) are never facts.
7. **Hostile and oversized text:** markup, `javascript:` URLs, bidi controls,
   NUL and C0 characters, and 131,072 characters with no space, in a statement,
   context, choice, reason, artifact reference or tool or skill ID, render as
   text only, with no element, link or navigation and no horizontal scroll at
   320 px with doubled text. A row over the byte bound sets `unreadable` and
   is absent.
8. **Cross-Session reference:** a QA under Action A cites an observation of
   admitted Session U. It is linked as `{ session: U's handle }`, and following
   it opens U's journal at that entry. A citation of a non-journal observation
   (workspace lifecycle) is not linked.
9. **Changed between list and open:** a row deleted or rewritten (different
   bytes, same `seq`), or newly classified, after the list makes its entry
   unavailable, and the page shows "This view changed". Rows committed into an
   already-read range refuse the continuation.
10. **Handles:** forged, stale, evicted, from another owner generation, or an
    entry handle paired with another Session's handle: all give identical
    unavailable bytes.
11. **Tool error versus failed task:** a call with host status `error` in a
    task later reported complete shows "Host status: error" and "Reported
    complete"; nothing says the task failed or succeeded. A `completed`
    subagent call says nothing about the child's success.
12. **Start match:** a matched pair links both ways. An unmatched finish shows
    its reason code, and a capture gap shows its qualification.
13. **Task link by identity only:** a completion that is a journal fact of its
    admitted Session gives `last_report.entry`, and following it focuses that
    exact fact. A report from a non-admitted Session gives no `entry`. A
    different row with the same time, agent and kind never produces one.
14. **Navigation:** citing entry → cited entry → named return → Back → Forward,
    at 1280 px and at 320 px with doubled text. Each leg restores the reading
    position, focuses the followed link only on a genuine return, and keeps
    expanded entries expanded.
15. **Wire and parity:** key sets per kind exactly as tabled. No forbidden item
    is in any byte. The programmatic read equals the route field for field. The
    Plan route without task links is byte-identical to ADR-006's.
16. **Coverage:** the note, with ADR-008's passage verbatim, is identical for
    every Session. `unreadable` adds only its fixed sentence.
17. **Family:** a real child, linked both ways, a fork with no link, and a
    child in another worktree with no link. An unqualified host reads and links
    nothing.
18. **Witness removed:** ledger bytes for the same writes are identical before
    and after the removal.

Installed proof belongs to E2E-003 (t3-6). It needs a Session produced in an
earlier server process and read after restart, revalidation of the M1 journey
(now retained) and of the M2 Plan journey, and the cases above that need a real
host: family, error status and the skill content check. Genuine operator work
remains M4.

## Changes to other documents

Applied only when this decision is accepted, with the implementation. General
reconciles indexes and logs.

- **ADR-005:**
  - The status names ADR-007 as the journal's source.
  - "Private committed-writer witness", "Private projection" and "Eligibility
    after the Session moves" become history, superseded for the journal.
  - §B "Fields", "Never in the response", "Hold through send", "Route" and
    "Family links" (conditions 2 and 3) point to ADR-007's tables.
  - A1 and B1 approvals are recorded as kept.
- **ADR-006:**
  - "Task links (Part B)" is realized by ADR-007 §4.
  - The "Limit" paragraph and the "Derived restrictions" row for the live-only
    journal are resolved.
  - The Plan route gains its reporting-Session pre-read.
- **Proposed ADR-007 `b34a4d7`:** superseded by this document; the branch is
  not integrated.
- **DS-004:**
  - Timeline "Entries" and "Evidence" gain what an entry shows and opens, as
    above.
  - The second slice gains a note that the journal is retained (not
    live-only), plus the new coverage wording.
  - The ADR-008 section's "Not yet on the page" is replaced on delivery.
  - The Team panel stays unbuilt.
- **BR-010:** no change in meaning. "Realized by" gains this ADR.
- **ADR-004:** the eligibility table's "Ordinary history" row points here.

## Revision history

- **`881eab3`** (ADR-007, first proposal): offered agent text, verdicts,
  citations and names behind user questions E1 and E2. Failed critic QA
  `9cb5d531`, concern `2827f221`.
- **`b34a4d7`** (ADR-007, second proposal): withheld everything except a
  host-status choice O. Superseded by operator purpose `79c64835`, specifier
  reconciliation `f2f8bc8e` and the retirement of O (`efd9860d`).
- **This document:** a retained journal and an evidence decision under the
  accepted product purpose, with each earlier withholding reason rechecked
  above.
