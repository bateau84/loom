import { expect, setSystemTime, test } from "bun:test"
import { createWitnessAccess, type WitnessAnswer, type WitnessFamilyReads, type WitnessPage } from "../src/session-witness-access.js"
import type { WitnessBinding } from "../src/session-window.js"
import type { SessionRegistry } from "../src/session-registry.js"
import { actor, authorOf, finishData, lifetime, openWorld, startData, type World } from "./helpers/reference-world.js"

// O3, owner side (ARS-024 section 7.2, ARS-025 section 4.2 at c48e37a): the witnessed rows of a Session served under the ISSUED REFERENCE a
// handle names. Real Store, real witness (bound writes with their `{ id, g }`), real registry and real `session-window` over a disposable
// SQLite file. The route's decision that the Session is not admitted is the caller's; these cases call the module that builds the body.

const S = "ses_s"
const claim = { kind: "claim", statement: "WITNESSED-TEXT-SECRET" } as const
/** A witnessed claim of `session`: the write the owner makes in the host event, bound to the generation its author's `issue` returned. */
const write = (f: World, session: string, who: ReturnType<typeof lifetime> | null, binding: WitnessBinding | null | undefined) =>
  f.witness.bound(session, () => f.store.record(actor(session), undefined, claim, who === null ? undefined : { author: authorOf(who), provenance: "explicit" }), binding)
const access = (f: World, options: { tracking?: boolean; registry?: SessionRegistry } = {}) =>
  createWitnessAccess({ db: f.connection, store: f.store, registry: options.registry ?? f.registry, witness: f.witness, tracking: () => options.tracking ?? true })
const page = (answer: WitnessAnswer): WitnessPage => {
  if (answer.status !== "page") throw new Error("not a page: " + answer.status)
  return answer.body
}
const rows = (answer: WitnessAnswer) => page(answer).facts.map(fact => `${fact.kind}:${fact.attribution}`)
const bind = (f: World, id: string, created: number, who: ReturnType<typeof lifetime> | null) => {
  const issued = f.issue(id, created, who)
  return { handle: f.handleOf(issued), binding: f.bindingOf(id, issued) }
}

test("each reference shows only its own lifetime's witnessed rows: bound to it and inside its window; a binding never moves a row inside", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100), B = lifetime(S, "slug-b", 200)
    const first = bind(f, S, 100, A)
    write(f, S, A, first.binding)                   // seq 1: bound to g0
    write(f, S, A, undefined)                       // seq 2: written without a binding (a legacy or T3 write): unbound
    write(f, S, A, { id: S, g: 1 })                 // seq 3: inside G0's window, but bound to another generation (a bug of the caller)
    const second = bind(f, S, 200, B)
    expect(second.binding).toEqual({ id: S, g: 1 })
    write(f, S, B, second.binding)                  // seq 4: the replacement's, bound to g1
    expect(f.witness.admittedRows(S).map(row => [row.seq, row.binding])).toEqual([[1, { id: S, g: 0 }], [2, null], [3, { id: S, g: 1 }], [4, { id: S, g: 1 }]])

    const o3 = access(f)
    // G0: the bound row is best-effort, the unbound row is qualified (G0's fingerprint is known), the mis-bound row is excluded.
    expect(rows(o3.page({ entry: "first", handle: first.handle, family: null }))).toEqual(["claim:best-effort", "claim:provisional"])
    // G1: only the row after A's last mark is inside. Row 3 is bound to g1 too, but lies below the window: a binding never moves a row inside.
    expect(rows(o3.page({ entry: "first", handle: second.handle, family: null }))).toEqual(["claim:best-effort"])
  } finally { f.close() }
})

test("with tracking off the attribution is null for every row, and exclusion by binding and window still applies", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100), B = lifetime(S, "slug-b", 200)
    const first = bind(f, S, 100, A)
    write(f, S, A, first.binding); write(f, S, A, { id: S, g: 1 })
    bind(f, S, 200, B)
    const body = page(access(f, { tracking: false }).page({ entry: "first", handle: first.handle, family: null }))
    expect(body.tracking).toBe(false)
    expect(body.facts.map(fact => fact.attribution)).toEqual([null])
    expect(page(access(f, { tracking: true }).page({ entry: "first", handle: first.handle, family: null })).tracking).toBe(true)
  } finally { f.close() }
})

