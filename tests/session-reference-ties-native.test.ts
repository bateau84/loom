import { expect, setSystemTime, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { assertClassification } from "../src/semantic-reader.js"
import { createSessionReferenceTies, type ReferenceActionList, type ReferenceTieAnswer } from "../src/session-reference-ties.js"
import { SESSION_LIFETIME_MARK_TABLE } from "../src/session-lifetime-marks.js"
import { actor, authorOf, finishData, lifetime, NODES, openWorld, startData, type World } from "./helpers/reference-world.js"

// O2, owner side (ARS-024 sections 6 and 7, ADR-014 section 5): the historical Action and Plan ties of a Session, classified under the ISSUED
// REFERENCE its handle names. Every case drives the REAL Store write paths (with their private marks), the REAL registry and the REAL
// `session-window` classification over a disposable SQLite file. Fingerprints are real HMACs of made-up (id, slug, created) rows. There is no
// native read, route or page: the owner's native admission is represented by the (id, created, fingerprint) it would have read.

const S = "ses_s"
const claim = { kind: "claim", statement: "a claim" } as const
const explicit = (f: World, session: string, actionId: string, who: ReturnType<typeof lifetime>) =>
  f.store.record(actor(session), { action_id: actionId }, claim, { author: authorOf(who), provenance: "explicit" })
const action = (f: World, title: string) => f.store.create(title, "goal", actor("ses_creator"))
/** A ledger row of the Session that names no Action: it moves the high-water mark and writes the lifetime's direct author mark, and ties nothing. */
const noise = (f: World, session: string, who: ReturnType<typeof lifetime>) => f.store.record(actor(session), undefined, claim, { author: authorOf(who), provenance: "explicit" })
const make = (f: World) => createSessionReferenceTies({ db: f.connection, store: f.store, registry: f.registry, history: f.store.engineeringHistory })
const available = (list: ReferenceActionList) => {
  if (list.status !== "available") throw new Error("list unavailable: " + list.reason)
  return list
}
const shown = (list: ReferenceActionList) => available(list).actions.map(a => `${a.title}:${a.ties.map(t => `${t.tie}=${t.attribution}`).join("+")}`).sort()
const tieAnswer = (answer: ReferenceTieAnswer) => (answer.status === "available" ? answer.ties.map(t => `${t.tie}=${t.attribution}`).sort() : answer.reason)

test("a superseded handle sees only its own lifetime's ties; the replacement's handle sees only the replacement's (never transferred)", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100), B = lifetime(S, "slug-b", 200)
    const [x, y, w, v] = ["X", "Y", "W", "V"].map(title => action(f, title))
    explicit(f, S, x!.id, A); explicit(f, S, w!.id, A)
    const h0 = f.handleOf(f.issue(S, 100, A))
    const replaced = f.issue(S, 200, B)
    expect(replaced).toMatchObject({ kind: "issued", transition: "T4" })
    const h1 = f.handleOf(replaced)
    explicit(f, S, x!.id, B); explicit(f, S, y!.id, B); explicit(f, S, v!.id, B)

    const ties = make(f)
    expect(shown(ties.list({ handle: h0 }))).toEqual(["W:activity=attributed", "X:activity=attributed"])
    expect(shown(ties.list({ handle: h1 }))).toEqual(["V:activity=attributed", "X:activity=attributed", "Y:activity=attributed"])
    expect(available(ties.list({ handle: h0 })).reference).toBe("superseded")
    expect(available(ties.list({ handle: h1 })).reference).toBe("current")
    // The Plan gate says the same, Action by Action, under the same reference.
    expect(tieAnswer(ties.tiesOf({ handle: h0, actionId: x!.id }))).toEqual(["activity=attributed"])
    expect(tieAnswer(ties.tiesOf({ handle: h0, actionId: y!.id }))).toBe("untied")
    expect(tieAnswer(ties.tiesOf({ handle: h1, actionId: w!.id }))).toBe("untied")
  } finally { f.close() }
})

