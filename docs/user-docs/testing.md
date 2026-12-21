---
type: Playbook
title: Tests, scripts and CI
description: Maintained inventory of test profiles, supporting files, commands, side effects, and CI membership.
tags: [testing, ci, test-inventory]
timestamp: 2026-11-27T00:00:00Z
---

# Tests, scripts and CI

Run commands from the repository root. This guide records test profiles,
entrypoints and supporting files. `package.json` and the workflows define the
actual discovery and CI selection; historical file inventories below are not
test counts or proof of execution. Update the relevant profile when adding,
removing or renaming an entrypoint or support input.

## Environment and commands

Install with `bun install --frozen-lockfile`. `.bun-version` pins **Bun 1.4.4**;
the supported package range is `>=1.4.4 <2.0.0`. The 1.4.4 minimum is required
for `bun:sqlite` user-defined SQL functions, used by the Timeline to obtain
digest-only off-page row versions ([Bun 1.4.4 release notes](https://bun.sh/blog/bun-v1.4.4)).
CI uses **Node 22**; Node
**22.16+** is required for core SQLite tests. Python 3 and Git are also needed as
noted below. The complete Python profile also needs test-only `jsonschema==4.26.0`
in an external prefix (`PYTHONPATH`), as provisioned by main CI. The current source SDK is `@opencode/plugin@2.4.2`, YAML dependency
`js-yaml@4.3.2`, compiler `typescript@7.0.2`. Search uses separately provisioned
Code Mode **2.0.29**; it does not establish host compatibility. The candidate
installed-host candidate profiles use SDK/CLI **2.4.2/2.5.1** (qualification pending). The version-bound recovery
scanner separately uses CLI **2.2.6**; earlier 2.0.32 qualification is historical
evidence, not approval for the current target.
A historical 2.0.29 compatibility boot is not maintained or supported. Do not
install host test tools into the plugin dependency tree or modify its lockfile.
Boot evidence does not establish model-driven acceptance.

Each per-file row inherits its profile's **exact invocation template, prerequisites,
outputs, side effects and CI membership**. Substitute the row's full path for
`PATH`, or its basename for `BASENAME`. No test is run by ordinary Loom startup.
Component doubles are not installed-host evidence; no suite requires paid inference.

| Profile | Direct command and prerequisites | Outputs / side effects / membership |
|---|---|---|
| C | `./node_modules/.bin/tsc -p tsconfig.core.json`, then `node --test PATH`; locked dependencies, Node SQLite | Compiler writes ignored `.test-build/`; Node report/status. Synthetic memory/temp SQLite/config/files, subprocesses/workers where noted. All root `tests/*.test.mjs` in `bun run test:core`, main CI. No host/model. |
| N | `bun test PATH`; locked dependencies and Bun | Bun report/status; real Bun/SQLite/plugin registration with simulated host. Disposable state/config; fixtures restore environment. Startup cases also write disposable `.test-build/startup-*`. `bun run test:native` discovers root `*native.test.ts` plus explicit package-entry, backup, baseline, question-host and retrospective-source globs; main CI. No installed host/model. |
| P | `python3 -m unittest discover -s tests -p 'BASENAME'`; Python, Git for export, Bun and isolated `jsonschema==4.26.0` for the complete aggregate | unittest report/status; temp files/SQLite, mocks/failure subprocesses, ignored bytecode caches. `bun run test:python` discovers `test_*.py`; main CI. No installed qualification. |
| S | `LOOM_CODEMODE_ROOT=/ABS/PREFIX bun test tests/tool-search-codemode.test.ts`; first `npm install --prefix /ABS/PREFIX --ignore-scripts --no-audit --no-fund @opencode/codemode@2.0.29` | Verifies exact package and imports real search/effect. Registration/temp state and report/status, no model/CLI. npm writes only external prefix. Separate main CI step, excluded from native aggregate. |
| H | `python3 tests/installed_host_smoke.py --opencode /ABS/CLI --expect-version 2.5.1 --plugin /ABS/PLUGIN_PREFIX/node_modules/loom-plugin --artifact /ABS/loom-plugin.tgz --expect-plugin-version 2.0.0-alpha.1 --expect-sdk-version 2.4.2 --report-directory /ABS/OUTPUT`; Python, Bun/Node, candidate npm artifact, canonical SDK 2.4.2 and separate CLI 2.5.1 | Starts owned loopback/stdio hosts in private temp config/state, loading the installed artifact rather than checkout. Verifies artifact metadata/hash and SDK pin/version. Boot/restart/removal/roster/empty-ledger checks, no model. Writes version stdout, HTTP JSON, artifact identity and `report.json` to the selected report directory; removes temp host state. In CI, raw outputs remain runner-local and only bounded summaries are uploaded. Installed-host workflow only, or explicit manual invocation. |
| Q | `python3 tests/installed_questions.py --opencode /ABS/CLI --plugin /ABS/PLUGIN_PREFIX/node_modules/loom-plugin --artifact /ABS/loom-plugin-candidate.tgz --expect-plugin-version 2.0.0-alpha.1 --expect-sdk-version 2.4.2 --repository /ABS/REPO --report-directory /ABS/NEW_OUTPUT --duplicate-input-control`; Python, Bun/Node, packed candidate, isolated SDK/CLI 2.4.2/2.5.1 | Private-host question-path qualification with scripted local-model traffic, not paid/live-provider or external-MCP evidence. Exact candidate SHA-256 `ef7dad9a30ade952cd055fe5c637ff19d1b7b75ef8da590cde07fad58e7efd15`, SDK/CLI 2.0.32/2.0.32: T2 and independent reviewer rerun passed E1-E3, restart, and duplicate-input control. T2 report: `/tmp/opencode/t2-installed-questions-e3c6d3e/rerun-report/report.json` (audit alongside); reviewer report: `/tmp/opencode/reviewer-182-rerun/report.json`. These report paths are temporary and not committed. The historical 2.0.32 evidence is not a current-host qualification; the new harness includes E4 native session/archive, E5 compaction/evidence and E6 trace/native-child export and text-redaction-sentinel checks. E6 runs real plugin/host operations with a scripted local model; successful registration alone is not trace proof. The selective session-read case is N/A (`executed:false`), not a pass; see [installed-host validation](installed-host-validation.md) for its source-qualified rationale and limits. |
| O | `python3 tests/installed_objectives.py --opencode /ABS/CLI --plugin /ABS/PLUGIN_PREFIX/node_modules/loom-plugin --artifact /ABS/loom-plugin-candidate.tgz --repository /ABS/REPO --report-directory /ABS/NEW_OUTPUT --expect-plugin-version 2.0.0-alpha.1`; exact isolated SDK/CLI 2.4.2/2.5.1, packed candidate and local scripted provider | **Installed objective mechanics:** native OpenCode Session and authorized child exports, real native edit tool, executed Python runtime checks failing twice then passing, three attributed child reports and source-linked QA, original metadata in two SQLite DBs, bounded pagination, cross-goal separation, capture-off and recovery after host restart. No paid inference, no real-model reasoning or automatic correctness claim. Writes only disposable host/workspaces/state and private run report. Runs as a required step in installed-questions CI; not in ordinary unit tests. |
| QB | `python3 tests/retrospective_qab.py --opencode /ABS/CLI --plugin /ABS/PLUGIN --artifact /ABS/CANDIDATE.tgz --skills-repo /ABS/SKILLS --model PROVIDER/MODEL_ID --auth /ABS/PRIVATE/auth.json --report-directory /ABS/NEW_OUTPUT`; exact OpenCode 2.5.1, explicit real model, merged skill commit | **Opt-in real-model deep retrospective acceptance.** Disposable parent/worker/reviewer native Sessions, registered Loom trace evidence, target agent's independent source retrieval, five adversarial controls and private evidence bundle. No question-fixture, automatic provider fallback, ordinary PR CI or implied PASS. See [QA-B runbook](retrospective-qa-b.md); provider-free oracle tests and passive-audit typecheck run in main CI. |

`bun run test` runs **C then N only**, not P/S/H/Q/O or utilities. `bun run typecheck`
runs `tsc --noEmit`. For H, optional `--repository /ABS/REPO` chooses the source;
H/Q `--disable-filewatcher` affects owned hosts only and disclaims watcher proof.
Neither harness installs its CLI. Provision externally, for example
`npm install --prefix /ABS/HOST --no-audit --no-fund @opencode/cli@2.5.1`, then use
`/ABS/HOST/node_modules/.bin/opencode`. The package's `test:installed-questions`
alias invokes Python; the direct Q command above is authoritative (check local
runner argument forwarding before using the alias).

Use private `TMPDIR` and disposable output locations. Never point harnesses,
generators or measurement experiments at live/original/sealed databases or normal
host configuration. Backup tests exercise the [stopped-writer manual procedure](manual-backup-restore.md),
not permission to experiment against production state. Ignored `node_modules/`,
`.test-build/`, `__pycache__/`, private logs/reports and backups are outputs, not
additional maintained tests. Do not publish private host reports without inspection.

## Historical engineering evidence

The current historical-evidence profile targets exact SDK/CLI **2.4.2/2.5.1** (candidate; installed qualification pending).
Its [delivery boundary](../architecture/design/ard-007-learning-historical-evidence.md) distinguishes supported
metadata and current-context reads from blocked cross-Session raw release.
The [original-source increment](../architecture/design/ard-011-learning-original-source-resolution.md) adds
bounded native/GitHub resolution to selected-population preparation and readers.

| Entry | Invocation, behavior and proof limit |
| --- | --- |
| `tests/record-evidence-native.test.ts` | Profile N; SQLite metadata/field projections, intersected source filters, stable sequence bounds, old exact-ID compatibility and malformed/oversized source controls. |
| `tests/native-evidence-native.test.ts` | Profile N; normalized native part identity, exact selected values, complete response envelopes, structural/body matching bounds, changed source/part pins, missing fields, unverified redaction markers and cursor validation. |
| `tests/historical-evidence-native.test.ts` | Profile N; registered tools, four selected Sessions/five records, 261 direct children and three grandchildren, selective native field grants checked against the complete serialized response, revocation before final release, location and export controls. Component policy decisions are not atomic native source-release qualification. Set `LOOM_EVIDENCE_MEASUREMENTS_PATH=/ABS/measurements.json` to retain controlled calls/bytes/latency comparisons. No token measurement or private-original replay. |
| `tests/installed_historical_evidence.py` | `python3 tests/installed_historical_evidence.py --opencode /ABS/CLI --plugin /ABS/INSTALL/node_modules/loom-plugin --artifact /ABS/CANDIDATE.tgz --repository /ABS/REPO --expect-head COMMIT --expect-plugin-version VERSION --report-directory /ABS/NEW_REPORT`; exact clean packed candidate, private OpenCode 2.5.1, synthetic local provider, native dispatch, registered readers, denial/revocation controls and passive effect audit. Twenty-three checks cover the original top-down path, discovery of an older finding omitted from the overview among 24 competing Sessions, connected review scope, frozen populations, exact originals, JSON/document/dashboard parity, and native source denials. Explicit `experimental.part_rows: true` plus public import establish split and inline storage controls; stopped-host read-only inspection is a fixture oracle, never the agent interface. Temporary host/state/config are removed. Reports contain synthetic data only. |
| `tests/test_installed_historical_evidence.py` | Profile P; counterexamples for the installed complete-field-envelope, audit and storage-generation oracles, not a replacement for the installed run. |
| `.github/workflows/installed-historical-evidence.yml` | Exact pull-request head, separately packed/installed candidate and pinned CLI. The installed historical-evidence profile uses a synthetic local provider; separately, T06, T07 and T07.1 use a scoped `GH_TOKEN` for actual GitHub-owner reads. The workflow uploads bounded public summaries for T04, T05, synthetic historical evidence and the three owner journeys; raw reports, host audit and probe streams stay runner-local. Artifacts are retained for seven days. |

### Original-source resolution

```sh
bun test tests/native-originals-native.test.ts tests/external-originals-native.test.ts tests/original-source-populations-native.test.ts tests/original-source-limits-native.test.ts tests/retrospective-source-view-native.test.ts
python3 -m unittest discover -s tests -p 'test_installed_original_sources.py'
```

The pure owner suites test exact namespace/Session/message/part and Git/CI
identity, missing/changed originals, bounded processing, UTF-8 fidelity, artifact
digests, fixed CLI arguments and authorization failures. The external transport
also qualifies compatible installed `gh` executables against a loopback source
fixture, including byte-exact logs and redirected archive bytes. The dedicated
CI matrix runs 2.46.0, 2.87.3 and 2.106.0; the resolver uses supported raw-output
capability where present and qualified legacy behavior otherwise. This is CLI behavior
qualification with controlled originals, not authenticated GitHub-account proof.
That real installed-CLI check explicitly skips when no qualified executable is
available; the controlled transport checks still run.

`original-source-populations-native.test.ts` exercises the actual registered
preview/freeze/source tools through the production subprocess boundary. Its
controlled #182/#187 equivalent keeps original failed attempt, unchanged rerun,
correction file, both named subtests and suite-level race output separate. It
also tests source substitution, current denial, later availability requiring a
new population, and no raw original persistence. Source-view tests reconstruct
Unicode content from every fragment and check inert shared document rendering.

`original-source-limits-native.test.ts` freezes available native originals, then
exceeds selected-output, context-size and message/part-count limits. Registered
population readers must reconstruct the unchanged complete membership and pins
through continuation while reporting explicit current-source gaps. Malformed
identity, denial and in-flight cancellation remain errors. Registered admission
checks exercise 53/54/55 native/external owner attempts, the original 65-source
counterexample, repeated associations, source or authorization changes during revalidation and
the reserved default freeze response. Mixed native/external alias coverage in
the source-population suite verifies counting occurs before deduplication.

The installed historical-evidence harness retains its existing 19 checks and
adds four original-source checks, for 23 total. These use actual native user/tool
activity plus a controlled GitHub owner behind the real resolver, complete
fragment readback, actual native permission denial, wrong-member and later-attempt
substitution, changed/missing content and host restart. The fixture does not
reproduce private operator originals, prove atomic revocation, or dispatch an
Evaluator. `test_installed_original_sources.py` tests the qualification oracles;
it does not replace that installed run. Existing retrospective backup/recovery,
preparation, Stage 3 and restricted-execution regressions remain required.

### Population persistence and preparation

The new population suites use the existing registered tools and SQLite owners:

```sh
bun test tests/retrospective-populations-native.test.ts tests/retrospective-source-resolution-native.test.ts tests/retrospective-preparation-native.test.ts tests/retrospective-store-native.test.ts tests/retrospective-backup-native.test.ts
```

They select one objective from controlled planned/unplanned work, retain shared
source relationships without duplicate evidence, verify complete page readback,
show original-version gaps, and deny unauthorized discovery/inspection/disclosure.
The persistence suites inject write failures and lost acknowledgements, kill
actual subprocesses during/after commit, and validate paired stopped-state
backup/restore including application-level corruption behind recomputed outer
backup hashes. Legacy complete Stage 3 and preparation tests remain required.

The backup regression creates two populations and prepares both through the
production owners, then deletes one complete population while retaining its
preparation and the other valid population. Backup and checksum-rehashed restore
must reject that state. Further controls bind request and batch references,
digests, owners, source namespaces and full membership; valid interruptions
before mapping, review, issue and final blocking must still restore and replay.

| Exact path | Consumer and qualification boundary |
| --- | --- |
| `tests/retrospective-populations-native.test.ts` | Registered selection, freeze, complete pagination, same-call/different-message identity, dense later-page relationship continuations, original inspection and current authorization controls. |
| `tests/retrospective-source-resolution-native.test.ts` | Awaited source-owner binding, denial, exact recipient/view/identity/version and returned-byte checks; controlled owners, no real external authority. |
| `tests/retrospective-preparation-native.test.ts` | Interrupted preparation writes, restart, snapshot restore with a surviving consumed issue, missing mapping fence and rejection of a supplied legacy execution authority without retrospective source integration. |
| `tests/retrospective-execution-native.test.ts` | Distinct v2 enrollment; actual-recipient source binding; source/recipient/expiry/abort negative controls; unchanged v1 enrollment bytes; concurrent claim and source-dependent result disclosure. |
| `tests/retrospective-execution-backup-native.test.ts` | Consumer-created completed, uncertain and unclaimed v2 admission restore; exact population/request/admission/attempt binding; checksum-consistent substitution rejection; source-loss accounting without redispatch or result disclosure. |
| `tests/retrospective-store-native.test.ts` | Atomic optional persistence, complete membership integrity, concurrent replay, lost acknowledgement and actual process termination. |
| `tests/retrospective-backup-native.test.ts` | Stopped paired backup/restore, actual preparation-to-population reference closure, complete source projection, valid interrupted replay, mixed source-store rejection and malformed native source identities. |
| `tests/helpers/retrospective-store-fixture.ts` | Controlled versioned metadata population for persistence and recovery; no real source authority. |
| `tests/helpers/retrospective-store-process.ts` | Subprocess fault/commit control for the store recovery suite. |
| `tests/installed_retrospective_populations.py` | Controlled setup and strict population/readback/source/denial oracles used by installed historical evidence qualification. |
| `tests/test_installed_retrospective_populations.py` | Negative controls for the installed population oracles; does not replace the installed host run. |

`tests/installed_historical_evidence.py` now includes a separate controlled
#182/#187 population fixture. Its setup audit covers preview, freeze, replay and
preparation; its inspection audit covers complete pages/originals, all formats,
actual native permission denials, late associations and host restart. The existing
workflow packages and verifies the exact candidate and checks zero Evaluator,
external-provider and instruction effects. A local scripted driver is not a
qualification of genuine Evaluator reasoning, private operator originals or
provider/account authority. Runtime and qualification-input hashes bind reports
to the installed candidate. Check delivery receipts for executed results.

The operator-local reference remains separate: reconcile the earlier five-record
selection with the later fix-chain selection, inspect permitted originals, preview
the actual objective/question and approve its exact membership before freezing.
Do not export private originals or present controlled fixtures as that rehearsal.

The existing `tests/installed_evaluator_execution.py` additionally accepts
`--preparation-source retrospective`. It uses the same restricted execution
consumer and local authority, with a real native Evaluator evidence-tool round
trip. The v2 fixture explicitly reserves two synthetic provider requests inside
one canonical execution: one requests evidence, the second consumes the exact
tool response. Retry, auxiliary and additional sends remain controlled by the
fixture owner. Compare the full frozen member inventory and original hashes
with the native tool result and provider input. The same suite exercises
concurrency, cancellation, interrupted execution, lost acknowledgements, native
restart and stopped-state restore. Default `stage3` mode retains the existing
one-request qualification. Neither mode proves real provider billing authority,
universal Q4/Q5 or genuine Evaluator reasoning. CI runs both modes on the packed
candidate; delivery receipts record actual observed checks and source hashes.

The controlled v2 profile explicitly sets OpenCode's supported
`tool_output.max_bytes` to **180,000**, matching the fixture's bounded source response. The
default Stage 3 profile is unchanged. The v2 scenario set contains **21 checks**,
including a negative control retaining the default **51,200-byte** output limit:
if native truncation changes the source-tool result, its exact digest no longer
matches and the continuation send is denied. The earlier admitted request stays
consumed/uncertain; truncation must not produce a completed result or a fresh
execution permit. A configured positive bound qualifies only the tested
complete evidence envelope, not arbitrary larger populations or production
source-transfer authority.

### Durable Evaluator interpretations (S5)

The [S5 implementation](../architecture/design/ard-017-learning-evaluator-interpretations.md)
extends the existing consumer with result validation, atomic publication,
attributable revisions and authorized readers. `tests/installed_evaluator_interpretations.py`
qualifies this path using the exact installed candidate and the existing
controlled native lifecycle. Scripted results establish publication mechanics,
not genuine Evaluator reasoning or production authority.

For revision-capacity and registered-reader composition checks:

```sh
bun test tests/evaluator-interpretation-capacity-native.test.ts tests/evaluator-interpretations-history-native.test.ts tests/evaluator-interpretations-scaling-native.test.ts
```

The history suite uses a disposable, credential-free controlled `gh` executable
through the production original-source reader. The scaling suite invokes the
registered tool above 500 members and checks complete pagination, denial, source
loss, final resource union and exact response hashing. Its permission owner is
simulated with zero delay. Permission-call/resource counts measure the actual
callback; latency and sampled memory do not include a real native permission
server or transport. Set `LOOM_S5_REGISTERED_METRICS` to a new output path under
`/tmp` to retain its JSONL measurements. Delivery receipts identify the measured
source revision and distinguish these checks from installed-host results.

### Engineering-history browser and comparative qualification

The shared fixture in `tests/helpers/engineering-history-scenarios.ts` creates
planned and unplanned histories through registered authoring tools and real
Observer hooks with a simulated native registration owner. Competing findings,
historical Plan revisions, reused Sessions, contradictory claims, partial
rechecks and captured attribution gaps are part of the same scenario. The target
is older than the initial representative selection. These fixtures do not access
the operator's private history or claim unfamiliar-agent comprehension.

Population scenes cover the read-only preview and its continuation, every frozen
page, and a missing original under the same frozen identity. They check all
manifest/member fields across JSON, Markdown and HTML, retained qualifications,
hostile question text, authorized navigation and the shared keyboard/reflow
requirements. These extend the existing browser harness and isolated CI job.

| Entry | Invocation, outputs and proof limit |
| --- | --- |
| `tests/engineering-history-scenarios-native.test.ts` | Profile N; composed discovery, hierarchy, provenance, exact-original and denial checks on both histories. `LOOM_HISTORY_MEASURE=1` prints metrics; `LOOM_HISTORY_MEASURE_DIR=/ABS/PRIVATE_OUTPUT` optionally retains raw controlled measurements and selected identities. Compares competent existing record filters with the new navigation path; latency is descriptive, never a pass threshold. |
| `tests/engineering-history-browser/generate.ts` | `bun tests/engineering-history-browser/generate.ts /ABS/FIXTURES`; generates actual registered-tool JSON, Markdown and HTML plus digests and disclosure receipts from the shared scenarios and supplemental dense/hostile data. Disposable source state is removed. No browser, server or private source access. |
| `tests/helpers/engineering-trajectory-fixture.ts` | Controlled 24,000-record equivalent of the #182/#187 distinctions, with varied vocabulary, explicit retrospective associations, historical WorkRefs, exact review/recheck scope, empty historical evidence arrays and unrelated same-revision work. Existing registered operations author the meaningful sources; synthetic bulk noise is inserted during setup. No private operator originals. |
| `tests/engineering-trajectory-reader.ts` | `bun tests/engineering-trajectory-reader.ts /ABS/FRESH_REPORT [24000]` starts a temporary read bridge for an unfamiliar investigator. Give the participant only its `/start`, `/tools/<name>` and `/read` interface; withhold fixture/oracle files. Records exact callback responses, calls, UTF-8 bytes, local elapsed time and source digests. Stop the process or create `/ABS/FRESH_REPORT/STOP` to remove disposable source state. This is a qualification harness, not a shipped service or production authorization boundary. |
| `tests/engineering-trajectory-reader-client.py` | For executors with isolated localhost namespaces, `python3 tests/engineering-trajectory-reader-client.py /ABS/FRESH_REPORT/transport GET /start` uses the same handler through a shared-file inbox/outbox. Use `GET /tools/history` for help or `POST /read '{"tool":"history","input":{...}}'` for a read. The participant receives only this client and its own responses. Help and registered callback bytes are measured separately; transport envelopes are excluded. |
| `tests/engineering-history-unplanned-native.test.ts` | Large no-Plan qualification: 24,000 records, 600 connected groups, reused Sessions, overlapping objectives and 24 review mandates. Exhausts separate source/group/edge/owner-detail pages, checks exact identities, append fences, unchanged original bytes and three-format agreement. Reports connected spillover separately from the question's core evidence. `LOOM_HISTORY_MEASURE_DIR=/ABS/REPORT` captures requests, response/source hashes and costs; this exhaustive qualification is not an efficiency benchmark. |
| `tests/engineering-history-browser/qualify.mjs` | Runs only in isolated GitHub CI: `node tests/engineering-history-browser/qualify.mjs /ABS/FIXTURES /ABS/REPORT`. Uses externally installed pinned Playwright 1.65.1, @axe-core/playwright 4.14.1 and Chromium. Checks Tab/Enter/Space, hidden fragment targets, focus, dense expansion, 390-pixel reflow, semantic/accessibility trees, axe and script/network inertness. Dense parent views use an explicit bounded page size; continuation must retain it. Writes JSON reports, screenshots and accessibility evidence to the selected report directory; CI uploads bounded summaries only. This is automated browser qualification, not manual assistive-technology usability acceptance. |
| `.github/workflows/engineering-history-browser.yml` | Checks out the exact candidate, uses read-only repository permissions and pinned action commits, and installs browser dependencies in runner temp without changing production dependencies. Uploads bounded browser qualification summaries for seven days; generated views, screenshots and raw evidence stay runner-local. |

For a controlled comparison with competent existing-tool usage, set
`LOOM_TRAJECTORY_BASELINE_ROOT` to a clean checkout at
`d0ff85ee09e5209058206a594f44338e088f3c10` and run
`LOOM_HISTORY_MEASURE=1 LOOM_HISTORY_MEASURE_DIR=/ABS/REPORT bun test tests/engineering-history-trajectories-native.test.ts`.
The test loads both versions' actual registered callbacks over the same seeded
stores. Both retrieve the same exact originals; the baseline uses ObjectiveIndex
find/read, source citations and requester-owned review reads without exhaustive
Action enumeration. Calls, returned UTF-8 bytes and callback time are separate
measures. The scripted comparison does not establish agent comprehension or a
production speed/byte saving. The read bridge can also select that baseline for
a separate participant; do not call a participant unfamiliar after exposing the
other route or fixture to them.

For sparse historical reconstruction, use
`LOOM_TRAJECTORY_MODE=sparse bun tests/engineering-trajectory-reader.ts /ABS/FRESH_REPORT 24000`.
The history begins with zero objective or review associations. Withhold fixture,
oracle and report files from the participant. Collect their provisional
reconstruction before moving from `discovery` to `association` through
`POST /phase`. Only actual `objective create/link` writes are permitted in that
phase. Require attributed evidence-backed interpretations and retain unknown
relationships; never manufacture historical native dispatch or review membership.
Then move to `navigation` and hand the same public interface to a second fresh
reader. Report discovery reads, authoring reads/writes, subsequent navigation,
help, errors, UTF-8 bytes and remaining manual correlation separately. Source
original bytes are checked after all phases and disposable state is removed.

The private operator #182/#187 case remains an operator-local qualification.
Use the candidate's registered tools in the original authorized Session. First
save a provisional reconstruction and actual requests/callback byte counts from
the unmodified originals. Record any necessary attributed association writes in
a separate log, then give a fresh investigator only the Action and question.
Follow returned continuation objects verbatim. Score the failing attempt,
unchanged-code rerun, unproved cause, distinct correction revision, scoped check,
merge and separate release requirements independently. Retain raw originals and
private identifiers locally; share only a redacted outcome and aggregate costs.
This procedure does not authorize new capture, another Session's protected
originals, historical review invention or Evaluator dispatch.

## Learning trust, recovery and audit qualification

The current trust and review probes use exact OpenCode 2.5.1. The stopped-host
experiment-recovery scanner alone remains bound to 2.2.6 storage and uses a
separate legacy CLI installation. Automatic Stage 3 reporting has its own
installed workflow; genuine Evaluator reasoning and live treatment are not
qualified by these controlled probes.

| Entry or support | Invocation, behavior and proof limit |
| --- | --- |
| `tests/installed_host_trust.py`, `tests/host-trust/server.ts` | `python3 tests/installed_host_trust.py --opencode /ABS/CLI --report-directory /ABS/NEW_REPORT`; isolated native prompt admission/restart and permission counterexamples. Providers removed, prompts never resumed, no treatment writes. Installed-host CI; fixture typechecked in main CI. PASS establishes the counterexamples, not authentic human approval or independent origins. |
| `tests/test_installed_host_trust.py` | Profile P; admission and HTTP-rejection oracle negatives. These narrow tests do not replace the installed probe. |
| `tools/inspect_experiment_recovery.py`, `tests/test_experiment_recovery.py`, `tests/fixtures/opencode-2.2.6-recovery.sql` | [Stopped-host scanner procedure](experiment-recovery.md); source files are copied with their sidecars and only private copies are opened. Profile P covers native/archived schema, WAL, exposure uncertainty, bounded inputs and output-path protection. No withdrawal or Session-reuse authorization. |
| `tests/installed_experiment_recovery.py` | `python3 tests/installed_experiment_recovery.py --opencode /ABS/CLI --report-directory /ABS/NEW_REPORT`; real native PUT/DELETE, stop, production scanner, reopen and retained tombstone check. No prompts; installed-host CI. |
| `tools/evaluator-observer/server.ts`, `tools/native_evaluator_qualification.py` | [Explicit operator audit procedure](native-evaluator-audit-qualification.md); opt-in private receipt capture and no-inference consistency checking. Not enabled by the packaged Loom plugin. No credentials or source transcripts are exported by the observer. |
| `tests/native-evaluator-observer-native.test.ts`, `tests/test_native_evaluator_qualification.py` | Profiles N/P; real observer/checker behavior with boundary fixtures, malformed/forged receipt negatives, capture opt-outs and failure isolation. A fixture is not genuine Evaluator reasoning. |
| `tests/installed_evaluator_observer.py` | Exact packed candidate and native public operations through a local scripted provider, with a separate host process for recovery. Runs in installed-questions CI. Proves receipt projection and recovery mechanics only; original-work Evaluator quality, source authenticity, provider exposure and billing remain UNPROVEN. |
| `tests/installed_review_persistence.py` | [Stage 2 production-path proof](learning-review-stage2.md): packed candidate and actual OpenCode 2.5.1, local scripted provider, structured review initiation, concurrent preparation, 100-member readback, historical A after B, unrelated-reader denial, process reopen and native permission revocation. Protected delivery and exact execution remain unqualified. Runs in installed-questions CI with a bounded public summary; raw audit stays runner-local. |
| `tests/installed_native_review.py`, `tests/native_review_oracle.py` | [Native review qualification](../architecture/qualification/native-review-qualification.md): exact installed 2.5.1 and packed candidate, existing private-host helpers and scripted provider. Q1–Q7 plus interruption/compaction/reopen; records actual native IDs and capability gaps. Exit 0 means expected mechanics/counterexamples completed, while qualification can remain `UNQUALIFIED`. Runs in installed-questions CI and uploads a bounded summary; raw synthetic receipts stay runner-local. |
| `tests/installed_native_review_audit_loss_control.py` | Installed native-review CLI control using the same exact package/host prerequisites. `--fault missing` or `--fault prefix`, `--expect-head SHA` and normal native-review arguments run all eight checks, then mutate only the audit after the real reopened host stops. Control exit 0 requires the intended audit-integrity failure and native CLI exit 1. Retains pre-fault diagnostics separately from the final audit; both controls run in installed-questions CI. |
| `tests/test_installed_native_review.py` | Profile P: oracle negatives for missing/reused/mismatched identities, reversed causal order, cross-observer joins, replay, metadata-only material, citation-only claims and unavailable runtime; preserves valid progress-only and delayed-progress observations. Synthetic unit traces do not qualify any host. |
| `tests/question-host/review-script.ts`, `tests/question-host/review-script.test.ts` | External model input parser and profile N controls for bounded native subagent/read/skill inputs, review claims and allowlisted native Session headers. Uses real host tools; no replacement admission, ACL or dispatch implementation. Discovered by the existing question-host native-test glob and TypeScript fixture check. |

The [host contract](../architecture/spec/ars-002-learning-host-trust-contract.md) retains historical
source-inspected 2.2.7 changes and installed 2.2.6 evidence separately from the
current probes. No current fixture can
certify the proposed protected-human receipt interface before it exists.

## Node tests (C)

| Exact path | Purpose and coverage boundary |
|---|---|
| tests/collaboration.test.mjs | Work references, replan/reconfirmation, dependencies, questions/answers/reopen and database reopen. |
| tests/config-admission.test.mjs | Bounded config FIFO, cancellation, cleanup, overflow and reload identity/listeners. |
| tests/config-parser.test.mjs | Decoder construction budgets, exact depth/text/work boundaries, shared aliases/identity, syntax/schema diagnostics, ordinary capacity and fail-closed corrected reload. Includes all five former boundary-file cases. |
| tests/config-source.test.mjs | Byte limits, short/growing/truncated reads, timestamps, UTF-8, symlinks/nonregular files and cleanup; includes subprocesses. |
| tests/context-relevance.test.mjs | Qualified task/dependency/action conclusions and review disagreements under rendering budgets. |
| tests/core.test.mjs | Config/roles/instructions, validation, Store/ledger/scoping, context and observer contracts. |
| tests/full-history.test.mjs | History membership, Unicode, scoped/versioned cursors, partial continuation, hydration bounds/corruption. |
| tests/observer-capture-toggle.test.mjs | Capture-disabled start cannot borrow later identical captured start. |
| tests/observer-historical-work.test.mjs | Complete WorkRef capture, Plan/selection changes, start-owned finish scope, ambiguous candidates, legacy/removed/over-budget scope and capture-off safeguards. |
| tests/observer-reliability.test.mjs | Conservative attribution under overlap/identical keys, capture/finish failures, restart and duplicates. |
| tests/processing-limits.test.mjs | Serialization/hash/plan/record budgets, complete evidence bytes, rollback and bounded rendering. |
| tests/questions.test.mjs | Blocking firstness, legacy/nonblocking answers, append/COMMIT rollback, associations and real concurrent SQLite workers. |
| tests/read-consistency.test.mjs | Selection/context snapshots with concurrent changes, failed writes/commits, capture pairing and paging. |
| tests/reload-capture-review.test.mjs | Reload/generation/symlink identity, capture-off pairing, failed replacement and escaped retrieval/recovery; subprocess/module boundary. |
| tests/retired-protocol.test.mjs | Frozen populated rows survive restart/read/rejection and qualified completion/reopen. Also retains two independent worker connections/startup, barrier-synchronized retired dispatch, empty ledger/absent delivery table assertions. Store initialization is BEFORE the barrier: not synchronized empty-schema initialization proof. |
| tests/retrieval-limits.test.mjs | Metadata-before-hydration limits, snapshots, lookahead/indexes, omitted/oversized bodies and unchanged old records. |
| tests/review-findings.test.mjs | Ancestor contract, failed observation and ctime regressions; filename/titles consumed by mutation utility. |
| tests/selection-recovery.test.mjs | Removed/unknown task notices, explicit recovery, budgets, nonmutation, snapshots/reopen. |
| tests/work-reference-limits.test.mjs | Bounded historical-plan hashing, canonical compatibility, forgery rejection and shared allowance. |

## Bun tests (N unless S)

| Exact path | Purpose and coverage boundary |
|---|---|
| tests/collaboration-native.test.ts | Registered collaboration, attribution/injection, selection bypass, full references and help. |
| tests/config-admission-native.test.ts | Overflow removes stale injection; cancelled/disposed queued calls cannot write. |
| tests/config-parser-native.test.ts | Published example/native YAML versus bounded decoder; no production native fallback. |
| tests/config-source-native.test.ts | Actual Bun file/YAML byte limits, growth, UTF-8 and deep/cyclic inputs; not allocation proof. |
| tests/full-history-native.test.ts | Frozen populated history restart plus independent old/new/unscoped membership oracle. |
| tests/engineering-history-native.test.ts | Real Store projection: discovery before limits, historical Plan ancestry, fingerprint associations without revision inference, reused Session/message/chronology groups, captured provenance, scoped aggregates, reported versus unknown outcomes, stable references, pagination and bounded source guards. |
| tests/engineering-history-tools-native.test.ts | Registered overview/discovery/branch/original paths, source denials and exact returned-byte final assertions. Shared planned/unplanned competing-finding scenarios compare optimized #251 filters with selective history and retain the favorable old-fixture counterexample. Set `LOOM_HISTORY_MEASURE=1` for calls/UTF-8 bytes/local timings; scripted simulated-host measurements do not establish production savings or agent comprehension. |
| tests/engineering-history-discovery-native.test.ts | Public discovery schema/help, literal matching, exact-original requests and complete withholding when a nonmatching contributor is denied across all formats. |
| tests/engineering-history-dashboard-native.test.ts | Shared HTML/Markdown identities and semantics, inert escaped content, native disclosure markup, responsive/focus styles and omission requests. Source/DOM-shape checks do not prove browser keyboard, layout or assistive-technology behavior. |
| tests/connected-history-owners-native.test.ts | Existing ObjectiveIndex/ReviewRequests owner snapshots, source/author metadata preflight, byte reservations, exact scope withholding, independent append fences, typed retrospective association validation and legacy complete Stage 3 batch/source identity preservation. |
| tests/engineering-history-trajectories-native.test.ts | Registered discovery-to-trajectory selection, exact originals, scoped review exclusions, same-query JSON/Markdown/HTML, pinned continuation after retrospective appends, foreign-review withholding and controlled equivalent-information comparison. Simulated native host. |
| tests/engineering-trajectories-projection-native.test.ts | Pending rechecks retain their exact original mandate and members before producing evidence; requested scope cannot become verification or release acceptance. |
| tests/engineering-history-resolution-native.test.ts | Shared source closure across objective, record and trajectory roots; authentic frozen historical assignment/question contracts; exact worker/WorkRef/scope checks, source-specific unresolved omissions and original-byte preservation. |
| tests/engineering-history-review-navigation-native.test.ts | Prior-only dependencies, pending exact frozen WorkRefs/constituents, root discovery before ledger evidence, owner/group/edge continuation, scope/version/authority rebinding rejection, mixed-scope pruning and 1,800-relationship bounded owner hashing/detail traversal. |
| tests/engineering-history-unplanned-native.test.ts | Sparse starting state and large dense no-Plan graph; exact complete continuation populations, overlap spillover, frozen replay, source-byte preservation and JSON/Markdown/HTML agreement. |
| tests/full-thread-native.test.ts | Registered renderer, scopes, continuation/Unicode and independent mixed-history oracle; no native reads/target execution. |
| tests/historical-preservation-native.test.ts | Hash-checks/executes authentic historical writer, exact reopen without consent; populated current startup/reads/rejections/legacy answers contact no native delivery API. |
| tests/manual-backup-restore.test.ts | Published stopped-writer backup/restore, residual WAL, qualified bytes and overwrite/source guards; synthetic private-table non-disclosure (absent, empty, non-empty, case-variant, malformed non-UTF-8 text and mismatching tables compare byte-exactly but show counts only); additionally requires python3 subprocesses and frozen Store. |
| tests/native.test.ts | SDK/plugin/YAML/SQLite, example, reload/capture/recovery, startup/migration; legacy helper and disposable startup directories. |
| tests/objective-trends-native.test.ts | Registered read-only comparison over 26 sourced objectives with pagination, late-page failure coverage, corrections, unknowns, shared evidence, cutoff, concurrent appends and historical fingerprints; real SQLite and simulated native registration, not live model evidence. |
| tests/objective-native.test.ts | Registered production objective/tool/source projection/SQLite: three corrective Coder handbacks, QA evidence, multiple goals per Session/Action, cross-Action continuation, uncertainty/correction, source permissions, gaps, idempotent restart and bounded pagination. Simulated OpenCode native host, not a real-model run. |
| tests/package-entry.test.ts | SDK public entry resolution/loading, absent optional TUI/RPC, runtime/SDK/search/boot pins; reads package, Bun pin, CI/boot workflows, search test and smoke script as data. |
| tests/planning-handoff-native.test.ts | Registered Plan author attribution, milestone outcome/criteria/context readback and downstream context, stale-save rejection and historical revisions. Completing a child task does not accept or complete its milestone/Action. Simulated host; does not prove model planning quality. |
| tests/questions-native.test.ts | Registered ask/answer/association/attribution, fail-closed precommit behavior and first blocking-answer eligibility. |
| tests/resume-native.test.ts | Exact-asker one-shot admission, interruption/deadline/uncertainty/malformed acknowledgements; no retry/transfer, simulated host with real persistence. |
| tests/retired-protocol-native.test.ts | Registered schema/tool rejects retired operations/views/fields/kinds without writes. |
| tests/review-requests-native.test.ts | Immutable mandate/membership, independent-process publication, lost acknowledgements, historical A/currentness, group expansion, qualified links, rechecks, availability and bounded readers. |
| tests/review-issues-native.test.ts | Canonical initial/retry identities, exclusive permits, independent-process races, unknown versus non-admission, durable fixture authority, aliases/replay/revocation and corrupted-state rejection. No production retry authority is implied. |
| tests/review-request-integration-native.test.ts | Registered private review tools and normal typed ask path, exact mandate/recipient preservation, native permission and requester ownership, disclosure withholding, public pagination and evidence reconstruction. |
| tests/review-recovery-native.test.ts | Real v1-to-v2 migration/rollback; missing state fails closed; closed and killed-writer residual-WAL restore with fresh-process public readback, native denial and consumed-claim replay. |
| tests/review-findings-native.test.ts | SDK error projection, selection failure/navigation/recovery/context budget; mutation utility consumes filename/titles. |
| tests/session-mark-capture-native.test.ts | Profile N; ADR-014 F3a Store-side capture plumbing, default off and not activated. Real Store transactions over disposable SQLite files with synthetic marks supplied by the test: a start, matched finish, ordinary record, selection (including `create`, reselection and clear) and Plan save write their ledger/selection/Plan row and marks together; explicit versus implicit basis; the selection copy; a comparable, different focus mark and author fingerprint block an implicit selection before validation (scoped citations fail with the fixed remedy, nothing else blocks, an explicit `action_id` is never judged); an unmatched or invalid-pairing finish gets no mark; `ledger_hw`; older-writer focus writes remove the mark through the triggers; optional failures keep the record, mandatory failures roll everything back, and a failed savepoint cleanup rolls the write back with a fixed error that carries no cause. The same file covers the collaboration writers under rule 3.5: `ask`, `answer`, `bindRespondent`, `annotateAnswerHandoff`, `complete` and `reopen` (and `execute`) take the optional argument, the actor alone gets a direct author mark with the basis the call implies (a named Action or `work_ref` is explicit, an applied saved selection is implicit and judged, an answer takes its question's Action), only the closed list of `ref:` copies (`question_id`, `answer_id`) is written, each from the source record's author mark alone, and a system record gets no author mark. A source with no mark, an ID the annotation does not name, another format, a stale selection and a missing author fingerprint copy or apply as missing, never as a stand-in. A marked collaboration write uses the Store's one failure boundary and capture-eligibility check (`Store.failTransaction`, `Store.captured`), never a copy: an ended transaction keeps the original error, and an unconfirmed rollback after a mark failure retires the shared adapter and invalidates the witness (durable rollback, free lock, every sharer failing closed), exercised on all six writers; an adapter that cannot be retired ignores the marks, and an unmarked collaboration write keeps its original failure path. A ledger row whose `agent` is `system` has no actor (rule 3.5): on the collaboration writers and the Store's `startObservation` and `record` it gets no author mark, no basis and no judged or copied selection, is written as without marks, and cannot seed a copied author for a worker's answer; a system answer keeps only the copy from its question's genuine author. Also proves that without the optional argument the Store and the collaboration writers run no private-table statement and store the same rows as a Store without the objects, and that no production source supplies the argument (only the Store, collaboration and the qualification-only owner binding, which no source imports, reach the capture module). This file makes no native read and creates no key; the opt-in installation and the owner binding are in the two files below. |
| tests/session-mark-install-native.test.ts | Profile N; ADR-014 F3a opt-in installation of the private Session-mark objects by the Store constructor (`new Store(db, scope, refuse, { sessionMarks: "install" })`), qualification only and not reachable from an installed build (the plugin still calls the three-argument constructor). Real Stores over disposable SQLite files prove: default off creates nothing; the opt-in inspects the schema before it writes anything: an absent Store is created all or nothing, an intact one runs no private statement (no savepoint, no DDL, an unchanged `schema_version`), and a defective one (a missing or altered table or trigger, an extra object, a stored focus mark under a missing trigger) is left exactly as found with nothing created, repaired, dropped, deleted or purged; the key is created on request and shared across connections as copies; a non-retirable adapter, a mandatory failure with the transaction still open and a local DDL failure take a fixed tracking-off outcome. A constructor that fails inside the installation ends in the Store's shared rollback containment (`Store.failTransaction`), proved with a second connection that must take the write lock at once: a confirmed rollback gives the fixed no-cause error and keeps the adapter in service, an unconfirmed one (or an adapter that cannot report its transaction state) retires the adapter with the fixed unconfirmed error, a transaction SQLite already ended keeps its original error and issues no rollback, and the constructor without the opt-in keeps its own path. An unconfirmed key-transaction rollback retires the adapter the same way. A probe of the transaction state that fails while a savepoint (installation, mark group) or the key transaction is being undone is a cleanup failure: an I/O failure creating the focus-update trigger followed by one transient probe failure gives the fixed error, nothing on a fresh connection and no held lock, with or without a failing outer rollback; an open connection that lost classification support is revalidated; frozen 3f08da9 and c9ffcfa writers open across the install and their focus triggers fire, and older writers refuse the version-2 Store as they already did without marks. |
| tests/session-mark-owner-native.test.ts | Profile N; ADR-014 F3a owner binding (`src/session-mark-owner.ts`), qualification only: no source imports it, no host capability lists it, and it builds no Store. The real shared placement reader over the synthetic WAL fixture, for each host profile under the F2 evidence gate, supplies the event-time author mark for the real Store and collaboration writers. Proves: binding order (single binding, lifetime, explicit fingerprint-read qualification, reader, install, key) and one shared key row; the qualification is the caller's own explicit input for this host version and the engine the reader executes, and no host profile or capability is read or listed; a Store is bound once for its life, so a second binding is off with `already-bound` and loads nothing, before and after a close, an abort or a refusal, while a misuse `TypeError` does not use the binding up; every off reason creates no key, loads none and builds no capture; every write path stores marks whose fingerprints equal an independently computed HMAC; a replacement of the Session ID (new slug) blocks the inherited selection and a reselection works; a changed creation time, another Session's record, an unadmitted or absent Session and a latched or disposed reader are optional misses that never stop the record; one reader snapshot per capture and no cached state; close or abort zeroes the key; no slug, key or fingerprint reaches a log, an error, the owner's state or any Store byte outside the private tables; the written rows equal those of an untracked write. Needs the evidence gate; the static cases always run. |

| tests/session-lifetime-marks-backup-native.test.ts | Profile N; backup/restore compatibility of the not-yet-connected private Session-mark storage (ADR-014 F3a). Applies the real mark DDL, key creation and mark writer (`tests/helpers/session-marks-private-state.ts`) to disposable stopped Stores, and proves: the paired tool's backup, manifest and restore with no tables, tables only, key, marks, and marks whose key was lost (also a residual-WAL case); a restored key keeps marks comparable and a lost key makes them incomparable; a backup changed after its manifest is refused; the manual raw-row verifier prints only `TABLE <name> <count> private` and still fails on every key, mark or schema difference. Also proves the manual verifier's mandatory table subset matches the paired tool's: genuine version 1 and 2 Stores, written before (frozen 3f08da9, upgraded, or created by the current build) and after (frozen c9ffcfa, upgraded) the sender existed, verify when identical; asymmetric loss or gain of the sender table or its rows, a missing mandatory or review table, semantic material and version 3 still fail. Not evidence from a live Store, a connected capability or an online backup; needs python3 subprocesses. |
| tests/session-trace-native.test.ts | Registered read-only source timeline, dispatch/skill projections, direct child paging, export scope/permission and privacy guards; simulated host, not a live installed export. |
| tests/skill-native.test.ts | Bundled guide metadata/registration/disposal, user skill preservation, callback examples and guidance; reads production guide/docs. |
| tests/tool-help-native.test.ts | Search-visible manuals/examples, plan fields/hierarchy/dependencies, recovery and async write guidance. |
| tests/tool-search-codemode.test.ts | **S**: actual external search over real registered help/signatures/examples and independent-call failure behavior. |
| tests/fixtures/baseline-c9ffcfa/candidate-preservation.test.ts | Current Store/context startup/read twice against exact old rows, not old-writer characterization. |
| tests/fixtures/baseline-c9ffcfa/preservation.test.ts | Frozen writer characterization, source/raw hashes, hydrate/copy/restore, corrupt qualification falsification and rollback. Immutable input. |
| tests/question-host/get-rejection.test.ts | Component SDK get rejection AFTER committed answer: independent durability, no admission/input/wake/transfer; selected once by main CI through the question-host native-test glob. Not installed selective-ACL evidence. |
| tests/retrospective-source/source-model.test.ts | QA-B scripted-source continuation without a repeated phase marker, strict fresh-phase and phase-step bounds; provider-free component evidence, not a full retrospective. |

## Python tests (P)

| Exact path | Purpose and coverage boundary |
|---|---|
| tests/test_export.py | Export losslessness/destination/symlink guards using synthetic Git repositories/commits, not old project objects. |
| tests/test_installed_review_persistence.py | Stage 2 request-builder/source-reference guards; these unit checks are not installed-host evidence. |
| tests/test_installed_host_smoke.py | Harness noGit inventory/readiness/location/agent/env/redirect/read-only DB/failure report checks; not installed qualification. |
| tests/test_installed_questions.py | Harness applicability/request/admission/no-contact/running-session/frozen-corruption oracles; scoped append-only audit checkpoints, incremental decoded-event reuse and suffix reads, partial live reads, final completeness/observer health and diagnostic retention; package native-glob completeness and retired-file absence, not live qualification. |
| tests/test_installed_audit_consumers.py | Evaluator, routing and objective runner audit lifecycle/finalization controls using real audit files and reader/finalizer with substituted host/session I/O. Supporting harness tests, not installed-host qualification. |
| tests/test_native_evaluator_preflight.py | Provider-free original Session-export shape/parentage/project/privacy checks; 12 synthetic-failure/structural tests, no native evaluation. |

## Helpers and installed harness support

These rows are **support/fixture—not standalone** unless H/Q is specified.
They inherit consumer prerequisites/effects and execute transitively in those
consumers' CI profiles; they are not independent CI passes.

| Exact path | Consumer / purpose / effects |
|---|---|
| tests/helpers/legacy-delivery.ts | N native/historical-preservation consumers; synthetic old projection DDL/current-API history and raw snapshots, caller-owned disposable DB writes. Not an authentic old writer. |
| tests/helpers/registered-loom.ts | N retired-protocol/collaboration/questions/full-thread/review/skill/tool-help and S/get-rejection; real server registration with simulated host/temp config/state; restores environment/removes temp paths. |
| tests/installed_host_smoke.py | H entrypoint; PrivateHost/environment/require/inventory helpers imported by Q and both harness unit suites. |
| tests/installed_questions.py | Q entrypoint and oracle support imported by test_installed_questions.py; only external model substituted. |
| tests/installed_objectives.py | O installed-host acceptance entrypoint: real native edits, runtime checks and production objective SQLite continuity under a local scripted provider; no paid model and no independent reasoning qualification. |
| tests/question-host/coverage.json | Historical disposition/applicability observations read by test_installed_questions.py. Old observed counts/gaps are not current run results. |
| tests/question-host/server.ts | Q installs external plugin with exact SDK/private LOOM_QUESTION_FIXTURE; local scripted model/passive audit reads/writes private audit.ndjson/jobs.json. Owned-host disposal. Separately typechecked in main CI; N get-rejection does not start it. |
| tests/question-host/provider.mjs | Q server registers aisdk file URL; fails closed without native local provider hook, no network fallback; harness hashes source. |

## Historical inputs and generator

Preserve **every byte** in both frozen fixture directories, including README,
test, generator, config, producer and data/provenance files. These are synthetic
same-repository inputs, not captured user state. Tests execute authentic old
writers without Git-history dependencies; optional README Git provenance audits
are maintainer-only. Never regenerate expected old rows with current code.
All support rows below are **support/fixture—not standalone**, with disposable
consumer-owned DB mutations only, unless an explicit command is given.

| Exact path | Purpose / consumer / command status |
|---|---|
| tests/fixtures/baseline-c9ffcfa/README.md | Immutable provenance/scenario/command documentation for baseline consumers; no execution/CI of its own. |
| tests/fixtures/baseline-c9ffcfa/generate.ts | `bun tests/fixtures/baseline-c9ffcfa/generate.ts /ABS/NEW_DIRECTORY`; locked Bun, no Git/host/network. New-only 0700 directory; snapshot/ids/manifest at 0600, variable IDs/times, JSON stdout. Main CI and manual; never overwrite accepted inputs. |
| tests/fixtures/baseline-c9ffcfa/oracle.ts | Frozen snapshot/hydrate/populate/SHA helper using old Store/workReference; generator, both baseline tests, historical-preservation/full-history/full-thread native consumers. Snapshot reads, hydrate/populate mutate disposable DB. |
| tests/fixtures/baseline-c9ffcfa/ids.json | Frozen outputs/associations; baseline tests, retired-protocol Node, historical-preservation native and Q. |
| tests/fixtures/baseline-c9ffcfa/manifest.json | Source/blob/SHA/schema/raw-row provenance; frozen preservation test and Q restore/verification. |
| tests/fixtures/baseline-c9ffcfa/snapshot.json | Exact schema/rows/text including retired projections; baseline tests, retired-protocol Node, full-history/historical-preservation native, Q and Python corruption oracle. |
| tests/fixtures/baseline-c9ffcfa/producer/collaboration.ts | Old contract/API writer imported by frozen Store/oracle. N/generator/backup closure, disposable DB only. |
| tests/fixtures/baseline-c9ffcfa/producer/context.ts | Old context qualification imported by preservation test; frozen model/Store closure. |
| tests/fixtures/baseline-c9ffcfa/producer/model.ts | Old types/canonical/work identity imported by frozen modules. |
| tests/fixtures/baseline-c9ffcfa/producer/primary-sender.ts | Old delivery-state persistence used by Store/populate; its native PrimarySender is not instantiated by generation. Not a current capability. |
| tests/fixtures/baseline-c9ffcfa/producer/store.ts | Old writer used by oracle, preservation and backup tests on disposable DBs. |
| tests/fixtures/baseline-c9ffcfa/tsconfig.json | `./node_modules/.bin/tsc -p tests/fixtures/baseline-c9ffcfa/tsconfig.json`; locked compiler, noEmit inherited root; manual/non-CI explicit command, separate from N execution. |
| tests/fixtures/historical-3f08da9/README.md | Frozen provenance documentation; historical consumer filename resolved by map below, not rewritten. No standalone/CI invocation. |
| tests/fixtures/historical-3f08da9/provenance.json | Exact source/blob/SHA list verified by historical-preservation-native before old imports. |
| tests/fixtures/historical-3f08da9/collaboration.ts | Older pre-delivery API imported by old Store and historical-preservation-native workReference. |
| tests/fixtures/historical-3f08da9/model.ts | Older model primitives imported by old writer closure. |
| tests/fixtures/historical-3f08da9/store.ts | Hash-checked authentic old writer dynamically imported by historical-preservation-native before current Store; N CI, disposable DB. |

## Utilities

All commands run at repository root with locked dependencies as applicable.
Measurements use synthetic **in-memory** databases, never user DB arguments.

| Exact path | Direct command / prerequisites | Output, side effects and membership |
|---|---|---|
| tools/check-review-regressions.py | `python3 tools/check-review-regressions.py --report-directory /ABS/OUTPUT`; Python, Node/Bun, locked tsc/deps | Copies source/tests/examples/tools/configs into temporary workspaces, symlinks existing node_modules. Baseline/three mutants/two reverse controls; per-case compile/test logs and report.json even on failure. Mutates copies only. Main CI; not exhaustive mutation score/independent review. |
| tools/export_legacy_config.py | `python3 tools/export_legacy_config.py /ABS/NEW_OUTSIDE_DIRECTORY [--ref REF] [--repository REPO]`; Python/Git and locally available old ref (default c16e2c793b8faa8d21cf2ca9833606676e461e79) | New outside-checkout directory; archived agents/skills/themes/profiles/ocw content/modes + LOOM-EXPORT.txt, guards unsafe/existing destinations. Never auto-installs prompts. Manual/non-CI entrypoint, synthetic function tests in P. Old scripts/ocw names are archive inputs, not current runnable paths. See [migration](migration.md). |
| tools/native_evaluator_preflight.py | `python3 tools/native_evaluator_preflight.py --parent-export /PRIVATE/PARENT.json --child-export /PRIVATE/CHILD.json --report /PRIVATE/NEW.json`; Python stdlib, authorized sanitized OpenCode exports | Read-only, bounded 16 MiB/source; rejects malformed, nonregular/symlink, unrelated, duplicate or cross-project exports; writes a new mode-0600 hash/identity-only report. No model requests, no host installation, no source authenticity or Evaluator verdict. See [native Evaluator qualification](native-evaluator-audit-qualification.md). |
| tools/measure-processing.mjs | First core compile (C), then `node tools/measure-processing.mjs`; Node SQLite | Synthetic fixture, warm timing/runtime/serialization counters JSON stdout; restores process-local JSON.stringify instrumentation. Manual/non-CI, no timing gate/allocation proof. See [processing limits](../architecture/spec/ars-008-processing-limits.md). |
| tools/measure-retrieval.mjs | First core compile, then `node tools/measure-retrieval.mjs [PATH_TO_COMPILED_STORE_JS]`; compatible Store API required for optional module | In-memory 1k/10k/50k noise, plans/body-transfer/warm timing JSON stdout. No baseline checkout/compile automation. Manual/non-CI, no timing gate. See [retrieval limits](../architecture/spec/ars-009-retrieval-limits.md). |
| tools/probe-config-decoding.ts | `bun tools/probe-config-decoding.ts` or `bun tools/probe-config-decoding.ts --case NAME`; NAME: plain, role_alias, fan_out, cycle, depth_100; locked YAML/schema deps | Aggregate spawns five bounded children with timeout/maxBuffer. JSON graph/RSS/schema samples, no disk fixture generation. Main CI/manual; native decoder examples, not production bounded-decoder allocation guarantee. |

## Workflows: exact triggers and visible check identities

All 11 workflows use Ubuntu, `contents: read` and checkout without persisted
credentials. Dependencies use the Bun version file and frozen install; workflows
that set up Node pin its major to 22. PR branch filters below mean the **base**
branch. Triggers, path filters, workflow names and job IDs are preserved by this
consolidation. Only the browser workflow also supports manual dispatch; only
main CI runs on pushes to `main`.

Each workflow cancels an older run for the same pull request when a newer run
starts. The concurrency group includes the workflow and event, and uses the PR
number only for PRs. Pushes and manual runs use their unique run ID and do not
cancel one another. This limits obsolete work without skipping a check on the
current candidate.

| Exact workflow path | Events and visible identity | Work and retained outputs |
| --- | --- | --- |
| `.github/workflows/ci.yml` | All PRs; push to `main`. **Loom plugin CI** / `test`, 15m. | Root and external-fixture typechecks; C/N/S/P; frozen dependency guards; production build; baseline generation; decoding probe; review mutation controls. Retains countercheck reports. |
| `.github/workflows/installed-host.yml` | PRs to `main`. **Installed OpenCode boot and trust regression** / `installed-host`, 10m. | Exact packed candidate and SDK/CLI 2.4.2/2.5.1 boot/trust probes; separate CLI 2.2.6 for the version-bound recovery scanner. Uploads bounded boot, trust and recovery summaries; raw reports stay runner-local. |
| `.github/workflows/installed-questions.yml` | PRs to `main`. **Installed question production-path qualification** / `questions`, 15m. | Packed candidate on CLI 2.5.1: native review, audit-loss controls, Evaluator observer, Stage 2 persistence, objectives, questions/duplicate-input control, structured choices and two source-only QA-B controls. Uploads bounded summaries, including QA-B workflow verification and audit-loss failure categories; raw audits, reports and probe streams stay runner-local. |
| `.github/workflows/installed-learning-stage3.yml` | All PRs. **Installed Stage 3 and Stage 4 learning mechanics** / `stage3`, 30m. | Exact PR head, packed candidate and CLI 2.5.1: automatic Stage 3 publication/recovery, Stage 4 preparation, legacy restricted execution, retrospective execution and S5 interpretation publication/readback with a local scripted provider. Uploads bounded summaries; raw reports and probe streams stay runner-local. |
| `.github/workflows/installed-historical-evidence.yml` | All PRs. **Installed historical engineering evidence** / `historical-evidence`, 20m. | Exact PR head, packed candidate and CLI 2.5.1: synthetic historical-reader and journey controls, plus T06, T07 and T07.1 actual GitHub-owner reads using scoped `GH_TOKEN`. Uploads bounded summaries for T04, T05, synthetic historical evidence and the three owner journeys; raw reports, audits and probe streams stay runner-local. |
| `.github/workflows/installed-model-routing-v214.yml` | All PRs. **Installed OpenCode 2.5.1 unqualified routing guard** / `routing`, 15m. | Packed candidate on CLI 2.5.1; native-request negative and routing-disabled controls. Uploads a bounded routing report; raw probe output stays runner-local. The filename is historical, not the host version. |
| `.github/workflows/installed-model-routing-acceptance-v214.yml` | All PRs. **Installed V2 routing acceptance (local providers)** / `installed-routing`, 25m. | Packed candidate on CLI 2.5.1; controlled-provider continuation/restart, optional replay/group failure and request-local selection. Uploads bounded acceptance outcomes; raw reports stay runner-local. Broad unit suites run once in main CI. |
| `.github/workflows/engineering-history-browser.yml` | All PRs; `workflow_dispatch`. **Engineering history browser qualification** / `chromium`, 15m. | Exact PR head or dispatch SHA; generated registered-tool views; pinned Playwright/axe and Chromium keyboard/layout/accessibility/inertness checks. Uploads bounded summaries; generated views, screenshots and raw reports stay runner-local. |
| `.github/workflows/github-cli-originals.yml` | PRs changing `src/external-originals.ts`, `tests/external-originals-native.test.ts` or this workflow. **GitHub CLI original-byte compatibility** / `actual-cli`, 8m per matrix job. | Separately installed real `gh` 2.46.0, 2.87.3 and 2.106.0 through the resolver against a controlled loopback source. Real-CLI test is mandatory in this job; no uploaded artifact. |
| `.github/workflows/installed-instruction-variants.yml` | PRs to `main` changing this workflow, the installed variants harness/oracle test, `tests/variant-host/**` or `docs/architecture/qualification/session-instruction-qualification.md`. **Installed OpenCode Session-variant qualification** / `session-variants`, 12m. | Packed candidate and CLI 2.5.1; three isolated native-host runs. Uploads bounded iteration summaries; raw reports stay runner-local. Shared typechecks and Python oracle tests run in main CI. |
| `.github/workflows/learning-workspace.yml` | PRs changing this workflow only. **Learning qualification workspace** / `workspace`, 12m. | Packages source archives/Git bundle, locked dependencies, Bun and separately installed CLI 2.5.1/Code Mode 2.0.29 with checksums. Retains two qualification-workspace artifacts; this is packaging, not a qualification pass. |

Artifact retention is seven days. Qualification jobs upload diagnostics with
`always()`; the workspace packaging job uploads only after successful packaging.
Most PR jobs use GitHub's default merge checkout. Learning, historical and browser
qualification explicitly select the reviewed PR head; do not erase that
candidate distinction when sharing setup. Exact top-level CLI pins do not imply
a locked transitive installation graph. Workflow source remains authoritative.

### Shared checks and consolidation boundaries

Main CI owns the root typecheck, complete core/native/Python suites and one
combined external provider/audit fixture typecheck:

```sh
./node_modules/.bin/tsc --noEmit --ignoreConfig --target ES2022 --module NodeNext \
  --moduleResolution NodeNext --strict --skipLibCheck --types bun,node \
  tests/question-host/server.ts tests/question-host/get-rejection.test.ts \
  tests/retrospective-host/audit.ts tests/host-trust/server.ts \
  tests/evaluator-execution-host/*.ts tests/request-local-host/server.ts \
  tests/retrospective-source/server.ts tests/variant-host/server.ts
```

The browser workflow retains its distinct generator/reader fixture typecheck.
The questions workflow no longer repeats `get-rejection.test.ts`: the native
aggregate already selects it. Routing no longer repeats root typecheck, C/N/P or
the standalone routing oracle; `test_routing_acceptance_oracle.py` invokes its
mutation controls through P. Variants likewise uses the central typecheck/P
coverage. Default aggregate membership is unchanged.

Keep tests at the boundary they actually establish. Component oracle tests check
whether corrupt receipts are rejected; installed tests establish that the real
host produces and consumes the required receipts. The Stage 3 installed scenario
still authors 501 objectives through native tools, kills an actual host during a
partial checkpoint, resumes the frozen batch and checks later-source separation.
Historical qualification still traverses 261 direct children, preserves exact
source membership and exercises native authorization/restart behavior. Browser
interaction and genuine model reasoning remain separate qualification levels.

Shared installed audit readers cache decoded complete records and expose event
counts/suffix reads to avoid reparsing or copying every older event at each
checkpoint. Every managed observation still validates the complete previously
observed raw byte prefix. Missing/truncated/rewritten evidence, malformed complete
records, final incomplete tails and observer failures remain failures. Complete
raw audits are retained, and returned event data cannot mutate the cached oracle.
This is a harness optimization, not a reduction in host cases or evidence.

The production build remains
`bun build server.ts --target=bun --external @opencode/plugin --outfile /ABS/OUTPUT/loom-server.js`.
It builds the real production graph. No fresh installed qualification is implied
by this inventory. Preserve check identities when reorganizing workflows.

### Measured baseline for the CI consolidation

On 27 November 2026, eight successful workflows at PR #259 head
`6be17ff6d7a4059ab5e55232183e236c66123762` provided this common baseline.
Durations are GitHub job start-to-completion times; each queued for three
seconds. These are historical measurements, not a speedup claim for this change.

| Workflow | Job duration | Relevant cost | Source run |
| --- | --- | --- | --- |
| Historical evidence | 13m 20s | Installed historical script: 12m 41s | [46011756738](https://github.com/bateau84/loom/actions/runs/46011756738) |
| Stage 3/4 learning | 12m 37s | Installed Stage 3 script: 10m 10s | [46011756881](https://github.com/bateau84/loom/actions/runs/46011756881) |
| Routing acceptance | 4m 45s | Unit/typecheck controls: 3m 21s | [46011756776](https://github.com/bateau84/loom/actions/runs/46011756776) |
| Main plugin CI | 3m 54s | Native aggregate: 3m 11s | [46011756814](https://github.com/bateau84/loom/actions/runs/46011756814) |
| History browser | 2m 37s | Browser installation and qualification | [46011756802](https://github.com/bateau84/loom/actions/runs/46011756802) |
| Questions | 2m 33s | Multiple installed host scenarios | [46011756805](https://github.com/bateau84/loom/actions/runs/46011756805) |
| Boot/trust | 1m | Installation and installed probes | [46011756945](https://github.com/bateau84/loom/actions/runs/46011756945) |
| Routing guard | 42s | Installation and negative controls | [46011756987](https://github.com/bateau84/loom/actions/runs/46011756987) |

That PR's learning run also included retrospective execution (37s), alongside
preparation (49s) and legacy execution (21s). Candidate packaging and host
installation cost only 20–21s in each slow job. Combining those jobs serially
would worsen the critical path; keep their independent installed checks parallel.

The [historical artifact](https://github.com/bateau84/loom/actions/runs/46011756738/artifacts/15205086039)
contained 554,433,047 raw audit bytes and 8,326 events. Its 112 retrievals recorded
4.429s total native tool time versus 309.780s driver time; median driver time grew
from 0.797s for the first 20 reads to 6.799s for the last 12. Driver time includes
the native/provider cycle and omits some surrounding audit reads, so it is not a
parser-only benchmark. The [Stage 3 artifact](https://github.com/bateau84/loom/actions/runs/46011756881/artifacts/15204985739)
contained 782,787,309 raw audit bytes and 5,812 events. Repeated context/provider
records account for about 98% of both files. These observations identify audit
processing as a justified optimization target; comparable candidate runs are
needed to quantify the actual end-to-end improvement. Artifacts have finite
retention; the run links and recorded measurements identify their provenance.

A bounded local replay used the exact historical audit above with append
checkpoints of 2,000, 5,000 and 8,326 events. Each checkpoint performed a
validated count and suffix read twice. The original reader at `6ab8c37` took
46.817s wall / 46.663s CPU; the cached reader took 31.888s wall / 31.784s CPU.
Every selected receipt digest matched. This workload deliberately copies large
suffixes and is not an end-to-end installed-host benchmark. Keep hosted job
measurements separate from this 32% reduction in local replay time.

## Runner and example supports

These are support/fixture—not standalone tests; their commands/effects are above.

| Exact path | Consumer and purpose |
|---|---|
| package.json | Aggregate scripts/discovery, pins/engines/package files; CI and local runner. |
| bun.lock | Frozen dependency resolution; install and CI diff guards, no test invocation itself. |
| .bun-version | Bun1.4.2 setup-bun/local selection; package-entry and Q read as data. |
| tsconfig.core.json | C/measurement compilation to ignored .test-build; follows src imports. |
| tsconfig.json | Strict root noEmit (server/src/root tests), inherited fixture config. Inert historical sender-host glob is not test execution; external provider/audit fixtures have the explicit main-CI typecheck below. |
| .gitignore | Generated/dependency/local-config/SQLite/Python-cache exclusions, no execution. |
| examples/loom.yaml | Published parser/config fixture consumed by native and config-parser-native, not executable or an install action. |

## Filename map and maintenance check

The historical filename cleanup preserved case coverage and visible workflow identities.
The historical README's old consumer reference intentionally remains immutable.
External branch protection or filename-based integrations were not audited;
unchanged check names do not prove external filename consumers absent.

| Former path | Current path / disposition |
|---|---|
| tests/config-parser-boundaries.test.mjs | All five cases in tests/config-parser.test.mjs; redundant entry file removed. Shared error helper additionally checks error code. |
| tests/assignment-delivery.test.mjs | tests/retired-protocol.test.mjs |
| tests/primary-sender-concurrency.test.mjs | Complete worker case in tests/retired-protocol.test.mjs; redundant entry file removed. |
| tests/assignment-delivery-native.test.ts | tests/retired-protocol-native.test.ts |
| tests/primary-sender-native.test.ts | tests/historical-preservation-native.test.ts |
| .github/workflows/handback-experiment.yml | .github/workflows/installed-questions.yml; contents were identical at the historical rename, before later workflow changes. |

For a lightweight documentation audit, compare the first-column path set in the
inventory tables (excluding this historical filename map) against **existing**
`git ls-files --cached --others --exclude-standard tests tools .github/workflows`
paths, plus the seven runner supports. Filter removed index paths with filesystem
existence checks and include untracked additions. Compare sorted sets, not just
test globs; no permanent counting framework is necessary. Existing Python native
discovery assertions separately protect execution membership, not documentation
or installed-host qualification.
