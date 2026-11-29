# Semantic engineering — S01 core requirements (proposal)

**Status:** Reviewable specification candidate, not accepted requirements or implemented capability. Maintainer-accepted direction is the S01 assignment; R01 is an unmerged Anchor draft. Base: [af229b04](https://github.com/bateau84/loom/commit/af229b04f1418c970819ae178c297196bd27644b) after #263/#264. This bundle does not approve the pending Anchor or change #227.

## Intended outcome

A human or fresh agent investigating a problem can recover what is known, why a conclusion was reached, what changed, what still applies and what evidence can be inspected. For example, a prior debugger reports a hypothesis, another agent challenges it, a coder addresses one issue, and a reviewer verifies only revision A. An authorized consumer should find these relations and their limits without reading every child Session, creating a Plan or running an Evaluator. A passing test on A must not be presented as verified correctness of B.

The first usable increment covers retained, authorized ordinary engineering knowledge and supported factual relations, with explicit gaps. Native delegation remains the ordinary workflow; exact native capture/recovery beyond qualified support, automated obligation applicability, new disclosure/capture policy and further learning expansion are not assumed. Design and architecture remain open.

## Behavioral requirements

- [BR-001 — Establish useful engineering relationships](../requirements/semantic-engineering/br-001-establish-useful-engineering-relationships.md)
- [BR-002 — Discover relevant engineering knowledge](../requirements/semantic-engineering/br-002-discover-relevant-engineering-knowledge.md)
- [BR-003 — Reject established semantic invalidity](../requirements/semantic-engineering/br-003-reject-established-semantic-invalidity.md)

## Shared obligation contracts

- [OC-001 — Attributed assertions and evidence](../obligation-contracts/semantic-engineering/oc-001-attributed-assertions-and-evidence.md)
- [OC-002 — Historical scope and current applicability](../obligation-contracts/semantic-engineering/oc-002-historical-scope-and-current-applicability.md)

## Quality scenarios

- [QS-001 — Recover context amid unrelated work](../quality-scenarios/semantic-engineering/qs-001-context-recovery-amid-unrelated-work.md)
- [QS-002 — Continue across changes and interruptions](../quality-scenarios/semantic-engineering/qs-002-continue-across-changes-and-interruptions.md)

## Proposed amendments to existing normative homes

- [Learning OC-001 — Host observation and dispatch provenance](../obligation-contracts/learning-retrospectives/oc-001-host-observation-and-dispatch-provenance.md): clarify dispatch, confirmed input admission, shared native turn and engineering attempt. Preserve distinct invocation attribution; no invented exclusive outcome.
- [Learning QS-001 — Concurrent execution attribution](../quality-scenarios/learning-retrospectives/qs-001-concurrent-execution-attribution.md): add positive shared-turn and negative non-admission/recovery witnesses. Existing acceptance criteria remain intact.
- [Change log](log.md)

These amendments are explicitly proposed additions, not silent replacement of previously accepted wording.

## Authority and source status

| Source | Status at S01 | Use |
| --- | --- | --- |
| Maintainer S01 assignment | Accepted product direction; S01 deliverable authorized | Primary authority for all new proposed obligations: conversation-first, deterministic guardrails, accessible evidence, transparent native integration, preserved autonomy. |
| [R01 PR #265](https://github.com/bateau84/loom/pull/265), [R01 candidate Anchor at d53b7d75](https://github.com/bateau84/loom/blob/d53b7d7580dd7b43906343a35848ecbd6658a516/docs/anchors/semantic-engineering.md) | Open draft, head `d53b7d7580dd7b43906343a35848ecbd6658a516`, independent acceptance not established | Candidate wording, completion conditions and reserved policy questions; [maintainer direction provenance](https://github.com/bateau84/loom/pull/265#issuecomment-7264622500). S01 does not depend on this draft being accepted. Use pinned external link until the Anchor is integrated; reconcile after review. |
| R02 — *Loom's existing semantic foundation*, baseline `af229b04`, §§3–12 | Research/gap assessment, not a new product decision | Existing identities/owners, G01–G07, vocabulary and reuse; selected CI/test inspection not proof of broader feature. |
| R03 — *Loom: transparent native subagent integration*, 29 Nov, baseline `af229b04`, OpenCode 2.4.2 `fc31a485317970bcf6be7b431a9830aaef875731`, §§2–4, 7–9; E1/E2/E5 | Research; reported 19/19, 15/15 and 5/5 controlled checks; reverse wrapper order failed; user explicitly establishes shared-turn fact in S01. Recommendations not selected or qualified for production. | Distinct call/admission/turn facts and limits; no mechanism selection. [Pinned native executor](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/core/src/tool/plugin/subagent.ts), [idle-message semantics](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/schema/src/session-message.ts#L298-L309) are the report's primary references. |
| R04 — *Semantic engineering experience*, baseline `af229b04`, US01–US07, SC01–SC07, §§10–15 | Proposed experience foundation, not accepted stories/scenarios, thresholds or designs. Observed Waybar material and illustrative scenarios distinguished. | Challenge coverage and define comparative verification, not new policy or requirements by themselves. |
| [Existing learning baseline](../learning-retrospectives/index.md), [ARD-007](../../architecture/design/ard-007-learning-historical-evidence.md), [ARD-010](../../architecture/design/ard-010-learning-retrospective-populations.md) | Accepted BR/QS/OC baseline per explicit ARD-007/010 authority clarification despite retained historical “Proposed” headers. BR-010/QS-006 explicitly accepted. | Preserve all existing obligations; implementation/qualification status remains separate. |
| [Concern baseline](../concern-records/index.md) | User-authorized, implemented within stated bounds; no universal agent compliance or live-host acceptance | Reuse concern, attribution, guidance, append-only and discovery semantics. |
| [#227](https://github.com/bateau84/loom/issues/227), [#263](https://github.com/bateau84/loom/pull/263), [#264](https://github.com/bateau84/loom/pull/264) | #263 merged at base; #264 compatibility merged; #227 open, production inference disconnected | Preserve isolated learning, frozen populations, exact source identities/permissions, incremental recovery and existing acceptance dependencies. No new learning authority. |

R02–R04 were supplied as prior-session reports; their original reports are not files in the verified Loom main tree. Report titles, baseline, section identifiers and consequential evidence/limitations are retained here. The source attachments and their underlying raw receipts are not republished in this PR. The author did not rerun R03 probes or independently audit their raw artifacts.

## Vocabulary — ordinary engineering knowledge

Use established concepts as they are. These are proposed shared readings, not new record kinds, API names or a global ontology. Entries marked **existing** summarize the established scope; **clarification** disambiguates for S01; **open** means the dependent detail is not settled. The contracts above and existing normative homes, not this explanatory vocabulary, own guarantees.

| Term | Meaning and nearest distinction | Status / basis |
| --- | --- | --- |
| Intent | Requested or accepted engineering purpose and constraints. A user-authorized statement is different from an agent's interpretation; preserve source and uncertainty if original intent is unavailable. A Session title, Action goal or Objective alone is not proof of user intent. | Clarification; S01, R02 G04, R04 SC01 |
| Session | Native conversation/execution identity, possibly multiple goals, turns or assignments, or none. Neither one objective nor one attempt by definition. | Existing; learning BR-001/002, R02 §3 |
| Action | Optional authored goal with retained identity/revisions; selection is attribution, not authority. | Existing; ARD-001, R02 §3 |
| Plan / WorkRef | Optional versioned intended work; WorkRef refers to historical work definition/revision, not completed or correct actual work. | Existing; learning BR-002/010 |
| Objective | Established or authored, source-linked engineering trajectory/question; an authored objective is interpretation, not proof of accepted intent, origin independence or exclusive participation. Ordinary work need not register one. | Existing + clarification; learning BR-007/010, R02 §3 |
| Assignment | Work requested of a recipient, with known scope/constraints; can be authored without native delegation. A dispatch may carry an assignment; native execution may not yet be admitted. Do not invent assignment identity for a Session. | Clarification; R03, learning BR-002/003. General historical assignment operations remain retired. |
| Dispatch | Particular native delegation invocation, distinct from the selected/reused child and requested work. A failed dispatch can have no admitted input. | Existing + proposed learning OC-001 amendment |
| Input admission | Positive native acceptance of an exact input into the receiving Session, distinct from preparation, child selection, input delivery or successful outcome. | Clarification; R03 §§2–4 |
| Execution turn | Host-established execution interval/outcome boundary in a Session, potentially with several admitted inputs and nested/background activity. Idle/return alone does not establish engineering completion. | Clarification; R03 shared-turn evidence |
| Engineering attempt | A qualified unit of actual work toward a requested or interpreted outcome. May span turns or share turn-level evidence with other assignments; not automatically one dispatch, one input, one turn or one Session. Exact generalized attempt boundaries without an established owner remain open (D1/D6). | Clarification/open; learning BR-002, R03 |
| Observation | Source-established record of what was observed under actual coverage; not proof of causation, correctness or hidden reasoning. | Existing; learning OC-001 |
| Claim / concern | Attributed statement about what is believed/reported; a concern raises an uncertainty or problem, not automatically a proven defect. | Existing; concern OC-001 |
| Finding | Consequential attributed discovery/problem or conclusion, with subject and stated evidence. May be suspected, supported, disputed or scoped verified; not a new kind or proof by its label. | Clarification; R02 §3, R04 SC03 |
| Decision / obligation | A selected course of action versus a binding requirement under its actual authority/scope; proposal, recommendation, or accepted decision is not evidence that its factual premises are true. | Clarification; R02 G04; document authority detail open D3 |
| Correction | Attributed response intended to address an earlier finding; original remains intact; documentation, handoff or claimed fix does not prove resolution. | Existing + clarification; concern OC-001, learning BR-004 |
| Assessment | Attributed professional judgment with its question, criteria, inspected scope and verdict/limits where established; distinct from the work produced and independent acceptance. | Existing; learning BR-003/004, OC-002 |
| Verification | A stated check of a proposition under identified subject/version, conditions, method and actual evidence/coverage. An author-reported PASS, receipt or retrieved source is not itself established verification of engineering correctness. | Clarification; semantic OC-001 |
| Historical validity | Whether a proposition/relationship was supported under its original conditions; historical existence/acceptance alone does not prove truth. | Clarification; semantic OC-002 |
| Current applicability | Whether established scope/conditions and authority apply to the present question/version; may remain unknown independently of historical validity. | Clarification; semantic OC-002 |
| Contradiction / contest | Counterevidence or an attributable challenge to a proposition or its scope; not automatic deletion or reversal. | Existing + clarification; R02 §4, G03 |
| Supersession | Later authorized replacement of a choice/interpretation within its established scope, preserving history. A claim to supersede is not proof of current authority. | Clarification; semantic OC-002 |
| Requested / selected | Sought under a question/mandate versus included in a stated population; neither establishes actual access, completeness beyond the boundary or actual inspection. | Existing + clarification; learning OC-002/004 |
| Supplied / retrieved / cited / inspected / verified | Actually provided to recipient / actual supported source access / author reference / examination to the extent established or claimed / established scoped check. Not a guaranteed sequence; independently qualified. | Existing + clarification; learning OC-002, semantic OC-001 |
| Relationship provenance / evidential support | How and by whom the relation is established or asserted, versus what evidence bears on its proposition. An authored support edge is not host attestation or proof of entailment. | Clarification; R02 §4, semantic OC-001 |
| Authority / availability | Permission or decision-making standing for a specific scope/recipient versus whether content exists and is retrievable. Neither confers the other. | Existing + clarification; learning OC-003, semantic OC-001 |
| Evidence gap | Known absence/not recorded, unknown attribution, not selected/excluded, unavailable/changed, denied, partial or unknown coverage, as disclosable. A digest is not the original; selection completeness is not knowledge completeness. | Existing + clarification; learning BR-005/010, semantic OC-001 |

## Traceability and reconciliation

All new clauses are proposals. **S** = sourced direction/accepted existing constraint; **D** = necessary consequence (without it the intended outcome fails); **P** = ordinary specification clarification; **O** = unresolved owner decision. No R02/R03 recommendation or R04 scenario alone authorizes a requirement.

| Accepted commitment / existing normative home | S01 treatment and reason | Coverage challenge |
| --- | --- | --- |
| Conversation-first, optional organization; learning BR-001/002/010, concern BR-001/002 | BR-001 (S/D): supported relations without registration; otherwise ordinary Sessions cannot yield the same usable knowledge. Do not change existing concern write semantics or mandate a relation schema. | R04 SC01/02/04; R02 G02 |
| Transparent native attribution; learning BR-001, OC-001, QS-001 | Proposed additions to existing OC/QS, not new parallel guarantees (P/D). Separate exact admissions from shared outcome; otherwise valid running reuse would be misattributed. | R03 shared turn, independent input, permission denial, missing hooks; R04 SC04 |
| Review basis, evidence and concern meaning; learning BR-003/004/005, OC-002, concern OC-001 | Semantic OC-001 (D/P) generalizes interpretation beyond admitted reviews; review mandate, same-invocation receipt and source-transfer authority stay in existing homes. | R04 SC03/06; false manifest/citations |
| Layered human/agent history; learning BR-010/QS-006 | BR-002 and QS-001 (D/P) add ordinary question-driven discovery and actionable context; retain underlying shared projection, original access, bounded navigation, exact readers and frozen/live distinction. | R04 SC01–SC06; no pre-known IDs, equal permissions, learning disabled |
| Historical scope and revisable interpretation; learning BR-002/004/008, OC-004 | Semantic OC-002 (D/P) unifies meaning of current applicability, not evaluation publication; QS-002 extends continuity to ordinary investigation. | R04 SC02/03/07; A/B, partial correction, interruption |
| Deterministic guards and autonomy; existing invalid-input/attribution/authority rejection, concern guidance | BR-003 (S/D/P) protects established meaning and existing rejection only; valid unsupported statements remain attributable. Extra gate policy (O). | Wrong exact identity, valid unsupported claim, denied read |
| Current source/recipient authority; learning OC-003/QS-004/BR-010 | Reuse unchanged, apply to new discovery and continuation; no second authority contract. BR-002/QS-002 preserve access to permitted scope and safe gaps. | R04 SC06, revoke between reads; existence/edge/count leaks |
| Existing #227 obligations; learning BR-006–009, OC-004, QS-002–005, frozen populations and isolation | Aligned, unchanged. Ordinary knowledge independent of Evaluator; no alteration of enrollment, execution, budget, retention, automatic processing or recommendation controls. | Existing qualification plus disabled-learning control; R03 E2/E5 are bounded research evidence. |

### Reconciliation dispositions

- **Aligned:** existing exact identities, original source ownership, concern uncertainty, immutable review requests, qualified review retrieval/coverage, history projection and disclosure. Preserve prior IDs and accepted criteria.
- **Missing coverage:** R02 G01 ordinary context, G02 objective-independent relations, G03 current applicability, G04 document/evidence authority, G06 artifact identity and G07 general assertion meaning. Address the minimum supported semantic outcomes above; detailed automatic document applicability and source/version resolution remain D3/D4.
- **Downstream-only:** R03 observer placement, wrapper ordering remedies, possible upstream native-origin/read extensions, current specialized owner reuse and R04 proposed interface concepts. Do not promote them into requirements or select an implementation.
- **Conflict needing reconciliation, not accepted-baseline weakening:** exclusive interpretation of dispatch/child work versus native shared-turn reality; the proposed OC/QS additions clarify that exact invocation attribution does not imply an individually attributable engineering outcome. Legacy exclusive bindings retain historical meaning.
- **Open decisions:** D1–D7 below; no missing evidence, deferred policy or unqualified feasibility counts as completed requirement coverage.

## R04 scenario coverage and numerical targets

| Proposed scenario | Requirement/contract | Verification |
| --- | --- | --- |
| SC01 diagnosis evolution | BR-002, OC-001/002 | QS-001: mechanism reproduction is not established incident causation. |
| SC02 resume in fresh Session | BR-002, OC-002 | QS-001/002: recover known context; unavailable original remains explicit. |
| SC03 review corrected finding | BR-001, OC-001/002, learning BR-003/004 | QS-001/002: partial correction and exact A/B verdict scope. |
| SC04 avoid unnecessary duplicate assignment | BR-001, learning OC-001 amendment | QS-001 and learning QS-001 amendment: distinguish proven overlap, possible overlap, reuse and unknown state; coordinator decides. |
| SC05 applicable decisions/obligations | BR-001/002, OC-001/002 | Recover source-linked authorized identified obligations and authority; general automatic applicability remains D3/D4. |
| SC06 incomplete/unauthorized evidence | BR-002, OC-001, learning OC-003 | QS-002: distinguish unavailable, denied, unknown, selected boundaries; suppress sensitive metadata. |
| SC07 reconsider conclusion | OC-002, BR-002 | QS-002: retain history; challenge only the affected proposition. |

R04 §11.3 proposed 100% critical uncertainty/authority accuracy and critical evidence recall, at least 90% human answer correctness and overall relevant recall, 50% lower retrieved context, materially fewer calls, zero unsupported factual relationships and zero unauthorized disclosure in controlled cases. These are not approved aggregate product acceptance thresholds. The last two reflect already required safety/correctness invariants for the applicable scope; controlled falsification is not a statistical SLO. Compare actual measurements and ask the maintainer to approve any efficiency/aggregate threshold before making it binding.

## Unresolved decisions and dependent specification

| ID | Exact unresolved meaning / evidence | Owner and dependent scope |
| --- | --- | --- |
| D1 | Which native lineage facts are reliably available in supported ordinary execution across concurrency, reuse, failure and plugin composition? R03 proved a scoped prototype, not arbitrary order or production integration. Which exact coverage can be promised beyond the accepted semantic rule? | OpenCode integration/Architect and qualification owner; BR-001 real native completeness and learning OC-001/QS-001 amendment. No exclusive assignment outcomes. |
| D2 | What recovery metadata and historical native originals can actually be obtained through qualified source-owner reads after compaction, lost observation, deletion or restart? Absent input is not universal non-admission proof. | Native/source owner + security/Architect; exact recovery, provenance and original access portions of BR-001/002, QS-002. Retained authorized evidence and explicit gaps can proceed. |
| D3 | How are authoritative OKF document identity/revision, acceptance and applicability established through change/move/supersession, and related to actual engineering work? Current corpus and typed links do not prove runtime integration. | Documentation/Specifier + Architect; detailed automatic requirement/decision applicability and traceability. Preserve available explicitly identified references now. |
| D4 | What relevance, entry points and selection coverage are sufficient for routine decisions, and how are contrary evidence and omitted branches surfaced? R04 targets need acceptance and measurement; no universal relevance oracle. | Designer/Specifier + validation owner; quantitative usefulness and generalized discovery design. BR-002 controlled qualitative coverage can proceed. |
| D5 | Which additional semantic inconsistencies should reject a Loom operation versus remain an inspectable warning? Which constraints have authoritative, deterministically observable inputs? | Maintainer/Specifier; future constraint-specific enforcement. Existing rejection/authority unchanged; BR-003 does not introduce new gates. |
| D6 | What constitutes an engineering undertaking/attempt without a registered Objective, and what cross-author relationships or claims of causal/independent participation can be established beyond exact observed facts? What is the trusted basis for a changed current standing? | Specifier with research/Architect; detailed attempt grouping and applicability rules. Qualified authored groups are not facts; do not require mandatory new IDs or pretend causation. |
| D7 | Whether capture, retention, discovery or disclosure extends beyond existing authorized source/project/recipient boundaries; and what real-work evidence justifies resuming learning expansion. | Maintainer with source/security and #227 owners. No expanded authority, retention, automatic policy changes, mandatory gates or production Evaluator execution. Deferral of further learning expansion beyond existing #227 commitments is not a blanket prerequisite on outstanding #227 work; its existing acceptance dependencies and authority remain unchanged. |

## Specification self-check and completion boundary

- **Omission:** A system that exposes only a pretty history report, requires an Objective for relations, or serves only recent positive claims fails BR-001/002 and QS-001. A system that cannot retrieve unavailable originals is not required to fabricate them, but cannot claim full native coverage. A system that disables all work to avoid invalidity fails ordinary-work usability.
- **Invention:** A graph database, runtime OKF index, universal native provenance after deletion, exclusive per-assignment outputs, mandatory review/dispatch gates, complete automatic applicability, universal causal inference, and numerical retrieval SLOs are not necessary consequences. They are not specified. Existing frozen learning membership remains separate from live knowledge access.
- **Composition:** Parent dispatch D1 admits I1; D2 admits I2 while the same child turn is active; one shared result later supports a scoped A finding. A later B correction addresses only one proposition. After permission revocation a fresh agent can see only permitted attributed context and a safe gap. OC-001/002, learning OC-001/003 and QS-002 allow shared lineage, distinct inputs, honest partial applicability and denied original access together; no result is assigned exclusively or counted as independent merely because there are two admissions.
- **Ready for independent specification review:** General relation/qualification semantics, ordinary selective knowledge access and verification boundaries above. Detailed native recovery, authorization expansion, document authority integration, generalized attempt grouping and performance thresholds remain unresolved. Do not begin architecture from assumed answers to those dependencies. No runtime change, independent review, product acceptance or executed verification is claimed.

## Documentation verification boundary

Uses existing exact OKF types, topic-local IDs, type indexes and topic log; no profile edits. R01's shared root/Anchor files are untouched. Cross-link to candidate Anchor by pinned external URL until it is merged; after integration reconcile source status and local link. Direct repository inventory, path and metadata-shape checks are separate from actual OKF server validation. No configured OKF MCP service in this session; graph integrity and typed inverse queries remain unverified. 
