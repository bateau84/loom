import { describe, expect, test } from "bun:test"
import { createNativeFamilyInventory, FAMILY_CHILD_LIMIT, type NativeSessionList } from "../src/native-family-inventory.js"
import { NATIVE_PAGE_LIMIT } from "../src/session-catalog.js"
import { hostile, nativeSession, type NativeRow } from "./helpers/fake-native-inventory.js"
import { createdAt, eligibleChildren, fanOut, FAMILY, FAMILY_CREATED, familyRows, familyRowsWith, MALFORMED_CHILD, rawTraversal, traversalRows, TRAVERSAL_ROOT } from "./helpers/family-fixtures.js"

// The native enumeration of ADR-013 (rules 1, 2 and 9) over the existing fixtures. Only the host is faked: `list` has the pinned host's
// semantics (a filter on the first read, a cursor that carries it on the next, `limit` honoured, a next cursor on every non-empty page) and
// `isLocal` stands in for the plugin's real-path check, as in the other owner tests. The adapter under test is real.
// The roots read is the database's own (ARD-022 decision 2): no project is asked for, rows of any project are released, and the path check never runs for them.

const PROJECT = "prj_owner"

type Transform = (native: Record<string, unknown>) => unknown

/** A host over `rows`. `transform` rewrites each row as the host returns it; `ignoreLimit` is a host that does not cap a read. */
function host(rows: NativeRow[], options: { transform?: Transform; ignoreLimit?: boolean; respond?: (data: unknown[]) => unknown } = {}) {
  const requests: Array<Record<string, unknown>> = []
  /** Every row object the host handed over, in order: what a record must be, not a copy of. */
  const returned: unknown[] = []
  const cursors = new Map<string, { parentID: string | null; offset: number }>()
  const topLevel = rows.filter(row => row.parentID === undefined)
  const byParent = new Map<string, NativeRow[]>()
  for (const row of rows) if (row.parentID !== undefined) byParent.set(row.parentID, [...(byParent.get(row.parentID) ?? []), row])
  const list: NativeSessionList = async query => {
    requests.push({ ...query })
    const scope = "cursor" in query ? cursors.get(query.cursor) : { parentID: query.parentID, offset: 0 }
    if (!scope) throw new Error("invalid cursor")
    const matching = scope.parentID === null ? topLevel : byParent.get(scope.parentID) ?? []
    const slice = matching.slice(scope.offset, options.ignoreLimit ? undefined : scope.offset + query.limit)
    const data = slice.map(row => {
      const native = { ...nativeSession(row, row.id), projectID: PROJECT }
      return options.transform ? options.transform(native) : native
    })
    returned.push(...data)
    const next = slice.length ? `c${cursors.size}` : null
    if (next) cursors.set(next, { parentID: scope.parentID, offset: scope.offset + slice.length })
    return options.respond ? options.respond(data) : { data, cursor: { next } }
  }
  return { list, requests, returned }
}

/** The plugin's `sessionIsLocal` for these rows: the fixture's `local` flag. It records every row it was asked about. */
function locality() {
  const seen: Record<string, unknown>[] = []
  return { seen, isLocal: async (session: Record<string, unknown>) => { seen.push(session); return session.local === true } }
}

function inventoryOver(rows: NativeRow[], options: Parameters<typeof host>[1] = {}, signal = new AbortController().signal) {
  const native = host(rows, options)
  const local = locality()
  return { ...native, ...local, inventory: createNativeFamilyInventory({ project: PROJECT, list: native.list, isLocal: local.isLocal, signal }) }
}

const ids = (read: Awaited<ReturnType<ReturnType<typeof createNativeFamilyInventory>["family"]>>) =>
  read.kind === "family" ? read.children.map(child => child.id) : []

