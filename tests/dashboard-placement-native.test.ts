import { test, expect, describe } from "bun:test"
import { readFileSync, readdirSync } from "node:fs"
import { createPlacementCheck, placementAdmissionOver, startPlacementAdmission, type PlacementOwner } from "../src/dashboard-placement.js"
import type { PlacementBinding, PlacementReader, PlacementResult, PlacementRow, PlacementUnavailable, SharedReader } from "../src/placement-reader.js"
import type { PlacementVerdict } from "../src/session-catalog.js"

// ADR-011 section 6 (eligibility and consistency) and the "unknown is unavailable" rule, over a FAKE placement reader. No database, no
// host, no file is opened: the reader's own contract (SQL, descriptors, locks, release) is pinned in `placement-reader-native.test.ts`.
// This file pins what the dashboard does with the reader's rows.

const PROJECT = "prj_owner"
const WORK = "/work/atlas"
type Stored = { project?: string | null; workspace?: string; directory?: string | null; updated: number }
const native = (id: string, over: Record<string, unknown> = {}) => ({ id, projectID: PROJECT, location: { directory: WORK }, time: { created: 1, updated: 100 }, title: "SECRET-TITLE", ...over })

/** A reader over a map of stored rows. Records every read; `unavailable` makes it refuse; `state` is what `state()` reports (it asks no host). */
function fakeReader(rows: Record<string, Stored>) {
  const world = { rows, unavailable: undefined as PlacementUnavailable | undefined, state: "ready" as ReturnType<PlacementReader["state"]>, calls: [] as string[][], extra: [] as PlacementRow[] }
  const reader: { -readonly [K in keyof PlacementReader]: PlacementReader[K] } = {
    engine: { sqliteVersion: "3.53.4" },
    read(ids): PlacementResult {
      world.calls.push([...ids])
      if (world.unavailable) return { available: false, reason: world.unavailable, latched: false, evidence: {} }
      const found: PlacementRow[] = ids.flatMap(id => {
        const row = world.rows[id]
        return row ? [{ id, projectID: row.project === undefined ? PROJECT : row.project, workspaceType: row.workspace ?? "null", directory: row.directory === undefined ? WORK : row.directory, timeUpdated: row.updated }] : []
      })
      return { available: true, rows: [...found, ...world.extra], evidence: {} }
    },
    dispose() {},
    state: () => world.state,
  }
  return { world, reader }
}
function gate(rows: Record<string, Stored>, options: { bound?: boolean } = {}) {
  const f = fakeReader(rows), reports: string[] = []
  const check = createPlacementCheck({ reader: () => (options.bound === false ? undefined : f.reader), projectID: PROJECT, report: message => reports.push(message) })
  return { ...f, check, reports }
}
const admittedOf = (verdict: PlacementVerdict) => (verdict.available ? [...verdict.admitted].sort() : "unavailable")

describe("one snapshot decides each Session (section 6 item 2)", () => {
  test("a Session is eligible only with no workspace, the owner's project, the directory the native record named, and an update time that is not older", () => {
    const g = gate({
      ses_equal: { updated: 100 }, ses_newer: { updated: 250 },
      ses_placed: { updated: 100, workspace: "text" }, ses_other_project: { updated: 100, project: "prj_other" }, ses_null_project: { updated: 100, project: null },
      ses_moved: { updated: 100, directory: "/work/elsewhere" }, ses_null_directory: { updated: 100, directory: null }, ses_weird_type: { updated: 100, workspace: "integer" },
    })
    const ids = ["ses_equal", "ses_newer", "ses_placed", "ses_other_project", "ses_null_project", "ses_moved", "ses_null_directory", "ses_weird_type", "ses_deleted"]
    const verdict = g.check(ids.map(id => native(id)))
    expect(admittedOf(verdict)).toEqual(["ses_equal", "ses_newer"])
    expect(g.world.calls).toEqual([ids]) // One snapshot, every Session asked once, the deleted one included.
    expect(g.reports).toEqual([])
  })

  test("the native record must name the owner's project too: a snapshot that agrees with a foreign record admits nothing", () => {
    const g = gate({ ses_a: { updated: 100, project: "prj_other" } })
    expect(admittedOf(g.check([native("ses_a", { projectID: "prj_other" })]))).toEqual([])
  })

  test("no Session to place needs no snapshot: a source that can answer confirms an empty verdict, and no zero-ID read is made", () => {
    const g = gate({})
    expect(admittedOf(g.check([]))).toEqual([])
    expect(admittedOf(g.check([{ title: "not a session" }, { id: 7 }]))).toEqual([]) // Records with no string ID are not Sessions.
    expect(g.world.calls).toEqual([])
    expect(g.reports).toEqual([])
  })
})

