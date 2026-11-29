---
type: Qualification Report
title: "Independent S5 authorization scaling correction review"
description: "Independent review of the final S5 grant-batching correction, exact resource accounting and preserved authorization boundaries."
tags: [loom, learning, authorization, performance, qualification]
timestamp: 2026-11-29T00:00:00Z
---

# Independent follow-up assessment — registered S5 authorization scaling

## Verdict and reviewed identity

**PASS for the narrow implementation correction at `654b74a2839fb7725234952bdaee7c42dc08fba7`. No unresolved CRITICAL or MAJOR source finding was found in this follow-up scope.** The correction removes duplicate exact-member permission work while preserving authorization before inherited report hydration, every complete union recheck, current source/scope checks, cancellation, and final authorization of the exact returned bytes.

This addendum preserves rather than replaces `isolated-learning-263-completion-review.md`. That assessment independently closed AUTH-01/AUTH-02 on `6df0eb2b891803a9d365b184ca6d87e43a1055f4`, with published equivalent implementation through `0099303365500baa4dd4275dd18b5796b778dc4f`. The follow-up was triggered by three registered scaling failures in main CI at `0099303`; the earlier focused implementation assessment did not run that scaling suite or claim final CI acceptance.

Reviewed correction parent: `0099303365500baa4dd4275dd18b5796b778dc4f`. Reviewed commit: `654b74a2839fb7725234952bdaee7c42dc08fba7`. Root reports published equivalent commit `63943bb6ec89a64fd3b409717397deca9d3a6149`; the independently checked local tree is `54bcc7e74771e4be678a852560323b2e8875a1c1`, matching root's published-tree identity. Final published-head CI and installed acceptance remain separate gates owned by root and the evidence auditor.

The reviewer changed no repository source or tests, made no commits, and performed no publication. The earlier defect witness was retained byte-for-byte. A bounded parallel reviewer inspected the actual source diff and authorization ordering without running tests or editing files; its source verdict agreed with this assessment. This follow-up knew the prior findings and proposed correction and is not a blind rediscovery.

## Regression and correction

CI observed cumulative permission-resource visits of **3907 > 3212**, **7807 > 6332**, and **4087 > 3288** in the three tests in `tests/evaluator-interpretations-scaling-native.test.ts`. The first AUTH-01 correction granted each population's exact-member resources, then immediately granted those same resources again within the complete inherited union. The service's pre-original, post-original, and final response decisions added three further complete passes. Work remained linear, but the extra member pass violated the established per-member budget.

The correction is limited to `src/plugin.ts:1574–1619`. The population collector has an internal `deferMembers` parameter, used only by the sequential union callback. In that mode it adds exact-member resources to `evidenceResources`; it does not mark them granted. The union callback then awaits one complete native decision after collecting every current and inherited population. Direct individual population admission still grants members immediately. There is no new grant cache, union reuse, omitted phase, cross-invocation state, or change to source selection.

### Authorization ordering remains intact

- **Before a manifest:** `plugin.ts:1581` still calls `populationRead`. Its population, file, and contributor gates at `948–966` precede manifest hydration. Member-resource collection therefore operates on an already authorized manifest.
- **Before a protected report:** `plugin.ts:1617–1619` consumes every supplied inherited population and awaits the complete union. Successful grant observations are recorded only after native success and cancellation checks at `652–660`. `evaluator-interpretations.ts:94–121` then checks cancellation, current population metadata, and the complete report/dependency fingerprint before `records()` calls the structural report reader at `104–110`.
- **Before and after originals:** `evaluator-interpretations.ts:52–93` retains both complete union checks around original-owner resolution. These checks also remain for frozen-gap populations that resolve no available original. Current report identity/fingerprint checks remain in `currentRecords`.
- **Before return:** `plugin.ts:1630–1633` rechecks the captured source scope and selected population hashes. Final source-location and purpose checks precede the complete native resource union bound to the SHA-256 of the actual serialized response at `2168–2184`. That final native decision remains the last awaited operation before returning the content.

The existing invocation-local `selected` map can contain collected populations before the union grant finishes, but it is not authority: the sequential union callback does not return until the complete decision succeeds. Failure exits the read. No report/source consumer can proceed through that incomplete callback.

### Why the list overhead bound changed

Deferring only member grants restores the original **12 resource visits per member** coefficient. It also makes the old list overhead formula visibly incomplete: `4U + 2P`, where `U` is the complete resource-union size and `P` the number of populations, does not count all mandatory manifest-admission resources.

For the registered fixture, the derived bound is **`4U + 3P + 9`**:

