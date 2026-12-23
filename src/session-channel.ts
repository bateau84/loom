import { Database } from "bun:sqlite"
import { randomUUID } from "node:crypto"
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, watch, type FSWatcher } from "node:fs"
import { join } from "node:path"
import { abortable } from "./learning-runtime.js"
import { RESUME_WAIT_MS } from "./answer-resume.js"
import { digest, uid, type Actor } from "./model.js"
import { SessionAddresses, type PeerRequest } from "./session-addresses.js"
import { sqliteConnection } from "./sqlite-connection.js"

export const CHANNEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const idleLimit = 7 * 24 * 60 * 60 * 1000
type Pair = { id: string; latest: number; first: string; first_scope: string; second: string | null; second_scope: string | null }
type Listener = { id: string; channel: string; session: string; since: number; busy: boolean; dirty: boolean }
type Host = {
  canNotify(session: string): Promise<boolean>
  notify(session: string, channel: string, after: number, direct?: boolean): Promise<unknown>
  receive?(session: string, sender: string, origin: string, request: PeerRequest, signal: AbortSignal): Promise<unknown>
  warn(error: unknown): void
}

// One per-account rendezvous, outside all project ledgers. No path or SQL
// identifier comes from the channel name. Only verified Sessions register addresses.
function openChannels(root: string) {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const directory = lstatSync(root)
  const uid = process.getuid?.()
  if (!directory.isDirectory() || directory.uid !== uid || (directory.mode & 0o077))
    throw new Error("Loom channels require a private, owner-only directory")
  const path = join(root, "channels.sqlite")
  const fd = openSync(path, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600)
  try {
    const file = fstatSync(fd)
    if (!file.isFile() || file.uid !== uid || (file.mode & 0o077) || file.nlink !== 1)
      throw new Error("Loom channels require a private, owner-only database")
  } finally { closeSync(fd) }
  const db = new Database(path)
  try {
    db.exec(`
      PRAGMA busy_timeout=1000;
      PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS pairs(
        name TEXT PRIMARY KEY, id TEXT UNIQUE NOT NULL, touched INTEGER NOT NULL, latest INTEGER NOT NULL DEFAULT 0,
        first TEXT NOT NULL, first_scope TEXT NOT NULL, second TEXT, second_scope TEXT
      );
      CREATE TABLE IF NOT EXISTS messages(
        pair TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE, seq INTEGER NOT NULL,
        sender TEXT NOT NULL, agent TEXT NOT NULL, recipient TEXT NOT NULL,
        message TEXT NOT NULL, created_at TEXT NOT NULL, claimed INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(pair, seq)
      );
    `)
    return { db, sql: sqliteConnection(db) }
  } catch (error) { db.close(true); throw error }
}

function peer(pair: Pair, session: string, scope: string) {
  if (pair.first === session && pair.first_scope === scope) return pair.second
  if (pair.second === session && pair.second_scope === scope) return pair.first
  throw new Error("Channel unavailable to this Session. Use a different name for a new pair.")
}

export class SessionChannels {
  private disposed = false
  private store?: ReturnType<typeof openChannels>
  private listeners = new Map<string, Listener>()
  private addresses?: SessionAddresses
  private watcher?: FSWatcher
  private fallback?: ReturnType<typeof setInterval>

  constructor(private root: string, private scope: string, private host: Host, private waitMs = RESUME_WAIT_MS) {}

  observe(session: string) {
    if (this.disposed) throw new Error("Loom channels have stopped")
    const { sql } = this.store ??= openChannels(this.root)
    this.addresses ??= new SessionAddresses(sql, this.scope, async (target, sender, origin, request, signal) => {
      if (request.kind === "check" || request.kind === "message" || request.kind === "question") {
        if (!await this.host.canNotify(target)) throw new Error("Destination cannot receive peer input")
        signal.throwIfAborted()
        if (request.kind === "check") return true
        if (request.kind === "message") {
          await this.host.notify(target, sender, request.after, true)
          return true
        }
      }
      if (!this.host.receive) throw new Error("This host cannot route peer questions")
      return this.host.receive(target, sender, origin, request, signal)
    }, this.host.warn)
    this.addresses.observe(session)
    this.subscribe()
    return this.addresses
  }

  get peers() { return this.addresses }

  async destination(session: string, target: string, authorize: (destination: string) => Promise<void>, signal: AbortSignal) {
    if (target === session) throw new Error("Select a different destination Session")
    const addresses = this.observe(session)
    const endpoint = addresses.resolve(uid(target, "destination session_id"))
    await authorize(target)
    // Never retarget an approval if the peer moved or restarted meanwhile.
    await addresses.call(session, endpoint, { kind: "check" }, signal, this.waitMs)
    signal.throwIfAborted()
    addresses.resolve(target, endpoint)
    return endpoint
  }

  private subscribe() {
    if (this.fallback) return
    // Directory events (including the SQLite journal) are hints. A bounded
    // recheck covers dropped events and hosts without filesystem watching.
    this.fallback = setInterval(() => this.scan(), 1000)
    this.fallback.unref()
    try {
      this.watcher = watch(this.root, { persistent: false }, () => this.scan())
      this.watcher.on("error", this.host.warn)
    } catch (error) { this.host.warn(error) }
  }

