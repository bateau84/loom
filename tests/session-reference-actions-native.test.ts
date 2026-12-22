import { expect, test } from "bun:test"
import { SNAPSHOT_IDS } from "../src/placement-admission.js"
import { workReference } from "../src/collaboration.js"
import { TASK_LINK_POSITIONS } from "../src/retained-journal.js"
import { ACTION_HANDLE_BOUND, ACTIONS_CONTINUATION_BOUND, PLAN_ROSTER_ATTEMPTS } from "../src/session-actions.js"
import { atReadPoint, checkpointBusy, injected, ownedReads, spyContainment } from "./helpers/owner-read-faults.js"
import { openActionsWorld, UNAVAILABLE, type ActionsWorld } from "./helpers/reference-actions-world.js"
import { actor, authorOf, lifetime } from "./helpers/reference-world.js"

// The Related Actions list and the Plan answer under an ISSUED REFERENCE, as the owner answers them (ARS-025 sections 11 and 12.9, ARS-024 sections 6, 7 and 9,
// ADR-016, and the clarification of 1e1ef4b for 11.3). Every case drives the REAL Store over a disposable WAL file (a second connection is the independent
// writer), the REAL bridge, registry, reporter controls, tie classification, Plan derivation and entry codec. Only the host's native reads and the placement
// reader's rows are scripted. There is no route, listener or page: the owner's `send` is a recorder.

const V = "ses_v", R = "ses_r", U = "ses_u", P = "ses_p"
const claim = { kind: "claim", statement: "a claim" } as const
const explicit = (f: ActionsWorld, session: string, actionId: string, who: ReturnType<typeof lifetime>) =>
  f.w.store.record(actor(session), { action_id: actionId }, claim, { author: authorOf(who), provenance: "explicit" })
const unmarked = (f: ActionsWorld, session: string, actionId: string) => f.w.store.record(actor(session), { action_id: actionId }, claim)
const only = <T>(values: readonly T[]): T => { expect(values).toHaveLength(1); return values[0]! }
const KEYS = { list: ["session", "tracking", "actions", "continuation"], action: ["handle", "title", "goal", "state", "ties", "plan"], plan: ["session", "tracking", "action", "plan"] }
const tieLine = (action: { ties: Array<{ tie: string; attribution: string | null }> }) => action.ties.map(t => `${t.tie}=${t.attribution}`).join("+")

// The list is ordered by creation time, then Action ID (a random UUID). The Store stamps `created_at` to the millisecond, so Actions made in one loop can share it and
// then come back in an order no test can name. A case that names an order therefore states the times itself, and computes the expected order from those values alone.
type Seeded = { id: string; title: string; at: string }
/** `n` seconds after a fixed past instant, in the one ISO form the Store writes. */
const instant = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString()
/** An Action whose creation time is `at`: created through the Store, then stamped. */
const createdAt = (f: ActionsWorld, title: string, at: string): Seeded => {
  const action = f.w.store.create(title, "g", actor("ses_creator"))
  expect(f.w.db.query("UPDATE actions SET data=json_set(data,'$.created_at',?) WHERE id=?").run(at, action.id).changes).toBe(1)
  expect(f.w.store.action(action.id).created_at).toBe(at)
  return { id: action.id, title, at }
}
/** The order the list owes: creation time, then Action ID by code unit. Computed from the seeded values, never from what the list returned. */
const owed = (actions: readonly Seeded[]): Seeded[] =>
  [...actions].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
/**
 * `count` Actions named "Action 00", "Action 01", ... each tied to the viewer by `tie`, each with its own creation time except the last `tied`, which share one. With
 * `count` = 50 + k and `tied` > k, the equal-time group straddles the page boundary: the 50th and 51st Actions of the owed order have the same time, so only the Action ID
 * can say which of them ends the first page.
 */
function seedPaged(f: ActionsWorld, count: number, tied: number, tie: (actionId: string) => unknown): Seeded[] {
  const distinct = count - tied
  return Array.from({ length: count }, (_, i) => {
    const action = createdAt(f, `Action ${String(i).padStart(2, "0")}`, instant(Math.min(i, distinct)))
    tie(action.id)
    return action
  })
}

/** A Session V with one marked Action (tied by the Plan it saved), its reporters R (marked report) and U (unmarked report), and V's handle. */
function standard(options: { tracking?: boolean; keyOn?: boolean; sealEntries?: boolean } = {}) {
  const f = openActionsWorld(options)
  for (const id of [V, R, U]) f.session(id)
  const { action } = f.seed(V, [{ node: "t0", reporter: R }, { node: "t1", reporter: U, marked: false }])
  const handle = f.issue(V)
  return { f, action, handle, actionHandle: f.actionHandle(handle) }
}

test("pins: every reporter the roster can name fits one placement snapshot, and the preflight's attempts are the legacy route's", () => {
  expect(TASK_LINK_POSITIONS).toBeLessThanOrEqual(SNAPSHOT_IDS)
  expect(PLAN_ROSTER_ATTEMPTS).toBe(3)
})

test("LIST: the closed bodies, each tie with its own label, an Action handle per (Session handle, Action), and nothing private on the wire", () => {
  const f = openActionsWorld()
  try {
    f.session(V)
    const A = f.fp(V)
    const [x, y] = [f.w.store.create("Fix cache expiry", "Stale reads stop after TTL", actor("ses_creator")), f.w.store.create("Regression coverage", "Cover the TTL path", actor("ses_creator"))]
    explicit(f, V, x.id, A)
    f.w.store.savePlan(x.id, 0, [{ id: "n1", kind: "task", title: "A task" }], actor(V, "planner"), f.author(V))
    unmarked(f, V, y.id)
    const handle = f.issue(V)
    const { body, text } = f.list(handle)
    expect(Object.keys(body)).toEqual(KEYS.list)
    expect(body).toMatchObject({ session: { handle }, tracking: true, continuation: null })
    expect(Object.keys(body.session)).toEqual(["handle"])
    // The two Actions are created in one millisecond as often as not, so their order is the Action IDs' and not the test's: each is read by its title.
    expect(body.actions).toHaveLength(2)
    const byTitle = (title: string) => only<any>(body.actions.filter((a: any) => a.title === title))
    expect(tieLine(byTitle("Fix cache expiry"))).toBe("activity=best-effort+plan-save=best-effort")
    expect(tieLine(byTitle("Regression coverage"))).toBe("activity=provisional")
    for (const a of body.actions) { expect(Object.keys(a)).toEqual(KEYS.action); for (const t of a.ties) expect(Object.keys(t)).toEqual(["tie", "attribution"]) }
    expect(byTitle("Fix cache expiry").plan).toEqual({ state: "saved", revision: 1 })
    expect(byTitle("Regression coverage").plan).toEqual({ state: "none" })
    // 64 lowercase hex Action handles, never an Action ID; the same list names the same handles; no native or ledger identity anywhere.
    for (const a of body.actions) expect(a.handle).toMatch(/^[0-9a-f]{64}$/)
    expect(f.list(handle).body.actions.map((a: any) => a.handle)).toEqual(body.actions.map((a: any) => a.handle))
    expect(text).not.toMatch(new RegExp(`${V}|${x.id}|${y.id}|ses_`))
    expect(f.state.gets).toEqual([]) // O2 makes no native read of the viewed Session
  } finally { f.close() }
})

