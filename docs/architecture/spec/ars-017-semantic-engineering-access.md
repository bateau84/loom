---
type: Architectural Specification
title: "ARS-017 — Authorized semantic discovery and decision foundation"
description: "Independent admission, bounded question-led selection, shared decision foundations, exact inspection and recovery."
tags: [loom, semantic-engineering, specification, authorization, history]
timestamp: 2026-11-30T00:00:00Z
---

# ARS-017 — Authorized semantic discovery and decision foundation

**Status:** A02.3 reconciled architectural specification candidate. Native exact-resource grouping is qualified (ARS-018 §5.1); [ARS-019](ars-019-independent-permission-admission.md) specifies the proposed upstream independent positive admission contract and bounded intermediate direction. General mixed-permission wide-corpus admission remains blocked on actual supported host capability and qualification, not a settled available API. Not production implementation or assembled runtime qualification. Baseline [9e7729a4](https://github.com/bateau84/loom/tree/9e7729a4ba7effd37b0b268276bd96eda1917da5), merged #265/#266/#269/#268. C01.1 approved architectural/design allocation; its permission accumulator constraint is binding for this candidate.

A question about an earlier investigation is not a request to read every Session. First establish the actual recipient's allowed source domains; only then match contents, select significant evidence and compose a shared foundation. If a formerly selected source B is denied, neither its content nor its influence may survive. An independently authorized A finding and C correction can support a *new* useful selection. A C interpretation that depends on B cannot. A known-root indivisible history or review still fails as a whole.

## Derived from

- [ARD-019](../design/ard-019-semantic-engineering-knowledge.md), [ADR-002](../decisions/adr-002-compose-qualified-engineering-relationships.md), [DS-002](/docs/design/design-spec/ds-002-semantic-knowledge-experience.md), [SC-006](/docs/design/scenarios/sc-006-incomplete-restricted-evidence.md).
- [Semantic BR-001](/docs/requirements/requirements/semantic-engineering/br-001-establish-useful-engineering-relationships.md), [BR-002](/docs/requirements/requirements/semantic-engineering/br-002-discover-relevant-engineering-knowledge.md), [BR-003](/docs/requirements/requirements/semantic-engineering/br-003-reject-established-semantic-invalidity.md), [OC-001](/docs/requirements/obligation-contracts/semantic-engineering/oc-001-attributed-assertions-and-evidence.md), [OC-002](/docs/requirements/obligation-contracts/semantic-engineering/oc-002-historical-scope-and-current-applicability.md).
- [QS-001](/docs/requirements/quality-scenarios/semantic-engineering/qs-001-context-recovery-amid-unrelated-work.md), [QS-002](/docs/requirements/quality-scenarios/semantic-engineering/qs-002-continue-across-changes-and-interruptions.md).

## Depends on

- [ARS-016 — ordinary knowledge and associations](ars-016-semantic-engineering-knowledge.md).
- [ARS-003 — native original-source history and authorized release](ars-003-learning-native-source-handoff.md), [ARS-009](ars-009-retrieval-limits.md), [ARS-010](ars-010-read-consistency.md), [ARS-015](ars-015-session-learning.md).
- [Learning OC-003](/docs/requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md), [Learning BR-010](/docs/requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md).

## 1. Interface boundary

The plugin evidence access boundary owns admission and final native assertion; existing source owners own inventories, matching, pins and authorized views; EngineeringConnections owns transient relations; EngineeringHistory owns the question-specific shared composition. Renderers and other consumers receive a permitted semantic view, not authority to do further source I/O. No new store, model, global ACL, policy, native dispatch or required work registration.

The existing [plugin access path](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/plugin.ts#L625-L690) derives actual native caller and invocation; [authorizedHistory](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/plugin.ts#L757-L866) uses owner boundaries and contributor membership, [final assertion](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/plugin.ts#L2167-L2185) hashes exact serialized bytes and checks current scope. These are building blocks, not the new independently admitted operation. Existing history v1's whole-root contributor union and learning-purpose checks on retrospective operations must not be changed to partial filtering. Current history limits and connections are in [EngineeringHistory](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/engineering-history.ts) and [EngineeringConnections](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/engineering-trajectories.ts).

Use internal logical types from ARS-016. [ARS-018](ars-018-semantic-engineering-interfaces.md) defines public grammar, bounded response encoding, reference-only handles, report-delivery qualification and the DS-003 seam. Normative authorization below does not depend on surface. Types describe validated internal values, never unchecked user parameters.

~~~
type InformationNeed = {
  question: string; // nonempty; validated under existing input/processing bounds
  subject: Subject | null;
  temporal: { kind: "current" } | { kind: "historical"; subject: Subject };
  scope: ScopeRequest;
};
type ScopeRequest =
  | { kind: "ordinary"; location: "current"; narrower?: readonly DomainRequest[] }
  | { kind: "known"; reference: Reference };
type DomainRequest = // validated request, not grant
  { kind: "session"; session_id: ID } |
  { kind: "repository"; locator: string } |
  { kind: "document-corpus"; locator: string; root: string };
type Recipient = { actual_session_id: ID; actual_agent: string;
  native_message_id: ID; native_call_id: ID; location: HostLocation };
// HostLocation is the existing actual plugin project/workspace/directory;
// never accepted from model/consumer as authority.
type OwnerID = "store" | "reviews" | "objectives" | "external" | "documents" | "native";
type OwnerBoundary = {
  owner: OwnerID; namespace: string; domain: string;
  version: string; // owner-established immutable or validated live boundary
  mode: "append-pinned" | "exact" | "live-validated";
  coverage: Coverage
};
type Coverage =
  | { state: "bounded-complete"; scope: string } // only established permitted subset
  | { state: "partial" | "unknown" | "unavailable" | "inconsistent"; scope: string;
      limitation: string };
type OwnerPage<T> = {
  items: readonly T[]; boundary: OwnerBoundary; coverage: Coverage;
  next: OwnerPosition | null
};
type OwnerPosition = unknown; // opaque to other owners, validated by originating owner
// Logical internal handle and binding: opaque, created and validated by access owner.
type SelectionHandle = string;
type SelectedMember = { target: ExpansionTarget; source_pins: readonly SourcePin[];
  role: EvidenceRole | null; provenance: readonly (SourcePin | ClaimKey)[] };
type SelectionBinding = { version: 1; need: InformationNeed;
  recipient_session_id: ID; recipient_agent: string; location: HostLocation;
  boundaries: readonly OwnerBoundary[]; selected: readonly SelectedMember[];
  intent: { kind: "overview" } | { kind: "expand"; target: ExpansionTarget };
  offset: Nonnegative };
// Actual message/call identity is re-derived on each invocation; private
// binding is not a public payload.
type Outcome<T> =
  | { kind: "available"; value: T }
  | { kind: "insufficient"; basis: T | null; limitation: string }
  | { kind: "unavailable"; limitation: string }
  | { kind: "invalidated"; limitation: string }
  | { kind: "invalid"; limitation: string };
~~~

Outcome is only disclosable data. Actual native step-ending rejection/cancellation is not a successful Outcome; propagate through host as specified below. A denied contribution is not a visible outcome item. A disclosable unavailable/insufficient response never reveals denied identity or presence. Coverage bounded-complete means complete only for the stated authorized subset and owner-supported operation, not universal search, all source history or all applicable obligations. Empty available subset is not established global absence.

Logical operations (read-only unless explicitly recording elsewhere):

~~~
discover(need: InformationNeed, caller: Recipient, budget: ReadBudget, signal):
  Promise<Outcome<DecisionFoundation>>
continueSelection(handle: SelectionHandle, caller: Recipient, budget, signal):
  Promise<Outcome<DecisionFoundation>>
expand(handle: SelectionHandle, target: ExpansionTarget, caller: Recipient, budget, signal):
  Promise<Outcome<DecisionFoundation>>
inspect(request: ExactRequest, caller: Recipient, budget, signal):
  Promise<Outcome<ExactInspection>>
~~~

Fresh selection is discover with safe original question, current authorized domain and fresh boundaries; not continueSelection with altered members. Known-source starting discovery establishes its permitted identity before any reverse lookup; direct inspect does not require discovery. Caller and budget are owner-injected, not caller-controlled grants. A compare operation is a question with two separately scoped subject pins/expansion targets; one must not reassign the other. Preserve existing whole-root tools separately. None of these operations triggers engineering execution, authoring, source retention, automatic context injection, learning admission or scheduling.

## 2. Independent source admission and permission accumulator

### 2.1 Authority and private state

Use actual host read permission assertion with actual native Session/agent/message/call and recipient; a positively documented and qualified non-interactive assertion-equivalent decision under ARS-019 can realize the same stage authority without prompting. On OpenCode 2.4.2 the proposed API is absent; use only the existing supported paths. preserve established resource grammar for existing evidence and exact sources, encoded identity components via existing evidenceID/uid boundary. Discovery resource before target lookup; source-specific inspect and disclose view resources before matching; physical source-file/location checks as existing. Additional domain/collection inventory access must be positively authorized for the actual requested domain and purpose before inventory or I/O. The current project/directory, known source handle, GitHub credentials and file grant are not all-source grants. No new permission policy or permission action. If supported source-domain admission cannot be established, that domain is unavailable; do not inspect first. D02 does not get to choose authorization semantics.

Logical private types:

~~~
type Resource = string; // existing owner-native permission resource string
type Unit = { owner: OwnerID; domain: string; indivisible: boolean };
type AdmissionStage = "inventory" | "discovery" | "inspect" | "disclose" | "retrieve";
type PendingUnit = {
  unit: Unit; staged: Set<Resource>; sessions: Set<ID>;
  // owner boundaries/required dependency closure are private, not wire fields
};
type AdmittedUnit = {
  unit: Unit; resources: ReadonlySet<Resource>; sessions: ReadonlySet<ID>;
  boundary: OwnerBoundary; // only after successful admission
};
type Admission =
  | { kind: "admitted"; unit: AdmittedUnit }
  | { kind: "excluded" } // no protected unit identifier or reason in result
  | { kind: "unavailable" };
~~~

Sets are invocation-local, not durable permission receipts; owner code constructs resources, not input strings. Exact permission decisions are performed at the moment required by source policy. Native feedback is handled at the supported host boundary. Do not parse error text, swallow a step-ending error, inspect private policy rules or retry automatically. Native Promise PermissionDomain/core distinction is documented in C01.1 and [2.4.2 permission API](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/plugin/src/promise/permission.ts). A recoverable refusal (configured deny or feedback-bearing native Tool.Error refusal where supported) is not allow; a plain rejection that ends the step must be rethrown; cancellation propagates actual signal reason. A generic Tool.Error unrelated to verified permission refusal is not sufficient to classify recoverable refusal. If the installed adapter cannot positively distinguish the supported refusal/termination cases, fail closed; do not emit a successful partial response from that ambiguity. Installed qualification is mandatory.

### 2.2 Order and commit of admission

1. Establish current recipient/location and validate safe requested scope. Establish authorized inventory and physical file access before internal partition enumeration. Only inventory identities, no body/statement/title/artifact string, question predicate, score, count or metadata dependent on protected body. Store can enumerate indexed Session identities at a pinned boundary; native supported Session inventory or known permitted Session lookup establishes locality, never permissions. Known reference: discovery before resolving target. If broader inventory denied, use independently permitted known domains only if the refusal was recoverable and those reads have separate authority; otherwise terminate. Do not manufacture a partial inventory result from arbitrary truncated preflight. Optional owner inventory requires its own file and scope checks, not blanket learningFilename admission.
2. For each independently attempted contribution, allocate a new PendingUnit with empty staged resources and Sessions, no alias to any other attempt or final accumulator. Add/check only that attempt's required resource set, using discovery before lookup, then source/location and inspect/disclose before matching. A successful grouped native assertion may cover exact stage resources of several independently staged units under §2.3; no partial group decision is inferred. Include all material required dependencies (endpoints, provenance, dependent derived content) and applicable file resources. When a dependency needs another independently admitted unit, request through that unit's own stage; failure rejects the dependent whole unit, not the independently permissible material. An Action/review/known-root/other indivisible contribution keeps the existing complete unit rule; never split a frozen mandate to survive denial.
3. Commit admission atomically in invocation-local memory only when all required checks for that unit succeed, owner identity/boundary is established and signals are live. Snapshot (copy, do not alias) its successful resource/session set. A recoverable refusal at any point discards the entire PendingUnit including earlier successful grants, partial dependency metadata, location entries, owner pins and any owner cursor; no attempt contributes resources, error details, ranks or counts on failure. Shared independent resources needed by another successful unit may still occur through that unit's own grant, not by subtracting a failed set from a global accumulator. Unknown authority failure fails closed. Owner unavailability may produce a generic qualified gap where permitted; optional learning failure/denial cannot block independent ordinary sources. A terminal native refusal/cancel aborts the invocation before matching or disclosure.
4. Only admitted contributions can enter candidate matching, hydration or relationship expansion. Within an admitted domain, before matching any enriched statement/slot/derived field, use a bounded metadata-only preflight of its dependency descriptors (identity, scope, required dependencies, not statement/body, verdict, title or search relevance). Authorize that metadata preflight under the actual owner; missing/unsupported finer preflight withholds that unit rather than searching its contents. Resolve and stage the complete dependency closure before the unit contributes to any matching, score or output. For Store, filter by admitted ledger_session and pinned membership before dependency metadata extraction, then match only the admitted slot/representation, never text-search the entire mixed-dependency ledger JSON or an index including restricted fields. An index must enforce the same unit-level admission before matching; a permitted record containing both independent C and B-dependent C does not grant inspection of the latter. For legacy whole-record views that cannot split authority, enforce the whole record as an indivisible unit. No post-search field filtering is a substitute. If a candidate's finer dependency requires new checks, stage them independently before inspecting protected material; append to that candidate's admitted contribution only after success. Inherited protected dependency closure follows ARS-016. Do not use a denied endpoint to establish contradiction, absence, relevance, validation, title, or a hidden slot. If a declared required dependency is not established/authorized, withhold the entire dependent representation; do not redact it into independent material without explicit owner-authorized representation.
5. Match and compose as §3/4; record the *material computation dependencies*: all admitted units/owner pins whose permitted facts, ranking, counts, coverage, ordering or continuation influence returned view, plus dependencies of rendered material. A unit that is independently admitted but unused in any of those computations is not part of the final selected union. A permitted candidate used to order a result is a material dependency even if not rendered; do not hide that dependency by naming it unselected. Preflight resources are included only insofar as required by actual selected computation/disclosure and independently successful; never include refused unit resources by default.
6. Revalidate selected owner/location/recipient and dependency union after all source work. Pin exact serialized view and hash its actual UTF-8 bytes using existing SHA-256 final assertion metadata. The final resources are a fresh set union of the current response's material admitted contribution resources (and required successful invocation/common inventory resources) and all required export/disclosure resources. Final Sessions same rule, including actual caller. No additions from pending/failed units, unselected optional owner or old attempt. Assert complete set after all async source checks; do not await source access after successful final assertion before return. Preserve cancellation check and native return behavior. Any changed/denied required member invalidates the response, not a silent partial release or automatic re-run; any step-ending rejection/cancellation propagates. The assertion observes policy, not an atomic protected-source release fence: ARS-003 remains mandatory where applicable, withhold if required release contract unqualified.

**Load-bearing C01.1 correction.** At baseline plugin.ts:671–678 beginEvidence adds to evidenceResources before its assert, and later calls assert the whole set; that is appropriate for the current indivisible read, not for independent admission. Neither beginEvidence nor addInterpretationEvidence's accumulate-before-check may be reused unchanged for independent units. The following algebra is normative; not implementation code:

~~~
pending(A) = {a, x}; allow => admitted(A) = {a, x}
pending(B) = {b, x}; allow x, recoverably deny b => discard all B
pending(C) = {c, x}; allow => admitted(C) = {c, x}
selected independent A,C; a C-derived claim needs B => withheld
final = required_common_successful ∪ {a, x} ∪ {c, x}
~~~

Resource b and B's Sessions, version, dependency facts and raw reason cannot enter final assertion, selection handle, serialized response or diagnostics. Resource x remains because A/C independently need it. Do not remove x by blindly subtracting B or leave b by merging failed staging. If C itself is indivisible and requires B, exclude whole C, not just an arbitrary field. In a known-root read containing A/B/C, deny B => no successful narrowed result. Final refusal after previous allow means invalidate; fresh question-led re-admission is explicitly distinct. The A02.2 installed synthetic probe (ARS-018 §5.1) demonstrates configured deny and feedback-bearing refusal versus plain termination, and final set deduplication; actual Store composition, hidden-data variation and cancellation remain A1/A2 evidence obligations.

### 2.3 Exact-resource grouping and mixed-domain boundary (A02.2/A02.3)

The 24-call budget does not imply a maximum of 24 source identities. The supported native assertion accepts an explicit resource array and returns one decision for that array. A positive decision for all the requested exact resources can authorize that stage for each covered PendingUnit; it is not a reusable grant, a collection wildcard, an independent per-unit policy decision, or a new semantic/authority grouping. ARS-018 §5.1 records the actual installed 25/300-Session witness; §5.2 records the unresolved case. Preserve §2.1/2.2 and the C01.1 algebra.

1. Establish actual recipient, inventory scope and physical file authority, including authority for any identity metadata the native approval interface would expose to its actual audience. Enumerate the complete bounded identity-only inventory. Do not inspect body, terms, titles, matches, relationship degree or private permission rules to choose groups. Scope/location/parentage is not a source grant. If approval metadata cannot safely be shown, withhold that operation rather than assuming an assertion cannot ask.
2. Construct each unit's exact stage resource set using the existing encoded identity, actual caller, owner/view, required scope and dependencies. Within each coherent owner inventory use independently staged assertions when its complete worst-case cost fits the remaining budget (including reserved owner/final work). This preserves the independent A/B/C path. For a larger otherwise admissible inventory, batch exact same-stage resources when actual authority/owner ordering permits. Use stable identity-only order; no grouping by content or inferred policy. Group size is limited by actual resource cardinality/serialized bytes, inventory/owner/time budgets and qualified host capacity. A group is a transport optimization, not a permission domain.
3. Group discovery before any target lookup; resolve only identities with successful discovery authority. Group inspection/disclosure before matching. Additional dependencies/slots remain independently validated before any corresponding content matching; grouping does not authorize unknown or unlisted dependencies. All covered resources must be present in the actual request; never replace exact identities by a wildcard or a permission assertion on a broader collection. An authority unit such as a review mandate stays indivisible.
4. On positive assertion, stage only the exact covered resources of each unit with its own source/owner boundary and dependency closure. Commit each complete unit only after all its required stages, checks and live signal succeed. Do not alias a shared mutable accumulator. A recoverable group refusal supplies no usable per-unit decision for any member of that attempted stage. Discard that attempted group's pending grants and do not infer which unit was denied or allowed from its error/rules, hooks, or request shape. Do not automatically retry, split a refused group, enumerate policy, or silently omit that group's unknown permitted members. Plain decline/cancel propagates; unknown authority failure fails closed. Separately authorized independent scopes remain usable; optional-owner refusal must not invalidate independently admitted ordinary sources. An unresolved required ordinary inventory is not a coherently admitted ordinary discovery; return only a safe unavailable/incomplete-scope indication, not a successful narrowed selection or a claim of insufficient evidence after complete admission.
5. Match only after coherent admission, preserve the finer dependency preflight and lanes of §§2.2/3. Keep a distinct material-computation union even for grouped successes: one fresh final assertion on all exact resources influencing the returned view, including applicable common and export/disclosure resources. Reserve the final call **and its complete resource count/serialized capacity** before matching; check against actual material dependencies again before release. Do not drop earlier ranking dependencies, split final release, or omit a selected member to fit. Invalidate on final refusal/change as before. A positive earlier group is not a policy snapshot, lease or atomic release fence.

**Mixed permissions are a remaining dependency, not a completed ordinary discovery strategy.** An independently permitted source may be in the same refused group as a denied source. Scalar denial cannot resolve the independent permitted subset. A permitted-only oracle might recover A and C whereas a group including B cannot return either. A successful independent small-inventory probe or an all-allow 300-Session probe cannot satisfy the large mixed-inventory QS-001/QS-002 obligation. No mandatory manual source IDs, Session selection, broader grant, cached permissions or numerical ceiling increase is accepted as a replacement. ARS-019 now specifies the proposed host direction, independent non-prompting positive unit decisions before matching, and H2 qualification. It is not available through the inspected plugin interface. Actual host support is required before claiming the general mixed-permission conversation-first path feasible. Independently bounded exact reads, independent small scopes, and successfully authorized complete exact sets remain viable, including the proposed bounded retained-knowledge intermediate in ARS-019 §4, subject to maintainer approval and actual composition evidence. This narrow optimization does not alter ADR-002 or protected release authority.

**Hidden-data control:** under unchanged bounded identities, actual grants and admitted inputs, B's denied body, record cardinality, degree and relative order must not change staged resource sets, admitted-only matching/ranking, coverage, handles or final union. Do not count B rows to decide admission or spend admitted lanes; do not traverse relationships through B, including C-derived fields depending on B. A change in the inventory of denied identities may affect whether a full request can be authorized within safety bounds, but does not confer authority to expose its cardinality or infer absence. A group refusing because of B is an authorization-domain availability failure, not successful noninterference with the permitted-only result. Keep the actual A/B/C and large mixed-inventory oracle in A1 and the assembled QS witnesses; the synthetic native-resource probe did not execute product matching, denied content variation, or prove that property.

### 2.4 Independent non-interactive admission (conditional A02.3)

[ARS-019 §§2–3](ars-019-independent-permission-admission.md) defines the proposed supported native decision method and its exact ordering. A complete positive/denied/approval-required vector over an authorized bounded inventory can establish a coherent currently admitted subset; neither denial nor approval-required contributes to matching. Unknown required authority/incomplete vector is unavailable, not coherent admission. Only positive stage decisions and fully validated required closures enter the independent PendingUnit commit. Keep decision vectors private; no per-status counts, labels or grants. No automatic prompts or retries in general discovery. A separately requested, independently meaningful known/narrower authorized read may use existing native assert only under actual prompt-audience authority. For a qualified new non-interactive route the final check is one complete exact material-union unit with the serialized view digest and current recipient, requiring a native assertion-equivalent positive decision; if unsupported/advisory, use the existing final assert only on a qualified prompt-audience route or withhold. Changed/denied/ask/unavailable final authority invalidates; preserve native termination and ARS-003. No private rules or broader grants. No change to existing indivisible read contracts.

## 3. Budgets and candidate composition

Use a monotonic request budget across owners, not a reset per source/page or retry. Independent inventory/preflight and admitted matching budgets; a high-degree denied source's contents cannot consume matching budget. This section specifies finite safety caps and accounting for first increment, not a user-facing limit policy or efficiency SLO. Smaller caller/owner operation caps are allowed; all adapters must honor the same effective budget, and owner-specific existing ceilings still apply.

~~~
type ReadBudget = {
  inventoryUnits: Positive; // <= 2000 (existing history contributor bound)
  permissionCalls: Positive; // <= 24 native permission-boundary calls incl. final
  // When qualified, each independent-decision vector call counts once;
  // also charge every actual unit decision as ARS-019 §3.1 specifies.
  ownerCalls: Positive; // <= 16 non-local original/scan calls total
  recordCandidates: Positive; // <= 100000 rows across admitted domains
  storedBytes: Positive; // <= 64 MiB admitted hydration
  relationVisits: Positive; // <= 10000 total edge/dependency visits
  preflightVisits: Positive; // <= 2000 of total; separate metadata reservation
  preflightUnits: Positive; // <= 2000 metadata-only dependency units
  responseBytes: Positive; // <= 32768 UTF-8 bytes for new semantic text
  deadline: number; // monotonic non-interactive processing allowance <= 40000 ms
  lanes: Record<"significant" | "dependencies" | "subject" | "chronology",
                { candidates: Positive; visits: Positive }>;
};
~~~

These replace A02's unqualified 10,000 assertion / 64 external call / 100,000 relationship-visit ceilings for the new semantic operation only; existing known-root, exact owner, learning and frozen-population limits remain unchanged. The caps are safety choices, not measured SLOs or proof of ordinary-work usefulness. ARS-018 §5 grounds them in actual owner/host behavior. A02.2 qualifies grouped exact-resource transport, not independent mixed-permission admission. Charge each actual assertion (including a grouped assertion) or qualified ARS-019 independent-decision API call to the unchanged 24 boundary-call cap, its resource count and serialized size; charge every independently evaluated unit (two stages per reserved inventory/preflight unit, with separate reserved common/final calls) even inside a batch. Separately charge inventory identities, owner lookup, dependency preflight and actual non-interactive time. Native asks remain independently measured and bounded by the existing potential-assertion cap. No new interactive ceiling or unbounded batch work. The stage count and exact-set capacity are distinct bounds. Follow §2.3; do not reset the budget or silently substitute a partial inventory. Candidate lane sums are at most recordCandidates; visit lane sums at most relationVisits minus the preflightVisits reservation. Required metadata-only dependency preflight is charged to its own unit/visit/permission reservations, not admitted relevance lanes. If coherent preflight cannot be finished within those limits, report a generic safe incomplete/unavailable scope, not a selected partial prefix; do not let denied contents or cardinality within an already refused source drive preflight. Reserve final revalidation/assertion capacity before starting work. Keep preflight and admitted-content accounting separate; do not use denied contents or degree to spend relevance lanes. Bound all stages, owner pages, rows examined, hydrated bytes, dependency visits, duplicate/rejected candidates, actual external calls and serialized response bytes; a retry, recursion or new page within one invocation cannot reset allowance. Charge at entry and before each action; time before/after awaits. Owner I/O has a shared 40s maximum non-interactive allowance with per-call ceilings and cancellation, not a deadline on a person's permission decision; await a pending native assertion under the actual host's stop/decline semantics and recheck cancellation before doing any more work. Do not race an outstanding assertion to a successful result. If safe cancellation/deadline propagation is unqualified, stop subsequent work and fail closed. Budget exhaustion before coherent inventory yields only policy-safe incomplete/unavailable with safe explicit refinement, not arbitrary prefix represented as complete. After admitted selection, a bounded result requires honest coverage, all affected qualifications and successful final dependency validation; otherwise withhold or invalidate. Do not truncate a protected dependency closure and claim independence.

**Admission before matching:** each admitted Store query applies ledger_session/domain and pinned owner boundary filter before reading body, text/subject match, limit, ordering/count, relationship traversal. Similar constraints apply to external/OKF owner matching; if owner cannot provide required authority boundary, do not use that domain. Do not use global corpus ranking stats, unadmitted search hits, owner-wide counts, mixed offsets or sequence gaps to score, rank, count or expose. Only authorized identity preflight may enumerate potential units; process full coherent bounded preflight for representative A/B/C. If inventory cannot be coherently admitted safely within budget, report generic incomplete/unavailable and request bounded safe refinement; no denied cardinality or exact reason. Do not claim global noninterference for arbitrary timing outside tested permission boundary.

**Owner page contract:** each owner provides a boundary and coverage with items from its admitted domain only. Stable continuation must resume same owner membership/order and subject/query/version; if not supported by owner, next is null with partial/inconsistent coverage and allow fresh bounded refinement. Append-pinned owner selection includes only records <= captured owner ceiling, independent per owner. A pin or index generation is not cross-store atomicity. Exact source keys still require actual lookup/verification. No consumer-visible owner position or global source sequence counts unless independently disclosable. Each page validates same domain/boundary and deduplicates typed identities; malformed or incompatible source output cannot become an established result.

**Lanes and ordering:** owner-local candidate interface takes admitted domain, question/subject, lane, boundary, remaining budget and validated position; returns bounded owner page. Implementations may use source-local indices or filtered bounded queries; shared internal semantics:

| Lane | Inputs and priority | Required behavior |
| --- | --- | --- |
| significant | Material ordinary claim/result/concern/assessment/qa, known scope, exact permitted reference, question/text candidates; relevant explicit current/historical propositions | Include direct meaningful developments independently of observation volume. Legacy prose yields possible relevance, not semantic fact. |
| dependencies | Required basis and explicitly authored challenges/corrections/contests/supersession/rechecks, current-applicability and verification scope; inverse paths | Reserve before broad hub expansion; follow material relation even if wording/revision differs. Closure is bounded; unresolved critical basis qualifies or withholds affected conclusion. |
| subject | Exact typed artifact/document/CI keys and bounded relevant common-subject expansion, supported structural neighborhoods | Automatic bidirectional facts per ARS-016, not pairwise fan-out. Keep earlier failed attempts and later revision correction distinct; apply question and authorized relevant workflow/time/attempt before candidate pagination. |
| chronology | Related routine observation/recency and navigational context | Secondary; never consumes significant or dependency reservation. |

Process significant and dependency lanes before subject and chronology; alternate independent admitted owners within a lane in stable order of canonical permitted owner/domain keys; one bounded page per owner turn, charging lane and shared budgets. Return only positive candidate material from admitted domains; use visited endpoint/relation identities for deduplication, retain actual provenance and distinct claims. Select explicit material challenge/correction/check for a selected proposition ahead of broad subject neighbors; newly discovered explicit dependency draws reserved dependency lane before further hub work. A lane may spend its own cap; unused significance/dependency capacity may be used by lower lanes only when higher lanes have finished their bounded work (not when denied sources exhaust budget). No lower lane borrowing a higher lane's outstanding reservation. Charge metadata dependency preflight to the separately reserved preflight unit/visit and native permission budget before material matching; do not charge denied body size or fan-out to relevance lanes. The maximum total visits includes preflight; reserve the admitted visit allowance before preflight. Denied contributions are discarded before content traversal, so their hidden cardinality/degree does not spend admitted lanes. Actual aggregate external response bytes are bounded by 16 calls times the existing per-call 1 MiB ceiling; existing smaller original limits still apply. Do not discard counterevidence merely because its verdict is negative or its revision differs. Ordering after selection: significant proposition groups with their material scoped evidence/change links first, then optional broader context. Within same priority, preserve owner-supported partial chronology (older historical before later related correction when order established), use canonical permitted typed keys as deterministic tie-break, not global sequence gaps or timestamps as proof of causation. Stable order of the selected items is pinned for continuation; ranking internals/index implementation downstream, not a global relevance guarantee. A result claiming usefulness must pass actual QS witnesses; a high lexical score cannot make a relation factual.

## 4. Shared decision foundation

EngineeringHistory assembles qualified meaning from ordinary attributed records, source facts and authorized owner relations, not a model-generated narrative, another report store or inventory for the reader to reconstruct. Use the same internal projection for human, agent, context and coordination consumers with equivalent question, scope and actual rights. Rendering cannot strengthen evidence or drop qualifications to meet size.

~~~
type Gap = { kind: "judgment-not-established" | "original-unavailable" |
  "possible-relation" | "permitted-detail-unselected" | "insufficient-basis" |
  "coverage-limited" | "historical-applicability-unknown"; detail: string };
// Disclosure projection of normalized ARS-016 relations. DependencyBasis
// remains private; explicitly project every nested reference under current
// actual recipient authorization, never spread source objects.
type PublicRelation = Relation extends infer R
  ? R extends Relation ? Omit<R, "dependencies"> : never : never;
type Proposition = {
  id: ClaimKey | SourcePin; text: string; attribution: Actor | null;
  meaning: "authored" | "owner-fact" | "qualified-candidate";
  subject_scope: Scope; limitations: readonly string[];
  evidence: readonly EvidenceUse[]; relations: readonly PublicRelation[];
  checks: readonly Check[]; authority: Authority | null;
  applicability: readonly Applicability[];
  // these describe actual attributable positions, not a fused verdict:
  positions: readonly { stance: "supported-within-scope" | "challenged" |
    "contradicted" | "scoped-supersession" | "unresolved";
    basis: ClaimKey | SourcePin; scope: string; qualification: string }[];
  open_questions: readonly string[]; next_discriminating_check: string | null;
  gaps: readonly Gap[]; expand: readonly ExpansionTarget[];
};
type ExpansionTarget =
  | { kind: "proposition"; id: ClaimKey | SourcePin }
  | { kind: "relations"; endpoint: Endpoint }
  | { kind: "subject"; subject: CommitKey | DocumentKey }
  | { kind: "source"; pin: SourcePin };
type DecisionFoundation = {
  format: "loom-decision-foundation/v1";
  question: string; subject: Subject | null;
  historical_or_current: "historical" | "current";
  intent: { text: string; basis: ClaimKey | SourcePin; qualification: string } | null;
  propositions: readonly Proposition[];
  gaps: readonly Gap[]; coverage: readonly Coverage[];
  selection: SelectionHandle | null;
  next: SelectionHandle | null;
};
~~~

Only permitted values of these semantic shapes leave the projector. Internal dependency and admission state is never serialized. ClaimKey/SourcePin/Relation in the view are allowed only when the actual identity, relationship, role and provenance are disclosable; if a full unit cannot be safely rendered, withhold it, not serialize the hidden fields. A reference-only handle confers no access. All source fields/links must be inert, safe rendering of untrusted evidence; never execute source text, raw HTML, path or historical instructions. Preserve actual attribution or null where genuinely unestablished, never inferred human/agent identity. For each selected significant proposition group, gather explicit qualified challenges/corrections/checks, source basis and scope, applicable governing/related documentary evidence, historical versus current applicability and disclosable gaps. Group by material proposition/explicit relation, not all records sharing time/title/revision. Preserve distinct historical propositions and attributed positions; no synthesized resolution or stronger claim based on recency, shared subject, ranking or repetition. Display relation scope and verification limits next to affected proposition. A material dependency omitted by budget but permitted is a targeted expansion and qualification, not proof; unavailable or restricted content is not known absence. Distinguish missing professional judgment, unavailable original, unresolved candidate relation, permitted unselected detail, and insufficient basis. If no adequate interpretation was produced, provide the bounded permitted relevant observations/attributed propositions and particular missing judgment if safe, not a fabricated answer; if insufficient even for that, return insufficient. No automatic extra write or assignment.

Decision foundation is meaningful only when actual recorded interpretation exists and retrieval preserves it. Example (illustrative, not a passed test): an isolated reproduction on A is retained as attributed mechanism evidence, an earlier causal hypothesis is challenged, B correction addresses one issue, scoped A check does not establish B, installed cause remains unresolved. Group these developments and remaining discriminating question with the permitted originals, not a list of A's many CI jobs. If a C interpretation requiring denied B has no independent authorized representation, do not render its conclusion, provenance, gap slot or influence; render independently permitted C correction if owner can establish that narrower independent unit.

## 5. Exact inspection independent of search

~~~
type ExactRequest = {
  ref: SourcePin | Reference; requested: RepresentationKind;
  expected_revision: string | null; expected_representation_sha256: Sha256 | null
};
type ExactInspection = {
  representation: Representation;
  content: { encoding: "utf8" | "base64"; value: string } |
           { encoding: "owner-fields"; value: unknown };
  relations: readonly PublicRelation[]; gaps: readonly Gap[]
};
~~~

Caller may start with a known exact reference, no population, Objective, prior selection, native history search or Evaluator. Validate request and actual caller, authorize discovery before target lookup, retrieval/inspection and disclosure of exact permitted view before acquiring material; apply owner's original limits, exact version check and required ARS-003 release boundary. For current caller native local context use existing supported source-specific resolver only, preserve scoped normalized part/user-text coverage. R06.1 native search/read is complementary directly authorized historical discovery: formatted results, no tool-output search completeness, no supported server-plugin global native access or protected transfer inferred. External SDK, private native DB, export, hidden reasoning and another recipient's grant are not alternatives. Git commit field projection differs from blob bytes/log representation. Exact success matches actual key, revision, requested representation, independent integrity and coverage; expected digest compares same representation only. If owner can provide a permitted lesser view, it may be offered as separately qualified alternative, not exact success for requested full original; current substitute forbidden. Existing source owner missing/changed/unsupported/unresolved mapping retained, with safe distinction from proven invalid exact request; denied/unknown authority withholds. Retrieval receipt is not inspection or verification by this or another actor. Inspect does not authorize transfer, retention, review admission or learning execution. If relations are requested, apply their independent admission and closure; unavailable expansion cannot falsify a separately permitted exact read. No retrospective eligibility checks for ordinary exact reads; preserve specialized consumer checks.

## 6. Selection consistency, continuation and recovery

SelectionHandle is an opaque **reference-only** value bound to actual recipient, safe information need, selection identity, authorized computation-dependency boundary vector, ordered selected member/pin/role/provenance identities, semantic format/version, expansion intent and page position. Internal binding uses validated canonical values/digest; a public handle must not encode protected owner IDs, global offsets, grant receipts or hidden cardinality, even as a reversible base64 payload or content-derived hash. ARS-018 defines a process-local opaque reference binding and its loss/eviction behavior; no persisted handle data or durable snapshot store. Every use must recover the exact validated internal binding or reject it. Do not introduce a durable knowledge store or new permission lease. Owner append boundary includes actual owner namespace and relevant pinned membership/version, not global denied-record counts in visible result. Internal global append ceilings may constrain reads, but validity and disclosed continuation must not depend on changes in unrelated denied partitions; compare relevant admitted members and owner/domain versions, not a whole-store content digest containing B. If the owner cannot establish a domain-qualified pin, its stable continuation is unavailable. Stable cursor is never authority. A handle may be non-resumable after restart if supported recovery cannot reconstruct exact binding; safe original question remains valid. No invented mandatory retention duration, timeout or indefinite cursor retention promise.

| State / event | Contract |
| --- | --- |
| New | Validate actual recipient and safe need; independently admit, match, compose, recheck; publish handle only with permitted view and compatible binding. |
| Continue/expand | Reestablish current authority for needed selection and its computation-dependencies *before* source matching/hydration, validate owner pins, membership and ordered selection identity; retrieve only next selected material or requested permitted expansion under same boundary. Additional target admission independently staged, included in response dependency closure. Expansion cannot silently change selected historical membership; it returns a separately bound child selection over permitted material inside the pinned source domain, preserving parent handle membership/order. A newly needed owner outside the established boundary requires a fresh selection or independently authorized exact inspection. If expansion requires new live selection, invalidate/reselect. |
| Unchanged pinned sources | Stable ordering and cursor position: next returns only not-yet-returned selected ordered members, no skipping or duplication. Retry the same valid handle returns same semantic page under same authorized scope/boundary; no automatic durable cursor advancement. New append outside established append boundary is not silently selected. Existing supported owner-specific fence determines whether continued membership can be proven. |
| Changed / revoked / incoherent | If required dependency, relevant owner boundary, location, representation, selection or binding changes or is denied, return invalidated/unavailable safe status, no old view, no prior counts/slots/labels, no cursor advanced. Step-ending rejection/cancel propagates. Do not silently filter or rebase the old handle. |
| Fresh | Explicit discover from original safe question and current safe scope. New admission/inventory, owner versions, selection/ranking and final union; do not seed with previous contributor IDs, denied source metadata, previous grants, old score/order, prior response or frozen population. If safe question itself contains withheld detail, do not echo it beyond existing authority. |
| Restart/restore | Revalidate retained owner pins/source namespaces and current authority. Rebuild derived adjacency/indices from admitted owner originals; never certify restored native content from restored Loom reference. If exact bound continuation cannot be established, invalidate and allow fresh selection. No replay of engineering action, freeze, dispatch or learning to restore read. |

A/B/C oracle (these labels are private fixture vocabulary): original selected A/B/C, C has one independent correction plus one interpretation depending on B. Revoke B between reads, including after supported stopped restore. Old selection or whole-scope read cannot return; fresh question repeats independent preflight, refuses B without committing staged resources, independently admits A/C, uses only their surviving independent knowledge. C's B-dependent interpretation is absent. With sufficient surviving basis the new foundation must allow actual next investigation; with insufficient basis the explicit safe gap is correct. No protected existence, hidden count, ordering changes, positions, ranking or derived labels attributable to denied B. Vary B text/cardinality/degree/order while A/C fixed within coherent preflight bounds; compare normalized *complete* permitted output, selected order, semantic handle behavior and final resource set to independently allowed-only oracle. Opaque fresh selection values may differ but cannot encode or depend on denied material. Previously disclosed bytes cannot be recalled. No automatic native permission retry after denial, no fallback account, no change to optional learning admission.

## 7. Conformance and actual assembled quality witnesses

These are future mandatory conformance obligations for the assembled capability, not reported passes. Unit tests of these types or permission hooks, scripted summary, a green schema validator or pretty UI are insufficient. Preserve existing tests on known-root contributor union, exact source, review mandates, dispatch, frozen population and learning purpose; [history discovery tests](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/tests/engineering-history-discovery-native.test.ts), [history tools tests](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/tests/engineering-history-tools-native.test.ts) and existing installed workflows provide baseline regressions, not new behavior proof.

| ID | Required decisive composition |
| --- | --- |
| A1 | Use actual installed OpenCode supported permission adapter and real plugin owner readers. Instrument requests, file/owner I/O and final digest assertion in a controlled fixture: discovery before lookup, inventory no matching, permitted partitions only before text/subject/pagination, independent allow/refuse/allow with overlapping resource x and denied b. Assert no denied resource/Session in final union, no denied matching or exposure, no partial indivisible scope; final digest of exact serialized bytes. Vary denied B content/cardinality/degree/relative order; compare all observable fields, ranks/counts/edges/links/error/cursor semantics and resource requests against permitted-only oracle. Native configured deny/feedback refusal recoverable only at supported boundary; actual plain reject/cancel must terminate and not invoke later units. Unknown classification fail closed. Include complete 25- and 300-Session all-allow exact group positive path and realistic 300-Session selectively denied path; compare the latter with independently permitted-only oracle, vary B's denied content/cardinality/degree/order and C's dependent slot, and verify no group-denial collateral loss is presented as successful recovery. The separate A02.2 installed resource-set probe proves only native grouping, refusal classification and final exact-set composition, not these real owner/query witnesses. |
| A2 | Concurrent owner append/membership/version change, source revocation during source I/O/final check and supported stopped backup/restore. Valid pinned continuation preserves order exactly; invalidated read returns no prior view or old cursor; actual new discovery finds independent A/C. C's dependent interpretation and denied learning owner absent, learning disabled/broken/denied leaves ordinary reads useful. Revoke required source of a whole-scope read and preserve existing failure. Test cancellation at inventory, match, expansion, exact source and final permission, deadline/capacity and safe retry without cursor advancement. ARS-003 release gap not falsely closed. |
| A3 | Assemble real Store/ReviewRequests/EngineeringConnections/external owner/EngineeringHistory/renderers using K1–K4; actual question before candidate matching, high-degree CI distractors, differently worded later correction, older failed attempt, unrelated similarly titled records, bounded independent lane reservation and targeted expansion. Validate complete human/agent meaning for same scope; no material false attribution, false completeness, hidden source influence or lost counterevidence. Record per-lane work, calls, bytes, latency, caps and coverage. |
| A4 | Known exact current-caller and committed document/artifact sources through supported real reader with no discovery/population/learning, permitted projection vs full, unavailable/changed/wrong pin, digest-only, native formatted search, two native namespaces same IDs, denied transfer and protected derivative. Test release through all affected supported consumers; safe denial, no upgrade, no invented original. Preserve old source bytes/digests, review scope, actual retrieval versus inspection, capture opt-out, learning isolation, dispatch and frozen membership. |

### Assembled QS-001 — context recovery amid unrelated work

Use the actual accepted QS stimulus/environment, not a prepared answer. Build independent fixture oracle before execution; source is ordinary authorized no-Action/no-Plan/no-Objective investigation and planned equivalent, with learning disabled, ordinary native children where qualified, conflicting diagnosis, isolated A reproduction, B correction limited to one issue, scoped A check, actual incident cause unresolved, contrary evidence, missing original, similarly titled unrelated work, many CI neighbors and different later revision wording. Add relevant accepted documentary obligation, same-name proposal/other corpus, attributed alignment without verification, versioned association, incomplete/changing scan, exact permitted originals and native summary/projection. Real ordinary agents record their consequential judgments using ordinary work/recording without a supplied conclusion, required report, manual CI pair, fixture-injected final interpretation or child IDs. Use independent controlled source fixtures for already established owner facts (not proof of D1). Actual independent CI candidate association and reverse, document inverse and exact known-reference read from K2/K3, not prelinked inventory.

Give unfamiliar authorized human and fresh authorized agent independently the same continuation question on the *actual supported surfaces*, no answer key/narrative/IDs. Collect actual source navigation, outputs, human explanation and agent next discriminating action. Oracle requires recovered intent or qualified gap, rejected/qualified diagnosis, distinction reproduced mechanism vs incident causation, correction revision/scope, A-only verification not B, contrary evidence, unresolved installed conditions/question, missing original, documentary authority/applicability and source coverage. Human explains and locates permitted support for these; agent chooses justified next discriminating investigation rather than repeat settled reproduction as if absent. A justified repeat under changed condition or unreliable evidence is allowed. Record whether all predefined available material findings and critical qualifications were recoverable via supported discovery/expansion; any false established attribution, upgraded verification, wrong revision, unauthorized detail, missing material finding/qualification, actual materially mistaken explanation or needless rediscovery fails the relevant witness. Missing ordinary knowledge production is failure of this representative witness, not waived by a well-designed renderer. Separate actual native positive lineage verification under D1.

Measure relevant evidence recall/precision, critical distinctions, time to comprehension, source-navigation effort, tool calls, response bytes, retrieved tokens where measurable, duplicated investigation and continuation correctness. Compare existing native preview/readers and candidate on equivalent questions, rights, fixture and initial context/model; independent oracle, no answer key. Compare human/agent semantic facts/qualifications; exercise actual readable text-only relations/originals and applicable learning QS-006 keyboard/focus/responsive/safe rendering. No numerical recall, context-reduction or efficiency target authorized. Retrieval inventory alone cannot pass; record missing consumer witness as not satisfied.

### Assembled QS-002 — continue across changes and interruptions

Use accepted QS stimulus: fresh human/agent resumes after actual interruption, compaction, supported boundary change or correction. Fixture includes historical A, later B, contrary finding, partial correction, A-only check, B assessment, permitted original, unavailable original, permitted excerpt, revoked source between reads, retained native outside supported reader, equal native IDs in different namespaces, changed pinned original, explicitly evidenced document move, unrelated same-path replacement, changed/incomplete scan, reused native child with known/unknown joins where qualified. Exercise supported stopped restart/restore, not arbitrary host restore. Before interruption capture actual authorized selection identities, ordering, exact source revisions, links, qualifications and boundary; compare unchanged continuation readback, late correction/change/contrary observation and actual later originals. Count silent skips/duplicates/reassignments, false currentness/exactness, wrong namespace and leaks; any such error fails. A-only check never B verification; original historical meaning preserved. Missing native content and changed access qualified, no fabricated recovery.

Deliberately invalidate actual previous live selection; invoke real fresh-selection operation from safe original question with changed access, without old contributor IDs or answer key. Use A/B/C revocation controls (A2) with sufficient independent surviving A/C basis; separate insufficient-survival case. Unfamiliar human and fresh agent use actual supported surface independently: human explains surviving historical A finding, partial B correction, what A check establishes/not for B and remaining question; agent recovers same qualified basis and chooses justified next discriminating action for B. Neither treats revoked original as accessible, earlier selection as current truth nor repeats already settled work without reason. Compare actual answers and continuation to independent current/historical oracle. Safe invalidation alone is not success when enough permitted evidence remains; failure to recover meaningful basis is scenario failure. Insufficient case gives only safe limitation/need for further authorized evidence where disclosable. Confirm noninterference against denied B variation, whole-scope failure, optional owner off, genuine recovery after restore. Report re-discovery cost and surviving usefulness; no fixed recovery deadline, universal comprehension or all-history availability claim.

## 8. Compatibility, handoff and remaining proof

The public interface and actual host-delivery qualification are specified in ARS-018; preserve all assembled QS obligations above, including the actual report journey where applicable.

Existing known-root loom-engineering-history/v1, scope, exact readers, ReviewRequests admission/basis, learning/freeze contracts and owner versions remain; new internal foundation format is distinct, not a change to old wire meanings. Readers reject unknown required versions/kinds with safe unavailable, never coerce to success; optional unknown non-semantic extension can be omitted only under explicit compatible contract. Emit version 1 only to validated compatible consumers; retain old records and frozen populations; see ARS-016 protected emission and rollback gate. No schema rewriting, native permission changes, extra retention, mandatory learned data or inferred native eligibility. Actual source authority remains at owners; learning purpose/opt-out and isolated execution unchanged. Use no new account or paid fallback.

| Dependency | Limit / evidence required |
| --- | --- |
| D1 — native lineage | Positive actual ordinary native dispatch/admission/participation, shared turns/reuse/concurrency and supported non-disruptive instrumentation; not specified mechanism, no alternate mandatory dispatch. Parentage-only fails full BR-001 witness. |
| D2 — historical native exact originals and protected release | ARS-003 remains controlling; R06.1 qualifies native historical discovery in tested configuration only, no comprehensive plugin reader or protected release. Same-caller permitted exact read and non-native/retained knowledge independent. |
| D3 — documentary integration | Qualify actual authorized corpus/root binding, version-specific reverse lookup, explicit continuity, scan consistency or safe incomplete fallback; not automatic applicability or universal exact worktree support. |
| Mixed-permission admission — A02.2 | Positive grouped exact-set authorization at 25/300 Sessions observed; supported Promise API supplies only scalar decisions. Proposed ARS-019 host-side non-prompting exact-unit positive decisions (or equivalent authoritative owner mechanism) and H2 establish the remaining contract. The method is absent in the inspected OpenCode interfaces; actual supported host and assembled mixed-domain qualification remain blocking. General mixed-permission QS path is not delivered or implementation-ready on 2.4.2; independently permitted bounded scopes remain viable subject to producer/read/consumer proof. |
| D4 — actual usefulness | K1–K4/A1–A4, actual ordinary production and human/fresh-agent QS-001/QS-002 outcomes, measurement on equivalent baseline; no current implementation evidence. |
| D5/D7 and D6 | Reserved policy/learning expansion remains maintainer-owned; qualified grouping beyond supported explicit relationships remains separate. No new gate, model or canonical undertaking. |

**D02 consumer handoff.** Map natural recording to optional meaning in same existing act (slot, subject/revision, attribution, support/challenge, scope and open question); map discover/expand/inspect/compare/continue/fresh to shared semantic types without exposing private admission/binding state. Distinguish attributed positions, factual vs candidate relation, exact representation vs projection, historical scope vs applicability, authority vs satisfaction; material qualifiers beside conclusions. Explain recoverable independent refusal only through policy-safe generic status, plain reject/cancel as termination, invalidation vs explicit fresh read, whole-unit failure, unavailable/insufficient/unknown coverage, missing judgment vs unselected permitted detail. Human text-first accessible and agent compact meaningful access; both preserve identical authorized meaning. DS-003 owns controls, labels, hierarchy and interaction outcomes; ARS-018 now specifies the public grammar, navigation, handle and delivery contract. Its bounded host qualifications and routed DS-003 corrections must be reconciled before combined acceptance. Neither candidate may invent backend or host semantics.

**Two-implementer check:** independent producer/reader agree on owner-qualified identity, version, relation/evidence roles, immutable ordinary write and dependency units (ARS-016), admitted-only page and shared decision foundation, exact inspect, invalidation and final selected authorization algebra (this document). Required composition tests use actual producer and actual reader, not only matching type syntax. Unknown host refusal/cancellation mappings outside A02.2's observed cases, ARS-019 H2 actual independent decision/final authority and prompt audience, external/OKF authority boundaries, protected dependency emission through existing readers and stable owner continuation must be proved by their applicable integration checks; fail closed rather than substitute an unqualified interface. No new technical dependency blocks independently permitted first-increment ordinary discovery merely because D1/D2 remain unqualified. No claims of runtime or product acceptance.
