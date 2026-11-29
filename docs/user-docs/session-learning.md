---
type: Playbook
title: "Evaluate an ordinary Session"
description: "Select a Session, inspect and freeze its foundation, and read bounded learning outside the conversation."
tags: [loom, learning, sessions, walkthrough]
timestamp: 2026-11-28T00:00:00Z
---

# Evaluate an ordinary Session

You do not need to create an Action, Plan or objective. Use the actual Session ID returned by native discovery. Evaluation and learning reports remain outside that engineering conversation.

## Inspect and freeze a foundation

Call `loom_review` with `operation:"establish-subject"`, `target:{kind:"session",id:"ACTUAL_SESSION_ID"}`, and your question. The default cutoff is point-in-time. To select a recorded completion, use `cutoff:{kind:"recorded-completion",record_id:"ACTUAL_COMPLETION_RECORD"}`. Neither option verifies that the work succeeded.

Copy the returned `preview` request into `loom_history`. Add `response_format:"html"` for the human view. Inspect all pages using `navigation.next`, and use each member's `inspect` request to open its exact source before freezing. An initial preview containing only target/question is also read-only; it returns an establishment request rather than a freeze request.

After inspection, send the exact returned `freeze` request to `loom_review`. Membership and source versions are pinned. Later continuation needs a new subject or automatic increment. Source permission and current availability are checked again when reading; a frozen reference is not an access grant. An empty selection cannot be frozen for evaluation.

For the separate preparation/retrieval audit, use the returned `activity` request or `history subject-activities` with the exact subject ID/hash. Failed reads are audit material and are not evidence that the engineering attempt failed.

## Read accumulated learning

`loom_insights` with `operation:"learning-progress",response_format:"html"` shows the calling Session's coverage and saved increments. Open a report's exact request, then retained concerns and their original-source requests. `learning-source` fragments have a complete `next` request; use it instead of enumerating histories.

“Processed through the observed boundary” means the learning cursor caught up. It does not mean the Session, its running descendants or its goals are complete. Resumed work moves the observed frontier beyond committed coverage. Failed/cancelled processing retains the previous successful cursor.

Deterministic processing uses coalesced native events, idle opportunities and startup catch-up. Configure `learning.max-sources` and `learning.coalesce-ms` for bounded quanta. `learning.incremental:false` retains the legacy Stage3 processing mode for existing qualification/workflows.

Engineering work delegated through `loom.dispatch` can join the Session's evidence foundation. Supply the native agent, description and prompt; no Action, Plan or objective is required. The native host still owns permissions and delegation depth. An optional `session_id` reuses an already settled owned child, with a separate evidence interval for the new assignment. Grandchildren preserve the dispatch that assigned them. A return from delegation does not by itself establish completion or success.

Previews and reports show those relationships, their processed evidence boundaries and unresolved work. Each child advances independently, so a finding cannot be skipped merely because the parent has continued. Source links open the exact selected original. Running or uncertain assignments remain visible gaps. A child launched outside the owned route has no established engineering purpose and reports `learning-purpose-unavailable`; its ordinary instructions, context and original records remain available. An agent name or prompt label cannot resolve that uncertainty or invent historical goal membership.

Completed assignments leave the active processing page. Their findings, reports and original-source links remain available in history, and later assignments continue in new bounded pages. An unfinished page keeps its selected assignments until their saved boundaries are processed, so a newly uncertain assignment cannot displace earlier work. New assignments wait for a subsequent page, and current source permissions are still required on every increment. The 64-dispatch limit applies to one selected scope, including necessary ancestors and unresolved relationships, rather than accumulated lifetime history. If current work or required retained context cannot fit, progress explains the block and preserves the earlier successful boundary and authorized reports.

Loom owns background learning. You do not need to assign an Evaluator or coordinate its helpers in the engineering conversation. Admitted learning runs use a separate native root; its helpers, failed retrievals and resource accounting remain there. Automatic reports stay in Loom's dashboard and authorized readers. Ordinary engineering and learning may use the same native agent identity because the execution relationship establishes their different purposes.

A paused frozen increment retries the foundation it already selected. A newly created child with denied access does not become a dependency of that old increment. Revoked permission for a selected source or an earlier finding retained in the report still blocks retrieval. A later increment considers the new child under its current permissions.

Model interpretation is optional and disabled by default. It requires a pinned method and resource policy, and independently qualified execution authority. This candidate deliberately does not connect production authority. The dashboard reports that limitation; deterministic learning still works. A successful interpretation has a separate authorized S5 read request with its own evidence boundary.

A stronger admitted Evaluator may read earlier reports and selectively inspect their original evidence. Earlier interpretations remain immutable. Context references preserve them; explicit corrections can supersede or contest them. A passing correction is not another independent objective.

## Source limits

Use the returned supported requests. Do not crawl native implementation files, caches or unrelated histories when a source owner reports denied or unsupported access. Historical native bodies, protected transfer and model resource accounting retain their existing upstream requirements. Unknown relationships stay unknown. Consult [the interface contract](../architecture/spec/ars-015-session-learning.md) and [qualification](../architecture/qualification/session-learning-rebuild.md) for exact limits and remaining acceptance work.
