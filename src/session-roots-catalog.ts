import { randomBytes } from "node:crypto"
import type { NativeFamilyInventory } from "./native-family-inventory.js"
import { CONTINUATION_BOUND, releasedTitle, ROW_TARGET, SCAN_PAGE_BOUND, type CatalogCoverage, type PlacementVerdict, type SessionIdentity } from "./session-catalog.js"
import type { AdmittedRead, Evidence, LookupState, MarksSince, Observation, SessionRegistry } from "./session-registry.js"

/**
 * The owner side of the Session rail and of Session select (ARS-025 sections 1 and 2, over ARS-024 sections 2-6 and 13).
 *
 * ISOLATED PRODUCTION MODULE. Nothing imports it: no route, listener, plugin entry point or page uses it, and the flat discovery of
 * `createSessionCatalog` (`src/session-catalog.ts`) is untouched and still the live one. It is switched in only together with Timeline family
 * navigation, under ADR-014's slice holds and ARS-024's Confirmation. It adds no route, gate, scope or wire change beyond ARS-025.
 *
 * What it owns, and nothing else:
 *   page(continuation?)  one roots page: top-level Sessions in native order, each named by the generation handle that THIS answer's own
 *                        registry issuance returned and by the exact title of the native record that admitted it in this request;
 *   select(handle)       the handle-only fresh read of ARS-024 section 6: the title of the Session this very read admitted, "changed" for a
 *                        superseded lifetime, or unavailable.
 * It does not read the journal, Plans, Teams or the Store, never classifies attribution, and does not decide placement or the F2 lookup: both
 * are supplied (`RootsSource`). The roots read itself is `NativeFamilyInventory.roots`; the handles are the registry's. Nothing is kept
 * between requests except the continuation table (a random key for a native cursor), so no title, record, ID or handle outlives its answer.
 *
 * Adapter handoff (the accepting caller supplies `RootsSource`, and the one registry of the owner lifetime):
 *   snapshot   ONE ADR-011 placement snapshot acquired after the native reads of exactly the records given, in which the F2 ordinary lookup
 *              (ARS-024 section 8) also runs for the admitted IDs, giving each ID's `lookup` and its `captureFingerprint` evidence;
 *   decide     ONE synchronous Store read snapshot (ARS-024 section 3) in which hPost (the ledger high-water mark, read after the placement
 *              snapshot closed), every `marksSince` probe and the registry's own decision (`issueAnswer`) all run, and which is closed before
 *              `decide` returns. The catalog never holds it across an await, and `hPre` stays the registry's own read before each native read.
 * Both are synchronous. Until they exist, a caller can supply `lookup: "absent"` and null evidence: every generation is then unverified (T3)
 * and every handle stays valid until a creation time changes (ARS-024 L2).
 *
 * Continuations (ARS-025 section 1, "A dropped answer writes no continuation"). `heldPage` mints the key an answer names but writes no owner table: its
 * caller's `release()` stores it, and evicts the oldest past `CONTINUATION_BOUND`, as the last step of its final guarded release. `page` is `heldPage`
 * released at once, for a caller with nothing to guard between the answer and the write.
 *
 * Owner lifetime (I3). One registry, one `AbortSignal`: after it aborts, every page and select answers unavailable, every continuation is
 * dropped, and an answer that was in flight is abandoned before it issues a handle or stores a continuation.
 *
 * Non-disclosure (OC-003). A response is exactly the closed key sets of ARS-025 section 1: no native ID, path, time, cursor, slug,
 * fingerprint, count, reason or limit. A report is one fixed message, whatever failed: no error name, message, cause or stack.
 */

/** ARS-025 section 2, exact keys in this order. */
export type RootsPage = Readonly<{
  status: "ok"
  /**
   * Admitted roots in native order, each once. `ROW_TARGET` (20) is a stopping target, not a cap (architect ruling 28722b60 at 69784f7): the
   * scan stops after the native page that brings the response to at least that many rows, and a native page is never cut. So a response holds
   * at most `ROW_TARGET - 1 + NATIVE_PAGE_LIMIT` = 69 rows.
   */
  rows: readonly SessionIdentity[]
  /** An owner table key for a native cursor, or null. Never the cursor. */
  continuation: string | null
  coverage: CatalogCoverage
  /** True only for a first request whose first native read returned no row at all and that has no continuation. */
  empty: boolean
}>

export type SelectedSession = Readonly<{ title: string | null }>

/**
 * A roots page whose continuation is minted but NOT yet stored (ARS-025 section 1: "A dropped answer writes no continuation"). `page.continuation` is the
 * key the answer names; until `release()` runs, the owner table holds no such key, so a page that is never sent has stored nothing and evicted nothing.
 */
export type HeldRootsPage = Readonly<{
  page: RootsPage
  /**
   * Synchronous: stores the continuation and evicts the oldest past `CONTINUATION_BOUND`, and nothing else. The caller runs it as the LAST step of its final guarded
   * release, after its own guards passed and with no `await` between it and the write. Returns false, storing nothing, when the lifetime has ended or when it has
   * already run; a page with no continuation stores nothing and returns true while live. It never throws.
   */
  release(): boolean
}>

