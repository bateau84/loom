# ARS-025 Recorded activity fixtures

Shared bodies of `POST /catalog/session/statistics` (ARS-025 sections 7 and 10, at `9c8914c`). The owner's route tests and the page's
tests read these same files, so both sides check the same bytes.

- **Owner:** `tests/consolidated-statistics-fixtures-native.test.ts` builds the facts below, runs `consolidateStatistics` and
  `recordedActivity` (`src/consolidated-statistics.ts`), and requires `JSON.stringify({ session, ...recordedActivity(result) })` to equal
  the file, key order included. The owner only adds `session`, the identity from its own handle table.
- **Page:** `valid/` bodies must be accepted and rendered. `invalid/` bodies must be refused as **Unexpected answer** with no numbers.
  `valid/unavailable.json` is the one unavailable body, byte for byte.
- The bodies were written by hand from the facts, not generated from the code. The handles are 64 lowercase hexadecimal characters.
  A title of `null` is **Title unavailable**.

Wire rules the bodies show (ARS-025 section 7):

- `tracking: true` splits every counted figure into `attributed` and `provisional`; `tracking: false` sends one `recorded` block.
  Neither is ever filled in for the other.
- `state` is decided over both partitions together. A partition with no fact of a counted measure is a recorded **zero**
  (`empty-provisional-partition`, `legacy-only-provisional`). `not-counted` is never zero and has no partition keys.
- `by_skill`, `by_agent` and the team's `by_agent` are in the component's order (by name); the owner does not re-sort.
  `by_work` is one row per finest group (skill, agent, recorded work), never merged by shown label: two rows may show the same work.
- No recorded Action or task identity, Session key, `counted_sessions` or `omission` is in any body.

## `valid/`

| File | Scope | Tracking | What it shows |
| --- | --- | --- | --- |
| `example-inclusive-tracking.json` | inclusive | on | ARS-025 section 10: two groups with one shown work (two rows), a provisional recorded zero of loads |
| `example-own-recorded-not-counted.json` | own | off | ARS-025 section 10: tools not counted, team `recorded`; the labels are read nowhere |
| `inclusive-tracking.json` | inclusive | on | The family below, split by attribution |
| `inclusive-recorded.json` | inclusive | off | The same facts, one `recorded` block |
| `own-tracking.json` | own | on | The selected Session's own facts only, split |
| `not-counted.json` | inclusive | on | No counted fact: tools and team `not-counted`; `title: null` |
| `empty-provisional-partition.json` | inclusive | on | Every counted fact matched: the provisional partition is a proven zero, not absent |
| `legacy-only-provisional.json` | inclusive | on | Only unmarked (legacy) facts: all provisional, the matched partition is a proven zero |
| `tools-not-counted-team-counted.json` | inclusive | on | Entries only: tools `not-counted`, team counted in both partitions |
| `unavailable.json` | | | `{"status":"unavailable"}` |

### The family behind `inclusive-tracking`, `inclusive-recorded` and `own-tracking`

"Action A1" has the shown title "Release prep" and task `t1`; "Action A2" has the same shown title and no task.

| Fact | Session | Agent | Fact | Label |
| --- | --- | --- | --- | --- |
| R1 | root | lead | load `review`, Action A1, content included | attributed |
| R2 | root | lead | load `review`, Action A1, content not included | attributed |
| R3 | root | lead | load `review`, Action A1, content not checked | provisional |
| R4 | root | lead | finished `skill` call, completed | attributed |
| R5 | root | lead | finished `bash` call, completed | provisional |
| C1 | child | worker | load `plan`, no work, not checked | attributed |
| C2 | child | worker | load `review`, Action A2 (also titled "Release prep", no task), included | provisional |
| C3 | child | worker | finished `skill` call, error | provisional |
| C4 | child | worker | other entry | attributed |

Worked sums for `inclusive-tracking`:

- attributed: R1, R2, R4, C1, C4. Entries 5 (lead 3, worker 2); one finished call (a completed skill call); loads 3.
- provisional: R3, R5, C2, C3. Entries 4 (lead 2, worker 2); two finished calls (one skill call in error); loads 2.
- `inclusive-recorded` is all nine: entries 9 (lead 5, worker 4); three finished calls; loads 5.
- `own-tracking` is R1 to R5 only: attributed R1, R2, R4; provisional R3, R5.

## `invalid/`

Each breaks one rule of section 7 that the page checks.

| File | Rule broken |
| --- | --- |
| `breakdown-sum-violation.json` | `by_skill` does not add up to `skill_loads` |
| `content-check-sum-violation.json` | A row's `content_check` does not add up to its `count` |
| `team-sum-violation.json` | Team `by_agent` does not add up to `entries` |
| `extra-key.json` | A key outside the closed set (`counted_sessions`) |
| `half-split.json` | `tracking: true` with only `attributed` |
| `mixed-split.json` | `recorded` alongside `attributed` and `provisional` |
| `split-without-tracking.json` | A split with `tracking: false` |
