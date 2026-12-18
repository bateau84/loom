import { afterEach, describe, expect, test } from "bun:test"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import type { TimelinePage } from "../src/session-timeline-owner.js"
import { TIMELINE_CONTRACT_MESSAGE, TIMELINE_FAILED_MESSAGE } from "../src/session-timeline-owner.js"
import { KEY_ID, X, World, ms, pad } from "./helpers/timeline-owner-world.js"

// The retained parent Timeline OWNER (`src/session-timeline-owner.ts`) over the real Store with its real marks, the real registry, the real roots-source
// bridge (a real Store read snapshot for `decide`), the real native family inventory, the real entry codec and the real retained projection. Only the host is
// scripted: the native list/get and path check, the shared reader's placement snapshots and recipient batches, and the clock. The owner is never wired to a
// route, a listener or the plugin. Eligibility is never an input: every case reads it from the Store and its marks.

const worlds: World[] = []
const open = () => { const w = new World(); worlds.push(w); return w }
afterEach(() => { for (const w of worlds.splice(0)) w.close() })

const HEX64 = /^[0-9a-f]{64}$/
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex")
const kinds = (body: TimelinePage) => body.occurrences.map(o => o.occurrence === "note" ? `note:${o.child.title}` : (o.fact as { kind: string }).kind)
const starts = (body: TimelinePage) => body.occurrences.flatMap(o => o.occurrence === "fact" && (o.fact as { kind: string }).kind === "tool-started" ? [o] : [])
const dispatchOf = (body: TimelinePage, index = 0) =>
  (starts(body)[index]!.fact as unknown as { dispatch: { outcome: unknown; reported_recipient: { handle: string; title: string | null } | null } }).dispatch
const notes = (body: TimelinePage) => body.occurrences.flatMap(o => o.occurrence === "note" ? [o] : [])
/** A page with the continuation key replaced: two answers to one question differ only by the random key of their continuations. */
const bare = (body: TimelinePage) => ({ ...body, continuation: body.continuation === null ? null : "c" })
const idOf = (w: World, handle: string) => w.registry.resolve(handle)?.id

/** X with: a bound call (child a), an unbound child (b) with a note and an empty one (c). Every fact carries X's own mark. */
function normal(w: World) {
  w.session("ses_a", X, ms(10.5), "Run tests"); w.session("ses_b", X, ms(20), "Lint"); w.session("ses_c", X, ms(30), null)
  w.claim(5, "Cache fixed")
  w.call(10, "one", "ses_a")
  return w.issue(X)
}

