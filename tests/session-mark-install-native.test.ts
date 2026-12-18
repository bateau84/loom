import { test, expect } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createHash } from "node:crypto"
import { Store, type RetirableSQL, type SQL, type StoreOptions } from "../src/store.js"
import { SqlAdapterRetiredError, sqliteConnection } from "../src/sqlite-connection.js"
import { assertClassification, classificationAdmitted } from "../src/semantic-reader.js"
import { SESSION_MARK_DEFINITIONS, inspectSessionMarkSchema, sessionKeyId } from "../src/session-lifetime-marks.js"
import { SessionMarkWriteError } from "../src/session-mark-capture.js"
import { Store as Baseline } from "./fixtures/baseline-c9ffcfa/producer/store.js"
import { Store as Earliest } from "./fixtures/historical-3f08da9/store.js"
import { Store as PublishedWriter } from "./fixtures/published-168b104d/store.js"
import { Store as MainWriter } from "./fixtures/main-5d84e8b/store.js"

// ADR-014 F3a integration hold 1: the Store constructor's opt-in installation of the private mark objects and the key lifetime it gates.
// Every case drives the real Store constructor over a disposable SQLite file through the real bun:sqlite adapter. Failure injection fakes only
// an external SQLite failure on the connection, never the code under test. Nothing here reads native state; the owner binding that uses this
// is in `session-mark-owner-native.test.ts`. The frozen 3f08da9 and c9ffcfa writers are the "older writers" that are refused by version; the version-compatible earlier writers (main 5d84e8b and the published 168b104d) are further below.

const INSTALL: StoreOptions = { sessionMarks: "install" }
const actor = (session_id: string) => ({ session_id, agent: "fixture-engineer" })
const sqliteFailure = (code: string, errno: number) => Object.assign(new Error("injected"), { code, errno })
const ioFailure = () => sqliteFailure("SQLITE_IOERR", 10)
const fullFailure = () => sqliteFailure("SQLITE_FULL", 13)
const localFailure = () => sqliteFailure("SQLITE_ERROR", 1)

