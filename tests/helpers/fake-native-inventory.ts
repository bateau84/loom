import { createSessionCatalog, NATIVE_PAGE_LIMIT } from "../../src/session-catalog.js"

export type NativeRow = { id: string; title?: string; parentID?: string; archived?: boolean; local?: boolean }

/**
 * A native Session inventory with the pinned host's list semantics
 * (OpenCode 2.4.2–2.5.1, `core/src/session.ts` list): ordered pages, a `next`
 * cursor on every non-empty page including the last one, and an empty page at
 * the end. Only the catalog's own dependencies are faked; the catalog is real.
 * `local` stands in for the plugin's real-path membership check, which the core
 * owner tests exercise separately.
 */
export function nativeInventory(rows: NativeRow[]) {
  const state = { rows, fail: false, gate: undefined as Promise<void> | undefined, getFails: new Set<string>() }
  const requests: Array<string | undefined> = []
  const reports: string[] = []
  const abort = new AbortController()
  const toNative = (row: NativeRow) => ({
    id: row.id, title: row.title, parentID: row.parentID,
    time: { created: 1, ...(row.archived ? { archived: 2 } : {}) }, local: row.local !== false,
  })
  const catalog = createSessionCatalog({
    signal: abort.signal,
    list: async cursor => {
      requests.push(cursor)
      await state.gate
      if (state.fail) throw new Error("native failure for /home/secret/project ses_secret")
      const start = cursor === undefined ? 0 : Number(cursor.slice(1))
      const data = state.rows.slice(start, start + NATIVE_PAGE_LIMIT).map(toNative)
      return { data, next: data.length ? `c${start + data.length}` : null }
    },
    get: async id => {
      const row = state.rows.find(candidate => candidate.id === id)
      if (!row || state.getFails.has(id)) throw new Error("not found")
      return toNative(row)
    },
    isLocal: async session => session.local === true,
    report: message => reports.push(message),
  })
  return { catalog, state, requests, reports, dispose: () => abort.abort() }
}

export const hostile = {
  title: `<img src=x onerror=alert(1)>"'</script> ../../etc/passwd ses_leak`,
  id: "ses_NATIVE_ID_do_not_leak",
}
