// One owner lifetime for the F4 O2/O3 tests: a REAL Store over a disposable SQLite file (the private mark tables installed unless the case
// is the default-off legacy one), the REAL witness attached to it, and the REAL registry whose `ledgerBoundary` is the Store's own. Fingerprints
// come from the real `captureFingerprint` over a fixed key and made-up (id, slug, created) rows. Nothing here is native, live or networked.
import { Database } from "bun:sqlite"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { assertClassification } from "../../src/semantic-reader.js"
import { Store, type RetirableSQL } from "../../src/store.js"
import { sqliteConnection } from "../../src/sqlite-connection.js"
import { installSessionMarkSchema } from "../../src/session-lifetime-marks.js"
import type { SessionMarkAuthor } from "../../src/session-mark-capture.js"
import { marksSinceFromStore } from "../../src/session-reference-marks.js"
import { SessionWitness } from "../../src/session-witness.js"
import { captureFingerprint, createSessionRegistry, type AdmittedRead, type Evidence, type IssueOutcome, type LookupState } from "../../src/session-registry.js"
import type { WitnessBinding } from "../../src/session-window.js"

export const KEY = Uint8Array.from({ length: 32 }, (_, i) => i)
export const actor = (session_id: string, agent = "fixture-engineer") => ({ session_id, agent })
export const NODES = [{ id: "n1", kind: "task", title: "Synthetic task" }]

/** The real fingerprint of the lifetime (id, slug, created): one label names one tuple. */
export function lifetime(id: string, slug: string, created: number): NonNullable<Evidence> {
  const evidence = captureFingerprint(KEY, "slug", { id, slug, timeCreated: created })
  if (evidence === null) throw new Error("fixture: no fingerprint")
  return evidence
}
export const authorOf = (evidence: NonNullable<Evidence>): SessionMarkAuthor => ({ fp: evidence.fp, keyId: evidence.keyId })
export const startData = (call: string) => ({ phase: "started", tool: "bash", message_id: "msg", call_id: call, correlation_key: "key-" + call, observer_epoch: "epoch", input_digest: "d".repeat(64), capture_gap: false })
export const finishData = (call: string) => ({ phase: "finished", tool: "bash", message_id: "msg", call_id: call, correlation_key: "key-" + call, observer_epoch: "epoch", input_digest: "d".repeat(64), result_digest: "r".repeat(64), status: "completed" })

/** One prepared read as the owner's connection saw it: its text and whether the connection held a transaction (an owner snapshot) at that moment. */
export type ObservedStatement = Readonly<{ sql: string; inTransaction: boolean }>