test("LIST with tracking off: every attribution is null and `tracking` says false, and the window still excludes what lies outside it", () => {
  const f = openActionsWorld({ tracking: false, keyOn: false })
  try {
    f.session(V)
    const [x, y] = [f.w.store.create("Inside", "g", actor("ses_creator")), f.w.store.create("Outside", "g", actor("ses_creator"))]
    unmarked(f, V, x.id)
    const old = f.issue(V)
    // No key, so no fingerprint anywhere; the creation time alone shows that the lifetime was replaced (T4), which closes the old window at that point.
    f.replace(V, "slug-a", 200)
    const current = f.issue(V)
    expect(f.base.resolve(old)).toMatchObject({ state: "superseded" })
    unmarked(f, V, y.id)
    const before = f.list(old).body, after = f.list(current).body
    expect(before).toMatchObject({ tracking: false })
    expect(before.actions.map((a: any) => `${a.title}:${tieLine(a)}`)).toEqual(["Inside:activity=null"])
    expect(after.actions.map((a: any) => `${a.title}:${tieLine(a)}`)).toEqual(["Outside:activity=null"])
  } finally { f.close() }
})

test("LIST: a superseded handle is served by its own window, never `changed` and never redirected; the current handle sees only the replacement's ties", () => {
  const f = openActionsWorld()
  try {
    f.session(V)
    const A = f.fp(V), B = lifetime(V, "slug-b", 200)
    const [x, y, w, v] = ["X", "Y", "W", "V"].map(title => f.w.store.create(title, "g", actor("ses_creator")))
    explicit(f, V, x!.id, A); explicit(f, V, w!.id, A)
    const h0 = f.issue(V)
    f.replace(V, "slug-b", 200)
    const h1 = f.issue(V)
    expect(h1).not.toBe(h0)
    expect(f.base.resolve(h0)).toMatchObject({ state: "superseded" })
    explicit(f, V, x!.id, B); explicit(f, V, y!.id, B); explicit(f, V, v!.id, B)
    const titles = (handle: string) => f.list(handle).body.actions.map((a: any) => `${a.title}:${tieLine(a)}`).sort()
    expect(titles(h0)).toEqual(["W:activity=best-effort", "X:activity=best-effort"])
    expect(titles(h1)).toEqual(["V:activity=best-effort", "X:activity=best-effort", "Y:activity=best-effort"])
    // The one Action listed under both references has one Action handle per Session handle, each classified under its own reference.
    const handleOf = (handle: string, title: string) => f.list(handle).body.actions.find((a: any) => a.title === title).handle
    expect(handleOf(h0, "X")).not.toBe(handleOf(h1, "X"))
    expect(f.list("0".repeat(64)).text).toBe(UNAVAILABLE)
  } finally { f.close() }
})

test("LIST: a continuation opens only with the exact Session handle it was issued for; another handle for the same Session is unavailable with no read", () => {
  const f = openActionsWorld()
  try {
    f.session(V)
    const A = f.fp(V), B = lifetime(V, "slug-b", 200)
    const old = f.issue(V)
    // 52 Actions; the last six share one creation time, so the 50th and 51st are tied and the page boundary falls inside that group.
    const order = owed(seedPaged(f, 52, 6, id => explicit(f, V, id, A)))
    expect(order[49]!.at).toBe(order[50]!.at)
    f.replace(V, "slug-b", 200)
    const current = f.issue(V)
    for (let i = 0; i < 2; i++) explicit(f, V, f.w.store.create(`Later ${i}`, "g", actor("ses_creator")).id, B)
    const titles = (body: any) => body.actions.map((a: any) => a.title)
    const first = f.list(old).body
    expect(first.actions).toHaveLength(50)
    expect(first.continuation).toMatch(/^[0-9a-f]{64}$/)
    const second = f.list(old, first.continuation).body
    expect(second.continuation).toBeNull()
    // Both pages in the owed order, whichever Action ID ends the tied group's first part: every Action once, none twice, none missing.
    expect(titles(first)).toEqual(order.slice(0, 50).map(a => a.title))
    expect(titles(second)).toEqual(order.slice(50).map(a => a.title))
    expect([...titles(first), ...titles(second)]).toEqual(order.map(a => a.title))
    expect(new Set([...first.actions, ...second.actions].map((a: any) => a.handle)).size).toBe(52)
    // The same Session under another handle, a token nobody issued and a non-string token: unavailable, before any statement.
    f.hooked.trace.length = 0
    for (const bad of [{ handle: current, continuation: first.continuation }, { handle: old, continuation: "f".repeat(64) }, { handle: old, continuation: 7 }, { handle: old, continuation: { token: first.continuation } }]) {
      expect(f.owner.list(bad.handle, bad.continuation)).toBe(UNAVAILABLE)
    }
    expect(f.hooked.trace).toEqual([])
    expect(titles(f.list(old, first.continuation).body)).toEqual(titles(second)) // the token is revisitable, and gives the same page
  } finally { f.close() }
}, 30000)

test("PLAN: one task linked to a freshly admitted reporter, one not; the closed body, the reporter's own handle, and an entry that opens only for that reporter", async () => {
  const { f, action, handle, actionHandle } = standard()
  try {
    const answer = await f.plan(handle, actionHandle)
    const body = answer.body!
    expect(answer.bodies).toHaveLength(1)
    expect(Object.keys(body)).toEqual(KEYS.plan)
    expect(body.session).toEqual({ handle })
    expect(body.tracking).toBe(true)
    expect(body.action).toEqual({ handle: actionHandle, title: "Fix cache expiry", attribution: "best-effort" })
    expect(Object.keys(body.plan)).toEqual(["state", "revision", "saved_by", "progress", "nodes"])
    expect(body.plan).toMatchObject({ state: "saved", revision: 1, saved_by: "planner", progress: "shown" })
    const [t0, t1] = body.plan.nodes
    expect(Object.keys(t0.progress.last_report)).toEqual(["kind", "revision", "agent", "recorded_at", "entry"])
    expect(Object.keys(t0.progress.last_report.entry)).toEqual(["session", "entry"])
    // R's link names R's own generation, and its entry opens under R and nobody else.
    const link = t0.progress.last_report.entry
    expect(f.base.resolve(link.session)).toMatchObject({ id: R, g: 0, state: "current" })
    expect(f.entries.open(link.entry, R)).toMatchObject({ seq: expect.any(Number) })
    expect(f.entries.open(link.entry, U)).toBeUndefined()
    // The unmarked report stays visible without a link, and nothing says why.
    expect(Object.keys(t1.progress.last_report)).toEqual(["kind", "revision", "agent", "recorded_at"])
    expect(answer.text).not.toMatch(new RegExp(`${action.id}|ses_|record_id|sha256`))
  } finally { f.close() }
})

