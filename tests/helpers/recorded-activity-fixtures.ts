import { readdirSync, readFileSync } from "node:fs"
import { json } from "./fake-browser.js"

// The shared ARS-025 section 7 bodies of tests/fixtures/ars025-recorded-activity/ (see its README), as the page's tests read them. Nothing here reads
// a live service and nothing restates a body: a fixture is served exactly as its file is, and where a test needs the page to ask about a Session it
// chose at run time, only the Session's own identity (handle, title) is set; every count, label and breakdown stays the file's.

export const STATISTICS = "/catalog/session/statistics"
const ROOT = new URL("../fixtures/ars025-recorded-activity/", import.meta.url)
const FAMILY = new URL("../fixtures/ars025-family-timeline/", import.meta.url)

/** The exact bytes of a recorded-activity fixture file (`valid/…json` or `invalid/…json`). */
export const activityText = (relative: string) => readFileSync(new URL(relative, ROOT), "utf8")
export const activityFixture = (relative: string): any => JSON.parse(activityText(relative))
/** The file names of one fixture directory, sorted. */
export const activityFiles = (directory: "valid" | "invalid") => readdirSync(new URL(`${directory}/`, ROOT)).filter(name => name.endsWith(".json")).sort()
/** A family-Timeline fixture (rail and Timeline bodies), the way the page's Timeline tests read them. */
export const familyFixture = (relative: string): any => JSON.parse(readFileSync(new URL(relative, FAMILY), "utf8"))

/** The fixture's body for the Session the page asked about: the same counts, with only that Session's identity set (the title stays the file's unless given). */
export function activityFor(relative: string, handle: string, title?: string | null) {
  const body = activityFixture(relative)
  return body.session ? { ...body, session: { handle, title: title === undefined ? body.session.title : title } } : body
}
/** Answers the statistics route from a fixture (a file name under valid/ or invalid/), whatever Session the page asks about; every other route is left alone. */
export const activityRoute = (relative: string, title?: string | null) => (path: string, text: string) =>
  path === STATISTICS ? json(activityFor(relative, JSON.parse(text).handle, title)) : undefined

/** A rail first page whose first row is exactly this Session, so a fixture body can be served byte for byte under its own handle. */
export function railOf(handle: string, title: string | null) {
  const page = familyFixture("rail/valid/first-page.json")
  return { ...page, rows: [{ handle, title }, ...page.rows.slice(1)] }
}
/** A short retained Timeline for any Session: one dated entry, no family and no continuation (a body any Session may be answered with). */
export const shortTimeline = (handle: string, title: string | null) => {
  const body = familyFixture("timeline/valid/retained-family-unavailable-last-page.json")
  return { ...body, session: { handle, title } }
}

/** For a test whose subject is not recorded activity: the statistics route fails, as a read the page could not complete, and says nothing about any title. */
export const unread = (path: string) => path === STATISTICS ? json({ status: "unavailable-host" }, 503) : undefined
