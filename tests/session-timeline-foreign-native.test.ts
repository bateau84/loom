import { afterEach, describe, expect, test } from "bun:test"
import { SESSION_MARK_DEFINITIONS } from "../src/session-lifetime-marks.js"
import { TIMELINE_FAILED_MESSAGE, type TimelineHandover } from "../src/session-timeline-owner.js"
import { hookedAdapter, type Hooked } from "./helpers/owner-read-faults.js"
import { X, World, ms } from "./helpers/timeline-owner-world.js"

// The retained Timeline OWNER for a Session that this owner may not read (ARD-022 decision 5; ARS-023 B2 amendment L0 and L0′; ARS-024 amendment, V44-V49;
// ARS-025 "Routes with a fresh admission read", step 4c). Over the same disposable world as `session-timeline-owner-native.test.ts`: the real Store with its
// marks, registry, roots-source bridge, native family inventory and retained projection; only the host is scripted. The composition's `foreign` seam is
// supplied by the world (`elsewhere` ids). Nothing here touches a native or live database, key or route.

const worlds: World[] = []
const open = (options: ConstructorParameters<typeof World>[0] = {}) => { const w = new World(options); worlds.push(w); return w }
afterEach(() => { for (const w of worlds.splice(0)) w.close() })

/** A world whose Store connection records every statement it is asked to run. */
function traced(options: ConstructorParameters<typeof World>[0] = {}) {
  let h!: Hooked
  const w = new World({ ...options, adapter: raw => { h = hookedAdapter(raw); return h.shared } }); worlds.push(w)
  return { w, h }
}

const HISTORY_UNAVAILABLE = '{"status":"history-unavailable","reason":"not-verified-here"}'
const wire = (answer: TimelineHandover) => JSON.stringify(answer)
/** What the owner hands `send` for a `journal-rule`, with the refusal evidence of a record that was read and refused (ARS-025 12.5). */
const rule = (created: number | null = null) =>
  ({ status: "journal-rule", refused: created === null ? null : { created, parentID: null, fork: false } }) as const

/** X with one dispatched call (bound to a child) and plenty of rows: a Session with real history in this owner's Store. */
function history(w: World) {
  w.session("ses_a", X, ms(10.5), "Run tests")
  w.call(10, "one", "ses_a")
  for (let i = 0; i < 55; i++) w.claim(100 + i, `Claim ${i}`)
}
/** X is listed from another directory: the path check refuses it, and the composition says it is `eligible-elsewhere`. */
const away = (w: World, id = X) => { w.hidden.add(id); w.elsewhere.add(id) }
const home = (w: World, id = X) => { w.hidden.delete(id); w.elsewhere.delete(id) }
/** A new lifetime of `id` under the same ID: the next read of it is T4. */
const replaceRow = (w: World, id: string) => { const row = w.rows.get(id)!; row.created += 1; row.slug += "-b" }

// Every statement a request for an unreadable X may run: the registry's inputs (the ledger boundary, the mark-schema state, the intervening-mark probe) and
// the owned read's own savepoints. Anything else reads a record of X.
const BOUNDARY = "SELECT seq FROM sqlite_sequence WHERE name = 'ledger'"
const ALLOWED: ReadonlyArray<(sql: string) => boolean> = [
  sql => /^SAVEPOINT loom_owner_txn_\d+$/.test(sql) || /^RELEASE loom_owner_txn_\d+$/.test(sql),
  sql => sql === BOUNDARY,
  sql => /^SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE /.test(sql),
  sql => /^SELECT subject, subject_id AS subjectId, role, session_id AS sessionId, kind, fp, key_id AS keyId FROM session_lifetime_mark WHERE subject = 'ledger' AND role = 'author'/.test(sql),
]
const stray = (trace: readonly string[]) => trace.filter(sql => !ALLOWED.some(allowed => allowed(sql)))