test("an unknown, malformed, forged or other-lifetime handle is unavailable, and so is every handle after the owner lifetime ends", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100)
    const x = action(f, "X"); explicit(f, S, x.id, A)
    const handle = f.handleOf(f.issue(S, 100, A))
    const ties = make(f)
    for (const bad of [undefined, null, 42, "", "not-a-handle", "0".repeat(64), handle.toUpperCase(), { handle }]) {
      expect(ties.list({ handle: bad })).toEqual({ status: "unavailable", reason: "unknown-handle" })
      expect(ties.tiesOf({ handle: bad, actionId: x.id })).toEqual({ status: "unavailable", reason: "unknown-handle" })
    }
    expect(shown(ties.list({ handle }))).toEqual(["X:activity=attributed"])
    f.abort.abort()
    expect(ties.list({ handle })).toEqual({ status: "unavailable", reason: "unknown-handle" })
  } finally { f.close() }
})

test("the implicit basis needs its selection mark: it confirms the author mark, caps a missing one at qualified and never attributes alone", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100)
    const [full, missing] = [action(f, "Full"), action(f, "Missing")]
    f.store.select(S, { action_id: full!.id }, { author: authorOf(A) })
    f.store.startObservation(actor(S), startData("c1"), { author: authorOf(A) })
    // An older writer's focus write removes the focus mark (rule 3.3): the next start applies the selection with no selection copy.
    f.store.select(S, { action_id: missing!.id })
    f.store.startObservation(actor(S), startData("c2"), { author: authorOf(A) })
    // The selection tie of the second Action is the current selection, which has no mark: legacy, so at most qualified.
    const h0 = f.handleOf(f.issue(S, 100, A))
    expect(shown(make(f).list({ handle: h0 }))).toEqual(["Full:activity=attributed", "Missing:activity=qualified+selection=qualified"])
  } finally { f.close() }
})

test("a copied selection mark that disagrees with its author mark excludes the implicit tie; a record with basis none is capped at qualified", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100), B = lifetime(S, "slug-b", 200)
    const [x, y] = [action(f, "X"), action(f, "Y")]
    f.store.select(S, { action_id: x!.id }, { author: authorOf(A) })
    const started = f.store.startObservation(actor(S), startData("c1"), { author: authorOf(A) })
    f.store.select(S, undefined)
    explicit(f, S, y!.id, A)
    // The Store itself refuses to write a disagreeing selection copy (rule 3.3), so this case alters the two stored marks directly: it is
    // the only way a reader meets one, and it is a synthetic corruption of private rows, not a path the owner produces.
    f.db.query(`UPDATE ${SESSION_LIFETIME_MARK_TABLE} SET fp=?, key_id=? WHERE subject='ledger' AND role='selection' AND subject_id=?`).run(B.fp, B.keyId, f.seqOf(started.id))
    f.db.query(`UPDATE ${SESSION_LIFETIME_MARK_TABLE} SET basis='none' WHERE subject='ledger' AND role='author' AND subject_id<>?`).run(f.seqOf(started.id))
    const h0 = f.handleOf(f.issue(S, 100, A))
    expect(shown(make(f).list({ handle: h0 }))).toEqual(["Y:activity=qualified"])
  } finally { f.close() }
})

test("a finish takes its START's place and class: a delayed finish of an earlier lifetime never reaches into a later one (A to B to A)", () => {
  const f = openWorld()
  try {
    const R = "ses_r"
    const A = lifetime(R, "slug-a", 100), B = lifetime(R, "slug-b", 200)
    const x = action(f, "X")
    f.store.select(R, { action_id: x.id }, { author: authorOf(A) })
    const start = f.store.startObservation(actor(R), startData("c1"), { author: authorOf(A) })
    const h0 = f.handleOf(f.issue(R, 100, A))
    f.handleOf(f.issue(R, 200, B))
    const h2 = f.handleOf(f.issue(R, 100, A)) // A returns: a new generation whose fingerprint equals G0's, so marks cannot separate them.
    const finished = f.store.finishObservation(actor(R), finishData("c1"), true, true, { copy: true })!
    expect(finished.data.start_id).toBe(start.id)
    // It commits after the third generation opened, and the generation is one marks cannot separate from the first.
    const g2 = f.registry.resolve(h2)!.generations[2]!
    expect(f.seqOf(finished.id)).toBeGreaterThan(g2.openHw!)
    expect(f.seqOf(start.id)).toBeLessThanOrEqual(g2.openHw!)
    const ties = make(f)
    // Under G2 the start lies below the live lower bound, and so does the finish through it: nothing of the earlier lifetime is shown. If the
    // finish used its own place (above `openHw`, A's copied mark equal to G2's fingerprint) the Action would be wrongly attributed.
    expect(shown(ties.list({ handle: h2 }))).toEqual([])
    // Under G0 the start is inside, and the finish follows it there: the Action shows, attributed (its selection is G0's too).
    expect(shown(ties.list({ handle: h0 }))).toEqual(["X:activity=attributed+selection=attributed"])
  } finally { f.close() }
})

