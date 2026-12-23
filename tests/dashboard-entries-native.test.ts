import { test, expect, setSystemTime } from "bun:test"
import { workReference } from "../src/collaboration.js"
import { Observer } from "../src/context.js"
import { CATALOG_HEADER } from "../src/dashboard-listener.js"
import type { Actor } from "../src/model.js"
import { entriesOf, FakeNode, json, openTab as openSharedTab, until, withSite, withinNode as within, type Intercept, type Tab, titleOf, named, NO_TITLE } from "./helpers/fake-browser.js"
import { nativeInventory } from "./helpers/fake-native-inventory.js"
import { rawRow } from "./helpers/retained-owner.js"
import { activityFixture } from "./helpers/recorded-activity-fixtures.js"
import type { RouteSite } from "./helpers/route-site.js"

// ADR-007 on the page (t3-5): the real page script, the real listener, the real Session journal and entry owner, the real Plan
// route and the real handle codec over a real Store and ledger. Only the native Session reads and the browser are simulated.
// Rows are written through the Store's own operations (or raw, for what the Store never writes). Numbers name the ADR's
// "Confirmation" cases. Every case that mutates an answer starts from the owner's real answer and changes one thing.
//
// The routes are the production composition of ARS-025 section 12: tracking is OFF (no key is lent), so the real answers never carry a task link (section 11.3) nor
// another Session's question link and its copied choice (section 4.4), and the rail lists roots only (section 2). The page is served with NO restating of the owner's
// answers (`bridge: false`). The behaviour of the page on a link the owner would send only with tracking on is exercised through the explicit contract fixtures of
// "Tracked answers" below, each case naming its own: they are not evidence that the owner sends those answers.
const openTab = (origin: string, intercept?: Intercept, viewport = 1280, transform?: (script: string) => string) => openSharedTab(origin, intercept, viewport, transform, { bridge: false })

const actor = (session: string, agent = "coder"): Actor => ({ session_id: session, agent })
const iso = (seconds: number) => new Date(Date.UTC(2026, 11, 10, 12, 0, 0) + seconds * 1000).toISOString()
const at = <T>(time: string, work: () => T): T => { setSystemTime(new Date(time)); try { return work() } finally { setSystemTime() } }
const observers = new WeakMap<object, Observer>()
/** One tool call through the real observer, started at `time` and finished a second later. */
function call(site: RouteSite, session: string, agent: string, id: string, tool = "bash", time = 0, status: "completed" | "error" = "completed") {
  if (!observers.has(site)) observers.set(site, new Observer(site.store))
  const observer = observers.get(site)!
  const event = { sessionID: session, agent, messageID: `message-${id}`, id, tool, input: { command: "INPUT-SECRET" } }
  const started = at(iso(time), () => observer.before(event as never))
  const finished = at(iso(time + 1), () => observer.after({ ...event, status, ...(status === "completed" ? { result: { content: "RESULT-SECRET" } } : { error: { message: "ERROR-SECRET" } }) } as never, true))
  return { started: started!, finished: finished! }
}
/** DS-004 "Isolated Part A": the fixed end of the coverage note, identical for every Session. */
const DISPATCH_COVERAGE = "Dispatch prompt unavailable. Return unavailable. Dispatch calls aren't linked to child Sessions. Host outcomes describe tool calls, not whether the assigned work succeeded."
const DISPATCH_START = "Tool call · Dispatch started"
const observerOf = (site: RouteSite) => { if (!observers.has(site)) observers.set(site, new Observer(site.store)); return observers.get(site)! }
const hostEvent = (session: string, agent: string, id: string, tool: string) => ({ sessionID: session, agent, messageID: `message-${id}`, id, tool, input: { command: "INPUT-SECRET" } })
/** Only the host's start of a call, as the real observer records it; `finish` records only its end. Each takes the recorded time in seconds. */
const begin = (site: RouteSite, session: string, agent: string, id: string, tool: string, time: number) =>
  at(iso(time), () => observerOf(site).before(hostEvent(session, agent, id, tool) as never))
const finish = (site: RouteSite, session: string, agent: string, id: string, tool: string, time: number, status: "completed" | "error" = "completed") =>
  at(iso(time), () => observerOf(site).after({ ...hostEvent(session, agent, id, tool), status, ...(status === "completed" ? { result: { content: "RESULT-SECRET" } } : { error: { message: "ERROR-SECRET" } }) } as never, true))
const claim = (site: RouteSite, session: string, time: number, statement: string, agent = "coder", kind: "claim" | "result" | "concern" = "claim") =>
  at(iso(time), () => site.store.record(actor(session, agent), undefined, { kind, statement }))
const classify = (site: RouteSite, id: string) => site.db.query("UPDATE ledger SET data=json_set(data,'$.data.semantic_v1',json('{}')) WHERE id=?").run(id)

/** One tool call and a QA that cites the call's finish, then `fillers` newer claims, all in `ses_0`: newest first, the call and the QA end the journal, far below its heading. */
function journey(site: RouteSite, fillers = 45) {
  for (let i = 0; i < fillers; i++) claim(site, "ses_0", 200 + i, `Filler ${i}`)
  const pair = call(site, "ses_0", "coder", "c1", "bash", 100, "error")
  const qa = at(iso(110), () => site.store.record(actor("ses_0", "reviewer"), undefined,
    { kind: "qa", statement: "Boundary case at ttl=0 is not handled", verdict: "fail", artifact_refs: ["tests/cache.test.ts"], evidence_ids: [pair.finished.id] }))
  return { pair, qa }
}

const sessions = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `ses_${i}` }))
const state = (tab: Tab) => tab.history.state as Record<string, any>
const detailOf = (tab: Tab, index: number) => within(entriesOf(tab)[index]!, "div", "detail")!
const buttonOf = (tab: Tab, index: number) => within(entriesOf(tab)[index]!, "button")!
const phaseButtonOf = (tab: Tab, index: number, label: string) =>
  entriesOf(tab)[index]!.descendants().find(node => node.tag === "button" && node.textContent === label)!
const controlledDetailOf = (tab: Tab, button: FakeNode) => tab.dom.get(button.getAttribute("aria-controls")!)
const kindsOf = (tab: Tab) => entriesOf(tab).map(item => within(item, "span", "kind")!.textContent)
const anchorsIn = (node: FakeNode) => node.descendants().filter(item => item.tag === "a")
const entryPosts = (tab: Tab) => tab.sent.filter(request => request.path === "/catalog/session/entry")
const timelinePosts = (tab: Tab) => tab.sent.filter(request => request.path === "/catalog/session/timeline")

async function openSession(tab: Tab, label: string, count: number) {
  await until("list", () => tab.dom.labels().length > 0)
  tab.open(label)
  await until(`${label} journal`, () => tab.dom.views()[0] === "session" && titleOf(tab.dom.get("h-session")) === label && (count < 0 || entriesOf(tab).length === count))
}
/** Opens the entry at `index` with its disclosure button and waits for its detail. */
async function openEntry(tab: Tab, index: number) {
  buttonOf(tab, index).focus() // A browser focuses a button it is clicked on; the simulated one does not.
  buttonOf(tab, index).click()
  await until(`entry ${index}`, () => buttonOf(tab, index).getAttribute("aria-expanded") === "true" && !detailOf(tab, index).hidden && detailOf(tab, index).getAttribute("aria-busy") === null)
}
async function openEveryEntryDetail(tab: Tab) {
  for (const [row, item] of entriesOf(tab).entries()) {
    for (const button of item.descendants().filter(node => node.tag === "button")) {
      const panel = tab.dom.get(button.getAttribute("aria-controls")!)
      button.focus()
      button.click()
      await until(`detail ${row}:${button.textContent}`, () =>
        button.getAttribute("aria-expanded") === "true" && !panel.hidden && panel.getAttribute("aria-busy") === null)
    }
  }
}
const post = async (origin: string, path: string, body: object) =>
  (await fetch(`${origin}${path}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", [CATALOG_HEADER]: "1" }, body: JSON.stringify(body) })).json() as Promise<any>
/** The owner's real answer for a route, changed by `change`; any other route is left alone. */
const mutate = (origin: string, route: string, change: (body: any) => any): Intercept => (path, body) => {
  if (path !== route) return
  return fetch(`${origin}${path}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", [CATALOG_HEADER]: "1" }, body })
    .then(async real => json(change(await real.json())))
}
const plainFailure = (tab: Tab) => {
  expect(tab.dom.views()).toEqual(["unavailable"])
  expect(tab.dom.text("down-text")).toBe("Loom gave an unexpected answer (status 200).")
}

// ---- A tracking instance: one isolated contract fixture per test ---------------------------------------------------------------------------------------------------
// The production composition has tracking OFF (no key is lent), so its answers carry no task link (ARS-025 section 11.3) and no question link of another Session with its
// copied choice (section 4.4). A test of the page on those links serves the answers of a TRACKING instance instead, and the instance is one mode for the whole test: every
// retained Timeline page, entry, Related Actions, Plan and Recorded activity answer it serves says `tracking: true`, with an attribution on every fact, note, entry, tie and Action (section 12.3:
// the presentation is decided once and never flips). Each answer is the owner's own answer for the very request, with only what tracking adds set: the attribution (the
// weakest, "provisional", unless the test names an entry as matched, which is "best-effort"), the task links a test names, and the question link and copied choice it names.
// The Session and entry handles the links hold are the ones the real routes issued (`handleOf`, `factOf`), so a link opens a real entry. It shows how the page behaves when
// such answers are sent; it does not show that the owner sends them (tests/entry-question-link-native.test.ts owns the owner's rules for the question link).
//
// What a test varies besides that is the real state of the Store, never the fixture: a question is restricted with `classify`, and the fixture only follows the ledger, as the
// owner does (section 4.4: a restricted question gives `question: null` and no copied choice, while the answer's own text and reason stay). The tracking-off control of the
// same links is a separate test over the real routes, with no fixture.
const ACTIONS = "/catalog/session/actions", PLAN = "/catalog/session/plan", ENTRY = "/catalog/session/entry", TIMELINE = "/catalog/session/timeline", STATISTICS = "/catalog/session/statistics"
/** The handle the owner issued for the root titled `title`, read from its own rail (outside the tab, so it adds no request to it). */
const handleOf = async (origin: string, title: string): Promise<string> => (await post(origin, "/catalog/sessions", {})).rows.find((row: any) => row.title === title).handle
/** The first fact of `kind` in a Session's retained Timeline, read page by page from the owner's own route. */
async function factOf(origin: string, handle: string, kind: string): Promise<{ entry: string; recorded_at: string }> {
  for (let continuation: string | undefined, pages = 0; pages < 20; pages++) {
    const page = await post(origin, TIMELINE, continuation === undefined ? { handle } : { handle, continuation })
    const found = page.occurrences.find((item: any) => item.occurrence === "fact" && item.fact.kind === kind)
    if (found) return { entry: found.fact.entry, recorded_at: found.fact.recorded_at }
    if (page.continuation === null) break
    continuation = page.continuation
  }
  throw new Error(`no ${kind} fact in the Session`)
}
type TaskLinks = Record<string, { session: string; entry: string }>
type TrackingInstance = {
  /** Task ID to the entry of its deciding report, as the Plan's `last_report.entry`. */
  links?: TaskLinks
  /** Entry handles whose attribution is "best-effort" (a matched mark); every other entry is "provisional". */
  matched?: string[]
  /** An answer entry whose question is in another Session: the copied choice and the link to it, while the question (the ledger row `id`) is not restricted. */
  question?: { id: string; label: string; link: { session: string; entry: string; recorded_at: string } }
  /** Changes the Plan answer, for a test that corrupts it. */
  shape?: (answer: any) => void
}
function trackingInstance(origin: string, site: RouteSite, options: TrackingInstance = {}): Intercept {
  const matched = new Set(options.matched ?? [])
  const attribution = (entry: string) => matched.has(entry) ? "best-effort" : "provisional"
  const restricted = (id: string) => (site.db.query("SELECT json_extract(data,'$.data.semantic_v1') AS mark FROM ledger WHERE id=?").get(id) as { mark: unknown } | null)?.mark != null
  return (path, body) => {
    if (path !== TIMELINE && path !== ENTRY && path !== ACTIONS && path !== PLAN && path !== STATISTICS) return
    const request = JSON.parse(body)
    return post(origin, path, request).then(answer => {
      if (answer.status !== undefined) return json(answer) // unavailable and changed carry no mode
      // The Session's recorded activity (section 7) is a tracking body too: the shared fixture of a tracking instance, for the Session the owner named.
      if (path === STATISTICS) return json({ ...activityFixture("valid/inclusive-tracking.json"), session: answer.session })
      if (path === TIMELINE) {
        if (answer.scope !== "retained") throw new Error("the tracking instance serves retained pages: another scope would mix its mode with the owner's")
        return json({ ...answer, tracking: true, occurrences: answer.occurrences.map((item: any) => item.occurrence === "fact" ? { ...item, attribution: attribution(item.fact.entry) } : { ...item, attribution: "provisional" }) })
      }
      if (path === ENTRY) {
        const question = options.question
        const linked = question !== undefined && answer.entry.kind === "answer" && !restricted(question.id)
        return json({ ...answer, entry: { ...answer.entry, attribution: attribution(request.entry), ...(linked ? { text: question.label, question: { session: question.link.session, entry: question.link.entry, kind: "question", recorded_at: question.link.recorded_at } } : {}) } })
      }
      if (path === ACTIONS) return json({ ...answer, tracking: true, actions: answer.actions.map((item: any) => ({ ...item, ties: item.ties.map((tie: any) => ({ ...tie, attribution: "provisional" })) })) })
      const links = options.links ?? {}
      const nodes = answer.plan.nodes.map((node: any) => links[node.id] && node.progress?.last_report ? { ...node, progress: { ...node.progress, last_report: { ...node.progress.last_report, entry: links[node.id] } } } : node)
      const tracked = { ...answer, tracking: true, action: { ...answer.action, attribution: "provisional" }, plan: { ...answer.plan, nodes } }
      options.shape?.(tracked)
      return json(tracked)
    })
  }
}

test("the retained journal's list says the tool, host outcome, skill, lens and the start of each agent's text, and keeps each phase detail on its button", async () => {
  await withSite(nativeInventory(sessions(2)), async (origin, site) => {
    const pair = call(site, "ses_0", "coder", "c1", "bash", 0, "error")
    at(iso(10), () => site.store.observe(actor("ses_0", "coder"), undefined, { phase: "skill-load-result", skill_id: "systematic-debugging", registered_content_present: true }))
    at(iso(11), () => site.store.observe(actor("ses_0", "reviewer"), undefined, { phase: "companion-load-result", skill_id: "software-engineering", lens: "qa" }))
    const long = "Result: " + "word ".repeat(80)
    claim(site, "ses_0", 12, long, "coder", "result")
    at(iso(20), () => site.store.record(actor("ses_0", "reviewer"), undefined, { kind: "qa", statement: "Boundary case at ttl=0", verdict: "fail", artifact_refs: ["tests/cache.test.ts", "<b>x</b>"], evidence_ids: [pair.finished.id] }))
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 5)
    expect(kindsOf(tab)).toEqual(["QA", "Result", "Review lens loaded", "Skill loaded", "Tool call · bash"]) // Newest first.
    const [qa, result, lens, skill, callText] = entriesOf(tab).map(item => within(item, "div", "what")!.textContent)
    expect([callText, skill, lens]).toEqual(["Tool: bash", "Skill requested: systematic-debugging", "Lens: QA · Skill: software-engineering"])
    expect(entriesOf(tab)[4]!.textContent).toContain("Host outcome: error.")
    // A text of more than 200 code points is marked as an excerpt; the QA's verdict is the agent's own.
    expect(result).toContain(long.slice(0, 200))
    expect(result).not.toContain(long.slice(0, 210))
    expect(result).toContain("Excerpt: the start of the text, shortened")
    expect(qa).toBe("Verdict: fail · as reported by the agent" + "Boundary case at ttl=0")
    expect(tab.dom.text("announce")).toBe("Session. 6 entries shown.")
    // Set apart, and named in text: a call the host says ended in error and a verdict of fail the agent reported. The rest are not.
    expect(entriesOf(tab).map(item => within(item, "div", "entry warn") !== undefined)).toEqual([true, false, false, false, true])
    // The paired call retains separate start and finish disclosures; every other row has its own entry disclosure.
    const buttons = entriesOf(tab).map((_, index) => buttonOf(tab, index))
    expect(entriesOf(tab)[4]!.descendants().filter(node => node.tag === "button").map(button => button.textContent))
      .toEqual(["Start details", "Finish details"])
    expect(buttons.slice(0, 4).map(button => button.textContent)).toEqual(Array(4).fill("Entry details"))
    expect(buttons.slice(0, 4).map(button => button.getAttribute("aria-labelledby")))
      .toEqual(buttons.slice(0, 4).map(button => `${button.id} ek-${button.id.slice(3)}`))
    expect(entriesOf(tab).flatMap(item => item.descendants().filter(node => node.tag === "div" && node.classList.contains("detail")).map(node => node.hidden)))
      .toEqual(Array(6).fill(true))
    const before = tab.history.index
    // Open the QA entry: an inline disclosure, no history entry, focus kept on its own button.
    await openEntry(tab, 0)
    expect(tab.history.index).toBe(before)
    expect(tab.dom.active).toBe(buttonOf(tab, 0))
    const detail = detailOf(tab, 0)
    const text = detail.textContent
    expect(text).toContain("Loom's record of this step (some stored fields are not shown)")
    expect(text).toContain("Text as recorded")
    expect(text).toContain("Boundary case at ttl=0")
    expect(text).toContain("Verdict: fail · the agent's own verdict, not verified")
    expect(text).toContain("References, unverified (shown as text, never opened)")
    expect(within(detail, "li", "text")!.textContent).toBe("tests/cache.test.ts")
    expect(text).toContain("Only cited records from this Session are linked here.")
    expect(anchorsIn(detail).map(link => link.textContent.split(" · ")[0])).toEqual(["Tool finished"])
    expect(text).not.toMatch(/INPUT-SECRET|RESULT-SECRET|ERROR-SECRET/)
    expect(state(tab).open).toHaveLength(1)
    expect(JSON.stringify(tab.history.entries)).not.toMatch(/ses_|Boundary/) // Handles only: no text and no native ID in history.
    // The tool's own entries: the host status, the fixed pairing wording and the fingerprint wording, never a fingerprint or content.
    const callButtons = entriesOf(tab)[4]!.descendants().filter(node => node.tag === "button")
    const finishButton = callButtons[1]!
    finishButton.focus()
    finishButton.click()
    await until("finish phase detail", () => {
      const panel = tab.dom.get(finishButton.getAttribute("aria-controls")!)
      return !panel.hidden && panel.getAttribute("aria-busy") === null
    })
    const finishDetail = tab.dom.get(finishButton.getAttribute("aria-controls")!)!
    const finishedText = finishDetail.textContent
    expect(finishedText).toContain("Host status: error")
    expect(finishedText).toContain("It says nothing about whether a task or an assignment succeeded.")
    expect(finishedText).toContain("Loom matched this to its start when it recorded it.")
    expect(finishedText).toContain("Loom kept a fingerprint of the input and of the result (or error), not their content.")
    expect(anchorsIn(finishDetail).map(link => link.textContent.split(" · ")[0])).toEqual(["Tool started"])
    const startButton = callButtons[0]!
    startButton.focus()
    startButton.click()
    await until("start phase detail", () => {
      const panel = tab.dom.get(startButton.getAttribute("aria-controls")!)
      return !panel.hidden && panel.getAttribute("aria-busy") === null
    })
    const startDetail = tab.dom.get(startButton.getAttribute("aria-controls")!)!
    expect(startDetail.textContent).toContain("Loom kept a fingerprint of the input, not the input.")
    expect(anchorsIn(startDetail).map(link => link.textContent.split(" · ")[0])).toEqual(["Tool finished"])
    await openEntry(tab, 3)
    expect(detailOf(tab, 3).textContent).toContain("Included the installed skill text when Loom checked.")
    expect(detailOf(tab, 3).textContent).toContain("Loom kept a fingerprint of the returned content, not the content.")
    await openEntry(tab, 2)
    expect(detailOf(tab, 2).textContent).toContain("Loom kept a fingerprint of the lens content, not the content.")
    expect(state(tab).open).toHaveLength(5)
    // Closing is the same button, and forgets the entry in history state.
    buttonOf(tab, 0).click()
    expect(buttonOf(tab, 0).getAttribute("aria-expanded")).toBe("false")
    expect(detailOf(tab, 0).hidden).toBe(true)
    expect(state(tab).open).toHaveLength(4)
    expect(tab.history.index).toBe(before)
    const everything = tab.dom.all().join("\n")
    for (const leaked of ["ses_0", "ses_1", "record_id", "INPUT-SECRET", "RESULT-SECRET", "ERROR-SECRET", "sha256"]) expect(everything).not.toContain(leaked)
  })
})

