import { expect, spyOn, test } from "bun:test"
import { createHash } from "node:crypto"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { digest } from "../src/model.js"
import { EvaluationStore } from "../src/evaluation-store.js"
import { EvaluatorInterpretations } from "../src/evaluator-interpretations.js"
import { registeredLoom } from "./helpers/registered-loom.js"
import { openState } from "./helpers/evaluator-execution-fixture.js"
import { publicationFixture } from "./helpers/evaluator-publication-fixture.js"
import { expectInterpretationUnavailable } from "./helpers/evaluator-public-failure.js"

async function fixture() {
  const host = await registeredLoom()
  const path = join(host.directory, "state", "loom", "actions-v1", digest({ project: "tool-help", canonical: host.directory }))
  const state = openState(path), controlled = publicationFixture(state, { session_id: "owner", agent: "author" }, { claims: 37, authorityPath: join(host.directory, "authority.sqlite") })
  try {
    await controlled.execute()
    const report = await controlled.publish()
    const read = async (input: Record<string, unknown>, session = "owner") =>
      (await host.invoke("insights", { operation: "evaluation-interpretation", batch_id: controlled.prepared.batch_id, ...input }, session)).result
    const render = (format: "html" | "markdown", section = "claims") => host.tools.get("insights").execute({
      operation: "evaluation-interpretation", batch_id: controlled.prepared.batch_id, section, limit: 2, response_format: format,
    }, { sessionID: "owner", agent: "author", messageID: "report-message", id: "report-call", signal: new AbortController().signal })
    return { host, state, controlled, report, read, render, async close() { controlled.close(); state.close(); await host.close() } }
  } catch (error) { controlled.close(); state.close(); await host.close(); throw error }
}

test("registered S5 readers expose every conclusion with exact evidence navigation and no inference capability", async () => {
  const f = await fixture()
  try {
    const original = f.controlled.base.counts()
    let page = await f.read({ section: "claims", limit: 6 }), count = 0, pages = 0
    const claims: string[] = []
    do {
      pages++
      expect(page.report_id).toBe(f.report.report_id)
      expect(page.report_sha256).toBe(f.report.report_sha256)
      expect(page.coverage.from).toBe(count)
      claims.push(...page.items.map((item: any) => item.claim_id)); count += page.items.length
      expect(page.coverage.to).toBe(count)
      expect(page.navigation.sections.every((item: any) => item.operation === "evaluation-interpretation" && item.batch_id === f.report.batch_id)).toBe(true)
      expect(JSON.stringify(page)).not.toContain("original_result_text")
      if (!page.navigation.next) break
      page = await f.read(page.navigation.next)
    } while (pages < 30)
    expect(pages).toBeGreaterThan(1); expect(count).toBe(37); expect(new Set(claims).size).toBe(37)
    const sources = await f.read({ section: "sources" })
    expect(sources.items).toHaveLength(3)
    expect(sources.items.filter((source: any) => source.retrieved && source.cited)).toHaveLength(1)
    expect(sources.items.filter((source: any) => source.selected && !source.retrieved && !source.cited)).toHaveLength(2)
    const originalSource = (await f.host.invoke("history", sources.items.find((source: any) => source.cited).inspect, "owner")).result
    expect(originalSource.status).toBe("available")
    expect(JSON.stringify(originalSource)).toContain("Controlled original")
    const list = (await f.host.invoke("insights", { operation: "evaluation-interpretations", limit: 1 }, "owner")).result
    expect(list.items[0].report_id).toBe(f.report.report_id)
    expect((await f.read(list.items[0].inspect)).report_sha256).toBe(f.report.report_sha256)
    for (const format of ["html", "markdown"] as const) {
      const result = await f.render(format)
      expect(result.content).toContain("Preserve the stated verification scope")
      expect(Buffer.byteLength(result.content)).toBeLessThanOrEqual(262144)
      expect(result.content).not.toContain("original_result_text")
    }
    expect(f.controlled.base.counts()).toEqual(original)
    expect(f.host.sessionCreates).toEqual([]); expect(f.host.sessionPrompts).toEqual([]); expect(f.host.nativeInputs).toEqual([])
    await expect(f.host.invoke("insights", { operation: "evaluation", batch_id: f.report.batch_id }, "owner")).rejects.toThrow()
    await expect(f.host.invoke("insights", { operation: "evaluation-observations", batch_id: f.report.batch_id, member_key: f.controlled.population.manifest.members[0]!.key, report_id: f.report.report_id }, "owner")).rejects.toThrow()
  } finally { await f.close() }
})