/** `adapter` wraps the tapped connection the Store runs on (ADR-016 fault injection): the Store, the registry's probes and every owner then share the wrapper. */
export function openWorld(options: { schema?: boolean; adapter?: (tapped: RetirableSQL) => RetirableSQL } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "loom-reference-"))
  const file = join(dir, "ledger.sqlite")
  const db = new Database(file)
  const raw = sqliteConnection(db)
  // The owner's connection, tapped: every prepared execution is counted and can be followed by a deterministic action (the peer's commit).
  let count = 0
  const observed: ObservedStatement[] = []
  const triggers: Array<{ after: (n: number, sql: string) => boolean; run: () => void; done: boolean }> = []
  const tapped = <T>(sql: string, result: T): T => {
    count++
    observed.push({ sql, inTransaction: raw.inTransaction === true })
    for (const trigger of triggers) if (!trigger.done && trigger.after(count, sql)) { trigger.done = true; trigger.run() }
    return result
  }
  const tappedConnection: RetirableSQL = {
    get inTransaction() { return raw.inTransaction },
    exec: sql => raw.exec(sql),
    prepare: sql => { const prepared = raw.prepare(sql); return {
      get: (...params) => tapped(sql, prepared.get(...params)), all: (...params) => tapped(sql, prepared.all(...params)), run: (...params) => tapped(sql, prepared.run(...params)) } },
    retire: () => raw.retire(),
  }
  const connection: RetirableSQL = options.adapter ? options.adapter(tappedConnection) : tappedConnection
  const store = new Store(connection)
  if (options.schema !== false) {
    if (installSessionMarkSchema(connection) !== "intact") throw new Error("fixture: mark schema")
    // Installing the private tables changes the schema generation, so the ledger classification must be admitted again before any reader
    // answers (readers fail closed on a stale admission and never revalidate). The owner does this once, when it installs the tables.
    assertClassification(connection)
  }
  const witness = SessionWitness.start(store)
  const abort = new AbortController()
  const registry = createSessionRegistry({ signal: abort.signal, ledgerBoundary: () => store.engineeringHistory.ledgerBoundary() })
  const boundary = () => store.engineeringHistory.ledgerBoundary()
  /** The owner's native read of one Session in this answer: an observation pair is taken immediately before it (I3a). */
  const read = (id: string, created: number, cur: Evidence, lookup: LookupState = cur === null ? "absent" : "slug"): AdmittedRead =>
    ({ id, created, cur, lookup, observation: registry.observe() })
  /** One answer reading one Session: its issuance outcome. */
  const issue = (id: string, created: number, cur: Evidence): IssueOutcome => {
    const out = registry.issueAnswer({ reads: [read(id, created, cur)], hPost: boundary(), marksSince: marksSinceFromStore(connection) })
    if (out.kind !== "issued") throw new Error(`fixture: answer ${out.kind}`)
    return out.byId.get(id)!
  }
  const handleOf = (outcome: IssueOutcome): string => {
    if (outcome.kind !== "issued") throw new Error(`fixture: ${outcome.transition}`)
    return outcome.handle
  }
  /** The binding of a write whose author's `issue` gave this outcome (ARS-024 section 5): only T1, T2 and T4 bind. */
  const bindingOf = (id: string, outcome: IssueOutcome): WitnessBinding | null =>
    outcome.kind === "issued" && outcome.transition !== "T3" ? { id, g: outcome.g } : null
  const rows = (sql: string, ...params: unknown[]) => db.query(sql).all(...(params as never[])) as Record<string, unknown>[]
  // A second writer on the SAME database file: its own connection and Store, so a commit it makes is a concurrent commit to the owner's reader.
  let second: { db: Database; store: Store } | undefined
  const peer = () => {
    if (second === undefined) {
      const peerDb = new Database(file), peerConnection = sqliteConnection(peerDb), peerStore = new Store(peerConnection)
      if (options.schema !== false) assertClassification(peerConnection)
      second = { db: peerDb, store: peerStore }
    }
    return second
  }
  /** Run `run` (usually the peer's commit) right after the owner connection's `n`-th prepared execution from now. Once. */
  const afterStatement = (n: number, run: () => void) => { const from = count; triggers.push({ after: seen => seen === from + n, run, done: false }) }
  /** Run `run` right after the first prepared execution whose text matches, from now. Once. */
  const afterMatching = (match: RegExp, run: () => void) => triggers.push({ after: (_, sql) => match.test(sql), run, done: false })
  /** The prepared executions the owner connection makes while `during` runs. */
  const watch = <T>(during: () => T): { value: T; statements: ObservedStatement[] } => {
    const from = observed.length
    const value = during()
    return { value, statements: observed.slice(from) }
  }
  return { dir, file, db, connection, store, witness, registry, abort, boundary, read, issue, handleOf, bindingOf, rows, peer, afterStatement, afterMatching, watch,
    seqOf: (id: string) => (db.query("SELECT seq FROM ledger WHERE id=?").get(id) as { seq: number }).seq,
    close() { witness.dispose(); abort.abort(); second?.db.close(true); db.close(true); rmSync(dir, { recursive: true, force: true }) } }
}
export type World = ReturnType<typeof openWorld>
