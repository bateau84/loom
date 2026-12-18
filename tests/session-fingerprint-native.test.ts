// ADR-014 (a136c15) sections 1 and 4, F1 core, synthetic only: fixed keys and made-up Session rows and marks, no Store, no native database,
// no production import. The known-answer vectors were computed independently with Python's hmac/struct from the written encoding
// rule, not by this module.
import { test, expect, describe } from "bun:test"
import { createHmac } from "node:crypto"
import {
  attributionContext, classifyAttribution, compareFingerprints, computeSessionFingerprint, directHistory, issuedCount, ledgerChangePoint, ledgerLowerBound, sessionKeyId,
  type FingerprintResult, type HistoryEntry, type SessionFingerprint, type SessionFingerprintInput,
} from "../src/session-fingerprint.js"
import { uid } from "../src/model.js"
import { sessionKeyId as storeKeyId } from "../src/session-lifetime-marks.js"

const KEY = Uint8Array.from({ length: 32 }, (_, i) => i)
const OTHER_KEY = Uint8Array.from({ length: 32 }, (_, i) => 255 - i)
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex")
const ROW: SessionFingerprintInput = { id: "ses_abc", slug: "quiet-forest", timeCreated: 1700000000123 }

function fingerprintOf(key: unknown, input: SessionFingerprintInput): SessionFingerprint {
  const result = computeSessionFingerprint(key, input)
  if (result.kind !== "fingerprint") throw new Error(`expected a fingerprint, got ${result.reason}`)
  return result.fingerprint
}
/** The written rule, assembled by hand: tag, then each field as u32 big-endian byte length and UTF-8 bytes. */
function oracle(key: Uint8Array, id: string, slug: string, time: string): string {
  const field = (text: string) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(Buffer.byteLength(text))
    return Buffer.concat([length, Buffer.from(text, "utf8")])
  }
  return createHmac("sha256", key).update(Buffer.concat([Buffer.from("loom.session-fp.v1"), field(id), field(slug), field(time)])).digest("hex")
}

describe("canonical encoding and keyed fingerprint", () => {
  test("known answers, including the key id, from an independent computation", () => {
    const ascii = fingerprintOf(KEY, ROW)
    expect(hex(ascii.fp)).toBe("1ff91ca53848723e32dab147c95f392e9538538c70cded96cb2e2048ac69332f")
    expect(hex(ascii.keyId)).toBe("571ec73a03bdca92")
    expect(hex(fingerprintOf(KEY, { id: "ses_abc", slug: "grønn-sky😀", timeCreated: 0 }).fp)).toBe("fa30fc72d5d09be661035a78b6bc6788496adfedb3727bc46c42ef2b3758a1eb")
    expect(hex(fingerprintOf(KEY, { id: "a", slug: "b", timeCreated: Number.MAX_SAFE_INTEGER }).fp)).toBe("5e310c4a1834922e1dc000cf21cd166e0d9e68dbfec94c884900d1f967259f5c")
    // 128 astral characters are 512 UTF-8 bytes, so the length prefix needs more than one byte.
    expect(hex(fingerprintOf(KEY, { id: "x", slug: "😀".repeat(128), timeCreated: 1 }).fp)).toBe("c6b6997941d250a59fd24c8099e3e466151b55bc9e028a6aea991bac03b441c2")
    expect(hex(fingerprintOf(KEY, { id: "a".repeat(120), slug: "s", timeCreated: 5 }).fp)).toBe("5a2d3280b119ca8ebce1592e9a7e44fbfeeb587ee84bb97a7c3c06022655a2cc")
  })

  test("matches a hand-assembled encoding and measures UTF-8 bytes, not UTF-16 units", () => {
    expect(hex(fingerprintOf(KEY, ROW).fp)).toBe(oracle(KEY, "ses_abc", "quiet-forest", "1700000000123"))
    // "é" is 2 bytes and "😀" is 4 bytes but 2 code units, so a unit-length prefix would give a different digest.
    expect(hex(fingerprintOf(KEY, { id: "x", slug: "é😀", timeCreated: 7 }).fp)).toBe(oracle(KEY, "x", "é😀", "7"))
  })

  test("key_id is the first 8 bytes of HMAC(K, raw tag) alone: no field, no row input, and a different key gives a different id", () => {
    const keyIdOf = (key: Uint8Array) => createHmac("sha256", key).update("loom.key-id.v1").digest().subarray(0, 8).toString("hex")
    expect(hex(fingerprintOf(KEY, ROW).keyId)).toBe(keyIdOf(KEY))
    expect(hex(fingerprintOf(OTHER_KEY, ROW).keyId)).toBe(keyIdOf(OTHER_KEY))
    expect(hex(fingerprintOf(KEY, { id: "z", slug: "other", timeCreated: 9 }).keyId)).toBe(keyIdOf(KEY))
    expect(keyIdOf(KEY)).not.toBe(keyIdOf(OTHER_KEY))
    // The tag is raw, with no length prefix and no separator: a prefixed or separated tag would be a different digest.
    const withTag = (tag: Buffer) => {
      const field = (text: string) => Buffer.concat([Buffer.from([0, 0, 0, text.length]), Buffer.from(text)])
      return createHmac("sha256", KEY).update(Buffer.concat([tag, field("x"), field("y"), field("1")])).digest("hex")
    }
    const raw = Buffer.from("loom.session-fp.v1")
    const actual = hex(fingerprintOf(KEY, { id: "x", slug: "y", timeCreated: 1 }).fp)
    expect(actual).toBe(withTag(raw))
    expect(actual).not.toBe(withTag(Buffer.concat([Buffer.from([0, 0, 0, raw.length]), raw])))
    expect(actual).not.toBe(withTag(Buffer.concat([raw, Buffer.from([0])])))
  })

  test("sessionKeyId is the one key_id derivation: the same bytes every fingerprint carries and the Store's own, a fresh copy each time, and nothing for what is not a 32-byte key", () => {
    const keyIdOf = (key: Uint8Array) => createHmac("sha256", key).update("loom.key-id.v1").digest().subarray(0, 8).toString("hex")
    for (const key of [KEY, OTHER_KEY, new Uint8Array(32)]) {
      expect(hex(sessionKeyId(key)!)).toBe(keyIdOf(key))
      expect(hex(sessionKeyId(key)!)).toBe(hex(fingerprintOf(key, ROW).keyId)) // exported, not copied: the fingerprints use this very function
      expect(hex(sessionKeyId(key)!)).toBe(hex(storeKeyId(key))) // and the Store's pre-existing derivation (src/session-lifetime-marks.ts) cannot drift from it
    }
    const first = sessionKeyId(KEY)!
    first.fill(0xaa)
    expect(hex(sessionKeyId(KEY)!)).toBe(keyIdOf(KEY))
    expect(Buffer.from(KEY).equals(Buffer.from(Uint8Array.from({ length: 32 }, (_, i) => i)))).toBe(true) // the key is not changed
    for (const bad of [undefined, null, "key", 5, {}, new Uint8Array(31), new Uint8Array(33), [...KEY]]) expect(sessionKeyId(bad)).toBeUndefined()
  })

  test("is deterministic and returns copies the caller may mutate", () => {
    const first = fingerprintOf(KEY, ROW)
    first.fp.fill(0)
    first.keyId.fill(0)
    expect(hex(fingerprintOf(KEY, ROW).fp)).toBe("1ff91ca53848723e32dab147c95f392e9538538c70cded96cb2e2048ac69332f")
    expect(hex(fingerprintOf(KEY, ROW).keyId)).toBe("571ec73a03bdca92")
  })

  test("each input changes the fingerprint and field boundaries are unambiguous", () => {
    const base = fingerprintOf(KEY, ROW)
    for (const changed of [{ ...ROW, id: "ses_abd" }, { ...ROW, slug: "quiet-forests" }, { ...ROW, timeCreated: 1700000000124 }]) {
      expect(compareFingerprints(base, fingerprintOf(KEY, changed))).toBe("different")
    }
    const pairs: [SessionFingerprintInput, SessionFingerprintInput][] = [
      [{ id: "ab", slug: "c", timeCreated: 1 }, { id: "a", slug: "bc", timeCreated: 1 }],
      [{ id: "a", slug: "1", timeCreated: 23 }, { id: "a", slug: "12", timeCreated: 3 }],
    ]
    for (const [left, right] of pairs) expect(compareFingerprints(fingerprintOf(KEY, left), fingerprintOf(KEY, right))).toBe("different")
  })

  test("accepts exactly the boundary values", () => {
    for (const input of [
      { id: "x", slug: "y", timeCreated: 0 },
      { id: "a".repeat(120), slug: "b".repeat(256), timeCreated: Number.MAX_SAFE_INTEGER },
      { id: "9:_.-".repeat(24), slug: "😀".repeat(128), timeCreated: 1 }, // 120 id characters; 256 UTF-16 units
    ]) expect(computeSessionFingerprint(KEY, input).kind).toBe("fingerprint")
  })

  test("only U+FFFD itself is rejected: its neighbours U+FFFC, U+FFFE and U+FFFF and the first astral character are ordinary", () => {
    for (const slug of ["\uFFFC", "\uFFFE", "\uFFFF", "\u{10000}", "a\uFFFEb"]) expect(computeSessionFingerprint(KEY, { ...ROW, slug }).kind).toBe("fingerprint")
  })
})

