import { expect, setSystemTime, test } from "bun:test"
import { createSessionRegistry } from "../src/session-registry.js"
import type { RefusedRecord } from "../src/session-timeline-owner.js"
import { WITNESS_FAMILY_BOUND, WITNESS_PAGE_LIMIT, type WitnessAnswer } from "../src/session-witness-access.js"
import type { WitnessBinding } from "../src/session-window.js"
import { claim, openO3World, pageOf, rowsOf, S, type O3World } from "./helpers/o3-world.js"
import { actor, authorOf, finishData, lifetime, startData, type World } from "./helpers/reference-world.js"

// O3, owner side (ARS-024 sections 7.2 and 7.4; ARS-025 sections 4.2 and 12.4 to 12.10): the witnessed rows of a Session served under the ISSUED REFERENCE a
// handle names, and the witness-only family links of an ordinary first page. Real Store, real witness (bound writes with their `{ id, g }`), real registry, real
// `session-window` and the real roots bridge over a disposable SQLite file. Only the host's native `get`, path check and placement rows are scripted. The route's
// decision that the Session is not admitted is the caller's; these cases call the module that builds the body, with X's refusal evidence the Timeline owner hands.

/** X's refused admission record: what the Timeline owner hands beside `journal-rule`. */
const ref = (created: number, parentID: string | null = null, fork = false): RefusedRecord => ({ created, parentID, fork })
const bind = (f: World, id: string, created: number, who: ReturnType<typeof lifetime> | null) => {
  const issued = f.issue(id, created, who)
  return { handle: f.handleOf(issued), binding: f.bindingOf(id, issued) }
}
const links = (answer: WitnessAnswer) => ({ parent: pageOf(answer).parent?.handle ?? null, children: pageOf(answer).children.map(link => link.handle) })
/** A direct author mark of another lifetime of `id`, written after the generation was issued, as a peer instance that admitted a same-time replacement would. */
const contrary = (w: O3World, id: string, created: number) => w.f.store.record(actor(id), undefined, claim, { author: authorOf(lifetime(id, "slug-peer", created)), provenance: "explicit" })

// ---- rows: ARS-024 7.2, both tracking modes, and X's refusal evidence on every entry -----------------------------------------------------------------

test("each reference shows only its own lifetime's witnessed rows: bound to it and inside its window; a binding never moves a row inside", async () => {
  const w = openO3World()
  try {
    const { f } = w
    const A = lifetime(S, "slug-a", 100), B = lifetime(S, "slug-b", 200)
    const first = bind(f, S, 100, A)
    // Each write gets its own recorded time: the Timeline is newest first, and writes in one millisecond would tie.
    const tick = (n: number) => setSystemTime(new Date(Date.UTC(2026, 11, 18, 8, 0, n)))
    tick(1); w.write(S, A, first.binding)           // seq 1: bound to g0
    tick(2); w.write(S, A, undefined)               // seq 2: written without a binding (a legacy or T3 write): unbound
    tick(3); w.write(S, A, { id: S, g: 1 })         // seq 3: inside G0's window, but bound to another generation (a bug of the caller)
    const second = bind(f, S, 200, B)
    expect(second.binding).toEqual({ id: S, g: 1 })
    tick(4); w.write(S, B, second.binding)          // seq 4: the replacement's, bound to g1
    setSystemTime()
    expect(f.witness.admittedRows(S).map(row => [row.seq, row.binding])).toEqual([[1, { id: S, g: 0 }], [2, null], [3, { id: S, g: 1 }], [4, { id: S, g: 1 }]])
    // G0: the bound row is best-effort, the unbound row is qualified (G0's fingerprint is known), the mis-bound row is excluded.
    expect(rowsOf(await w.ask(w.first(first.handle, ref(100))))).toEqual(["claim:provisional", "claim:best-effort"]) // newest first
    // G1: only the row after A's last mark is inside. Row 3 is bound to g1 too, but lies below the window: a binding never moves a row inside.
    expect(rowsOf(await w.ask(w.first(second.handle, ref(200))))).toEqual(["claim:best-effort"])
  } finally { w.close() }
})

test("tracking off (ARS-024 7.2, Option A): an unbound witnessed row inside the live window is shown qualified with a null attribution; a row outside it is not shown", async () => {
  const w = openO3World({ tracking: false })
  try {
    const { f } = w
    const first = bind(f, S, 100, null)
    expect(first.binding).toEqual({ id: S, g: 0 })     // the fixture's T1 would bind; with K off capture makes no registry call, so the rows below are unbound
    w.write(S, null, undefined)                        // seq 1: g0's era
    const second = bind(f, S, 200, null)               // a detected replacement: g0 closes here and g1's lower bound opens
    w.write(S, null, undefined)                        // seq 2: g1's era
    const old = pageOf(await w.ask(w.first(first.handle, ref(100))))
    expect(old).toMatchObject({ tracking: false, parent: null, children: [] })
    expect(old.facts.map(fact => fact.attribution)).toEqual([null])      // seq 1 only: seq 2 lies past g0's close
    const next = pageOf(await w.ask(w.first(second.handle, ref(200))))
    expect(next.facts.map(fact => fact.attribution)).toEqual([null])     // seq 2 only: seq 1 lies below g1's lower bound
    expect(next.tracking).toBe(false)
    // The same two rows, both modes of one fixture, are never judged twice: the answer names the instance's one decision.
    expect(JSON.stringify(next)).not.toContain("best-effort")
    expect(JSON.stringify(next)).not.toContain("provisional")
  } finally { w.close() }
})

test("tracking on with no fingerprint (an optional miss): a row bound to the generation is qualified and an unbound row is excluded (owner rulings F4 and V17b)", async () => {
  const w = openO3World()
  try {
    const first = bind(w.f, S, 100, null)
    w.write(S, null, first.binding)   // bound to g0: qualified, with or without its own mark
    w.write(S, null, undefined)       // unbound: an unbound capture cannot inherit G by ID
    expect(rowsOf(await w.ask(w.first(first.handle, ref(100))))).toEqual(["claim:provisional"])
  } finally { w.close() }
})

for (const tracking of [true, false]) {
  test(`a refused replacement of X (its record names another creation time) excludes every unbound row, whatever the tracking state (${tracking ? "on" : "off"}), on every entry`, async () => {
    const w = openO3World({ tracking })
    try {
      const A = tracking ? lifetime(S, "slug-a", 100) : null
      const first = bind(w.f, S, 100, A)
      setSystemTime(new Date(Date.UTC(2026, 11, 18, 8, 0, 1)))
      w.write(S, A, tracking ? first.binding : undefined)    // bound to g0 (K on only: with K off capture makes no registry call, so nothing is bound)
      setSystemTime(new Date(Date.UTC(2026, 11, 18, 8, 0, 2)))
      w.write(S, A, undefined)        // unbound
      setSystemTime()
      const open = (request: Parameters<typeof w.ask>[0]) => w.ask(request)
      const kinds = (answer: WitnessAnswer) => answer.status === "page" ? rowsOf(answer) : answer.status
      // An equal creation time, or no record at all (a positive absence, a transient failure, an incomplete read): the table applies unchanged.
      const unchanged = tracking ? ["claim:provisional", "claim:best-effort"] : [`claim:null`, `claim:null`]
      expect(kinds(await open(w.first(first.handle, ref(100))))).toEqual(unchanged)
      expect(kinds(await open(w.first(first.handle, null)))).toEqual(unchanged)
      // A different creation time: the unbound row is excluded. K on keeps the bound row; K off has no bound row, so no row is left.
      const replaced = tracking ? ["claim:best-effort"] : "unavailable"
      expect(kinds(await open(w.first(first.handle, ref(101))))).toEqual(replaced)
      expect(kinds(await open({ entry: "retained-fallback", handle: first.handle, refused: ref(101) }))).toEqual(replaced)
      expect(kinds(await open({ entry: "retained-fallback", handle: first.handle, refused: ref(100) }))).toEqual(unchanged)
      // The evidence needs no family: it is the same with no family candidate at all, and no native read was made for it.
      expect(w.calls.get).toEqual([])
    } finally { w.close() }
  })
}

