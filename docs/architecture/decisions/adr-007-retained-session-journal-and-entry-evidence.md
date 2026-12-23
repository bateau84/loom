---
type: Architectural Decision
title: ADR-007 — Build the Session journal from Loom's retained records and open the evidence behind each entry
description: "M3 work trail: the journal reads the selected Session's own retained ledger rows (current and past, across restarts), admitted on every read, with the user's occurrence-bound rule kept for facts this instance witnessed; each entry shows who acted, the tool, skill or lens used, the host status and the agent's records, opens its record and typed evidence links, and returns to the same place; task reports link to their exact entry; ADR-008's fixed passage is shown."
tags: [architecture, history, dashboard, sessions, evidence, journal]
timestamp: 2026-12-23T00:00:00Z
---

**Status:** Accepted for implementation on the static contract of the fourth
revision (`f3d9380`, blob `bd9c3433`; critic QA `57abb4d0` approved it). **Implemented**:
the retained journal, entry route, typed links and task links (t3-4) and the page
that shows them (t3-5). They passed the independent controlled installed review
E2E-003 (assessment `8b81450e`, candidate `92e702e`) within the limits in
"Implementation status", and are **integrated into the local integration line
only: not pushed and not activated**. See "Implementation status". This decision
raised no user question. Every class
below is eligible under existing authority or withheld at a named real
boundary, and the user's rule `8ae14312` is kept in its exact scope.

The contract below is the static decision; it adds no capture, persistence,
Store schema or configuration change. Sources: Loom at
`4c70450648faae8e7ba759ff685a322e143c765d`, whose
`src/` tree equals the gate-passing `229fd72`. The OpenCode facts come from
ADR-005, ADR-008 and the t3-2 research (`5939a3f6`). The SDK's
`SessionListInput.parentID` was read from the installed `@opencode/client`
types that `@opencode/plugin` 2.4.2 uses. Nothing in the decision itself was
observed on an installed host.

This revision corrects the task-link cutoff of `f74055e` (blob `018f666c`)
after critic QA `b585df81` and concern `0f19eeec`. It follows `2f22194`'s
correction after QA `05a5e639` and concern `2015ff05`, which followed QA `3c8ac860` and concern `239d3ca8` on
`72fe4d5` (see "Revision history"). It replaces the two
unintegrated ADR-007 proposals `881eab3` and `b34a4d7`.

# Build the Session journal from Loom's retained records and open the evidence behind each entry

## Decision

The Session journal on the local site is read from **the selected Session's
own rows in the project's Loom Store**, the same retained source Plan view
uses (ADR-006). So a Session that worked in an earlier OpenCode process is
readable after a restart, with every step Loom recorded for it.

**Admission is checked on every read, not once per handle.** A handle is only
an opaque name for the owner's life. If the Session is no longer in this
site's scope when it is read (moved to another worktree, or deleted), the
retained journal is not shown. If this OpenCode instance itself witnessed
facts for it, the journal falls back to exactly what the user's rule
`8ae14312` keeps: those witnessed facts, as the first journal showed them.

Each entry says who acted, when Loom recorded it and what kind of step it was.
For a tool call it adds the tool and the host's status. For a skill or review
lens it adds which one. For an agent's record it adds the start of its text and
any verdict. Opening an entry, in place, shows:

- the record's full authored text, verdict and references, as Loom stored them;
- links along the record's typed relations: a record to the observations it
  cites in the same Session, an answer to its question, a tool finish to its
  start;
- the Action and task the work belonged to.

Following a link and coming back returns the reader to the same entry. In Plan
view, a task's deciding report links to its exact journal entry.

The site never shows tool inputs, outputs or error text, skill text,
fingerprints, native identifiers, the dispatch prompt, the subagent return or
which call started a child. None of them is in an eligible source.

**Example: a past Session after a restart.** Yesterday Session 12 fixed a
cache bug in an OpenCode process that has since stopped. Today the reader opens
the local site and chooses Session 12. The journal, newest first (the two 12:01
entries share a time, so they keep their recorded order), shows:

- "12:21 · reviewer · Reopened · ttl=0 still fails"
- "12:20 · reviewer · QA · fail · Boundary case at ttl=0…"
- "12:15 · reviewer · Review lens loaded · QA · software-engineering"
- "12:09 · coder · Result · Expiry is computed before the clock skew…"
- "12:03 · coder · Skill loaded · systematic-debugging"
- "12:01 · coder · Tool started · bash"
- "12:01 · coder · Tool finished · bash · Host status: error"

Opening the QA entry shows the reviewer's full text, "Verdict: fail", work "Fix
cache expiry › repro", and a link to the bash call it cited, which is in this
Session. The page adds "Only cited records from this Session are linked here."
The reader follows the link. The bash entry says it finished with host status
"error", that Loom matched it to its start when it recorded it, with a link to
the start at 12:01, and that Loom kept only fingerprints of its input and
result. "Back to the QA entry" returns to the QA entry with its
details still open. In Plan view, task "repro" shows "Reopened by reviewer at
12:21 (revision 3)" as a link to the **Reopened** entry: that report decides the
task's status, not the QA record.

## Satisfies

- [BR-010: Installed Session timeline increment](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md),
  as far as this decision delivers it:
  - "eligible retained history as well as eligible current work";
  - "a Session need not have run in the serving process";
  - "who acted, the tools, calls and methods they used, decisions, failed
    attempts, corrections and verification";
  - "selective drill-down to the relevant records … and return to the same
    Session and context";
  - "one programmatically readable EngineeringHistory";
  - "distinguish excerpts from originals and unavailable evidence from
    negative findings";
  - "qualify coverage without exposing protected contents or their existence";
  - "do not imply that unrecorded or unavailable work did not occur".

  **Not satisfied here:** "inspect … permitted originals" for native call
  content, and "follow a native assignment into child evidence" (see
  "Implementable slice and what stays unmet").
- [BR-005: Source evidence and gaps](../../requirements/requirements/learning-retrospectives/br-005-expose-source-evidence-and-gaps.md):
  a fingerprint is described, never presented as content. Text is labelled for
  what it is: an excerpt, authored text as recorded, or not an original.
- [OC-003: Protected source and derived-report access](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md):
  no new capture, retention or export. Classified rows, copies with a known
  restricted lineage, protected stores and native originals are never read into
  an answer.
- [DS-004: Timeline · Entries, Evidence, Recovery and continuity](../../design/design-spec/ds-004-loom-ltd-journal.md),
  SC-008 to SC-011, US-008 to US-010 and the prototype
  `docs/design/prototypes/loom-ltd.html`: presentation authority.

