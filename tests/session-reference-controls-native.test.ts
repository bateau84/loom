import { expect, test } from "bun:test"
import { createReporterControls, type ReporterCandidate } from "../src/session-reference-controls.js"
import { marksSinceFromStore } from "../src/session-reference-marks.js"
import { distinctReads } from "../src/session-reference-reads.js"
import { createSessionReferenceTies } from "../src/session-reference-ties.js"
import { actor, authorOf, finishData, lifetime, openWorld, startData, type World } from "./helpers/reference-world.js"

// Fresh Plan-reporter controls (ARS-024 section 9, rules 2 and 5, V22-V27b): a reporter is judged on its OWN fresh admission in the answer that
// releases the control, from its own marks, and never through the viewer's issued reference. Real Store, real registry, real `session-window`.

const T = "ses_t", V = "ses_v"
const claim = { kind: "claim", statement: "a report" } as const
const report = (f: World, session: string, who: ReturnType<typeof lifetime>) => {
  const action = f.store.create("Plan Action", "goal", actor("ses_creator"))
  return f.store.record(actor(session), { action_id: action.id }, claim, { author: authorOf(who), provenance: "explicit" })
}
const noise = (f: World, session: string, who: ReturnType<typeof lifetime>) => f.store.record(actor(session), undefined, claim, { author: authorOf(who), provenance: "explicit" })
const candidate = (f: World, session: string, created: number, cur: ReturnType<typeof lifetime> | null, record: { id: string }, extra: Partial<ReporterCandidate> = {}): ReporterCandidate =>
  ({ read: f.read(session, created, cur), seq: f.seqOf(record.id), eligible: true, ...extra })
const decide = (f: World, candidates: ReporterCandidate[]) => createReporterControls({ db: f.connection, store: f.store, registry: f.registry }).decide({ candidates, hPost: f.boundary() })

test("a reporter whose own direct author mark equals its fresh fingerprint is released with ITS OWN generation handle, with no earlier handle needed", () => {
  const f = openWorld()
  try {
    const A = lifetime(T, "slug-a", 100)
    const r = report(f, T, A)
    const controls = createReporterControls({ db: f.connection, store: f.store, registry: f.registry })
    const [decision] = controls.decide({ candidates: [candidate(f, T, 100, A, r)], hPost: f.boundary() })
    expect(decision).toMatchObject({ kind: "decided", id: T, g: 0 })
    expect(controls.release(decision!)).toBe("released")
    if (decision!.kind !== "decided") throw new Error("unreachable")
    expect(f.registry.resolve(decision!.handle)).toMatchObject({ id: T, g: 0, state: "current" })
  } finally { f.close() }
})

test("a reporter never inherits the viewer's reference, and its admission never widens or changes the viewer's window", () => {
  const f = openWorld()
  try {
    const VA = lifetime(V, "slug-a", 100), VB = lifetime(V, "slug-b", 200), A = lifetime(T, "slug-a", 100)
    const x = f.store.create("X", "goal", actor("ses_creator"))
    f.store.record(actor(V), { action_id: x.id }, claim, { author: authorOf(VA), provenance: "explicit" })
    const viewerOld = f.handleOf(f.issue(V, 100, VA))
    f.issue(V, 200, VB) // The viewer's lifetime was replaced: its old handle is superseded and serves only its own window.
    const r = report(f, T, A)
    const ties = createSessionReferenceTies({ db: f.connection, store: f.store, registry: f.registry, history: f.store.engineeringHistory })
    const before = JSON.stringify(ties.list({ handle: viewerOld }))
    const sizeBefore = f.registry.size()
    const [decision] = decide(f, [candidate(f, T, 100, A, r)])
    expect(decision!.kind).toBe("decided")
    // Only the reporter's own generation was added; the viewer's reference answers byte for byte as before.
    expect(f.registry.size()).toEqual({ ids: sizeBefore.ids + 1, generations: sizeBefore.generations + 1 })
    expect(JSON.stringify(ties.list({ handle: viewerOld }))).toBe(before)
    expect(f.registry.resolve(viewerOld)).toMatchObject({ id: V, state: "superseded" })
  } finally { f.close() }
})

