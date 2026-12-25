import { randomBytes } from "node:crypto"
import type { Session } from "./cross-project-history.js"
import type { DispatchRow } from "./dispatch-history.js"
import { countIndexedMembers, FamilyStatistics, scanFamilyWindow, StoreDispatches, type Pin } from "./family-activity.js"
import { listInitiatives, readInitiative, type Initiative, type InitiativeFilter } from "./initiative-ledger.js"
import { currentGrant, indexedCandidates } from "./older-stores.js"
import type { DispatchReader } from "./dispatch-activity.js"
import type { EntryContent } from "./session-catalog.js"
import type { SQL } from "./store.js"

export type Member = Session & {
  title: string | null; directory: string | null; created: number; parent: string | null; archived: boolean
}
type Deps = {
  directory: string; signal: AbortSignal
  reader(): DispatchReader | undefined
  inventory(after?: string): Promise<{ main: string; sessions: Member[]; cursor: string | null }>
  current(id: string): Promise<Member | undefined>
  resolve(handle: unknown): Session | undefined
  issue(member: Member): { handle: string; [k: string]: unknown }
  seal(content: EntryContent): string | undefined
  location(session:Session):string|undefined
  read<T>(session: Session, fn: (db: SQL, source: string) => T): T | undefined
}
type Body = Record<string, unknown>
type Source = { key: string; owner: Member; through: number }
type Work = Source & { initiative: Initiative }
type Call = DispatchRow & { pin: Pin; source: string }
type Position = { action: string; filter: InitiativeFilter; before: number }
type Progress = { phase: string; sessions: number; records: number; attempts?: number }
const key = () => randomBytes(32).toString("hex")
const unavailable = { status: "unavailable" }, changed = { status: "changed" }
function requireRead(ok: unknown): asserts ok {
  if (!ok) throw new Error("Invalid or expired report")
}
const counts = () => ({ total: 0, confirmed: 0, new: 0, resume: 0, succeeded: 0, unsuccessful: 0,
  aborted: 0, running: 0, unknown: 0, timed: 0 })
function increment(t: ReturnType<typeof counts>, row: Call) {
  t.total++
  if (row.confirmed) t.confirmed++
  if (row.confirmed && row.mode !== "unknown") t[row.mode]++
  t[row.outcome]++
  if (row.elapsed_ms !== null) t.timed++
}
function ranked<T>(map: Map<string, T>, weight: (row: T) => number) {
  return Array.from(map, ([name, data]) => ({ name, ...data })).sort((a, b) => weight(b) - weight(a) || a.name.localeCompare(b.name))
}

class Report {
  readonly members = new Map<string, Member>()
  readonly links = new Map<string, string>()
  readonly records = new Map<string, number>()
  readonly calls: Call[] = []
  readonly work = new Map<string, Work>()
  readonly positions = new Map<string, Position>()
  readonly stats = new FamilyStatistics()
  summary?: object
  building?: AsyncGenerator<Progress, object>
  busy = false
  touched = Date.now()
  constructor(readonly token: string, readonly handle: string, readonly subject: Session) {}

  finish() {
    const { agents, skills, tools, totals, first, last } = this.stats
    const dispatch = counts(), recipients = new Map<string, ReturnType<typeof counts>>(), children = new Set<string>()
    this.calls.sort((a, b) => b.started_at.localeCompare(a.started_at) || b.seq - a.seq)
    for (const row of this.calls) {
      increment(dispatch, row)
      if (row.confirmed && row.child) children.add(row.child)
      const name = row.agent ?? "Unknown agent"
      if (!recipients.has(name)) recipients.set(name, counts())
      increment(recipients.get(name)!, row)
    }
    return {
      status: "page", report: this.token, older: !!this.subject.older, first, last,
      coverage: { total: this.members.size, counted: this.records.size },
      totals, agents: ranked(agents, v => v.records), tools: ranked(tools, v => v.started + v.finished),
      skills: ranked(skills, v => v.skills + v.qaLoads + v.assessmentLoads),
      dispatch: { ...dispatch, distinctChildren: children.size }, recipients: ranked(recipients, v => v.total),
      initiatives: Array.from(this.work, ([action, { initiative: { title, revisions } }]) => ({ action, title, revisions })),
    }
  }
}