type Open = { dir: string; path: string; db: Database; connection: RetirableSQL; store: Store; close(): void }
function openAt(dir: string, options?: StoreOptions, wrap?: (real: RetirableSQL) => SQL): Open {
  const path = join(dir, "ledger.sqlite")
  const db = new Database(path)
  const connection = sqliteConnection(db)
  let store: Store
  try { store = new Store(wrap ? wrap(connection) : connection, "", false, options) } catch (error) { db.close(true); throw error }
  return { dir, path, db, connection, store, close: () => { try { db.close(true) } catch { /* retired and closed already */ } } }
}
function scratch(): { dir: string; done(): void } {
  const dir = mkdtempSync(join(tmpdir(), "loom-mark-install-"))
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) }
}
const objects = (db: Database) => db.query("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name GLOB 'session_*' ORDER BY name").all() as Record<string, unknown>[]
const generation = (db: Database) => (db.query("PRAGMA schema_version").get() as { schema_version: number }).schema_version
const version = (db: Database) => (db.query("PRAGMA user_version").get() as { user_version: number }).user_version
const keyRows = (db: Database) => db.query("SELECT key,key_id FROM session_fingerprint_key").all() as { key: Uint8Array; key_id: Uint8Array }[]
const count = (db: Database, table: string) => (db.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n
const thrown = (run: () => unknown): unknown => { try { run() } catch (error) { return error } return undefined }
/** A wrapper whose `exec` and `prepare` see every statement before the real connection does. `retire` always reaches the real adapter. */
function faulty(fault: { exec?: (sql: string, real: RetirableSQL) => void }): (real: RetirableSQL) => RetirableSQL {
  return real => ({
    get inTransaction() { return real.inTransaction },
    retire: () => real.retire(),
    exec: sql => { fault.exec?.(sql, real); return real.exec(sql) },
    prepare: sql => real.prepare(sql),
  })
}

test("by default the constructor creates no private object, reports it was not requested, and loads no key", () => {
  const s = scratch()
  try {
    const f = openAt(s.dir)
    expect(objects(f.db)).toEqual([])
    expect(f.store.sessionMarkInstall()).toEqual({ status: "not-requested" })
    expect(f.store.loadSessionFingerprintKey()).toEqual({ status: "off", reason: "schema-unavailable" })
    expect(objects(f.db)).toEqual([]) // The refused key load created nothing either.
    f.close()
    // Any value other than the one opt-in is no opt-in: the option is not a general switch.
    for (const odd of [{ sessionMarks: true }, { sessionMarks: "yes" }, { sessionMarks: undefined }, {}] as unknown as StoreOptions[]) {
      const g = openAt(s.dir, odd)
      expect(g.store.sessionMarkInstall()).toEqual({ status: "not-requested" })
      expect(objects(g.db)).toEqual([])
      g.close()
    }
  } finally { s.done() }
})

test("the opt-in installs every object inside the constructor, publishes a generation that includes them and leaves classification admitted", () => {
  const s = scratch()
  try {
    const f = openAt(s.dir, INSTALL)
    try {
      expect(f.store.sessionMarkInstall()).toEqual({ status: "installed" })
      expect(inspectSessionMarkSchema(f.connection)).toBe("intact")
      expect(objects(f.db).map(row => row.name).sort()).toEqual(SESSION_MARK_DEFINITIONS.map(definition => definition.name).sort())
      expect(version(f.db)).toBe(2) // The version rule is the constructor's own; installation changes none.
      // The installing connection published the generation that already includes the objects: no revalidation is pending.
      expect(classificationAdmitted(f.connection)).toBe(true)
      expect(f.store.record(actor("A"), undefined, { kind: "claim", statement: "still writes" }).kind).toBe("claim")
      expect(count(f.db, "session_lifetime_mark")).toBe(0)
      expect(count(f.db, "session_fingerprint_key")).toBe(0) // The key is created by the owner binding, not by installation.
    } finally { f.close() }
  } finally { s.done() }
})

test("an intact Store is not touched by a later open, with or without the opt-in: no DDL, the same generation and objects, admission kept", () => {
  const s = scratch()
  try {
    const first = openAt(s.dir, INSTALL)
    const before = { generation: generation(first.db), objects: objects(first.db) }
    first.close()
    for (const options of [INSTALL, undefined, INSTALL, undefined]) {
      const again = openAt(s.dir, options)
      try {
        expect(generation(again.db)).toBe(before.generation)
        expect(objects(again.db)).toEqual(before.objects)
        expect(classificationAdmitted(again.connection)).toBe(true)
        expect(again.store.sessionMarkInstall().status).toBe(options ? "installed" : "not-requested")
      } finally { again.close() }
    }
  } finally { s.done() }
})

test("only a Store whose own constructor installed the objects has a key: it is created once, shared by every opener, and returned as copies", () => {
  const s = scratch()
  try {
    const f = openAt(s.dir, INSTALL)
    const g = openAt(s.dir, INSTALL)
    const plain = openAt(s.dir)
    try {
      const first = f.store.loadSessionFingerprintKey()
      if (first.status !== "ready") throw new Error("key unavailable")
      expect(first.key.length).toBe(32)
      expect(Buffer.from(first.keyId).equals(Buffer.from(sessionKeyId(first.key)))).toBe(true)
      const stored = keyRows(f.db)
      expect(stored.length).toBe(1)
      expect(Buffer.from(stored[0]!.key).equals(Buffer.from(first.key))).toBe(true)
      // A second opener, another connection of the same file, gets the same key and creates no second row.
      const second = g.store.loadSessionFingerprintKey()
      expect(second.status === "ready" && Buffer.from(second.key).equals(Buffer.from(first.key))).toBe(true)
      expect(keyRows(f.db).length).toBe(1)
      // The arrays are the caller's: zeroing them changes neither the stored row nor the next answer.
      first.key.fill(0)
      const third = f.store.loadSessionFingerprintKey()
      expect(third.status === "ready" && third.key.some(byte => byte !== 0)).toBe(true)
      expect(Buffer.from(keyRows(f.db)[0]!.key).equals(Buffer.from(second.status === "ready" ? second.key : new Uint8Array()))).toBe(true)
      // The objects now exist for the plain Store too, but it never installed them, so it has no key to load.
      expect(plain.store.loadSessionFingerprintKey()).toEqual({ status: "off", reason: "schema-unavailable" })
    } finally { f.close(); g.close(); plain.close() }
  } finally { s.done() }
})

test("a defective object is never repaired: tracking is off, the Store opens and writes as before, and the next open tries again", () => {
  const s = scratch()
  try {
    const f = openAt(s.dir)
    f.db.exec("CREATE TABLE session_lifetime_mark(subject TEXT NOT NULL, note TEXT)") // Foreign: lacks the pinned definition.
    f.close()
    const g = openAt(s.dir, INSTALL)
    try {
      expect(g.store.sessionMarkInstall()).toEqual({ status: "off", reason: "defective" })
      expect(g.store.loadSessionFingerprintKey()).toEqual({ status: "off", reason: "schema-unavailable" })
      // Nothing was created, altered or dropped: the foreign table is as it was and no trigger or key table appeared.
      expect(objects(g.db).map(row => row.name)).toEqual(["session_lifetime_mark"])
      expect(g.store.record(actor("A"), undefined, { kind: "claim", statement: "written regardless" }).kind).toBe("claim")
      g.db.exec("DROP TABLE session_lifetime_mark")
    } finally { g.close() }
    const h = openAt(s.dir, INSTALL)
    try { expect(h.store.sessionMarkInstall()).toEqual({ status: "installed" }) } finally { h.close() }
  } finally { s.done() }
})

test("an adapter that cannot be retired never installs: marks could not be written there, so nothing is created", () => {
  const s = scratch()
  try {
    const seen: string[] = []
    const f = openAt(s.dir, INSTALL, real => ({ get inTransaction() { return real.inTransaction }, exec: sql => { seen.push(sql); return real.exec(sql) }, prepare: sql => { seen.push(sql); return real.prepare(sql) } }))
    try {
      expect(f.store.sessionMarkInstall()).toEqual({ status: "off", reason: "adapter" })
      expect(f.store.loadSessionFingerprintKey()).toEqual({ status: "off", reason: "schema-unavailable" })
      expect(objects(f.db)).toEqual([])
      expect(seen.some(sql => /session_lifetime_mark|session_fingerprint_key|loom_session_mark/.test(sql))).toBe(false)
    } finally { f.close() }
  } finally { s.done() }
})

test("a mandatory failure inside the installation that left the transaction open is rolled back to its savepoint: tracking off, the Store opens", () => {
  const s = scratch()
  try {
    const f = openAt(s.dir, INSTALL, faulty({ exec: sql => { if (sql.includes("CREATE TABLE IF NOT EXISTS session_lifetime_mark(")) throw ioFailure() } }))
    try {
      expect(f.store.sessionMarkInstall()).toEqual({ status: "off", reason: "storage" })
      // The key table that came first in the same installation went with it: the Store is exactly as it was.
      expect(objects(f.db)).toEqual([])
      expect(f.db.inTransaction).toBe(false)
      expect(f.store.record(actor("A"), undefined, { kind: "claim", statement: "written regardless" }).kind).toBe("claim")
    } finally { f.close() }
    const g = openAt(s.dir, INSTALL)
    try { expect(g.store.sessionMarkInstall()).toEqual({ status: "installed" }) } finally { g.close() }
  } finally { s.done() }
})

test("a local DDL failure is a defective installation, rolled back whole", () => {
  const s = scratch()
  try {
    const f = openAt(s.dir, INSTALL, faulty({ exec: sql => { if (sql.includes("CREATE TRIGGER IF NOT EXISTS session_lifetime_mark_focus_update")) throw localFailure() } }))
    try {
      expect(f.store.sessionMarkInstall()).toEqual({ status: "off", reason: "defective" })
      expect(objects(f.db)).toEqual([])
      expect(f.store.record(actor("A"), undefined, { kind: "claim", statement: "written regardless" }).kind).toBe("claim")
    } finally { f.close() }
  } finally { s.done() }
})

test("a transaction that SQLite itself ended fails the constructor as its own storage failures do, and leaves nothing behind", () => {
  const s = scratch()
  try {
    // SQLite ends the transaction when it is full: it rolls everything back, so there is no savepoint to undo and nothing to keep.
    const issued: string[] = []
    let ended = false
    const failure = thrown(() => openAt(s.dir, INSTALL, real => ({
      get inTransaction() { return real.inTransaction }, retire: () => real.retire(),
      exec: sql => {
        if (ended) issued.push(sql)
        if (!ended && sql.includes("CREATE TABLE IF NOT EXISTS session_lifetime_mark(")) { real.exec("ROLLBACK"); ended = true; throw fullFailure() }
        return real.exec(sql)
      },
      prepare: sql => { if (ended) issued.push(sql); return real.prepare(sql) },
    })))
    // The original failure is what the caller gets, not the "no transaction is active" error a rollback of an ended transaction would raise.
    expect(failure).toMatchObject({ code: "SQLITE_FULL", errno: 13, message: "injected" })
    // The constructor stops at once: it makes no further statement on the ended transaction (no more DDL, no generation read, no COMMIT, no ROLLBACK).
    expect(issued).toEqual([])
    const g = openAt(s.dir)
    try {
      expect(objects(g.db)).toEqual([])
      expect(g.store.record(actor("A"), undefined, { kind: "claim", statement: "the file is usable" }).kind).toBe("claim")
    } finally { g.close() }
  } finally { s.done() }
})

test("a failed savepoint cleanup fails the constructor with a fixed error that carries no nested value, and the file stays usable", () => {
  const s = scratch()
  try {
    const failure = thrown(() => openAt(s.dir, INSTALL, faulty({ exec: sql => {
      if (sql.includes("CREATE TABLE IF NOT EXISTS session_lifetime_mark(")) throw ioFailure()
      if (sql === "ROLLBACK TO loom_session_mark_schema") throw ioFailure()
    } })))
    expect(failure).toBeInstanceOf(SessionMarkWriteError)
    const error = failure as SessionMarkWriteError
    expect(error.code).toBe("SESSION_MARK_WRITE_FAILED")
    expect(error.cause).toBeUndefined()
    expect(JSON.stringify(error)).not.toMatch(/session_|IOERR|injected/)
    const g = openAt(s.dir)
    try {
      expect(objects(g.db)).toEqual([])
      expect(g.store.record(actor("A"), undefined, { kind: "claim", statement: "the file is usable" }).kind).toBe("claim")
    } finally { g.close() }
  } finally { s.done() }
})

// ---- the constructor's failure ends in the Store's shared containment (Store.failTransaction) ------------------------------------------

/** A constructor that fails: the connection is kept so the test can see what the failure left behind. */
function failing(dir: string, wrap: (real: RetirableSQL) => SQL, options: StoreOptions = INSTALL) {
  const path = join(dir, "ledger.sqlite")
  const db = new Database(path)
  const connection = sqliteConnection(db)
  const error = thrown(() => new Store(wrap(connection), "", false, options))
  return { db, connection, path, error, close: () => { try { db.close(true) } catch { /* retired already */ } } }
}
/** Another connection of another process, in effect: it takes the write lock at once or fails with SQLITE_BUSY (no wait). */
function peerCanWrite(path: string): boolean {
  const peer = new Database(path)
  try {
    peer.exec("PRAGMA busy_timeout=0")
    peer.exec("BEGIN IMMEDIATE")
    peer.exec("CREATE TABLE IF NOT EXISTS peer_probe(x)")
    peer.exec("COMMIT")
    return true
  } catch { return false } finally { try { peer.close(true) } catch { /* nothing */ } }
}
const retired = (connection: RetirableSQL) => thrown(() => connection.inTransaction) instanceof SqlAdapterRetiredError
const FIXED = /session_|SQLITE|IOERR|injected|ledger\.sqlite|[A-Za-z]:\\|\/tmp\//
/** The cleanup of the installation savepoint fails after a local DDL failure: the transaction state is unknown. */
const cleanupFails = (sql: string) => {
  if (sql.includes("CREATE TRIGGER IF NOT EXISTS session_lifetime_mark_focus_update")) throw localFailure()
  if (sql === "ROLLBACK TO loom_session_mark_schema") throw ioFailure()
}

test("a failed installation whose constructor rollback is confirmed fails with the fixed error, keeps the adapter in service and releases the write lock", () => {
  const s = scratch()
  try {
    const f = failing(s.dir, faulty({ exec: cleanupFails }))
    try {
      expect(f.error).toBeInstanceOf(SessionMarkWriteError)
      const error = f.error as SessionMarkWriteError
      expect(error.code).toBe("SESSION_MARK_WRITE_FAILED")
      expect(error.message).toBe("Session mark cleanup failed")
      expect(error.cause).toBeUndefined()
      expect(JSON.stringify(error) + error.message).not.toMatch(FIXED)
      expect(retired(f.connection)).toBe(false) // The transaction is confirmed over, so nothing is retired.
      expect(f.db.inTransaction).toBe(false)
      expect(peerCanWrite(f.path)).toBe(true)
    } finally { f.close() }
    const g = openAt(s.dir)
    try { expect(objects(g.db).map(row => row.name)).toEqual([]) } finally { g.close() }
  } finally { s.done() }
})

test("a failed installation whose constructor rollback cannot be confirmed retires the adapter, throws the fixed unconfirmed error and releases the write lock for a peer", () => {
  const s = scratch()
  try {
    let openAtFault: boolean | undefined
    const f = failing(s.dir, real => ({
      get inTransaction() { return real.inTransaction },
      retire: () => real.retire(),
      exec: sql => {
        cleanupFails(sql)
        if (sql === "ROLLBACK") { openAtFault = real.inTransaction; throw ioFailure() } // The constructor's own rollback fails and the transaction stays open.
        return real.exec(sql)
      },
      prepare: sql => real.prepare(sql),
    }))
    try {
      expect(openAtFault).toBe(true) // Real evidence that the injected failure left the write transaction (and its lock) behind.
      expect(f.error).toBeInstanceOf(SessionMarkWriteError)
      const error = f.error as SessionMarkWriteError
      expect(error.code).toBe("SESSION_MARK_ROLLBACK_UNCONFIRMED")
      expect(error.message).toBe("Session mark cleanup failed and the rollback was not confirmed")
      expect(error.cause).toBeUndefined()
      expect(JSON.stringify(error) + error.message).not.toMatch(FIXED)
      expect(retired(f.connection)).toBe(true) // Retired: latched, then force-closed, so every sharer fails closed.
      expect(peerCanWrite(f.path)).toBe(true) // The lock the failed constructor held is gone.
    } finally { f.close() }
    const g = openAt(s.dir)
    try { expect(objects(g.db)).toEqual([]) } finally { g.close() } // Nothing of the failed installation was committed.
  } finally { s.done() }
})

test("an adapter that cannot report its transaction state is not a confirmation: the installation failure is the fixed error, and an unconfirmed rollback retires it", () => {
  const s = scratch()
  try {
    // The state is unreadable from the first mandatory failure on; the rollback itself works.
    let blind = false
    const readable = failing(s.dir, real => ({
      get inTransaction() { if (blind) throw Object.assign(new Error("injected path /tmp/secret"), { code: "SQLITE_IOERR", errno: 10 }); return real.inTransaction },
      retire: () => real.retire(),
      exec: sql => { if (sql.includes("CREATE TABLE IF NOT EXISTS session_lifetime_mark(")) { blind = true; throw ioFailure() } return real.exec(sql) },
      prepare: sql => real.prepare(sql),
    }))
    try {
      expect(readable.error).toBeInstanceOf(SessionMarkWriteError)
      expect((readable.error as SessionMarkWriteError).code).toBe("SESSION_MARK_WRITE_FAILED")
      expect(JSON.stringify(readable.error) + (readable.error as Error).message).not.toMatch(FIXED)
      expect(peerCanWrite(readable.path)).toBe(true) // The rollback was tried and worked.
    } finally { readable.close() }
    // The same, and the rollback fails too: nothing is known, so the adapter is retired and the lock goes.
    blind = false
    const unknown = failing(s.dir, real => ({
      get inTransaction() { if (blind) throw ioFailure(); return real.inTransaction },
      retire: () => real.retire(),
      exec: sql => {
        if (sql.includes("CREATE TABLE IF NOT EXISTS session_lifetime_mark(")) { blind = true; throw ioFailure() }
        if (blind && sql === "ROLLBACK") throw ioFailure()
        return real.exec(sql)
      },
      prepare: sql => real.prepare(sql),
    }))
    try {
      expect((unknown.error as SessionMarkWriteError).code).toBe("SESSION_MARK_ROLLBACK_UNCONFIRMED")
      expect(retired(unknown.connection)).toBe(true)
      expect(peerCanWrite(unknown.path)).toBe(true)
    } finally { unknown.close() }
  } finally { s.done() }
})

/** The wrapper whose transaction-state probe throws once, from the moment `arm()` is called, and then answers truthfully. */
function transientProbe(extra: (sql: string, real: RetirableSQL, arm: () => void) => void) {
  let pending = 0
  const arm = () => { pending = 1 }
  return (real: RetirableSQL): RetirableSQL => ({
    get inTransaction() { if (pending > 0) { pending--; throw Object.assign(new Error("transient probe /secret/path"), { code: "SQLITE_IOERR", errno: 10 }) } return real.inTransaction },
    retire: () => real.retire(),
    exec: sql => { extra(sql, real, arm); return real.exec(sql) },
    prepare: sql => real.prepare(sql),
  })
}
const focusUpdateTrigger = (sql: string) => sql.includes("CREATE TRIGGER IF NOT EXISTS session_lifetime_mark_focus_update")
/** What a fresh connection finds: every private object of the failed installation must be absent, whatever was created before the failure. */
const freshObjects = (path: string) => { const d = new Database(path); try { return objects(d) } finally { d.close(true) } }

test("an I/O failure creating the focus-update trigger followed by one transient failure of the transaction-state probe never commits the partial schema: fixed error, nothing on a fresh connection, no lock", () => {
  const s = scratch()
  try {
    const f = failing(s.dir, transientProbe((sql, _real, arm) => { if (focusUpdateTrigger(sql)) { arm(); throw ioFailure() } }))
    try {
      expect(f.error).toBeInstanceOf(SessionMarkWriteError)
      const error = f.error as SessionMarkWriteError
      expect(error.code).toBe("SESSION_MARK_WRITE_FAILED") // The outer rollback ran and worked: confirmed, so the adapter stays in service.
      expect(error.message).toBe("Session mark cleanup failed")
      expect(error.cause).toBeUndefined()
      expect(JSON.stringify(error) + error.message).not.toMatch(FIXED)
      expect(retired(f.connection)).toBe(false)
      expect(freshObjects(f.path)).toEqual([]) // The key table, the mark table and the first trigger were created before the failure; none was committed.
      expect(peerCanWrite(f.path)).toBe(true)
    } finally { f.close() }
    const g = openAt(s.dir, INSTALL) // And the next open is a clean installation.
    try { expect(g.store.sessionMarkInstall()).toEqual({ status: "installed" }) } finally { g.close() }
  } finally { s.done() }
})

test("the same failure with the outer rollback failing too is the fixed unconfirmed error: the adapter is retired, nothing partial is committed and the write lock is released", () => {
  const s = scratch()
  try {
    let openAtFault: boolean | undefined
    const f = failing(s.dir, transientProbe((sql, real, arm) => {
      if (focusUpdateTrigger(sql)) { arm(); throw ioFailure() }
      if (sql === "ROLLBACK") { openAtFault = real.inTransaction; throw ioFailure() }
    }))
    try {
      expect(openAtFault).toBe(true)
      expect((f.error as SessionMarkWriteError).code).toBe("SESSION_MARK_ROLLBACK_UNCONFIRMED")
      expect((f.error as SessionMarkWriteError).cause).toBeUndefined()
      expect(JSON.stringify(f.error) + (f.error as Error).message).not.toMatch(FIXED)
      expect(retired(f.connection)).toBe(true)
      expect(freshObjects(f.path)).toEqual([])
      expect(peerCanWrite(f.path)).toBe(true)
    } finally { f.close() }
  } finally { s.done() }
})

test("a transient probe failure after an ordinary, fully undone installation failure changes nothing: a local DDL failure is still a defective installation and a rolled-back mandatory failure still turns tracking off", () => {
  const s = scratch()
  try {
    // Unwind succeeds (its probe answers), then the constructor's own later probes may fail: the outcomes are the ordinary ones.
    const local = openAt(s.dir, INSTALL, faulty({ exec: sql => { if (focusUpdateTrigger(sql)) throw localFailure() } }))
    try { expect(local.store.sessionMarkInstall()).toEqual({ status: "off", reason: "defective" }); expect(objects(local.db)).toEqual([]) } finally { local.close() }
    const mandatory = openAt(s.dir, INSTALL, faulty({ exec: sql => { if (focusUpdateTrigger(sql)) throw ioFailure() } }))
    try { expect(mandatory.store.sessionMarkInstall()).toEqual({ status: "off", reason: "storage" }); expect(objects(mandatory.db)).toEqual([]) } finally { mandatory.close() }
  } finally { s.done() }
})

test("a transaction SQLite ended on its own keeps the original error through the shared containment, which issues no rollback; without the opt-in the constructor's own path is what it was", () => {
  const s = scratch()
  try {
    const afterFault = (issued: string[]) => (real: RetirableSQL): RetirableSQL => {
      let ended = false
      return {
        get inTransaction() { return real.inTransaction }, retire: () => real.retire(),
        exec: sql => {
          if (ended) issued.push(sql)
          if (!ended && sql.includes("CREATE TABLE IF NOT EXISTS actions")) { real.exec("ROLLBACK"); ended = true; throw fullFailure() } // SQLite ended it (full, I/O).
          return real.exec(sql)
        },
        prepare: sql => real.prepare(sql),
      }
    }
    // With the opt-in: the shared containment sees the ended transaction and lets the real failure through, with no rollback of its own.
    const markedIssued: string[] = []
    const marked = failing(s.dir, afterFault(markedIssued))
    try {
      expect(marked.error).toMatchObject({ code: "SQLITE_FULL", errno: 13, message: "injected" })
      expect(markedIssued).toEqual([])
      expect(retired(marked.connection)).toBe(false)
      expect(peerCanWrite(marked.path)).toBe(true)
    } finally { marked.close() }
    // Without it: the constructor's own unchanged `ROLLBACK; throw`, not the containment.
    const plainIssued: string[] = []
    const plain = failing(s.dir, afterFault(plainIssued), {})
    try {
      expect(plainIssued).toEqual(["ROLLBACK"])
      expect((plain.error as Error).message).toBe("cannot rollback - no transaction is active") // Pre-existing: its own rollback of an ended transaction replaces the failure. Untouched without the opt-in.
      expect(retired(plain.connection)).toBe(false)
    } finally { plain.close() }
  } finally { s.done() }
})

// ---- the schema is inspected before anything is written -----------------------------------------------------------------------------

const PRIVATE = /session_lifetime_mark|session_fingerprint_key|loom_session_mark/
const WRITING = /^\s*(SAVEPOINT|RELEASE|ROLLBACK TO|CREATE|DROP|ALTER|DELETE|INSERT|UPDATE|REPLACE)\b/i
function recording(): { log: string[]; wrap: (real: RetirableSQL) => RetirableSQL } {
  const log: string[] = []
  return { log, wrap: real => ({
    get inTransaction() { return real.inTransaction },
    retire: () => real.retire(),
    exec: sql => { log.push(sql); return real.exec(sql) },
    prepare: sql => { log.push(sql); return real.prepare(sql) },
  }) }
}
const markRow = (db: Database) => db.exec("INSERT INTO session_lifetime_mark(subject,subject_id,role,session_id,fp,key_id,kind,basis,ledger_hw) VALUES('focus','A','author','A',zeroblob(32),zeroblob(8),'direct',NULL,0)")

test("an absent Store is inspected first and only then created; an intact Store is inspected and nothing more: no savepoint, no DDL, no generation change", () => {
  const s = scratch()
  try {
    const first = recording()
    const f = openAt(s.dir, INSTALL, first.wrap)
    try {
      expect(f.store.sessionMarkInstall()).toEqual({ status: "installed" })
      const inspect = first.log.findIndex(sql => /FROM sqlite_schema WHERE name IN/.test(sql))
      const savepoint = first.log.findIndex(sql => sql.startsWith("SAVEPOINT loom_session_mark_schema"))
      const create = first.log.findIndex(sql => /^CREATE TABLE IF NOT EXISTS session_/.test(sql))
      expect(inspect).toBeGreaterThanOrEqual(0)
      expect(savepoint).toBeGreaterThan(inspect) // Nothing is begun before the schema is known.
      expect(create).toBeGreaterThan(savepoint)
    } finally { f.close() }
    for (const options of [INSTALL]) {
      const again = recording()
      const g = openAt(s.dir, options, again.wrap)
      try {
        expect(g.store.sessionMarkInstall()).toEqual({ status: "installed" })
        expect(again.log.filter(sql => PRIVATE.test(sql) && WRITING.test(sql))).toEqual([]) // No private DDL of any kind, not even one that is undone.
        expect(again.log.some(sql => sql.startsWith("SAVEPOINT"))).toBe(false)
      } finally { g.close() }
    }
  } finally { s.done() }
})

test("a defective Store is inspected and left exactly as found: no statement writes any private object or mark, nothing is purged, and the generation does not move", () => {
  const damage: [string, (db: Database) => void][] = [
    ["a missing focus trigger over a stored focus mark", db => { markRow(db); db.exec("DROP TRIGGER session_lifetime_mark_focus_update") }],
    ["a missing key table", db => { markRow(db); db.exec("DROP TABLE session_fingerprint_key") }],
    ["an altered trigger", db => { db.exec("DROP TRIGGER session_lifetime_mark_focus_delete; CREATE TRIGGER session_lifetime_mark_focus_delete AFTER DELETE ON focus BEGIN SELECT 1; END") }],
    ["an extra object under the prefix", db => { markRow(db); db.exec("CREATE INDEX session_lifetime_mark_extra ON session_lifetime_mark(session_id)") }],
  ]
  for (const [label, hurt] of damage) {
    const s = scratch()
    try {
      const seed = openAt(s.dir, INSTALL)
      hurt(seed.db)
      seed.close()
      const before = (() => { const d = new Database(join(s.dir, "ledger.sqlite")); try { return { objects: objects(d), marks: d.query("SELECT * FROM session_lifetime_mark").all().length, generation: generation(d), version: version(d) } } finally { d.close(true) } })()
      const watch = recording()
      const f = openAt(s.dir, INSTALL, watch.wrap)
      try {
        expect(f.store.sessionMarkInstall(), label).toEqual({ status: "off", reason: "defective" })
        expect(watch.log.filter(sql => PRIVATE.test(sql) && WRITING.test(sql)), label).toEqual([]) // Not one writing statement names a private object.
        expect(watch.log.some(sql => sql.startsWith("SAVEPOINT")), label).toBe(false)
        expect(objects(f.db), label).toEqual(before.objects)
        expect(f.db.query("SELECT * FROM session_lifetime_mark").all().length, label).toBe(before.marks) // No mark purged.
        expect(generation(f.db), label).toBe(before.generation)
        expect(version(f.db), label).toBe(before.version)
        expect(f.store.loadSessionFingerprintKey(), label).toEqual({ status: "off", reason: "schema-unavailable" })
        expect(f.store.record(actor("A"), undefined, { kind: "claim", statement: "written regardless" }).kind, label).toBe("claim")
      } finally { f.close() }
    } finally { s.done() }
  }
})

test("a key transaction whose rollback cannot be confirmed retires the shared adapter through the Store's containment and throws the fixed error", () => {
  const s = scratch()
  try {
    let armed = false
    const f = openAt(s.dir, INSTALL, real => ({
      get inTransaction() { return real.inTransaction },
      retire: () => real.retire(),
      exec: sql => {
        if (armed && sql === "ROLLBACK") throw ioFailure() // The key transaction's own rollback fails and the transaction stays open.
        return real.exec(sql)
      },
      prepare: sql => {
        const prepared = real.prepare(sql)
        if (!armed || !sql.startsWith("INSERT OR IGNORE INTO session_fingerprint_key")) return prepared
        return { get: prepared.get, all: prepared.all, run: () => { throw ioFailure() } }
      },
    }))
    try {
      armed = true
      const failure = thrown(() => f.store.loadSessionFingerprintKey())
      expect(failure).toBeInstanceOf(SessionMarkWriteError)
      expect((failure as SessionMarkWriteError).code).toBe("SESSION_MARK_ROLLBACK_UNCONFIRMED")
      expect((failure as SessionMarkWriteError).cause).toBeUndefined()
      expect(thrown(() => f.connection.inTransaction)).toBeInstanceOf(SqlAdapterRetiredError) // Retired: every sharer fails closed.
      // The force-close released the write lock the open transaction held: another connection can take it.
      const other = new Database(f.path)
      try { other.exec("BEGIN IMMEDIATE"); other.exec("ROLLBACK") } finally { other.close(true) }
    } finally { f.close() }
  } finally { s.done() }
})

test("an ordinary failure of the key transaction is a fixed off reason and touches nothing else", () => {
  const s = scratch()
  try {
    let inserts = 0
    const f = openAt(s.dir, INSTALL, real => ({
      get inTransaction() { return real.inTransaction }, retire: () => real.retire(), exec: sql => real.exec(sql),
      prepare: sql => {
        const prepared = real.prepare(sql)
        if (!sql.startsWith("INSERT OR IGNORE INTO session_fingerprint_key")) return prepared
        return { get: prepared.get, all: prepared.all, run: () => { inserts++; throw ioFailure() } }
      },
    }))
    try {
      expect(f.store.loadSessionFingerprintKey()).toEqual({ status: "off", reason: "storage-error" })
      expect(inserts).toBe(1)
      expect(f.db.inTransaction).toBe(false)
      expect(keyRows(f.db)).toEqual([])
      expect(f.store.record(actor("A"), undefined, { kind: "claim", statement: "still writes" }).kind).toBe("claim")
    } finally { f.close() }
  } finally { s.done() }
})

test("a connection that is already open when the constructor installs keeps its writes, and revalidates its classification without error", () => {
  const s = scratch()
  try {
    const open = openAt(s.dir)
    const installing = openAt(s.dir, INSTALL)
    try {
      expect(classificationAdmitted(open.connection)).toBe(false) // The generation moved once: a bounded reader on it must revalidate first.
      expect(() => assertClassification(open.connection)).not.toThrow() // The new objects are not classification objects.
      expect(classificationAdmitted(open.connection)).toBe(true)
      expect(open.store.record(actor("A"), undefined, { kind: "claim", statement: "still writes" }).kind).toBe("claim")
      expect(installing.store.record(actor("B"), undefined, { kind: "claim", statement: "also writes" }).kind).toBe("claim")
    } finally { open.close(); installing.close() }
  } finally { s.done() }
})

// ---- older writers ------------------------------------------------------------------------------------------------------------------

/** A selection of `session` by the current Store that carries a direct focus mark (synthetic bytes: the install path under test does not derive one). */
function markFocus(f: Open, session: string, actionId: string) {
  const key = f.store.loadSessionFingerprintKey()
  if (key.status !== "ready") throw new Error("key unavailable")
  f.store.select(session, { action_id: actionId }, { author: { fp: new Uint8Array(32).fill(7), keyId: key.keyId } })
}
const focusMarks = (db: Database) => (db.query("SELECT subject_id FROM session_lifetime_mark WHERE subject='focus' ORDER BY subject_id").all() as { subject_id: string }[]).map(row => row.subject_id)

for (const [label, make] of [
  ["3f08da9", (db: Database) => new Earliest(db) as unknown as OldWriter],
  ["c9ffcfa", (db: Database) => new Baseline(db, "isolated-fixture") as unknown as OldWriter],
] as const) {
  test(`the frozen ${label} writer that is already open when the constructor installs keeps writing, and its focus writes fire the triggers`, () => {
    const s = scratch()
    try {
      const primary = { session_id: "P", agent: "primary" }
      const path = join(s.dir, "ledger.sqlite")
      const oldDb = new Database(path)
      const old = make(oldDb) // Constructed before the change: its statements and schema view predate the private objects.
      const action = old.create("Legacy", "Stored only", primary)
      old.select("Q", { action_id: action.id })
      old.observe(primary, undefined, { phase: "before" })
      expect(version(oldDb)).toBe(1)
      // The current build opens the same file with the opt-in: it upgrades to version 2 and installs the objects in one transaction.
      const current = openAt(s.dir, INSTALL)
      try {
        expect(current.store.sessionMarkInstall()).toEqual({ status: "installed" })
        expect(version(current.db)).toBe(2)
        markFocus(current, "P", action.id)
        markFocus(current, "Q", action.id)
        expect(focusMarks(current.db)).toEqual(["P", "Q"])
        // The still-open old writer carries on across the schema change and never errors; its focus insert, update and clear remove the mark.
        old.select("P", { action_id: action.id })
        expect(focusMarks(current.db)).toEqual(["Q"])
        old.select("Q", undefined)
        expect(focusMarks(current.db)).toEqual([])
        old.observe(primary, undefined, { phase: "after" })
        old.create("Another", "goal", { session_id: "R", agent: "peer" })
        expect(focusMarks(current.db)).toEqual([])
        expect(inspectSessionMarkSchema(current.connection)).toBe("intact")
      } finally { current.close(); oldDb.close(true) }
    } finally { s.done() }
  })
}
type OldWriter = {
  create(title: string, goal: string, actor: { session_id: string; agent: string }): { id: string }
  select(session: string, focus?: { action_id: string }): unknown
  observe(actor: { session_id: string; agent: string }, focus: undefined, data: Record<string, unknown>): unknown
}

test("a frozen older writer that reopens a Store the current constructor opened refuses it by version, exactly as before this change, and modifies nothing", () => {
  // Both frozen writers accept only versions 0 and 1; the current constructor has set 2 for every Store it opened since version 2 existed.
  // That refusal does not depend on the private objects: it is the same with and without the opt-in.
  const s = scratch()
  try {
    for (const options of [undefined, INSTALL]) {
      rmSync(join(s.dir, "ledger.sqlite"), { force: true })
      for (const name of readdirSync(s.dir)) rmSync(join(s.dir, name), { force: true })
      const current = openAt(s.dir, options)
      current.store.record(actor("A"), undefined, { kind: "claim", statement: "written by the current build" })
      const marksBefore = objects(current.db)
      current.close()
      for (const make of [(db: Database) => new Earliest(db), (db: Database) => new Baseline(db, "isolated-fixture")]) {
        const db = new Database(join(s.dir, "ledger.sqlite"))
        try {
          expect(String(thrown(() => make(db)))).toMatch(/Unsupported Loom Action database version; existing data was not modified/)
          expect(objects(db)).toEqual(marksBefore)
          expect(version(db)).toBe(2)
        } finally { db.close(true) }
      }
    }
  } finally { s.done() }
})

// ---- the version-compatible earlier writers -----------------------------------------------------------------------------------------
// ADR-014 F3a hold 1 (ruling 4416f5e): installing the private objects must not make an earlier writer refuse the Store or fail a write.
// The frozen 3f08da9 and c9ffcfa writers above accept only versions 0 and 1; the current constructor raises every Store it opens to
// version 2, so their refusal is the existing version rule and is not reopen evidence. The earlier writers that accept version 2 (they
// accept 0 to 3), and contain no mark code, are frozen byte for byte with their import closures, provenance in each README and manifest:
//  - main `5d84e8b`, the applicable earlier writer named by the ruling (`fixtures/main-5d84e8b`);
//  - the Store published at `168b104d`, kept as the comparison for the release that was actually shipped before it (`fixtures/published-168b104d`).
// Each case reopens a real file the current constructor wrote.

type EarlierWriter = typeof MainWriter
const EARLIER_WRITERS = [
  ["main 5d84e8b", MainWriter, "main-5d84e8b", "5d84e8bd68151522533e44d8565d63a9552022ea"],
  ["published 168b104d", PublishedWriter as unknown as EarlierWriter, "published-168b104d", "168b104d2ae716069cbcf61f6b7ac8a883184aaa"],
] as const

const NODES = [{ id: "n1", kind: "task", title: "Synthetic task" }]
const fill = (byte: number) => new Uint8Array(32).fill(byte)
/**
 * Generated identifiers differ between two files, so a comparison replaces them, but never by one placeholder: that would make a claim
 * recorded against the wrong Action, or a payload link to the wrong record, compare equal. Each distinct UUID (and each distinct 64-hex
 * digest) becomes its own token in order of first appearance, so two Stores match only if they hold the same identities in the same
 * relationships. Timestamps carry no identity.
 */
function identityTokens() {
  const ids = new Map<string, string>(), digests = new Map<string, string>()
  const token = (known: Map<string, string>, kind: string, value: string) => { if (!known.has(value)) known.set(value, `<${kind}${known.size + 1}>`); return known.get(value)! }
  return (value: unknown) => String(value)
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<time>")
    .replace(/[0-9a-f]{64}/g, digest => token(digests, "digest", digest))
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, id => token(ids, "id", id))
}
type PrivateRows = { key: unknown[]; marks: { subject: string; subject_id: string | number }[] }
/** The private rows, or none where the tables do not exist (the control). */
const privateRows = (db: Database): PrivateRows => objects(db).length === 0 ? { key: [], marks: [] } : {
  key: db.query("SELECT singleton,hex(key) AS key,hex(key_id) AS key_id FROM session_fingerprint_key").all(),
  marks: db.query("SELECT subject,subject_id,role,session_id,hex(key_id) AS key_id,hex(fp) AS fp,kind,basis,ledger_hw FROM session_lifetime_mark ORDER BY subject,subject_id,role").all() as PrivateRows["marks"],
}
const focusMarkSessions = (rows: PrivateRows) => rows.marks.filter(mark => mark.subject === "focus").map(mark => String(mark.subject_id))
/**
 * Everything a Store holds apart from the private objects, identities tokenized as above in a fixed reading order (Actions, Plans, focus,
 * then the ledger by `seq`), including the `ledger.id` and `action_id` columns and every identity inside a payload.
 */
