/**
 * ADR-014 (revision 02ffa95) sections 1 and 4, F1 core: input validation, canonical encoding, keyed comparison and classification of
 * private Session fingerprints. Pure: keys and marks are supplied by the caller, and nothing here stores, loads, creates or rotates a
 * key, reads or writes a mark, captures, routes, issues a handle or touches a database.
 *
 *   fp     = HMAC-SHA256(K, "loom.session-fp.v1" || field(id) || field(slug) || field(time_created))
 *   key_id = HMAC-SHA256(K, "loom.key-id.v1")[0..8]
 *   field  = u32-big-endian UTF-8 byte length || UTF-8 bytes   (time_created is its decimal string)
 *
 * The domain tags are mixed in as raw bytes, without a length prefix (ADR-014 shows them as literals outside `field`).
 *
 * A fingerprint is best-effort evidence, never proof. A missing, invalid or incomparable input is never turned into a difference or a
 * match: it yields no fingerprint, or "unestablished". Results carry no key, fingerprint, id or slug in any diagnostic (OC-003): a
 * rejection names only which input was unusable, never its value.
 */
import { createHmac, timingSafeEqual } from "node:crypto"
import { uid } from "./model.js"

const FINGERPRINT_DOMAIN = "loom.session-fp.v1"
const KEY_ID_DOMAIN = "loom.key-id.v1"
const KEY_BYTES = 32
const FP_BYTES = 32
const KEY_ID_BYTES = 8
const MAX_SLUG_UNITS = 256
/** A lone surrogate has no UTF-8 form: encoding it would silently map distinct strings to U+FFFD and collide them. */
const LONE_SURROGATE = /[\uD800-\uDFFF]/u

export type SessionFingerprintInput = Readonly<{ id: unknown; slug: unknown; timeCreated: unknown }>
/** Raw bytes for the Store's `fp` BLOB and `key_id` BLOB(8). Marks compare only when their `keyId` is equal. */
export type SessionFingerprint = Readonly<{ fp: Uint8Array; keyId: Uint8Array }>
export type FingerprintUnavailableReason = "invalid-key" | "invalid-id" | "invalid-slug" | "invalid-time-created"
export type FingerprintResult =
  | Readonly<{ kind: "fingerprint"; fingerprint: SessionFingerprint }>
  | Readonly<{ kind: "none"; reason: FingerprintUnavailableReason }>
/**
 * `equal` is only the comparison step: it is not "matched" until `classifyAttribution` has applied the recurrence conflict.
 * `unestablished` covers every mark that is missing, malformed or made under another key.
 */
export type FingerprintComparison = "equal" | "different" | "unestablished"

const isBytes = (value: unknown, length: number): value is Uint8Array => value instanceof Uint8Array && value.length === length

/** The one owner of the identifier rule is `uid` (`src/model.ts`); it throws, and only the verdict is kept, never its message. */
function usableId(value: unknown): value is string {
  try {
    uid(value)
    return true
  } catch {
    return false
  }
}

function usableSlug(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= MAX_SLUG_UNITS && !value.includes("\0") && !LONE_SURROGATE.test(value)
}

function field(text: string): Buffer {
  const body = Buffer.from(text, "utf8")
  const length = Buffer.alloc(4)
  length.writeUInt32BE(body.length)
  return Buffer.concat([length, body])
}

/** No input, key or digest is retained. Both outputs are fresh copies the caller owns. */
export function computeSessionFingerprint(key: unknown, input: SessionFingerprintInput): FingerprintResult {
  if (!isBytes(key, KEY_BYTES)) return { kind: "none", reason: "invalid-key" }
  const { id, slug, timeCreated } = input
  if (!usableId(id)) return { kind: "none", reason: "invalid-id" }
  if (!usableSlug(slug)) return { kind: "none", reason: "invalid-slug" }
  if (typeof timeCreated !== "number" || !Number.isSafeInteger(timeCreated) || timeCreated < 0) return { kind: "none", reason: "invalid-time-created" }
  const fp = createHmac("sha256", key).update(FINGERPRINT_DOMAIN, "utf8").update(field(id)).update(field(slug)).update(field(String(timeCreated))).digest()
  const keyId = createHmac("sha256", key).update(KEY_ID_DOMAIN, "utf8").digest().subarray(0, KEY_ID_BYTES)
  return { kind: "fingerprint", fingerprint: { fp: Uint8Array.from(fp), keyId: Uint8Array.from(keyId) } }
}

/** `unknown` operands because stored marks are untrusted data: absent, truncated or foreign-shaped values are unestablished. */
export function compareFingerprints(a: unknown, b: unknown): FingerprintComparison {
  const left = usableFingerprint(a)
  const right = usableFingerprint(b)
  if (left === undefined || right === undefined) return "unestablished"
  if (!timingSafeEqual(left.keyId, right.keyId)) return "unestablished"
  return timingSafeEqual(left.fp, right.fp) ? "equal" : "different"
}

function usableFingerprint(value: unknown): SessionFingerprint | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const { fp, keyId } = value as Partial<Record<"fp" | "keyId", unknown>>
  return isBytes(fp, FP_BYTES) && isBytes(keyId, KEY_ID_BYTES) ? { fp, keyId } : undefined
}