test("metadata, lists, pages and human views require the uncited source disclosure union", async () => {
  const f = await fixture()
  try {
    const uncited = f.controlled.population.manifest.members[1]!.source
    f.host.permission.beforeReturn = async () => {
      const request = f.host.permissionRequests.at(-1)
      if (request.resources?.some((resource: string) => resource.includes(`:record:${uncited.id}:`) && resource.includes(":disclose:") && resource.includes(":view:record-full:")))
        throw new Error("Uncited source disclosure denied")
    }
    for (const run of [() => f.read({ section: "overview" }), () => f.read({ section: "sources", limit: 1 }),
      () => f.host.invoke("insights", { operation: "evaluation-interpretations" }, "owner"), () => f.render("markdown"), () => f.render("html")])
      await expectInterpretationUnavailable(run())
    expect(f.controlled.base.counts().effects).toBe(1)
  } finally { f.host.permission.beforeReturn = undefined; await f.close() }
})

test("current loss of an uncited original withholds the entire retained interpretation", async () => {
  const f = await fixture()
  try {
    const member = f.controlled.population.manifest.members[1]!
    f.state.ledger.query("DELETE FROM ledger WHERE id=?").run(member.source.id)
    for (const run of [() => f.read({}), () => f.read({ section: "gaps" }),
      () => f.host.invoke("insights", { operation: "evaluation-interpretations" }, "owner"), () => f.render("html")])
      await expectInterpretationUnavailable(run())
    const saved = f.state.learning.automatic.history.readEvaluatorInterpretation(f.report.batch_id, "owner")
    expect(saved!.report.id).toBe(f.report.report_id)
    expect(saved!.report.body.interpretation.claims).toHaveLength(37)
  } finally { await f.close() }
})

test("final serialized-response authorization can deny both human representations", async () => {
  const f = await fixture()
  try {
    f.host.permission.beforeReturn = async () => {
      if (f.host.permissionRequests.at(-1)?.metadata?.view_sha256) throw new Error("Final report disclosure revoked")
    }
    for (const format of ["html", "markdown"] as const) await expectInterpretationUnavailable(f.render(format))
    expect(f.controlled.base.counts().effects).toBe(1)
  } finally { f.host.permission.beforeReturn = undefined; await f.close() }
})

test("foreign owners, mixed fields and a forged continuation cannot disclose S5 content", async () => {
  const f = await fixture()
  try {
    await expectInterpretationUnavailable(f.read({}, "foreign"))
    await expectInterpretationUnavailable(f.read({ batch_id: "eval-preparation-unknown" }))
    const page = await f.read({ section: "claims", limit: 1 })
    await expectInterpretationUnavailable(f.read({ ...page.navigation.next, report_sha256: "f".repeat(64) }))
    await expectInterpretationUnavailable(f.read({ ...page.navigation.next, section: "sources" }))
    await expectInterpretationUnavailable(f.read({ original_result_text: "caller-import" }))
    await expectInterpretationUnavailable(f.read({ authority: true }))
    await expect(f.host.invoke("insights", { operation: "evaluation-status", section: "claims" }, "owner")).rejects.toThrow("Interpretation fields")
    for (const operation of ["publish-evaluation", "import-interpretation", "execute-evaluation"])
      await expect(f.host.invoke("insights", { operation, batch_id: f.report.batch_id }, "owner")).rejects.toThrow()
    expect(f.controlled.base.counts().effects).toBe(1)
  } finally { await f.close() }
})

