import { describe, expect, test } from "bun:test"
import { createNativeFamilyInventory, FAMILY_CHILD_LIMIT, type NativeSessionList } from "../src/native-family-inventory.js"
import { NATIVE_PAGE_LIMIT } from "../src/session-catalog.js"
import { hostile, nativeSession, type NativeRow } from "./helpers/fake-native-inventory.js"
import { createdAt, eligibleChildren, fanOut, FAMILY, FAMILY_CREATED, familyRows, rawChildren } from "./helpers/family-fixtures.js"

// The native enumeration of ADR-013 (rules 1, 2 and 9) over the existing fixtures. Only the host is faked: `list` has the pinned host's
// semantics (a filter on the first read, a cursor that carries it on the next, `limit` honoured, a next cursor on every non-empty page) and
// `isLocal` stands in for the plugin's real-path check, as in the other owner tests. The adapter under test is real.

const PROJECT = "prj_owner"

type Transform = (native: Record<string, unknown>) => unknown

/** A host over `rows`. `transform` rewrites each row as the host returns it; `ignoreLimit` is a host that does not cap a read. */
function host(rows: NativeRow[], options: { transform?: Transform; ignoreLimit?: boolean; respond?: (data: unknown[]) => unknown } = {}) {
  const requests: Array<Record<string, unknown>> = []
  /** Every row object the host handed over, in order: what a record must be, not a copy of. */
  const returned: unknown[] = []
  const cursors = new Map<string, { parentID: string | null; offset: number }>()
  const list: NativeSessionList = async query => {
    requests.push({ ...query })
    const scope = "cursor" in query ? cursors.get(query.cursor) : { parentID: query.parentID, offset: 0 }
    if (!scope) throw new Error("invalid cursor")
    const matching = rows.filter(row => scope.parentID === null ? row.parentID === undefined : row.parentID === scope.parentID)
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

/** The family of ses_root without the two rows ADR-013 fails a read on (a fork, a row with no creation time), which the existing fixture keeps raw. */
const readableFamily = () => familyRows().filter(row => row.id !== FAMILY.forkChild).map(row => row.id === FAMILY.unknownTime ? { ...row, created: createdAt(90) } : row)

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
      { id: "c2", parentID: "ses_p", created: -5 }]
    const { inventory, seen, returned } = inventoryOver(rows)
    const read = await inventory.family("ses_p")
    if (read.kind !== "family") throw new Error("expected a family")
    expect(read.children.map(child => child.created)).toEqual([0, 1_765_000_000_123, -5])
    // The very objects the host returned and `isLocal` admitted, in native order: the title and placement input of this read, unaltered.
    expect(read.children).toHaveLength(seen.length)
    read.children.forEach((child, index) => { expect(child.record).toBe(seen[index]!); expect(child.record).toBe(returned[index] as Record<string, unknown>) })
    expect(read.children[0]!.record.title).toBe(hostile.title)
  })

  test("the existing family: refused rows are absent, order is native, and times are the native creation times", async () => {
    const { inventory, requests } = inventoryOver(readableFamily())
    const read = await inventory.family(FAMILY.root)
    expect(ids(read)).toEqual([FAMILY.empty, FAMILY.reused, FAMILY.kid, FAMILY.unknownTime])
    if (read.kind !== "family") throw new Error("expected a family")
    expect(read.children.map(child => child.created)).toEqual([FAMILY_CREATED.empty, FAMILY_CREATED.reused, FAMILY_CREATED.kid, 90].map(createdAt))
    // The excluded branch is never reached through the refused child, and a grandchild is not a member of the root's family.
    const text = JSON.stringify(read)
    for (const unreachable of [FAMILY.cut, FAMILY.cutKid, FAMILY.grandA, FAMILY.grandB]) expect(text).not.toContain(unreachable)
    expect(requests).toHaveLength(1)
    expect(ids(await inventory.family(FAMILY.kid))).toEqual([FAMILY.grandA, FAMILY.grandB])
  })

  test("a childless or unknown parent is an empty family, not an unavailable one", async () => {
    const { inventory } = inventoryOver(readableFamily())
    expect(await inventory.family(FAMILY.empty)).toEqual({ kind: "family", children: [] })
    expect(await inventory.family("ses_not_there")).toEqual({ kind: "family", children: [] })
  })

  test("sparse: a family whose every row is refused is empty and releases nothing of them", async () => {
    const rows = fanOut("ses_p", 5, 5)
    const { inventory, seen } = inventoryOver(rows)
    const read = await inventory.family("ses_p")
    expect(read).toEqual({ kind: "family", children: [] })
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
    expect(read).toEqual({ kind: "over-limit" })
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

  test("the fixture's own root family fails the read, for the fork row and the row with no creation time it keeps raw", async () => {
    expect(rawChildren(familyRows(), FAMILY.root).map(row => row.id)).toContain(FAMILY.forkChild)
    const { inventory } = inventoryOver(familyRows())
    await expect(inventory.family(FAMILY.root)).rejects.toThrow()
    const withoutFork = familyRows().filter(row => row.id !== FAMILY.forkChild)
    await expect(inventoryOver(withoutFork).inventory.family(FAMILY.root)).rejects.toThrow() // the unknown creation time remains
    await expect(inventoryOver(readableFamily()).inventory.family(FAMILY.root)).resolves.toMatchObject({ kind: "family" })
  })

  test("a failing host read, a failing locality check and an ended owner are surfaced, never turned into a smaller family", async () => {
    const failing = new Error("native failure for /home/secret/project ses_secret")
    const { inventory } = inventoryOver(fanOut("ses_p", 3))
    const broken = createNativeFamilyInventory({ project: PROJECT, list: async () => { throw failing }, isLocal: async () => true, signal: new AbortController().signal })
    await expect(broken.family("ses_p")).rejects.toBe(failing)
    const checkFails = createNativeFamilyInventory({ project: PROJECT, list: host(fanOut("ses_p", 3)).list, isLocal: async () => { throw failing }, signal: new AbortController().signal })
    await expect(checkFails.family("ses_p")).rejects.toBe(failing)
    const ended = new AbortController()
    ended.abort()
    await expect(inventoryOver(fanOut("ses_p", 3), {}, ended.signal).inventory.family("ses_p")).rejects.toThrow()
    const during = new AbortController()
    const midRead = createNativeFamilyInventory({ project: PROJECT, list: host(fanOut("ses_p", 3)).list, isLocal: async () => { during.abort(); return true }, signal: during.signal })
    await expect(midRead.family("ses_p")).rejects.toThrow()
    expect(await inventory.family("ses_p")).toMatchObject({ kind: "family" })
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
    expect(requests[0]).toEqual({ project: PROJECT, parentID: null, limit: 50 })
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

  test("sparse versus empty: a page of refused rows is not an empty read and still continues", async () => {
    const rows = [...roots(50).map(row => ({ ...row, local: false })), ...roots(60).slice(50)]
    const { inventory, seen } = inventoryOver(rows)
    const sparse = await inventory.roots()
    expect(sparse.rows).toEqual([])
    expect(sparse.empty).toBe(false) // the host returned rows, so this is not "nothing to show"
    expect(sparse.next).toEqual(expect.any(String))
    expect(seen).toHaveLength(50)
    expect(JSON.stringify(sparse)).not.toContain("ses_r0")
    const next = await inventory.roots(sparse.next!)
    expect(next.rows).toHaveLength(10)
    const none = await inventoryOver([]).inventory.roots()
    expect(none).toEqual({ rows: [], next: null, empty: true })
  })

  test("archived and fork roots are roots; refused rows and the Session's own children are not released", async () => {
    const rows = familyRows().filter(row => row.id !== FAMILY.cutKid).filter(row => row.parentID === undefined)
    rows.push({ id: "ses_refused_root", local: false, directory: "/work/other" })
    const { inventory } = inventoryOver(rows)
    const page = await inventory.roots()
    expect(page.rows.map(row => row.id)).toEqual([FAMILY.root, FAMILY.archivedRoot, FAMILY.forkRoot])
    expect(page.rows.map(row => row.created)).toEqual([FAMILY_CREATED.root, FAMILY_CREATED.archivedRoot, FAMILY_CREATED.forkRoot].map(createdAt))
    expect(JSON.stringify(page)).not.toContain("ses_refused_root")
    expect(JSON.stringify(page)).not.toContain("/work/other")
  })

  test("nothing is remembered between reads: a repeated ID is the caller's to deduplicate", async () => {
    const rows: NativeRow[] = [{ id: "ses_a" }, { id: "ses_b" }]
    const { inventory, requests } = inventoryOver(rows)
    expect((await inventory.roots()).rows.map(row => row.id)).toEqual(["ses_a", "ses_b"])
    expect((await inventory.roots()).rows.map(row => row.id)).toEqual(["ses_a", "ses_b"])
    expect(requests).toEqual([{ project: PROJECT, parentID: null, limit: 50 }, { project: PROJECT, parentID: null, limit: 50 }])
  })

  test("the admitting record and creation time are kept for each released root", async () => {
    const { inventory, seen } = inventoryOver([{ id: "ses_a", title: hostile.title, created: 77 }, { id: "ses_b", local: false }, { id: "ses_c", created: 78 }])
    const page = await inventory.roots()
    expect(page.rows.map(row => row.id)).toEqual(["ses_a", "ses_c"])
    expect(page.rows.map(row => row.created)).toEqual([77, 78])
    expect(page.rows[0]!.record).toBe(seen[0]!)
    expect(page.rows[1]!.record).toBe(seen[2]!)
    expect(page.rows[0]!.record.title).toBe(hostile.title)
  })

  test.each([
    ["a child of some Session", { transform: (native: Record<string, unknown>) => native.id === "ses_b" ? { ...native, parentID: "ses_a" } : native }],
    ["a row of another project", { transform: (native: Record<string, unknown>) => native.id === "ses_b" ? { ...native, projectID: "prj_other" } : native }],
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

  test("a cursor must be text, a forged one is the host's refusal, and an ended owner reads nothing", async () => {
    const { inventory, requests } = inventoryOver(roots(3))
    for (const bad of ["", 7, null]) await expect(inventory.roots(bad as unknown as string)).rejects.toThrow()
    expect(requests).toHaveLength(0)
    await expect(inventory.roots("forged")).rejects.toThrow("invalid cursor")
    const ended = new AbortController()
    ended.abort()
    await expect(inventoryOver(roots(3), {}, ended.signal).inventory.roots()).rejects.toThrow()
  })
})