test("13 hostile and oversized text in every shown field is only ever text: no markup, link target or address, whole in the detail, bidirectionally isolated, wrapping at any character", async () => {
  const hostileText = `<img src=x onerror=alert(1)> <a href="javascript:alert(1)">go</a> javascript:alert(1) ‮evil⁦⁩ NUL:\u0000 C0:\u0001\u001b[31m</script>`
  const huge = "x".repeat(120000) // Longer than the Store's own write limit for a statement (16,000): a row from elsewhere, within the read bound.
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    claim(site, "ses_0", 0, hostileText)
    rawRow({ db: site.db }, { session: "ses_0", kind: "result", at: iso(1), data: { statement: huge, evidence_ids: [], artifact_refs: [] } })
    // A tool and a skill whose IDs are whatever the host called them: arbitrary text, up to the record bound.
    const tool = call(site, "ses_0", "coder", "c1", hostileText + huge.slice(0, 5000), 2)
    rawRow({ db: site.db }, { session: "ses_0", kind: "observation", at: iso(5), data: { phase: "skill-load-result", skill_id: hostileText } })
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 4)
    for (let index = 0; index < 4; index++) await openEntry(tab, index)
    // The list: authored text only as an excerpt of 200 code points; a tool or skill ID verbatim in a bdi.
    const listed = entriesOf(tab).map(item => within(item, "div", "what")!)
    // Newest first: the skill, the tool call, the result, the claim.
    expect(within(listed[0]!, "bdi")!.textContent).toBe(hostileText)
    expect(within(listed[1]!, "bdi")!.textContent).toBe(hostileText + huge.slice(0, 5000))
    expect(within(listed[2]!, "p", "text")!.textContent).toBe("x".repeat(200))
    expect(within(listed[3]!, "p", "text")!.textContent).toBe([...hostileText].slice(0, 200).join(""))
    // The detail: the whole text, never cut or normalized, in an isolated block.
    expect(within(detailOf(tab, 3), "p", "text")!.textContent).toBe(hostileText)
    const whole = within(detailOf(tab, 2), "p", "text")!
    expect(whole.textContent).toBe(huge)
    expect(whole.getAttribute("dir")).toBe("auto")
    expect(within(detailOf(tab, 1), "bdi")!.textContent).toBe(hostileText + huge.slice(0, 5000))
    const finishButton = entriesOf(tab)[1]!.descendants().find(node => node.tag === "button" && node.textContent === "Finish details")!
    const finishPanel = tab.dom.get(finishButton.getAttribute("aria-controls")!)
    finishButton.focus()
    finishButton.click()
    await until("hostile finish detail", () => !finishPanel.hidden && finishPanel.getAttribute("aria-busy") === null)
    expect(finishPanel.textContent).toContain(hostileText + huge.slice(0, 5000))
    // Nothing in the page is markup, a script, an image or an address made of the text.
    const nodes = tab.dom.root.descendants()
    expect(nodes.filter(node => ["img", "script", "iframe", "object", "embed", "form", "input"].includes(node.tag))).toEqual([])
    expect(nodes.filter(node => node.tag === "a").every(node => ["/", "#main"].includes(node.getAttribute("href")!))).toBe(true) // "#main" is the skip link.
    for (const node of nodes) for (const name of node.attributes.keys()) expect(name.startsWith("on")).toBe(false)
    // Wrapping at any character, with no horizontal scroll: the stylesheet makes every text block and the page break anywhere.
    const style = /<style>([\s\S]*?)<\/style>/.exec(tab.html)![1]!
    expect(style).toMatch(/\.text\{[^}]*overflow-wrap:anywhere/)
    expect(style).toMatch(/\.text\{[^}]*white-space:pre-wrap/)
    expect(style).toMatch(/\.text\{[^}]*unicode-bidi:isolate/)
    expect(style).toMatch(/bdi\{unicode-bidi:isolate\}/)
    expect(style).toMatch(/main\{[^}]*overflow-wrap:anywhere/)
    expect(style).not.toMatch(/overflow-x/)
    expect(tool.finished.id).toBeTruthy()
  })
})

for (const width of [1280, 320]) {
  test(`22 navigation: citing entry, cited entry, named return, Back, Forward restore the reading position, focus and opened entries (${width} px)`, async () => {
    await withSite(nativeInventory(sessions(1)), async (origin, site) => {
      journey(site)
      const tab = await openTab(origin, undefined, width)
      await openSession(tab, "Session 1", 47)
      expect(kindsOf(tab).slice(-2)).toEqual(["QA", "Tool call · bash"]) // Newest first.
      if (width === 320) expect(tab.dom.rendered(tab.dom.links()[0])).toBe(false) // The rail is behind Browse Sessions.
      // The reader is at the end of the journal with the QA entry opened.
      tab.dom.scrollTo(3960)
      const qaIndex = entriesOf(tab).length - 2
      const pairedCallIndex = qaIndex + 1
      await openEntry(tab, qaIndex)
      expect(state(tab).open).toHaveLength(1)
      const place = tab.dom.scrollY
      const link = anchorsIn(detailOf(tab, qaIndex))[0]!
      const posts = entryPosts(tab).length
      link.click()
      // A destination: a new history entry, the target in the same Session journal, opened, focused and announced, with a named return.
      await until("destination", () => tab.dom.visible("return") && entryPosts(tab).length === posts + 1)
      expect(tab.history.index).toBe(2)
      expect(tab.dom.text("return")).toBe("Back to the QA entry")
      expect(titleOf(tab.dom.get("h-session"))).toBe("Session 1")
      const finishButton = phaseButtonOf(tab, pairedCallIndex, "Finish details")
      expect(tab.dom.active).toBe(finishButton)
      expect(tab.dom.text("announce")).toBe("Session. Opened the Tool finished entry.")
      const finishDetail = controlledDetailOf(tab, finishButton)
      await until("target opened", () => !finishDetail.hidden && finishDetail.getAttribute("aria-busy") === null)
      expect(finishDetail.textContent).toContain("Host status: error")
      expect(finishButton.getAttribute("aria-expanded")).toBe("true")
      expect(detailOf(tab, qaIndex).hidden).toBe(true) // The citing entry is another destination's: not carried over.
      expect(state(tab)).toMatchObject({ view: "session", from: "session" })
      // The return names where it leads by handle and by what it returns to, never by title.
      expect(Object.keys(state(tab).via as object).sort()).toEqual(["handle", "name"])
      expect(state(tab).via).toEqual({ handle: state(tab).handle, name: "the QA entry" })
      expect(state(tab).open).toHaveLength(1)
      expect(JSON.stringify(tab.history.entries)).not.toMatch(/ses_|Boundary/)
      // The named return re-reads the journal and the opened entry, and puts the reader back where they were, focus on the link.
      const reads = { timeline: timelinePosts(tab).length, entry: entryPosts(tab).length }
      tab.click("return")
      await until("returned", () => tab.history.index === 1 && !detailOf(tab, qaIndex).hidden && detailOf(tab, qaIndex).getAttribute("aria-busy") === null)
      expect(timelinePosts(tab).length).toBeGreaterThan(reads.timeline)
      expect(entryPosts(tab).length).toBe(reads.entry + 1) // Every return re-reads: the one entry that was opened.
      expect(buttonOf(tab, qaIndex).getAttribute("aria-expanded")).toBe("true")
      expect(detailOf(tab, qaIndex).textContent).toContain("Boundary case at ttl=0 is not handled")
      expect(tab.dom.active).toBe(anchorsIn(detailOf(tab, qaIndex))[0])
      expect(tab.dom.text("announce")).toMatch(/^Session\. /)
      expect(tab.dom.scrollY).toBe(place)
      expect(tab.dom.visible("return")).toBe(false)
      // Ordinary Back to the list and Forward again: the same entry is opened and the same place read, focus on the heading.
      tab.history.back()
      await until("list", () => tab.dom.views()[0] === "list" && tab.history.index === 0)
      tab.history.forward()
      await until("forward", () => tab.history.index === 1 && tab.dom.views()[0] === "session" && !detailOf(tab, qaIndex).hidden && detailOf(tab, qaIndex).getAttribute("aria-busy") === null)
      expect(buttonOf(tab, qaIndex).getAttribute("aria-expanded")).toBe("true")
      expect(tab.dom.text("announce")).toMatch(/^Session\. /)
      // The heading is far above the restored place: focus is on an entry the reader can see, and the place has not moved.
      expect(entriesOf(tab)).toContain(tab.dom.active!)
      expect(tab.dom.rect(tab.dom.active!).bottom).toBeGreaterThan(0)
      // Forward to the destination: its target opened again, read again.
      const priorCallRow = entriesOf(tab)[pairedCallIndex]
      tab.history.forward()
      await until("destination rendered", () => tab.history.index === 2 && entriesOf(tab)[pairedCallIndex] !== priorCallRow)
      const finishAgain = phaseButtonOf(tab, pairedCallIndex, "Finish details")
      const finishAgainDetail = controlledDetailOf(tab, finishAgain)
      await until("destination again", () => tab.history.index === 2 && tab.dom.views()[0] === "session" &&
        !finishAgainDetail.hidden && finishAgainDetail.getAttribute("aria-busy") === null)
      expect(tab.dom.active).toBe(finishAgain)
      expect(finishAgainDetail.textContent).toContain("Host status: error")
      expect(tab.dom.text("return")).toBe("Back to the QA entry")
    })
  })
}

