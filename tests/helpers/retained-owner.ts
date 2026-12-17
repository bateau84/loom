import { Database } from "bun:sqlite"
import { setSystemTime } from "bun:test"
import { randomUUID } from "node:crypto"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Observer } from "../../src/context.js"
import { RetainedJournal } from "../../src/retained-journal.js"
import type { Actor } from "../../src/model.js"
import { createSessionActions, type SessionActions } from "../../src/session-actions.js"
import { createSessionJournal, UNAVAILABLE_BODY, type SessionJournal } from "../../src/session-journal.js"
import { SessionWitness } from "../../src/session-witness.js"
import { sqliteConnection } from "../../src/sqlite-connection.js"
import { Store } from "../../src/store.js"
import { nativeInventory, type NativeRow } from "./fake-native-inventory.js"

/**
 * One owner generation of the retained Session journal (ADR-007) over a REAL ledger file: the real Store, witness, journal,
 * Plan route and handle table. Only the native Session reads are faked. Several generations can be opened over one file to
 * model a restart. Rows are written through the Store's own operations, or inserted raw to model what the Store never writes.
 */
export const actor = (session: string, agent = "coder"): Actor => ({ session_id: session, agent })
export const iso = (offsetSeconds: number) => new Date(Date.UTC(2026, 11, 10, 12, 0, 0) + offsetSeconds * 1000).toISOString()
/** Runs one write with the owner's clock set, as the Store stamps `created_at` from it. */
export const at = <T>(time: string, write: () => T): T => { setSystemTime(new Date(time)); try { return write() } finally { setSystemTime() } }

export type RetainedOwner = ReturnType<typeof openOwner>

/** `rows` shrinks the journal's row bound (the owner's injected `limits.rows`), so a bound can be crossed without writing 100,000 rows. */
export function openOwner(file: string, rows: NativeRow[], options: { familyQualified?: boolean; rows?: number } = {}) {
  const db = new Database(file)
  const connection = sqliteConnection(db) // The one connection the Store and a shrunk journal share: classification is admitted per connection.
  const store = new Store(connection)
  const witness = SessionWitness.start(store)
  const inventory = nativeInventory(rows)
  const retained = options.rows === undefined ? undefined : new RetainedJournal(store, connection, { rows: options.rows, page: 50 })
  const history = retained === undefined ? store.engineeringHistory : { ledgerBoundary: () => retained.ledgerBoundary(), sessionJournal: retained.page.bind(retained),
    sessionEntry: retained.entry.bind(retained), answerQuestionSession: retained.answerQuestionSession.bind(retained), sessionSkillStatistics: retained.skillStatistics.bind(retained) }
  const journal: SessionJournal = createSessionJournal({
    handles: inventory.handles, entries: inventory.entries, witness, history, get: inventory.read,
    children: inventory.children, isLocal: inventory.isLocal, placement: inventory.placement.check, signal: inventory.signal, familyQualified: options.familyQualified ?? true,
    report: message => inventory.reports.push(message),
  })
  const actions: SessionActions = createSessionActions({ handles: inventory.handles, entries: inventory.entries, history: store.engineeringHistory,
    get: inventory.read, isLocal: inventory.isLocal, placement: inventory.placement.check, signal: inventory.signal, report: message => inventory.reports.push(message) })
  const handles = new Map<string, { handle: string; title: string | null }>()
  const listed = async () => {
    let continuation: string | undefined
    for (let guard = 0; guard < 100; guard++) {
      const page = await inventory.catalog.page(continuation)
      if (page === "unavailable") throw new Error("catalog unavailable")
      rows.filter(row => row.local !== false).slice(handles.size, handles.size + page.rows.length).forEach((row, index) => handles.set(row.id, page.rows[index]!))
      if (!page.continuation) return
      continuation = page.continuation
    }
  }
  const send = async (call: (send: (json: string) => void) => Promise<void>): Promise<string> => {
    const bytes: string[] = []
    await call(json => bytes.push(json))
    if (bytes.length !== 1) throw new Error(`the route sent ${bytes.length} answers`)
    return bytes[0]!
  }
  const handle = (id: string) => {
    const found = handles.get(id)
    if (!found) throw new Error("no handle for " + id)
    return found
  }
  const observer = new Observer(store)
  return {
    db, store, witness, inventory, journal, actions, observer, listed, handle, file,
    /** The journal's exact bytes for a Session. */
    answer: (id: string, continuation?: string) => send(out => journal.respond(handle(id).handle, continuation, out)),
    parse: async (id: string, continuation?: string) => JSON.parse(await send(out => journal.respond(handle(id).handle, continuation, out))),
    /** The entry route's exact bytes for an entry handle of a Session. */
    entry: (id: string, entry: string) => send(out => journal.entry(handle(id).handle, entry, out)),
    open: async (id: string, entry: string) => JSON.parse(await send(out => journal.entry(handle(id).handle, entry, out))),
    /** The statistics route's exact bytes for a Session. */
    statistics: (id: string) => send(out => journal.statistics(handle(id).handle, out)),
    stats: async (id: string) => JSON.parse(await send(out => journal.statistics(handle(id).handle, out))),
    /** The Plan route's exact bytes. */
    plan: (id: string, action: string) => send(out => actions.plan(handle(id).handle, action, out)),
    /** Every page of one Session's journal, first to last. */
    walk: async (id: string) => {
      const facts: Array<Record<string, any>> = []
      let continuation: string | undefined
      for (let guard = 0; guard < 2000; guard++) {
        const page = await send(out => journal.respond(handle(id).handle, continuation, out))
        const body = JSON.parse(page)
        if (!body.facts) return { facts, unavailable: page }
        facts.push(...body.facts)
        if (!body.continuation) return { facts, unavailable: undefined }
        continuation = body.continuation
      }
      throw new Error("the journal did not end")
    },
    close() { witness.dispose(); inventory.dispose(); db.close(true) },
  }
}

/** A raw ledger row, shaped as the Store writes it, for what its own operations cannot write (rows from earlier owners, hostile bytes). */
export function rawRow(owner: { db: Database }, row: { session: string; kind: string; agent?: string; at: string; data: Record<string, unknown>; action?: string; node?: string; id?: string }) {
  const id = row.id ?? randomUUID()
  const record = { ...(row.action ? { action_id: row.action } : {}), agent: row.agent ?? "coder", created_at: row.at, data: row.data, id, kind: row.kind,
    ...(row.node ? { node_id: row.node } : {}), session_id: row.session }
  owner.db.query("INSERT INTO ledger(id,action_id,session_id,kind,data) VALUES(?,?,?,?,?)").run(id, row.action ?? null, row.session, row.kind, JSON.stringify(record))
  return id
}

/** A fresh ledger file. `done()` removes it. */
export function ledgerFile() {
  const dir = mkdtempSync(join(tmpdir(), "loom-retained-"))
  return { file: join(dir, "ledger.sqlite"), done: () => rmSync(dir, { recursive: true, force: true }) }
}
export { UNAVAILABLE_BODY }
/** Strips the opaque, per-owner handles so two owners' answers can be compared. */
export const withoutHandles = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, v) =>
  key === "handle" || key === "continuation" || (key === "entry" && typeof v === "string") || (key === "session" && typeof v === "string") ? undefined : v))