describe("one normal answer (ARS-025 section 3)", () => {
  test("a bound recipient, notes for the other children, exact closed key sets and every handle issued by this answer", async () => {
    const w = open(), hx = normal(w)
    const answer = await w.ask(hx)
    expect(answer.status).toBe("page")
    const body = (answer as { body: TimelinePage }).body
    expect(Object.keys(body)).toEqual(["session", "scope", "tracking", "family", "occurrences", "continuation"])
    expect(body).toMatchObject({ session: { handle: hx, title: "Fix cache expiry" }, scope: "retained", tracking: true, family: "links", continuation: null })
    expect(kinds(body)).toEqual(["claim", "tool-started", "tool-finished", "note:Lint", "note:null"])
    // The start is bound to child a, with the child's own handle and the title of the row of F that admitted it; a's note is suppressed (B7).
    const recipient = dispatchOf(body).reported_recipient!
    expect(Object.keys(recipient)).toEqual(["handle", "title"])
    expect(recipient.title).toBe("Run tests")
    expect(idOf(w, recipient.handle)).toBe("ses_a")
    expect(dispatchOf(body).outcome).toBe("completed")
    expect(body.occurrences.map(o => o.attribution)).toEqual(["best-effort", "best-effort", "best-effort", null, null])
    for (const note of notes(body)) { expect(Object.keys(note)).toEqual(["occurrence", "dated", "tied", "attribution", "created_at", "child"]); expect(HEX64.test(note.child.handle)).toBe(true) }
    expect(notes(body).map(n => idOf(w, n.child.handle))).toEqual(["ses_b", "ses_c"])
    expect(w.reported).toEqual([])
  })

  test("X and every child are admitted in ONE issuance, and the projection is handed that issuance's own references and evidence (ARS-023 D27 R7)", async () => {
    const w = open(), hx = normal(w)
    w.calls.issued.length = 0
    const body = await w.page(hx)
    // One issuance for the whole answer: the caller first, then F in native order.
    expect(w.calls.issued).toEqual([[X, "ses_a", "ses_b", "ses_c"]])
    // One native admission read of X, ONE unpaged family read, one placement snapshot for X and one for F (<= 50 ids).
    expect(w.calls.get.slice(-1)).toEqual([X])
    expect(w.calls.list).toEqual([X])
    expect(w.calls.snapshots.slice(-2)).toEqual([[X], ["ses_a", "ses_b", "ses_c"]])
    const input = w.seen.at(-1)!
    expect(input.reads.owner).toEqual({ status: "admitted", lifetime: hx })
    // The viewed Session's subject and every child's are exactly what the registry resolves for the handle that issuance returned, with that read's fingerprint.
    const members = input.reads.family.status === "ok" ? input.reads.family.members : []
    expect(members.map(m => m.child)).toEqual(["ses_a", "ses_b", "ses_c"])
    for (const member of members) {
      const subject = input.child(member.child)!
      expect(subject.reference).toEqual(w.registry.resolve(member.handle!)!)
      expect(subject.reference.generations[subject.reference.g]!.handle).toBe(member.handle!)
      expect(member.lifetime).toBe(member.handle!)
      expect(hex(subject.cur!.fp)).toBe(hex(w.ev(member.child).fp))
      expect(hex(subject.cur!.keyId)).toBe(hex(KEY_ID))
    }
    expect(input.subject!.reference).toEqual(w.registry.resolve(hx)!)
    expect(hex(input.subject!.cur!.fp)).toBe(hex(w.ev(X).fp))
    expect(input.child("ses_unknown")).toBeUndefined()
    expect(body.family).toBe("links")
  })

  test("nothing private is in the answer: no native ID, directory, slug, fingerprint, key, ledger position, digest or count", async () => {
    const w = open(), hx = normal(w)
    const wire = JSON.stringify(await w.page(hx))
    for (const secret of ["ses_", "slug-secret", "/synthetic", hex(w.ev(X).fp), hex(w.ev("ses_a").fp), hex(KEY_ID), "proj_synthetic", "seq", "sha256", "record_id", "digest"]) expect(wire, secret).not.toContain(secret)
    // The only hex strings are 64-character handles and the sealed entry handles: no other token.
    expect(wire.match(/[0-9a-f]{20,}/g)!.every(token => HEX64.test(token))).toBe(true)
    expect(JSON.stringify(w.reported)).not.toContain("ses_")
  })

  test("nothing is kept between requests: every request reads, places and issues afresh, and a repeated question has the same answer and the same handles", async () => {
    const w = open(), hx = normal(w)
    const first = await w.page(hx)
    const reads = { get: w.calls.get.length, list: w.calls.list.length, snapshots: w.calls.snapshots.length, issued: w.calls.issued.length }
    const second = await w.page(hx)
    expect(bare(second)).toEqual(bare(first))
    expect(w.calls.get.length).toBe(reads.get + 1)
    expect(w.calls.list.length).toBe(reads.list + 1)
    expect(w.calls.snapshots.length).toBe(reads.snapshots + 2)
    expect(w.calls.issued.length).toBe(reads.issued + 1)
    // Three answers, three issuances: the registry holds one generation per Session lifetime, never one per visit.
    expect(w.registry.size()).toEqual({ ids: 4, generations: 4 })
  })
})

// ---- ARS-025 section 4.1 steps 1 to 5b, and the journal-rule boundary ---------------------------------------------------------------------

/** X with 55 claims, so the first page ends with a continuation. */
function paged(w: World) {
  w.session("ses_a", X, ms(10.5), "Run tests")
  w.call(10, "one", "ses_a")
  for (let i = 0; i < 55; i++) w.claim(100 + i, `Claim ${i}`)
  return w.issue(X)
}
/** A new lifetime of `id` under the same ID: the registry supersedes the old handle and issues a new one (T4). */
function replace(w: World, id: string) {
  const row = w.rows.get(id)!
  row.created += 1; row.slug += "-b"
  return w.issue(id)
}

