import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { nativeInventoryPage } from "./native-inventory.js"

// The Session catalog of ONE live plugin instance (ADR-004, ADR-010).
//
// It releases opaque handles and, for a Session its own request admitted, the exact
// current native title (ARS-022). No native ID, path, time, parent or archive flag,
// Action, selection, count or record ever leaves this module, and no title is kept
// between requests. It never authorizes anything natively: no permission assertion,
// no Session or agent identity supplied for the browser, no Store access. A handle
// or continuation is valid only for this owner's lifetime and fails closed
// (`unavailable`) once it is disposed. Every Session it names was also found
// unplaced by one placement snapshot (ADR-011): the page is unavailable, as a
// whole, when that source is, and is merely shorter when a row is refused.

export const NATIVE_PAGE_LIMIT = 50
/** Native pages read for one browser request. Sparse pages are followed up to this bound. */
export const SCAN_PAGE_BOUND = 6
/** A response stops after the native page that brings it to at least this many rows. */
export const ROW_TARGET = 20
/** Live handles. Past this bound the catalog reports a partial scan; it never evicts a handle. */
export const HANDLE_BOUND = 2000
/** Continuations are revisitable (Previous/Back); the oldest one is forgotten first. */
export const CONTINUATION_BOUND = 64

export type CatalogCoverage = "end-reached" | "more-available" | "scan-incomplete"
/** How a Session is named in every dashboard response (ARS-022 section 1): its handle and its exact current title, or null. */
export type SessionIdentity = { handle: string; title: string | null }
export type CatalogPage = {
  rows: SessionIdentity[]
  continuation: string | null
  coverage: CatalogCoverage
}

/** The longest title released, in UTF-16 code units (ARS-022 section 2). */
export const TITLE_MAX_UNITS = 512
/**
 * The exact native title of a Session record that THIS request admitted for that Session, or null (ARS-022 section 2). Fixed
 * checks only: it never inspects a title for meaning, and never trims, normalizes, truncates or replaces one. A title that
 * fails a check is withheld whole, with no reason.
 */
export function releasedTitle(record: Record<string, unknown> | undefined): string | null {
  const title = record?.title
  if (typeof title !== "string" || title.length < 1 || title.length > TITLE_MAX_UNITS) return null
  // Under the `u` flag a lone surrogate is a code point of its own (`Cs`) and a pair is one astral code point, so this is `!isWellFormed()`.
  if (/[\p{Cs}\p{Cc}\p{Zl}\p{Zp}]/u.test(title)) return null
  return /[^\p{White_Space}\p{Default_Ignorable_Code_Point}]/u.test(title) ? title : null
}

/**
 * The owner's one table of opaque handles. The catalog pages and the Session journal (ADR-005 section B) share it, so a Session
 * has one handle wherever it is reached. It stays inside the owner: the listener never receives it. It keeps no title.
 */
export interface SessionHandles {
  live(): boolean
  /** The existing entry, or a new one; undefined once the owner ended or the handle bound is reached. */
  issue(nativeID: string): { handle: string } | undefined
  /** The native Session a handle was issued for. Never shown to the browser. */
  nativeOf(handle: unknown): string | undefined
  entry(nativeID: string): { handle: string } | undefined
  /**
   * The one way a response names a Session (ARS-022 section 3): its handle and the title of `admitted`, the record the SAME
   * request's admitting read returned for exactly this Session. Pass nothing for a Session this request did not admit natively.
   * Undefined exactly when `issue` gives no handle, so an omitted Session takes no handle slot. The record is not kept.
   */
  identity(nativeID: string, admitted?: Record<string, unknown>): SessionIdentity | undefined
}

const token = () => randomBytes(32).toString("hex")

export function createSessionHandles(signal: AbortSignal): SessionHandles {
  const byNative = new Map<string, { handle: string }>()
  const byHandle = new Map<string, string>()
  const live = () => !signal.aborted
  const forget = () => { byNative.clear(); byHandle.clear() }
  if (signal.aborted) forget()
  else signal.addEventListener("abort", forget, { once: true })
  const issue = (nativeID: string) => {
    const known = byNative.get(nativeID)
    if (known) return known
    if (!live() || byNative.size >= HANDLE_BOUND) return undefined
    const entry = { handle: token() }
    byNative.set(nativeID, entry)
    byHandle.set(entry.handle, nativeID)
    return entry
  }
  return {
    live,
    issue,
    nativeOf: handle => typeof handle === "string" ? byHandle.get(handle) : undefined,
    entry: nativeID => byNative.get(nativeID),
    identity(nativeID, admitted) {
      const entry = issue(nativeID)
      return entry && { handle: entry.handle, title: admitted?.id === nativeID ? releasedTitle(admitted) : null }
    },
  }
}

