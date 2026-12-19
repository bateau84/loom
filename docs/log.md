---
type: Log
---

# Update Log

## 2026-12-19

- README "Not supported": btrfs subvolumes and overlay filesystems can make `/proc` and `stat` disagree on identity; the dashboard then turns itself off with a reason and reads nothing ([ARS-026](/docs/architecture/spec/ars-026-opencode-host-data-contract-and-compatibility-status.md) at `7fdf0f6`).

- Updated the repository README's supported-OpenCode guidance for the [ARS-026](/docs/architecture/spec/ars-026-opencode-host-data-contract-and-compatibility-status.md) implementation on `impl/ars-026-release-independent-dashboard-e3d57090`: the dashboard binds on any OpenCode release whose serving process and database meet the runtime contract E1–E17, with no release list or executable digest; it names the failed fact on the page, at `POST /dashboard/status` and in `loom_agents` `dashboard`. The "Loading the plugin" capability text and the family-links note follow; the 2.6.1 records are marked as made under the replaced profile check. Installed acceptance on 2.6.4 is stated as open.

- Corrected the repository README for the working default-off candidate (from `c5e3dae`), and added a pointer in [Moving the OpenCode bundle out](/docs/user-docs/migration.md). Documentation only: no runtime, test, configuration or shared-setting change, and no release, activation or installed-host claim.
  - The local site now reads as built from the one route assembly recorded in the [ARS-025](/docs/architecture/spec/ars-025-family-dashboard-projection-and-wire.md) implementation status: the **Sessions** list is roots only, child Sessions are reached from the parent's Timeline, family notes are described apart from dispatch calls (which link to no child and name no recipient), Recorded activity is an inclusive subtotal, and the instance-only view follows Option A of [DS-004](/docs/design/design-spec/ds-004-loom-ltd-journal.md).
  - Plan controls are described as fresh reporter controls, none of which is released while tracking is off.
  - The three "Current limit … not activated" notes (statistics, entry, Actions and Plan routes) are removed: those routes now send the new shapes, and the earlier shapes are no longer served.
  - The 2.6.1 installed runs (`1d8421ee`) and the W6 route cells (`4e86c19a`) are stated as earlier-revision evidence, not host evidence for the assembled site.
  - Added the install and update steps for a separate plugin checkout. The README had no update instruction before.
  - Follow-up for the reviewer's findings: the update steps now require stopped writers and an offline preserved copy before upgrading an existing Action Store, and the rollback text no longer lets an earlier build start against an upgraded Store unless compatibility is established (otherwise a verified compatible snapshot is restored first), matching [Moving the OpenCode bundle out](/docs/user-docs/migration.md). A final reviewer correction adds that the manual restore changes no routing or deployment: the reader must establish and verify that the earlier writer will use the compatible restored Store before restarting, and otherwise leave OpenCode stopped. No procedure or authority was added.
  - Follow-up: the README now cites the agent-reported reviewer assessment `f7fb93a5`, a focused default-off installed smoke of the assembled site at `d54aba5` on stock 2.5.1 and 2.6.1. It is earlier-commit smoke evidence only, 15 commits before the code tip `c5e3dae`. It is not a qualification of the exact tip and not the full gate (the migration check and a 51-child proof are separate).
  - Not changed: the [testing guide](/docs/user-docs/testing.md) has no entry for the dashboard route and page tests (for example `tests/dashboard-routes-assembly-native.test.ts`). That omission is older than this change and is left for a separate review.

## 2026-12-18

- Protected the legacy [manual backup verifier](/docs/user-docs/manual-backup-restore.md) ahead of any private Session-attribution tables: it still compares every row, schema and integrity result, but prints only counts for `session_fingerprint_key` and `session_lifetime_mark`. No such table, runtime change or backup tool change is introduced.
- Corrected that verifier's failure path ([confirmed regression `dc241de5`](/docs/user-docs/manual-backup-restore.md)): malformed non-UTF-8 text in a private table made Python quote the stored value in its error. Private tables are now compared by storage type and exact bytes without decoding.

- Proved the paired backup manifest, restore and legacy raw-row verifier against the actual (still unconnected) private Session-mark DDL, key and writer on disposable stopped Stores, with and without the tables and key. Tests and documentation only: no table, runtime, verifier check, manifest rule or backup tool changed. Recorded the pre-existing refusal of a Store created by the current build by the raw-row verifier (`primary_deliveries`) in the [manual guide](/docs/user-docs/manual-backup-restore.md) without stubbing around it.

- Aligned the legacy raw-row manual verifier's mandatory table subset with `tools/learning-state-backup.py`: the historical sender table `primary_deliveries` is optional, so identical copies of supported sender-free version 1 and 2 Stores verify (integration assessments `74c0dfca`, `05aeda1b`). No relaxation of schema or row comparison, the review, semantic or version gates or private-table suppression; no backup tool or production change. Supersedes the earlier entry that recorded the refusal.

## 2026-12-13

