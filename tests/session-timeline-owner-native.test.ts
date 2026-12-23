import { Database } from "bun:sqlite"
import { afterEach, describe, expect, test } from "bun:test"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import type { TimelineHandover, TimelinePage, TimelineSource } from "../src/session-timeline-owner.js"
import { DISPATCH_BATCH_SIZE, type DispatchCandidate } from "../src/dispatch-recipient-lookup.js"
import { SNAPSHOT_IDS } from "../src/placement-admission.js"
import { TIMELINE_CONTRACT_MESSAGE, TIMELINE_FAILED_MESSAGE } from "../src/session-timeline-owner.js"
import { isEstablishedSessionLoss } from "../src/native-session-loss.js"
import type { RetirableSQL } from "../src/store.js"
import { atReadPoint, committedActions, hookedAdapter, injected, readPoints, SECRET, spyContainment, type Hooked } from "./helpers/owner-read-faults.js"
import { actor } from "./helpers/retained-owner.js"
import { KEY_ID, X, World, at, ms, pad } from "./helpers/timeline-owner-world.js"

/**
 * What the owner hands `send` for a `journal-rule` (ARS-025 12.5): the O3 owner's input, X's refusal evidence taken from the record this request's own completed
 * read returned. `null` for every decision that had no such record (a positive absence, a record of another ID or without a valid creation time, a transient
 * failure, a request decided before X's read completed); `created` for a record that was read and refused (X moved, or not admitted by placement).
 */
const rule = (refused: { created: number; parentID?: string | null; fork?: boolean } | null = null) =>
  ({ status: "journal-rule", refused: refused === null ? null : { created: refused.created, parentID: refused.parentID ?? null, fork: refused.fork ?? false } }) as const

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
    expect(kinds(body)).toEqual(["note:null", "note:Lint", "tool-finished", "tool-started", "claim"]) // newest first
    // The start is bound to child a, with the child's own handle and the title of the row of F that admitted it; a's note is suppressed (B7).
    const recipient = dispatchOf(body).reported_recipient!
    expect(Object.keys(recipient)).toEqual(["handle", "title"])
    expect(recipient.title).toBe("Run tests")
    expect(idOf(w, recipient.handle)).toBe("ses_a")
    expect(dispatchOf(body).outcome).toBe("completed")
    expect(body.occurrences.map(o => o.attribution)).toEqual([null, null, "best-effort", "best-effort", "best-effort"])
    for (const note of notes(body)) { expect(Object.keys(note)).toEqual(["occurrence", "dated", "tied", "attribution", "created_at", "child"]); expect(HEX64.test(note.child.handle)).toBe(true) }
    expect(notes(body).map(n => idOf(w, n.child.handle))).toEqual(["ses_c", "ses_b"])
    expect(w.reported).toEqual([])
  })

  test("the family read names the project of X's own native record, whatever the owner's default is (ARD-022 decision 4)", async () => {
    const w = open(), hx = normal(w)
    await w.ask(hx)
    expect(w.familyReads).toEqual([[X, "proj_synthetic"]])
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
  // Newest first: the call and its note are the newest rows, so they open the first page; the 55 claims are older and fill the rest.
  for (let i = 0; i < 55; i++) w.claim(-200 + i, `Claim ${i}`)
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
    const releases = w.calls.releases, unread = w.unread.length
    w.hidden.add(X)
    // X's record was read and refused (it moved): its creation time rides beside the rule, on the first and the later page alike, with no second read of X.
    expect(await w.ask(hx)).toEqual(rule({ created: w.rows.get(X)!.created }))
    expect(await w.ask(hx, first.continuation)).toEqual(rule({ created: w.rows.get(X)!.created }))
    w.hidden.delete(X)
    w.unplaced.add(X)
    expect(await w.ask(hx)).toEqual(rule({ created: w.rows.get(X)!.created })) // read, and refused by placement: the record is evidence too
    w.unplaced.delete(X)
    expect((await w.ask(hx)).status).toBe("page")
    // A refused X is no family read and reads no Store fact (ADR-016): the release block alone decides each refusal through `unread`, and the projection is never asked for a page of it.
    expect(w.unread.slice(unread).filter(input => input.reads.owner.status === "lost")).toHaveLength(3)
    expect(w.seen.slice(releases).filter(input => input.reads.owner.status !== "admitted")).toEqual([])
    expect(w.reported).toEqual([])
  })

  test("step 5b: a failed admission read is the journal rule on a first page, Interrupted on a later page while the handle is current, and the journal rule once it is not", async () => {
    const w = open(), hx = paged(w)
    const first = await w.page(hx)
    w.getFails.add(X)
    expect(await w.ask(hx)).toEqual(rule())
    expect(await w.ask(hx, first.continuation)).toEqual({ status: "interrupted" })
    // The continuation is not consumed: the retry answers from the same position once the read works.
    w.getFails.delete(X)
    const second = await w.page(hx, first.continuation)
    expect(second.occurrences.length).toBeGreaterThan(0)
    // Another answer superseded X after the request's handle was issued: the request handle is not current, so 5b does not apply and the journal rule decides.
    w.getFails.add(X)
    replace(w, X)
    expect(await w.ask(hx, first.continuation)).toEqual(rule())
    w.getFails.delete(X)
    expect(await w.ask(hx, first.continuation)).toEqual({ status: "changed" })
  })

  test("a failed ledger boundary read, a failed placement source and a Store snapshot that fails are failed N_X reads decided by the same block", async () => {
    const w = open(), hx = paged(w)
    const first = await w.page(hx)
    w.placementDown = true
    expect(await w.ask(hx)).toEqual(rule())
    expect(await w.ask(hx, first.continuation)).toEqual({ status: "interrupted" })
    w.placementDown = false
    // The Store snapshot of the issuance cannot be opened: the connection is occupied by a transaction that is not the bridge's.
    w.raw.exec("BEGIN")
    try {
      expect(await w.ask(hx)).toEqual(rule())
      expect(await w.ask(hx, first.continuation)).toEqual({ status: "interrupted" })
    } finally { w.raw.exec("ROLLBACK") }
    expect((await w.ask(hx)).status).toBe("page")
    expect(JSON.stringify(w.reported)).not.toMatch(/ses_|secret/)
    for (const message of w.reported) expect([TIMELINE_FAILED_MESSAGE, TIMELINE_CONTRACT_MESSAGE]).toContain(message)
  })

  test("the refusal evidence is the record this request already read: its creation time, parent and fork, on every entry; X is read once per request and never again for it", async () => {
    const w = open(), hx = paged(w)
    const first = await w.page(hx)
    const created = w.rows.get(X)!.created
    w.rows.get(X)!.parentID = "ses_up"
    w.forks.add(X)
    w.hidden.add(X)
    const evidence = rule({ created, parentID: "ses_up", fork: true })
    const reads = () => w.calls.get.filter(id => id === X).length
    for (const [name, request] of [["first page", { handle: hx }], ["retained continuation", { handle: hx, continuation: first.continuation }], ["O3 continuation", { handle: hx, instanceContinuation: true }]] as const) {
      const before = reads()
      expect(await w.answer(request), name).toEqual(evidence)
      expect(reads() - before, name).toBe(1)
    }
    // A record that names no parent and no fork says so, and the evidence holds exactly those three fields (nothing of the native record is handed over).
    w.rows.get(X)!.parentID = null
    w.forks.delete(X)
    const bare = await w.ask(hx)
    expect(bare).toEqual(rule({ created, parentID: null, fork: false }))
    expect(Object.keys((bare as unknown as { refused: object }).refused)).toEqual(["created", "parentID", "fork"])
    expect(JSON.stringify(bare)).not.toMatch(/ses_|secret|slug/)
  })

  test("an O3 continuation (the journal owner's table): X admitted now is a changed view, X not admitted is the journal rule, T6/T7 is unavailable; no family read, no host read and no page", async () => {
    const w = open(), hx = paged(w)
    const before = { list: w.calls.list.length, batches: w.calls.batches.length, releases: w.calls.releases, issued: w.calls.issued.length }
    const ask = () => w.answer({ handle: hx, instanceContinuation: true })
    expect(await ask()).toEqual({ status: "changed" })
    w.hidden.add(X); expect(await ask()).toEqual(rule({ created: w.rows.get(X)!.created })); w.hidden.delete(X) // a record read and refused: its evidence rides
    w.getFails.add(X); expect(await ask()).toEqual(rule()); w.getFails.delete(X) // a failed read has no record: no evidence
    w.lookupAs.set(X, "mismatch"); expect(await ask()).toEqual({ status: "unavailable" }); w.lookupAs.delete(X)
    expect(w.calls.list.length).toBe(before.list)
    expect(w.calls.batches.length).toBe(before.batches)
    expect(w.calls.releases).toBe(before.releases)
    // The issuance of the admitted case named X alone: an O3 continuation reads no family.
    expect(w.calls.issued.slice(before.issued).every(reads => reads.length === 1 && reads[0] === X)).toBe(true)
  })
})

// ---- ARS-025 section 4.3: positive absence versus transient failure ----------------------------------------------------------------------

const TAG_251 = "Session.NotFoundError", TAG_261 = "SessionNotFoundError"
const notFound = (tag: string, extra: Record<string, unknown> = {}) => ({ _tag: tag, name: tag, sessionID: X, message: "Session not found", ...extra })