test("an older report does not disclose the existence of a later restricted interpretation", async () => {
  const f = await fixture()
  const later = publicationFixture(f.state, { session_id: "owner", agent: "author" }, { authorityPath: join(f.host.directory, "later-authority.sqlite") })
  try {
    const before = await f.read({ section: "overview" })
    later.interpretation.prior_interpretations.push({ report_id: f.report.report_id, report_sha256: f.report.report_sha256,
      relation: "contests", reason: "Controlled later evidence limits the earlier conclusion." })
    await later.execute()
    const revised = await later.publish()
    const withoutUnion = new EvaluatorInterpretations(f.state.learning.automatic.history, f.state.learning.populations,
      { authorize: later.authorize, resolve: later.resolve })
    await expect(withoutUnion.read(later.actor, { operation: "evaluation-interpretation", batch_id: revised.batch_id }))
      .rejects.toThrow("union authority unavailable")
    expect(f.state.learning.automatic.history.get(f.report.batch_id, "owner").state).toBe("stale")
    f.host.permission.beforeReturn = async () => {
      if (f.host.permissionRequests.at(-1)?.resources?.some((resource: string) => resource.includes("population:" + later.population.population_id)))
        throw new Error("Later interpretation source denied")
    }
    const after = await f.read({ section: "overview" })
    expect(after).toEqual(before)
    expect(after.revision_status).toBe("not-assessed-by-this-view")
    await expectInterpretationUnavailable(f.read({ batch_id: revised.batch_id }))
    await expectInterpretationUnavailable(f.host.invoke("insights", { operation: "evaluation-interpretations" }, "owner"))
  } finally { later.close(); f.host.permission.beforeReturn = undefined; await f.close() }
})

test("source and final-grant exceptions expose no original detail, cause, count or continuation", async () => {
  const f = await fixture()
  try {
    for (const phase of ["file", "source", "final"]) {
      let denied = false
      f.host.permission.beforeReturn = async () => {
        const request = f.host.permissionRequests.at(-1)
        const matching = phase === "file" ? !request.metadata
          : phase === "final" ? !!request.metadata?.view_sha256
          : request.resources?.some((resource: string) => resource.includes(":record:"))
        if (matching) {
          denied = true
          throw Object.assign(new Error("Hidden source count=1779; cursor=secret; original=private"), {
            content: "private original", count: 1779, cursor: "secret", cause: new Error("private cause"),
          })
        }
      }
      await expectInterpretationUnavailable(f.read({ section: "overview" }))
      expect(denied).toBe(true)
    }
  } finally { f.host.permission.beforeReturn = undefined; await f.close() }
})

test("an empty registered interpretation list still requires a final exact-response decision", async () => {
  const host = await registeredLoom()
  try {
    const path = join(host.directory, "state", "loom", "actions-v1", digest({ project: "tool-help", canonical: host.directory }))
    const read = () => host.tools.get("insights").execute({ operation: "evaluation-interpretations", limit: 1 },
      { sessionID: "owner", agent: "author", messageID: "empty-list", id: "empty-list", signal: new AbortController().signal })
    const output = await read(), page = JSON.parse(output.content).result
    expect(page.items).toEqual([]); expect(page.next_before).toBeNull()
    const final = host.permissionRequests.at(-1)
    expect(new Set(final.resources)).toEqual(new Set([join(path, "ledger.sqlite"), join(path, "learning.sqlite")]))
    expect(final.metadata.view_sha256).toBe(createHash("sha256").update(output.content).digest("hex"))
    host.permission.beforeReturn = async () => {
      if (host.permissionRequests.at(-1)?.metadata?.view_sha256) throw new Error("Hidden empty-list disclosure denied")
    }
    await expectInterpretationUnavailable(read())
    expect(host.sessionCreates).toEqual([]); expect(host.sessionPrompts).toEqual([])
  } finally { host.permission.beforeReturn = undefined; await host.close() }
})

