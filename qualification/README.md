# Session mark capture: qualification entry

**Status: qualification only. Nothing here is packaged, configured or activated.** The released plugin (`server.ts`) captures no Session mark on any
host, because the release gate is the capability `session-fingerprint-read` and no reviewed host profile lists it (`src/host-version.ts`).

`session-marks-server.ts` is `server.ts` with one difference: its core is composed with the trusted parameter `sessionMarksGate = () => true`
(`createLoomCore(undefined, undefined, undefined, () => true)`). `tests/session-marks-plugin-native.test.ts` pins that every other line equals
`server.ts`, that no module under `src/` imports this file, and that `package.json` `files`/`exports` do not name it.

## What the entry turns on (ADR-014 F3a/F3b, ARS-023 D27 W1–W7)

Capture is on only when **all** of these hold, and otherwise every write is identical to the released build:

1. the composition gate is on (this entry; the release gate for everyone else);
2. the dashboard placement source bound its reader (launch form P1 on a reviewed build; the one `SharedReader` is offered once to the owner,
   before it is published to the dashboard);
3. the Store installed its private objects (`{ sessionMarks: "install" }`, `installed`);
4. the owner's key is `ready`.

When on: the hooks and Loom tools write the actor's own author/origin/selection marks, computed from the native record the same event already
read (no new lookup).

A **completed** `subagent` finish whose `result.metadata.sessionID` names a child reads that one child (`ctx.session.get`; its parent must be the
actor and it must be local) and the Store writes one reported-child mark (ARS-023 D27 W1) only when X and the child are admitted in one snapshot, the
child is X's non-fork child and the creation times agree. Any other outcome writes no mark and keeps the finish (W3).

What happens when writing the mark itself fails depends on the cause (ADR-014 section 7 rule 2; `tests/reported-child-mark-native.test.ts`):

| Failure while writing | Effect on the finish |
| --- | --- |
| The mark insert fails locally (a constraint or a bind) | The mark's own savepoint is rolled back. The finish and its copied marks are kept, with no reported-child mark (W4). |
| A mandatory failure: disk full, I/O error, corruption or a busy database | The whole finish write fails exactly as it would without tracking: no finish row, no copy, no mark. |
| The savepoint's own cleanup (`ROLLBACK TO` or `RELEASE`) fails, and the outer rollback is **confirmed** (SQLite reports no open transaction) | The whole finish is rolled back and nothing is left uncommitted. The write fails with `SESSION_MARK_WRITE_FAILED`, message "Session mark cleanup failed", with no cause and no value. The shared database adapter stays in service. |
| The savepoint's own cleanup fails and the outer rollback is **not confirmed** (it fails, or the transaction state cannot be read) | **No rollback is guaranteed:** whether anything is uncommitted and whether the write lock is held are unknown. The write fails with `SESSION_MARK_ROLLBACK_UNCONFIRMED`, message "Session mark cleanup failed and the rollback was not confirmed", with no cause and no value. The shared adapter is **retired**: it is latched first, so no sharer can run another operation, and `db.close(true)` is attempted once and never retried. If that close succeeds the lock is released; **if it fails, whether the lock is released is unconfirmed**. The Store's ledger witness is invalidated, and every code path sharing that adapter then fails closed. Nothing in this code reopens or retries, so service resumes only on a new adapter. |

An **`error` finish never produces a child lookup or a reported-child mark**, whatever its metadata (W2, ADR-014 section 7 rule 1). It is still
written, and, being the finish of an authored start, it may carry the **copied author mark** like any other finish. Progress events are never subscribed to (W7).

## What may be stored, and where

The mark tables are private to the Store. These rows and bytes are **permitted**, and only these:

