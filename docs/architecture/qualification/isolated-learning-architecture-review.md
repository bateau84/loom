---
type: Architectural Assessment
title: "Isolated learning execution and participating engineering Sessions"
description: "Independent assessment of the smallest supported ownership boundary for the #227 follow-up."
tags: [loom, learning, isolation, provenance, qualification]
timestamp: 2026-11-28T00:00:00Z
---

# Architectural assessment — isolated learning and engineering coverage

**Recommendation: proceed with the restricted Loom-owned realization below. No universal native purpose-classification API is required for this route. This is permission to implement and qualify the design, not a merge or production-execution recommendation.**

This assessment was performed by the separately launched `/root/architecture` agent using the AOS Architect skill. It inspected reviewed baseline `ef4eb3c02b62add05ebcf566eb9d78a740b3e4db` and the pinned OpenCode 2.3.0 owners. It did not implement the follow-up, run installed acceptance, assess genuine reasoning, or authorize a provider. The integration owner subsequently proposed a fixed-purpose `loom_dispatch` operation; that narrow proposal is consistent with this assessment.

The current user instruction is the accepted behavioral authority for this increment. The repository BR/QS/OC documents cited below identify relevant obligations and verification semantics, but their front matter explicitly says **proposed for independent requirements assessment**. This assessment does not silently promote the entire requirements bundle to accepted product scope.

## Selected realization

Use two distinct, existing native execution shapes:

1. A fresh standalone native learning Session, durably enrolled by Loom before native input or recipient evidence retrieval, associated with its immutable engineering subject through the existing EvaluationStore/execution admission. It has no native engineering parent. Its helpers use native child dispatch under that learning root. Results are published and read through existing S5 readers.
2. A narrow fixed-purpose Loom engineering dispatch operation which forwards to the existing native `subagent` executor. Its **operation contract** establishes engineering purpose; actual native progress establishes the selected child. It does not accept a caller-supplied purpose classification. Raw, historical, or off-route subagent dispatches remain unclassified unless independently supported existing provenance establishes them.

The same native agent can be used by both shapes. Agent name, title, natural-language instructions, and project co-location supply no purpose authority. The learning enrollment and the engineering operation are concrete owner actions, rather than labels attached after execution.

No new scheduler, transcript discovery service, evidence database, account authority, or general classifier is needed. Durable enrollment and dispatch metadata belong beside the existing subject/admission records in `learning.sqlite`; original evidence remains with its current owners. The Stage 3 scheduler remains responsible for work opportunities, claims, cancellation, fairness and startup catch-up. The restricted execution consumer remains responsible for actual evaluation admission and recovery.

### Why these native seams are sufficient candidates