describe("unknown and contradictory are unavailable, never empty (section 6 'Binding contradiction', section 7)", () => {
  test("a time_updated older than the native record voids the WHOLE snapshot, not only its row", () => {
    const g = gate({ ses_a: { updated: 100 }, ses_b: { updated: 99 }, ses_c: { updated: 100 } })
    expect(admittedOf(g.check([native("ses_a"), native("ses_b"), native("ses_c")]))).toBe("unavailable")
    expect(g.reports).toEqual(["Dashboard placement admission unavailable (older-than-native)"])
    // The control: the same Sessions without the older row are eligible, so the older row alone caused it.
    expect(admittedOf(g.check([native("ses_a"), native("ses_c")]))).toEqual(["ses_a", "ses_c"])
    // The contradiction counts even when that row would have been refused anyway (placed): an older row is never from the host's file.
    const placed = gate({ ses_a: { updated: 100 }, ses_b: { updated: 1, workspace: "text" } })
    expect(admittedOf(placed.check([native("ses_a"), native("ses_b")]))).toBe("unavailable")
  })

  test("a contradiction in a later snapshot of a long list voids the whole list; an unavailable one does too", () => {
    const ids = Array.from({ length: 120 }, (_, index) => `ses_${String(index).padStart(3, "0")}`)
    const rows = Object.fromEntries(ids.map(id => [id, { updated: 100 } as Stored]))
    const clean = gate(rows)
    expect(admittedOf(clean.check(ids.map(id => native(id)))).length).toBe(120)
    expect(clean.world.calls.map(call => call.length)).toEqual([50, 50, 20]) // At most 50 Sessions per snapshot, the reader's own bound.
    const contradicted = gate({ ...rows, ses_110: { updated: 5 } })
    expect(admittedOf(contradicted.check(ids.map(id => native(id))))).toBe("unavailable")
    expect(contradicted.world.calls).toHaveLength(3)
    const refused = gate(rows)
    let reads = 0
    const original = refused.reader.read
    refused.reader.read = ids => (++reads === 2 ? { available: false, reason: "busy", latched: false, evidence: {} } : original(ids))
    expect(admittedOf(refused.check(ids.map(id => native(id))))).toBe("unavailable")
    expect(refused.reports).toEqual(["Dashboard placement admission unavailable (busy)"])
    expect(reads).toBe(2) // The third snapshot is not taken once one failed.
  })

  test("a source that is not bound, and every reason the reader can give, is unavailable", () => {
    const unbound = gate({ ses_a: { updated: 100 } }, { bound: false })
    expect(admittedOf(unbound.check([native("ses_a")]))).toBe("unavailable")
    expect(unbound.reports).toEqual(["Dashboard placement admission unavailable (unbound)"])
    const g = gate({ ses_a: { updated: 100 } })
    const reasons: PlacementUnavailable[] = ["disposed", "latched", "reentrant", "platform", "engine-version", "data-directory", "file-identity", "descriptors", "locks",
      "proc-unreadable", "open-failed", "busy", "persist-wal", "journal-size-limit", "migration-inventory", "schema", "journal-mode", "row-shape", "sqlite-error", "internal-error",
      "lifecycle-failure", "close-failed", "close-residue", "release-unverifiable", "post-close-identity", "post-close-locks"]
    for (const reason of reasons) {
      g.world.unavailable = reason
      expect(admittedOf(g.check([native("ses_a")])), reason).toBe("unavailable")
    }
    expect(g.reports).toEqual(reasons.map(reason => `Dashboard placement admission unavailable (${reason})`))
    g.world.unavailable = undefined
    expect(admittedOf(g.check([native("ses_a")]))).toEqual(["ses_a"]) // The reader recovering is seen at once: nothing was remembered.
  })

  test("a source that cannot answer is unavailable even with no Session to place, and still makes no zero-ID read (section 7)", () => {
    const nothing: Record<string, unknown>[][] = [[], [{ title: "not a session" }, { id: 7 }]]
    const unbound = gate({}, { bound: false })
    for (const records of nothing) expect(admittedOf(unbound.check(records))).toBe("unavailable")
    expect(unbound.reports).toEqual(Array(nothing.length).fill("Dashboard placement admission unavailable (unbound)"))
    const g = gate({})
    for (const state of ["latched", "disposed"] as const) {
      g.world.state = state
      for (const records of nothing) expect(admittedOf(g.check(records)), state).toBe("unavailable")
    }
    expect(g.reports).toEqual(["latched", "latched", "disposed", "disposed"].map(reason => `Dashboard placement admission unavailable (${reason})`))
    g.world.state = "ready"
    expect(admittedOf(g.check([]))).toEqual([]) // The same source, ready again, confirms nothing to place.
    expect(g.world.calls).toEqual([]) // No state asked the reader for a snapshot of zero IDs.
    expect(unbound.world.calls).toEqual([])
  })

  test("a native record that cannot be compared is unknown, not refused: no update time, a fractional one, no project, no directory", () => {
    const g = gate({ ses_a: { updated: 100 }, ses_b: { updated: 100 } })
    for (const broken of [
      native("ses_b", { time: { created: 1 } }), native("ses_b", { time: { created: 1, updated: 100.5 } }), native("ses_b", { time: { created: 1, updated: "100" } }),
      native("ses_b", { time: undefined }), native("ses_b", { projectID: undefined }), native("ses_b", { location: {} }), native("ses_b", { location: undefined }),
    ]) expect(admittedOf(g.check([native("ses_a"), broken])), JSON.stringify(broken)).toBe("unavailable")
    expect(g.world.calls).toEqual([]) // Unknown before any snapshot: nothing is read for it.
    expect(new Set(g.reports)).toEqual(new Set(["Dashboard placement admission unavailable (native-record-incomplete)"]))
  })

  test("two native records of one Session that disagree are a contradiction; identical ones are one Session", () => {
    const g = gate({ ses_a: { updated: 100 } })
    expect(admittedOf(g.check([native("ses_a"), native("ses_a")]))).toEqual(["ses_a"])
    expect(g.world.calls).toEqual([["ses_a"]])
    for (const other of [native("ses_a", { time: { created: 1, updated: 101 } }), native("ses_a", { location: { directory: "/work/other" } }), native("ses_a", { projectID: "prj_other" })])
      expect(admittedOf(g.check([native("ses_a"), other]))).toBe("unavailable")
    expect(g.reports.at(-1)).toBe("Dashboard placement admission unavailable (native-records-conflict)")
  })

  test("a row the reader returns for a Session nobody asked about is unavailable", () => {
    const g = gate({ ses_a: { updated: 100 } })
    g.world.extra = [{ id: "ses_stranger", projectID: PROJECT, workspaceType: "null", directory: WORK, timeUpdated: 100 }]
    expect(admittedOf(g.check([native("ses_a")]))).toBe("unavailable")
    expect(g.reports).toEqual(["Dashboard placement admission unavailable (unexpected-row)"])
  })
})

