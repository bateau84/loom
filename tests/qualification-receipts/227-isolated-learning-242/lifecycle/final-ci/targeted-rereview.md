# Targeted informed re-review of MAJOR-04 and MAJOR-05

Reviewed candidate: `5a0a4017d3e32395431b2674130698cf5be3e1a7`.
Review date: 29 November 2026.

**PASS within the supported automatic learning route. No remaining blocker was
found in the two corrected paths.** The review attachment concerned
`c2be56683027bec8985a1e4b8017768779febf7e`; remediation was already published
when this follow-up began. This turn made no runtime or test-source changes.

The integration owner traced MAJOR-04 and the registered progress/worker behavior.
A separately launched reviewer inspected MAJOR-05, historical interpretation,
retained authority and paired restore, and executed its own focused suites.
A second separate task inspected current-head CI metadata and logs.
All had the original findings in context. This is an informed re-review, not cold
acceptance or an exhaustive assessment of the complete PR.

## MAJOR-04: durable participant-only cursor progress

The corrected replay guard in
[AutomaticLearning](https://github.com/bateau84/loom/blob/5a0a4017d3e32395431b2674130698cf5be3e1a7/src/automatic-learning.ts)
also requires participant-from and participant-through cursors to be equal.
Meaningful participant movement therefore reaches the existing empty-member
checkpoint and publication path.

The executed causal
[regression](https://github.com/bateau84/loom/blob/5a0a4017d3e32395431b2674130698cf5be3e1a7/tests/engineering-participant-cursor-native.test.ts)
uses `max_sources: 1`: a parent record consumes the first quantum while an empty
settled child interval remains. After reopening both SQLite databases, the next
increment commits that child's cursor with zero new, excluded or examined sources.
A second restart and five unchanged idle opportunities return the same successful
checkpoint. Progress reports caught-up, the old report bytes stay unchanged, and
no invented ledger evidence appears.

## MAJOR-05: continuation and inspectable blocked progress

[EngineeringDispatches](https://github.com/bateau84/loom/blob/5a0a4017d3e32395431b2674130698cf5be3e1a7/src/engineering-dispatch.ts)
selects bounded automatic pages using durable `{order, position}` continuation.
Availability includes settlement along owned ancestry. Required completed ancestors
remain exact scope context, and their source cursors prevent replay. A page retires
only when its exact participant boundaries complete and publication succeeds.

The executed cases process the 65th lifetime child, restart, and later root-only
work; 260 descendants under one parent; and 260 reused child intervals followed
by further child and root work. Assertions compare exact original membership,
nonduplication, immutable report/checkpoint bytes and preserved subject identities.

The progress reader catches current discovery/capacity errors without preventing
authorized historical report reads. Its fallback block cannot replace the worker's
persisted purpose/permission reason. Registered JSON, HTML and Markdown tests
exercise actual capacity failure, retained finding display, original-source grants,
disabled inference and zero learning prompts in engineering.

Retained source dependencies remain in the metadata-only authorization union after
their dispatch page retires. Fresh denial, frozen retry and publication revocation
tests verify that denied report/original hydration does not occur and the previous
successful checkpoint remains unchanged. A later unrelated denied participant
does not widen a frozen retry.

Historical interpretation reconstructs processed intervals and retained origins
from immutable checkpoints, narrows the oldest prefix before grants, and preserves
earlier report/original navigation. Actual stopped paired backup/restore checks
preserve cursor positions and retained origins and reject rehashed cursor jumps,
lost/altered bindings and premature participant advancement.

## Fresh local verification

Runtime: repository-pinned Bun 1.4.2. Installed dependency lockfile was byte-identical
to the candidate. Tests ran from the exact candidate checkout.

| Invocation | Observed result |
| --- | --- |
| `bun test tests/engineering-participant-cursor-native.test.ts tests/incremental-runtime-native.test.ts` | 8 passed, 0 failed, 65 assertions |
| `bun test tests/learning-progress-admission-native.test.ts tests/incremental-learning-view-native.test.ts` | 9 passed, 0 failed, 81 assertions |
| `bun test tests/engineering-participant-lifecycle-native.test.ts tests/incremental-participant-history-native.test.ts tests/incremental-processing-authorization-native.test.ts tests/engineering-participation-backup-native.test.ts` | 23 passed, 0 failed, 443 assertions |

These disjoint focused suites total 40 tests / 589 assertions and overlap the full
CI suite. These rows are summaries of observed tool results, not retained raw local
stdout. The first invocation also contained two nonexistent filename filters; Bun
selected and executed only the two files named in the table, as confirmed by its
two-file result. The correct public progress and rendering suites were executed
in the separate second invocation.

No local installed OpenCode journey was rerun. Current-head installed qualification
and both typechecks were verified in completed CI. See the [final CI ledger](README.md)
for exact source identity, runs, check counts and evidence limitations.

## Remaining limits

- A selected scope, necessary ancestors and genuinely unresolved current relationships
  remain bounded to 64. An oldest interpretation that needs more than 64 indispensable
  scopes still blocks visibly. The executed regression verifies zero grants/hydration,
  unchanged earlier reports and preservation of the newer deterministic checkpoint.
- Continuation position relies on SQLite row identity. Verified recovery uses stopped
  byte-for-byte copies; VACUUM, logical dump/reinsert and row-rewriting migrations
  remain unqualified.
- Generic/off-route children remain excluded. Controlled installed providers establish
  mechanics and isolation, not genuine model reasoning or real account authority.
- This work does not close #227, authorize merge, or activate production inference.

## Skills applied

`loom-chatgpt`, `code-analysis`, `github-workflow`, and the separate reviewer's
`aos-reviewer` / `software-engineering` reviewer assessment informed this verification.
`git-commit-discipline` and `pr-educational-body` govern the evidence publication
and status handoff.