/** Session 2 asks Session 1 a question and Session 1 answers it with a reason: the Answer entry of Session 1 names a question that is in another Session. */
function askAndAnswer(site: RouteSite) {
  const question = at(iso(0), () => site.store.collaboration.ask(actor("ses_1", "architect"), undefined, { question: "Which cache policy?", session_id: "ses_0", blocking: false,
    answer_type: "multi-choice", choices: [{ id: "lru", answer: "LRU-LABEL" }, { id: "ttl", answer: "TTL-LABEL" }] }, { expected_session: "ses_0" }))
  const answer = at(iso(1), () => site.store.collaboration.answer(actor("ses_0", "coder"), { question_id: question.id, choice_id: "ttl", reason: "TTL fits our clock" })).record
  return { question, answer }
}
const TRACKED_COVERAGE = "Loom tracks Session identity only in supported standalone runs"

// The control: the owner as composed, with tracking off. No question link of another Session and no copied choice is ever released (ARS-025 sections 4.4 and 12.3), so
// restricting the question changes nothing; the answerer's own reason stays and the page says why the choice is not shown.
test("with tracking off the owner withholds the question link of another Session and its copied choice, restricted or not, and keeps the answerer's reason", async () => {
  await withSite(nativeInventory(sessions(2)), async (origin, site) => {
    const { question } = askAndAnswer(site)
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 1)
    expect(kindsOf(tab)).toEqual(["Answer"])
    const withheld = async (when: string) => {
      await openEntry(tab, 0)
      const text = detailOf(tab, 0).textContent
      expect(text, when).toContain("The chosen option is shown with its question.")
      expect(text, when).toContain("TTL fits our clock")
      expect(anchorsIn(detailOf(tab, 0)), when).toEqual([])
      expect(tab.dom.all().join("\n"), when).not.toMatch(/TTL-LABEL|LRU-LABEL/)
      expect(tab.dom.all().join("\n"), when).not.toContain(TRACKED_COVERAGE)
      buttonOf(tab, 0).click() // Closed again: the next read is a fresh one.
    }
    await withheld("not restricted")
    classify(site, question.id)
    await withheld("restricted")
  })
})

// The same links on a tracking instance (ARS-025 section 4.4): one fixture, one mode, for the whole test. Restricting the question is the only change between the first read
// and the last, made in the Store; the fixture is never switched off.
test("with tracking on, a link to an entry of another Session follows the answer to its question: the label is learned, the return is named, and a restricted question withholds the copied choice in the same mode", async () => {
  await withSite(nativeInventory(sessions(2)), async (origin, site) => {
    const { question } = askAndAnswer(site)
    const [one, two] = [await handleOf(origin, "Session 1"), await handleOf(origin, "Session 2")]
    const asked = await factOf(origin, two, "question"), answered = await factOf(origin, one, "answer")
    const tab = await openTab(origin, trackingInstance(origin, site, { matched: [asked.entry, answered.entry], question: { id: question.id, label: "TTL-LABEL", link: { session: two, ...asked } } }))
    await openSession(tab, "Session 1", 1)
    expect(kindsOf(tab)).toEqual(["Answer"])
    expect(tab.dom.all().join("\n")).toContain(TRACKED_COVERAGE)
    expect(within(entriesOf(tab)[0]!, "div", "what")!.children).toHaveLength(0) // The list never carries a copied choice's text.
    await openEntry(tab, 0)
    const text = detailOf(tab, 0).textContent
    expect(text).toContain("TTL-LABEL")
    expect(text).toContain("Reason")
    expect(text).toContain("TTL fits our clock")
    const link = anchorsIn(detailOf(tab, 0))[0]!
    expect(link.textContent.split(" · ")[0]).toBe("Question")
    link.click()
    await until("question", () => titleOf(tab.dom.get("h-session")) === "Session 2" && tab.dom.visible("return"))
    expect(tab.dom.text("return")).toBe("Back to the Answer entry in Session " + named("Session 1"))
    expect(kindsOf(tab)).toEqual(["Question"])
    expect(tab.dom.active).toBe(entriesOf(tab)[0])
    await until("question opened", () => !detailOf(tab, 0).hidden && detailOf(tab, 0).getAttribute("aria-busy") === null)
    const asks = detailOf(tab, 0).textContent
    expect(asks).toContain("Which cache policy?")
    expect(asks).toContain("lru: LRU-LABEL")
    expect(asks).toContain("Blocking: no")
    expect(asks).toContain("Asked of: a Session")
    tab.click("return")
    await until("back", () => titleOf(tab.dom.get("h-session")) === "Session 1" && !detailOf(tab, 0).hidden && detailOf(tab, 0).getAttribute("aria-busy") === null)
    expect(tab.dom.active).toBe(anchorsIn(detailOf(tab, 0))[0])
    // The question is restricted afterwards, in the Store only: the next time the answer opens, the instance (still tracking) sends no link and no copied choice, and the
    // wording is fixed.
    classify(site, question.id)
    buttonOf(tab, 0).click(); buttonOf(tab, 0).click() // Close, then open again: a fresh read.
    await until("reopened", () => !detailOf(tab, 0).hidden && detailOf(tab, 0).getAttribute("aria-busy") === null)
    const withheld = detailOf(tab, 0).textContent
    expect(withheld).toContain("The chosen option is shown with its question.")
    expect(withheld).not.toContain("TTL-LABEL")
    expect(withheld).toContain("TTL fits our clock") // The answerer's own reason stays.
    expect(anchorsIn(detailOf(tab, 0))).toEqual([])
    expect(tab.dom.all().join("\n")).not.toMatch(/TTL-LABEL|LRU-LABEL/) // Neither label is on the page any more.
    expect(tab.dom.all().join("\n")).toContain(TRACKED_COVERAGE) // The presentation did not flip.
  })
})

test("19 a task's deciding report opens its exact entry in the reporting Session's journal, reached through its pages, with a named return to the Plan task", async () => {
  await withSite(nativeInventory(sessions(2)), async (origin, site) => {
    // The Plan is Session 1's. Task t1 was reported by Session 2, after 120 other records (three pages); t2 by Session 1 itself.
    // Newest first, the report ends the journal: the 120 fillers are newer than it.
    for (let i = 0; i < 120; i++) claim(site, "ses_1", 300 + i, `Filler ${i}`)
    const action = site.store.create("Fix cache expiry", "g", actor("ses_0"))
    site.store.savePlan(action.id, 0, [{ id: "t1", kind: "task", title: "Repro" }, { id: "t2", kind: "task", title: "Fix" }, { id: "t3", kind: "task", title: "Unreported" }], actor("ses_0", "planner"))
    const plan = site.store.plan(action.id)
    at(iso(200), () => site.store.collaboration.complete(actor("ses_1", "coder"), { work_ref: workReference(site.store.action(action.id), plan, "t1"), statement: "Repro done by Session 2" }))
    at(iso(205), () => site.store.collaboration.complete(actor("ses_0", "coder"), { work_ref: workReference(site.store.action(action.id), plan, "t2"), statement: "Fix done" }))
    at(iso(210), () => site.store.collaboration.reopen(actor("ses_0", "reviewer"), { action_id: action.id, node_id: "t2" }, "Fix does not hold"))
    // The deciding reports link to their entries only on a tracking instance (ARS-025 section 11.3): t1's to Session 2's completion (the reporter is another Session), t2's to
    // Session 1's own reopening. The owner as composed sends no link at all, and the report lines would stand without one.
    const [one, two] = [await handleOf(origin, "Session 1"), await handleOf(origin, "Session 2")]
    const tab = await openTab(origin, trackingInstance(origin, site, { links: { t1: { session: two, entry: (await factOf(origin, two, "completion-reported")).entry }, t2: { session: one, entry: (await factOf(origin, one, "reopened")).entry } } }))
    await openSession(tab, "Session 1", 2)
    tab.click("go-plan")
    await until("plan", () => tab.dom.visible("plan-view") && tab.dom.get("plans").descendants().some(node => node.tag === "a"))
    const taskLinks = anchorsIn(tab.dom.get("plans"))
    expect(taskLinks.map(link => link.textContent.replace(/, recorded .*?(?=, against|$)/, ""))).toEqual(["Completion reported by coder, against Plan revision 1", "Reopening reported by reviewer, against Plan revision 1"])
    expect(tab.dom.get("plans").textContent).toContain("Unreported")
    // The unreported task has no report and so no link; every report line still says it is the agent's own.
    expect(tab.dom.get("plans").textContent.match(/Reported by the agent, not independently checked/g)).toHaveLength(2)
    // t2: the reopening decides the task; Session 1's own journal holds it. A same-Session destination, named "the Plan".
    const second = taskLinks[1]!
    second.click()
    await until("t2 destination", () => tab.dom.visible("return") && tab.dom.visible("timeline-pane"))
    expect(tab.dom.text("return")).toBe("Back to the Plan")
    expect(titleOf(tab.dom.get("h-session"))).toBe("Session 1")
    expect(kindsOf(tab)).toContain("Reopened")
    await until("t2 opened", () => [...entriesOf(tab)].some((_, i) => !detailOf(tab, i).hidden && detailOf(tab, i).getAttribute("aria-busy") === null))
    const reopened = entriesOf(tab).findIndex((_, i) => !detailOf(tab, i).hidden)
    expect(kindsOf(tab)[reopened]).toBe("Reopened")
    expect(detailOf(tab, reopened).textContent).toContain("Fix does not hold")
    expect(detailOf(tab, reopened).textContent).toContain("Work: Fix cache expiry › Fix (t2)")
    expect(tab.dom.active).toBe(entriesOf(tab)[reopened])
    tab.click("return")
    await until("plan again", () => tab.dom.visible("plan-view") && tab.history.index === 2 && anchorsIn(tab.dom.get("plans")).length === 2)
    expect(tab.dom.active).toBe(anchorsIn(tab.dom.get("plans"))[1]) // The task's own link, focused, in the same panel.
    // t1: reported by Session 2, whose journal is three pages long; reading to the report takes every page, then the entry.
    const timeline = timelinePosts(tab).length
    anchorsIn(tab.dom.get("plans"))[0]!.click()
    await until("t1 destination", () => titleOf(tab.dom.get("h-session")) === "Session 2" && tab.dom.visible("return") && entriesOf(tab).length === 121)
    expect(tab.dom.text("return")).toBe("Back to the Plan in Session " + named("Session 1"))
    expect(timelinePosts(tab).length - timeline).toBe(3) // The first page and two continuations, no more.
    expect(kindsOf(tab).at(-1)).toBe("Completion reported")
    expect(tab.dom.active).toBe(entriesOf(tab).at(-1))
    await until("t1 opened", () => !detailOf(tab, 120).hidden && detailOf(tab, 120).getAttribute("aria-busy") === null)
    expect(detailOf(tab, 120).textContent).toContain("Repro done by Session 2")
    expect(detailOf(tab, 120).textContent).toContain("A completion report is the agent's own. It is not verification.")
    // Back, via the browser, returns to the Plan with its task link focused; Forward brings the destination back, read again.
    tab.history.back()
    await until("plan from browser", () => tab.dom.visible("plan-view") && titleOf(tab.dom.get("h-session")) === "Session 1" && anchorsIn(tab.dom.get("plans")).length === 2)
    expect(tab.dom.active).toBe(anchorsIn(tab.dom.get("plans"))[0])
    tab.history.forward()
    await until("destination again", () => titleOf(tab.dom.get("h-session")) === "Session 2" && entriesOf(tab).length === 121 && !detailOf(tab, 120).hidden)
  }, { plans: true })
})

test("24 the coverage note, with ADR-008's passage verbatim, is the same for every Session, and a Session that is no longer in scope adds only the fixed qualification", async () => {
  const inventory = nativeInventory(sessions(3))
  await withSite(inventory, async (origin, site) => {
    claim(site, "ses_0", 0, "A")
    site.record("ses_1", "coder") // Witnessed by this instance.
    const tab = await openTab(origin)
    const noteOf = () => tab.dom.text("coverage-text")
    const notes: string[] = []
    await openSession(tab, "Session 1", 1); notes.push(noteOf())
    expect(tab.dom.visible("scope-note")).toBe(false)
    tab.click("back"); await until("list", () => tab.dom.views()[0] === "list")
    // Session 3 has no record: the same note, and the empty panel that says Loom has nothing it can show (never that nothing happened).
    tab.open("Session 3"); await until("empty", () => tab.dom.visible("journal-empty"))
    notes.push(noteOf())
    tab.click("back"); await until("list again", () => tab.dom.views()[0] === "list")
    // Session 2 has moved to another worktree: only what this instance itself witnessed, with the fixed qualification and no entry controls.
    inventory.state.rows[1]!.local = false
    // The instance-only journal names its Session by no title, and that newer observation reaches every name of it on the page.
    tab.open("Session 2"); await until("session 2", () => titleOf(tab.dom.get("h-session")) === NO_TITLE && entriesOf(tab).length === 1)
    expect(tab.dom.labels()).toEqual(["Session 1", NO_TITLE, "Session 3"])
    notes.push(noteOf())
    expect(tab.dom.visible("scope-note")).toBe(true)
    expect(new Set(notes).size).toBe(1)
    expect(notes[0]).toContain(DISPATCH_COVERAGE)
    expect(notes[0]).toBe("Shows what Loom recorded for this Session in this project: tool calls, skill and review-lens loads, and the agents' own records, newest first, at the times Loom recorded them. It does not say where each step ran. Loom's records can be incomplete: work it did not record, records removed later, records it cannot read and some kinds of Loom records are not shown, and tool inputs, results and skill text are not kept. " + DISPATCH_COVERAGE)
    expect(tab.dom.text("view-session")).not.toMatch(/OpenCode instance recorded and could verify/)
  })
})