function publicState(db: Database) {
  const tag = identityTokens()
  const actions = (db.query("SELECT id,data FROM actions ORDER BY rowid").all() as { id: string; data: string }[]).map(row => [tag(row.id), tag(row.data)])
  const plans = (db.query("SELECT action_id,revision,data FROM plans ORDER BY rowid").all() as { action_id: string; revision: number; data: string }[]).map(row => [tag(row.action_id), row.revision, tag(row.data)])
  const focus = (db.query("SELECT session_id,data FROM focus ORDER BY session_id").all() as { session_id: string; data: string }[]).map(row => [row.session_id, tag(row.data)])
  const ledger = (db.query("SELECT seq,id,action_id,session_id,kind,data FROM ledger ORDER BY seq").all() as { seq: number; id: string; action_id: string | null; session_id: string; kind: string; data: string }[])
    .map(row => ({ seq: row.seq, id: tag(row.id), action_id: row.action_id === null ? null : tag(row.action_id), session_id: row.session_id, kind: row.kind, data: tag(row.data) }))
  return { actions, plans, focus, ledger }
}
/** The ledger row whose payload carries `statement`, with its decoded payload. */
function ledgerRowBy(state: ReturnType<typeof publicState>, statement: string) {
  const rows = state.ledger.map(row => ({ ...row, payload: JSON.parse(row.data) as { data?: { statement?: string; evidence_ids?: string[] }; action_id?: string } }))
  const found = rows.filter(row => row.payload.data?.statement === statement)
  if (found.length !== 1) throw new Error(`expected one ledger row for "${statement}", found ${found.length}`)
  return found[0]!
}
const sound = (db: Database) => ({ integrity: db.query("PRAGMA integrity_check").all(), foreignKeys: db.query("PRAGMA foreign_key_check").all() })