- Documented [managed scratch and work](/docs/architecture/design/ard-020-managed-workspaces.md), the explicit native-permission boundary for Loom-created directories/worktrees, and the [workspace operations](/docs/user-docs/tools.md#managed-scratch-and-work). Updated current discovery to sixteen packaged tools while preserving historical counts and qualification limits. No automatic deletion or installed-host qualification is claimed.

## 2026-12-11

- Added the [OpenCode 2.5.1 adoption candidate](/docs/architecture/qualification/opencode-2.5.1.md): host 2.5.1 is the single qualified host, SDK 2.4.2 is kept, and installed qualification is pending. Reconciled [ARS-013](/docs/architecture/spec/ars-013-tool-discovery.md) and the [tools reference](/docs/user-docs/tools.md) to fifteen tools.

## 2026-12-09

- Added the [E03 agent-half record](/docs/architecture/qualification/e03-agent-half-record.md): a scripted-producer fixture with a real consumer on production `69ee949`, blinded two-scorer adjudication (41 items: 35 C, 6 P, 0 X), agent half UNPROVEN, not FAIL, no comparative claim, product findings PF1–PF7 for separate assessment. E03 is not accepted; human and accessibility witnesses and CI `partial` coverage remain open; the legacy arm will not be run for E03. No production, requirement or policy change.

## 2026-12-08

- Scoped the [E01 record](/docs/architecture/qualification/e01-property-disposition.md)'s revocation and stale-reference statements to the denied resources actually used (a view-only deny of B's history view plus the exact external deny), and recorded that record-level exact-pin access after that deny was not tested in E01 and was observed available in E03 step 0.
- Updated the [E01 record](/docs/architecture/qualification/e01-property-disposition.md) to state that the correction PR head is a rewrite of the verified `3b9e8f5e` with an identical tree; evidence identities are unchanged.
- Added the strict typecheck of the E01 noninterference test file as a non-blocking test-maintenance follow-up and corrected the identity and typecheck statements in the [E01 record](/docs/architecture/qualification/e01-property-disposition.md) after pre-publication review.
- Added an integration note to the [E01 record](/docs/architecture/qualification/e01-property-disposition.md#integration-into-main): the production correction, the noninterference regression tests and this record integrate through separate draft PRs; integrated commit identities may differ from the evidence identities; integration CI is not qualification evidence. Labelled the T04 runner terminal-case check as a non-blocking maintenance follow-up.
- Closed bounded E01 by maintainer decision: the [E01 final qualification record](/docs/architecture/qualification/e01-property-disposition.md) now records the five-property method, evidence on local candidate `e1e490bb` (installed R3 pair, offline noninterference, and the installed T04 run at pack `7320012b…` with independent review PASS for the grouped, terminal-rejection, cancellation and capacity witnesses at the controlled product/native boundary) and its limitations, and an [ARS-017 §7](/docs/architecture/spec/ars-017-semantic-engineering-access.md) annotation keeps the accepted three-axis departure from A1's "actual installed" wording. Full A1 conformance is not claimed (H2 clause open, three-axis departure, C02 M02 host-level no-retry/fallback not tested, pending-assertion settlement a recorded host limitation). Still open: H2 300-Session selectively denied qualification, the T04 runner terminal-case check follow-up (non-blocking), the targeted E02 recheck, and E03. No requirement, production or policy change.

## 2026-12-06

- Added the [T08 narrow installed retained-CI-citation recovery qualification and reconciliation](/docs/architecture/qualification/t08-narrow-installed-ci-recovery.md): the accepted redacted independent-review record for production `8cc119b` with harness `bfbca6f`, unchanged, plus its disposition of the T08 test harness. Not qualified: later `main` (`6a5499c`), E01, full E02, E03 and #227, which stay open; historical call `0020` stays PROBABLE. No raw receipts, oracle or credentials; no production, requirement or policy change.

## 2026-11-30

- A02.5: resolved specification gaps from [C02](https://github.com/bateau84/loom/issues/227#issuecomment-7291636676) in [ARS-016](/docs/architecture/spec/ars-016-semantic-engineering-knowledge.md), [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md), [ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) and [ARS-019](/docs/architecture/spec/ars-019-independent-permission-admission.md): retain authorized owner-resolution pins across restart independently of legacy fields/handles; distinguish current-host requested potentially interactive discovery from future H2 non-prompting admission; separate typed read actions from standalone recording-reference offers and origin bindings. Preserve accepted architecture, attention refinements, H1/H2/ARS-003/Q5 and proposed bounded staging. Targeted D02 and independent C02.1 re-review outstanding. No research, production behavior, requirement or policy expansion, upstream posting or merge.

- A02.4: reconciled [ARS-016](/docs/architecture/spec/ars-016-semantic-engineering-knowledge.md), [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md), [ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) and [ARS-019](/docs/architecture/spec/ars-019-independent-permission-admission.md) with [completed H1.1](https://github.com/bateau84/loom/pull/272#issuecomment-7289385544). H1 transport PASS/full HTML delivery unavailable; ordinary new text/structured views require actual source/dependency/recipient/use/provider/native retention eligibility, historical authorized possession distinguished from new disclosure, ARS-003/Q5 and H2 separate. Staged retained-knowledge intermediate remains proposed pending explicit maintainer approval; final D02.2 handoff, no production or policy change, experiment, upstream posting or merge.

- A02.3: [ARS-019](/docs/architecture/spec/ars-019-independent-permission-admission.md) and reconciled [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md)/[ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) specify the proposed supported non-interactive independent exact-unit authorization contract building on upstream #64787, H2 and a separately useful bounded retained-knowledge intermediate recommendation. No existing general mixed-domain owner route established; host support, qualification and maintainer staging/publication decisions outstanding. A02.2 original archive 15386382265 privately preserved, hash/byte readback verified; no upstream publication, production change, permission expansion or requirement reduction.

- A02.2: [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md) and [ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) permit staged exact-resource group success without treating scalar refusal as independent admission. Native 2.4.2 installed qualification: 25/300 Sessions, four assertions each under preallow, selective group denial, independent refusal/termination and final resource capacity verified (qualification-only e0a7eff/run 46434063369). General mixed-permission ordinary discovery remains a specific unresolved host/architecture dependency; preserve all ceilings, C01.1, noninterference and assembled QS. No production or authority change.

- A02.1: reconciled [ARS-016](/docs/architecture/spec/ars-016-semantic-engineering-knowledge.md), [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md) and [ARS-018](/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md) against pinned DS-003 #270. Specify registered public operations, sparse recording, recipient-bound navigation, conservative foreground caps, producer compatibility, conditional native file report delivery and H1 qualification. No runtime or authority change; combined independent review and actual qualification outstanding.

- A02: proposed [ARS-016](/docs/architecture/spec/ars-016-semantic-engineering-knowledge.md) and [ARS-017](/docs/architecture/spec/ars-017-semantic-engineering-access.md) on the integrated C01.1 foundation. Specify ordinary recording, owner-qualified CI/document associations, independent source admission and selected authorization union, shared decision foundation, exact inspection and fresh selection; retain native and learning boundaries and assembled QS obligations. Documentation only; review and runtime qualification outstanding.

- A01.1: reconciled [ARD-019](/docs/architecture/design/ard-019-semantic-engineering-knowledge.md) and [ADR-002](/docs/architecture/decisions/adr-002-compose-qualified-engineering-relationships.md) with C01's three major findings and architecture-side OKF defect. Allocate ordinary decision-foundation production, concrete GitHub revision and document reverse lookup, independently authorized discovery and useful fresh selection; retain D01, D1/D2, ARS-003, existing learning and reserved policy. Read-only GitHub lookup reproduced; no runtime change or acceptance claim.

- Added [A01 semantic engineering architecture](/docs/architecture/design/ard-019-semantic-engineering-knowledge.md) and [relationship composition decision](/docs/architecture/decisions/adr-002-compose-qualified-engineering-relationships.md) for independent review. R06.1 native historical discovery is complementary; native exact-source release and lineage qualification remain distinct. No production changes.

- Reconciled the [R01 Anchor](/docs/anchors/semantic-engineering.md) status with merged #265, and updated the [S01 core specification proposal](/docs/requirements/semantic-engineering/index.md) for R05/R06. No change to product intent, runtime behavior, source permissions or #227 obligations.
- Added the [R01 semantic engineering Anchor](/docs/anchors/semantic-engineering.md) candidate and reconciled Anchor navigation. No requirements, architecture, runtime behavior or #227 scope changed.

## 2026-11-28

- Added Session evaluation architecture, specification, product design, operational guidance and rebuilt qualification; #227 remains open.

## 2026-11-27

**Documentation organization:** Moved the existing corpus into
[anchors](/docs/anchors/index.md), [requirements](/docs/requirements/index.md),
[product design](/docs/design/index.md), [architecture](/docs/architecture/index.md),
and [user documentation](/docs/user-docs/index.md). Preserved substantive document
wording, topic-local requirement identifiers, historical qualifications, and all
nine evidence assets. Updated link destinations, current path references, indexes,
metadata, and the OKF profile. No standalone anchors or product-design concepts
were invented to populate the new structure.

**Durable Evaluator interpretations (#227 S5):** Added strict validation of the
existing versioned result, atomic overall/member publication, exact source
dependencies and attributable revision links. Authorized JSON, Markdown and HTML
readers distinguish selected, retrieved, cited and unavailable evidence. Extended
the controlled #259 lifecycle and stopped recovery tests without enabling
production dispatch or claiming genuine reasoning. See
[the implementation and qualification boundary](architecture/design/ard-017-learning-evaluator-interpretations.md).

**Controlled retrospective execution (#227):** Connected the distinct frozen
v2 preparation to the existing restricted execution consumer through explicit
trusted source authority. Preserved complete Stage 3 semantics, actual-recipient
source checks, canonical claim ownership, durable accounting and restore fences.
Extended the installed local-provider fixture with native evidence-tool retrieval
and negative controls. Production account authority and genuine reasoning remain
unqualified; see [the lifecycle](architecture/design/ard-012-learning-restricted-execution.md) and
[the fixed-route owner handoff](architecture/spec/ars-014-learning-retrospective-execution-authority.md).

**Public tool usability (#227):** Refined optional skill guidance, operation
descriptions and schemas, safe diagnostics and complete continuation requests.
Recorded fresh-agent baseline/candidate and missing-objective workflows with
actual failures, response bytes, authorization stages and independently checked
raw evidence. Retained guidance budgets and the distinct historical investigation,
evidence preparation and execution boundaries. Integrated exact-original paging
from #256, pinned selection dependencies and published-example schema checks. See
[the usability qualification](architecture/qualification/tool-usability.md).

## 2026-11-26

**Frozen retrospective evidence populations (#227):** Added explicit objective
selection and a read-only preview, exact durable membership in EvaluationStore,
source-owned asynchronous inspection, bounded shared readers and distinct v2
Evaluator preparation. Frozen identities retain source versions, historical
scope, relationship basis and gaps across later work and recovery. Complete
Stage 3 batches keep their existing validation. Production execution remains
disconnected; native/external original release and private operator qualification
remain dependencies. See [the population contract](architecture/design/ard-010-learning-retrospective-populations.md).

**Connected engineering trajectories (#227):** Composed existing ObjectiveIndex,
ReviewRequests and Store/Observer relationships into focused history navigation.
Added optional attributed source relations, objective roots, exact requested
review/recheck scope and ready continuation requests. JSON, Markdown and HTML
retain the same source meanings and boundaries. Legacy Stage 3 source hashes and
complete batches remain stable. Live trajectories are not frozen evaluation
subjects; production Evaluator dispatch remains disabled. See
[the integration and qualification boundaries](architecture/design/ard-009-learning-connected-trajectories.md).

**Layered engineering history (#227):** Added a Store-owned live projection and
the `loom_history` reader for compact Action/Session overviews, historical work
branches, authored assessments, source references and explicit coverage. JSON,
Markdown and the first self-contained HTML dashboard share the same model and
scope/contributing-Session permission checks. Current intended Plans remain
separate from historical WorkRefs. Native originals, objective/review expansion,
frozen retrospective selections and production Evaluator authority remain
separate work. See [the delivery boundary](architecture/design/ard-008-learning-engineering-history.md).

**PR #252 review corrections:** Added selective history discovery before result
limits, actionable historical Plan ancestry and observed/analytical Session
groups. Preserved captured attribution gaps, work-scope uncertainty, agent-context
and skill-load provenance, with qualified same-fingerprint associations for
unversioned authored reports. Focused reads omit unrelated overview context.
Replaced the exhaustive-pagination efficiency claim with optimized existing-tool
baselines and competing-finding fixtures. Added real-browser CI for the document
dashboard; exact executed results remain in the PR's revision-specific receipts.
Review follow-ups preserve related-group omission counts and distinguish filtered
descendants from immediate children in the documents. Historical definition
hydration now accounts for cumulative source reads before each bounded read.

## 2026-11-25

**PR #251 field disclosure correction:** Exact native-source reads now omit
inventory metadata from their mandatory envelope, so a dispatch-only grant does
not disclose lifecycle status, timestamps, field availability or byte counts.
Registered and installed selective-policy checks inspect the complete response.
Marker-shaped content remains withheld with unverified redaction provenance.
See [the field authorization contract](architecture/design/ard-007-learning-historical-evidence.md).

**Historical engineering evidence (#227):** Extended existing record and trace
tools with historical child discovery, record metadata and exact selected fields,
native part inventory, structural matching and exact status/dispatch projections.
Raw native fields are limited to the caller's current context. Documented the
source-owner release dependency, distinct future selected-population scope,
external-source responsibilities and preserved Stage 3/4 execution boundaries.
See [the delivery boundary and interfaces](architecture/design/ard-007-learning-historical-evidence.md).

## 2026-11-24

**Stage 4 execution-admission assessment (#227):** Added a read-only assessment
of an exact prepared request and canonical initial issue through the existing
insights reader. Capability-specific blockers, consumed claims and uncertain
outcomes remain explicit; the read grants no effect permit, reserves no budget
and performs no repair or dispatch. Documented the bounded acceptance criteria,
remaining authority dependencies and source-inspected OpenCode 2.4.1 changes
without upgrading the pinned host. See [the assessment boundary](architecture/spec/ars-005-learning-stage4-admission.md).

## 2026-11-19

**Native routing host contract refresh (#205):** Source-inspected the pinned
OpenCode 2.3.0 model-resolution, request-preparation, retry, HTTP/WS and
credential-resolution code against merged #243's installed local-provider
attempt counts. Added a version-pinned qualification report, five
source-modelled public-callback ambiguity witnesses, a retained native-trace
check and an installed-SDK declaration check. Host mechanics are
PARTIAL, but effective provider billing principal, per-send admission,
transport-attempt identity and final settlement remain BLOCKED. No real
provider billing calls, new production hooks or no-paid authorization.

**Request-local lifecycle qualification (#206):** Extended the packed,
installed OpenCode 2.3.0 suite from 19 to 27 cases: preferred/fallback native
title selection (resolution rejection and provider failure), automatic compaction
model reuse, prepared compaction retries with transport-side and retry-hook
eligibility revocation, and controlled native pre-dispatch
cancellation with an uncancelled release control. Nine corrupted-trace controls
exercise the new final oracles. The prepared compaction resend bypasses fresh
validation even after revocation; this is an observed host gap, not admission
or billing qualification. Production routing remains inactive.

**PR #243 review correction (MINOR-01):** The request-local candidate now
rechecks its lifetime after awaited route evaluation in both native callbacks.
Deterministic microtask regressions reject disposal and abort at that boundary,
preventing late model mutation or successful validation after shutdown.
Production managed routing remains inactive.

**Request-local model selection candidate (#206/#239):** Added an internal
OpenCode 2.3.0 hook bridge that reuses the workload planner, replaces the
request-local model reference, preserves compatible explicit Session choices,
and denies conflicts or actual-route mismatches. The candidate is exercised
only by isolated qualification fixtures; production routing remains
unqualified and the candidate journal is not execution authority. Selection,
request preparation and auxiliary retries are distinct native events; this
work does not claim per-send billing admission or account settlement. See
[the mechanics qualification and remaining gates](architecture/qualification/initial-routing-qualification-206.md).

**Accepted routing scope separation (#239/#240):** Product-owner approval on
2026-11-19 separates the reviewed provider-free policy foundation from
host-qualified model dispatch. A model chosen for an individual request by
OpenCode's 2.3.0 `experimental.model.resolve` is selected before request
construction without changing the Session model; F-03B's stronger protected
work-epoch guarantee applies only to assignment-wide/in-place transitions or
claims of exactly-once new-work admission (#242). The foundation can merge
independently after exact-head checks; no live routing, billing entitlement,
provider switching or authorization guarantee is activated. #205/#206 stay
required for native managed routing.

**F-03A independent re-review remediation (#240):** Fixed the journal's
revision-scoped uniqueness by separating stable Action/node/agent work identity
from mutable Action/Plan revision checks. Added real Bun SQLite regressions for
Action rename, plan update, cross-Session selection, separate node, process
reopen and rejection of the earlier draft schema without data mutation.
Protected native admission (F-03B) remains **BLOCKED** and is not inferred from
saved Action identity, a new assignment ID or a journal receipt. PR #240 stays
draft pending exact-head CI and independent assessment.

## 2026-11-18

**Workload-aware model routing, Milestone A (#239; draft PR #240):**
Added pure assignment-scoped model-tier selection for the existing router,
with bounded conservative risk floors, layered role/agent tier policies,
provider-free plan tests, explicit assessment/quality/reasoning/independence
inputs, and account-sensitive deterministic decision fingerprints. Independent
review found missing reasoning evidence acceptance and an off-by-digest-size
bound; the corrected path now rejects missing variants and measures the full
serialized record. An optional additive SQLite journal stores **candidate-only**
work decisions bound to existing current saved Action/plan selection, and refuses
conflicting/unsafe reuse after restart. This does not register a native model
hook, attest safe native work admission, persist authoritative routing receipts,
qualify billing or enable live managed routing. All #205/#206 and independent acceptance gates remain open. See
[the candidate policy and limits](architecture/design/ard-015-workload-routing.md).

## 2026-11-17

**PR #237 bounded remediation:** Retained existing-Session question delivery and
added native caller/destination permission under the Architect's
[delivery policy](architecture/decisions/adr-001-cross-session-delivery-authorization.md). Inbox lookup now uses
one additive destination index and the complete existing answer index. Peer
dispatch reasons are distinct from parent notices; structured questions consistently
allow typed recipients or verified destinations. Recovery checks cover persisted
inbox discovery and answer-commit interruption without replay or delivery retries.

## 2026-11-15

**Stage 4 preparation increment:** Implemented declared method validation,
complete authorized source manifests, durable evaluation-to-review linkage and
bounded native readers. Preparation remains explicitly blocked before recipient
creation, model effects, budget reservation and interpretation publication.
Recovery fences missing committed mappings and preserves consumed canonical
issues. Generated preparation reviews are excluded from engineering source
populations. See the [implementation boundary and operations](user-docs/learning-stage4-preparation.md).

**Stage 4 architecture and host qualification:** Added the proposed
[whole-objective learning contract](architecture/spec/ars-004-learning-stage4-contract.md) and its
[fresh evidence record](architecture/spec/evidence/learning-stage4-host-evidence.json). Inspected OpenCode
2.2.6, released 2.3.0 and development snapshot `d432a06`; reran the unchanged
installed 2.2.6 native review probe against clean merged Stage 3 `e1c6a66`.
Eight mechanical checks and 19 oracle tests pass; Q4 stays unqualified and the
Q5 inline-transfer counterexample still fails the transfer property. The contract
specifies host-owned causal receipts, a sealed protected review profile, reuse of
existing stores, distinct effect admission and processing leases, and real-reasoning
acceptance. Stage 3 is now recorded as merged through #233. No production/upstream
code, dependencies, capture policy or real-model dispatch changed.

**Bounded Stage 3 final qualification:** Independently installed and executed production
source `4cf442510c29aa1387b1ce7e2de6716d926f5452` with OpenCode 2.2.6. All eleven
Stage 3 mechanics and six supplemental reader/source-loss checks pass, together
with ordinary boot, routing controls and 70 supporting native regressions. The
[Stage 3 playbook](user-docs/learning-automatic-stage3.md) now records the six registered
readers, resolved F-06/F-07, current CI counts, exact source versus merge-composition
evidence and reproducible commands. Bounded Stage 3 receives GO; Q4/Q5 remain
UNQUALIFIED and E11 remains NO-GO / UNPROVEN. Merging requires explicit user approval.
No production runtime, dependency or capture/dispatch policy changed.

## 2026-11-13

**PR #234 cold-review remediation (F-01–F-04):** Updated native schema/help
assertions, required typed recipients for new multiple-choice questions, and kept
pre-fix manual structured history readable but closed to new replies. Labelled
primary/child examples are exercised through their real registered callbacks.
New labels/reasons use Unicode code-point and nonblank bounds consistently;
legacy text and aggregate budgets are unchanged. Pinned Code Mode tests prove
runtime rejection, not JSON Schema validation by Code Mode. Real-model question
usage and joint composition with PR #233 remain separate, unproven claims.

**Structured Open Questions:** Added optional single-choice questions, validated
choice IDs and explicit cannot-select responses in the existing ask/answer flow.
Preserved text compatibility, respondent identity and first-response continuation.
Corrected advertised legacy-only examples and made conditional question guidance
explicit. See [the contract and usage investigation](architecture/spec/ars-012-structured-questions.md);
real-model usage improvement remains unproven.

**Native audit completeness (NRQ-003):** Qualification now preserves the complete observed
audit prefix across live reads and host restarts. Missing, empty, truncated or rewritten
final evidence fails qualification; finalized observer failures are rejected consistently.
Retained diagnostic bytes and successful report hashes/counts share one captured snapshot.
Routing's per-mode request counts use the finalized audit. Native capability classifications
remain separate from these evidence-integrity checks.

**Native review cold-review corrections:** The [evidence contract](architecture/spec/ars-001-learning-native-evidence-spec.md)
now arbitrates initial issue and authorized retry intents before creating or claiming an attempt
(NRQ-001). The [qualification oracle](architecture/qualification/native-review-qualification.md) rejects reversed causal
receipts, replayed hooks and cross-observer joins while preserving valid delayed native progress
(NRQ-002). Original native evidence remains distinguishable from offline adversarial controls.
Fresh qualification failed during live audit parsing; a partial-append control reproduced
the failure mechanism. Incomplete trailing fragments are deferred during execution, and
strict final reads still fail on corruption after teardown.
The native-review and question runners recheck observer failures against the finalized audit.
Production admission and automatic learning remain unimplemented; the native attribution and
recipient-transfer gaps retain their unqualified/unsupported classifications.

## 2026-11-12

**First learning engineering stage:** Added the [native review qualification](architecture/qualification/native-review-qualification.md)
and [implementation-facing specification](architecture/spec/ars-001-learning-native-evidence-spec.md) in the existing draft PR #233.
The isolated installed-host probe reuses the scripted provider and exercises actual native dispatch,
admission, reads, read denial, child reuse, opaque inner calls, historical scope, interruption,
compaction and process reopen. Exact input-to-execution causality and incoming protected-content
transfer enforcement remain unqualified/unsupported. Native read denial is not a transfer fence.
No production runtime code, capture policy, routing protection or automatic learning engine changed.

**Learning architecture requirements (proposal):** The user accepted the independently reviewed
[review-scoped evidence architecture](architecture/design/ard-006-learning-evidence-and-review-scope.md) (PR #233), and the
[automatic learning requirements](requirements/requirements/learning-retrospectives/br-001-preserve-execution-attribution.md)
were added under the same draft PR. The new indexed bundle defines 9 Behavioral Requirements,
5 Quality Scenarios and 4 Obligation Contracts for attribution, actual review evidence,
automatic multi-Session evaluation, interruption recovery and protected derived reports.
Documentation profile adds Quality Scenario to the supported corpus vocabulary. Requirements
remain pending independent assessment, and there are no runtime/reporting activations.

## 2026-11-11

**Learning Phase 2 qualification and recovery:** Added actual-host provenance
and permission counterexamples, a [host-owned trust contract](architecture/spec/ars-002-learning-host-trust-contract.md),
an explicit [stopped-host treatment recovery inspector](user-docs/experiment-recovery.md)
and scoped [Evaluator observation and receipt collection](user-docs/native-evaluator-audit-qualification.md).
Native storage, withdrawal history and public receipt mechanics are qualified
separately from trusted human consent and real-model reasoning. Independent
review corrected a report-path collision that could create an input database's
WAL sidecar. Automatic reporting, live experiments and canonical promotion remain
disabled; the new tooling does not establish independence, efficacy or billing.

## 2026-11-10

**Exact-host Session instruction variant qualification:** Added a disposable
OpenCode 2.2.6 provider-input harness for the experimental native per-Session
instruction-entry API, with explicit assignment, concurrent same-location
controls, child exclusion, interruption, native compaction, restart and
withdrawal observations. This is an **additive** Session context channel, not
live skill replacement, provider-effectiveness proof or production activation.
The installed fixture has a bounded mechanics PASS; unsupported routes still
require manual isolation. See [the qualification contract](architecture/qualification/session-instruction-qualification.md).

## 2026-11-06

**Dispatcher question routing:** Corrected parent notices and General guidance so
dispatcher-addressed questions are answered by the dispatcher, even when consulting
a specialist. `bind-respondent` now distinguishes incompatible routing from an actual
dispatching-Session mismatch. Aligned the shipped Loom guide and collaboration,
coordination and tool documentation across dispatcher, user, and forwarded
specialist paths; added packaged-guidance and documentation regression assertions
alongside registered-plugin coverage. Live-host acceptance remains separate.

## 2026-11-05

**Update:** Extended optional guidance for Assessment and QA reviewers to select
relevant skills at review start, independently assess producer pointers, and
distinguish assessment from failure-challenge QA. Handoffs may name materially
relevant skills as optional pointers, not exhaustive usage receipts. No new
workflow gate, automatic capture, or runtime behavior was added.

## 2026-11-05

**Update:** Clarified OQ guidance across registered help, agent instructions,
the bundled Loom skill and tool documentation: investigate facts within
authority, ask the owner before committing to consequential choices outside
authority, and do not treat assumptions, admission or answers as approval or
resolution. Added proportional Action/Plan triggers and strengthened useful
result handback guidance. No workflow gates or runtime behavior changed.

## 2026-11-01

**Independent review remediation for #204:** Expanded Copilot Individual/Business/Enterprise/access coverage and Go Teams member/service-account handling; separated generic Codex terms from legacy OpenCode billing claims. Tightened the proposed included-only proof to a host-bound native attempt, exact auth method, credential revision and effective billing account. Removed unverified metered authorization from the included-only decision. No provider gained qualification or production routing.

**Investigation #204 — account-bound included billing:** Added the
[source-backed qualification matrix](architecture/qualification/subscription-billing-qualification.md)
for OpenCode Go, both native ChatGPT OAuth routes and GitHub Copilot,
including the proposed provider-enforced no-paid contract, deterministic
negative tests and safe live-verification prerequisites. No provider is
qualified; production managed routing remains disabled. Linked the audit
from the [routing contract](architecture/design/ard-013-model-routing.md) and [documentation index](index.md).


**Independent review remediation for #205:** Matched modeled HTTP hooks to native `request: Request` and `response: Response` fields, first retry ordinal 2, and explicit HTTP-200-then-stream-failure/success cases. Tightened the upstream proposal to a unique native send attempt and provider-verified effective billing principal; logical request grouping is optional, not an unexplained safety prerequisite. Added auth refresh, account-equivalence, WebSocket reuse, step events and background-compaction limitations. No production routing was enabled.

**Issue #205 — native request/account identity audit:** Compared the exact
OpenCode 2.2.0 SDK/CLI pairing and source-only 2.2.4 follow-up.
The native model hook exposes request kind, but retry and completion lack
stable request/attempt and transport-bound credential identity. Added
[source audit and proposed minimum host guarantees](architecture/history/native-request-identity.md)
plus deterministic source-modeled ambiguity witnesses. This investigation
**does not enable managed routing**, claim live acceptance or implement an
upstream API.


**Rebased PR #190 integration with merged PR #202:** The optional
`loom_trace` tool added by PR #202 changes the registered fixture
tool count from five to six. Updated the routing-configuration regression
to assert the actual six tools without changing routing behavior.
[Deep retrospective tracing](user-docs/retrospective-trace.md),
[QA-B retrospective acceptance](user-docs/retrospective-qa-b.md), and
[QA-B control evidence](user-docs/retrospective-qa-b-controls.md) now have
repository-compatible OKF document metadata and entries in the
[documentation index](index.md). This is an index/representation repair:
the source documents' accepted evidence and safety limits are unchanged.
No live model-routing activation is authorized.

## 2026-10-28

**Final-review routing safeguards, draft #190:** The independent re-review
identified residual ambiguity when an earlier auxiliary retry arrives after
a newer primary Session request: native retry callbacks have neither request
kind nor attempt ID. The candidate adapter now retains an ambiguity fence
after any managed auxiliary dispatch until Session deletion or plugin
restart. A later primary still needs a pre-dispatch quota reservation, but
its retry cannot update shared account quota while an old auxiliary
failure may own the callback. Known quota/auth failures stop native
retry without speculative account attribution. The 512-Session bound also
covers auxiliary-only Sessions; focused tests reproduce auxiliary account B,
newer primary account A and delayed B failure, plus fresh-Session accounting
and capacity/deletion behavior.

**SDK/host safety:** The packaged SDK is 2.2.0. The historical 2.1.4
routing implementation is retained as an *internal mock-host contract*
but the production `registerModelRouting()` does not activate managed
routing on any unqualified host/SDK pair, including CLI 2.1.4 + SDK 2.2.0.
The early native request guard rejects such requests before provider
transport, while an expressly disabled, valid policy leaves native
OpenCode unchanged. Documentation and routing CI descriptions now
distinguish current 2.2.0 host acceptance from historical 2.1.4 findings.

**Current mainline:** Merged PR #200's delegated Plan authorship and
Session-activity changes were integrated into the #190 branch with
both merge parents preserved. #190 remains a draft and was **not**
merged to `main`. Final-head CI, independent review and the user's
merge decision are still required.

## 2026-10-27

**Critic safety corrections:** [Shared quota](architecture/design/ard-014-shared-subscription-quota.md)
now refuses positive quota evidence while an account remains blocked by
a confirmed HTTP 401, and rejects contradictory persisted provider-available
rows with zero/missing allowance. [Model routing](architecture/design/ard-013-model-routing.md) rejects
an auxiliary request that changes the active native account on the managed
provider; auxiliary dispatch invalidates stale primary retry attribution.
One pending primary record per Session makes the 512-Session limit accurate,
including Session deletion and readmission. The native and real-SQLite
regression tests exercise these cross-boundary cases.

**Host upgrade integration:** Mainline PR #199 migrated Loom's packaged
`@opencode/plugin` SDK and installed native CLI tests to 2.2.0. This
foundation now incorporates that host upgrade without assuming that the
version-specific 2.1.4 model-routing attestation or dispatch semantics were
also qualified on 2.2.0. A valid disabled policy preserves native execution;
opt-in managed routing on 2.2.0 is explicitly host-unqualified and blocked
before provider transport pending independent qualification. The
[2.2.0 host audit](architecture/history/opencode-2.2.0.md) is an indexed OKF concept.
This does not establish live subscription billing or seamless fallback.

## 2026-10-25

**Cold-review startup and terminal-event corrections (PR #190):**
The [routing adapter](architecture/design/ard-013-model-routing.md) installs an early native model
request deny hook before Action-ledger or quota initialization in OpenCode
2.1.4. If guarded startup fails, the denial hook remains installed instead
of letting native dispatch fall through to a potentially metered default.
An unactivated plugin still cannot protect native dispatch without host-level
enforcement. Per-Session quota reservations no longer disappear on delayed
`session.execution.*` terminal events that lack execution identity; entries
persist until native Session deletion or plugin restart, subject to a
fail-closed capacity bound. Focused native and actual installed-host
regressions cover these cases. New routing CI workflows now pin third-party
actions to immutable commit hashes. OpenCode Go included billing,
provider/account streaming leases and live fallback remain unproven.

**Consolidation into PR #190 (draft):** The previously separate initial native
routing, shared per-account SQLite quota implementation, installed-host
acceptance tests and independent-review remediation now share one candidate
branch. The [OpenCode Go entitlement audit](architecture/qualification/opencode-go-eligibility.md) and
[safe V2 live-fallback proposal](architecture/design/ard-016-opencode-v2-safe-live-fallback.md) have also
been incorporated with the Go fail-closed regression tests. The local
OpenCode 2.1.4 acceptance suite proves its scoped protective controls,
not positive authorized subscription dispatch or in-flight provider
switching. No changes have been merged into `main`; previous dated
entries describe their original separate PRs for historical context.

**Review remediation (draft, pending CI and independent re-review):**
[Shared subscription quota](architecture/design/ard-014-shared-subscription-quota.md) now validates all
persisted numeric/lease fields before route eligibility, migrates existing
quota schema v1 to v2 without resetting state, and preserves concurrent
confirmed exhaustion against weaker negative reports. Recovery revisions
still reject older failures and stale success. Native provider
`retryAfterMs` is retained, with the later trusted deadline winning;
ambiguous HTTP 403 is not account-wide authentication evidence.
[Model routing](architecture/design/ard-013-model-routing.md) now blocks dispatch when its startup
configuration is unreadable, or when the native terminal-event stream
ends unexpectedly; valid explicit disabling remains unchanged.
Quota/native-adapter regression tests cover these failure sequences.
[Installed acceptance](../tests/routing-host/ACCEPTANCE.md) now checks
provider AND model continuity, native guard error categories, preserves
sanitized per-case traces, and adds an invalid-config negative control.
Positive real included-billing dispatch, native account affinity and
live provider fallback remain unproven.

**Integration**: [Shared subscription quota](architecture/design/ard-014-shared-subscription-quota.md) now
feeds [guarded initial model routing](architecture/design/ard-013-model-routing.md). Imported the
unmodified account-aware planner and quota manager from draft PR #192 onto
the separate integration branch stacked on #191. Native account IDs are
read from non-secret credential-record metadata, and active OpenCode
2.1.4 model requests use atomic SQLite reservations. Known native provider
quota, rate-limit and authentication error types can update shared cooldowns;
a failed committed route is rejected, never silently retried on another model.
Added isolated cross-process/native-hook integration tests. No automatic
provider-success, reset or remaining-quota accounting is claimed, because
OpenCode does not expose a safe request/account correlation for it. Existing
PRs #190/#191/#192 remain unchanged; live fallback stays blocked.
[Model-dispatch investigation](architecture/history/model-routing-v2-dispatch.md) retains the
unsupported V2 interface boundary.

## 2026-10-24

**Implementation**: [Initial OpenCode 2.1.4 model routing](architecture/design/ard-013-model-routing.md)
added `src/model-routing-runtime.ts` and
`src/model-routing-adapter.ts` to apply role-selected eligible native models
with exact reasoning variants, opaque native connection and verified-billing
checks, cooldown/attestation interface, and a pre-dispatch guard that rejects
unexpected or ineligible provider calls. Added focused pure and mock V2
adapter tests plus the isolated 2.1.4 installed-host negative-control workflow.
Native stream/account leasing and live fallback remain unproven and are not
implemented. [V2 dispatch investigation](architecture/history/model-routing-v2-dispatch.md)
records the updated seam and restrictions; [README](../README.md) explains
the host/SDK combination. Routing disabled preserves native behavior.


**Creation**: [OpenCode 2.1.1 model-dispatch investigation](architecture/history/model-routing-v2-dispatch.md) —
Audited the pinned V2 request, retry, model resolver and stream/tool boundaries.
Recorded the absent atomic pre-output route-change seam, unproven account affinity,
rejected unsafe workarounds, the separate opaque quota-attestation interface and
minimal upstream host changes required. Source-only; no live failover or host
qualification claimed. [Model routing](architecture/design/ard-013-model-routing.md), the
[compatibility guide](architecture/history/opencode-2.1.1.md), and this [index](index.md) now link
that blocker. No runtime behavior changed.


**Update**: [`design.md`](architecture/design/ard-001-implementation-boundaries.md) now links to the three indexed
concern requirements rather than the reserved nested `index.md`.
[`installed-host-validation.md`](user-docs/installed-host-validation.md),
[`manual-backup-restore.md`](user-docs/manual-backup-restore.md),
[`read-consistency.md`](architecture/spec/ars-010-read-consistency.md),
[`retrieval-limits.md`](architecture/spec/ars-009-retrieval-limits.md), and
[`tools.md`](user-docs/tools.md) now link to indexed files while preserving intended
section titles in prose. The backup guide refers to the repository `README.md`
without treating it as an OKF concept. [`handoffs.md`](user-docs/handoffs.md) and
[`reviewer-corrections.md`](architecture/history/reviewer-corrections.md) gained grounded references
to their existing implementation contracts. No new dependency obligations.

**Creation**: [Repository OKF profile](../.okf-profile.yaml) — Declared
the observed concept types and evidence-backed `references` and `depends-on`
heading relationships. No unsupported cardinality obligations were added.

**Update**: [`model-routing.md`](architecture/design/ard-013-model-routing.md) — Linked the actual
configuration decoder and OpenCode compatibility contracts under
`Depends on`, establishing typed edges grounded in the draft implementation.

**Update**: [`index.md`](index.md) and [README](../README.md) —
Documented profile discovery at the repository scan root, restart semantics,
and the distinction between local source checks and live graph verification.

**Verification**: Extended `tests/okf-native.test.ts` with a profile
vocabulary/alias and grounded-link regression check. Real `okf-mcp`
profile loading and graph-integrity acceptance remain unverified.

**Update**: Added OKF concept metadata (type, title, description, tags and
timestamp) to 24 previously unindexed documents, in three groups:

- [assignment-delivery.md](architecture/history/assignment-delivery.md), [collaboration.md](architecture/design/ard-003-collaboration.md), [configuration-limits.md](architecture/spec/ars-006-configuration-limits.md), [configuration-parser.md](architecture/spec/ars-007-configuration-parser.md), [context-relevance.md](architecture/design/ard-004-context-relevance.md), [coordination.md](architecture/design/ard-002-coordination.md), [design.md](architecture/design/ard-001-implementation-boundaries.md), [evidence-reliability.md](architecture/design/ard-005-evidence-reliability.md).
- [handback-comparison.md](architecture/history/handback-comparison.md), [handback-experiment.md](architecture/history/handback-experiment.md), [handoffs.md](user-docs/handoffs.md), [manual-backup-restore.md](user-docs/manual-backup-restore.md), [migration.md](user-docs/migration.md), [model-routing.md](architecture/design/ard-013-model-routing.md), [opencode-2.1.1.md](architecture/history/opencode-2.1.1.md), [processing-limits.md](architecture/spec/ars-008-processing-limits.md).
- [read-consistency.md](architecture/spec/ars-010-read-consistency.md), [retrieval-limits.md](architecture/spec/ars-009-retrieval-limits.md), [review-companions.md](user-docs/review-companions.md), [reviewer-corrections.md](architecture/history/reviewer-corrections.md), [sender-qualification.md](architecture/history/sender-qualification.md), [task-selection-recovery.md](architecture/spec/ars-011-task-selection-recovery.md), [tool-discovery.md](architecture/spec/ars-013-tool-discovery.md), [tools.md](user-docs/tools.md).

**Update**: [`index.md`](index.md) now inventories every direct concept
(28 documents), the nested [requirements bundle](requirements/index.md), and the
change log. This replaces the old four-concept classification: earlier
2026-10-24 notes describing `model-routing.md` as outside that bundle are
superseded. Existing nested bundle ownership is unchanged.

**Creation**: `model-routing.md` — Documented the draft role-based model
classes, provider-first fallback policy, billing guardrails, and the separate
runtime adapter work still required. This is supporting Markdown outside the
four-source OKF bundle; it does not claim live OpenCode V2 quota failover —
[Draft: provider-first model routing](/docs/architecture/design/ard-013-model-routing.md).

**Update**: `index.md` — Added the model-routing guide to the supporting-
document inventory without adding it to the OKF source bundle —
[bundle index](/docs/index.md).

**Update**: `log.md` — Recorded the new supporting guide and index change —
[change log](/docs/log.md).

## 2026-10-22

**Update**: `review-companions.md`, `README.md`, the companion loader and
regression tests — Supported OpenCode's flat `<skill-id>.md` registry entries
without shared-directory companion leakage; documented the per-ID companion
folder and bundled Loom's explicit missing-companion result.

**Creation**: `review-companions.md` documents restored `loom_assessment` and
`loom_qa`, existing role checks, native skill permissions and explicit missing
companions. These are read-only instructions, not a restored workflow engine.

**Update**: README, tool reference, documentation index and bundled guide describe
the seven-tool interface while preserving handoff and independent-review guidance.

**Creation**: `handoffs.md` — Documented exact result handoffs, independent review context, limits and recovery; it remains outside the four-source OKF bundle without OKF frontmatter or typed relationships — [Useful handoffs and independent review](/docs/user-docs/handoffs.md).

**Update**: `index.md` — Added the handoff guide to the supporting-document inventory without treating it as an OKF source document — [bundle index](/docs/index.md).

**Update**: `log.md` — Recorded the new supporting handoff guide and its index entry — [change log](/docs/log.md).

## 2026-10-19

**Update**: `README.md` — Reconciled installed-question status with the passed packed-candidate 2.0.32 qualification and stated its scope and limits — [Loading the plugin](../README.md#loading-the-plugin).

**Update**: `installed-host-validation.md`, `testing.md` — Recorded completed 2.0.32 installed-question qualification: exact candidate SHA-256 `ef7dad9a30ade952cd055fe5c637ff19d1b7b75ef8da590cde07fad58e7efd15`, SDK/CLI 2.0.32/2.0.32, E1-E3 plus restart and duplicate-input control passed by T2 and independent reviewer rerun. Scripted local-model traffic only; temporary reports are not committed. Selective session-read remains source-qualified N/A (`executed:false`), not PASS. — [Installed-host validation](/docs/user-docs/installed-host-validation.md), [Tests, scripts and CI](/docs/user-docs/testing.md).

**Update**: `testing.md` — Retargeted installed-question workflow inventory to the exact packed 2.0.32 candidate and removed obsolete active 2.0.29 host support — [Tests, scripts and CI](/docs/user-docs/testing.md).

**Update**: `installed-host-validation.md` — Separated historical 2.0.29 boot evidence from sole supported 2.0.32 host/SDK target and documented the unrun T2 candidate E2E — [Installed-host validation](/docs/user-docs/installed-host-validation.md).

**Update**: `opencode-2.0.29.md` — Reclassified the document as historical upgrade analysis, not a compatibility claim — [Historical OpenCode 2.0.29 analysis](/docs/architecture/history/opencode-2.0.29.md).

**Update**: `operating-policy.md` — Clarified current 2.0.32 applicability and separated boot from question qualification — [Alpha operating policy](/docs/user-docs/operating-policy.md).

**Update**: `index.md` — Reconciled title and purpose of the historical-version document — [bundle index](/docs/index.md).

**Update**: `log.md` — Recorded 2.0.32-only support and installed-question workflow documentation changes — [change log](/docs/log.md).

**Update**: `assignment-delivery.md` — Updated supporting ordinary Markdown documentation; it remains outside the four-source OKF bundle without OKF frontmatter or typed relationships — [Retired assignment/delivery protocol](/docs/architecture/history/assignment-delivery.md).

**Update**: `collaboration.md` — Updated supporting ordinary Markdown documentation; it remains outside the four-source OKF bundle without OKF frontmatter or typed relationships — [Reported progress and contextual questions](/docs/architecture/design/ard-003-collaboration.md).

**Update**: `coordination.md` — Updated supporting ordinary Markdown documentation; it remains outside the four-source OKF bundle without OKF frontmatter or typed relationships — [Simple collaboration, native execution](/docs/architecture/design/ard-002-coordination.md).

**Update**: `design.md` — Updated supporting ordinary Markdown documentation; it remains outside the four-source OKF bundle without OKF frontmatter or typed relationships — [Implementation boundaries](/docs/architecture/design/ard-001-implementation-boundaries.md).

**Update**: `handback-experiment.md` — Updated supporting ordinary Markdown documentation; it remains outside the four-source OKF bundle without OKF frontmatter or typed relationships — [Historical handback experiment](/docs/architecture/history/handback-experiment.md).

**Update**: `tool-discovery.md` — Updated supporting ordinary Markdown documentation; it remains outside the four-source OKF bundle without OKF frontmatter or typed relationships — [Tool help is part of discovery](/docs/architecture/spec/ars-013-tool-discovery.md).

**Update**: `tools.md` — Updated supporting ordinary Markdown documentation; it remains outside the four-source OKF bundle without OKF frontmatter or typed relationships — [Five tools, optional structure](/docs/user-docs/tools.md).

**Update**: `index.md` — Clarified the four-source OKF bundle inventory and linked all seven updated supporting Markdown files outside the bundle — [bundle index](/docs/index.md).

**Update**: `log.md` — Recorded the seven supporting-document updates and the index/log reconciliation — [change log](/docs/log.md).

**Update**: `testing.md` — Added OKF metadata and recorded the test/support inventory for the bounded 2.0.32 bundle — [Tests, scripts and CI](/docs/user-docs/testing.md).

**Update**: `installed-host-validation.md` — Added OKF metadata and recorded the boot-only validation boundary — [Installed-host validation](/docs/user-docs/installed-host-validation.md).

**Update**: `opencode-2.0.29.md` — Added OKF metadata and recorded the separate compatibility-profile scope — [OpenCode 2.0.29 compatibility](/docs/architecture/history/opencode-2.0.29.md).

**Update**: `operating-policy.md` — Added OKF metadata and recorded the bounded support evidence and limitations — [Alpha operating policy](/docs/user-docs/operating-policy.md).

**Creation**: `index.md` — Created the bundle inventory for the four source documents and log — [bundle index](/docs/index.md).
