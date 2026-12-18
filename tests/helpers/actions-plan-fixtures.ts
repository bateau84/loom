import { readdirSync, readFileSync } from "node:fs"

// The shared ARS-025 section 11 bodies of tests/fixtures/ars025-actions-plan/ (see its README), as the page's tests and its Chrome proof read them. A fixture is served exactly as
// its file is; nothing here restates a body.

export const ACTIONS_ROUTE = "/catalog/session/actions"
export const PLAN_ROUTE = "/catalog/session/plan"
const ROOT = new URL("../fixtures/ars025-actions-plan/", import.meta.url)

/** The exact bytes of a fixture file, e.g. `actions/valid/tracked-mixed-ties.json` or `plan/invalid/earlier-body-no-tracking.json`. */
export const wireText = (relative: string) => readFileSync(new URL(relative, ROOT), "utf8")
export const wireFixture = (relative: string): any => JSON.parse(wireText(relative))
export const wireFiles = (directory: "actions/valid" | "actions/invalid" | "plan/valid" | "plan/invalid") =>
  readdirSync(new URL(`${directory}/`, ROOT)).filter(name => name.endsWith(".json")).sort().map(name => `${directory}/${name}`)

export const X = "1".repeat(64), R = "3".repeat(64)
export const A1 = "a".repeat(64), A2 = "b".repeat(64), A3 = "d".repeat(64), C1 = "c".repeat(64)

export const BEST = "Session attribution: best effort"
export const PROVISIONAL = "Provisional · Session attribution not established"
