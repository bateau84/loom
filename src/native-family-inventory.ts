import { uid } from "./model.js"
import { NATIVE_PAGE_LIMIT } from "./session-catalog.js"

// The native enumeration behind family navigation (ADR-013 rules 1, 2 and 9), as one owner-internal source.
//
// It makes the two native reads the family design rests on, over the host's own `session.list`:
//   roots(continuation?)  one page of top-level Sessions of EVERY project of the verified database, `{ parentID: null }` with no project or
//                         directory filter, continued by cursor and limit only (rule 9; ARD-022 decision 2). Nothing about the serving instance
//                         is an input, so the list is the same whichever instance serves. Which rows may be shown is placement's to say;
//   family(parentID, project?)  the whole immediate family of one Session in ONE unpaged read, `{ project, parentID, limit: C + 1 }` (rules 1 and 2),
//                         of the PARENT's project (ARD-022 decision 4: the project of the parent's own native record in the read that admitted it; the owner's
//                         project only when none is given), whose children must also pass the owner's path check (B1). A row of any other project fails the read.
// Neither call passes a `directory`, so a Session under another spelling of the directory is listed and the later checks decide.
//
// It performs no admission beyond the native row checks (and the path check of a family): no placement snapshot (ADR-011), no Loom-side check (B1)
// and no handle. Its result is for the owner that asked and is never a response: each released row keeps the native record that
// was read, which placement needs and from which a title may be taken (ARS-022 section 4), so nothing here may be serialized
// as it is. A refused row and the reason for a failure never leave this module: the family is released whole, as the over-limit witness,
// or not at all. The one count it states is `raw`, the rows read before the path check, for the owner's traversal accounting (BR-012); it
// is private to the owner like the records, and no response may carry it. Nothing is kept between calls, and a native cursor is returned
// to the caller, never remembered.
//
// The row checks are the ADR's: a row that is malformed, or does not belong to the question asked, fails the READ and is never skipped,
// because a shorter list would read as a complete one. They run on EVERY raw row before the path check or the limit is applied, so a
// refused or hidden row is checked as strictly as a released one: an ID outside `uid`, or a `time.created` that is not a safe
// non-negative integer, is an incomplete native record (ADR-014). Failures are fixed messages with no native text, identifier or path,
// and an error thrown by `list` or `isLocal` is replaced by one such message, unless the owner has ended: that stays the owner's abort.

/** Family A (BR-010, BR-012 at ed95113b): fixed by the operator, not adjustable. A family of more than this many raw rows is withheld whole. */
export const FAMILY_CHILD_LIMIT = 2000

/** `ctx.session.list` as it is called here: the first read names the filter (a family names its project, the roots of the database none), a continuation names only its cursor and limit. */
export type NativeSessionQuery =
  | Readonly<{ project: string; parentID: string; limit: number }>
  | Readonly<{ parentID: null; limit: number }>
  | Readonly<{ cursor: string; limit: number }>
export type NativeSessionList = (query: NativeSessionQuery) => Promise<unknown>

/** A native row that passed the row checks. `created` is its native `time.created` (a safe integer) and `record` is that very row. */
export type NativeRow = Readonly<{ id: string; created: number; record: Readonly<Record<string, unknown>> }>
/** A child of a family that the owner's path check admitted (B1). */
export type AdmittedSession = NativeRow

/**
 * `raw` is the number of raw immediate child rows the host returned, counted before the path check and so including refused rows. It is
 * private to the owner, for BR-012's traversal bound (R_max = 20,000 raw rows in one walk); it is never released.
 *
 * `over-limit` is the witness that X has more than `FAMILY_CHILD_LIMIT` raw immediate child rows, counting rows that are not local. It carries
 * no row or identity (its `raw` is the rows read, at most `FAMILY_CHILD_LIMIT + 1`), and the owner treats it as any other unavailable family read.
 */
export type FamilyRead =
  | Readonly<{ kind: "family"; raw: number; children: readonly AdmittedSession[] }>
  | Readonly<{ kind: "over-limit"; raw: number }>

/**
 * `empty` is true exactly when the host returned no row at all, which is the only read that says "no top-level Sessions"; a page whose rows
 * were all refused later (by placement) is not empty and still has `next`. `next` is the host's own cursor and embeds native identifiers: the caller must seal it
 * before anything leaves the owner. A repeat of an ID across pages (a rename can move a root between them) is the caller's to remove.
 */
export type RootPage = Readonly<{ rows: readonly NativeRow[]; next: string | null; empty: boolean }>

export interface NativeFamilyInventory {
  roots(continuation?: string): Promise<RootPage>
  /**
   * The whole family of `parentID`. `project` is the project of the PARENT's native record, taken from the read that admitted it in this request (ARD-022
   * decision 4); every route gives it. It defaults to the owner's project only for a caller that has no parent record, and such a caller never reads a family
   * of another project. A row of any project but `project` fails the read, whatever the host returned.
   */
  family(parentID: string, project?: string): Promise<FamilyRead>
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value)
/** The one Session ID alphabet (`uid`): a native ID outside it is an incomplete native record, never a row to skip. */
const isSimpleID = (value: unknown): value is string => {
  try { uid(value); return true } catch { return false }
}