describe("invalid and missing inputs yield no fingerprint", () => {
  const none = (key: unknown, input: SessionFingerprintInput): FingerprintResult => computeSessionFingerprint(key, input)
  const unit = (n: number, c = "a") => c.repeat(n)

  test.each([
    ["empty", ""], ["121 characters", unit(121)], ["leading underscore", "_abc"], ["leading hyphen", "-abc"], ["leading dot", ".abc"], ["space", "ab c"], ["slash", "ab/c"],
    ["non-ASCII letter", "sesé"], ["contains NUL", "a\0b"], ["lone surrogate", "a\uD800b"], ["trailing newline", "abc\n"],
    ["number", 5], ["null", null], ["undefined", undefined], ["object", { toString: () => "x" }],
  ])("id: %s", (_name, id) => {
    expect(none(KEY, { ...ROW, id })).toEqual({ kind: "none", reason: "invalid-id" })
  })

  test("the id rule is exactly the repository's uid rule", () => {
    for (const id of ["a", "A1", "0", "ses_x.y:z-9", "a".repeat(120), "a".repeat(121), "", "_a", "a b", "é", "a\n", "a\0"]) {
      const accepted = computeSessionFingerprint(KEY, { ...ROW, id }).kind === "fingerprint"
      expect(accepted).toBe((() => { try { uid(id); return true } catch { return false } })())
    }
  })

  test.each([
    ["empty", ""], ["257 units", unit(257)], ["129 astral characters (258 units)", unit(129, "😀")], ["contains NUL", "\0"],
    ["lone surrogate", "\uD83D"], ["number", 1], ["null", null], ["undefined", undefined], ["Buffer", Buffer.from("slug")],
    // ARS-024 section 8 rule 4: SQLite decodes ill-formed stored bytes to U+FFFD, so different stored bytes arrive as the same text.
    ["U+FFFD alone", "\uFFFD"], ["U+FFFD at the start", "\uFFFDfox"], ["U+FFFD in the middle", "br\uFFFDve-fox"], ["U+FFFD at the end", "brave-fox\uFFFD"],
    ["ill-formed bytes as the driver returns them", "\uFFFD\uFFFD\uFFFD"], ["U+FFFD beside an astral character", "😀\uFFFD"],
  ])("slug: %s", (_name, slug) => {
    expect(none(KEY, { ...ROW, slug })).toEqual({ kind: "none", reason: "invalid-slug" })
  })

  test.each([
    ["negative", -1], ["fraction", 1.5], ["NaN", NaN], ["Infinity", Infinity], ["beyond safe integer", 2 ** 53], ["decimal string", "5"], ["bigint", 5n],
    ["null", null], ["undefined", undefined], ["boolean", true], ["Date", new Date(5)],
  ])("time_created: %s", (_name, timeCreated) => {
    expect(none(KEY, { ...ROW, timeCreated })).toEqual({ kind: "none", reason: "invalid-time-created" })
  })

  test.each([
    ["31 bytes", new Uint8Array(31)], ["33 bytes", new Uint8Array(33)], ["empty", new Uint8Array(0)], ["string", "k".repeat(32)],
    ["number array", Array.from(KEY)], ["null", null], ["undefined", undefined],
  ])("key: %s", (_name, key) => {
    expect(none(key, ROW)).toEqual({ kind: "none", reason: "invalid-key" })
  })

  test("a Buffer key of 32 bytes is usable and gives the same fingerprint", () => {
    expect(hex(fingerprintOf(Buffer.from(KEY), ROW).fp)).toBe(hex(fingerprintOf(KEY, ROW).fp))
  })

  test("never throws for hostile shapes", () => {
    for (const input of [{ id: Symbol("s"), slug: 1n, timeCreated: {} }, { id: [], slug: () => 1, timeCreated: Symbol("t") }] as SessionFingerprintInput[]) {
      expect(computeSessionFingerprint(KEY, input).kind).toBe("none")
    }
  })
})

describe("comparison never turns a missing, invalid or incomparable mark into a difference or a match", () => {
  const mark = fingerprintOf(KEY, ROW)

  test("same key: equal and different", () => {
    expect(compareFingerprints(mark, fingerprintOf(KEY, ROW))).toBe("equal")
    expect(compareFingerprints(mark, fingerprintOf(KEY, { ...ROW, slug: "other-slug" }))).toBe("different")
  })

  test("changed key is unestablished for the very same Session, in both directions", () => {
    const rekeyed = fingerprintOf(OTHER_KEY, ROW)
    expect(hex(rekeyed.fp)).not.toBe(hex(mark.fp))
    expect(hex(rekeyed.keyId)).not.toBe(hex(mark.keyId))
    expect(compareFingerprints(mark, rekeyed)).toBe("unestablished")
    expect(compareFingerprints(rekeyed, mark)).toBe("unestablished")
    expect(compareFingerprints(mark, fingerprintOf(OTHER_KEY, { ...ROW, slug: "other-slug" }))).toBe("unestablished")
  })

  test("equal bytes under different key ids are not a match", () => {
    const forged = { fp: mark.fp, keyId: fingerprintOf(OTHER_KEY, ROW).keyId }
    expect(compareFingerprints(mark, forged)).toBe("unestablished")
  })

  test("same key id with different bytes is different, even when only the last byte differs", () => {
    const last = Uint8Array.from(mark.fp)
    last[31] ^= 1
    expect(compareFingerprints(mark, { fp: last, keyId: mark.keyId })).toBe("different")
  })

  test.each([
    ["undefined", undefined], ["null", null], ["string", "mark"], ["empty object", {}], ["missing key id", { fp: mark.fp }], ["missing fp", { keyId: mark.keyId }],
    ["short fp", { fp: mark.fp.slice(0, 31), keyId: mark.keyId }], ["long key id", { fp: mark.fp, keyId: new Uint8Array(9) }],
    ["hex strings", { fp: hex(mark.fp), keyId: hex(mark.keyId) }], ["plain arrays", { fp: Array.from(mark.fp), keyId: Array.from(mark.keyId) }],
  ])("malformed mark (%s) is unestablished on either side", (_name, bad) => {
    expect(compareFingerprints(mark, bad)).toBe("unestablished")
    expect(compareFingerprints(bad, mark)).toBe("unestablished")
    expect(compareFingerprints(bad, bad)).toBe("unestablished")
  })
})

// ---- section 4: per-ID direct ledger-author history, current evidence evaluated separately, classification ----

const ID = "ses_abc"
const slugs = { A: "slug-a", B: "slug-b", C: "slug-c", D: "slug-d" }
const fpOf = (name: keyof typeof slugs, key: Uint8Array = KEY) => fingerprintOf(key, { id: ID, slug: slugs[name], timeCreated: 100 })
const FP = { A: fpOf("A"), B: fpOf("B"), C: fpOf("C"), D: fpOf("D") }
const KEY_ID = FP.A.keyId
/** A stored mark row in the ADR's column shape; the defaults make it a direct ledger-author mark for ID. */
const mark = (seq: unknown, fingerprint: SessionFingerprint, over: Record<string, unknown> = {}) =>
  ({ subject: "ledger", subjectId: seq, role: "author", sessionId: ID, kind: "direct", fp: fingerprint.fp, keyId: fingerprint.keyId, ...over })
const historyOf = (marks: readonly unknown[]) => {
  const history = directHistory(ID, KEY_ID, marks)
  if (history.kind !== "history") throw new Error("expected a history")
  return history
}
const names = (entries: readonly HistoryEntry[]) => entries.map((entry) => (Object.entries(FP).find(([, f]) => hex(f.fp) === hex(entry.fp)) ?? ["?"])[0])
/** Classification with no live mismatch; the live-mismatch cases call `classifyAttribution` with their own flag. */
const classify = (target: unknown, stored: unknown, context: Parameters<typeof classifyAttribution>[2]) => classifyAttribution(target, stored, context, false)
const verdict = (marks: readonly unknown[], current: unknown, stored: SessionFingerprint) =>
  classify(current, stored, attributionContext(directHistory(ID, KEY_ID, marks), current))

