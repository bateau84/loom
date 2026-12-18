/**
 * ADR-014 (revision 79c8f60) sections 1, 4 and 6 (issued count and ledger bounds from marks only), F1 core: input validation, canonical encoding, keyed comparison and classification of
 * private Session fingerprints. Pure: keys and marks are supplied by the caller, and nothing here stores, loads, creates or rotates a
 * key, reads or writes a mark, captures, routes, issues a handle or touches a database.
 *
 *   fp     = HMAC-SHA256(K, "loom.session-fp.v1" || field(id) || field(slug) || field(time_created))
 *   key_id = HMAC-SHA256(K, "loom.key-id.v1")[0..8]
 *   field  = u32-big-endian UTF-8 byte length || UTF-8 bytes   (time_created is its decimal string)
 *
 * Domain tags are raw ASCII bytes first, with no length prefix or separator; `key_id` is the tag alone, with no field (ADR-014 section 1).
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
 * `equal` is only the comparison step: it is not "matched" until `classifyAttribution` has applied the conflict and live-mismatch rules.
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

/**
 * The one owner of the slug rule (ARS-024 section 13). U+FFFD is refused as well: SQLite returns ill-formed stored bytes decoded to U+FFFD, so
 * different stored bytes can arrive as the same text and a fingerprint over it would be a lossy input (section 8 rule 4). Generated slugs are
 * ASCII words, so no real slug is lost.
 */
function usableSlug(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= MAX_SLUG_UNITS && !value.includes("\0") && !value.includes("\uFFFD") && !LONE_SURROGATE.test(value)
}

function field(text: string): Buffer {
  const body = Buffer.from(text, "utf8")
  const length = Buffer.alloc(4)
  length.writeUInt32BE(body.length)
  return Buffer.concat([length, body])
}

/**
 * The key's identifier (`key_id`, ADR-014 section 1): the ONE derivation, used by every fingerprint below and by whoever lends the key (`SessionMarkOwner.lend`, ARS-025
 * section 12.3). `undefined` for anything that is not a 32-byte key. The result is a fresh 8-byte copy the caller owns; the key is neither kept nor changed.
 */
export function sessionKeyId(key: unknown): Uint8Array | undefined {
  if (!isBytes(key, KEY_BYTES)) return undefined
  return Uint8Array.from(createHmac("sha256", key).update(KEY_ID_DOMAIN, "utf8").digest().subarray(0, KEY_ID_BYTES))
}

