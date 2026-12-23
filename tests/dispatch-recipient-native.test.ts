import { describe, expect, test } from "bun:test"
import { createHmac } from "node:crypto"
import {
  edgeCandidates,
  readDispatchPage,
  selectCandidates,
  type Call,
  type Classification,
  type DispatchAnswer,
  type DispatchFact,
  type DispatchPageInput,
  type DispatchPosition,
  type DispatchReads,
  type FamilyMember,
  type LookupRead,
  type LookupResult,
} from "../src/dispatch-recipient.js"
import { releaseDispatchPage, type GenerationGuard } from "../src/dispatch-release.js"

// ARS-023 Part B (2b1d7dc): B1 candidates and the eligible population (examples Y1-Y7), B2's exact occurrence and final-only classification,
// and B8's chain modes, three comparable digests, decision table V1-V4 and interleavings F1-F8. The module is pure, so every case runs the
// real functions on explicit synthetic rows; the only doubles are the inputs the caller supplies (ADR-014's classes, ARS-024's handle
// identities and the host lookup's released results). No database, native data or clock is involved.

const KEY = "owner-instance-key"
// The Timeline is NEWEST first (BR-010 at 450a3c77). These fixtures state each row's position in DISPLAY order, so the scenarios below keep their
// shape (a consumed prefix, then "later" pages): `at(t)` gives the row the recorded time that makes it the t-th from the top. A row with a larger
// `seq` therefore has an EARLIER time, which is the clock set-back the specification calls out. The edge and its natural recording order, where
// a newer row has the larger `seq` and the later time, are the tests under "fixed upper edge" at the end of this file.
const AT = 1_000_000
const at = (display: number) => AT - display
const when = (display: number | null) => (display === null ? null : at(display))
type Over = { key?: number; tool?: string; agent?: string; author?: Classification; time?: number | null; mark?: boolean; gap?: boolean; digest?: string }

const callOf = (phase: "started" | "finished", key: number, o: Over): Call => {
  const tool = o.tool ?? "subagent"
  return { phase, tool, status: null, messageId: `msg${key}`, callId: `call${key}`, correlationKey: `ck${key}:${tool}`, observerEpoch: "ep",
    inputDigest: o.digest ?? `in${key}`, startId: null, captureGap: o.gap ?? false, authorMark: o.mark ?? true, reportedChildMark: false }
}
/** A tool start `s<seq>` at display position seq * 10 unless given (see `at`). */
const start = (seq: number, o: Over = {}): DispatchFact =>
  ({ seq, id: `s${seq}`, agent: o.agent ?? "build", time: o.time === undefined ? at(seq * 10) : when(o.time), meta: `m${seq}`, author: o.author ?? "matched", call: callOf("started", o.key ?? seq, o) })
/** The finish `e<seq>` of start `s<of>`. `startId: null` is Loom's own unpaired finish (no `start_id`). */
const finish = (seq: number, of: number | null, o: Over & { status?: string; reported?: boolean; startId?: string | null } = {}): DispatchFact => {
  const key = o.key ?? of ?? seq
  return { seq, id: `e${seq}`, agent: o.agent ?? "build", time: o.time === undefined ? at(seq * 10) : when(o.time), meta: `m${seq}`, author: o.author ?? "matched",
    call: { ...callOf("finished", key, o), status: o.status ?? "completed", startId: o.startId === undefined ? (of === null ? null : `s${of}`) : o.startId, reportedChildMark: o.reported ?? true } }
}
const plain = (seq: number, time: number | null = seq * 10, author: Classification = "matched"): DispatchFact =>
  ({ seq, id: `p${seq}`, agent: "build", time: when(time), meta: `m${seq}`, author, call: null })

const C: FamilyMember = { child: "ses_C", lifetime: "LC", created: at(450), handle: "hC" }
const matched = () => "matched" as Classification

const selected = (facts: readonly DispatchFact[], boundary: number) => selectCandidates(facts, boundary)
/** The released results of the host lookup for exactly what base selection chose, each naming `recipient`. */
const lookupFor = (base: readonly DispatchFact[], boundary: number, recipient: string | null = "ses_C"): LookupRead =>
  ({ status: "ok", results: selected(base, boundary).map(identity => ({ identity, recipient })) })
const reads = (facts: readonly DispatchFact[], over: Partial<DispatchReads> = {}): DispatchReads => ({
  owner: { status: "admitted", lifetime: "LX" }, final: { status: "ok", facts }, family: { status: "ok", members: [C] }, lookups: { status: "ok", results: [] }, ...over,
})
type Run = { b?: number; limit?: number; after?: DispatchPosition; reads: DispatchReads; recipientClass?: DispatchPageInput["recipientClass"] }
const run = (r: Run): DispatchAnswer =>
  readDispatchPage({ boundary: r.b ?? 100, limit: r.limit ?? 50, ...(r.after ? { after: r.after } : {}), key: KEY, reads: r.reads, recipientClass: r.recipientClass ?? matched })
/** One answer over facts read at `b`, with the host lookup run against `base` (what was read at L0). */
const answer = (facts: readonly DispatchFact[], o: { base?: readonly DispatchFact[]; b?: number; recipient?: string | null; members?: FamilyMember[]; recipientClass?: Run["recipientClass"] } = {}) =>
  run({ b: o.b ?? 100, reads: reads(facts, { lookups: lookupFor(o.base ?? facts, o.b ?? 100, o.recipient === undefined ? "ses_C" : o.recipient),
    family: { status: "ok", members: o.members ?? [C] } }), ...(o.recipientClass ? { recipientClass: o.recipientClass } : {}) })

function page(result: DispatchAnswer) {
  if (result.status !== "page") throw new Error(`expected a page, got ${result.status}`)
  return result
}
const label = (item: ReturnType<typeof page>["items"][number]) => (item.kind === "fact" ? `#${item.fact.seq}` : `n:${item.child.child}`)
const labels = (result: DispatchAnswer) => page(result).items.map(label)
const startItem = (result: DispatchAnswer, seq: number) => {
  const item = page(result).items.find(candidate => candidate.kind === "fact" && candidate.fact.seq === seq)
  if (!item) throw new Error(`no item #${seq}`)
  return item.dispatch
}
const bytes = (value: unknown) => JSON.stringify(value)

/** Spies that fail the test if an input that must not be consulted is read or called. */
const never = (what: string) => () => { throw new Error(`${what} must not be consulted`) }
/** The same reads with a host lookup that fails the test if it is touched. */
const noLookups = (r: DispatchReads): DispatchReads =>
  Object.defineProperty({ owner: r.owner, final: r.final, family: r.family } as DispatchReads, "lookups", { get: never("reads.lookups"), enumerable: true })
const trapped = <T extends object>(base: T, what: string, fields: (keyof T)[]): T => {
  const out = { ...base }
  for (const field of fields) Object.defineProperty(out, field, { get: never(`${what}.${String(field)}`), enumerable: true })
  return out
}

describe("B1 base selection (L0): row-local conditions only", () => {
  const call = (o: Over = {}, f: Parameters<typeof finish>[2] = {}) => [start(40, { key: 1, ...o }), finish(60, 40, { key: 1, ...o, ...f })]
  const one = (facts: DispatchFact[]) => selected(facts, 100).map(({ startSeq, finishSeq }) => [startSeq, finishSeq])

  test("a marked, paired, exact-keyed subagent call completed or errored is a candidate, with its full identity", () => {
    expect(selected(call(), 100)).toEqual([{ startSeq: 40, startId: "s40", finishSeq: 60, finishId: "e60", messageId: "msg1", callId: "call1", status: "completed" }])
  })

  test.each<[string, DispatchFact[]]>([
    ["a start whose tool is not exactly subagent", call({ tool: "Subagent" })],
    ["a start of subagent2", call({ tool: "subagent2" })],
    ["a finish whose status is neither completed nor error", call({}, { status: "running" })],
    ["an error finish, although every author mark and the reported-child mark are present (H15, amendment 5)", call({}, { status: "error", mark: true, reported: true })],
    ["a finish with no reported-child mark (every legacy finish)", call({}, { reported: false })],
    ["a start with no author mark", call({ mark: false }, { mark: true })],
    ["a finish with no author mark", call({}, { mark: false })],
    ["a start with a capture gap", call({ gap: true })],
    ["a finish whose input digest differs", [start(40, { key: 1 }), finish(60, 40, { key: 1, digest: "other" })]],
    ["a finish of another agent", call({}, { agent: "other" })],
    ["a finish that is not after its start", [start(60, { key: 1 }), finish(40, 60, { key: 1 })]],
    ["a finish naming no start (Loom's unpaired finish)", [start(40, { key: 1 }), finish(60, null, { key: 1 })]],
    ["a finish naming another start", [start(40, { key: 1 }), finish(60, 40, { key: 1, startId: "s99" })]],
    ["a start of another tool than its finish", [start(40, { key: 1 }), finish(60, 40, { key: 1, tool: "read" })]],
  ])("is not a candidate: %s", (_name, facts) => expect(one(facts)).toEqual([]))

  test.each<[string, string, boolean]>([
    ["a lone high surrogate", "c\ud800", false], ["a lone low surrogate", "c\udbff", false], ["a lone low surrogate after text", "\udc00c", false],
    ["U+FFFD", "c\ufffd", false], ["an embedded U+0000", "c\u0000d", false], ["empty text", "", false], ["201 code units", "c".repeat(201), false],
    ["200 code units", "c".repeat(200), true], ["non-ASCII", "c_é", true], ["an astral character", "c_\u{1F600}", true],
  ])("an exact key (B4): %s -> candidate %p", (_name, text, candidate) => {
    for (const field of ["messageId", "callId"] as const) {
      const s = start(40, { key: 1 }), f = finish(60, 40, { key: 1 })
      const facts = [{ ...s, call: { ...s.call!, [field]: text } }, { ...f, call: { ...f.call!, [field]: text } }]
      expect(one(facts)).toEqual(candidate ? [[40, 60]] : [])
    }
  })

  test("a call that is not exact never reaches the lookup while its neighbour does", () => {
    const bad = [start(10, { key: 2 }), finish(20, 10, { key: 2 })].map(row => ({ ...row, call: { ...row.call!, callId: "c\ufffd" } }))
    expect(one([...bad, ...call()])).toEqual([[40, 60]])
  })

  test("rows after the boundary are not read; a duplicate seq or id is a caller defect, loudly", () => {
    expect(selected(call(), 59)).toEqual([])
    expect(() => selected([plain(1), plain(1)], 100)).toThrow("unique")
    expect(() => selected([plain(1), { ...plain(2), id: "p1" }], 100)).toThrow("unique")
    expect(() => selected([plain(1)], 1.5)).toThrow("integer")
  })

  test("there is no candidate-count cutoff: every eligible finish names at most one start", () => {
    const facts = Array.from({ length: 120 }, (_, i) => [start(1000 + i * 2, { key: i }), finish(1001 + i * 2, 1000 + i * 2, { key: i })]).flat()
    expect(selected(facts, 5000)).toHaveLength(120)
  })

  test("no class is read at base: a class that cannot be read does not matter, and any class gives the same selection", () => {
    const facts = call()
    const hidden = facts.map(fact => trapped(fact, "fact", ["author"]))
    expect(selected(hidden, 100)).toEqual(selected(facts, 100))
    const everyClass = (author: Classification) => facts.map(fact => ({ ...fact, author }))
    expect(selected(everyClass("different"), 100)).toEqual(selected(everyClass("matched"), 100))
    expect(selected(everyClass("unestablished"), 100)).toEqual(selected(facts, 100))
  })
})

