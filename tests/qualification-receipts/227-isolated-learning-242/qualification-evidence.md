# PR #263 completion qualification receipts

Qualified implementation: `c2be56683027bec8985a1e4b8017768779febf7e`, Git tree
`b089276d4a460175cc030b2cadfb4135e65edfcf`, on main
`6261526830891e03d7ef651eb0f2e4f97fed0eb0`.

Final workflow outcome: **PASS: all eight applicable workflows, each on attempt 1.**

This evidence checkpoint adds only retained receipts and their inspection guide.
The reviewed PR head remains the implementation identity above. GitHub's synthetic
merge `727d894c4ae6bd1b02772a2457c99f3e5ba24b26` has the same Git tree; its use in
main CI and some compatibility jobs does not change the source under test.

## Inspection map

| Directory | Meaning |
| --- | --- |
| `ci-c2be566/` | Current-head workflow metadata, complete original combined/purpose/incremental artifact ZIPs, installed audit, completed job logs, browser reports and fixture manifests. |
| `ci-0099303/` | The preceding observed qualification: seven workflows passed; three native S5 resource-budget tests failed. Complete installed evidence and the failed main job log remain retained. This is not a passing final-head substitute. |
| `s5-scaling-correction/` | Implementation and independent correction tests and raw measurements, including unchanged original defect witnesses. |
| `completion/` | Earlier completion audit, original authorization witnesses, exact pre-update PR/issue text and local installed evidence. |
| `retained/` | Prior architecture/implementation qualification attempts and original failure evidence. |

Each receipt manifest records byte lengths and SHA-256 hashes. Gzip entries also
record uncompressed identities. ZIP entries retain the exact downloaded GitHub
artifact bytes and separately inventory the enclosed files. Browser reports and
fixture manifests are retained here; the browser ZIP's screenshots and complete
accessibility trees remain in the linked GitHub artifact.

## Current-head qualification

| Workflow | Verified result |
| --- | --- |
| [Loom plugin CI](https://github.com/bateau84/loom/actions/runs/46208291107) | PASS: both typechecks; 438 core tests; 1,318 native tests / 28,235 assertions; 397 Python tests; 11 real Code Mode search checks; production build, portable prerequisite and all three review mutants / two reverse-fix controls. |
| [Installed learning, execution and S5](https://github.com/bateau84/loom/actions/runs/46208291110) | PASS: all 96 checks — incremental 5, purpose 5, combined isolation 15, Stage 3 11, Stage 4 12, restricted execution 12, retrospective 21, S5 15 — on the actual packed plugin and unmodified OpenCode 2.4.2. |
| [Actual Chromium navigation](https://github.com/bateau84/loom/actions/runs/46208291139) | PASS: 28 history scenes / 352 checks; 13 Session-learning fixtures / 60 checks, including actual keyboard navigation, selected originals, accessibility, reflow and inertness. |
| [Installed historical evidence](https://github.com/bateau84/loom/actions/runs/46208291224) | PASS: all 23 checks, including complete direct-child traversal, frozen populations, exact originals, current denials and restart. |
| [Boot and trust regression](https://github.com/bateau84/loom/actions/runs/46208291164) | PASS. |
| [V2 routing acceptance](https://github.com/bateau84/loom/actions/runs/46208291128) | PASS. |
| [Unqualified routing refusal](https://github.com/bateau84/loom/actions/runs/46208291160) | PASS. |
| [Question production path and recovery](https://github.com/bateau84/loom/actions/runs/46208291129) | PASS. |

The actual packed plugin and unmodified OpenCode 2.4.2 passed the combined journey
in [artifact 15288538446](https://github.com/bateau84/loom/actions/runs/46208291110/artifacts/15288538446):
15/15 checks, with all 25 selected originals across four contributing Sessions and
327,205 bytes delivered to the isolated learning execution. The raw audit checks
owned children, concurrent and reused dispatches, a grandchild, same-agent
standalone learning, helper failures and resource attribution, no automatic
engineering-conversation inputs, selected-source revocation and restoration,
later unrelated denied participation, cancellation and late-output fencing,
restart, lost acknowledgement, paired restore, and S5 publication/readback.

The [incremental artifact](https://github.com/bateau84/loom/actions/runs/46208291110/artifacts/15288199741)
passes 5/5; the [purpose negative control](https://github.com/bateau84/loom/actions/runs/46208291110/artifacts/15288960153)
passes 5/5 mechanics while correctly retaining generic-purpose capability
`UNQUALIFIED`. The independent installed audit describes its raw checks and the
limits of those claims. Paired restore recovers the learning-root exclusion
immediately; helper classification is re-established from native ancestry before
further engineering processing, rather than continuously surviving the rollback.

All three reports bind the current head, 64 runtime files, packed plugin SHA-256
`e7b1c21cd10d7b1ab5a1b9e2372af8e386714c5f0ab5332f9939dd6b3e93994e`, and the
unmodified OpenCode 2.4.2 binary SHA-256
`523b1502d1d556998b0904235cef65eb1d8cf8362b4e2faa7ae7a170c9a44cd4`.

## Correction and independent review

The member-resource batching correction is published as
`63943bb6ec89a64fd3b409717397deca9d3a6149`, equivalent to reviewed local commit
`654b74a2839fb7725234952bdaee7c42dc08fba7`. It removes one duplicate member-grant
pass and preserves all four complete-union decisions. The list fixture's required
metadata overhead is derived explicitly as `4U + 3P + 9`; member, call, growth,
denial and response-hash controls remain. Implementation verification passed
15 tests / 2,102 assertions; independent follow-up passed eight tests / 1,933
assertions. Original defect-presence witnesses intentionally report assertion
failures after observing only `protected-grant-denied`: neither original defect
reproduces. These are preserved diagnostic controls, not failed product tests.

See the [completion report](../../../docs/architecture/qualification/isolated-learning-263-completion.md),
[independent combined implementation review](../../../docs/architecture/qualification/isolated-learning-263-completion-review.md),
and [independent scaling correction review](../../../docs/architecture/qualification/isolated-learning-263-scaling-review.md).

## Acceptance boundary

The current-head CI and controlled installed fixtures qualify supported mechanics.
They do not establish genuine model reasoning, protected production source
transfer, complete authorized historical native access, or real provider/account
authority. Production inference stays disconnected. MAJOR-01 and MAJOR-02 remain
resolved; MAJOR-03 is resolved for the owned-dispatch/standalone-learning route.
Generic/off-route/historical purpose discrimination remains unqualified and
excluded. #227 remains open; no merge or production activation is authorized.