test("the refused evidence rides every continuation: a page whose evidence changed since the chain began is not served as the same chain", async () => {
  const w = openO3World()
  try {
    const A = lifetime(S, "slug-a", 100)
    const own = bind(w.f, S, 100, A)
    // Newest first: the three unbound rows are the OLDEST, so the first page is the bound rows and the continuation is the unbound three.
    for (let n = 1; n <= 3; n++) { setSystemTime(new Date(Date.UTC(2026, 11, 18, 9, 0, n))); w.write(S, A, undefined) }
    for (let n = 1; n <= WITNESS_PAGE_LIMIT; n++) { setSystemTime(new Date(Date.UTC(2026, 11, 18, 9, 1, n))); w.write(S, A, own.binding) }
    setSystemTime()
    const first = pageOf(await w.ask(w.first(own.handle, ref(100))))
    expect(first.facts).toHaveLength(WITNESS_PAGE_LIMIT)
    expect(first.continuation).toMatch(/^[0-9a-f]{64}$/)
    const next = (refused: RefusedRecord | null) => w.ask({ entry: "continuation", handle: own.handle, continuation: first.continuation, refused })
    // The same evidence continues the chain: the three unbound rows.
    expect(rowsOf(await next(ref(100)))).toEqual(["claim:provisional", "claim:provisional", "claim:provisional"])
    // A refused replacement under the continuation excludes them: nothing is left of the chain, and it is never served as a page of rows.
    const replaced = await next(ref(101))
    expect(replaced.status).not.toBe("page")
  } finally { w.close() }
})

test("a witnessed finish takes its START's binding and place, never the binding of the write that committed it (a delayed finish cannot acquire a replacement's tag)", async () => {
  const w = openO3World()
  try {
    const { f } = w
    const A = lifetime(S, "slug-a", 100), B = lifetime(S, "slug-b", 200)
    const first = bind(f, S, 100, A)
    setSystemTime(new Date(Date.UTC(2026, 11, 18, 8, 0, 1))) // distinct recorded times: the Timeline is newest first, and one millisecond would tie
    f.witness.bound(S, () => f.store.startObservation(actor(S), startData("c1"), { author: authorOf(A) }), first.binding)
    const second = bind(f, S, 200, B)
    // The finish of A's start commits after the replacement was observed, in a write bound to the REPLACEMENT's generation.
    setSystemTime(new Date(Date.UTC(2026, 11, 18, 8, 0, 2)))
    const finished = f.witness.bound(S, () => f.store.finishObservation(actor(S), finishData("c1"), true, true, { copy: true })!, second.binding)
    setSystemTime()
    expect(finished.data.start_id).toBeDefined()
    expect(rowsOf(await w.ask(w.first(first.handle, ref(100))))).toEqual(["tool-finished:best-effort", "tool-started:best-effort"]) // newest first
    // Under G1 neither is shown: the start is A's, and the finish follows it (its own binding and position would have put it inside).
    expect(await w.ask(w.first(second.handle, ref(200)))).toEqual({ status: "unavailable" })
  } finally { w.close() }
})

test("a finish whose start this instance never witnessed is unbound: it keeps its start's place and is only ever qualified", async () => {
  const w = openO3World()
  try {
    const { f } = w
    const A = lifetime(S, "slug-a", 100)
    f.store.startObservation(actor(S), startData("c1"), { author: authorOf(A) }) // before this instance witnessed anything
    const first = bind(f, S, 100, A)
    f.witness.bound(S, () => f.store.finishObservation(actor(S), finishData("c1"), true, true, { copy: true })!, first.binding)
    expect(rowsOf(await w.ask(w.first(first.handle, ref(100))))).toEqual(["tool-finished:provisional"])
  } finally { w.close() }
})

test("the body is the closed ARS-025 shape and carries nothing private: no native ID, seq, record ID, digest, fingerprint, text or count", async () => {
  const w = openO3World()
  try {
    const A = lifetime(S, "slug-a", 100)
    const own = bind(w.f, S, 100, A)
    const record = w.write(S, A, own.binding)
    const body = pageOf(await w.ask(w.first(own.handle, ref(100))))
    expect(Object.keys(body)).toEqual(["session", "scope", "tracking", "parent", "children", "facts", "continuation"])
    expect(Object.keys(body.facts[0]!)).toEqual(["kind", "recorded_at", "agent", "attribution"])
    expect(body.facts[0]).toEqual({ kind: "claim", recorded_at: record.created_at, agent: "fixture-engineer", attribution: "best-effort" })
    const text = JSON.stringify(body)
    for (const secret of [S, record.id, "WITNESSED-TEXT-SECRET", Buffer.from(A.fp).toString("hex"), Buffer.from(A.keyId).toString("hex"), "seq", "status", "refused", "created"]) expect(text).not.toContain(secret)
  } finally { w.close() }
})

test("unavailable: unknown handles, a reference that shows no row, a malformed request, a disposed witness, and an ended owner lifetime", async () => {
  const w = openO3World()
  try {
    const A = lifetime(S, "slug-a", 100)
    for (const bad of [undefined, null, 5, "", "0".repeat(64), { handle: "x" }]) expect(await w.ask(w.first(bad as never, null))).toEqual({ status: "unavailable" })
    // A Session this instance never witnessed: the journal rule gives the unavailable answer, not an empty O3 body.
    const quiet = bind(w.f, "ses_quiet", 100, lifetime("ses_quiet", "slug", 100))
    expect(await w.ask(w.first(quiet.handle, ref(100)))).toEqual({ status: "unavailable" })
    // Rows exist, but none is the reference's: G0 shows nothing once its only row is bound to another generation.
    const first = bind(w.f, S, 100, A)
    w.write(S, A, { id: S, g: 5 })
    expect(await w.ask(w.first(first.handle, ref(100)))).toEqual({ status: "unavailable" })
    // A binding for another Session is refused by the witness and the row is unbound.
    w.write(S, A, { id: "someone-else", g: 0 })
    expect(w.f.witness.admittedRows(S).map(row => row.binding)).toEqual([{ id: S, g: 5 }, null])
    // A request the route could not have built is unavailable, never guessed: an unknown entry, a missing or malformed refusal record, no request at all.
    for (const request of [{ entry: "bogus", handle: first.handle, refused: null }, { handle: first.handle }, { entry: "first", handle: first.handle },
      { entry: "first", handle: first.handle, refused: { created: -1, parentID: null, fork: false } }, { entry: "first", handle: first.handle, refused: { created: 100, parentID: 7, fork: false } },
      { entry: "first", handle: first.handle, refused: { created: 100, parentID: null } }, null, "first"]) {
      expect(await w.ask(request as never), JSON.stringify(request)).toEqual({ status: "unavailable" })
    }
    w.f.witness.dispose()
    expect(await w.ask(w.first(first.handle, ref(100)))).toEqual({ status: "unavailable" })
    w.f.abort.abort()
    expect(await w.ask(w.first(first.handle, ref(100)))).toEqual({ status: "unavailable" })
  } finally { w.close() }
})