// One click builds one fixed, in-memory report. Keep only the selected subtree
// and projected counts/calls after discovery. No SQLite transaction spans a yield.
export function createInvestigations(deps: Deps) {
  const reports = new Map<string, Report>()
  deps.signal.addEventListener("abort", () => reports.clear(), { once: true })

  function olderMember(subject: Session, member: Member) {
    if (!subject.older) return member
    const older = indexedCandidates(deps.directory, subject.older.generation, member.id).find(c => c.source === subject.older!.source)
    if (older) return { ...member, older }
  }
  function atSource<T>(source: Source, fn: (db: SQL) => T) {
    const result = deps.read(source.owner, (db, id) => {
      requireRead(id === source.key)
      return fn(db)
    })
    requireRead(result !== undefined)
    return result
  }

  async function* build(r: Report): AsyncGenerator<Progress, object> {
    const { subject, members, stats } = r
    let main = "", deadline = performance.now() + 100
    const progress = (phase: string, sessions: number) => ({ phase, sessions, records: stats.totals.records });
    {
      const seen = new Set<string>(), inventory = new Map<string, Member>(), children = new Map<string, Member[]>()
      let after: string | null = null
      do {
        const page = await deps.inventory(after ?? undefined)
        if (page.main) { requireRead(!main || page.main === main); main = page.main }
        for (const m of page.sessions) {
          const prior = inventory.get(m.id)
          if (prior) { requireRead(prior.origin === m.origin && prior.parent === m.parent); continue }
          inventory.set(m.id, m)
          if (m.parent) {
            if (!children.has(m.parent)) children.set(m.parent, [])
            children.get(m.parent)!.push(m)
          }
        }
        after = page.cursor
        if (after) { requireRead(!seen.has(after)); seen.add(after) }
        if (performance.now() >= deadline) { yield progress("sessions", inventory.size); deadline = performance.now() + 100 }
      } while (after)
      const root = inventory.get(subject.id)
      requireRead(root && root.origin === subject.origin)
      members.set(root.id, root)
      // Map iteration includes members appended during the walk.
      for (const member of members.values()) {
        for (const child of children.get(member.id) ?? []) {
          requireRead(!members.has(child.id))
          members.set(child.id, child)
        }
      }
    }
    const stores = new Map<string, Source & { dispatches: StoreDispatches; family: Member[] }>()
    let scanned = 0
    const counted=new Set<string>()
    if(!subject.older){
      const all=[...members.values()]
      for(let i=0;i<all.length;i+=512){
        const groups=new Map<string,Member[]>()
        for(const member of all.slice(i,i+512)){
          const location=deps.location(member)
          if(!location)continue
          if(!groups.has(location))groups.set(location,[])
          groups.get(location)!.push(member)
        }
        for(const [location,group] of groups){
          const owner=group[0]!
          deps.read(owner,(db,id)=>{
            requireRead(deps.location(owner)===location)
            const through=stores.get(id)?.through??(db.prepare("SELECT coalesce(max(seq),0) n FROM ledger").get() as {n:number}).n
            const done=countIndexedMembers(db,group,through,stats,r.records)
            if(done.length){
              if(!stores.has(id))stores.set(id,{key:id,owner,through,dispatches:new StoreDispatches(),family:[]})
              for(const m of done)counted.add(m.id)
              stores.get(id)!.family.push(...group.filter(m=>counted.has(m.id)))
            }
          })
          if(performance.now()>=deadline){yield progress("records",counted.size);deadline=performance.now()+100}
        }
      }
    }
    scanned=counted.size
    for (const native of members.values()) {
      if(counted.has(native.id))continue
      const m = olderMember(subject, native)
      if (m) {
        members.set(m.id, m)
        const initial = stats.totals.records
        let after: number | null = 0, pinned: string | undefined
        while (after !== null) {
          deps.signal.throwIfAborted()
          const from: number = after
          const result: number | null | undefined = deps.read(m, (db, id) => {
            pinned ??= id
            requireRead(pinned === id)
            if (!stores.has(id)) {
              const { seq } = db.prepare("SELECT COALESCE(MAX(seq),0) AS seq FROM ledger").get() as { seq: number }
              stores.set(id, { key: id, owner: m, through: seq, dispatches: new StoreDispatches(), family: [] })
            }
            const store = stores.get(id)!
            if (!from) store.family.push(m)
            const through = Math.min(store.through, m.older?.through ?? Infinity)
            const until=Math.min(deadline, performance.now()+35)
            let cursor:number|null=from
            do {
              cursor=scanFamilyWindow(db,m.id,m.older?null:m.origin,through,cursor,stats,store.dispatches)
            } while(cursor!==null && cursor<0 && performance.now()<until)
            return cursor
          })
          if (result === undefined) { requireRead(!from); break }
          after = result
          if (performance.now() >= deadline) { yield progress("records", scanned); deadline = performance.now() + 100 }
        }
        if (stats.totals.records > initial) r.records.set(m.id, stats.totals.records - initial)
      }
      scanned++
      if (performance.now() >= deadline) { yield progress("records", scanned); deadline = performance.now() + 100 }
    }
    for (const { dispatches, family, ...source } of stores.values()) {
      const group = family.map(m => ({ id: m.id, through: m.older?.through, origin: m.older ? null : m.origin }))
      const initiatives = atSource(source, db => listInitiatives(db, group, source.through, !!subject.older))
      for (const initiative of initiatives) r.work.set(key(), { ...source, initiative })
      const batches = dispatches.history.batches(deps.reader(), members, main, deps.signal)
      let step = batches.next()
      while (!step.done) {
        if (performance.now() >= deadline) {
          yield { ...progress("dispatches", scanned), attempts: r.calls.length + step.value }
          deadline = performance.now() + 100
        }
        step = batches.next()
      }
      for (const row of step.value) {
        const pin = dispatches.pins.get(row.seq)
        requireRead(pin && members.has(row.session))
        r.calls.push({ ...row, source: source.key, pin })
      }
      if (performance.now() >= deadline) { yield progress("dispatches", scanned); deadline = performance.now() + 100 }
    }
    return r.finish()
  }

  // A 50k-row ledger must not allocate 50k session handles. Refresh the
  // contributor's metadata on each admission but reuse its live locator.
  function link(r: Report, member: Member) {
    const k = member.origin + (member.older?.source ?? "")
    const handle = r.links.get(k)
    if (handle && deps.resolve(handle)) {
      const { title, directory, parent, archived, created } = member
      return { handle, title, directory, child: parent !== null, archived, created }
    }
    const session = deps.issue(member)
    r.links.set(k, session.handle)
    return session
  }
  function evidence(r: Report, member: Member, source: string, seq: number, pin: Pin) {
    const session = link(r, member)
    const entry = deps.seal({ record_id: pin.record_id, sha256: pin.sha256, seq, session: session.handle + source })
    requireRead(entry)
    return { session, entry }
  }
  async function ledger(r: Report, body: Body) {
    const action = body.action
    requireRead(typeof action === "string")
    const work = r.work.get(action)
    requireRead(work)
    const position = typeof body.continuation === "string" ? r.positions.get(body.continuation) : undefined
    if (body.continuation !== undefined) requireRead(position?.action === action &&
      (body.revision === undefined || position.filter.revision === body.revision) &&
      (body.node === undefined || position.filter.node === body.node))
    const filter = position?.filter ?? { revision: body.revision, node: body.node }
    requireRead(filter.revision == null || typeof filter.revision === "number" && work.initiative.revisions.includes(filter.revision))
    requireRead(filter.node === undefined || (typeof filter.node === "string" && filter.revision != null))
    const { facts, nodes, before } = atSource(work, db => readInitiative(db, work.initiative.action, work.through,
      filter as InitiativeFilter, position?.before, !!r.subject.older))
    // Initiative contributors can be outside the selected session family.
    // Re-admit each from its own native placement and Store, never by title.
    const sources = new Map<string, Member>()
    for (const id of new Set(facts.map(f => f.session_id))) {
      try {
        const native = await deps.current(id)
        const member = native && olderMember(r.subject, native)
        if (member && deps.read(member, (_, source) => source === work.key)) sources.set(id, member)
      } catch { deps.signal.throwIfAborted() }
    }
    const rows = facts.flatMap(({ session_id, origin, seq, record_id, sha256, kind, recorded_at, agent, fields, revision, node }) => {
      const member = sources.get(session_id)
      if (!member || (member.older ? origin !== null || member.older.through < seq : origin !== member.origin)) return []
      return [{ kind, recorded_at, agent, fields, revision, node, ...evidence(r, member, work.key, seq, { record_id, sha256 }) }]
    })
    const next = before === null ? null : key()
    if (next && before !== null) {
      if (r.positions.size >= 2048) r.positions.delete(r.positions.keys().next().value!)
      r.positions.set(next, { action, filter: filter as InitiativeFilter, before })
    }
    return { status: "page", facts: rows, nodes, next, withheld: facts.length - rows.length }
  }
  function related(r: Report, m: Member) {
    if (!m.older) return link(r, m)
    return { ...link(r, m), label: "Store " + m.older.source.slice(0, 10),
      verified: link(r, { ...m, older: undefined }) }
  }
  function page(r: Report, path: string, body: Body) {
    const offset = body.offset ?? 0
    requireRead(typeof offset === "number" && Number.isSafeInteger(offset) && offset >= 0)
    const end = offset + 50
    if (path === "/catalog/members") {
      const members = Array.from(r.members.values()).slice(offset, end)
      return { status: "page", total: r.members.size, members: members.map(m => ({
        ...related(r, m), records: r.records.get(m.id) ?? null, older: !!m.older,
      })) }
    }
    requireRead(path === "/catalog/dispatches")
    const until = body.until
    requireRead(until === undefined || typeof until === "string" && /^\d{4}-\d{2}-\d{2}$/.test(until))
    const rows = r.calls.filter(c => (body.agent === undefined || (c.agent ?? "Unknown agent") === body.agent) &&
      (body.mode === undefined || (c.confirmed ? c.mode : "unconfirmed") === body.mode) && (body.outcome === undefined || c.outcome === body.outcome) && (!until || c.started_at.slice(0, 10) <= until))
    return { status: "page", total: rows.length, rows: rows.slice(offset, end).map(call => {
      const { pin, source, seq, session, child, ...fields } = call
      const target = child && r.members.get(child)
      return { ...fields, ...evidence(r, r.members.get(session)!, source, seq, pin),
        child: target && target.parent === session ? related(r, target) : null }
    }) }
  }

  return async function request(path: string, body: Body) {
    const handle = body.handle, subject = deps.resolve(handle)
    if (!subject || typeof handle !== "string" || subject.older && !currentGrant(deps.directory, subject.older)) return unavailable
    const now = Date.now()
    for (const [id, r] of reports) if (!r.busy && r.touched + 30 * 60_000 < now) reports.delete(id)
    let r = typeof body.report === "string" ? reports.get(body.report) : undefined
    if (path === "/catalog/family" && body.report === undefined) {
      if (reports.size >= 6) reports.delete(reports.keys().next().value!)
      r = new Report(key(), handle, subject)
      r.building = build(r)
    }
    if (!r || r.handle !== handle || r.busy) return unavailable
    reports.delete(r.token)
    reports.set(r.token, r)
    r.touched = now
    if (path === "/catalog/family" && r.building) {
      r.busy = true
      try {
        const result = await r.building.next()
        if (!result.done) return { status: "reading", report: r.token, ...result.value }
        r.building = undefined
        r.summary = result.value
      } catch (error) { reports.delete(r.token); throw error }
      finally { r.busy = false }
    }
    if (!r.summary || (await deps.current(subject.id))?.origin !== subject.origin) return changed
    if (subject.older && !currentGrant(deps.directory, subject.older)) return unavailable
    if (path === "/catalog/family") return r.summary
    if (path === "/catalog/ledger") return ledger(r, body)
    return page(r, path, body)
  }
}