type Cell = { name: string; rejects?: unknown; setup?: (w: World) => void; absent: boolean; record?: true }
/** Every row of the table of 4.3, with the profile it is read under. `absent`: a completed refusal (5a); otherwise a transient failure (5b). */
const CELLS: Cell[] = [
  // Completed refusals.
  { name: "a record of another ID", setup: w => { w.session("ses_other", null, ms(-90)); w.getAs.set(X, "ses_other") }, absent: true },
  { name: "a record outside this scope (X moved)", setup: w => w.hidden.add(X), absent: true, record: true },
  { name: "a record that placement refuses", setup: w => w.unplaced.add(X), absent: true, record: true },
  // ARS-026 section 2: either tag of the closed set, with X's ID, is a loss on every release; the owner reads no host version.
  { name: "SessionNotFoundError with X's ID", rejects: notFound(TAG_261), absent: true },
  { name: "Session.NotFoundError with X's ID", rejects: notFound(TAG_251), absent: true },
  { name: "the tag with no name at all", rejects: { _tag: TAG_261, sessionID: X }, absent: true },
  { name: "the other tag with no name at all", rejects: { _tag: TAG_251, sessionID: X }, absent: true },
  { name: "the tag as an Error whose name is the same tag", rejects: Object.assign(new Error("gone"), { _tag: TAG_251, name: TAG_251, sessionID: X }), absent: true },
  // Transient failures.
  { name: "another sessionID", rejects: notFound(TAG_261, { sessionID: "ses_other" }), absent: false },
  { name: "no sessionID", rejects: { _tag: TAG_261, name: TAG_261 }, absent: false },
  { name: "a sessionID that is not a string", rejects: notFound(TAG_261, { sessionID: 7 }), absent: false },
  { name: "a sessionID that only stringifies to X's ID", rejects: notFound(TAG_261, { sessionID: { toString: () => X } }), absent: false },
  { name: "a longer tag with no name", rejects: { _tag: `${TAG_261}X`, sessionID: X }, absent: false },
  { name: "a name that is not the tag", rejects: notFound(TAG_261, { name: "Error" }), absent: false },
  { name: "an Error with the default name", rejects: Object.assign(new Error("gone"), { _tag: TAG_261, sessionID: X }), absent: false },
  { name: "an explicit name: undefined (present, so it must be the tag)", rejects: { _tag: TAG_261, name: undefined, sessionID: X }, absent: false },
  { name: "an explicit name: undefined on 2.5.1", rejects: { _tag: TAG_251, name: undefined, sessionID: X }, absent: false },
  { name: "a name: null", rejects: { _tag: TAG_261, name: null, sessionID: X }, absent: false },
  { name: "the name alone, no _tag", rejects: { name: TAG_261, sessionID: X }, absent: false },
  { name: "a tag that only contains the tag", rejects: notFound(`${TAG_261}X`), absent: false },
  { name: "the generic NotFoundError", rejects: notFound("NotFoundError"), absent: false },
  { name: "a shortened tag (Session.NotFound)", rejects: notFound("Session.NotFound"), absent: false },
  { name: "a tag in another case", rejects: notFound("sessionnotfounderror"), absent: false },
  { name: "a message that says not found", rejects: new Error("Session not found"), absent: false },
  { name: "a SchemaError", rejects: { _tag: "SchemaError", sessionID: X, name: "SchemaError" }, absent: false },
  { name: "an abort", rejects: new DOMException("aborted", "AbortError"), absent: false },
  { name: "a timeout", rejects: Object.assign(new Error("timeout"), { name: "TimeoutError" }), absent: false },
  { name: "a storage error", rejects: Object.assign(new Error("disk"), { code: "SQLITE_IOERR" }), absent: false },
  { name: "a transport error", rejects: Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }), absent: false },
  { name: "a string", rejects: TAG_261, absent: false },
  { name: "null", rejects: null, absent: false },
  { name: "undefined", rejects: undefined, absent: false },
  { name: "an object whose fields throw", rejects: new Proxy({}, { get() { throw new Error("CANARY") } }), absent: false },
  { name: "a record without a valid creation time", setup: w => w.noCreated.add(X), absent: false },
  { name: "an unavailable placement", setup: w => { w.placementDown = true }, absent: false },
]

describe("ARS-025 section 4.3: X's admission read is a completed refusal or a transient failure, exactly by the table", () => {
  for (const cell of CELLS) {
    test(`${cell.absent ? "5a refusal" : "5b transient"}: ${cell.name}`, async () => {
      const w = open(), hx = paged(w)
      const first = await w.page(hx)
      if ("rejects" in cell) w.getError.set(X, cell.rejects)
      cell.setup?.(w)
      const releases = w.calls.releases, unread = w.unread.length
      // First page, and an O3 continuation: the journal rule either way. The refusal evidence is the record this request's own read returned: present for a record that was
      // read and refused, null for a tag, a record of another ID, an invalid or a failed read.
      const evidence = cell.record ? rule({ created: w.rows.get(X)!.created }) : rule()
      expect(await w.ask(hx), "first page").toEqual(evidence)
      expect(await w.answer({ handle: hx, instanceContinuation: true }), "O3 continuation").toEqual(evidence)
      // A retained continuation with the request's handle current: a refusal ends the chain, a transient failure is Interrupted and keeps the rows.
      expect(await w.ask(hx, first.continuation), "retained continuation").toEqual(cell.absent ? evidence : { status: "interrupted" })
      // The first page and the retained page are decided by `unread` from the admission's own verdict (the O3 continuation reads nothing); no page is asked of the projection.
      expect(w.unread.slice(unread).map(input => input.reads.owner.status)).toEqual(cell.absent ? ["lost", "lost"] : ["failed", "failed"])
      expect(w.seen.slice(releases)).toEqual([])
      expect(w.reported.every(message => message === TIMELINE_FAILED_MESSAGE)).toBe(true)
      expect(JSON.stringify(w.reported)).not.toMatch(/CANARY|secret|ses_/)
      // Supersession outranks interruption: once the request's handle is no longer current, neither class is Interrupted.
      w.hidden.clear(); w.unplaced.clear(); w.noCreated.clear(); w.getAs.clear(); w.getError.clear(); w.placementDown = false
      replace(w, X)
      if ("rejects" in cell) w.getError.set(X, cell.rejects)
      cell.setup?.(w)
      expect(await w.ask(hx, first.continuation), "superseded handle").toEqual(cell.record ? rule({ created: w.rows.get(X)!.created }) : evidence) // the replacement's own record, read in this request
    })
  }

  test("a transient failure that repeats is Interrupted each time and the continuation survives; the retry after the host recovers is the page", async () => {
    const w = open(), hx = paged(w)
    const first = await w.page(hx)
    w.getError.set(X, notFound(TAG_261, { sessionID: "ses_other" })) // another Session's loss: transient for X
    for (let i = 0; i < 3; i++) expect(await w.ask(hx, first.continuation)).toEqual({ status: "interrupted" })
    w.getError.delete(X)
    expect((await w.page(hx, first.continuation)).occurrences.length).toBeGreaterThan(0)
  })

  test("positive absence never leaves a Retry: the chain ends with the journal rule, and X read as absent leaves nothing issued, read or stored", async () => {
    const w = open(), hx = paged(w)
    const first = await w.page(hx)
    const before = { list: w.calls.list.length, batches: w.calls.batches.length, issued: w.calls.issued.length }
    w.getError.set(X, notFound(TAG_261))
    expect(await w.ask(hx, first.continuation)).toEqual(rule())
    expect(w.calls.list.length).toBe(before.list)
    expect(w.calls.batches.length).toBe(before.batches)
    expect(w.calls.issued.length).toBe(before.issued)
  })

  test("the rule reads no version (ARS-026 section 2): the module has no version parameter and no version table", () => {
    const source = readFileSync(new URL("../src/native-session-loss.ts", import.meta.url), "utf8")
    const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")
    expect(isEstablishedSessionLoss.length).toBe(2)
    expect(code).toMatch(/export function isEstablishedSessionLoss\(error: unknown, sessionID: string\): boolean/)
    expect(code).not.toMatch(/version|host-version|\d+\.\d+\.\d+/i)
    expect([...code.matchAll(/^export /gm)]).toHaveLength(1)
    expect(isEstablishedSessionLoss(notFound(TAG_261), X)).toBe(true)
    expect(isEstablishedSessionLoss(notFound(TAG_251), X)).toBe(true)
    expect(isEstablishedSessionLoss(notFound(TAG_261), "ses_y")).toBe(false)
    expect(isEstablishedSessionLoss(notFound(TAG_261), 7 as never)).toBe(false)
  })
})

// ---- L0: the boundary and the provisional candidates, frozen together before any await ---------------------------------------------------

describe("L0 and L0′ (ARS-023 B2 amendment): the boundary and the mark-schema state are frozen before any asynchronous read; the candidates are selected at that boundary in the issuance", () => {
  /** X with an earlier call to child a whose finish has NO reported-child mark: not a candidate at L0. */
  function unmarked(w: World) {
    w.session("ses_a", X, ms(10.5), "Run tests")
    const { finished } = w.call(10, "one", "ses_a", null)
    return { finished, hx: w.issue(X) }
  }
  const mark = (w: World, finishId: string, child: string) => {
    const seq = (w.db.query("SELECT seq FROM ledger WHERE id=?").get(finishId) as { seq: number }).seq
    w.db.query("INSERT INTO session_lifetime_mark(subject,subject_id,role,session_id,fp,key_id,kind,basis,ledger_hw) VALUES('ledger',?,'reported-child',NULL,?,?,'direct',NULL,NULL)").run(seq, w.ev(child).fp, KEY_ID)
  }

  test("L0 (the boundary and the schema state) is the first thing the answer does; the candidates (L0′) follow the admission and the family read, inside the issuance, before every host batch; no Store transaction is open at any await", async () => {
    const w = open(), hx = paged(w)
    w.order.length = 0; w.openAtAwait.length = 0
    await w.page(hx)
    expect(w.order).toEqual(["L0", "get", "list", "L0'", "batch"])
    const first = await w.page(hx)
    w.order.length = 0
    await w.page(hx, first.continuation)
    expect(w.order).toEqual(["L0", "get", "list", "L0'", "batch"])
    expect(w.openAtAwait.length).toBeGreaterThan(0)
    expect(w.openAtAwait.every(open => open === false)).toBe(true)
    // A chain that never asks for recipients takes no L0, and neither does a request that is not tracked or an O3 continuation.
    const plain = open()
    plain.keyOn = false
    plain.session("ses_a", X, ms(10.5)); plain.claim(5, "Fact")
    const hp = plain.issue(X)
    plain.order.length = 0
    await plain.page(hp)
    expect(plain.order).toEqual(["get", "list"])
    w.order.length = 0
    await w.answer({ handle: hx, instanceContinuation: true })
    expect(w.order).toEqual(["get"])
  })

  test("a call written AFTER the boundary, with its own mark, is no candidate: no host result is asked for it, it is not in the page, and the next answer selects it", async () => {
    const w = open(), hx = paged(w)
    w.session("ses_late", X, ms(20.5), "Late child")
    w.hooks.list = () => { w.hooks.list = undefined; w.call(20, "late", "ses_late") }
    const body = await w.page(hx)
    // L0′ selects in the issuance, after the late write, but at L0's boundary: the late call's rows are beyond it.
    expect(w.calls.batches).toEqual([1])
    expect(starts(body).length).toBe(1)
    expect(notes(body).map(n => idOf(w, n.child.handle))).toEqual(["ses_late"]) // the child is in the family, its call is not yet in the journal read
    const next = await w.page(hx)
    expect(w.calls.batches).toEqual([1, 2])
    expect(starts(next).length).toBe(2)
    expect(notes(next)).toEqual([])
  })

  test("a finish whose reported-child mark exists at the boundary is selected by L0′ whatever commits between L0 and the issuance (marks of a row are written with the row)", async () => {
    const w = open(), { finished, hx } = unmarked(w)
    // The row is at or below b and has no mark: a mark written later for it (hand-injected: no production writer does that) is simply what the selection reads.
    w.hooks.list = () => { w.hooks.list = undefined; mark(w, finished.id, "ses_a") }
    const body = await w.page(hx)
    expect(w.calls.batches).toEqual([1])
    expect(idOf(w, dispatchOf(body).reported_recipient!.handle)).toBe("ses_a")
  })

  test("a candidate that becomes protected AFTER the selection is still asked about (the selection is frozen) and then revoked by the final release: unbound, never an error", async () => {
    const w = open()
    w.session("ses_a", X, ms(10.5), "Run tests")
    const { started } = w.call(10, "one", "ses_a")
    w.claim(20, "Other fact")
    const hx = w.issue(X)
    w.hooks.batch = () => { w.hooks.batch = undefined; w.db.query("UPDATE ledger SET data=json_set(data,'$.data.semantic_v1',json('{}')) WHERE id=?").run(started.id) }
    const body = await w.page(hx)
    expect(w.calls.batches).toEqual([1])
    expect(kinds(body)).toContain("note:Run tests")
    expect(starts(body)).toEqual([])
    expect(w.reported).toEqual([])
  })

  test("a row written after L0 is beyond the boundary and is not in the page", async () => {
    const w = open(), hx = paged(w)
    w.hooks.list = () => { w.hooks.list = undefined; w.claim(500, "Written after the boundary") }
    const pages = await w.walk(hx)
    expect(JSON.stringify(pages[0])).not.toContain("Written after the boundary")
    const later = await w.walk(hx)
    expect(JSON.stringify(later)).toContain("Written after the boundary")
  })
})