/** The longest entry handle the owner issues (ADR-007 "Entry handles"). A row that cannot be sealed within it has no handle. */
export const ENTRY_HANDLE_CHARS = 256
export type EntryContent = { session: string; seq: number; record_id: string; sha256: string }
/**
 * The owner's one codec for entry handles (ADR-007): self-contained and authenticated, so no table entry exists that
 * traversal or eviction could remove, and a handle never reveals a sequence, record ID or count. It seals
 * `{ session, seq, record_id, sha256 }` with AES-256-GCM under a key made at start and kept in memory. The nonce is an HMAC of the
 * content under a second key, so one row with one set of stored bytes always has one handle for the owner's life. `sha256` is the
 * digest of the row's stored bytes when issued, so a row that changed has a different content and its old handle fails.
 * The Session is bound by a keyed tag, not stored: a handle opens only together with the Session it was sealed for.
 * A new owner has new keys, so every old handle fails; so does every handle once the owner's lifetime ends.
 */
export interface EntryHandles {
  /** The sealed text, or undefined once the owner ended or when the content does not fit `ENTRY_HANDLE_CHARS`. */
  seal(content: EntryContent): string | undefined
  /** The content sealed for exactly this `session`, or undefined for anything else: forged, altered, foreign, another Session's, ended. */
  open(handle: unknown, session: string): Omit<EntryContent, "session"> | undefined
}

const SEAL_VERSION = 1
const SEAL_AAD = Buffer.from("loom-entry-handle/v1")
/**
 * The longest record ID (UTF-8 bytes) an entry handle can carry within `ENTRY_HANDLE_CHARS`: 192 bytes of base64url, less the nonce (12),
 * the tag (16), and the version, sequence, digest and Session tag (1 + 8 + 32 + 16). The Store writes UUIDs (36); a row with a longer
 * ID is not a journal fact, like any other unreadable row, so every fact has a handle.
 */
export const ENTRY_RECORD_ID_BYTES = Math.floor(ENTRY_HANDLE_CHARS * 3 / 4) - (12 + 16 + 1 + 8 + 32 + 16)

/**
 * What admission asks of the workspace-placement source (ADR-011, `dashboard-placement.ts`), SYNCHRONOUSLY and only after the native reads of
 * `records` have completed: the snapshot must be acquired after them. A verdict is `available` with the IDs eligible in that snapshot, or
 * unavailable. Unavailable and refused differ: a refused Session is simply absent from `admitted`, while unavailable says the source could not
 * answer, so a route must not read it as "none" (a shorter or empty list, a smaller count).
 */
export type PlacementCheck = (records: readonly Record<string, unknown>[]) => PlacementVerdict
export type PlacementVerdict = Readonly<{ available: true; admitted: ReadonlySet<string> }> | Readonly<{ available: false }>

/**
 * Whether a native Session is in this site's scope NOW (ADR-007 "Admission"): the host returns it, it is the Session asked for, it is
 * local (same project, same workspace, this owner's directory), and ONE placement snapshot acquired after those native reads shows it
 * unplaced and agreeing with them (ADR-011 sections 6 and 7). A handle only names a Session; this is the check, made on every read.
 * It is not a fence: the host offers no synchronous current-location read. A read error, an unavailable placement source and a refused
 * row are all "not admitted" and keep no reason.
 */
export function createSessionAdmission(deps: {
  get(sessionID: string): Promise<Record<string, unknown>>
  isLocal(session: Record<string, unknown>): Promise<boolean>
  placement: PlacementCheck
  signal: AbortSignal
}): (sessionID: string) => Promise<{ admitted: boolean; session?: Record<string, unknown> }> {
  return async sessionID => {
    try {
      const session = await deps.get(sessionID)
      deps.signal.throwIfAborted()
      // `session` is the record the host returned for exactly this Session, admitted or not: the caller may read its family
      // relations from it instead of reading it again. It never decides admission.
      if (session.id !== sessionID) return { admitted: false }
      if (!await deps.isLocal(session)) return { admitted: false, session }
      deps.signal.throwIfAborted()
      const placed = deps.placement([session])
      return placed.available && placed.admitted.has(sessionID) ? { admitted: true, session } : { admitted: false, session }
    } catch {
      return { admitted: false } // Moved, deleted and unreadable look the same.
    }
  }
}

