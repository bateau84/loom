// ARS-024 (a0d6cb6) sections 7 and 9 and ADR-014 (1851ccd) rules 3.5 and section 4, isolated production module `src/session-window.ts`: real code on
// supplied inputs only. References come from the REAL `createSessionRegistry`, fingerprints from the real `captureFingerprint` over fixed keys and
// made-up (id, slug, created) rows, and marks are stored-row shaped (`SessionMark`). No Store, route, journal, release check or key source exists.
// The expectations restate the specification's vectors (V1-V43); the pure model at 1455dc5 was read as a test oracle and is not imported.
import { describe, expect, test } from "bun:test"
import {
  captureFingerprint, createSessionRegistry,
  type Evidence, type IssueOutcome, type MarksProbe, type MarksSince, type Observation, type Reference, type SessionRegistry,
} from "../src/session-registry.js"
import {
  classifyFresh as classifyPrepared, classifyUnderReference, classifyWitnessRow, decideControl as decidePrepared, prepareSession, releaseControl,
  sameSessionLink as linkPrepared, windowOf as windowPrepared,
  type ControlRecord, type ControlWithheld, type Item, type Position, type WitnessRow,
} from "../src/session-window.js"

const K1 = Uint8Array.from({ length: 32 }, (_, i) => i)
const K2 = Uint8Array.from({ length: 32 }, (_, i) => 255 - i)
const ID = "ses_i"
const T = "ses_t"

/** A real fingerprint of the lifetime (id, slug, created): a label names one tuple, as section 10 requires. */
function ev(slug: string, created = 100, key: Uint8Array = K1, id = ID): NonNullable<Evidence> {
  const evidence = captureFingerprint(key, "slug", { id, slug, timeCreated: created })
  if (evidence === null) throw new Error("fixture: no fingerprint")
  return evidence
}
const A = ev("A")
const B = ev("B", 200)
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex")

// ---- stored rows ----------------------------------------------------------------------------------------------------------------------

type Row = Record<string, unknown>
/** A direct ledger author mark of `id` at `seq` (ADR-014 section 2). `basis`: explicit marks a tie that names its Action. */
const author = (evidence: NonNullable<Evidence>, seq: number, basis: "explicit" | "implicit" | "none" = "none", id = ID): Row =>
  ({ subject: "ledger", subjectId: seq, role: "author", sessionId: id, kind: "direct", fp: evidence.fp, keyId: evidence.keyId, basis, ledgerHw: null })
/** Rows that are NOT Session history: they must never move a window or a history, whatever fingerprint they carry. */
const copiedAuthor = (evidence: NonNullable<Evidence>, seq: number, id = ID): Row => ({ ...author(evidence, seq, "none", id), kind: "copied" })
const refMark = (evidence: NonNullable<Evidence>, seq: number, id = ID): Row => ({ ...author(evidence, seq, null as never, id), role: "ref:question_id", kind: "copied", basis: null })
const selectionMark = (evidence: NonNullable<Evidence>, seq: number, id = ID): Row => ({ ...author(evidence, seq, null as never, id), role: "selection", kind: "copied", basis: null })
const planMark = (evidence: NonNullable<Evidence>, hw: number, id = ID): Row =>
  ({ subject: "plan", subjectId: "1:act", role: "author", sessionId: id, kind: "direct", fp: evidence.fp, keyId: evidence.keyId, basis: null, ledgerHw: hw })

const at = (seq: number): Position => ({ kind: "ledger", seq })
const item = (seq: number, mark: Row | null, extra: Partial<Item> = {}): Item => ({ eligible: true, position: at(seq), mark, ...extra })
const tie = (evidence: NonNullable<Evidence>, seq: number): Item => item(seq, author(evidence, seq, "explicit"))
const plan = (hw: number, evidence: NonNullable<Evidence> | null): Item => ({ eligible: true, position: { kind: "hw", hw }, mark: evidence === null ? null : planMark(evidence, hw) })
const legacy: Item = { eligible: true, position: { kind: "none" }, mark: null }
const finish = (seq: number, start: Row | null, matched = true): Item =>
  ({ eligible: true, position: at(seq), mark: start === null ? null : { ...start, subjectId: seq, kind: "copied" }, ...(matched ? { matchedStart: { seq: start === null ? 0 : (start.subjectId as number), mark: start } } : {}) })

// ---- one owner lifetime ---------------------------------------------------------------------------------------------------------------

/** The Store probe of section 3, restated over the test's own mark list: a contrary mark under the baseline's key in (baseline.hw, hPre]. */
function world() {
  let hw = 0
  let counter = 0
  const abort = new AbortController()
  const marks: Row[] = []
  const marksSince: MarksSince = (id, baseline, hPre): MarksProbe =>
    marks.some((m) => m.subject === "ledger" && m.role === "author" && m.kind === "direct" && m.sessionId === id && (m.subjectId as number) > baseline.hw && (m.subjectId as number) <= hPre &&
      hex(m.keyId as Uint8Array) === hex(baseline.keyId) && hex(m.fp as Uint8Array) !== hex(baseline.fp)) ? "contrary" : "clear"
  const reg: SessionRegistry = createSessionRegistry({ signal: abort.signal, ledgerBoundary: () => hw, mint: () => (++counter).toString(16).padStart(64, "0") })
  const take = (at: number): Observation => { hw = at; return reg.observe() }
  /** One answer reading one ID with an observation that was already taken (so a test can finish answers out of order). */
  const issueWith = (observation: Observation, id: string, created: number, cur: Evidence, hPost = observation.hPre): IssueOutcome => {
    const out = reg.issueAnswer({ reads: [{ id, created, cur, lookup: cur === null ? "absent" : "slug", observation }], hPost, marksSince })
    if (out.kind !== "issued") throw new Error(`fixture: answer ${out.kind}`)
    return out.byId.get(id)!
  }
  const iss = (created: number, cur: Evidence, hPre: number, hPost = hPre, id = ID): IssueOutcome => issueWith(take(hPre), id, created, cur, hPost)
  const handle = (outcome: IssueOutcome): string => {
    if (outcome.kind !== "issued") throw new Error(`fixture: ${outcome.transition}`)
    return outcome.handle
  }
  const ref = (outcome: IssueOutcome): Reference => {
    const reference = reg.resolve(handle(outcome))
    if (reference === undefined) throw new Error("fixture: unknown handle")
    return reference
  }
  return { reg, abort, marks, iss, take, issueWith, handle, ref, setHw: (v: number) => { hw = v } }
}

// Each wrapper prepares one snapshot per call (so a vector reads as one answer); the bulk tests below use the prepared API directly.
const windowOf = (reference: Reference, marks: readonly unknown[]) => windowPrepared(prepareSession(reference, null, marks))
const classifyFresh = (reference: Reference, cur: Evidence, marks: readonly unknown[], item: Item) => classifyPrepared(prepareSession(reference, cur, marks), item)
const sameSessionLink = (reference: Reference, cur: Evidence, marks: readonly unknown[], item: Item) => linkPrepared(prepareSession(reference, cur, marks), item)
const decideControl = (input: { issued: IssueOutcome; reference: Reference | undefined; cur: Evidence; marks: readonly unknown[]; record: ControlRecord }) =>
  decidePrepared({ issued: input.issued, snapshot: input.reference === undefined ? undefined : prepareSession(input.reference, input.cur, input.marks), record: input.record })
const o2 = (reference: Reference, marks: readonly unknown[], item: Item) => classifyUnderReference(prepareSession(reference, null, marks), item)
const o3 = (reference: Reference, marks: readonly unknown[], row: WitnessRow) => classifyWitnessRow(prepareSession(reference, null, marks), row)
const row = (seq: number, binding: WitnessRow["binding"], extra: Partial<WitnessRow> = {}): WitnessRow => ({ eligible: true, position: at(seq), binding, ...extra })
const windowBounds = (reference: Reference, marks: readonly unknown[]) => {
  const w = windowOf(reference, marks)
  if (w.kind !== "window") throw new Error("fixture: unestablished")
  return { loM: w.loM, upM: w.upM, lo: w.lo, up: w.up }
}

