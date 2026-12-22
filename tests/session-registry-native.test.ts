// ARS-024 (a0d6cb6) sections 2-5, 10 and 13, isolated production module `src/session-registry.ts`: real code on supplied inputs only.
// No route, Store, key source, window or release check exists here. Fingerprints are the real `captureFingerprint` over fixed keys and made-up
// rows (so a label names one (id, slug, created) tuple, as section 10 requires); the ledger high-water mark, the intervening-mark probe and the
// handle source are supplied. The expectations are the specification's own vectors, restated against this module. They are not imported from, and
// do not depend on, the pure model (`tests/ars024`).
import { describe, expect, test } from "bun:test"
import {
  captureFingerprint, createSessionRegistry,
  type AdmittedRead, type AnswerOutcome, type Evidence, type IssueOutcome, type LookupState, type MarksProbe, type MarksSince, type Observation, type ReadScope, type Reference, type ScopedRead, type SessionRegistry,
} from "../src/session-registry.js"
import { computeSessionFingerprint } from "../src/session-fingerprint.js"

const K1 = Uint8Array.from({ length: 32 }, (_, i) => i)
const K2 = Uint8Array.from({ length: 32 }, (_, i) => 255 - i)
const ID = "ses_i"
const hex = (bytes: Uint8Array | null) => (bytes === null ? null : Buffer.from(bytes).toString("hex"))

/** A real fingerprint of the lifetime (id, slug, created). Evidence the module under test did not make. */
function ev(slug: string, created = 100, key: Uint8Array = K1, id = ID): NonNullable<Evidence> {
  const evidence = captureFingerprint(key, "slug", { id, slug, timeCreated: created })
  if (evidence === null) throw new Error("fixture: no fingerprint")
  return evidence
}
const A = ev("A")
const B = ev("B", 200)
const A_UNDER_K2 = ev("A", 100, K2)

type Mark = { id: string; seq: number; evidence: NonNullable<Evidence> }

/** One owner lifetime with a controllable ledger high-water mark, handle source and direct-mark list (the Store probe of section 3, restated). */
function world(options: { mint?: () => string; signal?: AbortSignal } = {}) {
  const abort = new AbortController()
  const signal = options.signal ?? abort.signal
  let hw = 0
  let counter = 0
  const marks: Mark[] = []
  const probes: { id: string; baseline: { fp: Uint8Array; keyId: Uint8Array; hw: number }; hPre: number }[] = []
  let override: ((id: string) => MarksProbe) | undefined
  const marksSince: MarksSince = (id, baseline, hPre) => {
    probes.push({ id, baseline, hPre })
    if (override !== undefined) return override(id)
    const contrary = marks.some((m) => m.id === id && m.seq > baseline.hw && m.seq <= hPre && hex(m.evidence.keyId) === hex(baseline.keyId) && hex(m.evidence.fp) !== hex(baseline.fp))
    return contrary ? "contrary" : "clear"
  }
  const reg = createSessionRegistry({ signal, ledgerBoundary: () => hw, mint: options.mint ?? (() => (++counter).toString(16).padStart(64, "0")) })
  const handles = new Set<string>()
  /** I6: a generation that has been seen `local` is `local` in every later look. */
  const wasLocal = new Set<string>()
  /** The registry invariants are checked after an answer, on every ID it issued. */
  const settle = (outcome: AnswerOutcome): AnswerOutcome => {
    if (outcome.kind === "issued") {
      for (const issued of outcome.byId.values()) {
        if (issued.kind !== "issued") continue
        const reference = reg.resolve(issued.handle)!
        invariants(reference)
        for (const gen of reference.generations) {
          if (wasLocal.has(gen.handle) && !gen.local) throw new Error("invariant broken: local went back to false (I6)")
          if (gen.local) wasLocal.add(gen.handle)
          handles.add(gen.handle)
        }
      }
    }
    return outcome
  }
  const w = {
    reg, abort, marks, probes,
    setHw: (value: number) => { hw = value },
    probeAs: (fn: ((id: string) => MarksProbe) | undefined) => { override = fn },
    /** One native read begins: the pair is taken at `at`, with no await between (I3a). */
    take: (at: number): Observation => { hw = at; return reg.observe() },
    read: (observation: Observation, created: number, cur: Evidence, extra: { id?: string; lookup?: LookupState } = {}): AdmittedRead =>
      ({ id: extra.id ?? ID, created, cur, lookup: extra.lookup ?? (cur === null ? "absent" : "slug"), observation }),
    /** One answer through today's admission (every read `readable-here`). */
    answer: (reads: readonly AdmittedRead[], hPost = Math.max(0, ...reads.map((r) => r.observation.hPre))): AnswerOutcome =>
      settle(reg.issueAnswer({ reads, hPost, marksSince })),
    /** One answer whose reads name their scope. */
    answerScoped: (reads: readonly ScopedRead[], hPost = Math.max(0, ...reads.map((r) => r.observation.hPre))): AnswerOutcome =>
      settle(reg.issueScopedAnswer({ reads, hPost, marksSince })),
    /** A one-ID answer; fails the test unless the answer was released. */
    one: (observation: Observation, created: number, cur: Evidence, hPost?: number, extra: { id?: string; lookup?: LookupState } = {}): IssueOutcome =>
      issuedOnly(w.answer([w.read(observation, created, cur, extra)], hPost), extra.id ?? ID),
    allHandlesDistinct: () => handles.size,
  }
  return w
}

function issuedOnly(outcome: AnswerOutcome, id = ID): IssueOutcome {
  if (outcome.kind !== "issued") throw new Error(`expected an issued answer, got ${outcome.kind}`)
  const result = outcome.byId.get(id)
  if (result === undefined) throw new Error("no result for the ID")
  return result
}
/** An issued outcome that carries a handle. */
function handleOf(outcome: IssueOutcome): string {
  if (outcome.kind !== "issued") throw new Error(`expected a handle, got ${outcome.transition}`)
  return outcome.handle
}

/** I1 and I2 as far as they are observable: the generation list is a chain. Plain throws, so the exhaustive runs stay cheap. */
function invariants(reference: Reference): void {
  const list = reference.generations
  const must = (ok: boolean, what: string) => { if (!ok) throw new Error(`invariant broken: ${what}`) }
  list.forEach((gen, i) => {
    must(gen.g === i, "g is the index")
    must((gen.closeHw === null) === (i === list.length - 1), "only the last generation is open")
    must((gen.openHw === null) === (i === 0), "every generation after the first has openHw")
    must(gen.lastObs >= gen.obs, "lastObs never below obs")
    must(gen.closeHw === null || gen.closeHw >= gen.issuedHw, "closeHw never below issuedHw")
    must(gen.openHw === null || gen.openHw >= list[i - 1]!.closeHw!, "openHw never below the previous closeHw")
    must((gen.cmpFp === null) === (gen.cmpKeyId === null) && (gen.cmpFp === null) === (gen.cmpHw === null), "the baseline is whole or absent")
    must((gen.fp === null) === (gen.keyId === null), "a fingerprint has its key ID")
    must(/^[0-9a-f]{64}$/.test(gen.handle), "the handle is 64 hex characters")
    must(typeof gen.local === "boolean", "local is a boolean")
  })
}

// ------------------------------------------------------------------------------------------------------------------------------------------
describe("captureFingerprint", () => {
  const ROW = { id: "ses_abc", slug: "quiet-forest", timeCreated: 1700000000123 }
  const KEY = Uint8Array.from({ length: 32 }, (_, i) => i)

  test("the known answer of the fingerprint module's own independent vector", () => {
    const evidence = captureFingerprint(KEY, "slug", ROW)!
    expect(hex(evidence.fp)).toBe("1ff91ca53848723e32dab147c95f392e9538538c70cded96cb2e2048ac69332f")
    expect(hex(evidence.keyId)).toBe("571ec73a03bdca92")
  })

  test("gives exactly what computeSessionFingerprint gives, and nothing for what it refuses", () => {
    for (const row of [ROW, { ...ROW, slug: "grønn-sky😀" }, { ...ROW, timeCreated: 0 }, { ...ROW, slug: "" }, { ...ROW, id: "bad id" }, { ...ROW, timeCreated: -1 }, { ...ROW, slug: "x\0" }]) {
      const direct = computeSessionFingerprint(KEY, row)
      const captured = captureFingerprint(KEY, "slug", row)
      if (direct.kind === "fingerprint") expect(captured).toEqual({ fp: direct.fingerprint.fp, keyId: direct.fingerprint.keyId })
      else expect(captured).toBeNull()
    }
  })

  test.each([
    ["K is off", () => captureFingerprint(null, "slug", ROW)],
    ["the lookup is absent", () => captureFingerprint(KEY, "absent", ROW)],
    ["the lookup is a mismatch", () => captureFingerprint(KEY, "mismatch", ROW)],
    ["there is no row", () => captureFingerprint(KEY, "slug", null)],
    ["the key is 31 bytes", () => captureFingerprint(new Uint8Array(31), "slug", ROW)],
  ])("null when %s", (_name, run) => {
    expect(run()).toBeNull()
  })

  test("U+FFFD is refused wherever it stands: one slug rule for the direct mark and the generation", () => {
    for (const slug of ["\uFFFD", "\uFFFDfox", "br\uFFFDve-fox", "brave-fox\uFFFD", "\uFFFD\uFFFD\uFFFD", "😀\uFFFD"]) {
      expect(captureFingerprint(KEY, "slug", { ...ROW, slug })).toBeNull()
      expect(computeSessionFingerprint(KEY, { ...ROW, slug }).kind).toBe("none")
    }
    for (const slug of ["\uFFFC", "\uFFFE", "\uFFFF", "a\u{10000}b"]) expect(captureFingerprint(KEY, "slug", { ...ROW, slug })).not.toBeNull()
  })

  test("returns fresh copies, reads only the three row fields, and leaves the key alone", () => {
    const key = Uint8Array.from(KEY)
    const first = captureFingerprint(key, "slug", ROW)!
    first.fp.fill(0)
    first.keyId.fill(0)
    expect(hex(captureFingerprint(key, "slug", { ...ROW, extra: "ignored" } as typeof ROW)!.fp)).toBe("1ff91ca53848723e32dab147c95f392e9538538c70cded96cb2e2048ac69332f")
    expect(hex(key)).toBe(hex(KEY))
  })
})

// ------------------------------------------------------------------------------------------------------------------------------------------
describe("observe: one observation pair per native read (I3a)", () => {
  test("startObs counts up from 0 and hPre is the ledger mark read at that moment", () => {
    const w = world()
    expect(w.take(0)).toEqual({ startObs: 0, hPre: 0 })
    expect(w.take(5)).toEqual({ startObs: 1, hPre: 5 })
    expect(w.take(5)).toEqual({ startObs: 2, hPre: 5 })
    expect(Object.isFrozen(w.take(9))).toBe(true)
  })

  test("the ledger is read once per observation, inside observe and nowhere else", () => {
    let reads = 0
    const reg = createSessionRegistry({ signal: new AbortController().signal, ledgerBoundary: () => ++reads })
    expect(reads).toBe(0)
    reg.observe()
    reg.observe()
    expect(reads).toBe(2)
    reg.issueAnswer({ reads: [], hPost: 9, marksSince: () => "clear" })
    reg.resolve("0".repeat(64))
    reg.current("0".repeat(64))
    reg.size()
    expect(reads).toBe(2)
  })

  test("a high-water mark below an earlier observation's is refused and consumes no number (V32)", () => {
    const w = world()
    w.take(10)
    w.setHw(6)
    expect(() => w.reg.observe()).toThrow(RangeError)
    w.setHw(10)
    expect(w.reg.observe().startObs).toBe(1)
  })

  test.each([["negative", -1], ["fraction", 1.5], ["NaN", NaN], ["unsafe", 2 ** 53], ["string", "5" as unknown as number]])("an unusable ledger value (%s) is refused and consumes no number", (_name, value) => {
    const w = world()
    w.take(0)
    w.setHw(value)
    expect(() => w.reg.observe()).toThrow(TypeError)
    w.setHw(0)
    expect(w.reg.observe().startObs).toBe(1)
  })

  test("a failing ledger read propagates and consumes no number", () => {
    let fail = false
    const reg = createSessionRegistry({ signal: new AbortController().signal, ledgerBoundary: () => { if (fail) throw new Error("busy"); return 3 } })
    reg.observe()
    fail = true
    expect(() => reg.observe()).toThrow("busy")
    fail = false
    expect(reg.observe().startObs).toBe(1)
  })
})