describe("B1 eligible population and B2 final release: examples Y1-Y7", () => {
  const pair = [start(40, { key: 1 }), finish(60, 40, { key: 1 })]
  const y1 = answer(pair)

  test("Y1 no extra row: the call binds, its note is suppressed, and the page shows the host outcome and the control", () => {
    expect(startItem(y1, 40)).toEqual({ outcome: "completed", handle: "hC" })
    expect(labels(y1)).toEqual(["#40", "#60"])
  })

  test("Y2 a start of X's previous lifetime (author class different): the call binds and the row is not shown, not counted and not hashed", () => {
    const hidden = start(50, { key: 1, author: "different" })
    const facts = [...pair, hidden]
    const y2 = answer(facts)
    expect(startItem(y2, 40)).toEqual({ outcome: "completed", handle: "hC" })
    expect(labels(y2)).not.toContain("#50")
    expect(bytes(y2)).toBe(bytes(y1)) // no count, no digest and no response byte differs from Y1
    // The nearby permitted case: the same row with a class that is not different is in J(b), so it rejects the key and is shown.
    const eligible = answer([...pair, { ...hidden, author: "unestablished" }])
    expect(startItem(eligible, 40)?.handle).toBeNull()
    expect(labels(eligible)).toContain("#50")
  })

  test("Y2 for a finish: a different-class second finish with the key neither rejects the key nor counts for pairing", () => {
    const facts = [...pair, finish(70, null, { key: 1, author: "different" })]
    expect(bytes(answer(facts))).toBe(bytes(y1))
  })

  test("Y3 and Y4 (a classified row, a malformed or unreadable row) are not facts, so they are not input at all", () => {
    // The module's population is Fact(b) by contract, so a hidden row is not representable: the same input as Y1 gives the same answer.
    // That the rows are filtered is the journal's one SQL fact rule and is proved where that rule runs (retained-journal tests), not here.
    expect(bytes(answer(pair))).toBe(bytes(y1))
  })

  test("Y5 an eligible unpaired finish with the key rejects the key, yet A1's outcome stays completed (condition 7 holds)", () => {
    const y5 = answer([...pair, finish(70, null, { key: 1, author: "unestablished", mark: false })])
    expect(startItem(y5, 40)).toEqual({ outcome: "completed", handle: null })
    expect(labels(y5)).toContain("#70")
  })

  test("Y6 an eligible unmarked start with the key rejects the key; the start and its outcome are shown", () => {
    const y6 = answer([...pair, start(50, { key: 1, tool: "read", mark: false, author: "unestablished" })])
    expect(startItem(y6, 40)).toEqual({ outcome: "completed", handle: null })
    expect(labels(y6)).toContain("#50")
  })

  test("Y7 a conflict after the base makes s unestablished at the release: still looked up at base, unbound at the release, still shown", () => {
    const final = [{ ...pair[0]!, author: "unestablished" as const }, pair[1]!]
    expect(selected(pair, 100)).toHaveLength(1) // base selection is the same row-local answer
    const y7 = answer(final, { base: pair })
    expect(startItem(y7, 40)).toEqual({ outcome: "completed", handle: null })
    expect(labels(y7)).toEqual(["#40", "n:ses_C", "#60"]) // unbound: the child keeps its family note
  })

  test("base selection is the same in every Y row, and no class is read before the release", () => {
    const rows: DispatchFact[][] = [pair, [...pair, start(50, { key: 1, author: "different" })], [...pair, finish(70, null, { key: 1 })], [...pair, start(50, { key: 1, mark: false })]]
    for (const facts of rows) expect(selected(facts, 100).filter(c => c.startSeq === 40)).toEqual(selected(pair, 100))
  })
})