describe("windowOf: W(G) (ARS-024 section 7.1)", () => {
  test("V1 E1': B@1 after a handle issued at 0 bounds H0 above at 1; the explicit A tie at 2 is outside", () => {
    const w = world()
    const h0 = w.ref(w.iss(100, A, 0))
    const marks = [author(B, 1)]
    expect(windowBounds(h0, marks)).toEqual({ loM: null, upM: 1, lo: null, up: null })
    expect(o2(h0, marks, tie(A, 2))).toEqual({ verdict: "excluded", why: "outside" })
  })

  test("V3 refresh after peer history: B@1 in (0, 2] is a changed read, T4; H0 keeps its window, H1 shows the A tie at 2 only qualified (F2), and fresh never attributes it", () => {
    const w = world()
    const h0 = w.handle(w.iss(100, A, 0))
    w.marks.push(author(B, 1))
    const second = w.iss(100, A, 2, 2)
    expect(second).toMatchObject({ kind: "issued", transition: "T4", g: 1 })
    const old = w.reg.resolve(h0)!
    expect(old.state).toBe("superseded")
    expect(o2(old, w.marks, tie(A, 2))).toEqual({ verdict: "excluded", why: "outside" })
    expect(windowBounds(old, w.marks)).toEqual({ loM: null, upM: 1, lo: null, up: 2 })
    const current = w.ref(second)
    expect(windowBounds(current, w.marks)).toEqual({ loM: 1, upM: null, lo: 2, up: null })
    expect(o2(current, w.marks, tie(A, 2))).toEqual({ verdict: "qualified", why: "explicit-tie-below-lo" })
    expect(classifyFresh(current, A, w.marks, tie(A, 2))).toBe("unestablished")
  })

  test("V3b a refresh with no intervening mark is T2: nothing in W(G) moves", () => {
    const w = world()
    w.marks.push(author(A, 1))
    const first = w.ref(w.iss(100, A, 0))
    const before = windowBounds(first, w.marks)
    expect(w.iss(100, A, 2)).toMatchObject({ transition: "T2" })
    expect(windowBounds(w.reg.resolve(first.generations[0]!.handle)!, w.marks)).toEqual(before)
  })

  test("V4 E1 a delayed finish matched exactly to its start keeps the start's position and class: the start and its finish are attributed, the recurrence at 7 is not", () => {
    const w = world()
    const start = author(A, 5)
    const h0 = w.ref(w.iss(100, A, 5))
    const marks = [start, author(B, 6), author(A, 7, "explicit")]
    expect(windowBounds(h0, marks)).toEqual({ loM: null, upM: 6, lo: null, up: null })
    expect(o2(h0, marks, item(5, start))).toEqual({ verdict: "attributed", why: "matched" })
    expect(o2(h0, marks, tie(A, 7))).toEqual({ verdict: "excluded", why: "outside" })
    expect(o2(h0, marks, finish(8, start))).toEqual({ verdict: "attributed", why: "matched" })
    // V6: the same finish with no matching start has no position of its own below the bound: it is outside, and only listed under its Action.
    expect(o2(h0, marks, finish(8, author(A, 8), false))).toEqual({ verdict: "excluded", why: "outside" })
  })

  test("a matched finish takes its start's mark and class, not its own: with no mark of its own it is attributed, and a start without a mark leaves it qualified", () => {
    const w = world()
    const start = author(A, 5)
    const h0 = w.ref(w.iss(100, A, 5))
    const marks = [start]
    expect(o2(h0, marks, { eligible: true, position: at(8), matchedStart: { seq: 5, mark: start } })).toEqual({ verdict: "attributed", why: "matched" })
    expect(o2(h0, marks, { eligible: true, position: at(8), mark: start, matchedStart: { seq: 5, mark: null } })).toEqual({ verdict: "qualified", why: "uncertain" })
    expect(classifyFresh(h0, A, marks, { eligible: true, position: at(8), matchedStart: { seq: 5, mark: start } })).toBe("matched")
  })

  test("V5 the same history on a fresh route: the recurrence [A, B, A] leaves the start, the tie and the finish unestablished", () => {
    const w = world()
    const start = author(A, 5)
    const h0 = w.ref(w.iss(100, A, 5))
    const marks = [start, author(B, 6), author(A, 7, "explicit")]
    for (const candidate of [item(5, start), tie(A, 7), finish(8, start)]) expect(classifyFresh(h0, A, marks, candidate)).toBe("unestablished")
  })

  test("V7/V8 live A->B->A: H0 serves up to the detection mark (20 kept, 21 not); H2 is not separable, so only an explicit A tie at or below 31 is qualified and 35 is matched", () => {
    const w = world()
    const h0 = w.handle(w.iss(100, A, 10))
    expect(w.iss(200, B, 20, 21)).toMatchObject({ transition: "T4", g: 1 })
    const h2 = w.ref(w.iss(100, A, 30, 31))
    expect(h2).toMatchObject({ g: 2, state: "current" })
    const old = w.reg.resolve(h0)!
    expect(o2(old, [], tie(A, 20))).toEqual({ verdict: "attributed", why: "matched" })
    expect(o2(old, [], tie(A, 21))).toEqual({ verdict: "excluded", why: "outside" })
    expect(windowBounds(h2, [])).toEqual({ loM: null, upM: null, lo: 31, up: null })
    expect(o2(h2, [], tie(A, 25))).toEqual({ verdict: "qualified", why: "explicit-tie-below-lo" })
    expect(o2(h2, [], item(25, author(A, 25)))).toEqual({ verdict: "excluded", why: "outside" })
    expect(o2(h2, [], item(35, author(A, 35)))).toEqual({ verdict: "attributed", why: "matched" })
    const marks = [author(A, 15), author(A, 35)]
    expect(classifyFresh(h2, A, marks, item(15, marks[0]!))).toBe("unestablished") // the positional live downgrade
    expect(classifyFresh(h2, A, marks, item(35, marks[1]!))).toBe("matched")
  })

  test("V11 an optional miss at first issuance: no mark is contrary (F1), so eligible items are qualified and none is attributed", () => {
    const w = world()
    const h0 = w.ref(w.iss(100, null, 5))
    w.iss(100, A, 9)
    const marks = [author(A, 3), author(A, 7), author(B, 9)]
    expect(w.iss(100, B, 12)).toMatchObject({ transition: "T4" })
    const old = w.reg.resolve(h0.generations[0]!.handle)!
    expect(windowBounds(old, marks)).toEqual({ loM: null, upM: null, lo: null, up: 12 })
    for (const seq of [3, 7, 9]) expect(o2(old, marks, item(seq, marks[[3, 7, 9].indexOf(seq)]!))).toEqual({ verdict: "qualified", why: "uncertain" })
  })

  test("V30 F1: a missing fingerprint, or marks under another key, are never contrary: nothing is excluded and nothing attributed", () => {
    for (const cur of [null, ev("A", 100, K2)] as const) {
      const w = world()
      const r = w.ref(w.iss(100, cur, 25))
      const marks = [3, 5, 10, 40].map((seq) => author(A, seq))
      expect(windowBounds(r, marks)).toEqual({ loM: null, upM: null, lo: null, up: null })
      for (const m of marks) expect(o2(r, marks, item(m.subjectId as number, m))).toEqual({ verdict: "qualified", why: "uncertain" })
      expect(o2(r, marks, plan(12, A))).toEqual({ verdict: "qualified", why: "uncertain" })
    }
  })

  test("V13 E2: an unmarked row is qualified under both lifetimes when marks separate them; with G0 unmarked G1 is not separable and u is excluded while B's own tie is qualified", () => {
    const w = world()
    const marks = [author(A, 1), author(B, 3, "explicit")]
    const ha = w.ref(w.iss(100, A, 1))
    const hb = w.ref((w.iss(200, B, 3, 3)))
    const old = w.reg.resolve(ha.generations[0]!.handle)!
    expect(o2(old, marks, item(2, null))).toEqual({ verdict: "qualified", why: "uncertain" })
    expect(o2(old, marks, item(3, marks[1]!))).toEqual({ verdict: "excluded", why: "outside" }) // upM 3
    expect(windowOf(hb, marks)).toMatchObject({ kind: "window", loM: 1, lo: null, separable: true })
    expect(o2(hb, marks, item(2, null))).toEqual({ verdict: "qualified", why: "uncertain" })
    expect(o2(hb, marks, item(3, marks[1]!))).toEqual({ verdict: "attributed", why: "matched" })
    // Variant: G0 = (100, null) is not separable from G1.
    const v = world()
    v.iss(100, null, 1)
    const g1 = v.ref(v.iss(200, B, 3, 3))
    expect(windowOf(g1, marks)).toMatchObject({ kind: "window", loM: 1, lo: 3, separable: false })
    expect(o2(g1, marks, item(2, null))).toEqual({ verdict: "excluded", why: "outside" })
    expect(o2(g1, marks, item(3, marks[1]!))).toEqual({ verdict: "qualified", why: "explicit-tie-below-lo" })
  })

  test("sep(G) needs every earlier generation known, under G's key and different: an earlier fingerprint under another key leaves G unseparable", () => {
    const w = world()
    w.iss(100, ev("A", 100, K2), 1)
    const g1 = w.ref(w.iss(200, B, 3, 3))
    expect(windowOf(g1, [])).toMatchObject({ kind: "window", separable: false, lo: 3 })
  })

  test("V14 E3: a B mark before the issue and one after bound A on both sides", () => {
    const w = world()
    const h = w.ref(w.iss(100, A, 1))
    expect(windowBounds(h, [author(B, 1), author(A, 2), author(B, 4)])).toEqual({ loM: 1, upM: 4, lo: null, up: null })
  })

  test("V15 Plan and focus ledger_hw: with G0 unmarked only `up` applies; under G1 the three bounds apply and a legacy Plan is excluded", () => {
    const w = world()
    const x = ev("X", 100)
    const g0 = w.ref(w.iss(100, null, 10))
    const g1 = w.ref(w.iss(200, A, 20, 21))
    const marks = [author(x, 5), author(x, 40)]
    const old = w.reg.resolve(g0.generations[0]!.handle)!
    expect(windowBounds(old, marks)).toEqual({ loM: null, upM: null, lo: null, up: 20 })
    expect(o2(old, marks, plan(19, A))).toEqual({ verdict: "qualified", why: "uncertain" })
    expect(o2(old, marks, plan(20, A))).toEqual({ verdict: "excluded", why: "outside" })
    expect(windowBounds(g1, marks)).toEqual({ loM: 5, upM: 40, lo: 21, up: null })
    expect(o2(g1, marks, plan(21, A))).toEqual({ verdict: "excluded", why: "outside" })
    expect(o2(g1, marks, plan(22, A))).toEqual({ verdict: "attributed", why: "matched" })
    expect(o2(g1, marks, plan(40, A))).toEqual({ verdict: "excluded", why: "outside" })
    expect(o2(g1, marks, legacy)).toEqual({ verdict: "excluded", why: "outside" })
    expect(o2(old, marks, legacy)).toEqual({ verdict: "excluded", why: "outside" })
  })

  test("a contrary mark's own record, and a Plan saved at its high-water, sit on the loM edge: the record is outside, the Plan is inside", () => {
    const w = world()
    const r = w.ref(w.iss(100, A, 10))
    const marks = [author(B, 5)]
    expect(windowBounds(r, marks)).toEqual({ loM: 5, upM: null, lo: null, up: null })
    expect(o2(r, marks, item(5, marks[0]!))).toEqual({ verdict: "excluded", why: "outside" })
    expect(o2(r, marks, item(6, author(A, 6)))).toEqual({ verdict: "attributed", why: "matched" })
    expect(o2(r, marks, plan(5, A))).toEqual({ verdict: "attributed", why: "matched" })
    expect(o2(r, marks, plan(4, A))).toEqual({ verdict: "excluded", why: "outside" })
  })

  test("V15b no bound is not 0: with every bound none, a Plan at 0 and a legacy Plan are both inside", () => {
    const w = world()
    const r = w.ref(w.iss(100, A, 0))
    expect(windowBounds(r, [])).toEqual({ loM: null, upM: null, lo: null, up: null })
    expect(o2(r, [], plan(0, A))).toEqual({ verdict: "attributed", why: "matched" })
    expect(o2(r, [], legacy)).toEqual({ verdict: "qualified", why: "uncertain" })
  })

  test("V16 an unestablished history (one seq under two keys): W is empty on O2 and O3; fresh equal is unestablished, unequal stays different; a link is refused only for different", () => {
    const w = world()
    const r = w.ref(w.iss(100, A, 5))
    const marks = [author(A, 7), author(ev("B", 200, K2), 7), author(ev("Z", 100), 2)]
    expect(windowOf(r, marks)).toEqual({ kind: "unestablished" })
    expect(o2(r, marks, item(7, marks[0]!))).toEqual({ verdict: "excluded", why: "no-window" })
    expect(o3(r, marks, row(6, { id: ID, g: 0 }))).toEqual({ verdict: "excluded", why: "no-window" })
    const items = { equal: item(7, marks[0]!), unequal: item(2, marks[2]!), unmarked: item(3, null) }
    expect(Object.fromEntries(Object.entries(items).map(([k, i]) => [k, classifyFresh(r, A, marks, i)]))).toEqual({ equal: "unestablished", unequal: "different", unmarked: "unestablished" })
    expect(Object.fromEntries(Object.entries(items).map(([k, i]) => [k, sameSessionLink(r, A, marks, i)]))).toEqual({ equal: "link", unequal: "withheld", unmarked: "link" })
  })

  test("only a direct ledger author row of the Session is history: copied, ref, selection and Plan rows, and another Session's marks, never move a window or a classification", () => {
    const w = world()
    const r = w.ref(w.iss(100, A, 5))
    const noise = [copiedAuthor(B, 1), refMark(B, 2), selectionMark(B, 3), planMark(B, 4), author(B, 6, "none", "ses_other"), { ...author(B, 8), role: "selection" }, { ...author(B, 9), role: "ref:question_id" }]
    expect(windowBounds(r, noise)).toEqual({ loM: null, upM: null, lo: null, up: null })
    const real = [...noise, author(A, 7)]
    expect(classifyFresh(r, A, real, item(7, author(A, 7)))).toBe("matched")
    // A malformed qualifying row makes the history unestablished; a malformed row that does not qualify is only ignored.
    expect(windowOf(r, [...noise, { ...author(A, 9), fp: new Uint8Array(3) }])).toEqual({ kind: "unestablished" })
    expect(windowOf(r, [...noise, { ...copiedAuthor(A, 9), fp: new Uint8Array(3) }])).toMatchObject({ kind: "window" })
  })

  test("ineligible items are excluded first, whatever their position and mark", () => {
    const w = world()
    const r = w.ref(w.iss(100, A, 0))
    expect(o2(r, [], { ...item(1, author(A, 1)), eligible: false })).toEqual({ verdict: "excluded", why: "ineligible" })
    expect(o3(r, [], row(1, { id: ID, g: 0 }, { eligible: false }))).toEqual({ verdict: "excluded", why: "ineligible" })
  })

  test("a comparable mark that differs, inside the window, excludes a Plan item; another key is only qualified (O2 steps 3 and 5)", () => {
    const w = world()
    const r = w.ref(w.iss(100, A, 0))
    expect(o2(r, [], plan(3, B))).toEqual({ verdict: "excluded", why: "different" })
    expect(o2(r, [], plan(3, ev("A", 100, K2)))).toEqual({ verdict: "qualified", why: "uncertain" })
  })

  test("the F2 exception needs the item's own DIRECT author mark with basis explicit: a copied, implicit, Plan or unmarked item below lo stays excluded", () => {
    const w = world()
    w.iss(100, null, 1)
    const r = w.ref(w.iss(200, B, 5, 5)) // G1 unmarked G0: not separable, lo = 5
    const own = ev("B", 200)
    const attempt = (candidate: Item) => o2(r, [], candidate)
    expect(attempt(tie(own, 3))).toEqual({ verdict: "qualified", why: "explicit-tie-below-lo" })
    expect(attempt(item(3, author(own, 3, "implicit")))).toEqual({ verdict: "excluded", why: "outside" })
    expect(attempt(item(3, copiedAuthor(own, 3)))).toEqual({ verdict: "excluded", why: "outside" })
    expect(attempt(item(3, { ...author(own, 3, "explicit"), kind: "copied" }))).toEqual({ verdict: "excluded", why: "outside" })
    expect(attempt(item(3, { ...author(own, 3, "explicit"), role: "selection" }))).toEqual({ verdict: "excluded", why: "outside" })
    expect(attempt(item(3, author(A, 3, "explicit")))).toEqual({ verdict: "excluded", why: "outside" }) // an explicit tie of another lifetime
    expect(attempt(item(3, null))).toEqual({ verdict: "excluded", why: "outside" })
    expect(attempt(item(3, author(ev("B", 200, K2), 3, "explicit")))).toEqual({ verdict: "excluded", why: "outside" }) // comparable to nothing: another key
    expect(attempt({ eligible: true, position: { kind: "hw", hw: 3 }, mark: planMark(own, 3) })).toEqual({ verdict: "excluded", why: "outside" })
  })

  test("a failure of any other bound as well, even with an explicit tie, is excluded (the exception covers `lo` alone)", () => {
    const w = world()
    w.iss(100, null, 1)
    const r = w.ref(w.iss(200, B, 5, 5))
    const marks = [author(A, 4)] // A@4 is contrary to B at or below issuedHw 5: loM 4
    expect(windowBounds(r, marks)).toMatchObject({ loM: 4, lo: 5 })
    expect(o2(r, marks, tie(B, 3))).toEqual({ verdict: "excluded", why: "outside" }) // fails loM and lo
  })
})