test("with no fingerprint (K off) a row bound to the generation is qualified and an unbound row is excluded (owner rulings F4 and V17b)", () => {
  const f = openWorld({ schema: false })
  try {
    const first = bind(f, S, 100, null)
    write(f, S, null, first.binding)   // bound to g0: qualified, with or without its own mark
    write(f, S, null, undefined)       // unbound: an unbound capture cannot inherit G by ID
    expect(rows(access(f).page({ entry: "first", handle: first.handle, family: null }))).toEqual(["claim:provisional"])
  } finally { f.close() }
})

test("a witnessed finish takes its START's binding and place, never the binding of the write that committed it (a delayed finish cannot acquire a replacement's tag)", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100), B = lifetime(S, "slug-b", 200)
    const first = bind(f, S, 100, A)
    f.witness.bound(S, () => f.store.startObservation(actor(S), startData("c1"), { author: authorOf(A) }), first.binding)
    const second = bind(f, S, 200, B)
    // The finish of A's start commits after the replacement was observed, in a write bound to the REPLACEMENT's generation.
    const finished = f.witness.bound(S, () => f.store.finishObservation(actor(S), finishData("c1"), true, true, { copy: true })!, second.binding)
    expect(finished.data.start_id).toBeDefined()
    const o3 = access(f)
    expect(rows(o3.page({ entry: "first", handle: first.handle, family: null }))).toEqual(["tool-started:best-effort", "tool-finished:best-effort"])
    // Under G1 neither is shown: the start is A's, and the finish follows it (its own binding and position would have put it inside).
    expect(o3.page({ entry: "first", handle: second.handle, family: null })).toEqual({ status: "unavailable" })
  } finally { f.close() }
})

test("a finish whose start this instance never witnessed is unbound: it keeps its start's place and is only ever qualified", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100)
    f.store.startObservation(actor(S), startData("c1"), { author: authorOf(A) }) // before this instance witnessed anything
    const first = bind(f, S, 100, A)
    f.witness.bound(S, () => f.store.finishObservation(actor(S), finishData("c1"), true, true, { copy: true })!, first.binding)
    expect(rows(access(f).page({ entry: "first", handle: first.handle, family: null }))).toEqual(["tool-finished:provisional"])
  } finally { f.close() }
})

test("witness-only family links: parent and children are eligible journals with their own handles and null titles, on a first page only", () => {
  const f = openWorld()
  try {
    const P = "ses_parent", C1 = "ses_child1", C2 = "ses_child2", NONE = "ses_nowitness", EXCLUDED = "ses_excluded"
    const lives = Object.fromEntries([S, P, C1, C2, NONE, EXCLUDED].map(id => [id, lifetime(id, "slug", 100)])) as Record<string, ReturnType<typeof lifetime>>
    const own = bind(f, S, 100, lives[S]!)
    write(f, S, lives[S]!, own.binding)
    for (const id of [P, C1, C2]) write(f, id, lives[id]!, bind(f, id, 100, lives[id]!).binding)
    // A target whose only row is bound to ANOTHER generation shows nothing under its own reference, so its link would lead nowhere: omitted.
    write(f, EXCLUDED, lives[EXCLUDED]!, { id: EXCLUDED, g: 7 })
    const family: WitnessFamilyReads = {
      parent: f.read(P, 100, lives[P]!), children: [f.read(C1, 100, lives[C1]!), f.read(NONE, 100, lives[NONE]!), f.read(EXCLUDED, 100, lives[EXCLUDED]!), f.read(C2, 100, lives[C2]!)], hPost: f.boundary() }
    const o3 = access(f)
    const body = page(o3.page({ entry: "first", handle: own.handle, family }))
    expect(body.session).toEqual({ handle: own.handle, title: null })
    expect(Object.keys(body)).toEqual(["session", "scope", "tracking", "parent", "children", "facts", "continuation"])
    expect(body.scope).toBe("this-instance")
    expect(Object.keys(body.parent!)).toEqual(["handle", "title"])
    // Each link is the registry's handle for that Session's own generation, and following it gives that Session's own O3 page.
    expect(f.registry.resolve(body.parent!.handle)).toMatchObject({ id: P, g: 0, state: "current" })
    expect(body.children.map(link => f.registry.resolve(link.handle)?.id)).toEqual([C1, C2])
    for (const link of [body.parent!, ...body.children]) expect(page(o3.page({ entry: "first", handle: link.handle, family: null })).facts).toHaveLength(1)
    // Titles are null everywhere: the viewed Session, the parent and both children.
    const text = JSON.stringify(body)
    expect(text.match(/"title":/g)).toHaveLength(4)
    expect(text.match(/"title":null/g)).toHaveLength(4)
    // The two Sessions without a link were issued a generation by the answer, but their handles never left the module.
    for (const hidden of [NONE, EXCLUDED]) expect(text).not.toContain(f.handleOf(f.issue(hidden, 100, lives[hidden]!)))
  } finally { f.close() }
})