// ---- The Plan answer: what is withheld, what fails, and how the one final read is ordered ------------------------------------------------------------

/** One position per node: `L` when the node's last report carries a link to its journal entry, `-` when it does not (a report without a link, or a node without progress). */
const links = (body: any) => body.plan.nodes.map((node: any) => node.progress?.last_report?.entry === undefined ? "-" : "L").join("")
/** A Session V with one Action whose two tasks were reported complete by R and U, both with their own direct marks. */
function pair(options: { tracking?: boolean; keyOn?: boolean; sealEntries?: boolean } = {}) {
  const f = openActionsWorld(options)
  for (const id of [V, R, U]) f.session(id)
  const seeded = f.seed(V, [{ node: "t0", reporter: R }, { node: "t1", reporter: U }])
  const handle = f.issue(V)
  return { f, ...seeded, handle, actionHandle: f.actionHandle(handle) }
}
/** The answer was sent once, and nothing was reported as a failure. */
const served = (f: ActionsWorld, answer: { bodies: string[]; body?: any }) => { expect(answer.bodies).toHaveLength(1); expect(answer.body?.status).toBeUndefined(); expect(f.reported).toEqual([]) }

test("PLAN: both tasks link when both reporters are admitted; the Plan is exactly the one the list's Action names", async () => {
  const { f, handle, actionHandle } = pair()
  try {
    const answer = await f.plan(handle, actionHandle)
    served(f, answer)
    expect(links(answer.body)).toBe("LL")
    // One snapshot of both reporters, and one issuance over both reads, before the Plan is read.
    expect(f.state.snapshots).toEqual([[R, U]])
    expect(f.state.issued.map(i => [...i.ids].sort())).toEqual([[R, U]])
  } finally { f.close() }
})

test("PLAN with tracking off: sent with `tracking:false` and a null attribution; every task link is withheld and nothing else changes", async () => {
  const { f, handle, actionHandle } = pair({ tracking: false, keyOn: false })
  try {
    const answer = await f.plan(handle, actionHandle)
    served(f, answer)
    expect(answer.body).toMatchObject({ session: { handle }, tracking: false, action: { handle: actionHandle, title: "Fix cache expiry", attribution: null } })
    expect(answer.body!.plan).toMatchObject({ state: "saved", progress: "shown" })
    expect(links(answer.body)).toBe("--")
    expect(answer.body!.plan.nodes[0].progress.last_report.kind).toBe("completion")
  } finally { f.close() }
})

// The reader operation follows the lent key (ARS-025 sections 12.3 and 11.3; roots-source-bridge `snapshot`). The fixture's reader implements BOTH real operations and records each call, so a case
// can say which one an answer took. A mismatch is armed on a lookup result: it would make a reporter T7 (stale) if, and only if, the F2 lookup actually ran.
const OPS = (f: ActionsWorld) => f.state.readerCalls.map(call => `${call.op}:${call.ids.join(",")}`)
const readsOf = (f: ActionsWorld) => only(f.state.issued).reads.map(read => ({ id: read.id, lookup: read.lookup, cur: read.cur === null ? null : "fingerprint" })).sort((a, b) => a.id.localeCompare(b.id))
const issuedFor = (f: ActionsWorld, id: string) => { const outcome = only(f.state.outcomes); expect(outcome.kind).toBe("issued"); return outcome.kind === "issued" ? outcome.byId.get(id) : undefined }

test("PLAN with tracking off and no lent key: both reporters are admitted and issued from the placement-only read; no optional lookup runs, no link and no entry is sent", async () => {
  const { f, handle, actionHandle } = pair({ tracking: false, keyOn: false })
  try {
    f.lookupAs.set(R, "mismatch") // armed: had the lookup run, R would be stale (T7) instead of issued
    const answer = await f.plan(handle, actionHandle)
    served(f, answer)
    // The viewer's own handle and the answer's one snapshot of its two reporters took the placement-only `read`; the lookup was never called in this world's lifetime.
    expect(OPS(f)).toEqual([`read:${V}`, `read:${R},${U}`])
    expect(f.state.snapshots).toEqual([[R, U]])
    // Admitted with "unread is absent" (ARS-024 section 8 rule 8) and issued: one issuance over both, each reporter a fresh, issued generation.
    expect(readsOf(f)).toEqual([{ id: R, lookup: "absent", cur: null }, { id: U, lookup: "absent", cur: null }])
    expect(issuedFor(f, R)).toMatchObject({ kind: "issued", transition: "T1" })
    expect(issuedFor(f, U)).toMatchObject({ kind: "issued", transition: "T1" })
    // The real Plan answer: tracking false, null attribution, the report still visible, and no `entry` key anywhere in the bytes.
    expect(Object.keys(answer.body!)).toEqual(KEYS.plan)
    expect(answer.body).toMatchObject({ session: { handle }, tracking: false, action: { handle: actionHandle, attribution: null } })
    expect(answer.body!.plan).toMatchObject({ state: "saved", progress: "shown" })
    expect(links(answer.body)).toBe("--")
    expect(answer.text).not.toContain('"entry"')
    expect(answer.body!.plan.nodes.map((node: any) => node.progress.last_report.kind)).toEqual(["completion", "completion"])
  } finally { f.close() }
})

test("PLAN with tracking off: placement alone decides admission; an unplaced reporter is not issued, and a lookup that was never read cannot change the one that is", async () => {
  const { f, handle, actionHandle } = pair({ tracking: false, keyOn: false })
  try {
    f.unplaced.add(R)
    f.lookupAs.set(U, "mismatch") // armed, as above
    const answer = await f.plan(handle, actionHandle)
    served(f, answer)
    expect(OPS(f)).toEqual([`read:${V}`, `read:${R},${U}`])
    expect(readsOf(f)).toEqual([{ id: U, lookup: "absent", cur: null }])
    expect(issuedFor(f, U)).toMatchObject({ kind: "issued", transition: "T1" })
    expect(issuedFor(f, R)).toBeUndefined()
    expect(links(answer.body)).toBe("--")
    expect(answer.body).toMatchObject({ tracking: false, action: { attribution: null } })
  } finally { f.close() }
})

test("PLAN with tracking presented on but no key lent (ARS-025 section 12.3, third row): the reader operation follows the key, not the flag; attribution is unestablished and no cross-Session link is sent", async () => {
  const { f, handle, actionHandle } = pair({ tracking: true, keyOn: false })
  try {
    const answer = await f.plan(handle, actionHandle)
    served(f, answer)
    expect(OPS(f)).toEqual([`read:${V}`, `read:${R},${U}`])
    expect(readsOf(f)).toEqual([{ id: R, lookup: "absent", cur: null }, { id: U, lookup: "absent", cur: null }])
    expect(answer.body).toMatchObject({ tracking: true, action: { attribution: "provisional" } }) // the presentation does not flip, and the attribution is not established
    expect(links(answer.body)).toBe("--")
  } finally { f.close() }
})

