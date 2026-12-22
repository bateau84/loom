import { afterEach, describe, expect, test } from "bun:test"
import { openRouteAssembly, type NativeSpec, type RouteAssembly } from "./helpers/route-assembly-world.js"

// ARD-022 milestone 1, end to end through the REAL core setup closure and the REAL listener (as `dashboard-routes-assembly-native.test.ts`): one instance serves a
// database in which Sessions of another directory and of another project are listed beside its own. Only the host's native Session API and the placement
// reader's rows are scripted. Every assertion is on the bytes a browser receives.
//
// What it proves, and what it does not. The rail and select list every eligible Session; each issued handle is scoped by this instance's own path check; every route
// that reads a Session's history answers the closed history-unavailable body for a handle that was only ever listed from elsewhere; a replacement answers "changed",
// never history-unavailable; a handle that some readable-here read has issued keeps today's answers. It does NOT claim that another instance would show the same
// history, and it is no evidence for the pinned placement fixtures (the placement reader here is the scripted one of `route-assembly-world`).

const HANDLE = /^[0-9a-f]{64}$/
const UNAVAILABLE = '{"status":"unavailable"}'
const CHANGED = '{"status":"changed"}'
const HISTORY_UNAVAILABLE = '{"status":"history-unavailable","reason":"not-verified-here"}'
const worlds: RouteAssembly[] = []
afterEach(async () => { for (const w of worlds.splice(0)) await w.close() })
const open = async () => { const w = await openRouteAssembly(); worlds.push(w); return w }
const here = (id: string, created: number, extra: Partial<NativeSpec> = {}): NativeSpec => ({ id, created, title: `Title ${id}`, ...extra })
const away = (id: string, created: number, extra: Partial<NativeSpec> = {}): NativeSpec => ({ id, created, title: `Title ${id}`, directory: "/work/another-clone", ...extra })
const elsewhereProject = (id: string, created: number): NativeSpec => ({ id, created, title: `Title ${id}`, projectID: "prj_other", directory: "/work/other-project" })

/** The rail's handles by title, in wire order. */
const rail = async (w: RouteAssembly) => {
  const response = await w.post("/catalog/sessions", {})
  expect(response.status).toBe(200)
  return (response.json.rows as Array<{ handle: string; title: string | null }>).map(row => ({ handle: row.handle, title: row.title }))
}
const handleOf = (rows: Array<{ handle: string; title: string | null }>, id: string) => rows.find(row => row.title === `Title ${id}`)!.handle
/** Every route that reads a Session's history, as the browser calls it. */
const reads = (handle: string) => ({
  timeline: ["/catalog/session/timeline", { handle }],
  statistics: ["/catalog/session/statistics", { handle }],
  actions: ["/catalog/session/actions", { handle }],
  plan: ["/catalog/session/plan", { handle, action: "a".repeat(64) }],
  entry: ["/catalog/session/entry", { handle, entry: "a".repeat(64) }],
}) as const