describe("the outcomes of ARS-025 section 4.1 that depend on this answer's issuance", () => {
  test("step 1: an unknown handle, an unknown or non-string continuation and the continuation of another Session are the unavailable answer, with no native read", async () => {
    const w = open(), hx = paged(w)
    w.session("ses_y", null, ms(-50), "Other"); w.claim(1, "Other claim", "ses_y")
    const hy = w.issue("ses_y")
    const first = await w.page(hx)
    expect(first.continuation).not.toBeNull()
    const reads = w.calls.get.length
    for (const handle of ["", "nope", "0".repeat(64), "f".repeat(64), 7, null, undefined, { handle: hx }]) expect((await w.ask(handle)).status, String(handle)).toBe("unavailable")
    for (const continuation of ["", "x", "0".repeat(64), 7, null, {}, [first.continuation]]) expect((await w.ask(hx, continuation)).status, String(continuation)).toBe("unavailable")
    // A real continuation of X, asked with Y's handle: the position of another Session is unknown, not a changed view.
    expect((await w.ask(hy, first.continuation)).status).toBe("unavailable")
    expect(w.calls.get.length).toBe(reads)
    expect(w.reported).toEqual([])
  })

  test("step 2: a stale observation or record (T6, T7) for X is the unavailable answer, and nothing is released or stored", async () => {
    const w = open(), hx = paged(w)
    // T7: the lookup says the stored creation time differs from the native one.
    w.lookupAs.set(X, "mismatch")
    const releases = w.calls.releases
    expect((await w.ask(hx)).status).toBe("unavailable")
    w.lookupAs.delete(X)
    // T6: this answer read X's NEW lifetime, but a newer answer (started later) has since confirmed the OLD one: this observation is stale.
    const row = w.rows.get(X)!, old = { created: row.created, slug: row.slug }
    row.created += 1; row.slug += "-n"
    const now = { created: row.created, slug: row.slug }
    w.hooks.list = () => { w.hooks.list = undefined; Object.assign(row, old); w.issue(X); Object.assign(row, now) }
    expect((await w.ask(hx)).status).toBe("unavailable")
    Object.assign(row, old)
    expect(w.calls.releases).toBe(releases)
    expect((await w.ask(hx)).status).toBe("page")
  })

  test("steps 3 and 4: a superseded handle, or one this answer superseded, is a changed view with no handle, decided before any host batch or page; the new handle is named only by a later answer", async () => {
    const w = open(), h0 = paged(w)
    const first = await w.page(h0)
    const h1 = replace(w, X)
    expect(h1).not.toBe(h0)
    const asked = { batches: w.calls.batches.length, releases: w.calls.releases }
    // The old handle names a superseded lifetime of a Session that is admitted now, on a first page and on a later one.
    for (const continuation of [undefined, first.continuation!]) expect(await w.ask(h0, continuation)).toEqual({ status: "changed" })
    // T4 in this very answer: the registry has not seen the new lifetime yet, so the request's own read supersedes the handle.
    const w2 = open(), g0 = paged(w2)
    const asked2 = { batches: w2.calls.batches.length, releases: w2.calls.releases }
    w2.rows.get(X)!.created += 1; w2.rows.get(X)!.slug += "-c"
    expect(await w2.ask(g0)).toEqual({ status: "changed" })
    expect(JSON.stringify(await w2.ask(g0))).not.toMatch(/[0-9a-f]{64}/)
    expect(w2.registry.resolve(g0)!.state).toBe("superseded")
    // The loss is decided here, from the issuance: no host batch is asked for it and the projection is never called to release a page.
    expect({ batches: w.calls.batches.length, releases: w.calls.releases }).toEqual(asked)
    expect({ batches: w2.calls.batches.length, releases: w2.calls.releases }).toEqual(asked2)
  })

  test("step 5a: a completed read that refuses X is the journal rule, on a first and a later page; nothing is released and nothing here builds an O3 body", async () => {
    const w = open(), hx = paged(w)
    const first = await w.page(hx)
    const releases = w.calls.releases
    w.hidden.add(X)
    expect(await w.ask(hx)).toEqual({ status: "journal-rule" })
    expect(await w.ask(hx, first.continuation)).toEqual({ status: "journal-rule" })
    w.hidden.delete(X)
    w.unplaced.add(X)
    expect(await w.ask(hx)).toEqual({ status: "journal-rule" })
    w.unplaced.delete(X)
    expect((await w.ask(hx)).status).toBe("page")
    // A refused X is no family read: the projection was asked only to decide the outcome, never for a page.
    expect(w.seen.slice(releases).filter(input => input.reads.owner.status === "lost")).toHaveLength(3)
    expect(w.reported).toEqual([])
  })

  test("step 5b: a failed admission read is the journal rule on a first page, Interrupted on a later page while the handle is current, and the journal rule once it is not", async () => {
    const w = open(), hx = paged(w)
    const first = await w.page(hx)
    w.getFails.add(X)
    expect(await w.ask(hx)).toEqual({ status: "journal-rule" })
    expect(await w.ask(hx, first.continuation)).toEqual({ status: "interrupted" })
    // The continuation is not consumed: the retry answers from the same position once the read works.
    w.getFails.delete(X)
    const second = await w.page(hx, first.continuation)
    expect(second.occurrences.length).toBeGreaterThan(0)
    // Another answer superseded X after the request's handle was issued: the request handle is not current, so 5b does not apply and the journal rule decides.
    w.getFails.add(X)
    replace(w, X)
    expect(await w.ask(hx, first.continuation)).toEqual({ status: "journal-rule" })
    w.getFails.delete(X)
    expect(await w.ask(hx, first.continuation)).toEqual({ status: "changed" })
  })

  test("a failed ledger boundary read, a failed placement source and a Store snapshot that fails are failed N_X reads decided by the same block", async () => {
    const w = open(), hx = paged(w)
    const first = await w.page(hx)
    w.placementDown = true
    expect(await w.ask(hx)).toEqual({ status: "journal-rule" })
    expect(await w.ask(hx, first.continuation)).toEqual({ status: "interrupted" })
    w.placementDown = false
    // The Store snapshot of the issuance cannot be opened: the connection is occupied by a transaction that is not the bridge's.
    w.raw.exec("BEGIN")
    try {
      expect(await w.ask(hx)).toEqual({ status: "journal-rule" })
      expect(await w.ask(hx, first.continuation)).toEqual({ status: "interrupted" })
    } finally { w.raw.exec("ROLLBACK") }
    expect((await w.ask(hx)).status).toBe("page")
    expect(JSON.stringify(w.reported)).not.toMatch(/ses_|secret/)
    for (const message of w.reported) expect([TIMELINE_FAILED_MESSAGE, TIMELINE_CONTRACT_MESSAGE]).toContain(message)
  })

  test("an O3 continuation (the journal owner's table): X admitted now is a changed view, X not admitted is the journal rule, T6/T7 is unavailable; no family read, no host read and no page", async () => {
    const w = open(), hx = paged(w)
    const before = { list: w.calls.list.length, batches: w.calls.batches.length, releases: w.calls.releases, issued: w.calls.issued.length }
    const ask = () => w.owner.page({ handle: hx, instanceContinuation: true })
    expect(await ask()).toEqual({ status: "changed" })
    w.hidden.add(X); expect(await ask()).toEqual({ status: "journal-rule" }); w.hidden.delete(X)
    w.getFails.add(X); expect(await ask()).toEqual({ status: "journal-rule" }); w.getFails.delete(X)
    w.lookupAs.set(X, "mismatch"); expect(await ask()).toEqual({ status: "unavailable" }); w.lookupAs.delete(X)
    expect(w.calls.list.length).toBe(before.list)
    expect(w.calls.batches.length).toBe(before.batches)
    expect(w.calls.releases).toBe(before.releases)
    // The issuance of the admitted case named X alone: an O3 continuation reads no family.
    expect(w.calls.issued.slice(before.issued).every(reads => reads.length === 1 && reads[0] === X)).toBe(true)
  })
})

