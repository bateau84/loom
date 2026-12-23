import { randomUUID } from "node:crypto"
import { setTimeout as delay } from "node:timers/promises"
import { abortable } from "./learning-runtime.js"
import type { Collaboration } from "./collaboration.js"
import type { Actor, LedgerRecord } from "./model.js"
import type { SQL } from "./store.js"

// Only the observing plugin may inspect or wake its native Session. A live
// address is distinct from a durable question or a retained conversation.
export type Address = { session: string; scope: string; instance: string }
export type PeerRequest =
  | { kind: "check" }
  | { kind: "message"; after: number }
  | { kind: "question"; id: string }
  | { kind: "thread" | "answer"; actor: Actor; input: Record<string, unknown> }
type Request = { id: string; source: string; sender: string; origin: string; target: string; body: string; expires: number }
const lease = 90_000
// Local ledger sequence numbers and the shared inbox sequence are independent.
// Reserve the upper half of safe nonnegative integer cursors for the latter.
const external = 2 ** 52
type Inbox = ReturnType<Collaboration["inbox"]>
type Link = { asker: string; origin: string; recipient: string; destination: string; summary: string }

export class SessionAddresses {
  private instance = randomUUID()
  private renewed = 0
  private stopped = new AbortController()
  private sessions = new Set<string>()