Authority on Timeline Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`:

- Operator purpose `79c64835-b98c-4c1f-b826-f0c63d57f39e`.
- Specifier reconciliation `f2f8bc8e-3772-4db9-997e-4c10e4e11cd9`: retained
  history proven separately; no witness reconstitution, stale-handle replay or
  origin claimed from the shared Store; host status in call detail.
- User rule `8ae14312-8009-490c-b9b4-543ee6491cf3`, scoped by
  `3910cd8b-6fc8-4a00-aa0a-211f9386befd`.
- Retirement of the per-field gate `efd9860d`; restricted copies `fbf8137b`.
- `a47d738d` and `cbbab647`.
- A1 `d5148b03` and B1 `6f9cb905`.
- ADR-008 (QA `0a892887`).
- M2 acceptance `6dd7a7c1` and handback `67275b27`.

## Depends on

- [ADR-004 — neutral Session catalog without pairing](adr-004-local-host-session-catalog-without-pairing.md):
  gate, limits, Session handle table, admission predicate and single
  unavailable answer.
- [ADR-005 — witnessed Session timeline](adr-005-live-witnessed-session-timeline.md):
  its witness and §B journal remain the fallback under `8ae14312`. Its wire is
  extended, and A1 and B1 are kept (see "Relation to ADR-005").
- [ADR-006 — Session–Action associations and Plans](adr-006-session-action-associations-and-plans.md):
  same retained-source precedent and exclusions. Its Part B task links are
  realized here.
- [ADR-008 — assignment evidence](adr-008-assignment-prompt-launch-and-return-sources.md):
  its unavailable disposition and fixed passage are unchanged and now shown.

## 1. The retained journal source

### Whose rows

**Which Store (proposed amendment, [ARD-022](../design/ard-022-cross-project-session-discovery.md) decision 5; not implemented).**
Unchanged: "the project Store" is the serving instance's own Store, and only
Sessions admitted as today (`sessionIsLocal` plus the placement snapshot)
are read from it. References issued while a Session was admitted keep
today's answers after it moves away. A Session newly selected from another
directory or project, with no such reference, gets `changed` or the closed
`history-unavailable` body (ARS-025 section 2). No statement that reads its
records runs; only the registry inputs of ARS-024 section 3 are read from
the owner's Store. It is never shown as an empty journal. No other Store is
opened or searched. Reading other Stores would need per-row host-database provenance
(ARD-022 decision 6).

A row belongs in Session S's retained journal when **all** of these hold, in
one read snapshot of the project Store, and its `seq` is at most the read
boundary M (see "Admission, read boundary and freshness"):

| Rule | Why | Source at `4c70450` |
| --- | --- | --- |
| `session_id = S` | Loom writes `session_id` from the host's tool context or hook event of the Session that ran the call or the Loom write | `src/store.ts:520–534`; `src/context.ts:333,345`; `src/plugin.ts:2549,2656`; index `ledger_session`, `src/store.ts:143` |
| `agent` is not `system` | Loom writes `system` rows for S while serving **another** Session's operation (respondent binding, answer hand-off, question-dispatch annotation). They are not S's work. | `src/collaboration.ts:342,448`; `src/question-routing.ts:110` |
| Not semantically classified | Protected (enriched) material. It is filtered in SQL, so its body never crosses the driver (ADR-006). | `src/semantic-reader.ts:24–31,126`; `src/engineering-history.ts:478–481` |
| A journal kind | Tool started; tool finished (`completed` or `error`); skill loaded; review lens loaded; claim; result; concern; assessment; QA; completion reported; reopened; question; answer. Other observation phases and the legacy assignment and delivery kinds are not entries. | `src/engineering-history.ts:406–421`; `src/model.ts:9` |
| Readable | Within the Store's own size bound (`PROCESSING_LIMITS.recordChars × 3` bytes, `src/model.ts:17`). Valid JSON whose `id`, `session_id` and `kind` equal the row's columns. A canonical `created_at`. List fields of the expected type. | — |

A row that fails "readable" is **left out silently**. In particular, a row whose
bytes contradict its own `session_id` column is not assumed to be S's. An
unreadable row's JSON cannot be classified (the classification trigger needs
valid JSON, `src/semantic-reader.ts:29`), so naming it could hint at a
restricted row. The fixed coverage note covers it instead: "records it cannot
read are not shown". There is no flag, count or position.

**No origin claim.** The Store is shared by every worktree and Location of the
project: its path comes from the project identity alone
(`src/plugin.ts:414–416`). Rows record no Location. S's rows recorded while S
was in another worktree **before** the read boundary are S's own work and are
shown, but the journal never says where a step ran. Rows of any other Session
are never in S's journal.

**Past and current alike.** Rows recorded before this OpenCode process started
are included. Reading writes nothing and backfills nothing.

### Admission, read boundary and freshness

A handle from the shared table (`src/session-catalog.ts:46–67`) is an opaque
name, valid for the owner's life. **It is not admission.** Every journal read,
entry read and task-link check first establishes admission for that read:

1. **Read boundary.** Synchronously read M = the Store's largest ledger `seq`.
   This is a plain read; nothing is released.
2. **Admission.** Asynchronously, `ctx.session.get(S)` must return S, and
   `sessionIsLocal` must accept it: same project, same workspace, and the
   current directory is this owner's directory (`src/plugin.ts:501–505`).
   The "same workspace" clause is not enforced by native reads at the 2.5.1
   pin (`dbf8781c`); [ADR-011](adr-011-database-workspace-admission.md)
   (proposed; its route composition is on a release-candidate branch, supports P1
   only, is partly qualified in isolation (see its "Evidence to date") and is not
   activated) adds a placement snapshot after this `get`,
   and an unavailable snapshot counts as a failed admission (read error).
3. **Release block.** Synchronously: if admission held, the answer includes
   only S's rows with `seq ≤ M`. If admission failed (moved, deleted, read
   error), see "The occurrence-bound fallback".

**What this guarantees, and what it does not.**

- A row committed after step 1 is never in this answer.
- If S had already moved away when step 2 ran, no retained row is shown.
- So a Session that moved away and then recorded new work at its new Location
  cannot add that work to this site's answer: the next read sees the move.
- **There is no fence.** The host offers plugins no synchronous current-location
  read. A move commits in OpenCode's database and reaches plugins only
  asynchronously (ADR-005 "Why a rule and not a host check", finding
  `b81d0274`).
- A move between step 2 and the hand-over is therefore not detected by that
  answer. That answer contains only rows with `seq ≤ M`, all committed before
  admission was confirmed. No answer claims to be current when sent (ADR-006
  "Snapshot"). The `parentID` immutability argument of ADR-005 §B applies to
  family relations only. It is not a location fence and is not used as one.

Archive and rename do not change `sessionIsLocal`, so the retained journal of
an archived or renamed Session stays readable, as the catalog lists it.

### The occurrence-bound fallback (`8ae14312`, kept)

The user's rule: a fact this serving instance has witnessed and verified for a
Session stays eligible at the Location where it was recorded for the rest of
the instance's life, despite a later move, archive, rename or deletion
(`8ae14312`, scoped by `3910cd8b`). That rule is **kept exactly**. It does not
retire with this refactor, and it is not extended to unwitnessed rows:

- The witness of ADR-005 stays as it is, admitting only rows this instance's
  bound routes committed.
- When admission fails for a handle the owner already issued, and the witness
  has admitted rows for S, the journal answers with ADR-005 §B's journal for S,
  exactly as M1 shipped it. The facts are the witness-verified rows, each with
  kind, recorded time and agent only, ordered and paged as before. There is no
  `entry` key and no detail, and family links follow §B.
- The page shows the fixed qualification "Showing only what this OpenCode
  instance itself recorded for this Session." It names no reason: a move, a
  deletion and a read failure look the same (`3910cd8b`: no placeholders,
  counts, labels or edges that expose native deletion).
- If the witness has no rows for S, the answer is the single unavailable
  answer.
- A continuation from the retained journal is refused after a switch to the
  fallback, and the reverse, so the page shows "This view changed".

Consequence: the witness is **not** retired. Its only remaining purpose is this
fallback. Its cost is unchanged.

### Classification state

If the classification is not admitted for the current schema generation, a
clean row cannot be told from a restricted one. The retained journal, the entry
route and task links then answer as if unavailable, as ADR-006's actions route
does. The fallback keeps ADR-005's own behaviour. No whole-ledger revalidation
runs inside a request.

### Order, paging and bounds

- Facts are ordered by recorded time (newest first, amended: see below), then
  by `seq` (a stable place inside a tie, not an order claim). Ties are judged
  over the whole Session. A page of 50 never ends inside a tie group unless the
  group alone is longer than a page. The tie rule is ADR-005's, unchanged.
  **Amendment (BR-010 at `450a3c77`, ARS-025 sections 3 and 4.2 at
  `1836c658`, DS-004 at `4772bec3`):** the direction of recorded time is
  newest first across pages, below a fixed upper edge set by the first page.
  Only the direction and that edge change here; admission, the retained rows,
  the `seq` order inside a tie, the bounds below and the sealed handles are
  unchanged. ARS-025 owns the wire.
- Times from earlier processes and other worktrees are wall-clock times of
  different processes. They are labelled "recorded by Loom", never execution
  time or causation.
- A continuation keeps ADR-005's `consumed` check, computed over `(seq,
  recorded_at, tied, id, kind, agent, stored byte length)` of the range already
  read. Work committed into that range, or a row in it changing size, refuses
  the continuation and the page shows "This view changed".
- **Bound:** 100,000 journal rows per Session
  (`ENGINEERING_HISTORY_LIMITS.records`, `src/engineering-history.ts:100`).
  Beyond that the retained journal is unavailable, with the single answer. Its
  sort keys and list fields are read in SQL (`json_extract`, `substr`). Only the
  returned facts' bodies are parsed.

### Relation to ADR-005 (witness and §B)

| Part of ADR-005 | Disposition |
| --- | --- |
| Private witness, Store insert observer, `witness.bound` | **Kept**, for the fallback only |
| `sessionTimeline` and §B journal | **Kept** as the fallback answer, unchanged |
| Occurrence-bound rule `8ae14312` | **Kept** in its exact scope (witnessed facts only) |
| §B wire for an admitted Session | **Extended:** `scope` and per-kind fact keys (see "3. Routes and wire") |
| A1 agent rule | **Kept** for every agent label |
| B1 family links | **Kept**, conditions restated in "Family links" |
| "Never in the response" | For an admitted Session, replaced by the class table below. Native IDs, record IDs and ledger positions remain never sent. |
| Coverage wording | Replaced by "5. Coverage note" |

### Family links (B1)

B1 (`6f9cb905`): a Parent or Child link appears only when **each journal is
independently eligible**, excluding forks. Reads run before the block, only
when the host profile for the exact reported `ctx.app.version` lists the
`dashboard-family` capability (`hostCapability`, `src/host-version.ts`,
[ADR-012](adr-012-opencode-host-compatibility-profiles.md); when this ADR was
accepted the gate was an equality test against the single constant
`QUALIFIED_OPENCODE_HOST`, `2.5.1`, which no longer exists):

- **Parent:** `ctx.session.get(S)` gives `parentID` with no `fork`. Then
  admission (`get` and `sessionIsLocal`) of the parent.
- **Children:** `ctx.session.list({ project, directory, parentID: S, limit: 50
  })`, the call `src/plugin.ts:530` already makes. A row counts when its
  `parentID` is S, it has no `fork`, and it passes `sessionIsLocal`. Whether
  this list is complete on the 2.5.1 host is **[unverified]**, so no
  completeness is claimed.
- **In the block, for each target:** its retained journal is eligible in the
  same snapshot. That means classification admitted, at most 100,000 journal
  rows (an indexed count), and admission held in this request. Only then is the
  handle issued.

When S itself is in the fallback, links follow §B's witness conditions instead.
A failed read, a fork, an over-bound target or a full handle table omits only
that link, with no placeholder or count. A link states family only (ADR-008).

## 2. Evidence classes

"Shown" means sent on the wire and rendered as inert text, for an admitted
Session. The last column rechecks proposal `b34a4d7`'s reason.

| Class | Field | Disposition | Source | Earlier reason, rechecked |
| --- | --- | --- | --- | --- |
| **Attribution** | Configured agent ID | Shown, A1 rule | row `agent` | Unchanged |
| | Recorded time | Shown, labelled "recorded by Loom" | row `created_at` | Unchanged |
| **Authored records** (claim, result, concern, assessment, QA, completion, reopening) | Statement | Detail: the authored text exactly as stored, labelled "Text as recorded". List: the first 200 code points, labelled as an excerpt when cut. | `src/store.ts:577,600`; `src/collaboration.ts:248,257` | "Prose may restate excluded material" is **retired as a withholding reason** under ADR-006 "Independent exclusions" and `fbf8137b`. Ordinary text with no independently identified restriction is shown as written; arbitrary pastes are not detected or certified. Known restrictions are enforced (see "Known restricted lineage"). |
| | Verdict | Shown as the agent's verdict | `src/store.ts:580,600` | Retired: the agent's own reported field, never shown as verified |
| | Artifact references | Shown as inert text, "unverified reference"; never a link, fetched or opened | `src/store.ts:581–582,600` | Retired: authored text |
| | Cited observations (`evidence_ids`) | Typed links within the same Session; cross-Session citations not linked in this increment (see "Evidence links") | `src/store.ts:555–572,594–598` | Edge rule kept, now typed |
| | Work (Action and task) | Action title (current, as in Plan view) and task node ID. Task title and revision only where the row records a revision. | row `action_id`, `node_id`; completion `work_ref`; reopen `plan_revision`; started `work_scope` (`src/collaboration.ts:248,257`; `src/store.ts:430–450`) | The row itself is the ADR-006 `activity` tie |
| | `work_goal`, `previous_report_id`, stored `verification` | Not sent: superseded, internal, or replaced by the page's label | `src/collaboration.ts:249,257`; `src/store.ts:600` | — |
| **Questions and answers** | Question text, context, choice labels, blocking | Shown (the asker's own text) | `src/collaboration.ts:307–309,66–84` | Retired, as for statements |
| | Recipient | Kind; for an agent, role or manual recipient, the configured ID (A1). A Session recipient is "a Session", never a native ID. | `src/collaboration.ts:307–308` | — |
| | Answer text (text answer or cannot-select) and reason | Shown (the answerer's own text) | `src/collaboration.ts:86–97,388–390` | Retired |
| | Selected choice of a multi-choice answer | Shown **only** when its question is linkable in the same read (see "Known restricted lineage"). Otherwise withheld, with fixed wording. | `src/collaboration.ts:99–102,388–390` | New: a copy with a known source |
| | Answer → question | Typed link | `src/collaboration.ts:220–225,386–390` | — |
| | `context_attachments` | Shown as inert strings, "attached references, not resolved"; never links | `src/collaboration.ts:44–48,277,354` | Not a typed relation: the strings are not validated as records at write |
| **Tool calls** | Tool ID | Shown verbatim | host `event.tool`, `src/context.ts:334,346` | "No name authority" retired: the host's tool name at occurrence, and the operator's purpose (`79c64835`, `f2f8bc8e`) |
| | Host status | "Host status: completed" or "Host status: error", never task or assignment success | `src/context.ts:349` | O retired (`efd9860d`) |
| | Matched to its start | From the finish row's own stored `attribution`: what Loom concluded when it recorded the finish, not a current link | `src/store.ts:514–516` | — |
| | Start and finish links | Only when the full pairing predicate holds in the final snapshot (see "Evidence links") | `src/store.ts:481–517`; `src/context.ts:305` | Same-Session by construction (`src/store.ts:485–486`) |
| | Capture gap at start | "Loom's capture had a gap before this call" | `src/context.ts:336` | — |
| | Input, result and error text | **Withheld: not retained.** Digests only, error digested (`src/context.ts:335,348`; `src/plugin.ts:2531–2533`); native-only; raw originals excluded. | — | Real gap plus accepted exclusion |
| | Fingerprint values | **Withheld** | `src/context.ts:335,348` | Real boundary: a digest of a raw native input is a guessing oracle for content the site may not show (`cbbab647`), and it has no reading value without the content (BR-005) |
| | `learning_purpose`, message, call and correlation IDs, observer epoch | Not sent | `src/context.ts:334–336,346–350` | No reading purpose; handles stand in |
| **Skill-load receipts** | Skill ID | "Skill requested: …" | `src/plugin.ts:2541–2551` | "Model-supplied input" retired as a withholding reason: Loom's own observation field, recorded only for a completed skill call that returned content, not the raw input part |
| | Content check | "Included the installed skill text when Loom checked", "did not include", "not checked" | `src/plugin.ts:2543–2555` | "Second source" retired: Loom recorded the comparison at occurrence in the same row |
| **Review-lens receipts** | Lens and skill ID | Shown | `src/plugin.ts:2657` | As for skill IDs |
| **Native child evidence** beyond family | — | **Withheld: native-only** | ADR-008; `5939a3f6` | Unchanged |
| **Dispatch prompt, return, launch receipt, binding** | — | **Withheld** (ADR-008) | ADR-008 | Unchanged |
| **Native originals, primary transcript** | — | **Withheld** (`cbbab647`, `a47d738d`) | `src/plugin.ts:1545–1557` | Unchanged |
| **Protected or enriched material** | Classified rows; learning and evaluation stores | **Never read** | `src/semantic-reader.ts:24–31` | Unchanged |

### Evidence links

A link exists only along a **typed relation that Loom validated at write**, and
only when the same rule holds again on this read:

| Relation | Validated at write | Checked again on every read, in the final snapshot |
| --- | --- | --- |
| Record → cited observation (`evidence_ids`) | The target is an existing observation. A record under an Action may cite any observation of that Action. A Session-only record may cite only unscoped observations of its own Session (`src/store.ts:555–572`). | **Same Session only in this increment** (see "Cross-Session citations"). The target row is a journal fact of the **same Session**, kind `observation`. If the citing row has an `action_id`, the target's `action_id` equals it. If not, the target has no `action_id`. |
| Answer → question (`question_id`) | The question exists and its scope is admitted (`src/collaboration.ts:220–225`). The answer takes the question's `action_id` and `node_id` (`src/collaboration.ts:388`). | The target row is a journal fact of kind `question` with that `id` and the same `action_id`. Exactly one candidate exists, named by the answer row itself (see "Release blocks"). |
| Finish ↔ start (tool call) | Loom's pairing rule (`src/store.ts:481–517`). | The **pairing predicate** below, the same for both directions. |

A target **is a journal fact** when it satisfies every rule of "Whose rows",
including `seq ≤` its Session's read boundary, in an admitted Session whose
journal is within the 100,000-row bound.

**Pairing predicate (tool start and finish).** Loom paired a finish F with a
start S at write only when all of these held for the same Session:

- exactly one start existed with F's correlation key;
- no finish existed for it yet;
- the observer epoch was the same;
- the start had no capture gap;
- the start's Session and agent equalled the finishing call's;
- the input digests were equal.

The correlation key is a digest of Session, message, call and tool,
`src/context.ts:305`. Loom then stored `start_id` and `attribution:
"captured-at-start"` (`src/store.ts:485–497,514–516`). A link between F and S,
in **either** direction, is shown only when **all** of the following hold in
the final snapshot:

1. F and S are both journal facts of the same admitted Session.
2. S is an `observation` with phase `started`, F one with phase `finished`, and
   `S.seq < F.seq`.
3. `F.data.attribution === "captured-at-start"` and `F.data.start_id === S.id`.
4. `S.agent === F.agent` (the row-level `agent`).
5. These stored fields are equal in S and F: `correlation_key`,
   `observer_epoch`, `input_digest`, `tool`, `message_id`, `call_id`.
6. `S.data.capture_gap` is not `true`.
7. In the same Session, S is the only started row with that `correlation_key`,
   and F is the only finished row whose `start_id` is S's ID and whose
   attribution is `captured-at-start`.

The predicate is evaluated once per pair and used for both F's `start` link and
S's `finish` link, so the two directions always agree. A start rewritten under
the same ID (same `seq`) with a different agent, input digest or any field in
5 fails it, and both links disappear.

**Historical report versus current link.** `matched` on F is F's **own stored
attribution**: what Loom concluded when it recorded the finish. The page words
it "Loom matched this to its start when it recorded it". `start` (on F) and
`finish` (on S) are links that hold **now**. When `matched` is `true` but the
predicate fails (the start is removed, rewritten, restricted, unreadable or
ambiguous), the detail has `matched: true` and `start: null`, with identical
bytes whatever the cause. No reason is given.

**Cross-Session citations: not navigable in this increment.** A record under
an Action may cite an observation recorded in another Session. Linking it would
need that Session's admission, a native read. The citing record may name up to
100 observations (`src/store.ts:579`), across many Sessions. Any bounded
selection of which Sessions to probe could depend on a hidden target: one cited
Session out of scope, or a cited row classified during the reads, changes which
of the others get probed. So the entry route makes **no** native read for
citations, and links only same-Session citations, decided in the final
snapshot. The detail's bytes for a record are then identical whatever the
state of any cited row in another Session: admitted or not, present or
removed, classified or not. Every authored detail carries the same fixed
sentence: "Only cited records from this Session are linked here."

*Impact:* a reviewer's QA citing a coder's tool call in another Session shows
the QA text and its same-Session links only. The reader reaches the coder's
Session from the Session list or a family link, but not by following the
citation. No accepted acceptance criterion names cross-Session citation
navigation. BR-010's work trail to a permitted tool call and its evidence (M4)
can be shown within one Session. *Required to add it later:* a probe set fixed
by the citing record alone, independent of every target's state. One example is
probing every distinct cited Session (at most 100) with no selection; it would
have its own cost decision.

**No denied-dependent hints.** No answer carries a flag, count, reason or slot
that depends on a target's state. A target that fails any rule is simply not
linked.

### Known restricted lineage

A field or value independently identified as restricted stays restricted
wherever it is reused (`fbf8137b`). At `4c70450` two identifications apply to
the journal:

1. **Classification** of a row: such rows are excluded.
2. **A selected choice copied into an answer.** A multi-choice answer stores
   the chosen label copied verbatim from its question, together with the
   question's ID (`src/collaboration.ts:99–102,388–390`). That label's lineage
   is known. It is shown only when, in the same read, the answer → question
   link holds. That means the question is an unclassified journal fact of an
   admitted Session within bound, and its stored choice with that `choice_id`
   has exactly that label.

   Otherwise the answer's `text` is `null` in the detail and its list excerpt
   is `null`, and the page says "The chosen option is shown with its question."
   The words are the same whether the question is restricted, removed or out of
   scope. The answer's own `reason` is the answerer's text and is shown. This is
   checked again on every read, so a question classified later withholds the
   copy on the next read and on redisplay.

The list never carries an excerpt for a multi-choice answer, so the list cannot
depend on the question's state.

Arbitrary pastes with no identified lineage are not detected, filtered or
certified (ADR-006, `fbf8137b`). Ledger writers are limited to
`src/store.ts`, `src/collaboration.ts`, `src/question-routing.ts`,
`src/workspaces.ts`, `src/semantic-domain.ts` and `src/plugin.ts`, and the
learning and evaluation modules do not write the ledger. If a source decision
later identifies another restricted lineage, the owner must withhold it on
first read and on redisplay, or that disclosure does not ship.

### What an opened entry is, and is not

- **Authored text** (statement, question, context, choices, answer, reason,
  artifact references, attachments) is shown exactly as stored: complete, never
  cut, never normalized. It may itself contain paths, identifiers or quoted
  output that the agent wrote; that text is not filtered.
- **The entry is a filtered representation** of Loom's stored record. It omits
  Loom-supplied fields: IDs, digests, `work_goal`, the stored `verification`
  text and internal markers. The page labels the detail "Loom's record of this
  step (some stored fields are not shown)".
- **It is not an original** of the work. For a tool call, the original input
  and result are unavailable. For an authored record, the stored text is the
  agent's report, not independent evidence.

## 3. Seam, routes and wire

### Owner and projection

- **Owner:** `src/session-journal.ts` (`createSessionJournal`) keeps the
  ordering rule: synchronous boundary read, asynchronous host reads, then one
  synchronous block. It receives the shared Session handle table, the
  entry-handle codec (below), the Store's `EngineeringHistory`, the witness
  (for the fallback), the native `get` and `list` reads, `sessionIsLocal`, the
  host-version flag and the lifetime signal.
- **Projection:** new owner-only, synchronous, read-only `EngineeringHistory`
  methods, each inside one `withOwnerSnapshots` read:
  - `sessionJournal({ session_id, boundary, after?, limit? })`: an ordered page
    of retained facts with list fields, the `consumed` position, and each
    returned fact's `record_id`, `seq` and the SHA-256 of its stored bytes.
  - `sessionEntry({ session_id, boundary, record_id, seq, sha256, admitted })`:
    one fact's detail from the same row, after checking it is still a journal
    fact of S with the same `seq`, `id` and SHA-256. It resolves typed links
    and the copied-choice rule in the same snapshot.
  - `journalEligible({ session_id, boundary })`: the bound and classification
    check used for every link target.
- **Released shapes:** `releasedFact` and `releasedEntry` are the only
  functions that turn projection results into wire objects. The routes are the
  programmatic read (ADR-006 precedent, `a47d738d`).
- `sessionTimeline` and the witness stay, for the fallback.

### Entry handles

An entry handle is **self-contained and authenticated**, not a table entry. So
no traversal, eviction or number of entries read can invalidate it:

- **Content:** `{ session, seq, record_id, sha256 }`. `sha256` is the SHA-256 of
  the row's stored bytes when issued.
- **Encoding:** sealed with AES-256-GCM under an owner key made at start and
  kept in memory. The nonce is derived from an HMAC of the content under a
  second owner key, so the same row with the same bytes always gets the same
  handle for the owner's life. The result is base64url text of at most 256
  characters.
- **Never readable from outside:** no sequence, record ID or count can be read
  from a handle. Forging one is not possible without the key.
- **Accepted only** together with the Session handle of the same Session.
- **Version binding:** a row whose bytes changed has a different SHA-256, so
  the old handle fails its check.
- **Restart:** a new owner has new keys, so every old handle gives the single
  unavailable answer.
- **One codec**, next to `createSessionHandles`, used by the journal, the
  entry route and Plan view.

### Reachability of a link target

A link (typed relation, family link or task link) is issued only when its
target is a journal fact of an eligible journal **in the same snapshot**, as
defined above. Following a link, the page reads the target journal from its
first page until the target handle appears. The page cap now follows the
journal bound: reading stops when the target appears, when the journal ends, or
when 100,000 facts have been read. Pages are never empty before the end, so an
unchanged journal within bound always reaches its target. If the target is not
found (the journal changed, the row was removed or reclassified, or admission
failed), the page shows "This view changed". The same rule replaces ADR-005's
1,000-page cap for named returns. Cost: reaching a late entry of a very long
journal takes one request per page read.

### Journal route (extended)

`POST /catalog/session/timeline`, body `{ "handle": string, "continuation"?:
string }`, unchanged.

```json
{
  "session": { "handle": "…", "title": "Fix cache expiry" },
  "scope": "retained",
  "parent": null,
  "children": [],
  "facts": [
    { "kind": "tool-finished", "recorded_at": "2026-12-15T12:01:07.000Z", "agent": "coder",
      "entry": "…", "tool": "bash", "status": "error" },
    { "kind": "qa", "recorded_at": "2026-12-15T12:20:00.000Z", "agent": "reviewer",
      "entry": "…", "verdict": "fail", "excerpt": "Boundary case at ttl=0 …", "truncated": true }
  ],
  "continuation": null
}
```

`scope` is `retained` or `this-instance`. With `this-instance` (the fallback),
the facts are exactly §B's (`kind`, `recorded_at`, `agent`) and nothing else.
With `retained`, every fact has `kind`, `recorded_at`, `agent` and `entry`, and
per kind adds:

| Kind | Added keys |
| --- | --- |
| `tool-started` | `tool` |
| `tool-finished` | `tool`, `status` (`completed` or `error`) |
| `skill-loaded` | `skill` |
| `review-lens-loaded` | `lens` (`assessment` or `qa`), `skill` |
| `claim`, `result`, `concern`, `completion-reported`, `reopened`, `question` | `excerpt`, `truncated` |
| `assessment`, `qa` | `verdict`, `excerpt`, `truncated` |
| `answer` | `excerpt` (`null` for a multi-choice answer), `truncated` |

`excerpt` is the first 200 Unicode code points of the statement, question text
or answer text, and `truncated` says whether it was cut. `parent` and
`children` are on the first page only, as in §B.

### Entry route (new)

`POST /catalog/session/entry`, body `{ "handle": string, "entry": string }`
(at most 1 KiB), behind the same gate and limits. Only for `scope: retained`.

```json
{
  "session": { "handle": "…", "title": "Fix cache expiry" },
  "entry": {
    "kind": "qa", "recorded_at": "2026-12-15T12:20:00.000Z", "agent": "reviewer",
    "work": { "action": "Fix cache expiry", "task": "repro", "task_title": null, "revision": null },
    "text": "Boundary case at ttl=0 is not handled …",
    "verdict": "fail",
    "references": ["tests/cache.test.ts"],
    "links": [ { "session": null, "entry": "…", "kind": "tool-finished", "recorded_at": "…" } ]
  }
}
```

Every detail has `kind`, `recorded_at`, `agent` and `work`. `work` is `null`,
or an object with `action` and `task`, plus `task_title` and `revision` where
recorded, each `null` when absent. Per kind:

| Kind | Added keys |
| --- | --- |
| `claim`, `result`, `concern` | `text`, `references`, `links` |
| `assessment`, `qa` | the same, plus `verdict` |
| `completion-reported` | `text`, `references` |
| `reopened` | `text` |
| `question` | `text`, `context`, `choices`, `blocking`, `recipient` (`{ "kind": "agent" \| "role" \| "dispatcher" \| "user" \| "session" \| "manual", "agent": string \| null }`), `attachments` |
| `answer` | `text` (`null` when a selected choice is withheld), `reason` (string or `null`), `question` (link or `null`), `attachments` |
| `tool-started` | `tool`, `capture_gap`, `finish` (link or `null`) |
| `tool-finished` | `tool`, `status`, `matched` (boolean, from the row's own attribution), `start` (link or `null`), `unmatched` (`null` or one of `capture-gap`, `ambiguous-host-call`, `missing-start`, `already-finished-host-call`, `observer-restarted`, `actor-mismatch`, `input-mismatch`, `other`) |
| `skill-loaded` | `skill`, `content_check` (`included`, `not-included` or `not-checked`) |
| `review-lens-loaded` | `lens`, `skill` |

A **link** is `{ "session": <Session handle> | null, "entry": <entry handle>,
"kind": …, "recorded_at": … }`, with `session` `null` for the same Session.
`links` lists the record's linkable **same-Session** cited observations in
their stored order; `session` is then always `null`. The `question` link of an
answer may carry another Session's handle. `start` and `finish` are present only
when the pairing predicate holds. `unmatched` takes the
code before the first `;` of the stored attribution; an unknown code is
`other`.

Never in any answer: record IDs, `seq`, Store IDs, native Session, message or
call IDs, correlation keys, digests, `learning_purpose`, `work_goal`, the stored
`verification` text, error text, any native content, or any count of omitted
links.

### Release blocks and hold-through-send

**Journal route:**

1. Boundary M (synchronous).
2. Asynchronously: admission of S, and family reads on a host whose profile lists `dashboard-family`.
3. One synchronous block, with no `await`, callback or timer:
   - owner live; handle and continuation resolve;
   - choose `retained` (admitted) or `this-instance` (not admitted, witness
     rows) or unavailable;
   - project in one snapshot;
   - check each family target's eligibility and issue handles;
   - serialize, and hand to the response.

**Entry route:**

1. Boundary M, and, only for an `answer`, a synchronous pre-read of its own
   `question_id` row's Session (classified rows excluded in SQL). That is at
   most one candidate, named by the answer row itself, with no selection.
2. Asynchronously: admission of S, and, when the question's Session Q differs
   from S, admission of Q (with Q's boundary read first). At most two native
   reads. No native read is made for citations.
3. One synchronous block:
   - owner live; both handles resolve and match;
   - S admitted;
   - `sessionEntry` in one snapshot;
   - same-Session citation links, the pairing predicate, and the question link
     and copied-choice checks, all in this final snapshot;
   - serialize, and hand to the response.

Any failure gives the single unavailable answer, and a malformed body gives an
empty 400. A row removed, rewritten or reclassified after a list makes its
entry unavailable on open, and the page shows "This view changed".

### Page: rendering, labels and navigation

- **Inert text:** text nodes only, never HTML, link targets or automatic links.
  Each field is bidirectionally isolated and wraps at any character, with no
  page-wide horizontal scroll at 320 CSS px with doubled text.
- **Session names:** every `session`, `parent` and `children` identity is
  ARS-022's `{ handle, title }`: the exact native title from this request's
  admitting record, or `null` shown as **Title unavailable** (always `null`
  with `this-instance`). Handles alone identify Sessions (ADR-010; first
  shipped as "Session N" labels).
- **Labels from the kind alone:**
  - "Observed by Loom" or "Reported by the agent, not independently checked".
  - "Reported complete" is never verified. "Host status: error" is the host's
    status for the call, not a failed task.
  - Fingerprint wording:
    - started: "Loom kept a fingerprint of the input, not the input";
    - finished: "… of the input and of the result (or error), not their
      content";
    - skill: "… of the returned content";
    - lens: "… of the lens content".
  - The list text is marked as an excerpt when `truncated`. The detail's
    labels follow "What an opened entry is, and is not".
- **Scope:** with `this-instance`, the page shows its fixed qualification, no
  entry buttons and no links other than §B family links.
- **Opening an entry** is an inline disclosure: a native button with its
  expanded state, focus kept on it, and no history entry.
- **Following a link** (typed, family or task link) is a destination, with
  `openedFrom` and a named return. Back, Forward and named returns reuse
  ADR-005's reading boundary, reading position and focus rules, with the
  traversal limit above. Back restores expanded entries by entry handle, in
  history state and never in the address. Every return re-reads.

## 4. Task report to journal entry (ADR-006 Part B)

> **Superseded in part for the registry's handles:** ARS-024 section 9
> rules 2 and 5 replace condition 2's "R is S" branch and condition 4's
> shared Session table. Every reporter, the viewed Session included, needs
> its own fresh admission and a matched report. Where this lands on the
> Plan wire is
> [ARS-025 section 11.3](../spec/ars-025-family-dashboard-projection-and-wire.md)
> (review pending). Until that integration, the legacy route below is
> what is implemented. The cutoff and the roster rules are unchanged.

The Plan answer's `progress.last_report` gains `entry: { "session": <Session
handle>, "entry": <entry handle> }` exactly when:

1. The deciding report row (the `completion` or `reopen` that Loom's progress
   derivation selects, `src/collaboration.ts:452–530`, `deciding` at 466) is identified by
   its record identity in the Plan route's snapshot. Matching by time, agent,
   kind or text is never used.
2. Its Session R is S, or R's admission was read before the block, with R's
   boundary read first.
3. In the block, the row is a journal fact of R's eligible retained journal
   (every rule above, within bound).
4. The handles are issued from the shared Session table and the entry codec.

**Which task positions are considered, fixed by the visible answer.** The
reporting Session is **not** a visible field of `last_report` (ADR-006: kind,
revision, agent and time only). So the cutoff must not depend on how many
reporting Sessions there are, or on which of them are eligible. The rule runs
in this order:

1. **Count the positions.** P is the number of task positions (Plan nodes) whose
   `progress` carries a `last_report` in the Plan answer otherwise built. P is
   fixed before any reporting Session is resolved, deduplicated or probed, and
   before any target's eligibility is looked at. It does not depend on hidden
   state:
   - If any `completion` or `reopen` row of the Action is classified, Loom's
     progress derivation fails and ADR-006 withholds the whole Plan's progress,
     so there is no `last_report` and P is 0.
   - When progress is shown, every deciding row is unclassified, and each
     position's report is already visible.
2. **Cutoff.** If P is more than 50, the answer carries **no** task links. No
   reporting Session is resolved or probed. This depends only on P.
3. **Otherwise, every one of the P positions is considered.** None is dropped
   or chosen. Their reporting Sessions are resolved from the deciding rows and
   deduplicated **for efficiency only**: one admission read per distinct
   Session, at most 50, before the block. Each position then gets `entry` if,
   and only if, its own deciding row passes conditions 1 to 4 above. A denied,
   out-of-scope or failed reporter omits only the positions it reported. How
   many distinct Sessions there are, and which are denied, changes neither
   which positions are considered nor any other position's link.

Otherwise the key is absent, with no placeholder. Because handles are sealed,
not tabled, a task link to, say, R's 20,001st fact stays valid while the page
reads R's journal to reach it. The Plan route's other behaviour is unchanged,
and its page parser gains only this optional key.

## 5. Coverage note and ADR-008's passage

The journal's fixed coverage note replaces M1's wording. It is identical for
every Session and is part of the page, not the answer:

"Shows what Loom recorded for this Session in this project: tool calls, skill
and review-lens loads, and the agents' own records, newest first, at the times
Loom recorded them. It does not say where each step ran. Loom's records can be
incomplete: work it did not record, records removed later, records it cannot
read and some kinds of Loom records are not shown, and tool inputs, results and
skill text are not kept. Dispatch prompt unavailable. Return unavailable. This
site does not show which call sent work to a child Session."

The note says "newest first" since the BR-010 amendment named above (it said
"oldest first" before). The last three sentences are ADR-008's accepted passage, verbatim. With
`scope: this-instance` the page adds its fixed qualification (above).

An admitted journal with no facts says "Loom has no records it can show for
this Session." It never says that nothing happened. This follows DS-004
"Confirmed empty: use only when coverage supports absence"; Loom's records
cannot support that.

## Implementable slice and what stays unmet

One implementable slice on existing sources. It needs no host capability,
capture or user decision:

- **t3-4:** retained journal with per-read admission and boundary, fallback,
  entry route, sealed entry handles, typed links, copied-choice rule, family
  eligibility, Part B.
- **t3-5:** page.

| Promise | State | Reason | Owner |
| --- | --- | --- | --- |
| Inspect a tool call's input, result or error | **Unmet** | Not retained; native-only; raw originals excluded | A user trade-off, raised only if a concrete path needs it (`f2f8bc8e`) |
| BR-010 "inspect an original and return" | **Unmet** by this decision | The entry is Loom's filtered record, not an original; no credit is claimed | Requirement owner (specifier, with the user through General) |
| BR-010 "follow a native assignment into child evidence"; prompt and return | **Unmet** | ADR-008 | General reports it to the user |
| A moved or deleted Session's retained history at this site | **Limited** to `8ae14312`'s witnessed facts | Admission is per read; another instance's site is out of scope (ADR-004) | — |
| Links through `context_attachments` | **Not offered** | Not a validated relation | — |
| Following a citation into another Session | **Not in this increment** | A probe set chosen among cited Sessions can depend on hidden targets (see "Cross-Session citations") | A later decision with a target-independent probe set, if genuine use needs it |
| DS-004 Team panel, overlap strip | **Not in this slice** | Needs a whole-Session aggregate | A later page increment |
| Recorded tool-call and skill-load counts of a Session and its direct children | **Backend and page built locally; not proven installed** | [ARS-020](../spec/ars-020-session-skill-load-statistics.md) counts only facts under this decision's one fact rule, at one boundary, with counts shown as not counted when Loom recorded nothing. It adds no capture, retention or schema, and it says nothing about dispatches, durations, file edits or skill application | Installed proof of ARS-020 and its page |

## Implementation status

What is built, and what is not (system facts; the review and gate record is in
the Loom Action `e3d57090-6332-4e77-9edf-b81ef452a3a5`).

| Part | State |
| --- | --- |
| Owner and projection (t3-4): `src/retained-journal.ts`, `src/session-journal.ts`, `src/session-catalog.ts`, `src/session-actions.ts`, `src/engineering-history.ts` | Built. The journal route reads a Session's retained rows with `scope: retained` and the per-kind keys above, admitted on every read, with the `this-instance` fallback kept for a Session that left scope. The entry route opens one entry by a sealed handle. Typed links, the copied-choice rule, family eligibility and Part B task links (one roster of deciding reports per Plan answer; a roster that cannot be settled is the single unavailable answer) are implemented. One rule decides whether a stored row is a journal fact, and the row bound, the page, an entry, every typed relation and the pairing counts all use it. The accepted wire is the one in "3. Routes and wire". |
| Page (t3-5): `src/dashboard-page.ts` | Built. Closed readers for the retained wire, **Entry details** in place, links with a named return, task report links, the fixed coverage note with ADR-008's passage, the out-of-scope fallback, and a fresh read on Back, Forward and Plan to Timeline with the opened entries restored by handle. DS-004 "Fourth slice" describes what a reader sees. |
| Local proof | Focused native suites compose the real Store, owner, listener and page script (`tests/dashboard-entries-native.test.ts`, the Plan and page suites, and the retained-journal, contract and task-link suites). They show the accepted wire, the Confirmation falsifiers that can be run locally and the page behavior in a fake browser and in a real Chrome smoke. They are local tests, not installed proof. |
| Installed proof | **Passed the independent controlled installed review E2E-003** (assessment `8b81450e`, candidate `92e702e`, run evidence `2c5ccfd4`). The ordinary file-installed plugin ran on stock OpenCode 2.5.1 in an isolated profile; process 1 produced the work through real registered tools and hooks, and the server was stopped and a new process 2 read it back through the retained projection, the listener and a real Chromium at 1280 CSS px and at 320 CSS px with 200% text. The 61 retained facts matched the Store rows in order and field by field; the keyboard journeys (entry details, cited evidence and named return, task report link and Back, Forward) held; a stale handle, a sibling worktree writing to the shared Store, a native loss of admission and a classified row behaved as decided; browsing changed no Loom or native state; ADR-008's passage was shown and no assignment binding was claimed. **Limits:** only the model provider was substituted (deterministic, no real inference), no live data; not M4 genuine-work acceptance, not QS-006 or load capacity, not a full WCAG or assistive-technology review, not other hosts or a release. Reading a very long journal and restoring more than 24 deferred details were checked by tests, not at capacity on the installed plugin. |
| Repository gate | Green on `e6e6f3c` (typecheck, `test:core` 438 pass, build, and the four native shards 347, 485, 482 and 420 pass over the 154 `test:native` files, none failing; Node 24.15.0, Bun 1.4.5, private PID and network, pinned dependencies). `e6e6f3c` is the reviewed candidate `92e702e` plus one test-only commit that adds four modules to the copy list of `tests/reload-capture-review.test.mjs`; without it that file's two module-graph cases fail on `92e702e`. The pinned CI's Bun 1.4.2 and Node 22 were not run. |
| Integration | In the local integration line `timeline-integration-e3d57090`, unpushed. |
| Activation | **Not activated.** Whether to activate it is a separate decision. |

**Cost limit (advisory, not a measured browser result).** Deciding the one fact
rule for every page costs about 0.6 s a page at 30,000 facts in the producer's
synthetic long-journal case, against about 0.2 s before the rule was
unified, so reading that journal to its 100,000-fact bound page by page takes
minutes. This decision sets no duration promise ("Order, paging and bounds"),
the page uses a 15-second limit per request and not a limit on the traversal, and
no optimization was applied. Whether a real journal's reading time is acceptable
is a question for the installed review and genuine use, not settled here.

**Limits of what is shown.** The installed claims are those, and only those, of the
controlled run above. The promises in "Implementable slice and what stays unmet"
stay unmet as listed: a tool call's input, result or error, an original, and following
a native assignment into child evidence are not shown.

## Options considered

1. **Retained rows, per-read admission, a read boundary and the `8ae14312`
   fallback (chosen).** It uses the same authority as Plan view, keeps the
   user's rule in its exact scope, and claims no fence or Location.
2. **Admission once per handle (`72fe4d5`).** Rejected: an old handle would
   read work recorded after a move to another worktree (critic `239d3ca8`).
3. **Retire the witness and `8ae14312`.** Rejected: a user rule cannot retire
   with a refactor; only the user can withdraw it.
4. **Generalize `8ae14312` to every retained row.** Rejected: the rule
   covers witnessed facts only (`3910cd8b`).
5. **A FIFO entry-handle table (`72fe4d5`).** Rejected: reading a long journal
   evicted the handle being sought.
6. **Link any reference whose two ends are readable.** Rejected: an
   attachment is not a validated relation, and two readable ends do not prove
   an edge.
7. **An `unreadable` or `references_unavailable` flag.** Rejected: such a flag
   can depend on restricted rows.
8. **Probe up to 8 cited Sessions per entry (`2f22194`).** Rejected: which
   Sessions get probed could depend on a hidden target (critic `2015ff05`). The
   alternative of probing all cited Sessions (up to 100) with no selection is
   left to a later decision.
9. **Link a start and finish by `start_id`, Session and phase alone
   (`2f22194`).** Rejected: a start rewritten under the same ID would still
   link. The full pairing predicate is required in both directions.
10. **Cut task links off at 50 distinct reporting Sessions (`f74055e`).**
    Rejected: the reporting Session is not visible, so two denied reports from
    one Session or from two decided whether 49 eligible siblings were linked
    (critic `0f19eeec`). The cutoff counts visible positions instead.

## Consequences

- **Positive:**
  - Current and past work is readable, with tools, skills, lenses, host status
    and the agents' records.
  - Typed links, and task links that survive long journals.
  - The user's rule kept exactly. No capture, no fence claimed.
- **Negative:**
  - One more native read per request (admission), plus at most one for an
    answer's question and at most 50 for task links. Cross-Session citations
    are not navigable in this increment.
  - The witness stays, for the fallback only.
  - Reaching a late entry in a long journal costs one request per page.
  - A Session that moves away loses its retained journal at this site and keeps
    only witnessed facts.
  - Agent-written text is shown as written.
- **Neutral:** the catalog, gate, A1 and B1 semantics, and ADR-008 are
  unchanged.

**Reconsider if:**

- a source decision identifies another restricted lineage;
- Loom records a Location per row;
- OpenCode offers a synchronous current-location read (then a fence becomes
  possible);
- the user withdraws or changes `8ae14312`;
- genuine use shows the 100,000-row bound is too small.

## Confirmation

Local, with real Store instances, the real owner, listener and page. The coder
builds these; an independent review follows. Each case pairs a failing input
with a nearby permitted case.

1. **Past work:** a Store written by an earlier owner and read after a restart
   shows the same facts in the same order. A handle from before the restart
   gives the unavailable bytes.
2. **Move after admission:** S is read once. It then moves to another worktree
   and records new rows there. The next read through the old handle has
   `scope: "this-instance"` with only witnessed facts, or is unavailable when
   none exist. It contains none of the new rows.
3. **Read boundary:** a row committed after the boundary read but before the
   block is absent from that answer and present on the next read (S still
   admitted).
4. **Another worktree:** Session T is local to another worktree. It cannot be
   listed or reached, is never linked as family, citation, question or task
   report, and no link count changes because of it.
5. **Deletion:** a deleted S with witnessed facts falls back exactly as a move
   does, with the same qualification. Without witnessed facts it is
   unavailable.
6. **`8ae14312` not generalized:** a moved S whose retained rows were never
   witnessed (recorded before this instance started) shows no fact from them.
7. **Rows before start** are included for an admitted S. Reading writes nothing.
8. **Classified row:** absent, with no trace. The list is byte-identical to the
   Store without it. As a same-Session citation target it is not linked, and
   the citing record's detail is byte-identical to the case where the cited row
   was removed. A handle issued before classification gives unavailable.
9. **Copied choice:** a multi-choice answer whose question is linkable shows the
   label. After the question is classified, or when its Session is not
   admitted, the answer shows `text: null` and the fixed wording, on first read
   and on Back. The list never carries its excerpt. The answer's own `reason`
   stays.
10. **Typed, same-Session citation links only:** a citation under Action A to
    an observation of A in the **same** Session is linked. An observation with
    a different `action_id`, a non-observation row and every
    `context_attachments` string are not linked.
10a. **Cross-Session citation parity:** one record under Action A cites nine
    observations of A in nine other Sessions. Every citation is valid at write
    (`src/store.ts:555–572,579`). The cited Sessions vary in four ways: all
    admitted; one in another worktree; one cited row classified (before the
    read and between reads); one removed. The detail bytes are identical in
    all four, no citation is linked, and the entry request makes no native
    read for citations (a counting fake of `ctx.session.get` and `list`
    records only S's own admission read).
10b. **Question link, one probe:** an answer in S to a question in admitted
    Session Q links the question and makes exactly one admission read for Q.
    With Q in another worktree, or the question classified between the
    pre-read and the block, the link and the copied label are absent and the
    bytes are identical in both cases.
10c. **Task-link positions and cutoff.** Native reads are counted with a
    counting fake. "Denied" means the reporter's Session is in another worktree
    or deleted. "Same visible fields" means every `last_report` has the same
    kind, revision, agent and time in both variants.
    - Three task positions with reports from three Sessions, one in another
      worktree: the two admitted positions get `entry`, the third has none, and
      at most three admission reads are made.
    - A classified completion of the Action: `progress: "withheld"`, no
      `last_report`, no task links and no reads.
    - **Over the cutoff.** 51 positions with a `last_report`: 49 from 49
      distinct admitted Sessions, plus 2 denied reports. In variant A both
      denied reports share one reporting Session; in variant B they come from
      two different Sessions. Same visible fields. Both answers carry no task
      links at all, make no native read for task links, and are byte-identical.
    - **At the cutoff, with denials.** 50 positions with a `last_report`: 48
      from 48 distinct admitted Sessions, plus 2 denied reports, again in
      variant A (shared reporter) and variant B (two reporters), with the same
      visible fields. In both, exactly the 48 eligible positions carry `entry`
      and the 2 denied positions have none. Following any of the 48 focuses its
      exact fact. The two answers are identical apart from opaque handle
      values.
    - **At the cutoff, all eligible.** 50 positions from admitted Sessions,
      some sharing a reporter: all 50 carry `entry`, and the number of
      admission reads equals the number of distinct reporters.
    - **Positions, not tasks.** 50 positions with a `last_report` plus further
      tasks with no report: under the cutoff, and those tasks change nothing.
11. **`system` rows** for S are never facts.
12. **Unreadable rows:** an oversized row, invalid JSON, or bytes contradicting
    the `session_id` column is absent, with no flag or count.
13. **Hostile and oversized text:** markup, `javascript:` URLs, bidi controls,
    NUL and C0 characters, and 131,072 characters with no space, in any shown
    text field or tool or skill ID, render as text only, with no horizontal
    scroll at 320 px with doubled text.
14. **Changed between list and open:** a row deleted, rewritten with the same
    `seq` or reclassified gives unavailable on open, and "This view changed".
    Rows committed into an already-read range refuse the continuation.
15. **Handles:** forged, tampered, from another owner generation, or paired
    with another Session's handle: identical unavailable bytes.
16. **Long journal:** a task link and a same-Session citation to fact 20,001 of an unchanged
    journal of 30,000 facts are reached by reading from the start. The handle
    stays valid throughout, and the page focuses the target.
17. **Tool error versus failed task:** a call with host status `error` in a
    task later reported complete shows both, and nothing says the task failed
    or succeeded. A `completed` subagent call says nothing about the child.
18. **Start and finish pairing:** each case is read fresh and compared on both
    entries, F (the finish) and S (the start):
    - a pair Loom matched at write links both ways: F's `start` is S, and S's
      `finish` is F;
    - S rewritten under the same ID and `seq` with a different row `agent`:
      no link in either direction, and F still has `matched: true`;
    - the same with a different `input_digest`; and separately with a different
      `correlation_key`, `observer_epoch`, `tool`, `message_id` or `call_id`:
      no link either way;
    - S rewritten with `capture_gap: true`: no link either way;
    - S with `seq` greater than F's: no link;
    - a second started row with S's `correlation_key` in the Session: no link
      either way;
    - a second finished row with `start_id` S and `captured-at-start`: no link
      either way;
    - S classified, removed or made unreadable: F has `matched: true` and
      `start: null`, byte-identical across the three causes;
    - an unmatched finish has `matched: false`, its reason code and no link;
    - the page words `matched` "Loom matched this to its start when it recorded
      it", never as a current link.
19. **Task link by identity:** a deciding `reopen` of admitted Session R gives
    `last_report.entry` focused on the Reopened fact. A QA by the same agent at
    the same time never gets it. A report from a non-admitted Session gets no
    `entry`.
20. **Family eligibility:** a real child, linked both ways. A fork, a child in
    another worktree, and a child whose journal exceeds 100,000 rows are not
    linked. A failed read omits only its own link. A host whose profile does not
    list `dashboard-family` reads and links nothing.
21. **Empty journal:** "Loom has no records it can show for this Session",
    never a claim that nothing happened.
22. **Navigation:** citing entry → cited entry → named return → Back → Forward,
    at 1280 px and at 320 px with doubled text, restores position, focus and
    expanded entries.
23. **Wire and parity:** the key sets per kind and scope are exactly as tabled,
    nothing forbidden appears, and the programmatic read equals the route. The
    fallback's facts equal §B's byte for byte.
24. **Coverage:** the note, with ADR-008's passage verbatim, is identical for
    every Session.

Installed proof belongs to E2E-003 (t3-6). It needs a Session produced in an
earlier server process and read after restart, a move with the fallback, the
M1 and M2 journeys, family links, error status and the skill content check.
The controlled run passed (see "Implementation status"). Genuine operator work
remains M4.

## Changes to other documents

**Applied** with the local integration: ADR-005, ADR-006, ADR-004, DS-004,
ADR-008's status wording, BR-010's "Realized by", the decisions index, and the
architecture, design and requirements logs and indexes. **Not applied:** the DS-004
Team panel (stays unbuilt) and anything that would say the journal is activated.

The list below is the change that was required of each document.

- **ADR-005:**
  - The status says the journal reads retained rows for an admitted Session
    (ADR-007), and that the witness, §B journal and `8ae14312` remain as the
    fallback.
  - §B "Fields" and "Route" point to ADR-007's tables for `scope: retained`.
  - The 1,000-page cap is replaced by the traversal limit.
  - A1 and B1 are kept.
- **ADR-006:**
  - "Task links (Part B)" is realized by ADR-007 §4.
  - The "Limit" paragraph and the live-only "Derived restrictions" row are
    resolved.
  - The Plan route gains its reporting-Session admission pre-read.
- **Proposed ADR-007 `b34a4d7`:** superseded; not to be integrated.
- **DS-004:**
  - Timeline "Entries" and "Evidence": what an entry shows and opens, and the
    labels above.
  - Second slice: the journal is retained for admitted Sessions, with the
    `this-instance` fallback and the new coverage and empty wording.
  - ADR-008's "Not yet on the page" is replaced on delivery.
  - The Team panel stays unbuilt.
- **BR-010:** no change in meaning. "Realized by" gains this ADR.
- **ADR-004:** the "Ordinary history" row points here.

## Revision history

- **`881eab3`, `b34a4d7`** (earlier ADR-007 proposals): withheld most evidence
  behind user questions or a status choice. Superseded by operator purpose
  `79c64835`, specifier reconciliation `f2f8bc8e` and `efd9860d`.
- **`72fe4d5`** (first revision of this document): retained source, evidence
  classes, routes and task links. Critic QA `3c8ac860` (changes required) and
  concern `239d3ca8` found four gaps, corrected here:
  1. handle lifetime was treated as admission, and the witness and
     `8ae14312` were retired; now admission and a read boundary apply on every
     read, the fallback keeps the user's rule, and family targets need an
     eligible journal;
  2. references linked any two readable ends, including arbitrary attachments,
     and flags could depend on restricted rows; now links follow typed
     relations only, the copied-choice lineage is enforced, and there are no
     denied-dependent flags or slots;
  3. a FIFO handle table could evict a link's own target during traversal; now
     handles are sealed and self-contained, with traversal bounded by the
     journal bound;
  4. empty, filtered and original text were not distinguished, and the
     example's task link pointed at a QA record; now the wording is honest and
     the example links the deciding reopening.
- **`2f22194`** (second revision): critic QA `05a5e639` and concern `2015ff05`
  found two residual gaps, corrected here:
  1. the 8-Session probe budget for cross-Session citations could depend on a
     hidden target. Now citations link within the same Session only, with no
     native read; the question link probes exactly the one Session the answer
     names; task links probe every Session of the visible deciding rows, or none
     beyond 50;
  2. start and finish links checked only the ID, Session and phase. Now the
     full write-time pairing predicate is required in both directions in the
     final snapshot, and F's stored `matched` is kept apart from the current
     link.
- **`f74055e`** (third revision): critic QA `b585df81` and concern `0f19eeec`
  found that the task-link cutoff counted distinct reporting Sessions, which
  are not visible. The cutoff now counts visible task positions with a
  `last_report`, before any Session is resolved. Deduplication is for
  efficiency only. Case 10c covers shared versus separate denied reporters
  over and at the cutoff.
