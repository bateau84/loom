// How a stored record's agent and recorded time are shown by the owner's Session projections (ADR-005, ADR-007).
// Kept apart from `engineering-history.ts` so the retained journal can use them without a module cycle.

/** Shown when the stored agent string is not a plain configured-ID shape. No trimming, case folding or normalization. */
export const FALLBACK_AGENT_LABEL = "Agent"
const RELEASABLE_AGENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
export const releasableAgentIdentifier = (value: unknown): value is string =>
  typeof value === "string" && RELEASABLE_AGENT.test(value)
export const agentLabel = (stored: unknown): string => releasableAgentIdentifier(stored) ? stored : FALLBACK_AGENT_LABEL

/** The one ISO-8601 form the Store writes (UTC, milliseconds), so recorded times compare as strings. */
export const canonicalTime = (value: unknown): value is string =>
  typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
