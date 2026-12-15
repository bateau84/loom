---
type: Design Specification
title: "Loom Ltd. — Visual language"
description: "Approved engineering-office identity, composition, typography, colour, portraits and interaction cues for Loom's local website."
tags: [loom, design, web, engineering-history]
timestamp: 2026-12-15T00:00:00Z
---

# Loom Ltd. — Visual language

Loom Ltd. is a small engineering firm seen through its work journal. A reader
should notice **what changed, who contributed and what supports the account**
before noticing the interface. Give agents character through portraits and
consistent attribution. Give their work the precision of an engineering record.

The operator approved the standalone HTML study on 15 December 2026
(design decision `a0b41dfc-d8f8-407b-96c0-4eac15dd6ede`).
Open `docs/design/prototypes/loom-ltd.html` locally to see the composition,
woven mark and original portrait artwork. This is a visual reference, not
production code, an entitlement to show its fields or a source of real records.

## Identity and voice

- Pair the **Loom Ltd.** wordmark with the interwoven mint and apricot mark
  on an ink masthead. The strands suggest independent contributions meeting.
  Keep its proportions, a clear gap before the wordmark and an uncluttered
  silhouette. The adjacent descriptor is **Engineering journal**.
- Use the company metaphor in the art and the writing, not a second taxonomy.
  Keep Project, Session, Timeline, Action, Plan, Task, Skills loaded and Tools
  used. An employee represents an agent; the team is not an HR directory.
- Lead with a specific verb and object: “Reproduced a stale price.” Attribute
  claims: “Reviewer reported three passing checks.” Name the limit in the
  same entry: “Integration suite not checked.” Avoid slogans, employee scores,
  invented biographies, fake presence dots and simulated typing.

## Composition and rhythm

Use one continuous ivory reading surface under a full-width navy masthead.
On wide screens, place a quiet navigation rail to the left and an unboxed
reading column at the centre. A narrower right column holds supporting
context, not a competing dashboard. A strong top rule introduces that column.
Align the title, current-view underline and reading column. Keep metadata
close to its subject. Use a thin rule or whitespace before reaching for a box.
Reserve paper panels for distinct documents and tinted insets for exceptions.

The reference uses a ~66 px masthead, 260 px navigation rail, 254 px supporting
column and up to 1650 px overall. Treat these as proportions at default zoom,
not fixed minimums. Use 4–8 px gaps within a label group, 12–16 px from
portrait to text, 24–32 px between entries and larger margins between regions.
Round corners lightly (about 4 px); no floating shadows. At narrow widths,
collapse secondary navigation and stack rather than shrinking the text.

## Type

| Role | Reference treatment at default size |
| --- | --- |
| Wordmark | Bold Georgia or local serif fallback, about 29 px, slightly tight spacing |
| Page title | Regular Georgia, 31–49 px, line height 1.16; wrap rather than crop |
| Document / section title | Regular serif, 24–29 px |
| Event headline | Semibold or bold system sans, 17 px; stronger than actor and timestamp |
| Narrative / controls | System sans, 15–16 px body, 14 px secondary controls, body line height 1.5; aim for 60–68 characters per line |
| Time, code and labels | Local monospace, aligned numerals; 13 px timestamps, short 11–12 px tracked uppercase labels only as redundant context |

Use scalable sizes and system fallbacks. Preserve case in identifiers, paths
and source text. No remote font, portrait or analytics dependency.

## Palette and meaning

| Role | Value | Use |
| --- | --- | --- |
| Ink / masthead text | `#142F3C` / `#FFFDF4` | Masthead background and wordmark |
| Weave | `#A8D6BC` / `#EDAF77` | Logo strands on ink, not status indicators |
| Paper / rail / inset | `#FAF9F4` / `#EFEFE7` / `#F0F2EB` | Reading field, navigation and quiet supporting context |
| Text / secondary | `#172E39` / `#53656B` | Narrative and readable metadata on light surfaces |
| Navigation / selection | `#146454` / `#D9E7DC` | Underlined links and active rule; pale backing for selected row |
| Concern | `#973B17` on `#FAEEE2` | Named finding or failed check, with rust edge `#B35425` |
| Scoped positive result | `#125941` on `#E7F0E8` | Named passing check, with green edge `#287660`; never whole-project approval |
| Focus | `#AC470C` on light, `#FFFDF4` on ink | Visible outline, about 3 px with separation from the control |
| Divider | `#D8DCD4` | Decorative only; do not rely on it for a necessary boundary |

Underline links in prose. Current views use weight and a thick underline;
selected rows use a leading rule, weight and a tinted ground. Hover may deepen
the tint; pressed controls give immediate feedback. Keyboard focus stays
distinct from selection. In forced colours retain outlines, text and current
markers. Maintain WCAG 2.2 AA contrast on the actual surrounding surfaces:
4.5:1 for normal text, 3:1 for large text and essential visual cues.

## Portraits and evidence graphics

Use the study's local flat-vector portraits: round field, head and shoulders,
simple features, distinct hair and accessories. Repeat each identity consistently
at about 43 px, or 32–36 px in compact layouts, always beside a text name.
The reference pairs are background and clothing, not text colours:

| Agent | Field | Clothing |
| --- | --- | --- |
| General | `#C5D7E3` | `#25465F` |
| Coder | `#A9D7C4` | `#216D5B` |
| Reviewer | `#EFCF92` | `#8D531C` |
| Debugger | `#EDBBA2` | `#A4442A` |
| Researcher | `#D6C9E6` | `#664B85` |

For a known agent without artwork use a neutral monogram and its actual name.
For unknown attribution use a neutral marker and “Agent unknown” where
permitted. Never assign a familiar face by guessing. Portraits illustrate
roles, not proof of a particular invocation, person or authority.

The journal's fine vertical thread is a reading guide, not a causal arrow.
Use compact labelled bars only for evidenced intervals on a shared time scale.
Always provide text equivalents. No motion is necessary. Keep selection,
copying and inspection possible without animation, hover or a pointer.

## References

- [Engineering journal experience, including responsive states and checks](docs/design/design-spec/ds-004-loom-ltd-journal.md)
