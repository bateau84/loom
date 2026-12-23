import { describe, expect, test } from "bun:test"
import {
  compareMergedKeys,
  factKey,
  placedTieKey,
  readOccurrencePage,
  tieBefore,
  tieKeyOf,
  type Destination,
  type OccurrenceInput,
  type OccurrencePosition,
  type PlacedOccurrence,
  type SequenceChild,
  type SequenceFact,
} from "../src/occurrence-sequence.js"

// ADR-013 rules 4 and 5 (merged order, tie groups, continuation by prefix and tie boundary), BR-010 at 450a3c77 (NEWEST first) and DS-004
// "Immediate family boundary". "After the boundary" always means later in DISPLAY order, which is older in time.
// The module is pure, so every case runs the real function on explicit inputs. Each continuation case pairs the change that must start a
// fresh read with a nearby one that must not (a strictly later item).

const fact = (seq: number, time: number | null, over: Partial<SequenceFact> = {}): SequenceFact =>
  ({ seq, time, meta: `m${seq}`, attribution: "matched", target: null, ...over })
const child = (id: string, created: number | null, lifetime = "L1"): SequenceChild => ({ child: id, lifetime, created })
const to = (id: string, lifetime = "L1"): Destination => ({ child: id, lifetime })
const read = (facts: readonly SequenceFact[], children: readonly SequenceChild[] = []): OccurrenceInput => ({ facts, children })

const label = (item: PlacedOccurrence) => (item.kind === "fact" ? `f${item.fact.seq}` : `n${item.child.child}`)
const labels = (items: readonly PlacedOccurrence[]) => items.map(label)

function first(input: OccurrenceInput, limit: number) {
  const result = readOccurrencePage(input, undefined, limit)
  if (result.status !== "page") throw new Error("a first page cannot be changed")
  return result
}
function next(input: OccurrenceInput, after: OccurrencePosition | null, limit: number) {
  expect(after).not.toBeNull()
  return readOccurrencePage(input, after!, limit)
}
/** Every page of one stable read, following each continuation. */
function walk(input: OccurrenceInput, limit: number): PlacedOccurrence[][] {
  const pages: PlacedOccurrence[][] = []
  let position: OccurrencePosition | undefined
  for (;;) {
    const result = readOccurrencePage(input, position, limit)
    if (result.status !== "page") throw new Error("an unchanged read reported a change")
    pages.push([...result.items])
    if (!result.next) return pages
    position = result.next
  }
}
const everything = (input: OccurrenceInput) => labels(walk(input, 100_000).flat())

describe("order", () => {
  test("an empty journal with no children is one empty page with nothing after it", () => {
    expect(first(read([]), 5)).toEqual({ status: "page", items: [], next: null })
  })

  test("an empty journal still pages its family notes, newest first, equal times by child ID, unknown time last", () => {
    const input = read([], [child("c3", 30), child("cu", null), child("c2", 10), child("c1", 10), child("cv", null)])
    const pages = walk(input, 2)
    expect(pages.map(labels)).toEqual([["nc3"], ["nc1", "nc2"], ["ncu", "ncv"]])
    expect(pages.flat().map(item => [item.dated, item.tied])).toEqual([[true, false], [true, true], [true, true], [false, true], [false, true]])
  })

  test("facts rank before notes at equal time and are ordered by seq; a lone time is not tied", () => {
    const input = read([fact(5, 10), fact(2, 10), fact(7, 5)], [child("a", 10), child("z", 11)])
    const items = first(input, 10).items
    expect(labels(items)).toEqual(["nz", "f2", "f5", "na", "f7"])
    expect(items.map(item => item.tied)).toEqual([false, true, true, true, false])
    expect(items.map(item => item.index)).toEqual([0, 1, 2, 3, 4])
  })

  test("a fact with an unknown time sorts after every dated occurrence, with the unknown notes, and keeps the group qualified", () => {
    const items = first(read([fact(1, null), fact(2, 99)], [child("a", null), child("b", 100)]), 10).items
    expect(labels(items)).toEqual(["nb", "f2", "f1", "na"])
    expect(items.map(item => item.dated)).toEqual([true, true, false, false])
    expect(items.map(item => item.tied)).toEqual([false, false, true, true])
  })

  test("returns the supplied objects and does not touch them", () => {
    const f = Object.freeze(fact(1, 1, { target: Object.freeze(to("a")) })), c = Object.freeze(child("b", 2))
    const input = Object.freeze({ facts: Object.freeze([f]), children: Object.freeze([c]) })
    const items = first(input, 10).items
    expect(items[1]).toMatchObject({ kind: "fact" }) // the note is newer, so it is shown first
    expect((items[1] as { fact: SequenceFact }).fact).toBe(f)
    expect((items[0] as { child: SequenceChild }).child).toBe(c)
  })

  test("rejects input that cannot be ordered instead of guessing", () => {
    expect(() => readOccurrencePage(read([fact(1, 1), fact(1, 2)]), undefined, 5)).toThrow("unique")
    expect(() => readOccurrencePage(read([fact(1.5, 1)]), undefined, 5)).toThrow("unique integer")
    expect(() => readOccurrencePage(read([fact(1, Number.NaN)]), undefined, 5)).toThrow("finite")
    expect(() => readOccurrencePage(read([], [child("a", Infinity)]), undefined, 5)).toThrow("finite")
    expect(() => readOccurrencePage(read([], [child("a", 1), child("a", 2, "L2")]), undefined, 5)).toThrow("once")
    for (const limit of [0, -1, 1.5, Number.NaN]) expect(() => readOccurrencePage(read([]), undefined, limit)).toThrow("limit")
  })
})

