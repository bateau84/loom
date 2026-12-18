# ARS-025 Related Actions and Plan fixtures

Bodies of `POST /catalog/session/actions` and `POST /catalog/session/plan` for ARS-025 section 11 (O2), as it stands at `8fd96b7`. They are synthetic: written by hand from the
specification, not generated from the owner and not read from any live data. Nothing here is a statement about what the owner sends today: the owner of section 11 is not built at
the revision these files were added (the route still sends ADR-006's earlier bodies, which carry no `tracking` and no attribution), so no route test reads them and no route sends
these bytes.

- The page's tests (`tests/dashboard-actions-plan-page-native.test.ts`) and its Chrome proof (`tests/actions-plan-browser/qualify.ts`) serve these files, byte for byte, to the real
  page script with no bridge. The page, not a translation of the owner's earlier body, is what reads them.
- **Handles.** Session X is `1…`; the reporter R of a task link is `3…`; Actions are `a…`, `b…` and `d…`; a continuation is `c…` (64 lowercase hexadecimal characters each, as on the
  wire). The entry handle of a task link is `e9_` and 37 `A` (40 base64url characters), the one `tests/helpers/entry-detail-fixtures.ts` gives its list row.
- Both routes are title-neutral (section 1): a Session is `{ "handle": … }` only, and the unavailable body is `{"status":"unavailable"}`.

## Wire rules the bodies show (ARS-025 section 11.2)

- Related Actions: `session, tracking, actions, continuation`. An Action is `handle, title, goal, state, ties, plan`; a tie is `{ tie, attribution }`, 1 to 3 of them, distinct and in
  the order `activity`, `plan-save`, `selection`. `attribution` is `null` exactly when `tracking` is `false`, otherwise `"best-effort"` or `"provisional"`. The Action's own plan summary
  is `{ state: "saved", revision }`, `{ state: "none" }` or `{ state: "unavailable" }`.
- Plan: `session, tracking, action, plan`. `action` is `{ handle, title, attribution }`, the best of the Action's kept ties under the reference the request names (`"best-effort"`
  when any tie is attributed, otherwise `"provisional"`; `null` when not tracking). `plan` is ADR-006's body; `progress: "withheld"` carries no node `progress`. A report's `entry`
  is `{ session, entry }` and is sent only when the owner links the task: a task without it still shows its last report.

## Files

| File | Shows |
| --- | --- |
| `actions/valid/tracked-mixed-ties.json` | Two Actions: one with a best-effort and a provisional tie and a saved Plan, one with a provisional tie and no Plan (section 11.5) |
| `actions/valid/tracked-shared-labels.json` | Ties that agree: three best-effort ties, two provisional ties, one best-effort tie; Plan saved, unavailable and none |
| `actions/valid/tracked-two-plans.json` | Two saved Plans (best effort, and provisional): the Plans by Action view |
| `actions/valid/tracked-first-page.json`, `tracked-later-page.json` | One tracked list in two pages (the continuation is the first page's) |
| `actions/valid/untracked.json`, `untracked-later-page.json` | `tracking: false`, every tie's `attribution` null; `untracked.json` has a continuation |
| `actions/valid/unavailable.json` | The one unavailable body |
| `actions/invalid/*.json` | The earlier body with no `tracking`; a `tracking` that is not a boolean; keys in another order; a tie that is a name, has no, a null, an unknown, a differently cased or an untracked attribution, reversed or extra keys, repeated or out of order; a reversed plan summary; a continuation that is not 64 hex; an Action or a Session with a key the contract does not list |
| `plan/valid/tracked-linked-task.json` | A best-effort Plan whose `fix` task is linked to reporter R's entry and whose `repro` task shows its report without a link (section 11.5) |
| `plan/valid/tracked-two-linked-tasks.json` | The same Plan with both tasks linked to reporter R, to two different entries (`e0_…` for the reopened `repro`, `e1_…` for the completed `fix`): which link was used is observable |
| `plan/valid/tracked-link-to-viewed-session.json` | The same Plan with the reporter being the viewed Session itself (no Session is special-cased) |
| `plan/valid/tracked-provisional-withheld.json` | A provisional Plan with `progress: "withheld"` (Action `b…`, revision 2) |
| `plan/valid/tracked-withheld-for-a1.json` | Withheld progress for the best-effort Action |
| `plan/valid/tracked-empty.json` | An empty saved Plan with its attribution |
| `plan/valid/untracked.json` | `tracking: false`, `attribution: null`, progress shown and no link |
| `plan/valid/tracked-a1-attribution-drift.json` | A body for Action `a…` that says `provisional` where its list said best effort: the changed view |
| `plan/valid/tracked-a1-revision-drift.json` | A body for Action `a…` at revision 4 where its list offered revision 3: the changed view |
| `plan/valid/tracked-state-unavailable.json` | A Plan state that is unavailable |
| `plan/valid/unavailable.json` | The one unavailable body |
| `plan/invalid/*.json` | The earlier body; an Action with no, an unknown, a null (tracked) or a set (untracked) attribution; `tracking` not a boolean or out of order; `action` keys reordered; node progress on a withheld Plan; an extra key on a report's `entry`; a report's `entry` with its keys in the other order (`entry` before `session`); a task link under `tracking: false` (`untracked-task-link.json`: section 11.3, with tracking off no task is linked); a Session with a title |

Each `invalid/` body is refused as one unexpected answer; neither route makes a title observation from any body, valid or not. A Plan or a later page of Actions that decides `tracking`
differently from the list is one unexpected answer too, and so no body here shows it: it takes a pair of valid bodies (the tests serve one list and another body's tracking). Another
attribution or revision for the same Action is the changed view, not an unexpected answer.

## What the transitional bridge is, and is not

`tests/helpers/fake-browser.ts` still restates the real owner's earlier bodies as the new wire so the real-owner tests keep running; those are not these fixtures and are not evidence of what
the owner will send. By default that restatement is untracked and carries **no task link** (section 11.3: the earlier owner linked the viewer's own reports, and an untracked answer never
links). A real-owner test whose subject is the task link opts in with `{ tracked: true }`, which restates both routes as a tracked answer with every tie and Action `provisional` and keeps the links.