describe("L0′ (ARS-023 B2 amendment): the candidates are selected in the issuance at L0's boundary, or the answer is the transient failure with nothing issued", () => {
  test("the selection runs inside the issuance, at the boundary L0 read, though a writer committed in between; the page is the same page", async () => {
    const w = open(); history(w)
    const hx = w.issue(X)
    w.hooks.get = () => { w.hooks.get = undefined; w.writeClaimElsewhere(50, "Committed after L0") }
    const body = await w.page(hx)
    expect(w.order.filter(step => step === "L0" || step === "L0'")).toEqual(["L0", "L0'"])
    expect(w.selections).toHaveLength(1)
    // L0's own boundary reached the projection (L_f) and L0′: the issuance's hPost is later (the writer committed), the selection's is not.
    expect(w.selections[0]!.boundary).toBe(w.seen[0]!.boundary)
    const boundaryNow = (w.db.query("SELECT seq FROM sqlite_sequence WHERE name='ledger'").get() as { seq: number }).seq
    expect(w.selections[0]!.boundary).toBeLessThan(boundaryNow)
    expect(JSON.stringify(body)).not.toContain("Committed after L0")
    expect(w.calls.batches).toEqual([1])
  })

  test("L0 observed the mark-schema state and L0′ requires the same one: the projection is asked with it", async () => {
    const w = open(); history(w)
    await w.page(w.issue(X))
    expect(w.selections).toEqual([{ boundary: w.seen[0]!.boundary, schema: "intact" }])
  })

  test("a mark schema that differs from L0's at the selection is the transient failure: nothing is issued or asked, the registry is unchanged, one fixed report", async () => {
    const w = open(); history(w)
    const hx = w.issue(X)
    const first = await w.page(hx)
    expect(first.continuation).not.toBeNull()
    const before = w.registry.size()
    w.calls.issued.length = 0; w.calls.batches.length = 0; w.calls.releases = 0
    // The schema changes between L0 and the issuance (another process removed a trigger): defective, not intact.
    w.hooks.get = () => { w.hooks.get = undefined; w.raw.exec(`DROP TRIGGER ${SESSION_MARK_TRIGGER}`) }
    expect(await w.ask(hx), "first page: the journal rule, as a failed L0 gives").toEqual(rule())
    expect(w.calls.issued, "nothing issued").toEqual([])
    expect(w.calls.batches, "no host batch").toEqual([])
    expect(w.calls.releases, "no page released").toBe(0)
    expect(w.registry.size()).toEqual(before)
    expect(w.reported).toEqual([TIMELINE_FAILED_MESSAGE])
    expect(JSON.stringify(w.reported)).not.toMatch(/secret|ses_|slug/)
  })

  test("a failed selection on a later page is Interrupted, and the continuation is not consumed", async () => {
    const w = open(); history(w)
    const hx = w.issue(X)
    const first = await w.page(hx)
    w.calls.issued.length = 0
    w.hooks.l0 = () => { w.hooks.l0 = undefined; throw new Error("SECRET selection failure /home/secret ses_leak") }
    expect(await w.ask(hx, first.continuation)).toEqual({ status: "interrupted" })
    expect(w.calls.issued).toEqual([])
    expect(w.reported).toEqual([TIMELINE_FAILED_MESSAGE])
    expect(JSON.stringify(w.reported)).not.toMatch(/SECRET|secret|ses_/)
    expect((await w.page(hx, first.continuation)).occurrences.length).toBeGreaterThan(0)
  })

  test("a chain that asks for no recipients selects nothing, and neither reads the schema: tracking off, capability off", async () => {
    for (const setup of [(w: World) => { w.keyOn = false }, (w: World) => { w.recipientsOn = false }]) {
      const w = open(); history(w); setup(w)
      await w.page(w.issue(X))
      expect(w.order.filter(step => step === "L0" || step === "L0'")).toEqual([])
      expect(w.selections).toEqual([])
    }
  })
})

/** The name of a private mark trigger of the Store: dropping one makes the schema defective. */
const SESSION_MARK_TRIGGER = SESSION_MARK_DEFINITIONS.find(definition => definition.type === "trigger")!.name