describe("B2 final release: exact occurrence, exact keys and revocation", () => {
  const pair = [start(40, { key: 1 }), finish(60, 40, { key: 1 })]

  test("W1: the answer binds s to C with C's handle and suppresses C's note; recipientLifetime is asked once, for that finish and child", () => {
    const asked: [number, string, string][] = []
    const result = answer(pair, { recipientClass: (fin, child) => { asked.push([fin.seq, fin.id, child]); return "matched" } })
    expect(startItem(result, 40)).toEqual({ outcome: "completed", handle: "hC" })
    expect(labels(result)).toEqual(["#40", "#60"])
    expect(asked).toEqual([[60, "e60", "ses_C"]])
  })

  test("a host result applies only to the exact occurrence: a finish row or status that differs is unbound", () => {
    const base = pair
    const replaced = [pair[0]!, finish(61, 40, { key: 1 })] // the same message and call, another finish row
    expect(startItem(answer(replaced, { base }), 40)?.handle).toBeNull()
    const errored = [pair[0]!, finish(60, 40, { key: 1, status: "error" })] // E5 variant: a result stored for (40, 60, completed)
    expect(startItem(answer(errored, { base }), 40)?.handle).toBeNull()
    expect(startItem(answer(pair, { base }), 40)?.handle).toBe("hC") // the nearby permitted case
    const restarted = [start(41, { key: 1 }), finish(60, 41, { key: 1 })] // the same finish and key, another start
    expect(startItem(answer(restarted, { base }), 41)?.handle).toBeNull()
  })

  test("R11 a failed call never binds: an error finish with every mark is not a candidate, no lookup or class is asked, the start shows error and the child keeps its note", () => {
    const errored = [start(40, { key: 1 }), finish(60, 40, { key: 1, status: "error", reported: true })]
    expect(selected(errored, 100)).toEqual([]) // nothing reaches the host lookup
    const asked: string[] = []
    const result = answer(errored, { recipientClass: (_f, child) => { asked.push(child); return "matched" } })
    expect(startItem(result, 40)).toEqual({ outcome: "error", handle: null })
    expect(labels(result)).toEqual(["#40", "n:ses_C", "#60"]) // family navigation only
    expect(asked).toEqual([])
    // Even a host result forged for the error finish, and a result stored while the finish still read completed, is not applied at the release.
    const forged = { identity: { startSeq: 40, startId: "s40", finishSeq: 60, finishId: "e60", messageId: "msg1", callId: "call1", status: "error" }, recipient: "ses_C" }
    const withForged = run({ reads: reads(errored, { lookups: { status: "ok", results: [forged as unknown as LookupResult] } }),
      recipientClass: (_f, child) => { asked.push(child); return "matched" } })
    expect(startItem(withForged, 40)).toEqual({ outcome: "error", handle: null })
    expect(startItem(answer(errored, { base: [start(40, { key: 1 }), finish(60, 40, { key: 1 })] }), 40)).toEqual({ outcome: "error", handle: null })
    expect(asked).toEqual([])
    // The nearby permitted case: the same call completed binds.
    expect(startItem(answer([start(40, { key: 1 }), finish(60, 40, { key: 1 })]), 40)).toEqual({ outcome: "completed", handle: "hC" })
  })

  test("an error finish still counts for key uniqueness: it rejects a completed call that shares the key, whether paired or not", () => {
    const completed = [start(40, { key: 1 }), finish(60, 40, { key: 1 })]
    expect(startItem(answer([...completed, finish(70, null, { key: 1, status: "error", author: "unestablished" })]), 40)).toEqual({ outcome: "completed", handle: null })
    expect(startItem(answer([...completed, start(50, { key: 1, tool: "task" }), finish(55, 50, { key: 1, tool: "task", status: "error" })]), 40)).toEqual({ outcome: "completed", handle: null })
    // A hidden error finish of another lifetime does not.
    expect(startItem(answer([...completed, finish(70, null, { key: 1, status: "error", author: "different" })]), 40)).toEqual({ outcome: "completed", handle: "hC" })
  })

  test("a pair whose status is neither completed nor error shows no outcome", () => {
    const unknown = [start(40, { key: 1 }), finish(60, 40, { key: 1, status: "running" })]
    expect(startItem(answer(unknown), 40)).toEqual({ outcome: null, handle: null })
  })

  test("E5 the persisted part's status disagrees: the lookup gave no recipient, so the call is unbound", () => {
    expect(startItem(answer(pair, { recipient: null }), 40)).toEqual({ outcome: "completed", handle: null })
  })

  test("E1 a later unpaired finish with the key: outside P(100) it changes nothing; in P(130) it rejects the key while the outcome stays completed", () => {
    const e2 = finish(105, null, { key: 1, author: "unestablished", mark: false })
    const facts = [...pair, e2]
    expect(bytes(answer(facts, { b: 100, base: pair }))).toBe(bytes(answer(pair, { b: 100 })))
    const next = answer(facts, { b: 130, base: facts })
    expect(startItem(next, 40)).toEqual({ outcome: "completed", handle: null })
    expect(labels(next)).toContain("#105")
  })

  test("E2 a conflict on C: every start whose result names C is unbound, and C's note returns", () => {
    const two = [...pair, start(70, { key: 2 }), finish(80, 70, { key: 2 })]
    const result = answer(two, { recipientClass: () => "unestablished" })
    expect([startItem(result, 40)?.handle, startItem(result, 70)?.handle]).toEqual([null, null])
    expect(labels(result)).toContain("n:ses_C")
    const bound = answer(two)
    expect([startItem(bound, 40)?.handle, startItem(bound, 70)?.handle]).toEqual(["hC", "hC"])
    expect(labels(bound)).not.toContain("n:ses_C")
  })

  test("E3 a conflict on X leaves s unestablished: unbound, shown, and recipientLifetime is never asked for it", () => {
    const asked: string[] = []
    const result = answer([{ ...pair[0]!, author: "unestablished" }, pair[1]!], { base: pair, recipientClass: (_f, child) => { asked.push(child); return "matched" } })
    expect(startItem(result, 40)?.handle).toBeNull()
    expect(asked).toEqual([])
  })

  test("a different or unestablished recipient class is unbound; only matched binds, and the class is asked only after both author classes matched", () => {
    expect(startItem(answer(pair, { recipientClass: () => "different" }), 40)?.handle).toBeNull()
    expect(startItem(answer(pair, { recipientClass: () => "unestablished" }), 40)?.handle).toBeNull()
    const finishDifferent = [pair[0]!, { ...pair[1]!, author: "different" as const }]
    const asked: string[] = []
    const result = answer(finishDifferent, { base: pair, recipientClass: (_f, child) => { asked.push(child); return "matched" } })
    expect(startItem(result, 40)).toEqual({ outcome: null, handle: null }) // the finish is outside J(b): the start is unpaired
    expect(asked).toEqual([])
  })

  test("E6 a second started row with the key, of any tool, rejects the key although base selection looked it up", () => {
    const other = start(45, { key: 1, tool: "task" })
    const facts = [...pair, other]
    expect(selected(facts, 100)).toHaveLength(1)
    const result = answer(facts)
    expect(startItem(result, 40)).toEqual({ outcome: "completed", handle: null })
    expect(startItem(result, 45)).toBeNull() // nothing names 45: it is not a dispatch start
  })

  test("a second started row with the same correlation key also ends the pairing (condition 7): the outcome is null", () => {
    const result = answer([...pair, start(45, { key: 1 })])
    expect(startItem(result, 40)).toEqual({ outcome: null, handle: null })
  })

  test("a second finish naming the same start, or a second finish with the key, rejects the key", () => {
    expect(startItem(answer([...pair, finish(70, 40, { key: 1 })]), 40)).toEqual({ outcome: null, handle: null })
    expect(startItem(answer([...pair, finish(70, null, { key: 1 })]), 40)?.handle).toBeNull()
  })

  test("a recipient outside E(X), an inexact one, or one without a usable control is unbound; a note stays unless a control is usable", () => {
    expect(startItem(answer(pair, { recipient: "ses_other" }), 40)?.handle).toBeNull()
    expect(startItem(answer(pair, { recipient: "ses\ufffd" }), 40)?.handle).toBeNull()
    const noControl = answer(pair, { members: [{ ...C, handle: null }] })
    expect(startItem(noControl, 40)?.handle).toBeNull()
    expect(labels(noControl)).toContain("n:ses_C") // D15: a member with no usable control keeps its note
    expect(labels(answer(pair, { recipient: "ses_other" }))).toContain("n:ses_C")
  })

  test("dispatch never creates a note or a family member: a bound call to a child outside E(X) adds nothing", () => {
    expect(labels(answer(pair, { members: [], recipient: "ses_C" }))).toEqual(["#40", "#60"])
  })

  test("a start bound to C suppresses C's note wherever the start sits in the read, also after the note's own time", () => {
    const late = [start(900, { key: 7, time: 9000 }), finish(910, 900, { key: 7, time: 9100 })]
    expect(labels(answer(late, { b: 1000 }))).toEqual(["#900", "#910"])
  })

  test("the same host result twice is a caller defect", () => {
    const [one] = selected(pair, 100)
    expect(() => run({ reads: reads(pair, { lookups: { status: "ok", results: [{ identity: one!, recipient: "ses_C" }, { identity: one!, recipient: "ses_C" }] } }) })).toThrow("once")
  })

  test("only a subagent start is a dispatch start; every other fact and every finish carries none", () => {
    const result = answer([...pair, start(70, { tool: "Subagent" }), start(80, { tool: "subagent2" }), plain(90)])
    expect(page(result).items.map(item => [label(item), item.dispatch !== null])).toEqual([["#40", true], ["#60", false], ["#70", false], ["#80", false], ["#90", false]])
  })
})

describe("what binds is exactly the eligible, unique, matched candidate (seeded model check)", () => {
  // An independent oracle written as one conjunction over the eligible rows J(b): the start and finish are the only rows with their message
  // and call key and their correlation, both author classes are matched, base selection chose them, and the host named an exact member
  // whose control is usable and whose lifetime class is matched. A bound start must satisfy all of it, and one that does must bind.
  test("random worlds with colliding keys, hidden classes, marks and gaps", () => {
    let state = 12345
    const random = () => { state = (state * 1103515245 + 12345) & 0x7fffffff; return state / 0x7fffffff }
    const pick = <T,>(values: readonly T[]) => values[Math.floor(random() * values.length)]!
    let bound = 0, unboundByKey = 0, failedUnbound = 0
    for (let world = 0; world < 1500; world++) {
      const facts: DispatchFact[] = []
      let seq = 1
      for (let i = 0; i < 1 + Math.floor(random() * 4); i++) {
        const key = pick([1, 2, 3, 4, 5, 6, 7, 8]), author = pick<Classification>(["matched", "matched", "matched", "matched", "matched", "unestablished", "different"])
        const tool = pick(["subagent", "subagent", "subagent", "subagent", "task"]), s = seq++
        facts.push(start(s, { key, tool, author, mark: random() > 0.05, gap: random() < 0.05 }))
        if (random() < 0.9) facts.push(finish(seq++, random() < 0.95 ? s : null, { key, tool, author: pick<Classification>(["matched", "matched", "matched", "matched", "different", "unestablished"]),
          status: pick(["completed", "completed", "completed", "error"]), reported: random() > 0.05, mark: random() > 0.05 }))
      }
      const members = pick([[C], [C], [C], [{ ...C, handle: null }], []])
      const recipient = pick(["ses_C", "ses_C", "ses_C", "ses_other", null])
      const result = page(run({ reads: reads(facts, { family: { status: "ok", members }, lookups: lookupFor(facts, 100, recipient) }) }))
      const eligible = facts.filter(fact => fact.author !== "different")
      const chosen = new Set(selected(facts, 100).map(candidate => candidate.startId))
      for (const item of result.items) {
        if (item.kind !== "fact" || !item.dispatch) continue
        const row = facts.find(fact => fact.seq === item.fact.seq)!
        const finishOf = facts.find(fact => fact.call?.startId === row.id)
        const carriers = eligible.filter(fact => fact.call?.messageId === row.call!.messageId && fact.call?.callId === row.call!.callId)
        const sameStarts = eligible.filter(fact => fact.call?.phase === "started" && fact.call.correlationKey === row.call!.correlationKey)
        const namedFinishes = eligible.filter(fact => fact.call?.startId === row.id)
        const permitted = chosen.has(row.id) && finishOf !== undefined && row.author === "matched" && finishOf.author === "matched"
          && carriers.filter(fact => fact.call!.phase === "started").length === 1 && carriers.filter(fact => fact.call!.phase === "finished").length === 1
          && sameStarts.length === 1 && namedFinishes.length === 1 && finishOf.call!.status === "completed" && recipient === "ses_C" && members.length === 1 && members[0]!.handle !== null
        expect({ seq: row.seq, bound: item.dispatch.handle !== null }).toEqual({ seq: row.seq, bound: permitted })
        if (permitted) bound++
        else if (finishOf?.call?.status === "error" && finishOf.call.reportedChildMark) failedUnbound++
        else if (chosen.has(row.id) && (carriers.length > 2 || sameStarts.length > 1)) unboundByKey++
      }
    }
    expect(bound).toBeGreaterThan(150)
    expect(unboundByKey).toBeGreaterThan(30)
    expect(failedUnbound).toBeGreaterThan(30) // marked error finishes were present and never bound
  })
})