// ---- more than 50, and overflow --------------------------------------------------------------------------------------------------------

describe("more than 50 children, candidates or occurrences, and overflow", () => {
  test("130 children: one family read, placement in snapshots of 50, 50 and 30, ONE issuance, and pages of 50, 50 and 30 notes that never repeat or lose a child", async () => {
    const w = open()
    w.children(X, 130)
    const hx = w.issue(X)
    w.calls.issued.length = 0; w.calls.snapshots.length = 0; w.calls.list.length = 0
    const pages = await w.walk(hx)
    expect(pages.map(p => p.occurrences.length)).toEqual([50, 50, 30])
    expect(pages.every(p => p.family === "links" && p.tracking)).toBe(true)
    // Each page is its own answer: one native family read, the viewed Session's snapshot and the family's in chunks of at most 50.
    expect(w.calls.list).toEqual([X, X, X])
    expect(w.calls.snapshots.map(ids => ids.length)).toEqual([1, 50, 50, 30, 1, 50, 50, 30, 1, 50, 50, 30])
    expect(w.calls.snapshots.every(ids => ids.length <= 50)).toBe(true)
    expect(w.calls.issued.map(reads => reads.length)).toEqual([131, 131, 131])
    expect(w.calls.issued[0]![0]).toBe(X)
    const shown = pages.flatMap(p => p.occurrences).map(o => (o.occurrence === "note" ? idOf(w, o.child.handle) : "fact"))
    expect(shown).toEqual(Array.from({ length: 130 }, (_, i) => `ses_k${pad(i)}`))
    // The same handle for the same child on every page: a repeat is T2, not a new lifetime.
    expect(new Set(pages.flatMap(p => p.occurrences).map(o => o.occurrence === "note" ? o.child.handle : "")).size).toBe(130)
    expect(w.registry.size()).toEqual({ ids: 131, generations: 131 })
  })

  test("a child whose placement snapshot is refused is no member; a snapshot that is unavailable fails the WHOLE family, never a shorter list", async () => {
    const w = open()
    w.children(X, 60)
    w.unplaced.add("ses_k0003"); w.hidden.add("ses_k0004")
    const hx = w.issue(X)
    const body = await w.page(hx)
    expect(body.family).toBe("links")
    expect(notes(body).map(n => idOf(w, n.child.handle)).filter(id => id === "ses_k0003" || id === "ses_k0004")).toEqual([])
    expect(body.occurrences).toHaveLength(50)
    // The family's placement cannot be read: nothing of the family is shown, and the viewed Session's own facts still are.
    const down = open()
    down.children(X, 60)
    const hd = down.issue(X)
    down.claim(5, "A fact")
    down.hooks.list = () => { down.hooks.list = undefined; down.placementDown = true }
    const failed = await down.page(hd)
    expect(failed).toMatchObject({ family: "unavailable", continuation: null })
    expect(kinds(failed)).toEqual(["claim"])
    expect(down.calls.issued.at(-1)).toEqual([X])
  })
})