test("`bound` without a binding is the legacy write: rows are admitted unbound and the witness reads exactly as before", () => {
  const w = openO3World({ schema: false })
  try {
    const { f } = w
    f.witness.bound("A", () => f.store.record(actor("A"), undefined, claim))
    expect(f.witness.admittedRows("A").map(row => [row.kind, row.binding])).toEqual([["claim", null]])
    expect(f.witness.timeline("A").status).toBe("available")
    // A selection keeps only the rows it accepts, and still verifies each of them.
    f.witness.bound("A", () => f.store.record(actor("A"), undefined, claim))
    const none = f.witness.timeline("A", {}, () => false)
    expect(none).toMatchObject({ status: "available", events: [] })
    const second = f.witness.timeline("A", {}, row => row.seq === 2)
    expect(second.status === "available" && second.events.map(event => event.seq)).toEqual([2])
    // The rows handed out are copies: changing one changes nothing the witness keeps.
    const copy = f.witness.admittedRows("A")
    expect(() => { (copy[0] as { binding: unknown }).binding = { id: "A", g: 0 } }).toThrow()
    expect(f.witness.admittedRows("A")[0]!.binding).toBeNull()
  } finally { w.close() }
})

/** Session S, lifetime A (g0) then B (g1): A's witnessed row `a1`, B's `b1`. Under g1's reference only `b1` is shown; `a1` is EXCLUDED (g0's, below g1's window). */
function twoLifetimes() {
  const w = openO3World()
  const A = lifetime(S, "slug-a", 100), B = lifetime(S, "slug-b", 200)
  const first = bind(w.f, S, 100, A)
  const a1 = w.write(S, A, first.binding)
  const second = bind(w.f, S, 200, B)
  const b1 = w.write(S, B, second.binding)
  return { w, first, second, a1, b1 }
}

test("an excluded witness row that was altered, moved, removed or restricted still makes the page unavailable: the whole witness is verified before any row is filtered", () => {
  const cases: Array<[string, (id: string) => string]> = [
    ["bytes", id => `UPDATE ledger SET data=replace(data,'WITNESSED-TEXT-SECRET','WITNESSED-TEXT-SECREt') WHERE id='${id}'`],
    ["Session", id => `UPDATE ledger SET session_id='ses_elsewhere' WHERE id='${id}'`],
    ["kind", id => `UPDATE ledger SET kind='concern' WHERE id='${id}'`],
    ["removed", id => `DELETE FROM ledger WHERE id='${id}'`],
    ["restricted", id => `INSERT INTO ledger_semantic_classification(seq,id,action_id,session_id) SELECT seq,id,action_id,session_id FROM ledger WHERE id='${id}'`],
  ]
  for (const [name, tamper] of cases) {
    const t = twoLifetimes()
    try {
      // Without the change the replacement's page is available and shows only b1 (a1 is not sent).
      expect(rowsOf(t.w.askNow(t.w.first(t.second.handle, ref(200)))), name).toEqual(["claim:best-effort"])
      t.w.f.db.exec(tamper(t.a1.id))
      // a1 is still not shown under g1, but it is part of the Session's witness, so the Session is unavailable under EVERY reference.
      expect(t.w.askNow(t.w.first(t.second.handle, ref(200))), name).toEqual({ status: "unavailable" })
      expect(t.w.askNow(t.w.first(t.first.handle, ref(100))), name).toEqual({ status: "unavailable" })
    } finally { t.w.close() }
  }
})

test("one Store snapshot for the whole O3 page: a peer altering an excluded row at ANY read point of the page cannot tear it", () => {
  const probe = twoLifetimes()
  let reads = 0, expected = ""
  try {
    const watched = probe.w.f.watch(() => probe.w.askNow(probe.w.first(probe.second.handle, ref(200))))
    reads = watched.statements.length
    expected = JSON.stringify(rowsOf(watched.value))
    expect(rowsOf(watched.value)).toEqual(["claim:best-effort"])
    probe.w.f.peer().db.exec(`UPDATE ledger SET data=replace(data,'WITNESSED-TEXT-SECRET','WITNESSED-TEXT-SECREt') WHERE id='${probe.a1.id}'`)
    expect(probe.w.askNow(probe.w.first(probe.second.handle, ref(200)))).toEqual({ status: "unavailable" }) // The peer's commit is real, and a fresh answer sees it.
  } finally { probe.w.close() }
  expect(reads).toBeGreaterThan(5)
  for (let k = 1; k <= reads; k++) {
    const t = twoLifetimes()
    try {
      let wrote = false
      t.w.f.afterStatement(k, () => { wrote = true; t.w.f.peer().db.exec(`UPDATE ledger SET data=replace(data,'WITNESSED-TEXT-SECRET','WITNESSED-TEXT-SECREt') WHERE id='${t.a1.id}'`) })
      const answer = t.w.askNow(t.w.first(t.second.handle, ref(200)))
      expect(answer.status, `peer after read ${k}`).toBe("page")
      expect(JSON.stringify(rowsOf(answer)), `peer after read ${k}`).toBe(expected)
      expect(wrote, `the peer committed after read ${k}`).toBe(true)
    } finally { t.w.close() }
  }
})

test("every Store read of an O3 page runs inside one owner snapshot, and a page that reads no family is handed to `send` before `answer` returns", () => {
  const t = twoLifetimes()
  try {
    const { value, statements } = t.w.f.watch(() => t.w.askNow(t.w.first(t.second.handle, ref(200))))
    expect(value.status).toBe("page")
    const stored = statements.filter(statement => /FROM session_lifetime_mark|FROM ledger/.test(statement.sql))
    expect(stored.length).toBeGreaterThan(2)
    expect(stored.filter(statement => !statement.inTransaction).map(statement => statement.sql)).toEqual([])
    expect(t.w.f.connection.inTransaction).toBe(false)
    expect(t.w.calls).toMatchObject({ ownerRead: 1, decide: 0, get: [], observe: 0, issued: [] })
  } finally { t.w.close() }
})

// ---- entries and tokens: ARS-025 12.4 --------------------------------------------------------------------------------------------------------------

/** Session S with rows past one page, and the first page's token. */
async function chained(w: O3World, rows = WITNESS_PAGE_LIMIT + 5) {
  const A = lifetime(S, "slug-a", 100)
  const own = bind(w.f, S, 100, A)
  for (let n = 1; n <= rows; n++) { setSystemTime(new Date(Date.UTC(2026, 11, 18, 10, 0, n))); w.write(S, A, own.binding) }
  setSystemTime()
  const first = pageOf(await w.ask(w.first(own.handle, ref(100))))
  return { A, own, first, token: first.continuation! }
}

test("a token is held only by the table that stored it and only for exactly its handle; nothing else is read as a continuation, a first page or a fallback", async () => {
  const w = openO3World()
  try {
    const { A, own, first, token } = await chained(w)
    expect(first.facts).toHaveLength(WITNESS_PAGE_LIMIT)
    expect(token).toMatch(/^[0-9a-f]{64}$/)
    const access = w.access
    expect(access.holds(own.handle, token)).toBe(true)
    // Not held: a retained token (another table's, so unknown here), a malformed or non-string token, and the same token with another handle.
    for (const unknown of ["0".repeat(64), "nope", "", 7, null, undefined, { token }]) expect(access.holds(own.handle, unknown), String(unknown)).toBe(false)
    for (const handle of [undefined, null, 5, "", "0".repeat(64)]) expect(access.holds(handle, token)).toBe(false)
    const theirs = bind(w.f, "ses_t", 100, lifetime("ses_t", "slug", 100))
    w.write("ses_t", lifetime("ses_t", "slug", 100), theirs.binding)
    expect(access.holds(theirs.handle, token)).toBe(false)
    expect(await w.ask({ entry: "continuation", handle: theirs.handle, continuation: token, refused: ref(100) })).toEqual({ status: "unavailable" })
    // The same Session's OTHER generation is another handle: the token is unavailable there too, never a fresh first page or a fallback.
    const second = bind(w.f, S, 200, lifetime(S, "slug-b", 200))
    w.write(S, lifetime(S, "slug-b", 200), second.binding)
    expect(second.handle).not.toBe(own.handle)
    expect(access.holds(second.handle, token)).toBe(false)
    expect(await w.ask({ entry: "continuation", handle: second.handle, continuation: token, refused: ref(200) })).toEqual({ status: "unavailable" })
    expect(w.calls.get).toEqual([])
    // Under its own handle the token opens, and is an ordinary O3 continuation.
    const next = await w.ask({ entry: "continuation", handle: own.handle, continuation: token, refused: ref(100) })
    expect(next).toMatchObject({ status: "page", entry: "continuation" })
    expect([pageOf(next).facts.length, pageOf(next).parent, pageOf(next).children, pageOf(next).continuation]).toEqual([5, null, [], null])
    expect(access.holds(own.handle, token)).toBe(true) // revisitable, never consumed
    void A
  } finally { w.close() }
})