describe("no statement reads X's records for a Session this owner may not read (ARD-022 proof 3), tracking on and recipients wanted", () => {
  test("an eligible-elsewhere X: L0 reads b and the schema, the issuance runs, and nothing else reads the Store; no family, candidate, projection or host read", async () => {
    const { w, h } = traced({ foreign: true }); history(w); away(w)
    const hx = w.issueElsewhere(X)
    h.trace.length = 0
    const answer = await w.ask(hx)
    expect(wire(answer)).toBe(HISTORY_UNAVAILABLE)
    expect(stray(h.trace), "every statement is a registry input or the owned read's own").toEqual([])
    // The order of ARS-025 holds: L0 (b and the schema), hPre, X's native read, the snapshot; then the issuance.
    expect(w.order).toEqual(["L0", "get"])
    expect(w.calls.list, "no family read").toEqual([])
    expect(w.calls.batches, "no host batch").toEqual([])
    expect(w.calls.releases, "no projection call").toBe(0)
    expect(w.unread, "no unread projection call").toEqual([])
    expect(w.calls.issued, "no readable-here issuance").toEqual([])
    expect(w.calls.scoped).toEqual([[`${X}:eligible-elsewhere`]])
    expect(w.reported).toEqual([])
  })

  test("the same request for a readable-here X does read X's rows: the spy is not vacuous", async () => {
    const { w, h } = traced({ foreign: true }); history(w)
    const hx = w.issue(X)
    h.trace.length = 0
    await w.page(hx)
    const read = stray(h.trace)
    expect(read.some(sql => /\bledger\b/.test(sql) && /\bFROM\b|\bJOIN\b/.test(sql))).toBe(true)
    expect(w.order).toEqual(["L0", "get", "list", "L0'", "batch"])
  })

  test("a Session the path check refuses and nothing admits (refused) is not read either, with or without the seam: the candidate selection no longer runs before X's admission", async () => {
    for (const foreign of [undefined, true] as const) {
      const { w, h } = traced(foreign ? { foreign } : {}); history(w)
      const hx = w.issue(X)
      w.hidden.add(X)
      h.trace.length = 0
      expect(await w.ask(hx), String(foreign)).toEqual(rule(w.rows.get(X)!.created))
      expect(stray(h.trace), String(foreign)).toEqual([])
      expect(w.order, String(foreign)).toEqual(["L0", "get"])
      expect(w.calls.issued, String(foreign)).toEqual([])
      expect(w.calls.scoped, String(foreign)).toEqual([])
    }
  })

  test("rows planted for X in this owner's Store are never released, on any outcome of the foreign path", async () => {
    const w = open({ foreign: true }); history(w); away(w)
    w.claim(5, "PLANTED-CANARY-fact")
    const answers: string[] = []
    answers.push(wire(await w.ask(w.issueElsewhere(X))))
    replaceRow(w, X)
    answers.push(wire(await w.ask(w.issueElsewhere(X))))
    answers.push(wire(await w.answer({ handle: w.issueElsewhere(X), instanceContinuation: true })))
    expect(JSON.stringify(answers)).not.toMatch(/PLANTED|Claim|tool-started|Run tests|ses_a/)
  })
})