describe("direct history: ledger-author marks only, in seq order, adjacent repeats collapsed", () => {
  test("epochs, known replacement and conflict (V4)", () => {
    const one = historyOf([mark(1, FP.A)])
    expect(names(one.entries)).toEqual(["A"])
    expect([one.epoch, one.epoch >= 1, one.recurrence]).toEqual([0, false, false])
    const two = historyOf([mark(1, FP.A), mark(2, FP.B)])
    expect(names(two.entries)).toEqual(["A", "B"])
    expect([two.epoch, two.epoch >= 1, two.recurrence]).toEqual([1, true, false])
    const back = historyOf([mark(1, FP.A), mark(2, FP.B), mark(3, FP.A)])
    expect(names(back.entries)).toEqual(["A", "B", "A"])
    expect([back.epoch, back.epoch >= 1, back.recurrence]).toEqual([2, true, true])
    const none = historyOf([])
    expect([none.entries.length, none.epoch, none.epoch >= 1, none.recurrence]).toEqual([0, 0, false, false])
  })

  test("each entry keeps the seq of the first mark of its run, and `last` is the final entry (V4)", () => {
    const collapsed = historyOf([mark(4, FP.A), mark(5, FP.A), mark(9, FP.B), mark(12, FP.B), mark(13, FP.B)])
    expect(collapsed.entries.map((entry) => entry.firstSeq)).toEqual([4, 9])
    expect([names(collapsed.entries), collapsed.epoch, collapsed.last?.firstSeq, hex(collapsed.last!.fp)]).toEqual([["A", "B"], 1, 9, hex(FP.B.fp)])
    // A recurring fingerprint is a new run with its own first seq, not the first run's.
    const again = historyOf([mark(3, FP.A), mark(2, FP.B), mark(1, FP.A), mark(4, FP.A)])
    expect([names(again.entries), again.entries.map((entry) => entry.firstSeq), again.recurrence]).toEqual([["A", "B", "A"], [1, 2, 3], true])
    // Unsorted input, copied or other-key marks between two equal marks neither move nor split a run.
    const noisy = historyOf([mark(20, FP.A), mark(7, FP.A, { kind: "copied" }), mark(10, FP.A), mark(15, fpOf("B", OTHER_KEY))])
    expect(noisy.entries.map((entry) => entry.firstSeq)).toEqual([10])
    expect(historyOf([mark(2, FP.A, { kind: "copied" }), mark(9, FP.A)]).entries.map((entry) => entry.firstSeq)).toEqual([9])
    const none = historyOf([])
    expect([none.entries, none.last, none.epoch, none.recurrence]).toEqual([[], undefined, 0, false])
  })

  test("each entry also keeps the seq of the last mark of its run, distinct from firstSeq", () => {
    const runs = historyOf([mark(4, FP.A), mark(5, FP.A), mark(9, FP.A), mark(12, FP.B), mark(20, FP.A)])
    expect(runs.entries.map((entry) => [entry.firstSeq, entry.lastSeq])).toEqual([[4, 9], [12, 12], [20, 20]])
    // Unsorted input; copied, other-key and non-qualifying marks neither extend nor split a run.
    const noisy = historyOf([mark(30, FP.A), mark(2, FP.A), mark(99, FP.A, { kind: "copied" }), mark(17, fpOf("B", OTHER_KEY)), mark(40, FP.A, { subject: "focus" }), mark(12, FP.A)])
    expect(noisy.entries.map((entry) => [entry.firstSeq, entry.lastSeq])).toEqual([[2, 30]])
    expect(historyOf([mark(7, FP.B)]).entries.map((entry) => [entry.firstSeq, entry.lastSeq])).toEqual([[7, 7]])
  })

  test("adjacent repeats collapse and are neither a change nor a conflict", () => {
    const repeated = historyOf([mark(1, FP.A), mark(2, FP.A), mark(3, FP.B), mark(4, FP.B), mark(5, FP.B)])
    expect(names(repeated.entries)).toEqual(["A", "B"])
    expect([repeated.epoch, repeated.recurrence]).toEqual([1, false])
    expect(historyOf([mark(1, FP.A), mark(2, FP.A)]).epoch).toBe(0)
  })

  test("order is the ledger seq, not the order of the supplied list", () => {
    expect(names(historyOf([mark(30, FP.C), mark(10, FP.A), mark(20, FP.B)]).entries)).toEqual(["A", "B", "C"])
    expect(historyOf([mark(3, FP.A), mark(1, FP.A), mark(2, FP.B)]).recurrence).toBe(true)
    // Numeric, not lexical: seq 9 precedes seq 10.
    expect(names(historyOf([mark(10, FP.B), mark(9, FP.A)]).entries)).toEqual(["A", "B"])
  })

  test("copied marks, however late, never create a recurrence or a change", () => {
    const late = historyOf([mark(1, FP.A), mark(2, FP.B), mark(9, FP.A, { kind: "copied" })])
    expect(names(late.entries)).toEqual(["A", "B"])
    expect(late.recurrence).toBe(false)
    const between = historyOf([mark(1, FP.A), mark(2, FP.B, { kind: "copied" }), mark(3, FP.A)])
    expect([names(between.entries), between.epoch, between.recurrence]).toEqual([["A"], 0, false])
  })

  test("focus and Plan marks have no ledger seq and are not history, even with a numeric-looking subject id", () => {
    const history = historyOf([
      mark(1, FP.A), mark(2, FP.B),
      mark(3, FP.A, { subject: "focus" }), mark("plan-action:7", FP.A, { subject: "plan" }), mark(4, FP.C, { subject: "plan" }),
    ])
    expect(names(history.entries)).toEqual(["A", "B"])
    expect(history.recurrence).toBe(false)
    expect(directHistory(ID, KEY_ID, [mark("ses_abc", FP.B, { subject: "focus" })]).kind).toBe("history")
  })

  test("reference, selection and reported-child roles and other Sessions' marks are not this ID's author evidence", () => {
    const history = historyOf([
      mark(1, FP.A),
      mark(2, FP.B, { role: "ref:question" }), mark(3, FP.B, { role: "selection" }), mark(4, FP.B, { role: "reported-child", sessionId: null }),
      mark(5, FP.B, { sessionId: "ses_other" }), mark(6, FP.B, { sessionId: undefined }),
    ])
    expect(names(history.entries)).toEqual(["A"])
  })

  test("a mark made under another key is incomparable and skipped, not a difference or a malformed history", () => {
    const history = historyOf([mark(1, FP.A), mark(2, fpOf("B", OTHER_KEY)), mark(3, FP.A)])
    expect(names(history.entries)).toEqual(["A"])
    expect([history.epoch, history.recurrence]).toEqual([0, false])
    expect(historyOf([mark(1, fpOf("B", OTHER_KEY))]).entries).toEqual([])
  })

  test("non-object entries are ignored", () => {
    expect(names(historyOf([null, 5, "mark", undefined, mark(1, FP.A)]).entries)).toEqual(["A"])
  })

  test.each([
    ["seq 0", { subjectId: 0 }], ["negative seq", { subjectId: -3 }], ["fractional seq", { subjectId: 1.5 }], ["string seq", { subjectId: "3" }], ["unsafe seq", { subjectId: 2 ** 53 }],
    ["missing fp", { fp: undefined }], ["short fp", { fp: new Uint8Array(31) }], ["hex fp", { fp: hex(FP.B.fp) }], ["missing key id", { keyId: undefined }], ["short key id", { keyId: new Uint8Array(7) }],
  ])("a malformed qualifying mark (%s) makes the history unestablished instead of guessed", (_name, over) => {
    expect(directHistory(ID, KEY_ID, [mark(1, FP.A), mark(2, FP.B, over)])).toEqual({ kind: "unestablished" })
  })

  test("two marks with the same seq cannot be ordered", () => {
    expect(directHistory(ID, KEY_ID, [mark(1, FP.A), mark(2, FP.B), mark(2, FP.A)])).toEqual({ kind: "unestablished" })
  })

  test("seq uniqueness holds across all qualifying marks before the key filter (review 4e6e548a)", () => {
    const foreign = (name: keyof typeof slugs) => fpOf(name, OTHER_KEY)
    // The finding: the same seq under the current key and under a foreign valid key cannot be ordered, so nothing may rest on it.
    const mixed = [mark(7, FP.A), mark(7, foreign("B"))]
    expect(directHistory(ID, KEY_ID, mixed)).toEqual({ kind: "unestablished" })
    expect(directHistory(ID, KEY_ID, [...mixed].reverse())).toEqual({ kind: "unestablished" })
    expect(directHistory(ID, KEY_ID, [mark(1, FP.A), mark(7, FP.A), mark(9, FP.B), mark(7, foreign("C"))])).toEqual({ kind: "unestablished" })
    // Its consequence: an equal comparison with a false live flag is unestablished, never matched from the surviving [A].
    const context = attributionContext(directHistory(ID, KEY_ID, mixed), FP.A)
    expect(context).toEqual({ kind: "unestablished" })
    expect(classifyAttribution(FP.A, FP.A, context, false)).toBe("unestablished")
    expect(classifyAttribution(FP.A, FP.B, context, false)).toBe("different")
    // The same duplicate among foreign-key marks alone, or under the current key alone, is just as unorderable.
    expect(directHistory(ID, KEY_ID, [mark(7, foreign("A")), mark(7, foreign("B"))])).toEqual({ kind: "unestablished" })
    expect(directHistory(ID, KEY_ID, [mark(7, FP.A), mark(7, FP.B)])).toEqual({ kind: "unestablished" })
    // A duplicate of equal fingerprints is still a duplicate.
    expect(directHistory(ID, KEY_ID, [mark(7, FP.A), mark(7, foreign("A"))])).toEqual({ kind: "unestablished" })
  })

  test("controls: seq values shared only with non-qualifying marks or with other Sessions leave the history established", () => {
    const foreign = fpOf("B", OTHER_KEY)
    // Distinct seq values under mixed keys: the foreign mark is skipped as incomparable, as before.
    expect(names(historyOf([mark(6, FP.A), mark(7, foreign), mark(8, FP.B)]).entries)).toEqual(["A", "B"])
    for (const other of [
      mark(7, foreign, { kind: "copied" }), mark(7, foreign, { subject: "focus" }), mark(7, foreign, { subject: "plan" }),
      mark(7, foreign, { role: "ref:question" }), mark(7, foreign, { role: "selection" }), mark(7, foreign, { role: "reported-child", sessionId: null }),
      mark(7, foreign, { sessionId: "ses_other" }),
    ]) {
      const history = historyOf([mark(7, FP.A), other])
      expect([names(history.entries), history.entries.map((entry) => entry.firstSeq)]).toEqual([["A"], [7]])
    }
    // Different seq values for the same fingerprint under two keys never collide.
    expect(historyOf([mark(7, FP.A), mark(8, fpOf("A", OTHER_KEY))]).entries.map((entry) => entry.firstSeq)).toEqual([7])
  })

  test("a malformed mark that does not qualify is ignored, a malformed id or key id is unestablished", () => {
    expect(directHistory(ID, KEY_ID, [mark(1, FP.A), mark("bad", FP.B, { kind: "copied" }), mark(null, FP.B, { subject: "focus" })]).kind).toBe("history")
    for (const sessionId of ["", "a b", 5, null, undefined]) expect(directHistory(sessionId, KEY_ID, [])).toEqual({ kind: "unestablished" })
    for (const keyId of [undefined, new Uint8Array(7), new Uint8Array(9), hex(KEY_ID)]) expect(directHistory(ID, keyId, [])).toEqual({ kind: "unestablished" })
  })

  test("supplied marks are not mutated and the returned entries are copies", () => {
    const marks = [mark(2, FP.B), mark(1, FP.A)]
    const before = marks.map((row) => ({ ...row, fp: Uint8Array.from(row.fp), keyId: Uint8Array.from(row.keyId) }))
    const history = historyOf(marks)
    history.entries[0]!.fp.fill(0)
    history.keyId.fill(0)
    expect(marks).toEqual(before)
    expect(names(historyOf(marks).entries)).toEqual(["A", "B"])
  })
})