describe("B8 chain: modes, digests, decision table V1-V4 and interleavings F1-F8", () => {
  // The common first page of the worked traces (B8 "Worked proof traces for D14"): a recipients chain at b = 100 whose consumed prefix ends
  // after s40 (bound to C, outcome completed) and s70 (no finish). C's note would lie at time 450, inside the range, but it is suppressed.
  const trace = [start(40, { key: 1 }), finish(60, 40, { key: 1 }), start(70, { key: 2 }), plain(80), plain(90)]
  const page1 = () => page(run({ b: 100, limit: 3, reads: reads(trace, { lookups: lookupFor(trace, 100) }) }))
  const position = () => { const next = page1().next; if (!next) throw new Error("expected a continuation"); return next }
  // Page 2 at b = 130: s70's finish committed at seq 110, after the boundary key.
  const later = [...trace, finish(110, 70, { key: 2 })]
  const failedLookups: LookupRead = { status: "failed" }

  test("page 1 is a recipients chain and its position binds dispatch outcomes plus association state", () => {
    const one = page1()
    expect(one.modes).toEqual({ family: "family-links", dispatch: "recipients" })
    expect(one.items.map(label)).toEqual(["#40", "#60", "#70"])
    expect(one.items.map(item => item.dispatch)).toEqual([{ outcome: "completed", handle: "hC" }, null, { outcome: null, handle: null }])
    const held = position()
    expect(Object.keys(held).sort()).toEqual(["associationTracking", "bind", "lifetime", "modes", "out", "outBase", "sequence", "upper"])
    expect(Object.keys(held.sequence).sort()).toEqual(["boundary", "consumed", "prefix"])
    for (const secret of ["ses_C", "hC", "s40", "e60", "LC"]) expect(bytes(held)).not.toContain(secret) // no start, recipient, handle or pair
    for (const digest of [held.out, held.outBase, held.bind, held.sequence.prefix]) expect(digest).toMatch(/^[0-9a-f]{64}$/)
    expect(new Set([held.out, held.outBase, held.bind, held.sequence.prefix]).size).toBe(4)
    expect(held.associationTracking).toBe(true)
    expect(held.lifetime).toBe("LX")
  })

  test("the digests are keyed with the owner key and a label each: another key gives other digests", () => {
    const other = page(readDispatchPage({ boundary: 100, limit: 3, key: "another", reads: reads(trace, { lookups: lookupFor(trace, 100) }), recipientClass: matched })).next!
    const held = position()
    expect([other.out, other.outBase, other.bind, other.sequence.prefix]
      .some((digest, i) => digest === [held.out, held.outBase, held.bind, held.sequence.prefix][i])).toBe(false)
  })

  test("each digest is HMAC-SHA256(owner key, label || canonical list), with a label of its own (known answers)", () => {
    const held = position()
    const mac = (label: string, list: unknown) => createHmac("sha256", KEY).update(label + JSON.stringify(list)).digest("hex")
    const outBase = mac("loom.prefix.out.v1:base", [
      [40, "s40", "m40", null, "completed"], [60, "e60", "m60", null, null], [70, "s70", "m70", null, null],
    ])
    const attribution = mac("loom.prefix.out.v1:association-attribution", [])
    expect(held.outBase).toBe(outBase)
    expect(held.out).toBe(mac("loom.prefix.out.v1", JSON.stringify([outBase, attribution])))
    expect(held.bind).toBe(mac("loom.prefix.bind.v1", [[40, "s40", "hC"], [70, "s70", null]]))
    // C_seq is ADR-013's evidence over the merged sequence, without any call control's target: facts and (here no) notes, keys and ties.
    const identity = (seq: number) => JSON.stringify(["fact", `m${seq}`, "matched"])
    expect(held.sequence.prefix).toBe(mac("loom.prefix.seq.v1", [[identity(40), [0, at(400), 0, 40], false], [identity(60), [0, at(600), 0, 60], false], [identity(70), [0, at(700), 0, 70], false]]))
    expect(held.sequence.consumed).toBe(3)
    expect(held.sequence.boundary).toEqual([0, at(700), 0, 70])
  })

  test("C_seq leaves the targets out: two reads that differ only in which calls are bound have equal C_seq and different C_bind", () => {
    const calls = [start(40, { key: 1 }), finish(60, 40, { key: 1 }), start(70, { key: 2 }), finish(80, 70, { key: 2 }), plain(90)]
    const results = (all: boolean): LookupRead => {
      const chosen = selected(calls, 100).filter(candidate => all || candidate.startSeq === 40)
      return { status: "ok", results: chosen.map(identity => ({ identity, recipient: "ses_C" })) }
    }
    const both = page(run({ limit: 4, reads: reads(calls, { lookups: results(true) }) })).next!
    const one = page(run({ limit: 4, reads: reads(calls, { lookups: results(false) }) })).next!
    expect(both.sequence).toEqual(one.sequence)
    expect(both.out).toBe(one.out) // the pairs are intact either way
    expect(both.bind).not.toBe(one.bind)
  })

  test("V4 (every read the chain needs) and an unchanged consumed prefix continue to the rest of the sequence, in the stored modes", () => {
    const afterBoundary = [...trace, plain(120, 1200)]
    const two = run({ b: 130, limit: 3, after: position(), reads: reads(afterBoundary, { lookups: lookupFor(afterBoundary, 130) }) })
    expect(labels(two)).toEqual(["#80", "#90", "#120"])
    expect(page(two).modes).toEqual({ family: "family-links", dispatch: "recipients" })
    expect(page(two).next).toBeNull()
  })

  test("F5 a consumed outcome changed while the binding is unknown: a changed read through C_out alone, whether C_bind would have stayed equal or not", () => {
    const stored = position()
    // The successful lookup of the later read names C for s40 and nothing for s70 (s70 stays unbound, as on page 1).
    const lookups: LookupRead = { status: "ok", results: selected(later, 130).map(identity => ({ identity, recipient: identity.startSeq === 40 ? "ses_C" : null })) }
    expect(lookups.results.map(result => [result.identity.startSeq, result.recipient])).toEqual([[40, "ses_C"], [70, null]])
    const members = trapped<Extract<DispatchReads["family"], { status: "ok" }>>({ status: "ok", members: [C] }, "family", ["members"])
    const worlds: { name: string; recipientClass: Classification; stillBound: boolean }[] = [
      { name: "s40 still matched: C_bind would be equal", recipientClass: "matched", stillBound: true },
      { name: "s40 revoked by a conflict on C: C_bind would differ", recipientClass: "unestablished", stillBound: false },
    ]
    const failedBytes: string[] = []
    for (const world of worlds) {
      const class_ = () => world.recipientClass
      // Successful controls first. A fresh read of the same prefix (limit 4 reaches the stored boundary when C's note returns) is compared with page 1.
      const fresh = page(run({ b: 130, limit: world.stillBound ? 3 : 4, reads: reads(later, { lookups }), recipientClass: class_ }))
      expect({ world: world.name, handles: fresh.items.flatMap(item => (item.dispatch ? [item.dispatch.handle] : [])) })
        .toEqual({ world: world.name, handles: world.stillBound ? ["hC", null] : [null, null] })
      expect(fresh.next?.sequence.boundary).toEqual(stored.sequence.boundary)
      expect(fresh.next?.out).not.toBe(stored.out) // s70's outcome changed in both worlds
      expect({ world: world.name, bindEqual: fresh.next?.bind === stored.bind }).toEqual({ world: world.name, bindEqual: world.stillBound })
      // With every read successful the answer is a changed read in both worlds.
      expect(run({ b: 130, limit: 3, after: stored, reads: reads(later, { lookups }), recipientClass: class_ })).toEqual({ status: "changed" })
      // Now both batches fail. Nothing about the binding is consulted or classified, and the response does not depend on the world.
      const asked: string[] = []
      const failed = run({ b: 130, limit: 3, after: stored, reads: reads(later, { family: members, lookups: failedLookups }),
        recipientClass: (_f, child) => { asked.push(child); return world.recipientClass } })
      expect({ world: world.name, status: failed.status, asked }).toEqual({ world: world.name, status: "changed", asked: [] })
      failedBytes.push(bytes(failed))
    }
    expect(failedBytes[0]).toBe(failedBytes[1])
    // The nearby case: with no outcome change the same failure is interrupted, so the verdict really rests on C_out.
    expect(run({ b: 130, limit: 3, after: stored, reads: reads(trace, { family: members, lookups: failedLookups }) }).status).toBe("interrupted")
  })

  test("F6 an unknown binding only: interrupted, not a changed read; C's suppressed note is never recomputed into the range", () => {
    const family = trapped<Extract<DispatchReads["family"], { status: "ok" }>>({ status: "ok", members: [C] }, "family", ["members"])
    const retryOne = () => run({ b: 130, limit: 3, after: position(), reads: reads(trace, { family, lookups: failedLookups }), recipientClass: never("recipientLifetime") })
    expect(retryOne()).toEqual({ status: "interrupted" })
    expect(bytes(retryOne())).toBe(bytes(retryOne())) // Retry repeats exactly; nothing restarts
  })

  test("F6 Retry (a): the batch now succeeds and s40 is still bound, so C's note stays suppressed: continue", () => {
    const retry = run({ b: 130, limit: 3, after: position(), reads: reads(trace, { lookups: lookupFor(trace, 130) }) })
    expect(retry.status).toBe("page")
    expect(labels(retry)).toEqual(["#80", "#90"])
  })

  test("F6 Retry (b): a conflict on C commits before the Retry: s40 is unbound, C's note returns into the range, a true changed read", () => {
    const retry = run({ b: 130, limit: 3, after: position(), reads: reads(trace, { lookups: lookupFor(trace, 130) }), recipientClass: () => "unestablished" })
    expect(retry).toEqual({ status: "changed" })
    // The fresh page of that same read shows C's note inside the range, which is why C_seq differs as well.
    expect(labels(run({ b: 130, limit: 4, reads: reads(trace, { lookups: lookupFor(trace, 130) }), recipientClass: () => "unestablished" }))).toEqual(["#40", "n:ses_C", "#60", "#70"])
  })

  test("E1 on the next answer: a binding-only change with every read complete is a changed read through C_bind, with C_out equal", () => {
    const e2 = finish(105, null, { key: 1, author: "unestablished", mark: false })
    const withDuplicate = [...trace, e2]
    const e1Reads = reads(withDuplicate, { lookups: lookupFor(withDuplicate, 130) })
    expect(run({ b: 130, limit: 3, after: position(), reads: e1Reads })).toEqual({ status: "changed" })
    // What page 1 would have stored had s40 been unbound (C's note then lies inside the range, so limit 4 reaches the same boundary).
    const unbound = page(run({ b: 100, limit: 4, reads: reads(trace, { lookups: { status: "ok", results: [] } }) })).next!
    const stored = position()
    expect(unbound.sequence.boundary).toEqual(stored.sequence.boundary)
    expect(unbound.out).toBe(stored.out) // C_out is equal: s40's ADR-007 pair is intact
    expect(unbound.bind).not.toBe(stored.bind)
    // The same answer continues from the position that is right in every component, and is a change from one that differs only in C_bind.
    expect(run({ b: 130, limit: 3, after: unbound, reads: e1Reads }).status).toBe("page")
    expect(run({ b: 130, limit: 3, after: { ...unbound, bind: stored.bind }, reads: e1Reads })).toEqual({ status: "changed" })
  })

  describe("decision table: each stored component is tampered alone under each set of completed reads", () => {
    type Part = "none" | "seq" | "out" | "bind"
    const tamper = (held: DispatchPosition, part: Part): DispatchPosition =>
      part === "seq" ? { ...held, sequence: { ...held.sequence, prefix: "x" } } : part === "out" ? { ...held, out: "x" } : part === "bind" ? { ...held, bind: "x" } : held
    const family = (status: "failed" | "over-limit"): DispatchReads["family"] => ({ status })
    const outcomesOnly = () => {
      const first = page(run({ b: 100, limit: 3, reads: reads(trace, { lookups: failedLookups }) }))
      expect(first.modes).toEqual({ family: "family-links", dispatch: "outcomes-only" })
      return first.next!
    }
    const cases: [string, () => DispatchPosition, (part: Part) => DispatchReads, Record<Part, DispatchAnswer["status"]>][] = [
      ["V1 N_X failed", position, () => reads(trace, { owner: { status: "failed" } }), { none: "interrupted", seq: "interrupted", out: "interrupted", bind: "interrupted" }],
      ["V1 L_f failed", position, () => reads(trace, { final: { status: "failed" } }), { none: "interrupted", seq: "interrupted", out: "interrupted", bind: "interrupted" }],
      ["V2 family failed, recipients chain", position, () => reads(trace, { family: family("failed") }), { none: "interrupted", seq: "interrupted", out: "changed", bind: "interrupted" }],
      ["V2 family over the limit, recipients chain", position, () => reads(trace, { family: family("over-limit") }), { none: "interrupted", seq: "interrupted", out: "changed", bind: "interrupted" }],
      ["V2 family failed, outcomes-only chain (C_bind is computable)", outcomesOnly, () => reads(trace, { family: family("failed") }), { none: "interrupted", seq: "interrupted", out: "changed", bind: "changed" }],
      ["V3 a batch failed, recipients chain", position, () => reads(trace, { lookups: failedLookups }), { none: "interrupted", seq: "interrupted", out: "changed", bind: "interrupted" }],
      ["V4 every read completed", position, () => reads(trace, { lookups: lookupFor(trace, 130) }), { none: "page", seq: "changed", out: "changed", bind: "changed" }],
    ]
    test.each(cases)("%s", (_name, held, readsFor, expected) => {
      for (const part of ["none", "seq", "out", "bind"] as const)
        expect({ part, verdict: run({ b: 130, limit: 3, after: tamper(held(), part), reads: readsFor(part) }).status }).toEqual({ part, verdict: expected[part] })
    })

    test("V3 forms no C_seq digest: no member and no recipientLifetime is read", () => {
      const members = trapped<Extract<DispatchReads["family"], { status: "ok" }>>({ status: "ok", members: [C] }, "family", ["members"])
      expect(run({ b: 130, limit: 3, after: position(), reads: reads(trace, { family: members, lookups: failedLookups }), recipientClass: never("recipientLifetime") }).status).toBe("interrupted")
    })
  })

  test("F1 page 1: the family read succeeds and batch 2 of 3 fails: every member keeps its note, no call links, later pages issue no host lookup", () => {
    const one = page(run({ b: 100, limit: 3, reads: reads(trace, { lookups: failedLookups }) }))
    expect(one.modes).toEqual({ family: "family-links", dispatch: "outcomes-only" })
    expect(one.items.map(label)).toEqual(["#40", "n:ses_C", "#60"])
    expect(one.items.map(item => item.dispatch?.handle ?? null)).toEqual([null, null, null])
    const second = run({ b: 130, limit: 3, after: one.next!, reads: noLookups(reads(trace)), recipientClass: never("recipientLifetime") })
    expect(second.status).toBe("page")
  })

  test("F2 and F8 page 2: a failed host batch or a failed Store snapshot is interrupted, and Retry is byte-identical", () => {
    for (const failing of [reads(trace, { lookups: failedLookups }), reads(trace, { final: { status: "failed" } })]) {
      const results = [1, 2].map(() => run({ b: 130, limit: 3, after: position(), reads: failing }))
      expect(results).toEqual([{ status: "interrupted" }, { status: "interrupted" }])
    }
  })

  test("F3 page 2: the family read goes over the limit: interrupted while C_out is equal; a fresh start gives no-family-links", () => {
    const over: DispatchReads["family"] = { status: "over-limit" }
    expect(run({ b: 130, limit: 3, after: position(), reads: reads(trace, { family: over }) })).toEqual({ status: "interrupted" })
    const fresh = page(run({ b: 130, limit: 3, reads: noLookups(reads(trace, { family: over })) }))
    expect(fresh.modes).toEqual({ family: "no-family-links", dispatch: "outcomes-only" })
  })

  test("F4 page 2: X is no longer admitted while a batch also failed: an established loss; and X in another lifetime is a loss too", () => {
    expect(run({ b: 130, limit: 3, after: position(), reads: reads(trace, { owner: { status: "lost" }, lookups: failedLookups }) })).toEqual({ status: "lost" })
    expect(run({ b: 130, limit: 3, after: position(), reads: reads(trace, { owner: { status: "admitted", lifetime: "LX2" }, final: { status: "failed" } }) })).toEqual({ status: "lost" })
    expect(run({ b: 130, limit: 3, after: position(), reads: reads(trace, { owner: { status: "admitted", lifetime: "LX" }, lookups: lookupFor(trace, 130) }) }).status).toBe("page")
  })

  test("F7 page 1: the family is unavailable: calls unbound, no notes, and no host lookup is read", () => {
    for (const status of ["failed", "over-limit"] as const) {
      const one = page(run({ b: 100, limit: 50, reads: trapped<DispatchReads>(reads(trace, { family: { status } }), "reads", ["lookups"]), recipientClass: never("recipientLifetime") }))
      expect(one.modes).toEqual({ family: "no-family-links", dispatch: "outcomes-only" })
      expect(one.items.map(label)).toEqual(["#40", "#60", "#70", "#80", "#90"])
      expect(one.items.map(item => item.dispatch?.handle ?? null)).toEqual([null, null, null, null, null])
    }
  })

  test("a first page whose own read failed is unavailable; an established loss on a first page is a loss", () => {
    expect(run({ reads: reads(trace, { owner: { status: "failed" } }) })).toEqual({ status: "unavailable" })
    expect(run({ reads: reads(trace, { final: { status: "failed" } }) })).toEqual({ status: "unavailable" })
    expect(run({ reads: reads(trace, { owner: { status: "lost" }, final: { status: "failed" } }) })).toEqual({ status: "lost" })
  })

  test("loop check: a deterministic host failure on every batch gives an outcomes-only chain that reaches its last page, with no lookup read", () => {
    let held: DispatchPosition | undefined, pages = 0
    for (;;) {
      const read = run({ b: 130, limit: 2, ...(held ? { after: held } : {}), reads: held ? noLookups(reads(later)) : reads(later, { lookups: failedLookups }), recipientClass: never("recipientLifetime") })
      const current = page(read)
      expect(current.modes.dispatch).toBe("outcomes-only")
      pages++
      if (!current.next) break
      held = current.next
    }
    expect(pages).toBeGreaterThan(1)
  })

  test("host batches completing in another order give the same ordered sequence and the same bytes", () => {
    const calls = [start(40, { key: 1 }), finish(60, 40, { key: 1 }), start(70, { key: 2 }), finish(80, 70, { key: 2 }), start(90, { key: 3 }), finish(95, 90, { key: 3 })]
    const lookup = lookupFor(calls, 100)
    const shuffled: LookupRead = lookup.status === "ok" ? { status: "ok", results: [...lookup.results].reverse() } : lookup
    expect(bytes(run({ reads: reads(calls, { lookups: lookup }) }))).toBe(bytes(run({ reads: reads(calls, { lookups: shuffled }) })))
  })

  test("a continuation of another lifetime of X, or whose rows were removed, never splices", () => {
    expect(run({ b: 130, limit: 3, after: { ...position(), lifetime: "LX0" }, reads: reads(trace, { lookups: lookupFor(trace, 130) }) })).toEqual({ status: "lost" })
    const removed = trace.filter(fact => fact.seq !== 70)
    expect(run({ b: 130, limit: 3, after: position(), reads: reads(removed, { lookups: lookupFor(removed, 130) }) })).toEqual({ status: "changed" })
  })

  test("E4 an unrelated fact at seq 102 is outside P(100); on the next answer it sorts after the boundary key and the chain continues", () => {
    const withRead = [...trace, plain(102, 1020)]
    expect(bytes(run({ b: 100, limit: 3, reads: reads(withRead, { lookups: lookupFor(withRead, 100) }) }))).toBe(bytes(run({ b: 100, limit: 3, reads: reads(trace, { lookups: lookupFor(trace, 100) }) })))
    expect(run({ b: 130, limit: 3, after: position(), reads: reads(withRead, { lookups: lookupFor(withRead, 130) }) }).status).toBe("page")
  })

  test("a consumed outcome that changed is a changed read on its own; a strictly later change is not", () => {
    const finishedLater = [...trace, finish(110, 70, { key: 2 })]
    expect(run({ b: 130, limit: 3, after: position(), reads: reads(finishedLater, { lookups: lookupFor(finishedLater, 130) }) }).status).toBe("changed")
    const unrelatedLater = [...trace, start(120, { key: 9 }), finish(125, 120, { key: 9 })]
    expect(run({ b: 130, limit: 3, after: position(), reads: reads(unrelatedLater, { lookups: lookupFor(unrelatedLater, 130) }) }).status).toBe("page")
  })

  test("the first page of a read with one consumed start whose outcome later changes is also caught when the outcome moves to error", () => {
    const first = page(run({ b: 100, limit: 3, reads: reads(trace, { lookups: lookupFor(trace, 100) }) }))
    const flipped = trace.map(fact => (fact.seq === 60 ? finish(60, 40, { key: 1, status: "error" }) : fact))
    expect(run({ b: 130, limit: 3, after: first.next!, reads: reads(flipped, { lookups: lookupFor(flipped, 130) }) }).status).toBe("changed")
  })

  test("the page limit and boundary are validated, and a broken family or empty key is a caller defect", () => {
    expect(() => run({ limit: 0, reads: reads(trace) })).toThrow("positive")
    expect(() => readDispatchPage({ boundary: 100, limit: 5, key: "", reads: reads(trace), recipientClass: matched })).toThrow("owner key")
    expect(() => run({ reads: reads(trace, { family: { status: "ok", members: [C, C] } }) })).toThrow("once")
  })
})