export function createEntryHandles(signal: AbortSignal): EntryHandles {
  let keys: { seal: Buffer; mac: Buffer } | undefined = { seal: randomBytes(32), mac: randomBytes(32) }
  const forget = () => { keys?.seal.fill(0); keys?.mac.fill(0); keys = undefined }
  if (signal.aborted) forget()
  else signal.addEventListener("abort", forget, { once: true })
  const tag = (mac: Buffer, session: string) => createHmac("sha256", mac).update("session\0").update(session, "utf8").digest().subarray(0, 16)
  return {
    seal(content) {
      if (!keys || !Number.isSafeInteger(content.seq) || content.seq < 0 || !/^[a-f0-9]{64}$/.test(content.sha256)) return undefined
      const record = Buffer.from(content.record_id, "utf8")
      const seq = Buffer.alloc(8)
      seq.writeBigUInt64BE(BigInt(content.seq))
      const plain = Buffer.concat([Buffer.from([SEAL_VERSION]), seq, Buffer.from(content.sha256, "hex"), tag(keys.mac, content.session), record])
      const nonce = createHmac("sha256", keys.mac).update("nonce\0").update(plain).digest().subarray(0, 12)
      const cipher = createCipheriv("aes-256-gcm", keys.seal, nonce)
      cipher.setAAD(SEAL_AAD)
      const sealed = Buffer.concat([nonce, cipher.update(plain), cipher.final(), cipher.getAuthTag()]).toString("base64url")
      return sealed.length <= ENTRY_HANDLE_CHARS ? sealed : undefined
    },
    open(handle, session) {
      if (!keys || typeof handle !== "string" || handle.length < 40 || handle.length > ENTRY_HANDLE_CHARS || !/^[A-Za-z0-9_-]+$/.test(handle)) return undefined
      try {
        const raw = Buffer.from(handle, "base64url")
        // One text per sealed handle: Node's decoder ignores stray trailing bits, so a handle that does not re-encode to itself is a
        // different text for the same bytes, and is refused like any other altered one.
        if (raw.toString("base64url") !== handle) return undefined
        const nonce = raw.subarray(0, 12), body = raw.subarray(12, raw.length - 16)
        const decipher = createDecipheriv("aes-256-gcm", keys.seal, nonce)
        decipher.setAAD(SEAL_AAD)
        decipher.setAuthTag(raw.subarray(raw.length - 16))
        const plain = Buffer.concat([decipher.update(body), decipher.final()])
        if (plain.length < 1 + 8 + 32 + 16 + 1 || plain[0] !== SEAL_VERSION) return undefined
        if (!timingSafeEqual(plain.subarray(41, 57), tag(keys.mac, session))) return undefined
        const seq = plain.readBigUInt64BE(1)
        if (seq > BigInt(Number.MAX_SAFE_INTEGER)) return undefined
        return { seq: Number(seq), sha256: plain.subarray(9, 41).toString("hex"), record_id: plain.subarray(57).toString("utf8") }
      } catch { return undefined }
    },
  }
}

export interface SessionCatalog {
  /** True until the owner's lifetime ends. Callers check it again when writing a response. */
  live(): boolean
  page(continuation?: string): Promise<CatalogPage | "unavailable">
  /** The title of the Session this very read admitted, or null; the Session itself is named by the handle the caller already holds. */
  select(handle: string): Promise<{ title: string | null } | "unavailable">
}

