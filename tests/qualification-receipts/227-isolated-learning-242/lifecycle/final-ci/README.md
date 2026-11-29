# Final published-head lifecycle verification

**PASS: all eight applicable workflows completed successfully for PR #263 head
`5a0a4017d3e32395431b2674130698cf5be3e1a7`.** The targeted follow-up review
found no remaining blocker in the MAJOR-04/05 correction paths.

This evidence is kept on `evidence/263-lifecycle-qualification` so retaining the
completed results does not change the tested PR candidate. The source tree of the
candidate is `54835b8b011b6e2ed3035fa26decaa004b87d23e`. Main CI checked synthetic
merge `69b66f1bfb5b53cb7708092a91bc7f51b71afae6`, whose tree is identical.
The installed-learning jobs checked the candidate directly.

## Results

| Workflow | Exact-head result |
| --- | --- |
| [Loom plugin CI](https://github.com/bateau84/loom/actions/runs/46268576129) | PASS |
| [Installed Stage 3 / Stage 4 and Session learning](https://github.com/bateau84/loom/actions/runs/46268576153) | PASS |
| [Chromium navigation](https://github.com/bateau84/loom/actions/runs/46268576161) | PASS |
| [Installed historical evidence](https://github.com/bateau84/loom/actions/runs/46268576114) | PASS |
| [Boot and trust](https://github.com/bateau84/loom/actions/runs/46268576109) | PASS |
| [V2 routing acceptance](https://github.com/bateau84/loom/actions/runs/46268576185) | PASS |
| [Unqualified routing guard](https://github.com/bateau84/loom/actions/runs/46268576143) | PASS |
| [Question production path](https://github.com/bateau84/loom/actions/runs/46268576120) | PASS |

Main CI logs establish both configured typechecks, **438 core tests**, **1,338 native
tests / 28,760 assertions**, **397 Python tests**, 11 real Code Mode checks,
the production build, portable prerequisite generation, and all three review mutants
and two reverse-fix controls. The MAJOR-04/05 regressions appear as executed passing
tests in those logs.

Installed learning records **96 passing check statuses**: ordinary Session increments
5, conservative raw-child purpose control 5, combined isolation 15, Stage 3 11,
Stage 4 12, restricted execution 12, retrospective execution 21, and S5 15.
The raw-child report intentionally retains overall `UNQUALIFIED`; those five
passing checks establish conservative exclusion of unknown purpose, not generic
child qualification. Stage 3/4 continue to mark genuine Evaluator reasoning unproven.

The [combined installed artifact](https://github.com/bateau84/loom/actions/runs/46268576153/artifacts/15313356411)
belongs to this candidate. This follow-up checked job metadata and raw logs; it did
not independently audit the bytes of the uploaded artifact ZIPs. The prior
[local installed evidence audit](../major45-evidence-final/audit.md) retains its
own source identity and must not be relabeled as an audit of these CI ZIPs.

Chromium logs report 28 engineering-history fixtures / 352 checks and a passing
13-fixture Session retrospective report. Historical native evidence passes 23/23
checks at the candidate. The other four workflow conclusions were verified from
GitHub metadata; their logs were not independently audited in this pass.

## Targeted follow-up

[Targeted re-review](targeted-rereview.md) records the source traces, actual fresh
local tests and remaining limits. Three disjoint focused invocations passed
**40 tests / 589 assertions** at the exact candidate. These are subsets of the CI
suite and are not added to its totals. The separate continuation reviewer authored
no source changes and inspected the actual persistence, source authority and
historical interpretation paths. This was an informed re-review, not a cold
acceptance review or an exhaustive assessment of the whole PR.

The earlier failed witnesses, correction reports and installed package audit remain
in the [lifecycle evidence guide](../README.md). The [pre-update publication
snapshot](publication-before.json) preserves the PR and issue status text observed
before refreshing the completed verification.

## Boundaries

The two attached findings are resolved for the supported owned-dispatch and isolated
learning routes. Ordinary Sessions still require no Action, Plan or registered
objective. Successful page retirement preserves immutable reports, source references,
cursor identities and retained-source grants.

The 64-entry capacity remains a bound on one selected scope, necessary ancestors and
genuinely unresolved current relationships. An oldest interpretation needing more than
64 indispensable scopes blocks visibly while preserving its evidence. The fixes remove
the 65th lifetime dispatch failure; they do not establish unbounded interpretation.

Continuation recovery is qualified for stopped byte-for-byte database copies.
Logical dump/reinsert, VACUUM and row-rewriting migrations are outside that contract.
Generic/off-route purpose inference remains unqualified.

Production inference remains disconnected. Genuine Evaluator reasoning, protected
production source transfer, complete historical access, provider/account authority
and human acceptance remain open under [#227](https://github.com/bateau84/loom/issues/227).
This evidence does not authorize merge or production activation.