test("re-admission: a superseded reference keeps its own token and window; the new generation's handle neither opens it nor shows the old rows", async () => {
  const w = openO3World()
  try {
    const { own, token } = await chained(w)
    // X is admitted again as a replacement lifetime (T4): H0 is superseded and a new handle H1 names generation 1.
    const B = lifetime(S, "slug-b", 200)
    const reborn = bind(w.f, S, 200, B)
    w.write(S, B, reborn.binding)
    expect(w.f.registry.current(own.handle)).toBe(false)
    expect(w.access.holds(own.handle, token)).toBe(true)
    expect(w.access.holds(reborn.handle, token)).toBe(false)
    // H0 still answers its own window (the rows of A's lifetime), bound to its own token; the replacement's row is never shown under it.
    const old = await w.ask({ entry: "continuation", handle: own.handle, continuation: token, refused: ref(100) })
    expect(old).toMatchObject({ status: "page", entry: "continuation" })
    expect(pageOf(old).facts).toHaveLength(5)
    expect(rowsOf(await w.ask(w.first(reborn.handle, ref(200))))).toEqual(["claim:best-effort"])
    // A request that still carries the old creation time while X's record now names the new one is a refused replacement of H0: its unbound rows go.
    expect(rowsOf(await w.ask(w.first(own.handle, ref(200))))).toEqual(Array(WITNESS_PAGE_LIMIT).fill("claim:best-effort"))
  } finally { w.close() }
})

test("an ordinary first page, a first page with no family and a retained fallback are three different answers; the fallback never carries links or spends a read", async () => {
  const w = openO3World()
  try {
    const { x, c1, c2, p } = kOnFamily(w)
    const sizeBefore = w.f.registry.size()
    const ordinary = await w.ask(w.first(x.handle, w.refusedOf(S)))
    expect(ordinary).toMatchObject({ status: "page", entry: "first" })
    expect(links(ordinary)).toEqual({ parent: p.handle, children: [c1.handle, c2.handle] })
    const readsOfOrdinary = w.calls.get.length
    expect(readsOfOrdinary).toBeGreaterThan(0)
    // A retained request whose Session is no longer admitted: a FRESH first page of a new O3 chain, whatever the evidence the caller holds. No read, no link.
    const fallback = await w.ask({ entry: "retained-fallback", handle: x.handle, refused: w.refusedOf(S) })
    expect(fallback).toMatchObject({ status: "page", entry: "retained-fallback" })
    expect([pageOf(fallback).parent, pageOf(fallback).children]).toEqual([null, []])
    expect(Object.keys(pageOf(fallback))).toEqual(["session", "scope", "tracking", "parent", "children", "facts", "continuation"]) // the entry is the route's, never sent
    expect(w.calls.get).toHaveLength(readsOfOrdinary)
    expect(w.f.registry.size()).toEqual(sizeBefore)
    expect(pageOf(fallback).facts).toEqual(pageOf(ordinary).facts)
    // A first page with no refusal record (an absence, a failed or incomplete read) has no link either, and reads nothing for it.
    const bare = await w.ask(w.first(x.handle, null))
    expect([pageOf(bare).parent, pageOf(bare).children]).toEqual([null, []])
    expect(w.calls.get).toHaveLength(readsOfOrdinary)
  } finally { w.close() }
})

test("a later page and a refused chain carry no family, and a revised range under a continuation is `changed`", async () => {
  const w = openO3World()
  try {
    const { own, token } = await chained(w)
    // An unknown, malformed or non-string token is unavailable.
    for (const bad of ["0".repeat(64), "nope", 7, null, { token }]) expect(await w.ask({ entry: "continuation", handle: own.handle, continuation: bad, refused: ref(100) })).toEqual({ status: "unavailable" })
    // A row committed into the range the continuation already read (older than the first page's first row, newer than its boundary) revises it: `changed`, never a spliced page.
    setSystemTime(new Date(Date.UTC(2026, 11, 18, 10, 0, 30, 500)))
    w.write(S, lifetime(S, "slug-a", 100), { id: S, g: 0 })
    setSystemTime()
    expect(await w.ask({ entry: "continuation", handle: own.handle, continuation: token, refused: ref(100) })).toEqual({ status: "changed" })
    expect(pageOf(await w.ask(w.first(own.handle, ref(100)))).facts).toHaveLength(WITNESS_PAGE_LIMIT)
  } finally { w.close() }
})

test("work committed after the first page and newer than its first row is left out of the chain: the continuation still reaches the older rows (ARS-025 section 4.2)", async () => {
  const w = openO3World()
  try {
    const { own, token } = await chained(w)
    setSystemTime(new Date(Date.UTC(2026, 11, 18, 10, 1, 0)))
    w.write(S, lifetime(S, "slug-a", 100), { id: S, g: 0 })
    setSystemTime()
    const next = await w.ask({ entry: "continuation", handle: own.handle, continuation: token, refused: ref(100) })
    expect(pageOf(next).facts.map(fact => fact.recorded_at)).toEqual([5, 4, 3, 2, 1].map(n => `2026-12-18T10:00:0${n}.000Z`))
    expect(pageOf(next).continuation).toBeNull()
  } finally { w.close() }
})

test("an abort mid-answer: the O3 table is dropped, tokens are not held, and the answer is unavailable", async () => {
  const w = openO3World()
  try {
    const { own, token } = await chained(w)
    expect(w.access.holds(own.handle, token)).toBe(true)
    w.f.abort.abort()
    expect(w.access.holds(own.handle, token)).toBe(false)
    expect(await w.ask({ entry: "continuation", handle: own.handle, continuation: token, refused: ref(100) })).toEqual({ status: "unavailable" })
    expect(await w.ask(w.first(own.handle, ref(100)))).toEqual({ status: "unavailable" })
  } finally { w.close() }
})

// ---- family links, tracking on: ARS-024 7.4 ----------------------------------------------------------------------------------------------------------

/** X (S, created 100, parent `ses_p`), two children and the parent, all witnessed with bound rows. The parent is witnessed last, so only the rule puts it first. */
function kOnFamily(w: O3World) {
  const x = w.witnessed(S, 100, 3, "ses_p")
  const c1 = w.witnessed("ses_c1", 110, 1, S)
  const c2 = w.witnessed("ses_c2", 120, 1, S)
  const p = w.witnessed("ses_p", 90, 1)
  return { x, c1, c2, p }
}