describe("nothing is kept or leaked", () => {
  test("every check asks the reader again: a Session placed after one check is refused by the next, and one that left is admitted", () => {
    const g = gate({ ses_a: { updated: 100 }, ses_b: { updated: 100, workspace: "text" } })
    const both = [native("ses_a"), native("ses_b")]
    expect(admittedOf(g.check(both))).toEqual(["ses_a"])
    g.world.rows.ses_a = { updated: 100, workspace: "text" }
    g.world.rows.ses_b = { updated: 100 }
    expect(admittedOf(g.check(both))).toEqual(["ses_b"])
    expect(g.world.calls).toHaveLength(2)
  })

  test("a verdict carries only the eligible IDs, and reports carry only fixed reason codes: no ID, title, path, project or time", () => {
    const g = gate({ ses_a: { updated: 100 }, ses_b: { updated: 1 } })
    const verdict = g.check([native("ses_a")])
    expect(Object.keys(verdict).sort()).toEqual(["admitted", "available"])
    g.check([native("ses_a"), native("ses_b")])
    g.reader.read = () => ({ available: false, reason: "busy", latched: false, evidence: {} })
    g.check([native("ses_a")])
    expect(g.reports.length).toBeGreaterThan(1)
    for (const message of g.reports) {
      expect(message).toMatch(/^Dashboard placement admission unavailable \([a-z-]+\)$/)
      expect(message).not.toMatch(/ses_|SECRET|\/work|prj_|100/)
    }
  })
})