describe("current evidence is evaluated separately and cannot reattribute an old mark", () => {
  test("stored [A, B] with current A: a recurrence, so the old A is not matched and the current A is not trusted for it", () => {
    const stored = [mark(1, FP.A), mark(2, FP.B)]
    expect(historyOf(stored).recurrence).toBe(false) // stored evidence alone shows no recurrence
    expect(attributionContext(directHistory(ID, KEY_ID, stored), FP.A)).toEqual({ kind: "context", knownReplacement: true, conflict: true })
    expect(verdict(stored, FP.A, FP.A)).toBe("unestablished")
    expect(verdict(stored, FP.A, FP.B)).toBe("different")
  })

  test("current A tells stored [A, B] from stored [C, B]: same last mark, same epoch, different verdict (QA 1cf29c30)", () => {
    const withA = [mark(1, FP.A), mark(2, FP.B)]
    const withC = [mark(1, FP.C), mark(2, FP.B)]
    const left = historyOf(withA)
    const right = historyOf(withC)
    expect([hex(left.entries[1]!.fp), left.epoch, left.epoch >= 1, left.recurrence]).toEqual([hex(right.entries[1]!.fp), right.epoch, right.epoch >= 1, right.recurrence])
    expect(attributionContext(left, FP.A)).toEqual({ kind: "context", knownReplacement: true, conflict: true })
    expect(attributionContext(right, FP.A)).toEqual({ kind: "context", knownReplacement: true, conflict: false })
    // A mark equal to the current A is an old A under [A, B] (not re-attributed) and an unrelated copy of A under [C, B] (a plain match).
    expect(classify(FP.A, FP.A, attributionContext(left, FP.A))).toBe("unestablished")
    expect(classify(FP.A, FP.A, attributionContext(right, FP.A))).toBe("matched")
    // Either history still separates the later B from the current A, and the symmetric current C only recurs under [C, B].
    expect(classify(FP.A, FP.B, attributionContext(left, FP.A))).toBe("different")
    expect(attributionContext(left, FP.C)).toEqual({ kind: "context", knownReplacement: true, conflict: false })
    expect(attributionContext(right, FP.C)).toEqual({ kind: "context", knownReplacement: true, conflict: true })
  })

  test("current evidence is checked against every stored entry, not only the last two", () => {
    const stored = [mark(1, FP.A), mark(2, FP.B), mark(3, FP.C)]
    expect(historyOf(stored).recurrence).toBe(false)
    for (const current of [FP.A, FP.B]) expect(attributionContext(directHistory(ID, KEY_ID, stored), current)).toEqual({ kind: "context", knownReplacement: true, conflict: true })
    expect(attributionContext(directHistory(ID, KEY_ID, stored), FP.C)).toEqual({ kind: "context", knownReplacement: true, conflict: false })
    const unseen = fpOf("A", OTHER_KEY)
    expect(attributionContext(directHistory(ID, KEY_ID, stored), { fp: Uint8Array.from(unseen.fp), keyId: FP.A.keyId })).toEqual({ kind: "context", knownReplacement: true, conflict: false })
    expect(verdict(stored, FP.A, FP.A)).toBe("unestablished")
    expect(verdict(stored, FP.C, FP.C)).toBe("matched")
  })

  test("the current key id decides whether current evidence counts at all, even for identical fingerprint bytes", () => {
    const stored = [mark(1, FP.A), mark(2, FP.B)]
    const history = historyOf(stored)
    const sameKey = attributionContext(history, FP.A)
    expect(sameKey).toEqual({ kind: "context", knownReplacement: true, conflict: true })
    // Another key's A, and A's own bytes carrying another key id: incomparable, so neither a replacement signal nor a recurrence.
    for (const current of [fpOf("A", OTHER_KEY), { fp: FP.A.fp, keyId: fpOf("A", OTHER_KEY).keyId }]) {
      expect(attributionContext(history, current)).toEqual({ kind: "context", knownReplacement: true, conflict: false })
    }
    // Same for a history of one entry: only the matching key id can make current A or current C a replacement.
    const single = historyOf([mark(1, FP.A)])
    expect(attributionContext(single, FP.C)).toEqual({ kind: "context", knownReplacement: true, conflict: false })
    expect(attributionContext(single, { fp: FP.C.fp, keyId: fpOf("A", OTHER_KEY).keyId })).toEqual({ kind: "context", knownReplacement: false, conflict: false })
    // A history is bound to the key it was built for: its marks under another key are not entries of this one.
    const otherHistory = directHistory(ID, fpOf("A", OTHER_KEY).keyId, stored)
    expect(otherHistory).toMatchObject({ kind: "history", entries: [], epoch: 0 })
    expect(attributionContext(otherHistory, FP.A)).toEqual({ kind: "context", knownReplacement: false, conflict: false })
  })

  test("an empty history is no evidence of a replacement or a mismatch, and is not an unestablished one", () => {
    for (const marks of [[], [mark(1, fpOf("B", OTHER_KEY))], [mark(1, FP.B, { kind: "copied" }), mark(2, FP.C, { subject: "focus" })]]) {
      const history = historyOf(marks)
      expect([history.entries.length, history.epoch, history.epoch >= 1, history.recurrence]).toEqual([0, 0, false, false])
      for (const current of [FP.A, fpOf("A", OTHER_KEY), undefined]) {
        expect(attributionContext(history, current)).toEqual({ kind: "context", knownReplacement: false, conflict: false })
      }
      expect(classify(FP.A, FP.A, attributionContext(history, FP.A))).toBe("matched")
      expect(classify(FP.A, FP.B, attributionContext(history, FP.A))).toBe("different") // only because the two fingerprints differ
      expect(classify(FP.A, fpOf("A", OTHER_KEY), attributionContext(history, FP.A))).toBe("unestablished")
    }
    expect(directHistory(ID, KEY_ID, [mark(1, FP.A), mark(0, FP.B)])).toEqual({ kind: "unestablished" })
  })

  test("stored [A, B] with current B: B stays matched, the older A is different", () => {
    const stored = [mark(1, FP.A), mark(2, FP.B)]
    expect(attributionContext(directHistory(ID, KEY_ID, stored), FP.B)).toEqual({ kind: "context", knownReplacement: true, conflict: false })
    expect(verdict(stored, FP.B, FP.B)).toBe("matched")
    expect(verdict(stored, FP.B, FP.A)).toBe("different")
  })

  test("stored [A, B] with a new current C: a known replacement without a conflict, both stored marks different", () => {
    const stored = [mark(1, FP.A), mark(2, FP.B)]
    expect(attributionContext(directHistory(ID, KEY_ID, stored), FP.C)).toEqual({ kind: "context", knownReplacement: true, conflict: false })
    expect(verdict(stored, FP.C, FP.A)).toBe("different")
    expect(verdict(stored, FP.C, FP.B)).toBe("different")
    expect(verdict(stored, FP.C, FP.C)).toBe("matched") // a copied mark of C, never part of the history
  })

  test("stored [A] with current B is a known replacement for this answer only; with current A it is matched", () => {
    const stored = [mark(1, FP.A)]
    expect(attributionContext(directHistory(ID, KEY_ID, stored), FP.B)).toEqual({ kind: "context", knownReplacement: true, conflict: false })
    expect(verdict(stored, FP.B, FP.A)).toBe("different")
    expect(attributionContext(directHistory(ID, KEY_ID, stored), FP.A)).toEqual({ kind: "context", knownReplacement: false, conflict: false })
    expect(verdict(stored, FP.A, FP.A)).toBe("matched")
  })

  test("current evidence is never written back: the history and a later answer are unchanged", () => {
    const stored = [mark(1, FP.A), mark(2, FP.B)]
    const history = directHistory(ID, KEY_ID, stored)
    attributionContext(history, FP.A)
    expect(history).toEqual(directHistory(ID, KEY_ID, stored))
    expect(verdict(stored, FP.B, FP.B)).toBe("matched")
  })

  test("a stored recurrence overrides a match whatever the current evidence is", () => {
    const stored = [mark(1, FP.A), mark(2, FP.B), mark(3, FP.A)]
    expect(historyOf(stored).recurrence).toBe(true)
    for (const current of [FP.A, FP.B, FP.C]) expect(attributionContext(directHistory(ID, KEY_ID, stored), current)).toMatchObject({ conflict: true })
    expect(verdict(stored, FP.A, FP.A)).toBe("unestablished")
    expect(verdict(stored, FP.B, FP.B)).toBe("unestablished")
    expect(verdict(stored, FP.A, FP.B)).toBe("different")
  })

  test("no stored direct mark: nothing to replace or recur, and a copied mark can still match the current one", () => {
    expect(attributionContext(directHistory(ID, KEY_ID, []), FP.A)).toEqual({ kind: "context", knownReplacement: false, conflict: false })
    expect(verdict([], FP.A, FP.A)).toBe("matched")
    expect(verdict([], FP.A, FP.B)).toBe("different")
  })

  test("copied delayed marks cannot turn a replacement into a recurrence", () => {
    const stored = [mark(1, FP.A), mark(2, FP.B), mark(7, FP.A, { kind: "copied" })]
    expect(verdict(stored, FP.B, FP.B)).toBe("matched")
    expect(attributionContext(directHistory(ID, KEY_ID, stored), FP.B)).toEqual({ kind: "context", knownReplacement: true, conflict: false })
  })

  test("current evidence that is missing, malformed or under another key adds nothing", () => {
    const stored = [mark(1, FP.A), mark(2, FP.B)]
    const rekeyed = fpOf("A", OTHER_KEY)
    for (const current of [undefined, null, {}, { fp: FP.A.fp }, rekeyed]) {
      expect(attributionContext(directHistory(ID, KEY_ID, stored), current)).toEqual({ kind: "context", knownReplacement: true, conflict: false })
    }
    expect(attributionContext(directHistory(ID, KEY_ID, [mark(1, FP.A)]), rekeyed)).toEqual({ kind: "context", knownReplacement: false, conflict: false })
  })
})

