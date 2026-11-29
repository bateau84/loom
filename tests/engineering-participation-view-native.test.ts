import { expect, spyOn, test } from "bun:test"
import { Database } from "bun:sqlite"
import { Store } from "../src/store.js"
import { Learning } from "../src/learning.js"
import { canonical, digest } from "../src/model.js"
import type { EngineeringHistoryQuery } from "../src/engineering-history.js"
import { ENGINEERING_HISTORY_LIMITS } from "../src/engineering-history.js"
import { renderRetrospectivePopulationHTML } from "../src/engineering-history-dashboard.js"
import { subjectSelection, type RetrospectiveHistory, type RetrospectiveSourceResolver } from "../src/retrospective-populations.js"

test("authorized participant originals share the bounded history narrative without another child history read", async () => {
  const ledger = new Database(":memory:"), derived = new Database(":memory:"), store = new Store(ledger), learning = new Learning(derived, store, ledger)
  const automatic = learning.automatic, actor = { session_id: "engineering", agent: "same-agent" }
  const calls: string[] = []
  const resolver: RetrospectiveSourceResolver = async request => {
    calls.push(request.source.session_id!)
    const original = automatic.sources.retrospectiveOriginal(request.source.kind, request.source.id, request.source.session_id!, actor.session_id)
    return { ...request, ...(original ? { status: "available" as const, source: original.ref, value: original.value } : { status: "missing" as const }) }
  }
  const record = (session_id: string, statement: string) => store.record({ session_id, agent: actor.agent }, undefined, { kind: "result", statement })
  let serial = 0
  const start = (parent: string, child: string) => {
    const id = "dispatch-input-" + ++serial
    const dispatch = automatic.dispatches.begin({ session_id: parent, agent: actor.agent },
      { session_id: parent, message_id: id, call_id: id }, actor.agent, digest(id))
    automatic.dispatches.bind(dispatch.dispatch_id, { id: child, parentID: parent, agent: actor.agent })
    automatic.dispatches.prompt(dispatch.dispatch_id, child, id)
    return { id: dispatch.dispatch_id, settle: () => automatic.dispatches.settle(child, id) }
  }
  try {
    const root = record(actor.session_id, "Intent: inspect the network widget without changing unrelated configuration.")
    const old = record("child", "Unrelated earlier goal must stay outside the selected dispatch.")
    const first = start(actor.session_id, "child")
    const finding = record("child", "Finding: the widget selected the wrong network interface. <script>evidence</script>")
    const nested = start("child", "grandchild")
    const verification = record("grandchild", "Verification: Wi-Fi recovered; Ethernet remains unverified.")
    nested.settle(); first.settle()
    const reused = start(actor.session_id, "child")
    const correction = record("child", "Correction: " + "Long bounded source excerpt. ".repeat(50)); reused.settle()
    const pending = start(actor.session_id, "unfinished")
    const unfinished = record("unfinished", "Running descendant evidence is not yet an established participant window.")
    const subject = automatic.subjects.establish(actor, { target: { kind: "session", id: actor.session_id }, question: "What changed, what was verified and what remains uncertain?" })
    const frontier = subject.through, query: EngineeringHistoryQuery = { session_id: actor.session_id, through: frontier.ledger, limit: 20,
      owner_boundary: { objective_links: frontier.objective_links, review_requests: frontier.review_requests, review_relationships: frontier.review_relationships } }
    const objectives = learning.objectives.historySnapshot({ session_id: actor.session_id, ledger_through: frontier.ledger, link_through: frontier.objective_links })
    const reviews = store.reviews.historySnapshot(actor, { session_id: actor.session_id, through: frontier.ledger,
      request_through: frontier.review_requests, relationship_through: frontier.review_relationships })
    const owners = { objectives, reviews, boundary: query.owner_boundary!, version: digest({ objectives: objectives.content_digest, reviews: reviews.content_digest }) }
    query.owner_version = owners.version
    const history: RetrospectiveHistory = { query, owners, view: store.engineeringHistory.read(query, owners), contributors: [actor.session_id] }
    const read = spyOn(store.engineeringHistory, "read")
    const before = { records: ledger.query("SELECT COUNT(*) AS n FROM ledger").get(), subjects: derived.query("SELECT COUNT(*) AS n FROM learning_subject_subjects").get() }
    const preview = await learning.populations.preview(actor, subjectSelection(subject, owners.version), history, resolver)
    expect(preview.members.map(member => member.source.id).sort()).toEqual([root.id, finding.id, verification.id, correction.id].sort())
    expect(preview.members.some(member => [old.id, unfinished.id].includes(member.source.id))).toBe(false)
    expect(read.mock.calls.every(([request]) => request.session_id === actor.session_id)).toBe(true)
    expect(calls.filter(session => session === "child")).toHaveLength(2)
    expect(calls.filter(session => session === "grandchild")).toHaveLength(1)
    expect({ records: ledger.query("SELECT COUNT(*) AS n FROM ledger").get(), subjects: derived.query("SELECT COUNT(*) AS n FROM learning_subject_subjects").get() }).toEqual(before)
    const source = preview.members.find(member => member.source.id === finding.id)!
    expect(source.historical_scope).toMatchObject({ title: "result", meaning: "authored", record_kind: "result",
      excerpt: finding.data.statement, excerpt_truncated: false, recorded_at: finding.created_at,
      sequence: Number(source.source.revision), participant_session_id: "child", dispatch_id: first.id,
      verification: "authored claim; not independently verified" })
    const shortened = preview.members.find(member => member.source.id === correction.id)!.historical_scope!
    expect(String(shortened.excerpt)).toHaveLength(ENGINEERING_HISTORY_LIMITS.excerptChars)
    expect(shortened.excerpt_truncated).toBe(true)
    expect(preview.selection.mode).toBe("explicit-subject")
    expect((preview.coverage.engineering_participation as any).unresolved[0].dispatch_id).toBe(pending.id)
    const page = await learning.populations.page(actor, preview, resolver)
    const html = renderRetrospectivePopulationHTML(page)
    expect(html).toContain('href="#participants"')
    expect(html).toContain("3 established dispatch windows across 2 participating Sessions")
    expect(html).toContain("The dispatch has not settled")
    expect(html).toContain("This Session is reused by multiple dispatches")
    const trajectory = html.split('id="trajectory"')[1]!.split('id="members"')[0]!
    expect(trajectory).toContain("Finding: the widget selected the wrong network interface")
    expect(trajectory).toContain("Verification: Wi-Fi recovered; Ethernet remains unverified")
    expect(trajectory.indexOf("Finding:")).toBeLessThan(trajectory.indexOf("Verification:"))
    expect(trajectory).toContain('href="#participants-dispatch-')
    expect(html).toContain("&lt;script&gt;evidence&lt;/script&gt;")
    expect(html).not.toContain("<script>")
    expect(html).not.toContain("Unrelated earlier goal")
    expect(html).not.toContain("Running descendant evidence")
    const saved = canonical(preview)
    const later = start(actor.session_id, "later"); record("later", "Later participant source"); later.settle()
    record("child", "Off-route later append")
    expect(canonical(await learning.populations.preview(actor, subjectSelection(subject, owners.version), history, resolver))).toBe(saved)
    read.mockRestore()
  } finally { derived.close(); ledger.close() }
})
