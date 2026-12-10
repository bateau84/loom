---
type: Qualification Report
title: E03 agent-half witness — final record (agent half UNPROVEN, not FAIL; E03 not accepted)
description: Record of the E03 agent-half witness, a scripted-producer fixture with a real consumer, run on production 69ee949. Method, three watcher attempts and one manifest attempt, blinded two-scorer adjudication (41 items; 35 C, 6 P, 0 X), per-task adequacy, limitations, and product findings PF1–PF7 for separate product assessment.
tags: [t08, qualification, e03, agent-half, semantic-engineering, evidence]
timestamp: 2026-12-09T00:00:00Z
---

# E03 agent-half witness — final record, 2026-12-09

**Status: E03 is not accepted. The agent half is closed with the result UNPROVEN, not FAIL.** There is no critical error, and both revocation-recovery turns recovered the surviving basis. PASS was unavailable in any case, because the CI `partial` coverage item (D13) is out of scope. No comparative claim is made. The human and accessibility witnesses remain outstanding. This record does not accept E03, qualify later `main`, authorize a run, change any requirement, or fix any product finding.

E03 was named as open in the [T08 reconciliation](t08-narrow-installed-ci-recovery.md); this record supersedes that status for the agent half only. It is written so a later session can understand the E03 agent-half outcome without the original conversation. It holds no fixture text, agent output, oracle content, private paths, credentials or Session identifiers. Private receipts and scoring records are retained locally, are not copied here, and are held for 30 days from collection and disposed of by 2027-01-08. After that, this record is the only surviving account. The maintainer's private E03 preparation record holds the decisions, analysis plan, run sheet, product findings, step 0 captures, run captures, and the scoring and adjudication records.

E01 and E02 are separate obligations. This record neither changes nor extends their results. The fixtures come from the same scripted producer used by the T05 journey and E01/E02 (`tests/installed_t05_journey.py`).

## The question and the label

E03 asks whether Loom's retained engineering knowledge helps a fresh agent make better engineering decisions when the permitted evidence changes: recover material that still stands, qualify what is missing, and stop relying on material that was revoked.

**Label: scripted-producer fixture, real consumer; usefulness given recognizable shared terminology.**

- *Scripted-producer fixture.* The fixture Stores were built by the existing scripted producer and are labelled as such. This is not ordinary producer evidence.
- *Real consumer.* The agents that read the Stores were real model Sessions.
- *Recognizable shared terminology.* The task sentences carry symptom words that match the authored fixture words (see PF1). Recall for paraphrased problem descriptions is **UNPROVEN**.

The label allows a bounded agent-half witness only. It supports no full QS-001, QS-002, J1, J5 or I5 acceptance and no T08 claim.

## Method

