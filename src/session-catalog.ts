import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { nativeInventoryPage } from "./native-inventory.js"

// The neutral Session catalog of ONE live plugin instance (ADR-004).
//
// It releases opaque handles and "Session N" labels only. No native ID, title,
// path, time, parent or archive flag, Action, selection, count or record ever
// leaves this module. It never authorizes anything natively: no permission
// assertion, no Session or agent identity supplied for the browser, no Store
// access. A handle, label or continuation is valid only for this owner's
// lifetime and fails closed (`unavailable`) once it is disposed.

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
export type CatalogPage = {
  rows: Array<{ handle: string; label: string }>
  continuation: string | null
  coverage: CatalogCoverage
}
/**
 * The owner's one table of opaque handles and "Session N" labels. The catalog
 * pages and the Session journal (ADR-005 section B) share it, so a Session has
 * one handle and one label wherever it is reached. It stays inside the owner:
 * the listener never receives it.
 */
export interface SessionHandles {
  live(): boolean
  /** The existing entry, or a new one; undefined once the owner ended or the handle bound is reached. */
  issue(nativeID: string): { handle: string; label: string } | undefined
  /** The native Session a handle was issued for. Never shown to the browser. */
  nativeOf(handle: unknown): string | undefined
  entry(nativeID: string): { handle: string; label: string } | undefined
}

const token = () => randomBytes(32).toString("hex")

export function createSessionHandles(signal: AbortSignal): SessionHandles {
  const byNative = new Map<string, { handle: string; label: string }>()
  const byHandle = new Map<string, string>()
  let labels = 0
  const live = () => !signal.aborted
  const forget = () => { byNative.clear(); byHandle.clear() }
  if (signal.aborted) forget()
  else signal.addEventListener("abort", forget, { once: true })
  return {
    live,
    issue(nativeID) {
      const known = byNative.get(nativeID)
      if (known) return known
      if (!live() || byNative.size >= HANDLE_BOUND) return undefined
      const entry = { handle: token(), label: `Session ${++labels}` }
      byNative.set(nativeID, entry)
      byHandle.set(entry.handle, nativeID)
      return entry
    },
    nativeOf: handle => typeof handle === "string" ? byHandle.get(handle) : undefined,
    entry: nativeID => byNative.get(nativeID),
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
 * Whether a native Session is in this site's scope NOW (ADR-007 "Admission"): the host returns it, it is the Session asked for, and it is
 * local (same project, same workspace, this owner's directory). A handle only names a Session; this is the check, made on every read.
 * It is not a fence: the host offers no synchronous current-location read. A read error is "not admitted" and keeps no reason.
 */
export function createSessionAdmission(deps: {
  get(sessionID: string): Promise<Record<string, unknown>>
  isLocal(session: Record<string, unknown>): Promise<boolean>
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
      return { admitted: true, session }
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
  select(handle: string): Promise<{ label: string } | "unavailable">
}

export function createSessionCatalog(deps: {
  /** One native page of the whole project (no archive, parent, Action or directory filter). */
  list(cursor: string | undefined): Promise<{ data: unknown[]; next: string | null }>
  get(sessionID: string): Promise<Record<string, unknown>>
  isLocal(session: Record<string, unknown>): Promise<boolean>
  signal: AbortSignal
  /** The owner's handle table; the catalog makes its own when it has no other user. */
  handles?: SessionHandles
  /** Receives a fixed message only; never native text, identifiers or paths. */
  report(message: string): void
}): SessionCatalog {
  const handles = deps.handles ?? createSessionHandles(deps.signal)
  const continuations = new Map<string, string>()
  const live = () => !deps.signal.aborted
  if (deps.signal.aborted) continuations.clear()
  else deps.signal.addEventListener("abort", () => continuations.clear(), { once: true })

  const admit = handles.issue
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
          const admitted = await nativeInventoryPage(native.data, native.next, deps.isLocal, () => {})
          deps.signal.throwIfAborted()
          for (const row of admitted.rows) {
            if (seen.has(row.id)) continue
            seen.add(row.id)
            const entry = admit(row.id)
            // No continuation can make progress past a full handle table.
            if (!entry) return live() ? { rows, continuation: null, coverage: "scan-incomplete" } : "unavailable"
            rows.push({ handle: entry.handle, label: entry.label })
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
      try {
        const session = await deps.get(nativeID)
        deps.signal.throwIfAborted()
        if (session.id !== nativeID || !await deps.isLocal(session)) return "unavailable"
        deps.signal.throwIfAborted()
      } catch {
        // A Session that disappeared or cannot be read now is simply unavailable;
        // the browser must not learn which, and an expected miss is not a warning.
        return "unavailable"
      }
      const entry = handles.entry(nativeID)
      return entry && live() ? { label: entry.label } : "unavailable"
    },
  }
}