test("a paired finish whose named start is not one of the Session's Action records cannot be placed and is excluded", () => {
  const f = openWorld()
  try {
    const R = "ses_r"
    const A = lifetime(R, "slug-a", 100)
    const x = action(f, "X")
    f.store.select(R, { action_id: x.id }, { author: authorOf(A) })
    const start = f.store.startObservation(actor(R), startData("c1"), { author: authorOf(A) })
    f.store.finishObservation(actor(R), finishData("c1"), true, true, { copy: true })
    // The start is later reclassified as no Action record of this Session (here: its Action is removed from the row), so only the finish remains.
    f.db.query("UPDATE ledger SET action_id=NULL WHERE id=?").run(start.id)
    const h0 = f.handleOf(f.issue(R, 100, A))
    expect(shown(make(f).list({ handle: h0 }))).toEqual(["X:selection=attributed"]) // The selection tie remains; the finish adds no activity tie.
  } finally { f.close() }
})

test("Plan revisions and the current selection are placed by their own ledger_hw: a superseded handle sees its own, the replacement its own", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100), B = lifetime(S, "slug-b", 200)
    const [p, q, p2] = ["P", "Q", "P2"].map(title => action(f, title))
    // ledger_hw is strict where a save can share a mark with the observing read, so each lifetime writes a row after its saves and before the change.
    noise(f, S, A)
    f.store.savePlan(p!.id, 0, NODES, actor(S), { author: authorOf(A) })
    f.store.select(S, { action_id: q!.id }, { author: authorOf(A) })
    noise(f, S, A)
    const h0 = f.handleOf(f.issue(S, 100, A))
    const h1 = f.handleOf(f.issue(S, 200, B))
    noise(f, S, B)
    f.store.savePlan(p2!.id, 0, NODES, actor(S), { author: authorOf(B) })
    const ties = make(f)
    expect(shown(ties.list({ handle: h0 }))).toEqual(["P:plan-save=attributed", "Q:selection=attributed"])
    // Under the replacement's handle A's Plan and A's still-current selection lie below the lower bound its own marks fix.
    expect(shown(ties.list({ handle: h1 }))).toEqual(["P2:plan-save=attributed"])
    expect(tieAnswer(ties.tiesOf({ handle: h0, actionId: p!.id }))).toEqual(["plan-save=attributed"])
    expect(tieAnswer(ties.tiesOf({ handle: h0, actionId: p2!.id }))).toBe("untied")
    expect(tieAnswer(ties.tiesOf({ handle: h1, actionId: p!.id }))).toBe("untied")
    expect(tieAnswer(ties.tiesOf({ handle: h1, actionId: q!.id }))).toBe("untied")
  } finally { f.close() }
})

test("a selection is a tie only while it is the current one: once the replacement reselects, the earlier lifetime's selection is no tie under any handle", () => {
  const f = openWorld()
  try {
    const T = "ses_t"
    const A = lifetime(T, "slug-a", 100), B = lifetime(T, "slug-b", 200)
    const [q3, q4] = [action(f, "Q3"), action(f, "Q4")]
    noise(f, T, A)
    f.store.select(T, { action_id: q3!.id }, { author: authorOf(A) })
    noise(f, T, A)
    const h0 = f.handleOf(f.issue(T, 100, A))
    const h1 = f.handleOf(f.issue(T, 200, B))
    noise(f, T, B)
    f.store.select(T, { action_id: q4!.id }, { author: authorOf(B) })
    const ties = make(f)
    expect(shown(ties.list({ handle: h0 }))).toEqual([])
    expect(shown(ties.list({ handle: h1 }))).toEqual(["Q4:selection=attributed"])
  } finally { f.close() }
})

