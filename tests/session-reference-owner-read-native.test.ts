import { expect, spyOn, test } from "bun:test"
import * as nodeCrypto from "node:crypto"
import { rmSync } from "node:fs"
import { createReporterControls } from "../src/session-reference-controls.js"
import { createSessionReferenceTies } from "../src/session-reference-ties.js"
import { WITNESS_CONTINUATION_BOUND, WITNESS_PAGE_LIMIT, type WitnessAnswer } from "../src/session-witness-access.js"
import { checkpointBusy, hookedAdapter, injected, ownerReadScenarios, SECRET, spyContainment, whileReading, type Hooked, type OwnerFixture, type OwnerPath } from "./helpers/owner-read-faults.js"
import { accessOver, askSync } from "./helpers/o3-world.js"
import { actor, authorOf, lifetime, openWorld, type World } from "./helpers/reference-world.js"

// ADR-016 at O2 (Action list, ties and the Plan reporters' controls) and O3 (the witness page): each owner reads through `Store.ownerRead` on the shared connection
// of a REAL Store over a real WAL file, with a second connection as the independent writer. The scenarios are the Confirmation of ADR-016 (clean trace, refusal
// with no statement, lost and reopened transactions, confirmed and unconfirmed ends); the owner's own cases (one snapshot under a peer's commits, windows, marks)
// stay in `session-reference-ties`, `session-reference-controls` and `session-witness-access`.

const S = "ses_s", T = "ses_t"
const claim = { kind: "claim", statement: "a claim" } as const

/** One world whose Store runs on the fault-injecting adapter, and what an owner path needs from it. */
function fixture(build: (f: World, hooked: Hooked) => OwnerPath): OwnerFixture {
  let hooked!: Hooked
  const f = openWorld({ adapter: tapped => { hooked = hookedAdapter(tapped); return hooked.shared } })
  const containment = spyContainment(f.store)
  const path = build(f, hooked)
  hooked.trace.length = 0 // setup statements are not the answer's
  return { file: f.file, hooked, store: f.store, containment, path, close: () => { try { f.close() } catch { rmSync(f.dir, { recursive: true, force: true }) } } }
}

/** A Session tied to one Action by an explicit, marked claim, and the handle of its current reference. */
function tiedSession(f: World) {
  const A = lifetime(S, "slug-a", 100)
  const action = f.store.create("Tied Action", "goal", actor("ses_creator"))
  f.store.record(actor(S), { action_id: action.id }, claim, { author: authorOf(A), provenance: "explicit" })
  return { action, handle: f.handleOf(f.issue(S, 100, A)) }
}
const ties = (f: World) => createSessionReferenceTies({ db: f.connection, store: f.store, registry: f.registry, history: f.store.engineeringHistory })
const refusedTies = { status: "unavailable", reason: "read-error" }

ownerReadScenarios("O2 list", () => fixture(f => {
  const { handle } = tiedSession(f), owner = ties(f)
  return {
    run: () => owner.list({ handle }),
    served: answer => expect(answer).toMatchObject({ status: "available", actions: [{ title: "Tied Action", attribution: "attributed" }] }),
    refused: answer => expect(answer).toEqual(refusedTies),
  }
}))

ownerReadScenarios("O2 tiesOf", () => fixture(f => {
  const { handle, action } = tiedSession(f), owner = ties(f)
  return {
    run: () => owner.tiesOf({ handle, actionId: action.id }),
    served: answer => expect(answer).toMatchObject({ status: "available", attribution: "attributed", ties: [{ tie: "activity", attribution: "attributed" }] }),
    refused: answer => expect(answer).toEqual(refusedTies),
  }
}))

ownerReadScenarios("O2 reporter controls", () => fixture(f => {
  const A = lifetime(T, "slug-a", 100)
  const action = f.store.create("Plan Action", "goal", actor("ses_creator"))
  const report = f.store.record(actor(T), { action_id: action.id }, claim, { author: authorOf(A), provenance: "explicit" })
  const controls = createReporterControls({ db: f.connection, store: f.store, registry: f.registry })
  // Each answer takes its own observation (the registry refuses a repeated one) and high-water mark. Both read the Store, so they come before the statements an answer is counted by.
  const seq = f.seqOf(report.id)
  let read = f.read(T, 100, A), hPost = f.boundary()
  return {
    before: () => { read = f.read(T, 100, A); hPost = f.boundary() },
    run: () => controls.decide({ candidates: [{ read, seq, eligible: true }], hPost }),
    served: answer => expect(answer).toMatchObject([{ kind: "decided", id: T, g: 0 }]),
    refused: answer => expect(answer).toEqual([{ kind: "withheld", reason: "answer-unavailable" }]),
  }
}))

/** The witnessed rows of one Session under its first reference: `rows` claims, each written as the owner writes it, bound to that generation. */
function witnessed(f: World, rows: number) {
  const A = lifetime(S, "slug-a", 100)
  const issued = f.issue(S, 100, A)
  const handle = f.handleOf(issued), binding = f.bindingOf(S, issued)
  for (let i = 0; i < rows; i++) f.witness.bound(S, () => f.store.record(actor(S), undefined, { kind: "claim", statement: `claim ${i}` }, { author: authorOf(A), provenance: "explicit" }), binding)
  return handle
}
const access = (f: World) => accessOver(f)