// ---- L0 is ONE real Store read transaction -----------------------------------------------------------------------------------------------

/** What a statement of the Store connection does is chosen per test: the end of the owned read (`commit`: the RELEASE of its own savepoint name, ADR-016), ROLLBACK, the nested owner snapshot's RELEASE and ROLLBACK TO, and what `inTransaction` says. */
type Fault = { commit: boolean; rollback: "ok" | "throw" | "ends-then-throw"; release: number; rollbackTo: number; retired: number; statements: string[] }
const faulty = (fault: Fault) => (raw: RetirableSQL): RetirableSQL => ({
  retire: () => { fault.retired++; raw.retire() },
  get inTransaction(): boolean { return raw.inTransaction as boolean },
  exec: sql => {
    fault.statements.push(sql)
    if (sql.startsWith("RELEASE loom_owner_txn_") && fault.commit) throw new Error("CANARY /home/secret ses_leak")
    if (sql === "ROLLBACK" && fault.rollback === "throw") throw new Error("CANARY /home/secret ses_leak")
    if (sql === "ROLLBACK" && fault.rollback === "ends-then-throw") { raw.exec("ROLLBACK"); throw new Error("CANARY /home/secret ses_leak") }
    // The next `n` such statements fail: the scan of L0 is the first owner snapshot of the answer, so later snapshots (the final release) run normally.
    if (sql === "RELEASE loom_owner_read" && fault.release > 0) { fault.release--; throw new Error("CANARY /home/secret ses_leak") }
    if (sql.startsWith("ROLLBACK TO loom_owner_read") && fault.rollbackTo > 0) { fault.rollbackTo--; throw new Error("CANARY /home/secret ses_leak") }
    return raw.exec(sql)
  },
  prepare: sql => raw.prepare(sql),
})
/** The owned read's own savepoint (ADR-016); the nested owner snapshots keep `loom_owner_read`. */
const OPEN = /^SAVEPOINT loom_owner_txn_\d+$/
const noFault = (): Fault => ({ commit: false, rollback: "ok", release: 0, rollbackTo: 0, retired: 0, statements: [] })