test("a mark of another lifetime, a recurrence, a copied mark and an ineligible record withhold the control", () => {
  const f = openWorld()
  try {
    const A = lifetime(T, "slug-a", 100), B = lifetime(T, "slug-b", 200)
    // Different: r was written by A, and the fresh read is B.
    const r = report(f, T, A)
    f.issue(T, 100, A)
    expect(decide(f, [candidate(f, T, 200, B, r)])[0]).toEqual({ kind: "withheld", reason: "not-matched" })
    // Recurrence A -> B -> A: B writes, then A returns. The same record now classifies unestablished: never matched.
    noise(f, T, B)
    expect(decide(f, [candidate(f, T, 100, A, r)])[0]).toEqual({ kind: "withheld", reason: "not-matched" })

    // A copied mark never counts: a finish copies its start's author mark, and is not a direct author mark.
    const U = "ses_u", UA = lifetime(U, "slug-a", 100)
    const x = f.store.create("X", "goal", actor("ses_creator"))
    f.store.select(U, { action_id: x.id }, { author: authorOf(UA) })
    f.store.startObservation(actor(U), startData("c1"), { author: authorOf(UA) })
    const finished = f.store.finishObservation(actor(U), finishData("c1"), true, true, { copy: true })!
    expect(decide(f, [candidate(f, U, 100, UA, finished)])[0]).toEqual({ kind: "withheld", reason: "no-direct-author-mark" })

    const W = "ses_w", WA = lifetime(W, "slug-a", 100)
    const rw = report(f, W, WA)
    expect(decide(f, [candidate(f, W, 100, WA, rw, { eligible: false })])[0]).toEqual({ kind: "withheld", reason: "record-ineligible" })
  } finally { f.close() }
})

test("only T1, T2 and T4 release: an unverified lifetime (T3), a stale read (T7) and a record with no mark withhold, and nothing is issued for them as a control", () => {
  const f = openWorld()
  try {
    const A = lifetime(T, "slug-a", 100)
    const r = report(f, T, A)
    // A first issuance with no fingerprint gives a generation with no baseline: the next read is `unverified`, so T3.
    f.issue(T, 100, null)
    expect(decide(f, [candidate(f, T, 100, A, r)])[0]).toEqual({ kind: "withheld", reason: "issue-not-T1-T2-T4" })
    // T7: a lookup that disagrees with the native creation time makes the native record stale against the snapshot.
    const X = "ses_x", XA = lifetime(X, "slug-a", 100)
    const rx = report(f, X, XA)
    const stale: ReporterCandidate = { read: f.read(X, 100, null, "mismatch"), seq: f.seqOf(rx.id), eligible: true }
    expect(decide(f, [stale])[0]).toEqual({ kind: "withheld", reason: "issue-not-T1-T2-T4" })
    // No mark at all (written before tracking): nothing supports a control.
    const Y = "ses_y", YA = lifetime(Y, "slug-a", 100)
    const action = f.store.create("Legacy", "goal", actor("ses_creator"))
    const legacy = f.store.record(actor(Y), { action_id: action.id }, claim)
    expect(decide(f, [candidate(f, Y, 100, YA, legacy)])[0]).toEqual({ kind: "withheld", reason: "no-direct-author-mark" })
  } finally { f.close() }
})

test("the final supersession guard: a control decided for a generation that is no longer its Session's last is withheld at the release", () => {
  const f = openWorld()
  try {
    const A = lifetime(T, "slug-a", 100), B = lifetime(T, "slug-b", 200)
    const r = report(f, T, A)
    const controls = createReporterControls({ db: f.connection, store: f.store, registry: f.registry })
    const [decision] = controls.decide({ candidates: [candidate(f, T, 100, A, r)], hPost: f.boundary() })
    expect(decision!.kind).toBe("decided")
    expect(controls.release(decision!)).toBe("released")
    // Another answer observes the replacement before this one releases: T4 supersedes the decided generation.
    expect(f.issue(T, 200, B)).toMatchObject({ kind: "issued", transition: "T4" })
    expect(controls.release(decision!)).toBe("withheld")
    expect(controls.release({ kind: "withheld", reason: "not-matched" })).toBe("withheld")
  } finally { f.close() }
})

