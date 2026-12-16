import { createEntryHandles, createSessionCatalog, createSessionHandles, NATIVE_PAGE_LIMIT } from "../../src/session-catalog.js"

export type NativeRow = { id: string; title?: string; parentID?: string; fork?: boolean; archived?: boolean; local?: boolean }

/**
 * A native Session inventory with the pinned host's list semantics
 * (OpenCode 2.4.2–2.5.1, `core/src/session.ts` list): ordered pages, a `next`
 * cursor on every non-empty page including the last one, and an empty page at
 * the end. Only the catalog's own dependencies are faked; the catalog is real,
 * and so is the handle table it shares with the Session journal.
 * `local` stands in for the plugin's real-path membership check, which the core
 * owner tests exercise separately.
 */
export function nativeInventory(rows: NativeRow[]) {
  // `gate` holds list reads. `readGate` holds the journal's family reads only (`read`), and `readFails` fails them.
  const state = { rows, fail: false, gate: undefined as Promise<void> | undefined, getFails: new Set<string>(),
    readGate: undefined as Promise<void> | undefined, readFails: new Set<string>(), listFails: new Set<string>() }
  const requests: Array<string | undefined> = []
  const reads: string[] = []
  /** Parents whose native child list was read, one entry per read. */
  const listed: string[] = []
  const reports: string[] = []
  const abort = new AbortController()
  const handles = createSessionHandles(abort.signal)
  const entries = createEntryHandles(abort.signal)
  const toNative = (row: NativeRow) => ({
    id: row.id, title: row.title, parentID: row.parentID,
    ...(row.fork ? { fork: { sessionID: "ses_forked_from", boundary: "end" } } : {}),
    time: { created: 1, ...(row.archived ? { archived: 2 } : {}) }, local: row.local !== false,
  })
  const get = async (id: string) => {
    const row = state.rows.find(candidate => candidate.id === id)
    if (!row || state.getFails.has(id)) throw new Error("not found")
    return toNative(row)
  }
  /** The journal's native Session read: counted, and failable or held independently of the catalog's. */
  const read = async (id: string) => {
    reads.push(id)
    await state.readGate
    if (state.readFails.has(id)) throw new Error("read failed")
    return get(id)
  }
  /** The journal's native child list (`ctx.session.list` with `parentID`): counted, and the rows as the host lists them. */
  const children = async (parentID: string) => {
    listed.push(parentID)
    await state.readGate
    if (state.listFails.has(parentID)) throw new Error("list failed")
    return state.rows.filter(row => row.parentID === parentID).slice(0, 50).map(toNative)
  }
  /** Stands in for the plugin's real-path membership check; the core owner tests exercise that separately. */
  const isLocal = async (session: Record<string, unknown>) => session.local === true
  const catalog = createSessionCatalog({
    signal: abort.signal,
    handles,
    list: async cursor => {
      requests.push(cursor)
      await state.gate
      if (state.fail) throw new Error("native failure for /home/secret/project ses_secret")
      const start = cursor === undefined ? 0 : Number(cursor.slice(1))
      const data = state.rows.slice(start, start + NATIVE_PAGE_LIMIT).map(toNative)
      return { data, next: data.length ? `c${start + data.length}` : null }
    },
    get,
    isLocal,
    report: message => reports.push(message),
  })
  return { catalog, handles, entries, read, children, isLocal, state, requests, reads, listed, reports, signal: abort.signal, dispose: () => abort.abort() }
}

export const hostile = {
  title: `<img src=x onerror=alert(1)>"'</script> ../../etc/passwd ses_leak`,
  id: "ses_NATIVE_ID_do_not_leak",
}
