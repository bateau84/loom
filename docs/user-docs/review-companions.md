---
type: Playbook
title: "Assessment and QA skill companions"
description: "Documents optional skill-based Assessment and QA companion loaders."
tags: [loom, assessment, skills]
timestamp: 2026-12-28T00:00:00Z
---

# Assessment and QA skill companions

Two read-only tools load different review instructions for the same installed skill.

| Tool | Required configured role | File returned |
| --- | --- | --- |
| `loom_assessment` | `assessment` | `ASSESSMENT.md` |
| `loom_qa` | `qa` | `QA.md` |

Both role IDs already existed in Loom's built-in role guidance. No new role,
agent, scheduler, approval stage or database schema is introduced.

## Configure the callers

Use actual native agent IDs in your existing private `.loom.yaml`:

```yaml
agents:
  reviewer:
    roles: [assessment]
  critic:
    roles: [qa]
```

These names are examples, not hard-coded identities. Any enabled native agent
mapped to `assessment` may use `loom_assessment`; any mapped to `qa` may use
`loom_qa`. An agent may have both roles. Keep its other roles when editing the
mapping. A role description or a Plan node's `roles` field does not assign a
role to the calling agent. Missing/disabled/wrong mappings deny the tool before
skill lookup. Configuration errors deny loading rather than trusting stale roles.
Changes are read on each invocation and checked again after native approval.
Instruction injection may be disabled without disabling an otherwise valid mapping.

## Choose companions at handoff

Pass the verified producer Session IDs with the artifact or revision under review.
At the start of review or adjudication, call `loom_history` for each known producer
Session using your own read permission.

```json
{"operation":"skill-loads","session_id":"PRODUCER_SESSION_ID"}
```

Each page lists distinct `skill_ids` and the individual load `observations`.
The page limit is 1–50. Follow `navigation.next` unchanged to keep the ledger cutoff.
A skill can recur across pages. In a reused Session, match observations to the
assigned work. Each observation includes the producer agent, available message
and call IDs, rendered content digest and an exact `source.query` for `loom_record`. The work reference reflects the start of
the call and can be null for older or unbound observations.

Check `context_comparison` before relying on a receipt. The native return
digest stays in `rendered_sha256`. A `same` sample matches that text at
Loom's next context hook. A `changed` sample can indicate shortened or
edited text. Follow `context_source.query` for the matching observation.
An `unknown` comparison has no usable sample at this cutoff. Even an exact
match cannot establish what reached the provider or what the producer used.

Select the recorded skills that apply to this review and add any domains the
requirements and artifacts call for. If there is no known Session, permitted
history or matching record, use the requirements and artifacts directly.
Automatic capture covers eligible native skill returns. Capture can be off, and
a direct file read can go unrecorded. A load record alone shows only that the
tool returned guidance.

Use each selected skill's exact ID directly with the companion loader. The
Reviewer uses `loom_assessment` to check conformance and obligations. The Critic
uses `loom_qa` to challenge plausible failures. Reading the practitioner skill
is optional when its method would help interpret the work.

### When the list is empty

Confirm the producer Session and work at call start. Check
`reader_capture.new_skill_receipts` for the host answering this request.

- `off` means this host is not recording new starts automatically.
- `degraded-until-restart` means new starts cannot support a paired receipt.
  One skipped or failed start, even a large input to a different tool in
  another Session using this database, can trigger this guard. Restart the
  affected OpenCode host process before a fresh probe. Reloading the plugin
  or switching Sessions does not reset it.
- `eligible` means the local guard currently permits new receipts. It says
  nothing about previous capture settings or a different producer host.

Check `skill_gaps` even when some receipts exist. It counts failed calls,
unpaired finishes, degraded and unfinished starts, and omitted returns
across up to 2,048 recent skill boundaries through the page cutoff. Counts
can overlap. If `truncated` is true, earlier records are outside this summary.
Its examples identify up to five omitted returns by source record, reason
and skill ID when known. Use a fresh read to check calls still in flight.

Check that automatic capture
was enabled and inspect authorized Session records for the native skill start,
finish, status and attribution. Search for `skill-load-gap` and open its source
to distinguish oversized, empty or unsupported content. Failed or denied calls,
unpaired finishes, opaque inner calls and direct file reads do not establish a
successful native return. Historical omissions cannot be reconstructed from a
current registry entry. Keep self-reports separate and choose review domains
independently when the evidence is incomplete.

## Load a lens

Call `loom_assessment` with:

```json
{"skill":"software-engineering"}
```

Call `loom_qa` with the same input to obtain the QA lens. Without Code Mode, each
direct tool call already returns Markdown with real newlines. In Code Mode, search
for the tool and use the exact callable path returned by search. The default result
is also Markdown; do not `JSON.parse` it. Request `response_format:"json"` only
when structured fields are needed (the parsed payload is under `result`).

