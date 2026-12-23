import { createRootsCatalog, type RootGroup, type RootsCatalog } from "./session-roots-catalog.js"

/**
 * The wire hand-over of the Session rail and of Session select (ARS-025 sections 1, 2, 2.1 and 12.9), over the owner `createRootsCatalog`
 * (`src/session-roots-catalog.ts`).
 *
 * The route table (`src/dashboard-routes.ts`) answers `/catalog/sessions` and `/catalog/session` through it. It adds no route, gate or scope beyond ARS-025.
 *
 * What it adds to the owner, and nothing else. The owner returns data (`RootsPage`, `{ title }`, `"changed"`, `"unavailable"`); this module turns it into
 * the closed bodies of section 1 and 2.1 and sends them under the final guard of section 12.9:
 *   page(continuation, send)  `{"status":"ok","rows":[{"handle","title","group"}...],"continuation","coverage","empty"}` (`group` is `{"kind":"unknown"}` or
 *                             `{"kind":"directory","token","path"}`), or the unavailable body;
 *   select(handle, send)      `{"status":"ok","title"}`, `{"status":"changed"}` (byte for byte the Timeline's and the entry route's, never spread into an `ok`
 *                             body) or the unavailable body.
 * It owns no registry, bridge, inventory or reader: they are handed in ONCE, and the catalog is built here over exactly them (`createRootsCatalog(deps)`),
 * so the handle space, the continuation table and the lifetime are the injected ones and there is no second instance to disagree with (section 12.1).
 *
 * The write (section 12.9). From the owner's answer to `send(bytes)` there is ONE synchronous block: no `await`, callback, timer or Promise resolution.
 * The owner's own `live()` check runs before its async function returns, and a Promise resolution (a microtask) stands between that and this module, so
 * the guard is taken again here, in the block that sends:
 *   - the owner is still live (an ended lifetime leaves nothing to send, `changed` included);
 *   - `select` `ok`: the request's handle is still the generation the owner decided it under (`registry.current`), or the body is unavailable;
 *   - `page`: every handle in the answer is still current, or the WHOLE answer is unavailable and the page retries (ARS-024 T6/T7 do the same for a stale
 *     observation). A superseded handle is never named by a body that is sent; then the continuation is stored (below).
 * The bytes are built and serialized in that block, from the answer's own fields in the order of the closed key sets, so a key the owner might gain later
 * is not sent by accident.
 *
 * Opaque continuation. This module neither parses nor validates one: it passes a string to the owner, which answers unavailable for any value that is not a
 * key of its own table (a forged, expired, foreign or native-cursor-looking one), and it sends the owner's key back as it is. The owner mints the key with the
 * page but writes its table only when this module calls `release()`, as the last step of the guarded block just before `send` (ARS-025 section 1: "A dropped
 * answer writes no continuation"): a page dropped by a guard evicts nothing, and a sent page evicts the oldest normally. The 64-hex rule and the native cursor
 * never being sent are the owner's and the page's; a test pins what this module sends.
 *
 * Startup and abort. Until the placement reader is bound the bridge has no snapshot and the owner answers unavailable (section 12.3); a lifetime that ended,
 * before or during a request, gives the unavailable body, and nothing is read for a request that arrives after it. A request is answered exactly once.
 *
 * Diagnostics. The owner reports its own failures with one fixed message. This module reports one more fixed message, only for an owner that THREW or
 * REJECTED (it is written never to), and only while the lifetime is live; a reporter that throws never changes the answer or prevents the one `send`.
 * A `send` that throws is ignored: the connection is gone.
 */

/** The Session journal's unavailable body and the Timeline's (`UNAVAILABLE_BODY` of `src/session-journal.ts`; a test ties them). */
export const ROOTS_UNAVAILABLE_BODY = JSON.stringify({ status: "unavailable" })
/** The Timeline's and the entry route's `changed` body (`ENTRY_CHANGED_BODY`; a test ties them): no handle, no title. */
export const ROOTS_CHANGED_BODY = JSON.stringify({ status: "changed" })
export const ROOTS_ROUTE_FAILED_MESSAGE = "Dashboard Session roots route failed"

