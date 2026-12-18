/**
 * One answer, one read of a Session. ISOLATED OWNER HELPER for the reporter-controls module and the O3 access module: nothing else
 * imports it.
 *
 * A Plan roster, or a family, can name the same Session many times (one reporter of several tasks; a child met twice). The registry takes
 * each observation once per ID in one `issueAnswer` and rejects the WHOLE answer otherwise (ARS-024 I3a), so a caller that passes the same
 * read once per task or link makes every control or link of that answer unavailable. This keeps the first of the EXACT repeats of one read:
 * the same ID, the same observation, and the same created time, lookup and fingerprint. It never merges anything else:
 *  - reads of one Session with DIFFERENT observations are distinct reads and all stay, for the registry's own conflict rule (I3b);
 *  - a repeat of one observation whose content differs is not a repeat: both stay, so the registry refuses the answer, loudly.
 */
import type { AdmittedRead } from "./session-registry.js"

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i])
const sameEvidence = (a: AdmittedRead["cur"], b: AdmittedRead["cur"]) => a === b || (a !== null && b !== null && sameBytes(a.fp, b.fp) && sameBytes(a.keyId, b.keyId))
const sameRead = (a: AdmittedRead, b: AdmittedRead) => a.id === b.id && a.observation === b.observation && a.created === b.created && a.lookup === b.lookup && sameEvidence(a.cur, b.cur)

/** The reads of an answer without exact repeats, in first-seen order. */
export function distinctReads(reads: readonly AdmittedRead[]): AdmittedRead[] {
  const kept: AdmittedRead[] = []
  for (const read of reads) if (!kept.some(known => sameRead(known, read))) kept.push(read)
  return kept
}