// ------------------------------------------------------------------------------------------------------------------------------------------
describe("T1: the first sight of a lifetime", () => {
  test("writes the generation as section 2 says, with a baseline when the fingerprint is known", () => {
    const w = world()
    const out = w.one(w.take(41), 100, A)
    expect(out).toMatchObject({ kind: "issued", transition: "T1", g: 0 })
    const gen = w.reg.resolve(handleOf(out))!.generations[0]!
    expect(gen).toMatchObject({ g: 0, handle: handleOf(out), created: 100, issuedHw: 41, obs: 0, lastObs: 0, cmpHw: 41, openHw: null, closeHw: null })
    expect([hex(gen.fp), hex(gen.keyId), hex(gen.cmpFp), hex(gen.cmpKeyId)]).toEqual([hex(A.fp), hex(A.keyId), hex(A.fp), hex(A.keyId)])
  })

  test("with no fingerprint (an optional miss, or K off) the generation has no fingerprint and no baseline", () => {
    const w = world()
    const gen = w.reg.resolve(handleOf(w.one(w.take(5), 100, null)))!.generations[0]!
    expect([gen.fp, gen.keyId, gen.cmpFp, gen.cmpKeyId, gen.cmpHw]).toEqual([null, null, null, null, null])
    expect(gen.issuedHw).toBe(5)
  })

  test("one handle per lifetime: different IDs get different handles, and the handle resolves back to its ID", () => {
    const w = world()
    const o = w.take(1)
    const outcome = w.answer([w.read(o, 100, ev("x", 100, K1, "ses_a"), { id: "ses_a" }), w.read(o, 300, ev("y", 300, K1, "ses_b"), { id: "ses_b" })])
    const [a, b] = ["ses_a", "ses_b"].map((id) => handleOf(issuedOnly(outcome, id)))
    expect(a).not.toBe(b)
    expect([w.reg.resolve(a!)!.id, w.reg.resolve(b!)!.id]).toEqual(["ses_a", "ses_b"])
    expect(w.reg.size()).toEqual({ ids: 2, generations: 2 })
  })

  test("the registry keeps its own copy of the fingerprint it was given", () => {
    const w = world()
    const mine = { fp: Uint8Array.from(A.fp), keyId: Uint8Array.from(A.keyId) }
    const h = handleOf(w.one(w.take(0), 100, mine))
    mine.fp.fill(0)
    mine.keyId.fill(0)
    expect(hex(w.reg.resolve(h)!.generations[0]!.fp)).toBe(hex(A.fp))
  })
})

describe("T2 and T3: the same lifetime again", () => {
  test("V3b: no intervening mark: the same handle, and only lastObs moves", () => {
    const w = world()
    w.marks.push({ id: ID, seq: 1, evidence: A })
    const h0 = handleOf(w.one(w.take(0), 100, A))
    const before = w.reg.resolve(h0)!.generations[0]!
    const again = w.one(w.take(2), 100, A)
    expect(again).toMatchObject({ kind: "issued", transition: "T2", handle: h0, g: 0 })
    const after = w.reg.resolve(h0)!.generations[0]!
    expect(after).toEqual({ ...before, lastObs: 1 })
    expect(w.reg.size()).toEqual({ ids: 1, generations: 1 })
  })

  test("lastObs is the highest startObs seen, whatever order the answers arrive in", () => {
    const w = world()
    const h0 = handleOf(w.one(w.take(0), 100, A))
    const [o1, o2] = [w.take(0), w.take(0)]
    w.one(o2, 100, A)
    expect(w.reg.resolve(h0)!.generations[0]!.lastObs).toBe(o2.startObs)
    w.one(o1, 100, A)
    expect(w.reg.resolve(h0)!.generations[0]!.lastObs).toBe(o2.startObs)
  })

  test("V10: a missing fingerprint after a known one is unverified, not a change: T3, the same handle, nothing else moves", () => {
    const w = world()
    const h0 = handleOf(w.one(w.take(10), 100, A))
    const before = w.reg.resolve(h0)!.generations[0]!
    const out = w.one(w.take(12), 100, null)
    expect(out).toMatchObject({ kind: "issued", transition: "T3", handle: h0, g: 0 })
    expect(w.reg.resolve(h0)!.generations[0]).toEqual({ ...before, lastObs: 1 })
  })

  test("V12: the same fingerprint under another key cannot be compared: T3", () => {
    const w = world()
    const h0 = handleOf(w.one(w.take(5), 100, A))
    const out = w.one(w.take(9), 100, A_UNDER_K2)
    expect(out).toMatchObject({ kind: "issued", transition: "T3", handle: h0 })
    expect(w.probes).toHaveLength(1)
    expect(hex(w.reg.resolve(h0)!.generations[0]!.cmpKeyId)).toBe(hex(A.keyId))
  })

  test("V11: a lifetime first seen without a fingerprint keeps fp null; its first known fingerprint is only a baseline; a later different one is a change", () => {
    const w = world()
    for (const seq of [3, 7]) w.marks.push({ id: ID, seq, evidence: A })
    w.marks.push({ id: ID, seq: 9, evidence: ev("B", 100) })
    const h0 = handleOf(w.one(w.take(5), 100, null))
    expect(w.one(w.take(9), 100, A)).toMatchObject({ transition: "T3", handle: h0 })
    const g0 = w.reg.resolve(h0)!.generations[0]!
    expect([g0.fp, g0.keyId, hex(g0.cmpFp), g0.cmpHw, g0.issuedHw]).toEqual([null, null, hex(A.fp), 9, 5])
    const third = w.one(w.take(12), 100, ev("B", 100), 12)
    expect(third).toMatchObject({ kind: "issued", transition: "T4", g: 1 })
    const gens = w.reg.resolve(handleOf(third))!.generations
    expect(gens.map((g) => [g.closeHw, g.openHw, g.issuedHw])).toEqual([[12, null, 5], [null, 12, 12]])
    expect(w.probes).toHaveLength(0)
  })

  test("F3: a T3 that is not the newest observation sets no baseline; the next newest one does", () => {
    const w = world()
    const h0 = handleOf(w.one(w.take(1), 100, null))
    const [older, newer] = [w.take(2), w.take(2)]
    expect(w.one(newer, 100, null)).toMatchObject({ transition: "T3", handle: h0 })
    expect(w.one(older, 100, A)).toMatchObject({ transition: "T3", handle: h0 })
    const g0 = w.reg.resolve(h0)!.generations[0]!
    expect([g0.cmpFp, g0.cmpKeyId, g0.cmpHw, g0.lastObs]).toEqual([null, null, null, newer.startObs])
    expect(w.one(w.take(3), 100, A)).toMatchObject({ transition: "T3", handle: h0 })
    expect([hex(w.reg.resolve(h0)!.generations[0]!.cmpFp), w.reg.resolve(h0)!.generations[0]!.cmpHw]).toEqual([hex(A.fp), 3])
  })

  test("a T3 never attributes retroactively: fp, issuedHw, obs and creation stay as first written (I2)", () => {
    const w = world()
    const h0 = handleOf(w.one(w.take(4), 100, null))
    const first = w.reg.resolve(h0)!.generations[0]!
    for (let i = 0; i < 5; i++) w.one(w.take(10 + i), 100, A)
    const after = w.reg.resolve(h0)!.generations[0]!
    expect([after.fp, after.keyId, after.issuedHw, after.obs, after.created, after.handle]).toEqual([first.fp, first.keyId, first.issuedHw, first.obs, first.created, first.handle])
  })
})

describe("T4: a detected change", () => {
  test("V7: A to B to A gives three generations and three handles; each change closes the one before at its own hPre and opens the next at hPost", () => {
    const w = world()
    const h0 = handleOf(w.one(w.take(10), 100, A))
    const second = w.one(w.take(20), 200, B, 21)
    const h1 = handleOf(second)
    expect(second).toMatchObject({ transition: "T4", g: 1, superseded: { handle: h0, g: 0 } })
    const third = w.one(w.take(30), 100, A, 31)
    const h2 = handleOf(third)
    expect(third).toMatchObject({ transition: "T4", g: 2, superseded: { handle: h1, g: 1 } })
    expect(new Set([h0, h1, h2]).size).toBe(3)
    const gens = w.reg.resolve(h2)!.generations
    expect(gens.map((g) => [g.g, g.created, g.issuedHw, g.openHw, g.closeHw])).toEqual([[0, 100, 10, null, 20], [1, 200, 20, 21, 30], [2, 100, 30, 31, null]])
    expect(w.reg.resolve(h0)).toMatchObject({ g: 0, state: "superseded" })
    expect(w.reg.resolve(h1)).toMatchObject({ g: 1, state: "superseded" })
    expect(w.reg.resolve(h2)).toMatchObject({ g: 2, state: "current" })
    expect([w.reg.current(h0), w.reg.current(h1), w.reg.current(h2)]).toEqual([false, false, true])
  })

  test("V9: a same-time slug change is a change: the old handle is superseded", () => {
    const w = world()
    const h0 = handleOf(w.one(w.take(10), 100, A))
    const out = w.one(w.take(11), 100, ev("A2"), 11)
    expect(out).toMatchObject({ transition: "T4", g: 1 })
    expect(w.reg.current(h0)).toBe(false)
  })

  test("a different creation time is a change even with no fingerprint on either side", () => {
    const w = world()
    const h0 = handleOf(w.one(w.take(1), 100, null))
    expect(w.one(w.take(2), 101, null, 2)).toMatchObject({ transition: "T4", g: 1 })
    expect(w.reg.current(h0)).toBe(false)
    expect(w.probes).toHaveLength(0)
  })

  test("V3: an intervening contrary mark makes an equal fingerprint a change; the old generation keeps issuedHw 0", () => {
    const w = world()
    w.marks.push({ id: ID, seq: 1, evidence: ev("B", 100) })
    const h0 = handleOf(w.one(w.take(0), 100, A))
    const out = w.one(w.take(2), 100, A, 2)
    expect(out).toMatchObject({ transition: "T4", g: 1, superseded: { handle: h0, g: 0 } })
    const gens = w.reg.resolve(handleOf(out))!.generations
    expect(gens.map((g) => [g.issuedHw, g.closeHw, g.openHw, g.cmpHw])).toEqual([[0, 2, null, 0], [2, null, 2, 2]])
    expect(w.probes).toHaveLength(1)
  })

  test("a contrary mark is a change even when the fingerprint read now is missing", () => {
    const w = world()
    w.marks.push({ id: ID, seq: 1, evidence: ev("B", 100) })
    w.one(w.take(0), 100, A)
    expect(w.one(w.take(2), 100, null, 2)).toMatchObject({ transition: "T4", g: 1 })
  })

  test("a mark at or below the baseline mark, or under another key, is not contrary", () => {
    const w = world()
    w.marks.push({ id: ID, seq: 3, evidence: ev("B", 100) }, { id: ID, seq: 5, evidence: ev("B", 100, K2) })
    const h0 = handleOf(w.one(w.take(3), 100, A))
    expect(w.one(w.take(8), 100, A)).toMatchObject({ transition: "T2", handle: h0 })
  })

  test("T4 needs hPost: an answer whose hPost is below an observation's hPre is refused before anything is written", () => {
    const w = world()
    w.one(w.take(10), 100, A)
    const o = w.take(20)
    expect(() => w.answer([w.read(o, 200, B)], 19)).toThrow(TypeError)
    expect(w.reg.size()).toEqual({ ids: 1, generations: 1 })
    expect(w.one(o, 200, B, 20)).toMatchObject({ transition: "T4" })
  })
})

