---
type: Anchor
title: "Trustworthy semantic engineering knowledge"
description: "Accepted product direction for meaningful engineering history, transparent evidence capture and deterministic semantic guardrails."
tags: [loom, semantic-engineering, evidence, knowledge, guardrails]
timestamp: 2026-12-13T00:00:00Z
---

# Trustworthy semantic engineering knowledge

**Status:** Maintainer-accepted product direction (R01, 2026-11-30),
integrated through [PR #265](https://github.com/bateau84/loom/pull/265) at
[`d9b4f38e`](https://github.com/bateau84/loom/commit/d9b4f38eb538f95c954025deac43607d2152467d).
This records integration of the direction, not independent specification
acceptance, delivered capability or approval of a technical solution.

## Context and intended outcome

Loom should help humans and authorized agents understand engineering work,
not merely collect records and organize tasks. Its retained knowledge should
explain what was intended, what happened, what was learned, what supports
those conclusions, and what remains relevant now.

An unfamiliar agent should be able to recover useful context, coordinate with
other agents and make informed decisions without reading every conversation
or depending on another agent's memory. Humans should be able to inspect and
challenge the same evidence. Maintainers should be able to evolve Loom's
learning capability on a trustworthy foundation.

A native OpenCode Session is sufficient for ordinary engineering work. An
Action retains a goal; a Plan expresses intended work; an established objective
can identify a broader engineering trajectory. None is a prerequisite for
conversation, delegation or useful history. Do not invent missing work scopes
to make the history appear complete.

## Meaning and authority

Preserve the meaningful relationships between:

- User intent, assignments, Sessions, dispatches, input admissions and execution
  attempts.
- Requirements, obligations, decisions, historical WorkRefs and artifacts.
- Observations, findings, corrections, review mandates, assessments and
  verification of the actual subject and revision.
- Earlier conclusions, contrary evidence, later interpretations and their
  current applicability.

Reuse existing identities and source owners. Establish factual relationships
automatically when supported by native lifecycle evidence or another trustworthy
source. Ordinary native delegation should participate without requiring a
Loom-specific dispatch route or recurring manual bookkeeping.

A Session is a container for conversation and execution. A dispatch is a parent
invocation requesting delegated work. An input admission establishes that a
particular input was accepted into the recipient Session; a request or dispatch
alone does not establish admission. An execution attempt is actual effort
against its work scope, not proof of admission, completion or success. These
identities and events are distinct: a reused child Session is not a new
invocation identity by itself, and admission does not establish that work was
performed. Missing or ambiguous attribution remains qualified rather than guessed.

Agents interpret the meaning, relevance and implications of evidence. Loom
should deterministically check facts it can establish, reference identity,
relationship validity, authority and applicable domain constraints. A valid
record or relationship is not proof of its assertion, correctness, causation,
independence or approval. Reported completion is not verified acceptance.
An authored association is not a host observation; a requested review scope is
not proof of inspection; a newer interpretation is not automatically truer.

Keep observation, authored statement, interpretation, verification and uncertainty
distinguishable. Preserve originals and the basis of later corrections. Current
intent must not relabel historical work, and a later contrary finding must not
erase the earlier conclusion.

## Completion conditions

The semantic foundation is adequate when representative real engineering work
demonstrates all of the following:

- Planned and unplanned work can be understood through its supported factual
  relationships. Representative ordinary native delegation positively demonstrates
  that Loom automatically establishes discoverable, evidence-supported
  relationships between dispatches, recipient Sessions, admitted inputs and
  participating execution attempts, without a Loom-specific dispatch route or
  manual reconstruction. Merely exposing child Sessions with all participation
  unknown is insufficient. Concurrent or reused child work, interruption and
  unsupported, ambiguous or missing evidence remain correctly qualified.
- An unfamiliar authorized agent and a human can discover relevant context,
  follow a finding through correction and scoped verification to permitted
  originals, and see earlier conclusions and material contrary evidence.
  They need not enumerate every record first. Equivalent views preserve the
  same meaning, provenance and coverage, including uncertainty.
- Operations that violate established reference or authorization constraints
  are rejected as those constraints require. Within existing recording and
  access rules, uncertain or unsupported authored claims, including suspected
  relationships, can be retained with explicit qualification without becoming
  established facts or verified outcomes. A failed check cannot silently grant
  authority. Additional rejection policy remains a maintainer decision.
- A later Session can recover the applicable decision basis after changed
  intent, later evidence or supported recovery, without losing the original
  history or presenting unavailable material as absent or verified.
- Ordinary engineering remains usable without optional organization or
  analysis. The added capabilities support real coordination and decision
  making without transferring routine capture work to the user or agents.

These are product outcomes, not a new workflow gate or an exhaustive test
specification. Existing requirements and qualification boundaries remain
applicable. Runtime implementation, independent verification and human
acceptance are separate from acceptance of this Anchor's direction.

## Boundaries and trade-offs

- **Autonomy:** OpenCode retains execution, native delegation and permission
  authority. Users and agents retain professional judgment and optional
  organization. Deterministic checks enforce established constraints, not
  preferred engineering rituals or unapproved decisions. Loom is not a
  mandatory workflow engine.
- **Managed working data:** Loom may track ownership and lifetime for directories
  and linked Git worktrees it creates under native permission. Scratch serves one
  operation; work preserves resumable state until its owning work is resolved and
  needed outputs are retained, or explicitly discarded with a reason. Session end,
  age or a completion label alone does not permit deletion. This is a narrow
  resource-lifecycle capability, not general Git authority, a filesystem sandbox
  or a new orchestration engine.
- **Disclosure:** More connected knowledge can expose sensitive relationships,
  counts or conclusions even without original text. Discovery, derived views,
  transfer and retention remain subject to existing source and recipient
  authority, including after recovery. A relationship grants no access.
  Ordinary authorized inspection for engineering knowledge does not require
  broader protected-source handoff or Evaluator execution qualification. Inspection
  authority does not authorize transfer to another execution recipient; protected
  transfer remains subject to its existing recipient-specific release and
  qualification obligations. Automatic capture does not authorize expanded
  raw-data collection.
- **Trust:** Prefer explicit unknowns to confident but unsupported joins.
  Navigation and validation must not turn plausible statements into facts.
  Historical evidence, corrections and source limitations remain inspectable
  within authorization; users must not have to trust an unexplained verdict.
- **Maintenance:** Added semantics should justify their cost through useful
  discovery and fewer avoidable errors. Reuse established meanings and owners
  rather than requiring duplicate entry or competing sources of truth.
  Keep ordinary work usable when optional knowledge processing is unavailable;
  do not bypass established authority or integrity checks to achieve that.
- **Learning:** Preserve the existing isolated Session-learning, frozen
  population, interpretation and recovery foundation. Defer learning-loop
  expansion beyond the existing #227 commitments until semantic adequacy is
  demonstrated. This deferral neither cancels nor satisfies outstanding #227
  obligations, nor adds a blanket prerequisite to addressing them. Their
  existing dependencies, authorization, qualification and acceptance conditions
  remain in force. Production inference remains subject to those boundaries;
  this Anchor grants no execution authority.
  Knowledge may support recommendations, not self-authorized policy or system changes.

No ontology platform, graph database, RDF, OWL, SHACL, storage model or new
runtime component is selected here. Varde and Leash are outside this scope.

## Reserved maintainer decisions

The following are unresolved policy refinements, not newly accepted requirements.
Existing authority and guarantees remain in force pending any explicit change.

- Which additional consequential semantic inconsistencies should prevent a
  Loom operation, and which should remain inspectable warnings or qualified
  knowledge? Do not relax existing rejection or disclosure rules.
- Should knowledge discovery extend beyond currently authorized source/project
  boundaries, and under what explicit sharing, capture and retention policy?
  No expansion is authorized by this Anchor.
- What real-work evidence and maintainer acceptance will justify learning-loop
  expansion beyond existing #227 commitments? The completion conditions above supply
  the purpose; no numeric threshold or production activation is assumed.

## References

The maintainer's R01 assignment on 2026-11-30 is the authority for the new
direction. The [R01 product-direction provenance record](https://github.com/bateau84/loom/pull/265#issuecomment-7264622500)
preserves a repository-facing summary of that direction and its origin, not a
transcript or acceptance of this document. The existing corpus supplies
established meanings and constraints;
these references do not claim that the Anchor was an earlier requirement source
or that historical designs have all been qualified.

- [Implementation boundaries](/docs/architecture/design/ard-001-implementation-boundaries.md),
  [reported progress and contextual questions](/docs/architecture/design/ard-003-collaboration.md)
  and [useful context](/docs/architecture/design/ard-004-context-relevance.md):
  optional coordination, historical WorkRefs and bounded context.
- [Managed scratch and work](/docs/architecture/design/ard-020-managed-workspaces.md):
  the maintainer's 2026-12-13 extension for owned working data, distinct from the
  earlier R01 provenance and from general Git or execution authority.
- [Evidence pairing and capture recovery](/docs/architecture/design/ard-005-evidence-reliability.md),
  [native execution and review evidence contracts](/docs/architecture/spec/ars-001-learning-native-evidence-spec.md)
  and [concern interpretation](/docs/requirements/obligation-contracts/concern-records/oc-001-concern-interpretation-and-agent-duties.md):
  attribution, uncertainty, review basis and qualified findings.
- [Learning BR-010](/docs/requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md)
  and [connected engineering trajectories](/docs/architecture/design/ard-009-learning-connected-trajectories.md):
  shared navigation and attributed relationships.
- [Protected source and derived-report access](/docs/requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md),
  [native original-source history and authorized release](/docs/architecture/spec/ars-003-learning-native-source-handoff.md),
  [cross-session delivery authorization](/docs/architecture/decisions/adr-001-cross-session-delivery-authorization.md)
  and [alpha operating policy](/docs/user-docs/operating-policy.md):
  disclosure, authority and existing recovery limits.
- [Session evaluation and incremental learning](/docs/architecture/design/ard-018-session-evaluation-and-incremental-learning.md),
  [durable Evaluator interpretations](/docs/architecture/design/ard-017-learning-evaluator-interpretations.md),
  [production execution authority](/docs/architecture/spec/ars-014-learning-retrospective-execution-authority.md)
  and [issue #227](https://github.com/bateau84/loom/issues/227):
  preserve the merged #263 foundation and remaining qualification obligations.