/**
 * Step 1. The current constructor opens a Store at version 2 and writes it: with the opt-in and real private rows (a key, direct author
 * marks for a ledger row, a Plan revision and the selections of P, Q, S and U), or as a build without the opt-in does, with the same calls
 * and no private object at all. Two Actions exist so a Session can move from one to the other.
 */
function writeWithCurrentBuild(dir: string, marked: boolean) {
  const f = openAt(dir, marked ? INSTALL : undefined)
  try {
    expect(version(f.db)).toBe(2)
    let author: { author: { fp: Uint8Array; keyId: Uint8Array } } | undefined
    if (marked) {
      const key = f.store.loadSessionFingerprintKey()
      if (key.status !== "ready") throw new Error("key unavailable")
      author = { author: { fp: fill(7), keyId: key.keyId } }
    }
    const first = f.store.create("Compat", "goal", actor("C"))
    const second = f.store.create("Compat second", "goal", actor("D"))
    f.store.savePlan(first.id, 0, NODES, actor("C"), author)
    for (const session of ["P", "Q", "S", "U"]) f.store.select(session, { action_id: first.id }, author)
    f.store.record(actor("P"), { action_id: first.id }, { kind: "claim", statement: "written by the current build" }, author && { ...author, provenance: "explicit" })
    return { path: f.path, first: first.id, second: second.id }
  } finally { f.close() }
}
/**
 * Step 2. The earlier writer's own calls, in order: create an Action, record, observe and record a claim whose payload cites that observation, select (a first selection), re-select the same Action,
 * select another Action, and clear. It never deletes a focus row (a clear is an upsert of null), so it reaches the insert and update
 * triggers, not the delete trigger.
 */
