import { expect, test } from "bun:test"
import { createRootsSourceBridge } from "../src/roots-source-bridge.js"
import { createReporterControls } from "../src/session-reference-controls.js"
import { marksSinceFromStore } from "../src/session-reference-marks.js"
import { createWitnessAccess, type WitnessFamilyReads } from "../src/session-witness-access.js"
import type { MarksProbe } from "../src/session-registry.js"
import type { RetirableSQL } from "../src/store.js"
import { actor, authorOf, lifetime, openWorld, type World } from "./helpers/reference-world.js"

// ARS-024 section 3's intervening-mark check, `marksSinceFromStore` (src/session-reference-marks.ts), over a REAL Store with the real private mark tables.
// Section 3: whether a valid direct ledger author mark of `id` under the baseline's key, with another fingerprint, has `baseline.hw < seq <= hPre`;
// `unknown` covers a read failure, or a malformed qualifying mark in the range. The probe must judge exactly what `createRootsSourceBridge`'s `marksSince`
// judges (one `directHistory`, one `compareFingerprints`), so every verdict below is also asked of the bridge over the same Store and must be equal.
// Marks no writer can produce (a malformed row, a mark of a key the baseline does not hold) are inserted with the table's own CHECKs switched off, as a writer
// that bypassed them would have left them; the schema text stays exactly the installed one, so the probe's schema inspection still reports `intact`.

const fp = (fill: number) => new Uint8Array(32).fill(fill)
const KEY_ID = lifetime("ses_key", "slug", 1).keyId
const OTHER_KEY_ID = Uint8Array.from(KEY_ID, byte => byte ^ 0xff)
const baseline = (hw: number, fingerprint = fp(1), keyId = KEY_ID) => ({ fp: fingerprint, keyId, hw })
const INSERT = "INSERT INTO session_lifetime_mark(subject,subject_id,role,session_id,fp,key_id,kind,basis,ledger_hw) VALUES('ledger',?,'author',?,?,?,?,'none',NULL)"

/** One valid stored direct author mark (or, with `kind`, a copied one) of `session` at ledger `seq`. */
const mark = (f: World, seq: number, session: string, fingerprint: Uint8Array = fp(1), keyId: Uint8Array = KEY_ID, kind = "direct") => {
  f.db.query(INSERT).run(seq, session, fingerprint as never, keyId as never, kind)
}
/** A mark row exactly as given, even one the table's CHECKs would refuse. */
const raw = (f: World, seq: number, session: string, over: { fp?: unknown; keyId?: unknown; kind?: string } = {}) => {
  f.db.exec("PRAGMA ignore_check_constraints=ON")
  try { f.db.query(INSERT).run(seq as never, session, ("fp" in over ? over.fp : fp(1)) as never, ("keyId" in over ? over.keyId : KEY_ID) as never, over.kind ?? "direct") }
  finally { f.db.exec("PRAGMA ignore_check_constraints=OFF") }
}
/** `count` valid direct author marks of `session` at consecutive seqs from `from`, written in one transaction. */
const bulk = (f: World, session: string, from: number, count: number, fingerprint: Uint8Array = fp(1), keyId: Uint8Array = KEY_ID) => {
  const insert = f.db.query(INSERT)
  f.db.exec("BEGIN")
  try { for (let i = 0; i < count; i++) insert.run(from + i, session, fingerprint as never, keyId as never, "direct"); f.db.exec("COMMIT") }
  catch (error) { f.db.exec("ROLLBACK"); throw error }
}
/**
 * Makes the ledger's boundary `seq`, as a long-lived ledger with a gap in its AUTOINCREMENT sequence would have it: the counter is moved to `seq - 1`
 * and one real, unmarked record is then written by the Store, which takes `seq`. `hPre` of every later observation is at least `seq`.
 */
const setBoundary = (f: World, seq: number) => {
  expect(f.db.query("UPDATE sqlite_sequence SET seq=? WHERE name='ledger'").run(seq - 1).changes).toBe(1)
  f.store.record(actor("ses_filler"), undefined, { kind: "claim", statement: "filler" })
  expect(f.boundary()).toBe(seq)
}