test("PLAN control, tracking on with a lent key: the same Plan takes `readLookup` for the same reporters, reads each fingerprint, and links both tasks", async () => {
  const { f, handle, actionHandle } = pair()
  try {
    const answer = await f.plan(handle, actionHandle)
    served(f, answer)
    expect(OPS(f)).toEqual([`readLookup:${V}`, `readLookup:${R},${U}`]) // and no placement-only `read` in this world's lifetime
    expect(readsOf(f)).toEqual([{ id: R, lookup: "slug", cur: "fingerprint" }, { id: U, lookup: "slug", cur: "fingerprint" }])
    expect(issuedFor(f, R)).toMatchObject({ kind: "issued", transition: "T1" })
    expect(answer.body).toMatchObject({ session: { handle }, tracking: true, action: { handle: actionHandle, attribution: "best-effort" } })
    expect(links(answer.body)).toBe("LL")
    // The same two reporters under the same Plan, differing only in the lent key, are the whole difference between the two answers.
    expect(Object.keys(answer.body!)).toEqual(KEYS.plan)
  } finally { f.close() }
})

const unadmitted: Array<[string, (f: ActionsWorld) => void, string]> = [
  ["the path check refuses it", f => f.hidden.add(R), "-L"],
  ["its native read fails", f => f.getFails.add(R), "-L"],
  ["its native read names another Session", f => f.getAs.set(R, U), "-L"],
  ["placement does not admit it", f => f.unplaced.add(R), "-L"],
  ["placement is unavailable for every reporter", f => { f.state.placementDown = true }, "--"],
]
for (const [why, setup, expected] of unadmitted) {
  test(`PLAN: a reporter with no admitted read (${why}) loses only its own link; the Plan is still sent and the others still link`, async () => {
    const { f, handle, actionHandle } = pair()
    try {
      setup(f)
      const answer = await f.plan(handle, actionHandle)
      served(f, answer)
      expect(links(answer.body)).toBe(expected)
      expect(answer.body!.plan.progress).toBe("shown")
      expect(answer.body!.plan.nodes[0].progress.last_report.kind).toBe("completion") // the report stays visible
      if (why.startsWith("the path") || why.startsWith("its native")) expect(f.state.snapshots.flat()).not.toContain(R)
      expect(answer.text).not.toMatch(/ses_|\/home|secret/)
    } finally { f.close() }
  })
}

test("PLAN: an issuance that says T7 or T6 for a reporter withholds that reporter's control only; the Plan is sent and the viewer is unchanged", async () => {
  for (const [why, setup, transition] of [
    ["T7: the native record is stale against the snapshot", (f: ActionsWorld) => f.lookupAs.set(R, "mismatch"), "T7"],
    ["T6: another answer confirmed a newer generation after this observation", (f: ActionsWorld) => {
      f.issue(R)
      // Another answer confirms R's NEWER lifetime after this observation began, while this answer's read still shows the older one.
      f.hooks.get = id => { if (id === R) { f.replace(R, "slug-b", 200); f.issue(R); f.replace(R, "slug-a", 100) } }
    }, "T6"],
  ] as const) {
    const { f, handle, actionHandle } = pair()
    try {
      setup(f)
      const answer = await f.plan(handle, actionHandle)
      served(f, answer)
      const outcome = f.state.outcomes[0]
      expect(outcome?.kind, why).toBe("issued")
      expect(outcome?.kind === "issued" ? outcome.byId.get(R) : undefined, why).toMatchObject({ kind: "stale", transition })
      expect(links(answer.body), why).toBe("-L")
      expect(f.base.resolve(handle), why).toMatchObject({ id: V, state: "current" })
    } finally { f.close() }
  }
})

test("PLAN: an issuance that throws changes nothing and withholds every control; the Plan is still sent with its attribution", async () => {
  const { f, handle, actionHandle } = pair()
  try {
    f.hooks.issue = () => { throw new Error("injected /home/secret ses_leak") }
    const answer = await f.plan(handle, actionHandle)
    served(f, answer)
    expect(links(answer.body)).toBe("--")
    expect(answer.body!.action.attribution).toBe("best-effort")
    expect(answer.text).not.toMatch(/ses_|secret/)
    expect(f.state.outcomes).toEqual([]) // the registry was never asked: nothing was issued
    f.hooks.issue = undefined
    expect(links((await f.plan(handle, actionHandle)).body)).toBe("LL") // and nothing was left behind
  } finally { f.close() }
})

test("PLAN: a report whose author mark is not the reporter's current lifetime, and a legacy report, are shown without a link", async () => {
  const { f, handle, actionHandle } = pair()
  try {
    f.replace(R, "slug-z", 100) // R's native lifetime was replaced after its report: the mark no longer names it
    const answer = await f.plan(handle, actionHandle)
    served(f, answer)
    expect(links(answer.body)).toBe("-L")
  } finally { f.close() }
  const legacy = standard()
  try {
    const answer = await legacy.f.plan(legacy.handle, legacy.actionHandle)
    served(legacy.f, answer)
    expect(links(answer.body)).toBe("L-") // U's report carries no mark
  } finally { legacy.f.close() }
})

test("PLAN: a task whose entry cannot be sealed is shown without its link; the Plan is sent", async () => {
  const { f, handle, actionHandle } = pair({ sealEntries: false })
  try {
    const answer = await f.plan(handle, actionHandle)
    served(f, answer)
    expect(links(answer.body)).toBe("--")
    expect(answer.body!.plan.progress).toBe("shown")
  } finally { f.close() }
})

test("PLAN: a reporter superseded between the decision and the release (V27b) loses its link only; the other task still releases", async () => {
  const { f, handle, actionHandle } = pair()
  try {
    let once = true
    f.hooks.afterDecide = () => { if (once) { once = false; f.replace(R, "slug-b", 200); f.issue(R) } }
    const answer = await f.plan(handle, actionHandle)
    served(f, answer)
    expect(links(answer.body)).toBe("-L")
    const outcome = f.state.outcomes[0]
    const first = outcome?.kind === "issued" ? outcome.byId.get(R) : undefined
    expect(first).toMatchObject({ kind: "issued", transition: "T1" })
    // The handle this answer issued for R's first generation is superseded by the one that replaced it, and the release did not name it.
    expect(f.base.resolve(first!.kind === "issued" ? first!.handle : "")).toMatchObject({ id: R, state: "superseded" })
  } finally { f.close() }
})

test("PLAN: the Action handle belongs to exactly one Session handle; another handle for the same Session, a forged or non-string handle and an unknown Action are unavailable with no read at all", async () => {
  const f = openActionsWorld()
  try {
    for (const id of [V, R]) f.session(id)
    f.seed(V, [{ node: "t0", reporter: R }])
    const old = f.issue(V)
    const actionHandle = f.actionHandle(old)
    f.replace(V, "slug-b", 200)
    const current = f.issue(V)
    f.hooked.trace.length = 0
    const events = f.events.length
    for (const [h, a] of [[current, actionHandle], ["0".repeat(64), actionHandle], [old, "0".repeat(64)], [7, actionHandle], [old, 7], [undefined, undefined], [old, old]] as const) {
      const answer = await f.plan(h, a)
      expect(answer.bodies, String(h)).toEqual([UNAVAILABLE])
    }
    expect(f.hooked.trace).toEqual([])
    expect(f.state.gets).toEqual([])
    expect(f.events.slice(events).filter(event => event !== "send" && event !== "resolve")).toEqual([]) // the pairing reads only the registry, which makes no Store statement
    // The handle that issued it still answers: a superseded reference is served in its own window, never `changed`.
    const answer = await f.plan(old, actionHandle)
    served(f, answer)
    expect(answer.body).toMatchObject({ session: { handle: old }, action: { handle: actionHandle } })
  } finally { f.close() }
})