function writeWithEarlierWriter(db: Database, Writer: EarlierWriter, ids: { first: string; second: string }) {
  const writer = new Writer(db)
  const created = writer.create("By the earlier writer", "goal", actor("R"))
  const plan = writer.savePlan(created.id, 0, NODES, actor("R"))
  const claim = writer.record(actor("P"), { action_id: ids.first }, { kind: "claim", statement: "written by the earlier writer" })
  const observation = writer.observe(actor("P"), { action_id: ids.first }, { phase: "before" })
  const linked = writer.record(actor("P"), { action_id: ids.first }, { kind: "claim", statement: "linked by the earlier writer", evidence_ids: [observation.id] }) // a payload link to a ledger id
  writer.select("N", { action_id: ids.first }) // a first selection (insert)
  writer.select("P", { action_id: ids.first }) // re-selection of the Action it already has
  writer.select("S", { action_id: ids.second }) // a different Action
  writer.select("Q", undefined) // clear
  const at = (session: string) => { const focus = writer.selected(session); return focus === undefined ? null : focus.action_id === created.id ? "created" : focus.action_id === ids.first ? "first" : focus.action_id === ids.second ? "second" : "other" }
  const named = (id: string | undefined) => id === created.id ? "created" : id === ids.first ? "first" : id === ids.second ? "second" : "other"
  return { claim: [claim.kind, (claim.data as { statement?: string }).statement, named(claim.action_id)], linked: [named(linked.action_id), (linked.data as { evidence_ids?: string[] }).evidence_ids?.[0] === observation.id], created: created.title, plan: plan.revision, focus: ["N", "P", "Q", "R", "S", "U"].map(session => [session, at(session)]) }
}