  constructor(private sql: SQL, private scope: string,
    private handle: (target: string, sender: string, origin: string, request: PeerRequest, signal: AbortSignal) => Promise<unknown>,
    private warn: (error: unknown) => void) {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS endpoints(
        session TEXT NOT NULL, instance TEXT NOT NULL, scope TEXT NOT NULL, expires INTEGER NOT NULL,
        PRIMARY KEY(session,instance)
      );
      CREATE TABLE IF NOT EXISTS requests(
        id TEXT PRIMARY KEY, instance TEXT NOT NULL, source TEXT NOT NULL,
        sender TEXT NOT NULL, origin TEXT NOT NULL, target TEXT NOT NULL,
        body TEXT NOT NULL, expires INTEGER NOT NULL, claimed INTEGER DEFAULT 0, response TEXT
      );
      CREATE INDEX IF NOT EXISTS pending_requests ON requests(instance,claimed);
      CREATE TABLE IF NOT EXISTS addressed_questions(
        seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, asker TEXT NOT NULL, origin TEXT NOT NULL, project TEXT NOT NULL,
        recipient TEXT NOT NULL, destination TEXT NOT NULL, answered INTEGER DEFAULT 0, summary TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS addressed_inbox ON addressed_questions(recipient,destination,seq);
    `)
  }

  observe(session: string) {
    this.stopped.signal.throwIfAborted()
    if (this.sessions.has(session) && Date.now() < this.renewed + lease / 3) return
    this.sql.prepare("INSERT OR REPLACE INTO endpoints VALUES(?,?,?,?)")
      .run(session, this.instance, this.scope, Date.now() + lease)
    this.sessions.add(session)
    this.renew()
  }

  private renew() {
    const now = Date.now()
    if (now < this.renewed + lease / 3) return
    // Another process may have pruned our rows during a machine suspend.
    if (now >= this.renewed + lease) {
      for (const session of this.sessions) this.sql.prepare("INSERT OR REPLACE INTO endpoints VALUES(?,?,?,?)")
        .run(session, this.instance, this.scope, now + lease)
    } else this.sql.prepare("UPDATE endpoints SET expires=? WHERE instance=?").run(now + lease, this.instance)
    this.sql.prepare("DELETE FROM endpoints WHERE expires<=?").run(now)
    this.sql.prepare("DELETE FROM requests WHERE expires<=?").run(now)
    this.renewed = now
  }

  resolve(session: string, expected?: Pick<Address, "scope"> & { instance?: string }): Address {
    const rows = this.sql.prepare("SELECT session,scope,instance FROM endpoints WHERE session=? AND expires>? LIMIT 2")
      .all(session, Date.now()) as Address[]
    if (rows.length !== 1 || (expected && (rows[0].scope !== expected.scope ||
        (expected.instance && expected.instance !== rows[0].instance))))
      throw new Error("No unique active Loom destination. Use the exact Session ID after a normal turn with shared Loom state, or pair via loom_channel.")
    return rows[0]
  }

  // Only a recipient-bound inbox excerpt and return address live here.
  // The originating plugin owns every thread read and answer transaction.
  publish(question: LedgerRecord, endpoint: Address, project: string, summary: Inbox["items"][number]) {
    this.sql.prepare(`INSERT INTO addressed_questions(id,asker,origin,project,recipient,destination,summary)
      VALUES(?,?,?,?,?,?,?)`).run(question.id, question.session_id, this.scope, project, endpoint.session, endpoint.scope, JSON.stringify(summary))
  }

  answered(id: string, summary: Inbox["items"][number]) {
    this.sql.prepare("UPDATE addressed_questions SET answered=1,summary=? WHERE id=? AND origin=?")
      .run(JSON.stringify(summary), id, this.scope)
  }

  link(id: string, recipient: string, scope = this.scope) {
    return this.sql.prepare("SELECT asker,origin,recipient,destination,summary FROM addressed_questions WHERE id=? AND recipient=? AND destination=?")
      .get(id, recipient, scope) as Link | null
  }

  owned(id: string, asker: string, recipient: string, destination: string) {
    const link = this.link(id, recipient, destination)
    if (!link || link.asker !== asker || link.origin !== this.scope)
      throw new Error("Question unavailable to this Session")
    return link
  }

  inbox(local: Inbox, recipient: string, project: string, input: Record<string, unknown>): Inbox {
    if (local.next_after !== null) return local
    const after = Math.max(0, Number(input.after ?? 0) - external)
    const room = Number(input.limit ?? 20) - local.items.length
    const filter = input.question_state === "all" ? "" : input.question_state === "answered" ? " AND answered=1" : " AND answered=0"
    const rows = this.sql.prepare(`SELECT seq,summary FROM addressed_questions
      WHERE recipient=? AND destination=? AND project<>? AND seq>?${filter} ORDER BY seq LIMIT ?`)
      .all(recipient, this.scope, project, after, room + 1) as { seq: number; summary: string }[]
    const items = rows.slice(0, room).map(row => JSON.parse(row.summary))
    return { ...local, items: local.items.concat(items),
      next_after: rows.length > room ? external + (room ? rows[room - 1].seq : after) : null }
  }

  // A short-lived, single-consumer exchange, never a retry queue. The
  // recipient claims before native I/O. Every invocation gets a fresh ID,
  // including repeat answers to the same question.
  async call(sender: string, endpoint: Address, request: PeerRequest, signal: AbortSignal, timeout: number) {
    const stop = AbortSignal.any([signal, this.stopped.signal, AbortSignal.timeout(timeout)])
    stop.throwIfAborted()
    this.resolve(sender, { scope: this.scope, instance: this.instance })
    this.resolve(endpoint.session, endpoint)
    const id = randomUUID()
    this.sql.prepare("INSERT INTO requests(id,instance,source,sender,origin,target,body,expires) VALUES(?,?,?,?,?,?,?,?)")
      .run(id, endpoint.instance, this.instance, sender, this.scope, endpoint.session, JSON.stringify(request), Date.now() + timeout)
    try {
      this.scan()
      for (;;) {
        await delay(20, undefined, { signal: stop })
        const row = this.sql.prepare("SELECT response FROM requests WHERE id=?").get(id) as { response: string | null } | null
        if (!row) throw new Error(request.kind === "answer"
          ? "Answer outcome unknown. Check the original question thread before resubmitting." : "Loom request expired")
        if (!row.response) continue
        const reply = JSON.parse(row.response)
        if (reply.error) throw new Error(reply.error)
        return reply.value as unknown
      }
    } catch (error) {
      if (stop.aborted && request.kind === "answer")
        throw new Error("Answer outcome unknown. Check the original question thread before resubmitting.", { cause: error })
      throw error
    } finally {
      if (!this.stopped.signal.aborted) this.sql.prepare("DELETE FROM requests WHERE id=?").run(id)
    }
  }

  scan() {
    if (this.stopped.signal.aborted) return
    this.renew()
    // Avoid writing on an empty scan. A journal change itself wakes watchers.
    const pending = this.sql.prepare("SELECT * FROM requests WHERE instance=? AND claimed=0 AND expires>? LIMIT 32")
      .all(this.instance, Date.now()) as Request[]
    for (const request of pending) {
      if (!this.sql.prepare("UPDATE requests SET claimed=1 WHERE id=? AND claimed=0 RETURNING id").get(request.id)) continue
      void this.respond(request).catch(this.warn)
    }
  }

  private async respond(row: Request) {
    const remaining = row.expires - Date.now()
    if (remaining <= 0) return
    const signal = AbortSignal.any([this.stopped.signal, AbortSignal.timeout(remaining)])
    let response: string
    try {
      if (!this.sessions.has(row.target)) throw new Error("Unregistered destination")
      this.resolve(row.sender, { scope: row.origin, instance: row.source })
      this.resolve(row.target, { scope: this.scope, instance: this.instance })
      const value = await abortable(this.handle(row.target, row.sender, row.origin, JSON.parse(row.body), signal), signal)
      response = JSON.stringify({ value })
    } catch (error) {
      response = JSON.stringify({ error: error instanceof Error ? error.message : "Peer request failed" })
    }
    if (!signal.aborted) this.sql.prepare("UPDATE requests SET response=? WHERE id=?").run(response, row.id)
  }

  dispose() {
    this.stopped.abort()
    this.sql.prepare("DELETE FROM endpoints WHERE instance=?").run(this.instance)
    this.sql.prepare("DELETE FROM requests WHERE source=? OR instance=?").run(this.instance, this.instance)
  }
}