/** The bridge's own probe over the same Store: the verdict the section 3 owner gives, which the Store probe must equal. */
const viaBridge = (f: World) => {
  const { source } = createRootsSourceBridge({ reader: () => undefined, projectID: "project", key: () => null, store: f.connection, contain: () => f.store.containUnclosedTransaction() })
  return (id: string, base: ReturnType<typeof baseline>, hPre: number): MarksProbe => source.decide(snapshot => snapshot.marksSince(id, base, hPre))
}
/** Both probes over one Store; equal verdicts are part of every case. */
const probes = (f: World) => {
  const store = marksSinceFromStore(f.connection), bridge = viaBridge(f)
  return (id: string, base: ReturnType<typeof baseline>, hPre: number): MarksProbe => {
    const verdict = store(id, base, hPre)
    expect(bridge(id, base, hPre), "the roots bridge's verdict over the same Store").toBe(verdict)
    return verdict
  }
}

test("the verdict has no row-count cutoff: matching marks are clear and a contrary mark is contrary however many marks the range holds, at either end", () => {
  const f = openWorld()
  try {
    const verdict = probes(f)
    bulk(f, "ses_a", 1, 100_000)
    expect(verdict("ses_a", baseline(0), 500_000)).toBe("clear") // 100,000 rows: the largest range the former cutoff still answered
    mark(f, 100_001, "ses_a")
    expect(verdict("ses_a", baseline(0), 500_000)).toBe("clear") // 100,001 rows: the former cutoff answered `unknown`
    mark(f, 100_002, "ses_a", fp(9))
    expect(verdict("ses_a", baseline(0), 500_000)).toBe("contrary") // the contrary mark is the last of 100,002
    // The same range with the contrary mark first, and with a window that excludes it (hw is exclusive) or that ends before it (hPre is inclusive).
    mark(f, 200_000, "ses_b", fp(9)); bulk(f, "ses_b", 200_001, 100_001)
    expect(verdict("ses_b", baseline(199_999), 500_000)).toBe("contrary")
    expect(verdict("ses_b", baseline(200_000), 500_000)).toBe("clear")
    expect(verdict("ses_b", baseline(199_999), 199_999)).toBe("clear")
    // A malformed qualifying mark among 100,001 is still `unknown`, not hidden by their number.
    raw(f, 400_000, "ses_c", { fp: new Uint8Array(5) }); bulk(f, "ses_c", 400_001, 100_001)
    expect(verdict("ses_c", baseline(399_999), 600_000)).toBe("unknown")
    expect(verdict("ses_c", baseline(400_000), 600_000)).toBe("clear")
  } finally { f.close() }
}, 120_000)