/**
 * The comparison above is only evidence if it can tell relationships apart. Real Stores built by the same calls, with UUIDs that differ
 * between files, differ only by one relationship each: they must compare unequal, and the same relationships must compare equal.
 */
test("the identity comparison tells relationships apart: a claim on the wrong Action or a changed payload link differs, new UUIDs for the same relationships do not", () => {
  const stateOf = (variant: { claimOn?: "second"; linkTo?: "other"; columnOnly?: true }) => {
    const s = scratch()
    try {
      const f = openAt(s.dir)
      try {
        const first = f.store.create("First", "goal", actor("C")), second = f.store.create("Second", "goal", actor("D"))
        const claim = f.store.record(actor("P"), { action_id: variant.claimOn === "second" ? second.id : first.id }, { kind: "claim", statement: "the claim" })
        const cited = f.store.observe(actor("P"), { action_id: first.id }, { phase: "before" }), other = f.store.observe(actor("P"), { action_id: first.id }, { phase: "after" })
        f.store.record(actor("P"), { action_id: first.id }, { kind: "claim", statement: "the link", evidence_ids: [variant.linkTo === "other" ? other.id : cited.id] })
        if (variant.columnOnly) { // The `action_id` column alone points elsewhere; the payload still names the first Action.
          f.db.query("UPDATE ledger SET action_id=? WHERE id=?").run(second.id, claim.id)
        }
        return publicState(f.db)
      } finally { f.close() }
    } finally { s.done() }
  }
  const baseline = stateOf({})
  expect(stateOf({})).toEqual(baseline) // Fresh UUIDs, the same identities in the same relationships.
  expect(new Set(baseline.ledger.flatMap(row => [row.id, row.action_id]).filter(Boolean)).size).toBe(baseline.ledger.length + 1) // Distinct identities keep distinct tokens: three records and one Action in use.
  expect(stateOf({ claimOn: "second" })).not.toEqual(baseline)
  expect(stateOf({ linkTo: "other" })).not.toEqual(baseline)
  expect(stateOf({ columnOnly: true })).not.toEqual(baseline)
})

