// Bulk cost of `src/session-window.ts` over one Session with a long direct history (default 100,000 marks), run as a script, not a test:
//
//   bun tests/session-window-bulk.bench.ts [marks] [samples]
//
// "bulk" prepares the snapshot ONCE and classifies every item against it. "repeated" prepares a snapshot for EACH item and then classifies it:
// the same O(marks)-per-item shape as the previous revision (e440712), where `classifyFresh` and `decideControl` rebuilt the history per
// call, at a higher constant because `prepareSession` also builds the window and the seq index. It is a stand-in, not that revision's number.
// Real code only: the registry, `captureFingerprint` and the module under test; synthetic rows and made-up IDs; no Store, no I/O.
import { captureFingerprint, createSessionRegistry, type Evidence, type IssueOutcome } from "../src/session-registry.js"
import { classifyFresh, classifyUnderReference, classifyWitnessRow, decideControl, prepareSession, windowOf } from "../src/session-window.js"

const marksCount = Number(process.argv[2] ?? 100_000)
const samples = Number(process.argv[3] ?? 30)
const T = "ses_t"
const key = Uint8Array.from({ length: 32 }, (_, i) => i)
const Q = captureFingerprint(key, "slug", { id: T, slug: "Q", timeCreated: 300 }) as NonNullable<Evidence>

let counter = 0
const registry = createSessionRegistry({ signal: new AbortController().signal, ledgerBoundary: () => marksCount, mint: () => (++counter).toString(16).padStart(64, "0") })
const out = registry.issueAnswer({ reads: [{ id: T, created: 300, cur: Q, lookup: "slug", observation: registry.observe() }], hPost: marksCount, marksSince: () => "clear" })
if (out.kind !== "issued") throw new Error("fixture: not issued")
const issued = out.byId.get(T) as IssueOutcome
if (issued.kind !== "issued") throw new Error("fixture: no handle")
const reference = registry.resolve(issued.handle)!

const rows = Array.from({ length: marksCount }, (_, i) => ({
  subject: "ledger", subjectId: i + 1, role: "author", sessionId: T, kind: "direct", fp: Q.fp, keyId: Q.keyId, basis: "explicit", ledgerHw: null,
}))
const at = (seq: number) => ({ kind: "ledger", seq }) as const
const item = (i: number) => ({ eligible: true, position: at(i + 1), mark: rows[i] })
const control = (i: number) => ({ eligible: true, position: at(i + 1), authorMark: rows[i] })

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!
const ms = (value: number) => value.toFixed(3)
const us = (totalMs: number) => ((totalMs * 1000) / marksCount).toFixed(2)
function time<R>(fn: () => R): [number, R] {
  const start = performance.now()
  const result = fn()
  return [performance.now() - start, result]
}
/** Median per-call time of `sample` evenly spread calls. */
const sampled = (fn: (i: number) => unknown) => median(Array.from({ length: samples }, (_, k) => time(() => fn(Math.floor((k * marksCount) / samples)))[0]))

console.log(`marks=${marksCount} samples=${samples} runtime=bun ${Bun.version}`)

const [prepareMs, snapshot] = time(() => prepareSession(reference, Q, rows))
console.log(`prepare once            ${ms(prepareMs)} ms total`)

let matched = 0
const [freshMs] = time(() => { for (let i = 0; i < marksCount; i++) if (classifyFresh(snapshot, item(i)) === "matched") matched++ })
console.log(`bulk fresh      x${marksCount}  ${ms(freshMs)} ms total  ${us(freshMs)} us/item  matched=${matched}`)

let attributed = 0
const [o2Ms] = time(() => { for (let i = 0; i < marksCount; i++) if (classifyUnderReference(snapshot, item(i)).verdict === "attributed") attributed++ })
console.log(`bulk O2         x${marksCount}  ${ms(o2Ms)} ms total  ${us(o2Ms)} us/item  attributed=${attributed}`)

const [o3Ms] = time(() => { for (let i = 0; i < marksCount; i++) classifyWitnessRow(snapshot, { eligible: true, position: at(i + 1), binding: { id: T, g: 0 } }) })
console.log(`bulk O3         x${marksCount}  ${ms(o3Ms)} ms total  ${us(o3Ms)} us/item`)

let decided = 0
const [controlMs] = time(() => { for (let i = 0; i < marksCount; i++) if (decideControl({ issued, snapshot, record: control(i) }).kind === "decided") decided++ })
console.log(`bulk control    x${marksCount}  ${ms(controlMs)} ms total  ${us(controlMs)} us/control  decided=${decided}`)
console.log(`bulk window     ${JSON.stringify(windowOf(snapshot))}`)

const repeatedFresh = sampled((i) => classifyFresh(prepareSession(reference, Q, rows), item(i)))
const repeatedControl = sampled((i) => decideControl({ issued, snapshot: prepareSession(reference, Q, rows), record: control(i) }))
console.log(`repeated fresh   median ${ms(repeatedFresh)} ms/item     (prepare per item; extrapolated x${marksCount} = ${ms((repeatedFresh * marksCount) / 1000)} s)`)
console.log(`repeated control median ${ms(repeatedControl)} ms/control  (prepare per control; extrapolated x${marksCount} = ${ms((repeatedControl * marksCount) / 1000)} s)`)