test("caller cancellation wins over a racing private source or final-grant exception", async () => {
  const f = await fixture()
  try {
    for (const phase of ["source", "final"]) {
      const controller = new AbortController(), reason = new Error("Controlled caller cancellation")
      let aborted = false
      f.host.permission.beforeReturn = async () => {
        const request = f.host.permissionRequests.at(-1)
        if (phase === "final" ? !!request.metadata?.view_sha256
          : request.resources?.some((resource: string) => resource.includes(":record:"))) {
          aborted = true
          controller.abort(reason)
          throw Object.assign(new Error("Private source text raced with cancellation"), { cause: new Error("Private owner cause") })
        }
      }
      const failure = await f.host.tools.get("insights").execute({ operation: "evaluation-interpretation",
        batch_id: f.report.batch_id, section: "overview" },
      { sessionID: "owner", agent: "author", messageID: "cancelled-read", id: "cancelled-read", signal: controller.signal })
        .then(() => undefined, (error: unknown) => error)
      expect(aborted).toBe(true)
      expect(failure).toBe(reason)
      expect(failure.message).toBe("Controlled caller cancellation")
      expect(failure.cause).toBeUndefined()
    }
    expect(f.controlled.base.counts().effects).toBe(1)
  } finally { f.host.permission.beforeReturn = undefined; await f.close() }
})

