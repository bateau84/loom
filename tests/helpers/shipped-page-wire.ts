import type { SessionActions } from "../../src/session-actions.js"
import type { SessionJournal } from "../../src/session-journal.js"

/**
 * TEST-ONLY COMPATIBILITY SEAM, to be deleted by t3-5.
 *
 * The page shipped in `src/dashboard-page.ts` was written for ADR-005 section B's journal (exactly `session, parent, children,
 * facts, continuation`, each fact exactly `kind, recorded_at, agent`) and ADR-006's Plan answer (`last_report` exactly `kind, revision,
 * agent, recorded_at`). ADR-007 extends both wires (`scope`, per-kind fact keys, `entry`, `last_report.entry`), and the shipped page
 * rejects an answer with a key it does not know: it shows its one unavailable view. The new page is t3-5's. Until it lands, the page
 * tests keep exercising the page they were written for by presenting the owner's REAL answers (the real route, the real projection)
 * in the shape that page reads, with nothing added or invented: only the ADR-007 keys are removed.
 *
 * This proves nothing about the new wire reaching the new page. `shipped page rejects the extended wire` in
 * `dashboard-page-native.test.ts` pins the incompatibility so the two cannot be integrated unnoticed.
 */
export function legacyJournalAnswer(json: string): string {
  const body = JSON.parse(json) as Record<string, unknown>
  if (!Array.isArray(body.facts)) return json
  const { scope: _scope, ...rest } = body
  return JSON.stringify({ ...rest, facts: (body.facts as Array<{ kind: unknown; recorded_at: unknown; agent: unknown }>).map(({ kind, recorded_at, agent }) => ({ kind, recorded_at, agent })) })
}

export function legacyPlanAnswer(json: string): string {
  const body = JSON.parse(json) as { plan?: { nodes?: Array<{ progress?: { last_report?: Record<string, unknown> } }> } }
  for (const node of body.plan?.nodes ?? []) if (node.progress?.last_report) delete node.progress.last_report.entry
  return JSON.stringify(body)
}

export const shippedPageJournal = (journal: SessionJournal): SessionJournal => ({
  respond: (handle, continuation, send) => journal.respond(handle, continuation, json => send(legacyJournalAnswer(json))),
  entry: journal.entry,
})

export const shippedPageActions = (actions: SessionActions): SessionActions => ({
  list: actions.list,
  plan: (handle, action, send) => actions.plan(handle, action, json => send(legacyPlanAnswer(json))),
})