// ARS-024 section 9 (e87b7b5), "Precedence of the release checks against ARS-023 B8": the real readDispatchPage runs, then one synchronous
// step maps (module status, caller generation, release stop, first page) to a single treatment. The registry is external: the guard is an
// injected answer to "is this generation still the last of its ID", never a model of one.
describe("release precedence after readDispatchPage (ARS-024 V36a-V36g)", () => {
  const trace = [start(40, { key: 1 }), finish(60, 40, { key: 1 }), start(70, { key: 2 }), plain(80), plain(90)]
  const later = [...trace, finish(110, 70, { key: 2 })]
  const afterBoundary = [...trace, plain(120, 1200)]
  const D: FamilyMember = { child: "ses_D", lifetime: "LD", created: at(5000), handle: "hD" }
  const page1 = (facts: readonly DispatchFact[] = trace, members: FamilyMember[] = [C]) =>
    page(run({ b: 100, limit: 3, reads: reads(facts, { family: { status: "ok", members }, lookups: lookupFor(facts, 100) }) }))
  const guarded = (o: { caller?: boolean; superseded?: string[]; trap?: boolean } = {}) => {
    const calls: string[] = []
    const generations: GenerationGuard = {
      callerCurrent: () => { calls.push("caller"); return o.caller ?? true },
      handleCurrent: handle => { if (o.trap) throw new Error("a generation must not be consulted"); calls.push(handle); return !(o.superseded ?? []).includes(handle) },
    }
    return { calls, generations }
  }
  const release = (r: Run, generations: GenerationGuard) => releaseDispatchPage({ boundary: r.b ?? 100, limit: r.limit ?? 50, ...(r.after ? { after: r.after } : {}),
    key: KEY, reads: r.reads, recipientClass: r.recipientClass ?? matched, generations })
  const withheld = (result: unknown) => {
    const text = bytes(result)
    for (const leaked of ["items", "next", "modes", "handle", "hC", "hD", "ses_C", "ses_D", "#", "LC"]) expect(text).not.toContain(leaked)
  }

  test("V36a caller loss at release outranks a changed read, and every other module status", () => {
    const changed = run({ b: 130, limit: 3, after: page1().next!, reads: reads(later, { lookups: lookupFor(later, 130) }) })
    expect(changed).toEqual({ status: "changed" })
    const g = guarded({ caller: false, trap: true })
    expect(release({ b: 130, limit: 3, after: page1().next!, reads: reads(later, { lookups: lookupFor(later, 130) }) }, g.generations)).toEqual({ status: "lost" })
    expect(g.calls).toEqual(["caller"])
    // The nearby case: X still current, the same read is the changed read.
    expect(release({ b: 130, limit: 3, after: page1().next!, reads: reads(later, { lookups: lookupFor(later, 130) }) }, guarded({ trap: true }).generations)).toEqual({ status: "changed" })
    // Under a continuing page, an interrupted read and an unavailable first page too.
    const continuing = reads(afterBoundary, { lookups: lookupFor(afterBoundary, 130) })
    expect(release({ b: 130, limit: 3, after: page1().next!, reads: continuing }, guarded({ caller: false }).generations)).toEqual({ status: "lost" })
    expect(release({ b: 130, limit: 3, after: page1().next!, reads: reads(trace, { lookups: { status: "failed" } }) }, guarded({ caller: false }).generations)).toEqual({ status: "lost" })
    expect(release({ reads: reads(trace, { owner: { status: "failed" } }) }, guarded({ caller: false }).generations)).toEqual({ status: "lost" })
  })

  test("a module `lost` is a loss without consulting any generation", () => {
    const g = guarded({ trap: true })
    expect(release({ b: 130, limit: 3, after: page1().next!, reads: reads(trace, { owner: { status: "lost" } }) }, { ...g.generations, callerCurrent: never("caller") }).status).toBe("lost")
  })

  test("V36b a known difference outranks the stop: changed, and no generation is consulted", () => {
    const g = guarded({ superseded: ["hC"], trap: true })
    expect(release({ b: 130, limit: 3, after: page1().next!, reads: reads(later, { lookups: lookupFor(later, 130) }) }, g.generations)).toEqual({ status: "changed" })
    expect(g.calls).toEqual(["caller"])
  })

  test("V36c an uncomputed component with a superseded noted child: interrupted, as the module says, with the stop never consulted", () => {
    const g = guarded({ superseded: ["hC", "hD"], trap: true })
    const failed = reads(trace, { family: { status: "ok", members: [C, D] }, lookups: { status: "failed" } })
    expect(release({ b: 130, limit: 3, after: page1(trace, [C, D]).next!, reads: failed }, g.generations)).toEqual({ status: "interrupted" })
    expect(release({ reads: reads(trace, { owner: { status: "failed" } }) }, guarded({ trap: true }).generations)).toEqual({ status: "unavailable" }) // row 3, first page: unchanged
  })

  test("V36d a stop on an otherwise continuing later page: interrupted, nothing exposed; the retry sees the new generation and reports a change", () => {
    const stored = page1().next!
    const continuing = reads(afterBoundary, { lookups: lookupFor(afterBoundary, 130) })
    const moduleAnswer = page(run({ b: 130, limit: 3, after: stored, reads: continuing }))
    expect(moduleAnswer.items.map(item => item.dispatch?.handle ?? null)).toEqual([null, null, null]) // hC is on no item of this page, only in the family read
    const g = guarded({ superseded: ["hC"] })
    const stopped = release({ b: 130, limit: 3, after: stored, reads: continuing }, g.generations)
    expect(stopped).toEqual({ status: "interrupted" })
    withheld(stopped)
    expect(g.calls).toEqual(["caller", "hC"])
    // Retry: the registry now issues C's current generation. s40 was consumed bound to hC, so C_bind differs: a changed read, never a splice.
    const retried = reads(afterBoundary, { family: { status: "ok", members: [{ ...C, handle: "hC2" }] }, lookups: lookupFor(afterBoundary, 130) })
    expect(release({ b: 130, limit: 3, after: stored, reads: retried }, guarded({ trap: true }).generations)).toEqual({ status: "changed" })
  })

  test("V36e a stop for a generation outside the consumed prefix: interrupted, and the retry releases the page with the current generation", () => {
    const Cl: FamilyMember = { ...C, created: at(5000) }
    const earlier = [plain(10), start(40, { key: 1 }), finish(60, 40, { key: 1 }), plain(80)]
    const newer = [...earlier, start(300, { key: 3 }), finish(310, 300, { key: 3 })]
    const first = page(run({ b: 100, limit: 3, reads: reads(earlier, { family: { status: "ok", members: [Cl] }, lookups: lookupFor(earlier, 100, null) }) }))
    expect(first.items.map(label)).toEqual(["#10", "#40", "#60"])
    const named = (handle: string): DispatchReads => reads(newer, { family: { status: "ok", members: [{ ...Cl, handle }] }, lookups: { status: "ok",
      results: selected(newer, 400).map(identity => ({ identity, recipient: identity.startSeq === 300 ? "ses_C" : null })) } })
    const stopped = release({ b: 400, limit: 3, after: first.next!, reads: named("hC") }, guarded({ superseded: ["hC"] }).generations)
    expect(stopped).toEqual({ status: "interrupted" })
    withheld(stopped)
    const retried = release({ b: 400, limit: 3, after: first.next!, reads: named("hC2") }, guarded({ superseded: ["hC"] }).generations)
    expect(retried.status).toBe("page")
    expect(retried.status === "page" && retried.items.map(item => (item.kind === "fact" ? [item.fact.seq, item.dispatch?.handle ?? null] : "note"))).toEqual([[80, null], [300, "hC2"], [310, null]])
  })

  test("V36f a stop on a first page is the plain unavailable body with nothing stored; the retry is a new first page that decides its modes again", () => {
    for (const superseded of ["hC", "hD"]) { // a bound recipient, and a family member that no call names
      const stopped = release({ limit: 3, reads: reads(trace, { family: { status: "ok", members: [C, D] }, lookups: lookupFor(trace, 100) }) }, guarded({ superseded: [superseded] }).generations)
      expect(stopped).toEqual({ status: "unavailable-plain" })
      withheld(stopped)
    }
    const retry = release({ limit: 3, reads: reads(trace, { family: { status: "failed" } }) }, guarded({ trap: true }).generations)
    expect(retry.status === "page" && retry.modes).toEqual({ family: "no-family-links", dispatch: "outcomes-only" })
  })

  test("V36g first-page caller loss with a superseded recipient: the journal rule, no generation consulted", () => {
    const g = guarded({ caller: false, superseded: ["hC"], trap: true })
    expect(release({ limit: 3, reads: reads(trace, { lookups: lookupFor(trace, 100) }) }, g.generations)).toEqual({ status: "lost" })
    expect(g.calls).toEqual(["caller"])
  })

  test("row 5: with every generation current the page is released exactly as the module returned it, each handle asked once and null handles never", () => {
    const stored = page1().next!
    const continuing = reads(afterBoundary, { family: { status: "ok", members: [C, { ...D, handle: null }] }, lookups: lookupFor(afterBoundary, 130) })
    const g = guarded()
    const released = release({ b: 130, limit: 3, after: stored, reads: continuing }, g.generations)
    expect(bytes(released)).toBe(bytes(run({ b: 130, limit: 3, after: stored, reads: continuing })))
    expect(g.calls).toEqual(["caller", "hC"])
    const first = guarded()
    const one = release({ limit: 3, reads: reads(trace, { lookups: lookupFor(trace, 100) }) }, first.generations)
    expect(one.status === "page" && one.next).not.toBeNull() // the continuation is the caller's to store, only from a released answer
    expect(first.calls).toEqual(["caller", "hC"]) // the bound start and the family member share one generation, asked once
  })

  test("a chain without family links offers no family generation: its later pages consult the caller only", () => {
    const first = page(run({ limit: 3, reads: reads(trace, { family: { status: "failed" } }) }))
    const noFamily = Object.defineProperty({ owner: reads(trace).owner, final: reads(trace).final, lookups: reads(trace).lookups } as DispatchReads, "family", { get: never("reads.family"), enumerable: true })
    const g = guarded({ superseded: ["hC"] })
    expect(release({ b: 130, limit: 3, after: first.next!, reads: noFamily }, g.generations).status).toBe("page")
    expect(g.calls).toEqual(["caller"])
  })
})