test("one answer decides every reporter on its own: one released, one withheld, in order", () => {
  const f = openWorld()
  try {
    const A = lifetime(T, "slug-a", 100), UA = lifetime("ses_u", "slug-a", 100), UB = lifetime("ses_u", "slug-b", 200)
    const good = report(f, T, A), other = report(f, "ses_u", UA)
    const out = decide(f, [candidate(f, T, 100, A, good), candidate(f, "ses_u", 200, UB, other)])
    expect(out.map(d => d.kind)).toEqual(["decided", "withheld"])
    expect(out[1]).toEqual({ kind: "withheld", reason: "not-matched" })
    expect(decide(f, [])).toEqual([])
  } finally { f.close() }
})

test("an answer that cannot be issued (conflicting reads of one Session, or an ended owner lifetime) withholds every control", () => {
  const f = openWorld()
  try {
    const A = lifetime(T, "slug-a", 100)
    const r = report(f, T, A)
    const conflicting = decide(f, [candidate(f, T, 100, A, r), candidate(f, T, 999, A, r)])
    expect(conflicting).toEqual([{ kind: "withheld", reason: "answer-unavailable" }, { kind: "withheld", reason: "answer-unavailable" }])
    const next = candidate(f, T, 100, A, r)
    f.abort.abort()
    expect(decide(f, [next])).toEqual([{ kind: "withheld", reason: "answer-unavailable" }])
  } finally { f.close() }
})

test("one reporter of several Plan tasks: its one read is issued once and every task keeps its own decision (the repeated read no longer sinks the answer)", () => {
  const f = openWorld()
  try {
    const A = lifetime(T, "slug-a", 100), UA = lifetime("ses_u", "slug-a", 100)
    const [one, two, three] = [report(f, T, A), report(f, T, A), report(f, T, A)]
    const other = report(f, "ses_u", UA)
    const read = f.read(T, 100, A), otherRead = f.read("ses_u", 100, UA)
    const before = f.registry.size()
    const decisions = decide(f, [
      { read, seq: f.seqOf(one.id), eligible: true },
      { read, seq: f.seqOf(two.id), eligible: true },
      { read, seq: f.seqOf(three.id), eligible: false },          // This task's report is not independently eligible: its own decision is withheld.
      { read: otherRead, seq: f.seqOf(other.id), eligible: true }, // A second reporter in the same answer.
      { read: { ...read }, seq: f.seqOf(three.id), eligible: true },   // An exact copy of the same read (another object, same observation) is the same read.
    ])
    expect(decisions.map(d => (d.kind === "decided" ? "decided" : d.reason))).toEqual(["decided", "decided", "record-ineligible", "decided", "decided"])
    // One generation per Session, however many tasks: both tasks of one reporter carry the SAME handle.
    expect(f.registry.size()).toEqual({ ids: before.ids + 2, generations: before.generations + 2 })
    const handles = decisions.flatMap(d => (d.kind === "decided" ? [d.handle] : []))
    expect(handles[0]).toBe(handles[1])
    expect(handles[3]).toBe(handles[0])
    expect(handles[2]).not.toBe(handles[0])
  } finally { f.close() }
})

test("distinct reads are kept: only EXACT repeats of one read collapse, and an inconsistent repeat of one observation still refuses the answer", () => {
  const f = openWorld()
  try {
    const A = lifetime(T, "slug-a", 100), B = lifetime(T, "slug-b", 200)
    const first = f.read(T, 100, A), second = f.read(T, 100, A)    // two native reads of the Session: two observations
    const other = f.read("ses_u", 100, null)
    expect(distinctReads([first, { ...first }, second, other, { ...other }])).toEqual([first, second, other])
    expect(distinctReads([first, { ...first, created: 101 }])).toHaveLength(2)           // Same observation, another creation time: not a repeat.
    expect(distinctReads([first, { ...first, lookup: "mismatch" as const, cur: null }])).toHaveLength(2)
    expect(distinctReads([first, { ...first, cur: B }])).toHaveLength(2)                 // Another fingerprint.
    expect(distinctReads([])).toEqual([])

    // Two reads with their own observations of one reporter reach the registry together, and both tasks decide.
    const r1 = report(f, T, A), r2 = report(f, T, A)
    const decided = decide(f, [{ read: first, seq: f.seqOf(r1.id), eligible: true }, { read: second, seq: f.seqOf(r2.id), eligible: true }])
    expect(decided.map(d => d.kind)).toEqual(["decided", "decided"])

    // The same observation claimed with two different contents is a caller bug: the registry refuses it, and so does the answer, for every task.
    const g = openWorld()
    try {
      const GA = lifetime(T, "slug-a", 100)
      const [x, y] = [report(g, T, GA), report(g, T, GA)]
      const read = g.read(T, 100, GA)
      const refused = decide(g, [{ read, seq: g.seqOf(x.id), eligible: true }, { read: { ...read, created: 999 }, seq: g.seqOf(y.id), eligible: true }])
      expect(refused).toEqual([{ kind: "withheld", reason: "answer-unavailable" }, { kind: "withheld", reason: "answer-unavailable" }])
      expect(g.registry.size()).toEqual({ ids: 0, generations: 0 })
    } finally { g.close() }
  } finally { f.close() }
})