describe("classifyWitnessRow: O3 (section 7.2, owner rulings F4 and V17b)", () => {
  test("V17 rows bound to {i,0}@3 and {i,1}@4 and an unbound row @5 under W = (0, 6): shown, excluded, qualified", () => {
    const w = world()
    const h0 = w.ref(w.iss(100, A, 0))
    w.iss(200, B, 6, 6)
    const old = w.reg.resolve(h0.generations[0]!.handle)!
    const marks = [author(B, 6)]
    expect(windowBounds(old, marks)).toEqual({ loM: null, upM: 6, lo: null, up: 6 })
    expect(o3(old, marks, row(3, { id: ID, g: 0 }))).toEqual({ verdict: "attributed", why: "matched" })
    expect(o3(old, marks, row(4, { id: ID, g: 1 }))).toEqual({ verdict: "excluded", why: "different" })
    expect(o3(old, marks, row(5, null))).toEqual({ verdict: "qualified", why: "uncertain" })
    expect(o3(old, marks, row(7, { id: ID, g: 0 }))).toEqual({ verdict: "excluded", why: "outside" }) // a binding never moves a row inside
    expect(o3(old, marks, row(4, { id: "ses_other", g: 0 }))).toEqual({ verdict: "excluded", why: "different" })
    expect(o3(old, marks, row(9, { id: ID, g: 0 }, { matchedStartSeq: 3 }))).toEqual({ verdict: "attributed", why: "matched" }) // a finish uses its start's position
  })

  test("V17b/V31 with G's fingerprint null a bound row is qualified, with or without a mark of its own, and an unbound row is excluded", () => {
    const w = world()
    const h0 = w.ref(w.iss(100, null, 5))
    expect(w.iss(100, A, 7)).toMatchObject({ transition: "T3" })
    const marks = [author(ev("X"), 9)]
    expect(o3(h0, marks, row(9, { id: ID, g: 0 }))).toEqual({ verdict: "qualified", why: "uncertain" })
    expect(o3(h0, [], row(9, { id: ID, g: 0 }))).toEqual({ verdict: "qualified", why: "uncertain" })
    expect(o3(h0, marks, row(9, null))).toEqual({ verdict: "excluded", why: "unbound" })
  })
})