describe("notes and links", () => {
  test("a usable link anywhere in the read suppresses the note, even on a later page than the note's own time", () => {
    const input = read([fact(1, 5), fact(2, 6), fact(3, 1_000, { target: to("a") })], [child("a", 1), child("b", 2)])
    expect(everything(input)).toEqual(["f3", "f2", "f1", "nb"])
    expect(walk(input, 2).map(labels)).toEqual([["f3", "f2"], ["f1", "nb"]])
  })

  test("only a usable link for the same destination suppresses: an unbound call, another child or another lifetime do not", () => {
    const children = [child("a", 1)]
    expect(everything(read([fact(1, 5)], children))).toEqual(["f1", "na"])
    expect(everything(read([fact(1, 5, { target: to("other") })], children))).toEqual(["f1", "na"])
    expect(everything(read([fact(1, 5, { target: to("a", "L2") })], children))).toEqual(["f1", "na"])
    expect(everything(read([fact(1, 5, { target: to("a") })], children))).toEqual(["f1"])
  })

  test("repeated starts to one child stay distinct occurrences and give one suppression, not several", () => {
    const input = read([fact(1, 10, { target: to("a") }), fact(2, 11), fact(3, 12, { target: to("a") }), fact(4, 13, { target: to("a") })], [child("a", 1), child("b", 2)])
    const items = first(input, 10).items
    expect(labels(items)).toEqual(["f4", "f3", "f2", "f1", "nb"])
    const linked = items.filter(item => item.kind === "fact" && item.fact.target)
    expect(linked).toHaveLength(3)
    expect(new Set(linked.map(item => item.identity)).size).toBe(3)
  })

  test("a note is identified by child and lifetime, so a replacement child is another identity", () => {
    const a = first(read([], [child("a", 1)]), 5).items[0]!
    const replaced = first(read([], [child("a", 1, "L2")]), 5).items[0]!
    const other = first(read([], [child("b", 1)]), 5).items[0]!
    expect(new Set([a.identity, replaced.identity, other.identity]).size).toBe(3)
  })

  test("the identity of a fact covers its meta, attribution class and target destination", () => {
    const base = first(read([fact(1, 1)]), 5).items[0]!.identity
    const variants = [fact(1, 1, { meta: "other" }), fact(1, 1, { attribution: "unestablished" }), fact(1, 1, { target: to("a") }), fact(1, 1, { target: to("a", "L2") })]
    const identities = variants.map(variant => first(read([variant]), 5).items[0]!.identity)
    expect(new Set([base, ...identities]).size).toBe(5)
    expect(first(read([fact(2, 9, { meta: "m1" })]), 5).items[0]!.identity).toBe(base) // seq and time order an occurrence; they are not its identity
  })

  test("more than 50 eligible notes page without a silent cutoff or a duplicate", () => {
    const children = Array.from({ length: 51 }, (_, i) => child(`c${String(i).padStart(2, "0")}`, 100 + i))
    const pages = walk(read([], children), 50)
    expect(pages.map(page => page.length)).toEqual([50, 1])
    expect(pages.flat().map(label)).toEqual(children.map(c => `n${c.child}`).reverse())
    const withFacts = walk(read([fact(1, 5), fact(2, 120), fact(3, 500)], children), 50)
    expect(withFacts.flat()).toHaveLength(54)
    expect(new Set(withFacts.flat().map(item => item.identity)).size).toBe(54)
  })

  test("a family of 1,200 children linked from none of 3 calls gives each exactly one note", () => {
    const children = Array.from({ length: 1200 }, (_, i) => child(`c${i}`, i % 7 === 0 ? null : 1000 + (i % 40)))
    const all = walk(read([fact(1, 1), fact(2, 1020), fact(3, null)], children), 50).flat()
    expect(all.filter(item => item.kind === "note")).toHaveLength(1200)
    expect(all).toHaveLength(1203)
    expect(new Set(all.map(item => item.identity)).size).toBe(1203)
  })
})

