import { readDispatchPage, type DispatchAnswer, type DispatchPageInput } from "./dispatch-recipient.js"

// The release block that ARS-024 section 9 ("Precedence of the release checks against ARS-023 B8", e87b7b5) puts directly after
// `readDispatchPage` returns: the one synchronous step that maps the module's status, the caller's generation and the release stop to
// exactly one treatment, before anything is sent or stored.
//
// Pure and stateless. The registry is not modelled here: whether a generation is still the last of its ID is answered by the injected
// `GenerationGuard`, which the owner implements over its own registry at this same synchronous turn. This step adds no state, no policy
// beyond the table, and exposes nothing of a page it withholds: a stopped answer carries no item, note, handle, position or mode.

/** Supplied by the owner's registry, evaluated in the release's own synchronous turn (no `await` between a check and the release). */
export type GenerationGuard = Readonly<{
  /** X's generation recorded when X was admitted is still X's last generation. */
  callerCurrent: () => boolean
  /** The generation behind this handle identity is still the last generation of its Session ID. */
  handleCurrent: (handle: string) => boolean
}>

export type ReleasedAnswer =
  | DispatchAnswer
  /** A first page stopped by a superseded generation: the plain unavailable body, with no O3 fallback, note or link, and no continuation or modes stored. */
  | Readonly<{ status: "unavailable-plain" }>

/**
 * Row 1: the module returned `lost`, or X's generation is superseded under any module status: an established loss (a first page follows the
 * journal rule). Row 2: `changed` is a completed changed read and the stop is NOT consulted, because nothing is released. Row 3: `interrupted`
 * and `unavailable` are unchanged. Row 4: a `page` is stopped when any generation its evaluation used is no longer last, which is every
 * handle on its items (new starts) and every handle of the family members it read (every bound recipient, consumed or new, and every noted
 * child): a later page is Interrupted, a first page is the plain unavailable body. Row 5: otherwise the page is released.
 *
 * A stop is never a changed read by itself: the stored digests cannot show whether the superseded generation was in the consumed prefix, so the
 * retry decides from fresh reads (B8 "No false difference").
 */
export function releaseDispatchPage(input: DispatchPageInput & Readonly<{ generations: GenerationGuard }>): ReleasedAnswer {
  const answer = readDispatchPage(input)
  const { generations } = input
  if (answer.status === "lost") return { status: "lost" }
  if (!generations.callerCurrent()) return { status: "lost" }
  if (answer.status !== "page") return answer

  const handles = new Set<string>()
  for (const item of answer.items) if (item.dispatch?.handle) handles.add(item.dispatch.handle)
  // The family read is consulted only when the chain used it; a `no-family-links` chain has none.
  if (answer.modes.family === "family-links") {
    const family = input.reads.family
    if (family.status === "ok") for (const member of family.members) if (member.handle !== null) handles.add(member.handle)
  }
  for (const handle of handles) if (!generations.handleCurrent(handle)) return input.after ? { status: "interrupted" } : { status: "unavailable-plain" }
  return answer
}