test("2, 5 a Session that has left this site's scope shows the fallback: only what this instance witnessed, the fixed qualification, no entry controls; a continuation from the other scope is the changed view", async () => {
  const moved = async (body: (tab: Tab, inventory: ReturnType<typeof nativeInventory>) => Promise<void>) => {
    const inventory = nativeInventory(sessions(1))
    await withSite(inventory, async (origin, site) => {
      for (let i = 0; i < 60; i++) site.record("ses_0", "coder")
      await body(await openTab(origin), inventory)
    })
  }
  const away = (inventory: ReturnType<typeof nativeInventory>, local: boolean) => { inventory.state.rows[0]!.local = local }
  // Admitted: the retained journal, with entry controls and no qualification. It moves away after its first page was read: the next page, asked for the retained
  // journal, is the owner's fresh fallback (ARS-025 4.1 step 5a, the journal rule): a first page of what this instance itself witnessed, as a new chain. The retained
  // rows are gone (50 rows, none with a control, not 100), the heading has no title, and a fresh first read is offered for the family links an O3 continuation lacks.
  await moved(async (tab, inventory) => {
    await openSession(tab, "Session 1", 50)
    expect(tab.dom.visible("scope-note")).toBe(false)
    expect(entriesOf(tab).map((_, index) => buttonOf(tab, index) !== undefined)).toEqual(Array(50).fill(true))
    away(inventory, false)
    tab.click("more")
    await until("fallback", () => tab.dom.visible("scope-note") && tab.dom.visible("timeline-notice"))
    expect(tab.dom.text("scope-note")).toBe("Showing only what this OpenCode instance itself recorded for this Session.")
    expect(tab.dom.text("timeline-notice-text")).toBe("This view changed. Reload the Timeline for this Session's family links.")
    expect(tab.dom.visible("journal-unavailable")).toBe(false)
    expect(titleOf(tab.dom.get("h-session"))).toBe(NO_TITLE) // An O3 body is a missing-title observation (ARS-025 section 1).
    expect(entriesOf(tab)).toHaveLength(50)
    expect(entriesOf(tab).every(item => within(item, "button") === undefined && within(item, "div", "what") === undefined)).toBe(true)
    // Its continuation stays in the fallback and reads the rest of the witnessed facts.
    tab.click("more")
    await until("rest", () => entriesOf(tab).length === 60)
    expect(tab.dom.visible("scope-note")).toBe(true)
  })
  // The page's list still names it; opening it now is the fallback: the witnessed facts (kind, time, agent), qualified without a reason.
  await moved(async (tab, inventory) => {
    await until("list", () => tab.dom.labels().length === 1)
    away(inventory, false)
    tab.open("Session 1")
    await until("fallback", () => titleOf(tab.dom.get("h-session")) === NO_TITLE && entriesOf(tab).length === 50)
    expect(tab.dom.visible("scope-note")).toBe(true)
    expect(tab.dom.text("scope-note")).toBe("Showing only what this OpenCode instance itself recorded for this Session.")
    expect(tab.dom.text("scope-note")).not.toMatch(/moved|delet|elsewhere|worktree|fail/i)
    expect(entriesOf(tab).every(item => within(item, "button") === undefined && within(item, "div", "what") === undefined)).toBe(true)
    expect(tab.dom.visible("related")).toBe(false)
    // Its continuation stays in the fallback and reads the rest of the witnessed facts.
    tab.click("more")
    await until("rest", () => entriesOf(tab).length === 60)
    expect(tab.dom.visible("scope-note")).toBe(true)
  })
  // The other way: a fallback continuation, once the Session is admitted again, belongs to the other scope: the changed view (ARS-025 4.1 step 3). The page clears the
  // chain, says so and offers the current version; reloading reads it from its first page, which is the retained journal again.
  await moved(async (tab, inventory) => {
    await until("list", () => tab.dom.labels().length === 1)
    away(inventory, false)
    tab.open("Session 1")
    await until("fallback", () => tab.dom.visible("scope-note") && entriesOf(tab).length === 50)
    away(inventory, true)
    tab.click("more")
    await until("changed", () => tab.dom.visible("timeline-notice") && tab.dom.text("timeline-notice-text") === "This view changed. Reload the current version.")
    expect(tab.dom.visible("journal-unavailable")).toBe(false)
    expect(tab.dom.get("journal").children).toHaveLength(0)
    expect(tab.dom.visible("more")).toBe(false)
    tab.click("timeline-notice-action")
    await until("current version", () => entriesOf(tab).length === 50 && !tab.dom.visible("timeline-notice"))
    expect(tab.dom.visible("scope-note")).toBe(false)
    expect(entriesOf(tab).map((_, index) => buttonOf(tab, index) !== undefined)).toEqual(Array(50).fill(true))
  })
})

test("14 an entry whose row changed since the list is the changed view on open; a failed read leaves the entry closed with a named failure and the button focused", async () => {
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    const first = claim(site, "ses_0", 0, "First")
    claim(site, "ses_0", 1, "Second")
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 2)
    // A failed read: nothing opens, nothing is claimed about the entry, the button keeps focus, and a second try works.
    tab.setNetwork(false)
    buttonOf(tab, 0).click()
    await until("failure", () => tab.dom.visible("open-status"))
    expect(tab.dom.text("open-status")).toMatch(/^Couldn't open this entry\. /)
    expect(buttonOf(tab, 0).getAttribute("aria-expanded")).toBe("false")
    expect(detailOf(tab, 0).hidden).toBe(true)
    expect(tab.dom.active).toBe(buttonOf(tab, 0))
    expect(state(tab).open).toEqual([])
    tab.setNetwork(true)
    await openEntry(tab, 0)
    expect(detailOf(tab, 0).textContent).toContain("Second")
    // Newest first: Second is the first row. The row behind the other entry is removed after the list: opening it is the changed view, not a guess.
    site.db.query("DELETE FROM ledger WHERE id=?").run(first.id)
    buttonOf(tab, 1).click()
    await until("changed", () => tab.dom.views()[0] === "changed")
    expect(tab.dom.title).toBe("Sessions · Loom Ltd.")
    expect(tab.dom.text("changed-text")).toContain("can no longer be trusted")
    expect(tab.dom.get("journal").children).toHaveLength(0)
    tab.click("restart")
    await until("fresh", () => tab.dom.views()[0] === "list")
    tab.open("Session 1")
    await until("one entry", () => entriesOf(tab).length === 1)
  })
})

test("opened entries survive appended pages without being read again, and the list appends after them", async () => {
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    for (let i = 0; i < 60; i++) claim(site, "ses_0", i, `Fact ${i}`)
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 50)
    await openEntry(tab, 3)
    const reads = entryPosts(tab).length
    tab.click("more")
    await until("appended", () => entriesOf(tab).length === 60)
    expect(entryPosts(tab).length).toBe(reads)
    expect(buttonOf(tab, 3).getAttribute("aria-expanded")).toBe("true")
    expect(detailOf(tab, 3).textContent).toContain("Fact 56") // Newest first: the page holds Fact 59 down to Fact 10.
    expect(state(tab).open).toHaveLength(1)
    expect(tab.dom.active).toBe(entriesOf(tab)[50])
  })
})

test("the page accepts only the exact retained journal and entry wire: every extra, missing, mistyped or contradictory key is one plain failure with nothing rendered", async () => {
  // The retained body is ARS-025 section 3: `session, scope, tracking, family, occurrences, continuation`, each occurrence `occurrence, dated, tied, attribution, fact`
  // (the earlier `facts` list is gone). The facts are the four of the journal below, newest first, at occurrences 0 (QA), 1 (claim), 2 (tool finished) and 3 (tool started).
  const fact = (body: any, index: number) => body.occurrences[index].fact
  /** The same journal as the owner's witnessed (O3) body of ARS-025 section 4.2, which carries no entry handle and no title: what this instance itself witnessed, as the fallback sends it. */
  const witnessed = (body: any) => {
    const facts = body.occurrences.map((item: any) => ({ kind: item.fact.kind, recorded_at: item.fact.recorded_at, agent: item.fact.agent, attribution: null }))
    const handle = body.session.handle // The Session asked about, so that the one contradiction below is the only thing the page can object to.
    for (const key of Object.keys(body)) delete body[key]
    Object.assign(body, { session: { handle, title: null }, scope: "this-instance", tracking: false, parent: null, children: [], facts, continuation: null })
    return facts
  }
  const cases: Array<[string, (body: any) => void]> = [
    ["an unknown scope", body => { body.scope = "elsewhere" }],
    ["a missing scope", body => { delete body.scope }],
    ["a retained fact without its entry handle", body => { delete fact(body, 3).entry }],
    ["a retained fact with an extra key", body => { fact(body, 3).record_id = "x" }],
    ["a handle that is not an entry handle", body => { fact(body, 3).entry = "ses_0" }],
    ["the same entry handle twice", body => { fact(body, 2).entry = fact(body, 3).entry }],
    ["a tool fact with a status of no kind", body => { fact(body, 2).status = "failed" }],
    ["a claim with a verdict key", body => { fact(body, 1).verdict = "pass" }],
    ["a claim without its excerpt", body => { delete fact(body, 1).excerpt }],
    ["a claim with no excerpt at all", body => { fact(body, 1).excerpt = null }],
    ["an excerpt of more than 200 code points", body => { fact(body, 1).excerpt = "x".repeat(201) }],
    ["a truncated flag that is not a flag", body => { fact(body, 1).truncated = "no" }],
    ["a QA verdict of no kind", body => { fact(body, 0).verdict = "maybe" }],
    ["a retained body that says it is this instance's own record", body => { body.scope = "this-instance" }],
    ["a fact of this instance's own record that carries an entry", body => { const entry = fact(body, 3).entry; witnessed(body)[0].entry = entry }],
    ["a fact of this instance's own record that carries a tool", body => { witnessed(body)[0].tool = "bash" }],
    ["a fact of an unknown kind", body => { fact(body, 3).kind = "dispatch" }],
    ["an agent that is not a configured ID", body => { fact(body, 1).agent = "<b>x</b>" }],
    // The keys the ARS-025 wire adds, each contradicted once against the real answer (tracking is off in this composition: every attribution is null).
    ["an occurrence with an extra key", body => { body.occurrences[0].extra = 1 }],
    ["an occurrence that is neither a fact nor a note", body => { body.occurrences[0].occurrence = "child" }],
    ["a body with no tracking key", body => { delete body.tracking }],
    ["a tracking flag that is not a flag", body => { body.tracking = 0 }], // Falsy, so with no type check it would pass for `false`, which this untracked body says.
    ["an attribution on a fact of an untracked body", body => { body.occurrences[0].attribution = "best-effort" }],
    ["the earlier facts list beside the occurrences", body => { body.facts = [] }],
  ]
  for (const [name, change] of cases) {
    await withSite(nativeInventory(sessions(1)), async (origin, site) => {
      const pair = call(site, "ses_0", "coder", "c1", "bash", 0)
      claim(site, "ses_0", 5, "Claim text")
      at(iso(6), () => site.store.record(actor("ses_0", "reviewer"), undefined, { kind: "qa", statement: "QA text", verdict: "fail", evidence_ids: [pair.finished.id] }))
      const tab = await openTab(origin, mutate(origin, "/catalog/session/timeline", body => { change(body); return body }))
      await until("list", () => tab.dom.labels().length === 1)
      tab.open("Session 1")
      await until(name, () => tab.dom.views()[0] === "unavailable")
      expect(tab.dom.text("down-text"), name).toBe("Loom gave an unexpected answer (status 200).")
      expect(entriesOf(tab), name).toEqual([])
    })
  }
  // The nearby permitted cases: the same journal, unchanged; and the same journal as the witnessed body of section 4.2 with none of the contradictions above, which the
  // page shows as what this instance itself recorded, with no entry control.
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    call(site, "ses_0", "coder", "c1", "bash", 0)
    claim(site, "ses_0", 5, "Claim text")
    const tab = await openTab(origin, mutate(origin, "/catalog/session/timeline", body => body))
    await openSession(tab, "Session 1", 2)
  })
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    const pair = call(site, "ses_0", "coder", "c1", "bash", 0)
    claim(site, "ses_0", 5, "Claim text")
    at(iso(6), () => site.store.record(actor("ses_0", "reviewer"), undefined, { kind: "qa", statement: "QA text", verdict: "fail", evidence_ids: [pair.finished.id] }))
    const tab = await openTab(origin, mutate(origin, "/catalog/session/timeline", body => { witnessed(body); return body }))
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("witnessed", () => tab.dom.visible("scope-note") && entriesOf(tab).length === 4)
    expect(entriesOf(tab).every(item => within(item, "button") === undefined)).toBe(true)
  })
})