describe("the reported recipients: independent host batches over the candidates the projection selected", () => {
  test("51 bound calls: the candidates go in batches of 50 and 1, each its own snapshot on every page, and every call binds its own child", async () => {
    const w = open()
    w.children(X, 51, i => ms(1000 + i))
    for (let i = 0; i < 51; i++) w.call(1 + 2 * i, `n${pad(i)}`, `ses_k${pad(i)}`)
    const hx = w.issue(X)
    const pages = await w.walk(hx)
    expect(pages.map(p => p.occurrences.length)).toEqual([50, 50, 2])
    expect(w.calls.batches).toEqual([50, 1, 50, 1, 50, 1])
    const bound = pages.flatMap(p => starts(p)).map(o => idOf(w, (o.fact as unknown as { dispatch: { reported_recipient: { handle: string } } }).dispatch.reported_recipient.handle))
    expect(bound).toEqual(Array.from({ length: 51 }, (_, i) => `ses_k${pad(i)}`))
    // Every child is bound by its call, so no child has a note.
    expect(pages.flatMap(p => notes(p))).toEqual([])
    expect(pages.every(p => p.family === "links")).toBe(true)
  })

  test("repeated calls with identical text keep their own destinations, and a child reported by two calls binds both; the unbound call's child keeps its note", async () => {
    const w = open()
    w.session("ses_a", X, ms(10.5), "A"); w.session("ses_b", X, ms(20.5), "B"); w.session("ses_d", X, ms(40.5), "D")
    w.call(10, "r1", "ses_a"); w.call(20, "r2", "ses_b"); w.call(30, "r3", "ses_a")
    const body = await w.page(w.issue(X))
    expect(starts(body).map((_, i) => idOf(w, dispatchOf(body, i).reported_recipient!.handle))).toEqual(["ses_a", "ses_b", "ses_a"])
    expect(starts(body).map((_, i) => dispatchOf(body, i).outcome)).toEqual(["completed", "completed", "completed"])
    expect(notes(body).map(n => idOf(w, n.child.handle))).toEqual(["ses_d"])
    expect(w.calls.batches).toEqual([3])
  })

  test("a failed batch on a first page leaves outcomes only: every call keeps its outcome, none has a recipient, every child keeps its note, and the chain never asks the host again", async () => {
    const w = open(), hx = paged(w)
    w.batchFails.add(0)
    const first = await w.page(hx)
    expect(first.family).toBe("links")
    expect(dispatchOf(first)).toEqual({ outcome: "completed", reported_recipient: null })
    expect(notes(first).map(n => idOf(w, n.child.handle))).toEqual(["ses_a"])
    const batches = w.calls.batches.length
    const second = await w.page(hx, first.continuation)
    expect(second.occurrences.length).toBeGreaterThan(0)
    expect(w.calls.batches.length).toBe(batches)
  })

  test("a failed batch on a later page is Interrupted, again and again; the retry from the SAME continuation is the page the undisturbed chain gives", async () => {
    const w = open(), hx = paged(w)
    const clean = await w.walk(hx)
    expect(clean).toHaveLength(2)
    const first = await w.page(hx)
    expect(bare(first)).toEqual(bare(clean[0]!))
    w.batchFails.add(w.calls.batches.length)
    expect(await w.ask(hx, first.continuation)).toEqual({ status: "interrupted" })
    w.batchFails.clear(); w.batchFails.add(w.calls.batches.length)
    expect(await w.ask(hx, first.continuation)).toEqual({ status: "interrupted" })
    w.batchFails.clear()
    const retry = await w.page(hx, first.continuation)
    expect(bare(retry)).toEqual(bare(clean[1]!))
    // Going back is the same continuation again: it was never consumed.
    expect(bare(await w.page(hx, first.continuation))).toEqual(bare(retry))
  })

  test("a host batch that throws, or releases a different number of results, is a failed batch with one fixed report that names nothing it was told", async () => {
    const w = open(), hx = paged(w)
    w.hooks.batch = () => { throw new Error("CANARY /home/secret ses_leak") }
    const body = await w.page(hx)
    expect(dispatchOf(body).reported_recipient).toBeNull()
    expect(w.reported).toEqual([TIMELINE_FAILED_MESSAGE])
    w.hooks.batch = undefined; w.shortBatch = true
    expect(dispatchOf(await w.page(hx)).reported_recipient).toBeNull()
    expect(w.reported).toEqual([TIMELINE_FAILED_MESSAGE])
    w.shortBatch = false
    expect(dispatchOf(await w.page(hx)).reported_recipient).not.toBeNull()
  })
})

