# ARS-025 entry detail fixtures

Bodies of `POST /catalog/session/entry` for ARS-025 section 4.4, as it stands at `1c49a09`. They are synthetic: written by hand from the specification, not generated
from the owner and not read from any live data. Nothing here is a statement about what the owner sends today: the owner method of section 4.4 is not built at
the revision these files were added, so no route test reads them and no route sends these bytes.

- The page's tests (`tests/dashboard-entry-detail-page-native.test.ts`) and its Chrome proof (`tests/entry-detail-browser/qualify.ts`) serve these files, byte
  for byte, to the real page script with no bridge. The page, not a translation of the owner's earlier body, is what reads them.
- The two other bodies of the route are the family Timeline's own, served exactly as their files have them:
  `../ars025-family-timeline/timeline/valid/status-changed.json` (the handle names a superseded lifetime) and
  `../ars025-family-timeline/timeline/valid/status-unavailable.json` (the subject-unavailable reply).
- **Handles** are those of the family fixtures: Session X is `1…`, another Session t is `3…`; entry handles are 40 base64url characters (`e1_AAAA…`).
  The request names the entry, so no file carries its own entry handle.

## Wire rules the bodies show (ARS-025 section 4.4)

- The body is `{ session, entry }`; the entry is `kind, recorded_at, agent, work, attribution`, then the keys of its kind. `attribution` is `"best-effort"`
  (matched), `"provisional"` (unestablished) or `null` (the owner does not track). A different entry is never released: it is the unavailable body.
- A link in the entry is `{ session, entry, kind, recorded_at }`. `session` is `null` for a record of X itself and appears only on an answer's `question`
  in another Session (that Session's own handle). A link the owner withholds is `null` (`start`, `finish`, `question`) or left out of `links`; nothing says why.

## Files

| File | Shows |
| --- | --- |
| `valid/claim-best-effort.json` | A matched claim with work, a reference and one cited record of X |
| `valid/claim-provisional.json` | An unestablished claim; a citation that did not pass is left out of `links` |
| `valid/claim-untracked.json` | `attribution: null` (tracking off) |
| `valid/tool-started-finish-withheld.json` | A `subagent` start whose `finish` link is withheld (`null`) |
| `valid/tool-finished-start-withheld.json` | A matched finish, provisional, whose `start` link is withheld |
| `valid/answer-question-withheld.json` | An answer whose question link and copied choice are withheld; its own reason stays |
| `valid/answer-question-other-session.json` | An answer whose question is in another Session, linked by that Session's handle |
| `invalid/missing-attribution.json` | The earlier body: no `attribution` |
| `invalid/attribution-unknown-value.json`, `attribution-boolean.json`, `attribution-case.json` | An `attribution` that is not one of the three values |
| `invalid/attribution-before-work.json` | The right keys in the wrong order |
| `invalid/extra-key.json` | A key the contract does not list |
| `invalid/citation-names-another-session.json` | A citation of X's own record that names a Session (cross-Session citations are never linked) |
| `invalid/question-names-its-own-session.json` | A question in X itself, written with X's own handle instead of `null` |

Each `invalid/` body is refused as one unexpected answer, and no title is taken from it.
