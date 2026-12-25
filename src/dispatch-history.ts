import { digest, type LedgerRecord } from "./model.js"
import type { SQL } from "./store.js"
import { agentLabel, canonicalTime, releasableAgentIdentifier } from "./record-labels.js"
import { readRequestedSubagent, type RequestedSubagentRead } from "./timeline-subagent-request.js"
import type { AdmittedFamily, DispatchCall, DispatchEvidence, DispatchReader } from "./dispatch-activity.js"

export type DispatchRow = {
  seq: number; session: string; child: string | null; caller: string; agent: string | null
  mode: "new" | "resume" | "unknown"
  outcome: "succeeded" | "unsuccessful" | "aborted" | "running" | "unknown"
  started_at: string; finished_at: string | null; elapsed_ms: number | null
  call_ms: number | null; call_status: "completed" | "error" | null; confirmed: boolean; reason: string | null
}
type Start = {
  row: DispatchRow; id: string; actor: string; signature: string
  tool: string; message: string; call: string; duplicated?: boolean
  finish?: { at: number; status: "completed" | "error"; cancelled: boolean; child?: string; result?: string }
}
const text = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 512 && !v.includes("\0")
const signature = (data: LedgerRecord["data"]) => {
  const fields = [data.correlation_key, data.observer_epoch, data.input_digest, data.message_id, data.call_id, data.tool]
  return fields.every(text) ? JSON.stringify(fields) : ""
}

/** One instance per Store. Only authorized rows supplied by the family scan
 * participate in pairing. No query by guessed call, title or record proximity. */
export class DispatchHistory {
  private starts: Start[] = []
  private keys = new Map<string, Start | null>()

  private requested(db: SQL, seq: number, record: LedgerRecord, requested?: RequestedSubagentRead) {
    const data = record.data
    if (data.tool === "subagent") {
      const request = requested ?? readRequestedSubagent(db, { session: record.session_id, boundary: seq, startSeq: seq, startId: record.id })
      if (request.status === "value") return request.requested_subagent
      if (request.status !== "absent") return null
    }
    // Older captures can carry the requested name in the observation itself.
    const names = [data.dispatch_agent, data.requested_subagent, data.subagent_type, data.to_agent].filter(value => value !== undefined)
    return names.every(value => value === names[0]) && releasableAgentIdentifier(names[0]) ? names[0] : null
  }

  add(db: SQL, session: string, seq: number, record: LedgerRecord, requested?: RequestedSubagentRead) {
    const { data, created_at, agent, id } = record
    const { tool, message_id: message, call_id: call } = data
    if (!Number.isSafeInteger(seq) || seq < 1 || session !== record.session_id || record.kind !== "observation" || !canonicalTime(created_at)
      || (tool !== "subagent" && tool !== "loom.dispatch" && tool !== "loom_dispatch")) return
    const key = text(message) && text(call) ? JSON.stringify([session, tool, message, call]) : null
    const prior = key && this.keys.get(key)
    if (data.phase === "started") {
      const row: DispatchRow = {
        seq, session, child: null, caller: agentLabel(agent), agent: this.requested(db, seq, record, requested),
        mode: data.dispatch_mode === "new" || data.dispatch_mode === "resume" ? data.dispatch_mode : "unknown",
        outcome: "unknown", started_at: created_at, finished_at: null, elapsed_ms: null, call_ms: null,
        call_status: null, confirmed: false, reason: "unpaired call",
      }
      const start: Start = { row, id, actor: agent, tool, message: text(message) ? message : "", call: text(call) ? call : "",
        signature: data.capture_gap === true ? "" : signature(data) }
      this.starts.push(start)
      if (!key) return
      if (this.keys.has(key)) {
        if (prior) prior.duplicated = true
        start.duplicated = true
      }
      this.keys.set(key, start)
    } else if (data.phase === "finished" && key) {
      if (!prior) { this.keys.set(key, null); return }
      if (prior.finish || prior.duplicated) { prior.duplicated = true; return }
      if (seq <= prior.row.seq || prior.id !== data.start_id || data.attribution !== "captured-at-start" || agent !== prior.actor
        || !prior.signature || prior.signature !== signature(data) || (data.status !== "completed" && data.status !== "error")) {
        prior.duplicated = true
        return
      }
      prior.finish = { at: Date.parse(created_at), status: data.status, cancelled: tool === "loom.dispatch" && data.dispatch_cancelled === true,
        child: text(data.dispatch_child_digest) ? data.dispatch_child_digest : undefined,
        result: text(data.result_digest) ? data.result_digest : undefined }
    }
  }