// ARS-024 at 7bb8e39, section 7.2 "Instances with K off" (user decision 7a815ba3, option A) and "Refused replacement (O3)"; ARS-025 at f2863f3 hands the refused
// record's `created` to the row rule on every entry. The references come from the REAL registry given what an instance with K off reads: `captureFingerprint(null,
// ...)`, a null `cur` for every Session, so no generation has a fingerprint and W(G) has only its live bounds.
describe("classifyWitnessRow: an instance with K off (option A) and the refused-replacement row rule (section 7.2)", () => {
  const OFF = { tracking: false } as const
  const ON = { tracking: true } as const
  const CREATED = 100
  const noFingerprint = captureFingerprint(null, "slug", { id: ID, slug: "A", timeCreated: CREATED })

  /** K off: G0 (created 100) at hPre 5, closed by a replacement read at 20 that opens G1 (created 200) at hPost 22. W(G0) = (-, 20], W(G1) = (22, -). */
  function off() {
    const w = world()
    expect(noFingerprint).toBeNull()
    const h0 = w.handle(w.iss(CREATED, noFingerprint, 5))
    const g1 = w.ref(w.iss(200, noFingerprint, 20, 22))
    return { w, g0: w.reg.resolve(h0)!, g1 }
  }
  const classify = (reference: Reference, marks: readonly unknown[], r: WitnessRow, context?: Parameters<typeof classifyWitnessRow>[2]) =>
    classifyWitnessRow(prepareSession(reference, null, marks), r, context)
  const SHOWN = { verdict: "qualified", why: "uncertain" } as const
  const UNBOUND = { verdict: "excluded", why: "unbound" } as const
  const OUTSIDE = { verdict: "excluded", why: "outside" } as const

  test("the fixture is an instance with K off: no generation has a fingerprint, and W(G) is only the live bounds", () => {
    const { g0, g1 } = off()
    expect([g0.generations[0]!.fp, g0.generations[1]!.fp]).toEqual([null, null])
    expect(windowBounds(g0, [])).toEqual({ loM: null, upM: null, lo: null, up: 20 })
    expect(windowBounds(g1, [])).toEqual({ loM: null, upM: null, lo: 22, up: null })
  })

  test("an unbound witnessed row inside the observed window is shown qualified; one outside it is excluded, at both bounds and on both generations", () => {
    const { g0, g1 } = off()
    for (const seq of [1, 5, 19, 20]) expect(classify(g0, [], row(seq, null), OFF)).toEqual(SHOWN) // `p <= closeHw` keeps the tie at 20
    for (const seq of [21, 22, 400]) expect(classify(g0, [], row(seq, null), OFF)).toEqual(OUTSIDE)
    for (const seq of [1, 21, 22]) expect(classify(g1, [], row(seq, null), OFF)).toEqual(OUTSIDE) // `p > openHw`: the row at 22 is below the live lower bound
    for (const seq of [23, 24, 400]) expect(classify(g1, [], row(seq, null), OFF)).toEqual(SHOWN)
  })

  test("never attributed, with or without a mark of its own: marks do not move W(G) when G has no fingerprint (F1), so the window stays the live bounds", () => {
    const { g0, g1 } = off()
    const marks = [author(A, 7), author(B, 24)] // contrary to nothing: no generation has a fingerprint to differ from
    expect(windowBounds(g0, marks)).toEqual({ loM: null, upM: null, lo: null, up: 20 })
    expect(classify(g0, marks, row(7, null), OFF)).toEqual(SHOWN)
    expect(classify(g1, marks, row(24, null), OFF)).toEqual(SHOWN)
    for (const r of [row(7, null), row(10, null, { matchedStartSeq: 3 })]) expect(classify(g0, marks, r, OFF).verdict).not.toBe("attributed")
  })

  test("the same unbound rows under K on stay excluded (V17b), for every position inside the window: the instance's tracking decides, and omitting it is K on", () => {
    const { g0, g1 } = off()
    for (const seq of [1, 20]) {
      expect(classify(g0, [], row(seq, null), ON)).toEqual(UNBOUND)
      expect(classify(g0, [], row(seq, null))).toEqual(UNBOUND) // no context: the unchanged rule
      expect(classify(g0, [], row(seq, null), {})).toEqual(UNBOUND) // a context without `tracking`: also K on
    }
    expect(classify(g1, [], row(23, null), ON)).toEqual(UNBOUND)
    for (const seq of [21, 400]) expect(classify(g0, [], row(seq, null), ON)).toEqual(OUTSIDE) // the window is still decided first
  })

  test("a known fingerprint is unchanged by the tracking flag: an unbound row is qualified either way, and a bound row keeps its rule", () => {
    const w = world()
    const known = w.ref(w.iss(CREATED, A, 5))
    for (const context of [OFF, ON, undefined]) {
      expect(classify(known, [], row(9, null), context)).toEqual(SHOWN)
      expect(classify(known, [], row(9, { id: ID, g: 0 }), context)).toEqual({ verdict: "attributed", why: "matched" })
      expect(classify(known, [], row(9, { id: ID, g: 1 }), context)).toEqual({ verdict: "excluded", why: "different" })
    }
  })

  test("a bound row keeps its rule whatever the tracking flag says: bound to G qualified, to another generation or Session excluded, and the window still decides", () => {
    const { g0 } = off()
    for (const context of [OFF, ON, undefined]) {
      expect(classify(g0, [], row(3, { id: ID, g: 0 }), context)).toEqual(SHOWN) // F4: G has no fingerprint, so a bound row is qualified, never attributed
      expect(classify(g0, [], row(3, { id: ID, g: 1 }), context)).toEqual({ verdict: "excluded", why: "different" })
      expect(classify(g0, [], row(3, { id: "ses_other", g: 0 }), context)).toEqual({ verdict: "excluded", why: "different" })
      expect(classify(g0, [], row(21, { id: ID, g: 0 }), context)).toEqual(OUTSIDE) // a binding never moves a row inside
    }
  })

  test("finish rules are unchanged: a paired finish is placed by its start's seq, and ineligible rows, or an unestablished history, show nothing under K off", () => {
    const { g0 } = off()
    expect(classify(g0, [], row(99, null, { matchedStartSeq: 10 }), OFF)).toEqual(SHOWN) // the finish's own seq is outside; its start's is inside
    expect(classify(g0, [], row(10, null, { matchedStartSeq: 30 }), OFF)).toEqual(OUTSIDE) // and the other way round
    expect(classify(g0, [], row(99, null, { matchedStartSeq: 10 }), ON)).toEqual(UNBOUND)
    expect(classify(g0, [], row(5, null, { eligible: false }), OFF)).toEqual({ verdict: "excluded", why: "ineligible" })
    const duplicated = [author(A, 3), author(B, 3)] // a duplicate `seq`: the history is unestablished, so W(G) is empty
    expect(classify(g0, duplicated, row(5, null), OFF)).toEqual({ verdict: "excluded", why: "no-window" })
    expect(classify(g0, duplicated, row(5, { id: ID, g: 0 }), OFF)).toEqual({ verdict: "excluded", why: "no-window" })
  })

  describe("refused replacement: only the refused record's creation time is read, and it is compared with G's", () => {
    const REPLACED = { created: 200 } // the request's own refused record of X names another lifetime than G0 (created 100)

    test("a different time.created excludes every unbound row inside the window, with tracking off and with tracking on, even with a known fingerprint", () => {
      const { g0, g1 } = off()
      for (const context of [{ ...OFF, refused: REPLACED }, { ...ON, refused: REPLACED }, { refused: REPLACED }]) {
        for (const seq of [1, 20]) expect(classify(g0, [], row(seq, null), context)).toEqual(UNBOUND)
        expect(classify(g0, [], row(99, null, { matchedStartSeq: 10 }), context)).toEqual(UNBOUND)
        expect(classify(g1, [], row(23, null), { ...context, refused: { created: CREATED } })).toEqual(UNBOUND) // G1 was created at 200, so 100 is the different time there
        for (const seq of [21, 400]) expect(classify(g0, [], row(seq, null), context)).toEqual(OUTSIDE)
      }
      const w = world()
      const known = w.ref(w.iss(CREATED, A, 5))
      expect(classify(known, [], row(9, null), { tracking: false })).toEqual(SHOWN)
      expect(classify(known, [], row(9, null), { tracking: false, refused: REPLACED })).toEqual(UNBOUND)
      expect(classify(known, [], row(9, null), { tracking: true, refused: REPLACED })).toEqual(UNBOUND)
    })

    test("an equal time.created, or no record, leaves the rule unchanged (a replacement with both inputs unchanged stays undetectable)", () => {
      const { g0 } = off()
      for (const refused of [{ created: CREATED }, null, undefined]) {
        expect(classify(g0, [], row(5, null), { tracking: false, refused })).toEqual(SHOWN)
        expect(classify(g0, [], row(5, null), { tracking: true, refused })).toEqual(UNBOUND)
      }
    })

    test("a bound row keeps its rule under a refused replacement: it is not excluded by it", () => {
      const { g0 } = off()
      for (const tracking of [false, true]) {
        expect(classify(g0, [], row(5, { id: ID, g: 0 }), { tracking, refused: REPLACED })).toEqual(SHOWN)
        expect(classify(g0, [], row(5, { id: ID, g: 1 }), { tracking, refused: REPLACED })).toEqual({ verdict: "excluded", why: "different" })
      }
      const w = world()
      const known = w.ref(w.iss(CREATED, A, 5))
      expect(classify(known, [], row(9, { id: ID, g: 0 }), { tracking: true, refused: REPLACED })).toEqual({ verdict: "attributed", why: "matched" })
    })

    test("it reads the creation time alone: the fuller record the route holds (parentID, fork) is accepted and changes nothing, and a record is not mutated", () => {
      const { g0 } = off()
      const record = Object.freeze({ created: 200, parentID: "ses_parent", fork: true })
      expect(classify(g0, [], row(5, null), { tracking: false, refused: record })).toEqual(UNBOUND)
      const same = Object.freeze({ created: CREATED, parentID: null, fork: false })
      expect(classify(g0, [], row(5, null), { tracking: false, refused: same })).toEqual(SHOWN)
      const otherFamily = { ...same, parentID: "ses_other", fork: true }
      expect(classify(g0, [], row(5, null), { tracking: false, refused: otherFamily })).toEqual(SHOWN) // the family fields are never consulted
    })

    test("with K off every row is gone under a refused replacement: nothing is shown for a mixed set of unbound rows", () => {
      const { g0 } = off()
      const rows = [1, 5, 19, 20].map((seq) => classify(g0, [], row(seq, null), { tracking: false, refused: REPLACED }))
      expect(rows.every((v) => v.verdict === "excluded")).toBe(true)
      expect([1, 5, 19, 20].map((seq) => classify(g0, [], row(seq, null), { tracking: false }).verdict)).toEqual(["qualified", "qualified", "qualified", "qualified"])
    })

    test("a refused record whose creation time is not a safe count is a caller bug and is refused, naming the rule and never the value", () => {
      const { g0 } = off()
      for (const created of [Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY, 2 ** 53, "100", null, undefined]) {
        let thrown: unknown
        try { classify(g0, [], row(5, null), { tracking: false, refused: { created } as never }) } catch (error) { thrown = error }
        expect(thrown).toBeInstanceOf(TypeError)
        expect(String((thrown as Error).message)).toMatch(/^session window: /)
        expect(String((thrown as Error).message)).not.toContain(String(created))
      }
      expect(() => classify(g0, [], row(5, null), { tracking: false, refused: 5 as never })).toThrow(/refused/)
      expect(() => classify(g0, [], row(5, null), { tracking: "no" as never })).toThrow(/tracking/)
    })
  })

  test("classification writes nothing: the registry, the reference and the marks are unchanged, and no handle is looked up or minted", () => {
    const { w, g0 } = off()
    const size = w.reg.size()
    const before = JSON.stringify(g0, (_, v) => (v instanceof Uint8Array ? hex(v) : v))
    classify(g0, [], row(5, null), { tracking: false, refused: { created: 200 } })
    classify(g0, [], row(5, null), { tracking: false })
    expect(w.reg.size()).toEqual(size)
    expect(JSON.stringify(g0, (_, v) => (v instanceof Uint8Array ? hex(v) : v))).toBe(before)
    expect(w.reg.resolve(g0.generations[0]!.handle)).toEqual(g0)
  })
})

