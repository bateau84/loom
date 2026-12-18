# ARS-025 Recorded activity fixtures

Reference bodies of `POST /catalog/session/statistics` for ARS-025 sections 7 and 10, as ruled at `433ced8` (recorded task IDs, ruling
`093fdec4`). They are the bodies the **calculation and its wire projection** give, for page and route work to share.

**What checks them.**

- `tests/consolidated-statistics-fixtures-native.test.ts` builds the facts below, runs `consolidateStatistics` and `recordedActivity`
  (`src/consolidated-statistics.ts`), and requires `JSON.stringify({ session, ...recordedActivity(result) })` to equal the file, key
  order included. It also holds a test-local copy of the page's section 7 checks, used to confirm that every `valid/` body passes and every
  `invalid/` body fails for its own reason. That copy is **not** the page's validator.
- `tests/dashboard-statistics-page-native.test.ts` serves these files, byte for byte, to the real page script (no bridge, no owner) and
  requires every `valid/` body to be accepted and rendered without a raw identifier, and every `invalid/` body to read as one plain
  **Unexpected answer** with no number. Where a test needs the page to ask about a Session it chose at run time, only the Session's identity
  (handle, title) is set; every count stays the file's (`tests/helpers/recorded-activity-fixtures.ts`).
- The statistics `changed` answer (ARS-025 section 7) is not a file here: it is the Timeline's `../ars025-family-timeline/timeline/valid/status-changed.json`, byte
  for byte, which the page tests and the Chrome harness serve for it.
- `tests/session-titles-browser/qualify.ts` builds its statistics answers from `valid/inclusive-tracking.json` and `valid/not-counted.json` (under the identity of
  the Session it asked about) to measure reflow with the records shown and with the records saying Not counted.
- `tests/recorded-activity-browser/qualify.ts` serves the same files to the real page in Chrome at 1280 and 320 CSS px and at 320 with the
  page's text doubled (see the file's header for the command). It is not part of the default test run.

**What does not check them.** No route test reads these files, and no route or listener sends `recordedActivity` at this revision: the
owner's route still answers its earlier wire, so nothing here proves a route sends these bytes. The page tests prove what the page does
with them.

- `valid/` bodies are the answers the calculation gives. `invalid/` bodies each break one section 7 rule and should be refused as
  **Unexpected answer**. `valid/unavailable.json` is the one unavailable body, byte for byte.
- The bodies were written by hand from the facts, not generated from the code. The handles are 64 lowercase hexadecimal characters.
  A title of `null` is **Title unavailable**.
- The owner only adds `session`, the identity from its own handle table. `counted_sessions` and `omission` are never in a body.

## Wire rules the bodies show (ARS-025 section 7)

- `tracking: true` splits every counted figure into `attributed` and `provisional`; `tracking: false` sends one `recorded` block.
  Neither is ever filled in for the other.
- `state` is decided over both partitions together. A partition with no fact of a counted measure is a recorded **zero**
  (`empty-provisional-partition`, `legacy-only-provisional`). `not-counted` is never zero and has no partition keys.
- `by_skill`, `by_agent` and the team's `by_agent` are in the component's order (by name); nothing re-sorts them.
- `by_work` is one row per finest group (skill, shown agent, **recorded** Action and task), never merged by `work`.
- **`work`.** It is non-null only when the recorded Action's title may be shown. Then `work.task` is the receipt's recorded task node ID,
  verbatim, or `null` when none was recorded. The recorded Action ID is never sent. When `work` is `null` ("No work shown"), neither ID is
  sent, even if one was recorded. No task title, revision or other node field exists. Two rows can show equal `work`, for example
  `{"action":"Cache","task":"t1"}` under two recorded Actions; they stay two rows and a reader must not merge or compare them.

## `valid/`