  private scan() {
    try { this.addresses?.scan() } catch (error) { this.host.warn(error) }
    for (const [key, listener] of this.listeners) {
      if (listener.busy) { listener.dirty = true; continue }
      void this.drain(key, listener).catch(this.host.warn)
    }
  }

  private async drain(key: string, listener: Listener) {
    listener.busy = true
    try {
      do {
        listener.dirty = false
        await this.receive(key, listener)
      } while (listener.dirty && this.listeners.get(key) === listener)
    } finally { listener.busy = false }
  }

  private async receive(key: string, listener: Listener) {
    const { id, channel, session, since } = listener
    const { sql } = this.store!
    const pair = sql.prepare("SELECT * FROM pairs WHERE id=? AND touched>?").get(id, Date.now() - idleLimit) as Pair | null
    if (!pair) { this.forget(key); return }
    if (!peer(pair, session, this.scope)) return
    // Never claim a newer arrival against an earlier, possibly stalled check.
    const pending = "pair=? AND recipient=? AND seq>? AND seq<=? AND claimed=0"
    const bounds = [id, session, since, pair.latest]
    if (!sql.prepare("SELECT 1 FROM messages WHERE " + pending + " LIMIT 1").get(...bounds)) return

    // Only this Session's own plugin can check its current native location and
    // routing guard. Claim one batch before starting I/O, even on duplicate
    // listeners. A failed wake leaves the text readable and is never replayed.
    const deadline = AbortSignal.timeout(this.waitMs)
    const allowed = await abortable(this.host.canNotify(session), deadline)
      .catch(error => { this.host.warn(error); return false })
    if (this.listeners.get(key) !== listener) return
    const batch = sql.prepare("UPDATE messages SET claimed=1 WHERE " + pending + " RETURNING seq")
      .all(...bounds) as { seq: number }[]
    if (!allowed || !batch.length || deadline.aborted) return
    const after = Math.min(...batch.map(row => row.seq)) - 1
    await abortable(this.host.notify(session, channel, after), deadline).catch(this.host.warn)
  }

  private forget(key: string) {
    this.listeners.delete(key)
    if (this.listeners.size || this.addresses) return
    this.watcher?.close()
    this.watcher = undefined
    clearInterval(this.fallback)
    this.fallback = undefined
  }

  async dispose() {
    this.disposed = true
    try { this.addresses?.dispose() } catch (error) { this.host.warn(error) }
    this.addresses = undefined
    this.watcher?.close()
    clearInterval(this.fallback)
    this.listeners.clear()
    this.store?.db.close(true)
    this.store = undefined
  }

  private page(pair: Pair | undefined, target: string | null, after: number) {
    const rows = pair ? this.store!.sql.prepare(`SELECT seq, sender AS session_id, agent, message, created_at FROM messages
      WHERE pair=? AND seq>? ORDER BY seq LIMIT 11`).all(pair.id, after) as { seq: number }[] : []
    return { peer_session_id: target, items: rows.slice(0, 10), earlier_messages_expired: after < (pair?.latest ?? 0) - 100,
      next_after: rows.length > 10 ? rows[9].seq : null }
  }

  private append(pair: Pair, actor: Actor, target: string, message: string) {
    const { sql } = this.store!
    const now = Date.now(), seq = pair.latest + 1
    sql.prepare("UPDATE pairs SET touched=?, latest=? WHERE id=?").run(now, seq, pair.id)
    sql.prepare(`INSERT INTO messages(pair,seq,sender,agent,recipient,message,created_at)
      VALUES(?,?,?,?,?,?,?)`).run(pair.id, seq, actor.session_id, actor.agent, target, message, new Date(now).toISOString())
    if (seq > 100) sql.prepare("DELETE FROM messages WHERE pair=? AND seq<=?").run(pair.id, seq - 100)
    return { state: "stored", seq, peer_session_id: target, notice: "best-effort" }
  }

