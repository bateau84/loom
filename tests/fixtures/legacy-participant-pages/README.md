# Pre-pagination participant checkpoints

These synthetic SQLite images were produced by the actual `Learning` and `Store`
implementations at commit `4121dc6a6f95fc6525f8552a0464799dc9227c84`, before
dispatch pagination. They exercise upgrade compatibility without requiring Git,
network access or an old runtime checkout in CI.

| Scenario | State when the old runtime stopped |
| --- | --- |
| `settled-before-upgrade` | A partial checkpoint selected A/B and recorded earlier dispatch U as unresolved. U then settled under the old runtime, without `settled_order`, before shutdown. |
| `full-partial` | A 64-participant page has one committed source and unfinished participant cursors. |
| `full-complete` | The same 64-participant session has fully processed its originals using the old runtime. |

No checkpoint fields, dispatch states, reports or settlement metadata were edited
to simulate an older format. Each `.sqlite.gz` contains a complete image returned
by Bun's `Database.serialize()`. The manifest records the pinned source tree and
every producer file hash, compressed/decoded image hashes, generated original IDs,
and the legacy checkpoint identities. The images contain synthetic test data only.

[`engineering-participation-legacy-native.test.ts`](../../engineering-participation-legacy-native.test.ts)
verifies the image hashes, opens current owners, introduces later uncertain and
settled work, reopens the first modern checkpoint, and checks continuation, exact
original membership, immutable historical reports and retained findings.

## Regeneration

Create a disposable checkout of the pinned commit and install its declared
dependencies with Bun 1.4.2. From the current repository run:

```sh
bun tests/fixtures/legacy-participant-pages/generate.ts PINNED_SOURCE_CHECKOUT NEW_OUTPUT_DIRECTORY
```

The generator verifies the checkout's commit and all source-file Git blobs before
importing the old implementation. It refuses an existing output directory.
Random IDs and timestamps are normal owner outputs, so a regenerated fixture has
different bytes and a fresh manifest. Review and replace the images together;
do not replace their expected IDs separately. Remove the disposable checkout and
output after the fixture update is complete.

These are owner/persistence compatibility fixtures. They do not establish native
OpenCode participation, model reasoning quality or production inference authority.
