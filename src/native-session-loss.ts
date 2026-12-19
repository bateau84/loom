/**
 * Positive absence of a Session (ARS-025 section 4.3, as amended by ARS-026 section 2, "Positive absence of a Session, without a version"): when is a
 * rejected native `get` an ESTABLISHED LOSS of that Session (step 5a), and when is it only a transient failed read (step 5b)?
 *
 * A loss is an object whose `_tag` is EXACTLY one of the closed set `"Session.NotFoundError"` and `"SessionNotFoundError"`, whose `name`, when it is
 * present, is that same string, and whose `sessionID` is a string equal to the Session asked for. The rule reads no host version: 2.5.1 raises the
 * internal `Session.NotFoundError` (observation 04b34a51), and the promise adapter of 2.6.1, byte-identical at 2.6.4, raises `SessionNotFoundError`.
 * Accepting either on any release is safe because admission does not depend on it: a wrong match can only end a continuation as "no longer available"
 * instead of offering Retry, and never admits anything. A release that renames the error degrades to a transient failure; the release watch reports it.
 *
 * Everything else is transient and decides nothing about the Session: a generic or differently tagged rejection (`SchemaError`, an abort, a timeout, a
 * storage or transport error), no `_tag`, an inconsistent `name`, a missing, non-string or other `sessionID`, a non-object, and anything that throws
 * while it is inspected. A tag is never matched by pattern, prefix, substring or message, and `name` never stands in for a missing `_tag`.
 *
 * Pure: it reads only what it is given and keeps nothing. Every owner that classifies a native `get` rejection (the Timeline owner, the statistics owner)
 * uses this one rule; the other classes of section 4.3 (a record that is not admitted, one without a valid creation time, an unavailable placement) are
 * the caller's own checks of what `get` returned.
 */

const LOSS_TAGS: ReadonlySet<string> = new Set(["Session.NotFoundError", "SessionNotFoundError"])

export function isEstablishedSessionLoss(error: unknown, sessionID: string): boolean {
  if (typeof sessionID !== "string") return false
  try {
    if (typeof error !== "object" || error === null) return false
    const fields = error as Record<string, unknown>
    const tag = fields._tag
    // "name, if present": a `name` property that is there at all, an explicit `undefined` and an inherited `Error` name included, must be the tag.
    return typeof tag === "string" && LOSS_TAGS.has(tag) && (!("name" in fields) || fields.name === tag) && typeof fields.sessionID === "string" && fields.sessionID === sessionID
  } catch {
    return false
  }
}