test("a link whose generation is no longer current at the release is dropped, never replaced; the page itself is unaffected", () => {
  const f = openWorld()
  try {
    const P = "ses_parent", C = "ses_child"
    const lp = lifetime(P, "slug", 100), lc = lifetime(C, "slug", 101), ls = lifetime(S, "slug", 99)
    const own = bind(f, S, 99, ls)
    write(f, S, ls, own.binding)
    write(f, P, lp, bind(f, P, 100, lp).binding); write(f, C, lc, bind(f, C, 101, lc).binding)
    const family: WitnessFamilyReads = { parent: f.read(P, 100, lp), children: [f.read(C, 101, lc)], hPost: f.boundary() }
    const parentHandle = f.handleOf(f.issue(P, 100, lp))
    // The release-time supersession of one link cannot be interleaved inside one synchronous call, so the registry's `current` is told it happened.
    const superseded: SessionRegistry = { ...f.registry, signal: f.registry.signal, live: () => f.registry.live(), observe: () => f.registry.observe(), issueAnswer: input => f.registry.issueAnswer(input),
      resolve: handle => f.registry.resolve(handle), size: () => f.registry.size(), current: handle => handle !== parentHandle && f.registry.current(handle) }
    const body = page(access(f, { registry: superseded }).page({ entry: "first", handle: own.handle, family }))
    expect(body.parent).toBeNull()
    expect(body.children).toHaveLength(1)
    expect(body.facts).toHaveLength(1)
  } finally { f.close() }
})

test("later pages and a fresh fallback carry no family; a continuation belongs to its handle and a revised range is `changed`", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100), P = "ses_parent", lp = lifetime(P, "slug", 100)
    const own = bind(f, S, 100, A)
    for (let n = 1; n <= 55; n++) { setSystemTime(new Date(Date.UTC(2026, 11, 18, 10, 0, n))); write(f, S, A, own.binding) }
    setSystemTime()
    write(f, P, lp, bind(f, P, 100, lp).binding)
    const family: WitnessFamilyReads = { parent: f.read(P, 100, lp), children: [], hPost: f.boundary() }
    const o3 = access(f)
    const first = page(o3.page({ entry: "first", handle: own.handle, family }))
    expect(first.facts).toHaveLength(50)
    expect(first.parent).not.toBeNull()
    expect(first.continuation).toMatch(/^[0-9a-f]{64}$/)
    // A later page: even if a family is supplied again (with fresh reads: an observation is used once), it has none.
    const again: WitnessFamilyReads = { parent: f.read(P, 100, lp), children: [], hPost: f.boundary() }
    const second = page(o3.page({ entry: "continuation", handle: own.handle, continuation: first.continuation!, family: again } as never))
    expect(second.facts).toHaveLength(5)
    expect(second.parent).toBeNull()
    expect(second.children).toEqual([])
    expect(second.continuation).toBeNull()
    // An unknown, malformed or non-string token is unavailable.
    for (const token of ["0".repeat(64), "nope", 7, null, { token: first.continuation }]) expect(o3.page({ entry: "continuation", handle: own.handle, continuation: token })).toEqual({ status: "unavailable" })
    // A row committed into the range the continuation already read revises it: the answer is `changed`, never a spliced page.
    setSystemTime(new Date(Date.UTC(2026, 11, 18, 10, 0, 3, 500)))
    write(f, S, A, own.binding)
    setSystemTime()
    expect(o3.page({ entry: "continuation", handle: own.handle, continuation: first.continuation! })).toEqual({ status: "changed" })
    expect(page(o3.page({ entry: "first", handle: own.handle, family: null })).facts).toHaveLength(50)
  } finally { f.close() }
})