export function createSessionCatalog(deps: {
  /** One native page of the whole project (no archive, parent, Action or directory filter). */
  list(cursor: string | undefined): Promise<{ data: unknown[]; next: string | null }>
  get(sessionID: string): Promise<Record<string, unknown>>
  isLocal(session: Record<string, unknown>): Promise<boolean>
  /** ADR-011 placement admission, asked after the native reads of the records it is given. Required: there is no catalog without it. */
  placement: PlacementCheck
  signal: AbortSignal
  /** The owner's handle table; the catalog makes its own when it has no other user. */
  handles?: SessionHandles
  /** Receives a fixed message only; never native text, identifiers or paths. */
  report(message: string): void
}): SessionCatalog {
  const handles = deps.handles ?? createSessionHandles(deps.signal)
  const admit = createSessionAdmission(deps)
  const continuations = new Map<string, string>()
  const live = () => !deps.signal.aborted
  if (deps.signal.aborted) continuations.clear()
  else deps.signal.addEventListener("abort", () => continuations.clear(), { once: true })

  const remember = (cursor: string) => {
    const handle = token()
    continuations.set(handle, cursor)
    if (continuations.size > CONTINUATION_BOUND) continuations.delete(continuations.keys().next().value!)
    return handle
  }
  const failed = (error: unknown): "unavailable" => {
    if (live()) deps.report(`Dashboard Session catalog read failed (${error instanceof Error ? error.name : "error"})`)
    return "unavailable"
  }

  return {
    live,
    async page(continuation) {
      if (!live()) return "unavailable"
      let cursor: string | undefined
      if (continuation !== undefined) {
        cursor = typeof continuation === "string" ? continuations.get(continuation) : undefined
        if (cursor === undefined) return "unavailable"
      }
      const rows: CatalogPage["rows"] = []
      const seen = new Set<string>()
      let coverage: CatalogCoverage
      let next: string | null
      try {
        for (let scanned = 1; ; scanned++) {
          const native = await deps.list(cursor)
          deps.signal.throwIfAborted()
          if (!Array.isArray(native.data) || native.data.length > NATIVE_PAGE_LIMIT) throw new Error("Native Session page is not bounded")
          const pageRecords: Record<string, unknown>[] = []
          // The rows `isLocal` admitted on THIS native page, by Session. The page's own placement snapshot is the one that admits a row, so its
          // title may come only from a record of that same page: a Session refused on an earlier page and admitted on this one is named by this
          // page's record, never by the earlier one (ADR-011 section 6, ARS-022 section 4). Nothing carries over to the next page or request.
          const admittedRows = new Map<string, Record<string, unknown>>()
          const admitted = await nativeInventoryPage(native.data, native.next, deps.isLocal, row => {
            if (typeof row.id === "string" && !admittedRows.has(row.id)) admittedRows.set(row.id, row)
            pageRecords.push(row)
          })
          deps.signal.throwIfAborted()
          // One placement snapshot per native page, acquired after every native read of it (ADR-011 section 7). An unavailable source makes the
          // WHOLE request unavailable and drops the rows already scanned: a shorter list would read as a complete one. A refused row is only omitted.
          const placed = deps.placement(pageRecords)
          if (!placed.available) return "unavailable"
          for (const row of admitted.rows) {
            if (seen.has(row.id) || !placed.admitted.has(row.id)) continue
            seen.add(row.id)
            const identity = handles.identity(row.id, admittedRows.get(row.id))
            // No continuation can make progress past a full handle table.
            if (!identity) return live() ? { rows, continuation: null, coverage: "scan-incomplete" } : "unavailable"
            rows.push(identity)
          }
          // A final native page still carries a next cursor; an empty page ends the list.
          next = native.data.length === 0 || typeof native.next !== "string" ? null : native.next
          if (next === null) { coverage = "end-reached"; break }
          if (rows.length >= ROW_TARGET) { coverage = "more-available"; break }
          if (scanned >= SCAN_PAGE_BOUND) { coverage = "scan-incomplete"; break }
          cursor = next
        }
      } catch (error) {
        return failed(error)
      }
      if (!live()) return "unavailable"
      return { rows, continuation: next === null ? null : remember(next), coverage }
    },
    async select(handle) {
      if (!live() || typeof handle !== "string") return "unavailable"
      const nativeID = handles.nativeOf(handle)
      if (nativeID === undefined) return "unavailable"
      // A Session that disappeared, cannot be read, left this scope or has no available placement is simply unavailable;
      // the browser must not learn which, and an expected miss is not a warning.
      const admission = await admit(nativeID)
      if (!admission.admitted) return "unavailable"
      return handles.entry(nativeID) && live() ? { title: releasedTitle(admission.session) } : "unavailable"
    },
  }
}