export function createNativeFamilyInventory(deps: {
  /** The owner's project: the default family project. A family row of any project but the one asked for fails the read, whatever the cursor carried. Roots are of every project. */
  project: string
  list: NativeSessionList
  /** The owner's path check (`sessionIsLocal`): same project, workspace and real directory. Applied to the children of a family only. */
  isLocal(session: Record<string, unknown>): Promise<boolean>
  signal: AbortSignal
}): NativeFamilyInventory {
  const { project, signal } = deps

  /**
   * A call into `list` or `isLocal`. Whatever it throws is replaced by one fixed message, so no dependency text, identifier, path or cause
   * leaves this module; but if the owner has ended, the owner's own abort is thrown instead, as everywhere else here.
   */
  async function dependency<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call()
    } catch {
      signal.throwIfAborted()
      throw new Error("Native Session read failed")
    }
  }

  /** One native read: an object with a bounded `data` list. The response is returned for the caller to read the cursor from. */
  async function read(query: NativeSessionQuery, bound: number): Promise<Record<string, unknown> & { data: unknown[] }> {
    signal.throwIfAborted()
    const response = await dependency(async () => deps.list(query))
    signal.throwIfAborted()
    if (!isObject(response) || !Array.isArray(response.data)) throw new Error("Native Session list did not return a data array")
    if (response.data.length > bound) throw new Error("Native Session read is not bounded")
    return response as Record<string, unknown> & { data: unknown[] }
  }

  /**
   * Rule 1 for EVERY raw row of one read, refused ones included: an `id` of the simple-identifier alphabet that is new to the read, this
   * owner's project (a family only: a root is of any project, and its own project is judged against placement), the parent that was asked
   * for (none for a root), and a `time.created` that is a safe non-negative integer. A fork fails a family read (rule 2); a fork root is an
   * ordinary root.
   */
  function checked(data: unknown[], parentID: string | null, familyProject: string): Array<{ id: string; created: number; record: Record<string, unknown> }> {
    const seen = new Set<string>()
    return data.map(raw => {
      if (!isObject(raw)) throw new Error("Native Session row is not an object")
      const { id, time } = raw
      if (!isSimpleID(id)) throw new Error("Native Session row has no valid ID")
      if (seen.has(id)) throw new Error("Native Session read repeats a row")
      seen.add(id)
      if (parentID !== null && raw.projectID !== familyProject) throw new Error("Native Session row belongs to another project")
      if ((raw.parentID ?? null) !== parentID || id === parentID) throw new Error("Native Session row is not in the requested family")
      if (parentID !== null && raw.fork !== undefined && raw.fork !== null) throw new Error("Native family read returned a fork")
      const created = isObject(time) ? time.created : undefined
      if (typeof created !== "number" || !Number.isSafeInteger(created) || created < 0) throw new Error("Native Session row has no valid creation time")
      return { id, created, record: raw }
    })
  }

  /** The path check, row by row in native order. An error from it fails the read; it never makes the result shorter. */
  async function local(rows: ReturnType<typeof checked>): Promise<AdmittedSession[]> {
    const admitted: AdmittedSession[] = []
    for (const row of rows) {
      const isLocal = await dependency(async () => deps.isLocal(row.record))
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
        ? { parentID: null, limit: NATIVE_PAGE_LIMIT } : { cursor: continuation, limit: NATIVE_PAGE_LIMIT }, NATIVE_PAGE_LIMIT)
      if (!isObject(page.cursor)) throw new Error("Native Session list did not return a continuation object")
      const rows = checked(page.data, null, project)
      const next = page.cursor.next
      // An absent or null cursor ends the chain; a cursor that is present but is not text is a malformed host answer, not an end.
      if (next !== undefined && next !== null && (typeof next !== "string" || next.length === 0)) throw new Error("Native Session list returned a malformed continuation")
      return {
        rows: rows.map(row => Object.freeze(row)),
        // A final non-empty page still carries a cursor; an empty page ends the list.
        next: page.data.length === 0 || typeof next !== "string" ? null : next,
        empty: page.data.length === 0,
      }
    },
    async family(parentID, parentProject = project) {
      if (!isSimpleID(parentID)) throw new TypeError("A family read needs a native Session ID")
      if (typeof parentProject !== "string" || parentProject.length === 0) throw new TypeError("A family read needs the parent's project")
      // One more than the limit is read, so that exactly the limit is a family and one more is the witness. The cursor of this read is never followed.
      const page = await read({ project: parentProject, parentID, limit: FAMILY_CHILD_LIMIT + 1 }, FAMILY_CHILD_LIMIT + 1)
      const rows = checked(page.data, parentID, parentProject)
      if (rows.length > FAMILY_CHILD_LIMIT) return { kind: "over-limit", raw: rows.length }
      return { kind: "family", raw: rows.length, children: await local(rows) }
    },
  }
}
