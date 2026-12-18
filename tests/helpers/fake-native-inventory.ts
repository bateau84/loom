import { createEntryHandles, createSessionCatalog, createSessionHandles, NATIVE_PAGE_LIMIT } from "../../src/session-catalog.js"
import { fakePlacement } from "./placement.js"

/** `created` is the native `time.created` (epoch ms, default 1); `null` is a row the host gives no creation time. */
export type NativeRow = { id: string; title?: string; parentID?: string; fork?: boolean; archived?: boolean; local?: boolean; directory?: string; created?: number | null }

/** One row as the host's `session.list` / `session.get` return it. `defaultTitle` applies when the row says nothing about its title. */
export const nativeSession = (row: NativeRow, defaultTitle: string) => ({
  id: row.id, title: "title" in row ? row.title : defaultTitle, parentID: row.parentID,
  ...(row.fork ? { fork: { sessionID: "ses_forked_from", boundary: "end" } } : {}),
  time: { ...(row.created === null ? {} : { created: row.created ?? 1 }), ...(row.archived ? { archived: 2 } : {}) }, local: row.local !== false,
  ...(row.directory ? { location: { directory: row.directory } } : {}),
})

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
    readGate: undefined as Promise<void> | undefined, readFails: new Set<string>(), listFails: new Set<string>(),
    /** A title the host returns for `get` (the admission read) when it differs from the list row's, to show which read supplied the title. */
    getTitles: new Map<string, unknown>() }
  const requests: Array<string | undefined> = []
  const reads: string[] = []
  /** Parents whose native child list was read, one entry per read. */
  const listed: string[] = []
  const reports: string[] = []
  const abort = new AbortController()
  const handles = createSessionHandles(abort.signal)
  const entries = createEntryHandles(abort.signal)
  // A row that does not mention a title is titled "Session N" by its place among the local rows given here, so the Sessions of a test can be told
  // apart on screen. A row that must have NO title says `title: undefined`; one that is not in this list at first has its ID for a title.
  const defaults = new Map(rows.filter(row => row.local !== false).map((row, index) => [row.id, `Session ${index + 1}`]))
  const toNative = (row: NativeRow) => nativeSession(row, defaults.get(row.id) ?? row.id)
  const get = async (id: string) => {
    const row = state.rows.find(candidate => candidate.id === id)
    if (!row || state.getFails.has(id)) throw new Error("not found")
    return state.getTitles.has(id) ? { ...toNative(row), title: state.getTitles.get(id) } : toNative(row)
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
  const placement = fakePlacement()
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
    placement: placement.check,
    report: message => reports.push(message),
  })
  /**
   * `ctx.session.list` as the real family inventory calls it (the roots page by cursor, a Session's direct children by `parentID`): the same rows the legacy catalog
   * and journal read, counted in `requests` and `listed`, held by `state.gate` and failed by `state.fail`. The host's own shape: `{ data, cursor: { next } }`.
   */
  const list = async (query: Record<string, unknown>) => {
    // A continuation names only its cursor (`<parent>|<start>`), as the host's does; the first read names the filter.
    const [cursorParent, cursorStart] = typeof query.cursor === "string" ? query.cursor.split("|") : [undefined, undefined]
    const parent = typeof query.parentID === "string" ? query.parentID : cursorParent === undefined ? null : cursorParent === "" ? null : cursorParent
    const start = cursorStart === undefined ? 0 : Number(cursorStart)
    if (parent === null) { requests.push(typeof query.cursor === "string" ? `c${start}` : undefined); await state.gate; if (state.fail) throw new Error("native failure for /home/secret/project ses_secret") }
    else { listed.push(parent); await state.readGate; if (state.listFails.has(parent)) throw new Error("list failed") }
    const limit = typeof query.limit === "number" ? Math.min(query.limit, parent === null ? NATIVE_PAGE_LIMIT : Number.MAX_SAFE_INTEGER) : NATIVE_PAGE_LIMIT
    const rows = state.rows.filter(row => (row.parentID ?? null) === parent)
    const data = rows.slice(start, start + limit).map(toNative)
    return { data, cursor: { next: data.length ? `${parent ?? ""}|${start + data.length}` : null } } // The pinned host: a next cursor on every non-empty page, the last included.
  }
  return { catalog, handles, placement, entries, read, children, isLocal, list, get, state, requests, reads, listed, reports, signal: abort.signal, dispose: () => abort.abort() }
}

export const hostile = {
  title: `<img src=x onerror=alert(1)>"'</script> ../../etc/passwd ses_leak`,
  id: "ses_NATIVE_ID_do_not_leak",
}