| File | Scope | Tracking | What it shows |
| --- | --- | --- | --- |
| `example-inclusive-tracking.json` | inclusive | on | ARS-025 section 10: two groups with one shown work (two equal rows, no task recorded), a provisional recorded zero of loads |
| `example-own-recorded-not-counted.json` | own | off | ARS-025 section 10: tools not counted, team `recorded`; the labels are read nowhere |
| `same-work-distinct-groups-recorded.json` | inclusive | off | Equal `{Cache, t1}` work under two recorded Actions (two rows), a row with task `t2`, and a row with `work: null` whose recorded task is not sent |
| `inclusive-tracking.json` | inclusive | on | The family below, split by attribution |
| `inclusive-recorded.json` | inclusive | off | The same facts, one `recorded` block |
| `own-tracking.json` | own | on | The selected Session's own facts only, split |
| `not-counted.json` | inclusive | on | No counted fact: tools and team `not-counted`; `title: null` |
| `empty-provisional-partition.json` | inclusive | on | Every counted fact matched: the provisional partition is a proven zero, not absent |
| `legacy-only-provisional.json` | inclusive | on | Only unmarked (legacy) facts: all provisional, the matched partition is a proven zero |
| `tools-not-counted-team-counted.json` | inclusive | on | Entries only: tools `not-counted`, team counted in both partitions |
| `unavailable.json` | | | `{"status":"unavailable"}` |

### The family behind `inclusive-tracking`, `inclusive-recorded` and `own-tracking`

"Action A1" has the shown title "Release prep" and the recorded task `t1`; "Action A2" has the same shown title and no recorded task.

| Fact | Session | Agent | Fact | Label |
| --- | --- | --- | --- | --- |
| R1 | root | lead | load `review`, Action A1, task `t1`, content included | attributed |
| R2 | root | lead | load `review`, Action A1, task `t1`, content not included | attributed |
| R3 | root | lead | load `review`, Action A1, task `t1`, content not checked | provisional |
| R4 | root | lead | finished `skill` call, completed | attributed |
| R5 | root | lead | finished `bash` call, completed | provisional |
| C1 | child | worker | load `plan`, no work, not checked | attributed |
| C2 | child | worker | load `review`, Action A2 (no task), included | provisional |
| C3 | child | worker | finished `skill` call, error | provisional |
| C4 | child | worker | other entry | attributed |

Worked sums for `inclusive-tracking`:

- attributed: R1, R2, R4, C1, C4. Entries 5 (lead 3, worker 2); one finished call (a completed skill call); loads 3.
- provisional: R3, R5, C2, C3. Entries 4 (lead 2, worker 2); two finished calls (one skill call in error); loads 2.
- `inclusive-recorded` is all nine: entries 9 (lead 5, worker 4); three finished calls; loads 5.
- `own-tracking` is R1 to R5 only: attributed R1, R2, R4; provisional R3, R5.

### The facts behind `same-work-distinct-groups-recorded`

All by `lead`, skill `review`, tracking off. Groups are keyed and ordered by the recorded Action and task: S1/`t1`, S1/`t2`, S2/`t1`, then
the group with no shown work.

| Recorded Action | Recorded task | Title may be shown | Content | Row |
| --- | --- | --- | --- | --- |
| S1 | `t1` | yes ("Cache") | included | `{Cache, t1}`, 1 included |
| S1 | `t2` | yes ("Cache") | not checked | `{Cache, t2}`, 1 not checked |
| S2 | `t1` | yes ("Cache") | not included | `{Cache, t1}`, 1 not included |
| S3 | a private task | no | included | `work: null`, 1 included |

## `invalid/`

Each breaks one rule of section 7 that the page should check.

| File | Rule broken |
| --- | --- |
| `breakdown-sum-violation.json` | `by_skill` does not add up to `skill_loads` |
| `content-check-sum-violation.json` | A row's `content_check` does not add up to its `count` |
| `team-sum-violation.json` | Team `by_agent` does not add up to `entries` |
| `extra-key.json` | A key outside the closed set (`counted_sessions`) |
| `half-split.json` | `tracking: true` with only `attributed` |
| `mixed-split.json` | `recorded` alongside `attributed` and `provisional` |
| `split-without-tracking.json` | A split with `tracking: false` |