describe("evidence of this answer only: no cached admission, no stale or different generation substituted (ARS-023 D27 R7)", () => {
  test("a child whose own read gives no fingerprint never binds from what the registry stored for its generation, with the same handle; the call is unbound and the child keeps its note", async () => {
    const w = open(), hx = normal(w)
    const first = await w.page(hx)
    const handle = dispatchOf(first).reported_recipient!.handle
    // The registry now holds the child's fingerprint: a consumer that read it would match the mark.
    expect(w.registry.resolve(handle)!.generations[0]!.fp).not.toBeNull()
    w.lookupAs.set("ses_a", "absent")
    const second = await w.page(hx)
    expect(dispatchOf(second).reported_recipient).toBeNull()
    expect(notes(second).map(n => n.child.handle)).toContain(handle)
    // The handle is the same lifetime's (T3), and the projection was handed this answer's own evidence: none.
    expect(w.registry.resolve(handle)!.state).toBe("current")
    expect(w.seen.at(-1)!.child("ses_a")!.cur).toBeNull()
    w.lookupAs.delete("ses_a")
    expect(dispatchOf(await w.page(hx)).reported_recipient!.handle).toBe(handle)
  })

  test("a child superseded while the host batches run: the first page is the plain unavailable answer and a later page Interrupted, nothing names either generation and nothing is stored; the retry shows the new lifetime unbound", async () => {
    const w = open(), hx = paged(w)
    const oldHandle = dispatchOf(await w.page(hx)).reported_recipient!.handle
    const stored = w.calls.releases
    let replacement = ""
    w.hooks.batch = () => { w.hooks.batch = undefined; replacement = replace(w, "ses_a") }
    const wire = JSON.stringify(await w.ask(hx))
    expect(wire).toBe('{"status":"unavailable"}')
    expect(w.calls.releases).toBe(stored + 1)
    expect(replacement).not.toBe(oldHandle)
    expect(w.registry.resolve(oldHandle)!.state).toBe("superseded")
    // The same on a later page of a chain.
    const first = await w.page(hx)
    w.hooks.batch = () => { w.hooks.batch = undefined; replacement = replace(w, "ses_a") }
    expect(await w.ask(hx, first.continuation)).toEqual({ status: "interrupted" })
    // The retry reads the new lifetime from fresh reads: the mark was taken of the old one, so it does not bind, and the child has its note under the NEW handle.
    const retry = await w.page(hx)
    expect(dispatchOf(retry).reported_recipient).toBeNull()
    expect(notes(retry).map(n => n.child.handle)).toEqual([replacement])
    expect(JSON.stringify(retry)).not.toContain(oldHandle)
  })

  test("the viewed Session superseded while the host batches run is a changed view, never the new lifetime's page and never an old handle", async () => {
    const w = open(), hx = paged(w)
    const before = w.calls.releases
    let replacement = ""
    w.hooks.batch = () => { w.hooks.batch = undefined; replacement = replace(w, X) }
    expect(await w.ask(hx)).toEqual({ status: "changed" })
    expect(w.calls.releases).toBe(before + 1)
    expect(replacement).not.toBe(hx)
    // Only a later answer names the new handle.
    expect(await w.ask(hx)).toEqual({ status: "changed" })
    expect((await w.page(replacement)).session.handle).toBe(replacement)
  })

  test("a child whose lookup is stale (T7) makes the family unavailable, never a shorter list; the viewed Session's facts are still the page", async () => {
    const w = open(), hx = normal(w)
    w.lookupAs.set("ses_b", "mismatch")
    const body = await w.page(hx)
    expect(body.family).toBe("unavailable")
    expect(kinds(body)).toEqual(["claim", "tool-started", "tool-finished"])
    expect(dispatchOf(body)).toEqual({ outcome: "completed", reported_recipient: null })
    expect(w.calls.batches).toEqual([])
  })
})