describe("L0 (ARS-023 B2 step 1): b and the provisional candidates come from ONE real SQLite read transaction, confirmed closed before the first await", () => {
  /** X with an earlier call to child a whose finish has NO reported-child mark: not a candidate in the snapshot. */
  function unmarkedCall(w: World) {
    w.session("ses_a", X, ms(10.5), "Run tests")
    const { finished } = w.call(10, "one", "ses_a", null)
    for (let i = 0; i < 55; i++) w.claim(-200 + i, `Claim ${i}`) // older than the call, so the call is on the first page
    return { finished, hx: w.issue(X) }
  }

  test("the candidate scan runs inside the connection's transaction, and the connection is free again at the first await", async () => {
    const w = open(), hx = paged(w)
    await w.page(hx)
    expect(w.l0InTransaction).toBe(true)
    expect(w.openAtAwait.length).toBeGreaterThan(0)
    expect(w.openAtAwait.every(open => open === false)).toBe(true)
    expect(w.raw.inTransaction).toBe(false)
  })

  test("a second WAL writer commits a reported-child mark BETWEEN the boundary read and the scan: the snapshot does not see it, so the finish is no candidate; the next answer's snapshot does", async () => {
    const w = open(), { finished, hx } = unmarkedCall(w)
    let visible: { inside: number; elsewhere: number } | undefined
    const count = (db: { query(sql: string): { get(): unknown } }) => (db.query("SELECT COUNT(*) AS n FROM session_lifetime_mark WHERE role='reported-child'").get() as { n: number }).n
    w.hooks.l0 = () => {
      w.hooks.l0 = undefined
      w.markElsewhere(finished.id, "ses_a")
      visible = { inside: count(w.db), elsewhere: count(w.writer().db) }
    }
    const body = await w.page(hx)
    // The writer really committed, on another connection, and this connection's open snapshot really does not see it.
    expect(visible).toEqual({ inside: 0, elsewhere: 1 })
    expect(w.calls.batches).toEqual([])
    expect(dispatchOf(body)).toEqual({ outcome: "completed", reported_recipient: null })
    const next = await w.page(hx)
    expect(w.calls.batches).toEqual([1])
    expect(idOf(w, dispatchOf(next).reported_recipient!.handle)).toBe("ses_a")
  })

  test("a row a second writer commits between the boundary read and the scan, early enough to sort WITHIN the first page, is not in this answer's first page; the next answer's first page has it", async () => {
    const w = open(), { hx } = unmarkedCall(w)
    w.hooks.l0 = () => { w.hooks.l0 = undefined; w.writeClaimElsewhere(-190, "Late row that sorts early") }
    const first = await w.page(hx)
    expect(JSON.stringify(first)).not.toContain("Late row that sorts early")
    // It would sort inside the first page: the next answer, whose own boundary is after it, shows it there.
    const next = await w.page(hx)
    expect(JSON.stringify(next)).toContain("Late row that sorts early")
    expect(next.occurrences.length).toBe(first.occurrences.length)
  })

  test("a transaction somebody else owns is never joined, committed or rolled back, and after the refusal NO Store statement is run, not even the projection's: nothing is awaited and every outcome, with its continuation, is the release block's", async () => {
    const w = open(), hx = paged(w)
    const first = await w.page(hx) // a retained chain whose continuation the later requests use
    expect(first.continuation).not.toBeNull()
    const statements: string[] = []
    const exec = w.raw.exec.bind(w.raw), prepare = w.raw.prepare.bind(w.raw)
    w.raw.exec("BEGIN")
    w.raw.exec("CREATE TEMP TABLE foreign_marker(x)")
    ;(w.raw as { exec: (sql: string) => void }).exec = (sql: string) => { statements.push(sql); return exec(sql) }
    ;(w.raw as { prepare: (sql: string) => unknown }).prepare = (sql: string) => { statements.push(sql); return prepare(sql) }
    const calls = () => [w.calls.get.length, w.calls.list.length, w.calls.snapshots.length, w.calls.batches.length, w.calls.issued.length, w.calls.releases]
    const before = calls(), unread = w.unread.length
    try {
      // First page: the journal rule. A retained continuation with the handle current: Interrupted, and the rows shown stay. An O3 continuation: the journal rule.
      expect(await w.ask(hx), "first page").toEqual(rule())
      expect(await w.ask(hx, first.continuation), "retained continuation").toEqual({ status: "interrupted" })
      expect(await w.answer({ handle: hx, instanceContinuation: true }), "O3 continuation").toEqual(rule())
      // A handle that is no longer current outranks Interrupted (step 6), and an unknown continuation is unavailable before anything runs.
      expect(await w.ask("0".repeat(64)), "unknown handle").toEqual({ status: "unavailable" })
      expect(await w.ask(hx, "not-a-continuation"), "unknown continuation").toEqual({ status: "unavailable" })
      expect(statements, "no Store statement at all").toEqual([])
      expect(calls(), "no host read, issuance or projection read").toEqual(before)
      // The release block alone decided the two requests that reached L0 (first page, retained page); the O3 continuation takes no L0 (its own observation is
      // refused by the same guard and answers the journal rule with no projection call), and the unknown handle and continuation are answered before any answer
      // starts. One fixed report per refusal.
      expect(w.unread.length - unread).toBe(2)
      expect(w.unread.slice(unread).map(input => input.after !== undefined)).toEqual([false, true])
      expect(w.reported).toEqual([TIMELINE_FAILED_MESSAGE, TIMELINE_FAILED_MESSAGE, TIMELINE_FAILED_MESSAGE])
    } finally {
      ;(w.raw as { exec: unknown }).exec = exec
      ;(w.raw as { prepare: unknown }).prepare = prepare
    }
    // The foreign transaction is intact: still open, its own work still there, and it is ended only by its owner.
    expect(w.raw.inTransaction).toBe(true)
    expect(w.raw.prepare("SELECT COUNT(*) AS n FROM foreign_marker").get()).toEqual({ n: 0 })
    w.raw.exec("ROLLBACK")
    expect(w.bridge.retired()).toBe(false)
    // The continuation was never consumed: once the connection is free the same chain pages on.
    expect((await w.page(hx, first.continuation)).occurrences.length).toBeGreaterThan(0)
    expect((await w.page(hx)).occurrences.length).toBeGreaterThan(0)
  })

  test("a refused L0 for a request whose handle was superseded is not Interrupted: the release block says the journal rule, still with no Store statement", async () => {
    const w = open(), hx = paged(w)
    const first = await w.page(hx)
    replace(w, X)
    w.raw.exec("BEGIN")
    const statements: string[] = []
    const exec = w.raw.exec.bind(w.raw), prepare = w.raw.prepare.bind(w.raw)
    ;(w.raw as { exec: (sql: string) => void }).exec = (sql: string) => { statements.push(sql); return exec(sql) }
    ;(w.raw as { prepare: (sql: string) => unknown }).prepare = (sql: string) => { statements.push(sql); return prepare(sql) }
    try {
      expect(await w.ask(hx, first.continuation)).toEqual(rule())
      expect(statements).toEqual([])
    } finally {
      ;(w.raw as { exec: unknown }).exec = exec
      ;(w.raw as { prepare: unknown }).prepare = prepare
      w.raw.exec("ROLLBACK")
    }
  })

  test("an owned read whose RELEASE fails and whose rollback confirms the end is refused before any await and retires nothing; the next answer is a page", async () => {
    const fault = noFault(), w = new World({ adapter: faulty(fault) }); worlds.push(w)
    const hx = paged(w)
    Object.assign(fault, { commit: true })
    w.calls.get.length = 0
    expect(await w.ask(hx)).toEqual(rule())
    expect([w.calls.get.length, w.calls.list.length, w.calls.batches.length]).toEqual([0, 0, 0])
    expect([fault.retired, w.bridge.retired(), w.raw.inTransaction]).toEqual([0, false, false])
    expect(w.reported).toEqual([TIMELINE_FAILED_MESSAGE])
    Object.assign(fault, { commit: false })
    expect((await w.page(hx)).occurrences.length).toBeGreaterThan(0)
  })

  test("a RELEASE and a ROLLBACK that both fail, or a rollback that ends and then throws: the first is contained (retired once, latched) and the second confirmed; neither awaits anything", async () => {
    for (const rollback of ["throw", "ends-then-throw"] as const) {
      const fault = noFault(), w = new World({ adapter: faulty(fault) }); worlds.push(w)
      const hx = paged(w)
      Object.assign(fault, { commit: true, rollback })
      w.calls.get.length = 0
      const answer = await w.ask(hx)
      expect(answer.status === "page" || answer.status === "changed", rollback).toBe(false)
      expect([w.calls.get.length, w.calls.list.length, w.calls.batches.length], rollback).toEqual([0, 0, 0])
      expect([fault.retired, w.bridge.retired()], rollback).toEqual(rollback === "throw" ? [1, true] : [0, false])
      expect(JSON.stringify(w.reported)).not.toMatch(/CANARY|secret|ses_/)
      if (rollback === "throw") {
        // Latched for good: every later answer fails closed with nothing awaited, and the shared connection says so itself.
        const later = await w.ask(hx)
        expect(later.status === "page").toBe(false)
        expect(w.calls.get.length).toBe(0)
        expect(() => w.raw.exec("SELECT 1")).toThrow()
      }
    }
  })

  test("a failed RELEASE and a failed ROLLBACK TO inside the candidate scan are swallowed by the snapshot helper, but the transaction is confirmed closed before the first await: no candidate, nothing retired, X's own admission still decides", async () => {
    const fault = noFault(), w = new World({ adapter: faulty(fault) }); worlds.push(w)
    const { hx } = unmarkedCall(w)
    w.session("ses_a2", X, ms(11), "Other")
    Object.assign(fault, { release: 1, rollbackTo: 1 })
    w.hooks.l0 = () => { w.hooks.l0 = undefined }
    w.openAtAwait.length = 0
    const answer = await w.ask(hx)
    expect(fault.statements).toContain("RELEASE loom_owner_read")
    expect(fault.statements.some(sql => sql.startsWith("ROLLBACK TO loom_owner_read"))).toBe(true)
    expect(w.openAtAwait.length).toBeGreaterThan(0)
    expect(w.openAtAwait.every(open => open === false)).toBe(true)
    expect([fault.retired, w.bridge.retired(), w.raw.inTransaction]).toEqual([0, false, false])
    expect(w.calls.batches).toEqual([]) // the scan failed: no candidate exists to ask about
    expect(answer.status).not.toBe("changed")
    expect(JSON.stringify(w.reported)).not.toMatch(/CANARY|secret|ses_/)
    // X's refusal still outranks that failure.
    w.hidden.add(X)
    expect(await w.ask(hx)).toEqual(rule({ created: w.rows.get(X)!.created }))
    w.hidden.delete(X)
    expect((await w.page(hx)).occurrences.length).toBeGreaterThan(0)
  })

  test("a tracked answer runs three exact-name transactions, one after the other: L0 (the boundary and the schema state), the issuance (the scan nested inside it), then the final read L_f; an O3 continuation takes only the issuance's", async () => {
    const w = open(), hx = paged(w)
    const statements: string[] = []
    const exec = w.raw.exec.bind(w.raw)
    ;(w.raw as { exec: (sql: string) => void }).exec = (sql: string) => { statements.push(sql); return exec(sql) }
    try {
      await w.answer({ handle: hx, instanceContinuation: true })
      // The continuation's one transaction is the issuance's: the owned read's savepoint and the RELEASE of that exact name, nothing else.
      expect(statements).toHaveLength(2)
      expect(statements[0]).toMatch(OPEN)
      expect(statements[1]).toBe(statements[0]!.replace("SAVEPOINT", "RELEASE"))
      statements.length = 0
      await w.page(hx)
      const opens = statements.flatMap((sql, i) => OPEN.test(sql) ? [i] : [])
      expect(opens, "L0, the issuance and L_f").toHaveLength(3)
      const names = opens.map(i => statements[i]!.slice("SAVEPOINT ".length))
      expect(new Set(names).size, "each owned read has a name of its own").toBe(3)
      const ends = names.map(name => statements.indexOf(`RELEASE ${name}`))
      for (const [i, end] of ends.entries()) expect(end, `${names[i]} is released by its exact name`).toBeGreaterThan(opens[i]!)
      // One after the other, never nested: each is released before the next one opens.
      expect(opens[0]).toBe(0)
      expect(ends[0]).toBeLessThan(opens[1]!)
      expect(ends[1]).toBeLessThan(opens[2]!)
      // L0 reads the boundary and the schema state: no owner snapshot of the projection nests inside it.
      expect(statements.slice(opens[0]! + 1, ends[0]), "L0 nests no scan").toEqual([])
      // L0′: the scan's own savepoints (loom_owner_read) nest inside the ISSUANCE, balanced and all released before its own RELEASE.
      const inside = statements.slice(opens[1]! + 1, ends[1])
      expect(inside.length).toBeGreaterThan(0)
      expect(inside.every(sql => sql === "SAVEPOINT loom_owner_read" || sql === "RELEASE loom_owner_read")).toBe(true)
      expect(inside.filter(sql => sql.startsWith("SAVEPOINT")).length).toBe(inside.filter(sql => sql.startsWith("RELEASE")).length)
      // L_f contains no other owned transaction.
      expect(statements.slice(opens[2]! + 1, ends[2]).some(sql => OPEN.test(sql)), `${names[2]} nests no owned read`).toBe(false)
      // No BEGIN, COMMIT or ROLLBACK anywhere, and the last statement is L_f's own release.
      expect(statements.some(sql => sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK" || sql.startsWith("ROLLBACK TO"))).toBe(false)
      expect(statements.at(-1)).toBe(`RELEASE ${names[2]}`)
    } finally { (w.raw as { exec: (sql: string) => void }).exec = exec }
  })
})

// ---- changed and retry --------------------------------------------------------------------------------------------------------------

describe("a changed view and its retry", () => {
  test("after a changed answer the old handle and its continuations stay changed; the new handle's first page is the retry, and its own continuation pages", async () => {
    const w = open(), h0 = paged(w)
    const old = await w.page(h0)
    const h1 = replace(w, X)
    expect(await w.ask(h0)).toEqual({ status: "changed" })
    expect(await w.ask(h0, old.continuation)).toEqual({ status: "changed" })
    // The old continuation was issued under the old handle: the new handle of the same Session cannot open it. That is step 1 (ARS-025 section 5, "Exact
    // binding first"), decided before any read, and not a changed view.
    expect(await w.ask(h1, old.continuation)).toEqual({ status: "unavailable" })
    // The new lifetime shows only its own facts (the old lifetime's are a different Session's and are never sent).
    for (let i = 0; i < 55; i++) w.claim(700 + i, `New ${i}`)
    const fresh = await w.page(h1)
    expect(fresh.session.handle).toBe(h1)
    expect(JSON.stringify(fresh)).not.toContain("Claim 0")
    expect(fresh.continuation).not.toBeNull()
    expect((await w.page(h1, fresh.continuation)).occurrences.length).toBeGreaterThan(0)
  })

  test("a change in flight (X superseded during the host batches) is changed, and the retry on the new handle is a page whose first call is unbound only by evidence", async () => {
    const w = open(), hx = paged(w)
    let replacement = ""
    w.hooks.batch = () => { w.hooks.batch = undefined; replacement = replace(w, X) }
    expect(await w.ask(hx)).toEqual({ status: "changed" })
    const retry = await w.page(replacement)
    expect(retry.session.handle).toBe(replacement)
    expect(w.reported).toEqual([])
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
    expect(shown).toEqual(Array.from({ length: 130 }, (_, i) => `ses_k${pad(129 - i)}`)) // newest first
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
    expect(bound).toEqual(Array.from({ length: 51 }, (_, i) => `ses_k${pad(50 - i)}`)) // newest call first
    // Every child is bound by its call, so no child has a note.
    expect(pages.flatMap(p => notes(p))).toEqual([])
    expect(pages.every(p => p.family === "links")).toBe(true)
  })

  test("the owner imports neither the private lookup nor its batch size, and still batches by the lookup's own limit with the lookup's own candidate shape", async () => {
    expect(SNAPSHOT_IDS).toBe(DISPATCH_BATCH_SIZE)
    // The candidate the owner hands `source.recipients` is the lookup's `DispatchCandidate`, derived from the reader's operation: the same type in both directions (the typecheck is the proof).
    type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
    const sameShape: Same<Parameters<TimelineSource["recipients"]>[1], readonly DispatchCandidate[]> = true
    expect(sameShape).toBe(true)
    // Exactly one full batch is ONE snapshot of 50, not 50 and an empty one; 51 above is 50 and 1.
    const w = open()
    w.children(X, 50, i => ms(1000 + i))
    for (let i = 0; i < 50; i++) w.call(1 + 2 * i, `n${pad(i)}`, `ses_k${pad(i)}`)
    const pages = await w.walk(w.issue(X))
    expect(w.calls.batches).toEqual(pages.map(() => 50))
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
    expect(kinds(body)).toEqual(["tool-finished", "tool-started", "claim"]) // newest first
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
    expect(kinds(body)).toEqual(["claim", "tool-finished", "tool-started"]) // newest first
    expect(dispatchOf(body)).toEqual({ outcome: "completed", reported_recipient: null })
    expect(w.calls.list.at(-1)).toBe(X)
    expect(w.calls.snapshots.at(-1)).toEqual([X])
    expect(w.calls.issued.at(-1)).toEqual([X])
    expect(w.calls.batches).toEqual([])
    // The family size must not leak, as a number or a word. (A bare substring match would also hit a random hex handle that happens to contain "2001".)
    const numbers = (value: unknown): unknown[] => typeof value === "number" ? [value] : typeof value === "object" && value !== null ? Object.values(value).flatMap(numbers) : []
    expect(numbers(body).filter(n => n === 2000 || n === 2001)).toEqual([])
    expect(JSON.stringify(body)).not.toMatch(/\b(2000|2001)\b/)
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
  test("the owner imports no mark, fingerprint, classification, journal fallback or witness module, and the route composition and the O3 owner import it", () => {
    const root = join(import.meta.dir, "..")
    const text = readFileSync(join(root, "src", "session-timeline-owner.ts"), "utf8")
    const imported = [...text.matchAll(/from "\.\/([a-z-]+)\.js"/g)].map(m => m[1]).sort()
    // The private reported-recipient lookup is not among them: the reader alone imports it (ARS-023 D18). The owner names the shared reader's TYPES only and takes the batch limit from the pure `SNAPSHOT_IDS`.
    expect(imported).toEqual(["dispatch-recipient", "engineering-history", "foreign-history", "native-family-inventory", "native-session-loss", "placement-admission", "placement-reader",
      "session-catalog", "session-journal", "session-registry", "session-roots-catalog"])
    const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")
    expect(code.match(/^import .* from "\.\/placement-reader\.js"$/gm)).toEqual(['import type { RecipientsResult, SharedReader } from "./placement-reader.js"']) // type-only: no binder, no reader value
    expect(code.match(/^import .* from "\.\/placement-admission\.js"$/gm)).toEqual(['import { SNAPSHOT_IDS } from "./placement-admission.js"'])
    expect(code).not.toMatch(/dispatch-recipient-lookup|DISPATCH_BATCH_SIZE|readReportedRecipients|bindPlacementReader|placement-qualification/)
    expect(code).not.toMatch(/session_lifetime_mark|\.retire\(|createHmac|classifyFresh|classifyRecipientLifetime|session-witness|JournalRule|O3 body/)
    const sources = readdirSync(join(root, "src"), { recursive: true, withFileTypes: true }).filter(e => e.isFile() && e.name.endsWith(".ts")).map(e => join(e.parentPath, e.name))
    // The importers are the O3 witness owner, which takes the refusal record's TYPE only (ARS-025 12.5), and the route composition (12.1), which builds this owner once.
    const importers = sources.filter(file => /from "\.\/session-timeline-owner\.js"/.test(readFileSync(file, "utf8"))).sort()
    expect(importers.map(file => file.slice(file.indexOf("src/")))).toEqual(["src/dashboard-routes.ts", "src/session-witness-access.ts"])
    expect(readFileSync(importers[1]!, "utf8").match(/^import .* from "\.\/session-timeline-owner\.js"$/gm)).toEqual(['import type { RefusedRecord } from "./session-timeline-owner.js"'])
    // Only the route composition builds one: no listener, plugin or journal names it.
    for (const entry of ["plugin.ts", "dashboard-listener.ts", "session-journal.ts"]) expect(readFileSync(join(root, "src", entry), "utf8")).not.toContain("session-timeline-owner")
    expect(readFileSync(join(root, "server.ts"), "utf8")).not.toContain("session-timeline-owner")
  })
})

// ---- ADR-016 at the owner: the Timeline's three owned reads on the real Store, with a second connection as the independent writer ---------

describe("ADR-016: the Timeline owner reads through Store.ownerRead and is refused by a connection that is not free", () => {
  const BOUNDARY = "SELECT seq FROM sqlite_sequence WHERE name = 'ledger'"
  /** A world on the fault-injecting adapter, with the Store's containment counted. */
  function hooked() {
    let h!: Hooked
    const w = new World({ adapter: raw => { h = hookedAdapter(raw); return h.shared } }); worlds.push(w)
    return { w, h, containment: spyContainment(w.store), file: join(w.dir, "ledger.sqlite") }
  }
  /** Every owner path that can meet a connection that is not free: the first page, a retained continuation, an O3 continuation, a superseded and an unknown handle and continuation. */
  async function everyPath(w: World, hx: string, continuation: string) {
    return [
      await w.ask(hx), await w.ask(hx, continuation), await w.answer({ handle: hx, instanceContinuation: true }),
      await w.ask("0".repeat(64)), await w.ask(hx, "not-a-continuation"),
    ]
  }
  const REFUSED: TimelineHandover[] = [rule(), { status: "interrupted" }, rule(), { status: "unavailable" }, { status: "unavailable" }]

  const conditions: Array<[string, (f: ReturnType<typeof hooked>) => void, undo?: (f: ReturnType<typeof hooked>) => void]> = [
    ["BEGIN IMMEDIATE with an uncommitted INSERT", f => { f.h.real.exec("BEGIN IMMEDIATE"); f.h.real.prepare("INSERT INTO actions(id,data) VALUES(?,?)").run("uncommitted", "{}") }, f => f.h.real.exec("ROLLBACK")],
    ["inTransaction undefined", f => { f.h.hooks.state = () => undefined }, f => { f.h.hooks.state = undefined }],
    ["a throwing inTransaction getter", f => { f.h.hooks.state = () => { throw injected() } }, f => { f.h.hooks.state = undefined }],
    ["a retired adapter", f => f.h.shared.retire()],
  ]
  for (const [kind, apply, undo] of conditions) {
    test(`${kind}: every path is the owner's refusal with no Store statement at all (hPre included), no containment, and nothing of the other transaction is in an answer`, async () => {
      const f = hooked(), hx = paged(f.w)
      const first = await f.w.page(hx)
      expect(first.continuation).not.toBeNull()
      const committed = committedActions(f.file)
      apply(f)
      f.h.trace.length = 0
      const retired = f.h.retires()
      expect(await everyPath(f.w, hx, first.continuation!)).toEqual(REFUSED)
      expect(f.h.trace, "no Store statement of any kind").toEqual([])
      expect(f.containment.calls).toBe(0)
      expect(f.h.retires()).toBe(retired) // the owner never retires: the refusal is not a fault of the connection
      expect(f.w.bridge.retired()).toBe(false)
      expect(JSON.stringify(f.w.reported)).not.toMatch(/CANARY|ses_|uncommitted/)
      expect(committedActions(f.file)).toBe(committed) // an uncommitted row is still uncommitted for everyone else
      if (undo === undefined) return // a retired connection stays retired
      if (kind.startsWith("BEGIN")) expect(f.h.shared.inTransaction).toBe(true) // the other transaction is still open, and ended only by its owner
      undo(f)
      expect(committedActions(f.file)).toBe(committed) // and its row was never committed by anybody
      expect((await f.w.page(hx, first.continuation)).occurrences.length).toBeGreaterThan(0) // the connection was not damaged: the same chain pages on
      expect(f.h.retires()).toBe(retired)
    })
  }

  test("a free adapter that cannot be retired: no SAVEPOINT, RELEASE, ROLLBACK or BEGIN, only the bridge's hPre read, no containment; every answer is the refusal", async () => {
    const f = hooked(), hx = paged(f.w)
    const first = await f.w.page(hx)
    delete (f.h.shared as { retire?: unknown }).retire
    f.h.trace.length = 0
    expect(await everyPath(f.w, hx, first.continuation!)).toEqual(REFUSED)
    expect(f.h.trace.length, "the answers that reach the registry do read hPre").toBeGreaterThan(0)
    expect(f.h.trace.filter(sql => sql !== BOUNDARY), "nothing but the boundary read").toEqual([])
    expect(f.containment.calls).toBe(0)
    expect(f.h.shared.inTransaction).toBe(false)
    expect(JSON.stringify(f.w.reported)).not.toMatch(/CANARY|ses_/)
  })

  test("the issuance's own end fails after the registry was written: the effects survive, no handle or body of the dropped answer is published, and the next answer finds the same generations", async () => {
    const f = hooked(), hx = normal(f.w)
    expect(f.w.registry.size()).toEqual({ ids: 1, generations: 1 }) // only X: the children are issued by the answer
    const issued = f.w.calls.issued.length, unread = f.w.unread.length, releases = f.w.calls.releases
    f.h.hooks.exec = sql => { if (/^RELEASE loom_owner_txn_\d+$/.test(sql) && f.w.calls.issued.length > issued) throw injected() }
    const dropped = await f.w.ask(hx)
    f.h.hooks.exec = undefined
    expect(f.w.calls.issued.length).toBe(issued + 1) // the issuance ran, inside the owned read whose end then failed
    expect(dropped).toEqual(rule()) // the failed decision is a stopped answer, decided with no projection read
    expect(JSON.stringify(dropped)).not.toMatch(/[0-9a-f]{20,}|ses_/)
    expect(f.w.calls.releases).toBe(releases) // the projection never saw the dropped issuance's references
    expect(f.w.unread.length).toBe(unread + 1)
    expect(f.w.registry.size(), "the issuance stays: the registry is the owner's and is not reverted").toEqual({ ids: 4, generations: 4 })
    expect(f.containment.calls).toBe(0) // the fallback ROLLBACK confirmed the end
    expect(f.h.retires()).toBe(0)
    expect(JSON.stringify(f.w.reported)).not.toContain(SECRET)
    // The next answer re-issues nothing new and shows the handles that issuance created.
    const again = await f.w.page(hx)
    expect(f.w.registry.size()).toEqual({ ids: 4, generations: 4 })
    const handles = notes(again).map(n => n.child.handle).concat(starts(again).map(o => dispatchOf({ ...again, occurrences: [o] }).reported_recipient!.handle))
    expect(handles.length).toBeGreaterThan(0)
    for (const handle of handles) expect(f.w.registry.resolve(handle)).toBeDefined()
  })
})

describe("ADR-016: a second writer at EVERY read point of the Timeline's final read L_f changes nothing of this answer", () => {
  /** X with a call whose finish has no reported-child mark and a few claims; the writer's mark makes that finish a reported one. */
  const scene = (w: World) => {
    w.session("ses_a", X, ms(10.5), "Run tests")
    const { finished } = w.call(10, "one", "ses_a", null)
    for (let i = 0; i < 4; i++) w.claim(100 + i, `Claim ${i}`)
    // A row of X with no author mark yet: its attribution is whatever the marks say when the final read reads them.
    const unmarked = at(104, () => w.store.record(actor(X), undefined, { kind: "claim", statement: "Unmarked row" }, { provenance: "explicit" }))
    return { finished, unmarked, hx: w.issue(X) }
  }
  /** What the answer says, without the random tokens it mints (entry handles and continuations differ between two answers to one question). */
  const said = (answer: unknown) => JSON.stringify(answer).replace(/[0-9A-Za-z_-]{40,}/g, "H")
  type Made = ReturnType<typeof scene>
  /**
   * One second-writer commit, with a way to look for exactly the row it inserts through a connection of its own (not the world's two): how many rows of exactly that
   * description are committed. Every one of them changes the answer when it is committed BEFORE the answer starts (that is B). `inLf`: whether it still can once L0 has
   * frozen the boundary and the candidates, i.e. whether L_f reads it: a mark of a row at or below the boundary can, a mark of a finish (the candidate set is frozen) and a
   * later row (above the boundary) cannot.
   */
  type Peer = { name: string; inLf: boolean; write: (w: World, made: Made) => void; rows: (db: Database, w: World, made: Made) => number }
  const peers: Peer[] = [
    {
      name: "X's author mark of a row that had none", inLf: true,
      write: (w, { unmarked }) => {
        const { db } = w.writer()
        const seq = (db.query("SELECT seq FROM ledger WHERE id=?").get(unmarked.id) as { seq: number }).seq
        db.query("INSERT INTO session_lifetime_mark(subject,subject_id,role,session_id,fp,key_id,kind,basis,ledger_hw) VALUES('ledger',?,'author',?,?,?,'direct','none',NULL)").run(seq, X, w.ev(X).fp, KEY_ID)
      },
      rows: (db, w, { unmarked }) => (db.query("SELECT count(*) AS n FROM session_lifetime_mark WHERE subject='ledger' AND role='author' AND kind='direct' AND session_id=?1 AND fp=?2 AND key_id=?3 AND subject_id=(SELECT seq FROM ledger WHERE id=?4)")
        .get(X, w.ev(X).fp, KEY_ID, unmarked.id) as { n: number }).n,
    },
    {
      name: "a reported-child mark of the finish", inLf: false,
      write: (w, { finished }) => w.markElsewhere(finished.id, "ses_a"),
      rows: (db, w, { finished }) => (db.query("SELECT count(*) AS n FROM session_lifetime_mark WHERE subject='ledger' AND role='reported-child' AND kind='direct' AND fp=?1 AND key_id=?2 AND subject_id=(SELECT seq FROM ledger WHERE id=?3)")
        .get(w.ev("ses_a").fp, KEY_ID, finished.id) as { n: number }).n,
    },
    {
      name: "a late claim of X", inLf: false,
      write: w => { w.writeClaimElsewhere(-190, "Late row that sorts early") },
      rows: db => (db.query("SELECT count(*) AS n FROM ledger WHERE session_id=?1 AND data LIKE ?2").get(X, "%Late row that sorts early%") as { n: number }).n,
    },
  ]
  /**
   * One answer in a world of its own. The writer commits `before` the answer starts, or before the `point`-th statement of the final read, or never. `rows` is what an
   * independent connection finds of the writer's row before the answer starts and after it ends.
   */
  async function run(peer: Peer | undefined, when: { before: true } | { point: number } | undefined) {
    let h!: Hooked
    const w = new World({ adapter: raw => { h = hookedAdapter(raw); return h.shared } }); worlds.push(w)
    const made = scene(w), hx = made.hx
    const independent = <T>(look: (db: Database) => T): T => { const db = new Database(join(w.dir, "ledger.sqlite")); try { return look(db) } finally { db.close(true) } }
    const rows = () => (peer === undefined ? 0 : independent(db => peer.rows(db, w, made)))
    const before = rows()
    if (peer !== undefined && when !== undefined && "before" in when) peer.write(w, made)
    const written = rows()
    h.trace.length = 0
    const armed = peer !== undefined && when !== undefined && "point" in when ? atReadPoint(h, 3, when.point, () => peer.write(w, made)) : undefined
    const answer = await w.page(hx)
    return { answer: said(answer), page: answer.occurrences.length > 0, points: readPoints(h.trace), fired: armed?.fired() ?? false, rows: { before, written, after: rows() } }
  }
  for (const peer of peers) {
    test(`${peer.name}: the pre-commit answer A and the post-commit answer B are established apart; at every point the answer is exactly A or exactly B, a page every time, and the write is the one row that was inserted`, async () => {
      const A = await run(undefined, undefined)
      expect(A.page).toBe(true)
      expect(A.points.length, "L0, the issuance and L_f").toBe(3)
      // B: the writer has committed before the answer begins. The independent connection finds no such row before the write and exactly one after it.
      const B = await run(peer, { before: true })
      expect(B.rows, "the row is absent before the write and is exactly one row after it").toEqual({ before: 0, written: 1, after: 1 })
      expect(B.page).toBe(true)
      expect(B.answer, "committed before the answer starts, the write changes what is said: the control that A is not a fixture blind to it").not.toBe(A.answer)
      const total = A.points[2]!
      expect(total).toBeGreaterThan(1)
      const kinds: string[] = []
      for (let point = 1; point <= total; point++) {
        const result = await run(peer, { point })
        expect(result.fired, `point ${point} of ${total} is reached`).toBe(true)
        expect(result.page, `point ${point}: a page, not an unavailable or empty answer`).toBe(true)
        // The row was inserted by this commit and by nothing else: absent before the answer started, exactly one when it ended.
        expect(result.rows, `point ${point}`).toEqual({ before: 0, written: 0, after: 1 })
        expect([A.answer, B.answer], `point ${point}: exactly the pre-commit or the post-commit answer, never a third`).toContain(result.answer)
        kinds.push(result.answer === A.answer ? "A" : "B")
      }
      // Once the snapshot is fixed the write can only be A: B..B A..A.
      expect(kinds.join("")).toMatch(/^B*A*$/)
      expect(kinds.at(-1), "the last read point is after the snapshot was fixed").toBe("A")
      // The control: a write that can change the answer does change it when it lands before the snapshot, so "always A" is not a fixture that cannot see the write.
      if (peer.inLf) expect(kinds[0], "before the first read the write is in the snapshot").toBe("B"); else expect(new Set(kinds), "L0 and the issuance are past: L_f never reads this write").toEqual(new Set(["A"]))
    })
  }
})

// ---- ARS-025 section 5: exact handle binding of a retained continuation ---------------------------------------------------------------------

describe("ARS-025 section 5: a retained continuation opens only with exactly the handle it was issued under", () => {
  /** Everything the owner could have read, issued, released or asked of a dependency, as one comparable value. */
  const touched = (w: World) => JSON.stringify({ get: w.calls.get, list: w.calls.list, snapshots: w.calls.snapshots, batches: w.calls.batches, issued: w.calls.issued,
    releases: w.calls.releases, unread: w.unread.length, order: w.order })

  test("another generation of the SAME Session is unavailable before any read, never a loss, a changed view or a fallback; the handle it was issued under keeps its own answer", async () => {
    const w = open(), h0 = paged(w)
    const first = await w.page(h0)
    expect(first.continuation).not.toBeNull()
    const h1 = replace(w, X)
    expect(h1).not.toBe(h0)
    expect(idOf(w, h1), "the same Session ID, another generation").toBe(idOf(w, h0))
    const before = touched(w)
    expect(await w.ask(h1, first.continuation)).toEqual({ status: "unavailable" })
    expect(touched(w), "step 1 reads nothing, issues nothing and releases nothing").toBe(before)
    // A refused X is what the old binding read this as (an established loss: the journal rule). Nothing is read now, so there is no loss to find.
    w.hidden.add(X)
    expect(await w.ask(h1, first.continuation)).toEqual({ status: "unavailable" })
    expect(touched(w)).toBe(before)
    w.hidden.delete(X)
    expect(w.reported).toEqual([])
    // The handle it was issued under still gets the answer of its own window: a superseded generation of an admitted Session is a changed view (step 4).
    expect(await w.ask(h0, first.continuation)).toEqual({ status: "changed" })
  })

  test("a continuation of the NEW generation does not open with the superseded handle either, and each generation pages its own chain", async () => {
    const w = open(), h0 = paged(w)
    const h1 = replace(w, X)
    for (let i = 0; i < 55; i++) w.claim(700 + i, `New ${i}`)
    const fresh = await w.page(h1)
    expect(fresh.continuation).not.toBeNull()
    const before = touched(w)
    expect(await w.ask(h0, fresh.continuation)).toEqual({ status: "unavailable" })
    expect(touched(w)).toBe(before)
    const next = await w.page(h1, fresh.continuation)
    expect(next.occurrences.length).toBeGreaterThan(0)
    expect(next.session.handle).toBe(h1)
  })

  test("the normal retry is unaffected: an interrupted page is retried with the same handle and the same continuation, again and again", async () => {
    const w = open(), hx = paged(w)
    const first = await w.page(hx)
    w.getFails.add(X)
    for (let i = 0; i < 2; i++) expect(await w.ask(hx, first.continuation)).toEqual({ status: "interrupted" })
    w.getFails.delete(X)
    expect((await w.page(hx, first.continuation)).occurrences.length).toBeGreaterThan(0)
  })
})

// ---- ARS-025 section 12.9: the guarded block and the route's send are one synchronous turn ---------------------------------------------------

describe("ARS-025 section 12.9: the release guard and `send` are one synchronous turn", () => {
  /** The answer another route would give in the first microtask after the guard: a new lifetime of `id` (T4), through the real bridge and registry. */
  const supersedeNext = (w: World, id: string, log: string[]) => queueMicrotask(() => { replace(w, id); log.push(`superseded:${id}`) })
  /** The first time the owner's release asks about a handle that passes `which`: the release's own generation guard (nothing else asks the registry). */
  const armAtGuard = (w: World, which: (handle: string) => boolean, act: (handle: string) => void) => {
    const releases = w.calls.releases
    let fired = false
    w.hooks.current = handle => { if (w.calls.releases > releases && !fired && which(handle)) { fired = true; act(handle) } }
    return () => fired
  }

  test("X superseded by another route's answer in the first microtask after the guard: `send` already ran, with a page whose handle was current when it was written", async () => {
    const w = open(), hx = paged(w)
    const log: string[] = []
    const fired = armAtGuard(w, handle => handle === hx, () => { log.push("guard"); supersedeNext(w, X, log) })
    let currentAtWrite: boolean | undefined, sent: TimelineHandover | undefined
    await w.owner.page({ handle: hx }, answer => { log.push(`send:${answer.status}`); currentAtWrite = w.registry.current(hx); sent = answer })
    expect(fired()).toBe(true)
    expect(log, "the guard, then the write, and only then the other route's answer").toEqual(["guard", "send:page", `superseded:${X}`])
    expect(currentAtWrite).toBe(true)
    expect(sent!.status === "page" && sent!.body.session.handle).toBe(hx)
    // The supersession really happened (the control that the interleaving is real, not scheduled for nothing).
    expect(w.registry.current(hx)).toBe(false)
  })

  test("control: a consumer that writes after the owner's Promise settles writes a page whose handle is already superseded (the gap the hand-over closes)", async () => {
    const w = open(), hx = paged(w)
    const log: string[] = []
    armAtGuard(w, handle => handle === hx, () => supersedeNext(w, X, log))
    const answer = await w.ask(hx) // what a route would hold after `await`, had the owner returned it
    expect(answer.status).toBe("page")
    expect(w.registry.current(hx), "by the time an awaited answer is in hand, the other route's answer has run").toBe(false)
  })

  test("a child superseded in the microtask after its guard check: the page is sent first and every handle it names was current when written; the child is superseded only afterwards (V27b)", async () => {
    const w = open(), hx = normal(w)
    const log: string[] = []
    // The release asks about X first, then about each handle the page names: the first child handle is the guard under test.
    const fired = armAtGuard(w, handle => handle !== hx, handle => { log.push("guard"); supersedeNext(w, idOf(w, handle)!, log) })
    const currentAtWrite: Array<[string, boolean]> = []
    await w.owner.page({ handle: hx }, answer => {
      log.push(`send:${answer.status}`)
      if (answer.status !== "page") return
      for (const named of new Set(JSON.stringify(answer.body).match(/[0-9a-f]{64}/g) ?? [])) if (w.registry.resolve(named) !== undefined) currentAtWrite.push([named, w.registry.current(named)])
    })
    expect(fired()).toBe(true)
    expect(log).toEqual(["guard", "send:page", expect.stringMatching(/^superseded:ses_/)])
    expect(currentAtWrite.length, "the page names X and its children").toBeGreaterThanOrEqual(3)
    expect(currentAtWrite.filter(([, current]) => !current)).toEqual([])
    expect(currentAtWrite.some(([named]) => !w.registry.current(named)), "afterwards one of them is superseded").toBe(true)
  })

  test("V27b, the other half: the same supersession queued BEFORE the guard is seen by it, so nothing stale is sent (the plain unavailable answer on a first page, Interrupted on a later one)", async () => {
    const w = open(), hx = paged(w)
    const oldHandle = dispatchOf(await w.page(hx)).reported_recipient!.handle
    /** One request whose last host batch queues the other route's answer for the child: it runs before the owner resumes to its release. */
    const supersededBeforeGuard = async (continuation?: string | null) => {
      const log: string[] = []
      w.hooks.batch = () => { w.hooks.batch = undefined; supersedeNext(w, "ses_a", log) }
      const sent: TimelineHandover[] = []
      await w.owner.page({ handle: hx, ...(continuation == null ? {} : { continuation }) }, answer => { sent.push(answer) })
      expect(log).toEqual(["superseded:ses_a"])
      return sent
    }
    expect(await supersededBeforeGuard()).toEqual([{ status: "unavailable" }])
    // A later page continues a chain that was begun after the supersession, as the retry of a real viewer does.
    const first = await w.page(hx)
    expect(await supersededBeforeGuard(first.continuation)).toEqual([{ status: "interrupted" }])
    expect(JSON.stringify(first)).not.toContain(oldHandle)
  })

  describe("a handover that has begun is never repeated, whatever the diagnostics do", () => {
    for (const reporter of ["once", "always"] as const) {
      test(`a \`send\` that writes and then throws, with a reporter that throws ${reporter}: one handover, the throw is contained, and the call resolves`, async () => {
        const w = open(), hx = paged(w)
        w.reportThrows = reporter
        const writes: string[] = []
        await w.owner.page({ handle: hx }, answer => { writes.push(answer.status); throw new Error("SECRET connection reset after the write") })
        expect(writes, "written once, never again").toEqual(["page"])
        expect(w.reported, "the one failed handover was reported, once").toEqual([TIMELINE_FAILED_MESSAGE])
        // The owner is intact: the next request is a normal page.
        w.reportThrows = undefined
        expect((await w.ask(hx)).status).toBe("page")
      })

      test(`a dependency that fails before publication, with a reporter that throws ${reporter}: the unavailable answer is handed over once and the call resolves`, async () => {
        const w = open(), hx = paged(w)
        w.reportThrows = reporter
        w.projectionError = new RangeError("SECRET broken contract")
        const writes: string[] = []
        await w.owner.page({ handle: hx }, answer => { writes.push(answer.status) })
        expect(writes).toEqual(["unavailable"])
        expect(w.reported).toEqual([TIMELINE_CONTRACT_MESSAGE])
        // A refused placement is reported by a dependency's own catch inside the answer: the reporter failing there changes nothing either.
        w.projectionError = undefined
        w.reportThrows = reporter
        w.hooks.batch = () => { throw new Error("SECRET host batch failure") }
        const second: string[] = []
        await w.owner.page({ handle: hx }, answer => { second.push(answer.status) })
        expect(second).toHaveLength(1)
        expect(w.reported.length).toBeGreaterThan(1)
      })

    }

    test("an owner that ended and a `send` that throws: the one unavailable answer, handed over once, and the call resolves", async () => {
      const w = open(), hx = paged(w)
      const writes: string[] = []
      w.abort.abort()
      await w.owner.page({ handle: hx }, answer => { writes.push(answer.status); throw new Error("SECRET") })
      expect(writes).toEqual(["unavailable"])
    })
  })

  test("`send` is called exactly once for every outcome, including a dependency that throws and an owner that ended; a `send` that throws is reported once and never retried", async () => {
    const w = open(), hx = paged(w)
    const calls: string[] = []
    const record = (answer: TimelineHandover) => { calls.push(answer.status) }
    await w.owner.page({ handle: hx }, record)
    await w.owner.page({ handle: "nope" }, record)
    w.projectionError = new RangeError("SECRET /home/secret ses_leak")
    await w.owner.page({ handle: hx }, record)
    w.projectionError = undefined
    expect(calls).toEqual(["page", "unavailable", "unavailable"])
    expect(w.reported).toEqual([TIMELINE_CONTRACT_MESSAGE])
    w.reported.length = 0
    let throwing = 0
    await w.owner.page({ handle: hx }, () => { throwing++; throw new Error("SECRET connection reset /home/secret") })
    expect(throwing).toBe(1)
    expect(w.reported).toEqual([TIMELINE_FAILED_MESSAGE])
    // The owner ended before the block: the one unavailable answer, handed over once.
    w.abort.abort()
    const ended: TimelineHandover[] = []
    await w.owner.page({ handle: hx }, answer => { ended.push(answer) })
    expect(ended).toEqual([{ status: "unavailable" }])
  })
})

// ---- ARS-023 B8: the dispatch mode is decided on the first page, and a capability that is absent decides it ------------------------------------

describe("ARS-023 B8: a chain whose recipient lookup cannot run is outcomes-only for its whole life, whatever the tracking", () => {
  const OUTCOMES_ONLY = { family: "family-links", dispatch: "outcomes-only" } as const
  const RECIPIENTS = { family: "family-links", dispatch: "recipients" } as const
  /** `paged` plus enough claims for three pages, so a chain has a first page and two later ones. */
  function long(w: World) {
    const hx = paged(w)
    for (let i = 0; i < 60; i++) w.claim(-400 + i, `More ${i}`) // older still: the chain has a first page and two later ones
    return hx
  }
  const chain = async (w: World, hx: string) => {
    const pages: TimelinePage[] = []
    let continuation: string | undefined
    for (let guard = 0; guard < 10; guard++) {
      const body = await w.page(hx, continuation)
      pages.push(body)
      if (body.continuation === null) return pages
      continuation = body.continuation
    }
    throw new Error("the chain did not end")
  }

  test("K off (the fingerprint capability is absent): every page stores outcomes-only, signals a lookup that did not run, probes nothing and keeps every note", async () => {
    const w = open(); w.keyOn = false
    const hx = long(w)
    const pages = await chain(w, hx)
    expect(pages.length).toBeGreaterThanOrEqual(3)
    expect(w.positions.length, "every page but the last stores a position").toBe(pages.length - 1)
    for (const position of w.positions) expect(position.modes).toEqual(OUTCOMES_ONLY)
    // Not "a lookup that ran and found nothing": the owner says it did not run.
    for (const input of w.seen) expect(input.reads.lookups, "no successful empty lookup is ever signalled").toEqual({ status: "failed" })
    expect(w.calls.batches).toEqual([])
    expect(w.order).not.toContain("L0")
    expect(pages[0]!.family).toBe("links")
    expect(notes(pages[0]!).map(n => idOf(w, n.child.handle))).toEqual(["ses_a"])
    expect(dispatchOf(pages[0]!)).toEqual({ outcome: "completed", reported_recipient: null })
    // Not an error: nothing is reported and no page was interrupted.
    expect(w.reported).toEqual([])
    expect(pages.every(page => page.occurrences.length > 0)).toBe(true)
  })

  test("control, the capability present and K on: the same scene stores recipients on every page, asks the host and binds the recipient", async () => {
    const w = open()
    const hx = long(w)
    const pages = await chain(w, hx)
    expect(pages.length).toBeGreaterThanOrEqual(3)
    for (const position of w.positions) expect(position.modes).toEqual(RECIPIENTS)
    expect(w.calls.batches.length, "every page asks the host about the same candidates").toBeGreaterThanOrEqual(pages.length)
    expect(dispatchOf(pages[0]!).reported_recipient).not.toBeNull()
    expect(w.reported).toEqual([])
  })

  test("K on but the reader cannot take a recipient batch: the same outcomes-only chain, decided on the first page, and the later pages never ask the host again", async () => {
    const w = open()
    w.recipientsDown = true
    const hx = long(w)
    const pages = await chain(w, hx)
    expect(pages.length).toBeGreaterThanOrEqual(3)
    for (const position of w.positions) expect(position.modes).toEqual(OUTCOMES_ONLY)
    expect(w.calls.batches, "one refused batch on the first page, and none after").toEqual([1])
    expect(dispatchOf(pages[0]!)).toEqual({ outcome: "completed", reported_recipient: null })
    expect(notes(pages[0]!).map(n => idOf(w, n.child.handle))).toEqual(["ses_a"])
    expect(w.reported, "an absent capability is an outcome, not a reported failure").toEqual([])
  })

  test("the mode is the chain's, not the reader's present state: an outcomes-only chain stays outcomes-only when the reader recovers, with no probe and no interruption", async () => {
    const w = open()
    w.recipientsDown = true
    const hx = long(w)
    const first = await w.page(hx)
    w.recipientsDown = false
    const batches = w.calls.batches.length
    const second = await w.ask(hx, first.continuation)
    expect(second.status, "the chain continues; a recovered capability does not turn it into a recipients chain").toBe("page")
    expect(w.calls.batches.length).toBe(batches)
    for (const position of w.positions) expect(position.modes).toEqual(OUTCOMES_ONLY)
    expect(w.reported).toEqual([])
  })

  test("a recipients chain whose lookup cannot run on a later page (here: tracking is not available) is Interrupted and retried in the same mode: never an empty lookup that quietly unbinds", async () => {
    const w = open()
    const hx = long(w)
    const first = await w.page(hx)
    expect(w.positions[0]!.modes).toEqual(RECIPIENTS)
    w.keyOn = false
    expect(await w.ask(hx, first.continuation)).toEqual({ status: "interrupted" })
    expect(await w.ask(hx, first.continuation)).toEqual({ status: "interrupted" })
    w.keyOn = true
    expect((await w.ask(hx, first.continuation)).status).toBe("page")
    expect(w.reported).toEqual([])
  })
})

// ---- ARS-023 B8: the recipient capability is its own decision, and it gates the candidate selection and the host lookup --------------------

describe("ARS-023 B8: the recipient capability is independent of tracking and gates every optional operation", () => {
  const OUTCOMES_ONLY = { family: "family-links", dispatch: "outcomes-only" } as const
  const RECIPIENTS = { family: "family-links", dispatch: "recipients" } as const
  /** X with a child note but no dispatch call at all: there is nothing to look up, whatever the capability. */
  function bare(w: World) {
    w.session("ses_a", X, ms(10.5), "Run tests")
    for (let i = 0; i < 120; i++) w.claim(-300 + i, `Claim ${i}`) // older than the note, so the note is on the first page
    return w.issue(X)
  }
  /** X with a bound call and enough claims for three pages. */
  function long(w: World) {
    const hx = paged(w)
    for (let i = 0; i < 60; i++) w.claim(-400 + i, `More ${i}`) // older still: the chain has a first page and two later ones
    return hx
  }
  const chain = async (w: World, hx: string) => {
    const pages: TimelinePage[] = []
    let continuation: string | undefined
    for (let guard = 0; guard < 10; guard++) {
      const body = await w.page(hx, continuation)
      pages.push(body)
      if (body.continuation === null) return pages
      continuation = body.continuation
    }
    throw new Error("the chain did not end")
  }
  /** Nothing optional was asked: no candidate selection (L0's scan), no host batch, no recipient on any page. */
  const nothingOptionalAsked = (w: World, pages: TimelinePage[]) => {
    expect(w.order, "no candidate selection").not.toContain("L0")
    expect(w.order, "no host access").not.toContain("batch")
    expect(w.calls.batches).toEqual([])
    for (const input of w.seen) expect(input.reads.lookups).toEqual({ status: "failed" })
    expect(pages.flatMap(page => starts(page)).every(start => (start.fact as unknown as { dispatch: { reported_recipient: unknown } }).dispatch.reported_recipient === null)).toBe(true)
    expect(w.reported, "a disabled capability is an outcome, not a failure").toEqual([])
  }

  test("capability off, tracking ON, with candidates: zero candidate selection and zero host access, outcomes-only on every page, tracking still shown, notes and outcomes kept", async () => {
    const w = open()
    w.recipientsOn = false
    const hx = long(w)
    const pages = await chain(w, hx)
    expect(pages.length).toBeGreaterThanOrEqual(3)
    expect(pages.every(page => page.tracking)).toBe(true)
    expect(w.positions.length).toBe(pages.length - 1)
    for (const position of w.positions) expect(position.modes).toEqual(OUTCOMES_ONLY)
    nothingOptionalAsked(w, pages)
    expect(dispatchOf(pages[0]!)).toEqual({ outcome: "completed", reported_recipient: null })
    expect(notes(pages[0]!).map(n => idOf(w, n.child.handle))).toEqual(["ses_a"])
    expect(w.seen[0]!.subject, "tracking is not what was switched off").toBeDefined()
  })

  test("capability off, tracking ON, with no candidate at all: still no candidate selection, and still outcomes-only: an empty scan is not the capability", async () => {
    const w = open()
    w.recipientsOn = false
    const hx = bare(w)
    const pages = await chain(w, hx)
    expect(pages.length).toBeGreaterThanOrEqual(3)
    for (const position of w.positions) expect(position.modes).toEqual(OUTCOMES_ONLY)
    nothingOptionalAsked(w, pages)
    expect(notes(pages[0]!).map(n => idOf(w, n.child.handle))).toEqual(["ses_a"])
  })

  test("the mode is stable for the chain: the capability appearing on a later page changes nothing and asks nothing", async () => {
    const w = open()
    w.recipientsOn = false
    const hx = long(w)
    const first = await w.page(hx)
    w.recipientsOn = true
    const second = await w.ask(hx, first.continuation)
    expect(second.status).toBe("page")
    nothingOptionalAsked(w, [first, ...(second.status === "page" ? [second.body] : [])])
    for (const position of w.positions) expect(position.modes).toEqual(OUTCOMES_ONLY)
  })

  test("an owner built without the capability dependency is disabled: the default is absent", async () => {
    const w = new World({ recipientCapability: "omitted" }); worlds.push(w)
    const hx = long(w)
    const pages = await chain(w, hx)
    for (const position of w.positions) expect(position.modes).toEqual(OUTCOMES_ONLY)
    nothingOptionalAsked(w, pages)
  })

  test("the refusal handoff does not depend on the capability: disabled or omitted, a refused X is still the journal rule with its evidence, on a first and a later page, and nothing optional is asked", async () => {
    for (const how of ["off", "omitted"] as const) {
      const w = how === "omitted" ? new World({ recipientCapability: "omitted" }) : open()
      if (how === "omitted") worlds.push(w)
      else w.recipientsOn = false
      const hx = long(w)
      const first = await w.page(hx)
      const evidence = rule({ created: w.rows.get(X)!.created })
      w.hidden.add(X) // X's record is read and refused (it moved)
      expect(await w.ask(hx), how).toEqual(evidence)
      expect(await w.ask(hx, first.continuation), how).toEqual(evidence)
      w.hidden.delete(X)
      w.unplaced.add(X) // read, and refused by placement
      expect(await w.ask(hx), how).toEqual(evidence)
      w.unplaced.delete(X)
      nothingOptionalAsked(w, [first])
    }
  })

  test("capable, tracking on, no candidate: a lookup that ran and found nothing is a recipients chain, with no host access, whatever the reader's state; a reader that fails with candidates is not", async () => {
    const empty = open()
    empty.recipientsDown = true // nothing is asked of it, so it is not consulted
    const emptyPages = await chain(empty, bare(empty))
    for (const position of empty.positions) expect(position.modes).toEqual(RECIPIENTS)
    expect(empty.order, "the candidate selection ran").toContain("L0")
    expect(empty.calls.batches, "and found nothing to ask").toEqual([])
    for (const input of empty.seen) expect(input.reads.lookups).toEqual({ status: "ok", results: [] })
    expect(emptyPages.length).toBeGreaterThanOrEqual(3)
    const failing = open()
    failing.recipientsDown = true
    await chain(failing, long(failing))
    for (const position of failing.positions) expect(position.modes).toEqual(OUTCOMES_ONLY)
    expect(failing.calls.batches, "one refused batch, then none").toEqual([1])
    for (const input of failing.seen) expect(input.reads.lookups).toEqual({ status: "failed" })
    expect(failing.reported).toEqual([])
  })

  test("control: capable, tracking on, with candidates: the candidate selection runs, the host is asked on every page and the recipient binds", async () => {
    const w = open()
    const pages = await chain(w, long(w))
    for (const position of w.positions) expect(position.modes).toEqual(RECIPIENTS)
    expect(w.order).toContain("L0")
    expect(w.calls.batches.length).toBeGreaterThanOrEqual(pages.length)
    expect(dispatchOf(pages[0]!).reported_recipient).not.toBeNull()
  })

  test("the capability is read once per request and gates the later page too: a recipients chain whose capability is switched off is Interrupted, not an empty lookup", async () => {
    const w = open()
    const hx = long(w)
    const first = await w.page(hx)
    expect(w.positions[0]!.modes).toEqual(RECIPIENTS)
    const batches = w.calls.batches.length
    w.recipientsOn = false
    expect(await w.ask(hx, first.continuation)).toEqual({ status: "interrupted" })
    expect(w.calls.batches.length, "nothing was asked while disabled").toBe(batches)
    w.recipientsOn = true
    expect((await w.ask(hx, first.continuation)).status).toBe("page")
  })
})