describe("tie groups across pages", () => {
  test("a page does not end inside a short tie group: it ends before it and the group opens the next page", () => {
    const input = read([fact(1, 1), fact(2, 2), fact(3, 3), fact(4, 10), fact(5, 10), fact(6, 10), fact(7, 20)])
    const pages = walk(input, 3)
    expect(pages.map(labels)).toEqual([["f7"], ["f4", "f5", "f6"], ["f3", "f2", "f1"]])
    expect(pages[1]!.map(item => item.tied)).toEqual([true, true, true])
  })

  test("a group longer than a page is split, and every page still qualifies it as tied", () => {
    const input = read([fact(1, 1), ...[2, 3, 4, 5, 6].map(seq => fact(seq, 10)), fact(7, 20)])
    const pages = walk(input, 2)
    expect(pages.map(labels)).toEqual([["f7"], ["f2", "f3"], ["f4", "f5"], ["f6", "f1"]])
    expect(pages.flat().map(item => item.tied)).toEqual([false, true, true, true, true, true, false])
    const firstPage = first(input, 2)
    const second = next(input, firstPage.next, 2)
    expect(second.status === "page" && second.next && "group" in second.next).toBe(true)
  })

  test("a short page with a split group continues exactly where it stopped, including a page that starts inside the group", () => {
    const input = read([], Array.from({ length: 7 }, (_, i) => child(`c${i}`, 10)))
    expect(walk(input, 3).map(labels)).toEqual([["nc0", "nc1", "nc2"], ["nc3", "nc4", "nc5"], ["nc6"]])
    const input2 = read([fact(1, 10), fact(2, 10), fact(3, 10), fact(4, 10), fact(5, 10), fact(6, 11)])
    expect(walk(input2, 4).map(labels)).toEqual([["f6"], ["f1", "f2", "f3", "f4"], ["f5"]])
  })

  test("an undated group is one final group, notes included, split by the same rule", () => {
    const input = read([fact(1, 3), fact(2, null), fact(3, null)], [child("a", null), child("b", null), child("c", null), child("d", 4)])
    const pages = walk(input, 2)
    expect(pages.map(labels)).toEqual([["nd", "f1"], ["f2", "f3"], ["na", "nb"], ["nc"]])
    expect(pages.flat().map(item => item.dated)).toEqual([true, true, false, false, false, false, false])
  })
})