test("a continuation of one Session's handle is refused for another Session's handle", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100), T = "ses_t", lt = lifetime(T, "slug", 100)
    const own = bind(f, S, 100, A), theirs = bind(f, T, 100, lt)
    for (let n = 1; n <= 55; n++) { setSystemTime(new Date(Date.UTC(2026, 11, 18, 11, 0, n))); write(f, S, A, own.binding); write(f, T, lt, theirs.binding) }
    setSystemTime()
    const o3 = access(f)
    const mine = page(o3.page({ entry: "first", handle: own.handle, family: null })).continuation!
    expect(o3.page({ entry: "continuation", handle: theirs.handle, continuation: mine })).toEqual({ status: "unavailable" })
    expect(page(o3.page({ entry: "continuation", handle: own.handle, continuation: mine })).facts).toHaveLength(5)
  } finally { f.close() }
})

test("the body is the closed ARS-025 shape and carries nothing private: no native ID, seq, record ID, digest, fingerprint, text or count", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100)
    const own = bind(f, S, 100, A)
    const record = write(f, S, A, own.binding)
    const body = page(access(f).page({ entry: "first", handle: own.handle, family: null }))
    expect(Object.keys(body.facts[0]!)).toEqual(["kind", "recorded_at", "agent", "attribution"])
    expect(body.facts[0]).toEqual({ kind: "claim", recorded_at: record.created_at, agent: "fixture-engineer", attribution: "best-effort" })
    const text = JSON.stringify(body)
    for (const secret of [S, record.id, "WITNESSED-TEXT-SECRET", Buffer.from(A.fp).toString("hex"), Buffer.from(A.keyId).toString("hex"), "seq", "status"]) expect(text).not.toContain(secret)
  } finally { f.close() }
})

test("unavailable: unknown handles, a reference that shows no row, a disposed or invalid witness, and an ended owner lifetime", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100)
    const o3 = access(f)
    for (const bad of [undefined, null, 5, "", "0".repeat(64), { handle: "x" }]) expect(o3.page({ entry: "first", handle: bad, family: null })).toEqual({ status: "unavailable" })
    // A Session this instance never witnessed: the journal rule gives the unavailable answer, not an empty O3 body.
    const quiet = bind(f, "ses_quiet", 100, lifetime("ses_quiet", "slug", 100))
    expect(o3.page({ entry: "first", handle: quiet.handle, family: null })).toEqual({ status: "unavailable" })
    // Rows exist, but none is the reference's: G0 shows nothing once its only row is bound to another generation.
    const first = bind(f, S, 100, A)
    write(f, S, A, { id: S, g: 5 })
    expect(o3.page({ entry: "first", handle: first.handle, family: null })).toEqual({ status: "unavailable" })
    // A binding for another Session is refused by the witness and the row is unbound.
    write(f, S, A, { id: "someone-else", g: 0 })
    expect(f.witness.admittedRows(S).map(row => row.binding)).toEqual([{ id: S, g: 5 }, null])
    f.witness.dispose()
    expect(o3.page({ entry: "first", handle: first.handle, family: null })).toEqual({ status: "unavailable" })
    f.abort.abort()
    expect(o3.page({ entry: "first", handle: first.handle, family: null })).toEqual({ status: "unavailable" })
  } finally { f.close() }
})

test("`bound` without a binding is the legacy write: rows are admitted unbound and the witness reads exactly as before", () => {
  const f = openWorld({ schema: false })
  try {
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
  } finally { f.close() }
})

/** Session S, lifetime A (g0) then B (g1): A's witnessed row `a1`, B's `b1`. Under g1's reference only `b1` is shown; `a1` is EXCLUDED (g0's, below g1's window). */
function twoLifetimes() {
  const f = openWorld()
  const A = lifetime(S, "slug-a", 100), B = lifetime(S, "slug-b", 200)
  const first = bind(f, S, 100, A)
  const a1 = write(f, S, A, first.binding)
  const second = bind(f, S, 200, B)
  const b1 = write(f, S, B, second.binding)
  return { f, first, second, a1, b1 }
}
const PAGE = (handle: string) => ({ entry: "first", handle, family: null }) as const