test("tracking on: parent and children are linked through their own capture binding, whatever their placement; no admission, path check, observation or issuance is made for them", async () => {
  const w = openO3World()
  try {
    const { x, c1, c2, p } = kOnFamily(w)
    // All three moved out of scope and unplaced: with tracking on that is not consulted, and a moved parent and child keep their links.
    for (const id of ["ses_p", "ses_c1", "ses_c2"]) { w.hidden.add(id); w.unplaced.add(id) }
    const before = w.f.registry.size()
    const answer = await w.ask(w.first(x.handle, w.refusedOf(S)))
    expect(links(answer)).toEqual({ parent: p.handle, children: [c1.handle, c2.handle] })
    // One native get per candidate, the parent named by X's record first, then the witness's order.
    expect(w.calls.get).toEqual(["ses_p", "ses_c1", "ses_c2"])
    expect(w.calls).toMatchObject({ isLocal: [], snapshots: [], observe: 0, issued: [], decide: 0, ownerRead: 1 })
    expect(w.f.registry.size()).toEqual(before)
    // Each link is the registry's handle for that Session's own generation, with a null title, and the viewed Session's too.
    const body = pageOf(answer)
    expect(w.f.registry.resolve(body.parent!.handle)).toMatchObject({ id: "ses_p", g: 0, state: "current" })
    expect(body.children.map(link => w.f.registry.resolve(link.handle)?.id)).toEqual(["ses_c1", "ses_c2"])
    const text = JSON.stringify(body)
    expect(text.match(/"title":/g)).toHaveLength(4)
    expect(text.match(/"title":null/g)).toHaveLength(4)
    for (const id of [S, "ses_p", "ses_c1", "ses_c2"]) expect(text).not.toContain(id)
    // A link opens that Session's own O3 page.
    expect(pageOf(await w.ask(w.first(body.parent!.handle, w.refusedOf("ses_p")))).facts).toHaveLength(1)
    // No transaction was open at any native await.
    expect(w.openAtAwait.every(open => !open)).toBe(true)
  } finally { w.close() }
})

test("tracking on: a candidate that is not X's parent or child, or whose record is unusable, gets no link and the others are unaffected", async () => {
  const w = openO3World()
  try {
    const { x, c1, c2, p } = kOnFamily(w)
    w.witnessed("ses_stranger", 130, 1, "ses_elsewhere")        // names another parent
    w.witnessed("ses_fork", 140, 1, S, true)                    // a fork naming X: a fork is never a family member
    w.witnessed("ses_failing", 150, 1, S)
    w.witnessed("ses_other", 160, 1, S)
    const late = w.witnessed("ses_late", 170, 1, S)             // an ordinary child, met after all of them
    w.witnessed("ses_moved", 180, 1, S)
    w.getFails.add("ses_failing")                               // its read fails: left out
    w.getAs.set("ses_other", "ses_stranger")                    // its read returns another Session's record: not it
    w.natives.set("ses_moved", { id: "ses_moved", parentID: S, created: 181, fork: false }) // its record names another creation time than the generation its rows are bound to
    const answer = await w.ask(w.first(x.handle, w.refusedOf(S)))
    expect(links(answer)).toEqual({ parent: p.handle, children: [c1.handle, c2.handle, late.handle] })
    // The parent's own record is a fork: no parent link (X's record is a fork), but the children are unaffected.
    const forked = await w.ask(w.first(x.handle, w.refusedOf(S, { fork: true })))
    expect(links(forked)).toEqual({ parent: null, children: [c1.handle, c2.handle, late.handle] })
  } finally { w.close() }
})

test("tracking on: a target whose only bound rows are another generation's, or that was seen only unbound, has no pin and no link (it is still read once)", async () => {
  const w = openO3World()
  try {
    const { x, c1 } = kOnFamily(w)
    // c3: a row bound to a generation that was never issued; c4: a row written with no binding (a T3 write or before the reader binding settled).
    w.session("ses_c3", 130, S); w.write("ses_c3", lifetime("ses_c3", "slug", 130), { id: "ses_c3", g: 4 })
    w.session("ses_c4", 140, S); w.f.issue("ses_c4", 140, lifetime("ses_c4", "slug", 140)); w.write("ses_c4", lifetime("ses_c4", "slug", 140), undefined)
    // c5: bound to g0, then replaced (g1 is current): g0's handle is superseded and no row is bound to g1.
    const c5 = w.witnessed("ses_c5", 150, 1, S)
    w.f.issue("ses_c5", 151, lifetime("ses_c5", "slug-b", 151))
    w.natives.set("ses_c5", { id: "ses_c5", parentID: S, created: 151, fork: false })
    expect(w.f.registry.current(c5.handle)).toBe(false)
    const answer = await w.ask(w.first(x.handle, w.refusedOf(S)))
    expect(links(answer).children).toEqual([c1.handle, w.f.handleOf(w.f.issue("ses_c2", 120, lifetime("ses_c2", "slug", 120)))])
    expect(w.calls.get.filter(id => id === "ses_c3" || id === "ses_c4" || id === "ses_c5")).toEqual(["ses_c3", "ses_c4", "ses_c5"])
  } finally { w.close() }
})

// ---- the pin: a target's handle is chosen before the first await and never again ----------------------------------------------------------------------

test("pin: a same-time generation that becomes current during the reads is never chosen, even with a row bound to it and an equal creation time", async () => {
  const w = openO3World()
  try {
    const { x, c1, c2, p } = kOnFamily(w)
    let handleOfAtFirstRead = -1
    w.hooks.get = id => {
      if (handleOfAtFirstRead < 0) handleOfAtFirstRead = w.calls.handleOf
      if (id !== "ses_c1") return
      // Another route admits c1 again with the same creation time and another slug: T4, a new current generation, with a witnessed row bound to it.
      const other = lifetime("ses_c1", "slug-other", 110)
      const issued = w.f.issue("ses_c1", 110, other)
      expect(issued).toMatchObject({ kind: "issued", transition: "T4", g: 1 })
      w.write("ses_c1", other, w.f.bindingOf("ses_c1", issued))
    }
    const answer = await w.ask(w.first(x.handle, w.refusedOf(S)))
    // c1's pinned g0 is superseded and the new generation g1 is never selected: no link to c1 at all. Everything else is unaffected.
    expect(links(answer)).toEqual({ parent: p.handle, children: [c2.handle] })
    expect(w.calls.handleOf, "handleOf is never called again after the first await").toBe(handleOfAtFirstRead)
    expect(c1.handle).not.toBe(w.f.handleOf(w.f.issue("ses_c1", 110, lifetime("ses_c1", "slug-other", 110))))
  } finally { w.close() }
})

test("pin: a target's pinned generation must still be current at the release, and a link whose generation was superseded meanwhile is dropped, never replaced; the page is unaffected", async () => {
  const w = openO3World()
  try {
    const { x, c1, c2, p } = kOnFamily(w)
    // The parent's lifetime is replaced between the reads and the release; the replacement even has a witnessed row of its own.
    let replaced = false
    w.hooks.get = id => {
      if (id !== "ses_c2" || replaced) return
      replaced = true
      const other = lifetime("ses_p", "slug-other", 91)
      w.write("ses_p", other, w.f.bindingOf("ses_p", w.f.issue("ses_p", 91, other)))
    }
    const body = pageOf(await w.ask(w.first(x.handle, w.refusedOf(S))))
    expect(body.parent).toBeNull()
    expect(body.children.map(link => link.handle)).toEqual([c1.handle, c2.handle])
    expect(body.facts).toHaveLength(3)
  } finally { w.close() }
})