test("every qualifying mark of the Session is validated before any comparison, whatever its key; only the baseline's key is compared", () => {
  const f = openWorld()
  try {
    const verdict = probes(f)
    let seq = 0
    const next = () => ++seq
    const fresh = (name: string) => `ses_${name}`
    // Valid marks: another key is incomparable, never different; the baseline's key decides by fingerprint.
    mark(f, next(), fresh("other_valid"), fp(9), OTHER_KEY_ID)
    expect(verdict(fresh("other_valid"), baseline(0), 1000)).toBe("clear")
    mark(f, next(), fresh("same_equal"), fp(1))
    expect(verdict(fresh("same_equal"), baseline(0), 1000)).toBe("clear")
    mark(f, next(), fresh("same_different"), fp(9))
    expect(verdict(fresh("same_different"), baseline(0), 1000)).toBe("contrary")
    mark(f, next(), fresh("mixed"), fp(9), OTHER_KEY_ID); mark(f, next(), fresh("mixed"), fp(9))
    expect(verdict(fresh("mixed"), baseline(0), 1000)).toBe("contrary")

    // A malformed qualifying mark under ANOTHER key is still a malformed qualifying mark: the stored order cannot be trusted.
    const malformed: Array<[string, { fp?: unknown; keyId?: unknown }]> = [
      ["fp_short", { fp: new Uint8Array(5), keyId: OTHER_KEY_ID }],
      ["fp_text", { fp: "not-bytes", keyId: OTHER_KEY_ID }],
      ["key_short", { fp: fp(9), keyId: new Uint8Array(3) }],
    ]
    for (const [name, over] of malformed) {
      raw(f, next(), fresh(`other_${name}`), over)
      expect(verdict(fresh(`other_${name}`), baseline(0), 1000), `other key, ${name}`).toBe("unknown")
      // Beside a valid contrary mark and beside a valid matching one: still unknown, never guessed from the valid one.
      raw(f, next(), fresh(`other_${name}_contrary`), over); mark(f, next(), fresh(`other_${name}_contrary`), fp(9))
      expect(verdict(fresh(`other_${name}_contrary`), baseline(0), 1000), `other key, ${name}, beside a contrary mark`).toBe("unknown")
      raw(f, next(), fresh(`other_${name}_clear`), over); mark(f, next(), fresh(`other_${name}_clear`), fp(1))
      expect(verdict(fresh(`other_${name}_clear`), baseline(0), 1000), `other key, ${name}, beside a matching mark`).toBe("unknown")
      // The same shape under the baseline's own key.
      raw(f, next(), fresh(`same_${name}`), { ...over, keyId: "keyId" in over && (over.keyId as Uint8Array).length === 3 ? over.keyId : KEY_ID })
      expect(verdict(fresh(`same_${name}`), baseline(0), 1000), `baseline key, ${name}`).toBe("unknown")
    }
    raw(f, 8.5, fresh("fraction"), { keyId: OTHER_KEY_ID }) // a seq that is not an integer
    expect(verdict(fresh("fraction"), baseline(8), 9)).toBe("unknown")

    // What is not a qualifying mark is not read as one, malformed or not: another Session's, a copied author mark, another role.
    raw(f, next(), fresh("elsewhere_noise"), { fp: new Uint8Array(5), keyId: OTHER_KEY_ID })
    raw(f, next(), fresh("copied"), { fp: new Uint8Array(5), keyId: OTHER_KEY_ID, kind: "copied" })
    f.db.exec("PRAGMA ignore_check_constraints=ON")
    try { f.db.query("INSERT INTO session_lifetime_mark(subject,subject_id,role,session_id,fp,key_id,kind,basis,ledger_hw) VALUES('ledger',?,'selection',?,?,?,'copied',NULL,NULL)").run(next(), fresh("copied"), new Uint8Array(5) as never, OTHER_KEY_ID as never) }
    finally { f.db.exec("PRAGMA ignore_check_constraints=OFF") }
    mark(f, next(), fresh("copied"), fp(1))
    expect(verdict(fresh("copied"), baseline(0), 1000)).toBe("clear")
    expect(verdict(fresh("elsewhere"), baseline(0), 1000)).toBe("clear")
  } finally { f.close() }
})

test("the range is half open: (hw, hPre]. A mark at hw or after hPre is outside, malformed or not; a mark at hw + 1 or at hPre is inside", () => {
  const f = openWorld()
  try {
    const verdict = probes(f)
    // A ledger seq belongs to one record of one Session, so every case has its own block of seqs: the range is (off + 10, off + 20].
    let off = 1000
    const block = () => (off += 1000)
    // [id part, label, seq relative to the block, verdict if the mark is a different fingerprint, verdict if it is malformed]
    const edges: Array<[string, string, number, MarksProbe, MarksProbe]> = [
      ["hw", "at hw", 10, "clear", "clear"], ["hw1", "at hw + 1", 11, "contrary", "unknown"], ["pre", "at hPre", 20, "contrary", "unknown"], ["after", "after hPre", 21, "clear", "clear"],
    ]
    for (const [part, name, at, contrary, broken] of edges) {
      let o = block()
      mark(f, o + at, `ses_contrary_${part}`, fp(9))
      expect(verdict(`ses_contrary_${part}`, baseline(o + 10), o + 20), `different fingerprint ${name}`).toBe(contrary)
      o = block()
      raw(f, o + at, `ses_broken_${part}`, { fp: new Uint8Array(5), keyId: OTHER_KEY_ID })
      expect(verdict(`ses_broken_${part}`, baseline(o + 10), o + 20), `malformed ${name}`).toBe(broken)
      o = block()
      mark(f, o + at, `ses_equal_${part}`, fp(1))
      expect(verdict(`ses_equal_${part}`, baseline(o + 10), o + 20), `the baseline's own fingerprint ${name}`).toBe("clear")
    }
    // An empty range and an inverted one hold nothing, even with a contrary mark at their edge.
    const o = block()
    mark(f, o + 22, "ses_empty", fp(9))
    expect(verdict("ses_empty", baseline(o + 22), o + 22)).toBe("clear")
    expect(verdict("ses_empty", baseline(o + 25), o + 20)).toBe("clear")
    expect(verdict("ses_empty", baseline(o + 21), o + 22)).toBe("contrary")
  } finally { f.close() }
})

