---
type: Qualification Report
title: OpenCode 2.5.1 adoption candidate
description: Moves the single qualified host from OpenCode 2.4.2 to 2.5.1 and keeps SDK 2.4.2; installed qualification pending.
tags: [opencode, upgrade, compatibility, qualification]
timestamp: 2026-12-18T00:00:00Z
---

# OpenCode 2.5.1 adoption candidate

Status: **UNPROVEN, local candidate only.** Branch `opencode-2.5.1-candidate`,
based on Loom main `697b82738816d3700f5292ddf02a41a0dbbb22a2`. It has not been
merged or pushed, and no CI has run on it. Adoption is a separate user decision.
The [2.4.2 compatibility candidate](opencode-2.4.2.md) and the evidence recorded
against 2.4.2 remain historical records.

**Current host policy.** This record describes the adoption candidate as it
was. Its single-host policy and its `QUALIFIED_OPENCODE_HOST` constant are
**superseded** by [ADR-012](../decisions/adr-012-opencode-host-compatibility-profiles.md),
implemented in the local, unpublished runtime commit `f37733f`: `src/host-version.ts` now holds a
frozen table of per-version profiles, and each host-gated capability asks
whether the profile of the exact reported `ctx.app.version` lists it. OpenCode
2.5.1 has a profile listing all four capabilities (`dashboard-placement`,
`dashboard-family`, `semantic-native-read`, `request-local-routing`); 2.6.1 has
a candidate profile listing the two dashboard capabilities only (see the
[OpenCode 2.6.1 compatibility profile](opencode-2.6.1.md)). The statements
below that name the constant are kept as the record of the adoption and are
marked where they no longer describe the code.

## Policy

- Exactly one qualified host: OpenCode **2.5.1** (upstream tag `v2.5.1`,
  `d98c6c183c72d0f9aa66108721b2a27c04936df2`). Host-gated native capabilities
  fail closed on any other reported `ctx.app.version`, including 2.4.2 and
  2.5.0. Loom does not support two host versions at once. *Superseded by
  ADR-012 (implemented in the local candidate, see "Current host policy"): exact per-version profiles
  of reviewed builds, each listing the capabilities qualified for it, so that
  2.5.1 (all capabilities) and 2.6.1 (dashboard only) are admitted together in the
  implemented local candidate (the published baseline `449df227` still admits
  only 2.5.1; the 2.6.1 results are recorded for stated scopes in its record and are not a release qualification).
  The fail-closed rule for any version without a profile listing the capability
  is unchanged.*
- The plugin SDK stays at `@opencode/plugin@2.4.2`; no incompatibility has been
  found that requires a change. The host version and the SDK version are
  separate identities.
- Version sources: `src/host-version.ts` for the runtime gates (at adoption the
  constant `QUALIFIED_OPENCODE_HOST`; now the `HOST_PROFILES` table),
  `tests/host_versions.py` (`HOST_VERSION`, `SDK_VERSION`) for the installed
  harnesses, and `package.json` for the SDK. Tests
  (`tests/test_host_versions.py`) require `HOST_VERSION` to be a profile in
  `src/host-version.ts` that lists all four capabilities, require `SDK_VERSION`
  to equal the `package.json` dependency, and require every workflow's
  `@opencode/cli@…` install to equal `HOST_VERSION`.

## Changes

- Runtime gates in `src/semantic-native-read.ts` (native ledger read) and
  `src/request-local-model-routing.ts` (request-local selection candidate)
  compared against `QUALIFIED_OPENCODE_HOST` at adoption; they now ask
  `hostCapability(ctx.app.version, "semantic-native-read")` and
  `hostCapability(ctx.app.version, "request-local-routing")`. Tests show 2.4.2,
  2.5.0, 2.5.1-dev, 2.5.2, an empty value and a missing value are refused, and
  that 2.6.1, which has a dashboard-only profile, is refused for both
  capabilities (`tests/host-version-gate-native.test.ts`,
  `tests/request-local-model-routing-native.test.ts`).
- Installed harnesses check the host against `HOST_VERSION` and check the
  installed SDK against `SDK_VERSION`. Before this change, several harnesses
  reused one `HOST` constant for both checks.
- Every workflow installs `@opencode/cli@2.5.1`, and `--expect-sdk-version`
  stays `2.4.2`.
- The installed-questions `session.get` read-denial applicability was
  re-inspected at tag v2.5.1. `session.get` still does a direct store lookup with
  no selective read access control. The 2.5.1 closed-worker `requireOpen` check
  guards prompt and run paths, not `get`. This is source analysis, not installed
  execution.
- The focused compatibility witness `tests/installed_opencode_242.py` with
  `tests/opencode-242-host/` becomes the witness for the qualified host. Its
  fixture gated on `QUALIFIED_OPENCODE_HOST` at adoption; it now pins its own
  `FIXTURE_HOST` (`"2.5.1"`, `tests/opencode-242-host/server.ts`). The file names are kept
  because retained receipts and the 2.4.2 record refer to them.
- [ARS-013](../spec/ars-013-tool-discovery.md) now records fifteen registered
  tools and the 2.5.x Code Mode catalog, which shows `loom (15 tools, none
  shown)` and relies on `search`.

## Not requalified by this candidate

The following historical source inspections, declarations and observations are
not requalified for 2.5.1 merely by changing the runtime target or accepting a
receipt label:

- Historical source pins: `installed_native_review.py` `SOURCE_REVISION` is
  2.4.2 (`fc31a485`), while `installed_historical_evidence.py` `UPSTREAM` is
  2.3.0 (`a6b15d33`). Their reports distinguish these source inspections from
  the expected runtime host. The 2.4.2 permission and Session source links in
  ARS-017, ARS-019, ARD-019 and related documents remain historical.
- `tools/native_evaluator_qualification.py` accepts the 2.5.1 receipt label
  as well as 2.2.6, 2.3.0 and 2.4.2. Label admission does not itself establish
  a 2.5.1 source inspection or installed qualification.
- `tests/test_native_request_identity_242.py` is an exact 2.4.2 declaration
  record.
- Comments in the harnesses that describe observed 2.4.2 host behaviour.
- T04 pending-call settlement is not proven. An independent installed run on
  candidate `724a7201af41b9fbecb2aa4aaa09689eca6fb403` observed before-final
  PASS and pending `HOST_PENDING_SETTLEMENT_UNAVAILABLE`: native outer abort,
  inner interruption and explicit rejection from one pending call to zero.
  This is bounded to that controlled owner and local provider, not proof of
  settlement or of production authorization.

## Required before adoption

Every installed workflow must pass on the exact candidate with an unmodified
2.5.1 CLI: host smoke and trust, questions plus the compatibility witness,
routing guard and acceptance, Stage 3/4 learning, historical evidence,
instruction variants, T04 and T05. Independent review is also required.