test("an excluded witness row that was altered, moved, removed or restricted still makes the page unavailable: the whole witness is verified before any row is filtered", () => {
  const cases: Array<[string, (id: string) => string]> = [
    ["bytes", id => `UPDATE ledger SET data=replace(data,'WITNESSED-TEXT-SECRET','WITNESSED-TEXT-SECREt') WHERE id='${id}'`],
    ["Session", id => `UPDATE ledger SET session_id='ses_elsewhere' WHERE id='${id}'`],
    ["kind", id => `UPDATE ledger SET kind='concern' WHERE id='${id}'`],
    ["removed", id => `DELETE FROM ledger WHERE id='${id}'`],
    ["restricted", id => `INSERT INTO ledger_semantic_classification(seq,id,action_id,session_id) SELECT seq,id,action_id,session_id FROM ledger WHERE id='${id}'`],
  ]
  for (const [name, tamper] of cases) {
    const w = twoLifetimes()
    try {
      const o3 = access(w.f)
      // Without the change the replacement's page is available and shows only b1 (a1 is not sent).
      expect(rows(o3.page(PAGE(w.second.handle))), name).toEqual(["claim:best-effort"])
      w.f.db.exec(tamper(w.a1.id))
      // a1 is still not shown under g1, but it is part of the Session's witness, so the Session is unavailable under EVERY reference.
      expect(o3.page(PAGE(w.second.handle)), name).toEqual({ status: "unavailable" })
      expect(o3.page(PAGE(w.first.handle)), name).toEqual({ status: "unavailable" })
    } finally { w.f.close() }
  }
})

test("one Store snapshot for the whole O3 page: a peer altering an excluded row at ANY read point of the page cannot tear it", () => {
  const probe = twoLifetimes()
  let reads = 0, expected = ""
  try {
    const watched = probe.f.watch(() => access(probe.f).page(PAGE(probe.second.handle)))
    reads = watched.statements.length
    expected = JSON.stringify(rows(watched.value))
    expect(rows(watched.value)).toEqual(["claim:best-effort"])
    probe.f.peer().db.exec(`UPDATE ledger SET data=replace(data,'WITNESSED-TEXT-SECRET','WITNESSED-TEXT-SECREt') WHERE id='${probe.a1.id}'`)
    expect(access(probe.f).page(PAGE(probe.second.handle))).toEqual({ status: "unavailable" }) // The peer's commit is real, and a fresh answer sees it.
  } finally { probe.f.close() }
  expect(reads).toBeGreaterThan(5)
  for (let k = 1; k <= reads; k++) {
    const w = twoLifetimes()
    try {
      let wrote = false
      w.f.afterStatement(k, () => { wrote = true; w.f.peer().db.exec(`UPDATE ledger SET data=replace(data,'WITNESSED-TEXT-SECRET','WITNESSED-TEXT-SECREt') WHERE id='${w.a1.id}'`) })
      const answer = access(w.f).page(PAGE(w.second.handle))
      expect(answer.status, `peer after read ${k}`).toBe("page")
      expect(JSON.stringify(rows(answer)), `peer after read ${k}`).toBe(expected)
      expect(wrote, `the peer committed after read ${k}`).toBe(true)
    } finally { w.f.close() }
  }
})

test("every Store read of an O3 page runs inside one owner snapshot, and the answer is a plain synchronous value", () => {
  const w = twoLifetimes()
  try {
    const { value, statements } = w.f.watch(() => access(w.f).page(PAGE(w.second.handle)))
    expect(typeof (value as { then?: unknown }).then).toBe("undefined")
    const stored = statements.filter(statement => /FROM session_lifetime_mark|FROM ledger/.test(statement.sql))
    expect(stored.length).toBeGreaterThan(2)
    expect(stored.filter(statement => !statement.inTransaction).map(statement => statement.sql)).toEqual([])
    expect(w.f.connection.inTransaction).toBe(false)
  } finally { w.f.close() }
})