describe("an eligible-elsewhere X whose generation was never local (ARS-025 step 4c)", () => {
  test("a first page is the closed history-unavailable body, byte for byte, and keeps no continuation or title", async () => {
    const w = open({ foreign: true }); history(w); away(w)
    const hx = w.issueElsewhere(X)
    expect(w.registry.resolve(hx)).toMatchObject({ local: false, state: "current" })
    const answer = await w.ask(hx)
    expect(wire(answer)).toBe(HISTORY_UNAVAILABLE)
    expect(Object.keys(answer)).toEqual(["status", "reason"])
    expect(w.verdicts).toEqual([X])
    expect(w.registry.resolve(hx)).toMatchObject({ local: false })
    // A repeat is the same answer, and it never made the generation local.
    expect(wire(await w.ask(hx))).toBe(HISTORY_UNAVAILABLE)
    expect(w.registry.resolve(hx)).toMatchObject({ local: false })
  })

  test("a handle superseded before the request is `changed` (V48's G1), never history-unavailable, and so is one this request superseded (T4)", async () => {
    const w = open({ foreign: true }); history(w); away(w)
    const h0 = w.issueElsewhere(X)
    replaceRow(w, X)
    const h1 = w.issueElsewhere(X) // T4: h0 is superseded
    expect(w.registry.resolve(h0)).toMatchObject({ local: false, state: "superseded" })
    expect(await w.ask(h0)).toEqual({ status: "changed" })
    expect(await w.ask(h1)).toMatchObject({ status: "history-unavailable" })
    // This request's own read replaces the lifetime: the request's handle is superseded by T4 in it.
    replaceRow(w, X)
    expect(w.registry.resolve(h1)).toMatchObject({ state: "current" })
    expect(await w.ask(h1)).toEqual({ status: "changed" })
    expect(wire(await w.ask(h1)), "and it stays superseded").toBe('{"status":"changed"}')
  })

  test("a continuation cannot be one of ours: an O3 continuation is unavailable, never O3, and an unknown one is unavailable before any read", async () => {
    const w = open({ foreign: true }); history(w); away(w)
    const hx = w.issueElsewhere(X)
    expect(await w.answer({ handle: hx, instanceContinuation: true })).toEqual({ status: "unavailable" })
    const gets = w.calls.get.length
    expect(await w.ask(hx, "0".repeat(64))).toEqual({ status: "unavailable" })
    expect(w.calls.get.length).toBe(gets)
  })

  test("T6 and T7 are unavailable (step 2), for a generation that is local and for one that never was, before the local decision", async () => {
    for (const local of [false, true]) {
      // T6: this request read X, and another answer with a LATER observation then replaced the lifetime, so this request's read is stale (T6).
      const w = open({ foreign: true }); history(w); away(w)
      const hx = local ? w.issue(X) : w.issueElsewhere(X)
      w.hooks.verdict = () => { w.hooks.verdict = undefined; replaceRow(w, X); w.issueElsewhere(X) }
      expect(await w.ask(hx), `T6, local ${local}`).toEqual({ status: "unavailable" })
      // T7: the native record is stale against the placement snapshot (the F2 lookup says mismatch).
      const v = open({ foreign: true }); history(v); away(v)
      const hv = local ? v.issue(X) : v.issueElsewhere(X)
      v.lookupAs.set(X, "mismatch")
      expect(await v.ask(hv), `T7, local ${local}`).toEqual({ status: "unavailable" })
    }
  })

  test("a failed issuance proves nothing about supersession: a never-local handle is unavailable, never the journal rule or O3; a local one keeps today's transient failure", async () => {
    for (const local of [false, true]) {
      const { w, h } = traced({ foreign: true }); history(w); away(w)
      const hx = local ? w.issue(X) : w.issueElsewhere(X)
      // The owned read of the issuance is the second one of the answer (L0's is the first): its savepoint cannot be opened.
      let opened = 0
      h.hooks.exec = sql => { if (/^SAVEPOINT loom_owner_txn_/.test(sql) && ++opened === 2) throw new Error("SECRET issuance failure /home/secret ses_leak") }
      const answer = await w.ask(hx)
      h.hooks.exec = undefined
      expect(answer, `local ${local}`).toEqual(local ? rule(w.rows.get(X)!.created) : { status: "unavailable" })
      expect(w.reported, `local ${local}`).toEqual([TIMELINE_FAILED_MESSAGE])
      // Nothing was issued by it: the generation is the one it was, and a later request decides normally.
      expect(w.registry.resolve(hx), `local ${local}`).toMatchObject({ local, state: "current", g: 0 })
      expect(wire(await w.ask(hx)), `local ${local}`).toBe(local ? wire(rule(w.rows.get(X)!.created)) : HISTORY_UNAVAILABLE)
    }
  })

  test("a seam that fails, or a placement that is unavailable, is a transient failure: no issuance, and one fixed report", async () => {
    const w = open({ foreign: true }); history(w); away(w)
    const hx = w.issueElsewhere(X)
    w.verdictThrows = true
    expect(await w.ask(hx)).toEqual(rule())
    expect(w.calls.scoped).toEqual([])
    expect(w.reported).toEqual([TIMELINE_FAILED_MESSAGE])
    expect(JSON.stringify(w.reported)).not.toMatch(/SECRET|secret|ses_/)
    w.verdictThrows = false
    w.reported.length = 0
    w.placementDown = true
    expect(await w.ask(hx)).toEqual(rule())
    expect(w.calls.scoped).toEqual([])
    w.placementDown = false
    expect(wire(await w.ask(hx))).toBe(HISTORY_UNAVAILABLE)
  })

  test("an X the seam refuses is today's refusal: the journal rule with its refusal evidence, and nothing is issued", async () => {
    const w = open({ foreign: true }); history(w)
    w.hidden.add(X)
    const hx = w.issue(X)
    expect(await w.ask(hx)).toEqual(rule(w.rows.get(X)!.created))
    expect(w.verdicts).toEqual([X])
    expect(w.calls.scoped).toEqual([])
  })

  test("without the seam the owner never asks for a verdict, takes no placement snapshot for a refused X and issues no scoped read", async () => {
    const w = open(); history(w)
    const hx = w.issue(X)
    w.hidden.add(X)
    const snapshots = w.calls.snapshots.length + w.calls.placementReads.length
    expect(await w.ask(hx)).toEqual(rule(w.rows.get(X)!.created))
    expect(w.calls.snapshots.length + w.calls.placementReads.length).toBe(snapshots)
    expect(w.calls.scoped).toEqual([])
    expect(w.verdicts).toEqual([])
  })
})