test("PLAN: the owner ending before, during or after the final read abandons the answer: one unavailable body, no link, nothing decided is sent", async () => {
  for (const [when, arm] of [
    ["during the native reads", (f: ActionsWorld) => { f.hooks.get = () => f.w.abort.abort() }],
    ["before the final read", (f: ActionsWorld) => { f.hooks.beforeDecide = () => f.w.abort.abort() }],
    ["after the final read, before the release", (f: ActionsWorld) => { f.hooks.afterDecide = () => f.w.abort.abort() }],
  ] as const) {
    const { f, handle, actionHandle } = pair()
    try {
      arm(f)
      const answer = await f.plan(handle, actionHandle)
      expect(answer.bodies, when).toEqual([UNAVAILABLE])
      expect(f.reported, when).toEqual([])
    } finally { f.close() }
  }
})

test("PLAN: a roster that moves once is read again and the answer is served; the dropped attempt's issuance stays", async () => {
  const f = openActionsWorld()
  try {
    for (const id of [V, R, U]) f.session(id)
    const { report } = f.seed(V, [{ node: "t0", reporter: R }, { node: "t1", reporter: U, later: true }])
    const handle = f.issue(V), actionHandle = f.actionHandle(handle)
    let moved = false
    f.hooks.beforeDecide = () => { if (!moved) { moved = true; report("t1", U) } }
    const answer = await f.plan(handle, actionHandle)
    served(f, answer)
    expect(f.state.decides).toBe(2)
    expect(f.state.planRosters).toBe(2)
    expect(links(answer.body)).toBe("LL")
    const [first, second] = f.state.outcomes
    expect(first?.kind === "issued" ? first.byId.get(R) : undefined).toMatchObject({ kind: "issued", transition: "T1" })
    expect(second?.kind === "issued" ? second.byId.get(R) : undefined).toMatchObject({ kind: "issued", transition: "T2" })
    expect(f.events.filter(event => event.startsWith("issue:"))).toEqual([`issue:${R}`, `issue:${R},${U}`])
  } finally { f.close() }
})

test("PLAN: a roster that moves on every attempt is unavailable after exactly PLAN_ROSTER_ATTEMPTS, and sends one body", async () => {
  const f = openActionsWorld()
  try {
    const reporters = Array.from({ length: PLAN_ROSTER_ATTEMPTS + 1 }, (_, i) => `ses_m${i}`)
    f.session(V); reporters.forEach(id => f.session(id))
    const { report } = f.seed(V, reporters.map((reporter, i) => ({ node: `t${i}`, reporter, later: i > 0 })))
    const handle = f.issue(V), actionHandle = f.actionHandle(handle)
    let next = 1
    f.hooks.beforeDecide = () => { report(`t${next}`, reporters[next]!); next++ }
    const answer = await f.plan(handle, actionHandle)
    expect(answer.bodies).toEqual([UNAVAILABLE])
    expect(f.state.decides).toBe(PLAN_ROSTER_ATTEMPTS)
    expect(f.state.planRosters).toBe(PLAN_ROSTER_ATTEMPTS)
    expect(f.reported).toEqual([]) // a persistent drift is an answer, not an incident
  } finally { f.close() }
})

test("PLAN: the order of one answer: the roster read releases nothing; each observation is followed by its own native read; then one snapshot, one owned read (issuance, ties, Plan), and `send`, with no Promise between the guards and `send`", async () => {
  const { f, handle, actionHandle } = pair()
  try {
    f.hooks.beforeDecide = () => { f.events.push("guard"); queueMicrotask(() => f.events.push("microtask")) }
    f.hooks.afterDecide = () => queueMicrotask(() => f.events.push("microtask-after-read"))
    f.events.length = 0
    const answer = await f.plan(handle, actionHandle)
    served(f, answer)
    await Promise.resolve()
    // `resolve` is the registry's reads (the handle's pairing, the tie gate, each control); it is checked on its own below. `current` is the controls' final guard.
    expect(f.events.filter(event => event !== "resolve")).toEqual(["planRoster", "observe", `get:${R}`, "observe", `get:${U}`, "snapshot", "decide:begin", "guard", `issue:${R},${U}`, "sessionPlan", "decide:end", "current", "current", "send", "microtask", "microtask-after-read"])
    const begin = f.events.indexOf("decide:begin"), issued = f.events.indexOf(`issue:${R},${U}`), plan = f.events.indexOf("sessionPlan")
    const gate = f.events.indexOf("resolve", issued) // the tie gate's read of the reference, after the issuance
    expect(begin).toBeLessThan(issued)
    expect(gate).toBeGreaterThan(issued)
    expect(gate).toBeLessThan(plan)
    expect(f.events.indexOf("resolve", plan)).toBeLessThan(f.events.indexOf("decide:end")) // each control's decision, after the Plan
    // The release is not a statement of the answer: after the owned read, only the Store's reads of the controls' final guard and nothing else.
    const names = ownedReads(f.hooked.trace)
    expect(names.length).toBeGreaterThanOrEqual(2)
    expect(checkpointBusy(f.w.file)).toBe(0)
  } finally { f.close() }
})

test("PLAN: a reporter that is the viewed Session itself and replaced its lifetime closes the viewer's window at that change BEFORE its ties are classified; the handle still answers, is not `changed`, and its link is withheld", async () => {
  const f = openActionsWorld()
  try {
    f.session(V)
    const A = f.fp(V)
    const { action } = f.seed(V, [{ node: "t0", reporter: V, marked: false }], "Self reported", false)
    const handle = f.issue(V)
    const before = f.list(handle).body.actions
    expect(before.map((a: any) => tieLine(a))).toEqual(["activity=provisional+plan-save=provisional"])
    const actionHandle = before[0].handle
    // The viewed Session's native lifetime is replaced. A mark of the OLD lifetime lands only AFTER this answer observed the change.
    f.replace(V, "slug-b", 200)
    f.hooks.get = id => { if (id === V) explicit(f, V, action.id, A) }
    f.events.length = 0
    const answer = await f.plan(handle, actionHandle)
    served(f, answer)
    const outcome = f.state.outcomes[0]
    expect(outcome?.kind === "issued" ? outcome.byId.get(V) : undefined).toMatchObject({ kind: "issued", transition: "T4", superseded: { handle } })
    expect(f.base.resolve(handle)).toMatchObject({ id: V, g: 0, state: "superseded" })
    // The late attributed tie lies beyond the closed window: the Action is still only provisional under the old handle. Classified before issuance it would be best-effort.
    expect(answer.body!.action).toEqual({ handle: actionHandle, title: "Self reported", attribution: "provisional" })
    const issued = f.events.indexOf(`issue:${V}`)
    expect(issued).toBeGreaterThan(f.events.indexOf("decide:begin"))
    expect(f.events.indexOf("resolve", issued)).toBeLessThan(f.events.indexOf("sessionPlan")) // the tie gate reads the reference after the issuance, before the Plan
    expect(links(answer.body)).toBe("-")
    // The viewer is unchanged by the issuance: the same handle, in its own window.
    expect(answer.body!.session).toEqual({ handle })
  } finally { f.close() }
})

