# ARS-025 family Timeline fixtures

Shared bodies of `POST /catalog/sessions` (the rail) and `POST /catalog/session/timeline` (ARS-025 sections 2, 3, 4 and 10, at `69784f7`).
They are synthetic: written by hand from the specification, not generated from the owner and not read from any live data.
The page's tests (`tests/dashboard-timeline-fixtures-native.test.ts`) and its Chrome proof read these files. The owner's route tests may read
the same files so both sides check the same bytes.

- **Handles** are 64 lowercase hexadecimal characters, one repeated digit each, so a failure names who is who: Session X is `1…`, Y is `2…`,
  Z is `3…`, children c, d and e are `c…`, `d…` and `e…`. Entry handles are 40 base64url characters (`e1_AAAA…`, `e2_AAAA…`).
- **Continuations** are an owner key of exactly 64 lowercase hexadecimal characters (ARS-025 section 1), here two digits repeated: `f1…` and `f2…` for the rail,
  `a1…` and `a2…` for retained Timeline pages and `b1…` for a witnessed one. The page posts it back unchanged and never reads it; any other shape is the
  malformed answer.
- **Times** are `2026-12-18T10:MM:00.000Z`. Every `timeline/` body is **newest first** (ARS-025 section 3): the first occurrence is the latest, an equal-time group keeps its
  owner order, and the Time unknown group is last. A later page holds older occurrences. `invalid/retained-dated-out-of-order.json` is the oldest-first order the page refuses.
- `valid/` bodies are accepted and shown. `invalid/` bodies are refused as an unexpected answer: nothing of them is shown and no title is taken
  from them. The three `status-*` bodies are valid answers that show no Timeline.

## `rail/`

| File | Shows |
| --- | --- |
| `valid/first-page.json` | Section 10: two roots (the second has no title), `more-available` |
| `valid/later-page.json` | One more root, the end of the list |
| `valid/confirmed-empty.json` | `empty: true`: the only body that may say "No top-level Sessions to show" |
| `valid/scan-incomplete.json` | No row, `empty: false`, `scan-incomplete`: never shown as empty |
| `valid/wide-page-69.json` | 69 rows (whole native pages): cues number 1 to 69; seven of them have no title |
| `valid/unavailable.json` | `{"status":"unavailable"}` |
| `invalid/*.json` | `empty` with a row, a continuation or `more-available`; a missing `empty` key; keys out of order; an extra key; a 4-character handle; 70 rows (more than whole native pages allow, 19 + 50 = 69); a continuation with a space, one that is not 64 characters and one in uppercase; a title with a line break; the retired `label` key |

## `timeline/`

Retained answers (`scope: "retained"`) are `{session, scope, tracking, family, occurrences, continuation}`, in that key order.

| File | Shows |
| --- | --- |
| `valid/retained-tracking-first-page.json` | Section 10 as one page: a `subagent` start with reported recipient c, two tied claims (one provisional), a dated note for d, the finish, and an undated note for e |
| `valid/retained-tracking-page-1.json` | The same, cut after the tied claims, `continuation: "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2"` |
| `valid/retained-tracking-page-2.json` | The rest of it: the note for d, the finish and the undated note for e |
| `valid/retained-family-unavailable-first-page.json` | `family: "unavailable"`, `tracking: false`: the dispatch outcome with no recipient, no attribution, `continuation: "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1"` |
| `valid/retained-family-unavailable-last-page.json` | The end of that chain |
| `valid/status-changed.json`, `status-interrupted.json`, `status-unavailable.json` | The three bodies with only `status` |
| `valid/o3-first-page.json` | Section 10 "O3 fresh fallback": null title, `tracking: true`, no `family`, `continuation: "b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1"` |
| `valid/o3-later-page.json` | The O3 page that follows it (`parent: null`, `children: []`), the end |
| `valid/o3-first-page-without-tracking.json`, `valid/o3-later-page-without-tracking.json` | The same with `tracking: false` and no attribution |
| `invalid/retained-*.json` | An extra key, keys out of order, a missing `family`; attribution without tracking, a fact with none under tracking, a note attributed `best-effort`; a note or a recipient with `family: "unavailable"`; one child as both note and recipient; a note for the Session itself; a repeated entry; a dated occurrence after an undated one or out of order; equal times not tied; an undated note with a time; a dispatch on another tool; a 513-character title |
| `invalid/o3-*.json` | A title in a witnessed body, attribution without tracking, none with it, an extra fact key, a `family` key |
| `invalid/status-*.json` | A status with another key, an unknown status |

## Outcome cases the page tests (section 4, one answer per row)

| Request | Answer | Page result |
| --- | --- | --- |
| Retained later page | `retained-tracking-page-2` | Appended, focus on the first new occurrence |
| Retained later page | `status-interrupted` (admission failed, X still current) | Rows kept; notice with Retry; Retry posts the same continuation |
| Retained later page | `status-changed` | Chain cleared; notice with Reload; Reload reads a first page |
| Retained later page | `status-unavailable` | Chain cleared; "History isn't available for this Session right now" |
| Retained later page | `o3-first-page` (refused, witnessed rows showable; or failed and superseded) | Retained rows replaced by the O3 chain |
| O3 later page | `o3-later-page` | Appended |
| O3 later page | `status-changed` | Chain cleared; notice with Reload |
| First page | `status-changed` | The "This view changed" paper, with the way back; no reload |
| First page | `status-interrupted` | Unexpected answer (a first page is never interrupted) |
