# Main at 5d84e8b: the applicable earlier writer

A frozen copy of the Loom Action `Store` as it is on main at
`5d84e8bd68151522533e44d8565d63a9552022ea` (tree
`6b8bf33ef3f7cee8ddb1ddab1241b58ba6335de7`), with the complete import closure
of `src/store.ts` at that revision. ADR-014's F3a hold 1 (ruling `4416f5e`)
names this build as the version-compatible earlier writer whose reopen of an
opt-in Store must be proved.

## Why this writer

- It is on main: `5d84e8b` is the tip of the remote-tracking branch
  `origin/main` as last fetched. The remote itself was not contacted.
- It is **pre-tracking**: no file in the closure names `session_lifetime_mark`,
  `session_fingerprint_key` or `sessionMarks`.
- It is **version compatible**: `src/store.ts` accepts `PRAGMA user_version`
  0, 1, 2 and 3 (lines 96 and 104), and the current constructor leaves every
  Store it opens at 2. The older frozen writers (`historical-3f08da9`,
  `baseline-c9ffcfa`) accept only 0 and 1 and refuse that Store whether or not
  the private objects exist.

## Contents

The 14 source files are byte-identical to the blobs named in `manifest.json`
(git blob, SHA-256, size). They import only each other, `node:crypto` and
`node:fs`. Nothing here reads Git, the network, native Session state or any
developer directory. Do not edit or regenerate the files to make a test pass; a
different revision is a new fixture.

Four of the files (`collaboration.ts`, `engineering-history.ts`,
`semantic-reader.ts`, `store.ts`) differ from the current `src/`; the other ten
are identical to the current blobs. The comparison release that shipped before
the later work is kept separately in `../published-168b104d`.
