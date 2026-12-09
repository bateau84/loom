---
type: Qualification Report
title: E01 verification by separate properties — final qualification record (closed, bounded, with limitations)
description: Final record of E01, closed (bounded) with recorded limitations by maintainer decision on 2026-12-08. Five separate properties; installed text and fresh-result size; offline registered cardinality/degree/order; installed T04 grouped, termination and capacity witnesses on candidate e1e490bb; limitations; open items.
tags: [t08, qualification, e01, noninterference, revocation, semantic-engineering, evidence]
timestamp: 2026-12-08T00:00:00Z
---

# E01 verification by separate properties — final record, 2026-12-08

**Disposition: E01 closed (bounded), with recorded limitations, by maintainer decision on 2026-12-08.** The maintainer's condition was successful installed T04 verification plus independent review; both are met (see [Installed T04 run](#installed-t04-run-on-the-candidate)). Closure is bounded: it covers the five properties below, as exercised (revocation was a view-only deny of B's history view; see Limitations), under the revised method, the accepted three-axis departure from A1's "actual installed" wording, and the limitations listed here. It is not full ARS‑017 A1 conformance: the 300-Session selectively denied H2 clause stays open, three axes rest on the accepted departure, host-level no-retry/fallback (C02 M02) was not tested, and pending-assertion settlement is a recorded host limitation. This record does not qualify later `main`, authorize a run, publish anything, or change any requirement. It is written so a later session can understand the E01 disposition without the original conversation.

E01 was the open obligation named in the [T08 reconciliation](t08-narrow-installed-ci-recovery.md): independently admitted A/C with dependent B material excluded, authorized-subset equivalence across matched denied-B variants, and actual revocation, invalidation and fresh recovery (BR‑002, OC‑002, QS‑002, ARS‑017 A1/A2, I3/I4). That reconciliation predates this record and still lists E01 as open; this record supersedes that status for E01 only. In this record, "revoke" and "revocation" mean the denial actually exercised in the installed R3 pair: a local deny of B's history-view resource (`…:session:B:view:engineering-history`) and an exact external deny of the alternate commit. B's record-level resources were not denied, and access through them was not tested.

## Accepted decisions