ownerReadScenarios("O3 witness page", () => fixture(f => {
  const handle = witnessed(f, 2), owner = access(f)
  return {
    run: () => askSync(owner, { entry: "first", handle, refused: null }),
    served: answer => { expect(answer.status).toBe("page"); expect(answer.body.facts.map((fact: { kind: string }) => fact.kind)).toEqual(["claim", "claim"]) },
    refused: answer => expect(answer).toEqual({ status: "unavailable" }),
  }
}))

test("a dropped O3 page stores no continuation and evicts none: with the table at its bound, every earlier token still opens", () => {
  let hooked!: Hooked
  const w = openWorld({ adapter: tapped => { hooked = hookedAdapter(tapped); return hooked.shared } })
  try {
    const handle = witnessed(w, WITNESS_PAGE_LIMIT + 1) // a second page exists, so every first page names a continuation
    const owner = access(w)
    const first = () => askSync(owner, { entry: "first", handle, refused: null }) as Extract<WitnessAnswer, { status: "page" }>
    const tokens = Array.from({ length: WITNESS_CONTINUATION_BOUND }, () => first().body.continuation!)
    expect(new Set(tokens).size).toBe(WITNESS_CONTINUATION_BOUND)
    const opens = (token: string) => askSync(owner, { entry: "continuation", handle, continuation: token, refused: null }).status === "page"

    // The answer is dropped at its end: its read ran (the release was attempted), and it is the one unavailable answer.
    let releases = 0
    hooked.hooks.exec = sql => { if (/^RELEASE loom_owner_txn_\d+$/.test(sql)) { releases++; throw injected() } }
    expect(askSync(owner, { entry: "first", handle, refused: null })).toEqual({ status: "unavailable" })
    expect(releases).toBe(1)
    hooked.hooks.exec = undefined
    // A refusal, with a transaction that is not ours open, is dropped the same way and stores nothing.
    hooked.real.exec("BEGIN")
    expect(askSync(owner, { entry: "first", handle, refused: null })).toEqual({ status: "unavailable" })
    hooked.real.exec("ROLLBACK")
    expect(tokens.every(opens)).toBe(true) // the oldest included: nothing was evicted

    // Control: a page that is released does store a continuation, and at the bound it does evict the oldest. Without this the cases above could pass on a table that never fills.
    expect(typeof first().body.continuation).toBe("string")
    expect(opens(tokens[0]!)).toBe(false)
    expect(tokens.slice(1).every(opens)).toBe(true)
    expect(checkpointBusy(w.file)).toBe(0)
  } finally { w.close() }
})

test("a continuation that cannot be minted after the read closed cleanly is the one unavailable answer: it stores nothing, evicts nothing, and the next page is served", () => {
  const w = openWorld()
  try {
    const handle = witnessed(w, WITNESS_PAGE_LIMIT + 1)
    const owner = access(w)
    const first = () => askSync(owner, { entry: "first", handle, refused: null }) as Extract<WitnessAnswer, { status: "page" }>
    const tokens = Array.from({ length: WITNESS_CONTINUATION_BOUND }, () => first().body.continuation!)
    const opens = (token: string) => askSync(owner, { entry: "continuation", handle, continuation: token, refused: null }).status === "page"
    // The real entropy source failing: the read itself was clean, so this is the only thing that can drop the answer.
    let mints = 0
    const mint = spyOn(nodeCrypto, "randomBytes").mockImplementation((() => { mints++; throw injected() }) as unknown as typeof nodeCrypto.randomBytes)
    let answer: WitnessAnswer
    try { answer = askSync(owner, { entry: "first", handle, refused: null }) } finally { mint.mockRestore() }
    expect(mints).toBe(1) // the failure was reached: the answer is not unavailable for another reason
    expect(answer).toEqual({ status: "unavailable" })
    expect(JSON.stringify(answer)).not.toContain(SECRET)
    expect(w.connection.inTransaction).toBe(false) // the owned read had closed before the mint
    expect(tokens.every(opens)).toBe(true) // none was evicted
    expect(first().body.continuation).toEqual(expect.any(String)) // and the next page is served
  } finally { w.close() }
})

test("an owner whose lifetime ends while the page is read: the read closes cleanly, but the page is dropped, unavailable, and no continuation is stored", () => {
  let hooked!: Hooked
  const w = openWorld({ adapter: tapped => { hooked = hookedAdapter(tapped); return hooked.shared } })
  try {
    const handle = witnessed(w, WITNESS_PAGE_LIMIT + 1)
    const owner = access(w)
    const opened = whileReading(hooked, () => w.abort.abort()) // the registry's signal is aborted at the first statement of the owned read
    const answer = askSync(owner, { entry: "first", handle, refused: null })
    expect(opened.fired()).toBe(true)
    expect(answer).toEqual({ status: "unavailable" })
    expect(w.connection.inTransaction).toBe(false) // the end itself was clean
    expect(hooked.trace.filter(sql => /^RELEASE loom_owner_txn_\d+$/.test(sql))).toHaveLength(1)
  } finally { w.close() }
})
