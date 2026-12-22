import type { IssueOutcome, SessionRegistry } from "./session-registry.js"
import type { RootsSnapshot } from "./session-roots-catalog.js"

/**
 * What the routes that read a Session's history share about a Session listed from another directory (ARD-022 decision 5; ARS-024 amendment, "local
 * authority per generation"; ARS-025 "Routes with a fresh admission read", step 4c, and section 11 for the routes without a native read).
 *
 * It holds types, one closed body and one decision, and reads nothing: no Store statement, no native read, no registry write. Each route keeps its own order of
 * reads and its own release block; only the vocabulary is shared, so that one composition object can serve every route.
 */

/**
 * The seam of ARD-022 decision 1 for the composition that lists Sessions from other directories. It is optional on every route: without it every X that the
 * path check does not admit is refused, today's behavior, and no placement snapshot is taken for it.
 *
 * `verdict` is asked only for an X whose record has a valid creation time and which `isLocal` did not admit (so it can only be `eligible-elsewhere` or refused:
 * `readable-here` is exactly today's admission and is never decided here), after ONE placement snapshot of that record (`source.snapshot`) whose placement is
 * available. It is synchronous and must not read a record of X from the Store. A throw is a transient failure.
 */
export type ForeignAdmission = Readonly<{
  verdict(read: Readonly<{ record: Readonly<Record<string, unknown>>; snapshot: RootsSnapshot }>): "eligible-elsewhere" | "refused"
}>

/**
 * ARS-025 section 2, "History for a Session listed from elsewhere": the closed body of a request whose handle was only ever issued by `eligible-elsewhere`
 * reads. It is handed over whole: a route sends `JSON.stringify` of it (exactly these two keys in this order), never a status alone.
 */
export type HistoryUnavailable = Readonly<{ status: "history-unavailable"; reason: "not-verified-here" }>
export const HISTORY_UNAVAILABLE: HistoryUnavailable = Object.freeze({ status: "history-unavailable", reason: "not-verified-here" })
/** The same bytes for a route that sends strings (ARS-025 section 2: no other key or value). */
export const HISTORY_UNAVAILABLE_BODY = JSON.stringify(HISTORY_UNAVAILABLE)

/**
 * The decision of a fresh-read route (entry, statistics) for an `eligible-elsewhere` X, after its scoped issuance (ARS-025 steps 2 and 4c, "Final synchronous
 * decision"). `issued` is that issuance's outcome for X. The caller runs this in the SAME synchronous turn as the issuance's return and sends in that turn:
 * the request's generation, its `local` and its supersession are read here, together, from one `registry.resolve`, never from an earlier value.
 *   - no issuance for X, or T6 or T7 (step 2), an ended owner or an unknown handle: unavailable;
 *   - the generation is `local` (some readable-here read or capture issued it): today's answer for a completed read that refused X, which for these two routes
 *     is unavailable (they have no journal rule), whether or not the handle is superseded (ARS-024 V48);
 *   - never local: `changed` when the handle is superseded, before this request or by T4 in it (V48's G1), otherwise history-unavailable.
 */
export function decideAway(registry: Pick<SessionRegistry, "resolve">, handle: string, issued: IssueOutcome | undefined): "unavailable" | "changed" | "history-unavailable" {
  if (issued === undefined || issued.kind !== "issued") return "unavailable"
  const request = registry.resolve(handle)
  if (request === undefined || request.local) return "unavailable"
  return request.state === "superseded" ? "changed" : "history-unavailable"
}