test("supersession of X's own reference drops every link in both directions and keeps the rows; the handle is never re-resolved", async () => {
  const w = openO3World()
  try {
    const { x } = kOnFamily(w)
    // X is admitted again as a replacement while the family is being read (T4): H0 is superseded at the release.
    w.hooks.get = id => { if (id === "ses_c2") w.f.issue(S, 101, lifetime(S, "slug-b", 101)) }
    const answer = await w.ask(w.first(x.handle, w.refusedOf(S)))
    expect(links(answer)).toEqual({ parent: null, children: [] })
    expect(pageOf(answer).facts).toHaveLength(3)                  // the historical rows of G0 are still its own
    expect(pageOf(answer).session.handle).toBe(x.handle)
    // A request that arrives with H already superseded makes no family read at all: no link could be sent.
    const reads = w.calls.get.length
    w.hooks.get = undefined
    const late = await w.ask(w.first(x.handle, w.refusedOf(S)))
    expect(links(late)).toEqual({ parent: null, children: [] })
    expect(pageOf(late).facts).toHaveLength(3)
    expect(w.calls.get).toHaveLength(reads)
  } finally { w.close() }
})

// ---- contrary evidence after G was issued, at both ends --------------------------------------------------------------------------------------------------

test("contrary evidence at X's end: a peer's direct mark of another lifetime after G was issued withholds every link in both directions, and keeps X's historical rows", async () => {
  const w = openO3World()
  try {
    const { x } = kOnFamily(w)
    const control = await w.ask(w.first(x.handle, w.refusedOf(S)))
    expect(links(control).parent).not.toBeNull()
    expect(links(control).children).toHaveLength(2)
    // H stays current and X's record keeps the same creation time, yet X's ID was occupied by another lifetime after G was issued.
    contrary(w, S, 100)
    expect(w.f.registry.current(x.handle)).toBe(true)
    const answer = await w.ask(w.first(x.handle, w.refusedOf(S)))
    expect(links(answer)).toEqual({ parent: null, children: [] })
    expect(pageOf(answer).facts).toHaveLength(3)
  } finally { w.close() }
})

test("contrary evidence at a target's end: a peer's mark of another lifetime of the target after its generation was issued withholds that target's link only", async () => {
  const w = openO3World()
  try {
    const { x, c2, p } = kOnFamily(w)
    contrary(w, "ses_c1", 110)
    const answer = await w.ask(w.first(x.handle, w.refusedOf(S)))
    expect(links(answer)).toEqual({ parent: p.handle, children: [c2.handle] })
    contrary(w, "ses_p", 90)
    expect(links(await w.ask(w.first(x.handle, w.refusedOf(S))))).toEqual({ parent: null, children: [c2.handle] })
  } finally { w.close() }
})

test("a refused replacement of X gives no link in either direction: not to its parent and not to a new child that names it, and the unbound rows go", async () => {
  const w = openO3World()
  try {
    const { x } = kOnFamily(w)
    w.write(S, lifetime(S, "slug", 100), undefined)               // an unbound row of X
    const ok = pageOf(await w.ask(w.first(x.handle, w.refusedOf(S))))
    expect(ok.facts).toHaveLength(4)
    expect(ok.parent).not.toBeNull()
    // X's ID now names another lifetime (created 150): the record is a refused replacement of G0.
    const readsBefore = w.calls.get.length
    const replaced = pageOf(await w.ask(w.first(x.handle, w.refusedOf(S, { created: 150 }))))
    expect([replaced.parent, replaced.children]).toEqual([null, []])
    expect(replaced.facts).toHaveLength(3)                        // the bound rows only
    expect(w.calls.get).toHaveLength(readsBefore)                  // and no read was spent on links that could not be sent
    // No record at all (a positive absence, a transient failure or an incomplete read): no links either.
    expect(links(await w.ask(w.first(x.handle, null)))).toEqual({ parent: null, children: [] })
    expect(w.calls.get).toHaveLength(readsBefore)
  } finally { w.close() }
})

// ---- bounds ---------------------------------------------------------------------------------------------------------------------------------------

test("50 bound: at most FAMILY_READ_BOUND - 1 candidates are read (X's own read is the Timeline owner's), the parent first however late it was witnessed, and a link beyond the bound is omitted", async () => {
  const w = openO3World()
  try {
    const x = w.witnessed(S, 100, 1, "ses_p")
    const kids = Array.from({ length: 58 }, (_, i) => w.witnessed(`ses_k${String(i).padStart(2, "0")}`, 200 + i, 1, S))
    const p = w.witnessed("ses_p", 90, 1)                          // the 60th Session the witness knows: after 58 children
    expect(w.f.witness.sessions()).toHaveLength(60)
    const answer = await w.ask(w.first(x.handle, w.refusedOf(S)))
    expect(WITNESS_FAMILY_BOUND).toBe(50)
    expect(w.calls.get).toHaveLength(WITNESS_FAMILY_BOUND - 1)
    expect(w.calls.get[0]).toBe("ses_p")
    expect(w.calls.get.slice(1)).toEqual(kids.slice(0, 48).map(kid => kid.id))
    expect(links(answer)).toEqual({ parent: p.handle, children: kids.slice(0, 48).map(kid => kid.handle) })
    // A continuation and a retained fallback make no read at all.
    w.calls.get.length = 0
    await w.ask({ entry: "retained-fallback", handle: x.handle, refused: w.refusedOf(S) })
    expect(w.calls.get).toEqual([])
  } finally { w.close() }
})

test("zero targets: a Session nobody else witnessed makes no read and has no links; a tracking-off page with no admitted target reads in Store.ownerRead, never in decide", async () => {
  for (const tracking of [true, false]) {
    const w = openO3World({ tracking })
    try {
      const x = w.witnessed(S, 100, 2, "ses_p")
      const answer = w.askNow(w.first(x.handle, w.refusedOf(S)))      // no candidate: nothing is awaited, so `send` ran before `answer` returned
      expect(links(answer)).toEqual({ parent: null, children: [] })
      expect(w.calls).toMatchObject({ get: [], isLocal: [], snapshots: [], observe: 0, issued: [], decide: 0, ownerRead: 1 })
    } finally { w.close() }
  }
})

// ---- family links, tracking off: Option A (ARS-024 7.4, "Instances with K off") --------------------------------------------------------------------------

/** The same family with tracking off: every row unbound, every generation without a fingerprint. */
function kOffFamily(w: O3World) {
  const x = w.witnessed(S, 100, 3, "ses_p")
  const c1 = w.witnessed("ses_c1", 110, 1, S)
  const c2 = w.witnessed("ses_c2", 120, 1, S)
  const n = w.witnessed("ses_n", 130, 1, "ses_elsewhere")   // witnessed, but neither X's parent nor a child naming X
  const p = w.witnessed("ses_p", 90, 1)
  return { x, c1, c2, n, p }
}

test("tracking off: a link goes only to a target admitted freshly in this answer: observed before its read, path-checked and placed only if it is a genuine family target, issued once, with a row shown", async () => {
  const w = openO3World({ tracking: false })
  try {
    const { x, c1, c2, p } = kOffFamily(w)
    const answer = await w.ask(w.first(x.handle, w.refusedOf(S)))
    const body = pageOf(answer)
    expect(body.tracking).toBe(false)
    expect(body.facts.map(fact => fact.attribution)).toEqual([null, null, null])
    expect(body.parent!.handle).toBe(p.handle)                       // the handle this answer issued for the parent: its T2 returns the one the first admission issued
    expect(body.children.map(link => link.handle)).toEqual([c1.handle, c2.handle])
    // One observation immediately before every candidate's own read, including the one that is not family.
    expect(w.order.filter(step => step === "observe" || step === "get")).toEqual(["observe", "get", "observe", "get", "observe", "get", "observe", "get"])
    expect(w.calls.get).toEqual(["ses_p", "ses_c1", "ses_c2", "ses_n"])
    // Only genuine family targets are path-checked and placed, in one placement-only snapshot, after every native read of them.
    expect(w.calls.isLocal).toEqual(["ses_p", "ses_c1", "ses_c2"])
    expect(w.calls.snapshots).toEqual([["ses_p", "ses_c1", "ses_c2"]])
    // ONE issuance over exactly those targets, inside the one Store snapshot that also classified the rows; no second owned read.
    expect(w.calls.issued).toEqual([["ses_p", "ses_c1", "ses_c2"]])
    expect(w.calls.issuedInTransaction).toEqual([true])
    expect(w.calls).toMatchObject({ decide: 1, ownerRead: 0, handleOf: 0 })
    expect(w.openAtAwait.every(open => !open)).toBe(true)
  } finally { w.close() }
})