test("legacy ties without marks stay qualified and never attributed: a Plan with no position is dropped once the reference has an upper bound", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100), B = lifetime(S, "slug-b", 200)
    const [legacyRow, legacyPlan] = [action(f, "LegacyRow"), action(f, "LegacyPlan")]
    f.store.record(actor(S), { action_id: legacyRow!.id }, claim) // Written before tracking: no marks at all.
    f.store.savePlan(legacyPlan!.id, 0, NODES, actor(S))
    const h0 = f.handleOf(f.issue(S, 100, A))
    const ties = make(f)
    // No bound exists yet: everything is inside, and nothing is attributed without a mark.
    expect(shown(ties.list({ handle: h0 }))).toEqual(["LegacyPlan:plan-save=qualified", "LegacyRow:activity=qualified"])
    f.issue(S, 200, B) // A change closes G0: its window now has an upper bound.
    // The unmarked ledger row keeps its place (at or below the detection mark); the Plan has no place at all and is outside any bounded window.
    expect(shown(ties.list({ handle: h0 }))).toEqual(["LegacyRow:activity=qualified"])
  } finally { f.close() }
})

test("default-off legacy: a Store with no private mark tables lists its ties qualified, and an unmarked reference never attributes", () => {
  const f = openWorld({ schema: false })
  try {
    const x = action(f, "X")
    f.store.record(actor(S), { action_id: x.id }, claim)
    f.store.savePlan(x.id, 0, NODES, actor(S))
    const handle = f.handleOf(f.issue(S, 100, null)) // K is off: no fingerprint, so the generation has none.
    expect(shown(make(f).list({ handle }))).toEqual(["X:activity=qualified+plan-save=qualified"])
  } finally { f.close() }
})

test("pages keep the Action order, never lead to an empty page, and `after` resumes from the last Action shown", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100)
    const made = [1, 2, 3, 4, 5].map(n => { setSystemTime(new Date(Date.UTC(2026, 11, 18, 10, n))); const a = action(f, `T${n}`); return a })
    setSystemTime()
    for (const a of made) explicit(f, S, a.id, A)
    const handle = f.handleOf(f.issue(S, 100, A))
    const ties = make(f)
    const first = available(ties.list({ handle, limit: 2 }))
    expect(first.actions.map(a => a.title)).toEqual(["T1", "T2"])
    expect(first.next_after).not.toBeNull()
    const second = available(ties.list({ handle, limit: 2, after: first.next_after! }))
    expect(second.actions.map(a => a.title)).toEqual(["T3", "T4"])
    const third = available(ties.list({ handle, limit: 2, after: second.next_after! }))
    expect(third.actions.map(a => a.title)).toEqual(["T5"])
    expect(third.next_after).toBeNull()
    // Exactly one page of kept Actions: no continuation (a continuation to an empty page is never offered).
    expect(available(ties.list({ handle, limit: 5 })).next_after).toBeNull()
    expect(() => ties.list({ handle, limit: 0 })).toThrow()
    expect(() => ties.list({ handle, limit: 51 })).toThrow()
  } finally { f.close() }
})

test("the answer carries the Action summary and its classified ties and nothing private: no fingerprint, key, mark, seq or record ID", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100)
    const x = action(f, "X")
    const record = explicit(f, S, x.id, A)
    const handle = f.handleOf(f.issue(S, 100, A))
    const list = available(make(f).list({ handle }))
    const text = JSON.stringify(list)
    expect(Object.keys(list.actions[0]!).sort()).toEqual(["action_id", "attribution", "created_at", "goal", "plan", "state", "ties", "title"])
    for (const secret of [Buffer.from(A.fp).toString("hex"), Buffer.from(A.keyId).toString("hex"), record.id, "fp", "keyId", "seq"]) expect(text).not.toContain(secret)
  } finally { f.close() }
})