describe("classifyFresh (section 7.3)", () => {
  test("a missing current fingerprint is unestablished, and an item without a mark is unestablished", () => {
    const w = world()
    const r = w.ref(w.iss(100, A, 0))
    expect(classifyFresh(r, null, [author(A, 1)], item(1, author(A, 1)))).toBe("unestablished")
    expect(classifyFresh(r, A, [], item(1, null))).toBe("unestablished")
    expect(classifyFresh(r, A, [author(A, 1)], item(1, author(A, 1)))).toBe("matched")
    expect(classifyFresh(r, A, [author(B, 1)], item(1, author(B, 1)))).toBe("different")
  })

  test("V25 reporter after a real replacement: fresh does not downgrade a separable generation, and O2 attributes the report; with G0 unmarked fresh is unestablished and O2 is qualified only for an explicit tie", () => {
    const P = ev("P", 300, K1, T)
    const R = ev("R", 400, K1, T)
    const w = world()
    w.iss(300, P, 10, 10, T)
    const g1 = w.ref(w.iss(400, R, 20, 22, T))
    const marks = [author(P, 10, "none", T), author(R, 18, "none", T)]
    const report = item(18, marks[1]!)
    expect(classifyFresh(g1, R, marks, report)).toBe("matched")
    expect(windowBounds(g1, marks)).toEqual({ loM: 10, upM: null, lo: null, up: null })
    expect(o2(g1, marks, report)).toEqual({ verdict: "attributed", why: "matched" })
    const v = world()
    v.iss(300, null, 10, 10, T)
    const unmarked = v.ref(v.iss(400, R, 20, 22, T))
    expect(classifyFresh(unmarked, R, [marks[1]!], report)).toBe("unestablished")
    expect(o2(unmarked, [marks[1]!], report)).toEqual({ verdict: "excluded", why: "outside" })
    expect(o2(unmarked, [marks[1]!], item(18, author(R, 18, "explicit", T)))).toEqual({ verdict: "qualified", why: "explicit-tie-below-lo" })
  })
})