// ---- ADR-014 section 4: recurrence and classification (synthetic marks in, verdicts out; no Store) ----

/**
 * The stored direct history of one Session ID under one key: its direct ledger-author marks in ledger `seq` order, adjacent repeats
 * collapsed. `entries` are the distinct consecutive fingerprints. `epoch` is their number of changes. `knownReplacement` is stored
 * evidence only (`epoch >= 1`); the answer's own current fingerprint is evaluated separately by `attributionContext`.
 * `unestablished` means the supplied marks cannot give a trustworthy order, so no match may rest on them.
 */
export type DirectHistory =
  | Readonly<{ kind: "history"; keyId: Uint8Array; entries: readonly Uint8Array[]; epoch: number; knownReplacement: boolean; conflict: boolean }>
  | Readonly<{ kind: "unestablished" }>

/**
 * Only marks that are `subject: "ledger"`, `role: "author"`, `kind: "direct"` and name `sessionId` count. Everything else is not
 * history: focus and Plan marks have no ledger `seq`, copied marks (however late) describe an earlier occurrence and must not imitate a
 * recurrence, and reference, selection and reported-child roles are not author evidence. Marks under another `keyId` are incomparable
 * and skipped. A qualifying mark that is malformed (no safe positive integer `subjectId`, no usable `fp` or `keyId`), or two that share
 * a `seq`, make the order unknowable, so the whole history is unestablished instead of guessed.
 */
export function directHistory(sessionId: unknown, keyId: unknown, marks: readonly unknown[]): DirectHistory {
  if (!usableId(sessionId) || !isBytes(keyId, KEY_ID_BYTES)) return { kind: "unestablished" }
  const found: { seq: number; fp: Uint8Array }[] = []
  for (const mark of marks) {
    if (typeof mark !== "object" || mark === null) continue
    const row = mark as Partial<Record<"subject" | "subjectId" | "role" | "sessionId" | "kind" | "fp" | "keyId", unknown>>
    if (row.subject !== "ledger" || row.role !== "author" || row.kind !== "direct" || row.sessionId !== sessionId) continue
    if (typeof row.subjectId !== "number" || !Number.isSafeInteger(row.subjectId) || row.subjectId < 1 || !isBytes(row.fp, FP_BYTES) || !isBytes(row.keyId, KEY_ID_BYTES)) {
      return { kind: "unestablished" }
    }
    if (timingSafeEqual(row.keyId, keyId)) found.push({ seq: row.subjectId, fp: row.fp })
  }
  found.sort((a, b) => a.seq - b.seq)
  if (found.some((entry, i) => i > 0 && entry.seq === found[i - 1]!.seq)) return { kind: "unestablished" }
  const entries: Uint8Array[] = []
  for (const { fp } of found) {
    const last = entries[entries.length - 1]
    if (last === undefined || !timingSafeEqual(last, fp)) entries.push(Uint8Array.from(fp))
  }
  const distinct = new Set(entries.map((entry) => Buffer.from(entry).toString("hex")))
  const epoch = Math.max(0, entries.length - 1)
  return { kind: "history", keyId: Uint8Array.from(keyId), entries, epoch, knownReplacement: epoch >= 1, conflict: distinct.size < entries.length }
}

/** What one answer may conclude about an ID: the stored history extended, for this answer only, by its current fingerprint. */
export type AttributionContext =
  | Readonly<{ kind: "context"; knownReplacement: boolean; conflict: boolean }>
  | Readonly<{ kind: "unestablished" }>

/**
 * Evaluates `current` separately from the stored history and never writes it back. A current fingerprint that differs from the last
 * stored entry is a known replacement for this answer. If it also equals an earlier entry it is a recurrence (stored [A, B] with current
 * A reads as A, B, A), so a mark equal to it is a conflict, not a match: an old A is never re-attributed to a later A. A current
 * fingerprint that is absent, malformed or under another key adds nothing. No stored entry means no history for current to differ from.
 */
export function attributionContext(history: DirectHistory, current: unknown): AttributionContext {
  if (history.kind !== "history") return { kind: "unestablished" }
  const target = usableFingerprint(current)
  const last = history.entries[history.entries.length - 1]
  const comparable = target !== undefined && last !== undefined && timingSafeEqual(target.keyId, history.keyId)
  const differsFromLast = comparable && !timingSafeEqual(target.fp, last)
  const recurs = differsFromLast && history.entries.some((entry) => timingSafeEqual(entry, target.fp))
  return { kind: "context", knownReplacement: history.knownReplacement || differsFromLast, conflict: history.conflict || recurs }
}

/**
 * The ADR-014 section 4 table for one mark against one target, both fingerprints of the same ID. Missing, incomparable or foreign-shaped
 * evidence is unestablished; comparable and unequal is different whatever the history; comparable and equal is matched only when the
 * history is trustworthy and the ID has no conflict. A match is best-effort continuity, never proof.
 */
export function classifyAttribution(target: unknown, mark: unknown, context: AttributionContext): "matched" | "different" | "unestablished" {
  const comparison = compareFingerprints(target, mark)
  if (comparison === "equal") return context.kind === "context" && !context.conflict ? "matched" : "unestablished"
  return comparison
}
