import { randomBytes } from "node:crypto"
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