export interface RootsCatalog {
  /** True until the owner lifetime ends. Callers check it again when they write a response. */
  live(): boolean
  /** `heldPage` released at once: for a caller with no guard between the answer and the write. */
  page(continuation?: string): Promise<RootsPage | "unavailable">
  /** One roots page, its continuation not yet stored. Same reads, bounds and outcomes as `page`. */
  heldPage(continuation?: string): Promise<HeldRootsPage | "unavailable">
  /**
   * Three outcomes, which the route sends as exactly three status bodies: `{ title }` (ok), `"changed"` and `"unavailable"`.
   * `{ title }` for a handle whose generation is current and whose Session this read admitted (ARS-024 section 6, T2 and T3).
   * `"changed"` when the handle names a superseded lifetime of a Session that is admitted now, or when this read superseded it (T4): no title,
   * no handle. Everything else, including T6, T7, an unknown handle and a Session that is not admitted, is `"unavailable"`.
   */
  select(handle: string): Promise<SelectedSession | "changed" | "unavailable">
}

/** What the accepting caller learned about one admitted ID in the snapshot (ARS-024 section 8). Absent IDs have no entry. */
export type RootsLookup = Readonly<{ lookup: LookupState; cur: Evidence }>

/** The answer of one snapshot (ADR-011 section 7 and ARS-024 section 8). */
export type RootsSnapshot = Readonly<{
  placement: PlacementVerdict
  /** Only for IDs that placement admitted. `cur` is null unless `lookup` is `slug`. An ID with no entry is `absent` with no fingerprint. */
  lookups: ReadonlyMap<string, RootsLookup>
}>

/** What the answer's one Store snapshot gives the decision: hPost (never below an observation's `hPre`) and the intervening-mark probe, both read in that snapshot. */
export type RootsStoreSnapshot = Readonly<{ hPost: number; marksSince: MarksSince }>

export interface RootsSource {
  /** Synchronous, and called only after the native reads of `records` have completed. */
  snapshot(records: readonly Record<string, unknown>[]): RootsSnapshot
  /**
   * Runs `run` synchronously inside one Store read snapshot that opens before `run` and is closed again before this returns or throws (ARS-024
   * section 3: hPost, every `marksSince` and the final registry decision see the same Store). `run` must not await. It returns what `run`
   * returned, only when the snapshot closed cleanly; any other outcome throws, so nothing decided inside an unclosed snapshot is released.
   */
  decide<T>(run: (store: RootsStoreSnapshot) => T): T
}