describe("classification never makes a missing, malformed or incomparable mark a match or a difference", () => {
  const clean = attributionContext(directHistory(ID, KEY_ID, [mark(1, FP.A)]), FP.A)

  test("comparable equal and unequal", () => {
    expect(classify(FP.A, FP.A, clean)).toBe("matched")
    expect(classify(FP.A, FP.B, clean)).toBe("different")
  })

  test("changed key: the same Session under another key is unestablished in both directions, even with a clean history", () => {
    const rekeyed = fpOf("A", OTHER_KEY)
    expect(classify(FP.A, rekeyed, clean)).toBe("unestablished")
    expect(classify(rekeyed, FP.A, clean)).toBe("unestablished")
    expect(classify(FP.A, fpOf("B", OTHER_KEY), clean)).toBe("unestablished")
  })

  test.each([["undefined", undefined], ["null", null], ["empty", {}], ["short fp", { fp: new Uint8Array(3), keyId: KEY_ID }]])(
    "a %s target or mark is unestablished",
    (_name, bad) => {
      expect(classify(bad, FP.A, clean)).toBe("unestablished")
      expect(classify(FP.A, bad, clean)).toBe("unestablished")
    },
  )

  test("a live mismatch, like a conflict, turns equal into unestablished and nothing else (V6)", () => {
    const histories: [string, readonly unknown[]][] = [["no stored marks", []], ["[A]", [mark(1, FP.A)]], ["[C, B]", [mark(1, FP.C), mark(2, FP.B)]]]
    for (const [, marks] of histories) {
      const context = attributionContext(directHistory(ID, KEY_ID, marks), FP.A)
      const alone = context.kind === "context" && !context.conflict
      expect(classifyAttribution(FP.A, FP.A, context, false)).toBe(alone ? "matched" : "unestablished")
      expect(classifyAttribution(FP.A, FP.A, context, true)).toBe("unestablished")
      // Comparable and unequal stays different, and incomparable or malformed evidence stays unestablished, with or without the mismatch.
      for (const live of [false, true]) {
        expect(classifyAttribution(FP.A, FP.B, context, live)).toBe("different")
        expect(classifyAttribution(FP.A, fpOf("A", OTHER_KEY), context, live)).toBe("unestablished")
        expect(classifyAttribution(FP.A, undefined, context, live)).toBe("unestablished")
        expect(classifyAttribution(undefined, FP.A, context, live)).toBe("unestablished")
      }
    }
    // Together with a stored conflict or an unestablished history the result is the same, never a match.
    const conflicted = attributionContext(directHistory(ID, KEY_ID, [mark(1, FP.A), mark(2, FP.B)]), FP.A)
    expect(classifyAttribution(FP.A, FP.A, conflicted, true)).toBe("unestablished")
    expect(classifyAttribution(FP.A, FP.A, { kind: "unestablished" }, true)).toBe("unestablished")
  })

  test("only a literal false permits a match, so an omitted or non-boolean live-mismatch value fails closed", () => {
    const context = attributionContext(directHistory(ID, KEY_ID, [mark(1, FP.A)]), FP.A)
    expect(classifyAttribution(FP.A, FP.A, context, false)).toBe("matched")
    for (const live of [undefined, null, 0, "", "false", {}]) expect(classifyAttribution(FP.A, FP.A, context, live as unknown as boolean)).toBe("unestablished")
  })

  test("an unestablished history never yields a match, but cannot erase a plain difference", () => {
    const unknown = attributionContext(directHistory(ID, KEY_ID, [mark(1, FP.A), mark(0, FP.B)]), FP.A)
    expect(unknown).toEqual({ kind: "unestablished" })
    expect(classify(FP.A, FP.A, unknown)).toBe("unestablished")
    expect(classify(FP.A, FP.B, unknown)).toBe("different")
    expect(attributionContext({ kind: "unestablished" }, FP.A)).toEqual({ kind: "unestablished" })
  })
})

