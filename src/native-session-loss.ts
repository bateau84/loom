/**
 * Positive absence of a Session (ARS-025 section 4.3, over ADR-012's profiles): when is a rejected native `get` an ESTABLISHED LOSS of that Session
 * (step 5a), and when is it only a transient failed read (step 5b)?
 *
 * Only the reviewed host build's own "this Session does not exist" counts: an object whose `_tag` is EXACTLY the NotFound tag of THIS instance's profile,
 * whose `name`, when it is present, is that same string, and whose `sessionID` is a string equal to the Session asked for. Observation 04b34a51 (a never
 * created schema-valid ID, and a removed one, on both builds): OpenCode 2.5.1 raises `Session.NotFoundError`, 2.6.1 raises `SessionNotFoundError`. Each
 * instance matches only its own tag. Everything else is transient and decides nothing about the Session: another build's tag, a generic or differently
 * tagged rejection (`SchemaError`, an abort, a timeout, a storage or transport error), no `_tag`, an inconsistent `name`, a missing, non-string or other
 * `sessionID`, an unknown host version (no profile, no tag), a non-object, and anything that throws while it is inspected. A tag is never matched by
 * pattern, prefix, substring or message, and `name` never stands in for a missing `_tag`.
 *
 * Pure: it reads only what it is given and keeps nothing. The table holds the reviewed profile versions, not a range: a new host version has no tag until
 * it is reviewed (ADR-012 section 4), and every rejection from it is transient until then. Every owner that classifies a native `get` rejection (the
 * Timeline owner, the statistics owner) uses this one rule; the other classes of section 4.3 (a record that is not admitted, one without a valid creation
 * time, an unavailable placement) are the caller's own checks of what `get` returned.
 */

const NOT_FOUND_TAG: ReadonlyMap<string, string> = new Map([["2.5.1", "Session.NotFoundError"], ["2.6.1", "SessionNotFoundError"]])

/** The exact NotFound tag of this exact reviewed `ctx.app.version`, or undefined for any other value. */
export const sessionNotFoundTag = (hostVersion: unknown): string | undefined => (typeof hostVersion === "string" ? NOT_FOUND_TAG.get(hostVersion) : undefined)

/** The versions this rule knows a tag for. A test ties them to the reviewed profile table. */
export const sessionLossVersions = (): readonly string[] => [...NOT_FOUND_TAG.keys()]

export function isEstablishedSessionLoss(error: unknown, sessionID: string, hostVersion: unknown): boolean {
  const tag = sessionNotFoundTag(hostVersion)
  if (tag === undefined || typeof sessionID !== "string") return false
  try {
    if (typeof error !== "object" || error === null) return false
    const fields = error as Record<string, unknown>
    // "name, if present": a `name` property that is there at all, an explicit `undefined` and an inherited `Error` name included, must be the tag.
    return fields._tag === tag && (!("name" in fields) || fields.name === tag) && typeof fields.sessionID === "string" && fields.sessionID === sessionID
  } catch {
    return false
  }
}