test("PLAN: classification that is not admitted shows the Plan with progress withheld and no link, and no reporter is read", async () => {
  const { f, handle, actionHandle } = pair()
  try {
    f.w.connection.exec("CREATE TABLE classification_loss_probe (x INTEGER)")
    const answer = await f.plan(handle, actionHandle)
    served(f, answer)
    expect(answer.body!.plan.progress).toBe("withheld")
    for (const node of answer.body!.plan.nodes) expect(Object.keys(node)).not.toContain("progress")
    expect(answer.text).not.toMatch(/last_report|"entry"/)
    // The roster of a Plan whose progress is withheld is empty, so no reporter is looked at.
    expect(f.state.gets).toEqual([])
    expect(f.state.snapshots).toEqual([])
    expect(answer.body!.action).toMatchObject({ attribution: "best-effort" }) // the Plan-save tie stays
  } finally { f.close() }
})

test("PLAN: an Action whose only tie is activity, with the classification not admitted, is the one unavailable body", async () => {
  const f = openActionsWorld()
  try {
    f.session(V)
    const x = f.w.store.create("Only activity", "g", actor("ses_creator"))
    explicit(f, V, x.id, f.fp(V))
    const handle = f.issue(V), actionHandle = f.actionHandle(handle)
    f.w.connection.exec("CREATE TABLE classification_loss_probe (x INTEGER)")
    const answer = await f.plan(handle, actionHandle)
    expect(answer.bodies).toEqual([UNAVAILABLE])
    expect(f.list(handle).text).toBe(UNAVAILABLE)
  } finally { f.close() }
})

// ---- ADR-016 in the final read, and the WAL --------------------------------------------------------------------------------------------------------

test("PLAN, owned reads: a foreign transaction on the shared connection refuses every read with no statement, and the next answer is served once it ends", async () => {
  const { f, handle, actionHandle } = pair()
  try {
    const containment = spyContainment(f.w.store)
    f.hooked.real.exec("BEGIN")
    f.hooked.trace.length = 0
    const answer = await f.plan(handle, actionHandle)
    expect(answer.bodies).toEqual([UNAVAILABLE])
    expect(f.hooked.trace).toEqual([])
    expect(containment.calls).toBe(0)
    expect(f.hooked.shared.inTransaction).toBe(true)
    f.hooked.real.exec("ROLLBACK")
    served(f, await f.plan(handle, actionHandle))
  } finally { f.close() }
})

test("PLAN, owned reads: a transaction lost inside the FINAL read releases nothing that was decided in it; the end is confirmed, nothing is contained, and the next answer is served", async () => {
  const { f, handle, actionHandle } = pair()
  try {
    const containment = spyContainment(f.w.store)
    f.hooked.trace.length = 0
    const lost = atReadPoint(f.hooked, 2, 2, () => f.hooked.real.exec("ROLLBACK")) // read 1 is the roster, read 2 the final read
    const answer = await f.plan(handle, actionHandle)
    expect(lost.fired()).toBe(true)
    expect(answer.bodies).toEqual([UNAVAILABLE])
    expect(f.hooked.shared.inTransaction).toBe(false)
    expect(containment.calls).toBe(0)
    expect(f.reported).toEqual(["Dashboard Session Actions failed"]) // one fixed message, never the connection's text
    f.reported.length = 0
    f.hooked.hooks.exec = undefined; f.hooked.hooks.prepare = undefined
    served(f, await f.plan(handle, actionHandle))
    expect(checkpointBusy(f.w.file)).toBe(0)
  } finally { f.close() }
})

test("PLAN, owned reads: an end of the FINAL read that cannot be confirmed is contained once; the answer is unavailable and every later answer refuses with no statement", async () => {
  const { f, handle, actionHandle } = pair()
  try {
    const containment = spyContainment(f.w.store)
    let opened = 0
    f.hooked.hooks.exec = sql => {
      if (/^SAVEPOINT loom_owner_txn_/.test(sql)) opened++
      if (opened >= 2 && (/^RELEASE loom_owner_txn_/.test(sql) || sql === "ROLLBACK")) { f.hooked.hooks.state = () => true; throw injected() }
    }
    const answer = await f.plan(handle, actionHandle)
    expect(answer.bodies).toEqual([UNAVAILABLE])
    expect(answer.text).not.toContain("injected")
    expect(containment).toEqual({ calls: 1, outcomes: ["retired"] })
    expect(f.hooked.retires()).toBe(1)
    const before = f.hooked.trace.length
    expect((await f.plan(handle, actionHandle)).bodies).toEqual([UNAVAILABLE])
    expect(f.hooked.trace).toHaveLength(before)
    expect(checkpointBusy(f.w.file)).toBe(0)
  } finally { f.close() }
})

test("PLAN, WAL: a second writer's commit after the final read's snapshot is not in that answer and is in the next; the checkpoint is not left busy", async () => {
  const { f, handle, actionHandle, action, report } = (() => {
    const f = openActionsWorld()
    for (const id of [V, R, U]) f.session(id)
    const seeded = f.seed(V, [{ node: "t0", reporter: R }, { node: "t1", reporter: U, later: true }])
    const handle = f.issue(V)
    return { f, handle, actionHandle: f.actionHandle(handle), ...seeded }
  })()
  try {
    // Between the roster read and the final read nothing changed, so the roster is the same; the commit lands inside the final read, after its snapshot.
    const peer = f.w.peer().store
    const hit = atReadPoint(f.hooked, 2, 4, () => peer.collaboration.complete(actor(U, "coder"), { work_ref: workReference(peer.action(action.id), peer.plan(action.id), "t1"), statement: "late" }))
    const first = await f.plan(handle, actionHandle)
    expect(hit.fired()).toBe(true)
    expect(first.bodies).toHaveLength(1)
    expect(first.body?.plan?.nodes?.[1]?.progress?.last_report).toBeUndefined()
    expect(checkpointBusy(f.w.file)).toBe(0)
    f.hooked.hooks.exec = undefined; f.hooked.hooks.prepare = undefined
    void report
    const second = await f.plan(handle, actionHandle)
    expect(second.body?.plan?.nodes?.[1]?.progress?.last_report?.kind).toBe("completion")
  } finally { f.close() }
})

// ---- The tables' bounds ------------------------------------------------------------------------------------------------------------------------------

