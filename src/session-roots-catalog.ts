import { createHmac, randomBytes } from "node:crypto"
import type { NativeFamilyInventory } from "./native-family-inventory.js"
import { CONTINUATION_BOUND, releasedTitle, ROW_TARGET, SCAN_PAGE_BOUND, type CatalogCoverage, type PlacementVerdict, type SessionIdentity } from "./session-catalog.js"
import type { Evidence, LookupState, MarksSince, Observation, ReadScope, ScopedRead, ScopedSessionRegistry } from "./session-registry.js"

/**
 * The owner side of the Session rail and of Session select (ARS-025 sections 1 and 2, over ARS-024 sections 2-6 and 13).
 *
 * It is the owner behind the rail and select routes of the dashboard route table, which builds it over the lifetime's one registry.
 *
 * Discovery across the verified database (ARD-022 milestone 1, decisions 1 to 3). The roots read is the host's global list: no project or directory is an
 * input, so the Sessions listed and their groups are the same whichever instance serves. Each row is judged by placement under the `database` scope: its own
 * project and exact Location directory must match the database row (no workspace, no contradiction), whatever the owner's project is. This module decides
 * ONLY whether a root is shown; whether its history can be read is the reading routes' (they keep today's path check, which this module no longer applies).
 * Each shown row is issued with its own PROVEN scope (ARS-024 amendment, "Who passes which scope"): `readable-here` only when the owner's path check (`isLocal`, the
 * one `sessionIsLocal` of the native tool paths) returned true for the very record the row came from, awaited BEFORE the placement snapshot, and that snapshot admitted
 * the row; any other admitted row is `eligible-elsewhere`. The scope decides only what the registry records about the generation (`local`); it never changes which
 * rows are listed, their order, their group or any byte of the answer. A path check that throws fails the whole request: no scope is guessed, and none defaults
 * to `readable-here`.
 * Each shown row also carries an opaque `group`: the keyed digest of its project and exact Location directory under a secret made with this owner and
 * never kept elsewhere, or `unknown` when the database says OpenCode may run the Session in another execution directory or cannot say. Grouping never
 * refuses a row or a page and holds no table.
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
 * Non-disclosure (OC-003). A response is exactly the closed key sets of ARS-025 section 1: no native ID, time, cursor, slug, fingerprint, count, reason or
 * limit, and no path except a directory group's own `path` (BR-010 at 450a3c77; ARS-025 section 2), which only the rail's rows carry. A report is one fixed
 * message, whatever failed: no error name, message, cause or stack, and no path or token.
 */

/**
 * The working-directory group of a shown root (ARD-022 decision 3). `token` is 64 lowercase hex characters and says nothing about the project, the path or how many
 * Sessions share it; it is equal for equal (project, directory) for this owner's lifetime only, and it is the only identity of the group. `path` is for display only
 * (ARD-022 "Path for display", ARS-025 section 2): the exact Location directory of the record that admitted the row, the very string that keyed `token`, unchanged and
 * never empty. `unknown` is for a Session whose Location directory may not be where it runs, is empty or is not well-formed text; it never carries a path.
 */
export type RootGroup = Readonly<{ kind: "directory"; token: string; path: string }> | Readonly<{ kind: "unknown" }>
/** One shown root: its handle and exact title (`SessionIdentity`) and its group. Keys in this order. */
export type RootRow = SessionIdentity & Readonly<{ group: RootGroup }>

