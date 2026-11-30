---
type: Design Specification
title: "DS-002 — Discover and reuse engineering knowledge"
description: "Surface-independent knowledge discovery, qualified decision foundations, inspection and recovery."
tags: [loom, semantic-engineering, knowledge, experience]
timestamp: 2026-11-30T00:00:00Z
---

# DS-002 — Discover and reuse engineering knowledge

**Status:** D01 proposed experience design for reconciliation with A01; not a new requirement, accepted interface contract or demonstrated capability.

## 1. Direction and authority

**Design choice:** question-led, relationship-based discovery, a bounded decision foundation and selectively inspectable originals. Significant developments are primary; chronology, Session hierarchy and formal work structures are complementary. This is a read experience during ordinary engineering, not a workflow, scheduler, retrospective preparation or learning trigger.

The accepted Anchor (#265, d9b4f38e) and complete S01 specification (#266, integrated at [1e4a8902](https://github.com/bateau84/loom/commit/1e4a89022bf275ba8146ff93d7b42b91ebb91fe3)) govern. The merge commit records maintainer authorization after independent S01.2 GO and successful candidate CI; historical proposal wording in integrated files does not negate acceptance or establish delivered capability. Existing source/recipient release, rejection, retention, review, frozen-population and learning obligations remain controlling, including the S01 amendments. No additional policy, automatic applicability, universal lineage, global completeness, inference or gate.

| R04 goal | Design consequence | Witness |
| --- | --- | --- |
| EG01 Comprehensible | Explain significant developments and changed standing before low-level records. | SC-001/003; QS-001 human |
| EG02 Connected | Multiple entry points and useful relationship directions. | SC-003/004/005 |
| EG03 Trustworthy | Preserve proposition, provenance, authority, revision, access and coverage. | SC-003/005/006/007 |
| EG04 Continuous | Recover an applicable basis across Sessions and changes. | SC-002/004/006/007; QS-002 |

Evidence: R04 §§2–13, F01–F10/G01–G09, research baseline af229b04. Inspected the supplied native preview pages 1/2, calling-Session learning progress and Reviewer reconstruction (index.html, local acceptance 29 Nov). Native preview selected 71 root records (48 + 23), reported one participating Session and explicitly warned membership is not trajectory completeness. Reviewer reported 15 native child Sessions and about 473 additional records; 63/71 root records were metadata-oriented. These are reported bounded counts, not proof of assignment participation or significance. Original intent was not established; reconstruction's time-based periods, shortened claims and inferred joins are not host observations. Historical native bodies could not be inspected through the tested reader. Learning status concerned the reviewing Session, not the inspected one. Preserve the native preview's useful coverage qualifications/source navigation; do not use its selection as the exclusive discovery boundary. Retrospective activity should remain distinguishable from engineering where established. No separate local report located beyond the reconstruction; private originals not copied to the repository.

R06.1 changes the feasibility assessment, not product authority. The [installed OpenCode 2.4.2 qualification](https://github.com/bateau84/loom/actions/runs/46400356308/job/141784919687) at [081d779a](https://github.com/bateau84/loom/commit/081d779a1dab94a57b17e79b0cf96fb07b899428) passed 44/44 assertions in a disposable synthetic host. Native `opencode.session.search` and `opencode.session.read` provide complementary historical discovery/context recovery, including retained content after compaction and restart. Availability depends on `sqlite_fts` and native tool permissions; search does not index tool outputs; historical read supplies qualified projections without exact tool-part identities. Search completeness and source-specific recipient authorization are unqualified; cross-project filtering is not a security boundary. External SDK exact reads establish neither equivalent server-plugin historical access nor protected release. Preserve ARS-003 and existing authority. The evidence is not qualification of Loom's integrated consumer experience or of the particular private Waybar originals. No duplicate transcript index or stronger upstream prerequisite for independently feasible knowledge access is justified.

Alternatives: transcript-first hides cross-Session developments; Session-tree-first conflates container and participation; graph-only is inaccessible to some readers and burdens agents; preassembled narrative alone obscures provenance. Keep these as optional complementary views when useful. Organization and terminology below are design hypotheses to validate, not selected UI or runtime architecture.

## 2. Information architecture

Organize by information need, not storage, role, record type or registered work. Logical destinations, not screens or commands:

| Destination | Expected contents |
| --- | --- |
| Relevant work | Candidates, relevance basis, intent or gap, significant attempts, related existing/ongoing work and open questions. |
| Decision foundation | What is known/claimed, what changed, contrary evidence, applicable constraints, scoped verification, remaining uncertainty. |
| Findings and corrections | Original proposition, corrections addressing it, challenges, assessments, historical and current standing. |
| Decisions and obligations | Relevant documents/decisions, authority/applicability basis, historical scope and revision, evidence associations. |
| Evidence | Owner-established original identity/version, actual representation, coverage, availability, permitted inspection and related knowledge. |

Search by domain language (problem, question, assignment, finding, artifact/revision, document title/ID, Session). Exact known references have an independent path. Show why a candidate matched; similar names alone are not established relationships. Refine by disclosable subject/corpus/project, revision/time boundary, type of development, relation/standing or coverage where supported. Do not imply semantic ranking, new index, global search or exhaustive coverage; disclose if discovery is literal/partial. No protected result counts or facets. Attributed groupings can aid navigation without creating canonical undertakings or Objectives. Distinct identities remain distinct.

Complementary native discovery: where the actual consumer's supported native access and permissions allow, historical search can help locate conversation context and relevant Sessions; bounded historical reads can help interpret retained material. Present the permitted hit/read as a candidate or projection, with its actual scope, representation and limitations. A hit may lead to a retained Loom finding or to independently authorized exact-original inspection; it does not establish an execution relationship, original intent attribution, exact source identity/revision, inspection or verification on its own. Both human and agent journeys can benefit from the recovered context without requiring either consumer to parse the other's representation. Do not promise a unified search or a new native read route before A01 reconciles the actual interfaces.

| Entry | First useful destination | Onward and return |
| --- | --- | --- |
| Ordinary Session or engineering question | Relevant work and qualified decision foundation | Significant developments, findings, obligations, evidence; optional chronology/Session details. |
| Finding, concern, correction | Specific proposition and standing | Supporting/challenging evidence, correction addressing it, scoped review/check; inverse to finding. |
| Assignment or ongoing investigation | Requested outcome and established progress | Distinct admissions/attempts, shared outcome, related work and open questions. |
| Artifact and historical revision | Exact version and associated findings/assessments | Producing work where supported, checks, corrections, documentary associations. |
| Decision, requirement, obligation | Concept, authority and historical scope | Version-specific associated findings, implementation/assessment evidence and inverse; compare continuity/current revision. |
| Exact known original reference | Permitted representation or explicit alternative/gap | Related knowledge where permitted; no prior search, Session enumeration, retrospective or broader protected-transfer qualification required for ordinary permitted inspection. |

Text navigation model: question or known subject → relevant work → decision foundation → particular finding/decision/assessment → permitted evidence. From evidence return to the proposition or follow an authorized relationship. Exact references bypass earlier levels. From document or artifact revision enter at its related finding. Each expansion retains the safe originating question, selected scope/refinements and position where supported; return without enumerating history. Explicitly reselect when continuation invalid. These paths are alternatives, not mandatory steps.

## 3. Terminology and trust

Use accepted S01 vocabulary; these are reader labels, not new entities, enums or schemas.

| Label | Meaning |
| --- | --- |
| Intent | Actual accepted/requested purpose where established; otherwise attributed reconstruction or unknown. Session title is not original intent. |
| Assignment; dispatch; admission; delivery; attempt | Requested work; native invocation; exact accepted input; separately evidenced delivery; actual engineering effort. Recipient Session and native turn are distinct. A shared turn may have multiple proven contributing inputs; preserve each origin and shared outcome once. |
| Observation; authored claim; interpretation | Owner-observed fact under actual coverage; attributed statement; qualified analytical reasoning. A finding/concern is a consequential proposition, not inherently verified. |
| Correction; assessment; verification | Work addressing an issue; scoped judgment; check of a proposition on actual subject/version/method/conditions. Return, reported correction or PASS alone does not establish verification. |
| Decision; obligation | Governing choice/constraint only with established authority and scope; advice, proposal, relevance and structural validity are separate from satisfaction. |
| Artifact/document | Subject and revision; distinguish corpus, concept, locator, exact representation and supported continuity. Historical WorkRefs remain historical. |
| Original evidence; representation | Owner namespace/identity/version and actual permitted full original, bounded excerpt, projection, redaction, formatted hit, summary or digest. These are not interchangeable. |
| Evidence gap | Disclosable limitation and impact, not evidence of absence. |

Relations carry their own basis and scope: source-established same subject/revision, host-observed participation, authored/inferred supports, challenges, addresses, assesses, contests, scoped supersession. Provide plain useful directions (“addresses finding” / “corrections addressing this finding”; “check of A” / “checks of A”). Inverting a candidate does not establish it; shared subject does not prove inspection, correctness or cause. Related does not mean independent or participating. Recheck access for each direction.

Keep qualifications orthogonal rather than one resolved/valid flag: proposition standing (supported within scope, challenged, contradicted, scoped supersession, unresolved); original standing versus current applicability (basis or unknown); factual/attributed/inferred/disputed relationship; requested, selected, supplied, retrieved, cited, inspected (claimed or supported), verified (reported or established with scope); execution stages and actual running/returned/interrupted/unknown; governing/accepted, proposal, request/advice, authority unknown. Idle/return not engineering completion or cancellation. Discovery scope and selection coverage are different from retention, original-reader support, exact revision availability and recipient rights. Distinguish excluded/unselected, established absence/not recorded, unknown, partial, failed/stale/inconsistent, unavailable/changed and denied as disclosable. Learning progress separate.

## 4. Information hierarchy and progressive retrieval

Overview: question, subject/revision, safe scope and selection boundary (current bounded or historical pinned when applicable), qualified intent, material developments, open questions and gaps. Prioritize meaning relative to question, including weakened hypotheses, failures, contradictions and changed authority; do not hide them to fit a summary. Expose permitted expansion and omissions, not completeness based on selected membership.

Decision foundation: proposition or observation, actual author/source, scope/revision/conditions, standing and change, evidence for and against, verification limits, governing constraints where established, unresolved question and discriminating evidence. Relevant ongoing work only with supported or qualified status; consumer decides whether/how to act. Do not require enumeration of every child or auto-inject context.

Inspection: actual source namespace/identity/version, representation kind, integrity/coverage basis, current access and meaningful backlinks. Exact technical values, raw records and chronology are inspectable where permitted, not orientation prerequisites. A paraphrase remains attributed; a formatted hit or summary cannot satisfy a different exact-original request. Distinguish a native history search hit (indexed text) from a historical read projection (possibly retained after compaction/restart), and from a permitted owner-established exact original. If the relevant tool output is not searchable, proceed through known permitted evidence references or other authorized sources; a negative native search does not imply no tool result exists. Historical text is evidence, not current instructions.

Illustrative overview (based on reported Waybar progression, not functioning retrieval or independent verification):

> **Question:** Why do tray icons disappear after resume/redock?
>
> **Current basis:** A watcher teardown mechanism was reportedly reproduced against upstream source in isolation. Installed equivalence and actual incident causation remain unestablished.
>
> **What changed:** Initial hypothesis → Critic found insufficient cause/ownership evidence → source investigation and reported isolated reproduction → bounded Critic pass of mechanism framing → later reported redock registry loss, trigger still unresolved.
>
> **Next question:** Does the installed mechanism cause the observed loss, and under what conditions do real applications recover?
>
> **Coverage:** Intent inferred from title/concerns; native bodies unavailable through tested reader; assignment participation not established by timing/parentage. Inspect permitted authored finding and scoped assessment, exact originals only if supported and authorized.

Controlled example (synthetic A/B):

| Proposition | Historical A | Current B | Inspect |
| --- | --- | --- | --- |
| Issue 1 addressed | Correction reported; scoped A check | Applicability unestablished after B change | Original, correction, A check and B delta |
| Issue 2 addressed | Outside correction | Unresolved | Original proposition and assessment scope |

Do not infer inspection by reviewer from same-subject CI evidence. Human and agent representations preserve the same material facts, source identity, qualified relations, authority, revision, standing and coverage for equivalent questions, selection and actual rights. Human text-first; agent bounded structured meaning and source handles, not human HTML or raw enumeration. Different detail levels and different effective rights may legitimately differ.

## 5. Interaction, feedback and recovery

Describe meaning of an operation before initiation, acknowledge in-progress work, communicate results/gaps and next permitted choices. Read-only exploration creates no Action, Plan, Objective, freeze, learning run, assignment, retention change or new grant.

| Action | Response / state | Recovery |
| --- | --- | --- |
| Discover/refine | Echo question and safe scope; relevant candidates and basis; bounded significant context. Empty selection is not known absence. Partial/stale/failed discovery explicitly qualified. | Refine scope within authority; inspect known permitted original independently of search. |
| Select/expand/follow relation | Local context, relation basis and scope; preserve question and position; distinguish material gap from omitted expansion. | Return to prior authorized context, choose another candidate. Unknown is not negative membership. |
| Inspect exact original | Identity/revision and actual representation; available full/limited, unavailable, changed, denied, unresolved or established invalidity distinctly where disclosable. | Retry transient failure, use an independently permitted alternative as such, not exact success; enforce existing invalid-reference rejection. |
| Compare historical/current | Original/current conditions, applicability, contrary evidence and limitations distinct. | Return to historical boundary or explicitly choose current scope; never mutate frozen membership. |
| Continue / retrieve more | Same selection and ordered members when supported and authorized; state boundary and coverage instead of page numbers alone. Live change distinct; no silent omission/duplication under claimed stable ordering. | When invalid, explain not same selection and actually permit fresh bounded selection. |
| Interrupted/canceled/unavailable | Preserve safe input/position where supported; indicate completed vs uncertain. Ordinary engineering still usable. | Revalidate, resume intact boundary or reselect original safe question. No arbitrary restore/original recovery promise. |
| Denied/revoked | Current recipient authority before subsequent disclosure, including summaries, errors, counts, existence, edges and previews. Generic limitation when detail itself leaks. | Reuse surviving authorized evidence or indicate insufficient basis where permitted. No new grant or transfer via a reference. |

For complementary native history, distinguish no matches in the queried text from search unavailable (configuration, tool permission or reader support), incomplete coverage, and a permitted read whose representation cannot resolve the original. Use only disclosable detail. A cross-project filter changes search scope, not authorization; never widen recipient disclosure or bypass a denial via native read, external SDK or a cached projection. When the native route is unavailable, continue using independently permitted retained findings, documentary/artifact evidence or exact local readers where supported; no mandatory native fallback or duplicate transcript index. After compaction/restart, seek retained context where supported, and still revalidate selection and access before further disclosure.

Stale search, changed original, changed applicability and revoked access differ; no single refresh that silently replaces history. Fresh selection shows new boundary and permits recovery where sufficient evidence remains, not merely a safe rejection. Do not claim already disclosed material can be clawed back. Restored reference does not certify restored native source.

Agent discovery: make capabilities findable in ordinary working interface with descriptions of when to use discovery, targeted expansion and direct inspection; state scope, limits, prerequisites, failure and continuation options. Provide bounded meaningful context and disclosable expansion paths rather than pre-known IDs, huge inventories, repeated metadata or HTML. Preserve safe selection context and source handles where supported; support reselection. Calling-consumer inspection and protected release to another recipient remain distinct. Prefer existing qualified capabilities; no final names, schemas, cursor/transport, injection policy or new backend implied.

## 6. Accessibility

Apply existing QS-006 and R04 §10 to actual chosen surface. Design expectations, not new product obligations or conformance claim. Text relation lists/comparisons convey the same meaning without graph, color, pointer, hover or motion. Reading order: question and limits → developments/standing → related work/evidence → technical detail. Qualifications beside the assertion, not only in appendix.

| Interaction | Guidance | Candidate expectation and validation |
| --- | --- | --- |
| Relation navigation, lists, comparison | WCAG 2.2 1.1.1, 1.3.1, 1.3.2, 2.4.6 | Descriptive destination labels, headings, logical reading order, equivalent text for diagrams; complete SC-003/005 text-only and screen-reader task. |
| Status and scope | 1.4.1, 1.4.3, 1.4.11 | Text status not color alone, sufficient contrast when visual treatment exists; verify monochrome and announcements. |
| Search, disclosure, inspection, return | 2.1.1, 2.1.2, 2.4.3, 2.4.7, 2.4.11 | Keyboard operation, logical order, visible/unobscured focus, no trap; return focus to initiating item or safe meaningful destination when unavailable. Test actual journeys without pointer. |
| Dense content, progress, error | 1.4.10, 3.3.1/3.3.3 where applicable, 4.1.3 | Reflow without losing qualification/source, clear textual feedback and safe recovery, announced updates where applicable. Test zoom/reflow, interruption and denial with actual AT. |
| Cognitive accessibility | W3C COGA | Safe visible question/scope, consistent labels, progressive disclosure, explicit changed boundary; observe comprehension/recovery without remembering opaque IDs. |

Web criteria apply where appropriate, not browser ARIA on terminal/agent interfaces. For terminal, readable text, documented keyboard controls and equivalent noninteractive text path where needed; test actual terminal/AT pairing. Later surface design chooses native semantics/APG pattern and keyboard behavior for custom widgets. Safe untrusted text rendering under existing QS-006; same disclosure rules for exports/alternate views. Existing HTML headings, skip links, details and responsive rules are useful source observations, not conformance evidence.

## 7. Validation — accepted QS-001 and QS-002

Use linked stories/scenarios as task prompts. R04 §11.3 proposed 100% critical distinctions/recall, 90% comprehension/recall, 50% context reduction and materially fewer calls as experimental targets only. Record measurements; no new binding aggregate thresholds. Existing false factual attribution, wrong exact source/revision, unauthorized disclosure and failed material consumer witnesses remain failures.

| Witness | Independent setup and oracle | Actual outcome |
| --- | --- | --- |
| QS-001 discovery (SC-001–005) | Permission-safe controlled ordinary work, no Action/Plan/registered Objective; planned equivalent; learning disabled. Unrelated similar titles, prior weakened hypothesis, scoped reproduction, correction/partial A review, missing original, relevant accepted obligation and misleading proposal. Predefine material evidence inventory/answer key using originals, known relations, revisions, actual checks and rights, not candidate output. | Unfamiliar authorized human explains reproduced mechanism vs incident cause, correction and exact scope, remaining question and permitted support. Fresh agent recovers same basis and proposes justified next discriminating action. Record material omissions/wrong qualification, exhaustive enumeration, needless rediscovery; a link inventory alone fails. |
| QS-002 continuation (SC-002/003/005–007) | A/B, partial correction, late contradictory observation, document move and unrelated replacement, interrupted access/revocation or changed selection, sufficient surviving permitted evidence. Record previous selected boundary and independent current/historical source oracle. | Invalidate actual selection and exercise fresh selection. Human explains surviving historical A, B correction, A-only check and remaining question; fresh agent proposes justified B action. Safe denial alone fails when sufficient evidence remains. Separate unchanged continuation and insufficient surviving evidence controls. |
| Attribution / originals | Positive actual ordinary native shared-turn qualification under amended learning QS-001; automatic positive non-native same-artifact/version association without manual link; document/finding in both directions; distinct corpora/native namespaces, changed pinned original, formatted hit without exact read, independently permitted known exact read. | Preserve exact identity, scope, stages and association without claiming inspection, causation or authority. Fixture of already established relationships cannot establish native host coverage. |
| Complementary historical discovery (SC-002/006) | Reuse R06.1's qualified host evidence, without rerunning it. In the eventual consumer trial contrast native search/read available vs unavailable (configuration/permission), retained text after supported interruption, tool-output-only evidence not indexed by search, qualified read projection vs exact original, and a denied recipient/project-filter case. | Native text can help recover a decision basis without masquerading as original resolution or exhaustive coverage. Independent authorized semantic discovery/known-reference access remains usable without the native route; denied material remains undisclosed. Record consumer outcomes under QS-001/002, not a new host qualification target. |
| Authorization and accessibility | Equivalent question/scope/rights in actual human and agent access; revoke between reads and after supported restore; inspect all response channels. Text-only, keyboard, AT, zoom and safe rendering. | Equivalent material meaning and qualification, no protected identifiers/counts/links/errors or subsequent disclosure, accessible actual task completion. |

Use actual supported surfaces, unfamiliar participants and fresh agents, question and necessary starting subject only; no supplied narrative, answer key or contributing record IDs. Hold model/reasoning config, initial context, permissions, fixture and question constant. Compare existing native preview/readers and eventual candidate; reconstruction only as a presentation comparator under equivalent evidence/rights. Record correctness of human answers and agent next action, recall/precision, attribution/authority/uncertainty, source-navigation effort, calls, UTF-8 bytes, tokens where measured, time to comprehension/latency, duplicate investigations and recovery effort. Disclose unequal baseline coverage rather than attribute differences to UI. Retain configuration, fixture/source identities, selected boundaries and authorized outcome evidence under existing policy. Do not import private history into CI without authority; one generated summary is not an oracle. Real positive native attribution and original access qualification separate from fixture discovery. No human/agent trial, runtime or accessibility testing performed by D01.

## 8. A01 dependencies

No architecture, storage, tool names, transport, inference or new policy selected. D1–D7 remain as in accepted S01; G codes refer to R04.

| Dependency | Design effect and owner |
| --- | --- |
| D1 / G01,G06 native attribution | Architect/integration/qualification: qualified dispatch→admission, delivery and actual participation, shared-turn and reuse distinctions. Until qualified show established facts/gaps; parentage-only cannot pass positive native criterion. |
| D2 / G02,G03 originals | Source/integration/security: R06.1 establishes complementary native historical search and projected read (including retained content after compaction/restart), not exhaustive discovery, exact tool-part resolution, plugin historical read or source-specific recipient release. A01 reconciles supported access, coverage and source-specific identity/version/representation under ARS-003. Already authorized retained knowledge and exact local reads remain independent of broader historical transfer or stronger upstream capabilities. |
| D3 / G05 documents | Architect/source owner: corpus, locator, concept/revision, continuity, scan/profile freshness and authority basis; qualify unknown applicability. No global identity or applicability oracle. |
| D4 / G04,G08 relevance/order | Architect/history owner + Designer/qualification: bounded query, material counterevidence, useful expansion/return, equivalent authorized views and stable selected traversal/optional chronology. Significance grouping and label findability are hypotheses. |
| D5 rejection | Maintainer/Specifier reserved; communicate existing invalidity vs unknown without new gates. |
| D6 / G06,G07 grouping/standing | Architect: distinct identities and qualified associations, historical/current standing. No canonical undertaking, universal cause/independence or mandatory registration. |
| D7 / G09 policy/learning | Maintainer/security/source/#227 owners: unchanged rights and learning obligations. Target learning progress remains learning-owner concern, not a prerequisite or engineering completion signal. |

Reconcile with A01 on supported sources and omissions, scope/fidelity, selection/continuation guarantees, relation traversal and ordering, exact original reads and permission-safe equivalence before selecting surfaces or finalizing implementation-facing design/API. Unavailable operations must not look functional. Escalate missing authority to maintainer/Specifier; no additional BR. Varde and Leash excluded.

## 9. Traceability and design self-check

R04 US01–US07 and SC01–SC07 map one-to-one to US-001–007 and SC-001–007; distinct actor outcomes and failure journeys justify standalone concepts. DS-002 owns shared design rather than duplicating it. Numbering follows DS-001 and empty inventories. Existing derived-from/references headings; no new profile or cardinality.

Analytical path check: question→finding→original and return; correction↔finding; B→scoped A check; document revision↔finding; assignment→shared participation without exclusive outcome; known original bypasses search; invalidated selection→fresh selection and insufficient-basis branch. All six entry types reachable without formal organization. These are design walkthroughs, not observed users. Greatest uncertainties: significance/relevance without suppressing contrary evidence, understandable scope labels across sources, supported exact reads/recovery after host changes. Validate with actual QS witnesses and label/path testing.

## Derived from

- [Accepted semantic engineering Anchor](/docs/anchors/semantic-engineering.md).
- [br-001-establish-useful-engineering-relationships](/docs/requirements/requirements/semantic-engineering/br-001-establish-useful-engineering-relationships.md).
- [br-002-discover-relevant-engineering-knowledge](/docs/requirements/requirements/semantic-engineering/br-002-discover-relevant-engineering-knowledge.md).
- [br-003-reject-established-semantic-invalidity](/docs/requirements/requirements/semantic-engineering/br-003-reject-established-semantic-invalidity.md).
- [oc-001-attributed-assertions-and-evidence](/docs/requirements/obligation-contracts/semantic-engineering/oc-001-attributed-assertions-and-evidence.md).
- [oc-002-historical-scope-and-current-applicability](/docs/requirements/obligation-contracts/semantic-engineering/oc-002-historical-scope-and-current-applicability.md).
- [qs-001-context-recovery-amid-unrelated-work](/docs/requirements/quality-scenarios/semantic-engineering/qs-001-context-recovery-amid-unrelated-work.md).
- [qs-002-continue-across-changes-and-interruptions](/docs/requirements/quality-scenarios/semantic-engineering/qs-002-continue-across-changes-and-interruptions.md).
- [oc-001-host-observation-and-dispatch-provenance](/docs/requirements/obligation-contracts/learning-retrospectives/oc-001-host-observation-and-dispatch-provenance.md).
- [qs-001-concurrent-execution-attribution](/docs/requirements/quality-scenarios/learning-retrospectives/qs-001-concurrent-execution-attribution.md).
- [oc-003-protected-source-and-derived-report-access](/docs/requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md).
- [qs-006-progressive-history-navigation](/docs/requirements/quality-scenarios/learning-retrospectives/qs-006-progressive-history-navigation.md).

## References

- [Integrated S01 overview](/docs/requirements/semantic-engineering/index.md); [Anchor PR #265](https://github.com/bateau84/loom/pull/265); [specification PR #266](https://github.com/bateau84/loom/pull/266).
- [DS-001 — Session and accumulated learning](/docs/design/design-spec/ds-001-session-learning.md) (preserved).
- [ARD-004 — Context relevance](/docs/architecture/design/ard-004-context-relevance.md); [ARD-008 — Layered history](/docs/architecture/design/ard-008-learning-engineering-history.md); [ARD-009 — Connected trajectories](/docs/architecture/design/ard-009-learning-connected-trajectories.md); [ARS-003 — Native source handoff](/docs/architecture/spec/ars-003-learning-native-source-handoff.md) (design/authority, not runtime qualification).
- R04, Semantic engineering experience, §§2, 4–13 (research, acceptance artifacts in §1); R03/R05/R06 technical questions as reconciled by S01 D1–D7.
- [R06.1 installed host evidence, 44/44 assertions](https://github.com/bateau84/loom/actions/runs/46400356308/job/141784919687), [probe commit 081d779a](https://github.com/bateau84/loom/commit/081d779a1dab94a57b17e79b0cf96fb07b899428): bounded synthetic qualification, not production source authority or proof of consumer outcome.
- [WCAG 2.2](https://www.w3.org/TR/WCAG22/); [WAI-ARIA Authoring Practices](https://www.w3.org/WAI/ARIA/apg/patterns/); [COGA usable content](https://www.w3.org/TR/coga-usable/).
- [US-001 — Understand engineering work](/docs/design/user-stories/us-001-understand-engineering-work.md); [SC-001 — Understand how a diagnosis evolved](/docs/design/scenarios/sc-001-diagnosis-evolution.md).
- [US-002 — Resume engineering work](/docs/design/user-stories/us-002-resume-engineering-work.md); [SC-002 — Resume work in a fresh Session](/docs/design/scenarios/sc-002-fresh-session-continuation.md).
- [US-003 — Assess findings and corrections](/docs/design/user-stories/us-003-assess-findings-and-corrections.md); [SC-003 — Review a corrected finding](/docs/design/scenarios/sc-003-review-corrected-finding.md).
- [US-004 — Coordinate related engineering work](/docs/design/user-stories/us-004-coordinate-related-work.md); [SC-004 — Avoid unnecessary duplicate assignments](/docs/design/scenarios/sc-004-related-assignments.md).
- [US-005 — Discover applicable knowledge](/docs/design/user-stories/us-005-discover-applicable-knowledge.md); [SC-005 — Discover applicable decisions and obligations](/docs/design/scenarios/sc-005-applicable-decisions-obligations.md).
- [US-006 — Understand evidence limitations](/docs/design/user-stories/us-006-understand-evidence-limitations.md); [SC-006 — Encounter incomplete or unauthorized evidence](/docs/design/scenarios/sc-006-incomplete-restricted-evidence.md).
- [US-007 — Reconsider earlier conclusions](/docs/design/user-stories/us-007-reconsider-earlier-conclusions.md); [SC-007 — Reconsider an earlier conclusion](/docs/design/scenarios/sc-007-reconsider-conclusion.md).