test("two qualifying marks of one seq cannot be stored, and a read that nevertheless returns them is unknown whatever their keys", () => {
  const plain = openWorld()
  try {
    mark(plain, 5, "ses_a")
    // The table's PRIMARY KEY (subject, subject_id, role) refuses a second author mark of one ledger seq, under any key: the duplicate rule of
    // `directHistory` is unreachable from stored rows and is exercised below at the adapter, where a read can still be made to return one.
    expect(() => mark(plain, 5, "ses_a", fp(2), OTHER_KEY_ID)).toThrow()
  } finally { plain.close() }
  // A connection that returns the first stored row of the marks read of `ses_dup` twice, the second time as `mutate` makes it. The marks read is the one
  // statement bound to (Session, hw, hPre); every other statement, and every other Session, is returned exactly as stored.
  const duplicating = (mutate: (row: Record<string, unknown>) => Record<string, unknown>) => (real: RetirableSQL): RetirableSQL => ({
    get inTransaction() { return real.inTransaction }, exec: sql => real.exec(sql), retire: () => real.retire(),
    prepare: sql => {
      const prepared = real.prepare(sql)
      return { ...prepared, all: (...params: unknown[]) => {
        const rows = prepared.all(...(params as never[])) as Record<string, unknown>[]
        return params.length === 3 && params[0] === "ses_dup" && typeof params[1] === "number" && rows.length > 0 ? [...rows, mutate(rows[0]!)] : rows
      } }
    },
  })
  const otherKey = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).map(([name, value]) => [name, value instanceof Uint8Array && value.length === 8 ? OTHER_KEY_ID : value]))
  for (const [name, mutate] of [["the same mark twice", (row: Record<string, unknown>) => ({ ...row })], ["the same seq under another key", otherKey]] as const) {
    const f = openWorld({ adapter: duplicating(mutate) })
    try {
      mark(f, 5, "ses_dup"); mark(f, 6, "ses_dup", fp(9)) // a valid contrary mark beside the duplicate: still unknown
      expect(marksSinceFromStore(f.connection)("ses_dup", baseline(0), 100), name).toBe("unknown")
      // The wrapper repeats nothing for any other Session, so the verdict above is the duplicate's and not the wrapper's.
      mark(f, 7, "ses_ok", fp(9)); mark(f, 8, "ses_ok_clear")
      expect(marksSinceFromStore(f.connection)("ses_ok", baseline(0), 100), `${name}: another Session`).toBe("contrary")
      expect(marksSinceFromStore(f.connection)("ses_ok_clear", baseline(0), 100), `${name}: another Session, matching`).toBe("clear")
    } finally { f.close() }
  }
})

