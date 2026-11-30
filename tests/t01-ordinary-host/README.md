# T01 — Ordinary native invocation and prompt audience

**Qualification only; do not merge or enable production.** Governing [T01 assignment](https://github.com/bateau84/loom/issues/227#issuecomment-7294128661), baseline `673ebbfbb82170e7683a337bfc4e63d300fa1120`, [ARS-018 §§5–7](https://github.com/bateau84/loom/blob/673ebbfbb82170e7683a337bfc4e63d300fa1120/docs/architecture/spec/ars-018-semantic-engineering-interfaces.md#5-foreground-bounds-and-native-permission-behavior), [ARS-019 §4](https://github.com/bateau84/loom/blob/673ebbfbb82170e7683a337bfc4e63d300fa1120/docs/architecture/spec/ars-019-independent-permission-admission.md#4-independently-meaningful-retained-knowledge-increment).

## Reused evidence and decisive gap

- A02.2 [run 46434063369](https://github.com/bateau84/loom/actions/runs/46434063369): eight actual scalar assertion scenarios, exact-group success/zero-ask preallow, distinct stage and final requests, feedback rejection versus termination. Not human consent, audience or source release.
- H1 [run 46434548467](https://github.com/bateau84/loom/actions/runs/46434548467): 30/30 transport assertions; text/attachments reach provider/native history, same-operator fork copies data. H1 remains unavailable. [H1.1](https://github.com/bateau84/loom/pull/272#issuecomment-7289385544) establishes source limitations.
- R06.1 [run 46400356308](https://github.com/bateau84/loom/actions/runs/46400356308): 44/44 bounded native history checks. General native history access and persistence do not enforce per-source disclosure policy.

The pinned host [Tool.Context](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/schema/src/tool.ts#L34-L52) identifies Session, agent, message, call, Code Mode and explicitly marked automation. An absent automation marker is not a foreground human attestation. [Prompt admission](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/core/src/session/prompt.ts#L30-L90) accepts user-shaped input through the same public interface; `steer`/ `queue` describes timing, not authenticated human origin. [Permission.Request](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/schema/src/permission.ts#L26-L54) includes exact resources and metadata. [Event subscription](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/protocol/src/groups/event.ts#L43-L75) is across server locations, [feed](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/server/src/event-feed.ts#L48-L82) filters by event type, not Session recipient; [pending list/get/reply](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/server/src/handlers/permission.ts#L21-L84) use request/Session identity, not independent principals. [Server middleware](https://github.com/anomalyco/opencode/blob/fc31a485317970bcf6be7b431a9830aaef875731/packages/server/src/middleware/authorization.ts#L75-L108) gates server access.

T01 tests the unproven audience edge with two actual authenticated subscriptions, one synthetic operator, in both direct and Code Mode. A natural default-location question is submitted through the normal API, with no source IDs or authority flag. Exact synthetic stage and final asks, actual inner/outer identity, actual return and next local provider request are observed; preallow and terminal reject controls are included. The scripted prompt and replies prove mechanics only, not consent. No production Loom plugin loaded. No HTML/file/native history transport repetition, no protected input, no external model or secrets, no protected release/custody claim. A successful workflow means only mechanics observed. Failure/setup error means unproven, not automatic host impossibility.

## Actual client/operator qualification (not executed by CI)

Use the exact candidate checkout and a disposable Linux terminal/profile, with the repository's pinned Bun and Node 22. Do not attach to a real engineering server or inherit credentials.

```sh
bun install --frozen-lockfile
HOST="$(mktemp -d)"
npm install --prefix "$HOST" --no-audit --no-fund @opencode/cli@2.4.2
python3 tests/installed_t01_ordinary.py --repository "$PWD" \
  --opencode "$HOST/node_modules/.bin/opencode" \
  --report-directory "$HOST/interactive-evidence" --interactive
```

In fresh ordinary Sessions select t01-reader-ask (Code Mode), then t01-direct-ask. Enter the question naturally: **What did the earlier correction establish here?** Observe actual native prompts, identify which tool/outer call presents them, decide stage and final requests independently, observe result and return. Repeat fresh Sessions for reject, cancellation and the allow profiles. Record client build, actual input and user purpose, native prompt audience (including server event and pending API, trusted plugins/clients/operators and autoaccept), original source/representation/use authority, actual account/provider, intended retention/lifecycle and excluded audiences. Native identity and a user-shaped prompt alone do not establish purpose. A scripted model cannot prove fresh agent reasoning. No actor-supplied flag, autoaccept, previous request, synthetic policy or proof supplied by the harness may be credited as existing production authority.

The interactive run preserves only synthetic audit and exit; the human must record actual observations separately. A production positive profile requires existing owner/deployment authority for **all** reachable ordinary recipients and retention paths or supported enforceable exclusions. This probe cannot establish a general source-specific provider or future custody gate. ARS-018 §7 remains normative: withhold unknown/excluded recipient, provider, retention, inspect-only/Store-only, or protected-fence dependent material before matching and native return. Prior authorized copies are not permission for new release. Do not add a new ACL or production activation to resolve this gap.

## T02 handoff

No eligibility grant from this fixture. Reader/rollback inventory and legacy-safe independent regression preparation may proceed. Enriched activation and final positive reader release depend on actual existing-authority profile and supported foreground/prompt audience. Missing profile/authority -> maintainer/source owner; missing supported provenance or prompt/retention exclusion -> native host owner with Architect. Do not repeat broad research, treat safe refusal as product acceptance, or weaken ARS-003/Q5, H1/H2 or #227.
