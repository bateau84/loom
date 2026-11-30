---
type: Behavioral Requirement
title: "BR-003 — Reject established semantic invalidity"
description: "Enforce established domain constraints without upgrading professional judgments or uncertain facts."
tags: [loom, semantic-engineering, evidence, requirements]
timestamp: 2026-11-30T00:00:00Z
---

# BR-003 — Reject established semantic invalidity

**Priority:** Must if accepted. **Status:** Proposed S01 requirement, derived from maintainer-accepted direction; not yet an accepted obligation or demonstrated runtime capability.

**Statement:** When an applicable existing obligation or a qualified established domain constraint makes a Loom semantic operation invalid, Loom shall deterministically prevent that invalid operation from succeeding in its invalid meaning. When a relationship or assertion is not established, Loom shall not present it as confirmed fact merely because its representation is structurally valid.

**Acceptance criteria:**

- A reference represented as exact cannot resolve to a different known original, author, invocation, subject version or scope. Reject an operation that requires an established exact reference if available authoritative evidence proves it invalid. If the reference cannot be resolved or verified, do not certify exactness; distinguish uncertainty or source restriction from established invalidity.
- Existing rejected references, invalid scope/identity, unsupported authoritative attributions and unauthorized operations retain their rejection and failure semantics. No successful response, partial publication, later repair or fallback may misrepresent the invalid assertion or disclosure as an established success.
- An otherwise permissible attributed hypothesis, concern, contested assessment or proposal may remain inspectable with its actual status. Structural conformance, valid citations, repetition, recency, agent role or an authorized author do not establish truth, causation, independent origin, applicability, approval or verification.
- Structural relationship validation (including type/cardinality checks and graph reachability) can establish only the declared structural fact within its qualified input scope. A valid link, inverse, absence of findings or coverage count does not establish requirement satisfaction, governing authority, applicability, independent evidence or comprehensive discovery. Do not certify or reject a semantic operation on an asserted absence of an applicable obligation when relevant discovery coverage or rule inputs are unestablished. Existing fail-closed authority and mandatory exact-reference checks remain in force; missing inputs do not permit proceeding when an existing rule requires them.
- The deterministic decision concerns a known constraint and its supported inputs; a reader can distinguish an invalid operation from unavailable evidence or an unresolved engineering judgment, within disclosure authority. Do not make unsupported material inaccessible merely to make a validation result appear complete.
- No additional blocking policy, professional-judgment gate, mandatory check before native execution, automated defect diagnosis, or new authority is implied. Additional rejection-versus-advice decisions are reserved (D5).

**Verification semantics:** Exercise a valid known historical reference; an established wrong revision or invocation; a permitted authored but unsupported claim; an unresolved reference after compaction; and a protected source denied to the recipient. Include a forged evidence citation, an authored attempt to claim host observation, a newer assessment without demonstrated new scope, a structurally valid design-alignment link with no verification, and an empty or incomplete documentary scan. Distinguish proven invalidity from an unresolved reference, an unestablished absence and an advisory structural finding. An operation governed by an existing rejection must not succeed; the honest attributed hypothesis remains readable where allowed, and unavailable source material remains unverified. Compare readback after failure and retry; no invalid established relationship or unauthorized disclosure may appear as accepted.

## Derived from

- [Trustworthy semantic engineering knowledge](/docs/anchors/semantic-engineering.md) — merged R01 Anchor (#265), maintainer-accepted direction; implementation and qualification remain separate.

- Maintainer-accepted S01 direction: deterministic rejection of established invalidity, trustworthy meaning and preserved professional judgment; no expanded gate authority.
- [Learning BR-001 — attribution](/docs/requirements/requirements/learning-retrospectives/br-001-preserve-execution-attribution.md), [BR-004 — review basis and verdict](/docs/requirements/requirements/learning-retrospectives/br-004-preserve-review-basis-and-verdict.md) and [Concern OC-001 — concern interpretation](/docs/requirements/obligation-contracts/concern-records/oc-001-concern-interpretation-and-agent-duties.md): existing concrete protections.
- [Learning OC-003 — protected source and derived-report access](/docs/requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md): existing authority is not relaxed.

## Depends on

- [OC-001 — attributed assertions and evidence](/docs/requirements/obligation-contracts/semantic-engineering/oc-001-attributed-assertions-and-evidence.md).
- [OC-002 — historical scope and applicability](/docs/requirements/obligation-contracts/semantic-engineering/oc-002-historical-scope-and-current-applicability.md).

## References

- R02 §§6–9 (existing selective semantic validation and provenance; no logical-entailment claim), R04 §11.4.
- R05 §§4–5, 9, 11 (structural validity and incomplete inputs); R06 §§8–9, 13 (source-specific authority and identity do not follow from successful search or permission assertions).