// ---- ADR-014 sections 4 and 6: issued count n and ledger change point, pure arithmetic over a supplied history ----

describe("issued count and ledger change point", () => {
  const S2 = (fingerprint: unknown) => ({ strength: "S2", fingerprint }) as const
  const S1 = { strength: "S1" } as const
  const S0 = { strength: "S0" } as const
  const history = (...marks: unknown[]) => directHistory(ID, KEY_ID, marks)
  const count = (n: number) => ({ kind: "count", n }) as const
  const point = (seq: number) => ({ kind: "point", seq }) as const
  const NONE = { kind: "none" } as const
  const UNESTABLISHED = { kind: "unestablished" } as const

  test("no marks: nothing is counted and there is no change point (S2 and S1), as for S0", () => {
    const empty = history()
    for (const lifetime of [S2(FP.A), S1, S0]) {
      expect(issuedCount(empty, lifetime)).toEqual(count(0))
      expect(ledgerChangePoint(empty, lifetime, 0)).toEqual(NONE)
    }
  })

  test("a token issued before any mark: the first direct entry of another lifetime is the change point, L's own entries are not (V7)", () => {
    expect(ledgerChangePoint(history(mark(5, FP.B)), S2(FP.A), 0)).toEqual(point(5))
    const later = history(mark(3, FP.A), mark(5, FP.A), mark(8, FP.B), mark(11, FP.B))
    expect(issuedCount(later, S2(FP.A))).toEqual(count(1))
    expect(ledgerChangePoint(later, S2(FP.A), 0)).toEqual(point(8))
    // L's own later entries change neither n nor the change point.
    const grown = history(mark(3, FP.A), mark(5, FP.A), mark(8, FP.B), mark(20, FP.A), mark(30, FP.A))
    expect(issuedCount(grown, S2(FP.A))).toEqual(count(1))
    expect(ledgerChangePoint(grown, S2(FP.A), 0)).toEqual(point(8))
    expect(ledgerChangePoint(grown, S2(FP.A), 1)).toEqual(NONE)
  })

  test("it skips n non-L runs, not n raw entries", () => {
    // Raw entries A, B, A, C, A, D: four are not L. Skipping raw entries would start at the wrong place.
    const mixed = history(mark(10, FP.A), mark(20, FP.B), mark(30, FP.A), mark(40, FP.C), mark(50, FP.A), mark(60, FP.D))
    expect(mixed.kind === "history" && mixed.entries.length).toBe(6)
    const L = S2(FP.A)
    expect(issuedCount(mixed, L)).toEqual(count(3))
    expect([0, 1, 2].map((n) => ledgerChangePoint(mixed, L, n))).toEqual([point(20), point(40), point(60)])
    expect(ledgerChangePoint(mixed, L, 3)).toEqual(NONE)
    // The same arithmetic for L = B: the leading A is another lifetime and counts.
    expect(issuedCount(mixed, S2(FP.B))).toEqual(count(5))
    expect(ledgerChangePoint(mixed, S2(FP.B), 0)).toEqual(point(10))
    expect(ledgerChangePoint(mixed, S2(FP.B), 1)).toEqual(point(30))
  })

  test("a recurrence is just more runs: L's second run is not another lifetime and a later other run still counts", () => {
    const recurring = history(mark(1, FP.A), mark(2, FP.B), mark(3, FP.A))
    expect(recurring.kind === "history" && recurring.recurrence).toBe(true)
    expect(issuedCount(recurring, S2(FP.A))).toEqual(count(1))
    expect(ledgerChangePoint(recurring, S2(FP.A), 0)).toEqual(point(2))
    expect(ledgerChangePoint(recurring, S2(FP.A), 1)).toEqual(NONE)
    expect(issuedCount(recurring, S2(FP.B))).toEqual(count(2))
    expect(ledgerChangePoint(recurring, S2(FP.B), 1)).toEqual(point(3))
  })

  test("the first opposing mark decides, not a later one, and exact boundaries are respected", () => {
    const run = history(mark(4, FP.A), mark(9, FP.B), mark(15, FP.C))
    expect(ledgerChangePoint(run, S2(FP.A), 0)).toEqual(point(9)) // not 15
    expect(ledgerChangePoint(run, S2(FP.A), 1)).toEqual(point(15)) // exactly the last non-L entry
    expect(ledgerChangePoint(run, S2(FP.A), 2)).toEqual(NONE) // n equals the non-L count: nothing beyond it
    expect(ledgerChangePoint(run, S2(FP.A), 3)).toEqual(UNESTABLISHED) // the token claims more than the evidence holds
    // The firstSeq of a run, not its later marks: an equal repeat after the opposing mark does not move the point.
    expect(ledgerChangePoint(history(mark(4, FP.A), mark(9, FP.B), mark(10, FP.B), mark(12, FP.B)), S2(FP.A), 0)).toEqual(point(9))
  })

  test("S1 counts every entry (L has no fingerprint) and S0 has no mark-based count or point", () => {
    const run = history(mark(4, FP.A), mark(9, FP.B), mark(15, FP.A))
    expect(issuedCount(run, S1)).toEqual(count(3))
    expect([0, 1, 2].map((n) => ledgerChangePoint(run, S1, n))).toEqual([point(4), point(9), point(15)])
    expect(ledgerChangePoint(run, S1, 3)).toEqual(NONE)
    expect(ledgerChangePoint(run, S1, 4)).toEqual(UNESTABLISHED)
    expect(issuedCount(run, S0)).toEqual(count(0))
    for (const n of [0, 1, 99, -1, undefined]) expect(ledgerChangePoint(run, S0, n)).toEqual(NONE)
  })

  test("copied, focus, Plan and other-role marks, however late, change neither n nor the point", () => {
    const base = [mark(2, FP.A), mark(6, FP.B)]
    const noise = [mark(1, FP.C, { kind: "copied" }), mark(3, FP.C, { subject: "focus" }), mark(4, FP.C, { subject: "plan" }), mark(5, FP.C, { role: "selection" }), mark(99, FP.C, { kind: "copied" }), mark(7, FP.C, { sessionId: "ses_other" })]
    for (const lifetime of [S2(FP.A), S1]) {
      expect([issuedCount(directHistory(ID, KEY_ID, [...base, ...noise]), lifetime), ledgerChangePoint(directHistory(ID, KEY_ID, [...base, ...noise]), lifetime, 0)])
        .toEqual([issuedCount(directHistory(ID, KEY_ID, base), lifetime), ledgerChangePoint(directHistory(ID, KEY_ID, base), lifetime, 0)])
    }
    expect(ledgerChangePoint(directHistory(ID, KEY_ID, [...base, ...noise]), S2(FP.A), 0)).toEqual(point(6))
  })

  test("a foreign-key mark is skipped by the history, and a lifetime under a foreign key cannot be compared", () => {
    const foreign = fpOf("C", OTHER_KEY)
    const withForeign = history(mark(2, FP.A), mark(4, foreign), mark(6, FP.B))
    expect(issuedCount(withForeign, S2(FP.A))).toEqual(count(1))
    expect(ledgerChangePoint(withForeign, S2(FP.A), 0)).toEqual(point(6)) // the foreign mark at 4 is not an opposing lifetime
    for (const incomparable of [fpOf("A", OTHER_KEY), { fp: FP.A.fp, keyId: foreign.keyId }]) {
      expect(issuedCount(withForeign, S2(incomparable))).toEqual(UNESTABLISHED)
      expect(ledgerChangePoint(withForeign, S2(incomparable), 0)).toEqual(UNESTABLISHED)
    }
  })

  test.each([["undefined", undefined], ["null", null], ["empty", {}], ["short fp", { fp: new Uint8Array(3), keyId: KEY_ID }], ["hex strings", { fp: hex(FP.A.fp), keyId: hex(KEY_ID) }]])(
    "a %s S2 fingerprint is unestablished, never zero or none",
    (_name, bad) => {
      const run = history(mark(1, FP.A), mark(2, FP.B))
      expect(issuedCount(run, S2(bad))).toEqual(UNESTABLISHED)
      expect(ledgerChangePoint(run, S2(bad), 0)).toEqual(UNESTABLISHED)
    },
  )

  test("an unestablished history is unestablished for S2 and S1, but S0 never rests on it", () => {
    const broken = directHistory(ID, KEY_ID, [mark(1, FP.A), mark(1, FP.B)])
    expect(broken).toEqual({ kind: "unestablished" })
    for (const lifetime of [S2(FP.A), S1]) {
      expect(issuedCount(broken, lifetime)).toEqual(UNESTABLISHED)
      expect(ledgerChangePoint(broken, lifetime, 0)).toEqual(UNESTABLISHED)
    }
    expect(issuedCount(broken, S0)).toEqual(count(0))
    expect(ledgerChangePoint(broken, S0, 0)).toEqual(NONE)
  })

  test.each([["negative", -1], ["fraction", 0.5], ["NaN", NaN], ["unsafe", 2 ** 53], ["string", "0"], ["bigint", 0n], ["null", null], ["undefined", undefined]])(
    "an invalid carried count (%s) is unestablished, never zero",
    (_name, n) => {
      expect(ledgerChangePoint(history(mark(1, FP.B)), S2(FP.A), n)).toEqual(UNESTABLISHED)
    },
  )

  test("an unknown strength class fails closed", () => {
    const run = history(mark(1, FP.B))
    for (const lifetime of [{ strength: "S3" }, { strength: "S3", fingerprint: FP.A }, { strength: "s2", fingerprint: FP.A }, { strength: undefined }, {}] as unknown as Parameters<typeof issuedCount>[1][]) {
      expect(issuedCount(run, lifetime)).toEqual(UNESTABLISHED)
      expect(ledgerChangePoint(run, lifetime, 0)).toEqual(UNESTABLISHED)
    }
  })

  test("the inputs are read only", () => {
    const run = history(mark(4, FP.A), mark(9, FP.B), mark(15, FP.A))
    if (run.kind !== "history") throw new Error("expected a history")
    const own = { fp: Uint8Array.from(FP.A.fp), keyId: Uint8Array.from(FP.A.keyId) }
    const lifetime = Object.freeze(S2(Object.freeze(own)))
    for (const entry of run.entries) Object.freeze(entry)
    Object.freeze(run.entries)
    const snapshot = () => JSON.stringify({ keyId: hex(run.keyId), entries: run.entries.map((entry) => [hex(entry.fp), entry.firstSeq]), own: [hex(own.fp), hex(own.keyId)] })
    const before = snapshot()
    issuedCount(run, lifetime)
    ledgerChangePoint(run, lifetime, 0)
    ledgerChangePoint(run, lifetime, 1)
    expect(snapshot()).toBe(before)
    // Results are fresh plain values: mutating one cannot change the next answer.
    const first = ledgerChangePoint(run, lifetime, 0) as { seq: number }
    first.seq = -1
    expect(ledgerChangePoint(run, lifetime, 0)).toEqual(point(9))
  })

  const bound = (seq: number) => ({ kind: "bound", seq }) as const

  describe("ledger lower bound (the lastSeq of the n-th non-L run), distinct from the upper change point", () => {
    test("n = 0 and S0 have no mark-based lower bound; n >= 1 is the lastSeq of the n-th non-L entry, not its firstSeq", () => {
      const run = history(mark(1, FP.A), mark(2, FP.A), mark(5, FP.B), mark(8, FP.B), mark(9, FP.B), mark(12, FP.C))
      expect(ledgerLowerBound(run, S2(FP.A), 0)).toEqual(NONE)
      expect(ledgerLowerBound(run, S2(FP.A), 1)).toEqual(bound(9)) // the B run, 5..9
      expect(ledgerChangePoint(run, S2(FP.A), 1)).toEqual(point(12))
      expect(ledgerLowerBound(run, S2(FP.A), 2)).toEqual(bound(12))
      expect(ledgerChangePoint(run, S2(FP.A), 2)).toEqual(NONE)
      expect(ledgerLowerBound(run, S2(FP.B), 1)).toEqual(bound(2)) // the A run, 1..2
      for (const n of [0, 1, 7]) expect(ledgerLowerBound(run, S0, n)).toEqual(NONE)
    })

    test("repeated non-L runs are each counted, and L's runs between them are skipped", () => {
      const run = history(mark(1, FP.B), mark(2, FP.A), mark(3, FP.B), mark(4, FP.A), mark(5, FP.B), mark(6, FP.B))
      expect(issuedCount(run, S2(FP.A))).toEqual(count(3))
      expect([1, 2, 3].map((n) => ledgerLowerBound(run, S2(FP.A), n))).toEqual([bound(1), bound(3), bound(6)])
      expect([0, 1, 2, 3].map((n) => ledgerChangePoint(run, S2(FP.A), n))).toEqual([point(1), point(3), point(5), NONE])
      // Whenever both exist the lower bound precedes the next run, so lo < up.
      for (const n of [1, 2]) {
        const lo = ledgerLowerBound(run, S2(FP.A), n)
        const up = ledgerChangePoint(run, S2(FP.A), n)
        expect(lo.kind === "bound" && up.kind === "point" && lo.seq < up.seq).toBe(true)
      }
    })

    test("S1 counts every run, so the n-th run's lastSeq is the bound", () => {
      const run = history(mark(2, FP.A), mark(3, FP.A), mark(8, FP.B))
      expect([0, 1, 2].map((n) => ledgerLowerBound(run, S1, n))).toEqual([NONE, bound(3), bound(8)])
      expect(ledgerLowerBound(run, S1, 3)).toEqual(UNESTABLISHED)
    })

    test("an n larger than the non-L runs held is unestablished, never none (restored older Store, lost key)", () => {
      const run = history(mark(1, FP.A), mark(4, FP.B))
      expect(ledgerLowerBound(run, S2(FP.A), 1)).toEqual(bound(4))
      expect(ledgerLowerBound(run, S2(FP.A), 2)).toEqual(UNESTABLISHED)
      expect(ledgerChangePoint(run, S2(FP.A), 2)).toEqual(UNESTABLISHED)
      expect(ledgerLowerBound(history(), S2(FP.A), 1)).toEqual(UNESTABLISHED)
      expect(ledgerLowerBound(history(), S2(FP.A), 0)).toEqual(NONE)
    })

    test("copied delayed marks and foreign-key marks never move a lower bound", () => {
      const base = [mark(1, FP.A), mark(3, FP.B)]
      const noisy = [...base, mark(40, FP.B, { kind: "copied" }), mark(50, FP.C, { subject: "plan" }), mark(60, fpOf("B", OTHER_KEY)), mark(70, FP.B, { role: "selection" })]
      expect(ledgerLowerBound(directHistory(ID, KEY_ID, noisy), S2(FP.A), 1)).toEqual(bound(3))
      expect(ledgerLowerBound(directHistory(ID, KEY_ID, noisy), S2(FP.A), 2)).toEqual(UNESTABLISHED)
      // A foreign-key mark between two marks of one run does not split or extend it.
      expect(ledgerLowerBound(history(mark(1, FP.B), mark(2, fpOf("C", OTHER_KEY)), mark(3, FP.B)), S2(FP.A), 1)).toEqual(bound(3))
    })

    test("malformed data, mixed keys and unusable L are unestablished", () => {
      const run = history(mark(1, FP.A), mark(2, FP.B))
      for (const bad of [undefined, null, {}, { fp: new Uint8Array(3), keyId: KEY_ID }, fpOf("A", OTHER_KEY), { fp: FP.A.fp, keyId: fpOf("A", OTHER_KEY).keyId }]) {
        expect(ledgerLowerBound(run, S2(bad), 1)).toEqual(UNESTABLISHED)
      }
      for (const n of [-1, 0.5, NaN, 2 ** 53, "1", 1n, null, undefined]) expect(ledgerLowerBound(run, S2(FP.A), n)).toEqual(UNESTABLISHED)
      for (const broken of [
        directHistory(ID, KEY_ID, [mark(1, FP.A), mark(1, FP.B)]), // duplicate seq
        directHistory(ID, KEY_ID, [mark(7, FP.A), mark(7, fpOf("B", OTHER_KEY))]), // duplicate seq across keys
        directHistory(ID, KEY_ID, [mark(1, FP.A), mark(0, FP.B)]), // malformed seq
        directHistory(ID, KEY_ID, [mark(1, FP.A), mark(2, FP.B, { fp: new Uint8Array(4) })]), // malformed fp
      ]) {
        expect(broken).toEqual(UNESTABLISHED)
        expect(ledgerLowerBound(broken, S2(FP.A), 0)).toEqual(UNESTABLISHED)
        expect(ledgerLowerBound(broken, S1, 1)).toEqual(UNESTABLISHED)
        expect(ledgerLowerBound(broken, S0, 1)).toEqual(NONE) // S0 never rests on marks
      }
      for (const lifetime of [{ strength: "S3", fingerprint: FP.A }, {}] as unknown as Parameters<typeof issuedCount>[1][]) expect(ledgerLowerBound(run, lifetime, 1)).toEqual(UNESTABLISHED)
    })

    test("inputs are read only and results are fresh values", () => {
      const run = history(mark(1, FP.A), mark(4, FP.B), mark(6, FP.B))
      if (run.kind !== "history") throw new Error("expected a history")
      const snapshot = () => JSON.stringify(run.entries.map((entry) => [hex(entry.fp), entry.firstSeq, entry.lastSeq]))
      const before = snapshot()
      const first = ledgerLowerBound(run, S2(FP.A), 1) as { seq: number }
      first.seq = -1
      expect(ledgerLowerBound(run, S2(FP.A), 1)).toEqual(bound(6))
      expect(snapshot()).toBe(before)
    })
  })

  // ADR-014 79c8f60 section 4 interleaving examples, as bound arithmetic only. Which items are inside or outside, matched or attributed, is
  // an access decision made elsewhere. E4 (live generations) needs owner state and has no mark arithmetic, so it is not computed here.
  describe("interleaving examples E1, E1', E2, E3 and E5: the bounds they state", () => {
    test("E1: token for A after A@5 (n = 0); peer B@6, an A-like @7, and A's delayed finish copying its start @8: up = 6, no lower bound", () => {
      const run = history(mark(5, FP.A), mark(6, FP.B), mark(7, FP.A), mark(8, FP.A, { kind: "copied" }))
      expect(run.kind === "history" && run.entries.map((entry) => [entry.firstSeq, entry.lastSeq])).toEqual([[5, 5], [6, 6], [7, 7]])
      expect(issuedCount(run, S2(FP.A))).toEqual(count(1))
      expect(ledgerLowerBound(run, S2(FP.A), 0)).toEqual(NONE)
      expect(ledgerChangePoint(run, S2(FP.A), 0)).toEqual(point(6))
      // At issuance the history was [A@5], so n was 0, and A's own later marks changed nothing.
      expect(issuedCount(history(mark(5, FP.A)), S2(FP.A))).toEqual(count(0))
    })

    test("E1': token issued at an empty history, then B@1 and an A-like @2: up = 1; differs from [A, B, A]", () => {
      const run = history(mark(1, FP.B), mark(2, FP.A))
      expect(ledgerLowerBound(run, S2(FP.A), 0)).toEqual(NONE)
      expect(ledgerChangePoint(run, S2(FP.A), 0)).toEqual(point(1))
      expect(ledgerChangePoint(history(mark(5, FP.A), mark(6, FP.B), mark(7, FP.A)), S2(FP.A), 0)).toEqual(point(6))
    })

    test("E2: A@1, an unmarked row @2, B@3: A's old token (n = 0) has up = 3; B's token (n = 1) has lo = 1 and no upper bound", () => {
      const run = history(mark(1, FP.A), mark(3, FP.B))
      expect(ledgerLowerBound(run, S2(FP.A), 0)).toEqual(NONE)
      expect(ledgerChangePoint(run, S2(FP.A), 0)).toEqual(point(3))
      expect(ledgerLowerBound(run, S2(FP.B), 1)).toEqual(bound(1))
      expect(ledgerChangePoint(run, S2(FP.B), 1)).toEqual(NONE)
    })

    test("E3: [B@1], token for A with n = 1 has lo = 1; a later C@4 gives up = 4, and so does A's own @2 followed by a B-like @4", () => {
      expect(ledgerLowerBound(history(mark(1, FP.B)), S2(FP.A), 1)).toEqual(bound(1))
      const withC = history(mark(1, FP.B), mark(4, FP.C))
      expect([ledgerLowerBound(withC, S2(FP.A), 1), ledgerChangePoint(withC, S2(FP.A), 1)]).toEqual([bound(1), point(4)])
      const bLike = history(mark(1, FP.B), mark(2, FP.A), mark(4, FP.B))
      expect(issuedCount(bLike, S2(FP.A))).toEqual(count(2)) // the B-like mark is a second non-L run, even if B's delayed commit
      expect([ledgerLowerBound(bLike, S2(FP.A), 1), ledgerChangePoint(bLike, S2(FP.A), 1)]).toEqual([bound(1), point(4)])
    })

    test("E5: B@6 after A's token (n = 0) bounds A's token above at 6, and an A-like author at 7 changes nothing", () => {
      const run = history(mark(6, FP.B), mark(7, FP.A))
      expect([ledgerLowerBound(run, S2(FP.A), 0), ledgerChangePoint(run, S2(FP.A), 0)]).toEqual([NONE, point(6)])
    })
  })

  test("results carry no key, fingerprint, id or slug", () => {
    const run = history(mark(4, FP.A), mark(9, FP.B))
    const text = JSON.stringify([issuedCount(run, S2(FP.A)), ledgerChangePoint(run, S2(FP.A), 0), issuedCount(run, S2(undefined)), ledgerChangePoint(run, S1, 9)])
    for (const secret of [ID, hex(FP.A.fp), hex(FP.B.fp), hex(KEY_ID), slugs.A, hex(KEY)]) expect(text).not.toContain(secret)
  })
})