describe("family read (ADR-013 rules 1 and 2)", () => {
  test("one unpaged read of the whole family, no directory, cursor or order, nothing kept", async () => {
    const rows = fanOut("ses_p", 51)
    const { inventory, requests } = inventoryOver(rows)
    const read = await inventory.family("ses_p")
    expect(requests).toEqual([{ project: PROJECT, parentID: "ses_p", limit: 2001 }])
    expect(FAMILY_CHILD_LIMIT).toBe(2000)
    expect(read.kind).toBe("family")
    expect(ids(read)).toEqual(eligibleChildren(rows, "ses_p").map(row => row.id))
    expect(ids(read)).toHaveLength(51)
    await inventory.family("ses_p")
    expect(requests).toHaveLength(2) // no cache across reads
  })

  test("native time.created and the admitting record are kept exactly as the host gave them", async () => {
    const rows: NativeRow[] = [{ id: "ses_p" },
      { id: "c0", parentID: "ses_p", created: 0, title: hostile.title }, { id: "c1", parentID: "ses_p", created: 1_765_000_000_123 },
      { id: "c2", parentID: "ses_p", created: Number.MAX_SAFE_INTEGER }]
    const { inventory, seen, returned } = inventoryOver(rows)
    const read = await inventory.family("ses_p")
    if (read.kind !== "family") throw new Error("expected a family")
    expect(read.children.map(child => child.created)).toEqual([0, 1_765_000_000_123, Number.MAX_SAFE_INTEGER])
    // The very objects the host returned and `isLocal` admitted, in native order: the title and placement input of this read, unaltered.
    expect(read.children).toHaveLength(seen.length)
    read.children.forEach((child, index) => { expect(child.record).toBe(seen[index]!); expect(child.record).toBe(returned[index] as Record<string, unknown>) })
    expect(read.children[0]!.record.title).toBe(hostile.title)
  })

  test("the existing family: refused rows are absent, order is native, and times are the native creation times", async () => {
    const { inventory, requests } = inventoryOver(familyRows())
    const read = await inventory.family(FAMILY.root)
    expect(ids(read)).toEqual([FAMILY.empty, FAMILY.reused, FAMILY.kid])
    if (read.kind !== "family") throw new Error("expected a family")
    expect(read.children.map(child => child.created)).toEqual([FAMILY_CREATED.empty, FAMILY_CREATED.reused, FAMILY_CREATED.kid].map(createdAt))
    // The excluded branch is never reached through the refused child, and a grandchild is not a member of the root's family.
    const text = JSON.stringify(read)
    for (const unreachable of [FAMILY.cut, FAMILY.cutKid, FAMILY.grandA, FAMILY.grandB]) expect(text).not.toContain(unreachable)
    expect(requests).toHaveLength(1)
    expect(ids(await inventory.family(FAMILY.kid))).toEqual([FAMILY.grandA, FAMILY.grandB])
  })

  test("a childless or unknown parent is an empty family, not an unavailable one", async () => {
    const { inventory } = inventoryOver(familyRows())
    expect(await inventory.family(FAMILY.empty)).toEqual({ kind: "family", raw: 0, children: [] })
    expect(await inventory.family("ses_not_there")).toEqual({ kind: "family", raw: 0, children: [] })
  })

  test("sparse: a family whose every row is refused is empty and releases nothing of them", async () => {
    const rows = fanOut("ses_p", 5, 5)
    const { inventory, seen } = inventoryOver(rows)
    const read = await inventory.family("ses_p")
    expect(read).toEqual({ kind: "family", raw: 5, children: [] })
    expect(seen).toHaveLength(5) // every raw row was checked in order, none released
  })

  test.each([
    ["exactly 2,000 raw, all local", 2000, 0, 2000],
    ["exactly 2,000 raw, one refused", 2000, 1, 1999],
    ["51 eligible", 51, 0, 51],
  ])("%s does not reach the limit", async (_name, raw, excluded, expected) => {
    const { inventory, requests } = inventoryOver(fanOut("ses_p", raw, excluded))
    const read = await inventory.family("ses_p")
    expect(read.kind).toBe("family")
    expect(ids(read)).toHaveLength(expected)
    expect(requests).toHaveLength(1)
  })

  test.each([
    ["2,001 raw, all local", 2001, 0],
    ["2,001 raw, a hidden row crossing the limit", 2001, 1],
    ["2,001 raw, most of them refused", 2001, 1500],
    ["more rows than the host will return", 2600, 0],
  ])("%s is over the limit: a witness with no rows, count or identity", async (_name, raw, excluded) => {
    const { inventory, requests, seen } = inventoryOver(fanOut("ses_p", raw, excluded))
    const read = await inventory.family("ses_p")
    expect(read).toEqual({ kind: "over-limit", raw: 2001 }) // the raw rows read, private to the owner: never an identity, and never released
    expect(JSON.stringify(read)).not.toContain("ses_p")
    expect(requests).toEqual([{ project: PROJECT, parentID: "ses_p", limit: 2001 }]) // one read, never continued
    expect(seen).toHaveLength(0) // no locality check runs on a family that is withheld whole
  })

  test("a continuation cursor on the family read is never followed", async () => {
    const { inventory, requests } = inventoryOver(fanOut("ses_p", 3))
    await inventory.family("ses_p")
    expect(requests).toHaveLength(1)
    expect(requests[0]).not.toHaveProperty("cursor")
  })

  test("aliases: no directory filter, so a child under another spelling of the directory is listed and the path check decides", async () => {
    const rows: NativeRow[] = [{ id: "ses_p" },
      { id: "alias", parentID: "ses_p", directory: "/work/alias-of-project" }, { id: "same", parentID: "ses_p", directory: "/work/project" },
      { id: "elsewhere", parentID: "ses_p", directory: "/work/other", local: false }]
    const { inventory, requests } = inventoryOver(rows)
    const read = await inventory.family("ses_p")
    expect(ids(read)).toEqual(["alias", "same"])
    expect(requests[0]).not.toHaveProperty("directory")
    expect(JSON.stringify(read)).not.toContain("/work/other")
    expect(JSON.stringify(read)).not.toContain("elsewhere")
  })

  const base = () => fanOut("ses_p", 3)
  const corrupt = (index: number, change: (native: Record<string, unknown>) => unknown): Transform => {
    let at = -1
    return native => (++at === index ? change(native) : native)
  }
  test.each([
    ["a fork row", { rows: [{ id: "ses_p" }, { id: "c0", parentID: "ses_p" }, { id: "c1", parentID: "ses_p", fork: true }] }],
    ["a row with no creation time", { rows: [{ id: "ses_p" }, { id: "c0", parentID: "ses_p" }, { id: "c1", parentID: "ses_p", created: null }] }],
    ["a creation time that is not a number", { transform: corrupt(1, native => ({ ...native, time: { created: "1" } })) }],
    ["a creation time that is not finite", { transform: corrupt(1, native => ({ ...native, time: { created: Number.POSITIVE_INFINITY } })) }],
    ["a row with no time at all", { transform: corrupt(1, native => ({ ...native, time: undefined })) }],
    ["a row of another project", { transform: corrupt(1, native => ({ ...native, projectID: "prj_other" })) }],
    ["a row with no project", { transform: corrupt(1, native => ({ ...native, projectID: undefined })) }],
    ["a row naming another parent", { transform: corrupt(1, native => ({ ...native, parentID: "ses_other" })) }],
    ["a row with no parent", { transform: corrupt(1, native => ({ ...native, parentID: undefined })) }],
    ["a row that is its own parent", { transform: corrupt(1, native => ({ ...native, id: "ses_p" })) }],
    ["a row with no string id", { transform: corrupt(1, native => ({ ...native, id: 42 })) }],
    ["a row that is not an object", { transform: corrupt(1, () => null) }],
    ["a duplicate ID", { transform: corrupt(2, native => ({ ...native, id: base()[1]!.id })) }],
    ["a refused row of another project, which is not skipped", { transform: corrupt(1, native => ({ ...native, local: false, projectID: "prj_other" })) }],
    ["a host that does not cap the read", { rows: fanOut("ses_p", 2002), ignoreLimit: true }],
    ["a response with no data", { respond: () => ({ cursor: { next: null } }) }],
    ["a response whose data is not a list", { respond: () => ({ data: "rows" }) }],
    ["a response that is not an object", { respond: () => null }],
  ] as Array<[string, { rows?: NativeRow[]; transform?: Transform; ignoreLimit?: boolean; respond?: (data: unknown[]) => unknown }]>)(
    "%s fails the whole read: no partial family, no reason or identity", async (_name, { rows, ...options }) => {
      const given = rows ?? base()
      const { inventory } = inventoryOver(given, options)
      const failure = await inventory.family("ses_p").then(() => undefined, error => error as Error)
      expect(failure).toBeInstanceOf(Error)
      for (const leak of [...given.map(row => row.id), "prj_other", "ses_other"]) expect(failure!.message).not.toContain(leak)
    })

  test("the readable baseline reads whole; a malformed child fails only the read of its own parent, and a parentless fork stays an ordinary root", async () => {
    const baseline = inventoryOver(familyRows())
    expect(ids(await baseline.inventory.family(FAMILY.root))).toEqual([FAMILY.empty, FAMILY.reused, FAMILY.kid]) // the refused child costs its siblings nothing
    for (const key of Object.keys(MALFORMED_CHILD) as Array<keyof typeof MALFORMED_CHILD>) {
      const { inventory, seen } = inventoryOver(familyRowsWith(key))
      await expect(inventory.family(FAMILY.root)).rejects.toThrow()
      expect(seen).toHaveLength(0) // found in the raw rows, before any path check
      expect(ids(await inventory.family(FAMILY.kid))).toEqual([FAMILY.grandA, FAMILY.grandB])
      expect((await inventory.roots()).rows.map(row => row.id)).toEqual([FAMILY.root, FAMILY.archivedRoot, FAMILY.forkRoot])
    }
  })

  test("a failing host read or path check is reported generically: no dependency text, identity, path or cause", async () => {
    const secret = new Error("native failure for /home/secret/project ses_secret")
    for (const thrown of [secret, "ses_secret /home/secret", { message: "ses_secret" }]) {
      const rows = fanOut("ses_p", 3) // one top-level Session and three children: both reads have a row to check
      const inventories = [
        createNativeFamilyInventory({ project: PROJECT, list: async () => { throw thrown }, isLocal: async () => true, signal: new AbortController().signal }),
        createNativeFamilyInventory({ project: PROJECT, list: host(rows).list, isLocal: async () => { throw thrown }, signal: new AbortController().signal }),
      ]
      // The roots read has no path check, so only the host's own failure reaches it; a family read fails on either.
      for (const [index, inventory] of inventories.entries()) for (const read of index === 0 ? [() => inventory.family("ses_p"), () => inventory.roots()] : [() => inventory.family("ses_p")]) {
        const failure = await read().then(() => undefined, error => error as Error)
        expect(failure).toBeInstanceOf(Error)
        expect(failure).not.toBe(thrown)
        expect(failure!.message).toBe("Native Session read failed")
        expect("cause" in failure!).toBe(false)
        expect(JSON.stringify(failure)).not.toContain("secret")
      }
    }
  })

  test("an ended owner is reported as its own abort, whatever the dependency threw, and never as a dependency failure", async () => {
    const secret = new Error("native failure for /home/secret/project ses_secret")
    const ended = new AbortController()
    ended.abort()
    await expect(inventoryOver(fanOut("ses_p", 3), {}, ended.signal).inventory.family("ses_p")).rejects.toMatchObject({ name: "AbortError" })
    const midList = new AbortController()
    const listFails = createNativeFamilyInventory({ project: PROJECT, signal: midList.signal, isLocal: async () => true, list: async () => { midList.abort(); throw secret } })
    await expect(listFails.family("ses_p")).rejects.toMatchObject({ name: "AbortError" })
    const midCheck = new AbortController()
    const checkFails = createNativeFamilyInventory({ project: PROJECT, signal: midCheck.signal, list: host(fanOut("ses_p", 3)).list, isLocal: async () => { midCheck.abort(); throw secret } })
    await expect(checkFails.family("ses_p")).rejects.toMatchObject({ name: "AbortError" })
    const reason = new Error("owner stopped")
    const withReason = new AbortController()
    const listReason = createNativeFamilyInventory({ project: PROJECT, signal: withReason.signal, isLocal: async () => true, list: async () => { withReason.abort(reason); throw secret } })
    await expect(listReason.roots()).rejects.toBe(reason) // the owner's own abort reason, exactly as throwIfAborted gives it
    const during = new AbortController()
    const midRead = createNativeFamilyInventory({ project: PROJECT, list: host(fanOut("ses_p", 3)).list, isLocal: async () => { during.abort(); return true }, signal: during.signal })
    await expect(midRead.family("ses_p")).rejects.toMatchObject({ name: "AbortError" })
  })

  test("an owner that ends while the host read is pending reads nothing, even with no row left to check", async () => {
    for (const read of [(inventory: ReturnType<typeof createNativeFamilyInventory>) => inventory.family("ses_p"), (inventory: ReturnType<typeof createNativeFamilyInventory>) => inventory.roots()]) {
      const ending = new AbortController()
      const inventory = createNativeFamilyInventory({ project: PROJECT, signal: ending.signal, isLocal: async () => true,
        list: async () => { ending.abort(); return { data: [], cursor: { next: null } } } })
      await expect(read(inventory)).rejects.toThrow()
    }
  })

  test("the parent argument must be a native Session ID", async () => {
    const { inventory, requests } = inventoryOver(fanOut("ses_p", 1))
    for (const bad of ["", 7, null, undefined]) await expect(inventory.family(bad as unknown as string)).rejects.toThrow()
    expect(requests).toHaveLength(0)
  })
})

