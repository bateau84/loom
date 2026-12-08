---
type: Qualification Report
title: E01 verification by separate properties — revised method, evidence, limits and recommended disposition
description: Maintainer-accepted revised E01 verification method (five separate properties; installed text and fresh-result size; offline registered cardinality/degree/order), the evidence gathered on candidate e1e490bb, its limitations, and the recommended, not yet decided, disposition.
tags: [t08, qualification, e01, noninterference, revocation, semantic-engineering, evidence]
timestamp: 2026-12-08T00:00:00Z
---

# E01 verification by separate properties — 2026-12-08

**Recommended disposition: the evidence supports the four properties other than capacity handling under the revised method, with the stated limits. Capacity handling is supported offline only, and A1's installed grouped, terminal-refusal and cancellation witnesses remain open, so E01 is not presented as closable until the maintainer addresses that. The maintainer has not closed E01 and this record does not close it.** The method itself is maintainer-accepted; the closure decision is not. This record does not qualify later `main`, authorize a run, publish anything, or change any requirement. It is documentation of evidence that already exists, written so a later session can understand the E01 disposition without the original conversation.

E01 is the open obligation named in the [T08 reconciliation](t08-narrow-installed-ci-recovery.md): independently admitted A/C with dependent B material excluded, authorized-subset equivalence across matched denied-B variants, and actual revocation, invalidation and fresh recovery (BR‑002, OC‑002, QS‑002, ARS‑017 A1/A2, I3/I4).

## Accepted decisions