test("the page accepts only the exact entry detail: every extra, missing, mistyped or contradictory key is one plain failure with the detail not rendered", async () => {
  // The owner retains separate entry handles even though the start and finish share one visible call row.
  // The index of the fact the case opens: 0 start phase, 1 finish phase, 2 claim, 3 QA.
  const cases: Array<[string, number, (body: any) => void]> = [
    ["an extra key in the detail", 3, body => { body.entry.record_id = "x" }],
    ["an extra top-level key", 3, body => { body.extra = 1 }],
    ["a detail of another kind than the list said", 3, body => { body.entry.kind = "claim" }],
    ["a detail of another agent than the list said", 3, body => { body.entry.agent = "someone" }],
    ["a QA without its links key", 3, body => { delete body.entry.links }],
    ["a QA without text", 3, body => { body.entry.text = null }],
    ["a work with an extra key", 3, body => { body.entry.work = { action: "A", task: null, task_title: null, revision: null, extra: 1 } }],
    ["a cited record that names another Session", 3, body => { body.entry.links[0].session = "a".repeat(64) }],
    ["a cited record that is not an observation", 3, body => { body.entry.links[0].kind = "claim" }],
    ["a cited record with a handle of no shape", 3, body => { body.entry.links[0].entry = "x" }],
    ["a finish matched with a reason it was not", 1, body => { body.entry.unmatched = "missing-start" }],
    ["an unmatched finish that still links its start", 1, body => { body.entry.matched = false; body.entry.unmatched = "missing-start" }],
    ["a start that links a record that is not a finish", 0, body => { body.entry.finish = { session: null, entry: "a".repeat(60), kind: "claim", recorded_at: "2026-12-10T12:00:00.000Z" } }],
    ["a host status of no kind", 1, body => { body.entry.status = "ok" }],
    ["text where a flag belongs", 0, body => { body.entry.capture_gap = "no" }],
  ]
  for (const [name, index, change] of cases) {
    await withSite(nativeInventory(sessions(1)), async (origin, site) => {
      const pair = call(site, "ses_0", "coder", "c1", "bash", 0)
      claim(site, "ses_0", 5, "Claim text")
      at(iso(6), () => site.store.record(actor("ses_0", "reviewer"), undefined, { kind: "qa", statement: "QA text", verdict: "fail", evidence_ids: [pair.finished.id] }))
      const tab = await openTab(origin, mutate(origin, "/catalog/session/entry", body => { change(body); return body }))
      await openSession(tab, "Session 1", 3)
      const button = index === 0 ? phaseButtonOf(tab, 2, "Start details")
        : index === 1 ? phaseButtonOf(tab, 2, "Finish details")
          : buttonOf(tab, 3 - index) // Newest first: the QA, the claim, then the call.
      button.click()
      await until(name, () => tab.dom.views()[0] === "unavailable")
      expect(tab.dom.text("down-text"), name).toBe("Loom gave an unexpected answer (status 200).")
      expect(tab.dom.get("journal").children, name).toHaveLength(0)
      expect(tab.dom.all().join("\n"), name).not.toContain("QA text")
    })
  }
  // The nearby permitted case: the same entry, unchanged, opens.
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    const pair = call(site, "ses_0", "coder", "c1", "bash", 0)
    at(iso(6), () => site.store.record(actor("ses_0", "reviewer"), undefined, { kind: "qa", statement: "QA text", verdict: "fail", evidence_ids: [pair.finished.id] }))
    const tab = await openTab(origin, mutate(origin, "/catalog/session/entry", body => body))
    await openSession(tab, "Session 1", 2)
    await openEntry(tab, 0)
    expect(detailOf(tab, 0).textContent).toContain("QA text")
  })
})

test("a Plan answer's last_report accepts only an entry of exactly a Session handle and an entry handle", async () => {
  const cases: Array<[string, (entry: any) => any]> = [
    ["an extra key", entry => ({ ...entry, extra: 1 })],
    ["no entry handle", entry => ({ session: entry.session })],
    ["a Session that is not a handle", entry => ({ ...entry, session: "Session 1" })],
    ["an entry that is not a handle", entry => ({ ...entry, entry: "x" })],
    ["a non-object", () => "link"],
  ]
  // The link exists only on a tracking instance's answer (ARS-025 section 11.3), so each case starts from the contract fixture of that answer with one valid link, to the
  // reporter's own completion, and changes that link once.
  const seeded = async (origin: string, site: RouteSite, shape?: (answer: any) => void) => {
    const action = site.store.create("Linked report", "g", actor("ses_0"))
    site.store.savePlan(action.id, 0, [{ id: "w", kind: "task", title: "Work" }], actor("ses_0"))
    at(iso(1), () => site.store.collaboration.complete(actor("ses_0", "coder"), { work_ref: workReference(site.store.action(action.id), site.store.plan(action.id), "w"), statement: "done" }))
    const session = await handleOf(origin, "Session 1")
    return trackingInstance(origin, site, { links: { w: { session, entry: (await factOf(origin, session, "completion-reported")).entry } }, shape })
  }
  for (const [name, change] of cases) {
    await withSite(nativeInventory(sessions(1)), async (origin, site) => {
      const tab = await openTab(origin, await seeded(origin, site, answer => { const report = answer.plan.nodes[0].progress.last_report; report.entry = change(report.entry) }))
      await openSession(tab, "Session 1", 1)
      tab.click("go-plan")
      await until(name, () => tab.dom.views()[0] === "unavailable")
      expect(tab.dom.text("down-text"), name).toBe("Loom gave an unexpected answer (status 200).")
      expect(tab.dom.get("plans").children, name).toHaveLength(0)
    }, { plans: true })
  }
  // The nearby permitted case: the same answer, with its link unchanged, shows the task's report as a link.
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    const tab = await openTab(origin, await seeded(origin, site))
    await openSession(tab, "Session 1", 1)
    tab.click("go-plan")
    await until("linked", () => tab.dom.visible("plan-view") && anchorsIn(tab.dom.get("plans")).length === 1)
    expect(tab.dom.views()).toEqual(["session"])
  }, { plans: true })
})

// ---- t3-5 correction: four confirmed defects of the first candidate (assessment 3313a522) ---------------------------------------------