describe("continuation: changed read versus unrelated later items", () => {
  // Newest first: the first page of three shows f6, f5, f4. "Later" is later in display order, so older in time.
  const base = () => read([10, 20, 30, 40, 50, 60].map((time, i) => fact(i + 1, time)))
  const withFacts = (extra: SequenceFact[], without: number[] = []) => read([...base().facts.filter(f => !without.includes(f.seq)), ...extra])
  const afterThree = () => {
    const page = first(base(), 3)
    expect(labels(page.items)).toEqual(["f6", "f5", "f4"])
    return page.next!
  }

  test("the same read continues", () => {
    const resumed = next(base(), afterThree(), 3)
    expect(resumed.status === "page" && labels(resumed.items)).toEqual(["f3", "f2", "f1"])
    expect(resumed.status === "page" && resumed.next).toBeNull()
  })

  test("an older fact or note, dated or not, does not reset a read that was not touched before the boundary", () => {
    const later: Array<[string, OccurrenceInput, string[]]> = [
      ["an older fact", withFacts([fact(9, 25)]), ["f3", "f9", "f2", "f1"]],
      ["an older undated fact", withFacts([fact(9, null)]), ["f3", "f2", "f1", "f9"]],
      ["an older note", read(base().facts, [child("x", 29)]), ["f3", "nx", "f2", "f1"]],
      ["an older undated note", read(base().facts, [child("x", null)]), ["f3", "f2", "f1", "nx"]],
      ["an older fact removed", withFacts([], [1]), ["f3", "f2"]],
      ["an older fact's target changed", withFacts([fact(2, 20, { target: to("a") })], [2]), ["f3", "f2", "f1"]],
      ["an older fact's time lost", withFacts([fact(2, null)], [2]), ["f3", "f1", "f2"]],
    ]
    for (const [name, input, expected] of later) {
      const resumed = next(input, afterThree(), 10)
      expect(resumed.status === "page" ? labels(resumed.items) : name + " reset").toEqual(expected)
    }
  })

  test("a later tie forming among unconsumed items is not a change and is qualified on the next page", () => {
    const resumed = next(withFacts([fact(9, 20)]), afterThree(), 10)
    expect(resumed.status === "page" && resumed.items.map(item => [label(item), item.tied])).toEqual([["f3", false], ["f2", true], ["f9", true], ["f1", false]])
  })

  test("anything that changes what was shown starts fresh, including anything NEWER than what was shown", () => {
    const changed: Array<[string, OccurrenceInput]> = [
      ["a consumed fact removed", withFacts([], [5])],
      ["a fact added inside the consumed range", withFacts([fact(9, 45)])],
      ["a fact newer than everything shown", withFacts([fact(9, 99)])],
      ["a note newer than everything shown", read(base().facts, [child("x", 99)])],
      ["a consumed fact's time lost", withFacts([fact(5, null)], [5])],
      ["a consumed fact's meta", withFacts([fact(5, 50, { meta: "other" })], [5])],
      ["a consumed fact's attribution class", withFacts([fact(5, 50, { attribution: "unestablished" })], [5])],
      ["a consumed fact's target now bound", withFacts([fact(5, 50, { target: to("a") })], [5])],
      ["a consumed fact's time", withFacts([fact(5, 51)], [5])],
    ]
    for (const [name, input] of changed) expect([name, next(input, afterThree(), 10).status]).toEqual([name, "changed"])
  })

  test("a new equal-time member joining a fully shown tie group is a change, whichever way it sorts inside the group", () => {
    // f4 is alone at its time and the page ended after it.
    for (const joiner of [fact(9, 40), fact(0, 40)]) expect(next(withFacts([joiner]), afterThree(), 10).status).toBe("changed")
    expect(next(read(base().facts, [child("x", 40)]), afterThree(), 10).status).toBe("changed")
    // A tie delayed behind the boundary (older, so after it in display order) is not.
    expect(next(withFacts([fact(9, 39.5)]), afterThree(), 10).status).toBe("page")
  })

  test("a position that no longer fits the read is a change, not an error", () => {
    const position = afterThree()
    expect(next(read([]), position, 3).status).toBe("changed")
    expect(next(read(base().facts.slice(0, 2)), position, 3).status).toBe("changed")
    // Every later occurrence gone: the prefix still matches, so the read simply ends.
    expect(next(read(base().facts.slice(3)), position, 3)).toEqual({ status: "page", items: [], next: null })
  })

  test("a split tie group binds the whole group", () => {
    const group = (extra: SequenceFact[] = [], without: number[] = []) => read([1, 2, 3, 4, 5].filter(seq => !without.includes(seq)).map(seq => fact(seq, 10)).concat(extra))
    const position = first(group(), 2).next!
    const resumed = next(group(), position, 2)
    expect(resumed.status === "page" && labels(resumed.items)).toEqual(["f3", "f4"])
    expect(next(group([fact(6, 10)]), position, 2).status).toBe("changed") // a new member
    expect(next(group([], [5]), position, 2).status).toBe("changed") // a lost member
    expect(next(group([fact(5, 10, { meta: "other" })], [5]), position, 2).status).toBe("changed") // a changed member not yet shown
    expect(next(group([fact(5, 10, { target: to("a") })], [5]), position, 2).status).toBe("changed")
    expect(next(group([fact(9, 9)]), position, 2).status).toBe("page") // strictly older: after the group in display order
    expect(next(group([fact(9, 11)]), position, 2).status).toBe("changed") // strictly newer: it sorts before the shown prefix
  })

  test("a delayed tie partner for the one shown occurrence is a change; the same arrival after the group is not", () => {
    const shown = read([fact(1, 10), fact(2, 20)])
    const position = first(shown, 1).next!
    expect(first(shown, 1).items.map(label)).toEqual(["f2"])
    expect(next(read([fact(1, 10), fact(2, 20), fact(3, 20)]), position, 5).status).toBe("changed")
    const later = next(read([fact(1, 10), fact(2, 20), fact(3, 10)]), position, 5)
    expect(later.status === "page" && later.items.map(item => [label(item), item.tied])).toEqual([["f1", true], ["f3", true]])
  })

  test("a known time that becomes unknown is a change when it was shown and a move to the end when it was not", () => {
    const children = [child("a", 10), child("b", 20), child("c", 30)]
    const position = first(read([], children), 2).next!
    expect(first(read([], children), 2).items.map(label)).toEqual(["nc", "nb"])
    expect(next(read([], [child("a", 10), child("b", 20), child("c", null)]), position, 5).status).toBe("changed")
    const moved = next(read([], [child("a", null), child("b", 20), child("c", 30), child("d", 5)]), position, 5)
    expect(moved.status === "page" && labels(moved.items)).toEqual(["nd", "na"])
  })

  test("an unknown time that becomes known is a change when it was shown", () => {
    const children = [child("a", 10), child("b", null)]
    const position = first(read([], children), 1).next!
    expect(next(read([], [child("a", 10), child("b", 11)]), position, 5).status).toBe("changed") // sorts before what was shown
    const rest = next(read([], [child("a", 10), child("b", 5)]), position, 5)
    expect(rest.status === "page" && labels(rest.items)).toEqual(["nb"])
    const shownUndated = first(read([], [child("a", null), child("b", null), child("c", null)]), 1).next! // group of 3 split after one
    expect(next(read([], [child("a", 1), child("b", null), child("c", null)]), shownUndated, 5).status).toBe("changed")
  })

  test("a changed or replaced child note is a change; a changed note not yet shown is not", () => {
    const children = [child("a", 10), child("b", 20), child("c", 30)]
    const position = first(read([], children), 2).next!
    expect(next(read([], [child("a", 10), child("b", 20), child("c", 30, "L2")]), position, 5).status).toBe("changed")
    expect(next(read([], [child("a", 10), child("b", 20, "L2"), child("c", 30)]), position, 5).status).toBe("changed")
    expect(next(read([], [child("a", 10, "L2"), child("b", 20), child("c", 30)]), position, 5).status).toBe("page")
    expect(next(read([], [child("b", 20), child("c", 30)]), position, 5)).toEqual({ status: "page", items: [], next: null })
    expect(next(read([], [child("a", 10), child("c", 30)]), position, 5).status).toBe("changed")
  })

  test("a link that appears or disappears changes the read only through the note it adds or removes", () => {
    const children = [child("a", 10), child("b", 20), child("x", 50)]
    const linked = (target: Destination | null, time = 100) => read([fact(1, time, { target })], children)
    // Only f1 links x, so x has no note; the first page holds f1 and b.
    const position = first(linked(to("x")), 2).next!
    expect(first(linked(to("x")), 2).items.map(label)).toEqual(["f1", "nb"])
    // The link is lost: x's note appears at time 50, between f1 and b, inside what was shown.
    expect(next(linked(null), position, 5).status).toBe("changed")
    expect(next(linked(to("x", "L2")), position, 5).status).toBe("changed")
    // The same loss for a child whose note would come after the boundary is not a change.
    const late = (target: Destination | null) => read([fact(1, 1, { target })], [child("a", 10), child("b", 20), child("x", 5)])
    const lateFirst = first(late(to("x")), 2)
    expect(lateFirst.items.map(label)).toEqual(["nb", "na"])
    const lost = next(late(null), lateFirst.next, 5)
    expect(lost.status === "page" && labels(lost.items)).toEqual(["nx", "f1"]) // f1 is not consumed, so its own target change is not a change
    // A link that begins to suppress a note already shown changes the read.
    expect(next(read([fact(1, 1, { target: to("b") })], [child("a", 10), child("b", 20)]), lateFirst.next, 5).status).toBe("changed")
  })

  test("one of two links to a child lost: a shown call changes the read, an unshown one does not, and the note stays suppressed while a link remains", () => {
    const children = [child("a", 1), child("z", 2)]
    const both = (first: Destination | null, second: Destination | null) => read([fact(1, 5, { target: first }), fact(2, 6, { target: second })], children)
    const shown = first(both(to("a"), to("a")), 1)
    expect(shown.items.map(label)).toEqual(["f2"])
    const unshownLost = next(both(null, to("a")), shown.next, 5) // f1 is not shown; f2 still links a, so a's note stays suppressed
    expect(unshownLost.status === "page" && labels(unshownLost.items)).toEqual(["f1", "nz"])
    expect(next(both(to("a"), null), shown.next, 5).status).toBe("changed") // the shown call lost its target
    expect(next(both(null, null), shown.next, 5).status).toBe("changed")
  })
})