describe("controls and links (section 9 rules 1 and 2)", () => {
  const Q = ev("Q", 300, K1, T)
  const direct = (seq = 12): Row => author(Q, seq, "explicit", T)
  const record = (seq = 12, authorMark: unknown = direct(seq), extra: Partial<ControlRecord> = {}): ControlRecord => ({ eligible: true, position: at(seq), authorMark, ...extra })
  /** t's admission in this answer: `issue` then `resolve`, as an integration would. */
  function admit(w: ReturnType<typeof world>, cur: Evidence = Q, created = 300, hPre = 12) {
    const issued = w.iss(created, cur, hPre, hPre, T)
    return { issued, reference: issued.kind === "issued" ? w.reg.resolve(issued.handle) : undefined }
  }

  test("V22 first sight: T1 creates the generation and the control carries its handle; the final guard releases it", () => {
    const w = world()
    const marks = [direct()]
    const { issued, reference } = admit(w)
    const decision = decideControl({ issued, reference, cur: Q, marks, record: record() })
    expect(decision).toMatchObject({ kind: "decided", id: T, g: 0, handle: reference!.generations[0]!.handle })
    expect(releaseControl(decision, (h) => w.reg.current(h))).toBe("released")
  })

  test("V23 without support the decision is computed from the inputs and withheld; the same inputs with support are released", () => {
    const cases: [string, ControlRecord, readonly unknown[], Evidence, ControlWithheld][] = [
      ["ineligible", record(12, direct(), { eligible: false }), [direct()], Q, "record-ineligible"],
      ["K off: t is issued with no fingerprint, and so is the decision", record(), [direct()], null, "no-current-fingerprint"],
      ["no mark at r, and M(t) holds none at its seq", record(13, null), [direct()], Q, "no-direct-author-mark"],
      ["a Plan-position record carrying its own Plan row", { eligible: true, position: { kind: "hw", hw: 12 }, authorMark: planMark(Q, 12, T) }, [author(Q, 5, "explicit", T)], Q, "not-a-ledger-record"],
    ]
    for (const [name, rec, marks, cur, reason] of cases) {
      const w = world()
      const { issued, reference } = admit(w, cur)
      expect({ name, decision: decideControl({ issued, reference, cur, marks, record: rec }) }).toEqual({ name, decision: { kind: "withheld", reason } })
    }
    const w = world()
    const { issued, reference } = admit(w)
    expect(decideControl({ issued, reference, cur: Q, marks: [direct()], record: record() }).kind).toBe("decided")
  })

  test("per role, original versus copied: only a direct `author` row naming t supports a control; a copied author, ref, selection, Plan or another Session's row never does", () => {
    const unsupported: [string, Row][] = [
      ["copied author", { ...direct(), kind: "copied" }],
      ["ref:question_id", { ...direct(), role: "ref:question_id", kind: "copied", basis: null }],
      ["selection", { ...direct(), role: "selection", kind: "copied", basis: null }],
      ["another Session's author mark", author(ev("Q", 300, K1, "ses_x"), 12, "explicit", "ses_x")],
    ]
    for (const [name, mark] of unsupported) {
      const w = world()
      const { issued, reference } = admit(w)
      // M(t) holds none at seq 12 for these (the direct history of t has no mark there), as the Store's primary key makes it.
      expect({ name, decision: decideControl({ issued, reference, cur: Q, marks: [author(Q, 5, "explicit", T)], record: record(12, mark) }) })
        .toEqual({ name, decision: { kind: "withheld", reason: "no-direct-author-mark" } })
    }
  })

  test("V24 a conflict withholds: history [Q@3, P@8] with cur Q, r = Q@3 (recurrence) or r = P@8 (different)", () => {
    const P = ev("P", 300, K1, T)
    const marks = [author(Q, 3, "explicit", T), author(P, 8, "explicit", T)]
    for (const seq of [3, 8]) {
      const w = world()
      const { issued, reference } = admit(w)
      expect(decideControl({ issued, reference, cur: Q, marks, record: record(seq, marks[seq === 3 ? 0 : 1]) })).toEqual({ kind: "withheld", reason: "not-matched" })
    }
  })

  test("T3 withholds (a known cur on a generation whose first fingerprint was missing is unverified), as do T6 and T7", () => {
    const w = world()
    w.iss(300, null, 5, 5, T)
    const t3 = w.iss(300, Q, 8, 8, T)
    expect(t3).toMatchObject({ transition: "T3" })
    const reference = w.reg.resolve((t3 as { handle: string }).handle)
    expect(decideControl({ issued: t3, reference, cur: Q, marks: [direct()], record: record() })).toEqual({ kind: "withheld", reason: "issue-not-T1-T2-T4" })
    const stale: IssueOutcome = { kind: "stale", transition: "T7" }
    expect(decideControl({ issued: stale, reference: undefined, cur: null, marks: [direct()], record: record() })).toEqual({ kind: "withheld", reason: "issue-not-T1-T2-T4" })
  })

  test("V42 a stale observation (T6) of a target that was replaced and replaced back withholds the control", () => {
    const w = world()
    const A2 = ev("A", 100, K1, T)
    w.iss(100, A2, 5, 5, T)
    const p = w.take(5)
    w.iss(200, ev("B", 200, K1, T), 5, 5, T)
    w.iss(100, A2, 5, 5, T)
    const stale = w.issueWith(p, T, 100, A2)
    expect(stale).toEqual({ kind: "stale", transition: "T6" })
    expect(decideControl({ issued: stale, reference: undefined, cur: A2, marks: [author(A2, 7, "explicit", T)], record: record(7, author(A2, 7, "explicit", T)) })).toEqual({ kind: "withheld", reason: "issue-not-T1-T2-T4" })
  })

  test("V27 no inherited control: each answer decides on its own admission and an earlier release is never an input", () => {
    const w = world()
    const marks = [direct()]
    const first = admit(w)
    const again = admit(w)
    expect(again.issued).toMatchObject({ transition: "T2" })
    for (const { issued, reference } of [first, again]) expect(decideControl({ issued, reference, cur: Q, marks, record: record() }).kind).toBe("decided")
    // The function takes no earlier decision, and a target that this answer did not admit has no `issued` to decide on.
    expect(decideControl.length).toBe(1)
  })

  test("V27 input consistency: r's mark must be the one M(t) holds at its seq, and a record without one must find none; a disagreement throws", () => {
    const w = world()
    const { issued, reference } = admit(w)
    const marks = [direct()]
    const throwsConsistency = (rec: ControlRecord) => expect(() => decideControl({ issued, reference, cur: Q, marks, record: rec })).toThrow(/disagrees with the marks/)
    throwsConsistency(record(12, null)) // r unmarked, M(t) holds Q@12
    throwsConsistency(record(12, author(ev("P", 300, K1, T), 12, "explicit", T))) // r carries P, M(t) holds Q
    throwsConsistency(record(12, { ...direct(), kind: "copied" })) // r's mark is copied, M(t) holds a direct one at the same seq
    // An unestablished M(t) cannot be checked, and nothing classifies as matched.
    const duplicate = [author(Q, 12, "explicit", T), author(ev("Z", 300, K2, T), 12, "none", T)]
    expect(decideControl({ issued, reference, cur: Q, marks: duplicate, record: record() })).toEqual({ kind: "withheld", reason: "not-matched" })
  })

  test("the error names the broken rule and never a value", () => {
    const w = world()
    const { issued, reference } = admit(w)
    let message = ""
    try { decideControl({ issued, reference, cur: Q, marks: [direct()], record: record(12, null) }) } catch (error) { message = (error as Error).message }
    expect(message).not.toContain(hex(Q.fp))
    expect(message).not.toContain(T)
  })

  test("V27b final supersession guard: another answer gives t T4 between this answer's issue and its release", () => {
    const w = world()
    const { issued, reference } = admit(w)
    const decision = decideControl({ issued, reference, cur: Q, marks: [direct()], record: record() })
    expect(decision.kind).toBe("decided")
    w.iss(400, ev("R", 400, K1, T), 14, 14, T)
    expect(releaseControl(decision, (h) => w.reg.current(h))).toBe("withheld")
    expect(releaseControl({ kind: "withheld", reason: "not-matched" }, () => true)).toBe("withheld")
  })

  test("a target superseded by the time the evidence is decided is withheld without reading the guard; a reference that is not the issued one throws", () => {
    const w = world()
    const { issued } = admit(w)
    w.iss(400, ev("R", 400, K1, T), 14, 14, T)
    const reference = w.reg.resolve((issued as { handle: string }).handle)
    expect(decideControl({ issued, reference, cur: Q, marks: [direct()], record: record() })).toEqual({ kind: "withheld", reason: "superseded" })
    expect(() => decideControl({ issued, reference: undefined, cur: Q, marks: [direct()], record: record() })).toThrow(/not the one issued/)
    const stranger = { ...reference!, generations: [{ ...reference!.generations[0]!, handle: "f".repeat(64) }, ...reference!.generations.slice(1)] }
    expect(() => decideControl({ issued, reference: stranger, cur: Q, marks: [direct()], record: record() })).toThrow(/not the one issued/)
  })

  test("V43 a later mark for t as a NEW mark: the same fingerprint leaves r matched; a different one makes a conflict that withholds; r's own mark decides", () => {
    const w = world()
    const { issued, reference } = admit(w)
    const same = [direct(12), author(Q, 14, "none", T)]
    expect(decideControl({ issued, reference, cur: Q, marks: same, record: record(12, same[0]) }).kind).toBe("decided")
    const different = [direct(12), author(ev("Q2", 300, K1, T), 14, "none", T)]
    expect(decideControl({ issued, reference, cur: Q, marks: different, record: record(12, different[0]) })).toEqual({ kind: "withheld", reason: "not-matched" })
    // a Plan-position item carrying Q@12 is withheld whatever M(t) holds
    expect(decideControl({ issued, reference, cur: Q, marks: [author(Q, 5, "none", T)], record: { eligible: true, position: { kind: "hw", hw: 12 }, authorMark: planMark(Q, 12, T) } }))
      .toEqual({ kind: "withheld", reason: "not-a-ledger-record" })
  })

  test("a mark row that belongs to another record is rejected even with an EQUAL fingerprint (Q@14 offered for the record at 12, a Plan row for a ledger record, a ledger row for a Plan position)", () => {
    const marks = [direct(12), direct(14)]
    const w = world()
    const { issued, reference } = admit(w)
    const throwsOther = (rec: ControlRecord) => expect(() => decideControl({ issued, reference, cur: Q, marks, record: rec })).toThrow(/belongs to another record/)
    throwsOther(record(12, direct(14))) // equal fingerprint, the row at seq 14: it would decide and release before this check
    throwsOther(record(12, planMark(Q, 12, T)))
    throwsOther(record(12, { ...direct(12), subject: "plan" }))
    throwsOther({ eligible: true, position: { kind: "hw", hw: 12 }, authorMark: direct(12) })
    throwsOther({ eligible: true, position: { kind: "none" }, authorMark: direct(12) })
    expect(() => decideControl({ issued, reference, cur: Q, marks, record: record(12, "not a row") })).toThrow(/not a stored row/)
    // the same record with its own row is decided, so the rejection is about the row's subject and nothing else
    expect(decideControl({ issued, reference, cur: Q, marks, record: record(12, direct(12)) }).kind).toBe("decided")
    // and it is checked before any outcome of `issue` is read, so a stale answer cannot hide a caller bug
    expect(() => decideControl({ issued: { kind: "stale", transition: "T6" }, reference: undefined, cur: Q, marks, record: record(12, direct(14)) })).toThrow(/belongs to another record/)
  })

  test("V26 a same-Session link needs an eligible r whose class against the viewed cur is not different: an earlier lifetime's record with the same ID gets none", () => {
    const w = world()
    const r = w.ref(w.iss(100, A, 0))
    const marks = [author(A, 3), author(B, 2)]
    expect(sameSessionLink(r, A, marks, item(3, marks[0]!))).toBe("link")
    expect(sameSessionLink(r, A, marks, item(2, marks[1]!))).toBe("withheld")
    expect(sameSessionLink(r, A, marks, { ...item(3, marks[0]!), eligible: false })).toBe("withheld")
  })
})