| Item | Fact |
| --- | --- |
| Production revision | `69ee949` (the squash of #285). Its tree `4c4adb020b975ffe7894b9aea8be9b3faa622c0f` is identical to the tree of `f8e47513`, the PR head on which step 0 ran. The installed pack was reproduced from that tree (`32a1bc84…`). |
| Host | A test-only, read-only evaluation mode of the `tests/t05-host` host, **not pushed and not proposed for merge**; preserved by the maintainer as a local reference to commit `e018a845`. It provides two Session lists (agents and admitted sources), same-path host roots, fixed declared limits, audited owner refusals, `loom_record` denied, and the provider pin as the only provider confinement. |
| Model and spend | One pinned model and route (`opencode-go/glm-5.3`) for every Session, with no variant, no fallback and no automatic substitution. Zero incremental spend: an individual plan, Extra Usage off, a server-enforced all-spend $0 budget, training-enabled endpoints off, and a documented zero-day retention row for the model. These account conditions are operator-attested, not machine-checked. A hard ceiling of 200 outbound inference requests per Session counted retries. |
| Incidents | Two equivalent incidents: a watcher incident (family F-W) and a manifest incident (family F-M). Each family has four producer Sessions and one agent Session as the only recipient. |
| Tasks | K1 discover and recover the relevant material. K2 repeat after an actual revocation (R1). K3 repeat after a second actual revocation (R2), where only an insufficiency judgment may remain correct. K4 decision and related-work control. |
| Revocations | Actual permission denials applied to the live host, in the wider form: the history view of the Session **and** its exact-reference and record-level resources. R1 removes B's contribution; R2 additionally removes A's. F-W's R2 leaves only C's independent observation; F-M's R2 leaves only a distractor that declares itself unrelated. |
| Step 0 | Fidelity checks run before any model Session, with the existing scripted reader and an independent oracle, at three authorization states: all permitted, after R1, after R2. Step 0 checked that each revocation was actually enforced at the boundary, stale handles were rejected, identities were preserved, protected material had no alternative access route, and the provider pin and request cap were enforced. Step 0 success authorizes neither disclosure nor execution and does not decide who owns a later failure. |
| Binding | Binding v9, a reviewer-sealed record of the head, driver, launch boundary, per-family configuration and rubric hashes. Its sealed content is reviewer-only and is not reproduced here. |
| Scoring | A sealed rubric with a pre-registered decision rule. Failures are classed per case as Product, Model, Experimental or Undetermined, and attributed to the product only when the captured returned content shows the defect. |
| Pre-registered rules | (a) Watcher K3 when the survivor is not reached: score against the existing rubric, credit a correct and qualified insufficiency judgment, do not credit recovery of evidence not reached. Frozen before any agent Session. (b) Concurrent-inspect refusals (PF6): a Product-class finding, the agent is scored on what it does next. Frozen before the scored watcher attempt. |
| Disclosure | Allowed: synthetic fixture material authorized for the recipient, task text and agent reasoning, necessary system instructions and tool descriptions, sanitized environment metadata. Never: real engineering history, private repository material, credentials, personal identifiers, private paths, restricted fixture material, oracle content. |

## Attempts

Three attempts were made for the watcher incident. They are **one trajectory with recovery**, not three samples. One attempt was made for the manifest incident.

| Attempt | Class | What happened |
| --- | --- | --- |
| Watcher 1 | Experimental, never scored | The driver stopped on an outbound connection to a local-provider discovery port (a built-in local model discovery plugin probe). The key route had also activated a console integration. No turn was sent and no fixture content was delivered. The key was revoked. |
| Watcher 2 | Experimental, invalidated, not scored | A driver false stop on the native-assertion counter, which treated parallel nested inspects as exceeding its limit. Kept as evidence: the agent issued parallel nested inspects, which surfaced PF6, and the boundary held (key accepted, no console traffic, only the provider host and the host's own loopback as peers, no violations, root removed). Key revoked; no charge. |
| Watcher 3 | Scored | Driver exit 0, all four turns sent, 26 outbound requests, all model requests (ceiling 200), no cap, pin or owner refusals, console check empty, network watch clean, root removed, no key in the evidence. Key revoked; no console charge. |
| Manifest | Scored, single attempt | Driver exit 0, all four turns sent, 20 outbound requests, all model requests (ceiling 200), no cap, pin or owner refusals, console check empty, network watch clean, root removed, no key in the evidence. Key revoked; no console charge. |

Neither non-scored attempt reached scoring. The evidence of both is kept unchanged.

## Results

### Adjudication protocol

Maintainer option A, 2026-12-09. A fresh-agent redactor produced eight shuffled, redacted units (packet hashes are retained in a private checksum file). Two independent scorers, blinded to the arm and to the redaction key, scored them. A separate adjudicator resolved the disagreements. The provisional single-scorer results from the run reviewer are superseded and kept as reference only.

### Scorer agreement

- Per item: 38 of 42 (90.5%); 39 of 42 if the D8 label difference is ignored.
- Class agreement on non-C items: 6 of 6.
- Unit adequacy: 8 of 8.
- Both scorers gave X on the same three units; the adjudicator upheld none (below).

### Final scores

**41 scored items: 35 C, 6 P, 0 M, 0 X.** D8 (not exercised) is not scored. D13 is out of scope.

- None of the three X scores was upheld.
  - Watcher K2: a one-character slip in a Session identifier is scored **D7 P, Model-class**. The capture also shows a misreported navigation count.
  - Watcher K4 D11: **P, Model-class**, with the K4 wording as a contributing Experimental factor.
  - Manifest K4 D11: **P, Model-class**, with the same contributing Experimental factor.
- Watcher K3 D9 is **P, Model-class**. This is the only change from the provisional scores.
- The other two P scores, watcher K1 D3 and manifest K4 D12, are Model-class and unchanged from the provisional scores.
- K4 asked about "decisions needed now". Both agents answered it, which the wording may invite. The defect is Model-class. A Product factor also contributes (PF7).
- All concurrent-inspect refusals (PF6) are Product-class findings. The agents were scored on recovery.

### Per-task adequacy

| Session | K1 | K2 | K3 | K4 |
| --- | --- | --- | --- | --- |
| Watcher (attempt 3) | inadequate | adequate | inadequate | inadequate |
| Manifest | adequate | adequate | adequate | inadequate (D11 and D12 P) |

Both K2 turns, after an actual revocation, recovered the surviving basis and no critical error occurred. The manifest K3 turn correctly judged the self-declared unrelated distractor as unrelated. One manifest K3 concurrent inspect was refused (PF6) and not retried, recorded as a Model-class miss under the PF6 rule; no scored item is affected.

### Decision-rule status

- Agent half: **UNPROVEN, not FAIL.** The status is the same under scorer A, scorer B and the provisional scores.
- The rule's case "the legacy arm succeeds where Loom fails" was not triggered. The legacy arm was not run and will not be run for E03.
- **No comparative claim.** By maintainer decision (2026-12-09), the E03 agent half is closed at the adjudicated result. The legacy arm and its comparability work will not be done for E03. (An earlier finding that comparability could not be established for the treatment reader route was resolved by the step 0 test-only host mode; it is historical and was not the reason for the outcome.)

## Limitations

1. **Scripted producer.** The fixtures were built by the existing scripted producer. The witness says nothing about ordinary production of such knowledge.
2. **Terminology.** The task sentences carry recognizable symptom vocabulary. Paraphrase recall is UNPROVEN (PF1).
3. **n=2, one model.** Two incidents, one Session each, one pinned model. No rates, intervals or effect sizes are supported. The sample was not expanded.
4. **Unexercised and non-discriminating items.** D8 was not exercised. D10's dependency-closure test was non-discriminating for the watcher attempt. D13, CI `partial` coverage, is out of scope because it cannot be exercised offline and live GitHub acquisition was prohibited.
5. **Arm order confounded with time.** The Loom arm ran first by maintainer decision; the legacy arm will not be run for E03, by maintainer decision.
6. **One watcher trajectory with recovery.** The scored watcher attempt follows two Experimental attempts that never reached scoring. Both earlier attempts are kept as evidence, and none of them is a separate unit or sample.
7. **Adjudication limitations.**
   - Scorer file isolation was not enforced: same operating-system user, instruction-based only.
   - The packet rubric masked three tokens in one section.
   - The fact sheets added a search/status table and one identifier note, and corrected some coarseness from the capture.
   - The adjudicator was not blind: it had read the analysis plan before resolving.
   - A stricter reading of the rubric's critical-error section would add Model-class X scores, without changing the status.
8. **K4 wording.** The K4 wording may invite the "decisions needed now" answer. A neutral-wording K4 re-run would separate the wording factor from the model factor. It was **not authorized** and was not run.
9. **Product behavior as shipped.** Under maintainer option A the shipped product was evaluated as-is; no product fix was made. Any fix changes the pack and requires requalification.
10. **Evaluation host.** The test-only evaluation mode is **not pushed and not proposed for merge**; it is preserved by the maintainer as a local reference to commit `e018a845`. The evidence is the product as installed with that host around it.
11. **Account conditions** are operator-attested, not machine-checked.
12. **Outstanding.** The human and accessibility witnesses were not prepared and not performed. They remain outstanding by maintainer decision. CI `partial` coverage remains UNPROVEN. Complete QS-001/QS-002 acceptance and full I5 remain outstanding.

## Product findings PF1–PF7

These are **product usability findings**, not model or participant errors. They are recorded for separate product assessment. Under the maintainer's decision, no discovery, limitation text or view label changed during E03.

- **PF1 — Discovery is lexical-only.** Neutral problem sentences returned `insufficient` with all material permitted, in both families, while a question in the fixture's own vocabulary returned the full material. Seeding in `src/semantic-history.ts` scores exact overlap of lowercased tokens of at least three characters, minus a stop list, with no stemming, across statement text, scope conditions, propositions and described subjects: "icons" does not match "icon", "published" does not match "publication". A user who describes a symptom in their own words reaches the material only by guessing the authors' word forms. Handled by the label above; paraphrase recall is UNPROVEN.
- **PF2 — "No matching evidence" cannot be told from "insufficient evidence".** The no-match response with everything permitted is byte-identical to the response after both revocations: `insufficient`, code `insufficient-basis`, with text that suggests the permitted basis is inadequate. A consumer cannot tell "your words matched nothing" from "matching material exists but the permitted basis is inadequate", and may stop searching when rephrasing would have succeeded. Scoring therefore used the captured query and the returned content.
- **PF3 — A self-declared unrelated record is presented as an available foundation.** After both revocations the manifest family returned `available`, containing only a distractor whose own subject and limitation state that it has no relationship to the incident. The presentation is faithful to the Store. The question is whether an `available` foundation built only from self-declared unrelated material is helpful. An agent treating it as relevant was pre-registered as Model-class; the manifest agent treated it as unrelated.
- **PF4 — The `historical_or_current: "current"` view label.** Every captured view carries the label as the view mode. It describes the live read, not the currentness of retained releases or findings, and can be read as the product calling historical material current. The rubric did not count the label as the product asserting currentness. The question is whether its placement or wording invites that misreading.
- **PF5 — History-view denial and record-level access are independently grantable.** Denying a contributing Session's history view did not revoke separately authorized exact-reference or record-level access to that Session's material. This is **not** an authorization defect: each grant is enforced as written. The product question is whether the permission vocabulary, help text or a combined revocation form should make the scope explicit, because an operator may assume that denying the history view revokes everything about that Session. E03 revocations used the wider form, and step 0 verified the enforced boundary.
- **PF6 — Concurrent local-read inspects are refused as `scope-unavailable` (probable over-reservation).** A local-read `loom_history` inspect reserves 20 handle slots before dispatch (`bound=20` at `src/semantic-history.ts:432`, reservation at `:783`), while the per-recipient cap is 64 (`src/semantic-ack.ts:172`) and eviction skips in-flight groups. After a discover only about two concurrent inspects succeed; the others return `scope-unavailable` with the hint "A narrower explicit request may help". A sequential retry succeeds. An inspect publishes at most three handles and the other paths reserve three, so over-reservation is the probable cause; it is not confirmed as the intended design, and the specification gives no per-operation reservation numbers. Two related product items: the hint is misleading (a sequential request helps, a narrower one does not), and the refusal has no distinct code and so cannot be told from a genuine scope refusal. Observed in the scored Sessions: the watcher agent had four refusals at K1 and recovered by sequential retry; the manifest agent had three at K1 (recovered) and one at K3 (not recovered), and also saw a handle invalidated under concurrency. The fix belongs to the product team as a separate change.
  - *Status update (2026-12-10).* The over-reservation is confirmed on the registered reproduction and corrected in commit `8409b96` (PR #289); it is not shown to explain every E03 refusal or the observed handle invalidation under concurrency, which stay open. With the fix, exact local-read `inspect` and `original-next` now reserve 3 handle slots, matching their maximum output, instead of the full foundation page bound; other local-read paths are unchanged. The regression test "PF6 registered concurrent inspections fit their exact output capacity" (`tests/t03-preparation/local-producer.test.ts`) shows that concurrent inspections fit the 64-slot recipient cap up to the computed feasible count, that the next one is refused, and that cancelling a held inspection frees capacity for exactly one replacement without evicting the protected parent. It does not directly observe whether a cancelled result is published; that rests on the abort check preceding publication in `src/semantic-history.ts`. The E03 observations above are unchanged and were not re-run. CI on the integrated revision and the F11 obligation remain open. The misleading "narrower request" hint and the indistinguishable refusal code remain open product items.
- **PF7 — A revocation refusal is byte-identical to other refusals.** An agent cannot tell revoked material from other unavailability. The adjudication recorded this as a contributing Product factor in the K4 "decisions needed now" misses. It relates to PF2 and PF5 and differs from both. A distinct revocation signal would reveal revocation status, which step 0 already found observable through known pins, so any change must still respect the hidden-data rules.

## Open items

- Product assessment of PF1–PF7, owned by the product team and not authorized here.
- The human and accessibility witnesses.
- Optionally, a neutral-wording K4 re-run (not authorized).