test("one read of the authorized Session's own marks in the range: no other Session, role, table or row count is consulted, and nothing is written", () => {
  const f = openWorld()
  try {
    const verdict = probes(f)
    // Everything around the one mark of ses_a: another Session's contrary and malformed marks inside the range, and a later one of ses_a past hPre.
    mark(f, 3, "ses_a")
    mark(f, 4, "ses_other", fp(9)); raw(f, 5, "ses_other", { fp: new Uint8Array(5) }); mark(f, 50, "ses_a", fp(9))
    const before = f.db.query("SELECT subject,subject_id,role,session_id,hex(fp) AS fp,hex(key_id) AS key_id,kind,basis,ledger_hw FROM session_lifetime_mark ORDER BY subject_id").all()
    const { value, statements } = f.watch(() => marksSinceFromStore(f.connection)("ses_a", baseline(0), 10))
    expect(value).toBe("clear")
    expect(verdict("ses_a", baseline(0), 10)).toBe("clear")
    const reads = statements.filter(statement => /session_lifetime_mark/.test(statement.sql) && !/sqlite_schema/.test(statement.sql))
    expect(reads).toHaveLength(1) // ONE statement over the mark table
    expect(reads[0]!.sql).toMatch(/^\s*SELECT\b/i)
    expect(reads[0]!.sql).not.toMatch(/\bLIMIT\b/i)
    expect(statements.filter(statement => /\b(FROM|JOIN)\s+(ledger|plans|focus|session_fingerprint_key)\b|\bINSERT\b|\bUPDATE\b|\bDELETE\b/i.test(statement.sql))).toEqual([])
    expect(f.db.query("SELECT subject,subject_id,role,session_id,hex(fp) AS fp,hex(key_id) AS key_id,kind,basis,ledger_hw FROM session_lifetime_mark ORDER BY subject_id").all()).toEqual(before)
  } finally { f.close() }

  // The rows the statement actually RETURNS, not only the verdict: the direct author marks of this Session in the range, of any key, and nothing else.
  const returned: Record<string, unknown>[] = []
  const recording = (real: RetirableSQL): RetirableSQL => ({
    get inTransaction() { return real.inTransaction }, exec: sql => real.exec(sql), retire: () => real.retire(),
    prepare: sql => {
      const prepared = real.prepare(sql)
      return { ...prepared, all: (...params: unknown[]) => {
        const rows = prepared.all(...(params as never[])) as Record<string, unknown>[]
        if (params.length === 3 && typeof params[1] === "number") returned.push(...rows)
        return rows
      } }
    },
  })
  const g = openWorld({ adapter: recording })
  try {
    mark(g, 3, "ses_a"); mark(g, 4, "ses_a", fp(9), OTHER_KEY_ID) // in the range: read, whatever the key
    mark(g, 5, "ses_a", fp(9), KEY_ID, "copied") // a copied author mark: not a direct one
    g.db.query("INSERT INTO session_lifetime_mark(subject,subject_id,role,session_id,fp,key_id,kind,basis,ledger_hw) VALUES('ledger',6,'selection','ses_a',?,?,'copied',NULL,NULL)").run(fp(9) as never, KEY_ID as never)
    mark(g, 7, "ses_other", fp(9)) // another Session
    mark(g, 11, "ses_a", fp(9)) // after hPre
    mark(g, 1, "ses_a", fp(9)) // at hw
    expect(marksSinceFromStore(g.connection)("ses_a", baseline(1), 10)).toBe("clear")
    expect(returned.map(row => [row.sessionId, row.subjectId, row.role, row.kind]).sort((a, b) => (a[1] as number) - (b[1] as number)))
      .toEqual([["ses_a", 3, "author", "direct"], ["ses_a", 4, "author", "direct"]])
  } finally { g.close() }
})