/** ARS-025 section 2, exact keys in this order. */
export type RootsPage = Readonly<{
  status: "ok"
  /**
   * Admitted roots in native order, each once. `ROW_TARGET` (20) is a stopping target, not a cap (architect ruling 28722b60 at 69784f7): the
   * scan stops after the native page that brings the response to at least that many rows, and a native page is never cut. So a response holds
   * at most `ROW_TARGET - 1 + NATIVE_PAGE_LIMIT` = 69 rows.
   */
  rows: readonly RootRow[]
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

/** Whose project placement compares each row with (ARD-022 decision 1): the owner's (every route's own admission) or each native record's own (the rail and select). */
export type RootsScope = "owner-project" | "database"

/** What the accepting caller learned about one admitted ID in the snapshot (ARS-024 section 8). Absent IDs have no entry. */
export type RootsLookup = Readonly<{ lookup: LookupState; cur: Evidence }>

/** The answer of one snapshot (ADR-011 section 7 and ARS-024 section 8). */
export type RootsSnapshot = Readonly<{
  placement: PlacementVerdict
  /** Only for IDs that placement admitted. `cur` is null unless `lookup` is `slug`. An ID with no entry is `absent` with no fingerprint. */
  lookups: ReadonlyMap<string, RootsLookup>
  /**
   * Of the admitted IDs, those whose row states that no separate execution directory is stored, so that their Location directory is where they run (ADR-011 amendment).
   * Used for grouping only. Absent means none is known, and every group is `unknown`.
   */
  knownDirectory?: ReadonlySet<string>
}>

/** What the answer's one Store snapshot gives the decision: hPost (never below an observation's `hPre`) and the intervening-mark probe, both read in that snapshot. */
export type RootsStoreSnapshot = Readonly<{ hPost: number; marksSince: MarksSince }>

export interface RootsSource {
  /** Synchronous, and called only after the native reads of `records` have completed. `scope` defaults to `owner-project`. */
  snapshot(records: readonly Record<string, unknown>[], scope?: RootsScope): RootsSnapshot
  /**
   * Runs `run` synchronously inside one Store read snapshot that opens before `run` and is closed again before this returns or throws (ARS-024
   * section 3: hPost, every `marksSince` and the final registry decision see the same Store). `run` must not await. It returns what `run`
   * returned, only when the snapshot closed cleanly; any other outcome throws, so nothing decided inside an unclosed snapshot is released.
   */
  decide<T>(run: (store: RootsStoreSnapshot) => T): T
}

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
const UNKNOWN_GROUP: RootGroup = Object.freeze({ kind: "unknown" as const })

export function createRootsCatalog(deps: Readonly<{
  /** The owner's one registry, and so the owner lifetime (I3). Scoped: this owner issues `eligible-elsewhere` reads. */
  registry: ScopedSessionRegistry
  inventory: NativeFamilyInventory
  /** The admission read of one Session: the record the host returns for exactly this Session. */
  get(sessionID: string): Promise<Record<string, unknown>>
  /**
   * The owner's path check (`sessionIsLocal`): the one every other route is given. It is asked of each native record before that record's placement snapshot, and
   * is the only thing that makes a row `readable-here`. Its answer is a boolean; a throw fails the request.
   */
  isLocal(session: Record<string, unknown>): Promise<boolean>
  source: RootsSource
  /** Receives a fixed message only; never native text, identifiers or paths. */
  report(message: string): void
}>): RootsCatalog {
  const { registry, inventory, source } = deps
  const { signal } = registry
  const continuations = new Map<string, string>()
  const live = () => registry.live()
  // The group secret (ARD-022 decision 3): 32 random bytes for this owner's lifetime, never read or written anywhere else, and zeroed with the lifetime. Every token
  // is computed from it on demand, so no table of groups exists to fill or refuse a page.
  const groupSecret = randomBytes(32)
  const end = () => { continuations.clear(); groupSecret.fill(0) }
  if (signal.aborted) end()
  else signal.addEventListener("abort", end, { once: true })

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
  const prefixed = (text: Buffer): Buffer => { const length = Buffer.alloc(4); length.writeUInt32BE(text.length); return Buffer.concat([length, text]) }
  /**
   * The group of an admitted root, from the very record that admitted it: that record's project and exact Location directory are what the snapshot's row matched. A key
   * that is not well-formed text cannot be told apart from another in UTF-8, so it is never given a token (`unknown`): two different keys never share one. An empty
   * directory names nothing to show, so it is `unknown` too. The directory string itself rides along as `path`, copied unchanged (no normalization, real path, trimming,
   * case change or derived name), for the rail's display only; the token is still computed from the same string and stays the only group identity.
   */
  const groupOf = (record: Record<string, unknown>, known: boolean): RootGroup => {
    const location = record.location
    const directory = typeof location === "object" && location !== null ? (location as Record<string, unknown>).directory : undefined
    const project = record.projectID
    if (!known || typeof project !== "string" || typeof directory !== "string" || directory === "" || LONE_SURROGATE.test(project) || LONE_SURROGATE.test(directory)) return UNKNOWN_GROUP
    const token = createHmac("sha256", groupSecret).update(prefixed(Buffer.from(project, "utf8"))).update(prefixed(Buffer.from(directory, "utf8"))).digest("hex")
    return Object.freeze({ kind: "directory" as const, token, path: directory })
  }
  const lookupOf = (snapshot: RootsSnapshot, id: string): Pick<ScopedRead, "cur" | "lookup"> => {
    const known = snapshot.lookups.get(id)
    return known === undefined ? { cur: null, lookup: "absent" } : { cur: known.cur, lookup: known.lookup }
  }
  /**
   * The path check of every record of one native read, in native order, each awaited before the snapshot of that read (ARS-024 "Who passes which scope"). A
   * foreign throw is the owner's failure, not a scope; the owner's own abort stays the owner's.
   */
  const checkedScopes = async (records: readonly Readonly<{ id: string; record: Readonly<Record<string, unknown>> }>[]): Promise<Map<string, ReadScope>> => {
    const scopes = new Map<string, ReadScope>()
    for (const row of records) {
      const local = await deps.isLocal(row.record as Record<string, unknown>)
      signal.throwIfAborted()
      scopes.set(row.id, local === true ? "readable-here" : "eligible-elsewhere")
    }
    return scopes
  }

  const heldPage: RootsCatalog["heldPage"] = async continuation => {
    if (!live()) return "unavailable"
    let cursor: string | undefined
    if (continuation !== undefined) {
      cursor = typeof continuation === "string" ? continuations.get(continuation) : undefined
      if (cursor === undefined) return "unavailable"
    }
    const reads: ScopedRead[] = []
    const shown: Array<{ id: string; title: string | null; group: RootGroup }> = []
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
        // The path check of every row of this native page, before its snapshot: it is what the scope of each admitted row rests on.
        const scopes = await checkedScopes(native.rows)
        // One snapshot per native page, acquired after every native read of it. An unavailable source makes the WHOLE request unavailable,
        // even for a page with no admitted row: otherwise unavailability would tell whether the page had rows. A refused row is only omitted.
        const snapshot = source.snapshot(native.rows.map(row => row.record), "database")
        if (!snapshot.placement.available) return "unavailable"
        for (const row of native.rows) {
          if (!snapshot.placement.admitted.has(row.id)) continue
          // Every admitted read counts for the registry, including a repeat of an ID on a later page (I3b): a root that changed between
          // pages is a conflict, not two Sessions. It is shown once, named by the first record that admitted it in this request.
          reads.push({ id: row.id, created: row.created, ...lookupOf(snapshot, row.id), observation, scope: scopes.get(row.id)! })
          if (!seen.has(row.id)) {
            seen.add(row.id)
            shown.push({ id: row.id, title: releasedTitle(row.record as Record<string, unknown>), group: groupOf(row.record as Record<string, unknown>, snapshot.knownDirectory?.has(row.id) === true) })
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
        : source.decide(({ hPost, marksSince }) => registry.issueScopedAnswer({ reads, hPost, marksSince }))
      if (answer?.kind === "aborted") return "unavailable"
      if (answer?.kind === "unavailable") return failed()
      const rows: RootRow[] = []
      for (const row of shown) {
        const issued = answer?.kind === "issued" ? answer.byId.get(row.id) : undefined
        // T6 and T7: this observation is stale, so the whole answer is unavailable and the page retries (ARS-024 section 5).
        if (issued === undefined || issued.kind !== "issued") return "unavailable"
        rows.push(Object.freeze({ handle: issued.handle, title: row.title, group: row.group }))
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
        // A Session that disappeared, cannot be read, is another record or has no available placement is simply unavailable; the browser must not
        // learn which, and an expected miss is not a warning. Placement below decides whether it is shown, in any project of the database.
        if (session.id !== id) return "unavailable"
        signal.throwIfAborted()
      } catch {
        return "unavailable"
      }
      try {
        const time = session.time
        const created = typeof time === "object" && time !== null ? (time as Record<string, unknown>).created : undefined
        if (typeof created !== "number" || !Number.isSafeInteger(created) || created < 0) throw new Error("Native Session record has no valid creation time")
        // The path check of this very record, before its snapshot (ARS-024 "Who passes which scope"): the scope rests on it alone.
        const local = await deps.isLocal(session)
        signal.throwIfAborted()
        const snapshot = source.snapshot([session], "database")
        if (!snapshot.placement.available || !snapshot.placement.admitted.has(id)) return "unavailable"
        signal.throwIfAborted()
        const scope: ReadScope = local === true ? "readable-here" : "eligible-elsewhere"
        const answer = source.decide(({ hPost, marksSince }) => registry.issueScopedAnswer({ reads: [{ id, created, ...lookupOf(snapshot, id), observation, scope }], hPost, marksSince }))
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