test("every Store read of a control decision runs inside one owner snapshot, and the decision is a plain synchronous value", () => {
  const f = openWorld()
  try {
    const A = lifetime(T, "slug-a", 100)
    const r = report(f, T, A), r2 = report(f, T, A)
    const read = f.read(T, 100, A)
    const controls = createReporterControls({ db: f.connection, store: f.store, registry: f.registry })
    const candidates = [{ read, seq: f.seqOf(r.id), eligible: true }, { read, seq: f.seqOf(r2.id), eligible: true }], hPost = f.boundary()
    const { value, statements } = f.watch(() => controls.decide({ candidates, hPost }))
    expect(value.map(d => d.kind)).toEqual(["decided", "decided"])
    expect(typeof (value as unknown as { then?: unknown }).then).toBe("undefined")
    const stored = statements.filter(statement => /FROM session_lifetime_mark|FROM ledger/.test(statement.sql))
    expect(stored.length).toBeGreaterThanOrEqual(4)
    expect(stored.filter(statement => !statement.inTransaction).map(statement => statement.sql)).toEqual([])
    expect(f.connection.inTransaction).toBe(false)
  } finally { f.close() }
})

test("issue then decideIssued, inside the caller's ONE owned read, decide exactly as `decide` does; outside one, every control is withheld and no snapshot is opened", () => {
  const f = openWorld()
  try {
    const A = lifetime(T, "slug-a", 100)
    const r = report(f, T, A)
    const controls = createReporterControls({ db: f.connection, store: f.store, registry: f.registry })
    const candidates = [candidate(f, T, 100, A, r)], hPost = f.boundary()
    const within = f.store.ownerRead(() => {
      const issuance = controls.issue({ reads: candidates.map(c => c.read), hPost, marksSince: marksSinceFromStore(f.connection) })
      expect(issuance.byId?.get(T)).toMatchObject({ kind: "issued", transition: "T1" })
      return controls.decideIssued({ issuance, candidates })
    })
    expect(within).toMatchObject([{ kind: "decided", id: T, g: 0 }])
    expect(controls.release(within[0]!)).toBe("released")
    // Without the caller's read there is no snapshot to decide from: the same issuance is not released as a decision.
    const issuance = controls.issue({ reads: candidates.map(c => c.read), hPost, marksSince: marksSinceFromStore(f.connection) })
    const { value, statements } = f.watch(() => controls.decideIssued({ issuance, candidates }))
    expect(value).toEqual([{ kind: "withheld", reason: "answer-unavailable" }])
    expect(statements).toEqual([])
  } finally { f.close() }
})

test("an issuance that the registry refused (conflicting reads of one Session) or that threw has no outcome, and withholds every control without changing the registry", () => {
  const f = openWorld()
  try {
    const A = lifetime(T, "slug-a", 100)
    const r = report(f, T, A)
    const controls = createReporterControls({ db: f.connection, store: f.store, registry: f.registry })
    const good = candidate(f, T, 100, A, r)
    const conflicting = { ...good.read, created: 101 } // the same observation, another native record
    const issuance = f.store.ownerRead(() => controls.issue({ reads: [good.read, conflicting], hPost: f.boundary(), marksSince: marksSinceFromStore(f.connection) }))
    expect(issuance.byId).toBeNull()
    expect(f.store.ownerRead(() => controls.decideIssued({ issuance, candidates: [good] }))).toEqual([{ kind: "withheld", reason: "answer-unavailable" }])
    const throwing = createReporterControls({ db: f.connection, store: f.store, registry: { ...f.registry, issueAnswer: () => { throw new Error("registry") } } })
    expect(throwing.issue({ reads: [good.read], hPost: f.boundary(), marksSince: marksSinceFromStore(f.connection) }).byId).toBeNull()
  } finally { f.close() }
})