1. **E01 is five separate properties:** noninterference, revocation enforcement, stale-reference rejection, fresh authorized recovery, and capacity handling. A mechanism already established is not re-demonstrated under every B variant without a specific technical reason. Incidental test-completion conditions are not product requirements: a variant reaching its write stage, a positive control write, the order arm's page limit, or the control's report delivering.
2. **Revised method for ARS‑017 A1's "vary denied B" clause.**
   - B **text** and **size**: installed verification was the accepted method. As evidenced, B's **text** is verified on the installed product, and B's **size** for fresh-result noninterference only (the size arm is UNPROVEN overall: its probable response-size refusal produced no reference and no stale write). This states how the maintainer's decision is evidenced; it does not change the decision.
   - B **cardinality**, **relationship degree** and **ordering** (including B's Session-id sort position, as a separately labelled pair): **offline registered verification** on the exact candidate, using the production-path noninterference test with a real SQLite Store and controlled external dependencies.
   - **This departs from ARS‑017 A1's "actual installed" wording for those three axes.** It is recorded as an accepted departure, not as conformance. Full A1 conformance is not claimed. No product guarantee is weakened. The three live arms (`denied-cardinality`, `denied-order`, `denied-degree`) were cancelled unrun.
3. **Noninterference standard.** At a feasible budget the result equals the permitted-only result exactly. Generic `unavailable` is acceptable only at genuine budget exhaustion, demonstrated by a same-budget success without the refused Session. `unavailable` is not an unrestricted alternative to equivalence.

## Exact identities

- **Candidate:** `e1e490bb7613f3527b32767ae6c0a31d8b744152`, tree `bf738d5bc7f44ad9c7305352a9af4a9719e9f4d9`. It is the production correction head `3b9e8f5e7355168a15cfa5e5418efa54f1d7655f` (three commits on base `6a5499c9b4212ba917600129c6a3d64258094918`), plus 11 test paths. **These commits were local when verified.** The evidence was verified at `3b9e8f5e`, tree `1163be0c671181c723a304ebb56ec048d1df4a05`. At closure, the correction PR published the same three changes with identical trees under rewritten author identities: its head is `1dee1af1f1d662b33c0ef3b34fda68816e24fa97`, with the same tree. Evidence identities are unchanged. `e1e490bb` and the offline-test commits stay local, and the regression PR's test file is byte-identical to `2403b91a`'s.
- **Earlier history.** The first matched pair on the old production code failed through budget interference: charged B decisions displaced permitted A-side CI evidence. The correction separated refusal-neutral planning from real spend. The 24/8/16 limits and the exact final authorization are unchanged.

## Evidence

### Installed R3 matched pair (private receipts)

Private receipts are retained through disposition, no later than 2026-12-14. They are referred to here and not copied.

| Arm | Result |
| --- | --- |
| Permitted-only control | Required witnesses passed. |
| `denied-early` | **PASS.** Fresh sufficient and insufficient results were byte-identical to the control after mapping role/record identities, opaque handles and `as_of`; equal final unions; same ordered requests; constant refused-Session cost. After the revocation step (a view-only local deny of B's `…:session:B:view:engineering-history` resource plus an exact external deny of the alternate commit), the barrier blocked in the same call. Stale continuation and inspect of previously returned selection handles gave `selection-invalid`. Whole compare/exact gave `scope-unavailable`, all-or-nothing. Stale write (call 0019): a valid returned child-bound reference allowed its checks after the view deny, then blocked on B's history-view resource with no ACK, append or disclosure. Accepted against ARS‑018 §4 lifecycle, §6, §8 I1/I3 and the T08 assignment step 3. |
| `denied-text` | **PASS** on all witnesses. |
| `denied-size` | **UNPROVEN overall, no FAIL.** Fresh results were identical to the control; barrier and stale reads passed. The pre-revoke expansion was refused generically, probably by the 32,768-byte response limit (the product records no reason), so that arm produced no reference and no stale write. |

The control write (call 0016) was refused before any native check. This is probably per-recipient handle eviction (ARS‑018 §4, 64 per recipient); it is unconfirmed and not an E01 requirement.

### Offline noninterference on the candidate

Local branch `test/e01-noninterference-b-shape` (unpublished), test-only commits `18a32b2409d8da0f7024fd46ebc6c91b79ccc078` and `2403b91a2ce97280431a48b7b86c21a95ed1b090`, file `tests/t03-preparation/e01-noninterference.test.ts`.

- Independent review PASS on `18a32b24` (11 full runs, 74/74; sensitivity mutations and the 51-run flake check also on `18a32b24`). `2403b91a` applies the two minor review fixes (comment and additional assertions only, diff inspected by the reviewer); the producer reports 74/74 on it; the file is outside the project typecheck and has three strict-mode type-annotation errors (follow-up); not re-run independently.
- Sensitivity mutation: a shape-dependent charge on cardinality, degree, order and Session position fails 7/5/4/6 rows respectively.
- Feasible rows (`subjectless 5C`, `compare 0C`) equal the oracle. Exhaustion rows (`subjectless 6C`, `compare 2C`) give generic `unavailable`, each with a paired same-budget success without the refused Session.
- The file requires user and PID namespaces (`unshare`) on the verification host.

### A1 termination and grouped paths on the candidate (offline)

Six `tests/t04-domain-native.test.ts` tests, run via the CI `test:native` list with a `-t` filter, passed 6/6 on both `e1e490bb` and `6a5499c9`: small independent, complete 25 Session, complete 300 Session, large refused group, terminal native refusal, and cancellation after actual assertion. The producer ran the 6/6; the reviewer did not re-run it. This is offline evidence; the installed evidence is the run below.

### Installed T04 run on the candidate

One run of the existing installed runner `tests/installed_t04_read.py` at candidate `e1e490bb7613f3527b32767ae6c0a31d8b744152`, 2026-12-08T10:04:54Z to 10:05:04Z, exit 0. Pinned OpenCode 2.4.2 host, disposable local host on loopback only, synthetic data, local `question-fixture` provider; ambient GitHub token variables unset; no credentials and no external owner access. Installed identity: pack `7320012be0774c3d822637d3edc3ef323b62ea9895417f1694840a6ea4b19d47`, with 76 runtime files byte-identical across the repository, the tarball and the installed tree. The host and install trees were symlinked to the hash-pinned trees; the independent reviewer confirmed this does not affect identity (hash pins match, no file changed). Report status: `CONTROLLED PRODUCT/NATIVE WITNESS PASS; NATIVE PENDING ASSERTION SETTLEMENT UNAVAILABLE`. Private receipts are kept outside the repository and are referred to, not copied.

Independent review: **PASS** for four installed A1 witnesses, at the controlled product/native boundary (not production-route proof; `production_authority` is UNAVAILABLE):

| Witness | Observed |
| --- | --- |
| 25/300-Session all-allow grouped admission | 4 native assertions; group sizes 1/n/2n/1+3n; 0 asks; final set verified exactly; view digest bound. |
| Terminal plain rejection | No later assertion, evaluation or final; `Permission.DeclinedError` rethrown; no leak. |
| Cancellation before final | No native final assertion; staged bindings unavailable; no work after abort; ledger unchanged. |
| Capacity/group denial | `mixed300` returned `unavailable` with no split, re-ask or final, paired with the successful `positive300` control. |

## Mapping to the five properties

| Property | Evidence | Evidence supports |
| --- | --- | --- |
| Noninterference | Installed `denied-early` and `denied-text`; installed `denied-size` fresh results; offline registered rows for cardinality, degree, order and Session position. | Verification under the revised method, conditional as limited below. |
| Revocation enforcement | Installed `denied-early`, under a view-only deny of B's history view plus the exact external deny: the barrier blocks in the same call; the stale write through a returned child-bound reference is blocked on B's history view before any ACK, append or disclosure. | Verification on `denied-early` for the denied resources used; not repeated per variant (decision 1). Record-level exact-pin access to B's records after that deny was not tested (see Limitations). |
| Stale-reference rejection | Installed `denied-early`: stale continuation and inspect of returned selection handles gave `selection-invalid`; whole compare/exact gave `scope-unavailable`. | Verification for returned selection-bound references and whole compare/exact only. A retained exact pin of B's record was not tested. |
| Fresh authorized recovery | Installed `denied-early`: fresh sufficient and insufficient results identical to the control. | Verification. |
| Capacity handling | Installed: T04 `mixed300` group denial and the 25/300 grouped paths. Offline: threshold and exhaustion rows in the noninterference test, and the six T04 tests on the candidate. | Accepted. Installed and offline evidence are separate; installed evidence is at the controlled product/native boundary. |

## Limitations

- **Noninterference is conditional** (decision 3): exact equivalence at a feasible budget; generic `unavailable` only at demonstrated exhaustion.
- **Refused-Session permission checks are visible in the host log.** This is not hidden from the host.
- **The size refusal's cause is probable**, not confirmed (probably the 32,768-byte response limit). Confirming it is not required (maintainer decision).
- **No positive write control.** Call 0016 was refused before any native check; the cause is probable (handle eviction) and unconfirmed.
- **Compare/exact show an all-or-nothing refusal on the denied endpoint.** They do not show B-Session revocation as such.
- **Revocation was exercised as a view-only deny.** The installed harness denied B's history view (`…:session:B:view:engineering-history`) and, as an exact external deny, the alternate commit. E01 did not test a known-pin inspect of B's local records. Exact-pin admission asserts record-level resources (`…:session:B:record:R` for discovery and `…:record:R:view:record-full` for inspect and disclose; the exact-pin `admit` path in `src/semantic-domain.ts`), not B's history view. E03 step 0 later observed that, under the same view-only deny, a retained exact pin of a revoked Session's record stayed readable, and that a wider `loom:evidence:*:session:B:*` deny made it `unavailable`. E01's recorded PASS (fresh-read equivalence and the blocked stale write through a returned child-bound reference) does not depend on that route. Whether a history-view deny must also close record-level exact-pin access is for E03 and is not decided here.
- **The offline tests detect a shape-dependent actual charge but not a shape-dependent planning-budget effect.** The planning allowance does not bind at the tested budgets: removing the refund was not detected, even by the earlier 5C pair. The residual risk is low because the production refund is a fixed amount independent of B's shape.
- **Departure from A1's "actual installed" wording** for cardinality, relationship degree and ordering (decision 2). See the [ARS‑017 annotation, section "A1 accepted verification departure (E01)"](../spec/ars-017-semantic-engineering-access.md).
- **Pending-assertion settlement on OpenCode 2.4.2.** After a native user interruption while the final permission assertion was pending, the request remained pending, and the product did not settle before cleanup. An explicit operator reject settled it. The product then propagated the abort with no work after abort, no published bindings and no durable change. This is `HOST_PENDING_SETTLEMENT_UNAVAILABLE`, previously accepted; it is not counted as a cancellation PASS.
- **Controlled synthetic authority only.** The installed run used controlled synthetic authority and a local provider. It is not production foreground or retention approval.
- **Terminal rejection is shown at the native assertion boundary only.** Owner and SQL work after the rejection was not instrumented. The terminal case ran only on the Code Mode route, and host-level no-retry/fallback (C02 M02) was not tested by this run.
- **Network isolation rests on configuration** (loopback host, providers removed), not on a network namespace.
- **The runner's terminal-case check is weaker than the claim (non-blocking maintenance follow-up).** It checks only no final assertion and no completed read; the receipts satisfy the claim. This is a maintenance item for the T04 runner owner and does not block E01 closure or the integration PRs. Suggested change: require exactly one native reject reply, no later assertion or evaluation for the call, an inner `Permission.DeclinedError`, and no `session.retry.scheduled`.
- **Strict typecheck of the noninterference test file (non-blocking test-maintenance follow-up).** The file is outside the project typecheck and has three strict-mode type-annotation errors. Fix the annotations (the `world` options default and `attempts` typed `string[]`), then add the file to the "Typecheck protected T03 producer tests" list in CI. This changes the reviewed test file, so it is a separate change and does not block E01 closure or the integration PRs.
- **Public read of the T08 assignment.** An unauthenticated public read of the T08 assignment comment was used; [P01 §5](https://github.com/bateau84/loom/issues/227#issuecomment-7294037183) was not read live.
- **Pre-existing `subjectless 6C` flake.** Not reproduced in 51 runs; it cannot cause a false pass here.
- **`t04-domain-native.test.ts` fails at import when run alone** (module order). It passes in CI order.
- **Local evidence identities.** The candidate and the offline-test commits are local. Their hashes identify what was verified; they do not establish that any of it is on `main` or in CI. Only the correction is published, as the same three changes with identical trees (head `1dee1af1f1d662b33c0ef3b34fda68816e24fa97`) under rewritten author identities. That statement describes the state at closure; see the note on the later latest-attempt change in the integration section.

## Out of E01 scope

The 300-Session realistic selectively denied path, compared with an independently permitted-only oracle while varying denied content, cardinality, degree and order, remains the separate H2 obligation ([ARS‑019](../spec/ars-019-independent-permission-admission.md) and [DS‑003](/docs/design/design-spec/ds-003-semantic-knowledge-interfaces.md)). The installed run's 300-Session denied case shows group-denial `unavailable`, and its 3-Session oracle comparison does not discharge the H2 clause. The targeted E02 recheck and E03 are also out of scope and stay open as recorded in the [T08 reconciliation](t08-narrow-installed-ci-recovery.md).

## Closure and remaining open items

The maintainer closed bounded E01 on 2026-12-08, with the limitations above, after the installed T04 verification and independent review conditions were met. Remaining open and not discharged by this closure: the H2 300-Session selectively denied qualification; the T04 runner terminal-case check follow-up (non-blocking); the strict typecheck of the noninterference test file (non-blocking); the targeted E02 recheck; E03. The cited candidate and offline-test commits were local when verified and stay local (see [Integration into `main`](#integration-into-main)), and the private receipts are retained only through disposition, no later than 2026-12-14.

## Integration into `main`

The qualified outcomes are integrated through separate draft pull requests, reviewed and merged independently and in this order: (1) the production correction, (2) the noninterference regression tests, stacked on (1), and (3) this record. They stay distinct: the correction carries no installed-harness paths and no qualification text, the regression PR carries only the noninterference test and its CI step in the existing disposable process-domain CI job, and this record changes no code. The 11 installed-harness test paths of the candidate are qualification tooling and are not part of these PRs. H2 stays separate and open.

The evidence identities above (`e1e490bb`, `3b9e8f5e` and the offline-test commits) are what was tested and are kept unchanged. Commits integrated through the pull requests may carry different hashes (for example after a rebase onto the current `main`, or after squash merge); the evidence identities stay as recorded, the noninterference test file content is what must correspond to the evidence, and the correction's tree no longer does (see below). Integration CI results are ordinary change checks. They are not qualification evidence and do not extend the closure beyond the bounded scope recorded here.

After the bounded closure, the correction PR added a zero-permission-decision change that derives a run's latest completed attempt from the already-read run-list row, restoring the rerun required by SC-003 and DS-002. The correction PR's head tree therefore no longer equals the evidence tree `1163be0c671181c723a304ebb56ec048d1df4a05`, because the latest-attempt derivation was added after closure; the "identical trees (head `1dee1af1…`)" statements above describe the state at closure. E01 request counts and the E01 test file are unchanged; the derivation is outside the E01 evidence and this closure, and requalification was not requested. It is disclosed in ARS-016 §5 step 3, ARS-017, ARS-018 and the architecture log on that PR.

## References

- [T08 narrow installed CI recovery reconciliation](t08-narrow-installed-ci-recovery.md)
- [ARS-017 §7 A1](../spec/ars-017-semantic-engineering-access.md), [ARS-018](../spec/ars-018-semantic-engineering-interfaces.md), [ARS-019](../spec/ars-019-independent-permission-admission.md)
- [BR-002](/docs/requirements/requirements/semantic-engineering/br-002-discover-relevant-engineering-knowledge.md), [OC-002](/docs/requirements/obligation-contracts/semantic-engineering/oc-002-historical-scope-and-current-applicability.md), [QS-002](/docs/requirements/quality-scenarios/semantic-engineering/qs-002-continue-across-changes-and-interruptions.md)