describe("purity and input checks", () => {
  test("no function changes the registry, the reference or the marks", () => {
    const w = world()
    w.marks.push(author(B, 1))
    const h0 = w.handle(w.iss(100, A, 0))
    w.iss(100, A, 2, 2)
    const reference = w.reg.resolve(h0)!
    const marks = [author(B, 1), author(A, 3, "explicit")]
    const before = JSON.stringify([reference, marks], (_, v) => (v instanceof Uint8Array ? hex(v) : v))
    const size = w.reg.size()
    const snapshot = prepareSession(reference, A, marks)
    windowPrepared(snapshot)
    classifyUnderReference(snapshot, tie(A, 3))
    classifyWitnessRow(snapshot, row(1, { id: ID, g: 0 }))
    classifyPrepared(snapshot, tie(A, 3))
    linkPrepared(snapshot, tie(A, 3))
    expect(JSON.stringify([reference, marks], (_, v) => (v instanceof Uint8Array ? hex(v) : v))).toBe(before)
    expect(w.reg.size()).toEqual(size)
    expect(w.reg.resolve(h0)).toEqual(reference)
  })

  test("a reference that is not the registry's coherent output is refused rather than classified against", () => {
    const w = world()
    const r = w.ref(w.iss(100, A, 0))
    expect(() => windowOf({ ...r, generations: [] }, [])).toThrow(/no generation/)
    expect(() => windowOf({ ...r, g: 1 }, [])).toThrow(/no generation/)
    expect(() => windowOf({ ...r, generations: [{ ...r.generations[0]!, g: 1 }] }, [])).toThrow(/indexes/)
    const g1 = { ...r.generations[0]!, g: 1, openHw: null }
    expect(() => classifyFresh({ ...r, g: 1, generations: [r.generations[0]!, g1] }, A, [], item(1, null))).toThrow(/openHw/)
  })

  test("an empty window for an unestablished history is never turned into one by the caller's items", () => {
    const w = world()
    const r = w.ref(w.iss(100, A, 0))
    const dup = [author(A, 2), author(A, 2)]
    expect(windowOf(r, dup)).toEqual({ kind: "unestablished" })
    expect(windowOf(r, [{ ...author(A, 0) }])).toEqual({ kind: "unestablished" }) // seq below 1
  })
})