/** The viewed Session S with 55 rows, and a witnessed parent and two children; `reads` gives FRESH reads (an observation is used once per answer). */
function familyWorld() {
  const f = openWorld()
  const P = "ses_parent", C1 = "ses_child1", C2 = "ses_child2"
  const lives = Object.fromEntries([S, P, C1, C2].map(id => [id, lifetime(id, "slug", 100)])) as Record<string, ReturnType<typeof lifetime>>
  const own = bind(f, S, 100, lives[S]!)
  for (let n = 1; n <= 55; n++) { setSystemTime(new Date(Date.UTC(2026, 11, 18, 12, 0, n))); write(f, S, lives[S]!, own.binding) }
  setSystemTime()
  for (const id of [P, C1, C2]) write(f, id, lives[id]!, bind(f, id, 100, lives[id]!).binding)
  const reads = (children: string[] = [C1, C2]): WitnessFamilyReads => ({ parent: f.read(P, 100, lives[P]!), children: children.map(id => f.read(id, 100, lives[id]!)), hPost: f.boundary() })
  return { f, own, P, C1, C2, lives, reads }
}

test("an ordinary first page, a first page with no family reads and a retained fallback are three different answers, and the fallback never carries links or spends family reads", () => {
  const w = familyWorld()
  try {
    const o3 = access(w.f)
    const ordinary = o3.page({ entry: "first", handle: w.own.handle, family: w.reads() })
    expect(ordinary).toMatchObject({ status: "page", entry: "first" })
    const withLinks = page(ordinary)
    expect(withLinks.parent).not.toBeNull()
    expect(withLinks.children).toHaveLength(2)

    // No family reads supplied: an ordinary first page with no links (the caller said it had none to give).
    const bare = o3.page({ entry: "first", handle: w.own.handle, family: null })
    expect(bare).toMatchObject({ status: "page", entry: "first" })
    expect([page(bare).parent, page(bare).children]).toEqual([null, []])

    // A retained request whose Session is not admitted any more: a FRESH first page of a new O3 chain, with no links whatever the caller holds.
    const sizeBefore = w.f.registry.size()
    const fallback = o3.page({ entry: "retained-fallback", handle: w.own.handle, family: w.reads() } as never)
    expect(fallback).toMatchObject({ status: "page", entry: "retained-fallback" })
    const body = page(fallback)
    expect([body.parent, body.children]).toEqual([null, []])
    expect(w.f.registry.size()).toEqual(sizeBefore) // No family read was issued for it.
    expect(Object.keys(body)).toEqual(["session", "scope", "tracking", "parent", "children", "facts", "continuation"]) // The entry is the route's, never sent.
    expect(JSON.stringify(body)).not.toContain("fallback")
    // It is the SAME first page otherwise, and its continuation is an O3 continuation: the next page is an ordinary O3 continuation.
    expect(body.facts).toEqual(withLinks.facts)
    expect(body.facts).toHaveLength(50)
    expect(body.continuation).toMatch(/^[0-9a-f]{64}$/)
    const next = o3.page({ entry: "continuation", handle: w.own.handle, continuation: body.continuation! })
    expect(next).toMatchObject({ status: "page", entry: "continuation" })
    expect([page(next).facts.length, page(next).parent, page(next).children]).toEqual([5, null, []])

    // An unknown entry is not guessed.
    expect(o3.page({ entry: "bogus", handle: w.own.handle, family: null } as never)).toEqual({ status: "unavailable" })
    expect(o3.page({ handle: w.own.handle } as never)).toEqual({ status: "unavailable" })
  } finally { w.f.close() }
})

test("a child met twice is one link: an exact repeat of its read is issued once, so it does not sink the other family links", () => {
  const w = familyWorld()
  try {
    const repeated = w.reads()
    const duplicate = { ...repeated, children: [repeated.children[0]!, { ...repeated.children[0]! }, repeated.children[1]!] }
    const body = page(access(w.f).page({ entry: "first", handle: w.own.handle, family: duplicate }))
    expect(body.parent).not.toBeNull()
    expect(body.children.map(link => w.f.registry.resolve(link.handle)?.id)).toEqual([w.C1, w.C2])
  } finally { w.f.close() }
})