  // Return rows only when all batches have checked for duplicate deliveries.
  *batches(reader?: DispatchReader, family?: AdmittedFamily, main?: string, signal?: AbortSignal) {
    const recipients = new Map<string, DispatchRow | null>()
    let children: Map<string, string> | undefined
    const rows: DispatchRow[] = []
    for (let i = 0; i < this.starts.length; i += 128) {
      signal?.throwIfAborted()
      const batch: { call: DispatchCall; row: DispatchRow; result?: string }[] = []
      for (const start of this.starts.slice(i, i + 128)) {
        const row = { ...start.row }, finish = start.finish
        rows.push(row)
        if (start.duplicated) { row.reason = "ambiguous call"; continue }
        if (!finish) continue
        const began = Date.parse(row.started_at)
        row.call_status = finish.status
        if (finish.at >= began) row.call_ms = finish.at - began
        if (finish.status === "error") {
          row.outcome = finish.cancelled ? "aborted" : "unsuccessful"
          row.reason = finish.cancelled ? "call cancelled" : "call error"
        } else row.reason = "child outcome unavailable"
        if (!family || !reader?.readDispatches || !main || row.call_ms === null) continue
        const member = family.get(row.session)
        if (!member) continue
        const call: DispatchCall = { session: row.session, created: member.created, message: start.message, call: start.call,
          status: finish.status, start: began, end: finish.at, agent: row.agent }
        if (start.tool !== "subagent") {
          if (!finish.child || !finish.result || row.mode === "unknown" || finish.status !== "completed") continue
          children ??= new Map(Array.from(family.keys(), id => [digest(id), id]))
          const child = children.get(finish.child)
          if (!child) continue
          call.owned = { child, mode: row.mode }
        }
        batch.push({ row, call, result: finish.result })
      }
      if (batch.length && reader?.readDispatches && family && main) {
        let evidence: (DispatchEvidence | null)[] | undefined
        try { evidence = reader.readDispatches(batch.map(entry => entry.call), family, main) } catch { /* Optional host evidence. */ }
        if (evidence?.length === batch.length) for (const [position, event] of evidence.entries()) {
          if (!event) continue
          const { row, call, result } = batch[position]!
          row.agent = event.agent
          row.mode = event.mode
          const { child, delivery, outcome, terminal } = event
          if (!child || !delivery || family.get(child)?.parent !== row.session || call.status !== "completed") continue
          if (call.owned && digest({ child, message: delivery }) !== result) continue
          const key = JSON.stringify([child, delivery])
          if (recipients.has(key)) {
            const prior = recipients.get(key)
            if (prior) Object.assign(prior, { child: null, outcome: "unknown", elapsed_ms: null, finished_at: null, confirmed: false, reason: "ambiguous delivery" })
            row.reason = "ambiguous delivery"
            recipients.set(key, null)
            continue
          }
          recipients.set(key, row)
          row.confirmed = true
          row.child = child
          if (!outcome) continue
          row.outcome = outcome
          row.reason = outcome === "aborted" ? "interrupted" : outcome === "unsuccessful" ? "child failed" : null
          if (terminal !== undefined && terminal >= call.start) {
            row.finished_at = new Date(terminal).toISOString()
            row.elapsed_ms = terminal - call.start
          }
        }
      }
      yield rows.length
    }
    return rows
  }

  rows(reader?: DispatchReader, family?: AdmittedFamily, main?: string): DispatchRow[] {
    const pages = this.batches(reader, family, main)
    for (;;) {
      const next = pages.next()
      if (next.done) return next.value
    }
  }
}