/** True when the focused control can be seen: it starts inside the viewport. */
const focusShown = (tab: Tab) => {
  const active = tab.dom.active
  if (!active) return false
  const box = tab.dom.rect(active)
  return box.top >= 0 && box.top < tab.dom.viewportHeight
}
/** A passthrough that counts the requests to one route and the most that were ever in flight at once. */
const counting = (origin: string, route: string) => {
  const seen = { total: 0, flying: 0, most: 0 }
  const intercept: Intercept = (path, body) => {
    if (path !== route) return
    seen.total++; seen.most = Math.max(seen.most, ++seen.flying)
    return fetch(`${origin}${path}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", [CATALOG_HEADER]: "1" }, body })
      .then(real => real.text()).then(text => { seen.flying--; return json(text) })
  }
  return { seen, intercept }
}

for (const width of [1280, 320]) {
  test(`Forward to a destination reached by an entry link or a task link lands on a visible control with the reading place intact (${width} px)`, async () => {
    await withSite(nativeInventory(sessions(1)), async (origin, site) => {
      journey(site)
      const action = site.store.create("Fix cache expiry", "g", actor("ses_0"))
      site.store.savePlan(action.id, 0, [{ id: "t1", kind: "task", title: "Repro" }], actor("ses_0", "planner"))
      at(iso(120), () => site.store.collaboration.complete(actor("ses_0", "coder"), { work_ref: workReference(site.store.action(action.id), site.store.plan(action.id), "t1"), statement: "Repro done" }))
      // The task link of leg 2 is a tracking instance's (ARS-025 section 11.3): t1's deciding report, in this very Session, linked to its entry.
      const one = await handleOf(origin, "Session 1")
      const tab = await openTab(origin, trackingInstance(origin, site, { links: { t1: { session: one, entry: (await factOf(origin, one, "completion-reported")).entry } } }), width)
      await openSession(tab, "Session 1", 48)
      const settled = (index: number) => !detailOf(tab, index).hidden && detailOf(tab, index).getAttribute("aria-busy") === null
      const qaIndex = entriesOf(tab).length - 2
      const callIndex = qaIndex + 1
      const finishDetail = () => controlledDetailOf(tab, phaseButtonOf(tab, callIndex, "Finish details"))
      const finishSettled = () => !finishDetail().hidden && finishDetail().getAttribute("aria-busy") === null
      // Leg 1: the citation. Destination, then browser Back to the citing entry, then Forward to the destination again.
      tab.dom.scrollTo(3900)
      await openEntry(tab, qaIndex)
      anchorsIn(detailOf(tab, qaIndex))[0]!.click()
      await until("destination", () => tab.history.index === 2 && tab.dom.visible("return") && finishSettled())
      expect(tab.dom.active).toBe(phaseButtonOf(tab, callIndex, "Finish details"))
      const left = tab.dom.scrollY
      tab.history.back()
      await until("citing entry", () => tab.history.index === 1 && tab.dom.views()[0] === "session" && settled(qaIndex))
      expect(tab.dom.active).toBe(anchorsIn(detailOf(tab, qaIndex))[0]) // Back is a return: the invoking link.
      tab.history.forward()
      await until("forward", () => tab.history.index === 2 && tab.dom.views()[0] === "session" && finishSettled())
      // The destination is a continuation of the link: its target has the focus, on screen, and the reader's place did not move.
      expect(tab.dom.active).toBe(phaseButtonOf(tab, callIndex, "Finish details"))
      expect(tab.dom.active).not.toBe(tab.dom.get("h-session"))
      expect(focusShown(tab)).toBe(true)
      expect(tab.dom.scrollY).toBe(left)
      expect(tab.dom.text("return")).toBe("Back to the QA entry")
      // The reader scrolls away from the target and leaves: Forward keeps that place and puts focus on an entry that is on screen.
      tab.dom.scrollTo(0)
      tab.history.back()
      await until("citing entry again", () => tab.history.index === 1 && settled(qaIndex))
      tab.history.forward()
      await until("forward again", () => tab.history.index === 2 && tab.dom.views()[0] === "session" && finishSettled())
      expect(tab.dom.scrollY).toBe(0)
      expect(tab.dom.active).not.toBe(tab.dom.get("h-session"))
      expect(entriesOf(tab)).toContain(tab.dom.active!)
      expect(focusShown(tab)).toBe(true)
      // Leg 2: the task link on the same Session. Plan, the task's report, Back to the Plan, Forward to the report.
      tab.history.back()
      await until("session", () => tab.history.index === 1 && tab.dom.views()[0] === "session" && settled(qaIndex))
      tab.click("go-plan")
      await until("plan", () => tab.dom.visible("plan-view") && anchorsIn(tab.dom.get("plans")).length === 1)
      anchorsIn(tab.dom.get("plans"))[0]!.click()
      const reportIndex = entriesOf(tab).length - 3 // Newest first: the report is just above the QA.
      await until("report", () => tab.dom.visible("return") && tab.dom.text("return") === "Back to the Plan" && settled(reportIndex))
      expect(tab.dom.active).toBe(entriesOf(tab)[reportIndex])
      const reportPlace = tab.dom.scrollY
      tab.history.back()
      await until("plan again", () => tab.dom.visible("plan-view") && anchorsIn(tab.dom.get("plans")).length === 1)
      expect(tab.dom.active).toBe(anchorsIn(tab.dom.get("plans"))[0])
      tab.history.forward()
      await until("report again", () => tab.dom.visible("timeline-pane") && tab.dom.text("return") === "Back to the Plan" && settled(reportIndex))
      expect(tab.dom.active).toBe(entriesOf(tab)[reportIndex])
      expect(focusShown(tab)).toBe(true)
      expect(tab.dom.scrollY).toBe(reportPlace)
    }, { plans: true })
  })
}

test("Plan to Timeline reads the Session and its opened entries again: an answer whose question was restricted meanwhile is withheld, a removed row is the changed view, and a failed read keeps the Plan", async () => {
  const seed = (site: RouteSite) => {
    const { question, answer } = askAndAnswer(site)
    const action = site.store.create("Fix cache expiry", "g", actor("ses_0"))
    site.store.savePlan(action.id, 0, [{ id: "t1", kind: "task", title: "Repro" }], actor("ses_0", "planner"))
    return { question, answer }
  }
  const reads = (tab: Tab) => ({ timeline: timelinePosts(tab).length, entry: entryPosts(tab).length, actions: tab.sent.filter(request => request.path === "/catalog/session/actions").length })
  // The question is restricted while the reader looks at the Plan. The copied choice is shown only by a tracking instance (ARS-025 section 4.4), so this case is one: the
  // instance stays tracking throughout and the restriction is made in the Store alone, which the instance follows by withholding the choice and the link.
  await withSite(nativeInventory(sessions(2)), async (origin, site) => {
    const { question } = seed(site)
    const [one, two] = [await handleOf(origin, "Session 1"), await handleOf(origin, "Session 2")]
    const asked = await factOf(origin, two, "question"), answered = await factOf(origin, one, "answer")
    const tab = await openTab(origin, trackingInstance(origin, site, { matched: [asked.entry, answered.entry], question: { id: question.id, label: "TTL-LABEL", link: { session: two, ...asked } } }))
    await openSession(tab, "Session 1", 1)
    await openEntry(tab, 0)
    expect(detailOf(tab, 0).textContent).toContain("TTL-LABEL")
    tab.click("go-plan")
    await until("plan", () => tab.dom.visible("plan-view") && tab.dom.get("plans").descendants().some(node => node.tag === "button"))
    classify(site, question.id)
    const before = reads(tab)
    tab.click("go-timeline")
    await until("timeline", () => tab.dom.visible("timeline-pane") && !detailOf(tab, 0).hidden && detailOf(tab, 0).getAttribute("aria-busy") === null)
    const after = reads(tab)
    expect([after.timeline - before.timeline, after.entry - before.entry, after.actions - before.actions]).toEqual([1, 1, 1])
    expect(detailOf(tab, 0).textContent).toContain("The chosen option is shown with its question.")
    expect(tab.dom.all().join("\n")).not.toContain("TTL-LABEL")
    expect(buttonOf(tab, 0).getAttribute("aria-expanded")).toBe("true") // Still open: it was redisplayed, not dropped.
    expect(state(tab).open).toHaveLength(1)
    expect(tab.history.index).toBe(3)
    expect(tab.dom.active).toBe(tab.dom.get("h-timeline"))
  }, { plans: true })
  // The row behind the open entry is gone: the Timeline cannot be redisplayed as it was.
  await withSite(nativeInventory(sessions(2)), async (origin, site) => {
    const { answer } = seed(site)
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 1)
    await openEntry(tab, 0)
    tab.click("go-plan")
    await until("plan", () => tab.dom.visible("plan-view") && tab.dom.get("plans").descendants().some(node => node.tag === "button"))
    site.db.query("DELETE FROM ledger WHERE id=?").run(answer.id)
    tab.click("go-timeline")
    await until("changed", () => tab.dom.views()[0] === "changed")
    expect(tab.dom.get("journal").children).toHaveLength(0)
  }, { plans: true })
  // A failed read says so and leaves the reader on the Plan with the link focused; trying again works.
  await withSite(nativeInventory(sessions(2)), async (origin, site) => {
    seed(site)
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 1)
    await openEntry(tab, 0)
    tab.click("go-plan")
    await until("plan", () => tab.dom.visible("plan-view") && tab.dom.get("plans").descendants().some(node => node.tag === "button"))
    tab.setNetwork(false)
    tab.dom.get("go-timeline").focus()
    tab.click("go-timeline")
    await until("failure", () => tab.dom.visible("open-status"))
    expect(tab.dom.text("open-status")).toMatch(/^Couldn't open the Timeline\. /)
    expect(tab.dom.visible("plan-view")).toBe(true)
    expect(tab.dom.active).toBe(tab.dom.get("go-timeline"))
    expect(tab.history.index).toBe(2)
    tab.setNetwork(true)
    tab.click("go-timeline")
    await until("timeline", () => tab.dom.visible("timeline-pane") && !detailOf(tab, 0).hidden && detailOf(tab, 0).getAttribute("aria-busy") === null)
    expect(tab.dom.visible("open-status")).toBe(false)
  }, { plans: true })
})

for (const width of [1280, 320]) {
  test(`every opened entry comes back on the return, the invoking disclosure included, read again a few at a time and never more than once each (${width} px)`, async () => {
    await withSite(nativeInventory(sessions(1)), async (origin, site) => {
      // 120 facts. The call and the QA that cites it are the oldest, so newest first they end the journal; the paired call has two independently opened phase details.
      const pair = call(site, "ses_0", "coder", "c1", "bash", 0)
      at(iso(2), () => site.store.record(actor("ses_0", "reviewer"), undefined, { kind: "qa", statement: "Boundary case", verdict: "fail", evidence_ids: [pair.finished.id] }))
      for (let i = 0; i < 117; i++) claim(site, "ses_0", 10 + i, `Filler ${i}`)
      const counted = counting(origin, "/catalog/session/entry")
      const tab = await openTab(origin, counted.intercept, width)
      await openSession(tab, "Session 1", 50)
      tab.click("more"); await until("second page", () => entriesOf(tab).length === 100)
      tab.click("more"); await until("third page", () => entriesOf(tab).length === 119)
      const settled = (index: number) => !detailOf(tab, index).hidden && detailOf(tab, index).getAttribute("aria-busy") === null
      // Open all 120 raw entries, including both individually addressable phases of the one compact call row.
      await openEveryEntryDetail(tab)
      expect(state(tab).open).toHaveLength(120)
      expect(counted.seen.total).toBe(120)
      const opened = counted.seen.total
      const qaIndex = 117, callIndex = 118
      anchorsIn(detailOf(tab, qaIndex))[0]!.click() // The citation held by the oldest of the QA entry's disclosure.
      await until("destination", () => tab.dom.visible("return") && tab.dom.text("return") === "Back to the QA entry")
      const finishButton = phaseButtonOf(tab, callIndex, "Finish details")
      const finishDetail = controlledDetailOf(tab, finishButton)
      await until("target", () => !finishDetail.hidden && finishDetail.getAttribute("aria-busy") === null)
      expect(tab.dom.active).toBe(finishButton)
      counted.seen.most = 0
      const beforeReturn = counted.seen.total
      tab.click("return")
      await until("returned", () => tab.history.index === 1 && tab.dom.views()[0] === "session" && !tab.dom.visible("return") && entriesOf(tab).length === 119)
      // The invoking control is there and focused as soon as the Session is shown, whatever has been read of the rest.
      expect(tab.dom.active).toBe(anchorsIn(detailOf(tab, qaIndex))[0])
      expect(settled(qaIndex)).toBe(true)
      await until("all opened again", () => state(tab).open.length === 120 &&
        entriesOf(tab).every((item, index) => item.descendants().filter(node => node.tag === "div" && node.classList.contains("detail"))
          .every(panel => !panel.hidden && panel.getAttribute("aria-busy") === null)))
      expect(state(tab).open).toHaveLength(120)
      // Read again once each and at most four at a time: 120 entries opened by the reader need 120 reads to come back, not more.
      expect(counted.seen.total - beforeReturn - 1 /* the destination's own target */ + 1).toBe(120)
      expect(counted.seen.most).toBeLessThanOrEqual(4)
      expect(opened).toBe(120)
      // And again by Back and Forward.
      tab.history.back(); await until("list", () => tab.dom.views()[0] === "list")
      tab.history.forward(); await until("again", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 119 &&
        entriesOf(tab).every(item => item.descendants().filter(node => node.tag === "div" && node.classList.contains("detail"))
          .every(panel => !panel.hidden && panel.getAttribute("aria-busy") === null)))
      expect(state(tab).open).toHaveLength(120)
    })
  }, 60000)
}

test("an entry beyond the number that can be remembered is not opened, and says so", async () => {
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    for (let i = 0; i < 6; i++) claim(site, "ses_0", i, `Fact ${i}`)
    // The page's own script, with only the number of entries it can remember lowered so that the limit can be reached.
    const tab = await openTab(origin, undefined, 1280, script => { const lowered = script.replace("const MAX_OPEN = 2000", "const MAX_OPEN = 3"); expect(lowered).not.toBe(script); return lowered })
    await openSession(tab, "Session 1", 6)
    for (let index = 0; index < 3; index++) await openEntry(tab, index)
    buttonOf(tab, 3).focus(); buttonOf(tab, 3).click()
    expect(tab.dom.text("open-status")).toBe("Too many entries are open to keep them for Back and Forward. Close one to open another.")
    expect(tab.dom.visible("open-status")).toBe(true)
    expect(buttonOf(tab, 3).getAttribute("aria-expanded")).toBe("false")
    expect(detailOf(tab, 3).hidden).toBe(true)
    expect(state(tab).open).toHaveLength(3)
    expect(tab.dom.active).toBe(buttonOf(tab, 3))
    buttonOf(tab, 0).click() // Closing one makes room.
    await openEntry(tab, 3)
    expect(state(tab).open).toHaveLength(3)
  })
})

/** A journal as the ARS-025 wire allows it (section 3), served by the page's route in pages of one fact: `count` claims a minute apart, newest first. */
const synthetic = (origin: string, count: number, options: { emptyAt?: number } = {}): Intercept => (path, body) => {
  if (path !== "/catalog/session/timeline") return
  const request = JSON.parse(body) as { handle: string; continuation?: string }
  const at0 = request.continuation === undefined ? 0 : Number.parseInt(request.continuation, 16)
  const fact = (i: number) => ({ occurrence: "fact", dated: true, tied: false, attribution: null, fact: { kind: "claim", recorded_at: new Date(Date.UTC(2026, 11, 1) + (count - 1 - i) * 60000).toISOString(), agent: "coder",
    entry: `Q${String(i).padStart(44, "0")}`, excerpt: `Fact ${i}`, truncated: false } })
  const empty = options.emptyAt === at0
  const next = at0 + 1
  return json({ session: { handle: request.handle, title: "Session 1" }, scope: "retained", tracking: false, family: "links", occurrences: empty ? [] : [fact(at0)],
    continuation: next < count ? next.toString(16).padStart(64, "0") : null })
}
const reopen = async (tab: Tab, patch: Record<string, unknown>) => {
  // The history entry of the Session as the page left it, with the reading mark it kept changed; then the browser goes away and comes back.
  const at1 = tab.history.index
  tab.history.entries[at1] = { ...(tab.history.entries[at1] as object), ...patch }
  tab.history.back(); await until("list", () => tab.dom.views()[0] === "list")
  tab.history.forward()
}

test("a journal is read on while it holds fewer facts than its bound, not for a number of pages, and a range of equal times is restored whole up to that bound", async () => {
  // 2,100 pages of one fact: more pages than the first candidate would read, far fewer facts than the bound of 100,000.
  const last = new Date(Date.UTC(2026, 11, 1) + 2099 * 60000).toISOString()
  await withSite(nativeInventory(sessions(1)), async origin => {
    const tab = await openTab(origin, synthetic(origin, 2100))
    await openSession(tab, "Session 1", 1)
    await reopen(tab, { through: "f:Q" + String(2099).padStart(44, "0") }) // the last entry, named by its handle: history keeps no count
    await until("restored", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 2100)
    expect(timelinePosts(tab).length).toBeGreaterThanOrEqual(2100)
    expect(tab.dom.views()).toEqual(["session"])
  }, { })
  // A page with no fact that is not the last cannot make progress: the changed view, in finite time.
  await withSite(nativeInventory(sessions(1)), async origin => {
    const tab = await openTab(origin, synthetic(origin, 50, { emptyAt: 7 }))
    await openSession(tab, "Session 1", 1)
    await reopen(tab, { through: "f:Q" + String(40).padStart(44, "0") })
    await until("changed", () => tab.dom.views()[0] === "changed")
    expect(timelinePosts(tab).length).toBeLessThan(20)
  })
  // The reader had read 3 entries that share one recorded time. A state that names an entry the journal does not have is a range that
  // cannot be reached again, not one entry.
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    for (let i = 0; i < 3; i++) claim(site, "ses_0", 0, `Same time ${i}`)
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 3)
    // The history entry keeps only the identity of the last occurrence read, never a count (ARS-025 section 6).
    const kept = tab.history.state as { reached?: number; through: string }
    expect(kept.reached).toBeUndefined()
    expect(kept.through).toMatch(/^f:[A-Za-z0-9_-]{40,256}$/)
    await reopen(tab, { through: kept.through })
    await until("restored", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 3)
    await reopen(tab, { through: "f:" + "Z".repeat(45) })
    await until("changed", () => tab.dom.views()[0] === "changed")
  })
})

for (const width of [1280, 320]) {
  test(`choosing Timeline returns to the entry the reader was deep in, through a Plan, a task's report and browser Back, with focus on something on screen (${width} px)`, async () => {
    await withSite(nativeInventory(sessions(1)), async (origin, site) => {
      journey(site)
      const action = site.store.create("Fix cache expiry", "g", actor("ses_0"))
      site.store.savePlan(action.id, 0, [{ id: "t1", kind: "task", title: "Repro" }], actor("ses_0", "planner"))
      at(iso(120), () => site.store.collaboration.complete(actor("ses_0", "coder"), { work_ref: workReference(site.store.action(action.id), site.store.plan(action.id), "t1"), statement: "Repro done" }))
      // The task link is a tracking instance's (ARS-025 section 11.3): t1's deciding report, in this very Session, linked to its entry.
      const one = await handleOf(origin, "Session 1")
      const tab = await openTab(origin, trackingInstance(origin, site, { links: { t1: { session: one, entry: (await factOf(origin, one, "completion-reported")).entry } } }), width)
      await openSession(tab, "Session 1", 48)
      // The entry at the top of the viewport, and how far into it: what the reader is reading.
      const reading = () => { const at0 = entriesOf(tab).findIndex(item => tab.dom.rect(item).bottom > 0); return { index: at0, top: tab.dom.rect(entriesOf(tab)[at0]!).top } }
      tab.dom.scrollTo(1800)
      const anchor = reading()
      expect(anchor.index).toBeGreaterThan(10) // Deep: the Timeline's heading is far above the screen.
      const backOnTimeline = async (label: string) => {
        await until(label, () => tab.dom.visible("timeline-pane") && !tab.dom.visible("plan-view") && entriesOf(tab).length === 48)
        expect(reading(), label).toEqual(anchor)
        expect(tab.dom.active, label).not.toBe(tab.dom.get("h-timeline"))
        expect(tab.dom.active, label).not.toBe(tab.dom.get("h-session"))
        expect(focusShown(tab), label + " focus on screen").toBe(true)
      }
      // Timeline -> Plan -> the task's report -> browser Back to the Plan -> Timeline.
      tab.click("go-plan")
      await until("plan", () => tab.dom.visible("plan-view") && anchorsIn(tab.dom.get("plans")).length === 1)
      anchorsIn(tab.dom.get("plans"))[0]!.click()
      await until("report", () => tab.dom.visible("return") && tab.dom.text("return") === "Back to the Plan" && tab.dom.visible("timeline-pane"))
      tab.history.back()
      await until("plan again", () => tab.dom.visible("plan-view") && anchorsIn(tab.dom.get("plans")).length === 1)
      expect(tab.dom.active).toBe(anchorsIn(tab.dom.get("plans"))[0]) // The task's own link, as before.
      const timeline = timelinePosts(tab).length
      tab.click("go-timeline")
      await backOnTimeline("after the report")
      expect(timelinePosts(tab).length - timeline).toBe(1) // Read again, not replayed.
      // Straight Plan -> Timeline, with no detour: the same place, and focus no longer on a heading the place has left behind.
      tab.click("go-plan")
      await until("plan once more", () => tab.dom.visible("plan-view"))
      tab.click("go-timeline")
      await backOnTimeline("direct")
      // Browser Back to that Plan entry and Forward to this Timeline are ordinary traversal and keep their own behavior.
      tab.history.back()
      await until("plan by Back", () => tab.dom.visible("plan-view"))
      tab.click("go-timeline")
      await backOnTimeline("again after Back")
    }, { plans: true })
  })
}