// ARS-025 section 3.3, the fixed upper browsing edge, in NATURAL recording order: a row recorded later has the larger `seq` and the later time, and
// the Timeline shows it first. The first page fixes the edge (`upperSeq`, `head`); later pages leave out only committed facts that are provably added
// after it, strictly newer than it, and unrelated to everything in the chain. Everything else still gives `changed`.
describe("fixed upper edge (ARS-025 section 3.3)", () => {
  /** A fact recorded at `seq`, time seq * 10 (natural order). */
  const nat = (fact: DispatchFact, time: number | null = fact.seq * 10): DispatchFact => ({ ...fact, time })
  const note = (seq: number) => nat(plain(seq))
  const chain = (to: number, from = 1) => Array.from({ length: to - from + 1 }, (_, i) => note(from + i))
  const family = (members: FamilyMember[] = []): Partial<DispatchReads> => ({ family: { status: "ok", members } })
  const first = (facts: readonly DispatchFact[], b: number, limit = 50, members: FamilyMember[] = [], lookups?: LookupRead) =>
    page(run({ b, limit, reads: reads(facts, { ...family(members), ...(lookups ? { lookups } : {}) }) }))
  const resume = (after: DispatchPosition, facts: readonly DispatchFact[], b: number, limit = 50, members: FamilyMember[] = [], lookups?: LookupRead) =>
    run({ b, limit, after, reads: reads(facts, { ...family(members), ...(lookups ? { lookups } : {}) }) })
  const seqs = (result: DispatchAnswer) => page(result).items.map(item => (item.kind === "fact" ? item.fact.seq : item.child.child))

  test("the first page fixes the edge: its boundary and the tie key of its first occurrence, copied unchanged into every later position", () => {
    const facts = chain(120)
    const one = first(facts, 120, 50)
    expect(seqs(one)).toEqual(Array.from({ length: 50 }, (_, i) => 120 - i))
    expect(one.next!.upper).toEqual({ upperSeq: 120, head: [0, 1200] })
    const grown = [...facts, note(121)]
    const two = page(resume(one.next!, grown, 121, 50))
    expect(two.next!.upper).toEqual({ upperSeq: 120, head: [0, 1200] }) // not 121: the edge never moves
    expect(Object.keys(two.next!.upper)).toEqual(["upperSeq", "head"])
  })

  test("a page with no continuation needs no edge, and an undated first occurrence sets an undated head", () => {
    expect(first(chain(3), 3, 50).next).toBeNull()
    const undated = [nat(plain(1), null), nat(plain(2), null), nat(plain(3), null)]
    const one = first(undated, 3, 2)
    expect(one.next!.upper).toEqual({ upperSeq: 3, head: [1, 0] })
    // Any dated fact added after the first page is strictly newer than an undated head, so it is left out.
    const later = [...undated, note(4)]
    expect(seqs(resume(one.next!, later, 4, 2))).toEqual([3])
  })

  test("unrelated appends do not starve: before every More one new committed fact, and the chain still visits every occurrence once", () => {
    let facts = chain(120)
    let held = first(facts, 120, 50)
    const shown = [...seqs(held)]
    let boundary = 120
    while (held.next) {
      facts = [...facts, note(++boundary)] // one new unrelated fact, newer than everything and added after the first page
      const answer = resume(held.next, facts, boundary, 50)
      expect(answer.status).toBe("page")
      held = page(answer)
      shown.push(...(seqs(held) as number[]))
    }
    expect(shown).toEqual(Array.from({ length: 120 }, (_, i) => 120 - i)) // nothing repeated, nothing added after the first page, nothing skipped
    expect(boundary).toBe(122)
  })

  test("rows added after the first page that are strictly newer are never shown, however many arrive", () => {
    const facts = chain(60)
    const one = first(facts, 60, 20)
    const grown = [...facts, ...chain(90, 61)]
    const rest = page(resume(one.next!, grown, 90, 100))
    expect(seqs(rest)).toEqual(Array.from({ length: 40 }, (_, i) => 40 - i))
  })

  test("a row that is added after the first page but is NOT strictly newer than the edge stays in the read", () => {
    const facts = chain(60)
    const one = first(facts, 60, 20)
    // Older than the edge's head, below the boundary: it simply appears in its place on the next page.
    const older = [...facts, nat(plain(61), 405)]
    expect(seqs(resume(one.next!, older, 61, 100)).slice(0, 4)).toEqual([61, 40, 39, 38])
    // The edge's own time: a tie with `head` is never a candidate, so it joins the consumed prefix's top tie group and the read changed.
    expect(resume(one.next!, [...facts, nat(plain(61), 600)], 61, 100)).toEqual({ status: "changed" })
    // Strictly newer but also inside the consumed range by time is impossible; a row between head and boundary is a candidate only above head.
    expect(resume(one.next!, [...facts, nat(plain(61), 450)], 61, 100)).toEqual({ status: "changed" })
  })

  test("a row with seq at or below the edge that is now newer is not provably added: it stays and gives changed", () => {
    const facts = chain(60)
    const one = first(facts, 60, 20)
    const reclassified = facts.map(fact => (fact.seq === 5 ? nat(fact, 9000) : fact))
    expect(resume(one.next!, reclassified, 60, 100)).toEqual({ status: "changed" })
    expect(resume(one.next!, [...facts.filter(fact => fact.seq !== 5), nat(plain(5), 9000)], 61, 100)).toEqual({ status: "changed" })
  })

  test("a consumed row that is edited, removed or newly tied gives changed even with candidates present", () => {
    const facts = chain(60)
    const one = first(facts, 60, 20)
    const unrelated = note(61)
    expect(resume(one.next!, [...facts, unrelated], 61, 100).status).toBe("page")
    const edited = facts.map(fact => (fact.seq === 55 ? { ...fact, meta: "edited" } : fact))
    expect(resume(one.next!, [...edited, unrelated], 61, 100)).toEqual({ status: "changed" })
    expect(resume(one.next!, [...facts.filter(fact => fact.seq !== 55), unrelated], 61, 100)).toEqual({ status: "changed" })
    expect(resume(one.next!, [...facts, unrelated, nat(plain(62), 410)], 62, 100)).toEqual({ status: "changed" }) // a late tie member at the boundary's time
  })

  test("a new family note above the edge is never left out: it gives changed; one below it appears in its place", () => {
    const facts = chain(60)
    const one = first(facts, 60, 20, [])
    const above: FamilyMember = { child: "ses_new", lifetime: "LN", created: 9000, handle: "hN" }
    const below: FamilyMember = { child: "ses_old", lifetime: "LO", created: 115, handle: "hO" }
    expect(resume(one.next!, facts, 60, 100, [above])).toEqual({ status: "changed" })
    const placed = resume(one.next!, facts, 60, 100, [below])
    expect(placed.status).toBe("page")
    expect(seqs(placed).slice(0, 3)).toEqual([40, 39, 38])
    expect(seqs(placed)).toContain("ses_old")
  })

  describe("related appends change the chain", () => {
    // Page one is the newest 50 facts, so the call at the bottom is on a later page, with its pair still unfinished or complete.
    const lower = (calls: DispatchFact[]) => [...calls.map(fact => nat(fact)), ...chain(60, 3)]
    const withStart = () => lower([start(1, { key: 1 })])
    const withPair = () => lower([start(1, { key: 1 }), finish(2, 1, { key: 1 })])
    const firstOf = (facts: DispatchFact[], lookups?: LookupRead) => first(facts, 60, 50, [], lookups)

    test("the finish of a call in the chain (a call in flight at the edge)", () => {
      const facts = withStart()
      const one = firstOf(facts)
      expect(resume(one.next!, facts, 60, 50).status).toBe("page")
      const finished = [...facts, nat(finish(61, 1, { key: 1 }))]
      expect(resume(one.next!, finished, 61, 50)).toEqual({ status: "changed" })
    })

    test("a competing start or finish defeats the pair that is already in the chain", () => {
      const facts = withPair()
      const one = firstOf(facts)
      expect(resume(one.next!, [...facts, note(61)], 61, 50).status).toBe("page")
      expect(resume(one.next!, [...facts, nat(start(61, { key: 1 }))], 61, 50)).toEqual({ status: "changed" })
      expect(resume(one.next!, [...facts, nat(finish(61, 1, { key: 1 }))], 61, 50)).toEqual({ status: "changed" })
      // A finish that names no start changes no decision here (nothing is bound), so it is left out. The next test binds.
      expect(resume(one.next!, [...facts, nat(finish(61, null, { key: 1 }))], 61, 50).status).toBe("page")
    })

    test("a start of another tool with the same message and call decides nothing while nothing is bound, and an unrelated call decides nothing either", () => {
      const facts = withPair()
      const one = firstOf(facts)
      expect(resume(one.next!, [...facts, nat(start(61, { key: 1, tool: "task" }))], 61, 50).status).toBe("page")
      expect(resume(one.next!, [...facts, nat(start(61, { key: 9 })), nat(finish(62, 61, { key: 9 }))], 62, 50).status).toBe("page")
    })

    test("a carrier of the same message and call blocks a binding, so a new competing carrier changes a bound chain", () => {
      const C2: FamilyMember = { ...C, created: 15 }
      const facts = withPair()
      const lookups = lookupFor(facts, 60)
      const bound = page(run({ b: 60, limit: 70, reads: reads(facts, { family: { status: "ok", members: [C2] }, lookups }) }))
      expect(startItem(bound, 1)).toEqual({ outcome: "completed", handle: "hC" })
      // The same chain at limit 50: the bound start is on page two, and an unrelated append leaves it alone.
      const chained = first(facts, 60, 50, [C2], lookups)
      const unrelated = resume(chained.next!, [...facts, nat(plain(61))], 61, 50, [C2], lookupFor(facts, 61))
      expect(startItem(unrelated, 1)).toEqual({ outcome: "completed", handle: "hC" })
      // A new finish carrying the same message and call as the bound pair: the carrier count is no longer exactly one, so the binding would be
      // gone and C's note would return. That is a decision that depends on the new row.
      const carrier = nat(finish(61, null, { key: 1 }))
      expect(resume(chained.next!, [...facts, carrier], 61, 50, [C2], lookupFor([...facts, carrier], 61))).toEqual({ status: "changed" })
      const sameCall = nat(start(61, { key: 1, tool: "task" }))
      expect(resume(chained.next!, [...facts, sameCall], 61, 50, [C2], lookupFor([...facts, sameCall], 61))).toEqual({ status: "changed" })
    })

    test("a new bound call that would suppress a note in the chain changes it; an unbound new call does not", () => {
      const noteChild: FamilyMember = { ...C, created: 25 } // sits below the first page, so its note is in the chain
      const facts = chain(60)
      const lookups: LookupRead = { status: "ok", results: [] }
      const one = first(facts, 60, 50, [noteChild], lookups)
      expect(seqs(resume(one.next!, facts, 60, 50, [noteChild], lookups))).toContain("ses_C")
      const call = [nat(start(61, { key: 7 })), nat(finish(62, 61, { key: 7 }))]
      const grown = [...facts, ...call]
      expect(resume(one.next!, grown, 62, 50, [noteChild], lookupFor(grown, 62)).status).toBe("changed") // the new call binds C and would suppress its note
      expect(resume(one.next!, grown, 62, 50, [noteChild], lookupFor(grown, 62, null)).status).toBe("page") // it names nobody: unrelated
    })

    test("decisions the caller reports as different with E (`whole`) give changed; equal ones do not", () => {
      const facts = chain(60)
      const one = first(facts, 60, 50)
      const grown = [...facts, note(61)]
      const withWhole = (change: boolean) => grown.map(fact => fact.seq === 5
        ? { ...fact, meta: "m5", associationEvidence: "v", whole: { meta: "m5", associationEvidence: change ? "v+E" : "v", associationAttribution: null } } : fact)
      const base = facts.map(fact => (fact.seq === 5 ? { ...fact, meta: "m5", associationEvidence: "v" } : fact))
      const held = first(base, 60, 50)
      expect(resume(held.next!, withWhole(false), 61, 50).status).toBe("page")
      expect(resume(held.next!, withWhole(true), 61, 50)).toEqual({ status: "changed" })
      expect(one.next).not.toBeNull()
    })

    test("with E present an unknown binding is interrupted, never decided by guess, while a known difference is still changed", () => {
      const facts = withPair()
      const lookups = lookupFor(facts, 60)
      const chained = first(facts, 60, 50, [C], lookups)
      const unrelated = [...facts, note(61)]
      expect(resume(chained.next!, unrelated, 61, 50, [C], { status: "failed" })).toEqual({ status: "interrupted" })
      const competing = [...facts, nat(start(61, { key: 1 }))]
      expect(resume(chained.next!, competing, 61, 50, [C], { status: "failed" })).toEqual({ status: "changed" })
    })
  })

  test("fresh checks still apply with candidates present: X's loss, and a different lifetime, outrank the page", () => {
    const facts = chain(60)
    const one = first(facts, 60, 20)
    const grown = [...facts, note(61)]
    expect(run({ b: 61, limit: 50, after: one.next!, reads: reads(grown, { owner: { status: "lost" } }) })).toEqual({ status: "lost" })
    expect(run({ b: 61, limit: 50, after: one.next!, reads: reads(grown, { owner: { status: "admitted", lifetime: "LX2" } }) })).toEqual({ status: "lost" })
    expect(run({ b: 61, limit: 50, after: one.next!, reads: reads(grown, { owner: { status: "failed" } }) })).toEqual({ status: "interrupted" })
    expect(run({ b: 61, limit: 50, after: one.next!, reads: reads(grown, { final: { status: "failed" } }) })).toEqual({ status: "interrupted" })
  })

  test("a candidate of another lifetime of X (author different) is outside J(b) and is not left out by this rule", () => {
    const facts = chain(60)
    const one = first(facts, 60, 20)
    const hidden = nat(plain(61, undefined, "different"))
    expect(bytes(resume(one.next!, [...facts, hidden], 61, 100))).toBe(bytes(resume(one.next!, facts, 60, 100)))
  })

  test("edgeCandidates: provably added (seq above the edge) AND strictly newer (a tie key shown before the head); a tie is never one", () => {
    const edge = { upperSeq: 10, head: [0, 100] as const }
    const probe = (seq: number, time: number | null) => nat(plain(seq), time)
    const picked = edgeCandidates([probe(11, 101), probe(11 + 1, 100), probe(13, 99), probe(10, 500), probe(14, null), probe(15, 1e9)], edge)
    expect([...picked].sort((a, b) => a - b)).toEqual([11, 15])
    // An undated head: every dated fact added after the first page is newer, and an undated one is a tie.
    const undated = { upperSeq: 10, head: [1, 0] as const }
    expect([...edgeCandidates([probe(11, 5), probe(12, null), probe(9, 5)], undated)]).toEqual([11])
  })

  test("the evidence of a split tie group is bound whole: an unserved member's association is part of C_out, a member of a whole group is not", () => {
    const withEvidence = (version: string) => [1, 2, 3, 4].map(seq => nat({ ...plain(seq), associationEvidence: `v${seq}` }, 10)).map(fact => (fact.seq === 4 ? { ...fact, associationEvidence: version } : fact))
    const facts = withEvidence("v4")
    const one = first(facts, 4, 2)
    expect(seqs(one)).toEqual([1, 2])
    expect(one.next!.sequence.group).toBeDefined()
    expect(resume(one.next!, facts, 4, 2).status).toBe("page")
    // The unserved member 4 is edited: the group digest may not see an association version, but C_out does, because the tie group is split.
    expect(resume(one.next!, withEvidence("v4-edited"), 4, 2)).toEqual({ status: "changed" })
    // Not split: the page ended at the group's end, so a later fact's evidence does not belong to the consumed range.
    const apart = [1, 2, 3, 4].map(seq => nat({ ...plain(seq), associationEvidence: `v${seq}` }, seq < 3 ? 20 : 10))
    const whole = first(apart, 4, 2)
    expect(whole.next!.sequence.group).toBeUndefined()
    expect(resume(whole.next!, apart.map(fact => (fact.seq === 4 ? { ...fact, associationEvidence: "other" } : fact)), 4, 2).status).toBe("page")
  })
})