/** Row defects that fail EITHER read: the second raw row is changed. A refused row (`local: false`) is checked as strictly as any other. */
const rowDefects: Array<[string, (native: Record<string, unknown>) => unknown, string[]]> = [
  ["a negative creation time", native => ({ ...native, time: { created: -5 } }), []],
  ["a fractional creation time", native => ({ ...native, time: { created: 0.5 } }), []],
  ["a creation time past the safe integers", native => ({ ...native, time: { created: 2 ** 53 } }), []],
  ["a creation time that is NaN", native => ({ ...native, time: { created: Number.NaN } }), []],
  ["an ID with a space", native => ({ ...native, id: "has space" }), ["has space"]],
  ["an empty ID", native => ({ ...native, id: "" }), []],
  ["an ID of 121 characters", native => ({ ...native, id: "x".repeat(121) }), ["xxxxxxxx"]],
  ["an ID that starts with a separator", native => ({ ...native, id: "_lead" }), ["_lead"]],
  ["a path as an ID", native => ({ ...native, id: "../etc/passwd" }), ["etc"]],
  ["a refused row with a negative creation time", native => ({ ...native, local: false, time: { created: -5 } }), []],
  ["a refused row with a fractional creation time", native => ({ ...native, local: false, time: { created: 1.5 } }), []],
  ["a refused row with an ID outside the simple alphabet", native => ({ ...native, local: false, id: "bad id/ x" }), ["bad id"]],
]
const second = (change: (native: Record<string, unknown>) => unknown): Transform => {
  let at = -1
  return native => (++at === 1 ? change(native) : native)
}