describe("the production source binds the reader and nothing else", () => {
  const complete = native("ses_a")
  const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0))

  // The test runner is not a stdio-launched OpenCode serving process, so a profiled version still stops at the launch form.
  const profiled = { version: "2.5.1", channel: "latest" }
  for (const [version, reason] of [["2.5.1", "unsupported-launch"], ["2.6.1", "unsupported-launch"], ["2.6.0", "unsupported-host"], [undefined, "unsupported-host"]] as const) {
    test(`outside a qualified stdio host (version ${String(version)}) the reader never binds: every check is unavailable and the one report is the fixed reason ${reason}`, async () => {
      const reports: string[] = []
      const admission = startPlacementAdmission({ projectID: PROJECT, workspaceID: undefined, lifetime: new AbortController().signal, app: { version, channel: "latest" }, report: message => reports.push(message) })
      await settle()
      expect(reports).toEqual([`Dashboard placement admission is not supported here (${reason})`])
      expect(admittedOf(admission.check([complete]))).toBe("unavailable")
      expect(admittedOf(admission.check([]))).toBe("unavailable")
      admission.dispose()
    })
  }

  test("outside a qualified stdio host the reader never binds: every check is unavailable and the one report is a fixed reason code", async () => {
    const reports: string[] = []
    const admission = startPlacementAdmission({ projectID: PROJECT, workspaceID: undefined, lifetime: new AbortController().signal, app: profiled, report: message => reports.push(message) })
    await settle()
    expect(reports).toHaveLength(1)
    expect(reports[0]).toMatch(/^Dashboard placement admission is not supported here \([a-z-]+\)$/)
    expect(admittedOf(admission.check([complete]))).toBe("unavailable")
    expect(admittedOf(admission.check([]))).toBe("unavailable") // Nothing to place is not "none eligible" from a source that never bound.
    admission.dispose()
    admission.dispose()
    expect(admittedOf(admission.check([complete]))).toBe("unavailable")
    expect(admittedOf(admission.check([]))).toBe("unavailable")
  })

  test("an owner that is itself in a workspace, and one that has already stopped, never bind", async () => {
    const placed: string[] = [], stopped: string[] = []
    const lifetime = new AbortController()
    startPlacementAdmission({ projectID: PROJECT, workspaceID: "wrk_1", lifetime: lifetime.signal, app: profiled, report: message => placed.push(message) })
    lifetime.abort()
    startPlacementAdmission({ projectID: PROJECT, workspaceID: undefined, lifetime: lifetime.signal, app: profiled, report: message => stopped.push(message) })
    await settle()
    expect(placed).toEqual(["Dashboard placement admission is not supported here (owner-placed)"])
    expect(stopped).toEqual(["Dashboard placement admission is not supported here (stopped)"])
  })
})