test.each(["contributor", "population", "original"] as const)("registered S5 inherited %s denial precedes protected report hydration", async deniedScope => {
  const actor = { session_id: "s", agent: "author" }
  const host = await registeredLoom([], { beforeSetup: directory => writeFile(join(directory, ".loom.yaml"),
    "agents: {}\ninstructions: {enabled: false}\nledger: {capture: off}\nlearning: {coalesce-ms: 60000}\n") })
  const state = openState(join(host.directory, "state", "loom", "actions-v1", digest({ project: "tool-help", canonical: host.directory })))
  const fixtures: ReturnType<typeof publicationFixture>[] = []
  try {
    for (const id of ["s", "protected-child"]) host.sessions.set(id, { id, ...(id === "s" ? {} : { parentID: "s" }),
      agent: "author", projectID: "tool-help", location: { directory: host.directory } })
    const automatic = state.learning.automatic
    const dispatch = automatic.dispatches.begin(actor, { session_id: "s", message_id: "parent-message", call_id: "owned-child" },
      "author", digest("Owned engineering work"))
    automatic.dispatches.bind(dispatch.dispatch_id, { id: "protected-child", parentID: "s", agent: "author" })
    automatic.dispatches.prompt(dispatch.dispatch_id, "protected-child", "child-input")
    const child = state.store.record({ session_id: "protected-child", agent: "author" }, undefined,
      { kind: "concern", statement: "Protected child finding retained by a later root-only interpretation." })
    automatic.dispatches.settle("protected-child", "child-input")
    const publish = async (record: typeof child, sourceSession: string, previous?: Awaited<ReturnType<ReturnType<typeof publicationFixture>["publish"]>>) => {
      const subject = automatic.subjects.establish(actor, { target: { kind: "session", id: "s" }, question: "Inspect ordinary work." })
      const original = automatic.sources.retrospectiveOriginal("ledger-record", record.id, sourceSession, "s")!.ref
      const controlled = publicationFixture(state, actor, { manifest: state.learning.populations.fromSources(subject, [original]),
        claims: 1, authorityPath: join(host.directory, "authority-" + fixtures.length + ".sqlite") })
      fixtures.push(controlled)
      if (previous) controlled.interpretation.prior_interpretations.push({ report_id: previous.report_id,
        report_sha256: previous.report_sha256, relation: "context", reason: "Retain the earlier unresolved child finding." })
      await controlled.execute()
      return { controlled, report: await controlled.publish() }
    }
    const prior = await publish(child, "protected-child")
    const root = state.store.record(actor, undefined, { kind: "result", statement: "Later root evidence." })
    const next = await publish(root, "s", prior.report)
    const memberScopes = new Map([[prior.controlled.population.population_id, "session:protected-child:record:" + encodeURIComponent(child.id)],
      [next.controlled.population.population_id, "session:s:record:" + encodeURIComponent(root.id)]])
    const memberResources = new Set([...memberScopes.values()].flatMap(scope => ["loom:evidence:discover:" + scope,
      `loom:evidence:inspect:${scope}:view:record-full`, `loom:evidence:disclose:${scope}:view:record-full:recipient:s`]))
    const populationID = prior.controlled.population.population_id
    const matches = (resource: string) => deniedScope === "contributor"
      ? resource.includes("session:protected-child:") && resource.includes(":view:engineering-history")
      : deniedScope === "population" ? resource.includes("population:" + populationID)
        : resource.includes("session:protected-child:record:" + child.id + ":")
    const calls = [
      { operation: "evaluation-interpretation", batch_id: next.report.batch_id },
      { operation: "evaluation-interpretations", limit: 1 },
      { operation: "evaluation-prior-source", report_id: prior.report.report_id, report_sha256: prior.report.report_sha256,
        member_key: prior.controlled.population.manifest.members[0]!.key, source_index: 0 },
    ]
    const events: string[] = [], nativePopulation = EvaluationStore.prototype.retrospectivePopulation
    const population = spyOn(EvaluationStore.prototype, "retrospectivePopulation").mockImplementation(function(this: EvaluationStore, ...args) {
      if (args[0] === populationID) events.push("protected-population")
      return nativePopulation.apply(this, args)
    })
    let memberVisits = 0, fullUnion = false, firstReport: { memberVisits: number; fullUnion: boolean } | undefined
    const nativeReports = EvaluationStore.prototype.readEvaluatorInterpretations
    const reports = spyOn(EvaluationStore.prototype, "readEvaluatorInterpretations").mockImplementation(function(this: EvaluationStore, ...args) {
      firstReport ??= { memberVisits, fullUnion }
      return nativeReports.apply(this, args)
    })
    try {
      for (const input of calls) {
        events.length = 0; reports.mockClear()
        host.permission.beforeReturn = async request => {
          if (request.resources?.some(matches)) { events.push("denied"); throw new Error("Protected inherited source denied") }
        }
        await expectInterpretationUnavailable(host.invoke("insights", input))
        expect(events).toContain("denied")
        expect(reports).not.toHaveBeenCalled()
        // Source IDs/views are read from an already contributor-authorized
        // manifest; neither that manifest nor any report may precede its gate.
        if (deniedScope !== "original") expect(events).not.toContain("protected-population")
      }
      events.length = 0
      host.permission.beforeReturn = async request => {
        if (request.resources?.some(matches)) events.push("allowed")
        memberVisits += request.resources?.filter((resource: string) => memberResources.has(resource)).length ?? 0
        if ([...memberResources].every(resource => request.resources?.includes(resource))) fullUnion = true
      }
      const page = (await host.invoke("insights", calls[0]!)).result
      expect(page.report_id).toBe(next.report.report_id)
      expect(events).toContain("allowed")
      expect(reports).toHaveBeenCalled()
      expect(firstReport).toEqual({ memberVisits: memberResources.size, fullUnion: true })
      if (deniedScope !== "original") expect(events.indexOf("allowed")).toBeLessThan(events.indexOf("protected-population"))
      expect(host.permissionRequests.at(-1).resources.some(matches)).toBe(true)
      expect(host.permissionRequests.at(-1).metadata.view_sha256).toMatch(/^[a-f0-9]{64}$/)
      // Collecting another population may await native policy. Its complete
      // union must detect an earlier member revoked during that collection.
      reports.mockClear()
      const populations = new Set<string>()
      let firstScope: string | undefined, revoked = false
      host.permission.beforeReturn = async request => {
        for (const [id, scope] of memberScopes) if (request.resources?.includes("loom:evidence:discover:population:" + encodeURIComponent(id))) {
          populations.add(id); firstScope ??= scope
          if (populations.size === 2) revoked = true
        }
        if (revoked && request.resources?.includes(`loom:evidence:disclose:${firstScope}:view:record-full:recipient:s`))
          throw new Error("Earlier member revoked while collecting another population")
      }
      await expectInterpretationUnavailable(host.invoke("insights", calls[0]!))
      expect(populations.size).toBe(2)
      expect(revoked).toBe(true)
      expect(reports).not.toHaveBeenCalled()
      expect(host.sessionCreates).toEqual([]); expect(host.sessionPrompts).toEqual([])
    } finally { population.mockRestore(); reports.mockRestore() }
  } finally { host.permission.beforeReturn = undefined; for (const fixture of fixtures) fixture.close(); state.close(); await host.close() }
})
