import { prefix } from "./history-prefix.js"
import { historyIndexer } from "./history-indexer.js"
import { historyProgress } from "./history-read-model.js"
import { createInvestigations, type Member } from "./command-center.js"
import { Database } from "bun:sqlite"
import { randomBytes } from "node:crypto"
import { mkdirSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { candidates, currentGrant, storeIdentity } from "./older-stores.js"
import { digest, uid } from "./model.js"
import { collectNativeFacts, admitSnapshot, WHOLE_DATABASE, type NativeRecord } from "./placement-admission.js"
import type { PlacementReader } from "./placement-reader.js"
import { canonicalTime, releasableAgentIdentifier } from "./record-labels.js"
import { readHistoryEntry, readHistoryWindow, type HistoryFilter } from "./retained-journal.js"
import { assertClassification, withOwnerSnapshots } from "./semantic-reader.js"
import { createEntryHandles, releasedTitle } from "./session-catalog.js"
import { sqliteConnection } from "./sqlite-connection.js"
import type { SQL, Store } from "./store.js"

type Deps = {
  directory: string; scope: string; store: Store; signal: AbortSignal
  reader(): PlacementReader | undefined
  list(query: { limit: number; cursor?: string }): Promise<NativeRecord>
  get(id: string): Promise<NativeRecord>
}
export type Session = { id: string; origin: string; older?: ReturnType<typeof candidates>[number] }
type Page = { handle: string; source: string; through: number; before: number; filter: HistoryFilter }
type Inventory = { cursor: string; main: string; anchor: string; remaining: number; period: number }
type Body = Record<string, unknown>
const unavailable = { status: "unavailable" }, changed = { status: "changed" }
const object = (v: unknown): v is Body => !!v && typeof v === "object" && !Array.isArray(v)
const check = (condition: unknown): void => { if (!condition) throw new Error("History read unavailable") }

// Bounded tables hold no titles, record data or raw database paths. Individual
// entries use the journal's stateless codec, so long walks don't retain facts.
function tokens<T>(limit: number) {
  const held = new Map<string, T>()
  return {
    issue(value: T) {
      if (held.size >= limit) held.delete(held.keys().next().value!)
      const token = randomBytes(32).toString("hex")
      held.set(token, value)
      return token
    },
    get(key: unknown) {
      if (typeof key !== "string") return
      const value = held.get(key)
      if (value) { held.delete(key); held.set(key, value) }
      return value
    },
    clear() { held.clear() },
  }
}

function snapshot(reader: PlacementReader | undefined, records: NativeRecord[]) {
  const native = collectNativeFacts(records)
  if (!native.ok || native.facts.size !== records.length) throw new Error("Incomplete inventory")
  const read = reader?.read([...native.facts.keys()])
  if (!read?.available || !read.evidence.files?.main) throw new Error("No host binding")
  const admission = admitSnapshot(read.rows, native.facts, WHOLE_DATABASE)
  if (!admission.ok) throw new Error("Contradictory placement")
  return { main: read.evidence.files.main, sessions: records.flatMap(record => {
    const id = uid(record.id, "session_id"), facts = native.facts.get(id)!
    const created = object(record.time) ? record.time.created : undefined
    if (typeof created !== "number" || !Number.isSafeInteger(created) || created < 0) throw new Error("Missing creation time")
    const { projectID, directory } = facts
    if (!admission.admitted.has(id)) return []
    const origin = digest({ database: read.evidence.files!.main, projectID, directory, id, created })
    return [{ record, id, directory, created, origin }]
  }) }
}

function filters(body: Body): HistoryFilter {
  const { kind, agent, tool, until, revision } = body
  check(kind === undefined || (typeof kind === "string" && /^[a-z-]{1,32}$/.test(kind)))
  check(tool === undefined || (typeof tool === "string" && tool.length > 0 && tool.length <= 200))
  check(agent === undefined || releasableAgentIdentifier(agent))
  check(until === undefined || canonicalTime(until))
  check(revision === undefined || (typeof revision === "number" && Number.isSafeInteger(revision) && revision > 0))
  check(Object.keys(body).every(k => ["handle", "kind", "agent", "tool", "until", "revision"].includes(k)))
  return { kind, agent, tool, until, revision } as HistoryFilter
}

/** The registry is a locator only. It holds opaque origin, project scope and
 * Store identity. No search through other Stores and no implicit migration. */
export function createCrossProjectHistory(deps: Deps) {
  const handles = tokens<Session>(32768), cursors = tokens<Inventory>(4096), positions = tokens<Page>(8192)
  const entries = createEntryHandles(deps.signal)
  const registry = (origin: string) => join(deps.directory, "history-v1", origin)
  const location = deps.scope + "." + deps.store.reviews.storeID
  const cache = new Map<string, ReturnType<typeof sqliteConnection>>()
  deps.signal.addEventListener("abort", () => {
    handles.clear(); cursors.clear(); positions.clear()
    for (const db of cache.values()) db.retire()
    cache.clear()
  }, { once: true })

  const enqueue=historyIndexer(deps.signal)
  const published = new Set<string>()
  function withOrigin<T>(native: NativeRecord, write: () => T): T {
    let session: Session | undefined
    try {
      if (!deps.signal.aborted) session = snapshot(deps.reader(), [native]).sessions[0]
    } catch { session = undefined }
    if (!session) return write()
    const { id, origin } = session
    const value = deps.store.withLedgerOrigin(id, origin, write)
    // An attempted or rolled-back write must never manufacture a second location.
    // A failed publication can be retried after the next event.
    try {
      if (!published.has(origin) && deps.store.hasCommittedOrigin(origin)) {
        mkdirSync(join(registry(origin), location), { recursive: true, mode: 0o700 })
        if (published.size >= 1024) published.clear()
        published.add(origin)
      }
      if(published.has(origin)){
        const scope=deps.scope,storeID=deps.store.reviews.storeID
        const path=join(deps.directory,"actions-v1",scope,"ledger.sqlite")
        enqueue({scope,storeID,path,source:digest({scope,storeID,file:storeIdentity(path)})})
      }
    } catch { /* The ledger write has committed independently. */ }
    return value
  }

  async function all(body: Body) {
    let exact: NativeRecord | undefined
    if (body.session !== undefined) {
      if (typeof body.session !== "string" || !/^ses_[A-Za-z0-9_-]{1,116}$/.test(body.session) || Object.keys(body).length !== 1) return unavailable
      exact = await deps.get(body.session)
      if (exact.id !== body.session) return unavailable
    }
    const after = cursors.get(body.continuation)
    check(exact || (Object.keys(body).every(k => k === "continuation") && (after || body.continuation === undefined)))
    const { main, sessions, cursor } = await inventory(after?.cursor, exact)
    if (after?.main && main && after.main !== main) return changed
    let next: string | null = null
    if (cursor != null) {
      // Detect provider cursor loops in constant space, including multi-page cycles.
      if (typeof cursor !== "string" || !cursor || cursor.length > 8192 || cursor === after?.cursor || cursor === after?.anchor) return unavailable
      const reset = !after || after.remaining === 1
      const period = reset ? (after?.period ?? 1) * 2 : after.period
      next = cursors.issue({ main: main || after?.main || "", cursor, anchor: reset ? cursor : after.anchor, period, remaining: reset ? period : after.remaining - 1 })
    }
    return { status: "page", next, sessions: sessions.map(issue) }
  }

  async function inventory(after?: string, exact?: NativeRecord) {
    const answer: NativeRecord = exact ? { data: [exact], cursor: {} } : await deps.list(after ? { cursor: after, limit: 50 } : { limit: 50 })
    deps.signal.throwIfAborted()
    if (!Array.isArray(answer.data) || answer.data.length > 50 || !answer.data.every(object) || !object(answer.cursor))
      throw new Error("Invalid inventory")
    const { main, sessions } = answer.data.length ? snapshot(deps.reader(), answer.data) : { main: "", sessions: [] }
    const cursor = answer.cursor.next ?? null
    if (cursor !== null && (typeof cursor !== "string" || !cursor || cursor.length > 8192)) throw new Error("Invalid cursor")
    return { main, cursor, sessions: sessions.map(({ record, id, origin, created, directory }): Member => ({
      id, origin, created, title: releasedTitle(record), directory: releasedTitle({ title: directory }),
      parent: typeof record.parentID === "string" ? record.parentID : null,
      archived: object(record.time) && record.time.archived != null,
    })) }
  }

  function issue({ id, origin, older, title, directory, parent, archived, created }: Member) {
    return { handle: handles.issue({ id, origin, older }), title, directory, child: parent !== null, archived, created }
  }

  function withSource(session: Session, read: (db: SQL, source: string) => object, status=false) {
    let locations: string[]
    if (session.older) {
      if (!currentGrant(deps.directory, session.older)) return unavailable
      locations = [session.older.scope + "." + session.older.storeID]
    } else {
      try { locations = readdirSync(registry(session.origin)) }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return { status: "unmatched" }
        throw error
      }
    }
    if (locations.length !== 1 || !/^[a-f0-9]{64}\.[a-f0-9-]{36}$/.test(locations[0]!)) return { status: "history-unavailable" }
    const [scope, storeID] = locations[0]!.split(".")
    const path = join(deps.directory, "actions-v1", scope!, "ledger.sqlite")
    const source = digest({ scope, storeID, file: storeIdentity(path) })
    if (session.older && session.older.source !== source) return changed
    let db = cache.get(source)
    if (!db) {
      db = sqliteConnection(new Database(path, { readonly: true, create: false }))
      if (cache.size >= 8) {
        const oldest = cache.keys().next().value!
        cache.get(oldest)!.retire()
        cache.delete(oldest)
      }
      cache.set(source, db)
    }
    try {
      const connection = db
      const result = withOwnerSnapshots([connection], () => {
        const found = connection.prepare("SELECT store_id FROM review_store_identity WHERE singleton=1").get() as { store_id: string } | undefined
        check(found?.store_id === storeID)
        assertClassification(connection,!session.older)
        if(!session.older){
          const progress=historyProgress(connection)
          const available=progress.state==="ready" || enqueue({scope:scope!,storeID:storeID!,path,source})
          if(status)return {status:"page",index:{state:available?progress.state:"unavailable",
            percent:progress.target?Math.floor(100*Math.min(progress.through,prefix(connection)?.through??0)/progress.target):100}}
        }
        return read(connection, source)
      })
      check(source === digest({ scope, storeID, file: storeIdentity(path) }))
      return result
    } catch (error) {
      cache.delete(source)
      db.retire()
      throw error
    }
  }

  async function history(body: Body, path: string) {
    const detail = path === "/catalog/history/entry", lookup = path === "/catalog/older"
    const handle = body.handle, session = handles.get(handle)
    if (!session || typeof handle !== "string") return unavailable
    const page = positions.get(body.continuation)
    if (body.continuation !== undefined && (page?.handle !== handle || Object.keys(body).length !== 2)) return unavailable
    if (detail && (typeof body.entry !== "string" || Object.keys(body).length !== 2)) return unavailable
    const index=path==="/catalog/index"
    if(index&&(session.older||Object.keys(body).length!==1))return unavailable
    const filter = detail || lookup || index ? {} : page?.filter ?? filters(body)
    const native = await deps.get(session.id)
    deps.signal.throwIfAborted()
    if (native.id !== session.id || snapshot(deps.reader(), [native]).sessions[0]?.origin !== session.origin) return changed
    if(index)return withSource(session,()=>unavailable,true)
    if (lookup) {
      if (session.older || typeof body.grant !== "string" || !/^[a-f0-9]{64}$/.test(body.grant) || Object.keys(body).length !== 2) return unavailable
      const stores = candidates(deps.directory, body.grant, session.id).map(older => ({
        label: "Store " + older.source.slice(0, 10), handle: handles.issue({ ...session, older }),
      }))
      return { status: "page", stores }
    }
    const origin = session.older ? null : session.origin
    return withSource(session, (db, source) => {
      const context = handle + source
      if (detail) {
        const pin = entries.open(body.entry as string, context)
        if (!pin) return unavailable
        return { status: "ok", entry: readHistoryEntry(db, session.id, pin.seq, pin.sha256, origin) }
      }
      const latest = session.older ? { seq: session.older.through } : db.prepare("SELECT MAX(seq) AS seq FROM ledger_origin WHERE origin=?").get(session.origin) as { seq: number | null }
      if (page && (page.source !== source || !latest.seq || latest.seq < page.through)) return changed
      if (!latest.seq) return { status: "unmatched" }
      const through = page?.through ?? latest.seq
      const { facts, before } = readHistoryWindow(db, session.id, through, page?.before, filter, origin)
      return { status: "page", facts: facts.map(({ record_id, seq, sha256, kind, recorded_at, agent, fields }) => {
        const entry = entries.seal({ record_id, seq, sha256, session: context })
        check(entry)
        return { kind, recorded_at, agent, fields, entry }
      }), next: before === null ? null : positions.issue({ handle, source, through, filter, before }) }
    })
  }

  const investigations = createInvestigations({
    ...deps, inventory, resolve: handles.get, issue, seal: entries.seal,
    async current(id) {
      const native = await deps.get(id)
      if (native.id !== id) return
      return (await inventory(undefined, native)).sessions[0]
    },
    location(session) {
      try {
        const names=readdirSync(registry(session.origin))
        if(names.length===1)return names[0]
      } catch { /* The individual owner handles missing locations. */ }
    },
    read<T>(session: Session, fn: (db: SQL, source: string) => T) {
      const result = withSource(session, (db, source) => ({ value: fn(db, source) }))
      return "value" in result ? result.value as T : undefined
    },
  })
  return { withOrigin, async request(path: string, body: Body) {
    try {
      deps.signal.throwIfAborted()
      const result = path === "/catalog/all" ? await all(body)
        : ["/catalog/index", "/catalog/older", "/catalog/history", "/catalog/history/entry"].includes(path) ? await history(body, path)
        : await investigations(path, body)
      return deps.signal.aborted ? unavailable : result
    } catch { return unavailable }
  } }
}