1. **E01 is five separate properties:** noninterference, revocation enforcement, stale-reference rejection, fresh authorized recovery, and capacity handling. A mechanism already established is not re-demonstrated under every B variant without a specific technical reason. Incidental test-completion conditions are not product requirements: a variant reaching its write stage, a positive control write, the order arm's page limit, or the control's report delivering.
2. **Revised method for ARS‑017 A1's "vary denied B" clause.**
   - B **text** and **size**: installed verification.
   - B **cardinality**, **relationship degree** and **ordering** (including B's Session-id sort position, as a separately labelled pair): **offline registered verification** on the exact candidate, using the production-path noninterference test with a real SQLite Store and controlled external dependencies.
   - **This departs from ARS‑017 A1's "actual installed" wording for those three axes.** It is recorded as an accepted departure, not as conformance. Full A1 conformance is not claimed. No product guarantee is weakened. The three live arms (`denied-cardinality`, `denied-order`, `denied-degree`) were cancelled unrun.
3. **Noninterference standard.** At a feasible budget the result equals the permitted-only result exactly. Generic `unavailable` is acceptable only at genuine budget exhaustion, demonstrated by a same-budget success without the refused Session. `unavailable` is not an unrestricted alternative to equivalence.

## Exact identities

- **Candidate:** `e1e490bb7613f3527b32767ae6c0a31d8b744152`, tree `bf738d5bc7f44ad9c7305352a9af4a9719e9f4d9`. It is production correction `3b9e8f5e7355168a15cfa5e5418efa54f1d7655f` on base `6a5499c9b4212ba917600129c6a3d64258094918`, plus 11 test paths. The production correction head is `3b9e8f5e` (three commits on base `6a5499c9`). **These commits are local and unpublished**; they are not on `main`.
- **Earlier history.** The first matched pair on the old production code failed through budget interference: charged B decisions displaced permitted A-side CI evidence. The correction separated refusal-neutral planning from real spend. The 24/8/16 limits and the exact final authorization are unchanged.

## Evidence

### Installed R3 matched pair (private receipts)

Private receipts are retained through disposition, no later than 2026-12-14. They are referred to here and not copied.

| Arm | Result |
| --- | --- |
| Permitted-only control | Required witnesses passed. |
| `denied-early` | **PASS.** Fresh sufficient and insufficient results were byte-identical to the control after mapping role/record identities, opaque handles and `as_of`; equal final unions; same ordered requests; constant refused-Session cost. The barrier blocked in the same call after revoke. Stale continuation and inspect gave `selection-invalid`. Whole compare/exact gave `scope-unavailable`, all-or-nothing. Stale write (call 0019): a valid returned child-bound reference allowed its checks after revoke, then blocked on B's view with no ACK, append or disclosure. Accepted against ARS‑018 §4 lifecycle, §6, §8 I1/I3 and the T08 assignment step 3. |
| `denied-text` | **PASS** on all witnesses. |
| `denied-size` | **UNPROVEN overall, no FAIL.** Fresh results were identical to the control; barrier and stale reads passed. The pre-revoke expansion was refused generically, probably by the 32,768-byte response limit (the product records no reason), so that arm produced no reference and no stale write. |

The control write (call 0016) was refused before any native check. This is probably per-recipient handle eviction (ARS‑018 §4, 64 per recipient); it is unconfirmed and not an E01 requirement.

### Offline noninterference on the candidate

Local branch `test/e01-noninterference-b-shape` (unpublished), test-only commits `18a32b2409d8da0f7024fd46ebc6c91b79ccc078` and `2403b91a2ce97280431a48b7b86c21a95ed1b090`, file `tests/t03-preparation/e01-noninterference.test.ts`.

- Independent review PASS on `18a32b24` (11 full runs, 74/74; sensitivity mutations and the 51-run flake check also on `18a32b24`). `2403b91a` applies the two minor review fixes (comment and additional assertions only, diff inspected by the reviewer); the producer reports 74/74 and `tsc` clean on it; not re-run independently.
- Sensitivity mutation: a shape-dependent charge on cardinality, degree, order and Session position fails 7/5/4/6 rows respectively.
- Feasible rows (`subjectless 5C`, `compare 0C`) equal the oracle. Exhaustion rows (`subjectless 6C`, `compare 2C`) give generic `unavailable`, each with a paired same-budget success without the refused Session.
- The file requires user and PID namespaces (`unshare`) on the verification host.

### A1 termination and grouped paths on the candidate

Six `tests/t04-domain-native.test.ts` tests, run via the CI `test:native` list with a `-t` filter, passed 6/6 on both `e1e490bb` and `6a5499c9`: small independent, complete 25 Session, complete 300 Session, large refused group, terminal native refusal, and cancellation after actual assertion. The producer ran the 6/6; the reviewer did not re-run it. **No installed T04 read receipt exists locally for a head matching the base, so this T04 evidence is offline on the candidate, not installed.**

## Mapping to the five properties

| Property | Evidence | Evidence supports |
| --- | --- | --- |
| Noninterference | Installed `denied-early` and `denied-text`; installed `denied-size` fresh results; offline registered rows for cardinality, degree, order and Session position. | Verification under the revised method, conditional as limited below. |
| Revocation enforcement | Installed `denied-early`: barrier blocks in the same call after revoke; stale write blocked on B's view before any ACK, append or disclosure. | Verification on `denied-early`; not repeated per variant (decision 1). |
| Stale-reference rejection | Installed `denied-early`: stale continuation and inspect `selection-invalid`; compare/exact `scope-unavailable`. | Verification. |
| Fresh authorized recovery | Installed `denied-early`: fresh sufficient and insufficient results identical to the control. | Verification. |
| Capacity handling | A1 termination and grouped paths (offline, candidate); exhaustion rows in the offline noninterference test. | Supported offline (threshold and exhaustion rows; T04 grouped/termination paths); installed A1 grouped/termination witnesses remain open. |

## Limitations

- **Noninterference is conditional** (decision 3): exact equivalence at a feasible budget; generic `unavailable` only at demonstrated exhaustion.
- **Refused-Session permission checks are visible in the host log.** This is not hidden from the host.
- **The size refusal's cause is probable**, not confirmed (probably the 32,768-byte response limit).
- **No positive write control.** Call 0016 was refused before any native check; the cause is probable (handle eviction) and unconfirmed.
- **Compare/exact show an all-or-nothing refusal on the denied endpoint.** They do not show B-Session revocation as such.
- **The offline tests detect a shape-dependent actual charge but not a shape-dependent planning-budget effect.** The planning allowance does not bind at the tested budgets: removing the refund was not detected, even by the earlier 5C pair. The residual risk is low because the production refund is a fixed amount independent of B's shape.
- **Departure from A1's "actual installed" wording** for cardinality, relationship degree and ordering (decision 2). See the [ARS‑017 annotation](../spec/ars-017-semantic-engineering-access.md#a1-accepted-verification-departure-e01).
- **Installed A1 grouped and termination witnesses remain open.** A1's 25/300-Session all-allow grouped path, terminal native refusal and cancellation-after-assertion witnesses are evidenced offline on the candidate only (T04, 6/6). No departure was accepted for them; their installed A1 witnesses remain open.
- **Cancellation** has the existing host limit on settling a pending assertion.
- **Public read of the T08 assignment.** An unauthenticated public read of the T08 assignment comment was used; [P01 §5](https://github.com/bateau84/loom/issues/227#issuecomment-7294037183) was not read live.
- **Pre-existing `subjectless 6C` flake.** Not reproduced in 51 runs; it cannot cause a false pass here.
- **`t04-domain-native.test.ts` fails at import when run alone** (module order). It passes in CI order.
- **Unpublished identities.** The candidate and the offline-test branch are local. Their hashes identify what was verified; they do not establish that any of it is on `main` or in CI.

## Out of E01 scope

The 300-Session selectively denied path (H2 obligation, [ARS‑019](../spec/ars-019-independent-permission-admission.md) and [DS‑003](/docs/design/design-spec/ds-003-semantic-knowledge-interfaces.md)); the targeted E02 recheck; E03. These stay open as recorded in the [T08 reconciliation](t08-narrow-installed-ci-recovery.md).

## Decision still owed by the maintainer

Whether to close E01 on this evidence. The recommendation is that the accepted five-property method is met for noninterference, revocation enforcement, stale-reference rejection and fresh authorized recovery, with the departure and limits above stated in any closure. Capacity handling is supported offline only; the installed A1 grouped/termination witnesses are an open item that the maintainer must address (provide them, or accept a further departure explicitly) before E01 is treated as closable. Note for that decision: the cited candidate and test commits are local and unpublished, and the private receipts are retained only through disposition, no later than 2026-12-14.

## References

- [T08 narrow installed CI recovery reconciliation](t08-narrow-installed-ci-recovery.md)
- [ARS-017 §7 A1](../spec/ars-017-semantic-engineering-access.md), [ARS-018](../spec/ars-018-semantic-engineering-interfaces.md), [ARS-019](../spec/ars-019-independent-permission-admission.md)
- [BR-002](/docs/requirements/requirements/semantic-engineering/br-002-discover-relevant-engineering-knowledge.md), [OC-002](/docs/requirements/obligation-contracts/semantic-engineering/oc-002-historical-scope-and-current-applicability.md), [QS-002](/docs/requirements/quality-scenarios/semantic-engineering/qs-002-continue-across-changes-and-interruptions.md)