test("classification loss withholds only the ACTIVITY ties: the Plan-save and selection ties of a Plan answer stay, with no progress, and the Action list is unavailable", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100)
    const [act, plan, sel, both] = ["Act", "Plan", "Sel", "Both"].map(title => action(f, title))
    explicit(f, S, act!.id, A)
    explicit(f, S, both!.id, A)
    f.store.savePlan(plan!.id, 0, NODES, actor(S), { author: authorOf(A) })
    f.store.savePlan(both!.id, 0, NODES, actor(S), { author: authorOf(A) })
    f.store.select(S, { action_id: sel!.id }, { author: authorOf(A) })
    const h = f.handleOf(f.issue(S, 100, A))
    const ties = make(f)
    expect(shown(ties.list({ handle: h }))).toEqual(["Act:activity=attributed", "Both:activity=attributed+plan-save=attributed", "Plan:plan-save=attributed", "Sel:selection=attributed"])
    expect(ties.tiesOf({ handle: h, actionId: both!.id })).toMatchObject({ status: "available", classification: "admitted" })

    // The schema generation moves (as it does when the private tables are installed) and nothing re-admits the classification yet.
    f.db.exec("CREATE TABLE classification_loss_probe (x INTEGER)")
    expect(ties.list({ handle: h })).toEqual({ status: "unavailable", reason: "classified" })
    for (const [target, expected] of [[plan!, "plan-save=attributed"], [sel!, "selection=attributed"], [both!, "plan-save=attributed"]] as const) {
      const answer = ties.tiesOf({ handle: h, actionId: target.id })
      expect(tieAnswer(answer), target.title).toEqual([expected])
      expect(answer, target.title).toMatchObject({ status: "available", attribution: "attributed", classification: "not-admitted" })
    }
    // An Action whose only tie is activity cannot be told from a restricted one, and neither can an untied one: `classified`, never `untied`.
    expect(ties.tiesOf({ handle: h, actionId: act!.id })).toEqual({ status: "unavailable", reason: "classified" })

    assertClassification(f.connection)
    expect(ties.tiesOf({ handle: h, actionId: act!.id })).toMatchObject({ status: "available", classification: "admitted" })
    expect(shown(ties.list({ handle: h }))).toHaveLength(4)
  } finally { f.close() }
})

/** Session `S` with lifetime A current (activity Y, Plan P, selection Q) and an Action X that nothing ties yet. A peer lifetime B and a returning A write later. */
function interleavingWorld() {
  const f = openWorld()
  const A = lifetime(S, "slug-a", 100), B = lifetime(S, "slug-b", 200)
  const [x, y, p, q] = ["X", "Y", "P", "Q"].map(title => action(f, title))
  explicit(f, S, y!.id, A)
  f.store.savePlan(p!.id, 0, NODES, actor(S), { author: authorOf(A) })
  f.store.select(S, { action_id: q!.id }, { author: authorOf(A) })
  const handle = f.handleOf(f.issue(S, 100, A))
  /** Peer B marks the Session, then A returns and ties X: A's row lies beyond B's mark, so the reference's window excludes it. Committed by another connection. */
  const writer = () => {
    const peer = f.peer().store
    peer.record(actor(S), undefined, claim, { author: authorOf(B), provenance: "explicit" })
    peer.record(actor(S), { action_id: x!.id }, claim, { author: authorOf(A), provenance: "explicit" })
  }
  return { f, handle, x: x!, writer }
}
const listShape = (list: ReferenceActionList) => JSON.stringify([shown(list), available(list).next_after])