describe("non-disclosure", () => {
  const SECRET_SLUG = "zq-secret-slug-zq"
  const SECRET_ID = "ses_SECRETID"
  const bytesOf = (value: unknown) => Buffer.from(JSON.stringify(value) ?? "", "utf8").toString("latin1")

  test("rejections, comparisons and unestablished results carry no key, fingerprint, id or slug", () => {
    const good = fingerprintOf(KEY, { id: SECRET_ID, slug: SECRET_SLUG, timeCreated: 42 })
    const outputs: unknown[] = [
      computeSessionFingerprint(new Uint8Array(5), { id: SECRET_ID, slug: SECRET_SLUG, timeCreated: 42 }),
      computeSessionFingerprint(KEY, { id: `${SECRET_ID}\0`, slug: SECRET_SLUG, timeCreated: 42 }),
      computeSessionFingerprint(KEY, { id: SECRET_ID, slug: `${SECRET_SLUG}\0`, timeCreated: 42 }),
      computeSessionFingerprint(KEY, { id: SECRET_ID, slug: SECRET_SLUG, timeCreated: -42 }),
      compareFingerprints(good, fingerprintOf(OTHER_KEY, { id: SECRET_ID, slug: SECRET_SLUG, timeCreated: 42 })),
      compareFingerprints(good, { fp: good.fp }),
      directHistory(SECRET_ID, good.keyId, [{ subject: "ledger", subjectId: 0, role: "author", sessionId: SECRET_ID, kind: "direct", fp: good.fp, keyId: good.keyId }]),
      attributionContext({ kind: "unestablished" }, good),
      classify(good, good, { kind: "unestablished" }),
    ]
    for (const output of outputs) {
      const text = bytesOf(output)
      for (const secret of [SECRET_ID, SECRET_SLUG, hex(KEY), Buffer.from(KEY).toString("base64"), "42", hex(good.fp), hex(good.keyId)]) expect(text).not.toContain(secret)
    }
  })

  test("a fingerprint does not contain the key, id or slug bytes", () => {
    const { fp, keyId } = fingerprintOf(KEY, { id: SECRET_ID, slug: SECRET_SLUG, timeCreated: 42 })
    for (const output of [fp, keyId]) {
      const raw = Buffer.from(output).toString("latin1")
      for (const secret of [SECRET_ID, SECRET_SLUG, Buffer.from(KEY).toString("latin1")]) expect(raw).not.toContain(secret)
    }
  })

  test("inputs and key are not mutated", () => {
    const key = Uint8Array.from(KEY)
    const input = { id: SECRET_ID, slug: SECRET_SLUG, timeCreated: 42 }
    computeSessionFingerprint(key, input)
    expect(key).toEqual(KEY)
    expect(input).toEqual({ id: SECRET_ID, slug: SECRET_SLUG, timeCreated: 42 })
  })
})