describe("a malformed raw row fails either read before any filtering (ADR-013 rule 1, ADR-014 'incomplete native record')", () => {
  test.each(rowDefects)("family read: %s", async (_name, change, leaks) => {
    const given = fanOut("ses_p", 3)
    const { inventory, seen } = inventoryOver(given, { transform: second(change) })
    const failure = await inventory.family("ses_p").then(() => undefined, error => error as Error)
    expect(failure).toBeInstanceOf(Error)
    expect(seen).toHaveLength(0) // before the path check: a refused row is no exception
    for (const leak of [...given.map(row => row.id), ...leaks]) expect(failure!.message).not.toContain(leak)
  })

  test.each(rowDefects)("root page: %s", async (_name, change, leaks) => {
    const given: NativeRow[] = [{ id: "ses_a" }, { id: "ses_b" }, { id: "ses_c" }]
    const { inventory, seen } = inventoryOver(given, { transform: second(change) })
    const failure = await inventory.roots().then(() => undefined, error => error as Error)
    expect(failure).toBeInstanceOf(Error)
    expect(seen).toHaveLength(0)
    for (const leak of [...given.map(row => row.id), ...leaks]) expect(failure!.message).not.toContain(leak)
  })

  test("the edges of the valid ranges are accepted on both reads: time 0 and 2^53 - 1, an ID of 1 and of 120 characters", async () => {
    const long = "a".repeat(120)
    const rows: NativeRow[] = [{ id: "p" }, { id: "x", parentID: "p", created: 0 }, { id: long, parentID: "p", created: Number.MAX_SAFE_INTEGER }]
    const family = await inventoryOver(rows).inventory.family("p")
    expect(ids(family)).toEqual(["x", long])
    const roots = await inventoryOver([{ id: "r", created: 0 }, { id: long, created: Number.MAX_SAFE_INTEGER }]).inventory.roots()
    expect(roots.rows.map(row => row.id)).toEqual(["r", long])
  })

  test("a family is read under the project of its PARENT's record, and a row of any other project fails the read (ARD-022 decision 4)", async () => {
    const rows = fanOut("ses_p", 3)
    const other = (project: string) => ({ transform: (native: Record<string, unknown>) => ({ ...native, projectID: project }) })
    // The parent's project is asked for, whatever the owner's is, and rows of that project are the family.
    const named = inventoryOver(rows, other("prj_other"))
    const read = await named.inventory.family("ses_p", "prj_other")
    expect(named.requests).toEqual([{ project: "prj_other", parentID: "ses_p", limit: 2001 }])
    expect(ids(read)).toEqual(eligibleChildren(rows, "ses_p").map(row => row.id))
    // The owner's project is only the default: the same rows, asked for under it, are another project's and fail the read whole.
    await expect(inventoryOver(rows, other("prj_other")).inventory.family("ses_p")).rejects.toThrow("Native Session row belongs to another project")
    // And a host that answers with a row of a different project than was asked for fails it, as before.
    await expect(inventoryOver(rows, other("prj_third")).inventory.family("ses_p", "prj_other")).rejects.toThrow("Native Session row belongs to another project")
    // A project that is not text names no family.
    const none = inventoryOver(rows)
    for (const bad of ["", 7, null]) await expect(none.inventory.family("ses_p", bad as unknown as string)).rejects.toThrow()
    expect(none.requests).toHaveLength(0)
  })

  test("the parent argument of a family read must also be a simple ID", async () => {
    const { inventory, requests } = inventoryOver(fanOut("ses_p", 1))
    for (const bad of ["has space", "../x", "x".repeat(121)]) await expect(inventory.family(bad)).rejects.toThrow()
    expect(requests).toHaveLength(0)
  })
})