describe("an existing local reference keeps today's answers (V44-V47; ARD-022 proof 5)", () => {
  /** The answers of one world for the request shapes, after a first page whose continuation the chain keeps and an O3 continuation of the same handle. */
  async function answers(w: World, moveAway: () => void) {
    history(w)
    const hx = w.issue(X)
    const first = await w.page(hx)
    moveAway()
    return {
      hx,
      answers: {
        first: await w.ask(hx),
        retained: await w.ask(hx, first.continuation),
        o3: await w.answer({ handle: hx, instanceContinuation: true }),
        unknown: await w.ask(hx, "0".repeat(64)),
      },
    }
  }

  test("X moves away and nothing replaced it: every outcome equals the refused one without the seam (journal rule, a retained chain ends, an O3 continuation stays O3)", async () => {
    const refused = open(), seam = open({ foreign: true })
    const a = await answers(refused, () => refused.hidden.add(X))
    const b = await answers(seam, () => away(seam))
    expect(b.answers).toEqual(a.answers)
    const created = seam.rows.get(X)!.created
    expect(b.answers).toEqual({ first: rule(created), retained: rule(created), o3: rule(created), unknown: { status: "unavailable" } })
    // The scoped reads made no generation of their own: the local generation is still the current one and still local.
    expect(seam.registry.resolve(b.hx)).toMatchObject({ local: true, state: "current", g: 0 })
    expect(seam.calls.scoped.length).toBeGreaterThan(0)
  })

  test("X moves away, nothing replaced it and the placement source cannot be read for the extra classification: every outcome still equals the refused one without the seam, never an interruption", async () => {
    const refused = open(), seam = open({ foreign: true })
    const a = await answers(refused, () => refused.hidden.add(X))
    const b = await answers(seam, () => { away(seam); seam.placementDown = true })
    expect(b.answers).toEqual(a.answers)
    const created = seam.rows.get(X)!.created
    expect(b.answers).toEqual({ first: rule(created), retained: rule(created), o3: rule(created), unknown: { status: "unavailable" } })
    // A completed refusal is not a failure: nothing was reported, nothing was classified or issued, and the local generation is untouched.
    expect(seam.reported).toEqual([])
    expect(seam.calls.scoped).toEqual([])
    expect(seam.verdicts).toEqual([])
    expect(seam.registry.resolve(b.hx)).toMatchObject({ local: true, state: "current", g: 0 })
  })

  test("the same unavailable placement for a handle superseded before the request is the same completed refusal, and a handle that was never local keeps its transient failure", async () => {
    const w = open({ foreign: true }); history(w)
    const hx = w.issue(X)
    replaceRow(w, X) // a new lifetime under the same ID, then it moves away
    w.hidden.add(X); w.elsewhere.add(X); w.placementDown = true
    const created = w.rows.get(X)!.created
    expect(await w.ask(hx)).toEqual(rule(created))
    expect(w.reported).toEqual([])
    expect(w.calls.scoped).toEqual([])
    // Never local: the extra read is the only thing that can say, so its absence is the transient failure of today's seam (no evidence travels).
    const never = open({ foreign: true }); history(never); away(never)
    const hn = never.issueElsewhere(X)
    never.placementDown = true
    expect(await never.ask(hn)).toEqual(rule())
    expect(never.registry.resolve(hn)).toMatchObject({ local: false, state: "current", g: 0 })
  })

  test("the away read never lowers `local` and never changes the handle (V44-V46)", async () => {
    const w = open({ foreign: true }); history(w)
    const hx = w.issue(X)
    away(w)
    await w.ask(hx)
    expect(w.registry.resolve(hx)).toMatchObject({ local: true, state: "current", g: 0 })
    home(w)
    const body = await w.page(hx)
    expect(body.session.handle).toBe(hx)
  })

  test("X leaves and returns with no replacement: the answers equal those of a Session that never left (V47)", async () => {
    const w = open({ foreign: true }); history(w)
    const hx = w.issue(X)
    const before = await w.page(hx)
    away(w); await w.ask(hx); home(w)
    const after = await w.page(hx)
    expect(after.session).toEqual(before.session)
    expect(after.occurrences.map(o => o.occurrence)).toEqual(before.occurrences.map(o => o.occurrence))
    expect(after.continuation === null).toBe(before.continuation === null)
  })

  test("A to B to A (V48): the local G0 handle is today's journal rule, G1's is changed, and G2 (set by an away read) is not local and is unavailable-history", async () => {
    const w = open({ foreign: true }); history(w)
    const created = w.rows.get(X)!.created, slug = w.rows.get(X)!.slug
    const h0 = w.issue(X)
    away(w)
    replaceRow(w, X)
    const h1 = w.issueElsewhere(X) // T4: G1 is not local
    w.rows.get(X)!.created = created; w.rows.get(X)!.slug = slug
    const h2 = w.issueElsewhere(X) // T4 again: G2 is not local, whatever the fingerprints
    expect([h0, h1, h2].map(h => w.registry.resolve(h)?.local)).toEqual([true, false, false])
    expect([h0, h1, h2].map(h => w.registry.resolve(h)?.state)).toEqual(["superseded", "superseded", "current"])
    expect(await w.ask(h0), "G0, eligible-elsewhere: today's journal rule").toEqual(rule(created))
    expect(await w.ask(h1), "G1: changed, never history-unavailable").toEqual({ status: "changed" })
    expect(wire(await w.ask(h2)), "G2 was never local").toBe(HISTORY_UNAVAILABLE)
    // The same G0 and G1 handles when X is readable here again: both are a changed view.
    home(w)
    expect(await w.ask(h0)).toEqual({ status: "changed" })
    expect(await w.ask(h1)).toEqual({ status: "changed" })
    expect((await w.page(h2)).session.handle).toBe(h2)
  })
})

