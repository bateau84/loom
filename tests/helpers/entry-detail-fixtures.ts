import { readdirSync, readFileSync } from "node:fs"
import { familyFixture } from "./recorded-activity-fixtures.js"

// The shared ARS-025 section 4.4 bodies of tests/fixtures/ars025-entry-detail/ (see its README), as the page's tests and its Chrome proof read them. A fixture is served
// exactly as its file is. Where a page needs a Timeline that lists the entry, only that list row is built here from the entry's own kind, agent and time.

export const ENTRY_ROUTE = "/catalog/session/entry"
const ROOT = new URL("../fixtures/ars025-entry-detail/", import.meta.url)

/** The exact bytes of an entry-detail fixture file (`valid/…json` or `invalid/…json`). */
export const entryText = (relative: string) => readFileSync(new URL(relative, ROOT), "utf8")
export const entryFixture = (relative: string): any => JSON.parse(entryText(relative))
export const entryFiles = (directory: "valid" | "invalid") => readdirSync(new URL(`${directory}/`, ROOT)).filter(name => name.endsWith(".json")).sort()

/** The sealed handle the list row of the entry under test carries (40 base64url characters, as the family fixtures'). */
export const ENTRY_HANDLE = "e9_" + "A".repeat(37)

/** The list row (ARS-025 section 3 `RetainedFact`) of the entry a fixture answers, from the entry's own kind, agent and recorded time and the keys of its kind. */
export function listRow(entry: any, handle = ENTRY_HANDLE) {
  const own: Record<string, unknown> =
    entry.kind === "tool-started" ? { tool: entry.tool, dispatch: entry.tool === "subagent" ? { outcome: null, reported_recipient: null } : null }
    : entry.kind === "tool-finished" ? { tool: entry.tool, status: entry.status, dispatch: null }
    : { excerpt: entry.text === null ? null : String(entry.text), truncated: false }
  return { kind: entry.kind, recorded_at: entry.recorded_at, agent: entry.agent, entry: handle, ...own }
}

/** A retained Timeline of one dated row for a Session: the row of `entry`, tracked exactly when the entry carries an attribution. No family, no continuation. */
export function timelineWith(handle: string, title: string | null, entry: any) {
  const base = familyFixture("timeline/valid/retained-family-unavailable-last-page.json")
  // The list row is a valid one even where the entry under test is not (an invalid attribution is the entry's, never the list's).
  const attribution = entry.attribution === "best-effort" || entry.attribution === "provisional" ? entry.attribution : null
  const fact = listRow(entry)
  const toolPhase = fact.kind === "tool-started" || fact.kind === "tool-finished"
  const occurrence = { occurrence: "fact", dated: true, tied: false, attribution, fact,
    ...(toolPhase ? { paired_entry: null, recorded_skill: null,
      ...(entry.tool === "subagent" ? { requested_subagent: null } : {}) } : {}) }
  return { ...base, session: { handle, title }, tracking: attribution !== null,
    occurrences: [occurrence] }
}

/** `count` provisional claims of one Session, each with its own sealed handle and its own minute: a Timeline whose rows can all stay open at once. Newest first, row 0 is the newest (10:59, 10:58, ...). */
export const rowHandle = (index: number) => `e${index}_` + "A".repeat(37)
export function rowEntry(index: number) {
  const entry = entryFixture("valid/claim-provisional.json").entry
  return { ...entry, recorded_at: `2026-12-18T10:${String(59 - index).padStart(2, "0")}:00.000Z`, text: `Row ${index}` }
}
export function timelineRows(handle: string, title: string | null, count: number) {
  const base = familyFixture("timeline/valid/retained-family-unavailable-last-page.json")
  return { ...base, session: { handle, title }, tracking: true,
    occurrences: Array.from({ length: count }, (_, index) => ({ occurrence: "fact", dated: true, tied: false, attribution: "provisional", fact: listRow(rowEntry(index), rowHandle(index)) })) }
}
