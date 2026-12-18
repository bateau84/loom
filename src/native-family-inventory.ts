import { NATIVE_PAGE_LIMIT } from "./session-catalog.js"

// The native enumeration behind family navigation (ADR-013 rules 1, 2 and 9), as one owner-internal source.
//
// It makes the two native reads the family design rests on, over the host's own `session.list` and the owner's own path check:
//   roots(continuation?)  one page of top-level Sessions, `{ project, parentID: null }`, continued by cursor and limit only (rule 9);
//   family(parentID)      the whole immediate family of one Session in ONE unpaged read, `{ project, parentID, limit: C + 1 }` (rules 1 and 2).
// Neither call passes a `directory`, so a Session under another spelling of the directory is listed and the path check decides.
//
// It performs no admission beyond the native row checks and the path check: no placement snapshot (ADR-011), no Loom-side check (B1)
// and no handle. Its result is for the owner that asked and is never a response: each released row keeps the native record that
// `isLocal` admitted, which placement needs and from which a title may be taken (ARS-022 section 4), so nothing here may be serialized
// as it is. A refused row, a count of rows and the reason for a failure never leave this module: the family is released whole, as the
// over-limit witness, or not at all. Nothing is kept between calls, and a native cursor is returned to the caller, never remembered.
//
// The row checks are the ADR's: a row that does not belong to the question asked fails the READ, it is never skipped, because a
// shorter list would read as a complete one. Failures are fixed messages with no native text, identifier or path.

/** Family A (BR-010, BR-012 at ed95113b): fixed by the operator, not adjustable. A family of more than this many raw rows is withheld whole. */
export const FAMILY_CHILD_LIMIT = 2000

/** `ctx.session.list` as it is called here: the first read names the filter, a continuation names only its cursor and limit. */
export type NativeSessionQuery =
  | Readonly<{ project: string; parentID: string | null; limit: number }>
  | Readonly<{ cursor: string; limit: number }>
export type NativeSessionList = (query: NativeSessionQuery) => Promise<unknown>

/** A native row `isLocal` admitted. `created` is its native `time.created` (a finite number) and `record` is that very row. */
export type AdmittedSession = Readonly<{ id: string; created: number; record: Readonly<Record<string, unknown>> }>

/**
 * `over-limit` is the witness that X has more than `FAMILY_CHILD_LIMIT` raw immediate child rows, counting rows that are not local. It carries
 * no row, count or identity, and the owner treats it as any other unavailable family read.
 */
export type FamilyRead = Readonly<{ kind: "family"; children: readonly AdmittedSession[] }> | Readonly<{ kind: "over-limit" }>

/**
 * `empty` is true exactly when the host returned no row at all, which is the only read that says "no top-level Sessions"; a page whose rows
 * were all refused is not empty and still has `next`. `next` is the host's own cursor and embeds native identifiers: the caller must seal it
 * before anything leaves the owner. A repeat of an ID across pages (a rename can move a root between them) is the caller's to remove.
 */
export type RootPage = Readonly<{ rows: readonly AdmittedSession[]; next: string | null; empty: boolean }>

export interface NativeFamilyInventory {
  roots(continuation?: string): Promise<RootPage>
  family(parentID: string): Promise<FamilyRead>
}

const OVER_LIMIT: FamilyRead = Object.freeze({ kind: "over-limit" })
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value)

export function createNativeFamilyInventory(deps: {
  /** The owner's project. A row of any other project fails the read, whatever the cursor carried. */
  project: string
  list: NativeSessionList
  /** The owner's path check (`sessionIsLocal`): same project, workspace and real directory. */
  isLocal(session: Record<string, unknown>): Promise<boolean>
  signal: AbortSignal
}): NativeFamilyInventory {
  const { project, signal } = deps

  /** One native read: an object with a bounded `data` list. The response is returned for the caller to read the cursor from. */
  async function read(query: NativeSessionQuery, bound: number): Promise<Record<string, unknown> & { data: unknown[] }> {
    signal.throwIfAborted()
    const response = await deps.list(query)
    signal.throwIfAborted()
    if (!isObject(response) || !Array.isArray(response.data)) throw new Error("Native Session list did not return a data array")
    if (response.data.length > bound) throw new Error("Native Session read is not bounded")
    return response as Record<string, unknown> & { data: unknown[] }
  }

  /**
   * Rule 1 for EVERY raw row of one read, refused ones included: a string `id` that is new to the read, this owner's project, the parent that
   * was asked for (none for a root), and a numeric `time.created`. A fork fails a family read (rule 2); a fork root is an ordinary root.
   */
  function checked(data: unknown[], parentID: string | null): Array<{ id: string; created: number; record: Record<string, unknown> }> {
    const seen = new Set<string>()
    return data.map(raw => {
      if (!isObject(raw)) throw new Error("Native Session row is not an object")
      const { id, time } = raw
      if (typeof id !== "string" || id.length === 0) throw new Error("Native Session row has no ID")
      if (seen.has(id)) throw new Error("Native Session read repeats a row")
      seen.add(id)
      if (raw.projectID !== project) throw new Error("Native Session row belongs to another project")
      if ((raw.parentID ?? null) !== parentID || id === parentID) throw new Error("Native Session row is not in the requested family")
      if (parentID !== null && raw.fork !== undefined && raw.fork !== null) throw new Error("Native family read returned a fork")
      const created = isObject(time) ? time.created : undefined
      if (typeof created !== "number" || !Number.isFinite(created)) throw new Error("Native Session row has no creation time")
      return { id, created, record: raw }
    })
  }

  /** The path check, row by row in native order. An error from it fails the read; it never makes the result shorter. */
  async function local(rows: ReturnType<typeof checked>): Promise<AdmittedSession[]> {
    const admitted: AdmittedSession[] = []
    for (const row of rows) {
      const isLocal = await deps.isLocal(row.record)
      signal.throwIfAborted()
      if (isLocal) admitted.push(Object.freeze(row))
    }
    return admitted
  }

  return {
    async roots(continuation) {
      if (continuation !== undefined && (typeof continuation !== "string" || continuation.length === 0))
        throw new TypeError("A root continuation is a native cursor")
      const page = await read(continuation === undefined
        ? { project, parentID: null, limit: NATIVE_PAGE_LIMIT } : { cursor: continuation, limit: NATIVE_PAGE_LIMIT }, NATIVE_PAGE_LIMIT)
      if (!isObject(page.cursor)) throw new Error("Native Session list did not return a continuation object")
      const rows = checked(page.data, null)
      const next = page.cursor.next
      return {
        rows: await local(rows),
        // A final non-empty page still carries a cursor; an empty page ends the list.
        next: page.data.length === 0 || typeof next !== "string" || next.length === 0 ? null : next,
        empty: page.data.length === 0,
      }
    },
    async family(parentID) {
      if (typeof parentID !== "string" || parentID.length === 0) throw new TypeError("A family read needs a native Session ID")
      // One more than the limit is read, so that exactly the limit is a family and one more is the witness. The cursor of this read is never followed.
      const page = await read({ project, parentID, limit: FAMILY_CHILD_LIMIT + 1 }, FAMILY_CHILD_LIMIT + 1)
      const rows = checked(page.data, parentID)
      if (rows.length > FAMILY_CHILD_LIMIT) return OVER_LIMIT
      return { kind: "family", children: await local(rows) }
    },
  }
}