| Required work | Resource visits |
| --- | ---: |
| Complete union before reports, before originals, after originals, and at exact-response return | `4U` |
| Population discovery, inspection, and disclosure before each manifest | `3P` |
| Five distinct shared contributor resources | `5` |
| Store-file pair during population admission | `2` |
| Initial file pair | `2` |

For ten populations, `U = 817`: `4 × 817 + 30 + 9 = 3307`. The previous `3288` bound undercounted required admission by 19 visits. `tests/evaluator-interpretations-scaling-native.test.ts:201–207` now states this derivation explicitly. The per-member coefficient, permission-call limits, 2.2-times growth checks, complete final-union equality, exact response-hash assertion, and denial controls remain unchanged. This is a correction to fixed metadata accounting, not permission to repeat member work. The strengthened registered test additionally requires each exact-member resource to appear only once before the first report hydration.

## Independently executed verification

Bun version: `1.4.2` at `/tmp/loom-263-review-tools/node_modules/.bin/bun`. The focused run used the stable source in `/workspace/scratch/572b2285fa71/loom-s5-scaling`, subsequently committed unchanged as `654b74a`; source and test hashes were checked after commit.

```sh
LOOM_S5_REGISTERED_METRICS=/workspace/scratch/572b2285fa71/qualification/s5-scaling-review/registered-metrics.jsonl \
/tmp/loom-263-review-tools/node_modules/.bin/bun test \
  tests/evaluator-interpretations-scaling-native.test.ts \
  tests/evaluator-interpretations-public-native.test.ts \
  --test-name-pattern 'registered readers exhaust|large registered continuations|registered report lists|registered S5 inherited|final serialized-response|caller cancellation'
```

**Observed: 8 pass, 0 fail, 7 filtered, 1933 assertions.** The run includes all three scaling cases, all three inherited contributor/population/exact-original denial cases, final HTML/Markdown response denial, and caller cancellation racing a source/final-grant exception.

| Registered read | Members | Permission calls | Cumulative resource visits | Exact final union |
| --- | ---: | ---: | ---: | ---: |
| One-population overview | 257 | 9 | 3136 | 781 |
| One-population overview | 517 | 9 | 6256 | 1561 |
| Ten-population list | 260 | 27 | 3307 | 817 |
| Twenty-population list | 520 | 47 | 6577 | 1627 |

All 14 source-continuation pages in the 517-member case also used 9 permission calls and 6256 visits each. Final resource-set equality and exact serialized-response hashes passed. The continuation tests retained denial of uncited sources, frozen-gap sources, final responses, source-location changes, and removed originals. The strengthened inherited tests at `tests/evaluator-interpretations-public-native.test.ts:253–325` observed one complete exact-member grant before first report hydration and denied an earlier member revoked while a later population was being collected, with zero report-reader calls under denial.

These measurements use a zero-delay simulated native permission owner and production registered callbacks. They establish resource/call accounting and the tested boundaries, not production-native latency, allocator peaks, or an atomic transfer guarantee. The complete log and raw metrics are retained at:

- `/workspace/scratch/572b2285fa71/qualification/s5-scaling-review/targeted-tests.log`
- `/workspace/scratch/572b2285fa71/qualification/s5-scaling-review/registered-metrics.jsonl`

### Original authorization witnesses remain closed

After root applied `654b74a` to `/workspace/scratch/572b2285fa71/loom`, the reviewer reran the unchanged absolute-import witness:

```sh
/tmp/loom-263-review-tools/node_modules/.bin/bun test /workspace/scratch/572b2285fa71/review-authorization-probe.test.ts
```

Both event lists again contained only `["protected-grant-denied"]`. Neither protected population hydration nor protected derived-body hydration was observed. The command reported **0 pass, 2 fail, 5 assertions**, because the preserved tests intentionally assert the original defects' presence. Their failures are expected nonreproduction of the defects, not product regression failures. The original witness SHA-256 remains `bbe0b36ea937b493f5f77d4023c9c7c6da815e84571a3f4f93ef022eeefa996c`. Its complete output is retained in `qualification/s5-scaling-review/original-witnesses.log` under the scratch root.

No broad suite, typecheck, or installed journey was executed by this reviewer in this follow-up. The coder separately reported the complete affected suites and typecheck; those results are not counted as independently executed here. The earlier MAJOR-01/02 preservation, supported-route MAJOR-03 qualification, restored-helper admission limit, AUTH-02 correction, and disconnected production inference remain as documented in the original assessment. This patch does not alter those owners or expand those claims.

## Skills used

- aos-reviewer
- code-analysis
- software-engineering — Reviewer Assessment (`ASSESSMENT.md`)