describe("the intervening-mark check (marksSince)", () => {
  test("is asked only when the baseline is known and the creation time and fingerprint have not already decided; it gets the baseline and this read's hPre", () => {
    const w = world()
    w.one(w.take(3), 100, null) // no baseline
    w.one(w.take(4), 100, null)
    expect(w.probes).toHaveLength(0)
    const x = "ses_x"
    const ex = (slug: string, created = 100) => ev(slug, created, K1, x)
    w.one(w.take(5), 100, ex("A"), undefined, { id: x })
    w.one(w.take(6), 101, ex("A", 101), 6, { id: x }) // created differs: decided
    w.one(w.take(7), 101, ex("C", 101), 7, { id: x }) // fingerprint differs under the baseline key: decided
    expect(w.probes).toHaveLength(0)
    w.one(w.take(9), 101, ex("C", 101), undefined, { id: x })
    expect(w.probes).toHaveLength(1)
    expect(w.probes[0]!).toMatchObject({ id: x, hPre: 9, baseline: { hw: 7 } })
    expect(hex(w.probes[0]!.baseline.fp)).toBe(hex(ex("C", 101).fp))
  })

  test.each<[string, (id: string) => MarksProbe]>([
    ["unknown", () => "unknown"],
    ["a thrown error", () => { throw new Error("database is locked") }],
    ["an unrecognized value", () => "maybe" as MarksProbe],
  ])("%s reads as unknown: an equal fingerprint is T3, never a match and never a change", (_name, probe) => {
    const w = world()
    const h0 = handleOf(w.one(w.take(0), 100, A))
    w.probeAs(probe)
    expect(w.one(w.take(4), 100, A)).toMatchObject({ transition: "T3", handle: h0 })
    expect(w.reg.current(h0)).toBe(true)
  })

  test("what the callback is handed is a copy: changing it changes nothing", () => {
    const w = world()
    const h0 = handleOf(w.one(w.take(0), 100, A))
    w.probeAs(() => "clear")
    w.one(w.take(1), 100, A)
    w.probes[0]!.baseline.fp.fill(0)
    w.probes[0]!.baseline.keyId.fill(0)
    expect(hex(w.reg.resolve(h0)!.generations[0]!.cmpFp)).toBe(hex(A.fp))
    expect(hex(w.reg.resolve(h0)!.generations[0]!.cmpKeyId)).toBe(hex(A.keyId))
  })
})

