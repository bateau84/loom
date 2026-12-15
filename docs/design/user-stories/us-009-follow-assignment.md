---
type: User Story
title: "US-009 — Follow an assignment through correction and verification"
description: "Identify contributors, understand parallel work and check the scope of a reported result."
tags: [loom, engineering-history, evidence, agents]
timestamp: 2026-12-15T00:00:00Z
---

# US-009 — Follow an assignment through correction and verification

**Actor and trigger:** An engineer reviewing a failed attempt sees that two
agents investigated related symptoms. A later report says the fix passed.

**Goal:** Understand who was asked to do what, the evidence they used, how the
diagnosis changed and which checks actually ran, without reading the main chat.

**Observable success:** The engineer can explain each contribution, follow a
supported child relationship, inspect the relevant permitted original and
return to the finding. They distinguish recorded assignments, returned reports,
tool results and missing evidence, including when attribution is uncertain.

## Derived from

- Operator request for the team, dispatch prompts, returns, tools and skills,
  excluding the primary chat transcript, 15 December 2026.
- [Understand engineering work (US-001)](us-001-understand-engineering-work.md)
- [Layered engineering history (BR-010)](../../requirements/requirements/learning-retrospectives/br-010-layered-engineering-history.md)
