import type { NativeRow } from "./fake-native-inventory.js"
import { iso } from "./retained-owner.js"

/**
 * Synthetic native Session families for the family-timeline tests (BR-010 Family A, BR-012, DS-004). They are plain `NativeRow` lists for the
 * existing `nativeInventory(rows)` / `openOwner(file, rows)` harness and add no wire, handle or generation shape. A row is "excluded" when
 * the owner's own checks refuse it at row level: `local: false` (outside this site) or `fork: true`. An empty Session is one the test writes
 * no facts for; a reused child is one the test names in two dispatch calls. Ledger facts, dispatch calls and placement verdicts stay with the test.
 *
 * The harness `inventory.children(parent)` still returns at most 50 rows, as the journal's own read does (`slice(0, 50)`): these lists are the
 * raw native rows, and `rawChildren` / `rawTraversal` are their counts. A test that needs the production read to see more than 50 rows
 * needs a paging contract that does not exist at this base.
 */

/** A native `time.created` on the clock of `iso(seconds)`: ledger facts written `at(iso(n), ...)` and a row created at `createdAt(n)` compare. */
export const createdAt = (seconds: number) => Date.parse(iso(seconds))

const pad = (n: number, width = 5) => String(n).padStart(width, "0")

/** Raw immediate child rows of `parent`, in native order: the first `excluded` are refused at row level (`local: false`), the rest are eligible. */
export const childRows = (parent: string, count: number, excluded = 0, prefix = `${parent}_c`): NativeRow[] =>
  Array.from({ length: count }, (_, i) => ({ id: `${prefix}${pad(i)}`, parentID: parent, ...(i < excluded ? { local: false } : {}) }))

/** One top-level Session with `raw` raw immediate child rows, `excluded` of them refused (first in native order). 51 eligible: `fanOut(p, 51)`; 2000 raw with one excluded: `fanOut(p, 2000, 1)`; 2001: `fanOut(p, 2001, 1)`. */
export const fanOut = (parent: string, raw: number, excluded = 0): NativeRow[] => [{ id: parent }, ...childRows(parent, raw, excluded)]

export const TRAVERSAL_ROOT = "ses_trav_root"
const MIDDLE = 10
/**
 * One traversal of `total` raw child rows across parents, none above 2,000: the root has 10 children, and the other `total - 10` rows are their
 * children, spread evenly, extra rows going to the first parents. 20,000 gives every middle parent 1,999 rows; 20,001 gives the first exactly 2,000.
 * `hidden` of the first middle parent's rows are refused at row level, so the raw total is unchanged and the eligible total is smaller.
 */
export function traversalRows(total: number, hidden = 0): NativeRow[] {
  const below = total - MIDDLE
  if (below < 0 || Math.ceil(below / MIDDLE) > 2000) throw new Error("a traversal of " + total + " rows cannot keep every parent at or below 2,000")
  const rows: NativeRow[] = [{ id: TRAVERSAL_ROOT }]
  for (let m = 0; m < MIDDLE; m++) {
    const parent = `ses_trav_p${pad(m, 2)}`
    rows.push({ id: parent, parentID: TRAVERSAL_ROOT })
    rows.push(...childRows(parent, Math.floor(below / MIDDLE) + (m < below % MIDDLE ? 1 : 0), m === 0 ? hidden : 0))
  }
  return rows
}

/** The named family. Native order of the root's raw children: empty, cut, reused, kid, unknown, fork. */
export const FAMILY = {
  root: "ses_root",
  empty: "ses_empty",          // Eligible child; the test writes it no facts.
  cut: "ses_cut",              // Child refused at row level (`local: false`)...
  cutKid: "ses_cut_kid",       // ...whose own child is eligible, and reachable from the root through no eligible link.
  reused: "ses_reused",        // Eligible child for a test to name in two dispatch calls; one creation parent whatever the calls say.
  kid: "ses_kid",              // Eligible child with two eligible grandchildren.
  grandA: "ses_grand_a",
  grandB: "ses_grand_b",
  unknownTime: "ses_unknown",  // Eligible child whose row has no creation time.
  forkChild: "ses_fork_child", // A fork row that also carries the root's `parentID`: raw, never a child.
  archivedRoot: "ses_archived_root",
  forkRoot: "ses_fork_root",   // A fork with no `parentID`: a top-level Session, not a child of what it was forked from.
  orphan: "ses_orphan",        // `parentID` names a Session that is not in the inventory: not evidence that it is top-level.
} as const

/** Creation times, in seconds on the `iso` clock; `unknownTime` has none. */
export const FAMILY_CREATED = { root: 0, empty: 10, cut: 20, cutKid: 30, reused: 40, kid: 50, grandA: 60, grandB: 70, forkChild: 80, archivedRoot: 5, forkRoot: 6, orphan: 7 } as const

/** A fresh list on each call, so a test may change a row. */
export function familyRows(): NativeRow[] {
  const f = FAMILY, c = FAMILY_CREATED, made = (seconds: number) => createdAt(seconds)
  return [
    { id: f.root, created: made(c.root) },
    { id: f.empty, parentID: f.root, created: made(c.empty) },
    { id: f.cut, parentID: f.root, local: false, created: made(c.cut) },
    { id: f.cutKid, parentID: f.cut, created: made(c.cutKid) },
    { id: f.reused, parentID: f.root, created: made(c.reused) },
    { id: f.kid, parentID: f.root, created: made(c.kid) },
    { id: f.grandA, parentID: f.kid, created: made(c.grandA) },
    { id: f.grandB, parentID: f.kid, created: made(c.grandB) },
    { id: f.unknownTime, parentID: f.root, created: null },
    { id: f.forkChild, parentID: f.root, fork: true, created: made(c.forkChild) },
    { id: f.archivedRoot, archived: true, created: made(c.archivedRoot) },
    { id: f.forkRoot, fork: true, created: made(c.forkRoot) },
    { id: f.orphan, parentID: "ses_missing", created: made(c.orphan) },
  ]
}

/** Raw immediate child rows of `parent` in native order, before any eligibility filtering (the Family A measure). */
export const rawChildren = (rows: NativeRow[], parent: string) => rows.filter(row => row.parentID === parent)
/** Those rows the row-level checks keep: not a fork and not `local: false`. Placement and journal eligibility are the owner's and the test's. */
const kept = (row: NativeRow) => !row.fork && row.local !== false
export const eligibleChildren = (rows: NativeRow[], parent: string) => rawChildren(rows, parent).filter(kept)
/** Raw child rows across one traversal from `root`: the sum of the raw count of the root and of each descendant reached through eligible children only (BR-010 does not bridge an ineligible link). */
export function rawTraversal(rows: NativeRow[], root: string) {
  const byParent = new Map<string, NativeRow[]>() // One pass: a scan per reached parent would be quadratic at 20,001 rows.
  for (const row of rows) if (row.parentID !== undefined) { const siblings = byParent.get(row.parentID) ?? []; siblings.push(row); byParent.set(row.parentID, siblings) }
  let total = 0
  for (const queue = [root], seen = new Set<string>(); queue.length;) {
    const parent = queue.shift()!
    if (seen.has(parent)) continue
    seen.add(parent)
    const raw = byParent.get(parent) ?? []
    total += raw.length
    queue.push(...raw.filter(kept).map(row => row.id))
  }
  return total
}