describe("overflow", () => {
  test("a family over the limit (2001 raw rows) is withheld whole: one family read, no child placement, no host batch, no note, no recipient; the facts and outcomes stay", async () => {
    const w = open()
    w.children(X, 2001)
    w.session("ses_r", X, ms(5), "Reported")
    w.call(10, "one", "ses_r"); w.claim(20, "Fact")
    const hx = w.issue(X)
    const body = await w.page(hx)
    expect(body).toMatchObject({ family: "unavailable", continuation: null })
    expect(kinds(body)).toEqual(["tool-started", "tool-finished", "claim"])
    expect(dispatchOf(body)).toEqual({ outcome: "completed", reported_recipient: null })
    expect(w.calls.list.at(-1)).toBe(X)
    expect(w.calls.snapshots.at(-1)).toEqual([X])
    expect(w.calls.issued.at(-1)).toEqual([X])
    expect(w.calls.batches).toEqual([])
    expect(JSON.stringify(body)).not.toMatch(/2000|2001/)
  })

  test("exactly 2000 children are a family: 40 placement snapshots of 50, one issuance of 2001 reads, and the first page of 50 notes continues", async () => {
    const w = open()
    w.children(X, 2000)
    const hx = w.issue(X)
    w.calls.snapshots.length = 0; w.calls.issued.length = 0
    const body = await w.page(hx)
    expect(body.family).toBe("links")
    expect(body.occurrences).toHaveLength(50)
    expect(body.continuation).not.toBeNull()
    expect(w.calls.snapshots.map(ids => ids.length)).toEqual([1, ...Array(40).fill(50)])
    expect(w.calls.issued.map(reads => reads.length)).toEqual([2001])
  })

  test("the continuation table holds 64 positions and forgets the oldest first: an evicted continuation is the unavailable answer, a kept one still pages", async () => {
    const w = open(), hx = paged(w)
    const keys: string[] = []
    for (let i = 0; i < 66; i++) keys.push((await w.page(hx)).continuation!)
    expect(new Set(keys).size).toBe(66)
    expect((await w.ask(hx, keys[0])).status).toBe("unavailable")
    expect((await w.ask(hx, keys[1])).status).toBe("unavailable")
    expect((await w.ask(hx, keys[2])).status).toBe("page")
    expect((await w.ask(hx, keys[65])).status).toBe("page")
  })
})