describe("the settle continuation offers the one bound reader to the owner (ADR-014 F3a, architect handoff 491a878b)", () => {
  const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0))
  const sharedOf = (f: ReturnType<typeof fakeReader>): SharedReader => ({ ...f.reader, readLookup: () => { throw new Error("not used here") }, readRecipients: () => { throw new Error("not used here") } }) as unknown as SharedReader
  const owner = (over: Partial<PlacementOwner> = {}): PlacementOwner & { reports: string[] } => {
    const reports: string[] = []
    return { projectID: PROJECT, workspaceID: undefined, lifetime: new AbortController().signal, app: { version: "2.5.1", channel: "latest" }, report: message => reports.push(message), reports, ...over }
  }

  test("the callback runs once, with the very reader that binds, after the stop check and BEFORE the reader is published to the check", async () => {
    const f = fakeReader({ ses_a: { updated: 100 } }), shared = sharedOf(f)
    const seen: unknown[] = []
    let admission!: ReturnType<typeof placementAdmissionOver>
    const o = owner({ bound: reader => {
      seen.push(reader)
      // Not yet published: a check made inside the callback still finds no source.
      expect(admittedOf(admission.check([native("ses_a")]))).toBe("unavailable")
    } })
    admission = placementAdmissionOver(async () => ({ bound: true, reader: shared } as PlacementBinding), o)
    await settle()
    expect(seen).toEqual([shared])
    expect(seen[0]).toBe(shared)
    expect(admittedOf(admission.check([native("ses_a")]))).toEqual(["ses_a"]) // published after it
    expect(o.reports.filter(m => m.includes("unavailable"))).toHaveLength(1) // the one check made inside the callback
  })

  test("an unbound source, a source that stopped before it bound, and a rejected binder never offer a reader", async () => {
    const f = fakeReader({}), disposals: string[] = []
    const shared = { ...sharedOf(f), dispose: () => { disposals.push("disposed") } } as SharedReader
    const calls: string[] = []
    const o = (name: string) => owner({ bound: () => { calls.push(name) } })
    const unbound = placementAdmissionOver(async () => ({ bound: false, reason: "unsupported-host" } as PlacementBinding), o("unbound"))
    const stopped = placementAdmissionOver(async () => ({ bound: true, reader: shared } as PlacementBinding), o("stopped"))
    stopped.dispose() // before the binding settles
    const rejected = placementAdmissionOver(async () => { throw new Error("boom") }, o("rejected"))
    await settle()
    expect(calls).toEqual([])
    expect(admittedOf(unbound.check([native("ses_a")]))).toBe("unavailable")
    expect(admittedOf(rejected.check([native("ses_a")]))).toBe("unavailable")
    expect(disposals).toEqual(["disposed"]) // the stopped source latched the reader it bound, once, and handed it to no one (the callback list above is empty)
  })

  test("a throwing callback is contained with one fixed report, never an unhandled rejection, and the reader is still published", async () => {
    const f = fakeReader({ ses_a: { updated: 100 } })
    const o = owner({ bound: () => { throw new Error("SECRET-DETAIL ses_a /home/x") } })
    const admission = placementAdmissionOver(async () => ({ bound: true, reader: sharedOf(f) } as PlacementBinding), o)
    await settle()
    expect(o.reports).toEqual(["Dashboard placement admission could not offer the reader to the owner (owner-failed)"])
    expect(admittedOf(admission.check([native("ses_a")]))).toEqual(["ses_a"])
  })

  test("an owner without a callback is exactly the source it was: the reader is published and nothing is offered", async () => {
    const f = fakeReader({ ses_a: { updated: 100 } })
    const o = owner()
    const admission = placementAdmissionOver(async () => ({ bound: true, reader: sharedOf(f) } as PlacementBinding), o)
    await settle()
    expect(admittedOf(admission.check([native("ses_a")]))).toEqual(["ses_a"])
    expect(o.reports).toEqual([])
  })
})

