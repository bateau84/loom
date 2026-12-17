import { setSystemTime } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createSessionJournal, type SessionJournal } from "../../src/session-journal.js"
import { SessionWitness } from "../../src/session-witness.js"
import { sqliteConnection } from "../../src/sqlite-connection.js"
import { Store } from "../../src/store.js"
import type { nativeInventory } from "./fake-native-inventory.js"

/**
 * The real Session journal over a REAL Store, ledger file and witness, sharing
 * the inventory's real handle table. Only the native Session reads are faked
 * (the inventory's `read`). Facts are written through the witness's bound
 * routes exactly as the plugin's hooks do, so every fact the journal releases
 * was admitted and re-verified by the production code.
 */
export function witnessedJournal(inventory: ReturnType<typeof nativeInventory>, options: { familyQualified?: boolean; get?: (sessionID: string) => Promise<Record<string, unknown>> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "loom-journal-"))
  const file = join(dir, "ledger.sqlite")
  const db = new Database(file)
  const store = new Store(sqliteConnection(db))
  const witness = SessionWitness.start(store)
  const journal: SessionJournal = createSessionJournal({
    handles: inventory.handles, entries: inventory.entries, witness, history: store.engineeringHistory, get: options.get ?? inventory.read,
    children: inventory.children, isLocal: inventory.isLocal, placement: inventory.placement.check, signal: inventory.signal,
    familyQualified: options.familyQualified ?? true, report: message => inventory.reports.push(message),
  })
  const sent: string[] = []
  let ticks = 0
  return {
    journal, witness, store, db, file, sent,
    /**
     * One fact for `session` from `agent`, written through the witness's bound route. Each fact is recorded one second
     * after the previous one (no accidental ties) unless `at` sets the owner's clock for that write, as a clock
     * adjustment or a shared millisecond would.
     */
    record: (session: string, agent = "reviewer", kind: "claim" | "result" | "concern" = "claim", at?: string) => {
      setSystemTime(new Date(at ?? new Date(Date.UTC(2026, 11, 10, 12, 0, 0) + ticks++ * 1000).toISOString()))
      try { return witness.bound(session, () => store.record({ session_id: session, agent }, undefined, { kind, statement: "FACT-TEXT-SECRET" })) }
      finally { setSystemTime() }
    },
    /** The journal's answer for a handle, as the exact bytes it would send. */
    answer: async (handle: string, continuation?: string): Promise<string> => {
      const bytes: string[] = []
      await journal.respond(handle, continuation, json => { bytes.push(json); sent.push(json) })
      if (bytes.length !== 1) throw new Error(`respond sent ${bytes.length} answers`)
      return bytes[0]!
    },
    close() { witness.dispose(); db.close(true); rmSync(dir, { recursive: true, force: true }) },
  }
}
export type WitnessedJournal = ReturnType<typeof witnessedJournal>