test("a failed read, an absent or defective mark schema and an unusable input are unknown: never clear, never contrary, and never thrown", () => {
  // Fails only once the fixture is built (it inspects and installs the schema through the same connection).
  const armed = { on: false }
  const failing = (when: (sql: string) => boolean) => (real: RetirableSQL): RetirableSQL => ({
    get inTransaction() { return real.inTransaction }, exec: sql => real.exec(sql), retire: () => real.retire(),
    prepare: sql => { if (armed.on && when(sql)) throw new Error("CANARY_do_not_report"); return real.prepare(sql) },
  })
  for (const [name, when] of [["the marks read", (sql: string) => /FROM session_lifetime_mark\b/.test(sql) && !/sqlite_schema/.test(sql)], ["the schema inspection", (sql: string) => /sqlite_schema/.test(sql)]] as const) {
    const f = openWorld({ adapter: failing(when) })
    try {
      mark(f, 3, "ses_a", fp(9))
      armed.on = true
      expect(marksSinceFromStore(f.connection)("ses_a", baseline(0), 10), `${name} fails`).toBe("unknown")
    } finally { armed.on = false; f.close() }
  }
  const absent = openWorld({ schema: false })
  try {
    const { value, statements } = absent.watch(() => marksSinceFromStore(absent.connection)("ses_a", baseline(0), 10))
    expect(value).toBe("unknown") // no mark table is not "no mark": the probe is only asked for a known baseline, which needs the tables
    expect(statements.filter(statement => /FROM session_lifetime_mark\b/.test(statement.sql) && !/sqlite_schema/.test(statement.sql))).toEqual([])
  } finally { absent.close() }
  const defective = openWorld()
  try {
    mark(defective, 3, "ses_a", fp(9))
    defective.db.exec("DROP TRIGGER session_lifetime_mark_focus_insert") // a missing trigger: nothing may rely on marks in this Store
    const { value, statements } = defective.watch(() => marksSinceFromStore(defective.connection)("ses_a", baseline(0), 10))
    expect(value).toBe("unknown")
    expect(statements.filter(statement => /FROM session_lifetime_mark\b/.test(statement.sql) && !/sqlite_schema/.test(statement.sql))).toEqual([])
  } finally { defective.close() }
  const f = openWorld()
  try {
    const verdict = probes(f)
    mark(f, 3, "ses_a", fp(9))
    expect(verdict("not a valid id", baseline(0), 10)).toBe("unknown")
    expect(verdict("ses_a", baseline(0, fp(1), new Uint8Array(3)), 10)).toBe("unknown")
  } finally { f.close() }
})

// ---- the isolated callers: the Reporter controls (src/session-reference-controls.ts) and the O3 witness access (src/session-witness-access.ts) ----

const T = "ses_t"
const claim = { kind: "claim", statement: "a report" } as const
const reportOf = (f: World, session: string, who: ReturnType<typeof lifetime>) => {
  const action = f.store.create("Plan Action", "goal", actor("ses_creator"))
  return f.store.record(actor(session), { action_id: action.id }, claim, { author: authorOf(who), provenance: "explicit" })
}
const decideOne = (f: World, created: number, cur: ReturnType<typeof lifetime>, record: { id: string }) =>
  createReporterControls({ db: f.connection, store: f.store, registry: f.registry })
    .decide({ candidates: [{ read: f.read(T, created, cur), seq: f.seqOf(record.id), eligible: true }], hPost: f.boundary() })[0]!

test("controls.decide: its continuity verdict is the one owned probe, so 100,001 matching or contrary marks after the baseline are judged, not cut off", () => {
  for (const contrary of [false, true]) {
    const f = openWorld()
    try {
      const A = lifetime(T, "slug-a", 100), B = lifetime(T, "slug-b", 200)
      const r = reportOf(f, T, A)
      f.issue(T, 100, A) // generation 0, its continuity baseline at the boundary now
      const first = f.boundary() + 1
      setBoundary(f, first + 100_100)
      bulk(f, T, first, 100_001, A.fp, A.keyId)
      if (contrary) mark(f, first + 100_001, T, B.fp, B.keyId)
      const before = f.registry.size()
      // The reporter's own direct-marks read keeps its own bound (REFERENCE_READ_LIMITS.marks), which is unrelated and unchanged: with that many marks
      // the control is withheld there. What changed is how far the decision got, and what the registry did, on the way.
      expect(decideOne(f, 100, A, r)).toEqual({ kind: "withheld", reason: "marks-unavailable" })
      // Matching marks: the same lifetime (T2), no new generation. A contrary mark after the baseline: another lifetime wrote (T4), a new generation.
      expect(f.registry.size()).toEqual({ ids: before.ids, generations: before.generations + (contrary ? 1 : 0) })
    } finally { f.close() }
  }
}, 120_000)