for (const [label, Writer, directory] of EARLIER_WRITERS) {
  test(`the version-compatible ${label} writer reopens an opt-in Store and an unmarked control, writes both identically, and its focus writes invalidate exactly the marks they replace`, () => {
    const outcomes: Record<string, unknown> = {}
    for (const kind of ["control", "marked"] as const) {
      const s = scratch()
      try {
        const ids = writeWithCurrentBuild(s.dir, kind === "marked")
        const db = new Database(ids.path)
        let afterWriter: { generation: number; objects: Record<string, unknown>[]; rows: PrivateRows }
        try {
          const before = { objects: objects(db), rows: privateRows(db), generation: generation(db) }
          if (kind === "marked") { // The private tables are real: five objects, a key, and a mark for each subject kind.
            expect(before.objects.map(row => row.name).sort()).toEqual(SESSION_MARK_DEFINITIONS.map(definition => definition.name).sort())
            expect(before.rows.key.length).toBe(1)
            expect(new Set(before.rows.marks.map(mark => mark.subject))).toEqual(new Set(["ledger", "plan", "focus"]))
            expect(focusMarkSessions(before.rows)).toEqual(["P", "Q", "S", "U"])
          } else expect(before.objects).toEqual([])
          const highWater = (db.query("SELECT max(seq) AS seq FROM ledger").get() as { seq: number }).seq
          const results = writeWithEarlierWriter(db, Writer, ids) // Throws if the writer refuses the Store or any statement fails.
          // No DDL and no version change by the writer, WAL kept, and the file is as sound as before.
          expect(version(db)).toBe(2)
          expect(db.query("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" })
          expect(generation(db)).toBe(before.generation)
          expect(sound(db)).toEqual({ integrity: [{ integrity_check: "ok" }], foreignKeys: [] })
          afterWriter = { generation: generation(db), objects: objects(db), rows: privateRows(db) }
          if (kind === "marked") {
            expect(afterWriter.objects).toEqual(before.objects) // No private object created, dropped or altered.
            expect(afterWriter.rows.key).toEqual(before.rows.key)
            // Re-selection, a different Action and a clear each removed the mark of the Session they replaced; the untouched Session U and the
            // first selection N (which had no mark to remove) are as they were. No mark is invented for anything the writer wrote.
            expect(focusMarkSessions(afterWriter.rows)).toEqual(["U"])
            expect(afterWriter.rows.marks.filter(mark => mark.subject !== "focus")).toEqual(before.rows.marks.filter(mark => mark.subject !== "focus"))
            expect(afterWriter.rows.marks.some(mark => mark.subject === "ledger" && Number(mark.subject_id) > highWater)).toBe(false)
          } else expect(afterWriter.objects).toEqual([]) // The control stays without any private object.
          const state = publicState(db)
          // The relationships, asserted on the stored rows themselves (not only equal between two Stores): the columns and the payload agree,
          // the earlier writer's claim belongs to the first Action, and its linked claim cites exactly the earlier writer's observation.
          const [firstAction, secondAction, createdAction] = state.actions.map(row => row[0])
          const claim = ledgerRowBy(state, "written by the earlier writer"), linked = ledgerRowBy(state, "linked by the earlier writer")
          expect([claim.action_id, claim.payload.action_id]).toEqual([firstAction, firstAction])
          const observations = state.ledger.filter(row => row.kind === "observation")
          expect(observations.map(row => [row.session_id, row.action_id])).toEqual([["P", firstAction]])
          expect([linked.action_id, linked.payload.action_id, linked.payload.data?.evidence_ids]).toEqual([firstAction, firstAction, [observations[0]!.id]])
          expect(claim.id).not.toBe(observations[0]!.id)
          expect(new Set([firstAction, secondAction, createdAction]).size).toBe(3)
          expect(state.plans.map(plan => plan[0])).toEqual([firstAction, createdAction])
          outcomes[kind] = { results, state }
        } finally { db.close(true) }
        // Step 3. The schema is still intact, and the current build reopens with no DDL: the same generation, objects and key.
        const current = openAt(s.dir, kind === "marked" ? INSTALL : undefined)
        try {
          expect(inspectSessionMarkSchema(current.connection)).toBe(kind === "marked" ? "intact" : "absent")
          expect(generation(current.db)).toBe(afterWriter!.generation)
          expect(objects(current.db)).toEqual(afterWriter!.objects)
          expect(current.store.sessionMarkInstall().status).toBe(kind === "marked" ? "installed" : "not-requested")
          expect(privateRows(current.db)).toEqual(afterWriter!.rows)
          expect(classificationAdmitted(current.connection)).toBe(true)
          expect(current.store.record(actor("P"), undefined, { kind: "claim", statement: "written after the earlier writer" }).kind).toBe("claim")
        } finally { current.close() }
      } finally { s.done() }
    }
    // Step 4. The private tables change nothing the earlier writer does or sees: the same results, ledger rows and Store content.
    expect(outcomes.marked).toEqual(outcomes.control)
    expect((outcomes.marked as { results: unknown }).results).toEqual({
      claim: ["claim", "written by the earlier writer", "first"], linked: ["first", true], created: "By the earlier writer", plan: 1,
      focus: [["N", "first"], ["P", "first"], ["Q", null], ["R", "created"], ["S", "second"], ["U", "first"]],
    })
  })

  test(`the ${label} fixture is its frozen closure: every file matches its manifest and none of them knows a private mark object`, () => {
    const dir = join(import.meta.dir, "fixtures", directory)
    const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as { source_revision: string; files: { fixture_path: string; sha256: string; bytes: number }[] }
    expect(manifest.source_revision).toBe(EARLIER_WRITERS.find(writer => writer[2] === directory)![3])
    expect(manifest.files.map(file => file.fixture_path).sort()).toEqual(readdirSync(dir).filter(name => name.endsWith(".ts")).sort())
    for (const file of manifest.files) {
      const bytes = readFileSync(join(dir, file.fixture_path))
      expect([file.fixture_path, bytes.length, createHash("sha256").update(bytes).digest("hex")]).toEqual([file.fixture_path, file.bytes, file.sha256])
      expect([file.fixture_path, /session_lifetime_mark|session_fingerprint_key|sessionMarks|session-lifetime-marks/.test(bytes.toString("utf8"))]).toEqual([file.fixture_path, false])
    }
  })

  test(`a Store that carries the private objects is still refused by the ${label} writer when its version is genuinely incompatible, and nothing is modified`, () => {
    const s = scratch()
    try {
      const { path } = writeWithCurrentBuild(s.dir, true)
      const raw = new Database(path)
      try { raw.exec("PRAGMA user_version=4") } finally { raw.close(true) }
      const db = new Database(path)
      try {
        const before = { objects: objects(db), rows: privateRows(db), state: publicState(db), generation: generation(db) }
        expect(String(thrown(() => new Writer(db)))).toMatch(/Unsupported Loom Action database version; existing data was not modified/)
        expect(String(thrown(() => new Store(sqliteConnection(db), "", false, INSTALL)))).toMatch(/Unsupported Loom Action database version; existing data was not modified/) // The opt-in does not widen what a constructor accepts.
        expect(version(db)).toBe(4)
        expect({ objects: objects(db), rows: privateRows(db), state: publicState(db), generation: generation(db) }).toEqual(before)
      } finally { db.close(true) }
    } finally { s.done() }
  })
}

