---
type: Design Specification
title: "DS-003 — Semantic knowledge interfaces"
description: "First-increment conversation, human report and agent interactions for qualified engineering knowledge."
tags: [loom, semantic-engineering, knowledge, experience, accessibility]
timestamp: 2026-11-30T00:00:00Z
---

# DS-003 — Semantic knowledge interfaces

**Status:** D02 proposed detailed design, for reconciliation with A02 and independent review. Not delivered behavior, additional product requirements, or a new authorization policy.

**Baseline:** [9e7729a4](https://github.com/bateau84/loom/commit/9e7729a4ba7effd37b0b268276bd96eda1917da5), integrating #265, #266, #269 and #268. [C01.1 coordination disposition](https://github.com/bateau84/loom/issues/227#issuecomment-7278604373): approved architecture and experience; runtime and consumer witnesses outstanding. The merged ARD-019/ADR-002 and DS-002 govern this refinement even where their historical status text describes proposals. The accepted Anchor, S01, existing protected-source and learning obligations remain controlling.

## 1. Walkthrough and surface decision

An engineer returns to a tray-icon investigation and asks in their ordinary Session: “Why do icons disappear after resume, and what should we investigate next?” Loom's bounded knowledge access supplies the decision foundation. The conversation shows the reproduced mechanism, challenged incident hypothesis, partial correction, scope of verification and remaining uncertainty. The engineer can open a readable knowledge report through a supported product action, read its significant developments and follow the evidence for a particular claim. The report says which details are included and which require another authorized read. They can ask “Show the check of revision A” or “What changed in revision B?” without copying internal IDs. Return to the question at any point.

If the selected basis becomes invalid, the next live read must stop. The engineer is offered fresh selection using the safe question; if enough independently authorized evidence survives, they can recover the basis and continue. If not, they see an honest insufficient-basis outcome. A fresh agent gets the same engineering meaning in compact structured form and can choose a discriminating next investigation. This is an illustrative journey, not a reproduced incident, an actual consumer trial or a scripted answer to the future trial.

**Selected minimum:** conversation-first entry and continuation, a bounded shared decision foundation, and an explicitly opened, read-only, text-first HTML report as a companion for human exploration. A readable text/Markdown representation is a full alternative for equivalent information and qualifications; it is not merely an accessibility fallback with less meaning. Use the existing history renderer/design language and native conversation/tool path rather than a separate knowledge application. No continuously connected dashboard, persistent graph canvas, extra agent mode or mandatory reporting/registration. Existing Action/Session history, audit/retrospective reports and context selection retain their separate meanings. Direct known-reference inspection is an alternative entry, not a mandatory discover-first funnel.

Three rejected directions: (1) conversation transcripts alone make larger investigations hard to navigate and compare; (2) graph-first or tree-first makes structure primary and conflates relationship/participation with meaning; (3) standalone live browser search application adds transport, recipient and permission complexity before usefulness is established. A passive snapshot with only raw tool-argument snippets also fails the ordinary human journey. The bounded companion report retains the low-cost existing renderers while supported conversation actions provide further reads. Do not implement a new live server merely to render the report.

## 2. Observed baseline and design changes

Source inspection at the pinned baseline (static reading, not an installed-host run):

| Surface / implementation evidence | What exists | D02 change and boundary |
| --- | --- | --- |
| [README history section](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/README.md#L60-L69), [engineering-history-dashboard.ts:146–220](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/engineering-history-dashboard.ts#L146-L220) | Explicit read snapshot, HTML anchors, native details/summary, skip link, scope/gaps, text and relationship requests; no source-fetching/write capability. Existing branch/record cards expose IDs and raw requests, not a question-specific judgment basis. | Reuse rendering and local navigation; lead with shared meaning rather than record inventory. Open report via supported product behavior; read outside the snapshot through the authorized working interface. Not a frozen retrospective. |
| [plugin.ts:2135–2158](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/plugin.ts#L2135-L2158), [tools guide](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/docs/user-docs/tools.md) | History returns JSON, Markdown or HTML text from its selected projection. Returning document text is not itself a supported opening/delivery mechanism. | Keep shared semantics; specify the product opening outcome, not an assumed file/HTTP/host capability. No agent-generated temporary server, transfer script or manual extraction of HTML as the normal route. |
| [engineering-history.ts](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/engineering-history.ts), [tool-navigation.ts:6–28](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/tool-navigation.ts#L6-L28) | Existing scoped matching/branches/trajectories, source requests and bounded continuations with operation and boundary. Navigation contributes to response byte budget. | Question-led discovery before known IDs, meaningful relationship expansion, concise callable continuations; preserve old reads and their whole-scope semantics. No client-side reconstruction. |
| [context.ts](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/context.ts), [plugin.ts:272–273](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/plugin.ts#L272-L273) | Optional work selection, independent/continuation modes, handoff/context projection; record types claim/result/concern/assessment with statement, evidence IDs, artifact refs and verdict. | Retain relevant attributed judgments and target/scope in existing recording act; continuation may use shared discovery explicitly. No automatic context-injection policy change or independent-review exposure. |
| [Loom SKILL.md](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/skills/loom/SKILL.md), [tool-help.ts](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/tool-help.ts) | Intent-oriented shortest route, literal match within one known scope, direct record query, returned trajectory/expand/source requests, distinct retrospective flow. | Update discovery guidance in the implementation increment: one question-led path, one ordinary record act, direct known-reference access, meaningful next actions. Do not instruct users to register objectives, load a mandatory guide or walk all pages. |
| [history browser qualification](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/tests/engineering-history-browser/qualify.mjs) | Existing Chromium/axe, focus, keyboard and reflow checks for report artifacts; explicit manual AT limitation. | Extend checks to actual supported opening and knowledge exploration; automated artifact checks do not prove actual human comprehension or assistive-technology use. |

Report delivery and further-read affordances are dependencies, not current behavior assertions. Existing passive reports are evidence of rendering feasibility only. Native historical tools remain complementary under R06.1's actual configuration, permission, coverage and representation limits; no assumption of protected recipient release, exact historical tool-part resolution or unified native query. D1/D2 stronger qualification does not block independently permitted retained knowledge.

## 3. Information architecture and human presentation

### 3.1 Entries and hierarchy

| Entry and intent | First view | Next useful choice |
| --- | --- | --- |
| Ordinary conversation question | Brief qualified answer/basis, safe scope, key limitation, available next actions | Open foundation report, inspect material evidence, refine question |
| Existing Session/Action history | Existing scoped history; ask about this work | New distinct question-led selection, not implicit widening or a filtered whole-scope success |
| Finding or correction already in hand | Proposition, author, subject, scope and changed standing | Supporting/challenging material, corrections, scoped checks, original |
| Artifact/CI or document revision already known | Exact subject or permitted representation; related work | Reverse association, inspect actual evidence role, compare revisions |
| Known exact original reference | Independently authorized inspection | Return to referring finding if known and permitted; discover related work if useful |
| Return after interruption | Safe question and valid selection if revalidated; otherwise fresh-selection entry | Continue, reselect, or leave knowledge exploration |

There is one exploration view, with stable sections in reading order. A short conversation response contains the same material foundation and qualifications as the report; it need not duplicate every included expansion. Report section navigation is a local list of descriptive links, not mandatory tabs, filter facets, graph nodes or an execution tree.

| Section | First visible information | Progressive disclosure |
| --- | --- | --- |
| Question and scope | Question, relevant subject/version, live bounded read vs historical selection, authorized coverage/limits, freshness at read | Exact safe boundary, selection details, technical IDs |
| Decision foundation | Significant propositions, standing and scope, author/authority, change in understanding, material contrary evidence, unresolved question | Particular proposition and its provenance, other candidate interpretations with qualification |
| Developments and related work | Meaningful finding/challenge/correction/check sequence or partial order, including concurrent or unresolved ordering | Alternative relevant work, assignment or chronological/Session structure where useful |
| Decisions and obligations | Concept title, historical revision, authority and applicability basis or gap; role of each association | Other permitted revisions, continuity or replacement, original document |
| Evidence and verification | Named original/representation, source owner and subject/version, reason it matters, actual scope of check and availability | Exact reference, inspected excerpt/full content through supported authorized read, technical metadata |
| Coverage and continuation | Important limitations, unselected detail vs missing material, targeted available actions | Authorized counts/technical boundaries where useful, not hidden contributor metadata |

Keep the core reading column single-flow even on wide screens; section links can sit beside it but must not change reading order. Use a descriptive report title (question/subject, not Session UUID), headings and short paragraphs, grouped relation lists, plain textual qualification labels, and restrained emphasis. No graph is needed. Material caveats stay adjacent to their propositions even when details are collapsed. Code or hashes may wrap or scroll within a bounded technical block; prose and critical distinctions reflow without two-dimensional scrolling. Chronology is an optional complementary view, not the significance ordering or proof of causation. Do not collapse all standing/authority/verification/coverage into a green “resolved” badge.

### 3.2 Representative report content (illustrative, controlled fixture)

The following is an example of the *shape and reading order*, not a prepared fixture answer to supply to trial consumers:

    Why do icons disappear after resume?
    Authorized retained engineering work · bounded read
    Original incident intent/conditions: incomplete.

    Decision foundation
    • Reproduced mechanism — Researcher's result, upstream A, isolated setup.
      Scope: demonstrates a mechanism, not the installed incident cause.
    • Earlier incident-cause hypothesis — Debugger's claim, challenged by Critic.
      Installed ownership/version and incident conditions not established.
    • Partial correction — Coder's reported change at B addresses the mechanism.
      Reviewer checked A only; B and installed behavior remain unverified.
    Remaining question: does the reproduced mechanism explain the installed loss?
    Next useful investigation: compare actual installed ownership/version and
    observed incident conditions before treating B as a verified incident fix.

    Developments
    [Isolated reproduction at A — evidence and scope]
    [Challenge to incident hypothesis — contrary basis]
    [Correction at B — what changed and what remains]
    [Review of A — scope of verification]

    Decisions and obligations
    [Relevant historical obligation — authority and applicability]
    [Similarly titled proposal — relevance only, not governing]

    Evidence
    [CI run/attempt/job referring to commit A — common revision, not checkout]
    [Retained reproduction record — inspect permitted representation]
    Native original not resolved within supported access.

    Coverage
    Relevant work selected within admitted sources; not complete native history.
    Additional permitted detail may be requested by development or evidence role.

Bracketed items illustrate labels, not executable links. A real local anchor only goes to included material; a fresh read must have a real supported invocation or explicit conversation route. Do not render an inert “Inspect” link that suggests a source has been retrieved.

### 3.3 Supported opening and navigation

The user can ask to open the foundation for the current question in the ordinary Session; the product supplies an openable report for that selected authorized view (or explicitly reports opening unavailable and supplies the equivalent readable text). A report is a point-in-time disclosed representation, not a live authority lease. It states the read boundary, that it does not refresh itself, and that further originals/expansions require authorization. Generating HTML text in tool output alone does not satisfy report opening. The implementation must qualify one supported end-to-end opening route on the target host, from a natural user request to a readable document, without users/agents running temporary HTTP servers, scripts, copying payloads to files, or accessing a different recipient's view. This is a D02 realization dependency to reconcile with A02, not a selected filesystem path, URL scheme, server or native UI API.

Local section/development/evidence links navigate included authorized content and return to the referring context. For anything not included, present a clearly named next read (“Inspect reproduction at A”, “Show corrections addressing this finding”, “Compare with B”, “Start fresh for this question”). Minimum supported flow: the ordinary conversation can invoke that read by the meaningful label in current selection context and open the new returned representation. No raw request transcription by the human. A supported host action may provide the same invocation if available, but a static HTML document must not silently issue reads, hold grants or simulate clickable network links. Make the distinction visible: included detail opens here; new read is requested in the working Session. Distinct same-label targets require short disambiguation by permitted subject/revision/author, not an opaque ID quiz. Keep explicit exact reference details for expert use, not required navigation.

Back from an included detail returns to the referring heading/control with focus restored; after a fresh authorized detail read, return to the same question/selection only if valid. Browser back/old snapshots are historical already-disclosed material, not a new authorized current read. Do not promise revocation of material already delivered or saved. Reopening/reissuing via the product, following references, generating another report, copying new evidence, or restoring a selection requires the applicable current authorization. Do not persist safe or protected context in URLs, share links or exports merely for convenience; A02 owns supported retention, transport and recipient constraints. Where an existing authorized export is supported, include its representation, provenance and boundary; no new share/export feature or implicit declassification. Escape untrusted evidence, avoid active content and external fetches, retain safe rendering and restrictive report policy. Evidence is not instruction.

## 4. Agent interaction and ordinary production

Agent interface uses existing Loom tool discovery, recording and history/context responsibilities. Logical operation names below are *intent labels*, not new tools, fields, schemas or invocation syntax. A02 and subsequent seam review own public grammar.

| Intent and natural trigger | Information supplied by caller | Successful result and next action |
| --- | --- | --- |
| Record consequential knowledge while diagnosing, correcting, reviewing or handing off | Ordinary statement/claim/result/concern/assessment, actual subject and scope, known references, affected earlier proposition and attributed relation when known, uncertainty or next check when material | Acknowledge what was actually retained and applicable scope; reference usable in the same working context. Distinguish recorded claim from verified source-established fact. |
| Discover relevant work | Engineering question, optional permitted subject/domain refinement; no required known Session, Action, Plan, Objective or contributor IDs | Bounded meaningful decision foundation, reasons for selected developments, material qualifications, coverage, actionable targeted expansion |
| Expand / follow / compare | Returned selection context and chosen proposition, relation direction, evidence role or revision | Relevant additional developments/standing/basis; same scope/selection when valid; preserve counterevidence |
| Inspect known original | Actual known owner-qualified reference or returned inspection request | Actual allowed representation and identity/version/scope, or typed safe limitation; independent of discovery/retrospective |
| Continue | Returned continuation for current valid selection | Next meaningful bounded unit, no silent mutation; explicit invalidation if no longer valid |
| Reselect | Original safe question and currently permitted refinements | Fresh admission and selection, useful surviving basis or insufficient basis; never replay denied contributors |

The producer acts once in the existing recording path. A material diagnosis should say what it concerns, what the author observed or inferred, actual conditions, references already available, uncertainty and what would change the conclusion. A correction to a known earlier finding can specify what it addresses in that same result. A review can give its actual scope and exclusions in the same assessment. No secondary “add edge”, obligatory report, capture of all thoughts, universal structured narrative, duplicate IDs or formal workflow. Automatically established factual common-subject associations need no author action; don't ask the producer to register each run or inverse. If the agent has no exact original identity, capture the truthful attributed statement and uncertainty where the contract permits; do not fabricate an identity or silently convert a failed write into retained knowledge. The existing opt-outs and evidence/record constraints apply. An unknown interpretation is not an error that must trigger a new subagent, model service, evaluation or mandatory write.

Example ordinary acts in a controlled investigation:

- Researcher records: “Isolated reproduction on upstream A under the test conditions; demonstrates watcher teardown can occur. Installed incident causation not established,” with the known reproduction evidence.
- Critic records: “This incident-cause claim exceeds the reproduced scope; installed ownership/version unknown,” with the prior claim reference and contrary basis already in context.
- Coder records the change at B, identifies the addressed mechanism, and keeps unaddressed scope explicit; reviewer records the actual A check and exclusions. Owner-qualified CI association can be discovered independently from A; no paired link authoring.
- Later discovery composes these attributed judgments and deterministic facts; no participant writes the finished foundation or knows the future trial question. A consumer may perform the remaining judgment and retain it normally if appropriate.

Record feedback distinguishes successfully retained statement (with any supported qualifiers), input rejected for established invalidity, permission termination and write failure/uncertain outcome; no automatic retries of ambiguous writes or assumption of duplicate-free replay. Existing semantic invalidity requirements apply; uncertainty is not invalidity. If some requested reference cannot be established, communicate actual retained or rejected outcome as defined by A02, not an invented partial-write policy. Do not claim an authored evidence reference was inspected merely because it was recorded.

### 4.1 Tool discoverability and response shape

The existing namespace/skill/help should guide the agent by task: “Find relevant engineering work from a question”; “Follow a correction, challenge or check”; “Read a known exact original”; “Record a finding and its known scope/support”; “Continue or start fresh after a changed selection.” Preserve existing explicit review/retrospective and independent-mode guidance; don't direct ordinary discovery through those workflows. Provide one realistic question-led example, one natural correction/concern record, one returned continuation/inspection example, one invalidation/reselection example. Examples use actual implemented callable operations only when the later contract exists; no invented syntax in D02 or premature publication to runtime help. Search for one appropriate tool rather than requiring the agent to load a skill or enumerate tool schemas. Test the installed discovery route and actual fresh agent behavior, not just string matches.

The first structured response should be usable as a concise semantic unit: safe question and scope; material propositions/developments with attributed meaning and qualifications; significant changes, contrary basis, scoped verification, relevant authority, unresolved question or missing judgment; evidence and targeted relation expansion; coverage/continuation status. The information can be represented compactly without repeating every owner ID and full record on every page. Provide complete callable requests or equivalent supported handles for available actions, tied to the necessary scope/dependencies and selected boundary. Agents must not invent missing arguments, parse human HTML, manually stitch opaque IDs, or chase every pagination cursor to reach significant corrections. Existing limits and new selection/expansion budgets belong to A02; no new numerical targets. Preserve all material qualifications when compacting; when the admitted basis cannot fit, expose the limitation and targeted expansion rather than misrepresenting completeness. Breadth pagination is available for legitimately broader examination but not the normal path to a material result. Offer relevant lanes/expansion (e.g. corrections, challenges, verification, governing documents) rather than simply “next 50 records.” One dense CI hub must not suppress a materially different later correction.

Do not automatically inject the report into independent review or change context selection/opt-out semantics. Current conversation context or a valid returned continuation may carry navigation, not a permission grant. After compaction or restart, actual supported recovery determines what is available; no assumption that a handle or prior report remains valid.

## 5. Shared semantic information contract (not a schema)

Both surfaces consume the same EngineeringHistory decision foundation, not separately generated judgments. Equivalent question, selection and effective authority yield equivalent engineering meaning and material qualifications, though layout and allowed representation may differ. The human may choose a report and the agent JSON; neither must reconstruct the other's presentation. The consumer owns the final engineering judgment. The following information groups are presentation needs, not prescribed field names or persistence.

| Information group | Meaning necessary at the consumer seam | Where shown |
| --- | --- | --- |
| Question / selection | Safe question, permitted scope/refinement, boundedness, historical/current read distinction, continuation validity and authorized coverage | Header and response lead; details secondary |
| Proposition / development | Attributed content, author or established owner, affected subject/revision and conditions, standing and change, meaningful relation and its scope | Foundation and development detail |
| Relationship | Direction, qualified target/identity, relationship basis (source-established, attributed, candidate/disputed), dependencies and limitations as disclosable | Plain-language relation and inverse; technical detail optional |
| Evidence role / original | Distinct requested, cited, retrieved, inspected, assessed, verified roles where established; actual owner, version, representation and scope; separate availability/current applicability | Adjacent to claim, inspection detail |
| Artifacts / CI | Repository-qualified commit, reported workflow head, run/attempt/job, actual tested checkout/method only with basis, distinction from inspection and scoped verification | Association detail, meaningful reverse traversal |
| Documents | Owner/corpus/concept, pinned locator/version and actual representation, continuity evidence, accepted/governing vs proposal, relevance and applicability, actual evidence role | Decisions/obligations and document detail |
| Gaps and alternatives | Missing interpretation, unavailable original, uncertain relationship, unselected detail, insufficient basis, safe operational limitation; effect on particular judgment | Beside proposition and coverage section |
| Available next action | Meaningful label, what it reads/expands, safe context, complete callable continuation or supported product affordance, invalidation/terminal outcome | Conversation/report guidance and agent structured result |

Do not infer a relation merely from similarly titled content, adjacency, same author, time or common revision. Common-subject navigation is deterministic when established and permitted; reverse is the same relation not an extra independent witness. Document structural links/OKF inverses are not themselves authority, continuity, engineering evidence inspection or satisfaction. Native execution facts retain distinct origin invocation, admission, delivery, participation and shared turn qualifications; where unqualified show actual gaps, no parentage-as-participation claim or native completion inference.

## 6. Interaction states and recovery

State labels below are UX copy examples; they are not API status enums. Actual display must be safe for the recipient: if existence/reason is not disclosable, only generic status. Every fresh read applies actual-caller discovery preflight, independent source-domain admission before content matching/ranking/counting/composition, and selected dependency validation. A reference, URL, cursor, previous display, report or project filter grants no access.

| State / trigger | Visible human and semantic agent result | Next allowed action / focus |
| --- | --- | --- |
| Ready / input | Question and safe scope; empty question asks what needs understanding, not a catalog of all history | Submit or abandon; input remains editable |
| In progress | Acknowledge reading; no protected source names/counts or fake progress percentage | Cancel via supported host; focus stays stable; no auto-repeat |
| Useful bounded basis | Foundation with material qualification; explicitly bounded coverage | Open report, expand named material, inspect, refine, or stop |
| No relevant match in admitted scope | “No relevant match in this read” plus safe coverage; not “nothing happened” | Refine safe question or use independently permitted known reference |
| Judgment not established | Identify particular missing interpretation; bounded facts, competing attributed claims and basis where permitted | Inspect targeted support or perform outstanding judgment; no generated conclusion |
| Original unavailable / changed / unresolved | Actual permitted representation and safe limitation; no substitution of current for pinned original | Try supported alternative as alternative, or fresh question; preserve historical distinction |
| Uncertain relationship | “Possible related finding” and basis/unknowns, not established correction/cause | Inspect relevant target if allowed; compare competing candidates |
| Unselected detail | “More detail available for this development” only when supported and disclosable | Expand targeted unit; not absence, unavailable source or no judgment |
| Insufficient basis | “Insufficient basis within the permitted scope” and remaining question/gap where safe | Seek further authorized evidence or stop; do not present successful recovery |
| Interrupted / transient read failure | Indicate failure/uncertain read rather than complete success; preserve safe input and valid position only | Explicit retry if appropriate, revalidate or select fresh; no automatic retry of refusal |
| Recoverable independent refusal | No denied contribution enters matching/selection; safe bounded result or safe limitation | Other independently admitted sources may suffice; no automatic retry or escalation |
| Step-ending decline / cancellation / unknown termination semantics | Operation ends under host semantics; no partial success or continued search | Later user/agent initiated permitted read if appropriate; do not circumvent |
| Indivisible whole-scope denial | Requested read fails closed; no filtered narrowed success | Distinct separately requested ordinary question-led read only if allowed; not continuation |
| Selection invalidated | “Previous selection no longer valid. Start a new selection for this question.” No old membership, protected detail or false continuity | Fresh read from safe question; focus to safe recovery action/heading |
| Fresh selection succeeds / insufficient | New bounded current basis, or insufficient basis; distinguish historical subject from new read boundary | Resume targeted investigation, compare still-permitted historical material, or stop |
| Report opening unavailable | Explicit delivery limitation; equivalent authorized text; no fabricated link | Continue in conversation or use supported later retry; do not count report journey as passed |

Disabled/unavailable actions explain safe reason and supported alternative where possible; they must not look functional. Empty/loading/success/partial/error/interruption states keep the question visible where safe. Avoid persistent alerts for ordinary updates, focus theft, or animation conveying meaning. User abandonment makes no write, assignment, evaluation or grant.

### 6.1 Actual reselection path, not filtered continuation (SC-006)

The A/B/C labels below are test-oracle contribution identities, never post-denial UI labels. Artifact revisions are r1/r2, distinct from contributions. Initially A supplies the finding and independent r1 check; B additional support; C supplies a partial correction at r2 on its own basis and a separate interpretation that depends on B. On revocation of B between reads or during read:

1. The attempted continuation/whole-scope read is invalid, not a success with B removed. Stop disclosure from that selection. Show only the generic invalidation message when permissible. The safe question is retained; no old selection membership, ranks, raw reason or dependency identities are replayed.
2. The human requests “Start fresh for this question” (or the agent makes a fresh read with safe question and permitted refinements). Re-establish independently admitted domains under actual current authority, before matching. No old cursor, contributor IDs, receipts, cached search or frozen membership.
3. New foundation from independent A/C basis: historical finding, scoped r1 verification, partial r2 correction and remaining r2 question. C's B-dependent interpretation is withheld; C's independent correction survives. Only already independently authorized narrower representation may be used, not redaction by assumption.
4. Human explains surviving historical/current distinctions and locates permitted support; fresh agent selects a justified next r2 investigation. If surviving basis is inadequate, report insufficient basis instead. No denied identity/slot/count/edge/reason or indirect influence on selection, order, bounds, summaries, report metadata or announcements. Vary hidden B content, cardinality, fan-out and ordering with admitted inputs fixed; compare to independently authorized A/C-only selection.

Separate controls: unchanged valid continuation, late material counterevidence, interruption/restore, denied optional learning owner, genuine recoverable native refusal, genuine terminating decline/cancel, unknown refusal semantics and indivisible whole-scope failure. Do not treat safe denial alone as successful recovery. A final authorization assertion is not atomic protected release; ARS-003 remains. Prior disclosed text cannot be recalled by design. Never rehydrate a revoked selection through a native fallback, SDK, cached report or different recipient.

## 7. Representative journeys and later validation

These are analytical design walkthroughs and implementation-facing trial designs. Reuse the accepted US/SC and QS oracles; no new mandatory workflow or performance requirement. Every read-only journey is possible without creating Action/Plan/Objective/freeze/learning work.

| Journey | Starting point and path | Expected observable end / negative control |
| --- | --- | --- |
| J1 — Understand and continue ordinary investigation (SC-001/002, QS-001) | Unfamiliar human and fresh agent independently receive only the continuation question in ordinary work. Existing producer agents record their real consequential judgments during engineering, not preassembled answer. Discover → foundation → material challenge/correction/check → permitted original → choose next inquiry. Include unrelated titles and weakened hypothesis, planned equivalent, learning disabled. | Human explains reproduced mechanism versus original incident causation, correction, exact verification scope and unresolved question and locates support. Agent recovers same basis and proposes justified discriminating next action rather than needless repeat. Missing producer, missing material available finding or wrong qualification fails; pretty report/retrieval inventory does not pass. |
| J2 — Corrected finding and independent CI (SC-003/007) | From an assessment at exact commit A, independently discover owner-authorized CI without supplied run/job ID or paired authored association; inspect run/attempt/job and reverse to assessment. Many unrelated same-commit jobs; later differently worded B correction, contrary observation, failed/rerun, fork/wrong checkout control. | Same common-subject association both directions, meaningful B correction surfaced, A check never verifies B; CI head separate from actual checkout, named test execution, inspection and verification. Prelinked fixture alone cannot prove automatic association. |
| J3 — Documentary authority (SC-005) | From finding with naturally recorded version-specific documentary reference → pinned representation → related finding inverse. Start independently from known document as second entry. Include similarly named proposal, same path in another corpus, move with evidence, unrelated replacement and incomplete scan. | Reader explains historical revision, relevance vs authority/applicability, actual evidence role; no current-content substitution or satisfaction claim; inverse does not require second authored link. |
| J4 — Known original and missing judgment (SC-001/006) | Provide known permitted exact reference without discovery; contrast full original, permitted projection, changed source, native search hit without exact read, unavailable and unknown representation. Remove adequate interpretation in control but keep attributed observations. | Resolve actual available representation without retrospective; explain remaining specific judgment rather than invented cause; independent retained knowledge remains available when native route unavailable. Insufficient basis distinguished from unselected detail. |
| J5 — Resume changed investigation (SC-002/006/007, QS-002) | Actual interrupted selection with artifact A/B and late contrary evidence; revoke required contribution using §6.1 oracle, reselect from safe question. Include unchanged path, actual supported restart/restore, optional-owner failure and insufficient-surviving-basis control. | Human explains surviving historical A finding, partial B correction, scope of A check and unresolved B question; fresh agent proposes justified B action from new selection. No B-dependent denied interpretation or hidden influence (contribution identities separate from artifact labels). Safe denial alone fails when sufficient permitted basis survives. |
| J6 — Related simultaneous work (SC-004) | Question about overlapping investigation; follow relevant existing efforts and open questions; compare scope, not mere Session title. | Human/agent can decide whether work is relevant and avoid needless duplicate effort without invented participation, scheduling, delivery or universal lineage. Positive native attribution remains separately qualified D1/D2. |

### 7.1 Evaluation method and evidence

Use the actual supported consumer entry points, report opening, targeted expansion and original inspection; no hand-built HTML, temporary HTTP helpers, supplied IDs, answer key or agent narrative substituted for the product. Compare against current preview/available readers using equivalent authorized evidence, questions and rights. Predeclare an independent source-based evidence inventory/oracle, including all material distinctions and counterevidence, actual artifact/revision/verification, authority and evidence roles. Ordinary producers must actually perform work and retain their consequential knowledge through the intended recording path. For association tests, independently discover from the actual owner references, not preloaded inverse edges. Qualify permitted exact-original representations separately. Use permission-safe fixtures and retain authorized evidence under existing policy.

Observe unfamiliar human explanations and independent fresh-agent next actions for J1 and J5; hold model/reasoning configuration, starting context, fixture and rights constant across comparisons. Record exact interactions, omissions, wrong certainty/attribution, whether original was actually inspected, navigation effort, calls, bytes, tokens if measured, latency/time to comprehension, repeated investigation and recovery effort. Record actual failed calls and delivery issues. Do not infer token savings from bytes or impose unapproved percentages/deadlines. Applicable zero-tolerance authorization and established-correctness constraints remain. A safe but useless foundation when sufficient material authorized evidence exists is a failed QS witness. Positive native execution lineage/stronger historical access qualification stays separate; do not equate a controlled relationship fixture with that proof.

Design review may test terminology, findability, text walkthrough and coherence before implementation. Runtime acceptance requires actual human and fresh-agent outcomes, not a reviewer reading this design or reproducing the illustrative answer.

## 8. Accessibility, navigation and validation

Carry DS-001/002's text-first and existing QS-006 expectations into the selected human browser/report and conversation route. Apply WCAG 2.2 AA as the design/validation basis where applicable, not a claim of conformance of the native host or an added product BR. Use actual host and report behavior when validating.

| Interaction | Design expectation | Verification |
| --- | --- | --- |
| Heading/reading structure, report entry | Descriptive title, main landmark, skip link, hierarchical headings and logical source order; conversation summary and report contain equivalent material qualifications (1.3.1, 1.3.2, 2.4.1, 2.4.2, 2.4.6) | Navigate by headings/landmarks; compare linear text and structured meaning |
| Links and disclosure | Descriptive destination/action labels, programmatic name/role/state, native controls; disclose local vs new read (2.4.4, 4.1.2); no hover-only information | Keyboard and screen reader navigate finding → evidence → return; inspect expanded/collapsed state |
| Focus and interruption | All available actions keyboard operable, no traps, logical order, visible unobscured focus; return to initiating control or safe recovery heading after invalidation; don't jump on routine status (2.1.1, 2.1.2, 2.4.3, 2.4.7, 2.4.11) | Complete J1/J5 keyboard only, including actual report open/close, back and invalidation, at zoom |
| Meaning independent of visuals | Qualifications, relationships, revision and standing expressed as text, not badges/color/graph geometry alone; text contrast 4.5:1 normal, 3:1 large, non-text UI contrast 3:1 where applicable (1.1.1, 1.4.1, 1.4.3, 1.4.11) | Text-only, monochrome, contrast measurement, screen-reader meaning comparison |
| Responsive / target interaction | Reflow at 320 CSS px, text resize 200%, preserve reading order, no lost qualification; bounded technical scroll only when necessary; actionable targets at least 24×24 CSS px or applicable SC exception (1.4.4, 1.4.10, 2.5.8) | Narrow viewport/zoom, text spacing, keyboard target visibility; verify no clipped prose |
| Feedback/errors | Clear status, error and safe corrective action, no protected metadata in accessible name/announcement; announce changes without focus theft where applicable (3.3.1, 3.3.3, 4.1.3) | Actual AT with recovery, empty, unavailable, refusal/terminal and fresh selection states; hidden-data variation |
| Cognitive load | Stable labels, visible safe question, scoped qualification beside proposition, named meaningful expansion, avoid ID recall and unnecessary repetition | Observe unfamiliar participants completing actual task, not just identifying controls |

Reuse existing browser regression/axe checks; add manual keyboard and screen-reader trials on actual supported path, verify text-only/Markdown task, cross-check rendered and structured meanings, report browser/host constraints. Automated accessibility scans and generated screenshots do not replace manual AT or consumer outcomes. Source HTML remains inert/escaped; untrusted engineering evidence not instructions.

## 9. A02 seam and design handoff

The interaction contract above selects *what the consumer needs and how they proceed*, not exact schemas or architecture. Reconcile these before implementation-facing public tool/surface contracts are finalized. A02 owns fields/types, owner APIs, storage, exact identity and dependency validation, limits/order, retention, authorization and supported transport; Designer owns labels, hierarchy, flows, states and consumer outcomes.

| Seam | Information/interaction dependence to reconcile | What must not be assumed |
| --- | --- | --- |
| Natural recording | Optional ordinary proposition target, scope and reference retention; honest acknowledgement and failure/compatibility behavior | Mandatory authoring schema, side-effecting association operation, new capture or automatic professional judgment |
| Shared foundation | Meaningful attributed propositions, qualification, source roles, relationship direction, authority/applicability and missing-judgment basis available in one shared read product | Renderer infers new judgments or agent assembles from raw rows |
| Question-led selection | Safe domain/refinement, admission before matching, bounded significance lanes and meaningful expansion; no known root required | Global index/ACL inventory, rank model, unapproved budgets, cross-project grant |
| Association/inspection | Independently acquired exact subject/CI and versioned documentary inverse, actual representations and separate inspection/release qualification | CI PASS means verified, OKF inverse means authority, native SDK means plugin release |
| Invocation/continuation | Complete supported actions/handles for named read, same valid selection and safe new selection; distinct failure/termination semantics | Reusable grant, old contributor IDs after invalidation, new permission policy, complete replay |
| Report opening | End-to-end supported way for actual authorized human to open selected view and request further reads in working context; text alternative and safe no-open state | Ad hoc server/script, passive HTML as live browser app, unqualified file delivery or shared recipient link |
| Context / help | Intent-first findability, existing shortest-route/independent-mode semantics and existing tool compatibility | Automatic injection/learning activation, mandatory guide, separate agent mode |
| Qualification | J1/J5 actual independent consumer outcomes, ordinary production, native refusal vs termination, source isolation and safe rendering | Retrieval-only acceptance, green CI as UX proof, stronger native D1/D2 completed |

**Blocking dependencies are scoped:** an unqualified report-opening route blocks claiming the report journey delivered, not the independent text/agent read or architecture. Unqualified native originals/lineage and document continuity limit their dependent claims only. Need positive ordinary retained-knowledge, automatic non-native and documentary association, recovery and actual consumer witnesses for the first increment; neither unavailable feature nor an invented fallback may count as success. If A02 cannot supply a material semantic item or supported interaction, expose the gap and reconcile the seam, not silently redesign accepted outcomes. Public grammar/transport and implementation groups follow reconciliation, not this PR.

**Candidate self-check:** Walked entry→foundation→development→original→return, correction/CI/document inverse, direct known-original, missing judgment, changed selection→fresh sufficient/insufficient basis and terminal denial paths against DS-002/ARD-019. Existing source read, output renderer, tool guidance, context and report tests inspected statically. No installed report opening, ordinary production, consumer trial, live OKF graph or accessibility execution performed in D02. Reuse current OKF concept type and mapped headings; no profile change. No implementation, new requirements, permissions or merge. The companion report/conversation route and section ordering are delegated design choices subject to review; feasibility of delivery remains to qualify.

## Derived from

- [DS-002 — Discover and reuse engineering knowledge](/docs/design/design-spec/ds-002-semantic-knowledge-experience.md).
- [Semantic engineering Anchor](/docs/anchors/semantic-engineering.md).
- [BR-001 — Establish useful engineering relationships](/docs/requirements/requirements/semantic-engineering/br-001-establish-useful-engineering-relationships.md).
- [BR-002 — Discover relevant engineering knowledge](/docs/requirements/requirements/semantic-engineering/br-002-discover-relevant-engineering-knowledge.md).
- [BR-003 — Reject established semantic invalidity](/docs/requirements/requirements/semantic-engineering/br-003-reject-established-semantic-invalidity.md).
- [OC-001 — Attributed assertions and evidence](/docs/requirements/obligation-contracts/semantic-engineering/oc-001-attributed-assertions-and-evidence.md).
- [OC-002 — Historical scope and current applicability](/docs/requirements/obligation-contracts/semantic-engineering/oc-002-historical-scope-and-current-applicability.md).
- [QS-001 — Recover context amid unrelated work](/docs/requirements/quality-scenarios/semantic-engineering/qs-001-context-recovery-amid-unrelated-work.md).
- [QS-002 — Continue across changes and interruptions](/docs/requirements/quality-scenarios/semantic-engineering/qs-002-continue-across-changes-and-interruptions.md).

## Depends on

- [ARD-019 — Semantic engineering knowledge](/docs/architecture/design/ard-019-semantic-engineering-knowledge.md).
- [ADR-002 — Compose qualified engineering relationships](/docs/architecture/decisions/adr-002-compose-qualified-engineering-relationships.md).
- [ARS-003 — Native source handoff](/docs/architecture/spec/ars-003-learning-native-source-handoff.md).
- [OC-003 — Protected source and derived report access](/docs/requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md).

## References

- [DS-001 — Session and accumulated learning](/docs/design/design-spec/ds-001-session-learning.md).
- [ARD-008 — Engineering history](/docs/architecture/design/ard-008-learning-engineering-history.md).
- [ARS-013 — Tool discovery](/docs/architecture/spec/ars-013-tool-discovery.md).
- [QS-006 — Progressive history navigation](/docs/requirements/quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md).
- [SC-001 — Diagnosis evolution](/docs/design/scenarios/sc-001-diagnosis-evolution.md).
- [SC-002 — Fresh Session continuation](/docs/design/scenarios/sc-002-fresh-session-continuation.md).
- [SC-003 — Corrected finding](/docs/design/scenarios/sc-003-review-corrected-finding.md).
- [SC-004 — Related assignments](/docs/design/scenarios/sc-004-related-assignments.md).
- [SC-005 — Applicable decisions and obligations](/docs/design/scenarios/sc-005-applicable-decisions-obligations.md).
- [SC-006 — Incomplete or restricted evidence](/docs/design/scenarios/sc-006-incomplete-restricted-evidence.md).
- [SC-007 — Reconsider conclusion](/docs/design/scenarios/sc-007-reconsider-conclusion.md).
- [R06.1 installed qualification](https://github.com/bateau84/loom/actions/runs/46400356308/job/141784919687): bounded host evidence, not integrated consumer qualification.
- [WCAG 2.2](https://www.w3.org/TR/WCAG22/), [WAI-ARIA patterns](https://www.w3.org/WAI/ARIA/apg/patterns/).