// A seeded model check: random reads with many equal and unknown times, walked at several page sizes.
describe("random reads", () => {
  const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const TIMES = [null, 1, 2, 3, 4, 5]

  function generate(random: () => number): OccurrenceInput {
    const pick = <T,>(values: readonly T[]) => values[Math.floor(random() * values.length)]!
    const children = Array.from({ length: Math.floor(random() * 22) }, (_, i) => child(`c${i}`, pick(TIMES), pick(["L1", "L1", "L2"])))
    const facts = Array.from({ length: Math.floor(random() * 22) }, (_, i) =>
      fact(i * 3 + 1, pick(TIMES), { target: random() < 0.3 && children.length ? { child: pick(children).child, lifetime: pick(["L1", "L2"]) } : null }))
    return read(facts, children)
  }

  /** The expected order, written separately from the module. */
  function expected(input: OccurrenceInput) {
    const bound = new Set(input.facts.flatMap(f => (f.target ? [`${f.target.child}/${f.target.lifetime}`] : [])))
    const rows = [
      ...input.facts.map(f => ({ name: `f${f.seq}`, time: f.time, rank: 0, stable: String(f.seq).padStart(10, "0") })),
      ...input.children.filter(c => !bound.has(`${c.child}/${c.lifetime}`)).map(c => ({ name: `n${c.child}`, time: c.created, rank: 1, stable: c.child })),
    ]
    rows.sort((a, b) => Number(a.time === null) - Number(b.time === null) || (b.time ?? 0) - (a.time ?? 0) || a.rank - b.rank || (a.stable < b.stable ? -1 : a.stable > b.stable ? 1 : 0))
    return { names: rows.map(row => row.name), group: (name: string) => rows.filter(row => row.time === rows.find(r => r.name === name)!.time).length }
  }

  test("every page size gives the model's order, each occurrence once, groups kept together, and an unchanged read never reports a change", () => {
    const random = rng(0xc0ffee)
    for (let round = 0; round < 300; round++) {
      const input = generate(random), model = expected(input)
      expect(everything(input)).toEqual(model.names)
      for (const limit of [1, 2, 3, 5, 8]) {
        const pages = walk(input, limit)
        expect(pages.flat().map(label)).toEqual(model.names)
        pages.slice(0, -1).forEach((page, i) => {
          expect(page.length).toBeLessThanOrEqual(limit)
          const last = page.at(-1)!, following = pages[i + 1]![0]!
          const split = model.group(label(last)) > 1 && last.dated === following.dated && sameTime(input, last, following)
          if (split) expect(model.group(label(last))).toBeGreaterThan(limit) // never inside a group that fits a page
        })
        for (const item of pages.flat()) expect(item.tied).toBe(model.group(label(item)) > 1)
        expect(pages.every((page, i) => page.length > 0 || (i === 0 && pages.length === 1))).toBe(true)
      }
    }
  })

  const timeOf = (input: OccurrenceInput, item: PlacedOccurrence) => (item.kind === "fact" ? item.fact.time : item.child.created)
  const sameTime = (input: OccurrenceInput, a: PlacedOccurrence, b: PlacedOccurrence) => timeOf(input, a) === timeOf(input, b)

  test("an item strictly after the boundary (older) never resets the read, and one at or before it (same time or newer) always does", () => {
    const random = rng(0xfeed)
    let strictlyLater = 0, atOrBefore = 0
    for (let round = 0; round < 300; round++) {
      const input = generate(random), limit = 1 + Math.floor(random() * 5)
      const page = first(input, limit)
      if (!page.next) continue
      const boundary = page.items.at(-1)!, boundaryTime = timeOf(input, boundary)
      const fresh = Math.max(0, ...input.facts.map(f => f.seq)) + 1
      const shown = labels(page.items)

      // At the boundary's time (same tie key), or before it in display order (newer): a change.
      const joiner = fact(fresh, boundaryTime)
      expect(readOccurrencePage(read([...input.facts, joiner], input.children), page.next, limit).status).toBe("changed")
      atOrBefore++
      const newer = fact(fresh, boundaryTime === null ? 0 : boundaryTime + 0.5)
      expect(readOccurrencePage(read([...input.facts, newer], input.children), page.next, limit).status).toBe("changed")
      atOrBefore++
      // Strictly later in display order (a dated time older than a dated boundary): the shown prefix is intact and the rest is the model's remainder.
      if (boundaryTime !== null) {
        const later = read([...input.facts, fact(fresh, boundaryTime - 0.5)], input.children)
        const rest = readOccurrencePage(later, page.next, 100_000)
        expect(rest.status).toBe("page")
        expect([...shown, ...(rest.status === "page" ? labels(rest.items) : [])]).toEqual(expected(later).names)
        strictlyLater++
      }
    }
    expect(strictlyLater).toBeGreaterThan(50)
    expect(atOrBefore).toBeGreaterThan(100)
  })
})