// DS-004 "Isolated Part A" (A0 label, A1 outcome): a retained `tool-started` fact whose tool is exactly `subagent` is relabelled in its own row
// at its own place and says the host outcome of its paired finish. Nothing is inferred: a finish keeps its own words and status, an unfinished,
// unpaired or ambiguous call says "unknown", and entry details, other tools, other spellings and the family and entry controls stay as they were.
test("a retained subagent start reads Tool call · Dispatch started with its paired Host outcome; finishes, other tools, other spellings and orphans keep their own words, and unfinished or ambiguous starts say unknown", async () => {
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    begin(site, "ses_0", "coder", "bash1", "bash", 0); finish(site, "ses_0", "coder", "bash1", "bash", 1)
    for (const [id, time, status] of [["d1", 10, "completed"], ["d2", 20, "completed"], ["d3", 30, "error"]] as const) { // Repeated and failed attempts stay distinct.
      begin(site, "ses_0", "general", id, "subagent", time); finish(site, "ses_0", "general", id, "subagent", time + 1, status)
    }
    begin(site, "ses_0", "general", "d4", "subagent", 40)      // Started and never finished.
    finish(site, "ses_0", "general", "orphan", "subagent", 50) // Finished with no start of its own.
    for (const [id, tool, time] of [["m1", "Subagent", 60], ["m2", "SUBAGENT", 70], ["m3", "subagents", 90]] as const) { begin(site, "ses_0", "general", id, tool, time); finish(site, "ses_0", "general", id, tool, time + 1) }
    begin(site, "ses_0", "general", "amb", "subagent", 100); begin(site, "ses_0", "general", "amb", "subagent", 101) // Two starts for one host call ID:
    finish(site, "ses_0", "general", "amb", "subagent", 102)                                                      // the finish cannot name its start.
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 12)
    const S = DISPATCH_START
    // Newest first: the reverse of the order the calls were made in.
    expect(kindsOf(tab)).toEqual(["Tool finished", S, S, "Tool call · subagents", "Tool call · SUBAGENT", "Tool call · Subagent", "Tool finished", S,
      "Tool call · Dispatch", "Tool call · Dispatch", "Tool call · Dispatch", "Tool call · bash"])
    expect(entriesOf(tab).map(item => within(item, "div", "what")!.textContent)).toEqual([
      "Tool: subagent · Host outcome: completed", "Tool: subagentHost outcome: unknown", "Tool: subagentHost outcome: unknown",
      "Tool: subagents", "Tool: SUBAGENT", "Tool: Subagent",
      "Tool: subagent · Host outcome: completed", "Tool: subagentHost outcome: unknown",
      "Tool: subagent", "Tool: subagent", "Tool: subagent", "Tool: bash"])
    // Only the failed finish is set apart, and no row says anything of a recipient, a running call, a refusal, success or a pairing.
    expect(entriesOf(tab).map(item => within(item, "div", "entry warn") !== undefined)).toEqual(kindsOf(tab).map((_, index) => index === 8))
    for (const item of entriesOf(tab)) {
      expect(item.textContent).not.toMatch(/recipient|running|refus|assign|succe|Dispatch finished|paired/i)
      expect(item.descendants().filter(node => node.tag === "a")).toHaveLength(0)
    }
    expect(entriesOf(tab).map(item => item.descendants().filter(node => node.tag === "button").map(node => node.textContent)))
      .toEqual([["Finish details"], ["Start details"], ["Start details"], ["Start details", "Finish details"], ["Start details", "Finish details"],
        ["Start details", "Finish details"], ["Finish details"], ["Start details"], ["Start details", "Finish details"], ["Start details", "Finish details"],
        ["Start details", "Finish details"], ["Start details", "Finish details"]])
    expect(entriesOf(tab).filter(item => [S, "Tool call · Dispatch"].includes(within(item, "span", "kind")!.textContent))
      .map(item => item.descendants().find(node => node.children.length === 0 && node.textContent.startsWith("Host outcome:"))?.textContent))
      .toEqual(["Host outcome: unknown", "Host outcome: unknown", "Host outcome: unknown", "Host outcome: error.", "Host outcome: completed.", "Host outcome: completed."])
    const firstDispatch = phaseButtonOf(tab, 10, "Start details") // The first call made is the one before the last row.
    expect(firstDispatch.getAttribute("aria-label")).toContain("Tool: subagent · Recorded")
    expect(firstDispatch.getAttribute("aria-controls")).toMatch(/^en-/)
    expect(within(entriesOf(tab)[10]!, "span", "kind")!.getAttribute("id")).toMatch(/^ek-\d+$/)
    expect(within(entriesOf(tab)[10]!, "span", "kind")!.textContent).toBe("Tool call · Dispatch")
    // Reading is quiet: the one polite status says what it always said, and the outcome line adds no announcement of its own.
    expect(tab.dom.text("announce")).toBe("Session. 19 entries shown.")
    // Entry details are unchanged: their words and their links keep the entry kinds' own names, and say nothing of an outcome.
    await openEntry(tab, 9)
    expect(detailOf(tab, 9).textContent).toContain("Tool: subagent")
    expect(detailOf(tab, 9).textContent).not.toMatch(/Dispatch|Host outcome/)
    expect(anchorsIn(detailOf(tab, 9)).map(link => link.textContent.split(" · ")[0])).toEqual(["Tool finished"])
    const failedFinish = phaseButtonOf(tab, 8, "Finish details")
    failedFinish.focus()
    failedFinish.click()
    const failedFinishDetail = controlledDetailOf(tab, failedFinish)
    await until("failed finish detail", () => !failedFinishDetail.hidden && failedFinishDetail.getAttribute("aria-busy") === null)
    expect(failedFinishDetail.textContent).toContain("Host status: error")
    expect(failedFinishDetail.textContent).not.toMatch(/Dispatch|Host outcome/)
    expect(anchorsIn(failedFinishDetail).map(link => link.textContent.split(" · ")[0])).toEqual(["Tool started"])
    // The fixed coverage passage ends the one note, and the wire is the same one request: its handle and nothing else.
    expect(tab.dom.text("coverage-text").endsWith(" " + DISPATCH_COVERAGE)).toBe(true)
    expect(timelinePosts(tab).map(request => Object.keys(JSON.parse(request.body)))).toEqual([["handle"]])
  })
})

test("dispatch starts keep their label on every appended page, and a finish on a first page keeps its own words until the older page brings its start", async () => {
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    // Newest first: 47 newer claims, then the third start and both finishes end the first page (facts 48 to 50); the two starts they finish are on the second.
    for (let i = 0; i < 47; i++) claim(site, "ses_0", 200 + i, `Fact ${i}`)
    begin(site, "ses_0", "general", "p1", "subagent", 100)
    begin(site, "ses_0", "general", "p2", "subagent", 101)
    finish(site, "ses_0", "general", "p1", "subagent", 102)
    finish(site, "ses_0", "general", "p2", "subagent", 103, "error")
    begin(site, "ses_0", "general", "p3", "subagent", 104)
    for (let i = 0; i < 3; i++) claim(site, "ses_0", i, `Older ${i}`)
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 50)
    // Until their starts are read, the two finishes are rows of their own, with their own words.
    expect(kindsOf(tab).slice(-3)).toEqual([DISPATCH_START, "Tool finished", "Tool finished"])
    tab.click("more")
    await until("second page", () => entriesOf(tab).length === 53)
    // The older page absorbed both finishes into their calls, in place: the row count grew by the three claims only.
    const calls = entriesOf(tab).slice(47, 50)
    expect(kindsOf(tab).slice(47, 50)).toEqual([DISPATCH_START, "Tool call · Dispatch", "Tool call · Dispatch"])
    expect(calls.map(item => within(item, "div", "what")!.textContent)).toEqual(["Tool: subagentHost outcome: unknown", "Tool: subagent", "Tool: subagent"])
    expect(calls.slice(1).map(item => within(item, "p", "phase-result")?.textContent)).toEqual(["Host outcome: error.", "Host outcome: completed."])
    expect(calls.map(item => item.descendants().filter(node => node.tag === "button").map(node => node.textContent)))
      .toEqual([["Start details"], ["Start details", "Finish details"], ["Start details", "Finish details"]])
    // The owner reports five older facts even though the paired starts are grouped into the finishes' rows.
    expect(tab.dom.text("announce")).toBe("5 older entries added.")
    expect(tab.dom.active).toBe(entriesOf(tab)[48]) // ARS-025 section 3.1 rule 4: a call whose start is on this page counts as new, so the first new row is the second dispatch's call, not the first claim (row 50).
    expect(tab.dom.text("coverage-text").endsWith(" " + DISPATCH_COVERAGE)).toBe(true)
  })
})

test("a start already read says unknown until its finish is recorded: the next page is then the changed view, nothing is appended, and a fresh read says the outcome", async () => {
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    for (let i = 0; i < 51; i++) claim(site, "ses_0", i, `Fact ${i}`)
    begin(site, "ses_0", "general", "p1", "subagent", 100) // The newest fact: the first of page 1.
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 50)
    expect(entriesOf(tab).slice(0, 1).map(item => within(item, "div", "what")!.textContent)).toEqual(["Tool: subagentHost outcome: unknown"])
    finish(site, "ses_0", "general", "p1", "subagent", 101) // Its finish pairs after the page was shown: a record related to what was read.
    tab.click("more")
    // The owner answers a continuation whose sequence changed with the `changed` body (ARS-025 4.1 step 7): the page clears the chain, appends nothing and offers the
    // current version. It is not the unavailable body, and no entry of the old chain stays on screen.
    await until("changed", () => tab.dom.visible("timeline-notice") && tab.dom.text("timeline-notice-text") === "This view changed. Reload the current version.")
    expect(tab.dom.visible("journal-unavailable")).toBe(false)
    expect(tab.dom.get("journal").children).toHaveLength(0) // The stale control is gone, not kept above or appended to.
    expect(tab.dom.visible("more")).toBe(false)
    // Reload reads the Session again from its first page, and that read says the outcome.
    tab.click("timeline-notice-action")
    await until("reloaded", () => entriesOf(tab).length === 49 && !tab.dom.visible("timeline-notice"))
    expect(entriesOf(tab).slice(0, 1).map(item => [within(item, "div", "what")!.textContent, within(item, "p", "phase-result")?.textContent])).toEqual([["Tool: subagent", "Host outcome: completed."]])
    tab.click("back")
    await until("fresh", () => tab.dom.views()[0] === "list")
    tab.open("Session 1")
    await until("fresh journal", () => entriesOf(tab).length === 49)
    expect(entriesOf(tab).slice(0, 1).map(item => [within(item, "div", "what")!.textContent, within(item, "p", "phase-result")?.textContent])).toEqual([["Tool: subagent", "Host outcome: completed."]])
  })
})