test("controls.decide: a malformed mark of another key in the range makes the continuity unknown (T3), where it used to be filtered out and the lifetime read as unchanged", () => {
  const f = openWorld()
  try {
    const A = lifetime(T, "slug-a", 100)
    const r = reportOf(f, T, A)
    f.issue(T, 100, A)
    const at = f.boundary() + 5
    setBoundary(f, at + 5)
    raw(f, at, T, { fp: new Uint8Array(5), keyId: OTHER_KEY_ID })
    const before = f.registry.size()
    expect(decideOne(f, 100, A, r)).toEqual({ kind: "withheld", reason: "issue-not-T1-T2-T4" })
    expect(f.registry.size()).toEqual(before)
  } finally { f.close() }
})

test("witness access: the family link of a child is judged by the owned probe: a contrary mark after its baseline supersedes it, and 100,001 marks are not a cutoff", () => {
  const S = "ses_s", C = "ses_child"
  const witnessed = { kind: "claim", statement: "WITNESSED" } as const
  const family = (f: World, created: number, cur: ReturnType<typeof lifetime>): WitnessFamilyReads => ({ children: [f.read(C, created, cur)], hPost: f.boundary() })
  const setup = (f: World) => {
    const ls = lifetime(S, "slug", 99), lc = lifetime(C, "slug-a", 101)
    const issued = f.issue(S, 99, ls)
    f.witness.bound(S, () => f.store.record(actor(S), undefined, witnessed, { author: authorOf(ls), provenance: "explicit" }), f.bindingOf(S, issued))
    const child = f.issue(C, 101, lc)
    f.witness.bound(C, () => f.store.record(actor(C), undefined, witnessed, { author: authorOf(lc), provenance: "explicit" }), f.bindingOf(C, child))
    return { ls, lc, own: f.handleOf(issued), childHandle: f.handleOf(child) }
  }
  const links = (f: World, own: string, input: WitnessFamilyReads) => {
    const answer = createWitnessAccess({ db: f.connection, store: f.store, registry: f.registry, witness: f.witness, tracking: () => true }).page({ entry: "first", handle: own, family: input })
    if (answer.status !== "page") throw new Error("not a page: " + answer.status)
    return answer.body.children.map(link => f.registry.resolve(link.handle))
  }
  // Control: nothing after the baseline but the child's own matching write: the child's link is its current generation 0.
  const clear = openWorld()
  try {
    const { lc, own } = setup(clear)
    expect(links(clear, own, family(clear, 101, lc))).toMatchObject([{ id: C, g: 0, state: "current" }])
  } finally { clear.close() }
  // One mark of another lifetime after the baseline: the registry issues a new generation that no witnessed row is bound to, so no link leads anywhere.
  const contrary = openWorld()
  try {
    const { lc, own } = setup(contrary)
    const before = contrary.registry.size()
    contrary.store.record(actor(C), undefined, witnessed, { author: authorOf(lifetime(C, "slug-b", 202)), provenance: "explicit" })
    expect(links(contrary, own, family(contrary, 101, lc))).toEqual([])
    expect(contrary.registry.size()).toEqual({ ids: before.ids, generations: before.generations + 1 })
  } finally { contrary.close() }
  // 100,001 marks after the baseline, the last one contrary: still a new generation (the answer saw the contrary mark). The viewed child's own direct marks
  // then exceed the reader's separate bound, so no link is offered, which is that bound's rule and not the probe's.
  const long = openWorld()
  try {
    const { lc, own } = setup(long)
    const before = long.registry.size()
    const first = long.boundary() + 1
    setBoundary(long, first + 100_100)
    bulk(long, C, first, 100_001, lc.fp, lc.keyId)
    mark(long, first + 100_001, C, lifetime(C, "slug-b", 202).fp, lifetime(C, "slug-b", 202).keyId)
    expect(links(long, own, family(long, 101, lc))).toEqual([])
    expect(long.registry.size()).toEqual({ ids: before.ids, generations: before.generations + 1 })
  } finally { long.close() }
}, 120_000)
