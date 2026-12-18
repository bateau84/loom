import { createNativeFamilyInventory, type NativeSessionList } from "../../src/native-family-inventory.js"
import { nativeSession, type NativeRow } from "./fake-native-inventory.js"

/**
 * The host side of a family walk over synthetic native rows: `session.list` with the pinned host's parent filter and `limit` (no cursor is ever
 * followed), `isLocal` as the fixture's `local` flag, and the REAL native family inventory over them. Only the host is faked. Each row also carries
 * the project, directory and update time that placement compares, so a real placement check can run over it.
 */
export const PROJECT = "prj_owner"
export const WORK = "/work/atlas"

export function familyHost(rows: NativeRow[], options: {
  /** Called with each family read's parent, before it answers. */
  onRead?: (parent: string) => void | Promise<void>
  /** Parents whose read fails with a message that holds native text. */
  failRead?: ReadonlySet<string>
} = {}) {
  const byParent = new Map<string, NativeRow[]>()
  for (const row of rows) if (row.parentID !== undefined) byParent.set(row.parentID, [...(byParent.get(row.parentID) ?? []), row])
  const reads: string[] = []
  const list: NativeSessionList = async query => {
    if ("cursor" in query) throw new Error("a family read is never continued")
    reads.push(query.parentID as string)
    await options.onRead?.(query.parentID as string)
    if (options.failRead?.has(query.parentID as string)) throw new Error("SECRET host failure")
    const data = (byParent.get(query.parentID as string) ?? []).slice(0, query.limit).map(row => {
      const native = nativeSession(row, row.id)
      return { ...native, projectID: PROJECT, location: { directory: WORK }, time: { ...native.time, updated: 100 } }
    })
    return { data, cursor: { next: null } }
  }
  const owner = new AbortController()
  const inventory = createNativeFamilyInventory({ project: PROJECT, list, isLocal: async session => session.local === true, signal: owner.signal })
  return { reads, inventory }
}