describe("static constraints", () => {
  const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8")
  const code = (file: string) => read(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "")

  test("the module imports only the shared pure admission, the reader's public binder and types, reads no file, environment or process, and holds no state of its own", () => {
    const source = code("dashboard-placement.ts")
    expect([...source.matchAll(/^import .*$/gm)].map(match => match[0])).toEqual([
      'import { admitSnapshot, collectNativeFacts, SNAPSHOT_IDS } from "./placement-admission.js"',
      // DELIBERATE PIN UPDATE (Action e3d57090, plugin capture): the type names of the one shared reader and of the binder's result, for the owner callback and the binder seam.
      'import { bindPlacementReader, type PlacementBinding, type PlacementReader, type SharedReader } from "./placement-reader.js"', 'import type { PlacementCheck, PlacementVerdict } from "./session-catalog.js"'])
    // The section 6 predicate is not written here: this module calls the one shared function (which the F2 lookup calls too) and compares nothing itself.
    expect(source).not.toMatch(/workspaceType|timeUpdated|older-than-native|unexpected-row|native-record-incomplete|native-records-conflict|\.directory\b|\.updated\b/)
    expect(source.match(/bindPlacementReader\(/g)).toHaveLength(1)
    expect(source).not.toMatch(/bindPlacementReaderOnHost|realPlacementHost|PLACEMENT_SQL|placement-qualification|injectPlacementFault/)
    expect(source).not.toMatch(/node:|bun:|process\.|console\.|readFile|writeFile|\bfs\b|\.env\b|Database|setTimeout|setInterval|JSON\.stringify|localStorage|Bun\./)
    expect(source).not.toMatch(/^(let|var|const \w+ = new (Map|Set)|export let)/m) // No module-level state: everything lives in a call or an owner.
    // The production source takes the owner's facts and nothing else: no host, path, mode, override or option reaches the binder.
    expect(source).toContain("export const startPlacementAdmission: PlacementStarter = owner =>")
    expect(source).toContain("bindPlacementReader({ workspaceID: owner.workspaceID, lifetime: owner.lifetime, app: owner.app })")
    // The settle continuation lives in `placementAdmissionOver`, whose one production caller is `startPlacementAdmission` with the real binder.
    expect(source.match(/placementAdmissionOver\(/g)).toHaveLength(2) // the definition and that one call
    expect(source).toMatch(/startPlacementAdmission: PlacementStarter = owner =>\s*placementAdmissionOver\(\(\) => bindPlacementReader\(\{ workspaceID: owner\.workspaceID, lifetime: owner\.lifetime, app: owner\.app \}\), owner\)/)
    for (const file of readdirSync(new URL("../src/", import.meta.url))) if (file.endsWith(".ts") && file !== "dashboard-placement.ts") expect(read(file), file).not.toContain("placementAdmissionOver")
  })

  test("the routes receive a verdict function only: none imports the placement module or the reader, or calls it, and the listener and page know nothing of placement", () => {
    for (const file of ["session-catalog.ts", "session-journal.ts", "session-actions.ts"]) {
      const source = code(file)
      expect(source, file).not.toMatch(/placement-reader|dashboard-placement|bindPlacementReader|\.read\(/)
    }
    // The core test build (`tsconfig.core.json`) reaches the route modules through the Store; they must not pull `bun:sqlite` in again.
    expect(code("session-catalog.ts")).toContain("export type PlacementCheck =")
    expect(code("dashboard-listener.ts")).not.toMatch(/placement/i)
    // Two words of the page's copy contain the letters: "replacement" (a replacement Session) and the label ARS-025 section 3 gives an undated Child Session
    // note. Neither says anything of the mechanism, so the test looks for the word itself and without that label.
    expect(code("dashboard-page.ts").replaceAll("Child Session · placement unknown", "")).not.toMatch(/\bplacement/i)
  })

  test("only the plugin composes the production source, once, and disposes it before the owner's lifetime ends", () => {
    const source = code("plugin.ts")
    expect(source.match(/startPlacementAdmission/g)).toHaveLength(2) // The import and the default of the seam.
    // ARS-025 section 12.1: no owner is handed the source's check any more. The routes read the bound reader through the roots source bridge (the reader slot), so nothing names `placement.check`.
    expect(source).not.toMatch(/placement\.check|placement: placement/)
    expect(source).toMatch(/placement\.dispose\(\)\n\s*lifetime\.abort\(\)/) // Disposed first, immediately before the lifetime ends.
  })
})
