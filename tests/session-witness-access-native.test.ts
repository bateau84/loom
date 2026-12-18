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
  createWitnessAccess({ db: f.connection, registry: options.registry ?? f.registry, witness: f.witness, tracking: () => options.tracking ?? true })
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
    expect(rows(o3.page({ handle: first.handle }))).toEqual(["claim:best-effort", "claim:provisional"])
    // G1: only the row after A's last mark is inside. Row 3 is bound to g1 too, but lies below the window: a binding never moves a row inside.
    expect(rows(o3.page({ handle: second.handle }))).toEqual(["claim:best-effort"])
  } finally { f.close() }
})

test("with tracking off the attribution is null for every row, and exclusion by binding and window still applies", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100), B = lifetime(S, "slug-b", 200)
    const first = bind(f, S, 100, A)
    write(f, S, A, first.binding); write(f, S, A, { id: S, g: 1 })
    bind(f, S, 200, B)
    const body = page(access(f, { tracking: false }).page({ handle: first.handle }))
    expect(body.tracking).toBe(false)
    expect(body.facts.map(fact => fact.attribution)).toEqual([null])
    expect(page(access(f, { tracking: true }).page({ handle: first.handle })).tracking).toBe(true)
  } finally { f.close() }
})

test("with no fingerprint (K off) a row bound to the generation is qualified and an unbound row is excluded (owner rulings F4 and V17b)", () => {
  const f = openWorld({ schema: false })
  try {
    const first = bind(f, S, 100, null)
    write(f, S, null, first.binding)   // bound to g0: qualified, with or without its own mark
    write(f, S, null, undefined)       // unbound: an unbound capture cannot inherit G by ID
    expect(rows(access(f).page({ handle: first.handle }))).toEqual(["claim:provisional"])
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
    expect(rows(o3.page({ handle: first.handle }))).toEqual(["tool-started:best-effort", "tool-finished:best-effort"])
    // Under G1 neither is shown: the start is A's, and the finish follows it (its own binding and position would have put it inside).
    expect(o3.page({ handle: second.handle })).toEqual({ status: "unavailable" })
  } finally { f.close() }
})

test("a finish whose start this instance never witnessed is unbound: it keeps its start's place and is only ever qualified", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100)
    f.store.startObservation(actor(S), startData("c1"), { author: authorOf(A) }) // before this instance witnessed anything
    const first = bind(f, S, 100, A)
    f.witness.bound(S, () => f.store.finishObservation(actor(S), finishData("c1"), true, true, { copy: true })!, first.binding)
    expect(rows(access(f).page({ handle: first.handle }))).toEqual(["tool-finished:provisional"])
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
    const body = page(o3.page({ handle: own.handle, family }))
    expect(body.session).toEqual({ handle: own.handle, title: null })
    expect(Object.keys(body)).toEqual(["session", "scope", "tracking", "parent", "children", "facts", "continuation"])
    expect(body.scope).toBe("this-instance")
    expect(Object.keys(body.parent!)).toEqual(["handle", "title"])
    // Each link is the registry's handle for that Session's own generation, and following it gives that Session's own O3 page.
    expect(f.registry.resolve(body.parent!.handle)).toMatchObject({ id: P, g: 0, state: "current" })
    expect(body.children.map(link => f.registry.resolve(link.handle)?.id)).toEqual([C1, C2])
    for (const link of [body.parent!, ...body.children]) expect(page(o3.page({ handle: link.handle })).facts).toHaveLength(1)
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
    const body = page(access(f, { registry: superseded }).page({ handle: own.handle, family }))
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
    const first = page(o3.page({ handle: own.handle, family }))
    expect(first.facts).toHaveLength(50)
    expect(first.parent).not.toBeNull()
    expect(first.continuation).toMatch(/^[0-9a-f]{64}$/)
    // A later page: even if a family is supplied again (with fresh reads: an observation is used once), it has none.
    const again: WitnessFamilyReads = { parent: f.read(P, 100, lp), children: [], hPost: f.boundary() }
    const second = page(o3.page({ handle: own.handle, continuation: first.continuation!, family: again }))
    expect(second.facts).toHaveLength(5)
    expect(second.parent).toBeNull()
    expect(second.children).toEqual([])
    expect(second.continuation).toBeNull()
    // An unknown, malformed or non-string token is unavailable.
    for (const token of ["0".repeat(64), "nope", 7, null, { token: first.continuation }]) expect(o3.page({ handle: own.handle, continuation: token })).toEqual({ status: "unavailable" })
    // A row committed into the range the continuation already read revises it: the answer is `changed`, never a spliced page.
    setSystemTime(new Date(Date.UTC(2026, 11, 18, 10, 0, 3, 500)))
    write(f, S, A, own.binding)
    setSystemTime()
    expect(o3.page({ handle: own.handle, continuation: first.continuation! })).toEqual({ status: "changed" })
    expect(page(o3.page({ handle: own.handle })).facts).toHaveLength(50)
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
    const mine = page(o3.page({ handle: own.handle })).continuation!
    expect(o3.page({ handle: theirs.handle, continuation: mine })).toEqual({ status: "unavailable" })
    expect(page(o3.page({ handle: own.handle, continuation: mine })).facts).toHaveLength(5)
  } finally { f.close() }
})

test("the body is the closed ARS-025 shape and carries nothing private: no native ID, seq, record ID, digest, fingerprint, text or count", () => {
  const f = openWorld()
  try {
    const A = lifetime(S, "slug-a", 100)
    const own = bind(f, S, 100, A)
    const record = write(f, S, A, own.binding)
    const body = page(access(f).page({ handle: own.handle }))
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
    for (const bad of [undefined, null, 5, "", "0".repeat(64), { handle: "x" }]) expect(o3.page({ handle: bad })).toEqual({ status: "unavailable" })
    // A Session this instance never witnessed: the journal rule gives the unavailable answer, not an empty O3 body.
    const quiet = bind(f, "ses_quiet", 100, lifetime("ses_quiet", "slug", 100))
    expect(o3.page({ handle: quiet.handle })).toEqual({ status: "unavailable" })
    // Rows exist, but none is the reference's: G0 shows nothing once its only row is bound to another generation.
    const first = bind(f, S, 100, A)
    write(f, S, A, { id: S, g: 5 })
    expect(o3.page({ handle: first.handle })).toEqual({ status: "unavailable" })
    // A binding for another Session is refused by the witness and the row is unbound.
    write(f, S, A, { id: "someone-else", g: 0 })
    expect(f.witness.admittedRows(S).map(row => row.binding)).toEqual([{ id: S, g: 5 }, null])
    f.witness.dispose()
    expect(o3.page({ handle: first.handle })).toEqual({ status: "unavailable" })
    f.abort.abort()
    expect(o3.page({ handle: first.handle })).toEqual({ status: "unavailable" })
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