describe("raw row accounting, private to the owner (BR-012 R_max = 20,000, counted before the path check)", () => {
  const walk = async (rows: NativeRow[], root: string) => {
    const { inventory } = inventoryOver(rows)
    let raw = 0, overLimit = 0, eligible = 0
    const queue = [root]
    for (let at = 0; at < queue.length; at++) {
      const read = await inventory.family(queue[at]!)
      raw += read.raw
      if (read.kind === "over-limit") { overLimit++; continue }
      eligible += read.children.length
      queue.push(...read.children.map(child => child.id))
    }
    return { raw, overLimit, eligible }
  }

  test("each family read states the raw rows it read, refused ones included; the over-limit witness states the rows read", async () => {
    expect((await inventoryOver(fanOut("ses_p", 51)).inventory.family("ses_p")).raw).toBe(51)
    const refused = await inventoryOver(fanOut("ses_p", 2000, 1)).inventory.family("ses_p")
    expect(refused).toMatchObject({ kind: "family", raw: 2000 })
    expect(ids(refused)).toHaveLength(1999)
    expect(await inventoryOver(fanOut("ses_p", 5, 5)).inventory.family("ses_p")).toEqual({ kind: "family", raw: 5, children: [] })
    expect(await inventoryOver(fanOut("ses_p", 2001, 1)).inventory.family("ses_p")).toEqual({ kind: "over-limit", raw: 2001 })
    expect(await inventoryOver(fanOut("ses_p", 2600)).inventory.family("ses_p")).toEqual({ kind: "over-limit", raw: 2001 })
  })

  test("a whole traversal of 20,000 raw rows is distinguishable from one of 20,001 with every parent at or below 2,000", async () => {
    for (const total of [20000, 20001]) {
      const rows = traversalRows(total)
      const walked = await walk(rows, TRAVERSAL_ROOT)
      expect(walked.raw).toBe(rawTraversal(rows, TRAVERSAL_ROOT))
      expect(walked.raw).toBe(total)
      expect(walked.overLimit).toBe(0)
      expect(walked.raw > 20000).toBe(total === 20001)
    }
  }, 60000)

  test("hidden rows count toward the traversal: the raw total is unchanged while fewer rows are eligible", async () => {
    const rows = traversalRows(20000, 5)
    const walked = await walk(rows, TRAVERSAL_ROOT)
    expect(walked.raw).toBe(20000)
    expect(walked.raw).toBe(rawTraversal(rows, TRAVERSAL_ROOT))
    expect(walked.eligible).toBe(20000 - 5)
  }, 60000)
})