// This builds a fresh world for each of the 30 read points (21 for the list answer, 9 for the ties answer), about 4 s in all on a quiet host,
// against the runner's 5 s default. The deadline is a hang detector with room for a loaded runner (20 s, about four times the
// slowest run seen), not a performance bound; every read point is still exercised.
test("one Store snapshot for the whole O2 answer: a peer lifetime committing at ANY read point never puts a tie inside a window its own mark closes (ARS-024 V1)", () => {
  // Count the owner connection's reads of each answer on a world with no interleaving, and record the coherent answer.
  const probe = interleavingWorld()
  const reads = { list: 0, tiesOf: 0 }
  let expectedList: string
  try {
    const ties = make(probe.f)
    const listed = probe.f.watch(() => ties.list({ handle: probe.handle }))
    const tied = probe.f.watch(() => ties.tiesOf({ handle: probe.handle, actionId: probe.x.id }))
    reads.list = listed.statements.length; reads.tiesOf = tied.statements.length
    expectedList = listShape(listed.value)
    expect(shown(listed.value)).toEqual(["P:plan-save=attributed", "Q:selection=attributed", "Y:activity=attributed"])
    expect(tieAnswer(tied.value)).toBe("untied")
    // After the peer's commits a fresh answer also leaves X out: A's row lies beyond B's mark. Both coherent states agree; only a torn read differs.
    probe.writer()
    expect(listShape(ties.list({ handle: probe.handle }))).toBe(expectedList)
    expect(tieAnswer(ties.tiesOf({ handle: probe.handle, actionId: probe.x.id }))).toBe("untied")
  } finally { probe.f.close() }
  expect(reads.list).toBeGreaterThan(8)
  expect(reads.tiesOf).toBeGreaterThan(4)

  // The peer's two commits land right after the k-th read of the answer, for every k: the answer is the snapshot's, byte for byte.
  for (const mode of ["list", "tiesOf"] as const) {
    for (let k = 1; k <= reads[mode]; k++) {
      const w = interleavingWorld()
      try {
        const ties = make(w.f)
        let wrote = false
        w.f.afterStatement(k, () => { wrote = true; w.writer() })
        if (mode === "list") expect(listShape(ties.list({ handle: w.handle })), `list, peer after read ${k}`).toBe(expectedList)
        else expect(tieAnswer(ties.tiesOf({ handle: w.handle, actionId: w.x.id })), `tiesOf, peer after read ${k}`).toBe("untied")
        expect(wrote, `the peer committed after read ${k} (${mode})`).toBe(true)
      } finally { w.f.close() }
    }
  }
}, 20000)

test("every read of an O2 answer runs inside one owner snapshot, and the answer is a plain synchronous value", () => {
  const w = interleavingWorld()
  try {
    const ties = make(w.f)
    for (const run of [() => ties.list({ handle: w.handle }), () => ties.tiesOf({ handle: w.handle, actionId: w.x.id })]) {
      const { value, statements } = w.f.watch<unknown>(run)
      expect(typeof (value as { then?: unknown }).then).toBe("undefined")
      const stored = statements.filter(statement => /FROM session_lifetime_mark|FROM ledger|FROM plans|FROM focus|FROM actions/.test(statement.sql))
      expect(stored.length).toBeGreaterThan(3)
      expect(stored.filter(statement => !statement.inTransaction).map(statement => statement.sql)).toEqual([])
    }
    expect(w.f.connection.inTransaction).toBe(false) // The snapshot is released on return.
  } finally { w.f.close() }
})

test("no module of the isolated O2 and control path is asynchronous (the O3 owner awaits only its native family reads, and a test of its own pins that no snapshot is held across them): no snapshot can be held across an await", () => {
  const root = join(import.meta.dir, "..")
  for (const name of ["session-reference-ties", "session-reference-controls", "session-reference-marks", "session-reference-reads"]) {
    const code = readFileSync(join(root, "src", name + ".ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")
    expect(code, name).not.toMatch(/\basync\b|\bawait\b|\bPromise\b|\.then\(|\bsetTimeout\b|\bqueueMicrotask\b/)
  }
})

test("tiesWithin answers inside the caller's one owned read as tiesOf does, and refuses outside one with no statement", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100)
    const x = action(f, "X")
    explicit(f, S, x.id, A)
    const h = f.handleOf(f.issue(S, 100, A))
    const ties = make(f)
    const { value, statements } = f.watch(() => ties.tiesWithin({ handle: h, actionId: x.id }))
    expect(value).toEqual({ status: "unavailable", reason: "read-error" })
    expect(statements).toEqual([])
    const within = f.store.ownerRead(() => ties.tiesWithin({ handle: h, actionId: x.id }))
    expect(tieAnswer(within)).toEqual(["activity=attributed"])
    expect(within).toEqual(ties.tiesOf({ handle: h, actionId: x.id }))
    expect(f.store.ownerRead(() => ties.tiesWithin({ handle: h, actionId: "act_missing" }))).toEqual({ status: "unavailable", reason: "untied" })
  } finally { f.close() }
})
