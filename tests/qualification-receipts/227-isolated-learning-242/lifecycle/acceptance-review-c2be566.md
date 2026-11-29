# **NO-GO — Two targeted corrections remain**

**Re-review of [Loom PR #263](https://github.com/bateau84/loom/pull/263?utm_source=chatgpt.com)**

The new implementation resolves the original architectural concern. Engineering subagents can now contribute evidence through `loom.dispatch`, while learning runs in an isolated, standalone Session.

I consider the previous three findings resolved **within the selected and qualified execution routes**. I found two new issues concerning incremental progress and long-running Sessions. Neither requires an architectural redesign.

| Review baseline        | Result                                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Reviewed head          | [`c2be5668`](https://github.com/bateau84/loom/commit/c2be56683027bec8985a1e4b8017768779febf7e?utm_source=chatgpt.com) |
| OpenCode compatibility | 2.4.2                                                                                                                 |
| Current CI workflows   | 8/8 passed                                                                                                            |
| PR state               | Ready for review                                                                                                      |
| Production inference   | Disabled                                                                                                              |

## **1. Previous findings**

| Finding                                                           | Disposition                          |
| ----------------------------------------------------------------- | ------------------------------------ |
| MAJOR-01 — Requester evidence boundaries                          | **RESOLVED**                         |
| MAJOR-02 — Foreground interference                                | **RESOLVED**                         |
| MAJOR-03 — Engineering-child participation and learning isolation | **RESOLVED within supported routes** |
| AUTH-01 — Inherited S5 authorization                              | **RESOLVED in reviewed path**        |
| AUTH-02 — Protected body hydration before authorization           | **RESOLVED in reviewed path**        |

The important improvement is that the implementation no longer has to infer purpose from agent names or native parentage. Engineering dispatch ownership establishes a positive provenance binding, and the learning recipient has no engineering parent.

The installed qualification now exercises actual native children, grandchildren, reused Sessions, cancellation, restart, lost acknowledgements and learning handbacks. Generic off-route children remain deliberately unqualified.

## **2. New blocking findings**

### **MAJOR-04 — Participant cursor advancement can be discarded**

**Status: FAIL — incremental processing correctness**

A settled engineering child can leave learning permanently pending despite having no unprocessed original records.

The trigger is a dispatch interval containing namespace advancement but no child-owned records, combined with a processing quantum that initially consumes its capacity on other work.

| Step                                        | Result                                   |
| ------------------------------------------- | ---------------------------------------- |
| Engineering child starts                    | Lower source boundary captured           |
| Parent records engineering evidence         | Namespace advances                       |
| Child settles without captured originals    | Child's upper boundary advances          |
| First increment processes the parent record | Quantum exhausted                        |
| Next increment examines the child           | Cursor advances, zero originals examined |
| Publication decision                        | Previous checkpoint returned as replayed |

The cursor advancement is discarded because the early-return condition checks root advancement and examined records, but not participant cursor advancement.

**Source evidence:**

- [learning-sources.ts:205](https://github.com/bateau84/loom/blob/c2be56683027bec8985a1e4b8017768779febf7e/src/learning-sources.ts?utm_source=chatgpt.com#L205) — advances empty source ranges.
- [automatic-learning.ts:201–232](https://github.com/bateau84/loom/blob/c2be56683027bec8985a1e4b8017768779febf7e/src/automatic-learning.ts?utm_source=chatgpt.com#L201-L232) — calculates independent participant cursors.
- [automatic-learning.ts:461–462](https://github.com/bateau84/loom/blob/c2be56683027bec8985a1e4b8017768779febf7e/src/automatic-learning.ts?utm_source=chatgpt.com#L461-L462) — returns the previous checkpoint without committing participant advancement.

**Required correction:** Treat participant cursor advancement as meaningful progress even when no original was examined. Commit an explicit no-evidence checkpoint rather than discarding that advancement.

Add a regression with `max_sources: 1`, an empty settled child interval, and repeated idle opportunities. Verify convergence to `caught-up` without requiring another engineering record.

### **MAJOR-05 — The participant bound becomes a Session lifetime limit**

**Status: FAIL — lifecycle and recoverability**

The documented 64-dispatch bound applies to the entire accumulated dispatch history, not merely the current increment or concurrent participants.

Consequently, the 65th owned dispatch can block automatic processing for the entire Session, including subsequent parent-only engineering work.

Accumulated dispatches

64 / 64

All 64 earlier dispatches may be fully processed. One additional dispatch still exceeds the selection bound.

There is a second consequence: `learning-progress` also reconstructs the live participation snapshot. It can therefore throw before returning existing reports or the blocked-state explanation.

**Source evidence:**

- [engineering-dispatch.ts:173–199](https://github.com/bateau84/loom/blob/c2be56683027bec8985a1e4b8017768779febf7e/src/engineering-dispatch.ts?utm_source=chatgpt.com#L173-L199) — traverses accumulated dispatches and throws at the bound.
- [automatic-learning.ts:109–118](https://github.com/bateau84/loom/blob/c2be56683027bec8985a1e4b8017768779febf7e/src/automatic-learning.ts?utm_source=chatgpt.com#L109-L118) — requires previously committed participants to remain represented.
- [automatic-learning.ts:662–676](https://github.com/bateau84/loom/blob/c2be56683027bec8985a1e4b8017768779febf7e/src/automatic-learning.ts?utm_source=chatgpt.com#L662-L676) — reconstructs live participation before returning progress.

Bounded processing is appropriate. Permanently blocking a long-running Session without a supported continuation mechanism is not.

**Required correction:** Preserve bounded participation while providing a continuation or narrowing mechanism that retains committed evidence and cursor identities. At minimum, capacity exhaustion must not prevent inspection of earlier reports through the progress reader. A permanent 64-dispatch lifetime restriction would require explicit product acceptance.

## **3. Verification**

I independently checked the current-head workflow results and inspected the actual main CI and installed qualification logs.

| Qualification                                                                                                        | Result           |
| -------------------------------------------------------------------------------------------------------------------- | ---------------- |
| [Main CI](https://github.com/bateau84/loom/actions/runs/46208291107?utm_source=chatgpt.com)                          | PASS             |
| Core tests                                                                                                           | 438 passed       |
| Native tests                                                                                                         | 1,318 passed     |
| Native assertions                                                                                                    | 28,235           |
| Python tests                                                                                                         | 397 passed       |
| [Installed learning qualification](https://github.com/bateau84/loom/actions/runs/46208291110?utm_source=chatgpt.com) | 96 checks passed |
| Combined isolated-learning journey                                                                                   | 15/15 passed     |
| [Chromium qualification](https://github.com/bateau84/loom/actions/runs/46208291139?utm_source=chatgpt.com)           | PASS             |
| 24,000-record performance gate                                                                                       | PASS — 4,339 ms  |

The previous performance concern remains a monitored risk, but the current CI result is comfortably within the existing five-second threshold.

## **4. Product assessment**

| Capability                                   | Assessment                  |
| -------------------------------------------- | --------------------------- |
| Ordinary conversational engineering          | PASS                        |
| Owned engineering-subagent participation     | PASS                        |
| Concurrent children, grandchildren and reuse | PASS                        |
| Standalone learning isolation                | PASS                        |
| Original engineering-conversation isolation  | PASS within qualified route |
| Authorization before protected hydration     | PASS within reviewed paths  |
| Cancellation and restart recovery            | PASS                        |
| Incremental convergence                      | FAIL — MAJOR-04             |
| Long-running Session scalability             | FAIL — MAJOR-05             |
| Genuine model-driven learning quality        | Remains unqualified         |

## **5. Recommendation**

**Preserve the current architecture.** The remaining findings concern cursor correctness and capacity management, not the fundamental design.

Resolve MAJOR-04 and MAJOR-05, add focused regressions, and rerun CI. Keep #227 open for genuine inference qualification and production authority.

**Review limitations:** This was a targeted integration re-review, not an exhaustive assessment of all 274 changed files. Both new findings are derived from inspected source paths; I have not independently executed their proposed reproductions. No repository changes were made.

**Skills used:** `aos-reviewer`