describe("root page (ADR-013 rule 9)", () => {
  const roots = (count: number): NativeRow[] => Array.from({ length: count }, (_, i) => ({ id: `ses_r${String(i).padStart(3, "0")}`, created: 100 + i }))

  test("pages by cursor and limit only, in native order, to an empty page", async () => {
    const rows = roots(120)
    const { inventory, requests } = inventoryOver(rows)
    const collected: string[] = []
    const sizes: number[] = []
    let page = await inventory.roots()
    for (;;) {
      sizes.push(page.rows.length)
      collected.push(...page.rows.map(row => row.id))
      if (page.next === null) break
      page = await inventory.roots(page.next)
    }
    expect(collected).toEqual(rows.map(row => row.id))
    expect(sizes).toEqual([50, 50, 20, 0])
    expect(NATIVE_PAGE_LIMIT).toBe(50)
    expect(requests[0]).toEqual({ parentID: null, limit: 50 }) // no project and no directory: the list is the database's, whichever instance asks
    for (const request of requests.slice(1)) expect(request).toEqual({ cursor: expect.any(String), limit: 50 }) // no project, parent or directory beside a cursor
    expect(requests).toHaveLength(4)
  })

  test("a non-empty final page still carries its cursor; only an empty page ends the list", async () => {
    const { inventory } = inventoryOver(roots(7))
    const first = await inventory.roots()
    expect(first.rows).toHaveLength(7)
    expect(first.empty).toBe(false)
    expect(first.next).toEqual(expect.any(String))
    const last = await inventory.roots(first.next!)
    expect(last).toEqual({ rows: [], next: null, empty: true })
  })

  test("an empty page ends the list even if the host still hands over a cursor", async () => {
    const { inventory } = inventoryOver([], { respond: data => ({ data, cursor: { next: "still-here" } }) })
    expect(await inventory.roots()).toEqual({ rows: [], next: null, empty: true })
  })

  test.each([[42], [""], [{}], [true], [["next"]]])("a present continuation that is %p fails the page, with rows or without", async malformed => {
    for (const rows of [roots(3), []]) {
      const { inventory } = inventoryOver(rows, { respond: data => ({ data, cursor: { next: malformed } }) })
      await expect(inventory.roots()).rejects.toThrow()
    }
  })

  test("an absent or null continuation ends the chain and still releases the page", async () => {
    for (const cursor of [{}, { next: null }, { next: undefined }]) {
      const { inventory } = inventoryOver(roots(3), { respond: data => ({ data, cursor }) })
      const page = await inventory.roots()
      expect(page.rows).toHaveLength(3)
      expect(page.next).toBeNull()
      expect(page.empty).toBe(false)
    }
  })

  test("the roots read judges no row's locality or project: every row is released and the path check never runs", async () => {
    const rows = [...roots(50).map(row => ({ ...row, local: false })), ...roots(60).slice(50)]
    const { inventory, seen } = inventoryOver(rows, { transform: native => native.id === "ses_r007" ? { ...native, projectID: "prj_other" } : native })
    const first = await inventory.roots()
    expect(first.rows.map(row => row.id)).toEqual(rows.slice(0, 50).map(row => row.id)) // refused-here and other-project rows included, in native order
    expect(first.empty).toBe(false)
    expect(first.next).toEqual(expect.any(String))
    const next = await inventory.roots(first.next!)
    expect(next.rows).toHaveLength(10)
    expect(seen).toHaveLength(0)
    const none = await inventoryOver([]).inventory.roots()
    expect(none).toEqual({ rows: [], next: null, empty: true })
  })

  test("archived and fork roots are roots, a root of another project is a root too; the Session's own children are not released", async () => {
    const rows = familyRows().filter(row => row.id !== FAMILY.cutKid)
    rows.push({ id: "ses_elsewhere_root", local: false, directory: "/work/other" })
    const { inventory } = inventoryOver(rows, { transform: native => native.id === "ses_elsewhere_root" ? { ...native, projectID: "prj_other" } : native })
    const page = await inventory.roots()
    expect(page.rows.map(row => row.id)).toEqual([FAMILY.root, FAMILY.archivedRoot, FAMILY.forkRoot, "ses_elsewhere_root"])
    expect(page.rows.map(row => row.created).slice(0, 3)).toEqual([FAMILY_CREATED.root, FAMILY_CREATED.archivedRoot, FAMILY_CREATED.forkRoot].map(createdAt))
    expect(page.rows[3]!.record.projectID).toBe("prj_other") // its own project stays on the record, for placement to compare
  })

  test("nothing is remembered between reads: a repeated ID is the caller's to deduplicate", async () => {
    const rows: NativeRow[] = [{ id: "ses_a" }, { id: "ses_b" }]
    const { inventory, requests } = inventoryOver(rows)
    expect((await inventory.roots()).rows.map(row => row.id)).toEqual(["ses_a", "ses_b"])
    expect((await inventory.roots()).rows.map(row => row.id)).toEqual(["ses_a", "ses_b"])
    expect(requests).toEqual([{ parentID: null, limit: 50 }, { parentID: null, limit: 50 }])
  })

  test("the record the host returned and its creation time are kept for each released root", async () => {
    const { inventory, returned } = inventoryOver([{ id: "ses_a", title: hostile.title, created: 77 }, { id: "ses_b", local: false }, { id: "ses_c", created: 78 }])
    const page = await inventory.roots()
    expect(page.rows.map(row => row.id)).toEqual(["ses_a", "ses_b", "ses_c"])
    expect(page.rows.map(row => row.created)).toEqual([77, expect.any(Number), 78])
    expect(page.rows[0]!.record).toBe(returned[0] as Record<string, unknown>)
    expect(page.rows[2]!.record).toBe(returned[2] as Record<string, unknown>)
    expect(page.rows[0]!.record.title).toBe(hostile.title)
  })

  test.each([
    ["a child of some Session", { transform: (native: Record<string, unknown>) => native.id === "ses_b" ? { ...native, parentID: "ses_a" } : native }],
    ["a duplicate ID on one page", { transform: (native: Record<string, unknown>) => native.id === "ses_b" ? { ...native, id: "ses_a" } : native }],
    ["a row with no creation time", { transform: (native: Record<string, unknown>) => native.id === "ses_b" ? { ...native, time: {} } : native }],
    ["a row with no string id", { transform: (native: Record<string, unknown>) => native.id === "ses_b" ? { ...native, id: null } : native }],
    ["a page larger than the page limit", { rows: Array.from({ length: 60 }, (_, i) => ({ id: `ses_${i}` })), ignoreLimit: true }],
    ["a response with no continuation object", { respond: (data: unknown[]) => ({ data }) }],
    ["a response whose continuation is not an object", { respond: (data: unknown[]) => ({ data, cursor: "next" }) }],
    ["a response with no data list", { respond: () => ({ cursor: { next: null } }) }],
  ] as Array<[string, { rows?: NativeRow[]; transform?: Transform; ignoreLimit?: boolean; respond?: (data: unknown[]) => unknown }]>)(
    "%s fails the page", async (_name, { rows, ...options }) => {
      const { inventory } = inventoryOver(rows ?? [{ id: "ses_a" }, { id: "ses_b" }], options)
      const failure = await inventory.roots().then(() => undefined, error => error as Error)
      expect(failure).toBeInstanceOf(Error)
      for (const leak of ["ses_a", "ses_b", "prj_other"]) expect(failure!.message).not.toContain(leak)
    })

  test("a cursor must be text, a forged one is the host's refusal reported generically, and an ended owner reads nothing", async () => {
    const { inventory, requests } = inventoryOver(roots(3))
    for (const bad of ["", 7, null]) await expect(inventory.roots(bad as unknown as string)).rejects.toThrow()
    expect(requests).toHaveLength(0)
    await expect(inventory.roots("forged")).rejects.toThrow("Native Session read failed") // the host's refusal, without its own text
    const ended = new AbortController()
    ended.abort()
    await expect(inventoryOver(roots(3), {}, ended.signal).inventory.roots()).rejects.toThrow()
  })
})