export interface RootsRouteOwner {
  /**
   * Answers one rail request. A `continuation` that is not a string, or that the owner does not hold, is unavailable. `send` is called exactly once, in the
   * same synchronous block that guarded the bytes it receives. This call never throws and never rejects.
   */
  page(continuation: unknown, send: (json: string) => void): Promise<void>
  /** Answers one select request, as `page` does. A handle that is not a string is unavailable. */
  select(handle: unknown, send: (json: string) => void): Promise<void>
}

/**
 * A row's group as the wire names it (ARS-025 section 2): built afresh with exactly `kind`, and `token` then `path` for a directory, in that order. `path` is the exact
 * directory of the record that admitted the row, for the rail's display only, and the only path this route sends; nothing else the catalog row might carry (a project,
 * a scope, an ordinal or a count) is copied.
 */
const groupBody = (group: RootGroup) => group.kind === "directory" ? { kind: "directory" as const, token: group.token, path: group.path } : { kind: "unknown" as const }

export function createRootsRouteOwner(deps: Parameters<typeof createRootsCatalog>[0]): RootsRouteOwner {
  const { registry } = deps
  const catalog: RootsCatalog = createRootsCatalog(deps)
  const live = () => registry.live()
  /** A report never decides the answer: a reporter or a lifetime check that throws must not leave the `catch` it runs in. */
  const diagnose = () => {
    try { if (live()) deps.report(ROOTS_ROUTE_FAILED_MESSAGE) } catch { /* the answer does not depend on being reported */ }
  }

  /** Synchronous. The owner's answer to its wire body, under the guards of section 12.9. */
  function pageBody(held: Awaited<ReturnType<RootsCatalog["heldPage"]>>): string {
    if (held === "unavailable" || !live()) return ROOTS_UNAVAILABLE_BODY
    const { page } = held
    for (const row of page.rows) if (!registry.current(row.handle)) return ROOTS_UNAVAILABLE_BODY
    const json = JSON.stringify({
      status: "ok",
      rows: page.rows.map(row => ({ handle: row.handle, title: row.title, group: groupBody(row.group) })),
      continuation: page.continuation,
      coverage: page.coverage,
      empty: page.empty,
    })
    // The one effect of the answer, and the last step before `send`: the continuation it names is stored, and the oldest evicted, only now that every guard
    // has passed. A page that is dropped above, or whose lifetime ended, stores and evicts nothing.
    return held.release() ? json : ROOTS_UNAVAILABLE_BODY
  }
  function selectBody(handle: string, selected: Awaited<ReturnType<RootsCatalog["select"]>>): string {
    if (selected === "unavailable" || !live()) return ROOTS_UNAVAILABLE_BODY
    if (selected === "changed") return ROOTS_CHANGED_BODY
    if (!registry.current(handle)) return ROOTS_UNAVAILABLE_BODY
    return JSON.stringify({ status: "ok", title: selected.title })
  }
  const deliver = (send: (json: string) => void, body: string) => {
    try { send(body) } catch { /* The connection is gone; there is nothing left to hand over. */ }
  }

  return {
    async page(continuation, send) {
      let body = ROOTS_UNAVAILABLE_BODY
      try {
        // The owner answers unavailable, reading nothing, for a value that is not a string it holds.
        const held = await catalog.heldPage(continuation as string | undefined)
        // No `await` from here to `send`.
        body = pageBody(held)
      } catch { diagnose() }
      deliver(send, body)
    },
    async select(handle, send) {
      let body = ROOTS_UNAVAILABLE_BODY
      try {
        // The owner answers unavailable, reading nothing, for a value that is not a handle it issued.
        const selected = await catalog.select(handle as string)
        // No `await` from here to `send`.
        body = selectBody(handle as string, selected)
      } catch { diagnose() }
      deliver(send, body)
    },
  }
}