  private async direct(actor: Actor, target: string, message: string | undefined, after: number,
      authorize: (destination: string) => Promise<void>, signal: AbortSignal) {
    const session = actor.session_id
    if (target === session) throw new Error("Select a different destination Session")
    const addresses = this.observe(session)
    const { db, sql } = this.store!
    // A reserved namespace separates direct conversations from user-chosen
    // names. Neither peer can join or close this pair via the named API.
    const name = ":" + digest([session, target].sort())
    const find = () => sql.prepare("SELECT * FROM pairs WHERE name=? AND touched>?")
      .get(name, Date.now() - idleLimit) as Pair | undefined
    if (message === undefined) return db.transaction(() => {
      const pair = find()
      if (pair && peer(pair, session, this.scope) !== target) throw new Error("Direct conversation unavailable")
      return this.page(pair, target, after)
    })()
    const endpoint = await this.destination(session, target, authorize, signal)
    signal.throwIfAborted()
    const receipt = db.transaction(() => {
      addresses.resolve(target, endpoint)
      const now = Date.now()
      sql.prepare("DELETE FROM pairs WHERE touched<=?").run(now - idleLimit)
      sql.prepare("INSERT OR IGNORE INTO pairs(name,id,touched,first,first_scope,second,second_scope) VALUES(?,?,?,?,?,?,?)")
        .run(name, randomUUID(), now, session, this.scope, target, endpoint.scope)
      const pair = find()!
      if (peer(pair, session, this.scope) !== target || peer(pair, target, endpoint.scope) !== session)
        throw new Error("Direct conversation belongs to another location")
      return this.append(pair, actor, target, message)
    }).immediate()
    await addresses.call(session, endpoint, { kind: "message", after: receipt.seq - 1 }, signal, this.waitMs)
      .catch(error => { this.host.warn(error); receipt.notice = "unconfirmed" })
    return receipt
  }

  async execute(actor: Actor, input: Record<string, unknown>, authorize: (destination: string) => Promise<void>, signal: AbortSignal) {
    if (this.disposed) throw new Error("Loom channels have stopped")
    const { channel, operation, message, after = 0 } = input
    if (typeof after !== "number" || !Number.isSafeInteger(after) || after < 0) throw new Error("Invalid channel cursor")
    const session = actor.session_id
    const key = JSON.stringify([session, channel])
    signal.throwIfAborted()
    if (operation === "send" && (typeof message !== "string" || !message.trim() || [...message].length > 2000))
      throw new Error("Send a nonblank message of at most 2000 characters")
    if (input.session_id !== undefined) {
      if (channel !== undefined || (operation !== "send" && operation !== "read"))
        throw new Error("Use either session_id or channel for send/read")
      return this.direct(actor, uid(input.session_id, "session_id"), operation === "send" ? message as string : undefined, after, authorize, signal)
    }
    if (typeof channel !== "string" || !CHANNEL_NAME.test(channel))
      throw new Error("Use a channel name of 1–64 letters, digits, dots, underscores or hyphens, starting with a letter or digit")
    if (operation === "join") {
      const { db, sql } = this.store ??= openChannels(this.root)
      const joined = db.transaction(() => {
        const now = Date.now()
        sql.prepare("DELETE FROM pairs WHERE touched<=?").run(now - idleLimit)
        sql.prepare("INSERT OR IGNORE INTO pairs(name,id,touched,first,first_scope) VALUES(?,?,?,?,?)")
          .run(channel, randomUUID(), now, session, this.scope)
        sql.prepare("UPDATE pairs SET second=?, second_scope=? WHERE name=? AND first<>? AND second IS NULL")
          .run(session, this.scope, channel, session)
        const pair = sql.prepare("SELECT * FROM pairs WHERE name=?").get(channel) as Pair
        const target = peer(pair, session, this.scope)
        sql.prepare("UPDATE pairs SET touched=? WHERE id=?").run(now, pair.id)
        return { id: pair.id, latest: pair.latest, target }
      }).immediate()
      // Reopening a window opts back in to future notices only. Repeated
      // joins must not advance the existing listener past an unseen message.
      if (this.listeners.get(key)?.id !== joined.id)
        this.listeners.set(key, { id: joined.id, channel, session, since: joined.latest, busy: false, dirty: false })
      this.subscribe()
      this.scan()
      return { channel, state: joined.target ? "paired" : "waiting", peer_session_id: joined.target, latest: joined.latest }
    }

    const listener = this.listeners.get(key)
    if (!listener || !this.store) throw new Error("Join this channel in the current Session first")
    const { db, sql } = this.store
    const id = listener.id
    const destination = () => {
      const pair = sql.prepare("SELECT * FROM pairs WHERE id=? AND touched>?").get(id, Date.now() - idleLimit) as Pair | null
      if (!pair) throw new Error("Channel closed or expired. Join again to start a new pair.")
      return { target: peer(pair, session, this.scope), pair }
    }
    if (operation === "read") return db.transaction(() => {
      const { target, pair } = destination()
      return { channel, ...this.page(pair, target, after) }
    })()
    if (operation === "close") {
      db.transaction(() => {
        destination()
        sql.prepare("DELETE FROM pairs WHERE id=?").run(id)
      }).immediate()
      this.forget(key)
      return { channel, state: "closed" }
    }
    if (operation !== "send" || typeof message !== "string") throw new Error("Invalid channel operation")
    const { target } = destination()
    if (!target) throw new Error("Waiting for the second Session to join. No message stored.")
    await authorize(target)
    signal.throwIfAborted()
    // Human approval can outlive the original pair. Never retarget a later
    // occupant of the same name, even if the original caller has rejoined.
    if (this.listeners.get(key) !== listener) throw new Error("Channel changed during permission check")
    return db.transaction(() => {
      const current = destination()
      if (current.target !== target) throw new Error("Channel peer changed during permission check")
      return { channel, ...this.append(current.pair, actor, target, message) }
    }).immediate()
  }
}