test("a current writer without the opt-in reopens a Store whose objects exist, writes it as before, and its focus writes fire the triggers", () => {
  const s = scratch()
  try {
    const first = openAt(s.dir, INSTALL)
    const action = first.store.create("Synthetic", "goal", actor("P"))
    markFocus(first, "P", action.id)
    expect(focusMarks(first.db)).toEqual(["P"])
    first.close()
    const again = openAt(s.dir) // What an installed build without the opt-in is: the same statements as before this change.
    try {
      expect(again.store.sessionMarkInstall()).toEqual({ status: "not-requested" })
      expect(version(again.db)).toBe(2)
      expect(focusMarks(again.db)).toEqual(["P"]) // Reopening alone removes nothing.
      again.store.select("P", { action_id: action.id }) // An untracked write of the selection: the trigger removes the mark.
      expect(focusMarks(again.db)).toEqual([])
      expect(again.store.record(actor("P"), { action_id: action.id }, { kind: "claim", statement: "written" }).kind).toBe("claim")
      expect(inspectSessionMarkSchema(again.connection)).toBe("intact")
    } finally { again.close() }
  } finally { s.done() }
})

test("the opt-in is passed by no production source, and no source file other than the Store constructor names the installer", () => {
  const root = join(import.meta.dir, "..")
  const sources = readdirSync(join(root, "src"), { recursive: true, withFileTypes: true }).filter(e => e.isFile() && e.name.endsWith(".ts")).map(e => join(e.parentPath, e.name))
  const code = (file: string) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "") // comments describe the option; only code can read or build it
  const naming = (pattern: RegExp) => sources.filter(file => pattern.test(code(file))).map(file => file.slice(root.length + 1)).sort()
  // The option is read in the Store constructor and built in one other place: the plugin's one construction, behind its composition's gate.
  // DELIBERATE PIN UPDATE (Action e3d57090, plugin capture). `sessionMarksGate` and `marksGate` are the gate's own names, so the plugin names the word too.
  expect(naming(/sessionMarks/)).toEqual([join("src", "plugin.ts"), join("src", "store.ts")])
  expect(naming(/installSessionMarksForStore|installSessionMarkSchema/)).toEqual([join("src", "session-lifetime-marks.ts"), join("src", "session-mark-capture.ts"), join("src", "store.ts")])
  // The one production construction passes the opt-in only when the composition's gate is on, and the gate is the release gate (the unlisted capability) for every installed
  // build, so an installed build passes no fourth argument and runs the constructor exactly as before (tests/session-marks-plugin-native.test.ts pins the gate).
  expect(readFileSync(join(root, "src", "plugin.ts"), "utf8")).toMatch(/new Store\(actionSQL, projectScope, !semanticOwner, marksGate \? \{ sessionMarks: "install" \} : undefined\)/)
  expect(naming(/new Store\(/).filter(file => file !== join("src", "plugin.ts"))).toEqual([])
})
