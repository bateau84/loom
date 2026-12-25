import { createHash } from "node:crypto"
import type { LedgerRecord } from "./model.js"
import type { Store } from "./store.js"

// Project only the visible text of a completed native skill call. Do not
// substitute registry text, result.output, or a successful outer execute.
export function skillReturnText(content: unknown): { text: string } | { gap: string } {
  const maxBytes = 128 * 1024
  if (typeof content === "string") {
    if (Buffer.byteLength(content) > maxBytes) return { gap: "content-too-large" }
    return content.trim() ? { text: content } : { gap: "empty-content" }
  }
  if (!Array.isArray(content)) return { gap: "unsupported-content" }
  if (content.length > 128) return { gap: "too-many-blocks" }
  const parts: string[] = []
  let bytes = 0
  for (const block of content) {
    if (!block || block.type !== "text" || typeof block.text !== "string") return { gap: "unsupported-content" }
    bytes += Buffer.byteLength(block.text) + (parts.length ? 1 : 0)
    if (bytes > maxBytes) return { gap: "content-too-large" }
    parts.push(block.text)
  }
  const text = parts.join("\n")
  return text.trim() ? { text } : { gap: "empty-content" }
}

type Part = {
  type?: string; id?: string; name?: string; namespace?: string; providerExecuted?: boolean
  input?: { id?: unknown }; result?: { type?: string; value?: unknown }
}
type Candidate = { receipt: LedgerRecord; called?: boolean; result?: Part["result"] }

// These are hints for one subsequent context sample, never a source of
// pairing authority. Eviction, reload or a missed sample leaves "unknown".
export class SkillContexts {
  private pending = new Set<LedgerRecord>()
  note(receipt: LedgerRecord) {
    if (this.pending.size >= 128) this.pending.delete(this.pending.values().next().value!)
    this.pending.add(receipt)
  }
  take(session: string) {
    const receipts: LedgerRecord[] = []
    for (const r of this.pending) if (r.session_id === session) {
      this.pending.delete(r)
      receipts.push(r)
    }
    return receipts
  }
  compare(store: Store, receipts: LedgerRecord[], agent: string, messages: unknown) {
    if (!receipts.length || !Array.isArray(messages)) return
    const byCall = new Map<string, Candidate | null>()
    for (const receipt of receipts) {
      const id = receipt.data.call_id
      if (typeof id === "string" && id) byCall.set(id, byCall.has(id) || receipt.agent !== agent ? null : { receipt })
    }

    // A result carries only its call ID. Require a unique preceding assistant
    // call with the original message and skill, even across a long history.
    let remaining = 32768
    for (const message of messages) {
      if (--remaining < 0 || !Array.isArray(message?.content)) return
      for (const part of message.content as Part[]) {
        if (--remaining < 0) return
        if (part?.type !== "tool-call" && part?.type !== "tool-result") continue
        const id = part.id, candidate = id && byCall.get(id)
        if (!id || !candidate) continue
        if (part.name !== "skill" || part.namespace !== undefined
          || (part.providerExecuted !== undefined && part.providerExecuted !== false)) {
          byCall.set(id, null)
          continue
        }
        const load = candidate.receipt.data
        if (part.type === "tool-call" && message.role === "assistant" && !candidate.called
          && message.id === load.message_id && part.input?.id === load.skill_id) candidate.called = true
        else if (part.type === "tool-result" && message.role === "tool" && candidate.called
          && !candidate.result && part.result?.type === "text" && typeof part.result.value === "string") candidate.result = part.result
        else byCall.set(id, null)
      }
    }

    for (const candidate of byCall.values()) {
      if (!candidate?.result) continue
      const visible = skillReturnText(candidate.result.value)
      if ("gap" in visible) continue
      const { id, session_id, action_id, node_id, data, fingerprint } = candidate.receipt
      store.observe({ session_id, agent }, action_id ? { action_id, node_id } : undefined, {
        phase: "skill-load-context", receipt_id: id, correlation_key: id,
        message_id: data.message_id, call_id: data.call_id, skill_id: data.skill_id, work_scope: data.work_scope,
        content_sha256: createHash("sha256").update(visible.text, "utf8").digest("hex"),
        observation: "text at the next producer context hook; later host and provider transformations are unobserved",
      }, fingerprint)
    }
  }
}
