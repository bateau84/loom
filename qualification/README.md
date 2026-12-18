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
read (no new lookup); a **completed** `subagent` finish whose metadata names its child reads that one child (`ctx.session.get`, parent must be the
actor, local) and writes a reported-child mark. `error` finishes and progress events never produce a lookup or a mark.

## Stock proof: how to exercise it

Everything below needs a stock OpenCode host and a disposable database. It cannot run in the sandboxed unit suite and is **not** claimed by this
revision's evidence.

1. Use a disposable HOME/XDG tree and a disposable project. Never point it at live data or the global OpenCode config.
2. Launch the reviewed stock build in form P1 (`serve --stdio`, the form ADR-011 binds the reader for). Record the binary SHA-256 first; it must be a
   reviewed build (`HOST_PROFILES[].builds` in `src/host-version.ts`), else the placement source reports unbound and the owner stays absent (that is correct,
   and a useful negative check).
3. Load `qualification/session-marks-server.ts` as the plugin entry for that run only (a project-local `plugin` entry in the disposable config).
4. Proofs, per ADR-014 section 7 and ARS-023 Part B ("S1–S6 and S-C1e"), reading the disposable database read-only as the oracle:
   - **S-C1**: at Loom's after-hook of a completed call, hook session/message/call keys equal the persisted part key and
     `result.metadata.sessionID` is the one field read.
   - **S-C1e**: for each genuine failure (depth limit, unknown agent, primary agent, permission denial, missing Session, not X's child) the flag
     "`error.metadata.sessionID` is a string" is false; one `finished` row with status `error` and the hook's key; **0** reported-child marks on it.
   - **S1**: new child, follow-up, follow-up to a running child, depth refusal, abort, Code Mode in the same message: each completed call has a
     reported-child mark; failures have none.
   - **S2–S6**: binding after restart; a second plugin rewriting `sessionID`; recreation; host-safety comparisons; a byte scan for canaries, slugs
     and fingerprints (none may appear in any Loom table).
5. **Skills and lifecycle**: confirm the Loom skill is still registered (`ctx.skill.transform`), then exercise setup, hook calls, reload and
   dispose (the placement source disposes first, then the lifetime aborts, then the owner closes). After dispose no further mark may be written.

## What this revision does not prove

No stock-host observation of any item above, no live data, no production activation. The in-repo evidence is synthetic tests, the Node reload
test, typecheck, and the strict private sandbox run recorded in the handoff.