describe("the owner lifetime", () => {
  test("an abort during the family read abandons the answer: unavailable, no handle issued, no report, and every later request is unavailable", async () => {
    const w = open(), hx = paged(w)
    const first = await w.page(hx)
    const issued = w.calls.issued.length
    w.hooks.list = () => { w.hooks.list = undefined; w.abort.abort() }
    expect(await w.ask(hx)).toEqual({ status: "unavailable" })
    expect(w.calls.issued.length).toBe(issued)
    expect(w.owner.live()).toBe(false)
    expect(await w.ask(hx)).toEqual({ status: "unavailable" })
    expect(await w.ask(hx, first.continuation)).toEqual({ status: "unavailable" })
    expect(w.reported).toEqual([])
  })

  test("an abort between host batches abandons the answer before it releases or stores a continuation", async () => {
    const w = open()
    w.children(X, 51, i => ms(1000 + i))
    for (let i = 0; i < 51; i++) w.call(1 + 2 * i, `n${pad(i)}`, `ses_k${pad(i)}`)
    const hx = w.issue(X)
    const releases = w.calls.releases
    w.hooks.batch = index => { if (index === 0) w.abort.abort() }
    expect(await w.ask(hx)).toEqual({ status: "unavailable" })
    // The second batch was never asked, and the projection was never called.
    expect(w.calls.batches).toEqual([50])
    expect(w.calls.releases).toBe(releases)
    expect(w.reported).toEqual([])
  })

  test("an abort before the release stores nothing: the answer in flight is abandoned, not released", async () => {
    const w = open(), hx = paged(w)
    const releases = w.calls.releases
    w.hooks.batch = () => w.abort.abort()
    expect((await w.ask(hx)).status).toBe("unavailable")
    expect(w.calls.releases).toBe(releases)
    expect(w.registry.resolve(hx)).toBeUndefined()
  })
})

describe("what is decided once, and what is reported", () => {
  test("without a confirmed key nothing is attributed and no host batch is asked: handles, notes and outcomes are the same, with tracking false", async () => {
    const w = open()
    w.keyOn = false
    w.session("ses_a", X, ms(10.5), "Run tests")
    w.claim(5, "Fact", X)
    w.call(10, "one", "ses_a")
    const hx = w.issue(X)
    const body = await w.page(hx)
    expect(body.tracking).toBe(false)
    expect(body.occurrences.every(o => o.attribution === null)).toBe(true)
    expect(dispatchOf(body)).toEqual({ outcome: "completed", reported_recipient: null })
    expect(notes(body).map(n => idOf(w, n.child.handle))).toEqual(["ses_a"])
    expect(w.calls.batches).toEqual([])
    expect(w.seen.at(-1)!.subject).toBeUndefined()
  })

  test("a thrown dependency is ONE fixed report and the unavailable answer; a broken contract of the projection is the other fixed report; neither names what was thrown", async () => {
    const w = open(), hx = paged(w)
    w.hooks.list = () => { throw new Error("CANARY /home/secret ses_leak") }
    const down = await w.page(hx)
    expect(down.family).toBe("unavailable")
    expect(w.reported).toEqual([TIMELINE_FAILED_MESSAGE])
    w.hooks.list = undefined
    w.projectionError = new RangeError("CANARY /home/secret ses_leak")
    expect(await w.ask(hx)).toEqual({ status: "unavailable" })
    w.projectionError = new Error("CANARY /home/secret ses_leak")
    expect(await w.ask(hx)).toEqual({ status: "unavailable" })
    expect(w.reported).toEqual([TIMELINE_FAILED_MESSAGE, TIMELINE_CONTRACT_MESSAGE, TIMELINE_FAILED_MESSAGE])
    expect(JSON.stringify(w.reported)).not.toMatch(/CANARY|secret|ses_/)
  })
})

describe("no second eligibility, classification or fallback implementation", () => {
  test("the owner imports no mark, fingerprint, classification, journal fallback or witness module, and no source imports the owner", () => {
    const root = join(import.meta.dir, "..")
    const text = readFileSync(join(root, "src", "session-timeline-owner.ts"), "utf8")
    const imported = [...text.matchAll(/from "\.\/([a-z-]+)\.js"/g)].map(m => m[1]).sort()
    expect(imported).toEqual(["dispatch-recipient", "dispatch-recipient-lookup", "engineering-history", "native-family-inventory", "placement-admission", "placement-reader",
      "session-catalog", "session-journal", "session-registry", "session-roots-catalog"])
    const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")
    expect(code).not.toMatch(/session_lifetime_mark|\.retire\(|createHmac|classifyFresh|classifyRecipientLifetime|session-witness|JournalRule|O3 body/)
    const sources = readdirSync(join(root, "src"), { recursive: true, withFileTypes: true }).filter(e => e.isFile() && e.name.endsWith(".ts")).map(e => join(e.parentPath, e.name))
    expect(sources.filter(file => /from "\.\/session-timeline-owner\.js"/.test(readFileSync(file, "utf8")))).toEqual([])
    // Not activated: no shipping entry point builds one.
    for (const entry of ["plugin.ts", "dashboard-listener.ts", "session-journal.ts"]) expect(readFileSync(join(root, "src", entry), "utf8")).not.toContain("session-timeline-owner")
    expect(readFileSync(join(root, "server.ts"), "utf8")).not.toContain("session-timeline-owner")
  })
})