test("a witness-only journal keeps Tool started for every start, carries no tool name, and ends with the same fixed coverage passage", async () => {
  const inventory = nativeInventory(sessions(1))
  await withSite(inventory, async (origin, site) => {
    // Written through the witness's bound route, as the plugin's hooks do, so this instance itself witnessed them.
    site.witness.bound("ses_0", () => { begin(site, "ses_0", "general", "w1", "subagent", 0); finish(site, "ses_0", "general", "w1", "subagent", 1); begin(site, "ses_0", "coder", "w2", "bash", 2) })
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    inventory.state.rows[0]!.local = false // The list still names it, but it has left this site's scope: only what this instance witnessed is shown.
    tab.open("Session 1")
    await until("fallback", () => tab.dom.visible("scope-note") && entriesOf(tab).length === 3)
    expect(kindsOf(tab)).toEqual(["Tool started", "Tool finished", "Tool started"])
    expect(entriesOf(tab).every(item => within(item, "button") === undefined && within(item, "div", "what") === undefined)).toBe(true)
    expect(entriesOf(tab).map(item => item.textContent).join()).not.toMatch(/subagent|Dispatch/)
    expect(tab.dom.text("coverage-text").endsWith(" " + DISPATCH_COVERAGE)).toBe(true)
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------
// ARS-026 section 4.1 (as amended at a334e66 and 2842980; section 7 item 5) on the Session routes and a rail continuation: each unavailable answer asks
// the status once. A state other than `available` means the cause is the dashboard's access to OpenCode; a status request that fails means the cause is
// unknown. Either way the route's view shows that text in place of its generic sentence, under the heading "Dashboard unavailable", with its controls and
// way back, and never "History isn't available for this Session right now". `available` keeps the route's view, wording and heading. The real site serves
// everything except the one route made unavailable and the status.

const HOST264 = { version: "2.6.4", channel: "latest" }
const STATUS = {
  degraded: () => json({ state: "degraded", reason: "busy", element: null, found: null, consecutive_failures: 1, host: HOST264 }),
  unsupported: () => json({ state: "unsupported", reason: "unsupported-launch", element: "launch", found: null, consecutive_failures: 0, host: HOST264 }),
  available: () => json({ state: "available", reason: null, element: null, found: null, consecutive_failures: 0, host: HOST264 }),
  // The status request itself fails: no HTTP answer, another HTTP status, and a 200 that is not the section 3 object.
  network: () => Promise.reject(new TypeError("Failed to fetch")),
  "status 500": () => new Response("no", { status: 500 }),
  malformed: () => json({ status: "unavailable" }),
  // Q10: the closed object with a state section 3 does not name; the page can't say why either.
  "unknown state": () => json({ state: "paused", reason: null, element: null, found: null, consecutive_failures: 0, host: HOST264 }),
} as const
type Kind = keyof typeof STATUS
const KINDS = Object.keys(STATUS) as Kind[]
const TEXT: Record<Exclude<Kind, "available">, string> = {
  degraded: "Loom couldn't read OpenCode's database just now (busy). Retry. OpenCode 2.6.4",
  unsupported: "The dashboard works when OpenCode is started with opencode --standalone. This OpenCode process was started another way, for example as a background service. OpenCode 2.6.4",
  network: "Loom isn't answering. Retry.",
  "status 500": "Loom couldn't say why this isn't available right now. Retry.",
  malformed: "Loom couldn't say why this isn't available right now. Retry.",
  "unknown state": "Loom couldn't say why this isn't available right now. Retry.",
}
/** Whether the text's section 4.1 row has a Retry control: degraded `busy` and both failed-status texts do; `unsupported-launch` is permanent. */
const RETRY: Record<Kind, boolean> = { degraded: true, unsupported: false, available: false, network: true, "status 500": true, malformed: true, "unknown state": true }
const DASHBOARD_UNAVAILABLE = "Dashboard unavailable"
const NO_HISTORY = "History isn't available for this Session right now"
const NO_HISTORY_TEXT = "Loom can't show this Session's activity. That is not a statement that nothing was recorded, and nothing here changes it."
const CHANGED_TEXT = "Sessions can come and go while Loom runs, so this page can no longer be trusted. Start again to read the current list."
const statusPosts = (tab: Tab) => tab.count("/dashboard/status")
/** The real site, except that `route` answers the unavailable body while `when` holds, and the status is `kind`'s. */
const access = (kind: Kind, route: string, when: (body: any) => boolean = () => true): Intercept => (path, text) =>
  path === "/dashboard/status" ? STATUS[kind]() : path === route && when(JSON.parse(text)) ? json({ status: "unavailable" }) : undefined
/** The Timeline's unavailable panel as shown: [heading, sentence]. */
const panel = (tab: Tab) => [tab.dom.text("journal-unavailable-heading"), tab.dom.text("journal-unavailable-text")]
const panelFor = (kind: Kind) => kind === "available" ? [NO_HISTORY, NO_HISTORY_TEXT] : [DASHBOARD_UNAVAILABLE, TEXT[kind]]
/** The changed view as shown: [heading, sentence]. */
const changedView = (tab: Tab) => [tab.dom.text("h-changed"), tab.dom.text("changed-text")]
const changedFor = (kind: Kind) => kind === "available" ? ["This view changed", CHANGED_TEXT] : [DASHBOARD_UNAVAILABLE, TEXT[kind]]
/** Outside `available`, the Session-specific sentence is never rendered: neither in a visible Timeline panel nor in the announcement. */
const noSessionBlame = (tab: Tab, kind: Kind) => {
  if (kind === "available") return
  const shown = tab.dom.visible("journal-unavailable") && tab.dom.text("journal-unavailable-heading").includes(NO_HISTORY)
  expect([kind, shown, tab.dom.text("announce").includes(NO_HISTORY)]).toEqual([kind, false, false])
}

test("Session open (the Timeline's first page): every status but `available` shows its text under 'Dashboard unavailable' in the Timeline's own view", async () => {
  for (const kind of KINDS) {
    await withSite(nativeInventory(sessions(1)), async (origin, site) => {
      claim(site, "ses_0", 5, "Claim text")
      const tab = await openTab(origin, access(kind, TIMELINE, body => body.continuation === undefined))
      await openSession(tab, "Session 1", -1)
      await until(`${kind} history`, () => tab.dom.visible("journal-unavailable") && statusPosts(tab) === 1)
      expect([kind, ...panel(tab)]).toEqual([kind, ...panelFor(kind)])
      expect([kind, tab.dom.visible("journal-unavailable-retry")]).toEqual([kind, RETRY[kind]])
      // Q9: the announcement names the cause the heading shows.
      expect([kind, tab.dom.text("announce")]).toEqual([kind, expect.stringContaining(kind === "available" ? NO_HISTORY + "." : DASHBOARD_UNAVAILABLE + ". " + TEXT[kind])])
      noSessionBlame(tab, kind)
      // The Session view keeps its way back, and the status was asked exactly once for the one unavailable answer.
      expect([kind, tab.dom.views()[0], tab.dom.visible("back"), statusPosts(tab)]).toEqual([kind, "session", true, 1])
    })
  }
})

test("a Timeline continuation: every status but `available` ends the chain with its text under 'Dashboard unavailable' in the Timeline's view", async () => {
  for (const kind of KINDS) {
    await withSite(nativeInventory(sessions(1)), async (origin, site) => {
      for (let n = 0; n < 60; n++) claim(site, "ses_0", n, `Claim ${n}`)
      const tab = await openTab(origin, access(kind, TIMELINE, body => body.continuation !== undefined))
      await openSession(tab, "Session 1", 50)
      expect(statusPosts(tab)).toBe(0) // an available first page asks nothing
      tab.click("more")
      await until(`${kind} continuation`, () => tab.dom.visible("journal-unavailable") && statusPosts(tab) === 1)
      expect([kind, ...panel(tab)]).toEqual([kind, ...panelFor(kind)])
      expect([kind, tab.dom.visible("journal-unavailable-retry"), tab.dom.text("announce")])
        .toEqual([kind, RETRY[kind], kind === "available" ? NO_HISTORY + "." : DASHBOARD_UNAVAILABLE + ". " + TEXT[kind]])
      noSessionBlame(tab, kind)
      expect([kind, tab.dom.views()[0], tab.dom.visible("back")]).toEqual([kind, "session", true])
    })
  }
})

test("the Timeline panel's Retry reads the Timeline again by keyboard; an `available` answer then restores the panel's own heading and sentence (Q6)", async () => {
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    claim(site, "ses_0", 5, "Claim text")
    let kind: Kind = "degraded"
    let unavailable = true
    const tab = await openTab(origin, (path, text) => path === "/dashboard/status" ? STATUS[kind]()
      : path === TIMELINE && unavailable && JSON.parse(text).continuation === undefined ? json({ status: "unavailable" }) : undefined)
    await openSession(tab, "Session 1", -1)
    await until("access panel", () => tab.dom.visible("journal-unavailable-retry"))
    expect(panel(tab)).toEqual(panelFor("degraded"))
    const firstPages = () => tab.sent.filter(request => request.path === TIMELINE && JSON.parse(request.body).continuation === undefined).length
    const read = firstPages()
    expect(tab.dom.get("journal-unavailable-retry").tag).toBe("button")
    // Retry by keyboard (Enter on a focused button is its click). OpenCode is now read normally, so the unavailable answer is about the Session.
    kind = "available"
    tab.dom.get("journal-unavailable-retry").focus()
    tab.click("journal-unavailable-retry")
    await until("read again", () => firstPages() === read + 1 && statusPosts(tab) === 2 && tab.dom.text("journal-unavailable-heading") === NO_HISTORY)
    expect(panel(tab)).toEqual(panelFor("available"))
    expect(tab.dom.visible("journal-unavailable-retry")).toBe(false)
    // The reread is still unavailable, so the announcement is the panel's (not "Timeline."), and focus leaves the control that went away for the
    // Timeline's heading, which is shown, never the hidden button.
    expect(tab.dom.text("announce")).toBe("Session. " + NO_HISTORY + ".")
    expect(tab.active()).toBe("h-timeline")
    expect(tab.dom.rendered(tab.dom.active)).toBe(true)
  })
})

test("the Timeline panel's Retry that is answered unavailable again announces the reason and keeps focus on Retry", async () => {
  for (const kind of ["degraded", "network", "malformed"] as const) {
    await withSite(nativeInventory(sessions(1)), async (origin, site) => {
      claim(site, "ses_0", 5, "Claim text")
      const tab = await openTab(origin, access(kind, TIMELINE, body => body.continuation === undefined))
      await openSession(tab, "Session 1", -1)
      await until("access panel", () => tab.dom.visible("journal-unavailable-retry"))
      // Retry by keyboard (Enter on a focused button is its click).
      tab.dom.get("journal-unavailable-retry").focus()
      tab.click("journal-unavailable-retry")
      expect(tab.dom.text("announce")).toBe("Reloading the Timeline…")
      await until(`${kind} again`, () => statusPosts(tab) === 2 && tab.dom.text("announce") !== "Reloading the Timeline…")
      // S7: the reason is said again, not "Timeline.", and the reader is still on the control they can press again.
      expect([kind, tab.dom.text("announce")]).toEqual([kind, "Session. " + DASHBOARD_UNAVAILABLE + ". " + TEXT[kind]])
      expect([kind, ...panel(tab), tab.dom.visible("journal-unavailable-retry"), tab.active()]).toEqual([kind, ...panelFor(kind), true, "journal-unavailable-retry"])
    })
  }
})

test("Reload from the Timeline's notice that is answered unavailable announces the reason, and focus goes to the Timeline heading, not the panel's Retry", async () => {
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    for (let n = 0; n < 60; n++) claim(site, "ses_0", n, `Claim ${n}`)
    let firstPage = false
    const tab = await openTab(origin, (path, text) => {
      if (path === "/dashboard/status") return STATUS.degraded()
      if (path !== TIMELINE) return undefined
      const continuation = JSON.parse(text).continuation !== undefined
      return continuation ? json({ status: "changed" }) : firstPage ? json({ status: "unavailable" }) : undefined
    })
    await openSession(tab, "Session 1", 50)
    tab.click("more")
    await until("changed notice", () => tab.dom.visible("timeline-notice-action") && tab.dom.text("timeline-notice-action") === "Reload")
    expect(statusPosts(tab)).toBe(0) // changed is not the unavailable body
    firstPage = true
    tab.dom.get("timeline-notice-action").focus()
    tab.click("timeline-notice-action")
    await until("reloaded", () => tab.dom.visible("journal-unavailable") && statusPosts(tab) === 1)
    expect(tab.dom.text("announce")).toBe("Session. " + DASHBOARD_UNAVAILABLE + ". " + TEXT.degraded)
    expect([...panel(tab), tab.dom.visible("journal-unavailable-retry")]).toEqual([...panelFor("degraded"), true])
    expect(tab.active()).toBe("h-timeline")
  })
})

test("the Timeline panel's Retry shows the Timeline when the read now works", async () => {
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    claim(site, "ses_0", 5, "Claim text")
    let unavailable = true
    const tab = await openTab(origin, (path, text) => path === "/dashboard/status" ? STATUS.network()
      : path === TIMELINE && unavailable && JSON.parse(text).continuation === undefined ? json({ status: "unavailable" }) : undefined)
    await openSession(tab, "Session 1", -1)
    await until("failed-status panel", () => tab.dom.visible("journal-unavailable-retry"))
    expect(panel(tab)).toEqual(panelFor("network"))
    unavailable = false
    tab.click("journal-unavailable-retry")
    await until("Timeline", () => tab.dom.visible("journal-view") && entriesOf(tab).length === 1)
    expect(tab.dom.visible("journal-unavailable")).toBe(false)
    expect([tab.dom.text("announce"), tab.active()]).toEqual(["Session. Timeline.", "h-timeline"])
  })
})

test("an entry: every status but `available` shows its text under 'Dashboard unavailable' in place of 'This view changed'; available keeps both", async () => {
  for (const kind of KINDS) {
    await withSite(nativeInventory(sessions(1)), async (origin, site) => {
      call(site, "ses_0", "coder", "c1", "bash", 0)
      const tab = await openTab(origin, access(kind, ENTRY))
      await openSession(tab, "Session 1", -1)
      await until("entries", () => entriesOf(tab).length > 0)
      buttonOf(tab, 0).click()
      await until(`${kind} entry`, () => tab.dom.views()[0] === "changed" && statusPosts(tab) === 1)
      expect([kind, ...changedView(tab)]).toEqual([kind, ...changedFor(kind)])
      noSessionBlame(tab, kind)
      expect([kind, tab.dom.visible("restart")]).toEqual([kind, true])
    })
  }
})

test("a rail continuation: every status but `available` shows its text under 'Dashboard unavailable' in place of 'This view changed'; available keeps both", async () => {
  for (const kind of KINDS) {
    await withSite(nativeInventory(sessions(60)), async origin => {
      const tab = await openTab(origin, access(kind, "/catalog/sessions", body => body.continuation !== undefined))
      await until("list", () => tab.dom.labels().length === 50)
      tab.click("next")
      await until(`${kind} next page`, () => tab.dom.views()[0] === "changed" && statusPosts(tab) === 1)
      expect([kind, ...changedView(tab)]).toEqual([kind, ...changedFor(kind)])
      expect([kind, tab.dom.visible("restart")]).toEqual([kind, true])
    })
  }
})

test("after an access view, an ordinary changed view has its own heading again", async () => {
  await withSite(nativeInventory(sessions(60)), async origin => {
    let kind: Kind = "degraded"
    const tab = await openTab(origin, (path, text) => path === "/dashboard/status" ? STATUS[kind]()
      : path === "/catalog/sessions" && JSON.parse(text).continuation !== undefined ? json({ status: "unavailable" }) : undefined)
    await until("list", () => tab.dom.labels().length === 50)
    tab.click("next")
    await until("access view", () => tab.dom.views()[0] === "changed" && statusPosts(tab) === 1)
    expect(changedView(tab)).toEqual(changedFor("degraded"))
    kind = "available"
    tab.click("restart")
    await until("list again", () => tab.dom.labels().length === 50)
    tab.click("next")
    await until("changed view", () => tab.dom.views()[0] === "changed" && statusPosts(tab) === 2)
    expect(changedView(tab)).toEqual(changedFor("available"))
  })
})

// The reviewer's surviving mutants at c0d225e (N5, N10, N11): the three paths that re-read a Session on a return carry the access reason. Each opens the
// Session, goes back to the rail, makes one route unavailable with a `degraded` status, and comes Forward, which reads the Session again (restore).
async function returnAfter(tab: Tab, arm: () => void) {
  tab.history.back()
  await until("rail", () => tab.dom.views()[0] === "list")
  const before = statusPosts(tab)
  arm()
  tab.history.forward()
  await until("access view on return", () => tab.dom.views()[0] === "changed" && statusPosts(tab) === before + 1)
  expect(changedView(tab)).toEqual(changedFor("degraded"))
  expect(tab.dom.visible("restart")).toBe(true)
  noSessionBlame(tab, "degraded")
}
/** The real site, except that `route` answers the unavailable body once `armed` and `when` hold; the status is always `degraded`. */
function armable(route: string, when: (body: any) => boolean = () => true) {
  let armed = false
  const intercept: Intercept = (path, text) => path === "/dashboard/status" ? STATUS.degraded() : armed && path === route && when(JSON.parse(text)) ? json({ status: "unavailable" }) : undefined
  return { intercept, arm: () => { armed = true } }
}

test("N10: a return whose Timeline first page is unavailable shows the access reason (rereadSession)", async () => {
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    claim(site, "ses_0", 5, "Claim text")
    const { intercept, arm } = armable(TIMELINE, body => body.continuation === undefined)
    const tab = await openTab(origin, intercept)
    await openSession(tab, "Session 1", -1)
    await returnAfter(tab, arm)
  })
})

test("N5: a return that reads on to the page the reader had reached, whose continuation is unavailable, shows the access reason (readThrough)", async () => {
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    for (let n = 0; n < 60; n++) claim(site, "ses_0", n, `Claim ${n}`)
    const { intercept, arm } = armable(TIMELINE, body => body.continuation !== undefined)
    const tab = await openTab(origin, intercept)
    await openSession(tab, "Session 1", 50)
    tab.click("more")
    await until("second page", () => entriesOf(tab).length === 60)
    const continuations = () => tab.sent.filter(request => request.path === TIMELINE && JSON.parse(request.body).continuation !== undefined).length
    const read = continuations()
    await returnAfter(tab, arm)
    expect(continuations()).toBe(read + 1) // the return read on, and that continuation was the unavailable answer
  })
})

test("N11: a return whose opened entry can't be read again (unavailable) shows the access reason (readOpened)", async () => {
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    call(site, "ses_0", "coder", "c1", "bash", 0)
    const { intercept, arm } = armable(ENTRY)
    const tab = await openTab(origin, intercept)
    await openSession(tab, "Session 1", -1)
    await until("entries", () => entriesOf(tab).length > 0)
    await openEntry(tab, 0)
    const entries = entryPosts(tab).length
    await returnAfter(tab, arm)
    expect(entryPosts(tab).length).toBe(entries + 1) // the return asked for the opened entry again, and that answer was the unavailable one
  })
})

test("changed and interrupted answers are not the unavailable body: they keep their views and never ask the status", async () => {
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    for (let n = 0; n < 60; n++) claim(site, "ses_0", n, `Claim ${n}`)
    let answer: object = { status: "interrupted" }
    const tab = await openTab(origin, (path, text) => path === "/dashboard/status" ? STATUS.degraded() : path === TIMELINE && JSON.parse(text).continuation !== undefined ? json(answer) : undefined)
    await openSession(tab, "Session 1", 50)
    tab.click("more")
    await until("interrupted", () => tab.dom.visible("timeline-notice-action"))
    answer = { status: "changed" }
    tab.click("timeline-notice-action")
    await until("changed", () => tab.dom.text("timeline-notice-text").includes("This view changed") || tab.dom.views()[0] === "changed")
    expect(statusPosts(tab)).toBe(0)
  })
})