describe("the final decision reads the generation in its own synchronous turn (ARS-024 read point; V49)", () => {
  /** The request's own `registry.resolve` calls: the first is the route's lookup, the last is the final turn's. */
  function resolves(w: World, onFinal: () => void) {
    let calls = 0
    w.hooks.resolve = () => { calls++; if (calls === 2) { w.hooks.resolve = undefined; onFinal() } }
    return () => calls
  }

  test("a capture that sets `local` and completed before the final turn is observed: the journal rule, not history-unavailable", async () => {
    const w = open({ foreign: true }); history(w); away(w)
    const hx = w.issueElsewhere(X)
    resolves(w, () => { w.issue(X) }) // the capture's readable-here issuance, same lifetime: T2 or T3, local raised
    expect(await w.ask(hx)).toEqual(rule(w.rows.get(X)!.created))
    expect(w.registry.resolve(hx)).toMatchObject({ local: true, state: "current" })
  })

  test("a capture that completed before the final turn and superseded the generation (T4) is observed: changed", async () => {
    const w = open({ foreign: true }); history(w); away(w)
    const hx = w.issueElsewhere(X)
    resolves(w, () => { replaceRow(w, X); w.issue(X) })
    expect(await w.ask(hx)).toEqual({ status: "changed" })
    expect(w.registry.resolve(hx)).toMatchObject({ local: false, state: "superseded" })
  })

  test("a capture that completes after the turn changes only later requests", async () => {
    const w = open({ foreign: true }); history(w); away(w)
    const hx = w.issueElsewhere(X)
    const sent: TimelineHandover[] = []
    await w.owner.page({ handle: hx }, answer => { sent.push(answer); w.issue(X) }) // in the turn of `send`, after the decision
    expect(sent.map(wire)).toEqual([HISTORY_UNAVAILABLE])
    expect(wire(await w.ask(hx))).not.toBe(HISTORY_UNAVAILABLE)
    expect(await w.ask(hx)).toEqual(rule(w.rows.get(X)!.created))
  })

  test("a capture during the asynchronous reads, before the issuance, is observed the same way; the read point is never an earlier value", async () => {
    const w = open({ foreign: true }); history(w); away(w)
    const hx = w.issueElsewhere(X)
    w.hooks.get = () => { w.hooks.get = undefined; w.issue(X) }
    expect(await w.ask(hx)).toEqual(rule(w.rows.get(X)!.created))
  })

  test("the decision is made once and nothing awaits after the issuance: send is called exactly once", async () => {
    const w = open({ foreign: true }); history(w); away(w)
    const hx = w.issueElsewhere(X)
    let sent = 0, openAtSend: boolean | undefined
    await w.owner.page({ handle: hx }, () => { sent++; openAtSend = w.raw.inTransaction })
    expect([sent, openAtSend]).toEqual([1, false])
  })
})

describe("an owner built without the seam", () => {
  test("a readable-here request never issues a scoped read, and its handover has no history-unavailable member", async () => {
    const w = open(); history(w)
    await w.page(w.issue(X))
    expect(w.calls.scoped).toEqual([])
    expect(w.calls.issued.length).toBeGreaterThan(0)
  })
})