describe("a database with Sessions of two directories and two projects, served by one instance", () => {
  test("the rail and select list every eligible Session in native order, and no byte tells which one this instance can read", async () => {
    const w = await open()
    w.session(here("ses_here", 1000)); w.session(away("ses_dir2", 2000)); w.session(elsewhereProject("ses_proj2", 3000))
    w.session(here("ses_placed", 4000, { rowWorkspace: true })) // the database says it has a workspace: placement refuses it, whatever the path check says
    const rows = await rail(w)
    expect(rows.map(row => row.title)).toEqual(["Title ses_here", "Title ses_dir2", "Title ses_proj2"])
    for (const row of rows) expect(row.handle).toMatch(HANDLE)
    expect(new Set(rows.map(row => row.handle)).size).toBe(3)
    for (const row of rows) expect((await w.post("/catalog/session", { handle: row.handle })).text).toBe(JSON.stringify({ status: "ok", title: row.title }))
    // A native record the database refuses is not selectable under a handle made for another Session.
    expect((await w.post("/catalog/session", { handle: "b".repeat(64) })).text).toBe(UNAVAILABLE)
  })

  test("every history route answers the closed history-unavailable body for a Session listed from another directory or project, and today's bodies for the one served here", async () => {
    const w = await open()
    w.session(here("ses_here", 1000)); w.session(away("ses_dir2", 2000)); w.session(elsewhereProject("ses_proj2", 3000))
    await w.claim("ses_here", "HERE-CLAIM")
    const rows = await rail(w)

    for (const id of ["ses_dir2", "ses_proj2"]) {
      const handle = handleOf(rows, id)
      const bodies = Object.fromEntries(await Promise.all(Object.entries(reads(handle)).map(async ([name, [path, body]]) => [name, (await w.post(path, body)).text] as const)))
      // Timeline, statistics, Actions and Plan say it. The entry route cannot name an entry for such a Session (no page of it ever sealed one), so it is unavailable.
      expect(bodies).toEqual({ timeline: HISTORY_UNAVAILABLE, statistics: HISTORY_UNAVAILABLE, actions: HISTORY_UNAVAILABLE, plan: HISTORY_UNAVAILABLE, entry: UNAVAILABLE })
      // It is never worded as an empty journal: no Session, title, count or occurrence appears in it, and it is the same body byte for byte whatever the Session.
    }
    // It repeats: a visit makes no generation of its own, and no later body differs.
    expect((await w.post("/catalog/session/timeline", { handle: handleOf(rows, "ses_dir2") })).text).toBe(HISTORY_UNAVAILABLE)

    // The Session this instance serves answers as it always has.
    const mine = handleOf(rows, "ses_here")
    const timeline = (await w.post("/catalog/session/timeline", { handle: mine })).json
    expect(timeline).toMatchObject({ session: { handle: mine, title: "Title ses_here" }, scope: "retained", family: "links" })
    expect(timeline.occurrences.map((o: { fact?: { kind: string } }) => o.fact?.kind)).toEqual(["claim"])
    expect((await w.post("/catalog/session/statistics", { handle: mine })).json).toMatchObject({ session: { handle: mine }, team: { state: "counted", recorded: { entries: 1 } } })
    expect((await w.post("/catalog/session/actions", { handle: mine })).json).toEqual({ session: { handle: mine }, tracking: false, actions: [], continuation: null })
  })

  test("a replacement answers changed, never history-unavailable: the old handle, and the handle a request supersedes, whichever route made the new generation", async () => {
    const w = await open()
    w.session(away("ses_dir2", 2000))
    const [first] = await rail(w)
    expect((await w.post("/catalog/session/timeline", { handle: first!.handle })).text).toBe(HISTORY_UNAVAILABLE)
    // The Session is replaced (a new creation time): the next read of it, by any route, is a new lifetime.
    w.session(away("ses_dir2", 2500))
    // Timeline, statistics and select each supersede the old handle in their own request (T4), and say so.
    expect((await w.post("/catalog/session/timeline", { handle: first!.handle })).text).toBe(CHANGED)
    expect((await w.post("/catalog/session/statistics", { handle: first!.handle })).text).toBe(CHANGED)
    expect((await w.post("/catalog/session", { handle: first!.handle })).text).toBe(CHANGED)
    // Actions and Plan make no native read, so they cannot know about the replacement: a never-local handle is history-unavailable there, as before.
    expect((await w.post("/catalog/session/actions", { handle: first!.handle })).text).toBe(HISTORY_UNAVAILABLE)
    // The new lifetime has a new handle, never local, and it answers history-unavailable.
    const [second] = await rail(w)
    expect(second!.handle).not.toBe(first!.handle)
    expect((await w.post("/catalog/session/timeline", { handle: second!.handle })).text).toBe(HISTORY_UNAVAILABLE)
    expect((await w.post("/catalog/session/timeline", { handle: first!.handle })).text).toBe(CHANGED)
  })

  test("readable here is only ever gained: a handle that a readable-here read issued keeps today's answers when the Session is listed from elsewhere again", async () => {
    const w = await open()
    w.session(away("ses_flip", 2000, { directory: "/work/clone-two" }))
    const [listedAway] = await rail(w)
    expect((await w.post("/catalog/session/timeline", { handle: listedAway!.handle })).text).toBe(HISTORY_UNAVAILABLE)
    // The Session now runs in this instance's directory (the same lifetime): a readable-here read raises `local` on the SAME generation, so the handle is unchanged.
    w.session(here("ses_flip", 2000))
    const [listedHere] = await rail(w)
    expect(listedHere!.handle).toBe(listedAway!.handle)
    const timeline = (await w.post("/catalog/session/timeline", { handle: listedHere!.handle })).json
    expect(timeline).toMatchObject({ session: { handle: listedHere!.handle }, scope: "retained" })
    // It is listed from elsewhere again. `local` never reverts: the answer is today's for a Session this instance cannot read now, and never history-unavailable.
    w.session(away("ses_flip", 2000, { directory: "/work/clone-two" }))
    const after = await w.post("/catalog/session/timeline", { handle: listedHere!.handle })
    expect(after.text).toBe(UNAVAILABLE) // the journal rule's answer when nothing of this instance was witnessed; never history-unavailable, never changed
    expect((await w.post("/catalog/session/statistics", { handle: listedHere!.handle })).text).toBe(UNAVAILABLE)
    expect((await w.post("/catalog/session/actions", { handle: listedHere!.handle })).json).toMatchObject({ session: { handle: listedHere!.handle } })
  })

  test("a family is read for a Session served here only, and a child listed from another directory or project gets no link", async () => {
    const w = await open()
    w.session(here("ses_parent", 1000))
    w.session(here("ses_kid_here", 2000, { parentID: "ses_parent" }))
    w.session(away("ses_kid_dir2", 3000, { parentID: "ses_parent" }))
    const rows = await rail(w)
    expect(rows.map(row => row.title)).toEqual(["Title ses_parent"])
    const timeline = (await w.post("/catalog/session/timeline", { handle: rows[0]!.handle })).json
    expect(timeline).toMatchObject({ family: "links" })
    // Only the child this instance can read is a family note; the other directory's child is not named or counted.
    expect(timeline.occurrences.filter((o: { occurrence: string }) => o.occurrence === "note").map((o: { child: { title: string } }) => o.child.title)).toEqual(["Title ses_kid_here"])
    // A child of another PROJECT fails the family read, as today: the page says its family is unavailable, and names no child.
    w.session(elsewhereProject("ses_kid_proj2", 4000))
    w.session({ ...elsewhereProject("ses_kid_proj2", 4000), parentID: "ses_parent" })
    const failed = (await w.post("/catalog/session/timeline", { handle: rows[0]!.handle })).json
    expect(failed).toMatchObject({ family: "unavailable" })
    expect(JSON.stringify(failed)).not.toContain("ses_kid")
  })
})