test("LIST: the continuation table keeps ACTIONS_CONTINUATION_BOUND tokens and an evicted one is unavailable; the newest still opens", () => {
  const f = openActionsWorld()
  try {
    f.session(V)
    // 51 Actions whose last six share one creation time: the 50th and 51st are tied, so which Action is the second page's one is the Action IDs' to say.
    const order = owed(seedPaged(f, 51, 6, id => unmarked(f, V, id)))
    expect(order[49]!.at).toBe(order[50]!.at)
    const handle = f.issue(V)
    const titles = (body: any) => body.actions.map((a: any) => a.title)
    const pages = Array.from({ length: ACTIONS_CONTINUATION_BOUND + 1 }, () => f.list(handle).body)
    for (const page of pages) expect(titles(page)).toEqual(order.slice(0, 50).map(a => a.title))
    const tokens = pages.map(page => page.continuation as string)
    expect(new Set(tokens).size).toBe(tokens.length)
    // One more token than the table keeps: the oldest is gone, with no statement made, and the next-oldest and the newest each open the one Action left in the owed order.
    f.hooked.trace.length = 0
    expect(f.owner.list(handle, tokens[0])).toBe(UNAVAILABLE)
    expect(f.hooked.trace).toEqual([])
    const left = [order[50]!.title]
    for (const token of [tokens[1], tokens.at(-1)]) {
      const last = f.list(handle, token).body
      expect(titles(last)).toEqual(left)
      expect(last.continuation).toBeNull()
    }
  } finally { f.close() }
}, 30000)

test("LIST: a full Action handle table is unavailable for an answer that needs a new handle, never evicts, and still serves the Actions it already named", () => {
  const f = openActionsWorld()
  try {
    // 50 Actions listed under 40 Sessions' handles: ACTION_HANDLE_BOUND pairs of (Session handle, Action).
    const sessions = Array.from({ length: ACTION_HANDLE_BOUND / 50 + 1 }, (_, i) => `ses_h${String(i).padStart(2, "0")}`)
    sessions.forEach(id => f.session(id))
    const actions = Array.from({ length: 50 }, (_, i) => f.w.store.create(`Action ${String(i).padStart(2, "0")}`, "g", actor("ses_creator")).id)
    for (const id of sessions) for (const action of actions) unmarked(f, id, action)
    const handles = sessions.map(id => f.issue(id))
    const filled = handles.slice(0, -1).map(handle => f.list(handle).body)
    for (const body of filled) expect(body.actions).toHaveLength(50)
    expect(new Set(filled.flatMap(body => body.actions.map((a: any) => a.handle))).size).toBe(ACTION_HANDLE_BOUND)
    expect(f.owner.list(handles.at(-1))).toBe(UNAVAILABLE) // 50 new handles would pass the bound: none of them is taken
    expect(f.owner.list(handles.at(-1))).toBe(UNAVAILABLE) // and nothing was evicted to make room
    expect(f.list(handles[0]).body.actions.map((a: any) => a.handle)).toEqual(filled[0]!.actions.map((a: any) => a.handle))
    expect(f.reported).toEqual(["Dashboard Session Actions failed", "Dashboard Session Actions failed"])
  } finally { f.close() }
}, 60000)

// ---- A failing answer is a diagnostic that cannot fail and cannot leak ----------------------------------------------------------------------------

// The reporter is the host's callback. The answer's promise is "one unavailable body": it must hold when the callback throws, and the message it receives is a
// fixed one, never the thrown error's name or text (a native error can carry a path or an identifier in either).
const FAILED = "Dashboard Session Actions failed"
const PRIVATE = /ses_|\/home|secret|PRIVSENT|injected|leak/
/** An error whose name and message both carry private text, as a native failure can. */
const leaky = () => Object.assign(new Error("ses_PRIVSENT /home/secret message"), { name: "ses_leak /home/secret name" })
const unavailable = (f: ActionsWorld, answer: { bodies: string[] }) => {
  expect(answer.bodies).toEqual([UNAVAILABLE]) // exactly one send, the one unavailable body
  expect(answer.bodies[0]).not.toMatch(PRIVATE)
  expect(f.reported.every(message => message === FAILED), JSON.stringify(f.reported)).toBe(true)
  for (const message of f.reported) expect(message).not.toMatch(PRIVATE)
}

for (const mode of ["once", "persistent"] as const) {
  test(`PLAN: a final owned read that fails while the reporter throws (${mode}) still sends exactly one unavailable body and resolves; the diagnostic is fixed`, async () => {
    const { f, handle, actionHandle } = pair()
    try {
      let calls = 0
      f.hooks.report = () => { calls++; if (mode === "persistent" || calls === 1) throw leaky() }
      const lost = atReadPoint(f.hooked, 2, 2, () => f.hooked.real.exec("ROLLBACK")) // the transaction of the FINAL read is lost
      const answer = await f.plan(handle, actionHandle) // resolves: a rejection would fail the await
      expect(lost.fired()).toBe(true)
      unavailable(f, answer)
      expect(calls).toBeGreaterThan(0)
      expect(f.reported).toEqual(Array(calls).fill(FAILED))
      // The same owner answers the next request: nothing was left half-done.
      f.hooks.report = undefined; f.hooked.hooks.exec = undefined; f.hooked.hooks.prepare = undefined
      expect(links((await f.plan(handle, actionHandle)).body)).toBe("LL")
    } finally { f.close() }
  })
}

test("PLAN: an exception whose name and message are private, with a reporter that always throws, is one unavailable body, one send, a resolved Promise", async () => {
  const { f, handle, actionHandle } = pair()
  try {
    f.hooks.report = () => { throw leaky() }
    f.hooks.afterDecide = () => { throw leaky() } // after the owned read ended, inside the final block
    const answer = await f.plan(handle, actionHandle)
    unavailable(f, answer)
    expect(f.reported).toEqual([FAILED]) // reported once, and the reporter's throw did not repeat it
  } finally { f.close() }
})

test("PLAN: a throwing reporter does not change an answer that needs no report: a failure before the final read (the preflight) is one unavailable body as well", async () => {
  const { f, handle, actionHandle } = pair()
  try {
    f.hooks.report = () => { throw leaky() }
    f.hooks.beforeDecide = () => { throw leaky() } // inside the final block, before the owned read opens
    const answer = await f.plan(handle, actionHandle)
    unavailable(f, answer)
  } finally { f.close() }
})

test("LIST: a failure with a reporter that throws is the unavailable body and does not throw; the diagnostic is fixed and private text never reaches it", () => {
  for (const mode of ["quiet", "once", "persistent"] as const) {
    const { f, handle } = pair()
    try {
      let calls = 0
      f.hooks.report = () => { calls++; if (mode === "persistent" || (mode === "once" && calls === 1)) throw leaky() }
      let first = true
      f.hooks.live = () => { if (first) { first = false; throw leaky() } } // the list's own first registry read fails
      const text = f.owner.list(handle) // would throw if the reporter's throw escaped
      expect(text, mode).toBe(UNAVAILABLE)
      expect(f.reported, mode).toEqual([FAILED])
      expect(text).not.toMatch(PRIVATE)
      f.hooks.live = undefined; f.hooks.report = undefined
      expect(f.list(handle).body.actions, mode).toHaveLength(1) // and the owner still answers
    } finally { f.close() }
  }
})