// ------------------------------------------------------------------------------------------------------------------------------------------
describe("I3b: one coherent result per ID in one answer", () => {
  test("V33: two reads of one ID with different creation times: the answer is unavailable and nothing is issued, for any ID", () => {
    const w = world()
    const o = w.take(1)
    const p = w.take(1)
    const other = w.read(o, 300, ev("o", 300, K1, "ses_o"), { id: "ses_o" })
    expect(w.answer([other, w.read(o, 100, A), w.read(p, 200, B)])).toEqual({ kind: "unavailable", reason: "native-records-conflict" })
    expect(w.reg.size()).toEqual({ ids: 0, generations: 0 })
  })

  test("V38: equal reads give one issue, from the newest read, in either order", () => {
    for (const order of [[0, 1], [1, 0]]) {
      const w = world()
      const a = w.take(5)
      const b = w.take(6)
      const reads = [w.read(a, 100, A), w.read(b, 100, A)]
      const out = issuedOnly(w.answer(order.map((i) => reads[i]!), 6))
      expect(out).toMatchObject({ transition: "T1", g: 0 })
      const gen = w.reg.resolve(handleOf(out))!.generations[0]!
      expect([gen.obs, gen.lastObs, gen.issuedHw, gen.cmpHw]).toEqual([b.startObs, b.startObs, 6, 6])
      expect(w.reg.size()).toEqual({ ids: 1, generations: 1 })
    }
  })

  test("V39: one known and one null fingerprint: one issue from the newest known read; both null: from the newest", () => {
    const run = (first: Evidence, second: Evidence, hPres: [number, number]) => {
      const w = world()
      const a = w.take(hPres[0])
      const b = w.take(hPres[1])
      const out = issuedOnly(w.answer([w.read(a, 100, first), w.read(b, 100, second)], hPres[1]))
      return { w, gen: w.reg.resolve(handleOf(out))!.generations[0]!, a, b }
    }
    const nullThenKnown = run(null, A, [5, 6])
    expect([hex(nullThenKnown.gen.fp), nullThenKnown.gen.issuedHw, nullThenKnown.gen.obs, nullThenKnown.gen.cmpHw]).toEqual([hex(A.fp), 6, nullThenKnown.b.startObs, 6])
    const knownThenNull = run(A, null, [5, 6])
    expect([hex(knownThenNull.gen.fp), knownThenNull.gen.issuedHw, knownThenNull.gen.obs, knownThenNull.gen.cmpHw]).toEqual([hex(A.fp), 5, knownThenNull.a.startObs, 5])
    const bothNull = run(null, null, [5, 6])
    expect([bothNull.gen.fp, bothNull.gen.issuedHw, bothNull.gen.obs]).toEqual([null, 6, bothNull.b.startObs])
  })

  test("V39: a mismatch read beside a slug read, in either order, is T7 for the ID, and nothing is issued for it", () => {
    for (const order of [[0, 1], [1, 0]]) {
      const w = world()
      const o = w.take(1)
      const p = w.take(1)
      const reads = [w.read(o, 100, A), w.read(p, 100, null, { lookup: "mismatch" })]
      const out = w.answer(order.map((i) => reads[i]!))
      expect(issuedOnly(out)).toEqual({ kind: "stale", transition: "T7" })
      expect(w.reg.size()).toEqual({ ids: 0, generations: 0 })
    }
  })

  test("T7 is per ID: another ID in the same answer is still issued, and an existing generation is untouched", () => {
    const w = world()
    const h0 = handleOf(w.one(w.take(1), 100, A))
    const before = w.reg.resolve(h0)!.generations
    const o = w.take(2)
    const out = w.answer([w.read(o, 100, null, { lookup: "mismatch" }), w.read(o, 300, ev("o", 300, K1, "ses_o"), { id: "ses_o" })])
    expect(issuedOnly(out)).toEqual({ kind: "stale", transition: "T7" })
    expect(issuedOnly(out, "ses_o")).toMatchObject({ transition: "T1" })
    expect(w.reg.resolve(h0)!.generations).toEqual(before)
  })

  test("V40 (i): the same fingerprint bytes under two key IDs conflict", () => {
    const w = world()
    const [a, b] = [w.take(1), w.take(1)]
    const other = { fp: A.fp, keyId: A_UNDER_K2.keyId }
    expect(w.answer([w.read(a, 100, A), w.read(b, 100, other)])).toEqual({ kind: "unavailable", reason: "native-records-conflict" })
  })

  test("V40 (ii): [missing, A, B] conflicts in all six orders, so a missing read cannot hide two known, different ones", () => {
    const names = ["miss", "A", "B"] as const
    const cur = { miss: null, A, B: ev("B", 100) }
    const permutations = <T,>(items: T[]): T[][] => (items.length <= 1 ? [items] : items.flatMap((x, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((p) => [x, ...p])))
    const orders = permutations([...names])
    expect(orders).toHaveLength(6)
    for (const order of orders) {
      const w = world()
      const obs = order.map(() => w.take(1))
      expect(w.answer(order.map((name, i) => w.read(obs[i]!, 100, cur[name]))), order.join(",")).toEqual({ kind: "unavailable", reason: "native-records-conflict" })
      expect(w.reg.size()).toEqual({ ids: 0, generations: 0 })
    }
  })

  test("V40 (iii): conflict outranks T7: a mismatch read at 100 beside a read at 200 is unavailable, not T7", () => {
    const w = world()
    const [a, b] = [w.take(1), w.take(1)]
    expect(w.answer([w.read(a, 100, null, { lookup: "mismatch" }), w.read(b, 200, B)])).toEqual({ kind: "unavailable", reason: "native-records-conflict" })
  })

  test("every ID of a failed answer is left unissued, including IDs whose own reads agree", () => {
    const w = world()
    const [a, b] = [w.take(1), w.take(1)]
    const fine = w.read(a, 300, ev("o", 300, K1, "ses_o"), { id: "ses_o" })
    expect(w.answer([fine, w.read(a, 100, A), w.read(b, 100, ev("A2"))]).kind).toBe("unavailable")
    expect(w.reg.size()).toEqual({ ids: 0, generations: 0 })
  })

  test("one observation may serve several IDs (a family or roster read), and results come back in first-appearance order", () => {
    const w = world()
    const o = w.take(3)
    const ids = ["ses_c", "ses_a", "ses_b"]
    const out = w.answer(ids.map((id) => w.read(o, 100, ev(id, 100, K1, id), { id })))
    expect(out.kind === "issued" && [...out.byId.keys()]).toEqual(ids)
    expect(w.reg.size()).toEqual({ ids: 3, generations: 3 })
  })
})

describe("input the registry refuses: the caller broke the contract, and nothing is written", () => {
  const fresh = () => {
    const w = world()
    return { w, o: w.take(4) }
  }
  test.each<[string, (w: ReturnType<typeof world>, o: Observation) => AdmittedRead]>([
    ["an empty ID", (w, o) => w.read(o, 100, A, { id: "" })],
    ["a negative creation time", (w, o) => w.read(o, -1, A)],
    ["a fractional creation time", (w, o) => w.read(o, 1.5, A)],
    ["a NaN creation time", (w, o) => w.read(o, NaN, A)],
    ["a fingerprint of 31 bytes", (w, o) => w.read(o, 100, { fp: new Uint8Array(31), keyId: A.keyId })],
    ["a key ID of 7 bytes", (w, o) => w.read(o, 100, { fp: A.fp, keyId: new Uint8Array(7) })],
    ["a fingerprint with a mismatch lookup", (w, o) => w.read(o, 100, A, { lookup: "mismatch" })],
    ["a fingerprint with an absent lookup", (w, o) => w.read(o, 100, A, { lookup: "absent" })],
    ["an unknown lookup", (w, o) => w.read(o, 100, A, { lookup: "gone" as LookupState })],
    ["a forged observation", (w) => w.read({ startObs: 0, hPre: 4 }, 100, A)],
    ["a copy of a real observation", (w, o) => w.read({ ...o }, 100, A)],
  ])("%s", (_name, make) => {
    const { w, o } = fresh()
    expect(() => w.answer([make(w, o)])).toThrow(TypeError)
    expect(w.reg.size()).toEqual({ ids: 0, generations: 0 })
    expect(w.one(o, 100, A)).toMatchObject({ transition: "T1" }) // the observation was not consumed
  })

  test("an observation of another registry", () => {
    const { w } = fresh()
    const foreign = world().take(4)
    expect(() => w.answer([w.read(foreign, 100, A)])).toThrow(TypeError)
    expect(w.reg.size().ids).toBe(0)
  })

  test("an observation used twice for one ID, in one answer or in a later one (I3b)", () => {
    const { w, o } = fresh()
    expect(() => w.answer([w.read(o, 100, A), w.read(o, 100, A)])).toThrow(TypeError)
    expect(w.reg.size().ids).toBe(0)
    w.one(o, 100, A)
    expect(() => w.one(o, 100, A)).toThrow(TypeError)
    expect(w.reg.size()).toEqual({ ids: 1, generations: 1 })
  })

  test("hPost that is not a count", () => {
    const { w, o } = fresh()
    for (const hPost of [-1, 1.5, NaN, Infinity]) expect(() => w.answer([w.read(o, 100, A)], hPost)).toThrow(TypeError)
    expect(w.reg.size().ids).toBe(0)
  })

  test("a handle source that returns something else, or a handle twice, writes nothing for any ID of the answer", () => {
    for (const make of [() => "NOT-A-HANDLE", () => "A".repeat(64), () => "0".repeat(63)]) {
      const w = world({ mint: make })
      const o = w.take(1)
      expect(() => w.answer([w.read(o, 100, A)])).toThrow(TypeError)
      expect(w.reg.size()).toEqual({ ids: 0, generations: 0 })
    }
    const w = world({ mint: () => "7".repeat(64) })
    const o = w.take(1)
    const reads = ["ses_x", "ses_y"].map((id) => w.read(o, 100, ev(id, 100, K1, id), { id }))
    expect(() => w.answer(reads)).toThrow("never reused")
    expect(w.reg.size()).toEqual({ ids: 0, generations: 0 })
  })

  test("issueAnswer is not re-entrant: a nested call from the callback is refused and the outer answer stands", () => {
    const w = world()
    const h0 = handleOf(w.one(w.take(0), 100, A))
    let nested: unknown
    const o = w.take(1)
    const outcome = w.reg.issueAnswer({
      reads: [w.read(o, 100, A)], hPost: 1,
      marksSince: () => {
        try { w.reg.issueAnswer({ reads: [], hPost: 1, marksSince: () => "clear" }) } catch (error) { nested = error }
        return "clear"
      },
    })
    expect(nested).toBeInstanceOf(Error)
    expect(issuedOnly(outcome)).toMatchObject({ transition: "T2", handle: h0 })
  })
})

// ------------------------------------------------------------------------------------------------------------------------------------------
describe("T6: a stale observation never writes and never receives a handle", () => {
  test("V21: out of order answers: P read the old record and finishes after Q already changed it", () => {
    const w = world()
    const h0 = handleOf(w.one(w.take(1), 100, A))
    const p = w.take(2)
    const q = w.take(2)
    const toB = w.one(q, 200, B, 2)
    expect(toB).toMatchObject({ transition: "T4", g: 1 })
    const stale = w.one(p, 100, A, 2)
    expect(stale).toEqual({ kind: "stale", transition: "T6" })
    expect(w.reg.size()).toEqual({ ids: 1, generations: 2 })
    expect(w.reg.current(handleOf(toB))).toBe(true)
    expect(w.reg.current(h0)).toBe(false)
    // a new answer that reads 100 again is the real A to B to A
    expect(w.one(w.take(3), 100, A, 3)).toMatchObject({ transition: "T4", g: 2 })
  })

  test("V21b: a newer confirmation wins: a change older than the newest confirmation is stale and the lifetime stays current", () => {
    const w = world()
    const h0 = handleOf(w.one(w.take(1), 100, A))
    const p = w.take(2)
    const q = w.take(2)
    expect(w.one(q, 100, A)).toMatchObject({ transition: "T2", handle: h0 })
    expect(w.one(p, 200, B, 2)).toEqual({ kind: "stale", transition: "T6" })
    expect(w.reg.current(h0)).toBe(true)
    expect(w.reg.size()).toEqual({ ids: 1, generations: 1 })
    expect(w.reg.resolve(h0)!.generations[0]!.lastObs).toBe(q.startObs)
  })

  test("V21c: an unverified answer that began before the current generation was created is stale", () => {
    const w = world()
    w.one(w.take(1), 100, A)
    const p = w.take(2)
    const q = w.take(2)
    const toB = w.one(q, 100, ev("B2"), 2)
    expect(toB).toMatchObject({ transition: "T4", g: 1 })
    expect(w.one(p, 100, null, 2)).toEqual({ kind: "stale", transition: "T6" })
    expect(w.reg.resolve(handleOf(toB))!.generations[1]!.lastObs).toBe(q.startObs)
  })

  test("a read that began before G0 was created is not stale when it is equal: clause (c) has no earlier generation to confuse (T2)", () => {
    const w = world()
    const p = w.take(1)
    const q = w.take(1)
    const h0 = handleOf(w.one(q, 100, A))
    expect(w.one(p, 100, A)).toMatchObject({ transition: "T2", handle: h0 })
    expect(w.reg.resolve(h0)!.generations[0]!.lastObs).toBe(q.startObs)
  })

  test("V29 F3: the newer observation wins in both arrival orders, and no T3 attributes retroactively (different creation times)", () => {
    for (const order of ["QP", "PQ"]) {
      const w = world()
      const h0 = handleOf(w.one(w.take(1), 100, null))
      const p = w.take(5)
      const q = w.take(5)
      const run = { P: () => w.one(p, 200, B, 6), Q: () => w.one(q, 100, A, 6) }
      const outcomes = Object.fromEntries([...order].map((k) => [k, run[k as "P" | "Q"]()]))
      if (order === "QP") {
        expect(outcomes.Q).toMatchObject({ transition: "T3", handle: h0 })
        expect(outcomes.P).toEqual({ kind: "stale", transition: "T6" })
        const g0 = w.reg.resolve(h0)!.generations
        expect(g0).toHaveLength(1)
        expect([g0[0]!.created, g0[0]!.fp, hex(g0[0]!.cmpFp), g0[0]!.lastObs]).toEqual([100, null, hex(A.fp), q.startObs])
      } else {
        expect(outcomes.P).toMatchObject({ transition: "T4", g: 1 })
        expect(outcomes.Q).toMatchObject({ transition: "T4", g: 2 })
        const gens = w.reg.resolve(handleOf(outcomes.Q!))!.generations
        expect(gens.map((g) => g.created)).toEqual([100, 200, 100])
        expect(gens[0]!.fp).toBeNull()
      }
    }
  })

  test("V29 F3: the same, with equal creation times", () => {
    const sameTimeB = ev("B", 100)
    for (const order of ["QP", "PQ"]) {
      const w = world()
      const h0 = handleOf(w.one(w.take(1), 100, null))
      const p = w.take(5)
      const q = w.take(5)
      const run = { P: () => w.one(p, 100, sameTimeB, 6), Q: () => w.one(q, 100, A, 6) }
      const outcomes = Object.fromEntries([...order].map((k) => [k, run[k as "P" | "Q"]()]))
      if (order === "QP") {
        expect([outcomes.Q, outcomes.P]).toMatchObject([{ transition: "T3" }, { kind: "stale", transition: "T6" }])
        expect(hex(w.reg.resolve(h0)!.generations[0]!.cmpFp)).toBe(hex(A.fp))
      } else {
        expect([outcomes.P, outcomes.Q]).toMatchObject([{ transition: "T3", handle: h0 }, { transition: "T4", g: 1 }])
        const gens = w.reg.resolve(handleOf(outcomes.Q!))!.generations
        expect([hex(gens[0]!.cmpFp), hex(gens[1]!.fp)]).toEqual([hex(sameTimeB.fp), hex(A.fp)])
        expect(gens[0]!.fp).toBeNull()
      }
    }
  })

  describe("V42: a stale equal read after A to B to A receives no handle and no binding (702f6c94)", () => {
    for (const [pPre, qrPre] of [[5, 5], [4, 6]] as const) {
      test(`hPre of P = ${pPre}, of Q and R = ${qrPre}`, () => {
        const w = world()
        const h0 = handleOf(w.one(w.take(1), 100, A))
        const p = w.take(pPre)
        const q = w.take(qrPre)
        const r = w.take(qrPre)
        const toB = w.one(q, 200, B, qrPre)
        const toA = w.one(r, 100, A, qrPre)
        expect([toB, toA]).toMatchObject([{ transition: "T4", g: 1 }, { transition: "T4", g: 2 }])
        const before = w.reg.resolve(handleOf(toA))!.generations
        const stale = w.one(p, 100, A, qrPre) // P finishes last; its probe is clear
        expect(stale).toEqual({ kind: "stale", transition: "T6" })
        expect(w.reg.resolve(handleOf(toA))!.generations).toEqual(before) // not even lastObs moved
        expect(w.reg.current(handleOf(toA))).toBe(true)
        expect(h0).not.toBe(handleOf(toA))
      })
    }

    test("through real awaits, with P finishing last", async () => {
      const w = world()
      w.one(w.take(1), 100, A)
      const gate = () => {
        let open!: () => void
        const promise = new Promise<void>((resolve) => { open = resolve })
        return { promise, open }
      }
      const gates = { P: gate(), Q: gate(), R: gate() }
      const native = async (name: "P" | "Q" | "R", created: number, cur: Evidence) => {
        const observation = w.take(5) // the pair is taken before the first await
        await gates[name].promise
        return w.one(observation, created, cur, 5)
      }
      const P = native("P", 100, A)
      const Q = native("Q", 200, B)
      const R = native("R", 100, A)
      gates.Q.open()
      const q = await Q
      gates.R.open()
      const r = await R
      gates.P.open()
      const p = await P
      expect([q, r]).toMatchObject([{ transition: "T4", g: 1 }, { transition: "T4", g: 2 }])
      expect(p).toEqual({ kind: "stale", transition: "T6" })
    })

    test("separable variant: G1 is told apart from G0 by its fingerprint, so P (started before G1) is T2 and gets G1's handle", () => {
      const sameTimeB = ev("B", 100)
      const w = world()
      w.one(w.take(1), 100, A)
      const p = w.take(5)
      const q = w.take(5)
      const toB = w.one(q, 100, sameTimeB, 5)
      expect(toB).toMatchObject({ transition: "T4", g: 1 })
      expect(w.one(p, 100, sameTimeB, 5)).toMatchObject({ transition: "T2", g: 1, handle: handleOf(toB) })
    })

    test("a generation whose fingerprint is unknown is not separable: the same read is stale", () => {
      const w = world()
      w.one(w.take(1), 100, null)
      const p = w.take(5)
      const q = w.take(5)
      const toB = w.one(q, 200, B, 5) // G1: created 200
      const toA = w.one(w.take(6), 100, ev("C"), 6) // G2 has a known fingerprint, but G0's is null, so G2 cannot be told from G0
      expect([toB, toA]).toMatchObject([{ transition: "T4" }, { transition: "T4", g: 2 }])
      expect(w.one(p, 100, ev("C"), 6)).toEqual({ kind: "stale", transition: "T6" })
    })
  })

  describe("F3 arrival order, exhaustively: whatever order answers arrive in, the newest observation is the current lifetime", () => {
    const domain = ([100, 200] as const).flatMap((created) => ["A", "B", null].map((name) => ({ label: `${created}/${name ?? "miss"}`, created, cur: name === null ? null : ev(name, created) })))
    const permutations = <T,>(items: T[]): T[][] => (items.length <= 1 ? [items] : items.flatMap((x, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((q) => [x, ...q])))

    function failures(sequence: readonly number[]): string[] {
      const out: string[] = []
      for (const order of permutations(sequence.map((_, i) => i))) {
        const w = world()
        const observations = sequence.map((_, i) => w.take(5 + i))
        let newestHandle: string | undefined
        for (const k of order) {
          const d = domain[sequence[k]!]!
          const outcome = w.one(observations[k]!, d.created, d.cur, 5 + k)
          if (k === sequence.length - 1) newestHandle = outcome.kind === "issued" ? outcome.handle : undefined
        }
        const newest = domain[sequence[sequence.length - 1]!]!
        const label = `${sequence.map((i) => domain[i]!.label).join(" ")} arriving ${order}`
        if (newestHandle === undefined) { out.push(`${label}: the newest observation was stale`); continue }
        const reference = w.reg.resolve(newestHandle)!
        const current = reference.generations[reference.generations.length - 1]!
        if (reference.state !== "current") out.push(`${label}: the newest observation's handle is not current`)
        else if (current.created !== newest.created) out.push(`${label}: current created ${current.created}`)
        else if (newest.cur !== null && hex(current.fp ?? current.cmpFp) !== hex(newest.cur.fp)) out.push(`${label}: current identity is not the newest fingerprint`)
      }
      return out
    }
    function* sequences(length: number, prefix: number[] = []): Generator<number[]> {
      if (prefix.length === length) return yield prefix
      for (let i = 0; i < domain.length; i++) yield* sequences(length, [...prefix, i])
    }
    for (const length of [2, 3, 4]) {
      test(`every sequence of ${length} observations in every arrival order`, () => {
        let checked = 0
        const bad: string[] = []
        for (const sequence of sequences(length)) { bad.push(...failures(sequence)); checked++ }
        expect(checked).toBe(6 ** length)
        expect(bad.slice(0, 5)).toEqual([])
      })
    }
  })
})

// ------------------------------------------------------------------------------------------------------------------------------------------
describe("owner lifetime (I3)", () => {
  test("a registry belongs to its signal: live follows it, and the signal is the one given", () => {
    const abort = new AbortController()
    const reg = createSessionRegistry({ signal: abort.signal, ledgerBoundary: () => 0 })
    expect(reg.signal).toBe(abort.signal)
    expect(reg.live()).toBe(true)
    abort.abort()
    expect(reg.live()).toBe(false)
  })

  test("V18/V37: after the abort nothing is issued, resolved or current, and a new lifetime starts again at g 0 with a new handle", () => {
    const abort = new AbortController()
    const w = world({ signal: abort.signal })
    const h0 = handleOf(w.one(w.take(1), 100, A))
    const held = w.reg.resolve(h0)!
    const inFlight = w.take(2) // an answer whose native read is still pending when the lifetime ends
    abort.abort()
    expect(w.reg.resolve(h0)).toBeUndefined()
    expect(w.reg.current(h0)).toBe(false)
    expect(() => w.reg.observe()).toThrow()
    expect(w.reg.issueAnswer({ reads: [w.read(inFlight, 100, A)], hPost: 2, marksSince: () => "clear" })).toEqual({ kind: "aborted" })
    expect(w.reg.issueAnswer({ reads: [], hPost: -1, marksSince: () => "clear" })).toEqual({ kind: "aborted" }) // abandoned before its input is even judged
    expect(w.reg.size()).toEqual({ ids: 0, generations: 0 })
    expect(held.generations[0]!.handle).toBe(h0) // a copy taken earlier is still just data

    const next = world({ mint: () => "e".repeat(64) })
    const created555 = next.one(next.take(9), 555, ev("Z", 555))
    expect(created555).toMatchObject({ transition: "T1", g: 0 })
    expect(next.reg.current(h0)).toBe(false) // no check compares (id, g) across registries, and a handle of the old lifetime is unknown
    expect(next.reg.resolve(h0)).toBeUndefined()
  })

  test("an abort listener that runs before the registry's own already finds it ended: no handle resolves, no answer is issued, no ledger read", () => {
    const abort = new AbortController()
    let reg: SessionRegistry | undefined
    let ledgerReads = 0
    let seen: Record<string, unknown> | undefined
    let h0 = ""
    abort.signal.addEventListener("abort", () => {
      const r = reg!
      const before = ledgerReads
      let observeThrew = false
      try { r.observe() } catch { observeThrew = true }
      seen = {
        resolved: r.resolve(h0), current: r.current(h0), live: r.live(), observeThrew, ledgerReadsDuringObserve: ledgerReads - before,
        answer: r.issueAnswer({ reads: [], hPost: 0, marksSince: () => "clear" }),
      }
    }, { once: true })
    reg = createSessionRegistry({ signal: abort.signal, ledgerBoundary: () => { ledgerReads++; return 0 } })
    h0 = handleOf(issuedOnly(reg.issueAnswer({ reads: [{ id: ID, created: 100, cur: A, lookup: "slug", observation: reg.observe() }], hPost: 0, marksSince: () => "clear" })))
    expect(reg.current(h0)).toBe(true)
    abort.abort()
    expect(seen).toEqual({ resolved: undefined, current: false, live: false, observeThrew: true, ledgerReadsDuringObserve: 0, answer: { kind: "aborted" } })
  })

  describe("an abort during the handle source (mint) abandons the answer even when mint still returns a valid handle", () => {
    // Synthetic: the production source is `randomBytes`, which cannot abort; this seam proves the liveness check sits after mint, before any write.
    const ids = ["ses_x", "ses_y", "ses_z"]
    const run = (abortOnCall: number, only: readonly string[]) => {
      const abort = new AbortController()
      let calls = 0
      const w = world({ signal: abort.signal, mint: () => { calls++; if (calls === abortOnCall) abort.abort(); return calls.toString(16).padStart(64, "0") } })
      const o = w.take(1)
      const outcome = w.reg.issueAnswer({ reads: only.map((id) => w.read(o, 100, ev(id, 100, K1, id), { id })), hPost: 1, marksSince: () => "clear" })
      return { w, outcome, calls: () => calls }
    }

    test.each([["the only ID", 1, ["ses_x"]], ["the first of three IDs", 1, ids], ["the middle of three IDs", 2, ids], ["the last of three IDs", 3, ids]])("T1 for %s", (_name, at, only) => {
      const { w, outcome } = run(at, only)
      expect(outcome).toEqual({ kind: "aborted" })
      expect(w.reg.live()).toBe(false)
      expect(w.reg.size()).toEqual({ ids: 0, generations: 0 })
      for (let n = 1; n <= only.length; n++) expect(w.reg.resolve(n.toString(16).padStart(64, "0"))).toBeUndefined()
    })

    test("T4 of an existing lifetime: the old generation is not closed and no new one is written", () => {
      const abort = new AbortController()
      let calls = 0
      const w = world({ signal: abort.signal, mint: () => { calls++; if (calls === 2) abort.abort(); return calls.toString(16).padStart(64, "0") } })
      const h0 = handleOf(w.one(w.take(1), 100, A))
      const gensBefore = w.reg.resolve(h0)!.generations
      const o = w.take(2)
      expect(w.reg.issueAnswer({ reads: [w.read(o, 200, B)], hPost: 2, marksSince: () => "clear" })).toEqual({ kind: "aborted" })
      expect(gensBefore[0]!.closeHw).toBeNull() // the copy taken earlier is unchanged data
      expect(w.reg.size()).toEqual({ ids: 0, generations: 0 })
      expect(w.reg.current(h0)).toBe(false)
    })

    test("a mint that does not abort still commits, so the check does not refuse a live answer", () => {
      const { w, outcome } = run(99, ids)
      expect(outcome.kind).toBe("issued")
      expect(w.reg.size()).toEqual({ ids: 3, generations: 3 })
    })
  })

  test("a registry made on a signal that is already aborted issues nothing", () => {
    const abort = new AbortController()
    abort.abort()
    const reg = createSessionRegistry({ signal: abort.signal, ledgerBoundary: () => 0 })
    expect(reg.live()).toBe(false)
    expect(() => reg.observe()).toThrow()
    expect(reg.issueAnswer({ reads: [], hPost: 0, marksSince: () => "clear" })).toEqual({ kind: "aborted" })
  })

  test("an abort that happens while the answer is being decided abandons it: nothing is released", () => {
    const abort = new AbortController()
    const w = world({ signal: abort.signal })
    w.one(w.take(1), 100, A)
    const o = w.take(2)
    const outcome = w.reg.issueAnswer({ reads: [w.read(o, 100, A)], hPost: 2, marksSince: () => { abort.abort(); return "clear" } })
    expect(outcome).toEqual({ kind: "aborted" })
    expect(w.reg.live()).toBe(false)
  })

  test("a registry has no way to be reset: its public surface is only observe, issueAnswer, issueScopedAnswer, handleOf, resolve, current, size, live and signal", () => {
    const reg = createSessionRegistry({ signal: new AbortController().signal, ledgerBoundary: () => 0 })
    expect(Object.keys(reg).sort()).toEqual(["current", "handleOf", "issueAnswer", "issueScopedAnswer", "live", "observe", "resolve", "signal", "size"])
  })

  test("handles are 64 lowercase hex characters from random bytes, unique, and never reused within a registry", () => {
    const reg = createSessionRegistry({ signal: new AbortController().signal, ledgerBoundary: () => 0 })
    const seen = new Set<string>()
    for (let i = 0; i < 300; i++) {
      const id = `ses_${i}`
      const out = reg.issueAnswer({
        reads: [{ id, created: 1, cur: null, lookup: "absent", observation: reg.observe() }], hPost: 0, marksSince: () => "clear",
      })
      const handle = handleOf(issuedOnly(out, id))
      expect(handle).toMatch(/^[0-9a-f]{64}$/)
      seen.add(handle)
    }
    expect(seen.size).toBe(300)
  })
})

// ------------------------------------------------------------------------------------------------------------------------------------------
describe("resolve and current", () => {
  test("only an issued handle resolves: malformed, unknown and non-string values are undefined, and current is false", () => {
    const w = world()
    const h0 = handleOf(w.one(w.take(0), 100, A))
    for (const bad of ["", h0.slice(1), `${h0}0`, "g".repeat(64), "A".repeat(64), "f".repeat(64), 5, null, undefined, {}, [h0], Symbol("h")]) {
      expect(w.reg.resolve(bad)).toBeUndefined()
      expect(w.reg.current(bad as string)).toBe(false)
    }
    expect(w.reg.resolve(h0)).toMatchObject({ id: ID, g: 0, state: "current" })
    expect(w.reg.current(h0)).toBe(true)
  })

  test("a Reference is a read-only copy: frozen, and changing its bytes changes nothing", () => {
    const w = world()
    const h0 = handleOf(w.one(w.take(0), 100, A))
    const reference = w.reg.resolve(h0)!
    expect([Object.isFrozen(reference), Object.isFrozen(reference.generations), Object.isFrozen(reference.generations[0])]).toEqual([true, true, true])
    reference.generations[0]!.fp!.fill(0)
    reference.generations[0]!.cmpFp!.fill(0)
    expect(hex(w.reg.resolve(h0)!.generations[0]!.fp)).toBe(hex(A.fp))
    expect(hex(w.reg.resolve(h0)!.generations[0]!.cmpFp)).toBe(hex(A.fp))
  })

  test("a superseded handle sees every generation of its ID, so a window can be taken from it", () => {
    const w = world()
    const h0 = handleOf(w.one(w.take(10), 100, A))
    const h1 = handleOf(w.one(w.take(20), 200, B, 21))
    const viaOld = w.reg.resolve(h0)!
    expect(viaOld.state).toBe("superseded")
    expect(viaOld.generations.map((g) => g.handle)).toEqual([h0, h1])
  })
})

// ------------------------------------------------------------------------------------------------------------------------------------------
describe("handleOf: the exact generation a witness binding names (ARS-024 section 13; read-only)", () => {
  /** One ID with g0 (created 100), a T3, then g1 (created 200); a second ID with one generation. Returns the handles. */
  function twoGenerations(w: ReturnType<typeof world>) {
    const h0 = handleOf(w.one(w.take(10), 100, A))
    expect(w.one(w.take(11), 100, null)).toMatchObject({ transition: "T3", handle: h0 })
    const h1 = handleOf(w.one(w.take(20), 200, B, 21))
    const other = handleOf(w.one(w.take(22), 300, null, 22, { id: "ses_other" }))
    return { h0, h1, other }
  }

  test("it names exactly generation g of that ID: a superseded generation keeps its own handle, and the current one is not substituted", () => {
    const w = world()
    const { h0, h1, other } = twoGenerations(w)
    expect(w.reg.handleOf({ id: ID, g: 0 })).toBe(h0)
    expect(w.reg.handleOf({ id: ID, g: 1 })).toBe(h1)
    expect(w.reg.current(h0)).toBe(false)
    expect(w.reg.current(h1)).toBe(true)
    expect(w.reg.handleOf({ id: "ses_other", g: 0 })).toBe(other)
    // The handle it returns resolves to that very generation.
    expect(w.reg.resolve(w.reg.handleOf({ id: ID, g: 0 })!)).toMatchObject({ id: ID, g: 0, state: "superseded" })
    expect(w.reg.resolve(w.reg.handleOf({ id: ID, g: 1 })!)).toMatchObject({ id: ID, g: 1, state: "current" })
  })

  test("a generation never issued in this lifetime is undefined: an unknown ID, a generation beyond the last, another ID's generation, and a refused read", () => {
    const w = world()
    twoGenerations(w)
    expect(w.reg.handleOf({ id: "ses_never", g: 0 })).toBeUndefined()
    expect(w.reg.handleOf({ id: ID, g: 2 })).toBeUndefined()
    expect(w.reg.handleOf({ id: "ses_other", g: 1 })).toBeUndefined()
    // T7: a refused read changes no registry state and issues nothing, so its (id, 0) was never issued.
    const refused = w.answer([w.read(w.take(30), 100, null, { id: "ses_refused", lookup: "mismatch" })])
    expect(issuedOnly(refused, "ses_refused")).toEqual({ kind: "stale", transition: "T7" })
    expect(w.reg.handleOf({ id: "ses_refused", g: 0 })).toBeUndefined()
  })

  test("it is read-only: no handle is minted, no observation is taken, no table grows, and the next issuance is the one it would have been", () => {
    let minted = 0
    const w = world({ mint: () => { minted++; return minted.toString(16).padStart(64, "0") } })
    twoGenerations(w)
    const before = { minted, size: w.reg.size(), live: w.reg.live() }
    const next = w.reg.observe().startObs
    for (const binding of [{ id: ID, g: 0 }, { id: ID, g: 1 }, { id: ID, g: 2 }, { id: "ses_never", g: 0 }, { id: ID, g: -1 }, null, undefined, "x", {}]) w.reg.handleOf(binding as never)
    expect({ minted, size: w.reg.size(), live: w.reg.live() }).toEqual(before)
    expect(w.reg.observe().startObs).toBe(next + 1) // the lookups took no observation
    // A later issuance still mints the next handle in sequence: a lookup of an absent generation reserved nothing.
    const h2 = handleOf(w.one(w.take(40), 400, A, 41))
    expect(h2).toBe((before.minted + 1).toString(16).padStart(64, "0"))
    expect(w.reg.handleOf({ id: ID, g: 2 })).toBe(h2)
  })

  test("it never selects by ID alone: a binding without a usable generation, or that is not a binding, is undefined and never throws", () => {
    const w = world()
    twoGenerations(w)
    const bad: unknown[] = [
      null, undefined, "", ID, 0, [], [ID, 0], () => undefined, Symbol("b"),
      {}, { id: ID }, { g: 0 }, { id: ID, g: undefined }, { id: ID, g: null }, { id: ID, g: "0" }, { id: ID, g: -1 }, { id: ID, g: 0.5 }, { id: ID, g: 1.5 },
      { id: ID, g: Number.NaN }, { id: ID, g: Number.POSITIVE_INFINITY }, { id: ID, g: 2 ** 53 }, { id: ID, g: Number.MAX_SAFE_INTEGER }, { id: ID, g: [0] },
      { id: "", g: 0 }, { id: 5, g: 0 }, { id: null, g: 0 }, { id: [ID], g: 0 },
      { id: "__proto__", g: 0 }, { id: "constructor", g: 0 }, { id: "toString", g: 0 }, { id: "length", g: 0 },
    ]
    for (const binding of bad) expect(w.reg.handleOf(binding as never)).toBeUndefined()
  })

  test("it reads the binding's id and g only: extra properties, a frozen binding and a changed binding afterwards change nothing", () => {
    const w = world()
    const { h0 } = twoGenerations(w)
    const binding = { id: ID, g: 0, extra: "ignored" }
    expect(w.reg.handleOf(binding)).toBe(h0)
    expect(w.reg.handleOf(Object.freeze({ id: ID, g: 0 }))).toBe(h0)
    binding.g = 1
    expect(w.reg.handleOf({ id: ID, g: 0 })).toBe(h0)
  })

  test("after the abort it names nothing, on a registry that had issued and on one made on an aborted signal", () => {
    const w = world()
    const { h0 } = twoGenerations(w)
    expect(w.reg.handleOf({ id: ID, g: 0 })).toBe(h0)
    w.abort.abort()
    expect(w.reg.handleOf({ id: ID, g: 0 })).toBeUndefined()
    expect(w.reg.handleOf({ id: ID, g: 1 })).toBeUndefined()
    const dead = new AbortController()
    dead.abort()
    expect(createSessionRegistry({ signal: dead.signal, ledgerBoundary: () => 0 }).handleOf({ id: ID, g: 0 })).toBeUndefined()
  })

  test("a new lifetime starts again at g 0 with a new handle: a binding recorded under the old lifetime never names the new one's generation", () => {
    const first = world()
    const { h0 } = twoGenerations(first)
    let n = 0x1000 // a handle source of its own: the default test source would reproduce the first lifetime's handles
    const second = world({ mint: () => (++n).toString(16).padStart(64, "0") })
    expect(second.reg.handleOf({ id: ID, g: 0 })).toBeUndefined() // nothing issued yet in this lifetime
    const fresh = handleOf(second.one(second.take(5), 100, A))
    expect(second.reg.handleOf({ id: ID, g: 0 })).toBe(fresh)
    expect(second.reg.resolve(h0)).toBeUndefined() // the old lifetime's handle is not this one's
  })
})

// ------------------------------------------------------------------------------------------------------------------------------------------
describe("bounded state: one entry per generation, never per visit (L1)", () => {
  test("many visits by every path leave the tables at one entry per ID, and a change adds exactly one generation", () => {
    const w = world()
    const ids = Array.from({ length: 40 }, (_, i) => `ses_${i}`)
    const lifetime = (id: string, n = 0) => ev(`s${n}`, 1000 + n, K1, id)
    let at = 0
    const handles = new Map<string, string>()
    for (const id of ids) handles.set(id, handleOf(w.one(w.take(at++), 1000, lifetime(id), undefined, { id })))
    expect(w.reg.size()).toEqual({ ids: 40, generations: 40 })
    for (let visit = 0; visit < 4000; visit++) {
      const id = ids[visit % ids.length]!
      const o = w.take(at++)
      const kind = visit % 4
      const outcome =
        kind === 0 ? w.one(o, 1000, lifetime(id), undefined, { id }) // T2
        : kind === 1 ? w.one(o, 1000, null, undefined, { id }) // T3
        : kind === 2 ? w.one(o, 1000, null, undefined, { id, lookup: "mismatch" }) // T7
        : w.one(o, 1000, A_UNDER_K2, undefined, { id }) // T3: another key
      expect(outcome.kind === "issued" ? outcome.handle : null).toBe(kind === 2 ? null : handles.get(id)!)
    }
    expect(w.reg.size()).toEqual({ ids: 40, generations: 40 })
    expect(w.reg.resolve(handles.get(ids[0]!)!)!.generations).toHaveLength(1)
    for (let change = 1; change <= 100; change++) {
      const id = ids[change % ids.length]!
      w.one(w.take(at++), 1000 + change, lifetime(id, change), at, { id })
    }
    expect(w.reg.size()).toEqual({ ids: 40, generations: 140 })
    expect(w.allHandlesDistinct()).toBe(140)
  })

  test("stale visits add nothing either", () => {
    const w = world()
    w.one(w.take(1), 100, A)
    const old = Array.from({ length: 500 }, () => w.take(2))
    w.one(w.take(2), 200, B, 2)
    for (const o of old) expect(w.one(o, 100, A, 2)).toEqual({ kind: "stale", transition: "T6" })
    expect(w.reg.size()).toEqual({ ids: 1, generations: 2 })
  })

  test("the heap does not grow with visits to one lifetime", () => {
    const w = world()
    w.one(w.take(0), 100, A)
    const visit = (times: number) => {
      for (let i = 0; i < times; i++) w.reg.issueAnswer({ reads: [w.read(w.reg.observe(), 100, A)], hPost: 0, marksSince: () => "clear" })
    }
    visit(2000)
    Bun.gc(true)
    const before = process.memoryUsage().heapUsed
    visit(100_000)
    Bun.gc(true)
    const grown = process.memoryUsage().heapUsed - before
    // 100,000 visits that each kept even a 16-byte entry would add more than 1.6 MB; the margin below tolerates collector noise.
    expect(grown).toBeLessThan(1_500_000)
  })
})

// ------------------------------------------------------------------------------------------------------------------------------------------
// ARS-024 amendment, "local authority per generation" (ARD-022 decision 5): V44-V49 and the contract around them. Registry boundary only: whether a
// route answers `changed` or `history-unavailable` for a given `local` and state is the route's decision and is not exercised here.
describe("local authority per generation: set-once `local`, explicit scope (V44-V49)", () => {
  const HERE: ReadScope = "readable-here"
  const ELSEWHERE: ReadScope = "eligible-elsewhere"
  type World = ReturnType<typeof world>
  type Extra = { id?: string; lookup?: LookupState }
  const scoped = (w: World, scope: ReadScope, observation: Observation, created: number, cur: Evidence, extra: Extra = {}): ScopedRead =>
    ({ ...w.read(observation, created, cur, extra), scope })
  /** One one-ID scoped answer at ledger mark `at`, released. */
  const visit = (w: World, scope: ReadScope, at: number, created: number, cur: Evidence, extra: Extra = {}): IssueOutcome =>
    issuedOnly(w.answerScoped([scoped(w, scope, w.take(at), created, cur, extra)]), extra.id ?? ID)
  /** The same visit through today's admission, `issueAnswer`: every read there is `readable-here`. */
  const visitToday = (w: World, at: number, created: number, cur: Evidence, extra: Extra = {}): IssueOutcome => w.one(w.take(at), created, cur, undefined, extra)
  const here: [string, (w: World, at: number, created: number, cur: Evidence, extra?: Extra) => IssueOutcome][] = [
    ["a scoped readable-here read", (w, at, created, cur, extra) => visit(w, HERE, at, created, cur, extra)],
    ["today's issueAnswer", visitToday],
  ]
  const localOf = (w: World, handle: string) => w.reg.resolve(handle)!.local
  /** Everything a generation holds except `lastObs`, which a repeated visit moves and nothing else reads here. */
  const withoutLastObs = (w: World, handle: string) => w.reg.resolve(handle)!.generations.map(({ lastObs: _lastObs, ...rest }) => rest)

  describe("V44: eligible-elsewhere creates G0 with local false; a later readable-here read of the same fingerprint (T2) sets it", () => {
    test.each(here)("%s raises it, on the same handle", (_name, hereVisit) => {
      const w = world()
      const first = visit(w, ELSEWHERE, 1, 100, A)
      expect(first).toMatchObject({ kind: "issued", transition: "T1", g: 0 })
      const h0 = handleOf(first)
      expect(w.reg.resolve(h0)).toMatchObject({ g: 0, state: "current", local: false })
      expect(w.reg.resolve(h0)!.generations.map((gen) => gen.local)).toEqual([false])

      const again = hereVisit(w, 2, 100, A)
      expect(again).toMatchObject({ kind: "issued", transition: "T2", handle: h0, g: 0 })
      expect(w.reg.resolve(h0)).toMatchObject({ g: 0, state: "current", local: true })
      expect(w.reg.resolve(h0)!.generations.map((gen) => gen.local)).toEqual([true])
    })

    test.each(here)("%s also raises it through a T3 (no fingerprint now), and a first sight through it starts local (T1)", (_name, hereVisit) => {
      const w = world()
      const h0 = handleOf(visit(w, ELSEWHERE, 1, 100, A))
      expect(hereVisit(w, 2, 100, null)).toMatchObject({ transition: "T3", handle: h0 })
      expect(localOf(w, h0)).toBe(true)
      const fresh = handleOf(hereVisit(w, 3, 100, A, { id: "ses_other" }))
      expect(w.reg.resolve(fresh)).toMatchObject({ g: 0, local: true })
    })

    test("a first sight is local exactly when its read is readable-here, whatever the evidence", () => {
      const w = world()
      for (const [id, scope] of [["ses_a", HERE], ["ses_b", ELSEWHERE]] as const) {
        for (const [cur, tag] of [[A, "slug"], [null, "no fingerprint"]] as const) {
          const named = `${id}_${tag}`
          const handle = handleOf(visit(w, scope, 1, 100, cur, { id: named }))
          expect([named, localOf(w, handle)]).toEqual([named, scope === HERE])
        }
      }
    })

    test("an eligible-elsewhere read never lowers it: T2 and T3 keep a local generation local", () => {
      const w = world()
      const h0 = handleOf(visit(w, HERE, 1, 100, A))
      expect(visit(w, ELSEWHERE, 2, 100, A)).toMatchObject({ transition: "T2", handle: h0 })
      expect(visit(w, ELSEWHERE, 3, 100, null)).toMatchObject({ transition: "T3", handle: h0 })
      expect(localOf(w, h0)).toBe(true)
    })

    test("ANY readable-here read of the ID in the answer sets it, not only the representative one", () => {
      // The newest read with a known fingerprint is the representative (I3b). The readable-here read is the older one, with none.
      for (const existing of [false, true]) {
        const w = world()
        const id = "ses_any"
        const evidence = ev("A", 100, K1, id)
        const h0 = existing ? handleOf(visit(w, ELSEWHERE, 1, 100, evidence, { id })) : undefined
        const older = scoped(w, HERE, w.take(2), 100, null, { id })
        const newer = scoped(w, ELSEWHERE, w.take(3), 100, evidence, { id })
        const out = issuedOnly(w.answerScoped([older, newer]), id)
        expect(out).toMatchObject({ kind: "issued", transition: existing ? "T2" : "T1" })
        const handle = handleOf(out)
        if (h0 !== undefined) expect(handle).toBe(h0)
        expect([existing, localOf(w, handle)]).toEqual([existing, true])
      }
      // And with no readable-here read among them, none is raised.
      const w = world()
      const first = scoped(w, ELSEWHERE, w.take(1), 100, null)
      const second = scoped(w, ELSEWHERE, w.take(2), 100, A)
      expect(localOf(w, handleOf(issuedOnly(w.answerScoped([first, second]))))).toBe(false)
    })

    test("the set flag is a fact about one generation: it reaches no other ID", () => {
      const w = world()
      const hA = handleOf(visit(w, ELSEWHERE, 1, 100, A))
      const hB = handleOf(visit(w, HERE, 2, 100, A, { id: "ses_b" }))
      expect([localOf(w, hA), localOf(w, hB)]).toEqual([false, true])
    })
  })

  describe("V45: on a local G0, an eligible-elsewhere read of a replacement (T4) creates G1 with local false; G0 stays true", () => {
    test("G1 does not inherit, and G0 keeps its flag while superseded", () => {
      const w = world()
      const h0 = handleOf(visit(w, HERE, 10, 100, A))
      const out = visit(w, ELSEWHERE, 20, 200, B, {})
      expect(out).toMatchObject({ kind: "issued", transition: "T4", g: 1 })
      const h1 = handleOf(out)
      expect(w.reg.resolve(h0)).toMatchObject({ g: 0, state: "superseded", local: true })
      expect(w.reg.resolve(h1)).toMatchObject({ g: 1, state: "current", local: false })
      expect(w.reg.resolve(h1)!.generations.map((gen) => gen.local)).toEqual([true, false])
      expect(w.reg.current(h0)).toBe(false)
    })

    test("and a readable-here replacement creates a local G1, so a local reference keeps its meaning across today's own T4", () => {
      const w = world()
      const h0 = handleOf(visit(w, HERE, 10, 100, A))
      const h1 = handleOf(visitToday(w, 20, 200, B))
      expect([localOf(w, h0), localOf(w, h1)]).toEqual([true, true])
    })
  })

  describe("V46: T6, T7 and a conflict leave local unchanged", () => {
    test("T6 (a stale answer) from a readable-here read raises nothing, on the current generation or an earlier one", () => {
      const w = world()
      const early = w.take(1) // an answer begins before G1 exists
      const h0 = handleOf(visit(w, ELSEWHERE, 2, 100, A))
      const h1 = handleOf(visit(w, ELSEWHERE, 3, 200, B))
      const stale = w.answerScoped([scoped(w, HERE, early, 100, A)])
      expect(issuedOnly(stale)).toEqual({ kind: "stale", transition: "T6" })
      expect([localOf(w, h0), localOf(w, h1)]).toEqual([false, false])
      expect(w.reg.size()).toEqual({ ids: 1, generations: 2 })
    })

    test("T6 does not change a local generation either", () => {
      const w = world()
      const early = w.take(1)
      const h0 = handleOf(visit(w, HERE, 2, 100, A))
      const h1 = handleOf(visit(w, ELSEWHERE, 3, 200, B))
      expect(issuedOnly(w.answerScoped([scoped(w, ELSEWHERE, early, 100, A)]))).toEqual({ kind: "stale", transition: "T6" })
      expect([localOf(w, h0), localOf(w, h1)]).toEqual([true, false])
    })

    test("T7 (the native record is stale against the snapshot) from a readable-here read raises nothing and creates nothing", () => {
      const w = world()
      const h0 = handleOf(visit(w, ELSEWHERE, 1, 100, A))
      expect(visit(w, HERE, 2, 100, null, { lookup: "mismatch" })).toEqual({ kind: "stale", transition: "T7" })
      expect(localOf(w, h0)).toBe(false)
      // A T7 first sight issues nothing at all, so there is no generation to carry a flag.
      expect(visit(w, HERE, 3, 100, null, { id: "ses_new", lookup: "mismatch" })).toEqual({ kind: "stale", transition: "T7" })
      expect(w.reg.size()).toEqual({ ids: 1, generations: 1 })
    })

    test("a mismatch beside a readable-here read in the same answer is still T7: nothing is raised", () => {
      const w = world()
      const h0 = handleOf(visit(w, ELSEWHERE, 1, 100, A))
      const mismatch = scoped(w, ELSEWHERE, w.take(2), 100, null, { lookup: "mismatch" })
      const plain = scoped(w, HERE, w.take(3), 100, A)
      expect(issuedOnly(w.answerScoped([mismatch, plain]))).toEqual({ kind: "stale", transition: "T7" })
      expect(localOf(w, h0)).toBe(false)
    })

    test("a conflicting answer changes nothing for any ID, including a readable-here read of another ID in it", () => {
      const w = world()
      const hX = handleOf(visit(w, ELSEWHERE, 1, 100, A))
      const hZ = handleOf(visit(w, ELSEWHERE, 2, 100, A, { id: "ses_z" }))
      const before = w.reg.resolve(hX)!.generations
      const conflict = [scoped(w, HERE, w.take(3), 100, A), scoped(w, ELSEWHERE, w.take(4), 101, A)] // one ID, two creation times
      const other = scoped(w, HERE, w.take(5), 100, A, { id: "ses_z" })
      const fresh = scoped(w, HERE, w.take(6), 100, A, { id: "ses_fresh" })
      expect(w.answerScoped([...conflict, other, fresh])).toEqual({ kind: "unavailable", reason: "native-records-conflict" })
      expect([localOf(w, hX), localOf(w, hZ)]).toEqual([false, false])
      expect(w.reg.resolve(hX)!.generations).toEqual(before)
      expect(w.reg.size()).toEqual({ ids: 2, generations: 2 })
    })
  })

  describe("V47 (parity, unchanged generation only): a local G0 whose Session leaves and returns, with no replacement observed", () => {
    /**
     * `refused` models the away reads being refused: the observation is still taken before the native read, but nothing is issued from it.
     * Everything the owner would report about G0 and its handle must then equal the run where the away reads are issued eligible-elsewhere.
     */
    function run(refused: boolean) {
      const w = world()
      const present: IssueOutcome[] = []
      const h0 = handleOf(visit(w, HERE, 10, 100, A))
      const away = (at: number, created: number, cur: Evidence, lookup?: LookupState) => {
        const observation = w.take(at)
        if (!refused) issuedOnly(w.answerScoped([scoped(w, ELSEWHERE, observation, created, cur, lookup === undefined ? {} : { lookup })]))
      }
      present.push(visit(w, HERE, 11, 100, A))
      away(12, 100, A) // away: T2 shape
      away(13, 100, null) // away: T3 shape
      away(14, 100, A_UNDER_K2) // away under another key: T3 shape
      away(15, 100, null, "mismatch") // away and stale: T7 shape
      const midway = { local: localOf(w, h0), state: w.reg.resolve(h0)!.state, current: w.reg.current(h0) }
      const midwayLastObs = w.reg.resolve(h0)!.generations[0]!.lastObs
      present.push(visit(w, HERE, 16, 100, A)) // returns
      present.push(visit(w, HERE, 17, 100, null))
      return {
        present, midway, final: withoutLastObs(w, h0), current: w.reg.current(h0), handle: w.reg.handleOf({ id: ID, g: 0 }), size: w.reg.size(),
        midwayLastObs,
      }
    }

    test("every outcome for G0's handle equals what the same sequence gives when the away reads are refused", () => {
      const issued = run(false)
      const refused = run(true)
      expect(issued.present.map((o) => o.kind === "issued" && [o.transition, o.handle, o.g])).toEqual([["T2", expect.any(String), 0], ["T2", expect.any(String), 0], ["T3", expect.any(String), 0]])
      expect(issued.present).toEqual(refused.present)
      expect(issued.midway).toEqual({ local: true, state: "current", current: true })
      expect(issued.midway).toEqual(refused.midway)
      expect(issued.final).toEqual(refused.final)
      expect([issued.current, issued.handle, issued.size]).toEqual([refused.current, refused.handle, refused.size])
      expect(issued.final[0]).toMatchObject({ local: true, closeHw: null })
      // Not claimed, and not hidden: an away read that was issued moves lastObs while the Session is away; nothing else differs.
      expect(issued.midwayLastObs).toBeGreaterThan(refused.midwayLastObs)
    })

    test("parity stops at a replacement: with one, the away read may be the one that gives T4", () => {
      const w = world()
      const h0 = handleOf(visit(w, HERE, 10, 100, A))
      const away = visit(w, ELSEWHERE, 20, 200, B)
      expect(away).toMatchObject({ transition: "T4", superseded: { handle: h0, g: 0 } })
      expect(w.reg.resolve(h0)).toMatchObject({ state: "superseded", local: true })
      // With the away read refused, G0 would still be current: that is the difference the specification names.
      const refused = world()
      const r0 = handleOf(visit(refused, HERE, 10, 100, A))
      refused.take(20)
      expect(refused.reg.current(r0)).toBe(true)
    })
  })

  describe("V48 (replacement precedence, A to B to A, V42's shape): a new generation never inherits local", () => {
    test.each([[HERE, true], [ELSEWHERE, false]] as const)("with the third read %s, G2's local is %p although its fingerprint equals G0's", (scope, expected) => {
      const w = world()
      const h0 = handleOf(visit(w, HERE, 10, 100, A)) // G0 = (100, A), local
      const second = visit(w, ELSEWHERE, 20, 200, B)
      expect(second).toMatchObject({ transition: "T4", g: 1 })
      const h1 = handleOf(second)
      expect(w.reg.resolve(h1)).toMatchObject({ local: false, state: "current" })

      const third = visit(w, scope, 30, 100, A) // back to A: created differs from G1, so a T4
      expect(third).toMatchObject({ transition: "T4", g: 2, superseded: { handle: h1, g: 1 } })
      const h2 = handleOf(third)
      const generations = w.reg.resolve(h2)!.generations
      expect(hex(generations[2]!.fp)).toBe(hex(generations[0]!.fp)) // the equal fingerprints are what tempts a copy
      expect(generations.map((gen) => gen.local)).toEqual([true, false, expected])
      expect(w.reg.resolve(h2)).toMatchObject({ g: 2, state: "current", local: expected })
    })

    test("G0 and G1 are both superseded from the registry's view, with their own flags, in either scope of X", () => {
      for (const scope of [HERE, ELSEWHERE]) {
        const w = world()
        const h0 = handleOf(visit(w, HERE, 10, 100, A))
        const h1 = handleOf(visit(w, ELSEWHERE, 20, 200, B))
        visit(w, scope, 30, 100, A)
        // What a route needs for `changed` (G1, either scope; G0 when X is readable-here) and for the journal rule (G0 when X is not): state and flag.
        expect([w.reg.resolve(h0)!.state, localOf(w, h0), w.reg.current(h0)]).toEqual(["superseded", true, false])
        expect([w.reg.resolve(h1)!.state, localOf(w, h1), w.reg.current(h1)]).toEqual(["superseded", false, false])
      }
    })
  })

  describe("V49 (concurrent capture): the final synchronous release turn observes every capture completed before it and nothing after", () => {
    /** A capture issuance (section 14) is `readable-here`: it goes through `issueAnswer`. */
    const capture = (w: World, at: number, created: number, cur: Evidence) => visitToday(w, at, created, cur)

    test("a capture between the request's issueAnswer and its final turn sets local once on the request's generation", () => {
      const w = world()
      const h0 = handleOf(visit(w, ELSEWHERE, 10, 100, A)) // the request's issueAnswer
      const takenEarlier = w.reg.resolve(h0)! // a value the request took before the capture
      expect(capture(w, 11, 100, A)).toMatchObject({ transition: "T2", handle: h0 })
      // The final turn resolves again: it is the only read point.
      const final = w.reg.resolve(h0)!
      expect([final.state, final.local]).toEqual(["current", true])
      expect(takenEarlier.local).toBe(false) // why an earlier value is never the read point
    })

    test("a capture that supersedes the request's generation is observed, together with an earlier one that set local", () => {
      const w = world()
      const h0 = handleOf(visit(w, ELSEWHERE, 10, 100, A))
      capture(w, 11, 100, A) // sets local on G0
      const replaced = capture(w, 12, 200, B) // supersedes G0 by T4
      expect(replaced).toMatchObject({ transition: "T4", g: 1 })
      const final = w.reg.resolve(h0)!
      expect([final.state, final.local, w.reg.current(h0)]).toEqual(["superseded", true, false])
      expect(localOf(w, handleOf(replaced))).toBe(true) // the capture's own generation starts local; it is not G0's flag copied
    })

    test("a capture that supersedes without ever having set local on the request's generation is observed too", () => {
      const w = world()
      const h0 = handleOf(visit(w, ELSEWHERE, 10, 100, A))
      capture(w, 11, 200, B)
      expect([w.reg.resolve(h0)!.state, localOf(w, h0)]).toEqual(["superseded", false])
    })

    test("a capture that completes after the final turn changes only later requests", () => {
      const w = world()
      const h0 = handleOf(visit(w, ELSEWHERE, 10, 100, A))
      const finalTurn = w.reg.resolve(h0)! // this request's final turn: state and flag together
      const before = { state: finalTurn.state, local: finalTurn.local, generations: finalTurn.generations.map((gen) => ({ ...gen })) }

      capture(w, 11, 100, A) // sets local, after the turn
      capture(w, 12, 200, B) // supersedes, after the turn
      expect({ state: finalTurn.state, local: finalTurn.local, generations: finalTurn.generations }).toEqual(before)

      const later = w.reg.resolve(h0)! // a later request's turn sees both
      expect([later.state, later.local]).toEqual(["superseded", true])
    })
  })

  describe("explicit scope: nothing foreign is admitted by omission or by default", () => {
    test.each([[undefined], [null], ["local"], [""], ["READABLE-HERE"], ["readable_here"], [5], [{}], [["readable-here"]]])(
      "issueScopedAnswer refuses a read whose scope is %p, and writes nothing, not even for a valid read beside it",
      (scope) => {
        const w = world()
        const good = scoped(w, HERE, w.take(1), 100, A)
        const bad = { ...scoped(w, HERE, w.take(2), 100, A, { id: "ses_y" }), scope } as unknown as ScopedRead
        expect(() => w.reg.issueScopedAnswer({ reads: [good, bad], hPost: 2, marksSince: () => "clear" })).toThrow("session registry: scope must be readable-here or eligible-elsewhere")
        expect(w.reg.size()).toEqual({ ids: 0, generations: 0 })
        // The observations were not consumed: the same reads are valid once the caller corrects the input.
        expect(issuedOnly(w.answerScoped([good]))).toMatchObject({ kind: "issued", transition: "T1" })
      },
    )

    test("a missing scope is refused, never read as readable-here", () => {
      const w = world()
      const read = w.read(w.take(1), 100, A) as unknown as ScopedRead // a plain AdmittedRead, no scope
      expect(() => w.reg.issueScopedAnswer({ reads: [read], hPost: 1, marksSince: () => "clear" })).toThrow("scope must be")
      expect(w.reg.size()).toEqual({ ids: 0, generations: 0 })
    })

    test.each([["readable-here"], ["eligible-elsewhere"], [undefined]])(
      "today's issueAnswer refuses a read that carries a scope (%p): it cannot be used to issue, or to localize, a scoped read",
      (scope) => {
        const w = world()
        const observation = w.take(1)
        const carrying = { ...w.read(observation, 100, A), scope } as unknown as AdmittedRead
        expect(() => w.reg.issueAnswer({ reads: [carrying], hPost: 1, marksSince: () => "clear" })).toThrow("session registry: a read with a scope is issued through issueScopedAnswer")
        expect(w.reg.size()).toEqual({ ids: 0, generations: 0 })
        // A valid scope-less read from the same observation is untouched by the refusal.
        expect(issuedOnly(w.answer([w.read(observation, 100, A)]))).toMatchObject({ transition: "T1" })
      },
    )

    test("every generation today's callers create is local, so their behavior is unchanged: only the new flag is added", () => {
      const w = world()
      const h0 = handleOf(w.one(w.take(1), 100, A))
      w.one(w.take(2), 100, A)
      w.one(w.take(3), 100, null)
      const h1 = handleOf(w.one(w.take(4), 200, B, 4))
      expect([localOf(w, h0), localOf(w, h1)]).toEqual([true, true])
      expect(w.reg.resolve(h1)!.generations.map((gen) => gen.local)).toEqual([true, true])
    })

    test("scope is not compared by I3b: reads of one ID that differ only in scope do not conflict", () => {
      const w = world()
      const out = w.answerScoped([scoped(w, HERE, w.take(1), 100, A), scoped(w, ELSEWHERE, w.take(2), 100, A)])
      expect(issuedOnly(out)).toMatchObject({ kind: "issued", transition: "T1" })
    })

    test("scope never decides a transition: one scripted history gives the same outcomes and generations under every scope, apart from the flag", () => {
      const script: readonly [number, number, Evidence, LookupState?][] = [
        [1, 100, A], [2, 100, A], [3, 100, null], [4, 100, A_UNDER_K2], [5, 100, null, "mismatch"], [6, 200, B], [7, 100, A], [8, 100, A],
      ]
      const play = (scopeOf: (step: number) => ReadScope) => {
        const w = world()
        const early = w.take(0)
        const outcomes: unknown[] = script.map(([at, created, cur, lookup], step) =>
          issuedOnly(w.answerScoped([scoped(w, scopeOf(step), w.take(at), created, cur, lookup === undefined ? {} : { lookup })])))
        outcomes.push(issuedOnly(w.answerScoped([scoped(w, scopeOf(0), early, 100, A)]))) // an answer that began before everything: stale
        const last = outcomes.filter((o) => (o as IssueOutcome).kind === "issued").at(-1) as Extract<IssueOutcome, { kind: "issued" }>
        return { outcomes, generations: w.reg.resolve(last.handle)!.generations.map(({ local: _local, ...rest }) => rest) }
      }
      const allHere = play(() => HERE)
      expect(allHere.outcomes.map((o) => (o as { transition: string }).transition)).toEqual(["T1", "T2", "T3", "T3", "T7", "T4", "T4", "T2", "T6"])
      expect(play(() => ELSEWHERE)).toEqual(allHere)
      expect(play((step) => (step % 2 === 0 ? HERE : ELSEWHERE))).toEqual(allHere)
      expect(play((step) => (step % 2 === 0 ? ELSEWHERE : HERE))).toEqual(allHere)
    })
  })
})