Pinned OpenCode [`subagent.ts`](https://github.com/anomalyco/opencode/blob/a6b15d33daf6ab7d35569f6d711fdb630b9f04e7/packages/core/src/tool/plugin/subagent.ts) checks native depth, resolves the agent, asks native permission, verifies reused-child parentage, and creates or selects the child. It then **awaits** `context.progress({ sessionID: child.id, status: "running" })` before calling `sessions.prompt`. The supported plugin `ToolEditor.update`/`Info.execute`/`ToolContext.progress` interfaces can preserve the native executor while inserting a durable, per-invocation binding at this point.

Do not reimplement native delegation with direct `session.create` calls for engineering dispatch. That would bypass the native depth, permission, existing-child and model-selection semantics the wrapper is meant to retain. Direct standalone creation remains appropriate for the already restricted learning recipient, whose source/account authority is supplied by the existing execution integration.

The native [`subagent-report.ts`](https://github.com/anomalyco/opencode/blob/a6b15d33daf6ab7d35569f6d711fdb630b9f04e7/packages/core/src/session/execution/subagent-report.ts) skips report generation for a standalone Session with no subagent job. A Session with native `parentID` can generate a synthetic parent handback even when driven directly. Consequently, making the learning recipient a native child of the engineering Session cannot satisfy conversation separation merely by avoiding the `subagent` tool. A standalone learning root removes that causal parent destination; its descendants' normal handbacks stay in its learning tree.

These are source-inspected candidates. Actual installed qualification must verify hook ordering, error propagation and the absence of original-conversation input across restart and late completion.

## Required invariants

### Learning identity and lifecycle

- Persist a pending exact learning enrollment before creating/adopting a recipient or validating source content for that recipient. It first binds the immutable subject/request/method and a `creating` attempt; after native creation returns, persist the exact returned Session as `ready` before any source retrieval or prompt admission. The native identity need not be guessed before source-free creation. Source retrieval and prompt admission require the enrolled identity, not a role name.
- Require a standalone local Session with the exact expected identity and empty initial native history. Verify the actual returned Session, including absent parentage and effective agent/model/location. The enrollment is not inference or source-release authority.
- Never adopt an unrelated existing Session after an ID collision. OpenCode 2.3.0 [`Session.create`](https://github.com/anomalyco/opencode/blob/a6b15d33daf6ab7d35569f6d711fdb630b9f04e7/packages/core/src/session.ts) returns an existing same-ID Session without comparing submitted creation fields. Prefer omitting the caller ID entirely: native creation allocates a fresh identity, while Loom retains the preceding durable creation attempt. A lost acknowledgement leaves that attempt uncertain and does not permit another create or guessed adoption. An empty native orphan is a disclosed availability cost, not an authorized recipient. A late successful return after cancellation should retain the exact identity as learning-excluded without making it executable. Fully bound ready identity can be read and reconciled; pre-existing or unresolvable identity is a conflict, not successful enrollment.
- Keep a durably attempted identity learning-excluded even if creation, reservation, prompt admission or retrieval fails. A failed evaluation must not return its partial activity to the engineering population.
- Preserve the existing execution ordering after enrollment: authority inventory, exact grant/reservation, durable admission, exclusive review issue claim, source revalidation, actual send enforcement, authoritative outcome reconciliation and S5 publication. Do not reinterpret a processing lease as an execution grant.
- Preserve the distinction between prepared input, native admission and provider effect. Native [`inbox.admit`](https://github.com/anomalyco/opencode/blob/a6b15d33daf6ab7d35569f6d711fdb630b9f04e7/packages/core/src/session/inbox.ts) deduplicates an existing same-Session/type input ID without requiring new payload equality. Recovery must compare the original admitted bytes; an ID alone does not certify the intended input.
- Cancellation and late completion retain their original result and enrollment identity. They cannot establish a second issue claim, move the outcome into engineering, or cause an automatic handback there. Native resume and provider retry authority remain governed by the existing restricted execution contract.

Baseline `EvaluatorExecution.execute` saves execution admission before its source callbacks and `authority.execute`; `evaluationSessionActivity` already recognizes that admission. However, `authority.prepare` creates the native recipient and `validatePopulation` can run **before** `saveExecutionAdmission`. The pending enrollment closes this earlier identity gap. It must not weaken the existing actual-admission checks.

Persisting the trusted prepared grant's recipient binding before `validatePopulation` is preferable to moving validation after reservation. The prepared binding establishes identity only; retaining validation-before-reserve preserves the existing source/access ordering and avoids consuming shared capacity for an already invalid source selection. The native owner proves actual standalone creation; the consumer checks that grant, subject and ready enrollment agree. A test authority returning a synthetic grant may exercise this consumer contract but does not prove native ownership or creation recovery.

### Ordinary engineering dispatch

- A Loom-owned engineering operation assigns its own unique dispatch ID for every invocation. It retains native parent/message/call IDs as observed provenance, without assuming their tuple uniquely identifies nested Code Mode calls.
- At the awaited native progress point, verify the actual child and parent, capture the source-owner lower bounds, and commit the exact dispatch-to-child relationship before allowing the native prompt. A storage failure must stop this owned dispatch at that point. Other ordinary tools remain usable.
- Do not apply engineering purpose to a whole Session merely because it was once used by this route. Reused Sessions require separate dispatch records and selected evidence ranges. A child's later raw/off-route use cannot inherit a permanent engineering label.
- An optional native `sessionID` selects a reused child; the native owner requires that child's `parentID` to equal the current caller. New-child prompts prepend a native subagent sentence; reused-child prompts are verbatim. A `prompt` hook is pre-admission evidence, not a successful delivery acknowledgement.
- A child-local pending map alone cannot bind multiple concurrent prompts. Use an exact invocation context proven to survive the host's Promise/Effect boundary, or refuse/qualify overlapping unresolved admission to the same child. Do not use FIFO, callback timing, prompt similarity, shared outer IDs, or a mutable current task to choose a dispatch.
- If exact input identity is captured through a prompt hook, bind it to the already established operation and checked native child. Matching text is an additional integrity check, never the authority establishing purpose. Raw prompts sharing the child must not consume another operation's binding.
- Background `subagent` returning `running` proves the route reached that stage; it does not prove completed engineering work. Native handbacks, successful claims and failed retrieval remain distinct source events.

The host's lack of an exact dispatch identity for arbitrary external activity is a **qualified coverage limit**, not a reason to block this explicit owned operation or pretend all children are covered.

### Frozen participating-Session evidence

The current `LearningSources.selectIncrement` and Session-scoped `RetrospectivePopulations.preview` select one Session. Positive child-purpose admission alone does not create multi-Session coverage.

- Extend the subject with a frozen participant selection derived from exact owned dispatch records. Each participant retains its native Session identity, dispatch identity/identities, source-store namespace and its own bounded source-owner positions. Freeze participant membership before evidence hydration.
- Keep Session, dispatch, input, goal and subject as separate identities. Native ancestry is participation structure, not proof of one independent objective or one goal. No Action, Plan or manually registered objective is necessary for ordinary Session work.
- Select only the eligible range for a reused participant. Earlier unrelated history and later appends are outside that range. If overlapping dispatches cannot be separated by trustworthy source identity, expose that unresolved relationship or a shared qualified range; never assign the same outcome confidently to whichever dispatch finished last.
- Grandchild participation follows exact established dispatch chains within the selected boundary. A child or new dispatch created after subject capture must not appear in the existing subject or population on readback, replay or preparation.
- Preserve independent owner axes and per-Session cursors. A maximum global ledger sequence is an insertion ceiling, not proof of a processed child range, cross-database atomic time, or source authorization.
- Reuse the shared history projector and existing original resolvers. Persist references, versions and manifest membership, not copied transcripts or a second evidence store. Exhaust bounded source pagination and disclose unresolved/denied/missing dependencies without returning a successful partial population as complete.
- Authorize the complete contributor/resource set before first hydration, then reauthorize the complete selected/inherited union and exact response at disclosure. Relationship membership does not grant another Session's review ownership or native-source access.
- Existing private requester review restrictions remain. A new participant cannot borrow the initiating Session's review boundary or permission. Derive requester-owned history fences beneath captured ceilings as in MAJOR-01; do not substitute automatic processing cursors for them.
- Learning enrollment, its helper descendants, supported learning invocations and failed retrieval attempts are excluded from engineering membership. Later learning activity never retroactively expands an existing subject. Earlier immutable reports/populations retain their existing correction and withholding behavior.

Automatic coverage also needs a scheduling consequence: qualifying/advancing a participant must create or coalesce work for the existing subject owner. It is insufficient to independently process child Sessions while the parent trajectory never receives their eligible evidence. Reuse existing notifications/queue admission; do not add a second scheduler.

## Alternatives considered

| Alternative | Assessment |
| --- | --- |
| Universal upstream purpose API | Unnecessary for the explicitly owned learning and engineering routes. Still useful for arbitrary external history, which this increment keeps qualified. |
| Learning as native engineering child | Fails the requested separation because the native report owner can synthesize parent input, including direct-driven children and recovery. |
| Infer purpose from names, titles, prompt labels or parent alone | Rejected: the same agent can do both kinds of work and a native parent proves neither purpose nor dispatch identity. |
| Wrap every ordinary raw native subagent as engineering by default | Rejected without an explicit owned operation contract; it would silently classify historical/off-route purpose rather than establish it. |
| New dispatcher, transcript crawler or evidence database | Unnecessary. The native tool, existing owner resolvers, subject/population metadata and restricted execution consumer supply the required seams. |
| Include the entire child Session after one successful binding | Rejected: reused children, separate goals and later activity would contaminate frozen membership. |

## Qualification obligations and limits

The user requires installed behavior, so unit fixtures or direct calls to registration methods do not establish acceptance. The controlled installed provider may script outputs but must drive actual packed Loom operations and unmodified OpenCode interfaces. Retain exact package, source, native version and audit bindings.

| Obligation | Required installed observation |
| --- | --- |
| Positive engineering coverage / proposed BR-007 | Engineering root, multiple legitimate children and grandchild produce exact selected sources; all are readable through actual authorized population readers. |
| Purpose separation / proposed OC-001 | The same agent executes in both routes; only owner-established engineering dispatches enter the population; raw unknown children remain qualified. |
| Zero conversation contamination | Compare the original engineering inbox/history before and after learning execution, including failures, helper handbacks, cancellation, late completion and restart. No Loom learning prompt or synthetic learning handback is admitted there. |
| Concurrency / proposed QS-001 | Shared Code Mode outer IDs, parallel siblings and reused-child dispatches retain distinct bindings. An ambiguous overlap produces no fabricated join. |
| Recovery / proposed QS-002 | Lost create/input/reserve/claim acknowledgements, restart and late completion preserve the exact identity and outcome. No replay creates another recipient, input or logical report merely because an ACK was lost. |
| Availability / proposed QS-005 and MAJOR-02 | Optional purpose/evidence failure remains background-bounded; ordinary instructions, work context, paired observation capture and unrelated queue work remain functional. |
| Access / proposed OC-003 | Denied/changed/missing selected or inherited sources prevent unauthorized disclosure and false completeness; multi-Session readback respects actual per-source owners. |
| Immutability | Later children, reused-child work, later appends and evaluation activity cannot change a frozen subject/population/checkpoint. |

The design leaves the existing production authority absent. Installed controlled effects qualify mechanics, not genuine Evaluator reasoning, private historical acceptance, protected recipient transfer, model billing or independent-objective provenance.

No broad upstream investigation is warranted. If the selected binding fails installed qualification, the exact missing operation is **an owner-attested dispatch-to-input binding before native admission**, including concurrency/reuse and durable recovery. If creation recovery cannot distinguish an owned attempt from an unrelated same-ID Session, the exact missing operation is **conflict-aware creation/adoption or an authoritative creation receipt for that attempt**. Report the failing operation and observed counterexample rather than claiming that OpenCode generally cannot support learning isolation.

## Inspected evidence

- Loom baseline: `src/evaluator-execution.ts`, `src/evaluation-subject.ts`, `src/learning-sources.ts`, `src/retrospective-populations.ts`, `src/incremental-interpretation.ts`, `src/engineering-history.ts`, `src/plugin.ts`, and the existing `tests/evaluator-execution-host/authority.ts` / `tests/question-host` integration seams.
- Existing architecture: [ARD-012](../design/ard-012-learning-restricted-execution.md), [ARD-018](../design/ard-018-session-evaluation-and-incremental-learning.md), and the baseline [remediation record](session-learning-review-remediation.md).
- Proposed requirement vocabulary: [OC-001](../../requirements/obligation-contracts/learning-retrospectives/oc-001-host-observation-and-dispatch-provenance.md), [OC-003](../../requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md), [BR-007](../../requirements/requirements/learning-retrospectives/br-007-prioritize-whole-work-learning.md), [QS-001](../../requirements/quality-scenarios/learning-retrospectives/qs-001-concurrent-execution-attribution.md), [QS-002](../../requirements/quality-scenarios/learning-retrospectives/qs-002-recover-interrupted-batches.md), [QS-005](../../requirements/quality-scenarios/learning-retrospectives/qs-005-bound-background-analysis.md).
- Official OpenCode source at `a6b15d33daf6ab7d35569f6d711fdb630b9f04e7`: `subagent.ts` blob `3bcec88f8ac93832f2c0878075eaead101f70f4f`; `subagent-report.ts` blob `8ec5f439b3606ddd68276f27e51f9ef390dde416`; `session.ts` blob `1e03cc6b41fe79b22ae1565a5c0eb55bbaca2d71`; `session/inbox.ts` blob `3e5cb046ee59dca7fb274921c66e3d1a49b832ab`.
- Installed `@opencode/plugin` 2.3.0 public declarations: `dist/promise/tool.d.ts` and `dist/promise/session.d.ts`, including awaited progress, supported tool transformation and prompt-hook input identity.

**Assessment disposition:** viable minimal architecture with explicit qualification conditions. Implementation review, installed acceptance and a separate merge decision remain required.

## Skills used

- aos-architect