- `session_fingerprint_key`: the one owner key row, and nowhere else the key.
- `session_lifetime_mark`: per row, a 32-byte HMAC fingerprint `fp` and an 8-byte `key_id`, with the **role-specific shape the table enforces**:
  `author` (direct or copied; the actor's Session ID in `session_id`), `selection` and `ref:*` (copied), plan and focus author marks, and
  `reported-child` (**direct only, `session_id` NULL, `basis` NULL**; its `fp` is the child's fingerprint, never the parent's).

Everything else is an **unauthorized surface** and must hold none of these values: every other Loom table and column, ledger `data`, responses, logs,
errors, owner reports, dashboard pages, URLs, browser state, derived reports and artifacts. A scan therefore asks two different questions and must not
conflate them: (a) outside the two private tables, no slug, key, fingerprint or canary child ID appears (OC-003 channels, ARS-023 D22 and S6);
(b) inside them, no slug and no canary child ID appears in any row or new column (D27 W6), and each row has the shape above. A fingerprint or key
inside `session_lifetime_mark` / `session_fingerprint_key` is expected and is not a finding.

## Stock proof: how to exercise it

Everything below needs a stock OpenCode host and a disposable database. It cannot run in the sandboxed unit suite and is **not** claimed by this
revision's evidence.

1. Use a disposable HOME/XDG tree and a disposable project. Never point it at live data or the global OpenCode config.
2. Launch the reviewed stock build in form P1 (`serve --stdio`, the form ADR-011 binds the reader for). Record the binary SHA-256 first; it must be a
   reviewed build (`HOST_PROFILES[].builds` in `src/host-version.ts`), else the placement source reports unbound and the owner stays absent (that is correct,
   and a useful negative check).
3. Load `qualification/session-marks-server.ts` as the plugin entry for that run only (a project-local `plugin` entry in the disposable config).
4. Proofs, per ADR-014 section 7 and ARS-023 Part B ("S1–S6 and S-C1e"). The reviewer may read the disposable database read-only as an oracle for
   **stored** facts (rows, counts, shapes) only. It cannot show what a hook received, and it says nothing about a downstream answer; the three
   observations below are separate, and none stands in for another.
   - **S-C1** (hook observation): at Loom's after-hook of a completed call, the hook Session, message and call keys equal the persisted part key
     (H10) and `result.metadata.sessionID` is the one field read. It proves nothing about values after the hook (H6, H12).
   - **S-C1e, hook-metadata observation** (not in this revision): for each genuine failure (depth limit, unknown agent, primary agent, permission
     denial, missing Session, not X's child) the flag "`error.metadata.sessionID` is a string" at Loom's shipped hook is false. The database cannot
     establish this flag, and this revision adds no instrument for it: the reviewer must supply an **independent** observation at the hook, retaining
     the boolean only and never the value. A true flag is a host-fact defect for the architect (the H15 revisit trigger); the call still never binds.
     Until that observation exists the flag item is unobserved, whatever the database shows.
   - **S-C1e, database inspection** (stored facts, counts not values): one `finished` row with status `error` and the hook's key, and **0
     reported-child marks on it**. The oracle names the row positively by key and status, not by a null lookup. The copied author mark on that row
     is permitted. The database shows only what was stored; it cannot show that no lookup took place, because a lookup leaves no row.
   - **S-C1e, host-read observation** (separate, and not in this revision): for each genuine failure, count the **additional** `ctx.session.get`
     calls that Loom's own `error` after-hook makes, from its entry until it returns. Set aside the one read that verifies the hook's own Session
     (ownership verification); every other read is additional, and the expected number of additional reads is zero. Do not use the host's whole
     start-to-finish reads: the host, other plugins and the call itself read Sessions too, so that total proves nothing either way. Cover both kinds
     of failure ARS-023 distinguishes: a pre-progress refusal (no child was created or selected, so there is no child to read) and a failure after
     progress (a child exists and the host may have persisted its ID, but the hook-visible `error` does not carry it, and Loom must not look for it).
     If the reads cannot be attributed to Loom's after-hook (for example the observer sees only the host's total), record the result as
     **unobserved**, never as zero. This revision's own evidence is synthetic: the "W2" test in `tests/session-marks-plugin-native.test.ts` counts
     reads of the child's ID on a fake host and expects none after an `error` finish, so it says nothing about a stock host.
   - **S-C1e, downstream binding** (ARS-023 Part A/B consumer; not this revision, which has no consumer): the start is unbound, the outcome shows
     `error` and the child, where one exists, keeps its family note. Record it only where that consumer is present.
   - **S1**: new child, follow-up, follow-up to a running child, depth refusal, abort (record whether a Loom finish exists), Code Mode in the same
     message. A **completed call with an eligible child** has exactly one reported-child mark on its finish; a failure, an ineligible child or a
     depth refusal has none, and the finish is still written.
   - **S2–S6**: binding after restart; a second plugin rewriting `sessionID`; recreation; host-safety comparisons; and the byte scan, scoped as
     "What may be stored, and where" says (a) and (b), not as "no fingerprint in any Loom table".
5. **Skills and lifecycle**: confirm the Loom skill is still registered (`ctx.skill.transform`), then exercise setup, hook calls, reload and
   dispose (the placement source disposes first, then the lifetime aborts, then the owner closes). After dispose no further mark may be written.

## What this revision does not prove

No stock-host observation of any item above, no live data, no production activation. The in-repo evidence is synthetic tests, the Node reload
test, typecheck, and the strict private sandbox run recorded in the handoff.