test("tracking off: a moved or unplaced target gets no link and the others are unaffected; an unavailable placement gives no link and still serves the rows", async () => {
  const w = openO3World({ tracking: false })
  try {
    const { x, c1, c2, p } = kOffFamily(w)
    w.hidden.add("ses_p")                      // the parent moved out of scope: the owner's path check refuses it
    w.unplaced.add("ses_c1")                   // the child is not admitted by placement
    const answer = await w.ask(w.first(x.handle, w.refusedOf(S)))
    expect(links(answer)).toEqual({ parent: null, children: [c2.handle] })
    expect(w.calls.snapshots).toEqual([["ses_c1", "ses_c2"]])         // the moved parent was never placed
    w.hidden.clear(); w.unplaced.clear()
    w.setPlacementDown(true)
    const down = await w.ask(w.first(x.handle, w.refusedOf(S)))
    expect(links(down)).toEqual({ parent: null, children: [] })
    expect(pageOf(down).facts).toHaveLength(3)
    expect(w.calls).toMatchObject({ decide: 1 })                       // only the first answer had an admitted target
    void c1; void p
  } finally { w.close() }
})

test("tracking off: a stale or failed target read gives no link, and an issuance that fails never fails the page", async () => {
  const w = openO3World({ tracking: false })
  try {
    const { x, c1, c2, p } = kOffFamily(w)
    // c1 is admitted by another route between this answer's observation and its release: this answer's read of c1 began before that generation was created (T6).
    w.hooks.get = id => { if (id === "ses_c1") w.f.issue("ses_c1", 110, null) }
    // Its generation 0 already exists, so a T2 does not make the read stale: first make a replacement visible to it.
    w.natives.set("ses_c1", { id: "ses_c1", parentID: S, created: 111, fork: false })
    const stale = await w.ask(w.first(x.handle, w.refusedOf(S)))
    expect(links(stale).children).toEqual([c2.handle])
    expect(links(stale).parent).toBe(p.handle)
    w.hooks.get = undefined
    // A failed read of one target leaves it out.
    w.natives.set("ses_c1", { id: "ses_c1", parentID: S, created: 110, fork: false })
    w.getFails.add("ses_c2")
    expect(links(await w.ask(w.first(x.handle, w.refusedOf(S)))).children).toEqual([c1.handle])
    w.getFails.clear()
    // The issuance throws: no link, and the page itself is still served.
    w.hooks.issue = () => { throw new Error("injected /home/secret ses_leak") }
    const failed = await w.ask(w.first(x.handle, w.refusedOf(S)))
    expect(links(failed)).toEqual({ parent: null, children: [] })
    expect(pageOf(failed).facts).toHaveLength(3)
    expect(JSON.stringify(failed)).not.toContain("secret")
  } finally { w.close() }
})

test("tracking off: a target with no row shown under its issued reference has no link, and a refused replacement of X is unavailable with no read at all", async () => {
  const w = openO3World({ tracking: false })
  try {
    const { x, c1 } = kOffFamily(w)
    // c3's rows all lie below its replacement's lower bound (g1 opened after them): admitted and issued, but nothing of it is shown.
    w.witnessed("ses_c3", 140, 1, S)
    w.f.issue("ses_c3", 141, null)
    w.natives.set("ses_c3", { id: "ses_c3", parentID: S, created: 141, fork: false })
    const answer = await w.ask(w.first(x.handle, w.refusedOf(S)))
    expect(links(answer).children).toContain(c1.handle)
    expect(links(answer).children).toHaveLength(2)                    // c1 and c2, not c3
    // With K off every row is unbound, so a refused replacement leaves no row: unavailable, and nothing is read for links that could not be sent.
    const reads = w.calls.get.length
    expect(await w.ask(w.first(x.handle, w.refusedOf(S, { created: 150 })))).toEqual({ status: "unavailable" })
    expect(w.calls.get).toHaveLength(reads)
  } finally { w.close() }
})

// ---- one synchronous block through send -----------------------------------------------------------------------------------------------------------------

for (const tracking of [true, false]) {
  test(`the final guards, the serialization point and send are one synchronous block (tracking ${tracking ? "on" : "off"}): no Promise resolution lies between the last guard and send`, async () => {
    const w = openO3World({ tracking })
    try {
      const x = tracking ? kOnFamily(w).x : kOffFamily(w).x
      const steps: string[] = []
      // Every guard schedules a microtask. If anything awaited between the last guard and `send`, that microtask would run first.
      w.hooks.current = () => { steps.push("guard"); queueMicrotask(() => steps.push("microtask")) }
      const sent: WitnessAnswer[] = []
      await w.access.answer(w.first(x.handle, w.refusedOf(S)), answer => { steps.push("send"); sent.push(answer) })
      await Promise.resolve()
      expect(sent).toHaveLength(1)
      expect(links(sent[0]!).parent).not.toBeNull()
      const last = steps.lastIndexOf("guard")
      expect(last).toBeGreaterThan(-1)
      expect(steps.indexOf("send")).toBeGreaterThan(last)
      // Every microtask scheduled by the guards of the final block runs after `send`.
      expect(steps.slice(steps.lastIndexOf("send"))).toEqual(["send", ...Array(steps.length - steps.lastIndexOf("send") - 1).fill("microtask")])
      expect(steps.slice(steps.indexOf("send") - 1, steps.indexOf("send") + 1).includes("microtask")).toBe(false)
    } finally { w.close() }
  })
}

test("an error thrown by send is the route's: it is not answered again, and the module never starts a second handover", async () => {
  const w = openO3World()
  try {
    const x = w.witnessed(S, 100, 1)
    let calls = 0
    await expect(w.access.answer(w.first(x.handle, w.refusedOf(S)), () => { calls++; throw new Error("send failed") })).rejects.toThrow("send failed")
    expect(calls).toBe(1)
  } finally { w.close() }
})

// ---- the owner lifetime (ARS-024 I3) ------------------------------------------------------------------------------------------------------------------

test("a witness belongs to one owner lifetime: another registry (another signal) over the same witness is refused, so no binding is ever reused across an abort or a restart", async () => {
  const w = openO3World()
  try {
    const x = w.witnessed(S, 100, 1)
    // The same owner lifetime (the same signal, here behind a wrapper) may build another access over the witness.
    const wrapped = { ...w.f.registry, signal: w.f.registry.signal, live: () => w.f.registry.live(), observe: () => w.f.registry.observe(), issueAnswer: (input: never) => w.f.registry.issueAnswer(input),
      handleOf: (b: never) => w.f.registry.handleOf(b), resolve: (h: unknown) => w.f.registry.resolve(h), current: (h: string) => w.f.registry.current(h), size: () => w.f.registry.size() }
    expect(() => w.make({ registry: wrapped })).not.toThrow()
    // Another lifetime: its own signal and a registry whose `g` starts at 0 again. The identical `{ id, g }` would name another lifetime there.
    const restarted = createSessionRegistry({ signal: new AbortController().signal, ledgerBoundary: () => w.f.boundary() })
    expect(() => w.make({ registry: restarted })).toThrow("another owner lifetime")
    // After the abort of the first lifetime nothing can take its witness over either.
    w.f.abort.abort()
    expect(() => w.make({ registry: restarted })).toThrow("another owner lifetime")
    expect(w.access.holds(x.handle, "0".repeat(64))).toBe(false)
  } finally { w.close() }
})