describe("prepareSession: history is prepared once per answer snapshot", () => {
  /** N direct marks of one Session, every row behind a read counter. A quadratic prepare shows as reads growing with N squared. */
  function counted(n: number, evidence: (seq: number) => NonNullable<Evidence>) {
    const reads = { count: 0 }
    const rows = Array.from({ length: n }, (_, i) => {
      const row = author(evidence(i + 1), i + 1)
      return new Proxy(row, { get(target, key) { reads.count++; return target[key as string] } })
    })
    return { rows, reads }
  }
  const mixed = (seq: number) => (seq % 97 === 0 ? B : A)

  test("preparing reads each stored row a bounded number of times, whatever the number of rows", () => {
    const perRow: number[] = []
    for (const n of [500, 2000]) {
      const w = world()
      const r = w.ref(w.iss(100, A, n))
      const { rows, reads } = counted(n, mixed)
      prepareSession(r, A, rows)
      perRow.push(reads.count / n)
    }
    expect(perRow[0]!).toBeLessThan(40)
    expect(perRow[1]!).toBeLessThan(40)
    expect(Math.abs(perRow[1]! - perRow[0]!)).toBeLessThan(1) // reads per row do not grow with the history
  })

  test("after preparing, no row is read again: classification, O3, links and controls all run with the rows revoked", () => {
    const w = world()
    const { issued, reference } = (() => { const o = w.iss(300, ev("Q", 300, K1, T), 12, 12, T); return { issued: o, reference: w.reg.resolve((o as { handle: string }).handle)! } })()
    const Qt = ev("Q", 300, K1, T)
    const rows = [author(Qt, 5, "none", T), author(Qt, 12, "explicit", T), author(Qt, 20, "none", T)]
    const { proxy, revoke } = Proxy.revocable(rows, {})
    const snapshot = prepareSession(reference, Qt, proxy)
    revoke()
    expect(() => proxy.length).toThrow() // the rows really are gone
    const eligible = (seq: number): Item => item(seq, rows[[5, 12, 20].indexOf(seq)]!)
    expect(windowPrepared(snapshot)).toMatchObject({ kind: "window" })
    expect(classifyUnderReference(snapshot, eligible(5)).verdict).toBe("attributed")
    expect(classifyWitnessRow(snapshot, row(5, { id: T, g: 0 })).verdict).toBe("attributed")
    expect(classifyPrepared(snapshot, eligible(12))).toBe("matched")
    expect(linkPrepared(snapshot, eligible(20))).toBe("link")
    expect(decidePrepared({ issued, snapshot, record: record(12, rows[1]) })).toMatchObject({ kind: "decided" })
    expect(() => decidePrepared({ issued, snapshot, record: record(12, direct(20)) })).toThrow(/another record/)
    expect(() => decidePrepared({ issued, snapshot, record: record(12, null) })).toThrow(/disagrees with the marks/) // M(t) still holds Q@12, from the prepared index
  })

  function record(seq = 12, authorMark: unknown = null): ControlRecord { return { eligible: true, position: at(seq), authorMark } }
  const direct = (seq: number): Row => author(ev("Q", 300, K1, T), seq, "explicit", T)

  test("a prepared snapshot is frozen and private: edits to the marks list, a later registry change, and a forged value change nothing", () => {
    const w = world()
    const h0 = w.handle(w.iss(100, A, 5))
    const reference = w.reg.resolve(h0)!
    const marks: Row[] = [author(A, 3), author(B, 6)]
    const snapshot = prepareSession(reference, A, marks)
    const before = [windowPrepared(snapshot), classifyPrepared(snapshot, item(3, marks[0]!)), classifyUnderReference(snapshot, item(7, author(A, 7))), classifyUnderReference(snapshot, item(4, author(A, 4)))]
    marks.splice(0, marks.length, author(A, 1), author(A, 2)) // the caller reuses its list
    ;(reference.generations[0]!.fp as Uint8Array)[0]! ^= 0xff // and edits the bytes of the reference it passed
    w.iss(200, B, 9, 9) // a later answer supersedes the generation
    expect(Object.isFrozen(snapshot)).toBe(true)
    expect(Object.isFrozen(windowPrepared(snapshot))).toBe(true)
    expect([windowPrepared(snapshot), classifyPrepared(snapshot, item(3, author(A, 3))), classifyUnderReference(snapshot, item(7, author(A, 7))), classifyUnderReference(snapshot, item(4, author(A, 4)))]).toEqual(before)
    expect(before[3]).toEqual({ verdict: "attributed", why: "matched" })
    expect(() => windowPrepared({ id: ID, g: 0 })).toThrow(/not made by prepareSession/)
    expect(() => classifyPrepared(Object.freeze({ ...snapshot }), item(3, null))).toThrow(/not made by prepareSession/)
  })

  test("a duplicate seq is found before the key filter: two rows at one seq under two OTHER keys still make the history unestablished", () => {
    const w = world()
    const r = w.ref(w.iss(100, A, 5))
    const K3 = Uint8Array.from({ length: 32 }, (_, i) => (i * 7 + 3) & 255)
    const marks = [author(ev("X", 100, K2), 7), author(ev("Y", 100, K3), 7), author(A, 2)]
    const snapshot = prepareSession(r, A, marks)
    expect(windowPrepared(snapshot)).toEqual({ kind: "unestablished" })
    expect(classifyPrepared(snapshot, item(2, marks[2]!))).toBe("unestablished")
    expect(classifyUnderReference(snapshot, item(2, marks[2]!))).toEqual({ verdict: "excluded", why: "no-window" })
  })

  test("a control's current-handle release check is unchanged: decided on the issued generation, withheld by the guard once another answer supersedes it", () => {
    const w = world()
    const Qt = ev("Q", 300, K1, T)
    const issued = w.iss(300, Qt, 12, 12, T)
    const snapshot = prepareSession(w.reg.resolve((issued as { handle: string }).handle)!, Qt, [direct(12)])
    const decision = decidePrepared({ issued, snapshot, record: record(12, direct(12)) })
    expect(releaseControl(decision, (h) => w.reg.current(h))).toBe("released")
    w.iss(400, ev("R", 400, K1, T), 14, 14, T)
    expect(releaseControl(decision, (h) => w.reg.current(h))).toBe("withheld")
    // The snapshot is an answer-time copy: it still sees g0 as last, so only the release guard (above) can know about the later change.
    expect(decidePrepared({ issued, snapshot, record: record(12, direct(12)) }).kind).toBe("decided")
  })

  test("coarse bulk guard: 20,000 marks, 20,000 fresh classifications and 2,000 controls finish well inside a bound that a per-item history rebuild (about 6 ms each here) could not meet", () => {
    const n = 20000
    const w = world()
    const Qt = ev("Q", 300, K1, T)
    const issued = w.iss(300, Qt, n, n, T)
    const reference = w.reg.resolve((issued as { handle: string }).handle)!
    const rows = Array.from({ length: n }, (_, i) => author(Qt, i + 1, "explicit", T))
    const started = performance.now()
    const snapshot = prepareSession(reference, Qt, rows)
    let matched = 0
    for (let i = 0; i < n; i++) if (classifyPrepared(snapshot, item(i + 1, rows[i]!)) === "matched") matched++
    let decided = 0
    for (let i = 0; i < 2000; i++) if (decidePrepared({ issued, snapshot, record: record(i + 1, rows[i]) }).kind === "decided") decided++
    const elapsed = performance.now() - started
    expect(matched).toBe(n)
    expect(decided).toBe(2000)
    expect(elapsed).toBeLessThan(5000)
  })
})