For programmatic availability checks pass `{"skill":"software-engineering","response_format":"json"}`.
Read `result.available` only after a successful call. An available lens may mention
“unavailable”. A missing companion and a rejected permission request have different meanings.

When reading multiple independent lenses in Code Mode, do not return an array of
Markdown strings: OpenCode JSON-serializes the array, escaping its newlines in the
`execute` output. Return **one Markdown string** instead, keeping rejected calls
visible. For example, with the discovered `tools.loom.qa` path:

```javascript
const skills = ["SKILL_ID_1", "SKILL_ID_2"];
const settled = await Promise.allSettled(skills.map(skill => tools.loom.qa({ skill })));
return settled.map((r, i) => r.status === "fulfilled" ? r.value : "# QA lens failed: " + skills[i] + "\n\n" + String(r.reason)).join("\n\n---\n\n");
```

Use `tools.loom.assessment` for Assessment. A single string improves the displayed
text without requiring rich Markdown rendering in the host TUI. This is an output
presentation choice, not a change to loader permissions, content, or provenance.

Use an exact ID from OpenCode's current native skill registry. OpenCode 2.1.1
supports two local entry-file layouts, and Loom uses the selected native path:

- Directory skills: `<skill-id>/SKILL.md` — companions live beside `SKILL.md`.
- Flat skills: `<skill-id>.md` — companions live in the separate sibling
  directory `<skill-id>/ASSESSMENT.md` or `<skill-id>/QA.md`. A flat skill without
  that directory returns `available:false`, not an invalid-path error.

The separate folder for flat skills matters: their parent is a shared native
skill source and root-level `ASSESSMENT.md` or `QA.md` can be registered as
independent skills. Loom never borrows such a shared-root file for `opencode.md`
or another flat skill. Registry paths must match their native skill ID and use
one of these two forms, not an arbitrary Markdown file.

Native installation locations and precedence remain authoritative. Loom does
not fetch from GitHub, scan a hard-coded `~/.agents/skills` directory, bundle
engineering skills, or use caller-supplied paths. Symlinked installation
directories are supported; the companion must be a regular non-symlink file.
Loom's bundled `loom` skill uses `SKILL.md` and currently ships no Assessment or
QA companion; both tools report `available:false` for that skill.

The tool returns `skill`, `methodology`, `available`, and the resolved `path`.
An available companion also includes full UTF-8 `content` and `sha256` of the
source bytes. Files are reread, not cached. A missing companion reports
`available:false` with `reason:companion-not-found`, without content or a digest.
An unknown skill, invalid registry path, permission rejection, unreadable file,
nonregular file, invalid UTF-8, changed file during reading, or file larger than
64 KiB fails visibly. No partial/truncated lens or `SKILL.md` fallback is returned.

## Permissions and review meaning

The loader calls OpenCode's native `permission.assert` with action `skill`, the
selected skill ID, and the actual calling Session/agent/tool source. Native
allow/ask/deny behavior is preserved. It does not install permission hooks,
override rules, or turn a role into permission to use other native tools.
The location and role checks apply only to these companion loaders; this is
not a general filesystem sandbox or a claim that other allowed read tools are
blocked from reading the same files.

Under automatic capture, successful companion loads produce `companion-load-result`
observations in the assessor's Session. No Action or Plan is required.
Loading a file is not performing a review, proving independence, completing a
task, or producing a verdict. Record actual findings
separately with `loom_record` using `kind:assessment` or `kind:qa`.
Without an Action/selection, these verdicts are stored under the calling
Session. If the Session has another Action selected, add `"session_only":true`
to avoid attaching the review to that Action. Use `loom_context` with
`{"mode":"independent"}` to request an independent view even when no Action
exists. It does not erase prior conversation or prove reviewer independence.
Read the caller's Session records with `loom_record` operation `query` and
`session_only:true` (or `full_thread` with an explicit `session_id`).

See the [installed handoff qualification](../architecture/qualification/native-skill-returns.md).

## Verification

`bun test tests/review-companions-native.test.ts` exercises the public plugin's
registered tools, the real configuration loader, and real temporary files with a
simulated native registration/permission host. It covers separate lenses and
hashes, role checks and reloads, permission rejection/revocation, missing and
changed companions, unsafe inputs, symlinked installs, bounded file reads,
cancellation, and absence of Action/Plan/dispatch side effects.

`bun run typecheck`, `bun run test:core`, `bun run test:native`, and the existing
Code Mode search CI check validate the integration. A simulated permission
assertion test is not a live-host permission test or proof of independent review.