/** No input, key or digest is retained. Both outputs are fresh copies the caller owns. */
export function computeSessionFingerprint(key: unknown, input: SessionFingerprintInput): FingerprintResult {
  if (!isBytes(key, KEY_BYTES)) return { kind: "none", reason: "invalid-key" }
  const { id, slug, timeCreated } = input
  if (!usableId(id)) return { kind: "none", reason: "invalid-id" }
  if (!usableSlug(slug)) return { kind: "none", reason: "invalid-slug" }
  if (typeof timeCreated !== "number" || !Number.isSafeInteger(timeCreated) || timeCreated < 0) return { kind: "none", reason: "invalid-time-created" }
  const fp = createHmac("sha256", key).update(FINGERPRINT_DOMAIN, "utf8").update(field(id)).update(field(slug)).update(field(String(timeCreated))).digest()
  return { kind: "fingerprint", fingerprint: { fp: Uint8Array.from(fp), keyId: sessionKeyId(key)! } } // `key` was just proved a 32-byte key, so the identifier exists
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
 * One run of equal fingerprints in ledger order: the fingerprint and the `seq` of the run's first and last direct marks. `firstSeq` is
 * what an upper bound may use and `lastSeq` what a lower bound may use (ADR-014 79c8f60 section 4); they are equal for a one-mark run.
 */
export type HistoryEntry = Readonly<{ fp: Uint8Array; firstSeq: number; lastSeq: number }>

/**
 * The stored direct history of one Session ID under one key: its direct ledger-author marks in ledger `seq` order, adjacent repeats
 * collapsed into runs. Each entry keeps its `firstSeq` and `lastSeq`, so bounds can be placed without re-reading marks. The entries
 * themselves are kept (not only counts): [A, B] and [C, B] share `epoch`, `last` and `recurrence`, yet current A differs between them.
 * `epoch` is the number of changes, `last` the final entry, `recurrence` whether a fingerprint recurs after a different one in stored
 * evidence alone. The answer's own current fingerprint is evaluated separately by `attributionContext`.
 * `unestablished` means the supplied marks cannot give a trustworthy order, so no match may rest on them.
 */
export type DirectHistory =
  | Readonly<{ kind: "history"; keyId: Uint8Array; entries: readonly HistoryEntry[]; epoch: number; last: HistoryEntry | undefined; recurrence: boolean }>
  | Readonly<{ kind: "unestablished" }>

/**
 * Only marks that are `subject: "ledger"`, `role: "author"`, `kind: "direct"` and name `sessionId` count. Everything else is not
 * history: focus and Plan marks have no ledger `seq`, copied marks (however late) describe an earlier occurrence and must not imitate a
 * recurrence, and reference, selection and reported-child roles are not author evidence. Marks under another `keyId` are incomparable
 * and skipped, but only after the checks below, which cover every qualifying mark whatever its key. A qualifying mark that is
 * malformed (no safe positive integer `subjectId`, no usable `fp` or `keyId`), or two that share a `seq` (even under different keys),
 * make the order unknowable, so the whole history is unestablished instead of guessed.
 */
export function directHistory(sessionId: unknown, keyId: unknown, marks: readonly unknown[]): DirectHistory {
  if (!usableId(sessionId) || !isBytes(keyId, KEY_ID_BYTES)) return { kind: "unestablished" }
  const qualifying = new Set<number>()
  const found: { seq: number; fp: Uint8Array }[] = []
  for (const mark of marks) {
    if (typeof mark !== "object" || mark === null) continue
    const row = mark as Partial<Record<"subject" | "subjectId" | "role" | "sessionId" | "kind" | "fp" | "keyId", unknown>>
    if (row.subject !== "ledger" || row.role !== "author" || row.kind !== "direct" || row.sessionId !== sessionId) continue
    if (typeof row.subjectId !== "number" || !Number.isSafeInteger(row.subjectId) || row.subjectId < 1 || !isBytes(row.fp, FP_BYTES) || !isBytes(row.keyId, KEY_ID_BYTES)) {
      return { kind: "unestablished" }
    }
    // Uniqueness is a property of the ledger order, so it is checked over every qualifying mark, whatever its key.
    if (qualifying.has(row.subjectId)) return { kind: "unestablished" }
    qualifying.add(row.subjectId)
    if (timingSafeEqual(row.keyId, keyId)) found.push({ seq: row.subjectId, fp: row.fp })
  }
  found.sort((a, b) => a.seq - b.seq)
  const entries: HistoryEntry[] = []
  for (const { seq, fp } of found) {
    const previous = entries[entries.length - 1]
    if (previous === undefined || !timingSafeEqual(previous.fp, fp)) entries.push({ fp: Uint8Array.from(fp), firstSeq: seq, lastSeq: seq })
    else entries[entries.length - 1] = { fp: previous.fp, firstSeq: previous.firstSeq, lastSeq: seq }
  }
  const distinct = new Set(entries.map((entry) => Buffer.from(entry.fp).toString("hex")))
  return {
    kind: "history", keyId: Uint8Array.from(keyId), entries, epoch: Math.max(0, entries.length - 1),
    last: entries[entries.length - 1], recurrence: distinct.size < entries.length,
  }
}

/** What one answer may conclude about an ID: the stored history extended, for this answer only, by its current fingerprint. */
export type AttributionContext =
  | Readonly<{ kind: "context"; knownReplacement: boolean; conflict: boolean }>
  | Readonly<{ kind: "unestablished" }>

/**
 * Evaluates `current` separately from the stored history and never writes it back. Known replacement: `epoch >= 1`, or current differs
 * from `last`. Conflict: stored `recurrence`, or current differs from `last` and equals an earlier entry (stored [A, B] with current A
 * reads as A, B, A, so an old A is never re-attributed to a later A). Current counts only under the history's key and only against a
 * non-empty history: an empty history is never a mismatch, and an absent, malformed or other-key current adds nothing.
 */
export function attributionContext(history: DirectHistory, current: unknown): AttributionContext {
  if (history.kind !== "history") return { kind: "unestablished" }
  const target = usableFingerprint(current)
  const last = history.last
  const comparable = target !== undefined && last !== undefined && timingSafeEqual(target.keyId, history.keyId)
  const differsFromLast = comparable && !timingSafeEqual(target.fp, last.fp)
  const recurs = differsFromLast && history.entries.some((entry) => timingSafeEqual(entry.fp, target.fp))
  return { kind: "context", knownReplacement: history.epoch >= 1 || differsFromLast, conflict: history.recurrence || recurs }
}

/**
 * The ADR-014 section 4 table for one mark against one target, both fingerprints of the same ID. Missing, incomparable or foreign-shaped
 * evidence is unestablished; comparable and unequal is different whatever the history or live mismatch; comparable and equal is matched
 * only when the history is trustworthy, the ID has no conflict and no live mismatch. `liveMismatch` is the caller's in-memory
 * observation for this ID (never persisted here); only a literal `false` allows a match, so a missing value fails closed.
 * A match is best-effort continuity, never proof.
 */
export function classifyAttribution(
  target: unknown, mark: unknown, context: AttributionContext, liveMismatch: boolean,
): "matched" | "different" | "unestablished" {
  const comparison = compareFingerprints(target, mark)
  if (comparison === "equal") return context.kind === "context" && !context.conflict && liveMismatch === false ? "matched" : "unestablished"
  return comparison
}

// ---- ADR-014 sections 4 and 6: issued count and ledger change point (pure arithmetic over a direct history; no token, no Store) ----

/**
 * The lifetime L a token was issued for, by strength class (ADR-014 section 6). S2: L has a fingerprint under the history's key. S1: L
 * has no fingerprint, so every history entry is another lifetime. S0: K is off for the instance, entries cannot be compared, and
 * nothing here counts or places them.
 */
export type IssuingLifetime =
  | Readonly<{ strength: "S2"; fingerprint: unknown }>
  | Readonly<{ strength: "S1" }>
  | Readonly<{ strength: "S0" }>
/** `unestablished`: the history is unusable, or L is incomparable with it (another key, or malformed). Never read as zero or as none. */
export type IssuedCount = Readonly<{ kind: "count"; n: number }> | Readonly<{ kind: "unestablished" }>
/** `none`: no entry beyond the issued ones belongs to another lifetime. `point.seq` is a ledger `seq`, a necessary condition and nothing more. */
export type LedgerChangePoint = Readonly<{ kind: "point"; seq: number }> | Readonly<{ kind: "none" }> | Readonly<{ kind: "unestablished" }>
/** `none`: no mark-based lower bound exists (n = 0, or S0). `bound.seq` is a ledger `seq`, a necessary condition and nothing more. */
export type LedgerLowerBound = Readonly<{ kind: "bound"; seq: number }> | Readonly<{ kind: "none" }> | Readonly<{ kind: "unestablished" }>

/** The entries that are not L, in ledger order, or undefined when L cannot be compared with this history. */
function otherEntries(history: DirectHistory, lifetime: IssuingLifetime): readonly HistoryEntry[] | undefined {
  if (lifetime.strength === "S0") return []
  if (history.kind !== "history") return undefined
  if (lifetime.strength === "S1") return history.entries
  if (lifetime.strength !== "S2") return undefined
  const own = usableFingerprint(lifetime.fingerprint)
  if (own === undefined || !timingSafeEqual(own.keyId, history.keyId)) return undefined
  return history.entries.filter((entry) => !timingSafeEqual(entry.fp, own.fp))
}

/**
 * The issued count n: how many history entries are not L (S2), all of them (S1), or 0 (S0, where nothing is comparable). It counts runs
 * as `directHistory` collapsed them, so L's own later marks never change it, and only another lifetime's direct mark does.
 */
export function issuedCount(history: DirectHistory, lifetime: IssuingLifetime): IssuedCount {
  const others = otherEntries(history, lifetime)
  return others === undefined ? { kind: "unestablished" } : { kind: "count", n: others.length }
}

/**
 * The ledger change point for a token of lifetime L that carries issued count `n`: the `firstSeq` of the first non-L entry after
 * skipping the `n` non-L entries already counted at issuance. L's own entries, wherever they sit, are neither counted nor a change.
 * S0 has no mark-based change point. If `n` is not a non-negative safe integer, or exceeds the non-L entries this history holds (the
 * baseline the token claims is not in the evidence), the result is unestablished. The seq only bounds what could precede a change; it
 * never makes any item eligible or attributes it to L.
 */
export function ledgerChangePoint(history: DirectHistory, lifetime: IssuingLifetime, n: unknown): LedgerChangePoint {
  if (lifetime.strength === "S0") return { kind: "none" }
  const others = otherEntries(history, lifetime)
  if (others === undefined || typeof n !== "number" || !Number.isSafeInteger(n) || n < 0 || n > others.length) return { kind: "unestablished" }
  const first = others[n]
  return first === undefined ? { kind: "none" } : { kind: "point", seq: first.firstSeq }
}

/**
 * The mark-based ledger lower bound for a token of lifetime L with issued count `n` (ADR-014 79c8f60 section 4): the `lastSeq` of the
 * n-th entry that is not L, so every mark of that run lies at or before it. It is the counterpart of `ledgerChangePoint`, which uses the
 * `firstSeq` of the entry after those n. n = 0 and S0 have no mark-based lower bound. As there, an invalid `n`, an `n` larger than the
 * non-L entries now held (the baseline is not in the evidence: bounds unestablished, which is not none), an unusable or foreign-key L,
 * an unestablished history (S2/S1) or an unknown strength class is unestablished. A necessary condition only: it decides no access, and
 * the live-generation bounds that the ADR combines with it are owner state, not computed here.
 */
export function ledgerLowerBound(history: DirectHistory, lifetime: IssuingLifetime, n: unknown): LedgerLowerBound {
  if (lifetime.strength === "S0") return { kind: "none" }
  const others = otherEntries(history, lifetime)
  if (others === undefined || typeof n !== "number" || !Number.isSafeInteger(n) || n < 0 || n > others.length) return { kind: "unestablished" }
  return n === 0 ? { kind: "none" } : { kind: "bound", seq: others[n - 1]!.lastSeq }
}