test("PLAN: a `send` that throws after the write is swallowed: it is called exactly once, the Promise resolves, and nothing is reported or retried", async () => {
  for (const unavailableAnswer of [false, true]) {
    const { f, handle, actionHandle } = pair()
    try {
      if (unavailableAnswer) f.hooks.afterDecide = () => f.w.abort.abort() // the owner ended: the one unavailable body
      const sent: string[] = []
      await f.owner.plan(handle, actionHandle, body => { sent.push(body); throw leaky() })
      expect(sent, String(unavailableAnswer)).toHaveLength(1)
      expect(sent[0] === UNAVAILABLE, String(unavailableAnswer)).toBe(unavailableAnswer)
      expect(f.reported, String(unavailableAnswer)).toEqual([])
    } finally { f.close() }
  }
})

// ---- A Session listed from another directory (ARD-022 decision 5; ARS-024 amendment, "local authority per generation"; ARS-025 section 2, "Routes without a native read") ----
const HISTORY_UNAVAILABLE = '{"status":"history-unavailable","reason":"not-verified-here"}'
/** The handle the rail issues for `id` when it lists a Session from another directory: a scoped `eligible-elsewhere` read by the real registry and bridge. */
function issueElsewhere(f: ActionsWorld, id: string): string {
  const observation = f.base.observe()
  const answer = f.bridge.source.decide(({ hPost, marksSince }) => f.base.issueScopedAnswer({
    reads: [{ id, created: f.natives.get(id)!.created, cur: null, lookup: "absent", observation, scope: "eligible-elsewhere" }], hPost, marksSince }))
  const issued = answer.kind === "issued" ? answer.byId.get(id) : undefined
  if (issued?.kind !== "issued") throw new Error("fixture: not issued")
  return issued.handle
}
/** V with a marked Action, and a handle that was only ever issued for V listed from elsewhere. Nothing has been read since. */
function elsewhere() {
  const f = openActionsWorld()
  for (const id of [V, R, U]) f.session(id)
  const { action } = f.seed(V, [{ node: "t0", reporter: R }, { node: "t1", reporter: U, marked: false }])
  const local = f.issue(V)
  const actionHandle = f.actionHandle(local)
  return { f, action, local, actionHandle }
}

test("FOREIGN LIST and PLAN: a handle whose generation was never local is the closed history-unavailable body, decided before any read of any kind", async () => {
  const { f, actionHandle: sameSessionAction } = elsewhere()
  try {
    // A second world generation for another Session: its handle is never local. (V's own handle above is local and gave the Action handle for the control.)
    f.session("ses_away")
    const away = issueElsewhere(f, "ses_away")
    expect(f.base.resolve(away)).toMatchObject({ id: "ses_away", local: false, state: "current" })
    f.hooked.trace.length = 0; f.events.length = 0; f.state.gets.length = 0; f.state.snapshots.length = 0; f.state.decides = 0; f.state.planRosters = 0
    const continuation = f.list(f.issue(V)).body.continuation
    f.hooked.trace.length = 0; f.events.length = 0
    expect(f.owner.list(away)).toBe(HISTORY_UNAVAILABLE)
    expect(f.owner.list(away, "anything")).toBe(HISTORY_UNAVAILABLE)
    expect(f.owner.list(away, continuation ?? undefined)).toBe(HISTORY_UNAVAILABLE)
    for (const action of [sameSessionAction, "not-an-action", undefined, 7]) expect((await f.plan(away, action)).bodies, String(action)).toEqual([HISTORY_UNAVAILABLE])
    expect(f.hooked.trace, "no statement of any kind").toEqual([])
    expect(f.events.filter(event => event !== "resolve"), "only the registry's resolve").toEqual(["send", "send", "send", "send"])
    expect(f.state.gets).toEqual([]); expect(f.state.snapshots).toEqual([]); expect(f.state.decides).toBe(0); expect(f.state.planRosters).toBe(0)
    expect(f.reported).toEqual([])
  } finally { f.close() }
})

test("FOREIGN: a local handle is untouched: the same requests read and answer as today, and the control reads the Store (the spy is not vacuous)", async () => {
  const { f, local, actionHandle } = elsewhere()
  try {
    f.hooked.trace.length = 0
    const list = f.list(local)
    expect(list.body.actions).toHaveLength(1)
    expect(f.hooked.trace.length).toBeGreaterThan(0)
    expect((await f.plan(local, actionHandle)).body).toMatchObject({ session: { handle: local } })
    // A scoped issuance of the same Session does not make its local generation never-local.
    issueElsewhere(f, V)
    expect(f.base.resolve(local)).toMatchObject({ local: true })
    expect(f.list(local).body.actions).toHaveLength(1)
  } finally { f.close() }
})

test("FOREIGN (V48): `local` is never inherited by a new generation: the superseded local handle is served in its own window, the replacement's handle is history-unavailable", async () => {
  const { f, local, actionHandle } = elsewhere()
  try {
    f.replace(V, "slug-new", 999)
    const next = issueElsewhere(f, V)
    expect(f.base.resolve(local)).toMatchObject({ state: "superseded", local: true })
    expect(f.base.resolve(next)).toMatchObject({ state: "current", local: false })
    // O2 for the superseded local handle: unchanged, never `changed`, never history-unavailable.
    expect(f.owner.list(local)).not.toBe(HISTORY_UNAVAILABLE)
    expect(f.list(local).body).toHaveProperty("actions")
    expect((await f.plan(local, actionHandle)).text).not.toBe(HISTORY_UNAVAILABLE)
    // The replacement is never local, and its older Action handle (paired with the old Session handle) cannot name it: still the closed body, nothing read.
    f.hooked.trace.length = 0
    expect(f.owner.list(next)).toBe(HISTORY_UNAVAILABLE)
    expect((await f.plan(next, actionHandle)).bodies).toEqual([HISTORY_UNAVAILABLE])
    expect(f.hooked.trace).toEqual([])
  } finally { f.close() }
})

test("FOREIGN: an unknown handle, a malformed one and an ended owner stay the one unavailable body, never history-unavailable", async () => {
  const { f } = elsewhere()
  try {
    f.session("ses_away")
    const away = issueElsewhere(f, "ses_away")
    for (const handle of [undefined, null, 7, "", "nope", "f".repeat(64)]) {
      expect(f.owner.list(handle), String(handle)).toBe(UNAVAILABLE)
      expect((await f.plan(handle, "x")).bodies, String(handle)).toEqual([UNAVAILABLE])
    }
    f.w.abort.abort()
    expect(f.owner.list(away)).toBe(UNAVAILABLE)
    expect((await f.plan(away, "x")).bodies).toEqual([UNAVAILABLE])
  } finally { f.close() }
})