test("an owner whose lifetime ends during the family reads abandons the answer: unavailable, nothing is issued after the abort, no token is stored", async () => {
  for (const tracking of [true, false]) {
    const w = openO3World({ tracking })
    try {
      const x = tracking ? kOnFamily(w).x : kOffFamily(w).x
      w.hooks.get = id => { if (id === "ses_c1") w.f.abort.abort() }
      expect(await w.ask(w.first(x.handle, w.refusedOf(S)))).toEqual({ status: "unavailable" })
      expect(w.calls.issued).toEqual([])
      expect(w.calls.decide + w.calls.ownerRead).toBe(0)
    } finally { w.close() }
  }
})

// ---- the target's whole committed witness (ADR-005 B1) and the final guard after the selection -------------------------------------------------------------

/** Each way a committed ledger row of a Session can stop being what the witness admitted. */
const TAMPER: Array<[string, (id: string) => string]> = [
  ["bytes", id => `UPDATE ledger SET data=replace(data,'WITNESSED-TEXT-SECRET','WITNESSED-TEXT-SECREt') WHERE id='${id}'`],
  ["Session", id => `UPDATE ledger SET session_id='ses_elsewhere' WHERE id='${id}'`],
  ["kind", id => `UPDATE ledger SET kind='concern' WHERE id='${id}'`],
  ["removed", id => `DELETE FROM ledger WHERE id='${id}'`],
  ["restricted", id => `INSERT INTO ledger_semantic_classification(seq,id,action_id,session_id) SELECT seq,id,action_id,session_id FROM ledger WHERE id='${id}'`],
]

for (const tracking of [true, false]) {
  test(`a target whose committed witness no longer verifies gets no link, in both directions and whichever row changed; X's rows and the other links are unaffected (tracking ${tracking ? "on" : "off"})`, async () => {
    for (const [name, tamper] of TAMPER) {
      for (const victim of ["ses_p", "ses_c1"]) {
        const w = openO3World({ tracking })
        try {
          const { x, c1, c2, p } = tracking ? kOnFamily(w) : kOffFamily(w)
          const row = w.f.witness.admittedRows(victim)[0]!
          w.f.db.exec(tamper(row.id))
          const answer = await w.ask(w.first(x.handle, w.refusedOf(S)))
          const label = `${name} of ${victim}`
          expect(links(answer), label).toEqual({ parent: victim === "ses_p" ? null : p.handle, children: victim === "ses_c1" ? [c2.handle] : [c1.handle, c2.handle] })
          expect(pageOf(answer).facts, label).toHaveLength(3)       // X's own rows are served
        } finally { w.close() }
      }
    }
  })
}

test("the whole target witness is verified, not only the rows its link would show: a changed row of another generation of the target still withholds the link", async () => {
  const w = openO3World()
  try {
    const { x, c1, c2, p } = kOnFamily(w)
    // A row of c1 bound to a generation that was never issued: excluded under the pinned generation, but part of c1's committed witness.
    const stray = w.write("ses_c1", lifetime("ses_c1", "slug", 110), { id: "ses_c1", g: 7 })
    expect(links(await w.ask(w.first(x.handle, w.refusedOf(S)))).children).toEqual([c1.handle, c2.handle])
    w.f.db.exec(TAMPER[0]![1](stray.id))
    expect(links(await w.ask(w.first(x.handle, w.refusedOf(S))))).toEqual({ parent: p.handle, children: [c2.handle] })
  } finally { w.close() }
})

for (const tracking of [true, false]) {
  test(`final guard after the selection (tracking ${tracking ? "on" : "off"}): a link superseded after the owned read is dropped, never replaced, in both directions; the page and the other links stay`, async () => {
    const w = openO3World({ tracking })
    try {
      const { x, c1, c2, p } = tracking ? kOnFamily(w) : kOffFamily(w)
      // A peer supersedes one handle between the selection and the release: the guard of the release must be the one that drops it.
      for (const [dropped, expected] of [[p.handle, { parent: null, children: [c1.handle, c2.handle] }], [c1.handle, { parent: p.handle, children: [c2.handle] }]] as Array<[string, { parent: string | null; children: string[] }]>) {
        w.gone.clear()
        w.hooks.afterRead = () => { w.gone.add(dropped) }
        const answer = await w.ask(w.first(x.handle, w.refusedOf(S)))
        expect(links(answer)).toEqual(expected)
        expect(pageOf(answer).facts).toHaveLength(3)
        // The same selection without the supersession links both: the drop is the release's, not the selection's.
        w.hooks.afterRead = undefined; w.gone.clear()
        expect(links(await w.ask(w.first(x.handle, w.refusedOf(S)))).parent).toBe(p.handle)
      }
      // H itself superseded after the selection: every link goes, the rows stay, and H is the answer's own session handle.
      w.hooks.afterRead = () => { w.gone.add(x.handle) }
      const answer = await w.ask(w.first(x.handle, w.refusedOf(S)))
      expect(links(answer)).toEqual({ parent: null, children: [] })
      expect(pageOf(answer).facts).toHaveLength(3)
      expect(pageOf(answer).session.handle).toBe(x.handle)
    } finally { w.close() }
  })
}

// ---- A handle that was only ever issued for a Session listed from another directory (ARD-022 decision 5) -------------------------------------------

test("a never-local handle is never an O3 answer on any entry: unavailable, decided from the resolved reference before any read; a local one still is", async () => {
  const w = openO3World()
  try {
    const { f } = w
    const A = lifetime(S, "slug-a", 100)
    const local = bind(f, S, 100, A)
    w.write(S, A, local.binding)
    const page = pageOf(await w.ask(w.first(local.handle, ref(100))))
    expect(page.facts.length).toBeGreaterThan(0) // the control: the same rows are served under a local handle
    // A handle of another Session's generation that a rail issued only for an `eligible-elsewhere` listing: never local.
    w.session("ses_away", 300, null, false)
    const outcome = f.registry.issueScopedAnswer({ reads: [{ id: "ses_away", created: 300, cur: null, lookup: "absent", observation: f.registry.observe(), scope: "eligible-elsewhere" }],
      hPost: f.boundary(), marksSince: () => { throw new Error("fixture: no mark probe expected") } })
    const issued = outcome.kind === "issued" ? outcome.byId.get("ses_away") : undefined
    if (issued?.kind !== "issued") throw new Error("fixture: not issued")
    const away = issued.handle
    expect(f.registry.resolve(away)).toMatchObject({ id: "ses_away", local: false })
    w.write("ses_away", null, undefined)
    const before = { get: w.calls.get.length, isLocal: w.calls.isLocal.length, snapshots: w.calls.snapshots.length, decide: w.calls.decide, ownerRead: w.calls.ownerRead, observe: w.calls.observe }
    for (const request of [w.first(away, ref(300)), { entry: "retained-fallback", handle: away, refused: ref(300) }, { entry: "continuation", handle: away, continuation: "x".repeat(8), refused: ref(300) }] as const)
      expect(await w.ask(request), request.entry).toEqual({ status: "unavailable" })
    expect({ get: w.calls.get.length, isLocal: w.calls.isLocal.length, snapshots: w.calls.snapshots.length, decide: w.calls.decide, ownerRead: w.calls.ownerRead, observe: w.calls.observe }).toEqual(before)
  } finally { w.close() }
})
