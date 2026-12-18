# Published pre-tracking writer (168b104d)

A frozen copy of the Loom Action `Store` as published at
`168b104d2ae716069cbcf61f6b7ac8a883184aaa` (tree
`74053c01e5d3889aa83f6fe77ab3baa9c13a2825`), with the complete import closure
of `src/store.ts` at that revision. It exists so a test can drive the real
writer that people have installed against a Store the current constructor
wrote, including the opt-in private mark tables (ADR-014 F3a).

## Why this writer

- It is **published**: `168b104d` is contained in the remote-tracking branch
  `origin/timeline-integration-e3d57090` (checked locally; the remote itself was
  not contacted, so this is the last fetched state).
- It is **pre-tracking**: no file in the closure names `session_lifetime_mark`,
  `session_fingerprint_key` or `sessionMarks`. Its constructor never installs,
  reads or writes a mark.
- It is **version compatible**: `src/store.ts` accepts `PRAGMA user_version`
  0, 1, 2 and 3, and the current constructor leaves a Store it opens at 2.
  The older frozen writers (`historical-3f08da9`, `baseline-c9ffcfa`) accept
  only 0 and 1 and refuse that Store, so they cannot show an older writer
  reopening and writing it.

## Contents

The 19 source files are byte-identical to the blobs named in
`manifest.json` (git blob, SHA-256, size). They import only each other and
`node:crypto` and `node:fs`. Nothing here reads Git, the network, native
Session state or any developer directory. Do not edit or regenerate the files
to make a test pass; a different published revision is a new fixture.

Three of the files (`collaboration.ts`, `retained-journal.ts`, `store.ts`) differ
from the current `src/`: the differences are the mark plumbing added after
`168b104d`. The other sixteen are identical to the current blobs.