// ARS-023 B8 asks the evidence to leave a call control's target out (a changed target is then compared by its own digest) and to be keyed.
describe("evidence form", () => {
  const children = [child("a", 10), child("z", 2)]
  const calls = (first: Destination | null, second: Destination | null) =>
    read([fact(1, 5, { target: first }), fact(2, 6, { target: second }), fact(3, 7)], children)

  test("without targets, a changed target of a consumed call is not a changed read, while the default form still reports it", () => {
    const shown = readOccurrencePage(calls(to("a"), to("a")), undefined, 3, { omitTargets: true })
    expect(shown.status === "page" && labels(shown.items)).toEqual(["f3", "f2", "f1"])
    const after = shown.status === "page" ? shown.next! : null
    // f1 now links nothing, but the note for a stays suppressed because f2 still links a: the consumed range is the same sequence.
    const retargeted = calls(null, to("a"))
    expect(readOccurrencePage(retargeted, after!, 5, { omitTargets: true }).status).toBe("page")
    const defaultForm = first(calls(to("a"), to("a")), 3).next!
    expect(next(retargeted, defaultForm, 5).status).toBe("changed")
  })

  test("without targets, a note that a target stopped suppressing still changes the read", () => {
    const shown = readOccurrencePage(calls(to("a"), to("a")), undefined, 3, { omitTargets: true })
    const after = shown.status === "page" ? shown.next! : null
    // a's note (time 10) now appears above everything shown.
    expect(readOccurrencePage(calls(null, null), after!, 5, { omitTargets: true }).status).toBe("changed")
  })

  test("the placed identity keeps the target in both forms; a position of one form never resumes the other", () => {
    const withoutTargets = readOccurrencePage(calls(to("a"), to("b")), undefined, 3, { omitTargets: true })
    expect(withoutTargets.status === "page" && withoutTargets.next).not.toBeNull()
    const standard = first(calls(to("a"), to("b")), 3)
    expect(withoutTargets.status === "page" && withoutTargets.items.map(item => item.identity)).toEqual(standard.items.map(item => item.identity))
    expect(withoutTargets.status === "page" && withoutTargets.next?.prefix).not.toBe(standard.next?.prefix)
    expect(readOccurrencePage(calls(to("a"), to("b")), standard.next!, 5, { omitTargets: true }).status).toBe("changed")
  })

  test("a supplied digest forms both the prefix and a split group's hash, and the continuation is checked against it", () => {
    const seen: unknown[] = []
    const digest = (list: unknown) => { seen.push(list); return `D${seen.length}:${JSON.stringify(list).length}` }
    const tie = read([fact(1, 5), fact(2, 5), fact(3, 5)])
    const shown = readOccurrencePage(tie, undefined, 2, { digest })
    expect(shown.status === "page" && shown.next && [shown.next.prefix.startsWith("D"), shown.next.group?.startsWith("D")]).toEqual([true, true])
    expect(seen.length).toBe(2)
    const stable = (list: unknown) => `S${JSON.stringify(list).length}`
    const position = readOccurrencePage(tie, undefined, 2, { digest: stable })
    expect(position.status === "page" && readOccurrencePage(tie, position.next!, 5, { digest: stable }).status).toBe("page")
    expect(position.status === "page" && readOccurrencePage(tie, position.next!, 5).status).toBe("changed") // another digest never matches
  })

  test("merged keys: dated before undated, the newer time first, a fact before a note of the same time, then the stable key", () => {
    expect(factKey(5, 9)).toEqual([0, 5, 0, 9])
    expect(factKey(null, 9)).toEqual([1, 0, 0, 9])
    expect(compareMergedKeys(factKey(6, 1), factKey(5, 9))).toBeLessThan(0) // the later time is shown first
    expect(compareMergedKeys(factKey(5, 9), factKey(6, 1))).toBeGreaterThan(0)
    expect(compareMergedKeys(factKey(null, 1), factKey(6, 1))).toBeGreaterThan(0)
    expect(compareMergedKeys(factKey(null, 1), factKey(null, 2))).toBeLessThan(0)
    expect(compareMergedKeys(factKey(5, 9), [0, 5, 1, "a"])).toBeLessThan(0)
    expect(compareMergedKeys(factKey(5, 2), factKey(5, 9))).toBeLessThan(0) // equal time: ascending seq
    expect(compareMergedKeys(factKey(5, 9), factKey(5, 9))).toBe(0)
  })

  test("tie keys: a strictly newer time is before, a tie is neither before nor after, and any dated time is before the undated group", () => {
    expect(tieKeyOf(factKey(5, 9))).toEqual([0, 5])
    expect(tieKeyOf([1, 0, 1, "a"])).toEqual([1, 0])
    expect(tieBefore([0, 6], [0, 5])).toBe(true)
    expect(tieBefore([0, 5], [0, 6])).toBe(false)
    expect(tieBefore([0, 5], [0, 5])).toBe(false)
    expect(tieBefore([0, 1], [1, 0])).toBe(true)
    expect(tieBefore([1, 0], [0, 1])).toBe(false)
    expect(tieBefore([1, 0], [1, 0])).toBe(false)
    const [fact7, note] = first(read([fact(1, 7)], [child("a", null)]), 5).items
    expect(placedTieKey(fact7!)).toEqual([0, 7])
    expect(placedTieKey(note!)).toEqual([1, 0])
    expect(placedTieKey(first(read([], [child("b", 30)]), 5).items[0]!)).toEqual([0, 30])
  })
})