export function createRootsCatalog(deps: Readonly<{
  /** The owner's one registry, and so the owner lifetime (I3). */
  registry: SessionRegistry
  inventory: NativeFamilyInventory
  /** The admission read of one Session: the record the host returns for exactly this Session. */
  get(sessionID: string): Promise<Record<string, unknown>>
  /** The owner's path check (`sessionIsLocal`). */
  isLocal(session: Record<string, unknown>): Promise<boolean>
  source: RootsSource
  /** Receives a fixed message only; never native text, identifiers or paths. */
  report(message: string): void
}>): RootsCatalog {
  const { registry, inventory, source } = deps
  const { signal } = registry
  const continuations = new Map<string, string>()
  const live = () => registry.live()
  if (signal.aborted) continuations.clear()
  else signal.addEventListener("abort", () => continuations.clear(), { once: true })

  /** The only writer of the continuation table, and only ever called from a held page's `release`. */
  const remember = (key: string, cursor: string) => {
    continuations.set(key, cursor)
    if (continuations.size > CONTINUATION_BOUND) continuations.delete(continuations.keys().next().value!)
  }
  /**
   * Every dependency failure (the host, the path check, the supplied source, the registry, the Store probes) reports this one fixed message. It
   * takes no argument and reads nothing from what was thrown, not even a class name: a thrown value is foreign and may name anything.
   */
  const failed = (): "unavailable" => {
    if (live()) deps.report("Dashboard Session roots read failed")
    return "unavailable"
  }
  const lookupOf = (snapshot: RootsSnapshot, id: string): Pick<AdmittedRead, "cur" | "lookup"> => {
    const known = snapshot.lookups.get(id)
    return known === undefined ? { cur: null, lookup: "absent" } : { cur: known.cur, lookup: known.lookup }
  }

  const heldPage: RootsCatalog["heldPage"] = async continuation => {
    if (!live()) return "unavailable"
    let cursor: string | undefined
    if (continuation !== undefined) {
      cursor = typeof continuation === "string" ? continuations.get(continuation) : undefined
      if (cursor === undefined) return "unavailable"
    }
    const reads: AdmittedRead[] = []
    const shown: Array<{ id: string; title: string | null }> = []
    const seen = new Set<string>()
    let firstReadEmpty = false
    let coverage: CatalogCoverage
    let next: string | null
    try {
      for (let scanned = 1; ; scanned++) {
        // One observation per native read (I3a), taken in the same synchronous step that starts it.
        const observation = registry.observe()
        const native = await inventory.roots(cursor)
        signal.throwIfAborted()
        if (scanned === 1) firstReadEmpty = native.empty
        // One snapshot per native page, acquired after every native read of it. An unavailable source makes the WHOLE request unavailable,
        // even for a page with no admitted row: otherwise unavailability would tell whether the page had rows. A refused row is only omitted.
        const snapshot = source.snapshot(native.rows.map(row => row.record))
        if (!snapshot.placement.available) return "unavailable"
        for (const row of native.rows) {
          if (!snapshot.placement.admitted.has(row.id)) continue
          // Every admitted read counts for the registry, including a repeat of an ID on a later page (I3b): a root that changed between
          // pages is a conflict, not two Sessions. It is shown once, named by the first record that admitted it in this request.
          reads.push({ id: row.id, created: row.created, ...lookupOf(snapshot, row.id), observation })
          if (!seen.has(row.id)) {
            seen.add(row.id)
            shown.push({ id: row.id, title: releasedTitle(row.record as Record<string, unknown>) })
          }
        }
        next = native.next
        if (next === null) { coverage = "end-reached"; break }
        if (shown.length >= ROW_TARGET) { coverage = "more-available"; break }
        if (scanned >= SCAN_PAGE_BOUND) { coverage = "scan-incomplete"; break }
        cursor = next
      }
      // One issuance for the whole answer, after every read (section 3): hPost, the probes and the decision share one Store snapshot, opened and
      // closed inside this synchronous call. A failed read or source issues nothing, and nothing below is released unless it closed cleanly.
      signal.throwIfAborted()
      const answer = reads.length === 0 ? undefined
        : source.decide(({ hPost, marksSince }) => registry.issueAnswer({ reads, hPost, marksSince }))
      if (answer?.kind === "aborted") return "unavailable"
      if (answer?.kind === "unavailable") return failed()
      const rows: SessionIdentity[] = []
      for (const row of shown) {
        const issued = answer?.kind === "issued" ? answer.byId.get(row.id) : undefined
        // T6 and T7: this observation is stale, so the whole answer is unavailable and the page retries (ARS-024 section 5).
        if (issued === undefined || issued.kind !== "issued") return "unavailable"
        rows.push(Object.freeze({ handle: issued.handle, title: row.title }))
      }
      if (!live()) return "unavailable"
      // The key is minted now and stored only by `release`: nothing of this answer is in an owner table until its caller has passed its final guards.
      const key = next === null ? null : randomBytes(32).toString("hex")
      const page = Object.freeze({
        status: "ok" as const,
        rows: Object.freeze(rows),
        continuation: key,
        coverage,
        empty: continuation === undefined && firstReadEmpty && next === null,
      })
      const cursorOfKey = next
      let released = false
      return Object.freeze({
        page,
        release: () => {
          if (released || !live()) return false
          released = true
          if (key !== null && cursorOfKey !== null) remember(key, cursorOfKey)
          return true
        },
      })
    } catch {
      return failed()
    }
  }

  return {
    live,
    async page(continuation) {
      const held = await heldPage(continuation)
      return held === "unavailable" || !held.release() ? "unavailable" : held.page
    },
    heldPage,
    async select(handle) {
      if (!live() || typeof handle !== "string") return "unavailable"
      const reference = registry.resolve(handle)
      if (reference === undefined) return "unavailable"
      const id = reference.id
      let observation: Observation
      try { observation = registry.observe() } catch { return failed() }
      let session: Record<string, unknown>
      try {
        session = await deps.get(id)
        signal.throwIfAborted()
        // A Session that disappeared, cannot be read, is another record, left this scope or has no available placement is simply
        // unavailable; the browser must not learn which, and an expected miss is not a warning.
        if (session.id !== id || !await deps.isLocal(session)) return "unavailable"
        signal.throwIfAborted()
      } catch {
        return "unavailable"
      }
      try {
        const time = session.time
        const created = typeof time === "object" && time !== null ? (time as Record<string, unknown>).created : undefined
        if (typeof created !== "number" || !Number.isSafeInteger(created) || created < 0) throw new Error("Native Session record has no valid creation time")
        const snapshot = source.snapshot([session])
        if (!snapshot.placement.available || !snapshot.placement.admitted.has(id)) return "unavailable"
        signal.throwIfAborted()
        const answer = source.decide(({ hPost, marksSince }) => registry.issueAnswer({ reads: [{ id, created, ...lookupOf(snapshot, id), observation }], hPost, marksSince }))
        const issued = answer.kind === "issued" ? answer.byId.get(id) : undefined
        if (issued === undefined || issued.kind !== "issued" || !live()) return "unavailable"
        // The Session is admitted now. Only an unchanged lifetime is served; a superseded handle, or one this read superseded (T4), is changed.
        if ((issued.transition === "T2" || issued.transition === "T3") && issued.handle === handle) return Object.freeze({ title: releasedTitle(session) })
        return "changed"
      } catch {
        return failed()
      }
    },
  }
}
